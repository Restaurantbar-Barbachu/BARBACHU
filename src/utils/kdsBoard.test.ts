import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, OrderItem } from '../types';
import {
  aggregateKdsPrepItems,
  computeKdsBoardSlaSummary,
  countKdsOrdersByStation,
  evaluateKdsTicketSla,
  filterKdsOrderItems,
  filterKdsOrdersByStation,
  formatKdsChronometer,
  formatKdsElapsedTime,
  getKdsColumnForStatus,
  getKdsSlaSeverity,
  getKdsTicketElapsedMinutes,
  getKdsTicketElapsedSeconds,
  getKdsTicketLayoutId,
  partitionKdsOrders,
  sortKdsTicketsByUrgency,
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
  assert.equal(getKdsTicketElapsedSeconds(start, now5m), 330);
  assert.equal(getKdsTicketElapsedMinutes(start, now13m), 13);
  assert.equal(getKdsTicketElapsedMinutes(start, now75m), 75);
  assert.equal(getKdsTicketElapsedMinutes('invalid-date', now5m), 0);
  assert.equal(getKdsSlaSeverity(5, 'normal'), 'normal');
  assert.equal(getKdsSlaSeverity(5, 'alta'), 'warning');
  assert.equal(getKdsSlaSeverity(13, 'normal'), 'warning');
  assert.equal(getKdsSlaSeverity(13, 'alta'), 'critical');
  assert.equal(getKdsSlaSeverity(21, 'normal'), 'critical');
  assert.equal(getKdsSlaSeverity(9, 'normal', 'barra'), 'critical');
  assert.equal(getKdsSlaSeverity(9, 'normal', 'cocina'), 'normal');
  assert.equal(formatKdsElapsedTime(0), '<1 min');
  assert.equal(formatKdsElapsedTime(13), '13 min');
  assert.equal(formatKdsElapsedTime(75), '1h 15m');
  assert.equal(formatKdsChronometer(65), '01:05');
  assert.equal(formatKdsChronometer(3665), '1:01:05');
});

test('evaluateKdsTicketSla & computeKdsBoardSlaSummary measure cocina/barra overdue status accurately', () => {
  const baseMs = Date.parse('2026-12-16T18:00:00.000Z');
  const nineMinAgo = new Date(baseMs - 9 * 60_000).toISOString();
  const twentyMinAgo = new Date(baseMs - 20 * 60_000).toISOString();
  const twoMinAgo = new Date(baseMs - 2 * 60_000).toISOString();

  const barOverdue = makeOrder(
    'ord-bar-late',
    1,
    'sent',
    [{ key: 'b1', name: 'Michelada', priceCents: 14500, qty: 1, note: '', station: 'barra', itemStatus: 'pending' }],
    nineMinAgo,
    'normal'
  );
  const cocinaPriorityOverdue = makeOrder(
    'ord-cocina-alta-late',
    2,
    'preparing',
    [{ key: 'c1', name: 'Pechuga', priceCents: 18500, qty: 1, note: '', station: 'cocina', itemStatus: 'preparing' }],
    twentyMinAgo,
    'alta'
  );
  const readyCompleted = makeOrder(
    'ord-ready-old',
    3,
    'ready',
    [{ key: 'c2', name: 'Boneles', priceCents: 13000, qty: 1, note: '', station: 'cocina', itemStatus: 'ready' }],
    twentyMinAgo,
    'normal'
  );
  const freshOrder = makeOrder(
    'ord-fresh',
    4,
    'sent',
    [{ key: 'c3', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina', itemStatus: 'pending' }],
    twoMinAgo,
    'normal'
  );

  const barSla = evaluateKdsTicketSla(barOverdue, 'barra', baseMs);
  assert.equal(barSla.isOverdue, true);
  assert.equal(barSla.overdueSeconds, 60);
  assert.equal(barSla.severity, 'critical');

  const readySla = evaluateKdsTicketSla(readyCompleted, 'cocina', baseMs);
  assert.equal(readySla.isActiveForSla, false);
  assert.equal(readySla.isOverdue, false);

  const summary = computeKdsBoardSlaSummary(
    [barOverdue, cocinaPriorityOverdue, readyCompleted, freshOrder],
    'todas',
    baseMs
  );
  assert.equal(summary.totalActive, 3);
  assert.equal(summary.overdueCount, 2);
  assert.equal(summary.cocinaOverdueCount, 1);
  assert.equal(summary.barraOverdueCount, 1);
  assert.deepEqual(summary.overdueOrderIds, ['ord-bar-late', 'ord-cocina-alta-late']);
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

test('evaluateKdsTicketSla detects overdue barra items on mixed cocina+barra orders in todas view', () => {
  const baseMs = Date.parse('2026-12-16T18:00:00.000Z');
  const tenMinAgo = new Date(baseMs - 10 * 60_000).toISOString();
  const mixedOrder = makeOrder(
    'ord-mixed',
    10,
    'sent',
    [
      { key: 'c1', name: 'Costilla', priceCents: 18500, qty: 1, note: '', station: 'cocina', itemStatus: 'pending' },
      { key: 'b1', name: 'Michelada', priceCents: 14500, qty: 1, note: '', station: 'barra', itemStatus: 'pending' },
    ],
    tenMinAgo,
    'normal'
  );

  // At 10 minutes elapsed, barra (8m SLA) is overdue while cocina (18m SLA) is not.
  const mixedSla = evaluateKdsTicketSla(mixedOrder, 'todas', baseMs);
  assert.equal(mixedSla.dominantStation, 'barra');
  assert.equal(mixedSla.isOverdue, true);
  assert.equal(mixedSla.severity, 'critical');
  assert.equal(mixedSla.overdueSeconds, 120);

  // Board summary overdueCount must match the ticket card status in todas view.
  const summary = computeKdsBoardSlaSummary([mixedOrder], 'todas', baseMs);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.barraOverdueCount, 1);
  assert.equal(summary.cocinaOverdueCount, 0);

  // Once the barra item is marked ready, only cocina SLA applies (still normal at 10m).
  const mixedBarraReady: Order = {
    ...mixedOrder,
    items: [
      mixedOrder.items[0]!,
      { ...mixedOrder.items[1]!, itemStatus: 'ready' },
    ],
  };
  const afterBarraReady = evaluateKdsTicketSla(mixedBarraReady, 'todas', baseMs);
  assert.equal(afterBarraReady.dominantStation, 'cocina');
  assert.equal(afterBarraReady.isOverdue, false);
  assert.equal(afterBarraReady.severity, 'normal');
});

test('sortKdsTicketsByUrgency floats overdue, then high priority, then oldest tickets to the top', () => {
  const baseMs = Date.parse('2026-12-16T18:00:00.000Z');
  const freshNormal = makeOrder(
    'fresh-normal',
    1,
    'sent',
    [{ key: 'c1', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina' }],
    new Date(baseMs - 2 * 60_000).toISOString(),
    'normal'
  );
  const olderNormal = makeOrder(
    'older-normal',
    2,
    'sent',
    [{ key: 'c1', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina' }],
    new Date(baseMs - 6 * 60_000).toISOString(),
    'normal'
  );
  const freshAlta = makeOrder(
    'fresh-alta',
    3,
    'sent',
    [{ key: 'c1', name: 'Elote', priceCents: 6500, qty: 1, note: '', station: 'cocina' }],
    new Date(baseMs - 3 * 60_000).toISOString(),
    'alta'
  );
  const overdueBar = makeOrder(
    'overdue-bar',
    4,
    'sent',
    [{ key: 'b1', name: 'Limonada', priceCents: 8500, qty: 1, note: '', station: 'barra' }],
    new Date(baseMs - 10 * 60_000).toISOString(),
    'normal'
  );

  const sorted = sortKdsTicketsByUrgency(
    [freshNormal, olderNormal, freshAlta, overdueBar],
    'todas',
    baseMs
  );
  assert.deepEqual(
    sorted.map((o) => o.id),
    ['overdue-bar', 'fresh-alta', 'older-normal', 'fresh-normal']
  );
});
