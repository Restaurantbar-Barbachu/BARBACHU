import type { InventoryItem, SoftProduct } from '../types';

export type IngredientStockLevel = 'critical' | 'low' | 'healthy' | 'untracked';
export type ProductStockFilterMode = 'all' | 'available' | 'soldOut' | 'disabled';
export type ProductStationFilter = 'todas' | 'cocina' | 'barra';

export interface RestaurantStockSummary {
  totalIngredients: number;
  outOfStockIngredients: number;
  lowStockIngredients: number;
  totalInventoryValueCents: number;
  totalProducts: number;
  availableProducts: number;
  soldOutProducts: number;
  disabledProducts: number;
  cocinaSoldOut: number;
  barraSoldOut: number;
}

export function classifyIngredientLevel(
  item: Pick<InventoryItem, 'stock' | 'minStock'>
): IngredientStockLevel {
  const stock = Number(item.stock) || 0;
  const minStock = Number(item.minStock) || 0;
  if (minStock <= 0) {
    return stock <= 0 ? 'critical' : 'untracked';
  }
  if (stock <= 0) return 'critical';
  if (stock <= minStock) return 'low';
  return 'healthy';
}

export function computeInventoryFillRatio(
  item: Pick<InventoryItem, 'stock' | 'minStock' | 'maxStock'>
): number {
  const stock = Math.max(0, Number(item.stock) || 0);
  const minStock = Math.max(0, Number(item.minStock) || 0);
  const maxStock = Math.max(0, Number(item.maxStock) || 0);
  const ceiling = maxStock > 0 ? maxStock : minStock > 0 ? minStock * 2 : stock > 0 ? stock : 1;
  if (ceiling <= 0) return 0;
  return Math.max(0, Math.min(1, stock / ceiling));
}

export function computeRestaurantStockSummary(
  inventory: Record<number, InventoryItem> | ReadonlyArray<InventoryItem>,
  products: ReadonlyArray<SoftProduct>
): RestaurantStockSummary {
  const items = Array.isArray(inventory) ? inventory : Object.values(inventory || {});
  let outOfStockIngredients = 0;
  let lowStockIngredients = 0;
  let totalInventoryValueCents = 0;

  for (const item of items) {
    const stock = Math.max(0, Number(item.stock) || 0);
    const costo = Math.max(0, Number(item.costo) || 0);
    totalInventoryValueCents += Math.round(stock * costo * 100);
    if (stock <= 0) {
      outOfStockIngredients += 1;
    }
    if (item.minStock > 0 && stock <= item.minStock) {
      lowStockIngredients += 1;
    }
  }

  let availableProducts = 0;
  let soldOutProducts = 0;
  let disabledProducts = 0;
  let cocinaSoldOut = 0;
  let barraSoldOut = 0;

  for (const prod of products) {
    if (prod.soldOut) {
      soldOutProducts += 1;
      if ((prod.station || 'cocina') === 'barra') {
        barraSoldOut += 1;
      } else {
        cocinaSoldOut += 1;
      }
    } else if (!prod.saleEnabled) {
      disabledProducts += 1;
    } else {
      availableProducts += 1;
    }
  }

  return {
    totalIngredients: items.length,
    outOfStockIngredients,
    lowStockIngredients,
    totalInventoryValueCents,
    totalProducts: products.length,
    availableProducts,
    soldOutProducts,
    disabledProducts,
    cocinaSoldOut,
    barraSoldOut,
  };
}

export function filterCatalogProductsStock(
  products: ReadonlyArray<SoftProduct>,
  opts: {
    search?: string;
    station?: ProductStationFilter;
    category?: string;
    mode?: ProductStockFilterMode;
  }
): SoftProduct[] {
  const q = (opts.search || '').trim().toLowerCase();
  const station = opts.station || 'todas';
  const category = opts.category || 'TODOS';
  const mode = opts.mode || 'all';

  return products.filter((prod) => {
    const prodStation = prod.station || 'cocina';
    if (station !== 'todas' && prodStation !== station) return false;
    if (category !== 'TODOS' && prod.category !== category) return false;

    const isSoldOut = Boolean(prod.soldOut);
    if (mode === 'soldOut' && !isSoldOut) return false;
    if (mode === 'available' && (isSoldOut || !prod.saleEnabled)) return false;
    if (mode === 'disabled' && prod.saleEnabled) return false;

    if (q) {
      const hay = `${prod.name} ${prod.category} ${prod.key} ${prod.group}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
