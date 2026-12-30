import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandComboOrderItems,
  isProductOutOfStock,
  repriceCartItemsForPriceList,
  resolveProductPriceCents,
} from './catalogExtras.ts';
import type { OrderItem, PriceList, ProductRecipe, SoftProduct } from '../types.ts';

test('resolveProductPriceCents applies explicit override first, then list discountPct', () => {
  const prod = { key: 'taco-1', priceCents: 10000 };
  const list: PriceList = {
    id: 'promo',
    name: 'Hora Feliz',
    discountPct: 20,
    pricesByProductKey: { 'taco-1': 7500 },
  };
  assert.equal(resolveProductPriceCents(prod, list), 7500);
  assert.equal(resolveProductPriceCents({ key: 'taco-2', priceCents: 10000 }, list), 8000);
  assert.equal(resolveProductPriceCents(prod, { id: 'gen', name: 'General', isDefault: true, pricesByProductKey: {} }), 10000);
});

test('repriceCartItemsForPriceList preserves modifier extras and does not mutate source product', () => {
  const products: SoftProduct[] = [
    {
      key: 'alas',
      name: 'Alas',
      group: 'Botanas',
      category: 'Botanas',
      sourcePrice: 120,
      priceCents: 12000,
      saleEnabled: true,
    },
  ];
  const cart: OrderItem[] = [
    {
      key: 'alas',
      name: 'Alas',
      priceCents: 13500,
      qty: 2,
      note: '',
      modifiers: [{ name: 'Extra salsa', priceCents: 1500 }],
    },
  ];
  const promoList: PriceList = {
    id: 'promo',
    name: 'Promo',
    discountPct: 10,
    pricesByProductKey: {},
  };
  const updated = repriceCartItemsForPriceList(cart, products, promoList);
  assert.equal(updated[0].priceCents, 10800 + 1500);
  assert.equal(products[0].priceCents, 12000);
});

test('expandComboOrderItems expands combo quantities into component items', () => {
  const items: OrderItem[] = [
    { key: 'combo-1', name: 'Combo Parrilla', priceCents: 25000, qty: 2, note: '' },
  ];
  const expanded = expandComboOrderItems(items, {
    'combo-1': [
      { productKey: 'taco-1', qty: 3 },
      { productKey: 'bebida-1', qty: 1 },
    ],
  });
  assert.equal(expanded.length, 2);
  assert.equal(expanded[0].key, 'taco-1');
  assert.equal(expanded[0].qty, 6);
  assert.equal(expanded[1].key, 'bebida-1');
  assert.equal(expanded[1].qty, 2);
});

test('isProductOutOfStock enforces strictStockLock against recipe and combo ingredients', () => {
  const recipes: ProductRecipe[] = [
    {
      productKey: 'p1',
      productName: 'Taco',
      ingredients: [{ inventoryClave: 1, inventoryName: 'Carne', qty: 0.2, unidad: 'kg', unitCostCents: 1000 }],
    },
  ];
  const emptyInv = {
    1: { clave: 1, descripcion: 'Carne', unidad: 'kg', categoria: 'Carnes', costo: 100, stock: 0, minStock: 1 },
  };
  assert.equal(
    isProductOutOfStock({ productKey: 'p1', strictStockLock: false, recipes, inventory: emptyInv }),
    false
  );
  assert.equal(
    isProductOutOfStock({ productKey: 'p1', strictStockLock: true, recipes, inventory: emptyInv }),
    true
  );
  assert.equal(
    isProductOutOfStock({
      productKey: 'combo-a',
      strictStockLock: true,
      recipes,
      inventory: emptyInv,
      comboMap: { 'combo-a': [{ productKey: 'p1', qty: 1 }] },
    }),
    true
  );
});
