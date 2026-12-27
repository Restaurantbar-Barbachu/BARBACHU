import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasWidgetMetricsChanged,
  parseWidgetSnapshot,
  sanitizeWidgetSnapshot,
  serializeWidgetSnapshot,
} from './widgetBridge';

test('sanitizeWidgetSnapshot clamps negative values and defaults unknown status', () => {
  const fixedNow = new Date('2026-12-27T18:00:00.000Z');
  const snapshot = sanitizeWidgetSnapshot(
    {
      openOrdersCount: -3,
      readyKitchenCount: 2.6,
      dailySalesCents: Number.NaN,
      syncStatus: 'invalid' as never,
      updatedAt: 'not-a-date',
    },
    fixedNow
  );

  assert.deepEqual(snapshot, {
    openOrdersCount: 0,
    readyKitchenCount: 3,
    dailySalesCents: 0,
    syncStatus: 'offline',
    updatedAt: '2026-12-27T18:00:00.000Z',
  });
});

test('serializeWidgetSnapshot strips extra sensitive fields before persistence', () => {
  const payload = {
    openOrdersCount: 5,
    readyKitchenCount: 2,
    dailySalesCents: 485000,
    syncStatus: 'synced' as const,
    updatedAt: '2026-12-27T18:30:00.000Z',
    employeePin: '1234',
    customerPhone: '5550001111',
  };

  const json = serializeWidgetSnapshot(payload);
  assert.equal(json.includes('employeePin'), false);
  assert.equal(json.includes('customerPhone'), false);

  const reparsed = parseWidgetSnapshot(json);
  assert.deepEqual(reparsed, {
    openOrdersCount: 5,
    readyKitchenCount: 2,
    dailySalesCents: 485000,
    syncStatus: 'synced',
    updatedAt: '2026-12-27T18:30:00.000Z',
  });
});

test('parseWidgetSnapshot returns null for malformed JSON', () => {
  assert.equal(parseWidgetSnapshot(null), null);
  assert.equal(parseWidgetSnapshot('{broken'), null);
});

test('hasWidgetMetricsChanged ignores timestamp-only differences', () => {
  const prev = {
    openOrdersCount: 4,
    readyKitchenCount: 1,
    dailySalesCents: 250000,
    syncStatus: 'synced' as const,
    updatedAt: '2026-12-27T18:00:00.000Z',
  };
  const sameMetrics = { ...prev, updatedAt: '2026-12-27T18:05:00.000Z' };
  const changedMetrics = { ...prev, readyKitchenCount: 2 };

  assert.equal(hasWidgetMetricsChanged(prev, sameMetrics), false);
  assert.equal(hasWidgetMetricsChanged(prev, changedMetrics), true);
  assert.equal(hasWidgetMetricsChanged(null, prev), true);
});
