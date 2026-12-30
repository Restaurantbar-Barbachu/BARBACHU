export const PHASE3TO5_MIGRATION_KEY = 'barbachu_phase3to5_migrated_v1';
export const MAX_PRICE_LIST_OVERRIDES = 300;

export interface Phase3to5MigrationState {
  version: 1;
  workspaceKey: string;
  completedCollections: Partial<
    Record<
      | 'cashRegisters'
      | 'cashCuts'
      | 'expenses'
      | 'priceLists'
      | 'customers'
      | 'productExtras'
      | 'strictStockLock'
      | 'staffRegisters',
      string
    >
  >;
}

/**
 * Normalizes Firestore Timestamp, `{ seconds, nanoseconds }`, Date, epoch ms,
 * or ISO string values to UTC epoch milliseconds. Returns `0` for invalid values.
 */
export function toUtcMillis(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    // Heuristic: seconds vs milliseconds
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const nanos = typeof obj.nanoseconds === 'number' && Number.isFinite(obj.nanoseconds) ? obj.nanoseconds : 0;
      return Math.round(obj.seconds * 1000 + nanos / 1e6);
    }
  }
  return 0;
}

/**
 * Returns `true` only when the local timestamp (normalized to UTC ms) is strictly
 * newer than the remote Firestore timestamp (normalized to UTC ms).
 */
export function shouldPreferLocalByUpdatedAt(
  localUpdatedAt: unknown,
  remoteUpdatedAt: unknown
): boolean {
  const localMs = toUtcMillis(localUpdatedAt);
  const remoteMs = toUtcMillis(remoteUpdatedAt);
  if (localMs <= 0) return false;
  if (remoteMs <= 0) return true;
  return localMs > remoteMs;
}

/**
 * Keeps only valid, non-negative integer overrides that differ from each product's
 * base price (when `basePriceByKey` is provided), bounded to Firestore's 300-key limit.
 */
export function prunePriceListOverrides(
  pricesByProductKey: Record<string, number> | undefined,
  basePriceByKey?: Record<string, number>,
  maxKeys: number = MAX_PRICE_LIST_OVERRIDES
): Record<string, number> {
  if (!pricesByProductKey || typeof pricesByProductKey !== 'object') return {};
  const result: Record<string, number> = {};
  const keys = Object.keys(pricesByProductKey).sort();
  let count = 0;

  for (const key of keys) {
    if (count >= maxKeys) break;
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(cleanKey)) continue;
    const rawVal = Number(pricesByProductKey[key]);
    if (!Number.isFinite(rawVal) || rawVal < 0) continue;
    const cents = Math.round(rawVal);
    if (basePriceByKey && typeof basePriceByKey[cleanKey] === 'number') {
      const baseCents = Math.round(basePriceByKey[cleanKey]);
      if (cents === baseCents) continue;
    }
    result[cleanKey] = cents;
    count += 1;
  }
  return result;
}

export function readMigrationState(workspaceKey: string): Phase3to5MigrationState {
  const fallback: Phase3to5MigrationState = {
    version: 1,
    workspaceKey,
    completedCollections: {},
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(PHASE3TO5_MIGRATION_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Phase3to5MigrationState>;
    if (parsed?.version !== 1 || parsed.workspaceKey !== workspaceKey) return fallback;
    return {
      version: 1,
      workspaceKey,
      completedCollections: parsed.completedCollections || {},
    };
  } catch {
    return fallback;
  }
}

export function saveMigrationState(state: Phase3to5MigrationState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(PHASE3TO5_MIGRATION_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}
