import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloudUpload, Download, RefreshCw, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePwaStatus';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  getQueuedOrderOpsCount,
  OFFLINE_QUEUE_EVENT,
  subscribeQueueUpdates,
} from '../../lib/offlineOrderQueue';
import {
  applyPendingServiceWorkerUpdate,
  getActiveOrderDraftState,
  hasPendingSwUpdate,
  shouldDeferSwReload,
  SW_ORDER_STATE_EVENT,
  SW_UPDATE_EVENT,
} from '../../utils/swUpdate';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [queuedCount, setQueuedCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    void getQueuedOrderOpsCount().then((c) => {
      if (active) setQueuedCount(c);
    });
    const unsub = subscribeQueueUpdates((ops) => {
      if (active) setQueuedCount(ops.length);
    });
    const onQueueEvent = () => {
      void getQueuedOrderOpsCount().then((c) => {
        if (active) setQueuedCount(c);
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueEvent);
    }
    return () => {
      active = false;
      unsub();
      if (typeof window !== 'undefined') {
        window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueEvent);
      }
    };
  }, []);

  if (isOnline && queuedCount === 0) return null;

  if (isOnline && queuedCount > 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="w-full bg-success-surface/95 backdrop-blur-xl border-b border-accent/45 px-3 py-1.5 flex items-center justify-center gap-2.5 text-xs font-semibold text-accent-bright text-center"
      >
        <CloudUpload className="w-3.5 h-3.5 text-[#c8a84b] shrink-0" />
        <span className="tabular-nums">
          Sincronizando {queuedCount} comanda{queuedCount === 1 ? '' : 's'} pendiente{queuedCount === 1 ? '' : 's'}...
        </span>
        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('barbachu:request-queue-flush'));
            }
          }}
          className="min-h-[40px] px-3.5 rounded-xl bg-accent/20 hover:bg-accent/35 border border-accent/40 text-accent-bright text-xs font-bold touch-manipulation active:scale-95 transition-transform whitespace-nowrap"
        >
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-[#1a160c]/95 backdrop-blur-xl border-b border-warning/40 px-3 py-1.5 flex items-center justify-center gap-2 text-xs font-semibold text-accent-bright text-center"
    >
      <WifiOff className="w-3.5 h-3.5 text-warning shrink-0" />
      <span className="tabular-nums">
        {queuedCount > 0
          ? `Sin conexión · ${queuedCount} comanda${queuedCount === 1 ? '' : 's'} guardada${queuedCount === 1 ? '' : 's'} en cola local`
          : 'Sin conexión · Trabajando con caché local'}
      </span>
    </div>
  );
};

export const SwUpdateBanner: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(() => hasPendingSwUpdate());
  const [hasActiveOrder, setHasActiveOrder] = useState<boolean>(() =>
    shouldDeferSwReload(getActiveOrderDraftState())
  );
  const [dismissed, setDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUpdate = () => {
      setUpdateAvailable(true);
      setHasActiveOrder(shouldDeferSwReload(getActiveOrderDraftState()));
      setDismissed(false);
    };
    const onOrderState = () => {
      setHasActiveOrder(shouldDeferSwReload(getActiveOrderDraftState()));
    };
    window.addEventListener(SW_UPDATE_EVENT, onUpdate);
    window.addEventListener(SW_ORDER_STATE_EVENT, onOrderState);
    return () => {
      window.removeEventListener(SW_UPDATE_EVENT, onUpdate);
      window.removeEventListener(SW_ORDER_STATE_EVENT, onOrderState);
    };
  }, []);

  if (!updateAvailable || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-surface-elevated border-b border-accent/45 px-3 py-2 flex flex-wrap items-center justify-center gap-2.5 text-xs text-label-primary"
    >
      <RefreshCw className="w-3.5 h-3.5 text-accent-bright shrink-0" />
      <span className="font-medium text-center">
        {hasActiveOrder
          ? 'Nueva versión lista · Envía o cobra tu comanda actual antes de actualizar.'
          : 'Hay una actualización lista para Barbachu POS.'}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={hasActiveOrder}
          onClick={() => {
            applyPendingServiceWorkerUpdate();
          }}
          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-accent hover:bg-accent-bright text-label-inverse font-bold text-xs disabled:opacity-45 touch-manipulation active:scale-[0.97] transition-[background-color,transform] whitespace-nowrap"
        >
          {hasActiveOrder ? 'Esperando comanda' : 'Actualizar ahora'}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Posponer actualización"
          className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-white/15 bg-white/[0.05] text-[rgba(240,230,211,0.78)] hover:text-white text-xs touch-manipulation active:scale-[0.97] transition-[color,transform] whitespace-nowrap"
        >
          Después
        </button>
      </div>
    </div>
  );
};

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  useDialogA11y(showInstallGuide, () => setShowInstallGuide(false));

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Instalar App"
        className={
          compact
            ? 'min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] text-accent-bright border border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 whitespace-nowrap shrink-0'
            : 'w-full min-h-[44px] py-2 px-3 rounded-2xl border border-accent/35 bg-[#1a1b1f] text-accent-bright text-xs font-bold hover:bg-accent/15 transition-colors flex items-center justify-center gap-2 whitespace-nowrap'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        {compact ? (
          <>
            <span className="sm:hidden">Instalar</span>
            <span className="hidden sm:inline">Instalar App</span>
          </>
        ) : (
          <span>Instalar App</span>
        )}
      </button>
    );
  }

  if (isIOS || isAndroid) {
    const labelFull = isIOS ? 'Instalar en iOS' : 'Instalar en Android';
    return (
      <>
        <button
          type="button"
          onClick={() => setShowInstallGuide(true)}
          aria-label={labelFull}
          className={
            compact
              ? 'min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] text-accent-bright border border-white/15 text-xs font-semibold inline-flex items-center gap-1.5 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 whitespace-nowrap shrink-0'
              : 'w-full min-h-[44px] py-2 px-3 rounded-2xl border border-white/15 bg-white/[0.04] text-accent-bright text-xs font-semibold hover:bg-white/[0.1] transition-colors flex items-center justify-center gap-2 whitespace-nowrap'
          }
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          {compact ? (
            <>
              <span className="sm:hidden">Instalar</span>
              <span className="hidden sm:inline">{labelFull}</span>
            </>
          ) : (
            <span>{labelFull}</span>
          )}
        </button>

        {showInstallGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pwa-install-title"
              className="fixed inset-0 z-[100] flex items-center justify-center ios-scrim p-4 overflow-y-auto"
              onClick={() => setShowInstallGuide(false)}
            >
              <div
                className="w-full max-w-sm ios-glass-modal p-6 space-y-4 text-left my-auto max-h-[90dvh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 id="pwa-install-title" className="font-serif text-lg font-bold text-white">
                    {isIOS ? 'Instalar Barbachu en iPhone / iPad' : 'Instalar Barbachu en Android'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowInstallGuide(false)}
                    aria-label="Cerrar guía de instalación"
                    className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-label-primary shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {isIOS ? (
                  <ol className="space-y-2 text-xs text-[rgba(240,230,211,0.82)] leading-relaxed list-decimal list-inside">
                    <li>
                      Abre esta página en <strong className="text-white">Safari</strong> y toca el botón{' '}
                      <strong className="text-white">Compartir</strong>.
                    </li>
                    <li>
                      Desliza hacia abajo y selecciona{' '}
                      <strong className="text-accent-bright">Agregar a inicio</strong>.
                    </li>
                    <li>
                      Confirma en <strong className="text-white">Agregar</strong> para abrir Barbachu en pantalla completa.
                    </li>
                  </ol>
                ) : (
                  <ol className="space-y-2 text-xs text-[rgba(240,230,211,0.82)] leading-relaxed list-decimal list-inside">
                    <li>
                      Abre el menú <strong className="text-white">⋮</strong> de Chrome en la esquina superior derecha.
                    </li>
                    <li>
                      Selecciona <strong className="text-accent-bright">Instalar aplicación</strong> o{' '}
                      <strong className="text-accent-bright">Agregar a pantalla principal</strong>.
                    </li>
                    <li>
                      Confirma para acceder como app independiente con soporte offline.
                    </li>
                  </ol>
                )}
                <button
                  type="button"
                  onClick={() => setShowInstallGuide(false)}
                  className="w-full min-h-[44px] rounded-2xl bg-accent hover:bg-accent-bright text-label-inverse text-xs font-bold transition-colors"
                >
                  Entendido
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};
