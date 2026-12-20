/* Barbachu POS — Service Worker Push, Lifecycle & Version Cache Cleanup */
/* Loaded by Workbox SW via importScripts('/sw-push.js') */

const SW_PUSH_VERSION = '2.2.1';
const DEFAULT_ICON = '/pwa-192x192.png';
const DEFAULT_BADGE = '/pwa-192x192.png';
const OFFLINE_QUEUE_SYNC_TAG = 'barbachu-order-sync';

const ACTIVE_RUNTIME_CACHE_NAMES = new Set([
  'barbachu-firestore-products-config',
  'barbachu-pos-products-config',
  'barbachu-images-cache',
  'google-fonts-stylesheets',
  'google-fonts-webfonts',
]);

const LEGACY_CACHE_PATTERNS = [
  /^barbachu-v\d+/i,
  /^barbachu-menu-/i,
  /^barbachu-static-/i,
  /^workbox-precache-v1/i,
  /^vite-pwa/i,
];

function isObsoleteCacheName(cacheName, forceRuntimeReset) {
  if (!cacheName || typeof cacheName !== 'string') return false;
  if (LEGACY_CACHE_PATTERNS.some((re) => re.test(cacheName))) {
    return true;
  }
  if (cacheName.startsWith('workbox-precache-v2') || cacheName.startsWith('workbox-runtime')) {
    return false;
  }
  if (ACTIVE_RUNTIME_CACHE_NAMES.has(cacheName)) {
    return Boolean(forceRuntimeReset);
  }
  return cacheName.startsWith('barbachu-') || cacheName.startsWith('workbox-');
}

async function cleanupLegacyCaches(forceRuntimeReset = false) {
  if (typeof self.caches === 'undefined') return [];
  try {
    const keys = await self.caches.keys();
    const toDelete = keys.filter((key) => isObsoleteCacheName(key, forceRuntimeReset));
    await Promise.all(toDelete.map((key) => self.caches.delete(key)));
    return toDelete;
  } catch {
    return [];
  }
}

function resolveTargetView(rawTargetView) {
  if (rawTargetView === 'pos') return 'pos';
  return 'kitchen';
}

function resolveSafeNotificationUrl(rawUrl, fallbackUrl) {
  const safeFallback = fallbackUrl || '/?view=pos&targetView=kitchen';
  if (!rawUrl || typeof rawUrl !== 'string') return safeFallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return safeFallback;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin === self.location.origin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Fall back to default POS URL
  }
  return safeFallback;
}

function buildOrderNotificationOptions(rawPayload) {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const isHighPriority = payload.priority === 'alta';
  const isSilent = Boolean(payload.silent ?? false);
  const orderId = payload.orderId ? String(payload.orderId).trim() : '';
  const targetView = resolveTargetView(payload.targetView || 'kitchen');
  const defaultUrl = orderId
    ? `/?view=pos&targetView=${encodeURIComponent(targetView)}&orderId=${encodeURIComponent(orderId)}`
    : `/?view=pos&targetView=${encodeURIComponent(targetView)}`;
  const safeUrl = resolveSafeNotificationUrl(payload.url, defaultUrl);
  const safeIcon = resolveSafeNotificationUrl(payload.icon, DEFAULT_ICON);
  const safeBadge = resolveSafeNotificationUrl(payload.badge, DEFAULT_BADGE);

  const options = {
    body: String(payload.body || 'Ha llegado una nueva comanda al sistema.'),
    icon: safeIcon,
    badge: safeBadge,
    tag: String(payload.tag || (orderId ? `barbachu-order-${orderId}` : `barbachu-order-${Date.now()}`)),
    renotify: !isSilent && Boolean(payload.renotify ?? true),
    requireInteraction: Boolean(payload.requireInteraction ?? isHighPriority),
    silent: isSilent,
    timestamp: Number.isFinite(Number(payload.timestamp)) ? Number(payload.timestamp) : Date.now(),
    data: {
      url: safeUrl,
      orderId,
      targetView,
      source: 'pos',
      orderNumber: payload.orderNumber ?? null,
      swVersion: SW_PUSH_VERSION,
    },
    actions: [
      { action: 'open-kds', title: 'Ver en Cocina' },
      { action: 'open-pos', title: 'Abrir Comanda' },
    ],
  };

  if (!isSilent) {
    options.vibrate = isHighPriority ? [240, 100, 240, 100, 240] : [180, 90, 180];
  }

  return {
    title: String(payload.title || 'Nuevo pedido en Barbachu POS'),
    options,
  };
}

async function safeShowNotification(title, options) {
  if (!self.registration || typeof self.registration.showNotification !== 'function') {
    return undefined;
  }
  try {
    return await self.registration.showNotification(title, options);
  } catch {
    // Fallback with minimal options for iOS Safari / older Android WebViews
    const minimalOptions = {
      body: options.body,
      icon: options.icon,
      tag: options.tag,
      silent: Boolean(options.silent),
      data: options.data,
    };
    try {
      return await self.registration.showNotification(title, minimalOptions);
    } catch {
      return undefined;
    }
  }
}

async function broadcastToClients(message) {
  if (!self.clients || typeof self.clients.matchAll !== 'function') return [];
  try {
    const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      client.postMessage(message);
    }
    return clientList;
  } catch {
    return [];
  }
}

function isSameOriginMessageEvent(event) {
  if (!event || !event.origin) return true;
  try {
    return event.origin === self.location.origin;
  } catch {
    return false;
  }
}

self.addEventListener('install', () => {
  // Controlled activation: wait for explicit SKIP_WAITING so active orders are never lost.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const deletedCaches = await cleanupLegacyCaches(false);
      // Disable stale navigation preload so Workbox offline precache fallback stays instant on mobile.
      if (
        self.registration &&
        self.registration.navigationPreload &&
        typeof self.registration.navigationPreload.disable === 'function'
      ) {
        try {
          await self.registration.navigationPreload.disable();
        } catch {
          // Ignore browsers without navigation preload state control
        }
      }
      if (self.clients && typeof self.clients.claim === 'function') {
        await self.clients.claim();
      }
      await broadcastToClients({
        type: 'SW_VERSION_UPDATED',
        version: SW_PUSH_VERSION,
        deletedCaches,
      });
    })()
  );
});

self.addEventListener('push', (event) => {
  let raw = {};
  if (event.data) {
    try {
      raw = event.data.json();
    } catch {
      try {
        raw = { body: event.data.text() };
      } catch {
        raw = {};
      }
    }
  }

  const { title, options } = buildOrderNotificationOptions(raw);
  event.waitUntil(safeShowNotification(title, options));
});

self.addEventListener('message', (event) => {
  if (!isSameOriginMessageEvent(event)) return;
  const msg = event && event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'SKIP_WAITING') {
    if (typeof self.skipWaiting === 'function') {
      void self.skipWaiting();
    }
    return;
  }

  if (msg.type === 'CLEANUP_OLD_SW_CACHES') {
    const cleanPromise = cleanupLegacyCaches(Boolean(msg.forceAll));
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(cleanPromise);
    }
    return;
  }

  if (msg.type === 'GET_SW_VERSION') {
    const reply = { type: 'SW_VERSION_INFO', version: SW_PUSH_VERSION };
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(reply);
    } else if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(reply);
    }
    return;
  }

  if (msg.type === 'REQUEST_OFFLINE_SYNC') {
    const syncPromise = (async () => {
      if (self.registration && self.registration.sync && typeof self.registration.sync.register === 'function') {
        try {
          await self.registration.sync.register(OFFLINE_QUEUE_SYNC_TAG);
          return;
        } catch {
          // Fallback to immediate broadcast for iOS Safari / browsers without Background Sync
        }
      }
      await broadcastToClients({ type: 'FLUSH_OFFLINE_ORDER_QUEUE', tag: OFFLINE_QUEUE_SYNC_TAG });
    })();
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(syncPromise);
    }
    return;
  }

  if (msg.type === 'CLEAR_NOTIFICATIONS_FOR_ORDER') {
    const orderId = msg.orderId ? String(msg.orderId).trim() : '';
    if (!orderId || !self.registration || typeof self.registration.getNotifications !== 'function') {
      return;
    }
    const clearPromise = self.registration
      .getNotifications({ tag: `barbachu-order-${orderId}` })
      .then((notifications) => {
        for (const notification of notifications) {
          notification.close();
        }
      })
      .catch(() => undefined);
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(clearPromise);
    }
    return;
  }

  if (
    msg.type === 'NEW_ORDER_ALERT' ||
    msg.type === 'TEST_PUSH_NOTIFICATION'
  ) {
    const { title, options } = buildOrderNotificationOptions(msg.payload);
    const notifyPromise = safeShowNotification(title, options);
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(notifyPromise);
    }
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData = (event.notification && event.notification.data) || {};
  const action = event.action || '';
  const targetView =
    action === 'open-pos'
      ? 'pos'
      : action === 'open-kds'
      ? 'kitchen'
      : resolveTargetView(notifData.targetView);
  const orderId = notifData.orderId ? String(notifData.orderId).trim() : '';
  const fallbackUrl = orderId
    ? `/?view=pos&targetView=${encodeURIComponent(targetView)}&orderId=${encodeURIComponent(orderId)}`
    : `/?view=pos&targetView=${encodeURIComponent(targetView)}`;
  const targetUrl = resolveSafeNotificationUrl(notifData.url, fallbackUrl);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          try {
            const clientUrl = new URL(client.url);
            if (clientUrl.origin === self.location.origin) {
              if (
                clientUrl.searchParams.get('view') !== 'pos' &&
                'navigate' in client &&
                typeof client.navigate === 'function'
              ) {
                try {
                  await client.navigate(targetUrl);
                } catch {
                  // Continue and post message / focus even if navigate is blocked
                }
              }
              client.postMessage({
                type: 'OPEN_ORDER_FROM_NOTIFICATION',
                orderId,
                targetView,
              });
              if ('focus' in client && typeof client.focus === 'function') {
                await client.focus();
                return undefined;
              }
            }
          } catch {
            // Ignore malformed client URL or focus restriction and try next client/openWindow
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag !== OFFLINE_QUEUE_SYNC_TAG) return;
  event.waitUntil(
    broadcastToClients({ type: 'FLUSH_OFFLINE_ORDER_QUEUE', tag: event.tag })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    broadcastToClients({
      type: 'PUSH_SUBSCRIPTION_CHANGED',
      hasOldSubscription: Boolean(event && event.oldSubscription),
    })
  );
});
