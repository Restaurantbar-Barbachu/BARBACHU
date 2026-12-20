import test from 'node:test';
import assert from 'node:assert/strict';
import type { AuditLogEntry, CashShift, Sale } from '../types';
import { buildDailyCashCutSummary } from './dailyCashSummary';

function makeShift(overrides: Partial<CashShift> = {}): CashShift {
  return {
    id: 'shift-1',
    initialCashCents: 100000,
    isOpen: true,
    openedAt: '2026-12-20T09:00:00',
    cashSalesCents: 25000,
    cardSalesCents: 30000,
    transferSalesCents: 15000,
    totalSalesCents: 70000,
    expectedCashCents: 125000,
    depositosCents: 10000,
    retirosCents: 10000,
    totalTipsCents: 6000,
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale>): Sale {
  return {
    id: 'sale-1',
    receipt: 'R-001',
    service: 'mesa',
    location: 'Mesa 1',
    table: '1',
    waiter: 'Ana',
    items: [],
    subtotalCents: 10000,
    discountCents: 0,
    totalCents: 10000,
    paymentMethod: 'efectivo',
    paidAt: '2026-12-20T12:30:00',
    ...overrides,
  };
}

const fixedNow = new Date(2026, 11, 20, 18, 0, 0);

test('buildDailyCashCutSummary aggregates payment methods, mixed splits, and tips for today', () => {
  const sales: Sale[] = [
    makeSale({
      id: 's1',
      totalCents: 20000,
      paymentMethod: 'efectivo',
      tipCents: 2000,
      tipMethod: 'efectivo',
      paidAt: new Date(2026, 11, 20, 11, 15).toISOString(),
    }),
    makeSale({
      id: 's2',
      totalCents: 30000,
      paymentMethod: 'tarjeta',
      tipCents: 3000,
      tipMethod: 'tarjeta',
      paidAt: new Date(2026, 11, 20, 13, 45).toISOString(),
    }),
    makeSale({
      id: 's3',
      totalCents: 15000,
      paymentMethod: 'transferencia',
      tipCents: 1000,
      tipMethod: 'transferencia',
      paidAt: new Date(2026, 11, 20, 14, 10).toISOString(),
    }),
    makeSale({
      id: 's4',
      totalCents: 25000,
      paymentMethod: 'mixto',
      amountCash: 15000,
      changeGiven: 5000,
      amountCard: 15000,
      paidAt: new Date(2026, 11, 20, 15, 20).toISOString(),
    }),
    makeSale({
      id: 's-old',
      totalCents: 99000,
      paymentMethod: 'efectivo',
      paidAt: new Date(2026, 11, 19, 20, 0).toISOString(),
    }),
  ];

  const audit: AuditLogEntry[] = [
    {
      id: 'aud-1',
      at: new Date(2026, 11, 20, 16, 0).toISOString(),
      user: 'Cajero',
      action: 'Corte de caja Z',
      detail: 'Corte parcial · Diferencia $0.00',
    },
  ];

  const result = buildDailyCashCutSummary({
    sales,
    audit,
    shift: makeShift(),
    rangeDays: 1,
    now: fixedNow,
  });

  assert.equal(result.ticketsCount, 4);
  assert.equal(result.totalSalesCents, 90000);
  assert.equal(result.totalTipsCents, 6000);
  assert.equal(result.mixedSalesCount, 1);
  assert.equal(result.avgTicketCents, 22500);

  const cash = result.methods.find((m) => m.method === 'efectivo');
  const card = result.methods.find((m) => m.method === 'tarjeta');
  const transfer = result.methods.find((m) => m.method === 'transferencia');
  assert.equal(cash?.amountCents, 30000);
  assert.equal(card?.amountCents, 45000);
  assert.equal(transfer?.amountCents, 15000);
  assert.equal(cash?.tipsCents, 2000);
  assert.equal(card?.tipsCents, 3000);
  assert.equal(transfer?.tipsCents, 1000);
  assert.equal(result.recentCuts.length, 1);
  assert.equal(result.dailyRows[0]?.cutsRecorded, 1);
});

test('buildDailyCashCutSummary includes 7 daily rows and excludes older sales', () => {
  const sales: Sale[] = [
    makeSale({
      id: 'today',
      totalCents: 12000,
      paidAt: new Date(2026, 11, 20, 10, 0).toISOString(),
    }),
    makeSale({
      id: 'six-days-ago',
      totalCents: 8000,
      paymentMethod: 'tarjeta',
      paidAt: new Date(2026, 11, 14, 19, 0).toISOString(),
    }),
    makeSale({
      id: 'too-old',
      totalCents: 50000,
      paidAt: new Date(2026, 11, 10, 12, 0).toISOString(),
    }),
  ];

  const result = buildDailyCashCutSummary({
    sales,
    audit: [],
    shift: makeShift(),
    rangeDays: 7,
    now: fixedNow,
  });

  assert.equal(result.dailyRows.length, 7);
  assert.equal(result.ticketsCount, 2);
  assert.equal(result.totalSalesCents, 20000);
  assert.equal(result.dailyRows[0]?.label, 'Hoy');
  assert.equal(result.dailyRows[0]?.totalCents, 12000);
  assert.equal(result.dailyRows[6]?.totalCents, 8000);
});
