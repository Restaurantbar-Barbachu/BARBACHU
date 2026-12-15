import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order, OrderStatus } from '../types';
import {
  buildNewOrderNotificationPayload,
  DEFAULT_PUSH_PREFS,
  detectNewlyArrivedOrders,
  detectOrderStatusTransitions,
  formatOrderStatusTransitionLabel,
  loadPushPrefs,
  savePushPrefs,
} from './pushNotifications';

test('buildNewOrderNotificationPayload builds POS notification payload targeting kitchen', () => {
  const order: Order = {
    id: 'ord-99',
    number: 42,
    service: 'mesa',
    location: '3',
    table: '3',
    waiter: 'Luis',
    note: '',
    items: [
      {
        key: '801',
        name: 'Hamburguesa Res',
        priceCents: 13500,
        qty: 1,
        note: '',
        station: 'cocina',
        itemStatus: 'pending',
      },
    ],
    totalCents: 13500,
    discountCents: 0,
    priority: 'normal',
    status: 'sent',
    paid: false,
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  };

  const payload = buildNewOrderNotificationPayload(order, 'kitchen');
  assert.equal(payload.source, 'pos');
  assert.equal(payload.targetView, 'kitchen');
  assert.equal(payload.orderNumber, 42);
  assert.ok(payload.title.includes('#42'));
  assert.ok(payload.body.includes('Mesero: Luis'));
});

test('detectNewlyArrivedOrders ignores paid, closed, and previously seen orders', () => {
  const prevIds = new Set(['ord-1']);
  const orders: Order[] = [
    {
      id: 'ord-1',
      number: 1,
      service: 'mesa',
      location: '1',
      table: '1',
      waiter: 'A',
      note: '',
      items: [{ key: '1', name: 'Taco', priceCents: 5000, qty: 1, note: '', station: 'cocina' }],
      totalCents: 5000,
      discountCents: 0,
      priority: 'normal',
      status: 'sent',
      paid: false,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'ord-2',
      number: 2,
      service: 'mesa',
      location: '2',
      table: '2',
      waiter: 'B',
      note: '',
      items: [{ key: '2', name: 'Cerveza', priceCents: 3500, qty: 1, note: '', station: 'barra' }],
      totalCents: 3500,
      discountCents: 0,
      priority: 'normal',
      status: 'sent',
      paid: false,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'ord-3',
      number: 3,
      service: 'mesa',
      location: '3',
      table: '3',
      waiter: 'C',
      note: '',
      items: [{ key: '3', name: 'Alitas', priceCents: 12000, qty: 1, note: '', station: 'cocina' }],
      totalCents: 12000,
      discountCents: 0,
      priority: 'normal',
      status: 'closed',
      paid: true,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const cocinaOnly = detectNewlyArrivedOrders(prevIds, orders, { stationFilter: 'cocina' });
  assert.equal(cocinaOnly.length, 0);

  const allStations = detectNewlyArrivedOrders(prevIds, orders, { stationFilter: 'all' });
  assert.equal(allStations.length, 1);
  assert.equal(allStations[0].id, 'ord-2');
});

test('detectOrderStatusTransitions captures active status changes without triggering on new or unchanged orders', () => {
  const prevStatus = new Map<string, OrderStatus>([
    ['ord-1', 'sent'],
    ['ord-2', 'preparing'],
    ['ord-3', 'ready'],
  ]);

  const orders: Order[] = [
    {
      id: 'ord-1',
      number: 1,
      service: 'mesa',
      location: '1',
      table: '1',
      waiter: 'A',
      note: '',
      items: [{ key: '1', name: 'Alitas', priceCents: 12000, qty: 1, note: '', station: 'cocina' }],
      totalCents: 12000,
      discountCents: 0,
      priority: 'normal',
      status: 'preparing',
      paid: false,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'ord-2',
      number: 2,
      service: 'mesa',
      location: '2',
      table: '2',
      waiter: 'B',
      note: '',
      items: [{ key: '2', name: 'Michelada', priceCents: 9000, qty: 1, note: '', station: 'barra' }],
      totalCents: 9000,
      discountCents: 0,
      priority: 'normal',
      status: 'preparing',
      paid: false,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'ord-3',
      number: 3,
      service: 'mesa',
      location: '3',
      table: '3',
      waiter: 'C',
      note: '',
      items: [{ key: '3', name: 'RibEye', priceCents: 34000, qty: 1, note: '', station: 'cocina' }],
      totalCents: 34000,
      discountCents: 0,
      priority: 'normal',
      status: 'closed',
      paid: true,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'ord-4',
      number: 4,
      service: 'mesa',
      location: '4',
      table: '4',
      waiter: 'D',
      note: '',
      items: [{ key: '4', name: 'Elote', priceCents: 8500, qty: 1, note: '', station: 'cocina' }],
      totalCents: 8500,
      discountCents: 0,
      priority: 'normal',
      status: 'sent',
      paid: false,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const transitions = detectOrderStatusTransitions(prevStatus, orders);
  assert.equal(transitions.length, 1);
  assert.equal(transitions[0].order.id, 'ord-1');
  assert.equal(transitions[0].previousStatus, 'sent');
  assert.equal(transitions[0].nextStatus, 'preparing');
  assert.equal(formatOrderStatusTransitionLabel('ready'), 'Lista para entregar');
  assert.equal(formatOrderStatusTransitionLabel('served'), 'Servida en mesa');
});

test('loadPushPrefs defaults soundOnStatusChange to true and persists custom toggle', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  } as Storage;

  const initial = loadPushPrefs(mockStorage);
  assert.equal(initial.soundOnStatusChange, true);

  savePushPrefs({ ...DEFAULT_PUSH_PREFS, soundOnStatusChange: false }, mockStorage);
  const reloaded = loadPushPrefs(mockStorage);
  assert.equal(reloaded.soundOnStatusChange, false);
});
