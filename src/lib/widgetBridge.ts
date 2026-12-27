import { Capacitor, registerPlugin } from '@capacitor/core';

export type WidgetSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

/**
 * Compact, non-sensitive operational snapshot shared between the web app,
 * Android AppWidget (SharedPreferences), and iOS WidgetKit (App Group UserDefaults).
 */
export interface BarbachuWidgetSnapshot {
  openOrdersCount: number;
  readyKitchenCount: number;
  dailySalesCents: number;
  syncStatus: WidgetSyncStatus;
  updatedAt: string;
}

export const WIDGET_STORAGE_KEY = 'barbachu.widget.snapshot.v1';
export const NATIVE_WIDGET_PREFS_NAME = 'barbachu_widget_prefs';
export const NATIVE_WIDGET_PREFS_KEY = 'barbachu_widget_snapshot';
export const IOS_APP_GROUP_ID = 'group.com.barbachu.pos';

const VALID_SYNC_STATUSES = new Set<WidgetSyncStatus>([
  'synced',
  'syncing',
  'offline',
  'error',
]);

interface BarbachuWidgetNativePlugin {
  updateSnapshot(options: { json: string }): Promise<void>;
  clearSnapshot(): Promise<void>;
}

const BarbachuWidgetNative = registerPlugin<BarbachuWidgetNativePlugin>('BarbachuWidget');

function toNonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

/**
 * Strictly validates and strips any unexpected or sensitive properties,
 * returning a safe serializable BarbachuWidgetSnapshot.
 */
export function sanitizeWidgetSnapshot(
  input: Partial<BarbachuWidgetSnapshot> | null | undefined,
  now: Date = new Date()
): BarbachuWidgetSnapshot {
  const rawStatus = input?.syncStatus;
  const syncStatus: WidgetSyncStatus =
    rawStatus && VALID_SYNC_STATUSES.has(rawStatus) ? rawStatus : 'offline';

  let updatedAt = now.toISOString();
  if (typeof input?.updatedAt === 'string' && input.updatedAt.trim()) {
    const parsed = Date.parse(input.updatedAt);
    if (Number.isFinite(parsed)) {
      updatedAt = new Date(parsed).toISOString();
    }
  }

  return {
    openOrdersCount: toNonNegativeInt(input?.openOrdersCount),
    readyKitchenCount: toNonNegativeInt(input?.readyKitchenCount),
    dailySalesCents: toNonNegativeInt(input?.dailySalesCents),
    syncStatus,
    updatedAt,
  };
}

export function serializeWidgetSnapshot(snapshot: BarbachuWidgetSnapshot): string {
  return JSON.stringify(sanitizeWidgetSnapshot(snapshot, new Date(snapshot.updatedAt)));
}

export function parseWidgetSnapshot(raw: string | null | undefined): BarbachuWidgetSnapshot | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BarbachuWidgetSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizeWidgetSnapshot(parsed);
  } catch {
    return null;
  }
}

export function loadWidgetSnapshot(): BarbachuWidgetSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseWidgetSnapshot(window.localStorage.getItem(WIDGET_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveWidgetSnapshot(snapshot: BarbachuWidgetSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WIDGET_STORAGE_KEY, serializeWidgetSnapshot(snapshot));
  } catch {
    // Ignore storage quota or private-mode failures so POS UI is never blocked.
  }
}

export function hasWidgetMetricsChanged(
  prev: BarbachuWidgetSnapshot | null,
  next: BarbachuWidgetSnapshot
): boolean {
  if (!prev) return true;
  return (
    prev.openOrdersCount !== next.openOrdersCount ||
    prev.readyKitchenCount !== next.readyKitchenCount ||
    prev.dailySalesCents !== next.dailySalesCents ||
    prev.syncStatus !== next.syncStatus
  );
}

/**
 * Sends the sanitized snapshot to the native Capacitor widget bridge if running
 * inside Android/iOS. Fails silently on web/PWA or when the native plugin is absent.
 */
export async function syncWidgetSnapshotToNative(
  snapshot: BarbachuWidgetSnapshot
): Promise<boolean> {
  try {
    if (!Capacitor.isNativePlatform()) return false;
    await BarbachuWidgetNative.updateSnapshot({
      json: serializeWidgetSnapshot(snapshot),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Sanitizes, persists locally, and asynchronously pushes the latest operational
 * snapshot to native home-screen widgets without blocking the UI thread.
 */
export function saveAndSyncWidgetSnapshot(
  input: Partial<BarbachuWidgetSnapshot>,
  options?: { force?: boolean }
): BarbachuWidgetSnapshot {
  const sanitized = sanitizeWidgetSnapshot(input);
  const previous = loadWidgetSnapshot();
  if (!options?.force && !hasWidgetMetricsChanged(previous, sanitized)) {
    return previous as BarbachuWidgetSnapshot;
  }

  saveWidgetSnapshot(sanitized);
  void syncWidgetSnapshotToNative(sanitized);
  return sanitized;
}

export async function clearWidgetSnapshot(): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(WIDGET_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
  }
  try {
    if (Capacitor.isNativePlatform()) {
      await BarbachuWidgetNative.clearSnapshot();
    }
  } catch {
    // Ignore native bridge absence.
  }
}
