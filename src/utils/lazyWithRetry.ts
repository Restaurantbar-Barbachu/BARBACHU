import { lazy, type ComponentType } from 'react';

export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const CHUNK_RELOAD_PREFIX = 'barbachu_chunk_reload_';

export function buildChunkReloadStorageKey(moduleName: string): string {
  const clean = String(moduleName || 'app')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '_')
    .slice(0, 64);
  return `${CHUNK_RELOAD_PREFIX}${clean || 'app'}`;
}

function collectErrorText(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    const parts = [error.name, error.message];
    if ('cause' in error && error.cause) {
      parts.push(collectErrorText(error.cause));
    }
    return parts.filter(Boolean).join(' ');
  }
  if (typeof error === 'object') {
    const rec = error as { name?: unknown; message?: unknown; reason?: unknown };
    return [
      typeof rec.name === 'string' ? rec.name : '',
      typeof rec.message === 'string' ? rec.message : '',
      rec.reason ? collectErrorText(rec.reason) : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return String(error);
}

export function isDynamicImportError(error: unknown): boolean {
  const text = collectErrorText(error).toLowerCase();
  if (!text) return false;
  return (
    text.includes('importing a module script failed') ||
    text.includes('failed to fetch dynamically imported module') ||
    text.includes('error loading dynamically imported module') ||
    text.includes('is not a valid javascript mime type') ||
    text.includes('disallowed mime type') ||
    (text.includes('mime type') && text.includes('module script')) ||
    text.includes('expected a javascript') ||
    text.includes('loading chunk') ||
    text.includes('chunkloaderror') ||
    text.includes('unable to preload css')
  );
}

export function shouldAttemptChunkAutoReload(params: {
  moduleName: string;
  now: number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}): boolean {
  const { moduleName, now, storage } = params;
  if (!storage) return false;

  const key = buildChunkReloadStorageKey(moduleName);
  try {
    const rawLast = storage.getItem(key);
    const lastTs = rawLast ? Number(rawLast) : Number.NaN;
    if (Number.isFinite(lastTs) && now - lastTs >= 0 && now - lastTs < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    storage.setItem(key, String(now));
    return true;
  } catch {
    return false;
  }
}

export async function clearStaleSwAndCaches(): Promise<void> {
  if (typeof window === 'undefined') return;

  if ('caches' in window) {
    try {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    } catch {
      // Ignore cache cleanup errors
    }
  }

  if ('serviceWorker' in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    } catch {
      // Ignore SW cleanup errors
    }
  }
}

// oxlint-disable-next-line typescript/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  moduleName: string
) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      if (!isDynamicImportError(firstError)) {
        throw firstError;
      }

      // Retry once after a short delay in case Vite or CDN is refreshing chunks
      await new Promise((resolve) => setTimeout(resolve, 180));
      try {
        return await importer();
      } catch (retryError) {
        if (
          typeof window !== 'undefined' &&
          isDynamicImportError(retryError) &&
          shouldAttemptChunkAutoReload({
            moduleName,
            now: Date.now(),
            storage: window.sessionStorage,
          })
        ) {
          void clearStaleSwAndCaches().finally(() => {
            window.location.reload();
          });
          // Keep Suspense fallback visible until reload completes
          return new Promise<{ default: T }>(() => {});
        }
        throw retryError;
      }
    }
  });
}
