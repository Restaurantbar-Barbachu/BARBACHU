import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, OrderItem } from '../types';
import {
  aggregateKdsPrepItems,
  countKdsOrdersByStation,
  filterKdsOrderItems,
  filterKdsOrdersByStation,
  formatKdsElapsedTime,
  getKdsColumnForStatus,
  getKdsSlaSeverity,
  getKdsTicketElapsedMinutes,
  getKdsTicketLayoutId,
  partitionKdsOrders,
} from './kdsBoard';

function makeOrder(
  id: string,
  number: number,
  status: Order['status'],
  items?: OrderItem[],
  createdAt = '2026-12-13T12:00:00.000Z',
  priority: Order['priority'] = 'normal'
): Order {
  return {
    id,
    number,
    service: 'mesa',
    location: '1',
    table: '1',
    waiter: 'Mesero',
    note: '',
    items: items ?? [
      { key: 'p1', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina' },
      { key: 'p2', name: 'Corona', priceCents: 4500, qty: 2, note: '', station: 'barra' },
    ],
    totalCents: 15500,
    discountCents: 0,
    priority,
    status,
    paid: false,
    createdAt,
    updatedAt: createdAt,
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

test('filterKdsOrdersByStation & partitionKdsOrders exclude orders without items in selected station', () => {
  const kitchenOnly = makeOrder('o-kitchen', 10, 'sent', [
    { key: 'p1', name: 'Costilla', priceCents: 18000, qty: 1, note: '', station: 'cocina' },
  ]);
  const barOnly = makeOrder('o-bar', 11, 'preparing', [
    { key: 'p2', name: 'Michelada', priceCents: 14500, qty: 2, note: '', station: 'barra' },
  ]);

  assert.deepEqual(
    filterKdsOrdersByStation([kitchenOnly, barOnly], 'cocina').map((o) => o.id),
    ['o-kitchen']
  );
  assert.deepEqual(
    filterKdsOrdersByStation([kitchenOnly, barOnly], 'barra').map((o) => o.id),
    ['o-bar']
  );

  const barBuckets = partitionKdsOrders([kitchenOnly, barOnly], 'barra');
  assert.equal(barBuckets.sent.length, 0);
  assert.deepEqual(barBuckets.preparing.map((o) => o.id), ['o-bar']);
});

test('countKdsOrdersByStation returns accurate active ticket counts for todas, cocina, and barra', () => {
  const orders = [
    makeOrder('o1', 1, 'sent', [
      { key: 'k1', name: 'Boneless', priceCents: 13000, qty: 1, note: '', station: 'cocina' },
    ]),
    makeOrder('o2', 2, 'preparing', [
      { key: 'k2', name: 'Limonada', priceCents: 8500, qty: 1, note: '', station: 'barra' },
    ]),
    makeOrder('o3', 3, 'ready'), // contains both cocina + barra
    makeOrder('o4', 4, 'closed'), // excluded
  ];

  assert.deepEqual(countKdsOrdersByStation(orders), {
    todas: 3,
    cocina: 2,
    barra: 2,
  });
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

test('elapsed time & SLA severity helpers classify ticket urgency accurately', () => {
  const start = '2026-12-13T12:00:00.000Z';
  const now5m = Date.parse('2026-12-13T12:05:30.000Z');
  const now13m = Date.parse('2026-12-13T12:13:00.000Z');
  const now75m = Date.parse('2026-12-13T13:15:00.000Z');

  assert.equal(getKdsTicketElapsedMinutes(start, now5m), 5);
  assert.equal(getKdsTicketElapsedMinutes(start, now13m), 13);
  assert.equal(getKdsTicketElapsedMinutes(start, now75m), 75);
  assert.equal(getKdsTicketElapsedMinutes('invalid-date', now5m), 0);
  assert.equal(getKdsSlaSeverity(5, 'normal'), 'normal');
  assert.equal(getKdsSlaSeverity(5, 'alta'), 'warning');
  assert.equal(getKdsSlaSeverity(13, 'normal'), 'warning');
  assert.equal(getKdsSlaSeverity(13, 'alta'), 'critical');
  assert.equal(getKdsSlaSeverity(21, 'normal'), 'critical');
  assert.equal(formatKdsElapsedTime(0), '<1 min');
  assert.equal(formatKdsElapsedTime(13), '13 min');
  assert.equal(formatKdsElapsedTime(75), '1h 15m');
});

test('aggregateKdsPrepItems totals pending and preparing dishes/drinks per station while skipping ready items', () => {
  const orders: Order[] = [
    makeOrder('o1', 1, 'sent', [
      {
        key: 'p1',
        name: 'Boneles',
        priceCents: 13000,
        qty: 2,
        note: '',
        station: 'cocina',
        itemStatus: 'pending',
        modifiers: [{ name: 'BBQ', priceCents: 0 }],
      },
      {
        key: 'p2',
        name: 'Limonada',
        priceCents: 8500,
        qty: 3,
        note: '',
        station: 'barra',
        itemStatus: 'pending',
      },
    ]),
    makeOrder('o2', 2, 'preparing', [
      {
        key: 'p1',
        name: 'Boneles',
        priceCents: 13000,
        qty: 1,
        note: '',
        station: 'cocina',
        itemStatus: 'preparing',
        modifiers: [{ name: 'BBQ', priceCents: 0 }],
      },
      {
        key: 'p3',
        name: 'Pechuga de Pollo',
        priceCents: 18500,
        qty: 1,
        note: '',
        station: 'cocina',
        itemStatus: 'ready', // already ready, should not appear in active prep count
      },
    ]),
    makeOrder('o3', 3, 'ready', [
      {
        key: 'p4',
        name: 'Corona',
        priceCents: 4500,
        qty: 2,
        note: '',
        station: 'barra',
        itemStatus: 'ready',
      },
    ]),
  ];

  const cocinaPrep = aggregateKdsPrepItems(orders, 'cocina');
  assert.equal(cocinaPrep.length, 1);
  assert.equal(cocinaPrep[0]?.name, 'Boneles');
  assert.equal(cocinaPrep[0]?.qty, 3);
  assert.equal(cocinaPrep[0]?.orderCount, 2);
  assert.equal(cocinaPrep[0]?.modifiersLabel, 'BBQ');

  const allPrep = aggregateKdsPrepItems(orders, 'todas');
  assert.equal(allPrep.length, 2);
  assert.deepEqual(
    allPrep.map((i) => `${i.name}:${i.qty}`),
    ['Boneles:3', 'Limonada:3']
  );
});
