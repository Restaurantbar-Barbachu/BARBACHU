import type { Order, OrderItem, ServiceType } from '../types';

export function computeOrderItemLineTotal(item: OrderItem): number {
  const mods = (item.modifiers || item.modificadores || []).reduce(
    (sum, m) => sum + (Number(m.priceCents) || 0),
    0
  );
  return (Math.max(0, Number(item.priceCents) || 0) + mods) * Math.max(0, Number(item.qty) || 0);
}

export function computeOrderSubtotalCents(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + computeOrderItemLineTotal(item), 0);
}

export function buildOrderItemSignature(item: OrderItem): string {
  const mods = (item.modifiers || item.modificadores || [])
    .map((m) => `${m.name}:${m.priceCents}`)
    .sort()
    .join('|');
  return `${item.key}::${item.priceCents}::${(item.note || '').trim().toLowerCase()}::${item.station || 'cocina'}::${mods}`;
}

export function mergeOrderItems(baseItems: OrderItem[], incomingItems: OrderItem[]): OrderItem[] {
  const result: OrderItem[] = baseItems.map((it) => ({ ...it }));
  const idxBySig = new Map<string, number>();

  result.forEach((it, idx) => {
    const sig = buildOrderItemSignature(it);
    if (!idxBySig.has(sig)) idxBySig.set(sig, idx);
  });

  for (const incoming of incomingItems) {
    const qty = Math.max(0, Math.round(Number(incoming.qty) || 0));
    if (qty <= 0) continue;
    const sig = buildOrderItemSignature(incoming);
    const existingIdx = idxBySig.get(sig);
    if (existingIdx !== undefined) {
      result[existingIdx] = {
        ...result[existingIdx],
        qty: result[existingIdx].qty + qty,
      };
    } else {
      result.push({
        ...incoming,
        qty,
        lineId:
          incoming.lineId ||
          `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      });
      idxBySig.set(sig, result.length - 1);
    }
  }

  return result;
}

export interface SplitOrderResult {
  remainingOrder: Order;
  newOrder: Order;
}

/**
 * Splits selected item quantities from an open order into a brand-new order.
 * Supports splitting full lines OR partial quantities (e.g. 1 of 3 wings).
 * Proportional discount is allocated safely so total(A) + total(B) matches original.
 */
export function splitOrderByItemQuantities(params: {
  sourceOrder: Order;
  selectedQtyByIndex: Record<number, number>;
  newOrderId: string;
  newOrderNumber: number;
  targetLocation?: string;
  targetService?: ServiceType;
  nowIso?: string;
}): SplitOrderResult {
  const {
    sourceOrder,
    selectedQtyByIndex,
    newOrderId,
    newOrderNumber,
    targetLocation,
    targetService,
    nowIso = new Date().toISOString(),
  } = params;

  const remainingItems: OrderItem[] = [];
  const movedItems: OrderItem[] = [];

  sourceOrder.items.forEach((item, idx) => {
    const maxQty = Math.max(0, Math.round(Number(item.qty) || 0));
    const reqQty = Math.max(0, Math.min(maxQty, Math.round(Number(selectedQtyByIndex[idx]) || 0)));

    if (reqQty > 0) {
      movedItems.push({
        ...item,
        qty: reqQty,
        lineId: `line-${newOrderNumber}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      });
    }
    const leftQty = maxQty - reqQty;
    if (leftQty > 0) {
      remainingItems.push({
        ...item,
        qty: leftQty,
      });
    }
  });

  if (movedItems.length === 0) {
    throw new Error('Selecciona al menos 1 producto para separar en la nueva cuenta.');
  }
  if (remainingItems.length === 0) {
    throw new Error('Debes dejar al menos 1 producto en la cuenta original.');
  }

  const origSubtotal = computeOrderSubtotalCents(sourceOrder.items);
  const remSubtotal = computeOrderSubtotalCents(remainingItems);
  const newSubtotal = computeOrderSubtotalCents(movedItems);
  const origDiscount = Math.max(0, Math.round(Number(sourceOrder.discountCents) || 0));

  const newDiscount =
    origSubtotal > 0 && origDiscount > 0
      ? Math.min(newSubtotal, Math.round((origDiscount * newSubtotal) / origSubtotal))
      : 0;
  const remDiscount = Math.min(remSubtotal, Math.max(0, origDiscount - newDiscount));

  const remainingOrder: Order = {
    ...sourceOrder,
    items: remainingItems,
    discountCents: remDiscount,
    totalCents: Math.max(0, remSubtotal - remDiscount),
    updatedAt: nowIso,
  };

  const nextLoc = (targetLocation || sourceOrder.location).trim() || sourceOrder.location;
  const nextService = targetService || sourceOrder.service;

  const newOrder: Order = {
    ...sourceOrder,
    id: newOrderId,
    number: newOrderNumber,
    service: nextService,
    location: nextLoc,
    table: nextLoc,
    items: movedItems,
    discountCents: newDiscount,
    totalCents: Math.max(0, newSubtotal - newDiscount),
    note: sourceOrder.note
      ? `${sourceOrder.note} · Separada de #${sourceOrder.number}`
      : `Separada de cuenta #${sourceOrder.number}`,
    paid: false,
    status: sourceOrder.status === 'closed' ? 'sent' : sourceOrder.status,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { remainingOrder, newOrder };
}

export function transferOrderLocation(
  order: Order,
  targetService: ServiceType,
  targetLocation: string,
  nowIso = new Date().toISOString()
): Order {
  const cleanLoc = targetLocation.trim();
  if (!cleanLoc) {
    throw new Error('Selecciona una mesa o ubicación destino válida.');
  }
  return {
    ...order,
    service: targetService,
    location: cleanLoc,
    table: cleanLoc,
    updatedAt: nowIso,
  };
}

export function mergeOrdersIntoTarget(
  targetOrder: Order,
  sourceOrder: Order,
  nowIso = new Date().toISOString()
): Order {
  if (targetOrder.id === sourceOrder.id) {
    throw new Error('No puedes unir una cuenta consigo misma.');
  }
  const mergedItems = mergeOrderItems(targetOrder.items, sourceOrder.items);
  const subtotalCents = computeOrderSubtotalCents(mergedItems);
  const discountCents = Math.min(
    subtotalCents,
    Math.max(0, Math.round(Number(targetOrder.discountCents) || 0)) +
      Math.max(0, Math.round(Number(sourceOrder.discountCents) || 0))
  );

  const noteParts = [targetOrder.note, sourceOrder.note].map((s) => (s || '').trim()).filter(Boolean);
  const mergeTag = `Unida con #${sourceOrder.number} (${sourceOrder.location})`;
  const mergedNote = [...noteParts, mergeTag].join(' · ').slice(0, 300);

  return {
    ...targetOrder,
    items: mergedItems,
    discountCents,
    totalCents: Math.max(0, subtotalCents - discountCents),
    priority:
      targetOrder.priority === 'alta' || sourceOrder.priority === 'alta' ? 'alta' : 'normal',
    note: mergedNote,
    updatedAt: nowIso,
  };
}
