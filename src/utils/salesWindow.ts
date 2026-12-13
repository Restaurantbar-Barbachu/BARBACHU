import type { CashShift, Sale } from '../types';

export interface SalesHistoryCoverageState {
  loading: boolean;
  requestedDays: number;
  loadedDays: number;
  complete: boolean;
  error: string | null;
}

const SHIFT_BOUNDARY_TOLERANCE_MS = 1000;
const CLOSED_SHIFT_MAX_LOOKBACK_DAYS = 7;

function parseIsoMs(val?: string | null): number | null {
  if (!val || typeof val !== 'string') return null;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function startOfLocalDayIso(referenceDate: Date = new Date()): string {
  const start = new Date(referenceDate);
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

/**
 * Resolves the lower-bound ISO timestamp for subscribing to `sales` in real time.
 * For an open shift, this anchors strictly to `shift.openedAt` (with 1s clock tolerance),
 * never resetting at 00:00 midnight so cross-midnight shifts (e.g. 23:50 and 00:10) stay intact.
 */
export function resolveShiftSalesWindowStart(
  shift: Pick<CashShift, 'isOpen' | 'openedAt'> | null | undefined,
  referenceDate: Date = new Date()
): string {
  const openedMs = parseIsoMs(shift?.openedAt);
  if (shift?.isOpen && openedMs !== null) {
    return new Date(Math.max(0, openedMs - SHIFT_BOUNDARY_TOLERANCE_MS)).toISOString();
  }

  const todayStart = new Date(referenceDate);
  todayStart.setHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  if (openedMs !== null) {
    const maxLookbackMs = todayStartMs - CLOSED_SHIFT_MAX_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    const boundedOpenedMs = Math.max(openedMs - SHIFT_BOUNDARY_TOLERANCE_MS, maxLookbackMs);
    return new Date(Math.min(todayStartMs, boundedOpenedMs)).toISOString();
  }

  return todayStart.toISOString();
}

/**
 * Computes the local-midnight ISO cutoff for N-day sales dashboards (e.g. 7, 14, 30 days)
 * aligned with `buildSalesTrend` bucketing.
 */
export function computeHistoryCutoffIso(
  days: number,
  referenceDate: Date = new Date()
): string {
  const safeDays = Math.max(1, Math.floor(days));
  const cutoff = new Date(referenceDate);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (safeDays - 1));
  return cutoff.toISOString();
}

/**
 * Filters sales belonging to the given cash shift across midnight boundaries.
 */
export function filterSalesForShift(
  sales: Sale[],
  shift: Pick<CashShift, 'isOpen' | 'openedAt' | 'closedAt'> | null | undefined
): Sale[] {
  const openedMs = parseIsoMs(shift?.openedAt);
  if (openedMs === null) {
    return sales.slice();
  }
  const minMs = openedMs - SHIFT_BOUNDARY_TOLERANCE_MS;
  const closedMs = !shift?.isOpen ? parseIsoMs(shift?.closedAt) : null;
  const maxMs = closedMs !== null ? closedMs + SHIFT_BOUNDARY_TOLERANCE_MS : null;

  return sales.filter((sale) => {
    const paidMs = parseIsoMs(sale.paidAt);
    if (paidMs === null) return false;
    if (paidMs < minMs) return false;
    if (maxMs !== null && paidMs > maxMs) return false;
    return true;
  });
}

/**
 * Merges multiple sales arrays without duplicates (later batch wins on matching `id`)
 * and returns them sorted chronologically ascending by `paidAt`.
 */
export function mergeAndSortSales(...batches: Sale[][]): Sale[] {
  const byId = new Map<string, Sale>();
  for (const batch of batches) {
    for (const sale of batch) {
      if (!sale || !sale.id) continue;
      byId.set(sale.id, sale);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => a.paidAt.localeCompare(b.paidAt) || a.id.localeCompare(b.id)
  );
}

/**
 * Generic deduplicating merger where `incoming` updates matching keys in `existing`.
 */
export function mergeRecordsUpsert<T>(
  existing: T[],
  incoming: T[],
  getKey: (item: T) => string
): T[] {
  const byKey = new Map<string, T>();
  for (const item of existing) {
    const key = getKey(item);
    if (key) byKey.set(key, item);
  }
  for (const item of incoming) {
    const key = getKey(item);
    if (key) byKey.set(key, item);
  }
  return Array.from(byKey.values());
}
