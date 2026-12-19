import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import {
  evaluateServerPinLockout,
  nextServerPinFailureState,
  verifyPbkdf2Sha256Pin,
} from './pinCrypto.js';
import {
  authorizeAndClampDiscount,
  repriceOrderItemsFromCatalog,
  validatePaymentSettlement,
  ValidationRuleError,
  type CatalogProductRecord,
  type RolePermissions,
  type UserRole,
} from './validators.js';

function buildPbkdf2Hash(pin: string, saltHex: string, iterations = 100_000): string {
  const derived = pbkdf2Sync(pin, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256').toString('hex');
  return `pbkdf2_sha256$${iterations}$${saltHex}$${derived}`;
}

test('verifyPbkdf2Sha256Pin verifies valid PBKDF2 hash in constant time and rejects invalid/masked inputs', () => {
  const hash = buildPbkdf2Hash('4829', 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
  assert.equal(verifyPbkdf2Sha256Pin('4829', hash), true);
  assert.equal(verifyPbkdf2Sha256Pin('0000', hash), false);
  assert.equal(verifyPbkdf2Sha256Pin('****', hash), false);
  assert.equal(verifyPbkdf2Sha256Pin('4829', '****'), false);
  assert.equal(verifyPbkdf2Sha256Pin('4829', 'pbkdf2_sha256$500$aa$bb'), false);
});

test('server PIN lockout escalates after 5 failed attempts', () => {
  let state: { failures: number; lockoutLevel: number; lockedUntilMs: number } | undefined;
  const now = 1_700_000_000_000;
  for (let i = 0; i < 4; i++) {
    const res = nextServerPinFailureState(state, now);
    state = res.nextRecord;
    assert.equal(res.status.blocked, false);
  }
  const fifth = nextServerPinFailureState(state, now);
  assert.equal(fifth.status.blocked, true);
  assert.equal(fifth.status.remainingMs, 30_000);
  assert.equal(evaluateServerPinLockout(fifth.nextRecord, now + 5_000).blocked, true);
  assert.equal(evaluateServerPinLockout(fifth.nextRecord, now + 31_000).blocked, false);
});

test('repriceOrderItemsFromCatalog blocks client price tampering and enforces catalog prices', () => {
  const catalog = new Map<string, CatalogProductRecord>([
    ['701', { key: '701', name: 'BONELES', priceCents: 13000, saleEnabled: true, station: 'cocina' }],
    ['201', { key: '201', name: 'CORONA', priceCents: 3500, saleEnabled: true, station: 'barra' }],
  ]);

  assert.throws(
    () =>
      repriceOrderItemsFromCatalog(
        [{ key: '701', name: 'BONELES', priceCents: 100, qty: 2 }],
        catalog,
        { allowAdminOverride: false }
      ),
    (err: unknown) => err instanceof ValidationRuleError && err.code === 'permission-denied'
  );

  const ok = repriceOrderItemsFromCatalog(
    [
      {
        key: '701',
        name: 'BONELES',
        priceCents: 13000,
        qty: 2,
        modifiers: [{ name: 'Extra queso', priceCents: 1500 }],
      },
      { key: '201', name: 'CORONA', priceCents: 3500, qty: 1 },
    ],
    catalog,
    { allowAdminOverride: false }
  );

  assert.equal(ok.subtotalCents, (13000 + 1500) * 2 + 3500);
  assert.equal(ok.validatedItems[1].station, 'barra');
});

test('authorizeAndClampDiscount rejects unauthorized waiter discounts and allows cashier/admin discounts', () => {
  const perms: Partial<Record<UserRole, RolePermissions>> = {
    mesero: { 'acceso-pos': true, canTakeOrders: true, canApplyDiscount: false },
    caja: { 'acceso-pos': true, canCollectPayment: true, canApplyDiscount: true },
  };

  assert.throws(
    () =>
      authorizeAndClampDiscount({
        requestedDiscountCents: 2000,
        subtotalCents: 15000,
        role: 'mesero',
        permissionsMatrix: perms,
      }),
    (err: unknown) => err instanceof ValidationRuleError && err.code === 'permission-denied'
  );

  assert.equal(
    authorizeAndClampDiscount({
      requestedDiscountCents: 2000,
      subtotalCents: 15000,
      role: 'caja',
      permissionsMatrix: perms,
    }),
    2000
  );
});

test('validatePaymentSettlement enforces exact cash & mixto invariants', () => {
  assert.throws(
    () => validatePaymentSettlement({ totalCents: 15000, paymentMethod: 'efectivo', amountCash: 10000 }),
    (err: unknown) => err instanceof ValidationRuleError && err.code === 'invalid-argument'
  );

  const cashOk = validatePaymentSettlement({
    totalCents: 15000,
    paymentMethod: 'efectivo',
    amountCash: 20000,
  });
  assert.equal(cashOk.cashDelta, 15000);
  assert.equal(cashOk.changeGiven, 5000);

  const mixtoZeroCard = validatePaymentSettlement({
    totalCents: 15000,
    paymentMethod: 'mixto',
    amountCash: 15000,
    amountCard: 0,
  });
  assert.equal(mixtoZeroCard.cashDelta, 15000);
  assert.equal(mixtoZeroCard.cardDelta, 0);
});
