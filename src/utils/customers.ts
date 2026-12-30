import type { Order, Sale } from '../types';

export interface CustomerLedgerEntry {
  id: string;
  at: string;
  type: 'cargo' | 'abono';
  amountCents: number;
  note: string;
}

export interface CustomerAccount {
  id: string;
  name: string;
  phone: string;
  notes?: string;
  discountPct?: number; // optional auto discount % (0-50)
  balanceCents: number; // positive = owed by customer (cuenta corriente)
  ledger: CustomerLedgerEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderExtraMeta {
  tags?: string[];
  dinerLabel?: string;
  customerId?: string;
  customerName?: string;
  customerDiscountPct?: number;
}

export const QUICK_SALE_TAGS = [
  'Cumpleaños',
  'Terraza',
  'VIP',
  'Grupo grande',
  'Alergia',
  'Sin prisa',
] as const;

export const DEFAULT_DINER_LABELS = [
  'General',
  'Comensal 1',
  'Comensal 2',
  'Comensal 3',
  'Comensal 4',
] as const;

const LS_KEYS = {
  customers: 'barbachu_customers_v1',
  orderMeta: 'barbachu_order_meta_v1',
  kdsNewOrderSound: 'barbachu_kds_new_order_sound_v1',
  tableZones: 'barbachu_table_zones_v1',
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

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function loadCustomers(): CustomerAccount[] {
  const rows = safeReadJson<CustomerAccount[]>(LS_KEYS.customers, []);
  return Array.isArray(rows) ? rows : [];
}

export function saveCustomers(customers: CustomerAccount[]): void {
  safeWriteJson(LS_KEYS.customers, customers);
}

export function searchCustomers(customers: CustomerAccount[], query: string): CustomerAccount[] {
  const q = normalizeText(query);
  if (!q) return customers;
  return customers.filter(
    (c) =>
      normalizeText(c.name).includes(q) ||
      normalizeText(c.phone || '').includes(q) ||
      normalizeText(c.notes || '').includes(q)
  );
}

export function applyCustomerLedgerEntry(
  customer: CustomerAccount,
  entry: Omit<CustomerLedgerEntry, 'id' | 'at'> & { id?: string; at?: string }
): CustomerAccount {
  const amt = Math.max(0, Math.round(Number(entry.amountCents) || 0));
  const at = entry.at || new Date().toISOString();
  const id = entry.id || `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nextBalance =
    entry.type === 'cargo'
      ? customer.balanceCents + amt
      : Math.max(0, customer.balanceCents - amt);
  return {
    ...customer,
    balanceCents: nextBalance,
    updatedAt: at,
    ledger: [{ id, at, type: entry.type, amountCents: amt, note: entry.note }, ...(customer.ledger || [])].slice(0, 80),
  };
}

export function loadOrderMetaMap(): Record<string, OrderExtraMeta> {
  return safeReadJson<Record<string, OrderExtraMeta>>(LS_KEYS.orderMeta, {});
}

export function saveOrderMeta(orderId: string, meta: OrderExtraMeta): void {
  if (!orderId) return;
  const map = loadOrderMetaMap();
  map[orderId] = meta;
  const keys = Object.keys(map);
  if (keys.length > 500) {
    for (const k of keys.slice(0, keys.length - 500)) delete map[k];
  }
  safeWriteJson(LS_KEYS.orderMeta, map);
}

export function loadKdsNewOrderSoundPref(): boolean {
  return safeReadJson<boolean>(LS_KEYS.kdsNewOrderSound, true);
}

export function saveKdsNewOrderSoundPref(enabled: boolean): void {
  safeWriteJson(LS_KEYS.kdsNewOrderSound, enabled);
}

export function playKdsNewOrderChime(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + duration + 0.02);
    };

    // Crisp two-note kitchen chime (A5 -> E6)
    playTone(880, 0, 0.22, 0.16);
    playTone(1318.5, 0.14, 0.34, 0.18);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 650);
    return true;
  } catch {
    return false;
  }
}

export interface TableHeatmapMetric {
  key: string;
  salesCount: number;
  revenueCents: number;
  intensity: number; // 0..1
  tier: 'sin_datos' | 'baja' | 'media' | 'alta';
  tierLabel: string;
}

export function buildTableHeatmapMetrics(sales: Sale[]): Map<string, TableHeatmapMetric> {
  const buckets = new Map<string, { salesCount: number; revenueCents: number }>();
  let maxRevenue = 0;

  for (const sale of sales || []) {
    const key = `${sale.service}::${sale.table}`;
    const prev = buckets.get(key) || { salesCount: 0, revenueCents: 0 };
    const next = {
      salesCount: prev.salesCount + 1,
      revenueCents: prev.revenueCents + Math.max(0, Math.round(Number(sale.totalCents) || 0)),
    };
    buckets.set(key, next);
    if (next.revenueCents > maxRevenue) maxRevenue = next.revenueCents;
  }

  const out = new Map<string, TableHeatmapMetric>();
  for (const [key, b] of buckets.entries()) {
    const intensity = maxRevenue > 0 ? b.revenueCents / maxRevenue : 0;
    const tier: TableHeatmapMetric['tier'] =
      b.revenueCents <= 0
        ? 'sin_datos'
        : intensity >= 0.67
        ? 'alta'
        : intensity >= 0.33
        ? 'media'
        : 'baja';
    const tierLabel =
      tier === 'alta'
        ? 'Rotación alta'
        : tier === 'media'
        ? 'Rotación media'
        : tier === 'baja'
        ? 'Rotación baja'
        : 'Sin ventas';
    out.set(key, {
      key,
      salesCount: b.salesCount,
      revenueCents: b.revenueCents,
      intensity,
      tier,
      tierLabel,
    });
  }
  return out;
}

export function requiresWaiterPinForOrder(params: {
  order: Pick<Order, 'waiter'> | null | undefined;
  activeUserName: string;
  activeUserRole: string;
}): boolean {
  if (!params.order || !params.order.waiter) return false;
  if (params.activeUserRole === 'admin') return false;
  return normalizeText(params.order.waiter) !== normalizeText(params.activeUserName || '');
}
