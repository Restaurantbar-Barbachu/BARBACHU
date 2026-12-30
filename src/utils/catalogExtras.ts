import type {
  ComboComponent,
  InventoryItem,
  OrderItem,
  PriceList,
  ProductRecipe,
  SoftProduct,
} from '../types';

export const DEFAULT_PRICE_LISTS: PriceList[] = [
  { id: 'general', name: 'General', isDefault: true, pricesByProductKey: {} },
  { id: 'salon', name: 'Salón', pricesByProductKey: {} },
  { id: 'para-llevar', name: 'Para Llevar', pricesByProductKey: {} },
  { id: 'hora-feliz', name: 'Hora Feliz / Promo', discountPct: 15, pricesByProductKey: {} },
];

const LS_KEYS = {
  favorites: 'barbachu_favorite_keys_v1',
  combos: 'barbachu_combo_map_v1',
  priceLists: 'barbachu_price_lists_v1',
  activePriceListId: 'barbachu_active_price_list_v1',
  strictStockLock: 'barbachu_strict_stock_lock_v1',
} as const;

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadFavoriteKeys(): string[] {
  const arr = safeReadJson<string[]>(LS_KEYS.favorites, []);
  return Array.isArray(arr) ? arr : [];
}

export function saveFavoriteKeys(keys: string[]): void {
  safeWriteJson(LS_KEYS.favorites, Array.from(new Set(keys)));
}

export function loadComboMap(): Record<string, ComboComponent[]> {
  return safeReadJson<Record<string, ComboComponent[]>>(LS_KEYS.combos, {});
}

export function saveComboMap(map: Record<string, ComboComponent[]>): void {
  safeWriteJson(LS_KEYS.combos, map);
}

export function loadPriceLists(): PriceList[] {
  const arr = safeReadJson<PriceList[]>(LS_KEYS.priceLists, DEFAULT_PRICE_LISTS);
  if (!Array.isArray(arr) || arr.length === 0) return DEFAULT_PRICE_LISTS;
  return arr;
}

export function savePriceLists(lists: PriceList[]): void {
  safeWriteJson(LS_KEYS.priceLists, lists);
}

export function loadActivePriceListId(): string {
  return safeReadJson<string>(LS_KEYS.activePriceListId, 'general') || 'general';
}

export function saveActivePriceListId(id: string): void {
  safeWriteJson(LS_KEYS.activePriceListId, id);
}

export function loadStrictStockLock(): boolean {
  return safeReadJson<boolean>(LS_KEYS.strictStockLock, false);
}

export function saveStrictStockLock(enabled: boolean): void {
  safeWriteJson(LS_KEYS.strictStockLock, enabled);
}

export function resolveProductPriceCents(
  product: Pick<SoftProduct, 'key' | 'priceCents'>,
  priceList?: PriceList | null
): number {
  const base = Math.max(0, Math.round(Number(product.priceCents) || 0));
  if (!priceList || priceList.isDefault) return base;
  const override = priceList.pricesByProductKey?.[product.key];
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return Math.round(override);
  }
  if (typeof priceList.discountPct === 'number' && priceList.discountPct > 0) {
    const clamped = Math.min(90, Math.max(0, priceList.discountPct));
    return Math.round(base * (1 - clamped / 100));
  }
  return base;
}

export function repriceCartItemsForPriceList(
  cart: OrderItem[],
  products: SoftProduct[],
  priceList?: PriceList | null
): OrderItem[] {
  const productByKey = new Map(products.map((p) => [p.key, p]));
  return cart.map((item) => {
    const prod = productByKey.get(item.key);
    if (!prod) return item;
    const modExtras = (item.modifiers || item.modificadores || []).reduce(
      (sum, m) => sum + (Number(m.priceCents) || 0),
      0
    );
    const nextBase = resolveProductPriceCents(prod, priceList);
    return {
      ...item,
      priceCents: nextBase + modExtras,
    };
  });
}

export function expandComboOrderItems(
  items: OrderItem[],
  comboMap: Record<string, ComboComponent[]>
): OrderItem[] {
  const expanded: OrderItem[] = [];
  for (const item of items) {
    const components = comboMap[item.key];
    if (Array.isArray(components) && components.length > 0) {
      for (const comp of components) {
        if (!comp.productKey || comp.qty <= 0) continue;
        expanded.push({
          ...item,
          key: comp.productKey,
          qty: (item.qty || 1) * comp.qty,
        });
      }
    } else {
      expanded.push(item);
    }
  }
  return expanded;
}

export function isProductOutOfStock(params: {
  productKey: string;
  soldOutFlag?: boolean;
  strictStockLock: boolean;
  recipes: ProductRecipe[];
  inventory: Record<number, InventoryItem>;
  comboMap?: Record<string, ComboComponent[]>;
}): boolean {
  if (params.soldOutFlag) return true;
  if (!params.strictStockLock) return false;

  const comboParts = params.comboMap?.[params.productKey];
  if (Array.isArray(comboParts) && comboParts.length > 0) {
    return comboParts.some((part) =>
      isProductOutOfStock({
        ...params,
        productKey: part.productKey,
        soldOutFlag: false,
        comboMap: {},
      })
    );
  }

  const recipe = (params.recipes || []).find((r) => r.productKey === params.productKey);
  if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) {
    return false;
  }

  return recipe.ingredients.some((ing) => {
    const inv = params.inventory?.[ing.inventoryClave];
    if (!inv) return false;
    return inv.stock < (ing.qty || 0) || inv.stock <= 0;
  });
}
