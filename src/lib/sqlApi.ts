import { auth } from './firebase';
import type {
  CashShift,
  InventoryItem,
  InventoryMovement,
  ProductRecipe,
  PurchaseOrder,
  Sale,
  Supplier,
} from '../types';

async function sqlFetch<T>(path: string, init: RequestInit = {}): Promise<T | null> {
  try {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) return null;
    const token = await user.getIdToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(path, { ...init, headers });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function sqlSyncRecipe(recipe: ProductRecipe, salePriceCents: number): Promise<boolean> {
  const res = await sqlFetch('/api/sql/recipes', {
    method: 'POST',
    body: JSON.stringify({
      productKey: recipe.productKey,
      productName: recipe.productName,
      salePriceCents,
      yieldQty: recipe.yieldQty ?? 1,
      ingredients: recipe.ingredients.map((ing) => ({
        inventoryClave: ing.inventoryClave,
        inventoryName: ing.inventoryName,
        qty: ing.qty,
        unidad: ing.unidad,
        unitCostCents: ing.unitCostCents,
      })),
    }),
  });
  return Boolean(res);
}

export async function sqlDeleteRecipe(productKey: string): Promise<boolean> {
  const res = await sqlFetch(`/api/sql/recipes/${encodeURIComponent(productKey)}`, {
    method: 'DELETE',
  });
  return Boolean(res);
}

export async function sqlSyncInventory(items: InventoryItem[]): Promise<boolean> {
  if (items.length === 0) return false;
  const res = await sqlFetch('/api/sql/sync-inventory', {
    method: 'POST',
    body: JSON.stringify({
      items: items.map((item) => ({
        clave: item.clave,
        descripcion: item.descripcion,
        unidad: item.unidad,
        categoria: item.categoria,
        costoCents: Math.round((Number(item.costo) || 0) * 100),
        stock: Number(item.stock) || 0,
        minStock: Number(item.minStock) || 0,
        maxStock: item.maxStock ?? null,
      })),
    }),
  });
  return Boolean(res);
}

export async function sqlSyncShift(shift: CashShift): Promise<boolean> {
  const res = await sqlFetch('/api/sql/sync-shift', {
    method: 'POST',
    body: JSON.stringify({
      externalId: shift.id,
      isOpen: shift.isOpen,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt ?? null,
      initialCashCents: shift.initialCashCents,
      expectedCashCents: shift.expectedCashCents,
      actualCashCents: shift.actualCashCents ?? null,
      differenceCents: shift.differenceCents ?? null,
      cashSalesCents: shift.cashSalesCents,
      cardSalesCents: shift.cardSalesCents,
      transferSalesCents: shift.transferSalesCents,
      totalSalesCents: shift.totalSalesCents,
      tipsCashCents: shift.tipsCashCents ?? 0,
      tipsCardCents: shift.tipsCardCents ?? 0,
      tipsTransferCents: shift.tipsTransferCents ?? 0,
      totalTipsCents: shift.totalTipsCents ?? 0,
      retirosCents: shift.retirosCents ?? 0,
      depositosCents: shift.depositosCents ?? 0,
      closedByUser: shift.closedByUser ?? null,
    }),
  });
  return Boolean(res);
}

export async function sqlSyncSale(
  sale: Sale,
  movements: InventoryMovement[] = []
): Promise<boolean> {
  const res = await sqlFetch('/api/sql/sync-sale', {
    method: 'POST',
    body: JSON.stringify({
      externalId: sale.id,
      receipt: sale.receipt,
      orderExternalId: sale.orderId ?? null,
      service: sale.service,
      location: sale.location,
      waiter: sale.waiter,
      paymentMethod: sale.paymentMethod,
      subtotalCents: sale.subtotalCents,
      discountCents: sale.discountCents,
      totalCents: sale.totalCents,
      tipCents: sale.tipCents ?? 0,
      tipMethod: sale.tipMethod ?? null,
      amountCashCents: sale.amountCash ?? null,
      amountCardCents: sale.amountCard ?? null,
      changeGivenCents: sale.changeGiven ?? null,
      recipeCostCents: sale.recipeCostCents ?? 0,
      paidAt: sale.paidAt,
      items: sale.items.map((item) => {
        const modTotal = (item.modifiers || item.modificadores || []).reduce(
          (sum, m) => sum + (Number(m.priceCents) || 0),
          0
        );
        const unitPriceCents = (Number(item.priceCents) || 0) + modTotal;
        const qty = Math.max(1, Number(item.qty) || 1);
        return {
          productKey: item.key,
          productName: item.name,
          station: item.station || 'cocina',
          qty,
          unitPriceCents,
          lineTotalCents: unitPriceCents * qty,
          recipeCostCents: item.recipeCostCents ?? 0,
        };
      }),
      movements: movements.map((mov) => ({
        externalId: mov.id,
        clave: mov.clave,
        descripcion: mov.descripcion,
        type: mov.type,
        qty: mov.qty,
        costUnitCents: Math.round((Number(mov.costUnit) || 0) * 100),
        reason: mov.reason,
        performedBy: mov.user,
        createdAt: mov.at,
      })),
    }),
  });
  return Boolean(res);
}

export interface SqlProfitabilityReport {
  periodDays: number;
  summary: {
    ordersCount: number;
    grossRevenueCents: number;
    discountsCents: number;
    tipsCents: number;
    recipeCostCents: number;
    grossMarginCents: number;
    grossMarginPct: number;
  };
  byWaiter: Array<{
    waiter: string;
    ordersCount: number;
    revenueCents: number;
    tipsCents: number;
    tipsCashCents: number;
    tipsCardCents: number;
    tipsTransferCents: number;
  }>;
  byProduct: Array<{
    productKey: string;
    productName: string;
    station: string;
    qtySold: number;
    revenueCents: number;
    recipeCostCents: number;
    marginCents: number;
    marginPct: number;
  }>;
}

export async function sqlFetchProfitability(days = 30): Promise<SqlProfitabilityReport | null> {
  return sqlFetch<SqlProfitabilityReport>(`/api/sql/reports/profitability?days=${days}`);
}

export async function sqlFetchSuppliers(): Promise<Supplier[] | null> {
  const res = await sqlFetch<{ suppliers: Supplier[] }>('/api/sql/suppliers');
  return res ? res.suppliers : null;
}

export async function sqlSyncSupplier(supplier: Supplier): Promise<boolean> {
  const res = await sqlFetch('/api/sql/suppliers', {
    method: 'POST',
    body: JSON.stringify(supplier),
  });
  return Boolean(res);
}

export async function sqlDeleteSupplier(id: string): Promise<boolean> {
  const res = await sqlFetch(`/api/sql/suppliers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return Boolean(res);
}

export async function sqlFetchPurchaseOrders(): Promise<PurchaseOrder[] | null> {
  const res = await sqlFetch<{ purchaseOrders: PurchaseOrder[] }>('/api/sql/purchase-orders');
  return res ? res.purchaseOrders : null;
}

export async function sqlSyncPurchaseOrder(po: PurchaseOrder): Promise<boolean> {
  const res = await sqlFetch('/api/sql/purchase-orders', {
    method: 'POST',
    body: JSON.stringify(po),
  });
  return Boolean(res);
}
