import type {
  InventoryItem,
  InventoryMovement,
  OrderItem,
  ProductRecipe,
  RecipeDeductionAlert,
  Sale,
} from '../types';

export function computeRecipeCostCents(
  recipe: ProductRecipe | undefined,
  inventory?: Record<number, InventoryItem>
): number {
  if (!recipe || recipe.ingredients.length === 0) return 0;
  const yieldQty = Math.max(0.01, Number(recipe.yieldQty) || 1);
  const rawTotal = recipe.ingredients.reduce((sum, ing) => {
    const qty = Math.max(0, Number(ing.qty) || 0);
    const liveItem = inventory?.[ing.inventoryClave];
    const unitCostCents =
      liveItem && Number.isFinite(liveItem.costo)
        ? Math.round(Math.max(0, liveItem.costo) * 100)
        : Math.max(0, Math.round(Number(ing.unitCostCents) || 0));
    return sum + qty * unitCostCents;
  }, 0);
  return Math.round(rawTotal / yieldQty);
}

export function computeMarginMetrics(salePriceCents: number, recipeCostCents: number): {
  marginCents: number;
  marginPct: number;
} {
  const price = Math.max(0, Math.round(salePriceCents));
  const cost = Math.max(0, Math.round(recipeCostCents));
  const marginCents = price - cost;
  const marginPct = price > 0 ? Math.round((marginCents / price) * 1000) / 10 : 0;
  return { marginCents, marginPct };
}

export interface ApplyRecipeDeductionParams {
  items: OrderItem[];
  recipes: ProductRecipe[];
  inventory: Record<number, InventoryItem>;
  receipt: string;
  user: string;
  nowIso: string;
  createId: () => string;
}

export interface ApplyRecipeDeductionResult {
  nextInventory: Record<number, InventoryItem>;
  movements: InventoryMovement[];
  alerts: RecipeDeductionAlert[];
  totalRecipeCostCents: number;
  itemRecipeCosts: Record<string, number>;
}

export function applyRecipeDeductionsForSale(
  params: ApplyRecipeDeductionParams
): ApplyRecipeDeductionResult {
  const recipeByKey = new Map<string, ProductRecipe>();
  for (const recipe of params.recipes) {
    if (recipe.productKey) {
      recipeByKey.set(String(recipe.productKey), recipe);
    }
  }

  const nextInventory: Record<number, InventoryItem> = { ...params.inventory };
  const movements: InventoryMovement[] = [];
  const alertsByClave = new Map<number, RecipeDeductionAlert>();
  const itemRecipeCosts: Record<string, number> = {};
  let totalRecipeCostCents = 0;

  for (const item of params.items) {
    const qtySold = Math.max(1, Number(item.qty) || 1);
    const recipe = recipeByKey.get(String(item.key));
    if (!recipe || recipe.ingredients.length === 0) continue;

    const unitCostCents = computeRecipeCostCents(recipe, params.inventory);
    const lineCostCents = unitCostCents * qtySold;
    itemRecipeCosts[item.lineId || item.key] = lineCostCents;
    totalRecipeCostCents += lineCostCents;

    const yieldQty = Math.max(0.01, Number(recipe.yieldQty) || 1);

    for (const ing of recipe.ingredients) {
      const invItem = nextInventory[ing.inventoryClave];
      if (!invItem) continue;
      const consumeQty = Math.max(0, (Number(ing.qty) || 0) * (qtySold / yieldQty));
      if (consumeQty <= 0) continue;

      const previousStock = Number(invItem.stock) || 0;
      const newStock = Math.max(0, Math.round((previousStock - consumeQty) * 1000) / 1000);
      nextInventory[ing.inventoryClave] = {
        ...invItem,
        stock: newStock,
      };

      movements.push({
        id: params.createId(),
        at: params.nowIso,
        clave: invItem.clave,
        descripcion: invItem.descripcion,
        type: 'consumo',
        qty: consumeQty,
        costUnit: invItem.costo,
        reason: `Venta ${params.receipt} · ${item.name} ×${qtySold}`,
        user: params.user,
      });

      if (newStock <= 0) {
        alertsByClave.set(invItem.clave, {
          clave: invItem.clave,
          descripcion: invItem.descripcion,
          previousStock,
          newStock,
          minStock: invItem.minStock,
          unidad: invItem.unidad,
          severity: 'zero',
        });
      } else if (invItem.minStock > 0 && newStock <= invItem.minStock) {
        alertsByClave.set(invItem.clave, {
          clave: invItem.clave,
          descripcion: invItem.descripcion,
          previousStock,
          newStock,
          minStock: invItem.minStock,
          unidad: invItem.unidad,
          severity: 'low',
        });
      }
    }
  }

  return {
    nextInventory,
    movements,
    alerts: Array.from(alertsByClave.values()),
    totalRecipeCostCents,
    itemRecipeCosts,
  };
}

export interface ProductProfitabilityRow {
  productKey: string;
  productName: string;
  station: string;
  qtySold: number;
  revenueCents: number;
  recipeCostCents: number;
  marginCents: number;
  marginPct: number;
}

export function buildProfitabilityFromSales(
  sales: Sale[],
  recipes: ProductRecipe[] = [],
  inventory?: Record<number, InventoryItem>
): {
  summary: {
    ordersCount: number;
    grossRevenueCents: number;
    discountsCents: number;
    tipsCents: number;
    recipeCostCents: number;
    grossMarginCents: number;
    grossMarginPct: number;
  };
  byProduct: ProductProfitabilityRow[];
} {
  const recipeByKey = new Map(recipes.map((r) => [String(r.productKey), r]));
  const productMap = new Map<string, ProductProfitabilityRow>();

  let grossRevenueCents = 0;
  let discountsCents = 0;
  let tipsCents = 0;
  let recipeCostCents = 0;

  for (const sale of sales) {
    grossRevenueCents += Math.max(0, Number(sale.totalCents) || 0);
    discountsCents += Math.max(0, Number(sale.discountCents) || 0);
    tipsCents += Math.max(0, Number(sale.tipCents) || 0);

    let computedSaleCost = 0;
    for (const item of sale.items) {
      const qty = Math.max(1, Number(item.qty) || 1);
      const modsTotal = (item.modifiers || item.modificadores || []).reduce(
        (sum, m) => sum + (Number(m.priceCents) || 0),
        0
      );
      const lineRev = ((Number(item.priceCents) || 0) + modsTotal) * qty;
      const lineCost =
        item.recipeCostCents !== undefined
          ? Math.max(0, Number(item.recipeCostCents) || 0)
          : computeRecipeCostCents(recipeByKey.get(String(item.key)), inventory) * qty;
      computedSaleCost += lineCost;

      const existing = productMap.get(item.key) || {
        productKey: item.key,
        productName: item.name,
        station: item.station || 'cocina',
        qtySold: 0,
        revenueCents: 0,
        recipeCostCents: 0,
        marginCents: 0,
        marginPct: 0,
      };
      existing.qtySold += qty;
      existing.revenueCents += lineRev;
      existing.recipeCostCents += lineCost;
      productMap.set(item.key, existing);
    }

    recipeCostCents +=
      sale.recipeCostCents !== undefined ? Math.max(0, Number(sale.recipeCostCents) || 0) : computedSaleCost;
  }

  const byProduct = Array.from(productMap.values())
    .map((row) => {
      const { marginCents, marginPct } = computeMarginMetrics(row.revenueCents, row.recipeCostCents);
      return { ...row, marginCents, marginPct };
    })
    .sort((a, b) => b.revenueCents - a.revenueCents);

  const { marginCents: grossMarginCents, marginPct: grossMarginPct } = computeMarginMetrics(
    grossRevenueCents,
    recipeCostCents
  );

  return {
    summary: {
      ordersCount: sales.length,
      grossRevenueCents,
      discountsCents,
      tipsCents,
      recipeCostCents,
      grossMarginCents,
      grossMarginPct,
    },
    byProduct,
  };
}
