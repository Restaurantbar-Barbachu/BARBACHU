import type { Order, OrderItem, OrderStatus } from '../types';

export type KdsStationFilter = 'todas' | 'cocina' | 'barra';

export type KdsSlaSeverity = 'normal' | 'warning' | 'critical';

export interface KdsColumnBuckets {
  sent: Order[];
  preparing: Order[];
  readyOrServed: Order[];
}

export interface KdsStationCounts {
  todas: number;
  cocina: number;
  barra: number;
}

export interface KdsPrepAggregateItem {
  id: string;
  name: string;
  station: 'cocina' | 'barra';
  qty: number;
  modifiersLabel: string;
  orderCount: number;
}

export const KDS_CARD_SPRING_TRANSITION = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.85,
};

export function getKdsTicketLayoutId(orderId: string): string {
  return `kds-ticket-${orderId}`;
}

export function getKdsColumnForStatus(
  status: OrderStatus
): keyof KdsColumnBuckets | null {
  if (status === 'sent') return 'sent';
  if (status === 'preparing') return 'preparing';
  if (status === 'ready' || status === 'served') return 'readyOrServed';
  return null;
}

export function filterKdsOrderItems(
  items: ReadonlyArray<OrderItem>,
  station: KdsStationFilter
): OrderItem[] {
  if (station === 'todas') return [...items];
  return items.filter((item) => (item.station || 'cocina') === station);
}

export function filterKdsOrdersByStation(
  orders: ReadonlyArray<Order>,
  station: KdsStationFilter
): Order[] {
  if (station === 'todas') return [...orders];
  return orders.filter((order) => filterKdsOrderItems(order.items, station).length > 0);
}

export function partitionKdsOrders(
  openOrders: ReadonlyArray<Order>,
  station: KdsStationFilter = 'todas'
): KdsColumnBuckets {
  const sent: Order[] = [];
  const preparing: Order[] = [];
  const readyOrServed: Order[] = [];

  for (const order of filterKdsOrdersByStation(openOrders, station)) {
    const column = getKdsColumnForStatus(order.status);
    if (column === 'sent') {
      sent.push(order);
    } else if (column === 'preparing') {
      preparing.push(order);
    } else if (column === 'readyOrServed') {
      readyOrServed.push(order);
    }
  }

  return { sent, preparing, readyOrServed };
}

export function countKdsOrdersByStation(openOrders: ReadonlyArray<Order>): KdsStationCounts {
  let todas = 0;
  let cocina = 0;
  let barra = 0;

  for (const order of openOrders) {
    if (!getKdsColumnForStatus(order.status)) continue;
    todas += 1;
    let hasCocina = false;
    let hasBarra = false;
    for (const item of order.items) {
      if ((item.station || 'cocina') === 'barra') {
        hasBarra = true;
      } else {
        hasCocina = true;
      }
    }
    if (hasCocina) cocina += 1;
    if (hasBarra) barra += 1;
  }

  return { todas, cocina, barra };
}

export function getKdsTicketElapsedMinutes(
  createdAtIso: string,
  nowMs: number = Date.now()
): number {
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 60000));
}

export function getKdsSlaSeverity(
  elapsedMinutes: number,
  priority?: Order['priority']
): KdsSlaSeverity {
  if (elapsedMinutes >= 20 || (priority === 'alta' && elapsedMinutes >= 12)) {
    return 'critical';
  }
  if (elapsedMinutes >= 10 || priority === 'alta') {
    return 'warning';
  }
  return 'normal';
}

export function formatKdsElapsedTime(elapsedMinutes: number): string {
  const safeMins = Math.max(0, Math.floor(elapsedMinutes));
  if (safeMins < 1) return '<1 min';
  if (safeMins < 60) return `${safeMins} min`;
  const hours = Math.floor(safeMins / 60);
  const rem = safeMins % 60;
  return `${hours}h ${String(rem).padStart(2, '0')}m`;
}

export function aggregateKdsPrepItems(
  openOrders: ReadonlyArray<Order>,
  station: KdsStationFilter = 'todas'
): KdsPrepAggregateItem[] {
  const buckets = new Map<string, KdsPrepAggregateItem & { orderIds: Set<string> }>();

  for (const order of openOrders) {
    if (order.status !== 'sent' && order.status !== 'preparing') continue;
    for (const item of filterKdsOrderItems(order.items, station)) {
      const itemStatus = item.itemStatus || 'pending';
      if (itemStatus === 'ready' || itemStatus === 'served') continue;

      const resolvedStation: 'cocina' | 'barra' = item.station === 'barra' ? 'barra' : 'cocina';
      const mods = (item.modifiers || item.modificadores || [])
        .map((m) => m.name.trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es'));
      const modifiersLabel = mods.join(', ');
      const mapKey = `${resolvedStation}::${item.name.trim().toLowerCase()}::${modifiersLabel.toLowerCase()}`;

      const existing = buckets.get(mapKey);
      if (existing) {
        existing.qty += Math.max(1, Number(item.qty) || 1);
        existing.orderIds.add(order.id);
        existing.orderCount = existing.orderIds.size;
      } else {
        buckets.set(mapKey, {
          id: mapKey,
          name: item.name.trim(),
          station: resolvedStation,
          qty: Math.max(1, Number(item.qty) || 1),
          modifiersLabel,
          orderCount: 1,
          orderIds: new Set([order.id]),
        });
      }
    }
  }

  return Array.from(buckets.values())
    .map(({ orderIds: _ignored, ...rest }) => rest)
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'es'));
}
