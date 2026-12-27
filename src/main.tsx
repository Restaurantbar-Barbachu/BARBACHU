import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { initNativeAndroidBridge, isNativeCapacitorApp } from './lib/capacitorBridge';
import {
  getActiveOrderDraftState,
  isSwReloadApproved,
  markSwReloadApproved,
  registerPendingSwUpdate,
  shouldDeferSwReload,
} from './utils/swUpdate';

void initNativeAndroidBridge();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Failed to find the root element');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

const SW_VERSION_STORAGE_KEY = 'barbachu.pos.sw_version.v1';
const SW_RELOAD_GUARD_KEY = 'barbachu.pos.sw_reloaded_ver.v1';
const SW_UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

function getCurrentAppSwVersion(): string {
  try {
    return typeof __APP_SW_VERSION__ === 'string' && __APP_SW_VERSION__
      ? __APP_SW_VERSION__
      : '1.0.0';
  } catch {
    return '1.0.0';
  }
}

async function cleanupObsoleteServiceWorkerRegistrations(
  expectedSwUrl: string,
  versionChanged: boolean
): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const expectedPath = new URL(expectedSwUrl, window.location.origin).pathname;

    await Promise.all(
      registrations.map(async (reg) => {
        const scriptUrl =
          reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
        const regScopePath = new URL(reg.scope).pathname;
        const scriptPath = scriptUrl ? new URL(scriptUrl, window.location.origin).pathname : '';
        const isObsoleteScript = scriptPath !== expectedPath || regScopePath !== '/';

        if (isObsoleteScript) {
          await reg.unregister();
        } else if (versionChanged && reg.waiting) {
          if (!shouldDeferSwReload(getActiveOrderDraftState())) {
            markSwReloadApproved();
            reg.waiting.postMessage({ type: 'CLEANUP_OLD_SW_CACHES' });
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } else {
            registerPendingSwUpdate(reg, reg.waiting);
          }
        }
      })
    );

    if (versionChanged && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              /^barbachu-v\d+/i.test(key) ||
              /^barbachu-menu-/i.test(key) ||
              /^workbox-precache-v1/i.test(key) ||
              /^vite-pwa/i.test(key)
          )
          .map((key) => window.caches.delete(key))
      );
    }
  } catch {
    // Ignore SW cleanup errors in restricted browser contexts
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || isNativeCapacitorApp()) return;

  const swUrl = '/sw.js';
  const currentVersion = getCurrentAppSwVersion();
  let previousVersion: string | null = null;
  try {
    previousVersion = window.localStorage.getItem(SW_VERSION_STORAGE_KEY);
  } catch {
    previousVersion = null;
  }
  const versionChanged = Boolean(previousVersion && previousVersion !== currentVersion);

  try {
    const probe = await fetch(swUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      credentials: 'same-origin',
    });

    const contentType = probe.headers.get('content-type') || '';
    const isRedirect =
      probe.type === 'opaqueredirect' ||
      probe.redirected ||
      (probe.status >= 300 && probe.status < 400);
    const isValidScript = probe.ok && /javascript|ecmascript/i.test(contentType);

    // Skip registration when the host proxy intercepts /sw.js with a redirect (e.g. preview auth proxy)
    if (isRedirect || !isValidScript) {
      return;
    }

    await cleanupObsoleteServiceWorkerRegistrations(swUrl, versionChanged);

    const hadControllerBeforeReg = Boolean(navigator.serviceWorker.controller);
    let reloadTriggered = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadControllerBeforeReg || reloadTriggered) return;
      if (!isSwReloadApproved()) {
        return;
      }
      try {
        if (window.sessionStorage.getItem(SW_RELOAD_GUARD_KEY) === currentVersion) {
          return;
        }
        window.sessionStorage.setItem(SW_RELOAD_GUARD_KEY, currentVersion);
      } catch {
        // Ignore sessionStorage errors
      }
      reloadTriggered = true;
      window.location.reload();
    });

    const reg = await navigator.serviceWorker.register(swUrl, {
      scope: '/',
      updateViaCache: 'none',
    });

    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'CLEANUP_OLD_SW_CACHES' });
      registerPendingSwUpdate(reg, reg.waiting);
    }

    reg.addEventListener('updatefound', () => {
      const newWorker = reg.installing;
      if (!newWorker) return;
      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          newWorker.postMessage({ type: 'CLEANUP_OLD_SW_CACHES' });
          registerPendingSwUpdate(reg, newWorker);
        }
      });
    });

    if (versionChanged && reg.active) {
      reg.active.postMessage({ type: 'CLEANUP_OLD_SW_CACHES' });
    }

    try {
      window.localStorage.setItem(SW_VERSION_STORAGE_KEY, currentVersion);
    } catch {
      // Ignore localStorage quota/privacy errors
    }

    let lastUpdateCheckAt = Date.now();
    const checkForSwUpdate = () => {
      if (navigator.onLine === false) return;
      const now = Date.now();
      if (now - lastUpdateCheckAt < SW_UPDATE_CHECK_INTERVAL_MS) return;
      lastUpdateCheckAt = now;
      void reg.update().catch(() => undefined);
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForSwUpdate();
      }
    });
    window.addEventListener('online', checkForSwUpdate);

    void reg.update().catch(() => undefined);
  } catch {
    // Ignore SW registration failures when offline or blocked by host/iframe policy
  }
}

async function cleanupDevServiceWorkers() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((reg) => reg.unregister()));
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              key.includes('workbox') ||
              key.includes('precache') ||
              key.includes('vite-pwa') ||
              key.startsWith('barbachu-')
          )
          .map((key) => window.caches.delete(key))
      );
    }
  } catch {
    // Ignore SW cleanup failures in restricted contexts
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    if (import.meta.env.DEV) {
      void cleanupDevServiceWorkers();
      return;
    }
    void registerServiceWorker();
  });
}
