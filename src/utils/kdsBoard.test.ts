import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, OrderItem } from '../types';
import {
  filterKdsOrderItems,
  getKdsColumnForStatus,
  getKdsTicketLayoutId,
  partitionKdsOrders,
} from './kdsBoard';

function makeOrder(id: string, number: number, status: Order['status']): Order {
  const now = '2026-12-13T12:00:00.000Z';
  return {
    id,
    number,
    service: 'mesa',
    location: '1',
    table: '1',
    waiter: 'Mesero',
    note: '',
    items: [
      { key: 'p1', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina' },
      { key: 'p2', name: 'Corona', priceCents: 4500, qty: 2, note: '', station: 'barra' },
    ],
    totalCents: 15500,
    discountCents: 0,
    priority: 'normal',
    status,
    paid: false,
    createdAt: now,
    updatedAt: now,
  };
}

test('partitionKdsOrders routes sent, preparing, and ready/served orders into KDS columns', () => {
  const buckets = partitionKdsOrders([
    makeOrder('o1', 1, 'sent'),
    makeOrder('o2', 2, 'preparing'),
    makeOrder('o3', 3, 'ready'),
    makeOrder('o4', 4, 'served'),
    makeOrder('o5', 5, 'closed'),
  ]);

  assert.deepEqual(buckets.sent.map((o) => o.id), ['o1']);
  assert.deepEqual(buckets.preparing.map((o) => o.id), ['o2']);
  assert.deepEqual(buckets.readyOrServed.map((o) => o.id), ['o3', 'o4']);
});

test('getKdsTicketLayoutId returns stable shared layoutId across KDS status columns', () => {
  assert.equal(getKdsTicketLayoutId('ord-101'), 'kds-ticket-ord-101');
  assert.equal(getKdsColumnForStatus('sent'), 'sent');
  assert.equal(getKdsColumnForStatus('preparing'), 'preparing');
  assert.equal(getKdsColumnForStatus('ready'), 'readyOrServed');
  assert.equal(getKdsColumnForStatus('served'), 'readyOrServed');
  assert.equal(getKdsColumnForStatus('closed'), null);
});

test('filterKdsOrderItems filters items by cocina/barra station and defaults missing station to cocina', () => {
  const items: OrderItem[] = [
    { key: 'a', name: 'Alitas', priceCents: 10000, qty: 1, note: '' },
    { key: 'b', name: 'Michelada', priceCents: 9000, qty: 1, note: '', station: 'barra' },
  ];

  assert.equal(filterKdsOrderItems(items, 'todas').length, 2);
  assert.deepEqual(
    filterKdsOrderItems(items, 'cocina').map((i) => i.key),
    ['a']
  );
  assert.deepEqual(
    filterKdsOrderItems(items, 'barra').map((i) => i.key),
    ['b']
  );
});
