import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from '../types';
import {
  mergeOrdersIntoTarget,
  splitOrderByItemQuantities,
  transferOrderLocation,
} from './orderOps';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    number: 101,
    service: 'mesa',
    location: '1',
    table: '1',
    waiter: 'Andrea',
    note: '',
    items: [
      { key: '701', name: 'ALAS BBQ', priceCents: 12000, qty: 3, note: '', station: 'cocina' },
      { key: '201', name: 'CORONA', priceCents: 4000, qty: 2, note: '', station: 'barra' },
    ],
    discountCents: 4400, // 10% of 44000
    totalCents: 39600,
    priority: 'normal',
    status: 'preparing',
    paid: false,
    createdAt: '2026-12-19T18:00:00.000Z',
    updatedAt: '2026-12-19T18:00:00.000Z',
    ...overrides,
  };
}

test('splitOrderByItemQuantities splits partial item quantities and preserves total & discount', () => {
  const source = makeOrder();
  const { remainingOrder, newOrder } = splitOrderByItemQuantities({
    sourceOrder: source,
    selectedQtyByIndex: { 0: 1, 1: 1 }, // move 1 alas (12000) + 1 corona (4000) = 16000
    newOrderId: 'ord-2',
    newOrderNumber: 102,
    targetLocation: '1B',
    nowIso: '2026-12-19T18:10:00.000Z',
  });

  assert.equal(remainingOrder.items[0].qty, 2);
  assert.equal(remainingOrder.items[1].qty, 1);
  assert.equal(newOrder.items[0].qty, 1);
  assert.equal(newOrder.items[1].qty, 1);
  assert.equal(newOrder.location, '1B');
  assert.equal(newOrder.discountCents + remainingOrder.discountCents, source.discountCents);
  assert.equal(newOrder.totalCents + remainingOrder.totalCents, source.totalCents);
});

test('splitOrderByItemQuantities rejects empty split or moving all items', () => {
  const source = makeOrder();
  assert.throws(() =>
    splitOrderByItemQuantities({
      sourceOrder: source,
      selectedQtyByIndex: {},
      newOrderId: 'ord-2',
      newOrderNumber: 102,
    })
  );
  assert.throws(() =>
    splitOrderByItemQuantities({
      sourceOrder: source,
      selectedQtyByIndex: { 0: 3, 1: 2 },
      newOrderId: 'ord-2',
      newOrderNumber: 102,
    })
  );
});

test('transferOrderLocation moves order to new service and table cleanly', () => {
  const source = makeOrder();
  const moved = transferOrderLocation(source, 'barra_exterior', 'BE-3', '2026-12-19T18:15:00.000Z');
  assert.equal(moved.service, 'barra_exterior');
  assert.equal(moved.location, 'BE-3');
  assert.equal(moved.table, 'BE-3');
});

test('mergeOrdersIntoTarget merges matching item lines, sums discounts, and elevates priority', () => {
  const target = makeOrder({ id: 'ord-1', number: 101, discountCents: 1000, totalCents: 43000 });
  const incoming = makeOrder({
    id: 'ord-2',
    number: 102,
    location: '4',
    priority: 'alta',
    discountCents: 500,
    items: [
      { key: '701', name: 'ALAS BBQ', priceCents: 12000, qty: 2, note: '', station: 'cocina' },
      { key: '305', name: 'PAPAS', priceCents: 6500, qty: 1, note: 'sin sal', station: 'cocina' },
    ],
  });

  const merged = mergeOrdersIntoTarget(target, incoming, '2026-12-19T18:20:00.000Z');
  assert.equal(merged.items.length, 3);
  assert.equal(merged.items[0].qty, 5); // 3 + 2 alas
  assert.equal(merged.items[1].qty, 2); // corona
  assert.equal(merged.items[2].qty, 1); // papas
  assert.equal(merged.priority, 'alta');
  assert.equal(merged.discountCents, 1500);
  // subtotal: 5*12000 + 2*4000 + 6500 = 74500 - 1500 = 73000
  assert.equal(merged.totalCents, 73000);
  assert.ok(merged.note.includes('#102'));
});
