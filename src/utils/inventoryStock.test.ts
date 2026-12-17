import test from 'node:test';
import assert from 'node:assert/strict';
import type { InventoryItem, SoftProduct } from '../types';
import {
  classifyIngredientLevel,
  computeInventoryFillRatio,
  computeRestaurantStockSummary,
  filterCatalogProductsStock,
} from './inventoryStock';

function makeProduct(overrides: Partial<SoftProduct>): SoftProduct {
  return {
    key: '1001',
    name: 'Boneles',
    group: 'Botanas',
    category: 'Alimentos',
    station: 'cocina',
    sourcePrice: 130,
    priceCents: 13000,
    saleEnabled: true,
    soldOut: false,
    ...overrides,
  };
}

test('classifyIngredientLevel classifies critical, low, healthy, and untracked ingredient stock', () => {
  assert.equal(classifyIngredientLevel({ stock: 0, minStock: 5 }), 'critical');
  assert.equal(classifyIngredientLevel({ stock: 4, minStock: 5 }), 'low');
  assert.equal(classifyIngredientLevel({ stock: 5, minStock: 5 }), 'low');
  assert.equal(classifyIngredientLevel({ stock: 12, minStock: 5 }), 'healthy');
  assert.equal(classifyIngredientLevel({ stock: 3, minStock: 0 }), 'untracked');
  assert.equal(classifyIngredientLevel({ stock: 0, minStock: 0 }), 'critical');
});

test('computeInventoryFillRatio clamps percentage fill against maxStock or fallback minStock*2', () => {
  assert.equal(computeInventoryFillRatio({ stock: 10, minStock: 5, maxStock: 20 }), 0.5);
  assert.equal(computeInventoryFillRatio({ stock: 30, minStock: 5, maxStock: 20 }), 1);
  assert.equal(computeInventoryFillRatio({ stock: 5, minStock: 5, maxStock: 0 }), 0.5);
  assert.equal(computeInventoryFillRatio({ stock: 0, minStock: 5, maxStock: 20 }), 0);
});

test('computeRestaurantStockSummary aggregates ingredient alerts, valuation, and product availability', () => {
  const inventory: Record<number, InventoryItem> = {
    101: { clave: 101, descripcion: 'Alitas', categoria: 'Carnes', unidad: 'Kg', costo: 95, stock: 4, minStock: 8, maxStock: 20 },
    102: { clave: 102, descripcion: 'Limón', categoria: 'Verduras', unidad: 'Kg', costo: 35, stock: 0, minStock: 5, maxStock: 12 },
    103: { clave: 103, descripcion: 'Salsa BBQ', categoria: 'Salsas', unidad: 'Lt', costo: 80, stock: 10, minStock: 4, maxStock: 15 },
  };
  const products: SoftProduct[] = [
    makeProduct({ key: '1', name: 'Alitas BBQ', station: 'cocina', soldOut: true }),
    makeProduct({ key: '2', name: 'Michelada', station: 'barra', soldOut: true }),
    makeProduct({ key: '3', name: 'Limonada', station: 'barra', saleEnabled: true, soldOut: false }),
    makeProduct({ key: '4', name: 'Platillo Temp', station: 'cocina', saleEnabled: false, soldOut: false }),
  ];

  const summary = computeRestaurantStockSummary(inventory, products);
  assert.equal(summary.totalIngredients, 3);
  assert.equal(summary.outOfStockIngredients, 1);
  assert.equal(summary.lowStockIngredients, 2);
  assert.equal(summary.totalInventoryValueCents, (4 * 95 + 10 * 80) * 100);
  assert.equal(summary.totalProducts, 4);
  assert.equal(summary.availableProducts, 1);
  assert.equal(summary.soldOutProducts, 2);
  assert.equal(summary.disabledProducts, 1);
  assert.equal(summary.cocinaSoldOut, 1);
  assert.equal(summary.barraSoldOut, 1);
});

test('filterCatalogProductsStock filters by station, category, availability mode, and query', () => {
  const products: SoftProduct[] = [
    makeProduct({ key: '1', name: 'Costilla BBQ', category: 'Carnes', station: 'cocina', soldOut: false, saleEnabled: true }),
    makeProduct({ key: '2', name: 'Michelada Barbachu', category: 'Cervezas', station: 'barra', soldOut: true, saleEnabled: true }),
    makeProduct({ key: '3', name: 'Jugo Boing', category: 'Sin Alcohol', station: 'barra', soldOut: false, saleEnabled: false }),
  ];

  assert.deepEqual(
    filterCatalogProductsStock(products, { station: 'barra', mode: 'soldOut' }).map((p) => p.key),
    ['2']
  );
  assert.deepEqual(
    filterCatalogProductsStock(products, { mode: 'disabled' }).map((p) => p.key),
    ['3']
  );
  assert.deepEqual(
    filterCatalogProductsStock(products, { search: 'costilla' }).map((p) => p.key),
    ['1']
  );
});
