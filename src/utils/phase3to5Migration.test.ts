import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PRICE_LIST_OVERRIDES,
  prunePriceListOverrides,
  shouldPreferLocalByUpdatedAt,
  toUtcMillis,
} from './phase3to5Migration';

describe('phase3to5Migration helpers', () => {
  it('normalizes mixed updatedAt formats to UTC epoch milliseconds', () => {
    const iso = '2026-12-30T12:00:00.000Z';
    const expectedMs = Date.parse(iso);
    const fakeTimestamp = { toMillis: () => expectedMs };
    const plainSeconds = { seconds: expectedMs / 1000, nanoseconds: 0 };

    assert.equal(toUtcMillis(iso), expectedMs);
    assert.equal(toUtcMillis(new Date(iso)), expectedMs);
    assert.equal(toUtcMillis(expectedMs), expectedMs);
    assert.equal(toUtcMillis(expectedMs / 1000), expectedMs);
    assert.equal(toUtcMillis(fakeTimestamp), expectedMs);
    assert.equal(toUtcMillis(plainSeconds), expectedMs);
    assert.equal(toUtcMillis(null), 0);
    assert.equal(toUtcMillis('not-a-date'), 0);
  });

  it('prefers local record only when local updatedAt is strictly newer in UTC ms', () => {
    const olderIso = '2026-12-29T10:00:00.000Z';
    const newerIso = '2026-12-30T10:00:00.000Z';
    const olderTs = { toMillis: () => Date.parse(olderIso) };
    const newerTs = { toMillis: () => Date.parse(newerIso) };

    assert.equal(shouldPreferLocalByUpdatedAt(newerIso, olderTs), true);
    assert.equal(shouldPreferLocalByUpdatedAt(olderIso, newerTs), false);
    assert.equal(shouldPreferLocalByUpdatedAt(newerIso, newerTs), false);
    assert.equal(shouldPreferLocalByUpdatedAt(newerIso, null), true);
    assert.equal(shouldPreferLocalByUpdatedAt(null, olderTs), false);
  });

  it('prunes price list overrides equal to base price and enforces 300-key cap', () => {
    const basePrices: Record<string, number> = { p1: 10000, p2: 12000 };
    const pruned = prunePriceListOverrides(
      { p1: 10000, p2: 9500, 'invalid key!': 5000, p3: -100, p4: 8000 },
      basePrices
    );
    assert.deepEqual(pruned, { p2: 9500, p4: 8000 });

    const oversized: Record<string, number> = {};
    for (let i = 0; i < 360; i++) oversized[`item_${i}`] = 5000 + i;
    const capped = prunePriceListOverrides(oversized);
    assert.equal(Object.keys(capped).length, MAX_PRICE_LIST_OVERRIDES);
  });
});
