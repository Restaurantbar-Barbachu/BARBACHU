import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  limit,
  onSnapshot,
  onSnapshotsInSync,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  db,
  BOOTSTRAPPED_ADMIN_EMAIL,
  handleFirestoreError,
  OperationType,
  recoverFromFirestoreInternalError,
} from './firebase';
import { isTransientNetworkError } from './offlineOrderQueue';
import {
  extractErrorMessage,
  isFirestoreInternalAssertionError,
  isFirestorePermissionError,
} from '../utils/firestoreRecovery';
import {
  beginPendingUpload,
  markSnapshotsInSync,
  resetListenerSyncMeta,
  setListenerSyncWarning,
  updateListenerSyncMeta,
} from './pendingUploads';
import type {
  AuditLogEntry,
  CashShift,
  DeviceStation,
  DigitalMenuOrder,
  DigitalMenuServiceType,
  InventoryItem,
  InventoryMovement,
  MenuSectionConfig,
  Order,
  OrderItem,
  PosUser,
  PublicOrderStatusRecord,
  PublicOrderTrackingStatus,
  RestaurantConfig,
  RolePermissions,
  Sale,
  SoftProduct,
  TerminalSession,
  TimeClockRecord,
  UserRole,
} from '../types';
import {
  DEFAULT_CONFIG,
  DEFAULT_PERMISSIONS,
  DEFAULT_USERS,
  createInitialInventory,
  createInitialShift,
} from '../storage';
import { SOFT_PRODUCTS } from '../data/softRestaurantCatalog';
import { classifyProductStation } from '../core';
import { hashPin, isValidFourDigitPin, isWeakDefaultPin, verifyPinSecret } from '../utils/pinSecurity';
import { normalizeModifierScope } from '../utils/modifiers';
import { normalizeProductModifierGroups } from '../utils/productModifiers';
import {
  WORKSPACE_PAGE_LIMITS,
  buildActiveOrdersQuerySpec,
  buildOpenShiftQuerySpec,
  buildPaginatedCollectionQuerySpec,
  filterActiveOrders,
  isMissingIndexError,
  normalizePageSize,
  selectActiveOrLatestShift,
  type ScopedQuerySpec,
} from '../utils/firestoreQueries';
import {
  buildFullInventoryDocPayload,
  needsInventorySchemaRepair,
} from '../utils/inventoryFirestore';
import {
  buildRepairedPermissionsMatrix,
  needsFirestorePermissionsRepair,
  verifyRoleHasPosAccess,
} from '../utils/posAccessControl';
import {
  assertPosPrimaryWriteAllowed,
  isPosSecondaryTabWriteLocked,
} from '../utils/posTabCoordinator';

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  return cleaned || `${fallbackPrefix}-${Date.now().toString(36)}`;
}

export function boundStr(val: string | undefined | null, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : fallback;
  return s.slice(0, maxLen);
}

export function ensureEmailList(emails: string[] | undefined, extraEmail?: string | null): string[] {
  const set = new Set<string>();
  if (BOOTSTRAPPED_ADMIN_EMAIL) set.add(BOOTSTRAPPED_ADMIN_EMAIL);
  if (extraEmail && extraEmail.trim()) set.add(extraEmail.trim().toLowerCase());
  for (const e of emails || []) {
    if (typeof e === 'string' && e.trim()) {
      set.add(e.trim().toLowerCase());
    }
  }
  return Array.from(set).slice(0, 50);
}

export function tsToIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export function sanitizeOrderItemsForFirestore(items: OrderItem[]) {
  return items.slice(0, 100).map((it) => {
    const clean: Record<string, unknown> = {
      key: sanitizeFirestoreId(it.key, 'item').slice(0, 64),
      name: boundStr(it.name, 120, 'Producto'),
      priceCents: Math.max(0, Math.round(Number(it.priceCents) || 0)),
      qty: Math.min(99, Math.max(1, Math.round(Number(it.qty) || 1))),
    };
    if (it.lineId && String(it.lineId).trim()) {
      clean.lineId = sanitizeFirestoreId(it.lineId, 'ln').slice(0, 64);
    }
    if (it.note && it.note.trim()) clean.note = boundStr(it.note, 200);
    const mods = it.modifiers || it.modificadores;
    if (mods && Array.isArray(mods) && mods.length > 0) {
      clean.modifiers = mods.slice(0, 15).map((m) => ({
        name: boundStr(m.name, 60, 'Modifier'),
        priceCents: Math.max(0, Math.round(Number(m.priceCents) || 0)),
      }));
    }
    clean.station = it.station === 'barra' ? 'barra' : 'cocina';
    clean.itemStatus =
      it.itemStatus && ['pending', 'preparing', 'ready', 'served'].includes(it.itemStatus)
        ? it.itemStatus
        : 'pending';
    return clean;
  });
}

function buildOrderPayload(
  order: Order,
  ownerUid: string,
  authorizedEmails: string[],
  isNew: boolean
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: sanitizeFirestoreId(order.id, 'ord'),
    number: Math.max(1, Math.round(Number(order.number) || 1)),
    service: order.service,
    location: boundStr(order.location, 40, '1'),
    table: boundStr(order.table || order.location, 40, '1'),
    waiter: boundStr(order.waiter, 80, 'Staff'),
    items: sanitizeOrderItemsForFirestore(order.items),
    totalCents: Math.max(0, Math.round(Number(order.totalCents) || 0)),
    discountCents: Math.max(0, Math.round(Number(order.discountCents) || 0)),
    priority: order.priority === 'alta' ? 'alta' : 'normal',
    status: order.status,
    paid: Boolean(order.paid),
    ownerUid: sanitizeFirestoreId(ownerUid, 'usr'),
    authorizedEmails: ensureEmailList(authorizedEmails),
    updatedAt: serverTimestamp(),
  };
  if (order.note && order.note.trim()) {
    payload.note = boundStr(order.note, 300);
  }
  if (order.customer && (order.customer.name || order.customer.phone || order.customer.address)) {
    payload.customer = {
      name: boundStr(order.customer.name, 80),
      phone: boundStr(order.customer.phone, 30),
      address: boundStr(order.customer.address, 200),
      reference: boundStr(order.customer.reference, 120),
    };
  }
  if (order.digitalMenuOrderId && order.digitalMenuOrderId.trim()) {
    payload.digitalMenuOrderId = sanitizeFirestoreId(order.digitalMenuOrderId, 'dmo').slice(0, 128);
  }
  if (isNew) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function buildAuditPayload(
  entry: AuditLogEntry,
  ownerUid: string,
  authorizedEmails: string[]
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: sanitizeFirestoreId(entry.id, 'aud'),
    at: serverTimestamp(),
    user: boundStr(entry.user, 80, 'Sistema'),
    action: boundStr(entry.action, 80, 'Evento'),
    detail: boundStr(entry.detail, 300, 'Acción registrada'),
    ownerUid: sanitizeFirestoreId(ownerUid, 'usr'),
    authorizedEmails: ensureEmailList(authorizedEmails),
  };
  if (entry.reason && entry.reason.trim()) {
    payload.reason = boundStr(entry.reason, 200);
  }
  return payload;
}

function buildFirestoreQueryFromSpec(
  spec: ScopedQuerySpec,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Query<DocumentData> {
  const colRef = collection(db, spec.collectionName);
  const constraints: QueryConstraint[] = [];
  for (const f of spec.filters) {
    constraints.push(where(f.field, f.op, f.value));
  }
  if (spec.orderByField) {
    constraints.push(orderBy(spec.orderByField, spec.orderDirection));
  }
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(spec.limitCount));
  return query(colRef, ...constraints);
}

function buildProductPayload(prod: SoftProduct, ownerUid: string): Record<string, unknown> {
  const prodId = sanitizeFirestoreId(prod.key, 'prod').slice(0, 64);
  const payload: Record<string, unknown> = {
    key: prodId,
    name: boundStr(prod.name, 120, 'Producto'),
    group: boundStr(prod.group, 40, '1'),
    category: boundStr(prod.category, 80, 'PLATILLOS'),
    station: prod.station || classifyProductStation(prod.category),
    sourcePrice: Math.max(0, Number(prod.sourcePrice) || 0),
    priceCents: Math.max(0, Math.round(Number(prod.priceCents) || 0)),
    saleEnabled: Boolean(prod.saleEnabled),
    soldOut: Boolean(prod.soldOut),
    ownerUid: sanitizeFirestoreId(ownerUid, 'usr'),
    updatedAt: serverTimestamp(),
  };
  if (typeof prod.description === 'string' && prod.description.trim()) {
    payload.description = boundStr(prod.description, 240);
  }
  if (typeof prod.emoji === 'string' && prod.emoji.trim()) {
    payload.emoji = boundStr(prod.emoji, 16);
  }
  if (typeof prod.sortOrder === 'number' && Number.isFinite(prod.sortOrder)) {
    payload.sortOrder = Math.min(10000, Math.max(0, Math.round(prod.sortOrder)));
  }
  if (typeof prod.sectionId === 'string' && prod.sectionId.trim()) {
    payload.sectionId = sanitizeFirestoreId(prod.sectionId, 'sec').slice(0, 64);
  }
  const normalizedGroups = normalizeProductModifierGroups(prod.modifierGroups);
  if (normalizedGroups.length > 0) {
    payload.modifierGroups = normalizedGroups;
  }
  if (prod.category === 'MODIFICADORES' && prod.modifierScope?.mode === 'specific') {
    const normalized = normalizeModifierScope(prod.modifierScope);
    const productKeys = (normalized.productKeys || [])
      .map((k) => boundStr(k, 64))
      .filter(Boolean)
      .slice(0, 200);
    const categories = (normalized.categories || [])
      .map((c) => boundStr(c, 80))
      .filter(Boolean)
      .slice(0, 40);
    if (productKeys.length > 0 || categories.length > 0) {
      payload.modifierScope = {
        mode: 'specific',
        productKeys,
        categories,
      };
    }
  }
  return payload;
}

function mapProductDoc(d: QueryDocumentSnapshot<DocumentData>): SoftProduct {
  const x = d.data();
  const rawScope = x.modifierScope;
  const parsedScope =
    rawScope && typeof rawScope === 'object'
      ? normalizeModifierScope({
          mode: rawScope.mode === 'specific' ? 'specific' : 'all',
          productKeys: Array.isArray(rawScope.productKeys) ? rawScope.productKeys.map(String) : [],
          categories: Array.isArray(rawScope.categories) ? rawScope.categories.map(String) : [],
        })
      : undefined;
  const modifierGroups = normalizeProductModifierGroups(x.modifierGroups);

  return {
    key: String(x.key || d.id),
    name: String(x.name || ''),
    group: String(x.group || '1'),
    category: String(x.category || 'GENERAL'),
    station: x.station === 'barra' ? 'barra' : classifyProductStation(String(x.category || '')),
    sourcePrice: Number(x.sourcePrice) || 0,
    priceCents: Number(x.priceCents) || 0,
    saleEnabled: Boolean(x.saleEnabled),
    soldOut: Boolean(x.soldOut),
    ...(typeof x.description === 'string' && x.description.trim()
      ? { description: x.description.trim() }
      : {}),
    ...(typeof x.emoji === 'string' && x.emoji.trim() ? { emoji: x.emoji.trim() } : {}),
    ...(typeof x.sortOrder === 'number' ? { sortOrder: x.sortOrder } : {}),
    ...(typeof x.sectionId === 'string' && x.sectionId.trim() ? { sectionId: x.sectionId.trim() } : {}),
    ...(modifierGroups.length > 0 ? { modifierGroups } : {}),
    ...(parsedScope && parsedScope.mode === 'specific' ? { modifierScope: parsedScope } : {}),
  };
}

function mapOrderDoc(d: QueryDocumentSnapshot<DocumentData>): Order {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    number: Number(x.number) || 1,
    service: x.service || 'mesa',
    location: String(x.location || '1'),
    table: String(x.table || x.location || '1'),
    waiter: String(x.waiter || 'Staff'),
    note: String(x.note || ''),
    customer: x.customer || undefined,
    items: Array.isArray(x.items)
      ? x.items.map((it: OrderItem, idx: number) => ({
          ...it,
          lineId: it.lineId || `${it.key}-${idx}`,
          note: it.note || '',
          modifiers: Array.isArray(it.modifiers)
            ? it.modifiers
            : Array.isArray(it.modificadores)
            ? it.modificadores
            : undefined,
          station: it.station || 'cocina',
          itemStatus: it.itemStatus || 'pending',
        }))
      : [],
    totalCents: Number(x.totalCents) || 0,
    discountCents: Number(x.discountCents) || 0,
    priority: x.priority === 'alta' ? 'alta' : 'normal',
    status: x.status || 'sent',
    paid: Boolean(x.paid),
    ...(typeof x.digitalMenuOrderId === 'string' && x.digitalMenuOrderId
      ? { digitalMenuOrderId: x.digitalMenuOrderId }
      : {}),
    createdAt: tsToIso(x.createdAt),
    updatedAt: tsToIso(x.updatedAt),
  };
}

function mapSaleDoc(d: QueryDocumentSnapshot<DocumentData>): Sale {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    receipt: String(x.receipt || ''),
    orderId: x.orderId ? String(x.orderId) : undefined,
    service: x.service || 'mesa',
    location: String(x.location || '1'),
    table: String(x.table || x.location || '1'),
    waiter: String(x.waiter || 'Staff'),
    items: Array.isArray(x.items)
      ? x.items.map((it: OrderItem, idx: number) => ({
          ...it,
          lineId: it.lineId || `${it.key}-${idx}`,
          modifiers: Array.isArray(it.modifiers)
            ? it.modifiers
            : Array.isArray(it.modificadores)
            ? it.modificadores
            : undefined,
        }))
      : [],
    subtotalCents: Number(x.subtotalCents) || 0,
    discountCents: Number(x.discountCents) || 0,
    totalCents: Number(x.totalCents) || 0,
    paymentMethod: x.paymentMethod || 'efectivo',
    paidAt: tsToIso(x.paidAt),
    amountCash: typeof x.amountCash === 'number' ? x.amountCash : undefined,
    amountCard: typeof x.amountCard === 'number' ? x.amountCard : undefined,
    changeGiven: typeof x.changeGiven === 'number' ? x.changeGiven : undefined,
  };
}

function mapShiftDoc(d: QueryDocumentSnapshot<DocumentData>): CashShift {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    initialCashCents: Number(x.initialCashCents) || 0,
    isOpen: Boolean(x.isOpen),
    openedAt: tsToIso(x.openedAt),
    closedAt: x.closedAt ? tsToIso(x.closedAt) : undefined,
    cashSalesCents: Number(x.cashSalesCents) || 0,
    cardSalesCents: Number(x.cardSalesCents) || 0,
    transferSalesCents: Number(x.transferSalesCents) || 0,
    totalSalesCents: Number(x.totalSalesCents) || 0,
    expectedCashCents: Number(x.expectedCashCents) || 0,
    retirosCents: Number(x.retirosCents) || 0,
    depositosCents: Number(x.depositosCents) || 0,
    actualCashCents: typeof x.actualCashCents === 'number' ? x.actualCashCents : undefined,
    differenceCents: typeof x.differenceCents === 'number' ? x.differenceCents : undefined,
    closedByUser: x.closedByUser ? String(x.closedByUser) : undefined,
  };
}

function mapMovementDoc(d: QueryDocumentSnapshot<DocumentData>): InventoryMovement {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    at: tsToIso(x.at),
    clave: Number(x.clave) || 0,
    descripcion: String(x.descripcion || ''),
    type: x.type || 'entrada',
    qty: Number(x.qty) || 0,
    costUnit: Number(x.costUnit) || 0,
    reason: String(x.reason || ''),
    user: String(x.user || 'Staff'),
  };
}

function mapAuditDoc(d: QueryDocumentSnapshot<DocumentData>): AuditLogEntry {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    at: tsToIso(x.at),
    user: String(x.user || 'Sistema'),
    action: String(x.action || ''),
    detail: String(x.detail || ''),
    reason: x.reason ? String(x.reason) : undefined,
  };
}

export interface BootstrapWorkspaceResult {
  isAdmin: boolean;
  authorized: boolean;
  posAccessAllowed: boolean;
  posAccessError?: string;
  userRole?: string;
  seeded: boolean;
  workspaceOwnerUid: string;
}

const bootstrapInFlightByUid = new Map<string, Promise<BootstrapWorkspaceResult>>();

export async function bootstrapWorkspace(user: User): Promise<BootstrapWorkspaceResult> {
  const existing = bootstrapInFlightByUid.get(user.uid);
  if (existing) return existing;

  const task = runBootstrapWorkspace(user).finally(() => {
    bootstrapInFlightByUid.delete(user.uid);
  });
  bootstrapInFlightByUid.set(user.uid, task);
  return task;
}

async function runBootstrapWorkspace(user: User): Promise<BootstrapWorkspaceResult> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);

  // 1. Determine admin & workspace owner status via /pos_config/main and /admins/{uid}
  const configRef = doc(db, 'pos_config', 'main');
  let isAdmin = false;
  let isWorkspaceOwner = false;
  let configExists = false;

  try {
    const preConfigSnap = await getDoc(configRef);
    configExists = preConfigSnap.exists();
    if (configExists) {
      const cfgOwnerUid = String(preConfigSnap.data()?.ownerUid || '');
      if (cfgOwnerUid && cfgOwnerUid === user.uid && user.emailVerified) {
        isWorkspaceOwner = true;
        isAdmin = true;
      }
    }
  } catch {
    // Non-fatal; fallback to /admins/{uid} and config transaction below
  }

  if (!isAdmin) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      isAdmin = adminSnap.exists();
    } catch {
      isAdmin = false;
    }
  }

  // Allow workspace owner recovery or virgin workspace initialization for bootstrapped admin
  if (isWorkspaceOwner || (isBootstrapAdmin && !configExists && !isAdmin)) {
    const adminPath = `admins/${user.uid}`;
    try {
      const adminRef = doc(db, 'admins', user.uid);
      await runTransaction(db, async (tx) => {
        const adminSnap = await tx.get(adminRef);
        if (!adminSnap.exists()) {
          tx.set(adminRef, {
            uid: sanitizeFirestoreId(user.uid, 'adm'),
            email: boundStr(email, 180),
            grantedAt: serverTimestamp(),
          });
        }
      });
      isAdmin = true;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, adminPath);
    }
  } else if (isBootstrapAdmin) {
    isAdmin = isAdmin || isWorkspaceOwner;
  }

  // 2. Ensure /users/{uid} profile exists atomically and capture registered role
  const userPath = `users/${user.uid}`;
  let registeredUserRole = isAdmin ? 'admin' : 'mesero';
  try {
    const userRef = doc(db, 'users', user.uid);
    registeredUserRole = await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        const defaultRole = isAdmin ? 'admin' : 'mesero';
        tx.set(userRef, {
          uid: sanitizeFirestoreId(user.uid, 'usr'),
          email: boundStr(email, 180),
          displayName: boundStr(user.displayName || email.split('@')[0] || 'Operador', 120),
          role: defaultRole,
          area: isAdmin ? 'Gerencia General' : 'Operación POS',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return defaultRole;
      }
      const existingRole = userSnap.data()?.role;
      return typeof existingRole === 'string' && existingRole.trim()
        ? existingRole.trim().toLowerCase()
        : '';
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  if ((isWorkspaceOwner || isAdmin) && registeredUserRole !== 'admin') {
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        role: 'admin',
        updatedAt: serverTimestamp(),
      });
      registeredUserRole = 'admin';
    } catch {
      // Non-fatal; /admins/{uid} or isWorkspaceOwner() grants admin access in rules
    }
  }

  // 3. Check /pos_config/main and seed initial restaurant data if empty and user is Admin
  const configPath = 'pos_config/main';
  let workspaceOwnerUid = user.uid;
  let seeded = false;

  try {
    const emails = ensureEmailList([email]);

    const configResult = await runTransaction(db, async (tx) => {
      const configSnap = await tx.get(configRef);
      if (configSnap.exists()) {
        const cfgData = configSnap.data();
        return {
          alreadyExists: true,
          cfgData,
          ownerUid: typeof cfgData.ownerUid === 'string' && cfgData.ownerUid ? cfgData.ownerUid : user.uid,
          authorizedEmails: Array.isArray(cfgData.authorizedEmails) ? (cfgData.authorizedEmails as string[]) : [],
          permissions: cfgData.permissions,
        };
      }
      if (!isAdmin) {
        return {
          alreadyExists: false,
          cfgData: undefined as DocumentData | undefined,
          ownerUid: user.uid,
          denied: true,
          authorizedEmails: [] as string[],
          permissions: null as unknown,
        };
      }

      tx.set(configRef, {
        name: boundStr(DEFAULT_CONFIG.name, 80),
        tagline: boundStr(DEFAULT_CONFIG.tagline, 120),
        address: boundStr(DEFAULT_CONFIG.address, 200),
        phone: '',
        currency: boundStr(DEFAULT_CONFIG.currency, 10),
        whatsappNumber: '',
        receiptFooter: boundStr(DEFAULT_CONFIG.receiptFooter, 160),
        suggestedTipPct: Math.min(30, Math.max(0, Math.round(Number(DEFAULT_CONFIG.suggestedTipPct) || 0))),
        autoLockMinutes: Math.min(120, Math.max(0, Math.round(Number(DEFAULT_CONFIG.autoLockMinutes) || 0))),
        nextOrderNumber: 1,
        nextReceiptNumber: 1,
        permissions: DEFAULT_PERMISSIONS,
        authorizedEmails: emails,
        ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
        updatedAt: serverTimestamp(),
      });
      return {
        alreadyExists: false,
        cfgData: undefined as DocumentData | undefined,
        ownerUid: user.uid,
        denied: false,
        authorizedEmails: emails,
        permissions: DEFAULT_PERMISSIONS,
      };
    });

    workspaceOwnerUid = configResult.ownerUid;
    if (configResult.alreadyExists) {
      let effectivePermissions = configResult.permissions;
      if ((isAdmin || isBootstrapAdmin) && needsFirestorePermissionsRepair(effectivePermissions)) {
        const migratedPermissions = buildRepairedPermissionsMatrix(effectivePermissions, DEFAULT_PERMISSIONS);
        effectivePermissions = migratedPermissions;
        if (!isPosSecondaryTabWriteLocked()) {
          const sanitizedDoc = buildSanitizedPosConfigDoc(configResult.cfgData || {}, user.uid, {
            permissions: migratedPermissions,
            authorizedEmails: ensureEmailList(configResult.authorizedEmails, email),
          });
          try {
            await setDoc(configRef, sanitizedDoc);
          } catch {
            try {
              await updateDoc(configRef, {
                permissions: migratedPermissions,
                updatedAt: serverTimestamp(),
              });
            } catch {
              // Non-fatal; verified admin can still enter and repair when online
            }
          }
        }
      }

      if ((isAdmin || isBootstrapAdmin) && !isPosSecondaryTabWriteLocked()) {
        try {
          const existingStaff = await getDocs(query(collection(db, 'staff_users'), limit(1)));
          if (existingStaff.empty) {
            const adminTemplate = DEFAULT_USERS[0];
            const uId = sanitizeFirestoreId(adminTemplate.id, 'usr');
            const initialPinHash = await hashPin('0000');
            await setDoc(doc(db, 'staff_users', uId), {
              id: uId,
              name: boundStr(user.displayName || adminTemplate.name, 80, 'Administrador'),
              role: adminTemplate.role,
              avatar: boundStr((user.displayName || adminTemplate.avatar).slice(0, 2).toUpperCase(), 4, 'AD'),
              pin: '****',
              pinHash: initialPinHash,
              mustChangePin: true,
              area: boundStr(adminTemplate.area, 80, 'Gerencia General'),
              email: email || BOOTSTRAPPED_ADMIN_EMAIL || undefined,
              ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
              authorizedEmails: ensureEmailList(configResult.authorizedEmails, email),
            });
          }
        } catch {
          // Non-fatal; workspace listener / refresh handles recovery when online
        }

        void reconcileMissingAuthorizedEmails(configResult.authorizedEmails, {
          callerUid: user.uid,
          callerEmail: email,
          isBootstrapAdmin,
        });
      }

      const emailAuthorized =
        isAdmin ||
        isBootstrapAdmin ||
        configResult.authorizedEmails.some(
          (em) => typeof em === 'string' && em.trim().toLowerCase() === email
        );

      if (!emailAuthorized) {
        return {
          isAdmin: false,
          authorized: false,
          posAccessAllowed: false,
          userRole: registeredUserRole,
          seeded: false,
          workspaceOwnerUid,
        };
      }

      const posAccess =
        isAdmin || isBootstrapAdmin
          ? { allowed: true, role: 'admin' }
          : verifyRoleHasPosAccess(effectivePermissions, registeredUserRole);

      return {
        isAdmin,
        authorized: true,
        posAccessAllowed: posAccess.allowed,
        posAccessError: posAccess.allowed ? undefined : posAccess.reason,
        userRole: registeredUserRole,
        seeded: false,
        workspaceOwnerUid,
      };
    }
    if (configResult.denied || !isAdmin) {
      return {
        isAdmin: false,
        authorized: false,
        posAccessAllowed: false,
        userRole: registeredUserRole,
        seeded: false,
        workspaceOwnerUid,
      };
    }

    // Seed 199 products in bounded batch if empty
    const existingProducts = await getDocs(query(collection(db, 'products'), limit(1)));
    if (existingProducts.empty) {
      const batch = writeBatch(db);
      for (const p of SOFT_PRODUCTS) {
        const prodId = sanitizeFirestoreId(p.key, 'prod');
        batch.set(doc(db, 'products', prodId), {
          key: prodId.slice(0, 64),
          name: boundStr(p.name, 120, 'Producto'),
          group: boundStr(p.group, 40, '1'),
          category: boundStr(p.category, 80, 'GENERAL'),
          station: classifyProductStation(p.category),
          sourcePrice: Math.max(0, Number(p.sourcePrice) || 0),
          priceCents: Math.max(0, Math.round(Number(p.priceCents) || 0)),
          saleEnabled: Boolean(p.saleEnabled),
          ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // Seed 121 inventory ingredients + initial staff + initial shift + init audit
    const invBatch = writeBatch(db);
    const initialInv = createInitialInventory();
    for (const item of Object.values(initialInv)) {
      const docId = sanitizeFirestoreId(String(item.clave), 'inv');
      invBatch.set(doc(db, 'inventory', docId), {
        clave: Math.round(Number(item.clave) || 0),
        descripcion: boundStr(item.descripcion, 140, 'Insumo'),
        unidad: boundStr(item.unidad, 20, 'PZA'),
        categoria: boundStr(item.categoria, 80, 'GENERAL'),
        costo: Math.max(0, Number(item.costo) || 0),
        stock: Math.max(0, Number(item.stock) || 0),
        minStock: Math.max(0, Number(item.minStock) || 0),
        ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
        authorizedEmails: emails,
        updatedAt: serverTimestamp(),
      });
    }

    for (const u of DEFAULT_USERS) {
      const uId = sanitizeFirestoreId(u.id, 'usr');
      const initialPinHash = await hashPin('0000');
      const staffDoc: Record<string, unknown> = {
        id: uId,
        name: boundStr(user.displayName || u.name, 80, 'Administrador'),
        role: u.role,
        avatar: boundStr((user.displayName || u.avatar).slice(0, 2).toUpperCase(), 4, 'AD'),
        pin: '****',
        pinHash: initialPinHash,
        mustChangePin: true,
        area: boundStr(u.area, 80, 'Gerencia'),
        ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
        authorizedEmails: emails,
      };
      if (u.role === 'admin' && (email || BOOTSTRAPPED_ADMIN_EMAIL)) {
        staffDoc.email = email || BOOTSTRAPPED_ADMIN_EMAIL;
      }
      invBatch.set(doc(db, 'staff_users', uId), staffDoc);
    }

    const initShift = createInitialShift(0);
    const shiftId = sanitizeFirestoreId(initShift.id, 'TURNO');
    invBatch.set(doc(db, 'shifts', shiftId), {
      id: shiftId,
      initialCashCents: 0,
      isOpen: true,
      openedAt: serverTimestamp(),
      cashSalesCents: 0,
      cardSalesCents: 0,
      transferSalesCents: 0,
      totalSalesCents: 0,
      expectedCashCents: 0,
      retirosCents: 0,
      depositosCents: 0,
      ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
      authorizedEmails: emails,
    });

    const initAuditId = sanitizeFirestoreId(`aud-init-${Date.now().toString(36)}`, 'aud');
    invBatch.set(doc(db, 'audit_logs', initAuditId), {
      id: initAuditId,
      at: serverTimestamp(),
      user: boundStr(user.displayName || DEFAULT_USERS[0].name, 80),
      action: 'Base Firebase inicializada',
      detail: 'Catálogo de 199 productos, 121 insumos en ceros y turno inicial sincronizados en Cloud Firestore.',
      ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
      authorizedEmails: emails,
    });

    await invBatch.commit();
    seeded = true;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (!isAdmin && (msg.includes('permission') || msg.includes('insufficient'))) {
      return {
        isAdmin: false,
        authorized: false,
        posAccessAllowed: false,
        userRole: registeredUserRole,
        seeded: false,
        workspaceOwnerUid,
      };
    }
    handleFirestoreError(error, OperationType.WRITE, configPath);
  }

  return {
    isAdmin,
    authorized: isAdmin || seeded,
    posAccessAllowed: isAdmin || seeded,
    userRole: registeredUserRole,
    seeded,
    workspaceOwnerUid,
  };
}

export interface WorkspaceCallbacks {
  onConfig: (data: {
    config: RestaurantConfig;
    nextOrderNumber: number;
    nextReceiptNumber: number;
    permissions: Record<UserRole, RolePermissions>;
    authorizedEmails: string[];
    ownerUid: string;
  }) => void;
  onProducts: (products: SoftProduct[]) => void;
  onOrders: (orders: Order[]) => void;
  onSales: (sales: Sale[], pagination?: { nextCursor: QueryDocumentSnapshot<DocumentData> | null; hasMore: boolean }) => void;
  onShift: (shift: CashShift) => void;
  onInventory: (inventory: Record<number, InventoryItem>) => void;
  onMovements: (movements: InventoryMovement[]) => void;
  onUsers: (users: PosUser[]) => void;
  onClock: (records: TimeClockRecord[]) => void;
  onAudit: (entries: AuditLogEntry[]) => void;
  onError: (err: Error) => void;
  onWarning?: (path: string, err: Error) => void;
}

export function subscribePosWorkspace(
  user: User,
  _isAdmin: boolean,
  callbacks: WorkspaceCallbacks
): () => void {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  let disposed = false;

  const scopedQuery = (
    colName: string,
    orderField?: string,
    maxDocs: number = 100,
    direction: 'asc' | 'desc' = 'desc'
  ): Query<DocumentData> => {
    const colRef = collection(db, colName);
    const constraints: QueryConstraint[] = [];
    if (!isBootstrapAdmin) {
      constraints.push(where('authorizedEmails', 'array-contains', email));
    }
    if (orderField) {
      constraints.push(orderBy(orderField, direction));
    }
    constraints.push(limit(normalizePageSize(maxDocs, 100)));
    return query(colRef, ...constraints);
  };

  const reportErr = (op: OperationType, path: string) => (err: unknown) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (caught) {
      callbacks.onError(caught instanceof Error ? caught : new Error(String(caught)));
    }
  };

  const reportWarn = (path: string) => (err: unknown) => {
    const errorObj = err instanceof Error ? err : new Error(String(err || 'Error de sincronización'));
    console.warn(`Non-fatal Firestore listener notice [${path}]:`, errorObj.message);
    setListenerSyncWarning(path, errorObj.message);
    callbacks.onWarning?.(path, errorObj);
  };

  const trackQuerySnapMeta = (
    source: string,
    snap: { metadata: { fromCache: boolean }; docs: Array<{ metadata: { hasPendingWrites: boolean } }> }
  ) => {
    let pendingWriteDocCount = 0;
    for (const d of snap.docs) {
      if (d.metadata.hasPendingWrites) pendingWriteDocCount += 1;
    }
    updateListenerSyncMeta(source, {
      pendingWriteDocCount,
      fromCache: snap.metadata.fromCache,
    });
  };

  const unsubs: (() => void)[] = [];

  // 1. Config document
  unsubs.push(
    onSnapshot(
      doc(db, 'pos_config', 'main'),
      { includeMetadataChanges: true },
      (snap) => {
        updateListenerSyncMeta('pos_config', {
          pendingWriteDocCount: snap.metadata.hasPendingWrites ? 1 : 0,
          fromCache: snap.metadata.fromCache,
        });
        if (!snap.exists()) return;
        const d = snap.data();
        callbacks.onConfig({
          config: {
            name: d.name || DEFAULT_CONFIG.name,
            tagline: d.tagline || DEFAULT_CONFIG.tagline,
            address: d.address || DEFAULT_CONFIG.address,
            phone: typeof d.phone === 'string' ? d.phone : '',
            currency: d.currency || DEFAULT_CONFIG.currency,
            whatsappNumber: typeof d.whatsappNumber === 'string' ? d.whatsappNumber : '',
            receiptFooter: typeof d.receiptFooter === 'string' ? d.receiptFooter : DEFAULT_CONFIG.receiptFooter,
            suggestedTipPct: typeof d.suggestedTipPct === 'number' ? d.suggestedTipPct : DEFAULT_CONFIG.suggestedTipPct,
            autoLockMinutes: typeof d.autoLockMinutes === 'number' ? d.autoLockMinutes : 0,
          },
          nextOrderNumber: Number(d.nextOrderNumber) || 1,
          nextReceiptNumber: Number(d.nextReceiptNumber) || 1,
          permissions: buildRepairedPermissionsMatrix(d.permissions, DEFAULT_PERMISSIONS),
          authorizedEmails: Array.isArray(d.authorizedEmails)
            ? d.authorizedEmails
            : BOOTSTRAPPED_ADMIN_EMAIL
            ? [BOOTSTRAPPED_ADMIN_EMAIL]
            : [],
          ownerUid: String(d.ownerUid || user.uid),
        });
      },
      reportErr(OperationType.GET, 'pos_config/main')
    )
  );

  // 2. Products (bounded limit)
  unsubs.push(
    onSnapshot(
      query(collection(db, 'products'), orderBy('name', 'asc'), limit(WORKSPACE_PAGE_LIMITS.products)),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('products', snap);
        if (snap.empty) return;
        const items: SoftProduct[] = snap.docs.map(mapProductDoc);
        items.sort((a, b) => a.category.localeCompare(b.category, 'es') || a.name.localeCompare(b.name, 'es'));
        callbacks.onProducts(items);
      },
      reportErr(OperationType.LIST, 'products')
    )
  );

  // 3. Active Orders ONLY (where paid == false + bounded limit, excluding closed/canceled locally)
  let fallbackOrdersUnsub: (() => void) | null = null;
  let unorderedOrdersUnsub: (() => void) | null = null;
  const activeOrdersSpec = buildActiveOrdersQuerySpec(email, isBootstrapAdmin, WORKSPACE_PAGE_LIMITS.orders);

  const attachUnorderedOrdersFallback = () => {
    if (disposed || unorderedOrdersUnsub) return;
    unorderedOrdersUnsub = onSnapshot(
      scopedQuery('orders', undefined, WORKSPACE_PAGE_LIMITS.orders),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('orders', snap);
        callbacks.onOrders(filterActiveOrders(snap.docs.map(mapOrderDoc)));
      },
      reportErr(OperationType.LIST, 'orders')
    );
    unsubs.push(unorderedOrdersUnsub);
  };

  const attachOrdersFallback = () => {
    if (disposed || fallbackOrdersUnsub) return;
    fallbackOrdersUnsub = onSnapshot(
      scopedQuery('orders', 'updatedAt', WORKSPACE_PAGE_LIMITS.orders),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('orders', snap);
        callbacks.onOrders(filterActiveOrders(snap.docs.map(mapOrderDoc)));
      },
      (err) => {
        if (isMissingIndexError(err)) {
          attachUnorderedOrdersFallback();
          return;
        }
        reportErr(OperationType.LIST, 'orders')(err);
      }
    );
    unsubs.push(fallbackOrdersUnsub);
  };

  unsubs.push(
    onSnapshot(
      buildFirestoreQueryFromSpec(activeOrdersSpec),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('orders', snap);
        callbacks.onOrders(filterActiveOrders(snap.docs.map(mapOrderDoc)));
      },
      (err) => {
        if (isMissingIndexError(err)) {
          console.warn('Orders active index pending deployment; falling back to bounded query:', err.message);
          attachOrdersFallback();
          return;
        }
        reportErr(OperationType.LIST, 'orders')(err);
      }
    )
  );

  // 4. Sales (paginated recent page with limit + cursor metadata)
  let fallbackSalesUnsub: (() => void) | null = null;
  const handleSalesSnap = (snap: {
    metadata: { fromCache: boolean };
    docs: QueryDocumentSnapshot<DocumentData>[];
  }) => {
    trackQuerySnapMeta('sales', snap);
    const sales = snap.docs.map(mapSaleDoc);
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    const hasMore = snap.docs.length >= WORKSPACE_PAGE_LIMITS.sales;
    sales.sort((a, b) => a.paidAt.localeCompare(b.paidAt));
    callbacks.onSales(sales, { nextCursor: lastDoc, hasMore });
  };
  unsubs.push(
    onSnapshot(
      scopedQuery('sales', 'paidAt', WORKSPACE_PAGE_LIMITS.sales),
      { includeMetadataChanges: true },
      handleSalesSnap,
      (err) => {
        if (isMissingIndexError(err) && !disposed && !fallbackSalesUnsub) {
          fallbackSalesUnsub = onSnapshot(
            scopedQuery('sales', undefined, WORKSPACE_PAGE_LIMITS.sales),
            { includeMetadataChanges: true },
            handleSalesSnap,
            reportWarn('sales')
          );
          unsubs.push(fallbackSalesUnsub);
          return;
        }
        reportWarn('sales')(err);
      }
    )
  );

  // 5. Current Open Shift ONLY (where isOpen == true, limit(1)), falling back to latest closed shift one-shot when empty
  let fallbackShiftUnsub: (() => void) | null = null;
  let unorderedShiftUnsub: (() => void) | null = null;
  const openShiftSpec = buildOpenShiftQuerySpec(email, isBootstrapAdmin);

  const attachUnorderedShiftFallback = () => {
    if (disposed || unorderedShiftUnsub) return;
    unorderedShiftUnsub = onSnapshot(
      scopedQuery('shifts', undefined, 10),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('shifts', snap);
        if (snap.empty) return;
        const latest = selectActiveOrLatestShift(snap.docs.map(mapShiftDoc));
        if (latest) callbacks.onShift(latest);
      },
      reportErr(OperationType.LIST, 'shifts')
    );
    unsubs.push(unorderedShiftUnsub);
  };

  const attachShiftFallback = () => {
    if (disposed || fallbackShiftUnsub) return;
    fallbackShiftUnsub = onSnapshot(
      scopedQuery('shifts', 'openedAt', 5),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('shifts', snap);
        if (snap.empty) return;
        const latest = selectActiveOrLatestShift(snap.docs.map(mapShiftDoc));
        if (latest) callbacks.onShift(latest);
      },
      (err) => {
        if (isMissingIndexError(err)) {
          attachUnorderedShiftFallback();
          return;
        }
        reportErr(OperationType.LIST, 'shifts')(err);
      }
    );
    unsubs.push(fallbackShiftUnsub);
  };

  unsubs.push(
    onSnapshot(
      buildFirestoreQueryFromSpec(openShiftSpec),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('shifts', snap);
        if (!snap.empty) {
          const active = selectActiveOrLatestShift(snap.docs.map(mapShiftDoc));
          if (active) callbacks.onShift(active);
          return;
        }
        // No open shift currently: read latest shift one-shot so closed Corte Z state stays synchronized
        void getDocs(scopedQuery('shifts', 'openedAt', 1))
          .catch(() => getDocs(scopedQuery('shifts', undefined, 10)))
          .then((latestSnap) => {
            if (disposed || latestSnap.empty) return;
            const latestClosed = selectActiveOrLatestShift(latestSnap.docs.map(mapShiftDoc));
            if (latestClosed) callbacks.onShift(latestClosed);
          })
          .catch(() => undefined);
      },
      (err) => {
        if (isMissingIndexError(err)) {
          console.warn('Shifts active index pending deployment; falling back to bounded query:', err.message);
          attachShiftFallback();
          return;
        }
        reportErr(OperationType.LIST, 'shifts')(err);
      }
    )
  );

  // 6. Inventory (bounded limit + deterministic order)
  let fallbackInvUnsub: (() => void) | null = null;
  const attachInvFallback = () => {
    if (disposed || fallbackInvUnsub) return;
    fallbackInvUnsub = onSnapshot(
      scopedQuery('inventory', undefined, WORKSPACE_PAGE_LIMITS.inventory),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('inventory', snap);
        if (snap.empty) return;
        const map: Record<number, InventoryItem> = {};
        for (const d of snap.docs) {
          const x = d.data();
          const clave = Number(x.clave) || Number(d.id);
          if (!Number.isFinite(clave)) continue;
          map[clave] = {
            clave,
            descripcion: String(x.descripcion || ''),
            unidad: String(x.unidad || 'PZA'),
            categoria: String(x.categoria || 'GENERAL'),
            costo: Number(x.costo) || 0,
            stock: Number(x.stock) || 0,
            minStock: Number(x.minStock) || 0,
            ...(x.maxStock !== undefined && Number.isFinite(Number(x.maxStock)) && Number(x.maxStock) >= 0
              ? { maxStock: Number(x.maxStock) }
              : {}),
          };
        }
        callbacks.onInventory(map);
      },
      reportErr(OperationType.LIST, 'inventory')
    );
    unsubs.push(fallbackInvUnsub);
  };

  unsubs.push(
    onSnapshot(
      scopedQuery('inventory', 'clave', WORKSPACE_PAGE_LIMITS.inventory, 'asc'),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('inventory', snap);
        if (snap.empty) return;
        const map: Record<number, InventoryItem> = {};
        for (const d of snap.docs) {
          const x = d.data();
          const clave = Number(x.clave) || Number(d.id);
          if (!Number.isFinite(clave)) continue;
          map[clave] = {
            clave,
            descripcion: String(x.descripcion || ''),
            unidad: String(x.unidad || 'PZA'),
            categoria: String(x.categoria || 'GENERAL'),
            costo: Number(x.costo) || 0,
            stock: Number(x.stock) || 0,
            minStock: Number(x.minStock) || 0,
            ...(x.maxStock !== undefined && Number.isFinite(Number(x.maxStock)) && Number(x.maxStock) >= 0
              ? { maxStock: Number(x.maxStock) }
              : {}),
          };
        }
        callbacks.onInventory(map);
      },
      (err) => {
        if (isMissingIndexError(err)) {
          console.warn('Inventory clave index pending deployment; falling back to bounded query:', err.message);
          attachInvFallback();
          return;
        }
        reportErr(OperationType.LIST, 'inventory')(err);
      }
    )
  );

  // 7. Inventory Movements (bounded limit)
  let fallbackMovUnsub: (() => void) | null = null;
  const handleMovementsSnap = (snap: {
    metadata: { fromCache: boolean };
    docs: QueryDocumentSnapshot<DocumentData>[];
  }) => {
    trackQuerySnapMeta('inventory_movements', snap);
    const list = snap.docs.map(mapMovementDoc);
    list.sort((a, b) => a.at.localeCompare(b.at));
    callbacks.onMovements(list);
  };
  unsubs.push(
    onSnapshot(
      scopedQuery('inventory_movements', 'at', WORKSPACE_PAGE_LIMITS.inventoryMovements),
      { includeMetadataChanges: true },
      handleMovementsSnap,
      (err) => {
        if (isMissingIndexError(err) && !disposed && !fallbackMovUnsub) {
          fallbackMovUnsub = onSnapshot(
            scopedQuery('inventory_movements', undefined, WORKSPACE_PAGE_LIMITS.inventoryMovements),
            { includeMetadataChanges: true },
            handleMovementsSnap,
            reportWarn('inventory_movements')
          );
          unsubs.push(fallbackMovUnsub);
          return;
        }
        reportWarn('inventory_movements')(err);
      }
    )
  );

  // 8. Staff Users (bounded limit)
  unsubs.push(
    onSnapshot(
      scopedQuery('staff_users', undefined, WORKSPACE_PAGE_LIMITS.staffUsers),
      { includeMetadataChanges: true },
      (snap) => {
        trackQuerySnapMeta('staff_users', snap);
        if (snap.empty) return;
        const users: PosUser[] = snap.docs.map((d) => {
          const x = d.data();
          const hasHash = typeof x.pinHash === 'string' && x.pinHash.length > 0;
          const legacyPlain = !hasHash ? String(x.pin || '').trim() : '';
          return {
            id: String(x.id || d.id),
            name: String(x.name || ''),
            role: (x.role as UserRole) || 'mesero',
            avatar: String(x.avatar || 'OP'),
            pin: '****',
            pinHash: hasHash ? String(x.pinHash) : undefined,
            mustChangePin: Boolean(x.mustChangePin) || legacyPlain === '0000',
            area: String(x.area || 'Salón'),
            email: x.email ? String(x.email) : undefined,
          };
        });
        callbacks.onUsers(users);
      },
      reportErr(OperationType.LIST, 'staff_users')
    )
  );

  // 9. Staff Clock (bounded limit)
  let fallbackClockUnsub: (() => void) | null = null;
  const handleClockSnap = (snap: {
    metadata: { fromCache: boolean };
    docs: QueryDocumentSnapshot<DocumentData>[];
  }) => {
    trackQuerySnapMeta('staff_clock', snap);
    const list: TimeClockRecord[] = snap.docs.map((d) => {
      const x = d.data();
      return {
        id: String(x.id || d.id),
        userId: String(x.userId || ''),
        userName: String(x.userName || ''),
        role: String(x.role || 'mesero'),
        clockIn: tsToIso(x.clockIn),
        clockOut: x.clockOut ? tsToIso(x.clockOut) : undefined,
        status: x.status === 'finalizado' ? 'finalizado' : 'activo',
      };
    });
    list.sort((a, b) => b.clockIn.localeCompare(a.clockIn));
    callbacks.onClock(list);
  };
  unsubs.push(
    onSnapshot(
      scopedQuery('staff_clock', 'clockIn', WORKSPACE_PAGE_LIMITS.staffClock),
      { includeMetadataChanges: true },
      handleClockSnap,
      (err) => {
        if (isMissingIndexError(err) && !disposed && !fallbackClockUnsub) {
          fallbackClockUnsub = onSnapshot(
            scopedQuery('staff_clock', undefined, WORKSPACE_PAGE_LIMITS.staffClock),
            { includeMetadataChanges: true },
            handleClockSnap,
            reportWarn('staff_clock')
          );
          unsubs.push(fallbackClockUnsub);
          return;
        }
        reportWarn('staff_clock')(err);
      }
    )
  );

  // 10. Audit Logs (bounded limit)
  let fallbackAuditUnsub: (() => void) | null = null;
  const handleAuditSnap = (snap: {
    metadata: { fromCache: boolean };
    docs: QueryDocumentSnapshot<DocumentData>[];
  }) => {
    trackQuerySnapMeta('audit_logs', snap);
    const list = snap.docs.map(mapAuditDoc);
    list.sort((a, b) => a.at.localeCompare(b.at));
    callbacks.onAudit(list);
  };
  unsubs.push(
    onSnapshot(
      scopedQuery('audit_logs', 'at', WORKSPACE_PAGE_LIMITS.auditLogs),
      { includeMetadataChanges: true },
      handleAuditSnap,
      (err) => {
        if (isMissingIndexError(err) && !disposed && !fallbackAuditUnsub) {
          fallbackAuditUnsub = onSnapshot(
            scopedQuery('audit_logs', undefined, WORKSPACE_PAGE_LIMITS.auditLogs),
            { includeMetadataChanges: true },
            handleAuditSnap,
            reportWarn('audit_logs')
          );
          unsubs.push(fallbackAuditUnsub);
          return;
        }
        reportWarn('audit_logs')(err);
      }
    )
  );

  return () => {
    disposed = true;
    for (const unsub of unsubs) unsub();
    resetListenerSyncMeta();
  };
}

export function subscribePublicMenuProducts(
  onProducts: (products: SoftProduct[]) => void
): () => void {
  const q = query(
    collection(db, 'products'),
    where('saleEnabled', '==', true),
    limit(WORKSPACE_PAGE_LIMITS.publicProducts)
  );
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) return;
      onProducts(snap.docs.map(mapProductDoc));
    },
    (error) => {
      // Fallback gracefully to static restaurantMenu data if offline or not yet seeded
      console.warn('MenuView public sync notice:', error.message);
    }
  );
}

function mapMenuSectionDoc(d: QueryDocumentSnapshot<DocumentData>): MenuSectionConfig {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    title: String(x.title || 'Sección'),
    ...(typeof x.part === 'string' && x.part.trim() ? { part: x.part.trim() } : {}),
    ...(typeof x.note === 'string' && x.note.trim() ? { note: x.note.trim() } : {}),
    sortOrder: typeof x.sortOrder === 'number' ? x.sortOrder : 99,
    active: x.active !== false,
  };
}

export function subscribePublicMenuSections(
  onSections: (sections: MenuSectionConfig[]) => void
): () => void {
  const q = query(collection(db, 'menu_sections'), where('active', '==', true), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const mapped = snap.docs.map(mapMenuSectionDoc).sort((a, b) => a.sortOrder - b.sortOrder);
      onSections(mapped);
    },
    () => undefined
  );
}

export function subscribeAdminMenuSections(
  onSections: (sections: MenuSectionConfig[]) => void
): () => void {
  const q = query(collection(db, 'menu_sections'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const mapped = snap.docs.map(mapMenuSectionDoc).sort((a, b) => a.sortOrder - b.sortOrder);
      onSections(mapped);
    },
    () => undefined
  );
}

export async function fsSaveMenuSection(
  section: MenuSectionConfig,
  user: User,
  workspaceOwnerUid: string,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[]
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Guardar sección ${section.title}`);
  const secId = sanitizeFirestoreId(section.id, 'sec').slice(0, 64);
  const secRef = doc(db, 'menu_sections', secId);
  const audRef = doc(db, 'audit_logs', sanitizeFirestoreId(auditEntry.id, 'aud'));

  const buildSecPayload = (ownerUid: string): Record<string, unknown> => {
    const p: Record<string, unknown> = {
      id: secId,
      title: boundStr(section.title, 80, 'Sección'),
      sortOrder: Math.min(1000, Math.max(0, Math.round(Number(section.sortOrder) || 0))),
      active: section.active !== false,
      ownerUid: sanitizeFirestoreId(ownerUid, 'usr'),
      updatedAt: serverTimestamp(),
    };
    if (section.part && section.part.trim()) p.part = boundStr(section.part, 60);
    if (section.note && section.note.trim()) p.note = boundStr(section.note, 160);
    return p;
  };

  const finishUpload = beginPendingUpload(`Guardar sección ${secId}`);
  try {
    await runTransaction(db, async (tx) => {
      const existing = await tx.get(secRef);
      const preservedOwner = existing.exists()
        ? String(existing.data().ownerUid || workspaceOwnerUid || user.uid)
        : workspaceOwnerUid || user.uid;
      tx.set(secRef, buildSecPayload(preservedOwner));
      tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `menu_sections/${secId}`);
  } finally {
    finishUpload();
  }
}

export async function fsDeleteMenuSection(
  sectionId: string,
  user: User,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[]
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Eliminar sección ${sectionId}`);
  const secId = sanitizeFirestoreId(sectionId, 'sec').slice(0, 64);
  const secRef = doc(db, 'menu_sections', secId);
  const audRef = doc(db, 'audit_logs', sanitizeFirestoreId(auditEntry.id, 'aud'));
  const finishUpload = beginPendingUpload(`Eliminar sección ${secId}`);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(secRef);
      if (snap.exists()) {
        tx.delete(secRef);
      }
      tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `menu_sections/${secId}`);
  } finally {
    finishUpload();
  }
}

export async function fsRefreshProductsFromServer(isSignedInUser: boolean): Promise<SoftProduct[]> {
  const q = isSignedInUser
    ? query(collection(db, 'products'), limit(WORKSPACE_PAGE_LIMITS.products))
    : query(
        collection(db, 'products'),
        where('saleEnabled', '==', true),
        limit(WORKSPACE_PAGE_LIMITS.publicProducts)
      );
  const snap = await getDocsFromServer(q);
  return snap.docs.map(mapProductDoc);
}

// -----------------------------------------------------------------------------
// Cursor-Based Pagination Helpers (On-Demand History & Large Collection Fetching)
// -----------------------------------------------------------------------------

export async function fsFetchSalesPage(
  user: User,
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<Sale>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options?.pageSize, 50);
  const spec = buildPaginatedCollectionQuerySpec('sales', email, isBootstrapAdmin, 'paidAt', 'desc', pageSize);
  try {
    const snap = await getDocs(buildFirestoreQueryFromSpec(spec, options?.cursor || null));
    const items = snap.docs.map(mapSaleDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error) && !options?.cursor) {
      try {
        const fallbackQ = isBootstrapAdmin
          ? query(collection(db, 'sales'), limit(pageSize))
          : query(collection(db, 'sales'), where('authorizedEmails', 'array-contains', email), limit(pageSize));
        const fallbackSnap = await getDocs(fallbackQ);
        const items = fallbackSnap.docs.map(mapSaleDoc).sort((a, b) => b.paidAt.localeCompare(a.paidAt));
        return { items, nextCursor: null, hasMore: false };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'sales');
        return { items: [], nextCursor: null, hasMore: false };
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'sales');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchClosedOrdersPage(
  user: User,
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<Order>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options?.pageSize, 50);
  const spec = buildPaginatedCollectionQuerySpec(
    'orders',
    email,
    isBootstrapAdmin,
    'updatedAt',
    'desc',
    pageSize,
    [{ field: 'paid', op: '==', value: true }]
  );
  try {
    const snap = await getDocs(buildFirestoreQueryFromSpec(spec, options?.cursor || null));
    const items = snap.docs.map(mapOrderDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error) && !options?.cursor) {
      try {
        const fallbackQ = isBootstrapAdmin
          ? query(collection(db, 'orders'), limit(pageSize))
          : query(collection(db, 'orders'), where('authorizedEmails', 'array-contains', email), limit(pageSize));
        const fallbackSnap = await getDocs(fallbackQ);
        const items = fallbackSnap.docs
          .map(mapOrderDoc)
          .filter((o) => o.paid)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return { items, nextCursor: null, hasMore: false };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'orders');
        return { items: [], nextCursor: null, hasMore: false };
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'orders');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

function buildLocalDayRangeTimestamps(dateFrom?: string, dateTo?: string): {
  startTs: Timestamp | null;
  endTs: Timestamp | null;
} {
  let startTs: Timestamp | null = null;
  let endTs: Timestamp | null = null;
  if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    const [y, m, d] = dateFrom.split('-').map(Number);
    startTs = Timestamp.fromDate(new Date(y, m - 1, d, 0, 0, 0, 0));
  }
  if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    const [y, m, d] = dateTo.split('-').map(Number);
    endTs = Timestamp.fromDate(new Date(y, m - 1, d, 23, 59, 59, 999));
  }
  return { startTs, endTs };
}

export async function fsFetchOrdersByDateRange(
  user: User,
  options: {
    dateFrom?: string;
    dateTo?: string;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    pageSize?: number;
  }
): Promise<PaginatedResult<Order>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options.pageSize, 80);
  const { startTs, endTs } = buildLocalDayRangeTimestamps(options.dateFrom, options.dateTo);

  const constraints: QueryConstraint[] = [];
  if (!isBootstrapAdmin && email) {
    constraints.push(where('authorizedEmails', 'array-contains', email));
  }
  if (startTs) constraints.push(where('updatedAt', '>=', startTs));
  if (endTs) constraints.push(where('updatedAt', '<=', endTs));
  constraints.push(orderBy('updatedAt', 'desc'));
  if (options.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize));

  try {
    const snap = await getDocs(query(collection(db, 'orders'), ...constraints));
    const items = snap.docs.map(mapOrderDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error)) {
      return fsFetchClosedOrdersPage(user, { cursor: options.cursor, pageSize });
    }
    handleFirestoreError(error, OperationType.LIST, 'orders');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchSalesByDateRange(
  user: User,
  options: {
    dateFrom?: string;
    dateTo?: string;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    pageSize?: number;
  }
): Promise<PaginatedResult<Sale>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options.pageSize, 80);
  const { startTs, endTs } = buildLocalDayRangeTimestamps(options.dateFrom, options.dateTo);

  const constraints: QueryConstraint[] = [];
  if (!isBootstrapAdmin && email) {
    constraints.push(where('authorizedEmails', 'array-contains', email));
  }
  if (startTs) constraints.push(where('paidAt', '>=', startTs));
  if (endTs) constraints.push(where('paidAt', '<=', endTs));
  constraints.push(orderBy('paidAt', 'desc'));
  if (options.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize));

  try {
    const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
    const items = snap.docs.map(mapSaleDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error)) {
      return fsFetchSalesPage(user, { cursor: options.cursor, pageSize });
    }
    handleFirestoreError(error, OperationType.LIST, 'sales');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchInventoryMovementsPage(
  user: User,
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<InventoryMovement>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options?.pageSize, 50);
  const spec = buildPaginatedCollectionQuerySpec('inventory_movements', email, isBootstrapAdmin, 'at', 'desc', pageSize);
  try {
    const snap = await getDocs(buildFirestoreQueryFromSpec(spec, options?.cursor || null));
    const items = snap.docs.map(mapMovementDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error) && !options?.cursor) {
      try {
        const fallbackQ = isBootstrapAdmin
          ? query(collection(db, 'inventory_movements'), limit(pageSize))
          : query(collection(db, 'inventory_movements'), where('authorizedEmails', 'array-contains', email), limit(pageSize));
        const fallbackSnap = await getDocs(fallbackQ);
        const items = fallbackSnap.docs.map(mapMovementDoc).sort((a, b) => b.at.localeCompare(a.at));
        return { items, nextCursor: null, hasMore: false };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'inventory_movements');
        return { items: [], nextCursor: null, hasMore: false };
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'inventory_movements');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchAuditLogsPage(
  user: User,
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<AuditLogEntry>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options?.pageSize, 50);
  const spec = buildPaginatedCollectionQuerySpec('audit_logs', email, isBootstrapAdmin, 'at', 'desc', pageSize);
  try {
    const snap = await getDocs(buildFirestoreQueryFromSpec(spec, options?.cursor || null));
    const items = snap.docs.map(mapAuditDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    if (isMissingIndexError(error) && !options?.cursor) {
      try {
        const fallbackQ = isBootstrapAdmin
          ? query(collection(db, 'audit_logs'), limit(pageSize))
          : query(collection(db, 'audit_logs'), where('authorizedEmails', 'array-contains', email), limit(pageSize));
        const fallbackSnap = await getDocs(fallbackQ);
        const items = fallbackSnap.docs.map(mapAuditDoc).sort((a, b) => b.at.localeCompare(a.at));
        return { items, nextCursor: null, hasMore: false };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'audit_logs');
        return { items: [], nextCursor: null, hasMore: false };
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'audit_logs');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchProductsPage(
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<SoftProduct>> {
  const pageSize = normalizePageSize(options?.pageSize, 100);
  const constraints: QueryConstraint[] = [orderBy('name', 'asc')];
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize));
  try {
    const snap = await getDocs(query(collection(db, 'products'), ...constraints));
    const items = snap.docs.map(mapProductDoc);
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'products');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export async function fsFetchInventoryPage(
  user: User,
  options?: { cursor?: QueryDocumentSnapshot<DocumentData> | null; pageSize?: number }
): Promise<PaginatedResult<InventoryItem>> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const pageSize = normalizePageSize(options?.pageSize, 100);
  const spec = buildPaginatedCollectionQuerySpec('inventory', email, isBootstrapAdmin, 'clave', 'asc', pageSize);
  try {
    const snap = await getDocs(buildFirestoreQueryFromSpec(spec, options?.cursor || null));
    const items: InventoryItem[] = snap.docs.map((d) => {
      const x = d.data();
      return {
        clave: Number(x.clave) || Number(d.id) || 0,
        descripcion: String(x.descripcion || ''),
        unidad: String(x.unidad || 'PZA'),
        categoria: String(x.categoria || 'GENERAL'),
        costo: Number(x.costo) || 0,
        stock: Number(x.stock) || 0,
        minStock: Number(x.minStock) || 0,
        ...(x.maxStock !== undefined && Number.isFinite(Number(x.maxStock)) && Number(x.maxStock) >= 0
          ? { maxStock: Number(x.maxStock) }
          : {}),
      };
    });
    const nextCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return { items, nextCursor, hasMore: snap.docs.length >= pageSize };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'inventory');
    return { items: [], nextCursor: null, hasMore: false };
  }
}

export function subscribeShiftSalesWindow(
  user: User,
  windowStartIso: string,
  onSales: (sales: Sale[]) => void,
  onWarning?: (err: Error) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(
    BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL
  );
  const startDate = new Date(windowStartIso);
  const startMs = Number.isNaN(startDate.getTime()) ? 0 : startDate.getTime();
  const startTs = Timestamp.fromDate(new Date(startMs));

  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const baseConstraints: QueryConstraint[] = [];
  if (!isBootstrapAdmin && email) {
    baseConstraints.push(where('authorizedEmails', 'array-contains', email));
  }

  const primaryQuery = query(
    collection(db, 'sales'),
    ...baseConstraints,
    where('paidAt', '>=', startTs),
    orderBy('paidAt', 'desc'),
    limit(500)
  );

  const emitSnap = (docs: QueryDocumentSnapshot<DocumentData>[], fromCache: boolean) => {
    let pendingWriteDocCount = 0;
    for (const d of docs) {
      if (d.metadata.hasPendingWrites) pendingWriteDocCount += 1;
    }
    updateListenerSyncMeta('sales_shift_window', {
      pendingWriteDocCount,
      fromCache,
    });
    const list = docs
      .map(mapSaleDoc)
      .filter((s) => {
        const ms = new Date(s.paidAt).getTime();
        return Number.isFinite(ms) && ms >= startMs;
      })
      .sort((a, b) => a.paidAt.localeCompare(b.paidAt) || a.id.localeCompare(b.id));
    onSales(list);
  };

  const unsubPrimary = onSnapshot(
    primaryQuery,
    { includeMetadataChanges: true },
    (snap) => {
      emitSnap(snap.docs, snap.metadata.fromCache);
    },
    (err) => {
      if (isMissingIndexError(err) && !disposed && !fallbackUnsub) {
        const fallbackQ = query(collection(db, 'sales'), ...baseConstraints, limit(500));
        fallbackUnsub = onSnapshot(
          fallbackQ,
          { includeMetadataChanges: true },
          (snap) => emitSnap(snap.docs, snap.metadata.fromCache),
          (fallbackErr) => {
            const errorObj =
              fallbackErr instanceof Error ? fallbackErr : new Error(String(fallbackErr));
            onWarning?.(errorObj);
          }
        );
        return;
      }
      const errorObj = err instanceof Error ? err : new Error(String(err));
      onWarning?.(errorObj);
    }
  );

  return () => {
    disposed = true;
    unsubPrimary();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export interface SalesHistoryRangeResult {
  items: Sale[];
  complete: boolean;
  pagesFetched: number;
  fallbackUsed: boolean;
}

export async function fetchSalesHistorySince(
  user: User,
  cutoffIso: string,
  options?: { pageSize?: number; maxPages?: number }
): Promise<SalesHistoryRangeResult> {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(
    BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL
  );
  const pageSize = normalizePageSize(options?.pageSize, 200);
  const maxPages = Math.max(1, Math.min(20, options?.maxPages ?? 10));

  const cutoffDate = new Date(cutoffIso);
  const cutoffMs = Number.isNaN(cutoffDate.getTime()) ? 0 : cutoffDate.getTime();
  const cutoffTs = Timestamp.fromDate(new Date(cutoffMs));

  const baseConstraints: QueryConstraint[] = [];
  if (!isBootstrapAdmin && email) {
    baseConstraints.push(where('authorizedEmails', 'array-contains', email));
  }

  const collected = new Map<string, Sale>();
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  let pagesFetched = 0;
  let hasMore = false;

  try {
    for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
      const constraints: QueryConstraint[] = [
        ...baseConstraints,
        where('paidAt', '>=', cutoffTs),
        orderBy('paidAt', 'desc'),
      ];
      if (cursor) constraints.push(startAfter(cursor));
      constraints.push(limit(pageSize));

      const snap = await getDocs(query(collection(db, 'sales'), ...constraints));
      pagesFetched += 1;
      for (const d of snap.docs) {
        const mapped = mapSaleDoc(d);
        collected.set(mapped.id, mapped);
      }

      if (snap.docs.length < pageSize) {
        hasMore = false;
        break;
      }
      cursor = snap.docs[snap.docs.length - 1];
      hasMore = true;
    }

    const items = Array.from(collected.values()).sort(
      (a, b) => a.paidAt.localeCompare(b.paidAt) || a.id.localeCompare(b.id)
    );
    return {
      items,
      complete: !hasMore,
      pagesFetched,
      fallbackUsed: false,
    };
  } catch (error) {
    if (isMissingIndexError(error) && pagesFetched === 0) {
      const fallbackSnap = await getDocs(
        query(collection(db, 'sales'), ...baseConstraints, limit(250))
      );
      const items = fallbackSnap.docs
        .map(mapSaleDoc)
        .filter((s) => {
          const ms = new Date(s.paidAt).getTime();
          return Number.isFinite(ms) && ms >= cutoffMs;
        })
        .sort((a, b) => a.paidAt.localeCompare(b.paidAt) || a.id.localeCompare(b.id));
      return {
        items,
        complete: fallbackSnap.docs.length < 250,
        pagesFetched: 1,
        fallbackUsed: true,
      };
    }
    throw error;
  }
}

export async function fsFetchAllInventorySnapshot(
  user: User,
  maxPages = 6
): Promise<{ inventory: Record<number, InventoryItem>; complete: boolean }> {
  const safeMaxPages = Math.max(1, Math.min(20, maxPages));
  const map: Record<number, InventoryItem> = {};
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  let hasMore = false;

  for (let i = 0; i < safeMaxPages; i += 1) {
    const page = await fsFetchInventoryPage(user, { cursor, pageSize: 200 });
    for (const item of page.items) {
      if (Number.isFinite(item.clave)) {
        map[item.clave] = item;
      }
    }
    cursor = page.nextCursor;
    hasMore = page.hasMore;
    if (!hasMore || !cursor) break;
  }

  return { inventory: map, complete: !hasMore };
}


// -----------------------------------------------------------------------------
// Atomic Write Helpers (every critical mutation wrapped in runTransaction)
// -----------------------------------------------------------------------------

export async function fsSaveProduct(
  prod: SoftProduct,
  user: User,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[],
  workspaceOwnerUid: string
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Guardar producto ${prod.name}`);
  const prodId = sanitizeFirestoreId(prod.key, 'prod').slice(0, 64);
  const path = `products/${prodId}`;
  const prodRef = doc(db, 'products', prodId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Guardar producto ${prod.name}`);
  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(prodRef);
      const preservedOwnerUid = existingSnap.exists()
        ? String(existingSnap.data().ownerUid || workspaceOwnerUid || user.uid)
        : sanitizeFirestoreId(workspaceOwnerUid || user.uid, 'usr');

      tx.set(prodRef, buildProductPayload(prod, preservedOwnerUid));
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  } finally {
    finishUpload();
  }
}

export async function fsBatchUpdateProducts(
  products: SoftProduct[],
  user: User,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[],
  workspaceOwnerUid: string
): Promise<void> {
  assertPosPrimaryWriteAllowed('Actualizar lote de productos');
  const path = 'products';
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const finishUpload = beginPendingUpload(`Actualizar lote de ${products.length} productos`);
  try {
    if (products.length <= 200) {
      await runTransaction(db, async (tx) => {
        for (const prod of products) {
          const prodId = sanitizeFirestoreId(prod.key, 'prod').slice(0, 64);
          tx.set(
            doc(db, 'products', prodId),
            buildProductPayload(prod, workspaceOwnerUid || user.uid)
          );
        }
        tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      });
      return;
    }

    const chunkSize = 400;
    for (let i = 0; i < products.length; i += chunkSize) {
      const slice = products.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const prod of slice) {
        const prodId = sanitizeFirestoreId(prod.key, 'prod').slice(0, 64);
        batch.set(
          doc(db, 'products', prodId),
          buildProductPayload(prod, workspaceOwnerUid || user.uid)
        );
      }
      if (i + chunkSize >= products.length) {
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  } finally {
    finishUpload();
  }
}

export async function fsDeleteProduct(
  prodKey: string,
  user: User,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[]
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Eliminar producto ${prodKey}`);
  const prodId = sanitizeFirestoreId(prodKey, 'prod');
  const path = `products/${prodId}`;
  const prodRef = doc(db, 'products', prodId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Eliminar producto ${prodId}`);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(prodRef);
      if (snap.exists()) {
        tx.delete(prodRef);
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  } finally {
    finishUpload();
  }
}

function isOfflineTransactionError(error: unknown): boolean {
  return isTransientNetworkError(error);
}

export async function fsSaveOrder(
  order: Order,
  isNew: boolean,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<number> {
  assertPosPrimaryWriteAllowed(`Guardar comanda #${order.number}`);
  if (!isNew) {
    await fsUpdateOrder(order, user, authorizedEmails, auditEntry);
    return order.number;
  }
  const ordId = sanitizeFirestoreId(order.id, 'ord');
  const path = `orders/${ordId}`;
  const ordRef = doc(db, 'orders', ordId);
  const cfgRef = doc(db, 'pos_config', 'main');
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Guardar comanda #${order.number}`);
  try {
    const assignedNumber = await runTransaction(db, async (tx) => {
      const [ordSnap, cfgSnap] = await Promise.all([tx.get(ordRef), tx.get(cfgRef)]);
      if (ordSnap.exists()) {
        const cur = ordSnap.data();
        if (cur.paid === true || cur.status === 'closed') {
          throw new Error('ORDER_CLOSED:La cuenta ya fue cerrada o cobrada en otra terminal.');
        }
        return Number(cur.number) || order.number;
      }

      const nextNum = cfgSnap.exists()
        ? Math.max(1, Math.round(Number(cfgSnap.data().nextOrderNumber) || order.number || 1))
        : Math.max(1, Math.round(Number(order.number) || 1));

      const orderWithNum: Order = { ...order, number: nextNum };
      tx.set(ordRef, buildOrderPayload(orderWithNum, user.uid, authorizedEmails, true));
      if (cfgSnap.exists()) {
        tx.update(cfgRef, {
          nextOrderNumber: nextNum + 1,
          updatedAt: serverTimestamp(),
        });
      }
      const syncedAudit: AuditLogEntry = {
        ...auditEntry,
        detail: auditEntry.detail.replace(`#${order.number}`, `#${nextNum}`),
      };
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(syncedAudit, user.uid, authorizedEmails));
      return nextNum;
    });
    return assignedNumber;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ORDER_CLOSED:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.set(ordRef, buildOrderPayload(order, user.uid, authorizedEmails, true));
        batch.update(cfgRef, {
          nextOrderNumber: increment(1),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return order.number;
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.CREATE, path);
        return order.number;
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
    return order.number;
  } finally {
    finishUpload();
  }
}

export async function fsUpdateOrder(
  order: Order,
  user: User,
  authorizedEmails: string[],
  auditEntry?: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Actualizar comanda #${order.number}`);
  const ordId = sanitizeFirestoreId(order.id, 'ord');
  const path = `orders/${ordId}`;
  const ordRef = doc(db, 'orders', ordId);
  const updatePayload: Record<string, unknown> = {
    service: order.service,
    location: boundStr(order.location, 40, '1'),
    table: boundStr(order.table || order.location, 40, '1'),
    waiter: boundStr(order.waiter, 80, 'Staff'),
    note: boundStr(order.note, 300),
    items: sanitizeOrderItemsForFirestore(order.items),
    totalCents: Math.max(0, Math.round(Number(order.totalCents) || 0)),
    discountCents: Math.max(0, Math.round(Number(order.discountCents) || 0)),
    priority: order.priority === 'alta' ? 'alta' : 'normal',
    status: order.status,
    paid: Boolean(order.paid),
    updatedAt: serverTimestamp(),
  };
  if (order.customer) {
    updatePayload.customer = {
      name: boundStr(order.customer.name, 80),
      phone: boundStr(order.customer.phone, 30),
      address: boundStr(order.customer.address, 200),
      reference: boundStr(order.customer.reference, 120),
    };
  }

  const finishUpload = beginPendingUpload(`Actualizar comanda #${order.number}`);
  try {
    await runTransaction(db, async (tx) => {
      const ordSnap = await tx.get(ordRef);
      if (!ordSnap.exists()) {
        throw new Error('ORDER_CLOSED:La cuenta ya no existe en Firestore.');
      }
      const cur = ordSnap.data();
      if (cur.paid === true || cur.status === 'closed') {
        throw new Error('ORDER_CLOSED:La cuenta ya fue cerrada o cobrada en otra terminal.');
      }
      tx.update(ordRef, updatePayload);
      if (auditEntry) {
        const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
        tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      }
    });
    if (order.digitalMenuOrderId) {
      void fsSyncOrderStatusToPublicTracker(order.digitalMenuOrderId, order.status).catch(
        () => undefined
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ORDER_CLOSED:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.update(ordRef, updatePayload);
        if (auditEntry) {
          const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
          batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        }
        await batch.commit();
        return;
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.UPDATE, path);
        return;
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  } finally {
    finishUpload();
  }
}

export async function fsSplitOrder(
  updatedOriginal: Order,
  splitOrder: Order,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<number> {
  assertPosPrimaryWriteAllowed(`Dividir cuenta #${updatedOriginal.number}`);
  const origId = sanitizeFirestoreId(updatedOriginal.id, 'ord');
  const newId = sanitizeFirestoreId(splitOrder.id, 'ord');
  const path = `orders/${origId}`;
  const origRef = doc(db, 'orders', origId);
  const cfgRef = doc(db, 'pos_config', 'main');
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Dividir cuenta #${updatedOriginal.number}`);
  try {
    const assignedNumber = await runTransaction(db, async (tx) => {
      const [origSnap, cfgSnap] = await Promise.all([tx.get(origRef), tx.get(cfgRef)]);
      if (origSnap.exists()) {
        const origData = origSnap.data();
        if (origData.paid === true || origData.status === 'closed') {
          throw new Error('ORDER_CLOSED:La orden original ya fue cerrada o cobrada.');
        }
      }
      const nextNum = cfgSnap.exists()
        ? Math.max(1, Math.round(Number(cfgSnap.data().nextOrderNumber) || splitOrder.number || 1))
        : Math.max(1, Math.round(Number(splitOrder.number) || 1));

      tx.update(origRef, {
        items: sanitizeOrderItemsForFirestore(updatedOriginal.items),
        totalCents: Math.max(0, Math.round(updatedOriginal.totalCents)),
        updatedAt: serverTimestamp(),
      });
      const syncedSplit: Order = { ...splitOrder, number: nextNum };
      tx.set(doc(db, 'orders', newId), buildOrderPayload(syncedSplit, user.uid, authorizedEmails, true));
      if (cfgSnap.exists()) {
        tx.update(cfgRef, {
          nextOrderNumber: nextNum + 1,
          updatedAt: serverTimestamp(),
        });
      }
      const syncedAudit: AuditLogEntry = {
        ...auditEntry,
        detail: auditEntry.detail.replace(`#${splitOrder.number}`, `#${nextNum}`),
      };
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(syncedAudit, user.uid, authorizedEmails));
      return nextNum;
    });
    return assignedNumber;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ORDER_CLOSED:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.update(origRef, {
          items: sanitizeOrderItemsForFirestore(updatedOriginal.items),
          totalCents: Math.max(0, Math.round(updatedOriginal.totalCents)),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'orders', newId), buildOrderPayload(splitOrder, user.uid, authorizedEmails, true));
        batch.update(cfgRef, {
          nextOrderNumber: increment(1),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return splitOrder.number;
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.WRITE, path);
        return splitOrder.number;
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
    return splitOrder.number;
  } finally {
    finishUpload();
  }
}

export async function fsCancelOrder(
  order: Order,
  isAdmin: boolean,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Cancelar comanda #${order.number}`);
  const ordId = sanitizeFirestoreId(order.id, 'ord');
  const path = `orders/${ordId}`;
  const ordRef = doc(db, 'orders', ordId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Cancelar comanda #${order.number}`);
  try {
    await runTransaction(db, async (tx) => {
      const ordSnap = await tx.get(ordRef);
      if (ordSnap.exists()) {
        const live = ordSnap.data();
        if (live.paid === true || live.status === 'closed') {
          throw new Error('ORDER_CLOSED:La cuenta ya fue cobrada o cerrada en otra terminal.');
        }
        if (isAdmin) {
          tx.delete(ordRef);
        } else {
          tx.update(ordRef, {
            status: 'closed',
            note: boundStr(`[CANCELADA: ${auditEntry.reason || 'Sin motivo'}] ${live.note || order.note || ''}`, 300),
            updatedAt: serverTimestamp(),
          });
        }
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ORDER_CLOSED:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        if (isAdmin) {
          batch.delete(ordRef);
        } else {
          batch.update(ordRef, {
            status: 'closed',
            note: boundStr(`[CANCELADA: ${auditEntry.reason || 'Sin motivo'}] ${order.note || ''}`, 300),
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return;
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.UPDATE, path);
        return;
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  } finally {
    finishUpload();
  }
}

export async function fsCloseAndPayOrder(
  updatedOrder: Order,
  sale: Sale,
  updatedShift: CashShift,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<{ assignedReceipt: string }> {
  assertPosPrimaryWriteAllowed(`Cobrar comanda #${updatedOrder.number}`);
  const ordId = sanitizeFirestoreId(updatedOrder.id, 'ord');
  const saleId = sanitizeFirestoreId(sale.id, 'sale');
  const shiftId = sanitizeFirestoreId(updatedShift.id, 'TURNO');
  const ordRef = doc(db, 'orders', ordId);
  const shiftRef = doc(db, 'shifts', shiftId);
  const cfgRef = doc(db, 'pos_config', 'main');
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const buildSalePayload = (receiptCode: string): Record<string, unknown> => {
    const salePayload: Record<string, unknown> = {
      id: saleId,
      receipt: boundStr(receiptCode, 40, 'BC-00001'),
      orderId: ordId,
      service: sale.service,
      location: boundStr(sale.location, 40, '1'),
      table: boundStr(sale.table || sale.location, 40, '1'),
      waiter: boundStr(sale.waiter, 80, 'Staff'),
      items: sanitizeOrderItemsForFirestore(sale.items),
      subtotalCents: Math.max(0, Math.round(sale.subtotalCents)),
      discountCents: Math.max(0, Math.round(sale.discountCents)),
      totalCents: Math.max(0, Math.round(sale.totalCents)),
      paymentMethod: sale.paymentMethod,
      paidAt: serverTimestamp(),
      ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
      authorizedEmails: ensureEmailList(authorizedEmails),
    };
    if (typeof sale.amountCash === 'number') salePayload.amountCash = Math.round(sale.amountCash);
    if (typeof sale.amountCard === 'number') salePayload.amountCard = Math.round(sale.amountCard);
    if (typeof sale.changeGiven === 'number') salePayload.changeGiven = Math.round(sale.changeGiven);
    return salePayload;
  };

  const totalDelta = Math.max(0, Math.round(sale.totalCents));
  let cashDelta = 0;
  let cardDelta = 0;
  let transferDelta = 0;
  if (sale.paymentMethod === 'efectivo') {
    cashDelta = totalDelta;
  } else if (sale.paymentMethod === 'tarjeta') {
    cardDelta = totalDelta;
  } else if (sale.paymentMethod === 'transferencia') {
    transferDelta = totalDelta;
  } else if (sale.paymentMethod === 'mixto') {
    cashDelta = Math.max(0, Math.round(sale.amountCash || 0));
    cardDelta = Math.max(0, Math.round(sale.amountCard || 0));
  }

  const finishUpload = beginPendingUpload(`Cobrar comanda #${updatedOrder.number}`);
  try {
    const saleRef = doc(db, 'sales', saleId);
    const assignedReceipt = await runTransaction(db, async (tx) => {
      const [ordSnap, saleSnap, shiftSnap, cfgSnap] = await Promise.all([
        tx.get(ordRef),
        tx.get(saleRef),
        tx.get(shiftRef),
        tx.get(cfgRef),
      ]);

      if (saleSnap.exists()) {
        throw new Error('ALREADY_PAID:Esta venta ya fue registrada en otro dispositivo.');
      }

      if (ordSnap.exists()) {
        const ordData = ordSnap.data();
        if (ordData.paid === true || ordData.status === 'closed') {
          throw new Error('ALREADY_PAID:Esta cuenta ya fue cobrada en otro dispositivo.');
        }
      }

      if (shiftSnap.exists() && shiftSnap.data().isOpen === false) {
        throw new Error('SHIFT_CLOSED:El turno de caja fue cerrado en otra terminal.');
      }

      const nextReceiptNum = cfgSnap.exists()
        ? Math.max(1, Math.round(Number(cfgSnap.data().nextReceiptNumber) || 1))
        : 1;
      const receiptCode = cfgSnap.exists()
        ? `BC-${String(nextReceiptNum).padStart(5, '0')}`
        : sale.receipt;

      if (ordSnap.exists()) {
        tx.update(ordRef, {
          items: sanitizeOrderItemsForFirestore(updatedOrder.items),
          status: 'closed',
          paid: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(
          ordRef,
          buildOrderPayload({ ...updatedOrder, status: 'closed', paid: true }, user.uid, authorizedEmails, true)
        );
      }
      tx.set(saleRef, buildSalePayload(receiptCode));

      if (shiftSnap.exists()) {
        const s = shiftSnap.data();
        tx.update(shiftRef, {
          cashSalesCents: Math.max(0, Math.round((Number(s.cashSalesCents) || 0) + cashDelta)),
          cardSalesCents: Math.max(0, Math.round((Number(s.cardSalesCents) || 0) + cardDelta)),
          transferSalesCents: Math.max(0, Math.round((Number(s.transferSalesCents) || 0) + transferDelta)),
          totalSalesCents: Math.max(0, Math.round((Number(s.totalSalesCents) || 0) + totalDelta)),
          expectedCashCents: Math.max(0, Math.round((Number(s.expectedCashCents) || 0) + cashDelta)),
        });
      }

      if (cfgSnap.exists()) {
        tx.update(cfgRef, {
          nextReceiptNumber: nextReceiptNum + 1,
          updatedAt: serverTimestamp(),
        });
      }

      const syncedAudit: AuditLogEntry = {
        ...auditEntry,
        detail: auditEntry.detail.replace(sale.receipt, receiptCode),
      };
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(syncedAudit, user.uid, authorizedEmails));
      return receiptCode;
    });

    if (updatedOrder.digitalMenuOrderId) {
      void fsSyncOrderStatusToPublicTracker(updatedOrder.digitalMenuOrderId, 'closed').catch(
        () => undefined
      );
    }

    return { assignedReceipt };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('ALREADY_PAID:') || error.message.startsWith('SHIFT_CLOSED:'))
    ) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.update(ordRef, {
          items: sanitizeOrderItemsForFirestore(updatedOrder.items),
          status: 'closed',
          paid: true,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'sales', saleId), buildSalePayload(sale.receipt));
        batch.update(shiftRef, {
          cashSalesCents: increment(cashDelta),
          cardSalesCents: increment(cardDelta),
          transferSalesCents: increment(transferDelta),
          totalSalesCents: increment(totalDelta),
          expectedCashCents: increment(cashDelta),
        });
        batch.update(cfgRef, {
          nextReceiptNumber: increment(1),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return { assignedReceipt: sale.receipt };
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.WRITE, `sales/${saleId}`);
        return { assignedReceipt: sale.receipt };
      }
    }
    handleFirestoreError(error, OperationType.WRITE, `sales/${saleId}`);
    return { assignedReceipt: sale.receipt };
  } finally {
    finishUpload();
  }
}

export async function fsCloseShift(
  shift: CashShift,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed('Cerrar turno de caja');
  const shiftId = sanitizeFirestoreId(shift.id, 'TURNO');
  const shiftRef = doc(db, 'shifts', shiftId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const audRef = doc(db, 'audit_logs', audId);
  const finishUpload = beginPendingUpload('Cerrar turno de caja');
  try {
    await runTransaction(db, async (tx) => {
      const shiftSnap = await tx.get(shiftRef);
      if (!shiftSnap.exists()) {
        throw new Error('SHIFT_NOT_FOUND:El turno no existe en Firestore.');
      }
      const liveShift = shiftSnap.data();
      if (liveShift.isOpen === false) {
        throw new Error('SHIFT_ALREADY_CLOSED:Este turno ya fue cerrado en otra terminal.');
      }
      const actualCents = Math.max(0, Math.round(Number(shift.actualCashCents) || 0));
      const liveExpectedCents = Math.max(0, Math.round(Number(liveShift.expectedCashCents) || 0));
      const liveDiffCents = actualCents - liveExpectedCents;

      tx.update(shiftRef, {
        isOpen: false,
        closedAt: serverTimestamp(),
        actualCashCents: actualCents,
        differenceCents: liveDiffCents,
        closedByUser: boundStr(shift.closedByUser, 80, 'Caja'),
      });
      tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('SHIFT_NOT_FOUND:') || error.message.startsWith('SHIFT_ALREADY_CLOSED:'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `shifts/${shiftId}`);
  } finally {
    finishUpload();
  }
}

export async function fsOpenNewShift(
  shift: CashShift,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed('Abrir turno de caja');
  const shiftId = sanitizeFirestoreId(shift.id, 'TURNO');
  const shiftRef = doc(db, 'shifts', shiftId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const audRef = doc(db, 'audit_logs', audId);
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);

  const finishUpload = beginPendingUpload('Abrir nuevo turno de caja');
  try {
    const openShiftSpec = buildOpenShiftQuerySpec(email, isBootstrapAdmin);
    let candidateOpenShiftRef: ReturnType<typeof doc> | null = null;
    try {
      const openSnap = await getDocs(buildFirestoreQueryFromSpec(openShiftSpec));
      if (!openSnap.empty) {
        candidateOpenShiftRef = openSnap.docs[0].ref;
      }
    } catch {
      // Index may still be warming; transaction still guards shiftRef directly
    }

    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(shiftRef);
      if (existingSnap.exists()) {
        throw new Error('SHIFT_ALREADY_OPEN:Este turno ya fue registrado en otra terminal.');
      }
      if (candidateOpenShiftRef && candidateOpenShiftRef.id !== shiftRef.id) {
        const activeSnap = await tx.get(candidateOpenShiftRef);
        if (activeSnap.exists() && activeSnap.data().isOpen === true) {
          throw new Error('SHIFT_ALREADY_OPEN:Ya existe un turno abierto en otra terminal.');
        }
      }
      tx.set(shiftRef, {
        id: shiftId,
        initialCashCents: Math.max(0, Math.round(shift.initialCashCents)),
        isOpen: true,
        openedAt: serverTimestamp(),
        cashSalesCents: 0,
        cardSalesCents: 0,
        transferSalesCents: 0,
        totalSalesCents: 0,
        expectedCashCents: Math.max(0, Math.round(shift.initialCashCents)),
        retirosCents: 0,
        depositosCents: 0,
        ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: ensureEmailList(authorizedEmails),
      });
      tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('SHIFT_ALREADY_OPEN:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `shifts/${shiftId}`);
  } finally {
    finishUpload();
  }
}

export async function fsCreateInventoryItem(
  item: InventoryItem,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Crear insumo #${item.clave}`);
  const itemId = sanitizeFirestoreId(String(item.clave), 'inv');
  const itemRef = doc(db, 'inventory', itemId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const finishUpload = beginPendingUpload(`Crear insumo #${item.clave}`);
  try {
    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(itemRef);
      if (existingSnap.exists()) {
        throw new Error(`ITEM_EXISTS:Ya existe un insumo registrado con la clave ${item.clave}.`);
      }
      tx.set(itemRef, {
        clave: Math.round(Number(item.clave) || 0),
        descripcion: boundStr(item.descripcion, 140, 'Insumo'),
        unidad: boundStr(item.unidad, 20, 'PZA'),
        categoria: boundStr(item.categoria, 80, 'GENERAL'),
        costo: Math.max(0, Number(item.costo) || 0),
        stock: Math.max(0, Number(item.stock) || 0),
        minStock: Math.max(0, Number(item.minStock) || 0),
        ...(item.maxStock !== undefined && Number.isFinite(Number(item.maxStock)) && Number(item.maxStock) >= 0
          ? { maxStock: Math.max(0, Number(item.maxStock)) }
          : {}),
        ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: ensureEmailList(authorizedEmails),
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ITEM_EXISTS:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `inventory/${itemId}`);
  } finally {
    finishUpload();
  }
}

export async function fsUpdateInventoryItemMetadata(
  item: InventoryItem,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Actualizar insumo #${item.clave}`);
  const itemId = sanitizeFirestoreId(String(item.clave), 'inv');
  const itemRef = doc(db, 'inventory', itemId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const finishUpload = beginPendingUpload(`Actualizar insumo #${item.clave}`);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists()) {
        throw new Error(`ITEM_NOT_FOUND:El insumo #${item.clave} ya no existe en inventario.`);
      }
      const snapData = snap.data() as Record<string, unknown>;
      if (needsInventorySchemaRepair(snapData)) {
        tx.set(
          itemRef,
          buildFullInventoryDocPayload({
            item,
            existingData: snapData,
            fallbackOwnerUid: sanitizeFirestoreId(user.uid, 'usr'),
            authorizedEmails: ensureEmailList(authorizedEmails),
            updatedAtValue: serverTimestamp(),
            includeMetadataFromItem: true,
          })
        );
      } else {
        tx.update(itemRef, {
          descripcion: boundStr(item.descripcion, 140, 'Insumo'),
          unidad: boundStr(item.unidad, 20, 'PZA'),
          categoria: boundStr(item.categoria, 80, 'GENERAL'),
          costo: Math.max(0, Number(item.costo) || 0),
          minStock: Math.max(0, Number(item.minStock) || 0),
          ...(item.maxStock !== undefined && Number.isFinite(Number(item.maxStock)) && Number(item.maxStock) >= 0
            ? { maxStock: Math.max(0, Number(item.maxStock)) }
            : {}),
          updatedAt: serverTimestamp(),
        });
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ITEM_NOT_FOUND:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${itemId}`);
  } finally {
    finishUpload();
  }
}

export async function fsDeleteInventoryItem(
  clave: number,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Eliminar insumo #${clave}`);
  const itemId = sanitizeFirestoreId(String(clave), 'inv');
  const itemRef = doc(db, 'inventory', itemId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const finishUpload = beginPendingUpload(`Eliminar insumo #${clave}`);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      if (snap.exists()) {
        tx.delete(itemRef);
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `inventory/${itemId}`);
  } finally {
    finishUpload();
  }
}

export async function fsSaveInventoryMovement(
  item: InventoryItem,
  movement: InventoryMovement | null,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry,
  options?: { updateCost?: boolean }
): Promise<number> {
  assertPosPrimaryWriteAllowed(`Movimiento inventario #${item.clave}`);
  const itemId = sanitizeFirestoreId(String(item.clave), 'inv');
  const itemRef = doc(db, 'inventory', itemId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const computeNextStock = (baseStock: number): number => {
    if (!movement) return baseStock;
    const qty = Math.max(0, Number(movement.qty) || 0);
    if (movement.type === 'entrada') return Math.max(0, baseStock + qty);
    if (movement.type === 'merma') return Math.max(0, baseStock - qty);
    return Math.max(0, qty);
  };

  const finishUpload = beginPendingUpload(`Movimiento inventario #${item.clave}`);
  try {
    const finalStock = await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists()) {
        throw new Error(`ITEM_NOT_FOUND:El insumo #${item.clave} ya no existe en inventario.`);
      }
      const snapData = snap.data() as Record<string, unknown>;
      const liveStock = Math.max(0, Number(snapData.stock) || 0);
      const nextStock = movement ? computeNextStock(liveStock) : Math.max(0, Number(item.stock) || liveStock);

      if (needsInventorySchemaRepair(snapData)) {
        tx.set(
          itemRef,
          buildFullInventoryDocPayload({
            item,
            existingData: snapData,
            fallbackOwnerUid: sanitizeFirestoreId(user.uid, 'usr'),
            authorizedEmails: ensureEmailList(authorizedEmails),
            updatedAtValue: serverTimestamp(),
            overrideStock: nextStock,
            overrideCost: options?.updateCost ? Math.max(0, Number(item.costo) || 0) : undefined,
          })
        );
      } else {
        const updatePayload: Record<string, unknown> = {
          stock: nextStock,
          minStock: Math.max(0, Number(item.minStock) || 0),
          ...(item.maxStock !== undefined && Number.isFinite(Number(item.maxStock)) && Number(item.maxStock) >= 0
            ? { maxStock: Math.max(0, Number(item.maxStock)) }
            : {}),
          updatedAt: serverTimestamp(),
        };
        if (options?.updateCost) {
          updatePayload.costo = Math.max(0, Number(item.costo) || 0);
        }
        tx.update(itemRef, updatePayload);
      }

      if (movement) {
        const movId = sanitizeFirestoreId(movement.id, 'mov');
        tx.set(doc(db, 'inventory_movements', movId), {
          id: movId,
          at: serverTimestamp(),
          clave: Math.round(Number(movement.clave) || 0),
          descripcion: boundStr(movement.descripcion, 140),
          type: movement.type,
          qty: Math.max(0, Number(movement.qty) || 0),
          costUnit: Math.max(0, Number(movement.costUnit) || 0),
          reason: boundStr(movement.reason, 200),
          user: boundStr(movement.user, 80),
          ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
          authorizedEmails: ensureEmailList(authorizedEmails),
        });
      }

      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      return nextStock;
    });
    return finalStock;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ITEM_NOT_FOUND:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        const updatePayload: Record<string, unknown> = {
          stock: Math.max(0, Number(item.stock) || 0),
          minStock: Math.max(0, Number(item.minStock) || 0),
          ...(item.maxStock !== undefined && Number.isFinite(Number(item.maxStock)) && Number(item.maxStock) >= 0
            ? { maxStock: Math.max(0, Number(item.maxStock)) }
            : {}),
          updatedAt: serverTimestamp(),
        };
        if (options?.updateCost) {
          updatePayload.costo = Math.max(0, Number(item.costo) || 0);
        }
        batch.update(itemRef, updatePayload);
        if (movement) {
          const movId = sanitizeFirestoreId(movement.id, 'mov');
          batch.set(doc(db, 'inventory_movements', movId), {
            id: movId,
            at: serverTimestamp(),
            clave: Math.round(Number(movement.clave) || 0),
            descripcion: boundStr(movement.descripcion, 140),
            type: movement.type,
            qty: Math.max(0, Number(movement.qty) || 0),
            costUnit: Math.max(0, Number(movement.costUnit) || 0),
            reason: boundStr(movement.reason, 200),
            user: boundStr(movement.user, 80),
            ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
            authorizedEmails: ensureEmailList(authorizedEmails),
          });
        }
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return Math.max(0, Number(item.stock) || 0);
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.UPDATE, `inventory/${itemId}`);
        return Math.max(0, Number(item.stock) || 0);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${itemId}`);
    return Math.max(0, Number(item.stock) || 0);
  } finally {
    finishUpload();
  }
}

export async function fsBatchMergeInventoryItems(
  items: InventoryItem[],
  user: User,
  auditEntry: AuditLogEntry,
  authorizedEmails: string[],
  workspaceOwnerUid: string
): Promise<void> {
  assertPosPrimaryWriteAllowed('Importar inventario');
  if (items.length === 0) return;
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const emails = ensureEmailList(authorizedEmails);
  const chunkSize = 150;

  const finishUpload = beginPendingUpload(`Importar ${items.length} insumos`);
  try {
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const isLastChunk = i + chunkSize >= items.length;
      await runTransaction(db, async (tx) => {
        const refs = slice.map((item) =>
          doc(db, 'inventory', sanitizeFirestoreId(String(item.clave), 'inv'))
        );
        const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));

        slice.forEach((item, idx) => {
          const ref = refs[idx];
          const snap = snaps[idx];
          const ownerUid = snap.exists()
            ? String(snap.data().ownerUid || workspaceOwnerUid || user.uid)
            : sanitizeFirestoreId(user.uid, 'usr');

          tx.set(ref, {
            clave: Math.round(Number(item.clave) || 0),
            descripcion: boundStr(item.descripcion, 140, 'Insumo'),
            unidad: boundStr(item.unidad, 20, 'PZA'),
            categoria: boundStr(item.categoria, 80, 'GENERAL'),
            costo: Math.max(0, Number(item.costo) || 0),
            stock: Math.max(0, Number(item.stock) || 0),
            minStock: Math.max(0, Number(item.minStock) || 0),
            ...(item.maxStock !== undefined && Number.isFinite(Number(item.maxStock)) && Number(item.maxStock) >= 0
              ? { maxStock: Math.max(0, Number(item.maxStock)) }
              : {}),
            ownerUid,
            authorizedEmails: emails,
            updatedAt: serverTimestamp(),
          });
        });

        if (isLastChunk) {
          tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, emails));
        }
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'inventory');
  } finally {
    finishUpload();
  }
}

export async function fsSaveStaffUser(
  staffUser: PosUser,
  user: User,
  authorizedEmails: string[],
  workspaceOwnerUid: string,
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Guardar usuario ${staffUser.name}`);
  const staffId = sanitizeFirestoreId(staffUser.id, 'usr');
  const staffRef = doc(db, 'staff_users', staffId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Guardar usuario ${staffUser.name}`);
  try {
    let resolvedPinHash = typeof staffUser.pinHash === 'string' ? staffUser.pinHash.trim() : '';
    let resolvedMustChangePin = Boolean(staffUser.mustChangePin);

    if (isValidFourDigitPin(staffUser.pin)) {
      resolvedPinHash = await hashPin(staffUser.pin);
      resolvedMustChangePin = isWeakDefaultPin(staffUser.pin);
    } else if (!resolvedPinHash) {
      throw new Error('El operador requiere un PIN numérico válido de 4 dígitos.');
    }

    await runTransaction(db, async (tx) => {
      const existingSnap = await tx.get(staffRef);
      const preservedOwner = existingSnap.exists()
        ? String(existingSnap.data().ownerUid || workspaceOwnerUid || user.uid)
        : sanitizeFirestoreId(workspaceOwnerUid || user.uid, 'usr');

      const docData: Record<string, unknown> = {
        id: staffId,
        name: boundStr(staffUser.name, 80, 'Personal'),
        role: staffUser.role,
        avatar: boundStr(staffUser.avatar, 4, 'OP'),
        pin: '****',
        pinHash: boundStr(resolvedPinHash, 180),
        mustChangePin: resolvedMustChangePin,
        area: boundStr(staffUser.area, 80, 'Salón'),
        ownerUid: preservedOwner,
        authorizedEmails: ensureEmailList(authorizedEmails, staffUser.email),
      };
      if (staffUser.email && staffUser.email.trim()) {
        docData.email = boundStr(staffUser.email.toLowerCase(), 180);
      }
      tx.set(staffRef, docData);
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_users/${staffId}`);
  } finally {
    finishUpload();
  }
}

export async function fsUpdateStaffPin(
  staffId: string,
  newPin: string,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<string> {
  assertPosPrimaryWriteAllowed('Actualizar PIN');
  const cleanId = sanitizeFirestoreId(staffId, 'usr');
  if (!isValidFourDigitPin(newPin) || isWeakDefaultPin(newPin)) {
    throw new Error('Ingresa un nuevo PIN de 4 dígitos distinto a 0000.');
  }
  const staffRef = doc(db, 'staff_users', cleanId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload('Actualizar PIN de empleado');
  try {
    const newHash = await hashPin(newPin);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(staffRef);
      if (!snap.exists()) {
        throw new Error('Empleado no encontrado en Firestore.');
      }
      tx.update(staffRef, {
        pin: '****',
        pinHash: boundStr(newHash, 180),
        mustChangePin: false,
      });
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
    return newHash;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `staff_users/${cleanId}`);
    return '';
  } finally {
    finishUpload();
  }
}

export async function fsDeleteStaffUser(
  staffId: string,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed('Eliminar empleado');
  const cleanId = sanitizeFirestoreId(staffId, 'usr');
  const staffRef = doc(db, 'staff_users', cleanId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload('Eliminar empleado');
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(staffRef);
      if (snap.exists()) {
        tx.delete(staffRef);
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff_users/${cleanId}`);
  } finally {
    finishUpload();
  }
}

function buildSanitizedPosConfigDoc(
  existing: DocumentData,
  fallbackOwnerUid: string,
  overrides: {
    name?: string;
    tagline?: string;
    address?: string;
    phone?: string;
    whatsappNumber?: string;
    receiptFooter?: string;
    suggestedTipPct?: number;
    autoLockMinutes?: number;
    permissions?: Record<UserRole, RolePermissions>;
    authorizedEmails?: string[];
  }
): Record<string, unknown> {
  const nameRaw = overrides.name !== undefined ? overrides.name : (typeof existing.name === 'string' ? existing.name : '');
  const taglineRaw = overrides.tagline !== undefined ? overrides.tagline : (typeof existing.tagline === 'string' ? existing.tagline : DEFAULT_CONFIG.tagline);
  const addressRaw = overrides.address !== undefined ? overrides.address : (typeof existing.address === 'string' ? existing.address : DEFAULT_CONFIG.address);
  const phoneRaw = overrides.phone !== undefined ? overrides.phone : (typeof existing.phone === 'string' ? existing.phone : '');
  const currencyRaw = typeof existing.currency === 'string' ? existing.currency : '';
  const whatsappRaw = overrides.whatsappNumber !== undefined ? overrides.whatsappNumber : (typeof existing.whatsappNumber === 'string' ? existing.whatsappNumber : '');
  const footerRaw = overrides.receiptFooter !== undefined ? overrides.receiptFooter : (typeof existing.receiptFooter === 'string' ? existing.receiptFooter : DEFAULT_CONFIG.receiptFooter);
  const tipSource = overrides.suggestedTipPct !== undefined ? overrides.suggestedTipPct : existing.suggestedTipPct;
  const lockSource = overrides.autoLockMinutes !== undefined ? overrides.autoLockMinutes : existing.autoLockMinutes;
  const rawPerms = overrides.permissions ?? (existing.permissions as Record<UserRole, RolePermissions> | undefined);
  const safePerms = buildRepairedPermissionsMatrix(rawPerms, DEFAULT_PERMISSIONS);
  const emailsSource = overrides.authorizedEmails ?? (Array.isArray(existing.authorizedEmails) ? existing.authorizedEmails : []);

  return {
    name: boundStr(nameRaw, 80) || DEFAULT_CONFIG.name,
    tagline: boundStr(taglineRaw, 120),
    address: boundStr(addressRaw, 200),
    phone: boundStr(phoneRaw, 40),
    currency: boundStr(currencyRaw, 10) || DEFAULT_CONFIG.currency,
    whatsappNumber: boundStr(whatsappRaw, 24),
    receiptFooter: boundStr(footerRaw, 160) || DEFAULT_CONFIG.receiptFooter,
    suggestedTipPct: Math.min(30, Math.max(0, Math.round(Number(tipSource ?? DEFAULT_CONFIG.suggestedTipPct) || 0))),
    autoLockMinutes: Math.min(120, Math.max(0, Math.round(Number(lockSource ?? 0) || 0))),
    nextOrderNumber: Math.max(1, Math.round(Number(existing.nextOrderNumber) || 1)),
    nextReceiptNumber: Math.max(1, Math.round(Number(existing.nextReceiptNumber) || 1)),
    permissions: safePerms,
    authorizedEmails: ensureEmailList(emailsSource),
    ownerUid: typeof existing.ownerUid === 'string' && existing.ownerUid ? existing.ownerUid : sanitizeFirestoreId(fallbackOwnerUid, 'adm'),
    updatedAt: serverTimestamp(),
  };
}

let didReconcileAuthorizedEmails = false;

async function reconcileMissingAuthorizedEmails(
  targetEmails: string[],
  options?: { callerUid?: string; callerEmail?: string; isBootstrapAdmin?: boolean; force?: boolean }
): Promise<{ emails: string[]; updatedCollections: number }> {
  if (didReconcileAuthorizedEmails && !options?.force) {
    return { emails: ensureEmailList(targetEmails), updatedCollections: 0 };
  }
  didReconcileAuthorizedEmails = true;

  const discoveredEmails = new Set<string>(ensureEmailList(targetEmails, options?.callerEmail));
  try {
    const staffSnap = await getDocs(query(collection(db, 'staff_users'), limit(100)));
    for (const d of staffSnap.docs) {
      const em = d.data()?.email;
      if (typeof em === 'string' && em.trim()) {
        discoveredEmails.add(em.trim().toLowerCase());
      }
    }
  } catch {
    // Continue with provided list if staff_users cannot be read yet
  }

  const emails = ensureEmailList(Array.from(discoveredEmails));

  // Ensure pos_config/main also reflects any newly discovered staff_users emails or lowercase normalization
  try {
    const cfgRef = doc(db, 'pos_config', 'main');
    const cfgSnap = await getDoc(cfgRef);
    if (cfgSnap.exists()) {
      const currentRaw = Array.isArray(cfgSnap.data()?.authorizedEmails)
        ? (cfgSnap.data().authorizedEmails as unknown[]).map((e) => String(e).trim())
        : [];
      const currentSet = new Set(currentRaw);
      const needsCfgUpdate =
        emails.some((em) => !currentSet.has(em)) || currentRaw.some((em) => em !== em.toLowerCase());
      if (needsCfgUpdate) {
        await updateDoc(cfgRef, {
          authorizedEmails: emails,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Ignore non-fatal pos_config repair error
  }

  if (emails.length === 0) return { emails, updatedCollections: 0 };

  const colsToSync = ['orders', 'sales', 'shifts', 'inventory', 'staff_users', 'staff_clock', 'pos_terminals'] as const;
  const buildColUpdate = (colName: (typeof colsToSync)[number]): Record<string, unknown> => {
    const updateData: Record<string, unknown> = { authorizedEmails: emails };
    if (colName === 'inventory' || colName === 'orders') {
      updateData.updatedAt = serverTimestamp();
    } else if (colName === 'pos_terminals') {
      updateData.lastSeenAt = serverTimestamp();
      updateData.updatedAt = serverTimestamp();
    }
    return updateData;
  };

  let updatedCollections = 0;
  for (const colName of colsToSync) {
    try {
      const colQ =
        options?.isBootstrapAdmin || !options?.callerEmail
          ? query(collection(db, colName), limit(500))
          : query(
              collection(db, colName),
              where('authorizedEmails', 'array-contains', options.callerEmail.toLowerCase()),
              limit(500)
            );
      const snap = await getDocs(colQ);
      if (snap.empty) continue;
      const missingDocs = snap.docs.filter((d) => {
        const rawList = Array.isArray(d.data().authorizedEmails)
          ? (d.data().authorizedEmails as unknown[]).map((e) => String(e).trim())
          : [];
        const lowerSet = new Set(rawList.map((e) => e.toLowerCase()));
        return emails.some((em) => !lowerSet.has(em)) || rawList.some((e) => e !== e.toLowerCase());
      });
      if (missingDocs.length === 0) continue;
      updatedCollections += 1;
      for (let i = 0; i < missingDocs.length; i += 400) {
        const slice = missingDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const d of slice) {
          batch.update(d.ref, buildColUpdate(colName));
        }
        try {
          await batch.commit();
        } catch {
          await Promise.allSettled(slice.map((d) => updateDoc(d.ref, buildColUpdate(colName))));
        }
      }
    } catch {
      // Non-fatal background reconciliation
    }
  }
  return { emails, updatedCollections };
}

export async function fsSyncAuthorizedStaffEmails(
  user: User,
  auditEntry?: AuditLogEntry,
  knownEmails: string[] = []
): Promise<{ emails: string[]; updatedCollections: number }> {
  assertPosPrimaryWriteAllowed('Sincronizar correos autorizados');
  const callerEmail = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL);

  let cfgEmails: string[] = [];
  try {
    const cfgSnap = await getDoc(doc(db, 'pos_config', 'main'));
    if (cfgSnap.exists() && Array.isArray(cfgSnap.data()?.authorizedEmails)) {
      cfgEmails = cfgSnap.data().authorizedEmails as string[];
    }
  } catch {
    // Fallback to knownEmails
  }

  const mergedSeed = ensureEmailList([...cfgEmails, ...knownEmails], callerEmail);
  const result = await reconcileMissingAuthorizedEmails(mergedSeed, {
    callerUid: user.uid,
    callerEmail,
    isBootstrapAdmin,
    force: true,
  });

  if (auditEntry) {
    void fsRecordAudit(auditEntry, user, result.emails).catch(() => undefined);
  }
  return result;
}

export async function fsUpdatePosPermissionsAndEmails(
  nextPermissions: Record<UserRole, RolePermissions>,
  nextEmails: string[],
  user: User,
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed('Actualizar permisos');
  const emails = ensureEmailList(nextEmails);
  const cfgRef = doc(db, 'pos_config', 'main');
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload('Actualizar permisos y accesos');
  try {
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(cfgRef);
        if (!snap.exists()) {
          throw new Error('Configuración POS no inicializada en Firestore.');
        }
        const sanitizedConfig = buildSanitizedPosConfigDoc(snap.data() || {}, user.uid, {
          permissions: nextPermissions,
          authorizedEmails: emails,
        });
        tx.set(cfgRef, sanitizedConfig);
        tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, emails));
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'pos_config/main');
      return;
    }

    // Propagate authorizedEmails to workspace collections so newly authorized operators can list them.
    // Executed outside pos_config/main try/catch so downstream docs never misreport pos_config/main permissions.
    const callerEmail = (user.email || '').toLowerCase();
    const isBootstrap = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL);
    const colsToSync = ['orders', 'sales', 'shifts', 'inventory', 'staff_users', 'staff_clock', 'pos_terminals'] as const;

    const buildColUpdate = (colName: (typeof colsToSync)[number]): Record<string, unknown> => {
      const updateData: Record<string, unknown> = { authorizedEmails: emails };
      if (colName === 'inventory' || colName === 'orders') {
        updateData.updatedAt = serverTimestamp();
      } else if (colName === 'pos_terminals') {
        updateData.lastSeenAt = serverTimestamp();
        updateData.updatedAt = serverTimestamp();
      }
      return updateData;
    };

    for (const colName of colsToSync) {
      try {
        const colQ = isBootstrap
          ? query(collection(db, colName), limit(500))
          : query(collection(db, colName), where('authorizedEmails', 'array-contains', callerEmail), limit(500));
        const snap = await getDocs(colQ);
        if (snap.empty) continue;
        for (let i = 0; i < snap.docs.length; i += 400) {
          const slice = snap.docs.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const d of slice) {
            batch.update(d.ref, buildColUpdate(colName));
          }
          try {
            await batch.commit();
          } catch (batchErr) {
            console.warn(`Batch authorizedEmails sync fallback for ${colName}:`, batchErr);
            await Promise.allSettled(slice.map((d) => updateDoc(d.ref, buildColUpdate(colName))));
          }
        }
      } catch (colErr) {
        console.warn(`Non-fatal authorizedEmails propagation warning for ${colName}:`, colErr);
      }
    }
  } finally {
    finishUpload();
  }
}

export async function fsRecordAudit(
  auditEntry: AuditLogEntry,
  user: User,
  authorizedEmails: string[]
): Promise<void> {
  if (isPosSecondaryTabWriteLocked()) return;
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const audRef = doc(db, 'audit_logs', audId);
  const finishUpload = beginPendingUpload('Registrar bitácora');
  try {
    await runTransaction(db, async (tx) => {
      const existing = await tx.get(audRef);
      if (existing.exists()) return;
      tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${audId}`);
  } finally {
    finishUpload();
  }
}

export async function fsSaveTimeClock(
  record: TimeClockRecord,
  isNew: boolean,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Checador ${record.userName}`);
  const clkId = sanitizeFirestoreId(record.id, 'clk');
  const clkRef = doc(db, 'staff_clock', clkId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload(`Checador ${record.userName}`);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(clkRef);
      if (isNew) {
        if (snap.exists()) return;
        tx.set(clkRef, {
          id: clkId,
          userId: sanitizeFirestoreId(record.userId, 'usr'),
          userName: boundStr(record.userName, 80, 'Empleado'),
          role: boundStr(record.role, 30, 'mesero'),
          clockIn: serverTimestamp(),
          status: 'activo',
          ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
          authorizedEmails: ensureEmailList(authorizedEmails),
        });
      } else {
        if (!snap.exists() || snap.data().status === 'finalizado') {
          return;
        }
        tx.update(clkRef, {
          clockOut: serverTimestamp(),
          status: 'finalizado',
        });
      }
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, `staff_clock/${clkId}`);
  } finally {
    finishUpload();
  }
}

export async function fsUpdateRestaurantConfig(
  config: RestaurantConfig,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed('Actualizar configuración');
  const cfgRef = doc(db, 'pos_config', 'main');
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const finishUpload = beginPendingUpload('Actualizar configuración');
  try {
    await runTransaction(db, async (tx) => {
      const cfgSnap = await tx.get(cfgRef);
      if (!cfgSnap.exists()) {
        throw new Error('Configuración del restaurante no encontrada en Firestore.');
      }
      const sanitizedConfig = buildSanitizedPosConfigDoc(cfgSnap.data() || {}, user.uid, {
        name: config.name,
        tagline: config.tagline,
        address: config.address,
        phone: config.phone,
        whatsappNumber: config.whatsappNumber,
        receiptFooter: config.receiptFooter,
        suggestedTipPct: config.suggestedTipPct,
        autoLockMinutes: config.autoLockMinutes,
      });
      tx.set(cfgRef, sanitizedConfig);
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'pos_config/main');
  } finally {
    finishUpload();
  }
}

export async function fsRecordCashDrawerMovement(
  movement: { shiftId: string; type: 'deposito' | 'retiro'; amountCents: number },
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<{ expectedCashCents?: number }> {
  assertPosPrimaryWriteAllowed(`Movimiento caja (${movement.type})`);
  const shiftId = sanitizeFirestoreId(movement.shiftId, 'TURNO');
  const shiftRef = doc(db, 'shifts', shiftId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
  const delta = Math.max(0, Math.round(Number(movement.amountCents) || 0));

  const finishUpload = beginPendingUpload(`Movimiento caja (${movement.type})`);
  try {
    const finalExpected = await runTransaction(db, async (tx) => {
      const snap = await tx.get(shiftRef);
      if (!snap.exists()) {
        throw new Error('SHIFT_CLOSED:No se encontró el turno activo en Firestore.');
      }
      const s = snap.data();
      if (s.isOpen === false) {
        throw new Error('SHIFT_CLOSED:El turno de caja ya fue cerrado en otra terminal.');
      }
      const liveExpected = Math.max(0, Math.round(Number(s.expectedCashCents) || 0));
      if (movement.type === 'retiro' && delta > liveExpected) {
        throw new Error('INSUFFICIENT_CASH:El retiro excede el efectivo actual en caja.');
      }
      const nextExpected = movement.type === 'deposito' ? liveExpected + delta : Math.max(0, liveExpected - delta);
      const nextDepositos = Math.max(0, Math.round(Number(s.depositosCents) || 0) + (movement.type === 'deposito' ? delta : 0));
      const nextRetiros = Math.max(0, Math.round(Number(s.retirosCents) || 0) + (movement.type === 'retiro' ? delta : 0));

      tx.update(shiftRef, {
        depositosCents: nextDepositos,
        retirosCents: nextRetiros,
        expectedCashCents: nextExpected,
      });
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      return nextExpected;
    });
    return { expectedCashCents: finalExpected };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('SHIFT_CLOSED:') || error.message.startsWith('INSUFFICIENT_CASH:'))
    ) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.update(shiftRef, {
          depositosCents: increment(movement.type === 'deposito' ? delta : 0),
          retirosCents: increment(movement.type === 'retiro' ? delta : 0),
          expectedCashCents: increment(movement.type === 'deposito' ? delta : -delta),
        });
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return {};
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.UPDATE, `shifts/${shiftId}`);
        return {};
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `shifts/${shiftId}`);
    return {};
  } finally {
    finishUpload();
  }
}

export async function fsMergeOrders(
  targetOrder: Order,
  sourceOrderId: string,
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<void> {
  assertPosPrimaryWriteAllowed(`Unir cuentas en #${targetOrder.number}`);
  const targetId = sanitizeFirestoreId(targetOrder.id, 'ord');
  const sourceId = sanitizeFirestoreId(sourceOrderId, 'ord');
  if (targetId === sourceId) return;

  const targetRef = doc(db, 'orders', targetId);
  const sourceRef = doc(db, 'orders', sourceId);
  const audId = sanitizeFirestoreId(auditEntry.id, 'aud');

  const targetUpdate = {
    items: sanitizeOrderItemsForFirestore(targetOrder.items),
    discountCents: Math.max(0, Math.round(Number(targetOrder.discountCents) || 0)),
    totalCents: Math.max(0, Math.round(Number(targetOrder.totalCents) || 0)),
    note: boundStr(targetOrder.note, 300),
    updatedAt: serverTimestamp(),
  };

  const finishUpload = beginPendingUpload(`Unir cuentas en #${targetOrder.number}`);
  try {
    await runTransaction(db, async (tx) => {
      const [targetSnap, sourceSnap] = await Promise.all([tx.get(targetRef), tx.get(sourceRef)]);
      if (targetSnap.exists()) {
        const td = targetSnap.data();
        if (td.paid === true || td.status === 'closed') {
          throw new Error('ORDER_CLOSED:La cuenta destino ya fue cerrada o cobrada.');
        }
      }
      if (sourceSnap.exists()) {
        const sd = sourceSnap.data();
        if (sd.paid === true || sd.status === 'closed') {
          throw new Error('ORDER_CLOSED:La cuenta origen ya fue cerrada o cobrada.');
        }
      }

      const sourceOldNote = sourceSnap.exists() ? String(sourceSnap.data().note || '') : '';
      tx.update(targetRef, targetUpdate);
      tx.update(sourceRef, {
        status: 'closed',
        paid: false,
        note: boundStr(`[UNIDA CON #${targetOrder.number}] ${sourceOldNote}`.trim(), 300),
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ORDER_CLOSED:')) {
      throw error;
    }
    if (isOfflineTransactionError(error)) {
      try {
        const batch = writeBatch(db);
        batch.update(targetRef, targetUpdate);
        batch.update(sourceRef, {
          status: 'closed',
          paid: false,
          note: boundStr(`[UNIDA CON #${targetOrder.number}]`, 300),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', audId), buildAuditPayload(auditEntry, user.uid, authorizedEmails));
        await batch.commit();
        return;
      } catch (offlineErr) {
        handleFirestoreError(offlineErr, OperationType.WRITE, `orders/${targetId}`);
        return;
      }
    }
    handleFirestoreError(error, OperationType.WRITE, `orders/${targetId}`);
  } finally {
    finishUpload();
  }
}

export async function fsCleanupDemoData(
  options: {
    removeLegacyUsers: boolean;
    resetInventoryStock: boolean;
    resetShiftAndTestOrders: boolean;
  },
  user: User,
  authorizedEmails: string[],
  auditEntry: AuditLogEntry
): Promise<{ removedStaff: number; resetInventory: number; resetOrdersAndSales: number }> {
  assertPosPrimaryWriteAllowed('Limpiar datos de demostración');
  let removedStaff = 0;
  let resetInventory = 0;
  let resetOrdersAndSales = 0;
  const legacyStaffIds = new Set([
    'usr-caja',
    'usr-mesero1',
    'usr-mesero2',
    'usr-mesero3',
    'usr-cocina',
    'usr-barra',
  ]);
  const legacyClockIds = new Set(['clk-1']);

  try {
    if (options.removeLegacyUsers) {
      const staffSnap = await getDocs(query(collection(db, 'staff_users'), limit(500)));
      const clockSnap = await getDocs(query(collection(db, 'staff_clock'), limit(500)));
      const deleteRefs = [];
      for (const d of staffSnap.docs) {
        if (legacyStaffIds.has(d.id)) {
          deleteRefs.push(d.ref);
          removedStaff++;
        }
      }
      for (const d of clockSnap.docs) {
        const data = d.data();
        if (legacyClockIds.has(d.id) || legacyStaffIds.has(String(data.userId || ''))) {
          deleteRefs.push(d.ref);
        }
      }
      for (let i = 0; i < deleteRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of deleteRefs.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }
    }

    if (options.resetInventoryStock) {
      const invSnap = await getDocs(query(collection(db, 'inventory'), limit(500)));
      const docs = invSnap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const d of docs.slice(i, i + 400)) {
          batch.update(d.ref, { stock: 0, minStock: 0, updatedAt: serverTimestamp() });
          resetInventory++;
        }
        await batch.commit();
      }
    }

    if (options.resetShiftAndTestOrders) {
      const cols = ['orders', 'sales', 'shifts'] as const;
      for (const colName of cols) {
        const snap = await getDocs(query(collection(db, colName), limit(500)));
        for (let i = 0; i < snap.docs.length; i += 400) {
          const batch = writeBatch(db);
          for (const d of snap.docs.slice(i, i + 400)) {
            batch.delete(d.ref);
            resetOrdersAndSales++;
          }
          await batch.commit();
        }
      }

      const freshShift = createInitialShift(0);
      const shiftId = sanitizeFirestoreId(freshShift.id, 'TURNO');
      await runTransaction(db, async (tx) => {
        tx.set(doc(db, 'shifts', shiftId), {
          id: shiftId,
          initialCashCents: 0,
          isOpen: true,
          openedAt: serverTimestamp(),
          cashSalesCents: 0,
          cardSalesCents: 0,
          transferSalesCents: 0,
          totalSalesCents: 0,
          expectedCashCents: 0,
          retirosCents: 0,
          depositosCents: 0,
          ownerUid: sanitizeFirestoreId(user.uid, 'adm'),
          authorizedEmails: ensureEmailList(authorizedEmails),
        });
        tx.update(doc(db, 'pos_config', 'main'), {
          nextOrderNumber: 1,
          nextReceiptNumber: 1,
          phone: '',
          whatsappNumber: '',
          updatedAt: serverTimestamp(),
        });
      });
    }

    const audId = sanitizeFirestoreId(auditEntry.id, 'aud');
    const audRef = doc(db, 'audit_logs', audId);
    await runTransaction(db, async (tx) => {
      const existing = await tx.get(audRef);
      if (!existing.exists()) {
        tx.set(audRef, buildAuditPayload(auditEntry, user.uid, authorizedEmails));
      }
    });
    return { removedStaff, resetInventory, resetOrdersAndSales };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'workspace/cleanup');
    return { removedStaff, resetInventory, resetOrdersAndSales };
  }
}

function mapStaffDocToPosUser(id: string, data: DocumentData): PosUser {
  const legacyPlain = typeof data.pin === 'string' && isValidFourDigitPin(data.pin) ? data.pin : undefined;
  return {
    id: String(data.id || id),
    name: String(data.name || 'Operador'),
    role: (data.role as UserRole) || 'mesero',
    avatar: String(data.avatar || 'OP'),
    pin: '****',
    pinHash: typeof data.pinHash === 'string' && data.pinHash ? data.pinHash : undefined,
    mustChangePin: Boolean(data.mustChangePin || legacyPlain === '0000'),
    area: String(data.area || 'General'),
    email: typeof data.email === 'string' && data.email ? data.email : undefined,
  };
}

export async function fsFetchStaffUsersSnapshot(user: User, _isAdmin: boolean): Promise<PosUser[]> {
  try {
    const callerEmail = (user.email || '').toLowerCase();
    const isBootstrap = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL);
    const staffQ = isBootstrap
      ? query(collection(db, 'staff_users'), limit(WORKSPACE_PAGE_LIMITS.staffUsers))
      : query(
          collection(db, 'staff_users'),
          where('authorizedEmails', 'array-contains', callerEmail),
          limit(WORKSPACE_PAGE_LIMITS.staffUsers)
        );
    const snap = await getDocs(staffQ);
    return snap.docs.map((d) => mapStaffDocToPosUser(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `staff_users?uid=${user.uid}`);
    return [];
  }
}

export type EmployeePinVerifyErrorCode = 'INVALID_PIN' | 'NO_POS_ACCESS' | 'NOT_FOUND' | 'NETWORK';

interface FetchRolePermissionsResult {
  permissions: unknown | null;
  exists: boolean;
  readError: unknown | null;
}

function formatRolePermissionsReadError(res: FetchRolePermissionsResult): string {
  if (res.readError) {
    if (isFirestoreInternalAssertionError(res.readError)) {
      void recoverFromFirestoreInternalError(res.readError);
      return 'Caché local de Firestore dañada. Recargando terminal...';
    }
    if (isFirestorePermissionError(res.readError)) {
      return 'Sin permisos en Firestore para consultar la configuración de roles (pos_config/main).';
    }
    if (isTransientNetworkError(res.readError)) {
      return 'Sin conexión con Firestore para verificar los permisos de acceso.';
    }
    const detail = extractErrorMessage(res.readError);
    return detail
      ? `No se pudo leer la configuración de roles en Firestore (${detail}).`
      : 'No se pudo leer la configuración de roles en Firestore.';
  }
  if (!res.exists) {
    return 'La configuración global pos_config/main aún no existe en Firestore. Inicia sesión como Administrador para inicializarla.';
  }
  return 'No se encontró la configuración de permisos por rol en Firestore.';
}

async function fetchFirestoreRolePermissions(
  user?: User,
  options?: { isAdmin?: boolean; authorizedEmails?: string[] }
): Promise<FetchRolePermissionsResult> {
  const cfgRef = doc(db, 'pos_config', 'main');
  let snap: { exists: () => boolean; data: () => DocumentData | undefined } | null = null;
  let readError: unknown = null;

  try {
    snap = await getDocFromServer(cfgRef);
  } catch (serverErr) {
    readError = serverErr;
    try {
      snap = await getDoc(cfgRef);
    } catch (cacheErr) {
      readError = cacheErr || serverErr;
      snap = null;
    }
  }

  if (!snap) {
    return { permissions: null, exists: false, readError };
  }

  if (!snap.exists()) {
    if (user && options?.isAdmin && !isPosSecondaryTabWriteLocked()) {
      const seededDoc = buildSanitizedPosConfigDoc({}, user.uid, {
        permissions: DEFAULT_PERMISSIONS,
        authorizedEmails: ensureEmailList(options.authorizedEmails || [], user.email || ''),
      });
      try {
        await setDoc(cfgRef, seededDoc);
        return { permissions: DEFAULT_PERMISSIONS, exists: true, readError: null };
      } catch (writeErr) {
        return { permissions: null, exists: false, readError: writeErr || readError };
      }
    }
    return { permissions: null, exists: false, readError };
  }

  const cfgData = snap.data() || {};
  const rawPerms = cfgData.permissions;

  if (needsFirestorePermissionsRepair(rawPerms)) {
    const repairedPerms = buildRepairedPermissionsMatrix(rawPerms, DEFAULT_PERMISSIONS);
    if (user && options?.isAdmin && !isPosSecondaryTabWriteLocked()) {
      const sanitizedDoc = buildSanitizedPosConfigDoc(cfgData, user.uid, {
        permissions: repairedPerms,
        authorizedEmails: ensureEmailList(
          Array.isArray(cfgData.authorizedEmails)
            ? (cfgData.authorizedEmails as string[])
            : options.authorizedEmails || [],
          user.email || ''
        ),
      });
      try {
        await setDoc(cfgRef, sanitizedDoc);
      } catch {
        try {
          await updateDoc(cfgRef, {
            permissions: repairedPerms,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-fatal: still return repaired permissions to unblock admin recovery
        }
      }
    }
    return { permissions: repairedPerms, exists: true, readError: null };
  }

  return { permissions: rawPerms, exists: true, readError: null };
}

async function fetchFirestoreUserRoleIfNonAdmin(user: User): Promise<{ isAdmin: boolean; role: string | null }> {
  const email = (user.email || '').trim().toLowerCase();
  if (BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL) {
    return { isAdmin: true, role: 'admin' };
  }
  try {
    const adminSnap = await getDocFromServer(doc(db, 'admins', user.uid));
    if (adminSnap.exists()) return { isAdmin: true, role: 'admin' };
  } catch {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists()) return { isAdmin: true, role: 'admin' };
    } catch {
      // Proceed to /users/{uid} lookup
    }
  }

  const userRef = doc(db, 'users', user.uid);
  try {
    const userSnap = await getDocFromServer(userRef);
    if (!userSnap.exists()) return { isAdmin: false, role: null };
    const r = userSnap.data()?.role;
    return { isAdmin: false, role: typeof r === 'string' && r.trim() ? r.trim().toLowerCase() : null };
  } catch {
    try {
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) return { isAdmin: false, role: null };
      const r = userSnap.data()?.role;
      return { isAdmin: false, role: typeof r === 'string' && r.trim() ? r.trim().toLowerCase() : null };
    } catch {
      return { isAdmin: false, role: null };
    }
  }
}

async function verifyFirestorePosAccessForSession(
  user: User,
  staffRole: string,
  staffName: string,
  authorizedEmails: string[]
): Promise<{ allowed: boolean; error?: string }> {
  const userIdentity = await fetchFirestoreUserRoleIfNonAdmin(user);
  const permResult = await fetchFirestoreRolePermissions(user, {
    isAdmin: userIdentity.isAdmin,
    authorizedEmails,
  });

  if (permResult.permissions === null) {
    return {
      allowed: false,
      error: formatRolePermissionsReadError(permResult),
    };
  }

  const fsPermissions = permResult.permissions;

  if (!userIdentity.isAdmin) {
    const sessionAccess = verifyRoleHasPosAccess(fsPermissions, userIdentity.role);
    if (!sessionAccess.allowed) {
      const deniedMsg =
        sessionAccess.reason ||
        'Acceso denegado: la cuenta de usuario en Firestore no tiene permisos de "acceso-pos".';
      const auditEntry: AuditLogEntry = {
        id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        at: new Date().toISOString(),
        user: user.email || staffName,
        action: 'Acceso POS denegado (sin acceso-pos)',
        detail: `Cuenta ${user.email || user.uid} (rol: ${userIdentity.role || 'sin rol'}) bloqueada por falta de permiso "acceso-pos"`,
      };
      void fsRecordAudit(auditEntry, user, authorizedEmails).catch(() => undefined);
      return { allowed: false, error: deniedMsg };
    }
  }

  const staffAccess = verifyRoleHasPosAccess(fsPermissions, staffRole);
  if (!staffAccess.allowed) {
    const deniedMsg =
      staffAccess.reason ||
      `Acceso denegado: el rol "${staffRole}" registrado en Firestore no tiene permisos de "acceso-pos".`;
    const auditEntry: AuditLogEntry = {
      id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      user: staffName,
      action: 'Acceso POS denegado (sin acceso-pos)',
      detail: `${staffName} (rol: ${staffRole}) intentó ingresar sin permiso "acceso-pos"`,
    };
    void fsRecordAudit(auditEntry, user, authorizedEmails).catch(() => undefined);
    return { allowed: false, error: deniedMsg };
  }

  return { allowed: true };
}

export async function fsVerifyEmployeePinFromFirestore(
  staffId: string,
  enteredPin: string,
  user: User,
  authorizedEmails: string[],
  fallbackUsers?: PosUser[]
): Promise<{ ok: boolean; user?: PosUser; error?: string; errorCode?: EmployeePinVerifyErrorCode }> {
  const cleanPin = String(enteredPin || '').trim();
  if (!isValidFourDigitPin(cleanPin)) {
    return { ok: false, errorCode: 'INVALID_PIN', error: 'El PIN debe tener 4 dígitos numéricos.' };
  }

  const cleanStaffId = sanitizeFirestoreId(staffId, 'usr');
  const staffRef = doc(db, 'staff_users', cleanStaffId);

  const fallbackVerify = async (): Promise<{
    ok: boolean;
    user?: PosUser;
    error?: string;
    errorCode?: EmployeePinVerifyErrorCode;
  } | null> => {
    const candidate = (fallbackUsers || []).find(
      (u) => u.id === staffId || sanitizeFirestoreId(u.id, 'usr') === cleanStaffId
    );
    if (!candidate) return null;
    if (!candidate.pinHash && !isValidFourDigitPin(candidate.pin || '')) {
      return null;
    }
    const valid = await verifyPinSecret(cleanPin, candidate.pinHash, candidate.pin);
    if (!valid) {
      return { ok: false, errorCode: 'INVALID_PIN', error: 'PIN incorrecto. Verifica tus 4 dígitos.' };
    }
    const accessCheck = await verifyFirestorePosAccessForSession(
      user,
      candidate.role,
      candidate.name,
      authorizedEmails
    );
    if (!accessCheck.allowed) {
      return { ok: false, errorCode: 'NO_POS_ACCESS', error: accessCheck.error };
    }
    return {
      ok: true,
      user: {
        ...candidate,
        pin: '****',
        mustChangePin: Boolean(candidate.mustChangePin || isWeakDefaultPin(cleanPin)),
      },
    };
  };

  let lastReadError: unknown = null;

  try {
    let snap: { exists: () => boolean; id: string; data: () => DocumentData | undefined } | null = null;
    try {
      snap = await getDocFromServer(staffRef);
    } catch (serverErr) {
      lastReadError = serverErr;
      try {
        const cacheSnap = await getDoc(staffRef);
        snap = cacheSnap;
      } catch (cacheErr) {
        lastReadError = cacheErr || serverErr;
        snap = null;
      }
    }

    if (!snap || !snap.exists()) {
      const callerEmail = (user.email || '').toLowerCase();
      const isBootstrap = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL);
      try {
        const byIdQ = isBootstrap
          ? query(collection(db, 'staff_users'), where('id', '==', staffId), limit(1))
          : query(
              collection(db, 'staff_users'),
              where('authorizedEmails', 'array-contains', callerEmail),
              where('id', '==', staffId),
              limit(1)
            );
        const byIdSnap = await getDocs(byIdQ);
        if (!byIdSnap.empty) {
          snap = byIdSnap.docs[0];
        }
      } catch (queryErr) {
        if (!lastReadError) lastReadError = queryErr;
      }
    }

    if (!snap || !snap.exists()) {
      const fallbackRes = await fallbackVerify();
      if (fallbackRes) {
        if (fallbackRes.ok && fallbackRes.user) {
          const aud: AuditLogEntry = {
            id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            at: new Date().toISOString(),
            user: fallbackRes.user.name,
            action: 'Acceso de empleado (PIN)',
            detail: `${fallbackRes.user.name} (${fallbackRes.user.role.toUpperCase()} · ${fallbackRes.user.area}) autenticó sesión en terminal`,
          };
          void fsRecordAudit(aud, user, authorizedEmails).catch(() => undefined);
        }
        return fallbackRes;
      }
      if (lastReadError) {
        if (isFirestoreInternalAssertionError(lastReadError)) {
          void recoverFromFirestoreInternalError(lastReadError);
          return {
            ok: false,
            errorCode: 'NETWORK',
            error: 'Caché local de Firestore dañada. Recargando terminal...',
          };
        }
        if (isFirestorePermissionError(lastReadError)) {
          return {
            ok: false,
            errorCode: 'NETWORK',
            error: 'Sin permisos en Firestore para consultar este empleado. Verifica reglas y correos autorizados.',
          };
        }
        if (isTransientNetworkError(lastReadError)) {
          return {
            ok: false,
            errorCode: 'NETWORK',
            error: 'Sin conexión con Firestore para consultar el empleado.',
          };
        }
        const detail = extractErrorMessage(lastReadError);
        return {
          ok: false,
          errorCode: 'NETWORK',
          error: detail
            ? `No se pudo consultar el empleado en Firestore (${detail}).`
            : 'No se pudo consultar el empleado en Firestore.',
        };
      }
      return {
        ok: false,
        errorCode: snap === null ? 'NETWORK' : 'NOT_FOUND',
        error:
          snap === null
            ? 'No se pudo consultar el empleado en Firestore.'
            : 'Empleado no encontrado en Firestore. Pulsa "Actualizar" para recargar la lista.',
      };
    }

    const data = snap.data() || {};
    const valid = await verifyPinSecret(
      cleanPin,
      typeof data.pinHash === 'string' ? data.pinHash : undefined,
      typeof data.pin === 'string' ? data.pin : undefined
    );
    if (!valid) {
      return { ok: false, errorCode: 'INVALID_PIN', error: 'PIN incorrecto. Verifica tus 4 dígitos.' };
    }

    const verifiedUser: PosUser = {
      ...mapStaffDocToPosUser(snap.id, data),
      mustChangePin: Boolean(data.mustChangePin || isWeakDefaultPin(cleanPin)),
    };

    // Additional verification: ensure registered role in Firestore has 'acceso-pos' permission
    const accessCheck = await verifyFirestorePosAccessForSession(
      user,
      verifiedUser.role,
      verifiedUser.name,
      authorizedEmails
    );
    if (!accessCheck.allowed) {
      return {
        ok: false,
        errorCode: 'NO_POS_ACCESS',
        error: accessCheck.error,
      };
    }

    const auditEntry: AuditLogEntry = {
      id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      user: verifiedUser.name,
      action: 'Acceso de empleado (PIN)',
      detail: `${verifiedUser.name} (${verifiedUser.role.toUpperCase()} · ${verifiedUser.area}) autenticó sesión en terminal`,
    };

    // Never block employee POS sign-in on audit log persistence
    void fsRecordAudit(auditEntry, user, authorizedEmails).catch(() => undefined);

    return { ok: true, user: verifiedUser };
  } catch (error) {
    if (isFirestoreInternalAssertionError(error)) {
      void recoverFromFirestoreInternalError(error);
    }
    const fallbackRes = await fallbackVerify();
    if (fallbackRes) return fallbackRes;
    console.warn('fsVerifyEmployeePinFromFirestore error:', error);
    const detail = extractErrorMessage(error);
    return {
      ok: false,
      errorCode: 'NETWORK',
      error: detail
        ? `No se pudo verificar el PIN con Firestore (${detail}).`
        : 'No se pudo verificar el PIN con Firestore.',
    };
  }
}

export async function fsVerifyAnyAdminPinFromFirestore(
  enteredPin: string,
  user: User,
  authorizedEmails: string[],
  fallbackUsers?: PosUser[]
): Promise<{ ok: boolean; user?: PosUser; error?: string }> {
  const cleanPin = String(enteredPin || '').trim();
  if (!isValidFourDigitPin(cleanPin)) {
    return { ok: false, error: 'El PIN debe tener 4 dígitos numéricos.' };
  }

  const fallbackAdminVerify = async (): Promise<{ ok: boolean; user?: PosUser; error?: string } | null> => {
    const admins = (fallbackUsers || []).filter((u) => u.role === 'admin');
    for (const adm of admins) {
      const valid = await verifyPinSecret(cleanPin, adm.pinHash, adm.pin);
      if (valid) {
        const userIdentity = await fetchFirestoreUserRoleIfNonAdmin(user);
        const permResult = await fetchFirestoreRolePermissions(user, {
          isAdmin: userIdentity.isAdmin,
          authorizedEmails,
        });
        if (permResult.permissions === null) {
          return { ok: false, error: formatRolePermissionsReadError(permResult) };
        }
        const adminAccess = verifyRoleHasPosAccess(permResult.permissions, 'admin');
        if (!adminAccess.allowed) {
          return { ok: false, error: adminAccess.reason };
        }
        return {
          ok: true,
          user: {
            ...adm,
            role: 'admin',
            pin: '****',
            mustChangePin: Boolean(adm.mustChangePin || isWeakDefaultPin(cleanPin)),
          },
        };
      }
    }
    return null;
  };

  try {
    const callerEmail = (user.email || '').toLowerCase();
    const isBootstrap = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL);
    let docs;
    try {
      const q = isBootstrap
        ? query(collection(db, 'staff_users'), where('role', '==', 'admin'), limit(25))
        : query(
            collection(db, 'staff_users'),
            where('role', '==', 'admin'),
            where('authorizedEmails', 'array-contains', callerEmail),
            limit(25)
          );
      const snap = await getDocs(q);
      docs = snap.docs;
    } catch (indexErr) {
      if (!isMissingIndexError(indexErr)) {
        const fb = await fallbackAdminVerify();
        if (fb) return fb;
        throw indexErr;
      }
      const fallbackQ = isBootstrap
        ? query(collection(db, 'staff_users'), limit(100))
        : query(
            collection(db, 'staff_users'),
            where('authorizedEmails', 'array-contains', callerEmail),
            limit(100)
          );
      const fallbackSnap = await getDocs(fallbackQ);
      docs = fallbackSnap.docs.filter((d) => d.data().role === 'admin');
    }
    for (const d of docs) {
      const data = d.data();
      const valid = await verifyPinSecret(
        cleanPin,
        typeof data.pinHash === 'string' ? data.pinHash : undefined,
        typeof data.pin === 'string' ? data.pin : undefined
      );
      if (valid) {
        const verifiedAdmin: PosUser = {
          ...mapStaffDocToPosUser(d.id, data),
          role: 'admin',
          mustChangePin: Boolean(data.mustChangePin || isWeakDefaultPin(cleanPin)),
        };
        const userIdentity = await fetchFirestoreUserRoleIfNonAdmin(user);
        const permResult = await fetchFirestoreRolePermissions(user, {
          isAdmin: userIdentity.isAdmin,
          authorizedEmails,
        });
        if (permResult.permissions === null) {
          return { ok: false, error: formatRolePermissionsReadError(permResult) };
        }
        const adminAccess = verifyRoleHasPosAccess(permResult.permissions, 'admin');
        if (!adminAccess.allowed) {
          return { ok: false, error: adminAccess.reason };
        }
        const auditEntry: AuditLogEntry = {
          id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          at: new Date().toISOString(),
          user: verifiedAdmin.name,
          action: 'Autorización de Administrador (PIN)',
          detail: `${verifiedAdmin.name} desbloqueó módulo administrativo`,
        };
        void fsRecordAudit(auditEntry, user, authorizedEmails).catch(() => undefined);
        return { ok: true, user: verifiedAdmin };
      }
    }
    const fb = await fallbackAdminVerify();
    if (fb) return fb;
    return { ok: false, error: 'PIN de administrador incorrecto.' };
  } catch (error) {
    const fb = await fallbackAdminVerify();
    if (fb) return fb;
    console.warn('fsVerifyAnyAdminPinFromFirestore error:', error);
    return { ok: false, error: 'No se pudo validar el PIN de administrador.' };
  }
}

const heartbeatInFlightByDevice = new Map<string, Promise<void>>();
const lastHeartbeatByDevice = new Map<string, { fingerprint: string; sentAt: number }>();

export async function upsertTerminalHeartbeat(
  params: {
    deviceId: string;
    station: DeviceStation;
    stationName: string;
    staffName: string;
    staffRole: UserRole;
    platform: string;
    online: boolean;
  },
  user: User,
  authorizedEmails: string[],
  options?: { force?: boolean }
): Promise<void> {
  if (isPosSecondaryTabWriteLocked()) {
    return;
  }
  const cleanId = sanitizeFirestoreId(params.deviceId, 'term').slice(0, 64);
  const emails = ensureEmailList(authorizedEmails, user.email);
  const fingerprint = `${user.uid}|${params.station}|${params.stationName}|${params.staffName}|${params.staffRole}|${params.online}|${emails.join(',')}`;
  const now = Date.now();
  const prev = lastHeartbeatByDevice.get(cleanId);

  if (!options?.force && prev && prev.fingerprint === fingerprint && now - prev.sentAt < 15_000) {
    return;
  }

  const pending = heartbeatInFlightByDevice.get(cleanId);
  if (pending && !options?.force) {
    return pending;
  }

  const run = (async () => {
    if (pending) {
      await pending.catch(() => undefined);
    }
    const terminalRef = doc(db, 'pos_terminals', cleanId);
    try {
      await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(terminalRef);
        const ownerUid = existingSnap.exists()
          ? String(existingSnap.data().ownerUid || user.uid)
          : sanitizeFirestoreId(user.uid, 'usr');

        tx.set(terminalRef, {
          deviceId: cleanId,
          station: params.station,
          stationName: boundStr(params.stationName, 80, 'Terminal POS'),
          staffName: boundStr(params.staffName, 80, 'En espera de PIN'),
          staffRole: ['admin', 'caja', 'mesero', 'cocina'].includes(params.staffRole)
            ? params.staffRole
            : 'mesero',
          operatorEmail: boundStr((user.email || '').toLowerCase(), 180, ''),
          online: Boolean(params.online),
          platform: boundStr(params.platform, 60, 'Web Terminal'),
          ownerUid,
          authorizedEmails: emails,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      lastHeartbeatByDevice.set(cleanId, { fingerprint, sentAt: Date.now() });
    } catch {
      // Heartbeats should degrade gracefully offline without crashing UI
    }
  })().finally(() => {
    if (heartbeatInFlightByDevice.get(cleanId) === run) {
      heartbeatInFlightByDevice.delete(cleanId);
    }
  });

  heartbeatInFlightByDevice.set(cleanId, run);
  return run;
}

export function subscribeTerminalSessions(
  user: User,
  _isAdmin: boolean,
  onTerminals: (terminals: TerminalSession[]) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  const isBootstrapAdmin = Boolean(BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);
  const colRef = collection(db, 'pos_terminals');
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const mapTerminals = (docs: QueryDocumentSnapshot<DocumentData>[]): TerminalSession[] =>
    docs
      .map((d) => {
        const x = d.data();
        return {
          deviceId: String(x.deviceId || d.id),
          station: (x.station as DeviceStation) || 'todos',
          stationName: String(x.stationName || 'Terminal POS'),
          staffName: String(x.staffName || 'Operador'),
          staffRole: (x.staffRole as UserRole) || 'mesero',
          operatorEmail: String(x.operatorEmail || ''),
          online: Boolean(x.online),
          platform: String(x.platform || 'Web'),
          lastSeenAt: tsToIso(x.lastSeenAt),
          updatedAt: tsToIso(x.updatedAt),
        };
      })
      .sort((a, b) => Date.parse(b.lastSeenAt || '') - Date.parse(a.lastSeenAt || ''));

  const primaryQuery = isBootstrapAdmin
    ? query(colRef, orderBy('lastSeenAt', 'desc'), limit(WORKSPACE_PAGE_LIMITS.terminals))
    : query(
        colRef,
        where('authorizedEmails', 'array-contains', email),
        orderBy('lastSeenAt', 'desc'),
        limit(WORKSPACE_PAGE_LIMITS.terminals)
      );

  const primaryUnsub = onSnapshot(
    primaryQuery,
    (snap) => {
      onTerminals(mapTerminals(snap.docs));
    },
    (err) => {
      if (isMissingIndexError(err) && !disposed && !fallbackUnsub && !isBootstrapAdmin) {
        fallbackUnsub = onSnapshot(
          query(colRef, where('authorizedEmails', 'array-contains', email), limit(WORKSPACE_PAGE_LIMITS.terminals)),
          (snap) => {
            onTerminals(mapTerminals(snap.docs));
          },
          () => undefined
        );
      }
    }
  );

  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function deleteTerminalSession(deviceId: string): Promise<void> {
  assertPosPrimaryWriteAllowed('Eliminar terminal');
  const cleanId = sanitizeFirestoreId(deviceId, 'term').slice(0, 64);
  const termRef = doc(db, 'pos_terminals', cleanId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(termRef);
      if (snap.exists()) {
        tx.delete(termRef);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `pos_terminals/${cleanId}`);
  }
}

export function subscribeFirestoreSyncPulse(onSynced: (syncedAtMs: number) => void): () => void {
  return onSnapshotsInSync(db, () => {
    const now = Date.now();
    markSnapshotsInSync(now);
    onSynced(now);
  });
}

// -----------------------------------------------------------------------------
// Digital Menu Incoming Orders (/digital_menu_orders)
// -----------------------------------------------------------------------------

function mapDigitalMenuOrderDoc(d: QueryDocumentSnapshot<DocumentData>): DigitalMenuOrder {
  const x = d.data();
  return {
    id: String(x.id || d.id),
    customerName: String(x.customerName || 'Cliente'),
    customerPhone: typeof x.customerPhone === 'string' && x.customerPhone ? x.customerPhone : undefined,
    service:
      x.service === 'domicilio' || x.service === 'para_llevar' || x.service === 'mesa'
        ? x.service
        : 'mesa',
    tableOrLocation: String(x.tableOrLocation || 'Mesa'),
    note: typeof x.note === 'string' && x.note ? x.note : undefined,
    items: Array.isArray(x.items)
      ? x.items.map((it: OrderItem, idx: number) => ({
          ...it,
          lineId: it.lineId || `${it.key}-${idx}`,
          note: it.note || '',
          station: it.station === 'barra' ? 'barra' : 'cocina',
          itemStatus: it.itemStatus || 'pending',
        }))
      : [],
    totalCents: Number(x.totalCents) || 0,
    status:
      x.status === 'accepted' || x.status === 'rejected' || x.status === 'pending_pos'
        ? x.status
        : 'pending_pos',
    source: 'menu_digital',
    acceptedOrderId: typeof x.acceptedOrderId === 'string' ? x.acceptedOrderId : undefined,
    acceptedBy: typeof x.acceptedBy === 'string' ? x.acceptedBy : undefined,
    createdAt: tsToIso(x.createdAt),
    updatedAt: tsToIso(x.updatedAt),
  };
}

function derivePublicOrderFolio(orderId: string): string {
  const clean = String(orderId || '')
    .replace(/^dmo-/i, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  return `#${(clean.slice(-5) || 'PED1').padStart(4, '0')}`;
}

function sanitizePublicTrackerLocation(
  service: DigitalMenuServiceType,
  tableOrLocation: string
): string {
  if (service === 'domicilio') return 'Entrega a domicilio';
  if (service === 'para_llevar') return 'Para Llevar (Mostrador)';
  return boundStr(tableOrLocation, 40, 'Mesa');
}

export async function fsSubmitDigitalMenuOrder(input: {
  customerName: string;
  customerPhone?: string;
  service: DigitalMenuServiceType;
  tableOrLocation: string;
  note?: string;
  items: OrderItem[];
  totalCents: number;
}): Promise<DigitalMenuOrder> {
  const cleanId = sanitizeFirestoreId(
    `dmo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    'dmo'
  );
  const cleanCustomer = boundStr(input.customerName, 80, 'Cliente') || 'Cliente';
  const cleanLocation = boundStr(input.tableOrLocation, 40, 'Mesa') || 'Mesa';
  const cleanPhone = input.customerPhone ? boundStr(input.customerPhone, 30) : '';
  const cleanNote = input.note ? boundStr(input.note, 300) : '';
  const cleanItems = sanitizeOrderItemsForFirestore(input.items.slice(0, 40));
  const safeTotal = Math.min(5_000_000, Math.max(100, Math.round(Number(input.totalCents) || 100)));
  const itemCount = Math.min(
    100,
    Math.max(1, cleanItems.reduce((sum, it) => sum + Math.max(1, Number(it.qty) || 1), 0))
  );

  if (cleanItems.length === 0) {
    throw new Error('Agrega al menos un platillo o bebida a tu pedido.');
  }

  const payload: Record<string, unknown> = {
    id: cleanId,
    customerName: cleanCustomer,
    service: input.service,
    tableOrLocation: cleanLocation,
    items: cleanItems,
    totalCents: safeTotal,
    status: 'pending_pos',
    source: 'menu_digital',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanPhone) payload.customerPhone = cleanPhone;
  if (cleanNote) payload.note = cleanNote;

  const publicTrackerPayload: Record<string, unknown> = {
    id: cleanId,
    folio: derivePublicOrderFolio(cleanId),
    customerName: cleanCustomer,
    service: input.service,
    tableOrLocation: sanitizePublicTrackerLocation(input.service, cleanLocation),
    status: 'recibido',
    totalCents: safeTotal,
    itemCount,
    estimatedMinutes: 20,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'digital_menu_orders', cleanId), payload);
  batch.set(doc(db, 'menu_order_status', cleanId), publicTrackerPayload);
  await batch.commit();

  const nowIso = new Date().toISOString();
  return {
    id: cleanId,
    customerName: cleanCustomer,
    customerPhone: cleanPhone || undefined,
    service: input.service,
    tableOrLocation: cleanLocation,
    note: cleanNote || undefined,
    items: cleanItems.map((it, idx) => ({
      key: String(it.key),
      name: String(it.name),
      priceCents: Number(it.priceCents),
      qty: Number(it.qty),
      note: typeof it.note === 'string' ? it.note : '',
      ...(Array.isArray(it.modifiers) && it.modifiers.length > 0
        ? {
            modifiers: it.modifiers.map((m) => ({
              name: String((m as { name?: unknown }).name || ''),
              priceCents: Number((m as { priceCents?: unknown }).priceCents) || 0,
            })),
          }
        : {}),
      lineId: typeof it.lineId === 'string' ? it.lineId : `${it.key}-${idx}`,
      station: it.station === 'barra' ? 'barra' : 'cocina',
      itemStatus: 'pending',
    })),
    totalCents: safeTotal,
    status: 'pending_pos',
    source: 'menu_digital',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function subscribePublicOrderStatus(
  orderId: string,
  onStatus: (record: PublicOrderStatusRecord | null) => void
): () => void {
  const cleanId = sanitizeFirestoreId(orderId, 'dmo');
  return onSnapshot(
    doc(db, 'menu_order_status', cleanId),
    (snap) => {
      if (!snap.exists()) {
        onStatus(null);
        return;
      }
      const x = snap.data();
      const rawStatus = String(x.status || 'recibido');
      const status: PublicOrderTrackingStatus =
        rawStatus === 'en_cocina' || rawStatus === 'listo' || rawStatus === 'rechazado'
          ? rawStatus
          : 'recibido';
      onStatus({
        id: String(x.id || snap.id),
        folio: String(x.folio || derivePublicOrderFolio(snap.id)),
        customerName: String(x.customerName || 'Cliente'),
        service:
          x.service === 'domicilio' || x.service === 'para_llevar' || x.service === 'mesa'
            ? x.service
            : 'mesa',
        tableOrLocation: String(x.tableOrLocation || 'Mesa'),
        status,
        totalCents: Number(x.totalCents) || 0,
        itemCount: Number(x.itemCount) || 1,
        estimatedMinutes: typeof x.estimatedMinutes === 'number' ? x.estimatedMinutes : undefined,
        acceptedOrderId: typeof x.acceptedOrderId === 'string' ? x.acceptedOrderId : undefined,
        createdAt: tsToIso(x.createdAt),
        updatedAt: tsToIso(x.updatedAt),
      });
    },
    () => undefined
  );
}

export function subscribeDigitalMenuOrders(
  onOrders: (orders: DigitalMenuOrder[]) => void,
  onWarning?: (err: Error) => void
): () => void {
  const colRef = collection(db, 'digital_menu_orders');
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryQ = query(
    colRef,
    where('source', '==', 'menu_digital'),
    where('status', '==', 'pending_pos'),
    orderBy('createdAt', 'asc'),
    limit(50)
  );

  const emitSorted = (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    const mapped = docs
      .map(mapDigitalMenuOrderDoc)
      .filter((o) => o.status === 'pending_pos')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    onOrders(mapped);
  };

  const primaryUnsub = onSnapshot(
    primaryQ,
    (snap) => emitSorted(snap.docs),
    (err) => {
      if (isMissingIndexError(err) && !disposed && !fallbackUnsub) {
        const fbQ = query(
          colRef,
          where('source', '==', 'menu_digital'),
          limit(50)
        );
        fallbackUnsub = onSnapshot(
          fbQ,
          (snap) => emitSorted(snap.docs),
          (fbErr) => {
            onWarning?.(fbErr instanceof Error ? fbErr : new Error(String(fbErr)));
          }
        );
        return;
      }
      onWarning?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsUpdateDigitalMenuOrderStatus(
  menuOrderId: string,
  status: 'accepted' | 'rejected',
  staffName: string,
  acceptedOrderId?: string
): Promise<void> {
  assertPosPrimaryWriteAllowed('Actualizar pedido menú digital');
  const cleanId = sanitizeFirestoreId(menuOrderId, 'dmo');
  const ref = doc(db, 'digital_menu_orders', cleanId);
  const trackerRef = doc(db, 'menu_order_status', cleanId);
  const updatePayload: Record<string, unknown> = {
    status,
    acceptedBy: boundStr(staffName, 80, 'POS Staff'),
    updatedAt: serverTimestamp(),
  };
  if (acceptedOrderId) {
    updatePayload.acceptedOrderId = sanitizeFirestoreId(acceptedOrderId, 'ord');
  }

  const finishUpload = beginPendingUpload(`Actualizar pedido menú digital (${status})`);
  try {
    await updateDoc(ref, updatePayload);
    const trackerSnap = await getDoc(trackerRef).catch(() => null);
    if (trackerSnap?.exists()) {
      const trackerUpdate: Record<string, unknown> = {
        status: status === 'accepted' ? 'en_cocina' : 'rechazado',
        updatedAt: serverTimestamp(),
      };
      if (acceptedOrderId) {
        trackerUpdate.acceptedOrderId = sanitizeFirestoreId(acceptedOrderId, 'ord');
      }
      await updateDoc(trackerRef, trackerUpdate).catch(() => undefined);
    }
  } finally {
    finishUpload();
  }
}

export async function fsSyncOrderStatusToPublicTracker(
  digitalMenuOrderId: string,
  posOrderStatus: Order['status']
): Promise<void> {
  if (!digitalMenuOrderId) return;
  const cleanId = sanitizeFirestoreId(digitalMenuOrderId, 'dmo');
  const trackerRef = doc(db, 'menu_order_status', cleanId);
  const nextStatus: PublicOrderTrackingStatus =
    posOrderStatus === 'ready' || posOrderStatus === 'served' || posOrderStatus === 'closed' || posOrderStatus === 'delivered'
      ? 'listo'
      : 'en_cocina';

  const snap = await getDoc(trackerRef).catch(() => null);
  if (!snap?.exists()) return;
  const currentStatus = snap.data()?.status;
  if (currentStatus === nextStatus || currentStatus === 'rechazado') return;
  await updateDoc(trackerRef, {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}
