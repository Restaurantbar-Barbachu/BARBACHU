import test from 'node:test';
import assert from 'node:assert/strict';
import type { InventoryItem, PurchaseOrder } from '../types';
import {
  applyPurchaseOrderReceipt,
  buildSuggestedRestockItems,
  buildSupplierWhatsAppUrl,
  computeNextPurchaseOrderFolio,
  computePurchaseOrderTotalCents,
  previewPurchaseOrderReceipt,
} from './purchases';

const sampleInv: Record<number, InventoryItem> = {
  101: {
    clave: 101,
    descripcion: 'Pechuga de pollo',
    unidad: 'kg',
    categoria: 'PROTEINAS',
    costo: 100,
    stock: 2,
    minStock: 5,
    maxStock: 12,
  },
  102: {
    clave: 102,
    descripcion: 'Aceite vegetal',
    unidad: 'L',
    categoria: 'ABARROTES',
    costo: 45,
    stock: 20,
    minStock: 5,
    maxStock: 25,
  },
};

test('buildSuggestedRestockItems returns only items at or below minStock up to maxStock', () => {
  const suggested = buildSuggestedRestockItems(sampleInv);
  assert.equal(suggested.length, 1);
  assert.equal(suggested[0].inventoryClave, 101);
  assert.equal(suggested[0].qty, 10); // 12 - 2
  assert.equal(suggested[0].unitCostCents, 10000);
});

test('applyPurchaseOrderReceipt sums stock, records entrada movement, and computes weighted cost', () => {
  const po: PurchaseOrder = {
    id: 'po-1',
    folio: 'OC-0001',
    supplierName: 'Distribuidora El Norte',
    status: 'enviada',
    items: [
      {
        inventoryClave: 101,
        descripcion: 'Pechuga de pollo',
        unidad: 'kg',
        qty: 8,
        unitCostCents: 12500, // $125/kg
      },
    ],
    totalCents: computePurchaseOrderTotalCents([
      {
        inventoryClave: 101,
        descripcion: 'Pechuga de pollo',
        unidad: 'kg',
        qty: 8,
        unitCostCents: 12500,
      },
    ]),
    createdAt: '2026-12-19T12:00:00.000Z',
    createdBy: 'Admin',
  };

  const { nextInventory, movements, receivedOrder } = applyPurchaseOrderReceipt({
    order: po,
    inventory: sampleInv,
    receivedBy: 'Admin',
    nowIso: '2026-12-19T14:00:00.000Z',
  });

  // stock: 2 + 8 = 10; weighted cost: (2*100 + 8*125) / 10 = 120
  assert.equal(nextInventory[101].stock, 10);
  assert.equal(nextInventory[101].costo, 120);
  assert.equal(movements.length, 1);
  assert.equal(movements[0].type, 'entrada');
  assert.equal(movements[0].qty, 8);
  assert.equal(receivedOrder.status, 'recibida');
  assert.equal(receivedOrder.receivedBy, 'Admin');
});

test('computeNextPurchaseOrderFolio avoids collisions after deletion', () => {
  const orders: PurchaseOrder[] = [
    {
      id: 'po-3',
      folio: 'OC-0007',
      supplierName: 'Proveedor A',
      status: 'recibida',
      items: [],
      totalCents: 0,
      createdAt: '2026-12-19T10:00:00.000Z',
      createdBy: 'Admin',
    },
    {
      id: 'po-2',
      folio: 'OC-0002',
      supplierName: 'Proveedor B',
      status: 'borrador',
      items: [],
      totalCents: 0,
      createdAt: '2026-12-19T09:00:00.000Z',
      createdBy: 'Admin',
    },
  ];
  assert.equal(computeNextPurchaseOrderFolio(orders), 'OC-0008');
  assert.equal(computeNextPurchaseOrderFolio([]), 'OC-0001');
});

test('applyPurchaseOrderReceipt supports adjusted delivered qty and invoice cost', () => {
  const po: PurchaseOrder = {
    id: 'po-2',
    folio: 'OC-0002',
    supplierName: 'Carnes Selectas',
    status: 'enviada',
    items: [
      {
        inventoryClave: 101,
        descripcion: 'Pechuga de pollo',
        unidad: 'kg',
        qty: 10,
        unitCostCents: 10000,
      },
    ],
    totalCents: 100000,
    createdAt: '2026-12-19T12:00:00.000Z',
    createdBy: 'Admin',
  };

  const override = [
    {
      inventoryClave: 101,
      descripcion: 'Pechuga de pollo',
      unidad: 'kg',
      qty: 6,
      unitCostCents: 12000, // $120/kg actual invoice
    },
  ];

  const preview = previewPurchaseOrderReceipt(override, sampleInv);
  assert.equal(preview[0].nextStock, 8);
  assert.equal(preview[0].nextWeightedCost, 115); // (2*100 + 6*120) / 8 = 115

  const { nextInventory, movements, receivedOrder } = applyPurchaseOrderReceipt({
    order: po,
    inventory: sampleInv,
    receivedItemsOverride: override,
    receivedBy: 'Encargado',
    nowIso: '2026-12-19T15:00:00.000Z',
  });

  assert.equal(nextInventory[101].stock, 8);
  assert.equal(nextInventory[101].costo, 115);
  assert.equal(receivedOrder.totalCents, 72000);
  assert.equal(movements[0].qty, 6);
  assert.equal(movements[0].costUnit, 120);
});

test('buildSupplierWhatsAppUrl generates properly formatted wa.me link', () => {
  const po: PurchaseOrder = {
    id: 'po-9',
    folio: 'OC-0009',
    supplierName: 'La Central',
    status: 'borrador',
    items: [
      {
        inventoryClave: 101,
        descripcion: 'Pechuga de pollo',
        unidad: 'kg',
        qty: 5,
        unitCostCents: 11000,
      },
    ],
    totalCents: 55000,
    createdAt: '2026-12-19T12:00:00.000Z',
    createdBy: 'Admin',
  };
  const url = buildSupplierWhatsAppUrl({ name: 'La Central', phone: '33 1234 5678' }, po, 'Barbachu');
  assert.ok(url && url.startsWith('https://wa.me/523312345678?text='));
  assert.equal(buildSupplierWhatsAppUrl({ name: 'Sin tel' }, po), null);
});
