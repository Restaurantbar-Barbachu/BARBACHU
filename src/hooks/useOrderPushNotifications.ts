import { useCallback, useEffect, useRef, useState } from 'react';
import { locationLabel } from '../core';
import type { Order, OrderStatus } from '../types';
import {
  buildNewOrderNotificationPayload,
  detectNewlyArrivedOrders,
  detectOrderStatusTransitions,
  dispatchServiceWorkerNotification,
  ensureAudioUnlockListeners,
  formatOrderStatusTransitionLabel,
  getBrowserNotificationPermission,
  getServiceWorkerPushStatus,
  loadPushPrefs,
  playOrderAlertChime,
  playOrderStatusChangeSound,
  requestPushNotificationPermissionAndSubscribe,
  savePushPrefs,
  sendTestOrderPushNotification,
  unlockNotificationAudio,
  type BrowserNotificationPermissionState,
  type NotificationStationFilter,
  type PushNotificationPrefs,
} from '../lib/pushNotifications';
import type { ToastVariant } from '../lib/securePosApi';

export type NotificationTargetView = 'kitchen' | 'pos';

interface UseOrderPushNotificationsParams {
  orders: Order[];
  workspaceReady: boolean;
  defaultTargetView?: NotificationTargetView;
  onNotifyToast: (msg: string, variant?: ToastVariant, detail?: string) => void;
  onNotificationNavigate?: (params: { orderId: string; targetView: NotificationTargetView }) => void;
}

export function useOrderPushNotifications({
  orders,
  workspaceReady,
  defaultTargetView = 'kitchen',
  onNotifyToast,
  onNotificationNavigate,
}: UseOrderPushNotificationsParams) {
  const [prefs, setPrefs] = useState<PushNotificationPrefs>(() => loadPushPrefs());
  const [permission, setPermission] = useState<BrowserNotificationPermissionState>(() =>
    getBrowserNotificationPermission()
  );
  const [swStatus, setSwStatus] = useState<{
    swRegistered: boolean;
    pushSupported: boolean;
    pushSubscribed: boolean;
    vapidConfigured: boolean;
  }>({
    swRegistered: false,
    pushSupported: typeof window !== 'undefined' && 'Notification' in window,
    pushSubscribed: false,
    vapidConfigured: false,
  });

  const knownOrderIdsRef = useRef<Set<string>>(new Set());
  const knownOrderStatusRef = useRef<Map<string, OrderStatus>>(new Map());
  const hydratedRef = useRef<boolean>(false);
  const onNotificationNavigateRef = useRef(onNotificationNavigate);
  onNotificationNavigateRef.current = onNotificationNavigate;

  const refreshPushStatus = useCallback(async () => {
    setPermission(getBrowserNotificationPermission());
    const status = await getServiceWorkerPushStatus();
    setSwStatus(status);
  }, []);

  useEffect(() => {
    ensureAudioUnlockListeners();
    void refreshPushStatus();
  }, [refreshPushStatus]);

  // Listen for notification click events forwarded by the Service Worker
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'OPEN_ORDER_FROM_NOTIFICATION') {
        const orderId = typeof data.orderId === 'string' ? data.orderId : '';
        const targetView: NotificationTargetView = data.targetView === 'pos' ? 'pos' : 'kitchen';
        onNotificationNavigateRef.current?.({ orderId, targetView });
      } else if (data.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        void refreshPushStatus();
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
  }, [refreshPushStatus]);

  // Reset hydration gate when workspace logs out
  useEffect(() => {
    if (!workspaceReady) {
      hydratedRef.current = false;
      knownOrderIdsRef.current = new Set();
      knownOrderStatusRef.current = new Map();
    }
  }, [workspaceReady]);

  // Detect genuinely new incoming POS orders and status transitions after initial Firestore hydration
  useEffect(() => {
    if (!workspaceReady) return;

    if (!hydratedRef.current) {
      knownOrderIdsRef.current = new Set(orders.map((o) => o.id));
      knownOrderStatusRef.current = new Map(orders.map((o) => [o.id, o.status]));
      hydratedRef.current = true;
      return;
    }

    const arrived = detectNewlyArrivedOrders(knownOrderIdsRef.current, orders, {
      stationFilter: prefs.stationFilter,
    });
    const statusTransitions = detectOrderStatusTransitions(knownOrderStatusRef.current, orders, {
      stationFilter: prefs.stationFilter,
    });

    const nextKnown = new Set(knownOrderIdsRef.current);
    const nextStatusMap = new Map<string, OrderStatus>();
    for (const o of orders) {
      nextKnown.add(o.id);
      nextStatusMap.set(o.id, o.status);
    }
    knownOrderIdsRef.current = nextKnown;
    knownOrderStatusRef.current = nextStatusMap;

    if (!prefs.enabled) return;

    if (arrived.length > 0) {
      const currentPerm = getBrowserNotificationPermission();
      setPermission(currentPerm);
      const resolvedPosView: 'kitchen' | 'pos' = defaultTargetView === 'pos' ? 'pos' : 'kitchen';

      for (const newOrder of arrived) {
        const payload = buildNewOrderNotificationPayload(newOrder, resolvedPosView);
        onNotifyToast(payload.title, 'info', payload.body);

        if (currentPerm === 'granted') {
          void dispatchServiceWorkerNotification(payload, { messageType: 'NEW_ORDER_ALERT' });
        }
      }

      if (prefs.soundEnabled) {
        const hasUrgent = arrived.some((o) => o.priority === 'alta');
        playOrderAlertChime(hasUrgent);
      }
    }

    if (statusTransitions.length > 0) {
      for (const transition of statusTransitions) {
        const statusLabel = formatOrderStatusTransitionLabel(transition.nextStatus);
        const loc = locationLabel(transition.order.service, transition.order.location);
        onNotifyToast(
          `Cuenta #${transition.order.number} · ${statusLabel}`,
          transition.nextStatus === 'ready' ? 'confirmed' : 'info',
          loc
        );
      }

      if (prefs.soundEnabled && prefs.soundOnStatusChange) {
        const readyTransition = statusTransitions.find((t) => t.nextStatus === 'ready');
        const targetTransition = readyTransition ?? statusTransitions[statusTransitions.length - 1];
        playOrderStatusChangeSound(targetTransition.nextStatus);
      }
    }
  }, [
    orders,
    workspaceReady,
    prefs.enabled,
    prefs.soundEnabled,
    prefs.soundOnStatusChange,
    prefs.stationFilter,
    defaultTargetView,
    onNotifyToast,
  ]);

  const updatePrefs = useCallback((patch: Partial<PushNotificationPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePushPrefs(next);
      return next;
    });
  }, []);

  const enableNotifications = useCallback(async () => {
    unlockNotificationAudio();
    const res = await requestPushNotificationPermissionAndSubscribe();
    setPermission(res.permission);
    await refreshPushStatus();

    if (res.permission === 'granted') {
      updatePrefs({ enabled: true });
      onNotifyToast(
        'Notificaciones push activadas',
        'confirmed',
        res.swActive
          ? 'El Service Worker alertará al personal cuando llegue un nuevo pedido o comanda.'
          : 'Alertas del navegador habilitadas para nuevos pedidos.'
      );
      return true;
    }

    if (res.permission === 'denied') {
      onNotifyToast(
        'Permiso de notificaciones bloqueado',
        'error',
        'Habilita las notificaciones para este sitio en la configuración de tu navegador.'
      );
      return false;
    }

    onNotifyToast(
      'Notificaciones no disponibles',
      'info',
      'Tu navegador actual no soporta notificaciones push.'
    );
    return false;
  }, [onNotifyToast, refreshPushStatus, updatePrefs]);

  const toggleEnabled = useCallback(async () => {
    if (!prefs.enabled) {
      unlockNotificationAudio();
      if (permission !== 'granted') {
        await enableNotifications();
      } else {
        updatePrefs({ enabled: true });
        onNotifyToast('Alertas de pedidos activadas.', 'confirmed');
      }
      return;
    }
    updatePrefs({ enabled: false });
    onNotifyToast('Alertas de pedidos pausadas en esta terminal.', 'info');
  }, [enableNotifications, onNotifyToast, permission, prefs.enabled, updatePrefs]);

  const setStationFilter = useCallback(
    (stationFilter: NotificationStationFilter) => {
      updatePrefs({ stationFilter });
    },
    [updatePrefs]
  );

  const toggleSound = useCallback(() => {
    const nextSound = !prefs.soundEnabled;
    updatePrefs({ soundEnabled: nextSound });
    if (nextSound) {
      unlockNotificationAudio();
      playOrderStatusChangeSound('ready');
      onNotifyToast('Alertas de audio activadas en KDS y POS.', 'confirmed');
    } else {
      onNotifyToast('Alertas de audio silenciadas en esta terminal.', 'info');
    }
  }, [onNotifyToast, prefs.soundEnabled, updatePrefs]);

  const toggleStatusSound = useCallback(() => {
    const nextStatusSound = !prefs.soundOnStatusChange;
    updatePrefs({ soundOnStatusChange: nextStatusSound });
    if (nextStatusSound && prefs.soundEnabled) {
      unlockNotificationAudio();
      playOrderStatusChangeSound('preparing');
    }
  }, [prefs.soundEnabled, prefs.soundOnStatusChange, updatePrefs]);

  const playTestSound = useCallback(() => {
    unlockNotificationAudio();
    playOrderAlertChime(false);
    onNotifyToast(
      'Audio de alerta verificado',
      'confirmed',
      'Sonarán tonos al recibir comandas nuevas y al cambiar de estado en KDS/POS.'
    );
  }, [onNotifyToast]);

  const sendTestAlert = useCallback(async () => {
    unlockNotificationAudio();
    let activePerm = getBrowserNotificationPermission();
    if (activePerm === 'default') {
      const ok = await enableNotifications();
      if (!ok) return;
      activePerm = getBrowserNotificationPermission();
    }
    if (activePerm !== 'granted') {
      onNotifyToast(
        'Activa los permisos de notificación primero.',
        'error',
        'El navegador tiene bloqueadas las notificaciones.'
      );
      return;
    }
    if (prefs.soundEnabled) {
      playOrderAlertChime(false);
    }
    const res = await sendTestOrderPushNotification();
    if (res.ok) {
      onNotifyToast(
        'Alerta push de prueba enviada',
        'confirmed',
        res.deliveredVia === 'sw-message' || res.deliveredVia === 'sw-registration'
          ? 'Emitida correctamente mediante el Service Worker.'
          : 'Emitida mediante notificación del navegador.'
      );
    } else {
      onNotifyToast('No se pudo emitir la notificación push.', 'error');
    }
  }, [enableNotifications, onNotifyToast, prefs.soundEnabled]);

  return {
    prefs,
    permission,
    swStatus,
    isNotificationsActive: prefs.enabled && permission === 'granted',
    enableNotifications,
    toggleEnabled,
    toggleSound,
    toggleStatusSound,
    playTestSound,
    setStationFilter,
    sendTestAlert,
    refreshPushStatus,
  };
}
