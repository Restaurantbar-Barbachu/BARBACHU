import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, RefreshCw, WifiOff, X } from 'lucide-react';
import type { UseFirestoreHealthResult } from '../../hooks/useFirestoreHealth';
import { formatLatencyMs } from '../../utils/firestoreHealth';

interface FirestoreHealthBannerProps {
  health: UseFirestoreHealthResult;
  className?: string;
}

export const FirestoreHealthBanner: React.FC<FirestoreHealthBannerProps> = ({
  health,
  className = '',
}) => {
  const shouldShow = health.status !== 'healthy' && !health.dismissed;
  const isOffline = health.status === 'offline';
  const latencyLabel = formatLatencyMs(health.latencyMs);

  return (
    <AnimatePresence initial={false}>
      {shouldShow && (
        <motion.div
          key={`fs-health-${health.status}`}
          role={isOffline ? 'alert' : 'status'}
          aria-live={isOffline ? 'assertive' : 'polite'}
          initial={{ opacity: 0, y: -8, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.985 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          data-testid="firestore-health-banner"
          className={`w-full rounded-2xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-left backdrop-blur-xl shadow-lg ${
            isOffline
              ? 'bg-[#2a1518]/92 border-[#e05252]/45 text-[#ffd9d9]'
              : 'bg-[#251d10]/92 border-[#e5a43b]/45 text-[#f7e3b5]'
          } ${className}`}
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                isOffline
                  ? 'bg-[#e05252]/20 text-[#ff8a8a]'
                  : 'bg-[#e5a43b]/20 text-[#ffe08a]'
              }`}
              aria-hidden="true"
            >
              {isOffline ? (
                <WifiOff className="w-4 h-4" />
              ) : (
                <Activity className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-xs font-bold leading-snug">{health.title}</span>
                {latencyLabel && (
                  <span className="text-[11px] font-mono tabular-nums opacity-90">
                    · {latencyLabel}
                  </span>
                )}
              </div>
              <p className="text-[11px] opacity-85 leading-snug mt-0.5 break-words">
                {health.detail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              disabled={health.isChecking}
              onClick={() => void health.recheck()}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap ${
                isOffline
                  ? 'bg-[#e05252]/25 hover:bg-[#e05252]/35 text-white border border-[#e05252]/40'
                  : 'bg-[#e5a43b]/20 hover:bg-[#e5a43b]/30 text-[#ffe6a3] border border-[#e5a43b]/40'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${health.isChecking ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{health.isChecking ? 'Midiendo...' : 'Verificar'}</span>
            </button>
            {!isOffline && (
              <button
                type="button"
                onClick={health.dismiss}
                aria-label="Ocultar aviso de latencia"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#f0e6d3]/80 hover:text-white flex items-center justify-center transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
