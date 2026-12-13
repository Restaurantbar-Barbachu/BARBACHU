import test from 'node:test';
import assert from 'node:assert/strict';
import type { Sale } from '../types';
import {
  computeHistoryCutoffIso,
  filterSalesForShift,
  mergeAndSortSales,
  mergeRecordsUpsert,
  resolveShiftSalesWindowStart,
} from './salesWindow';

function makeSale(id: string, paidAt: string, totalCents = 10000): Sale {
  return {
    id,
    receipt: `BC-${id}`,
    service: 'mesa',
    location: '1',
    table: '1',
    waiter: 'Mesero',
    items: [{ key: '1', name: 'Taco', priceCents: totalCents, qty: 1, note: '' }],
    subtotalCents: totalCents,
    discountCents: 0,
    totalCents,
    paymentMethod: 'efectivo',
    paidAt,
  };
}

test('resolveShiftSalesWindowStart preserves cross-midnight open shift instead of cutting at 00:00', () => {
  const shiftOpenedAt = '2026-12-12T18:30:00.000Z';
  const afterMidnightRef = new Date('2026-12-13T00:15:00.000Z');

  const startIso = resolveShiftSalesWindowStart(
    { isOpen: true, openedAt: shiftOpenedAt },
    afterMidnightRef
  );

  assert.ok(
    new Date(startIso).getTime() <= new Date(shiftOpenedAt).getTime(),
    'Open shift window start must not cut off before shift.openedAt'
  );
  assert.equal(startIso, '2026-12-12T18:29:59.000Z');
});

test('filterSalesForShift keeps both 23:50 and 00:10 sales from the same cross-midnight shift', () => {
  const shift = {
    isOpen: true,
    openedAt: '2026-12-12T17:00:00.000-06:00',
  };

  const preShift = makeSale('pre', '2026-12-12T16:40:00.000-06:00');
  const lateNight = makeSale('late', '2026-12-12T23:50:00.000-06:00');
  const afterMidnight = makeSale('after', '2026-12-13T00:10:00.000-06:00');

  const shiftSales = filterSalesForShift([preShift, lateNight, afterMidnight], shift);
  assert.deepEqual(
    shiftSales.map((s) => s.id),
    ['late', 'after']
  );
});

test('filterSalesForShift bounds closed shift by closedAt when closed', () => {
  const shift = {
    isOpen: false,
    openedAt: '2026-12-12T17:00:00.000Z',
    closedAt: '2026-12-13T01:00:00.000Z',
  };
  const inside = makeSale('s1', '2026-12-13T00:10:00.000Z');
  const nextShift = makeSale('s2', '2026-12-13T02:00:00.000Z');

  const filtered = filterSalesForShift([inside, nextShift], shift);
  assert.deepEqual(
    filtered.map((s) => s.id),
    ['s1']
  );
});

test('mergeAndSortSales deduplicates by id (keeping fresher record) and sorts chronologically', () => {
  const oldDraft = makeSale('s2', '2026-12-13T00:10:00.000Z', 15000);
  oldDraft.receipt = 'TEMP-1';
  const freshDraft = makeSale('s2', '2026-12-13T00:10:00.000Z', 15000);
  freshDraft.receipt = 'BC-00042';

  const s1 = makeSale('s1', '2026-12-12T23:50:00.000Z', 12000);
  const s3 = makeSale('s3', '2026-12-13T01:05:00.000Z', 18000);

  const merged = mergeAndSortSales([oldDraft, s3], [s1], [freshDraft]);
  assert.deepEqual(
    merged.map((s) => `${s.id}:${s.receipt}`),
    ['s1:BC-s1', 's2:BC-00042', 's3:BC-s3']
  );
});

test('computeHistoryCutoffIso starts at local midnight N-1 days back', () => {
  const ref = new Date(2026, 11, 13, 14, 30, 0, 0); // Dec 13 local
  const cutoff7 = new Date(computeHistoryCutoffIso(7, ref));
  assert.equal(cutoff7.getFullYear(), 2026);
  assert.equal(cutoff7.getMonth(), 11);
  assert.equal(cutoff7.getDate(), 7);
  assert.equal(cutoff7.getHours(), 0);
  assert.equal(cutoff7.getMinutes(), 0);

  const cutoff30 = new Date(computeHistoryCutoffIso(30, ref));
  const diffDays = Math.round(
    (new Date(2026, 11, 13, 0, 0, 0, 0).getTime() - cutoff30.getTime()) / (24 * 60 * 60 * 1000)
  );
  assert.equal(diffDays, 29);
});

test('mergeRecordsUpsert deduplicates and updates matching keys', () => {
  const merged = mergeRecordsUpsert(
    [
      { id: 'a', v: 1 },
      { id: 'b', v: 2 },
    ],
    [
      { id: 'b', v: 20 },
      { id: 'c', v: 3 },
    ],
    (x) => x.id
  );
  assert.deepEqual(merged, [
    { id: 'a', v: 1 },
    { id: 'b', v: 20 },
    { id: 'c', v: 3 },
  ]);
});
