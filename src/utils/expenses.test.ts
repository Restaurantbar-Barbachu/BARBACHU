import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBlindCutSummary,
  computeIncomeStatement,
  getExpenseDueAlert,
  getAllowedRegistersForUser,
  DEFAULT_CASH_REGISTERS,
} from './expenses.ts';
import type { ExpenseRecord, Sale } from '../types.ts';

test('computeBlindCutSummary calculates differences accurately per method', () => {
  const res = computeBlindCutSummary({
    expectedCashCents: 150000,
    expectedCardCents: 80000,
    expectedTransferCents: 20000,
    countedCashCents: 145000,
    countedCardCents: 82000,
    countedTransferCents: 20000,
  });
  assert.equal(res.differenceCents, -5000);
  assert.equal(res.cardDifferenceCents, 2000);
  assert.equal(res.transferDifferenceCents, 0);
  assert.equal(res.totalDifferenceCents, -3000);
});

test('getExpenseDueAlert detects pagado, vencido, proximo, and ok', () => {
  const now = new Date('2026-12-10T12:00:00');
  assert.equal(getExpenseDueAlert({ status: 'pagado', dueDate: '2026-12-01' }, now), 'pagado');
  assert.equal(getExpenseDueAlert({ status: 'pendiente', dueDate: '2026-12-09' }, now), 'vencido');
  assert.equal(getExpenseDueAlert({ status: 'pendiente', dueDate: '2026-12-12' }, now), 'proximo');
  assert.equal(getExpenseDueAlert({ status: 'pendiente', dueDate: '2026-12-20' }, now), 'ok');
});

test('computeIncomeStatement calculates net sales, COGS, operating expenses and margin', () => {
  const now = new Date('2026-12-10T18:00:00');
  const sales: Sale[] = [
    {
      id: 's1',
      receipt: 'R-1',
      service: 'mesa',
      location: 'Salón',
      table: '1',
      waiter: 'Ana',
      items: [{ key: 'p1', name: 'Taco', priceCents: 5000, qty: 2, note: '' }],
      subtotalCents: 10000,
      discountCents: 0,
      totalCents: 10000,
      paymentMethod: 'efectivo',
      paidAt: '2026-12-10T14:00:00',
      recipeCostCents: 3500,
    },
  ];
  const expenses: ExpenseRecord[] = [
    {
      id: 'e1',
      title: 'Renta local',
      category: 'Renta',
      amountCents: 2500,
      dueDate: '2026-12-10',
      status: 'pagado',
      paidAt: '2026-12-10T10:00:00',
      createdAt: '2026-12-10T09:00:00',
      createdBy: 'Admin',
    },
    {
      id: 'e2',
      title: 'Gas pendiente',
      category: 'Servicios',
      amountCents: 1000,
      dueDate: '2026-12-08',
      status: 'pendiente',
      createdAt: '2026-12-05T09:00:00',
      createdBy: 'Admin',
    },
  ];

  const pnl = computeIncomeStatement({
    sales,
    expenses,
    recipes: [],
    inventory: {},
    rangeDays: 7,
    now,
  });

  assert.equal(pnl.netSalesCents, 10000);
  assert.equal(pnl.cogsCents, 3500);
  assert.equal(pnl.operatingExpensesCents, 3500);
  assert.equal(pnl.estimatedProfitCents, 3000);
  assert.equal(pnl.marginPct, 30);
  assert.equal(pnl.overdueExpensesCount, 1);
});

test('getAllowedRegistersForUser restricts non-admins to assigned registers', () => {
  const allowedCaja = getAllowedRegistersForUser(
    'u2',
    'caja',
    DEFAULT_CASH_REGISTERS,
    { u2: ['caja-barra'] }
  );
  assert.equal(allowedCaja.length, 1);
  assert.equal(allowedCaja[0].id, 'caja-barra');

  const allowedAdmin = getAllowedRegistersForUser(
    'u1',
    'admin',
    DEFAULT_CASH_REGISTERS,
    { u1: ['caja-barra'] }
  );
  assert.equal(allowedAdmin.length, 3);
});
