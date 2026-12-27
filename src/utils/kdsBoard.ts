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

export type KdsStation = 'cocina' | 'barra';

export interface KdsSlaThresholdRule {
  warningMin: number;
  criticalMin: number;
}

export const KDS_SLA_THRESHOLDS: Record<
  KdsStation,
  Record<'normal' | 'alta', KdsSlaThresholdRule>
> = {
  cocina: {
    normal: { warningMin: 12, criticalMin: 18 },
    alta: { warningMin: 8, criticalMin: 12 },
  },
  barra: {
    normal: { warningMin: 5, criticalMin: 8 },
    alta: { warningMin: 4, criticalMin: 6 },
  },
};

export interface KdsTicketSlaStatus {
  elapsedSeconds: number;
  elapsedMinutes: number;
  targetMinutes: number;
  targetSeconds: number;
  progressPct: number;
  isActiveForSla: boolean;
  isOverdue: boolean;
  overdueSeconds: number;
  severity: KdsSlaSeverity;
  dominantStation: KdsStation;
}

export interface KdsBoardSlaSummary {
  totalActive: number;
  warningCount: number;
  overdueCount: number;
  cocinaOverdueCount: number;
  barraOverdueCount: number;
  maxElapsedSeconds: number;
  maxOverdueSeconds: number;
  overdueOrderIds: string[];
}

export function getKdsTicketElapsedSeconds(
  createdAtIso: string,
  nowMs: number = Date.now()
): number {
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 1000));
}

export function getKdsTicketElapsedMinutes(
  createdAtIso: string,
  nowMs: number = Date.now()
): number {
  return Math.floor(getKdsTicketElapsedSeconds(createdAtIso, nowMs) / 60);
}

export function getKdsSlaSeverity(
  elapsedMinutes: number,
  priority?: Order['priority'],
  station?: KdsStation
): KdsSlaSeverity {
  if (station) {
    const rule = KDS_SLA_THRESHOLDS[station][priority === 'alta' ? 'alta' : 'normal'];
    if (elapsedMinutes >= rule.criticalMin) return 'critical';
    if (elapsedMinutes >= rule.warningMin || priority === 'alta') return 'warning';
    return 'normal';
  }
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

export function formatKdsChronometer(elapsedSeconds: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedSeconds));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveOrderDominantStation(
  order: Order,
  stationFilter: KdsStationFilter = 'todas'
): KdsStation {
  if (stationFilter === 'cocina' || stationFilter === 'barra') {
    return stationFilter;
  }
  const activeItems = order.items.filter(
    (it) => it.itemStatus !== 'ready' && it.itemStatus !== 'served'
  );
  const inspectItems = activeItems.length > 0 ? activeItems : order.items;
  if (inspectItems.length === 0) return 'cocina';
  const allBarra = inspectItems.every((it) => (it.station || 'cocina') === 'barra');
  return allBarra ? 'barra' : 'cocina';
}

function evaluateKdsStationSla(
  order: Order,
  station: KdsStation,
  elapsedSeconds: number
): KdsTicketSlaStatus {
  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  const rule = KDS_SLA_THRESHOLDS[station][order.priority === 'alta' ? 'alta' : 'normal'];
  const targetMinutes = rule.criticalMin;
  const targetSeconds = targetMinutes * 60;
  const isActiveForSla = order.status === 'sent' || order.status === 'preparing';
  const isOverdue = isActiveForSla && elapsedSeconds >= targetSeconds;
  const overdueSeconds = isOverdue ? elapsedSeconds - targetSeconds : 0;
  const progressPct =
    targetSeconds > 0 ? Math.min(100, Math.round((elapsedSeconds / targetSeconds) * 100)) : 0;
  const severity: KdsSlaSeverity = isActiveForSla
    ? getKdsSlaSeverity(elapsedSeconds / 60, order.priority, station)
    : 'normal';

  return {
    elapsedSeconds,
    elapsedMinutes,
    targetMinutes,
    targetSeconds,
    progressPct,
    isActiveForSla,
    isOverdue,
    overdueSeconds,
    severity,
    dominantStation: station,
  };
}

const SLA_SEVERITY_RANK: Record<KdsSlaSeverity, number> = {
  normal: 0,
  warning: 1,
  critical: 2,
};

export function evaluateKdsTicketSla(
  order: Order,
  stationFilter: KdsStationFilter = 'todas',
  nowMs: number = Date.now()
): KdsTicketSlaStatus {
  const elapsedSeconds = getKdsTicketElapsedSeconds(order.createdAt, nowMs);

  if (stationFilter === 'todas') {
    const activeItems = order.items.filter(
      (it) => it.itemStatus !== 'ready' && it.itemStatus !== 'served'
    );
    const hasPendingCocina = activeItems.some((it) => (it.station || 'cocina') === 'cocina');
    const hasPendingBarra = activeItems.some((it) => (it.station || 'cocina') === 'barra');

    if (hasPendingCocina && hasPendingBarra) {
      const cocinaSla = evaluateKdsStationSla(order, 'cocina', elapsedSeconds);
      const barraSla = evaluateKdsStationSla(order, 'barra', elapsedSeconds);
      if (barraSla.isOverdue !== cocinaSla.isOverdue) {
        return barraSla.isOverdue ? barraSla : cocinaSla;
      }
      if (barraSla.isOverdue && cocinaSla.isOverdue) {
        return barraSla.overdueSeconds >= cocinaSla.overdueSeconds ? barraSla : cocinaSla;
      }
      if (SLA_SEVERITY_RANK[barraSla.severity] !== SLA_SEVERITY_RANK[cocinaSla.severity]) {
        return SLA_SEVERITY_RANK[barraSla.severity] > SLA_SEVERITY_RANK[cocinaSla.severity]
          ? barraSla
          : cocinaSla;
      }
      return barraSla.progressPct > cocinaSla.progressPct ? barraSla : cocinaSla;
    }
  }

  const dominantStation = resolveOrderDominantStation(order, stationFilter);
  return evaluateKdsStationSla(order, dominantStation, elapsedSeconds);
}

export function sortKdsTicketsByUrgency(
  orders: ReadonlyArray<Order>,
  stationFilter: KdsStationFilter = 'todas',
  nowMs: number = Date.now()
): Order[] {
  return [...orders].sort((a, b) => {
    const slaA = evaluateKdsTicketSla(a, stationFilter, nowMs);
    const slaB = evaluateKdsTicketSla(b, stationFilter, nowMs);
    if (slaA.isOverdue !== slaB.isOverdue) {
      return slaA.isOverdue ? -1 : 1;
    }
    if (slaA.isOverdue && slaB.isOverdue && slaA.overdueSeconds !== slaB.overdueSeconds) {
      return slaB.overdueSeconds - slaA.overdueSeconds;
    }
    const prioA = a.priority === 'alta' ? 1 : 0;
    const prioB = b.priority === 'alta' ? 1 : 0;
    if (prioA !== prioB) {
      return prioB - prioA;
    }
    const sevDiff = SLA_SEVERITY_RANK[slaB.severity] - SLA_SEVERITY_RANK[slaA.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    const timeA = Date.parse(a.createdAt) || 0;
    const timeB = Date.parse(b.createdAt) || 0;
    return timeA - timeB;
  });
}

export function computeKdsBoardSlaSummary(
  openOrders: ReadonlyArray<Order>,
  stationFilter: KdsStationFilter = 'todas',
  nowMs: number = Date.now()
): KdsBoardSlaSummary {
  const visibleOrders = filterKdsOrdersByStation(openOrders, stationFilter);
  let totalActive = 0;
  let warningCount = 0;
  let overdueCount = 0;
  let cocinaOverdueCount = 0;
  let barraOverdueCount = 0;
  let maxElapsedSeconds = 0;
  let maxOverdueSeconds = 0;
  const overdueOrderIds: string[] = [];

  for (const order of visibleOrders) {
    if (order.status !== 'sent' && order.status !== 'preparing') continue;
    totalActive += 1;

    const sla = evaluateKdsTicketSla(order, stationFilter, nowMs);
    if (sla.elapsedSeconds > maxElapsedSeconds) {
      maxElapsedSeconds = sla.elapsedSeconds;
    }

    if (sla.isOverdue) {
      overdueCount += 1;
      overdueOrderIds.push(order.id);
      if (sla.overdueSeconds > maxOverdueSeconds) {
        maxOverdueSeconds = sla.overdueSeconds;
      }
    } else if (sla.severity === 'warning') {
      warningCount += 1;
    }

    const hasPendingCocina = order.items.some(
      (it) =>
        (it.station || 'cocina') === 'cocina' &&
        it.itemStatus !== 'ready' &&
        it.itemStatus !== 'served'
    );
    const hasPendingBarra = order.items.some(
      (it) =>
        (it.station || 'cocina') === 'barra' &&
        it.itemStatus !== 'ready' &&
        it.itemStatus !== 'served'
    );

    if (hasPendingCocina && evaluateKdsTicketSla(order, 'cocina', nowMs).isOverdue) {
      cocinaOverdueCount += 1;
    }
    if (hasPendingBarra && evaluateKdsTicketSla(order, 'barra', nowMs).isOverdue) {
      barraOverdueCount += 1;
    }
  }

  return {
    totalActive,
    warningCount,
    overdueCount,
    cocinaOverdueCount,
    barraOverdueCount,
    maxElapsedSeconds,
    maxOverdueSeconds,
    overdueOrderIds,
  };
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
