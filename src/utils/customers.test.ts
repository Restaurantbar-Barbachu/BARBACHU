import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCustomerLedgerEntry,
  buildTableHeatmapMetrics,
  requiresWaiterPinForOrder,
  searchCustomers,
  type CustomerAccount,
} from './customers.ts';
import type { Sale } from '../types.ts';

test('searchCustomers matches accents and phone numbers', () => {
  const list: CustomerAccount[] = [
    {
      id: 'c1',
      name: 'José Martínez',
      phone: '5512345678',
      balanceCents: 0,
      ledger: [],
      createdAt: '2026-12-01',
      updatedAt: '2026-12-01',
    },
    {
      id: 'c2',
      name: 'Ana López',
      phone: '5587654321',
      balanceCents: 0,
      ledger: [],
      createdAt: '2026-12-01',
      updatedAt: '2026-12-01',
    },
  ];
  assert.equal(searchCustomers(list, 'jose').length, 1);
  assert.equal(searchCustomers(list, '8765')[0].id, 'c2');
});

test('applyCustomerLedgerEntry increments cargo and clamps abono at zero', () => {
  const base: CustomerAccount = {
    id: 'c1',
    name: 'Carlos',
    phone: '',
    balanceCents: 10000,
    ledger: [],
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
  };
  const charged = applyCustomerLedgerEntry(base, {
    type: 'cargo',
    amountCents: 5000,
    note: 'Consumo mesa 3',
  });
  assert.equal(charged.balanceCents, 15000);
  const paid = applyCustomerLedgerEntry(charged, {
    type: 'abono',
    amountCents: 20000,
    note: 'Pago total',
  });
  assert.equal(paid.balanceCents, 0);
  assert.equal(paid.ledger.length, 2);
});

test('buildTableHeatmapMetrics classifies tables into alta/media/baja tiers', () => {
  const sales: Sale[] = [
    {
      id: '1',
      receipt: 'R-1',
      service: 'mesa',
      location: 'Salón',
      table: '1',
      waiter: 'Ana',
      items: [],
      subtotalCents: 100000,
      discountCents: 0,
      totalCents: 100000,
      paymentMethod: 'efectivo',
      paidAt: '2026-12-10T12:00:00',
    },
    {
      id: '2',
      receipt: 'R-2',
      service: 'mesa',
      location: 'Salón',
      table: '2',
      waiter: 'Ana',
      items: [],
      subtotalCents: 50000,
      discountCents: 0,
      totalCents: 50000,
      paymentMethod: 'efectivo',
      paidAt: '2026-12-10T12:00:00',
    },
    {
      id: '3',
      receipt: 'R-3',
      service: 'mesa',
      location: 'Salón',
      table: '3',
      waiter: 'Ana',
      items: [],
      subtotalCents: 15000,
      discountCents: 0,
      totalCents: 15000,
      paymentMethod: 'efectivo',
      paidAt: '2026-12-10T12:00:00',
    },
  ];
  const map = buildTableHeatmapMetrics(sales);
  assert.equal(map.get('mesa::1')?.tier, 'alta');
  assert.equal(map.get('mesa::2')?.tier, 'media');
  assert.equal(map.get('mesa::3')?.tier, 'baja');
});

test('requiresWaiterPinForOrder enforces waiter or admin ownership', () => {
  assert.equal(
    requiresWaiterPinForOrder({ order: { waiter: 'Ana' }, activeUserName: 'Ana', activeUserRole: 'mesero' }),
    false
  );
  assert.equal(
    requiresWaiterPinForOrder({ order: { waiter: 'Ana' }, activeUserName: 'Luis', activeUserRole: 'mesero' }),
    true
  );
  assert.equal(
    requiresWaiterPinForOrder({ order: { waiter: 'Ana' }, activeUserName: 'Jefe', activeUserRole: 'admin' }),
    false
  );
});
