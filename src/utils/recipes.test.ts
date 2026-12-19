import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRecipeDeductionsForSale,
  buildProfitabilityFromSales,
  computeMarginMetrics,
  computeRecipeCostCents,
} from './recipes';
import type { InventoryItem, ProductRecipe } from '../types';

test('computeRecipeCostCents uses live inventory cost and yieldQty', () => {
  const inventory: Record<number, InventoryItem> = {
    10: {
      clave: 10,
      descripcion: 'Pechuga de pollo',
      unidad: 'kg',
      categoria: 'Proteína',
      costo: 120,
      stock: 5,
      minStock: 1,
    },
  };
  const recipe: ProductRecipe = {
    productKey: '701',
    productName: 'BONELES BBQ',
    yieldQty: 1,
    ingredients: [
      {
        inventoryClave: 10,
        inventoryName: 'Pechuga de pollo',
        qty: 0.25,
        unidad: 'kg',
        unitCostCents: 10000,
      },
    ],
  };

  assert.equal(computeRecipeCostCents(recipe, inventory), 3000);
  assert.deepEqual(computeMarginMetrics(13000, 3000), {
    marginCents: 10000,
    marginPct: 76.9,
  });
});

test('applyRecipeDeductionsForSale deducts stock, allows checkout at zero, and emits alerts', () => {
  const inventory: Record<number, InventoryItem> = {
    10: {
      clave: 10,
      descripcion: 'Salsa BBQ',
      unidad: 'lt',
      categoria: 'Salsas',
      costo: 80,
      stock: 0.15,
      minStock: 0.5,
    },
    20: {
      clave: 20,
      descripcion: 'Papa congelada',
      unidad: 'kg',
      categoria: 'Guarniciones',
      costo: 45,
      stock: 1.2,
      minStock: 1.0,
    },
  };

  const recipes: ProductRecipe[] = [
    {
      productKey: '701',
      productName: 'BONELES BBQ',
      yieldQty: 1,
      ingredients: [
        {
          inventoryClave: 10,
          inventoryName: 'Salsa BBQ',
          qty: 0.2,
          unidad: 'lt',
          unitCostCents: 8000,
        },
        {
          inventoryClave: 20,
          inventoryName: 'Papa congelada',
          qty: 0.25,
          unidad: 'kg',
          unitCostCents: 4500,
        },
      ],
    },
  ];

  let seq = 1;
  const res = applyRecipeDeductionsForSale({
    items: [
      { key: '701', name: 'BONELES BBQ', priceCents: 13000, qty: 1, note: '', station: 'cocina' },
    ],
    recipes,
    inventory,
    receipt: 'BC-00010',
    user: 'Caja',
    nowIso: '2026-12-19T12:00:00Z',
    createId: () => `mov-${seq++}`,
  });

  assert.equal(res.nextInventory[10].stock, 0);
  assert.equal(res.nextInventory[20].stock, 0.95);
  assert.equal(res.movements.length, 2);
  assert.equal(res.alerts.length, 2);
  assert.equal(res.alerts.find((a) => a.clave === 10)?.severity, 'zero');
  assert.equal(res.alerts.find((a) => a.clave === 20)?.severity, 'low');
  assert.equal(res.totalRecipeCostCents, 2725);
});

test('buildProfitabilityFromSales computes COGS, margin %, and tips totals', () => {
  const result = buildProfitabilityFromSales([
    {
      id: 's1',
      receipt: 'BC-00001',
      service: 'mesa',
      location: '1',
      table: '1',
      waiter: 'Ana',
      items: [
        {
          key: '701',
          name: 'BONELES BBQ',
          priceCents: 13000,
          qty: 2,
          note: '',
          station: 'cocina',
          recipeCostCents: 5400,
        },
      ],
      subtotalCents: 26000,
      discountCents: 0,
      totalCents: 26000,
      paymentMethod: 'efectivo',
      tipCents: 3900,
      tipMethod: 'efectivo',
      recipeCostCents: 5400,
      paidAt: '2026-12-19T12:00:00Z',
    },
  ]);

  assert.equal(result.summary.grossRevenueCents, 26000);
  assert.equal(result.summary.recipeCostCents, 5400);
  assert.equal(result.summary.grossMarginCents, 20600);
  assert.equal(result.summary.grossMarginPct, 79.2);
  assert.equal(result.summary.tipsCents, 3900);
  assert.equal(result.byProduct[0].qtySold, 2);
});
