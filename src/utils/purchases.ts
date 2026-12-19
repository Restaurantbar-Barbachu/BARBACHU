import type {
  InventoryItem,
  InventoryMovement,
  PurchaseOrder,
  PurchaseOrderItem,
  Supplier,
} from '../types';

export function computePurchaseOrderTotalCents(items: PurchaseOrderItem[]): number {
  return items.reduce((sum, item) => {
    const qty = Math.max(0, Number(item.qty) || 0);
    const unitCostCents = Math.max(0, Math.round(Number(item.unitCostCents) || 0));
    return sum + Math.round(qty * unitCostCents);
  }, 0);
}

/**
 * Computes the next sequential OC-XXXX folio based on existing orders so deletions
 * or filtering never cause duplicate folio numbers.
 */
export function computeNextPurchaseOrderFolio(orders: PurchaseOrder[]): string {
  let maxNum = 0;
  for (const po of orders) {
    const match = /^OC-(\d+)$/i.exec((po.folio || '').trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `OC-${String(maxNum + 1).padStart(4, '0')}`;
}

/**
 * Builds a clean WhatsApp pre-filled message URL for sending a purchase order
 * directly to a supplier phone number.
 */
export function buildSupplierWhatsAppUrl(
  supplier: Pick<Supplier, 'name' | 'phone'> | undefined,
  order: PurchaseOrder,
  restaurantName = 'Barbachu'
): string | null {
  const digits = (supplier?.phone || '').replace(/\D+/g, '');
  if (digits.length < 8) return null;
  const fullPhone = digits.length === 10 ? `52${digits}` : digits;

  const lines = order.items.map(
    (it) => `• ${it.qty} ${it.unidad} — ${it.descripcion} ($${(it.unitCostCents / 100).toFixed(2)} c/u)`
  );
  const totalPesos = (computePurchaseOrderTotalCents(order.items) / 100).toFixed(2);
  const message = [
    `Hola${supplier?.name ? ` ${supplier.name}` : ''}, te compartimos la orden de compra *${order.folio}* de *${restaurantName}*:`,
    '',
    ...lines,
    '',
    `Total estimado: $${totalPesos} MXN`,
    ...(order.notes ? [`Notas: ${order.notes}`] : []),
    '',
    '¿Nos confirmas disponibilidad y horario de entrega? Gracias.',
  ].join('\n');

  return `https://wa.me/${fullPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Generates suggested purchase order items for all inventory items currently at or below minStock.
 * Uses maxStock as target when configured; otherwise replenishes to 2x minStock (minimum 1).
 */
export function buildSuggestedRestockItems(
  inventory: Record<number, InventoryItem>
): PurchaseOrderItem[] {
  const items: PurchaseOrderItem[] = [];
  for (const inv of Object.values(inventory || {})) {
    const stock = Math.max(0, Number(inv.stock) || 0);
    const minStock = Math.max(0, Number(inv.minStock) || 0);
    if (minStock <= 0 && stock > 0) continue;
    if (stock > minStock) continue;

    const target =
      inv.maxStock && inv.maxStock > minStock ? inv.maxStock : Math.max(minStock * 2, stock + 1);
    const suggestedQty = Math.max(1, Math.ceil((target - stock) * 100) / 100);

    items.push({
      inventoryClave: inv.clave,
      descripcion: inv.descripcion,
      unidad: inv.unidad,
      qty: suggestedQty,
      unitCostCents: Math.max(0, Math.round((Number(inv.costo) || 0) * 100)),
    });
  }
  return items.sort((a, b) => a.descripcion.localeCompare(b.descripcion, 'es'));
}

export interface PurchaseOrderReceiptLinePreview {
  inventoryClave: number;
  descripcion: string;
  unidad: string;
  prevStock: number;
  receivedQty: number;
  nextStock: number;
  prevCost: number;
  incomingUnitCost: number;
  nextWeightedCost: number;
}

export function previewPurchaseOrderReceipt(
  items: PurchaseOrderItem[],
  inventory: Record<number, InventoryItem>
): PurchaseOrderReceiptLinePreview[] {
  return items.map((line) => {
    const qty = Math.max(0, Number(line.qty) || 0);
    const incomingUnitCost = Math.max(0, (Number(line.unitCostCents) || 0) / 100);
    const existing = inventory[line.inventoryClave];
    const prevStock = existing ? Math.max(0, Number(existing.stock) || 0) : 0;
    const prevCost = existing ? Math.max(0, Number(existing.costo) || 0) : 0;
    const nextStock = Math.round((prevStock + qty) * 1000) / 1000;
    const weightedCost =
      qty <= 0
        ? prevCost
        : nextStock > 0
          ? prevStock > 0
            ? (prevStock * prevCost + qty * incomingUnitCost) / nextStock
            : incomingUnitCost
          : incomingUnitCost;

    return {
      inventoryClave: line.inventoryClave,
      descripcion: line.descripcion,
      unidad: line.unidad || existing?.unidad || 'pza',
      prevStock,
      receivedQty: qty,
      nextStock,
      prevCost: Math.round(prevCost * 100) / 100,
      incomingUnitCost: Math.round(incomingUnitCost * 100) / 100,
      nextWeightedCost: Math.round(weightedCost * 100) / 100,
    };
  });
}

export interface ReceivePurchaseOrderResult {
  nextInventory: Record<number, InventoryItem>;
  movements: InventoryMovement[];
  receivedOrder: PurchaseOrder;
}

/**
 * Receives a purchase order: adds stock, logs 'entrada' movements, and updates unit cost
 * using weighted average cost (or new cost when previous stock is 0).
 * Supports optional adjusted received items (actual delivered qty / invoice cost).
 */
export function applyPurchaseOrderReceipt(params: {
  order: PurchaseOrder;
  inventory: Record<number, InventoryItem>;
  receivedBy: string;
  receivedItemsOverride?: PurchaseOrderItem[];
  nowIso?: string;
}): ReceivePurchaseOrderResult {
  const {
    order,
    inventory,
    receivedBy,
    receivedItemsOverride,
    nowIso = new Date().toISOString(),
  } = params;

  if (order.status === 'recibida') {
    throw new Error('Esta orden de compra ya fue recibida.');
  }
  if (order.status === 'cancelada') {
    throw new Error('No puedes recibir una orden de compra cancelada.');
  }

  const effectiveItems = (receivedItemsOverride || order.items || []).filter(
    (line) => Math.max(0, Number(line.qty) || 0) > 0
  );
  if (effectiveItems.length === 0) {
    throw new Error('Indica al menos una cantidad mayor a cero para recibir la orden.');
  }

  const nextInventory: Record<number, InventoryItem> = { ...inventory };
  const movements: InventoryMovement[] = [];
  const previews = previewPurchaseOrderReceipt(effectiveItems, inventory);

  effectiveItems.forEach((line, idx) => {
    const qty = Math.max(0, Number(line.qty) || 0);
    if (qty <= 0) return;
    const preview = previews[idx];
    const existing = nextInventory[line.inventoryClave];

    if (existing) {
      nextInventory[line.inventoryClave] = {
        ...existing,
        stock: preview.nextStock,
        costo: preview.nextWeightedCost,
      };
    } else {
      nextInventory[line.inventoryClave] = {
        clave: line.inventoryClave,
        descripcion: line.descripcion,
        unidad: line.unidad || 'pza',
        categoria: 'GENERAL',
        costo: preview.incomingUnitCost,
        stock: preview.nextStock,
        minStock: 0,
      };
    }

    movements.push({
      id: `mov-po-${order.id}-${idx}-${Date.now().toString(36)}`,
      at: nowIso,
      clave: line.inventoryClave,
      descripcion: line.descripcion,
      type: 'entrada',
      qty,
      costUnit: preview.incomingUnitCost,
      reason: `Compra ${order.folio} · ${order.supplierName}`,
      user: receivedBy,
    });
  });

  const receivedOrder: PurchaseOrder = {
    ...order,
    items: effectiveItems.map((it) => ({
      ...it,
      qty: Math.max(0, Number(it.qty) || 0),
      unitCostCents: Math.max(0, Math.round(Number(it.unitCostCents) || 0)),
    })),
    status: 'recibida',
    totalCents: computePurchaseOrderTotalCents(effectiveItems),
    receivedAt: nowIso,
    receivedBy,
  };

  return { nextInventory, movements, receivedOrder };
}
