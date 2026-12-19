import {
  DeviceStation,
  FullPosState,
  ItemStatus,
  Order,
  OrderItem,
  OrderStatus,
  PaymentMethod,
  Priority,
  Sale,
  ServiceType,
  StationType,
  TipMethod,
  UserRole,
} from './types';
import { applyRecipeDeductionsForSale } from './utils/recipes';
import { resolveDefaultTipMethod } from './utils/tips';

const RECEIPT_LINE_SEPARATOR = '------------------------------------------';
const DEFAULT_RESTAURANT_NAME = 'Barbachu';
const DEFAULT_RESTAURANT_ADDRESS = 'Poza Rica #4984';

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function serviceName(service: ServiceType): string {
  const map: Record<ServiceType, string> = {
    mesa: 'Mesa',
    barra_exterior: 'Barra exterior',
    barra_interior: 'Barra interior',
    para_llevar: 'Para llevar',
    domicilio: 'A domicilio',
  };
  return map[service] || service;
}

export function locationLabel(service: ServiceType, location: string): string {
  if (service === 'para_llevar') return 'Pedido para llevar';
  if (service === 'domicilio') return 'Pedido a domicilio';
  return `${serviceName(service)} ${location}`;
}

export function locationOptions(service: ServiceType): { value: string; label: string }[] {
  if (service === 'mesa') {
    return Array.from({ length: 8 }, (_, i) => ({
      value: String(i + 1),
      label: `Mesa ${i + 1}`,
    }));
  }
  if (service === 'barra_exterior') {
    return Array.from({ length: 6 }, (_, i) => ({
      value: String(i + 1),
      label: `Banco exterior ${i + 1}`,
    }));
  }
  if (service === 'barra_interior') {
    return Array.from({ length: 3 }, (_, i) => ({
      value: String(i + 1),
      label: `Banco interior ${i + 1}`,
    }));
  }
  return [
    {
      value: '0',
      label: service === 'para_llevar' ? 'Mostrador / Para llevar' : 'Entrega a domicilio',
    },
  ];
}

export function modifiersTotalCents(item: OrderItem): number {
  const list = item.modifiers || item.modificadores || [];
  return list.reduce((sum, m) => sum + Math.max(0, Math.round(Number(m.priceCents) || 0)), 0);
}

export function unitTotalCents(item: OrderItem): number {
  return item.priceCents + modifiersTotalCents(item);
}

export function lineTotalCents(item: OrderItem): number {
  return unitTotalCents(item) * item.qty;
}

export function subtotalCents(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + lineTotalCents(item), 0);
}

export function totalCents(items: OrderItem[], discountCents: number = 0): number {
  return Math.max(0, subtotalCents(items) - discountCents);
}

const BARRA_CATEGORIES = new Set([
  'CERVEZA',
  'MICHELADA',
  'BEBIDAS C/ALCOHOL',
  'BEBIDAS S/ALCOHOL',
  'DESTILADOS',
  'CUBETAS',
  'COCTELES',
  'BEBIDAS',
]);

export function classifyProductStation(category: string): StationType {
  return BARRA_CATEGORIES.has((category || '').toUpperCase().trim()) ? 'barra' : 'cocina';
}

const ITEM_NEXT: Record<ItemStatus, ItemStatus[]> = {
  pending: ['preparing'],
  preparing: ['ready'],
  ready: ['served'],
  served: [],
};

export function canTransitionItemStatus(from: ItemStatus, to: ItemStatus): boolean {
  return ITEM_NEXT[from]?.includes(to) ?? false;
}

export function nextItemStatus(from: ItemStatus): ItemStatus | null {
  return ITEM_NEXT[from]?.[0] ?? null;
}

export function canActOnItem(
  userRole: UserRole,
  station: StationType,
  to: ItemStatus,
  deviceStation: DeviceStation = 'todos'
): boolean {
  if (userRole === 'admin') return true;
  if (to === 'served') {
    return userRole === 'mesero' || userRole === 'caja';
  }
  if (userRole === 'cocina') {
    if (deviceStation === 'cocina' || deviceStation === 'barra') {
      return deviceStation === station;
    }
    return true;
  }
  return userRole === 'caja';
}

/**
 * Computes order status in a single pass over items, avoiding multiple array allocations.
 */
export function computeOrderStatusFromItems(items: OrderItem[], fallback: OrderStatus = 'sent'): OrderStatus {
  if (fallback === 'closed') return 'closed';
  if (!items || items.length === 0) return fallback;

  let allServed = true;
  let allReadyOrServed = true;
  let anyActive = false;

  for (const item of items) {
    const status = item.itemStatus || 'pending';
    if (status !== 'served') allServed = false;
    if (status !== 'ready' && status !== 'served') allReadyOrServed = false;
    if (status === 'preparing' || status === 'ready' || status === 'served') anyActive = true;
  }

  if (allServed) return 'served';
  if (allReadyOrServed) return 'ready';
  if (anyActive) return 'preparing';
  return 'sent';
}

export function hasUnservedItems(order: Order): boolean {
  return order.items.some((i) => (i.itemStatus || 'pending') !== 'served');
}

export function addAudit(
  state: FullPosState,
  action: string,
  detail: string,
  reason?: string
): FullPosState {
  return {
    ...state,
    audit: [
      ...state.audit,
      {
        id: uid(),
        at: new Date().toISOString(),
        user: state.activeUser.name,
        action,
        detail,
        reason,
      },
    ],
  };
}

export function createOrUpdateOrder(
  state: FullPosState,
  params: {
    orderId?: string | null;
    service: ServiceType;
    location: string;
    waiter: string;
    note: string;
    items: OrderItem[];
    customer?: { name: string; phone: string; address: string; reference: string };
    priority?: Priority;
  }
): { nextState: FullPosState; orderId: string } {
  const now = new Date().toISOString();
  const sub = subtotalCents(params.items);

  let updatedOrders = [...state.orders];
  let targetOrderId = params.orderId;

  if (targetOrderId) {
    const existingIndex = updatedOrders.findIndex((o) => o.id === targetOrderId && o.status !== 'closed');
    if (existingIndex >= 0) {
      const existing = updatedOrders[existingIndex];
      const nextTotal = Math.max(0, sub - (existing.discountCents || 0));
      const updatedOrder: Order = {
        ...existing,
        service: params.service,
        location: params.location,
        table: params.location,
        waiter: params.waiter || existing.waiter,
        note: params.note,
        items: params.items.map((i) => ({
          ...i,
          station: i.station || 'cocina',
          itemStatus: i.itemStatus || 'pending',
        })),
        customer: params.customer || existing.customer,
        totalCents: nextTotal,
        priority: params.priority || existing.priority,
        updatedAt: now,
      };
      updatedOrders[existingIndex] = updatedOrder;

      let nextState: FullPosState = {
        ...state,
        orders: updatedOrders,
      };
      nextState = addAudit(
        nextState,
        'Comanda actualizada',
        `Cuenta #${existing.number} en ${locationLabel(params.service, params.location)} · Total: $${(nextTotal / 100).toFixed(2)}`
      );
      return { nextState, orderId: targetOrderId };
    }
  }

  // Create new order
  const orderNumber = state.nextOrderNumber;
  const newId = uid();
  const normalizedItems = params.items.map((i) => ({
    ...i,
    station: i.station || 'cocina',
    itemStatus: i.itemStatus || 'pending',
  }));
  const newOrder: Order = {
    id: newId,
    number: orderNumber,
    service: params.service,
    location: params.location,
    table: params.location,
    waiter: params.waiter || state.activeUser.name,
    note: params.note,
    customer: params.customer,
    items: normalizedItems,
    totalCents: sub,
    discountCents: 0,
    priority: params.priority || 'normal',
    status: 'sent',
    paid: false,
    createdAt: now,
    updatedAt: now,
  };

  let nextState: FullPosState = {
    ...state,
    orders: [...state.orders, newOrder],
    nextOrderNumber: orderNumber + 1,
  };
  nextState = addAudit(
    nextState,
    'Comanda creada',
    `Cuenta #${orderNumber} en ${locationLabel(params.service, params.location)} · Total: $${(sub / 100).toFixed(2)}`
  );

  return { nextState, orderId: newId };
}

export function closeAndPayOrder(
  state: FullPosState,
  params: {
    orderId: string;
    paymentMethod: PaymentMethod;
    amountCash?: number;
    amountCard?: number;
    tipCents?: number;
    tipMethod?: TipMethod;
  }
): FullPosState {
  const order = state.orders.find((o) => o.id === params.orderId && !o.paid);
  if (!order) throw new Error('No se encontró la comanda pendiente para cobrar.');

  const now = new Date().toISOString();
  const nextReceiptNum = state.nextReceiptNumber || state.sales.length + 1;
  const receiptFolio = `BC-${String(nextReceiptNum).padStart(5, '0')}`;
  const tipCents = Math.max(0, Math.round(Number(params.tipCents) || 0));
  const tipMethod: TipMethod | undefined =
    tipCents > 0 ? params.tipMethod || resolveDefaultTipMethod(params.paymentMethod) : undefined;

  const recipeRes = applyRecipeDeductionsForSale({
    items: order.items,
    recipes: state.recipes || [],
    inventory: state.inventory || {},
    receipt: receiptFolio,
    user: state.activeUser?.name || 'Caja',
    nowIso: now,
    createId: uid,
  });

  const sale: Sale = {
    id: uid(),
    receipt: receiptFolio,
    orderId: order.id,
    service: order.service,
    location: order.location,
    table: order.location,
    waiter: order.waiter,
    items: order.items.map((i) => ({
      ...i,
      recipeCostCents: recipeRes.itemRecipeCosts[i.lineId || i.key] ?? i.recipeCostCents,
    })),
    subtotalCents: subtotalCents(order.items),
    discountCents: order.discountCents || 0,
    totalCents: order.totalCents,
    paymentMethod: params.paymentMethod,
    paidAt: now,
    amountCash: params.amountCash,
    amountCard: params.amountCard,
    tipCents: tipCents > 0 ? tipCents : 0,
    tipMethod,
    recipeCostCents: recipeRes.totalRecipeCostCents,
  };

  // Update orders: mark as closed and paid
  const updatedOrders = state.orders.map((o) =>
    o.id === order.id ? { ...o, status: 'closed' as OrderStatus, paid: true, updatedAt: now } : o
  );

  // Update shift figures (sales + tips)
  const shift = { ...state.shift };
  if (params.paymentMethod === 'efectivo') {
    shift.cashSalesCents += order.totalCents;
    shift.expectedCashCents += order.totalCents;
  } else if (params.paymentMethod === 'tarjeta') {
    shift.cardSalesCents += order.totalCents;
  } else if (params.paymentMethod === 'transferencia') {
    shift.transferSalesCents += order.totalCents;
  } else if (params.paymentMethod === 'mixto') {
    const rawCash = params.amountCash ?? 0;
    const cashPart = Math.min(order.totalCents, Math.max(0, Math.round(rawCash)));
    const rawCard = params.amountCard;
    const cardPart =
      rawCard !== undefined && Number.isFinite(rawCard)
        ? Math.max(0, Math.round(rawCard))
        : Math.max(0, order.totalCents - cashPart);
    shift.cashSalesCents += cashPart;
    shift.expectedCashCents += cashPart;
    shift.cardSalesCents += cardPart;
  }
  shift.totalSalesCents += order.totalCents;

  if (tipCents > 0 && tipMethod) {
    shift.tipsCashCents = (shift.tipsCashCents || 0) + (tipMethod === 'efectivo' ? tipCents : 0);
    shift.tipsCardCents = (shift.tipsCardCents || 0) + (tipMethod === 'tarjeta' ? tipCents : 0);
    shift.tipsTransferCents =
      (shift.tipsTransferCents || 0) + (tipMethod === 'transferencia' ? tipCents : 0);
    shift.totalTipsCents = (shift.totalTipsCents || 0) + tipCents;
    if (tipMethod === 'efectivo') {
      shift.expectedCashCents += tipCents;
    }
  }

  let nextState: FullPosState = {
    ...state,
    orders: updatedOrders,
    sales: [...state.sales, sale],
    inventory: recipeRes.movements.length > 0 ? recipeRes.nextInventory : state.inventory,
    inventoryMovements:
      recipeRes.movements.length > 0
        ? [...recipeRes.movements, ...(state.inventoryMovements || [])]
        : state.inventoryMovements,
    shift,
    nextReceiptNumber: nextReceiptNum + 1,
  };

  const tipNote = tipCents > 0 ? ` · Propina: $${(tipCents / 100).toFixed(2)}` : '';
  nextState = addAudit(
    nextState,
    'Cobro registrado',
    `Folio ${receiptFolio} · Cuenta #${order.number} (${locationLabel(order.service, order.location)}) · $${(order.totalCents / 100).toFixed(2)}${tipNote} [${params.paymentMethod.toUpperCase()}]`
  );

  return nextState;
}

function getNormalizedModifierSignature(item: OrderItem): string {
  const mods = item.modifiers || item.modificadores || [];
  if (mods.length === 0) return '';
  return mods
    .map((m) => `${String(m.name || '').trim().toLowerCase()}:${Math.max(0, Math.round(Number(m.priceCents) || 0))}`)
    .sort()
    .join('|');
}

export function splitOrderItemByTarget(
  original: Order,
  targetKeyOrLineId: string,
  splitOrderNumber: number,
  newOrderId: string = uid(),
  nowIso: string = new Date().toISOString()
): { updatedOriginal: Order; splitOrder: Order; movedItem: OrderItem } | null {
  const cleanTarget = targetKeyOrLineId.trim();
  if (!cleanTarget || original.items.length < 2) return null;

  let matchIdx = original.items.findIndex((i) => i.lineId && i.lineId === cleanTarget);
  if (matchIdx < 0) {
    matchIdx = original.items.findIndex((i) => i.key === cleanTarget);
  }
  if (matchIdx < 0) return null;

  const matchedItem = original.items[matchIdx];
  const remainingItems = original.items.filter((_, idx) => idx !== matchIdx);
  const remainingSub = subtotalCents(remainingItems);
  const clampedDiscount = Math.min(Math.max(0, original.discountCents || 0), remainingSub);

  const movedItem: OrderItem = {
    ...matchedItem,
    lineId: matchedItem.lineId || uid(),
  };

  const splitOrder: Order = {
    ...original,
    id: newOrderId,
    number: splitOrderNumber,
    items: [movedItem],
    totalCents: lineTotalCents(movedItem),
    discountCents: 0,
    note: `Dividida de cuenta #${original.number}`,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const updatedOriginal: Order = {
    ...original,
    items: remainingItems,
    discountCents: clampedDiscount,
    totalCents: Math.max(0, remainingSub - clampedDiscount),
    updatedAt: nowIso,
  };

  return { updatedOriginal, splitOrder, movedItem };
}

export function mergeOrdersIntoTarget(
  targetOrder: Order,
  sourceOrder: Order,
  nowIso: string = new Date().toISOString()
): Order {
  const mergedMap = new Map<string, OrderItem>();
  for (const it of [...targetOrder.items, ...sourceOrder.items]) {
    const modSig = getNormalizedModifierSignature(it);
    const mergeKey = `${it.key}::${(it.note || '').trim()}::${it.itemStatus || 'pending'}::${modSig}`;
    const existing = mergedMap.get(mergeKey);
    if (existing) {
      mergedMap.set(mergeKey, {
        ...existing,
        qty: existing.qty + it.qty,
      });
    } else {
      mergedMap.set(mergeKey, {
        ...it,
        lineId: it.lineId || uid(),
      });
    }
  }

  const mergedItems = Array.from(mergedMap.values());
  const mergedSub = subtotalCents(mergedItems);
  const rawDiscount = Math.max(0, targetOrder.discountCents || 0) + Math.max(0, sourceOrder.discountCents || 0);
  const mergedDiscount = Math.min(mergedSub, rawDiscount);
  const mergedTotal = Math.max(0, mergedSub - mergedDiscount);
  const mergedNote = [targetOrder.note, sourceOrder.note, `Unida con Cuenta #${sourceOrder.number}`]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 300);

  return {
    ...targetOrder,
    items: mergedItems,
    discountCents: mergedDiscount,
    totalCents: mergedTotal,
    note: mergedNote,
    updatedAt: nowIso,
  };
}

interface ReceiptConfig {
  name?: string;
  address?: string;
  phone?: string;
  receiptFooter?: string;
  suggestedTipPct?: number;
}

function buildReceiptHeader(
  title: string,
  metaLines: string[],
  config: ReceiptConfig = {}
): string[] {
  const restName = (config.name || DEFAULT_RESTAURANT_NAME).toUpperCase();
  const lines: string[] = [`       ${restName} · ${title}        `];
  if (config.address?.trim()) {
    lines.push(`      ${config.address.trim()}      `);
  }
  if (config.phone?.trim()) {
    lines.push(`            Tel: ${config.phone.trim()}            `);
  }
  lines.push(
    RECEIPT_LINE_SEPARATOR,
    ...metaLines,
    RECEIPT_LINE_SEPARATOR,
    'Cant  Descripción                      Importe',
    RECEIPT_LINE_SEPARATOR
  );
  return lines;
}

export function printReceiptText(
  sale: Sale,
  config: ReceiptConfig = { name: DEFAULT_RESTAURANT_NAME, address: DEFAULT_RESTAURANT_ADDRESS }
): string {
  const paidDate = new Date(sale.paidAt);
  const dateStr = paidDate.toLocaleDateString('es-MX');
  const timeStr = paidDate.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const metaLines = [
    `Folio: ${sale.receipt}    Fecha: ${dateStr} ${timeStr}`,
    `Ubicación: ${locationLabel(sale.service, sale.location)}`,
    `Mesero: ${sale.waiter}`,
  ];

  const lines = buildReceiptHeader('RESTAURANTE BAR', metaLines, config);

  for (const item of sale.items) {
    const totalItem = (lineTotalCents(item) / 100).toFixed(2);
    const itemDesc = item.name.slice(0, 24).padEnd(24, ' ');
    const itemQty = String(item.qty).padEnd(5, ' ');
    lines.push(`${itemQty} ${itemDesc} $${totalItem.padStart(8, ' ')}`);
    const mods = item.modifiers || item.modificadores || [];
    for (const m of mods) {
      const modPrice = m.priceCents > 0 ? ` (+$${(m.priceCents / 100).toFixed(2)})` : '';
      lines.push(`      + ${m.name}${modPrice}`);
    }
    if (item.note) {
      lines.push(`      * ${item.note}`);
    }
  }

  lines.push(
    RECEIPT_LINE_SEPARATOR,
    `Subtotal:                        $${(sale.subtotalCents / 100).toFixed(2).padStart(8, ' ')}`
  );
  if (sale.discountCents > 0) {
    lines.push(`Descuento:                     - $${(sale.discountCents / 100).toFixed(2).padStart(8, ' ')}`);
  }
  lines.push(
    `TOTAL:                           $${(sale.totalCents / 100).toFixed(2).padStart(8, ' ')}`,
    `Método de Pago:                  ${sale.paymentMethod.toUpperCase()}`
  );
  if (typeof sale.tipCents === 'number' && sale.tipCents > 0) {
    lines.push(
      `Propina (${(sale.tipMethod || sale.paymentMethod).toUpperCase()}):             $${(sale.tipCents / 100).toFixed(2).padStart(8, ' ')}`,
      `TOTAL COBRADO:                   $${((sale.totalCents + sale.tipCents) / 100).toFixed(2).padStart(8, ' ')}`
    );
  }
  if (typeof sale.changeGiven === 'number' && sale.changeGiven > 0) {
    lines.push(`Cambio entregado:                $${(sale.changeGiven / 100).toFixed(2).padStart(8, ' ')}`);
  }
  lines.push(
    RECEIPT_LINE_SEPARATOR,
    `  ${(config.receiptFooter || '¡GRACIAS POR SU PREFERENCIA!').trim()}  `,
    '     Conserve este ticket para dudas     '
  );

  return lines.join('\n');
}

export function printPreCheckText(
  order: Order,
  config: ReceiptConfig = { name: DEFAULT_RESTAURANT_NAME, address: DEFAULT_RESTAURANT_ADDRESS }
): string {
  const now = new Date();
  const sub = subtotalCents(order.items);
  const total = Math.max(0, sub - (order.discountCents || 0));
  const tipPct = typeof config.suggestedTipPct === 'number' ? config.suggestedTipPct : 10;
  const tipCents = Math.round((total * tipPct) / 100);

  const metaLines = [
    `Cuenta #${order.number}   ${now.toLocaleDateString('es-MX')} ${now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`,
    `Ubicación: ${locationLabel(order.service, order.location)}`,
    `Atendido por: ${order.waiter}`,
  ];

  const lines = buildReceiptHeader('PRE-CUENTA', metaLines, config);

  for (const item of order.items) {
    const totalItem = (lineTotalCents(item) / 100).toFixed(2);
    const itemDesc = item.name.slice(0, 24).padEnd(24, ' ');
    const itemQty = String(item.qty).padEnd(5, ' ');
    lines.push(`${itemQty} ${itemDesc} $${totalItem.padStart(8, ' ')}`);
    const mods = item.modifiers || item.modificadores || [];
    for (const m of mods) {
      const modPrice = m.priceCents > 0 ? ` (+$${(m.priceCents / 100).toFixed(2)})` : '';
      lines.push(`      + ${m.name}${modPrice}`);
    }
    if (item.note) {
      lines.push(`      * ${item.note}`);
    }
  }

  lines.push(
    RECEIPT_LINE_SEPARATOR,
    `Subtotal:                        $${(sub / 100).toFixed(2).padStart(8, ' ')}`
  );
  if (order.discountCents > 0) {
    lines.push(`Descuento:                     - $${(order.discountCents / 100).toFixed(2).padStart(8, ' ')}`);
  }
  lines.push(`TOTAL CONSUMO:                   $${(total / 100).toFixed(2).padStart(8, ' ')}`);
  if (tipPct > 0) {
    lines.push(
      `Propina sugerida (${tipPct}%):          $${(tipCents / 100).toFixed(2).padStart(8, ' ')}`,
      `Total c/ propina:                $${((total + tipCents) / 100).toFixed(2).padStart(8, ' ')}`
    );
  }
  lines.push(
    RECEIPT_LINE_SEPARATOR,
    '  ESTE DOCUMENTO NO ES COMPROBANTE DE PAGO  '
  );

  return lines.join('\n');
}
