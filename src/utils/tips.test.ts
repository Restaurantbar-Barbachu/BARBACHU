import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateTipsByWaiter,
  computeTipCentsFromPct,
  parseFixedTipPesosToCents,
  summarizeTipsByMethod,
} from './tips';
import type { Sale } from '../types';

test('computeTipCentsFromPct calculates 10/15/20% accurately and clamps invalid inputs', () => {
  assert.equal(computeTipCentsFromPct(26000, 10), 2600);
  assert.equal(computeTipCentsFromPct(26000, 15), 3900);
  assert.equal(computeTipCentsFromPct(26000, 20), 5200);
  assert.equal(computeTipCentsFromPct(26000, 0), 0);
  assert.equal(computeTipCentsFromPct(-500, 15), 0);
});

test('parseFixedTipPesosToCents parses decimal MXN amounts safely', () => {
  assert.equal(parseFixedTipPesosToCents('45.50'), 4550);
  assert.equal(parseFixedTipPesosToCents('30'), 3000);
  assert.equal(parseFixedTipPesosToCents(''), 0);
  assert.equal(parseFixedTipPesosToCents('abc'), 0);
});

test('aggregateTipsByWaiter and summarizeTipsByMethod group tips across cash/card/transfer', () => {
  const sales: Sale[] = [
    {
      id: 's1',
      receipt: 'BC-00001',
      service: 'mesa',
      location: '1',
      table: '1',
      waiter: 'Ana',
      items: [],
      subtotalCents: 20000,
      discountCents: 0,
      totalCents: 20000,
      paymentMethod: 'efectivo',
      tipCents: 2000,
      tipMethod: 'efectivo',
      paidAt: '2026-12-19T12:00:00Z',
    },
    {
      id: 's2',
      receipt: 'BC-00002',
      service: 'mesa',
      location: '2',
      table: '2',
      waiter: 'Ana',
      items: [],
      subtotalCents: 30000,
      discountCents: 0,
      totalCents: 30000,
      paymentMethod: 'tarjeta',
      tipCents: 4500,
      tipMethod: 'tarjeta',
      paidAt: '2026-12-19T12:15:00Z',
    },
    {
      id: 's3',
      receipt: 'BC-00003',
      service: 'barra_exterior',
      location: 'B1',
      table: 'B1',
      waiter: 'Luis',
      items: [],
      subtotalCents: 10000,
      discountCents: 0,
      totalCents: 10000,
      paymentMethod: 'transferencia',
      tipCents: 1500,
      tipMethod: 'transferencia',
      paidAt: '2026-12-19T12:30:00Z',
    },
  ];

  const byWaiter = aggregateTipsByWaiter(sales);
  assert.equal(byWaiter.length, 2);
  assert.equal(byWaiter[0].waiter, 'Ana');
  assert.equal(byWaiter[0].tipsTotalCents, 6500);
  assert.equal(byWaiter[0].tipsCashCents, 2000);
  assert.equal(byWaiter[0].tipsCardCents, 4500);
  assert.equal(byWaiter[1].waiter, 'Luis');
  assert.equal(byWaiter[1].tipsTransferCents, 1500);

  const byMethod = summarizeTipsByMethod(sales);
  assert.deepEqual(byMethod, {
    cashCents: 2000,
    cardCents: 4500,
    transferCents: 1500,
    totalCents: 8000,
  });
});
