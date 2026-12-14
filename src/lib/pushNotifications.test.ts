import test from 'node:test';
import assert from 'node:assert/strict';
import type { Order } from '../types';
import {
  buildNewOrderNotificationPayload,
  detectNewlyArrivedOrders,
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
