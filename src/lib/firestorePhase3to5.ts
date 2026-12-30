import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { sanitizeFirestoreId } from './firestoreSync';
import type {
  CashCutRecord,
  CashRegister,
  ComboComponent,
  ExpenseCategory,
  ExpenseRecord,
  PriceList,
  SoftProduct,
  UserRole,
} from '../types';
import type { CustomerAccount, CustomerLedgerEntry } from '../utils/customers';
import { loadCashCutHistory, loadCashRegisters, loadExpenses, loadUserRegisterAssignments } from '../utils/expenses';
import { loadComboMap, loadFavoriteKeys, loadPriceLists, loadStrictStockLock } from '../utils/catalogExtras';
import { loadCustomers } from '../utils/customers';
import {
  prunePriceListOverrides,
  readMigrationState,
  saveMigrationState,
  shouldPreferLocalByUpdatedAt,
} from '../utils/phase3to5Migration';

const LIMITS = {
  cashRegisters: 50,
  cashCuts: 120,
  expenses: 200,
  priceLists: 30,
  customers: 250,
  ledger: 120,
} as const;

const VALID_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Insumos',
  'Renta',
  'Servicios',
  'Nómina',
  'Mantenimiento',
  'Otros',
];

function bound(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : fallback;
  return s.slice(0, maxLen);
}

function emailList(list: string[], extra?: string | null): string[] {
  const out = new Set<string>();
  for (const e of list || []) {
    if (typeof e === 'string' && e.trim()) out.add(e.trim().toLowerCase());
  }
  if (extra && extra.trim()) out.add(extra.trim().toLowerCase());
  return Array.from(out).slice(0, 50);
}

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function toFirestoreTimestamp(isoOrDate?: string | Date | null): Timestamp {
  if (!isoOrDate) return Timestamp.now();
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return Timestamp.now();
  return Timestamp.fromDate(d);
}

function isMissingIndexErr(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || err || '');
  return msg.includes('index') || msg.includes('FAILED_PRECONDITION');
}

function scopedListQuery(colName: string, email: string, sortField: string | null, dir: 'asc' | 'desc', maxRows: number) {
  const col = collection(db, colName);
  const cleanEmail = email.trim().toLowerCase();
  if (sortField) {
    return query(col, where('authorizedEmails', 'array-contains', cleanEmail), orderBy(sortField, dir), limit(maxRows));
  }
  return query(col, where('authorizedEmails', 'array-contains', cleanEmail), limit(maxRows));
}

// -----------------------------------------------------------------------------
// Cash Registers (read: POS staff; write: Admin only)
// -----------------------------------------------------------------------------
function mapCashRegister(id: string, d: DocumentData): CashRegister {
  return {
    id: String(d.id || id),
    name: String(d.name || 'Caja'),
    ...(typeof d.area === 'string' && d.area ? { area: d.area } : {}),
    isActive: d.isActive !== false,
    ...(d.isDefault === true ? { isDefault: true } : {}),
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
  };
}

export function fsSubscribeCashRegisters(
  user: User,
  onData: (rows: CashRegister[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryUnsub = onSnapshot(
    scopedListQuery('cashRegisters', email, 'createdAt', 'asc', LIMITS.cashRegisters),
    (snap) => onData(snap.docs.map((d) => mapCashRegister(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          scopedListQuery('cashRegisters', email, null, 'asc', LIMITS.cashRegisters),
          (snap) => onData(snap.docs.map((d) => mapCashRegister(d.id, d.data()))),
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, 'cashRegisters'))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'cashRegisters');
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsSaveCashRegister(
  reg: CashRegister,
  user: User,
  authorizedEmails: string[]
): Promise<void> {
  const regId = sanitizeFirestoreId(reg.id, 'caja');
  const ref = doc(db, 'cashRegisters', regId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingData = snap.exists() ? snap.data() : null;
      const payload: Record<string, unknown> = {
        id: regId,
        name: bound(reg.name, 60, 'Caja'),
        isActive: reg.isActive !== false,
        createdAt: existingData?.createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
        ownerUid: existingData?.ownerUid ? String(existingData.ownerUid) : sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: emailList(authorizedEmails, user.email),
      };
      if (reg.area && reg.area.trim()) payload.area = bound(reg.area, 60);
      if (reg.isDefault === true) payload.isDefault = true;
      tx.set(ref, payload);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cashRegisters/${regId}`);
  }
}

export async function fsDeleteCashRegister(registerId: string): Promise<void> {
  const regId = sanitizeFirestoreId(registerId, 'caja');
  try {
    await deleteDoc(doc(db, 'cashRegisters', regId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `cashRegisters/${regId}`);
  }
}

// -----------------------------------------------------------------------------
// Cash Cuts (read: Admin & Caja ONLY; create: Admin & Caja)
// -----------------------------------------------------------------------------
function mapCashCut(id: string, d: DocumentData): CashCutRecord {
  return {
    id: String(d.id || id),
    closedAt: toIso(d.closedAt),
    closedByUser: String(d.closedByUser || 'Caja'),
    ...(typeof d.cashRegisterId === 'string' && d.cashRegisterId ? { cashRegisterId: d.cashRegisterId } : {}),
    ...(typeof d.cashRegisterName === 'string' && d.cashRegisterName ? { cashRegisterName: d.cashRegisterName } : {}),
    blindCut: Boolean(d.blindCut),
    expectedCashCents: Math.max(0, Math.round(Number(d.expectedCashCents) || 0)),
    actualCashCents: Math.max(0, Math.round(Number(d.actualCashCents) || 0)),
    differenceCents: Math.round(Number(d.differenceCents) || 0),
    expectedCardCents: Math.max(0, Math.round(Number(d.expectedCardCents) || 0)),
    ...(typeof d.countedCardCents === 'number' ? { countedCardCents: Math.round(d.countedCardCents) } : {}),
    ...(typeof d.cardDifferenceCents === 'number' ? { cardDifferenceCents: Math.round(d.cardDifferenceCents) } : {}),
    expectedTransferCents: Math.max(0, Math.round(Number(d.expectedTransferCents) || 0)),
    ...(typeof d.countedTransferCents === 'number' ? { countedTransferCents: Math.round(d.countedTransferCents) } : {}),
    ...(typeof d.transferDifferenceCents === 'number' ? { transferDifferenceCents: Math.round(d.transferDifferenceCents) } : {}),
    totalDifferenceCents: Math.round(Number(d.totalDifferenceCents) || 0),
    updatedAt: toIso(d.updatedAt),
  };
}

export function fsSubscribeCashCuts(
  user: User,
  role: UserRole,
  onData: (rows: CashCutRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  // Privacy gate: mesero and cocina never read cashCuts
  if (role !== 'admin' && role !== 'caja') return () => undefined;
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryUnsub = onSnapshot(
    scopedListQuery('cashCuts', email, 'closedAt', 'desc', LIMITS.cashCuts),
    (snap) => onData(snap.docs.map((d) => mapCashCut(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          scopedListQuery('cashCuts', email, null, 'desc', LIMITS.cashCuts),
          (snap) => {
            const rows = snap.docs
              .map((d) => mapCashCut(d.id, d.data()))
              .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
            onData(rows);
          },
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, 'cashCuts'))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'cashCuts');
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsSaveCashCut(
  cut: CashCutRecord,
  user: User,
  authorizedEmails: string[]
): Promise<void> {
  const cutId = sanitizeFirestoreId(cut.id, 'cut');
  const expectedCashCents = Math.max(0, Math.round(Number(cut.expectedCashCents) || 0));
  const actualCashCents = Math.max(0, Math.round(Number(cut.actualCashCents) || 0));
  const differenceCents = actualCashCents - expectedCashCents;
  const expectedCardCents = Math.max(0, Math.round(Number(cut.expectedCardCents) || 0));
  const expectedTransferCents = Math.max(0, Math.round(Number(cut.expectedTransferCents) || 0));

  const payload: Record<string, unknown> = {
    id: cutId,
    closedAt: toFirestoreTimestamp(cut.closedAt),
    closedByUser: bound(cut.closedByUser, 80, 'Caja'),
    blindCut: Boolean(cut.blindCut),
    expectedCashCents,
    actualCashCents,
    differenceCents,
    expectedCardCents,
    expectedTransferCents,
    totalDifferenceCents: Math.round(Number(cut.totalDifferenceCents) || differenceCents),
    updatedAt: serverTimestamp(),
    ownerUid: sanitizeFirestoreId(user.uid, 'usr'),
    authorizedEmails: emailList(authorizedEmails, user.email),
  };
  if (cut.cashRegisterId) payload.cashRegisterId = sanitizeFirestoreId(cut.cashRegisterId, 'caja');
  if (cut.cashRegisterName) payload.cashRegisterName = bound(cut.cashRegisterName, 60);
  if (typeof cut.countedCardCents === 'number') {
    const countedCard = Math.max(0, Math.round(cut.countedCardCents));
    payload.countedCardCents = countedCard;
    payload.cardDifferenceCents = countedCard - expectedCardCents;
  }
  if (typeof cut.countedTransferCents === 'number') {
    const countedTransfer = Math.max(0, Math.round(cut.countedTransferCents));
    payload.countedTransferCents = countedTransfer;
    payload.transferDifferenceCents = countedTransfer - expectedTransferCents;
  }

  try {
    await setDoc(doc(db, 'cashCuts', cutId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cashCuts/${cutId}`);
  }
}

// -----------------------------------------------------------------------------
// Expenses (read: POS staff; write: Admin only)
// -----------------------------------------------------------------------------
function mapExpense(id: string, d: DocumentData): ExpenseRecord {
  const cat = VALID_EXPENSE_CATEGORIES.includes(d.category as ExpenseCategory)
    ? (d.category as ExpenseCategory)
    : 'Otros';
  return {
    id: String(d.id || id),
    title: String(d.title || 'Gasto'),
    category: cat,
    amountCents: Math.max(0, Math.round(Number(d.amountCents) || 0)),
    dueDate: typeof d.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.dueDate) ? d.dueDate : toIso(d.createdAt).slice(0, 10),
    status: d.status === 'pagado' ? 'pagado' : 'pendiente',
    ...(d.paidAt ? { paidAt: toIso(d.paidAt) } : {}),
    ...(typeof d.notes === 'string' && d.notes ? { notes: d.notes } : {}),
    ...(typeof d.inventoryClave === 'number' ? { inventoryClave: Math.round(d.inventoryClave) } : {}),
    ...(typeof d.inventoryQty === 'number' ? { inventoryQty: d.inventoryQty } : {}),
    ...(d.updateCostAndStock === true ? { updateCostAndStock: true } : {}),
    ...(typeof d.cashRegisterId === 'string' && d.cashRegisterId ? { cashRegisterId: d.cashRegisterId } : {}),
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
    createdBy: String(d.createdBy || 'Admin'),
  };
}

export function fsSubscribeExpenses(
  user: User,
  onData: (rows: ExpenseRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryUnsub = onSnapshot(
    scopedListQuery('expenses', email, 'dueDate', 'desc', LIMITS.expenses),
    (snap) => onData(snap.docs.map((d) => mapExpense(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          scopedListQuery('expenses', email, null, 'desc', LIMITS.expenses),
          (snap) => {
            const rows = snap.docs
              .map((d) => mapExpense(d.id, d.data()))
              .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
            onData(rows);
          },
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, 'expenses'))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'expenses');
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsSaveExpense(
  exp: ExpenseRecord,
  user: User,
  authorizedEmails: string[]
): Promise<void> {
  const expId = sanitizeFirestoreId(exp.id, 'exp');
  const ref = doc(db, 'expenses', expId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingData = snap.exists() ? snap.data() : null;
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(exp.dueDate || '')
        ? exp.dueDate
        : new Date().toISOString().slice(0, 10);
      const payload: Record<string, unknown> = {
        id: expId,
        title: bound(exp.title, 120, 'Gasto'),
        category: VALID_EXPENSE_CATEGORIES.includes(exp.category) ? exp.category : 'Otros',
        amountCents: Math.min(100000000, Math.max(0, Math.round(Number(exp.amountCents) || 0))),
        dueDate,
        status: exp.status === 'pagado' ? 'pagado' : 'pendiente',
        createdBy: bound(exp.createdBy, 80, user.displayName || 'Admin'),
        createdAt: existingData?.createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
        ownerUid: existingData?.ownerUid ? String(existingData.ownerUid) : sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: emailList(authorizedEmails, user.email),
      };
      if (exp.paidAt) payload.paidAt = toFirestoreTimestamp(exp.paidAt);
      if (exp.notes && exp.notes.trim()) payload.notes = bound(exp.notes, 240);
      if (typeof exp.inventoryClave === 'number' && Number.isFinite(exp.inventoryClave)) {
        payload.inventoryClave = Math.round(exp.inventoryClave);
      }
      if (typeof exp.inventoryQty === 'number' && Number.isFinite(exp.inventoryQty) && exp.inventoryQty >= 0) {
        payload.inventoryQty = Math.min(100000, exp.inventoryQty);
      }
      if (exp.updateCostAndStock === true) payload.updateCostAndStock = true;
      if (exp.cashRegisterId) payload.cashRegisterId = sanitizeFirestoreId(exp.cashRegisterId, 'caja');
      tx.set(ref, payload);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `expenses/${expId}`);
  }
}

export async function fsDeleteExpense(expenseId: string): Promise<void> {
  const expId = sanitizeFirestoreId(expenseId, 'exp');
  try {
    await deleteDoc(doc(db, 'expenses', expId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `expenses/${expId}`);
  }
}

// -----------------------------------------------------------------------------
// Price Lists (read: POS staff; write: Admin only; max 300 override keys)
// -----------------------------------------------------------------------------
function mapPriceList(id: string, d: DocumentData): PriceList {
  const rawMap = d.pricesByProductKey && typeof d.pricesByProductKey === 'object' ? d.pricesByProductKey : {};
  const pricesByProductKey: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawMap)) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) pricesByProductKey[k] = Math.round(n);
  }
  return {
    id: String(d.id || id),
    name: String(d.name || 'Lista'),
    ...(d.isDefault === true ? { isDefault: true } : {}),
    ...(typeof d.discountPct === 'number' ? { discountPct: d.discountPct } : {}),
    pricesByProductKey,
    updatedAt: toIso(d.updatedAt),
  };
}

export function fsSubscribePriceLists(
  user: User,
  onData: (rows: PriceList[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryUnsub = onSnapshot(
    scopedListQuery('priceLists', email, 'updatedAt', 'desc', LIMITS.priceLists),
    (snap) => onData(snap.docs.map((d) => mapPriceList(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          scopedListQuery('priceLists', email, null, 'desc', LIMITS.priceLists),
          (snap) => onData(snap.docs.map((d) => mapPriceList(d.id, d.data()))),
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, 'priceLists'))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'priceLists');
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsSavePriceList(
  priceList: PriceList,
  user: User,
  authorizedEmails: string[],
  basePriceByKey?: Record<string, number>
): Promise<void> {
  const listId = sanitizeFirestoreId(priceList.id, 'plist');
  const ref = doc(db, 'priceLists', listId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingData = snap.exists() ? snap.data() : null;
      const pruned = prunePriceListOverrides(priceList.pricesByProductKey, basePriceByKey);
      const payload: Record<string, unknown> = {
        id: listId,
        name: bound(priceList.name, 80, 'Lista'),
        pricesByProductKey: pruned,
        updatedAt: serverTimestamp(),
        ownerUid: existingData?.ownerUid ? String(existingData.ownerUid) : sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: emailList(authorizedEmails, user.email),
      };
      if (priceList.isDefault === true) payload.isDefault = true;
      if (typeof priceList.discountPct === 'number' && Number.isFinite(priceList.discountPct)) {
        payload.discountPct = Math.min(90, Math.max(0, priceList.discountPct));
      }
      tx.set(ref, payload);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `priceLists/${listId}`);
  }
}

export async function fsDeletePriceList(listId: string): Promise<void> {
  const cleanId = sanitizeFirestoreId(listId, 'plist');
  try {
    await deleteDoc(doc(db, 'priceLists', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `priceLists/${cleanId}`);
  }
}

// -----------------------------------------------------------------------------
// Customers & Ledger Subcollection (exact delta atomic transactions)
// -----------------------------------------------------------------------------
function mapCustomer(id: string, d: DocumentData): CustomerAccount {
  return {
    id: String(d.id || id),
    name: String(d.name || 'Cliente'),
    phone: String(d.phone || ''),
    ...(typeof d.notes === 'string' && d.notes ? { notes: d.notes } : {}),
    ...(typeof d.discountPct === 'number' ? { discountPct: d.discountPct } : {}),
    balanceCents: Math.max(0, Math.round(Number(d.balanceCents) || 0)),
    ledger: [],
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
  };
}

function mapLedgerEntry(id: string, d: DocumentData): CustomerLedgerEntry {
  return {
    id: String(d.id || id),
    at: toIso(d.at),
    type: d.type === 'abono' ? 'abono' : 'cargo',
    amountCents: Math.max(1, Math.round(Number(d.amountCents) || 1)),
    note: String(d.note || ''),
  };
}

export function fsSubscribeCustomers(
  user: User,
  onData: (rows: CustomerAccount[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;

  const primaryUnsub = onSnapshot(
    scopedListQuery('customers', email, 'updatedAt', 'desc', LIMITS.customers),
    (snap) => onData(snap.docs.map((d) => mapCustomer(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          scopedListQuery('customers', email, null, 'desc', LIMITS.customers),
          (snap) => {
            const rows = snap.docs
              .map((d) => mapCustomer(d.id, d.data()))
              .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
            onData(rows);
          },
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, 'customers'))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'customers');
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export function fsSubscribeCustomerLedger(
  customerId: string,
  user: User,
  onData: (rows: CustomerLedgerEntry[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const custId = sanitizeFirestoreId(customerId, 'cust');
  const email = (user.email || '').toLowerCase();
  if (!email) return () => undefined;
  let disposed = false;
  let fallbackUnsub: (() => void) | null = null;
  const subCol = collection(db, 'customers', custId, 'ledger');

  const primaryUnsub = onSnapshot(
    query(subCol, where('authorizedEmails', 'array-contains', email), orderBy('at', 'desc'), limit(LIMITS.ledger)),
    (snap) => onData(snap.docs.map((d) => mapLedgerEntry(d.id, d.data()))),
    (err) => {
      if (isMissingIndexErr(err) && !disposed && !fallbackUnsub) {
        fallbackUnsub = onSnapshot(
          query(subCol, where('authorizedEmails', 'array-contains', email), limit(LIMITS.ledger)),
          (snap) => {
            const rows = snap.docs
              .map((d) => mapLedgerEntry(d.id, d.data()))
              .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
            onData(rows);
          },
          (fe) => (onError ? onError(fe) : handleFirestoreError(fe, OperationType.LIST, `customers/${custId}/ledger`))
        );
        return;
      }
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, `customers/${custId}/ledger`);
    }
  );
  return () => {
    disposed = true;
    primaryUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function fsSaveCustomerProfile(
  customer: Pick<CustomerAccount, 'id' | 'name' | 'phone' | 'notes' | 'discountPct' | 'balanceCents'>,
  user: User,
  authorizedEmails: string[]
): Promise<void> {
  const custId = sanitizeFirestoreId(customer.id, 'cust');
  const ref = doc(db, 'customers', custId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingData = snap.exists() ? snap.data() : null;
      const payload: Record<string, unknown> = {
        id: custId,
        name: bound(customer.name, 120, 'Cliente'),
        phone: bound(customer.phone, 40, ''),
        balanceCents: existingData ? Math.max(0, Math.round(Number(existingData.balanceCents) || 0)) : Math.max(0, Math.round(Number(customer.balanceCents) || 0)),
        createdAt: existingData?.createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
        ownerUid: existingData?.ownerUid ? String(existingData.ownerUid) : sanitizeFirestoreId(user.uid, 'usr'),
        authorizedEmails: emailList(authorizedEmails, user.email),
      };
      if (customer.notes && customer.notes.trim()) payload.notes = bound(customer.notes, 240);
      if (typeof customer.discountPct === 'number' && Number.isFinite(customer.discountPct)) {
        payload.discountPct = Math.min(50, Math.max(0, customer.discountPct));
      }
      tx.set(ref, payload);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `customers/${custId}`);
  }
}

export async function fsDeleteCustomer(customerId: string): Promise<void> {
  const custId = sanitizeFirestoreId(customerId, 'cust');
  try {
    await deleteDoc(doc(db, 'customers', custId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `customers/${custId}`);
  }
}

export async function fsRecordCustomerLedgerEntry(params: {
  customerId: string;
  entryId?: string;
  type: 'cargo' | 'abono';
  amountCents: number;
  note: string;
  recordedBy: string;
  user: User;
  authorizedEmails: string[];
}): Promise<number> {
  const custId = sanitizeFirestoreId(params.customerId, 'cust');
  const entryId = sanitizeFirestoreId(params.entryId || `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'led');
  const amount = Math.round(Number(params.amountCents) || 0);
  if (amount <= 0) {
    throw new Error('El monto debe ser mayor a cero.');
  }
  const custRef = doc(db, 'customers', custId);
  const entryRef = doc(db, 'customers', custId, 'ledger', entryId);

  try {
    return await runTransaction(db, async (tx) => {
      const custSnap = await tx.get(custRef);
      if (!custSnap.exists()) {
        throw new Error('Cliente no encontrado en Firestore.');
      }
      const prevBal = Math.max(0, Math.round(Number(custSnap.data().balanceCents) || 0));
      if (params.type === 'abono' && amount > prevBal) {
        throw new Error('El abono no puede superar el saldo pendiente del cliente.');
      }
      const nextBal = params.type === 'cargo' ? prevBal + amount : prevBal - amount;

      tx.update(custRef, {
        balanceCents: nextBal,
        updatedAt: serverTimestamp(),
      });
      tx.set(entryRef, {
        id: entryId,
        type: params.type,
        amountCents: amount,
        note: bound(params.note, 200, params.type === 'cargo' ? 'Cargo' : 'Abono'),
        recordedBy: bound(params.recordedBy, 80, params.user.displayName || 'Caja'),
        balanceAfterCents: nextBal,
        at: serverTimestamp(),
        ownerUid: sanitizeFirestoreId(params.user.uid, 'usr'),
        authorizedEmails: emailList(params.authorizedEmails, params.user.email),
      });
      return nextBal;
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('abono') || err.message.includes('monto') || err.message.includes('encontrado'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `customers/${custId}/ledger/${entryId}`);
    return 0;
  }
}

// -----------------------------------------------------------------------------
// Targeted Optional-Field Updaters on Existing Collections
// -----------------------------------------------------------------------------
export async function fsUpdateStrictStockLock(enabled: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'pos_config', 'main'), {
      strictStockLock: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'pos_config/main');
  }
}

export async function fsUpdateStaffAllowedRegisters(
  staffId: string,
  allowedCashRegisterIds: string[]
): Promise<void> {
  const cleanId = sanitizeFirestoreId(staffId, 'usr');
  const cleanRegs = Array.from(new Set(allowedCashRegisterIds.map((r) => sanitizeFirestoreId(r, 'caja')))).slice(0, 20);
  try {
    await updateDoc(doc(db, 'staff_users', cleanId), {
      allowedCashRegisterIds: cleanRegs,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staff_users/${cleanId}`);
  }
}

export async function fsUpdateProductExtras(
  productKey: string,
  extras: { isFavorite?: boolean; isCombo?: boolean; comboItems?: ComboComponent[] }
): Promise<void> {
  const prodId = sanitizeFirestoreId(productKey, 'prod').slice(0, 64);
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof extras.isFavorite === 'boolean') patch.isFavorite = extras.isFavorite;
  if (typeof extras.isCombo === 'boolean') patch.isCombo = extras.isCombo;
  if (Array.isArray(extras.comboItems)) {
    patch.comboItems = extras.comboItems
      .filter((c) => c && typeof c.productKey === 'string' && c.productKey.trim() && Number(c.qty) > 0)
      .slice(0, 20)
      .map((c) => ({
        productKey: sanitizeFirestoreId(c.productKey, 'prod').slice(0, 64),
        qty: Math.min(50, Math.max(0.01, Number(c.qty))),
      }));
  }
  try {
    await updateDoc(doc(db, 'products', prodId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${prodId}`);
  }
}

// -----------------------------------------------------------------------------
// Idempotent One-Time Migration from localStorage -> Cloud Firestore
// Keeps localStorage intact as emergency backup and compares UTC ms updatedAt.
// -----------------------------------------------------------------------------
export interface MigrationResult {
  migratedCount: number;
  skippedCollections: string[];
  errors: string[];
}

export async function migrateLocalPhase3to5ToFirestore(params: {
  user: User;
  role: UserRole;
  authorizedEmails: string[];
  ownerUid: string;
  products: SoftProduct[];
}): Promise<MigrationResult> {
  const { user, role, authorizedEmails, ownerUid, products } = params;
  const result: MigrationResult = { migratedCount: 0, skippedCollections: [], errors: [] };
  if (!user?.uid || !user.emailVerified) return result;
  if (role !== 'admin' && role !== 'caja') {
    result.skippedCollections.push('all (rol sin permiso de escritura)');
    return result;
  }

  const workspaceKey = sanitizeFirestoreId(ownerUid || user.uid, 'ws');
  const state = readMigrationState(workspaceKey);
  const nowIso = new Date().toISOString();
  const basePriceByKey: Record<string, number> = {};
  for (const p of products || []) {
    if (p?.key) basePriceByKey[p.key] = Math.round(Number(p.priceCents) || 0);
  }

  const markDone = (col: keyof typeof state.completedCollections) => {
    state.completedCollections[col] = nowIso;
    saveMigrationState(state);
  };

  // --- Admin-only collections ---
  if (role === 'admin') {
    if (!state.completedCollections.cashRegisters) {
      try {
        const localRegs = loadCashRegisters();
        for (const reg of localRegs) {
          const regId = sanitizeFirestoreId(reg.id, 'caja');
          const snap = await getDoc(doc(db, 'cashRegisters', regId));
          if (!snap.exists() || shouldPreferLocalByUpdatedAt(reg.updatedAt || nowIso, snap.data().updatedAt)) {
            await fsSaveCashRegister(reg, user, authorizedEmails);
            result.migratedCount += 1;
          }
        }
        markDone('cashRegisters');
      } catch (e) {
        result.errors.push(`cashRegisters: ${String((e as Error)?.message || e)}`);
      }
    }

    if (!state.completedCollections.expenses) {
      try {
        const localExps = loadExpenses();
        for (const exp of localExps) {
          const expId = sanitizeFirestoreId(exp.id, 'exp');
          const snap = await getDoc(doc(db, 'expenses', expId));
          if (!snap.exists() || shouldPreferLocalByUpdatedAt(exp.updatedAt || exp.createdAt, snap.data().updatedAt)) {
            await fsSaveExpense(exp, user, authorizedEmails);
            result.migratedCount += 1;
          }
        }
        markDone('expenses');
      } catch (e) {
        result.errors.push(`expenses: ${String((e as Error)?.message || e)}`);
      }
    }

    if (!state.completedCollections.priceLists) {
      try {
        const localLists = loadPriceLists();
        for (const pl of localLists) {
          const listId = sanitizeFirestoreId(pl.id, 'plist');
          const snap = await getDoc(doc(db, 'priceLists', listId));
          if (!snap.exists() || shouldPreferLocalByUpdatedAt(pl.updatedAt || nowIso, snap.data().updatedAt)) {
            await fsSavePriceList(pl, user, authorizedEmails, basePriceByKey);
            result.migratedCount += 1;
          }
        }
        markDone('priceLists');
      } catch (e) {
        result.errors.push(`priceLists: ${String((e as Error)?.message || e)}`);
      }
    }

    if (!state.completedCollections.staffRegisters) {
      try {
        const assignMap = loadUserRegisterAssignments();
        for (const [staffId, regIds] of Object.entries(assignMap)) {
          if (!Array.isArray(regIds) || regIds.length === 0) continue;
          const cleanId = sanitizeFirestoreId(staffId, 'usr');
          const snap = await getDoc(doc(db, 'staff_users', cleanId));
          if (snap.exists() && !Array.isArray(snap.data().allowedCashRegisterIds)) {
            await fsUpdateStaffAllowedRegisters(cleanId, regIds);
            result.migratedCount += 1;
          }
        }
        markDone('staffRegisters');
      } catch (e) {
        result.errors.push(`staffRegisters: ${String((e as Error)?.message || e)}`);
      }
    }

    if (!state.completedCollections.productExtras) {
      try {
        const favSet = new Set(loadFavoriteKeys());
        const comboMap = loadComboMap();
        const keys = new Set([...favSet, ...Object.keys(comboMap)]);
        for (const key of keys) {
          const prodId = sanitizeFirestoreId(key, 'prod').slice(0, 64);
          const snap = await getDoc(doc(db, 'products', prodId));
          if (!snap.exists()) continue;
          const comboItems = comboMap[key] || [];
          await fsUpdateProductExtras(prodId, {
            ...(favSet.has(key) ? { isFavorite: true } : {}),
            ...(comboItems.length > 0 ? { isCombo: true, comboItems } : {}),
          });
          result.migratedCount += 1;
        }
        markDone('productExtras');
      } catch (e) {
        result.errors.push(`productExtras: ${String((e as Error)?.message || e)}`);
      }
    }

    if (!state.completedCollections.strictStockLock) {
      try {
        const strictLock = loadStrictStockLock();
        if (strictLock) {
          await fsUpdateStrictStockLock(true);
          result.migratedCount += 1;
        }
        markDone('strictStockLock');
      } catch (e) {
        result.errors.push(`strictStockLock: ${String((e as Error)?.message || e)}`);
      }
    }
  } else {
    result.skippedCollections.push('cashRegisters', 'expenses', 'priceLists', 'staffRegisters', 'productExtras', 'strictStockLock');
  }

  // --- Admin + Caja collections ---
  if (!state.completedCollections.cashCuts) {
    try {
      const localCuts = loadCashCutHistory();
      for (const cut of localCuts) {
        const cutId = sanitizeFirestoreId(cut.id, 'cut');
        const snap = await getDoc(doc(db, 'cashCuts', cutId));
        if (!snap.exists() || shouldPreferLocalByUpdatedAt(cut.updatedAt || cut.closedAt, snap.data().updatedAt)) {
          await fsSaveCashCut(cut, user, authorizedEmails);
          result.migratedCount += 1;
        }
      }
      markDone('cashCuts');
    } catch (e) {
      result.errors.push(`cashCuts: ${String((e as Error)?.message || e)}`);
    }
  }

  if (!state.completedCollections.customers) {
    try {
      const localCustomers = loadCustomers();
      for (const cust of localCustomers) {
        const custId = sanitizeFirestoreId(cust.id, 'cust');
        const snap = await getDoc(doc(db, 'customers', custId));
        if (!snap.exists()) {
          const orderedLedger = [...(cust.ledger || [])].reverse();
          // Start at 0 when replaying ledger so exact-delta rules validate every entry
          const initialBalance = orderedLedger.length > 0 ? 0 : Math.max(0, Math.round(cust.balanceCents || 0));
          await fsSaveCustomerProfile({ ...cust, balanceCents: initialBalance }, user, authorizedEmails);
          for (const entry of orderedLedger) {
            if (!entry || entry.amountCents <= 0) continue;
            await fsRecordCustomerLedgerEntry({
              customerId: custId,
              entryId: entry.id,
              type: entry.type,
              amountCents: entry.amountCents,
              note: entry.note,
              recordedBy: user.displayName || 'Migración',
              user,
              authorizedEmails,
            });
          }
          result.migratedCount += 1;
        } else if (shouldPreferLocalByUpdatedAt(cust.updatedAt, snap.data().updatedAt)) {
          await fsSaveCustomerProfile(cust, user, authorizedEmails);
          result.migratedCount += 1;
        }
      }
      markDone('customers');
    } catch (e) {
      result.errors.push(`customers: ${String((e as Error)?.message || e)}`);
    }
  }

  return result;
}
