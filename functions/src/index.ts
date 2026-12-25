import { randomUUID } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import {
  evaluateServerPinLockout,
  isValidFourDigitPin,
  isWeakDefaultPin,
  nextServerPinFailureState,
  verifyPbkdf2Sha256Pin,
} from './pinCrypto.js';
import {
  authorizeAndClampDiscount,
  hasPosPermission,
  repriceOrderItemsFromCatalog,
  validatePaymentSettlement,
  ValidationRuleError,
  type CatalogProductRecord,
  type OrderItemInput,
  type PaymentMethod,
  type RolePermissions,
  type UserRole,
} from './validators.js';

const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-barbachu-d5d9c18a-3e30-4f57-83ae-eb37592edf0c';

const app = getApps().length > 0 ? getApps()[0] : initializeApp();
const db: Firestore = getFirestore(app, DATABASE_ID);

function sanitizeId(raw: unknown, fallbackPrefix = 'doc'): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!clean) {
    return `${fallbackPrefix}-${Date.now().toString(36)}`;
  }
  return clean.slice(0, 120);
}

interface CallerContext {
  uid: string;
  email: string;
  role: UserRole;
  displayName: string;
  permissionsMatrix: Partial<Record<UserRole, RolePermissions>>;
  authorizedEmails: string[];
}

async function resolveCallerContext(request: CallableRequest<unknown>): Promise<CallerContext> {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Debes iniciar sesión con Google para usar el POS.');
  }
  if (request.auth.token.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Tu correo de Google debe estar verificado.');
  }

  const uid = request.auth.uid;
  const email = String(request.auth.token.email || '').trim().toLowerCase();

  const [adminSnap, userSnap, cfgSnap] = await Promise.all([
    db.doc(`admins/${uid}`).get(),
    db.doc(`users/${uid}`).get(),
    db.doc('pos_config/main').get(),
  ]);

  const cfgData = cfgSnap.exists ? cfgSnap.data() || {} : {};
  const authorizedEmailsRaw = Array.isArray(cfgData.authorizedEmails)
    ? (cfgData.authorizedEmails as unknown[]).map((e) => String(e || '').trim().toLowerCase())
    : [];
  const ownerUid = typeof cfgData.ownerUid === 'string' ? cfgData.ownerUid : '';
  const permissionsMatrix = (cfgData.permissions || {}) as Partial<
    Record<UserRole, RolePermissions>
  >;

  const isAdminDoc = adminSnap.exists;
  const userData = userSnap.exists ? userSnap.data() || {} : null;
  const isWorkspaceOwner = Boolean(ownerUid && ownerUid === uid);
  const isAuthorizedEmail = Boolean(email && authorizedEmailsRaw.includes(email));

  if (!isAdminDoc && !isWorkspaceOwner && (!userData || userData.active !== true || !isAuthorizedEmail)) {
    throw new HttpsError(
      'permission-denied',
      'Esta cuenta no tiene acceso autorizado al espacio de trabajo POS.'
    );
  }

  const rawRole = isAdminDoc ? 'admin' : String(userData?.role || 'mesero');
  const role: UserRole =
    rawRole === 'admin' || rawRole === 'caja' || rawRole === 'mesero' || rawRole === 'cocina'
      ? rawRole
      : 'mesero';

  if (role !== 'admin' && permissionsMatrix[role]?.['acceso-pos'] === false) {
    throw new HttpsError('permission-denied', 'El permiso "acceso-pos" está deshabilitado para tu rol.');
  }

  return {
    uid,
    email,
    role,
    displayName: String(userData?.displayName || email || 'Staff'),
    permissionsMatrix,
    authorizedEmails: authorizedEmailsRaw.filter(Boolean),
  };
}

async function loadCatalogByKeys(keys: string[]): Promise<Map<string, CatalogProductRecord>> {
  const uniqueKeys = Array.from(new Set(keys.map((k) => sanitizeId(k, 'prod')).filter(Boolean)));
  const catalog = new Map<string, CatalogProductRecord>();
  if (uniqueKeys.length === 0) return catalog;

  const refs = uniqueKeys.map((k) => db.doc(`products/${k}`));
  const snaps = await db.getAll(...refs);
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const d = snap.data() || {};
    const key = String(d.key || snap.id);
    catalog.set(key, {
      key,
      name: String(d.name || key),
      priceCents: Math.max(0, Math.round(Number(d.priceCents) || 0)),
      saleEnabled: d.saleEnabled !== false,
      station: d.station === 'barra' ? 'barra' : 'cocina',
    });
  }
  return catalog;
}

function mapValidationError(err: unknown): never {
  if (err instanceof HttpsError) throw err;
  if (err instanceof ValidationRuleError) {
    throw new HttpsError(err.code, err.message);
  }
  console.error('Unexpected Cloud Function error:', err);
  throw new HttpsError('internal', 'Error interno de validación en el servidor.');
}

function createAuditId(): string {
  return `aud-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

export const verifyEmployeePin = onCall({ region: 'us-central1' }, async (request) => {
  try {
    const caller = await resolveCallerContext(request);
    const data = (request.data || {}) as { staffId?: unknown; pin?: unknown };
    const staffId = sanitizeId(data.staffId, 'usr');
    const pin = String(data.pin || '').trim();

    if (!isValidFourDigitPin(pin)) {
      throw new HttpsError('invalid-argument', 'El PIN debe contener 4 dígitos numéricos.');
    }

    const attemptRef = db.doc(`pin_attempts/${staffId}`);
    const staffRef = db.doc(`staff_users/${staffId}`);

    const txOutcome = await db.runTransaction(async (tx) => {
      const [attemptSnap, staffSnap] = await Promise.all([tx.get(attemptRef), tx.get(staffRef)]);
      const nowMs = Date.now();
      const lockStatus = evaluateServerPinLockout(attemptSnap.data(), nowMs);
      if (lockStatus.blocked) {
        const waitSec = Math.max(1, Math.ceil(lockStatus.remainingMs / 1000));
        return {
          ok: false as const,
          code: 'resource-exhausted' as const,
          message: `PIN bloqueado temporalmente por intentos fallidos. Espera ${waitSec}s.`,
        };
      }

      if (!staffSnap.exists) {
        return {
          ok: false as const,
          code: 'not-found' as const,
          message: 'Empleado no encontrado en el directorio.',
        };
      }

      const staff = staffSnap.data() || {};
      const pinValid = verifyPbkdf2Sha256Pin(
        pin,
        typeof staff.pinHash === 'string' ? staff.pinHash : null
      );

      if (!pinValid) {
        const { nextRecord, status } = nextServerPinFailureState(attemptSnap.data(), nowMs);
        tx.set(
          attemptRef,
          {
            ...nextRecord,
            staffId,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (status.blocked) {
          const waitSec = Math.max(1, Math.ceil(status.remainingMs / 1000));
          return {
            ok: false as const,
            code: 'resource-exhausted' as const,
            message: `Demasiados intentos fallidos. Bloqueado ${waitSec}s.`,
          };
        }
        return {
          ok: false as const,
          code: 'permission-denied' as const,
          message: `PIN incorrecto. Intentos restantes: ${status.attemptsLeft}.`,
        };
      }

      const staffRoleRaw = String(staff.role || 'mesero');
      const staffRole: UserRole =
        staffRoleRaw === 'admin' ||
        staffRoleRaw === 'caja' ||
        staffRoleRaw === 'mesero' ||
        staffRoleRaw === 'cocina'
          ? staffRoleRaw
          : 'mesero';

      if (staffRole !== 'admin' && caller.permissionsMatrix[staffRole]?.['acceso-pos'] === false) {
        return {
          ok: false as const,
          code: 'permission-denied' as const,
          message: `El rol ${staffRole.toUpperCase()} no tiene permiso "acceso-pos".`,
        };
      }

      tx.set(
        attemptRef,
        {
          failures: 0,
          lockoutLevel: 0,
          lockedUntilMs: 0,
          staffId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const auditId = createAuditId();
      tx.set(db.doc(`audit_logs/${auditId}`), {
        id: auditId,
        at: new Date().toISOString(),
        user: String(staff.name || caller.displayName),
        action: 'Acceso empleado verificado (Cloud Function)',
        detail: `${String(staff.name || staffId)} (${staffRole.toUpperCase()}) autenticado en servidor`,
        ownerUid: caller.uid,
        authorizedEmails: caller.authorizedEmails,
      });

      return {
        ok: true as const,
        user: {
          id: String(staff.id || staffId),
          name: String(staff.name || ''),
          role: staffRole,
          avatar: String(staff.avatar || 'ST'),
          area: String(staff.area || 'General'),
          email: typeof staff.email === 'string' ? staff.email : undefined,
          pin: '****',
          mustChangePin: Boolean(staff.mustChangePin || isWeakDefaultPin(pin)),
        },
      };
    });

    if (!txOutcome.ok) {
      throw new HttpsError(txOutcome.code, txOutcome.message);
    }

    return { ok: true, user: txOutcome.user };
  } catch (err) {
    mapValidationError(err);
  }
});

export const validateAndSaveOrder = onCall({ region: 'us-central1' }, async (request) => {
  try {
    const caller = await resolveCallerContext(request);
    if (!hasPosPermission(caller.permissionsMatrix, caller.role, 'canTakeOrders')) {
      throw new HttpsError(
        'permission-denied',
        `Tu rol (${caller.role.toUpperCase()}) no tiene permiso para crear o editar comandas.`
      );
    }

    const payload = (request.data || {}) as {
      orderId?: unknown;
      isNew?: unknown;
      service?: unknown;
      location?: unknown;
      waiter?: unknown;
      note?: unknown;
      priority?: unknown;
      discountCents?: unknown;
      items?: OrderItemInput[];
      customer?: {
        name?: unknown;
        phone?: unknown;
        address?: unknown;
        reference?: unknown;
      };
    };

    const orderId = sanitizeId(payload.orderId, 'ord');
    const isNew = Boolean(payload.isNew);
    const items = Array.isArray(payload.items) ? payload.items : [];
    const catalog = await loadCatalogByKeys(items.map((it) => it.key));

    const { validatedItems, subtotalCents } = repriceOrderItemsFromCatalog(items, catalog, {
      allowAdminOverride: caller.role === 'admin',
    });

    const ordRef = db.doc(`orders/${orderId}`);
    const cfgRef = db.doc('pos_config/main');

    const result = await db.runTransaction(async (tx) => {
      const [ordSnap, cfgSnap] = await Promise.all([tx.get(ordRef), tx.get(cfgRef)]);
      const existingData = ordSnap.exists ? ordSnap.data() || {} : null;

      if (existingData && (existingData.paid === true || existingData.status === 'closed')) {
        throw new HttpsError(
          'failed-precondition',
          'La cuenta ya fue cobrada o cerrada en otra terminal.'
        );
      }

      const existingDiscount = existingData ? Number(existingData.discountCents) || 0 : 0;
      const discountCents = authorizeAndClampDiscount({
        requestedDiscountCents: Number(payload.discountCents) || 0,
        subtotalCents,
        role: caller.role,
        permissionsMatrix: caller.permissionsMatrix,
        existingDiscountCents: existingData ? existingDiscount : undefined,
      });

      const totalCents = Math.max(0, subtotalCents - discountCents);
      const nextOrderNumber = cfgSnap.exists
        ? Math.max(1, Math.round(Number(cfgSnap.data()?.nextOrderNumber) || 1))
        : 1;
      const assignedNumber = existingData
        ? Number(existingData.number) || nextOrderNumber
        : nextOrderNumber;

      const service =
        payload.service === 'barra' || payload.service === 'para_llevar' || payload.service === 'domicilio'
          ? payload.service
          : 'mesa';
      const location = String(payload.location || '1').trim().slice(0, 40) || '1';

      const orderDoc: Record<string, unknown> = {
        id: orderId,
        number: assignedNumber,
        service,
        location,
        table: location,
        waiter: String(payload.waiter || caller.displayName).trim().slice(0, 80),
        note: String(payload.note || '').trim().slice(0, 300),
        items: validatedItems,
        totalCents,
        discountCents,
        priority: payload.priority === 'alta' ? 'alta' : 'normal',
        status: existingData?.status || 'sent',
        paid: false,
        updatedAt: FieldValue.serverTimestamp(),
        ownerUid: existingData?.ownerUid || caller.uid,
        authorizedEmails: caller.authorizedEmails,
      };

      if (payload.customer && typeof payload.customer === 'object') {
        orderDoc.customer = {
          name: String(payload.customer.name || '').trim().slice(0, 80),
          phone: String(payload.customer.phone || '').trim().slice(0, 30),
          address: String(payload.customer.address || '').trim().slice(0, 200),
          reference: String(payload.customer.reference || '').trim().slice(0, 120),
        };
      }

      if (!ordSnap.exists || isNew) {
        orderDoc.createdAt = FieldValue.serverTimestamp();
        tx.set(ordRef, orderDoc);
        if (cfgSnap.exists) {
          tx.update(cfgRef, {
            nextOrderNumber: assignedNumber + 1,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      } else {
        tx.update(ordRef, orderDoc);
      }

      const auditId = createAuditId();
      tx.set(db.doc(`audit_logs/${auditId}`), {
        id: auditId,
        at: new Date().toISOString(),
        user: caller.displayName,
        action: ordSnap.exists ? 'Comanda actualizada (Servidor)' : 'Comanda creada (Servidor)',
        detail: `Cuenta #${assignedNumber} validada (${validatedItems.length} renglones · total ${totalCents})`,
        ownerUid: caller.uid,
        authorizedEmails: caller.authorizedEmails,
      });

      return { orderNumber: assignedNumber, subtotalCents, discountCents, totalCents };
    });

    return result;
  } catch (err) {
    mapValidationError(err);
  }
});

export const validateAndClosePayment = onCall({ region: 'us-central1' }, async (request) => {
  try {
    const caller = await resolveCallerContext(request);
    if (!hasPosPermission(caller.permissionsMatrix, caller.role, 'canCollectPayment')) {
      throw new HttpsError(
        'permission-denied',
        `Tu rol (${caller.role.toUpperCase()}) no tiene permiso para cobrar en Caja.`
      );
    }

    const payload = (request.data || {}) as {
      orderId?: unknown;
      saleId?: unknown;
      shiftId?: unknown;
      paymentMethod?: PaymentMethod;
      discountCents?: unknown;
      amountCash?: unknown;
      amountCard?: unknown;
    };

    const orderId = sanitizeId(payload.orderId, 'ord');
    const saleId = sanitizeId(payload.saleId, 'sale');
    const shiftId = sanitizeId(payload.shiftId, 'TURNO');
    const paymentMethod = payload.paymentMethod;

    if (
      paymentMethod !== 'efectivo' &&
      paymentMethod !== 'tarjeta' &&
      paymentMethod !== 'transferencia' &&
      paymentMethod !== 'mixto'
    ) {
      throw new HttpsError('invalid-argument', 'Método de pago inválido.');
    }

    const ordRef = db.doc(`orders/${orderId}`);
    const saleRef = db.doc(`sales/${saleId}`);
    const shiftRef = db.doc(`shifts/${shiftId}`);
    const cfgRef = db.doc('pos_config/main');

    const ordPreSnap = await ordRef.get();
    if (!ordPreSnap.exists) {
      throw new HttpsError('not-found', 'La comanda solicitada no existe.');
    }
    const rawItems = (ordPreSnap.data()?.items || []) as OrderItemInput[];
    const catalog = await loadCatalogByKeys(rawItems.map((it) => it.key));

    const result = await db.runTransaction(async (tx) => {
      const [ordSnap, saleSnap, shiftSnap, cfgSnap] = await Promise.all([
        tx.get(ordRef),
        tx.get(saleRef),
        tx.get(shiftRef),
        tx.get(cfgRef),
      ]);

      if (!ordSnap.exists) {
        throw new HttpsError('not-found', 'La cuenta ya no existe.');
      }
      if (saleSnap.exists) {
        throw new HttpsError('already-exists', 'Esta venta ya fue registrada en otro dispositivo.');
      }

      const ordData = ordSnap.data() || {};
      if (ordData.paid === true || ordData.status === 'closed') {
        throw new HttpsError('failed-precondition', 'Esta cuenta ya fue cobrada en otro dispositivo.');
      }
      if (shiftSnap.exists && shiftSnap.data()?.isOpen === false) {
        throw new HttpsError('failed-precondition', 'El turno de caja ya fue cerrado.');
      }

      const { validatedItems, subtotalCents } = repriceOrderItemsFromCatalog(
        (ordData.items || []) as OrderItemInput[],
        catalog,
        { allowAdminOverride: caller.role === 'admin' }
      );

      const requestedDiscount =
        payload.discountCents !== undefined
          ? Number(payload.discountCents)
          : Number(ordData.discountCents || 0);

      const discountCents = authorizeAndClampDiscount({
        requestedDiscountCents: requestedDiscount,
        subtotalCents,
        role: caller.role,
        permissionsMatrix: caller.permissionsMatrix,
        existingDiscountCents: Number(ordData.discountCents || 0),
      });

      const totalCents = Math.max(0, subtotalCents - discountCents);
      const settlement = validatePaymentSettlement({
        totalCents,
        paymentMethod,
        amountCash: payload.amountCash !== undefined ? Number(payload.amountCash) : undefined,
        amountCard: payload.amountCard !== undefined ? Number(payload.amountCard) : undefined,
      });

      const nextReceiptNum = cfgSnap.exists
        ? Math.max(1, Math.round(Number(cfgSnap.data()?.nextReceiptNumber) || 1))
        : 1;
      const assignedReceipt = `BC-${String(nextReceiptNum).padStart(5, '0')}`;

      tx.update(ordRef, {
        items: validatedItems,
        discountCents,
        totalCents,
        status: 'closed',
        paid: true,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const salePayload: Record<string, unknown> = {
        id: saleId,
        receipt: assignedReceipt,
        orderId,
        service: ordData.service || 'mesa',
        location: String(ordData.location || '1'),
        table: String(ordData.table || ordData.location || '1'),
        waiter: String(ordData.waiter || caller.displayName),
        items: validatedItems,
        subtotalCents,
        discountCents,
        totalCents,
        paymentMethod,
        paidAt: FieldValue.serverTimestamp(),
        ownerUid: caller.uid,
        authorizedEmails: caller.authorizedEmails,
      };
      if (settlement.amountCash !== undefined) salePayload.amountCash = settlement.amountCash;
      if (settlement.amountCard !== undefined) salePayload.amountCard = settlement.amountCard;
      if (settlement.changeGiven > 0) salePayload.changeGiven = settlement.changeGiven;
      tx.set(saleRef, salePayload);

      if (shiftSnap.exists) {
        const s = shiftSnap.data() || {};
        tx.update(shiftRef, {
          cashSalesCents: Math.max(0, Math.round((Number(s.cashSalesCents) || 0) + settlement.cashDelta)),
          cardSalesCents: Math.max(0, Math.round((Number(s.cardSalesCents) || 0) + settlement.cardDelta)),
          transferSalesCents: Math.max(
            0,
            Math.round((Number(s.transferSalesCents) || 0) + settlement.transferDelta)
          ),
          totalSalesCents: Math.max(0, Math.round((Number(s.totalSalesCents) || 0) + totalCents)),
          expectedCashCents: Math.max(
            0,
            Math.round((Number(s.expectedCashCents) || 0) + settlement.cashDelta)
          ),
        });
      }

      if (cfgSnap.exists) {
        tx.update(cfgRef, {
          nextReceiptNumber: nextReceiptNum + 1,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const auditId = createAuditId();
      tx.set(db.doc(`audit_logs/${auditId}`), {
        id: auditId,
        at: new Date().toISOString(),
        user: caller.displayName,
        action: `Cobro ${paymentMethod} (Servidor)`,
        detail: `Cuenta #${ordData.number} cobrada (${assignedReceipt}) · Total ${totalCents}`,
        ownerUid: caller.uid,
        authorizedEmails: caller.authorizedEmails,
      });

      return {
        assignedReceipt,
        subtotalCents,
        discountCents,
        totalCents,
        changeGiven: settlement.changeGiven,
      };
    });

    return result;
  } catch (err) {
    mapValidationError(err);
  }
});
