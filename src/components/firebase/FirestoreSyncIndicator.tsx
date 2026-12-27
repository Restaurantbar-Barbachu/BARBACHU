import React from 'react';
import {
  AlertTriangle,
  Cloud,
  CloudUpload,
  MonitorSmartphone,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import type { DerivedFirestoreSyncStatus } from '../../utils/syncStatus';

interface FirestoreSyncIndicatorProps {
  status: DerivedFirestoreSyncStatus;
  activeTerminalsCount?: number;
  inFlightLabels?: string[];
  onOpenDetails: () => void;
}

const PHASE_STYLES: Record<
  DerivedFirestoreSyncStatus['phase'],
  {
    container: string;
    dot: string;
    ping: string;
    counterZero: string;
    counterActive: string;
  }
> = {
  synced: {
    container:
      'bg-[#10241e]/95 hover:bg-[#142d26] text-[#25d366] border-[#25d366]/35 shadow-[0_0_0_1px_rgba(37,211,102,0.08)]',
    dot: 'bg-[#25d366]',
    ping: 'bg-[#25d366]',
    counterZero: 'bg-black/35 text-white/80 border-white/10',
    counterActive: 'bg-[#e5a43b]/25 text-[#ffe08a] border-[#e5a43b]/45',
  },
  syncing: {
    container:
      'bg-[#231d12]/95 hover:bg-[#2b2316] text-[#eed889] border-[#c8a84b]/50 shadow-[0_0_14px_rgba(200,168,75,0.14)]',
    dot: 'bg-[#e8d090]',
    ping: 'bg-[#e8d090]',
    counterZero: 'bg-black/35 text-[#eed889]/85 border-[#c8a84b]/25',
    counterActive: 'bg-[#c8a84b]/25 text-[#ffe69c] border-[#e8d090]/55',
  },
  offline: {
    container:
      'bg-[#261a0e]/95 hover:bg-[#312111] text-[#f2a93b] border-[#e5a43b]/50 shadow-[0_0_12px_rgba(229,164,59,0.12)]',
    dot: 'bg-[#f2a93b]',
    ping: '',
    counterZero: 'bg-black/35 text-[#f2a93b]/85 border-[#e5a43b]/25',
    counterActive: 'bg-[#e5a43b]/25 text-[#ffe08a] border-[#e5a43b]/55',
  },
  error: {
    container:
      'bg-[#2b1416]/95 hover:bg-[#38191c] text-[#ff8585] border-[#e05252]/55 shadow-[0_0_12px_rgba(224,82,82,0.16)]',
    dot: 'bg-[#e05252]',
    ping: '',
    counterZero: 'bg-black/35 text-[#ffb4b4] border-[#e05252]/30',
    counterActive: 'bg-[#e05252]/25 text-[#ffd2d2] border-[#e05252]/55',
  },
};

export const FirestoreSyncIndicator: React.FC<FirestoreSyncIndicatorProps> = ({
  status,
  activeTerminalsCount = 1,
  inFlightLabels = [],
  onOpenDetails,
}) => {
  const palette = PHASE_STYLES[status.phase];
  const hasPending = status.totalPending > 0;

  const breakdownParts: string[] = [];
  if (status.inFlightCount > 0) {
    breakdownParts.push(`${status.inFlightCount} en curso`);
  }
  if (status.cachePendingCount > 0) {
    breakdownParts.push(`${status.cachePendingCount} en caché local`);
  }
  if (status.offlineQueueCount > 0) {
    breakdownParts.push(`${status.offlineQueueCount} en cola offline`);
  }

  const tooltipLines = [
    `${status.label}: ${status.detail}`,
    hasPending
      ? `Operaciones pendientes de carga: ${status.totalPending} (${breakdownParts.join(', ')})`
      : 'Operaciones pendientes de carga: 0 (todo sincronizado)',
  ];
  if (inFlightLabels.length > 0) {
    tooltipLines.push(`Subiendo: ${inFlightLabels.slice(0, 3).join(', ')}`);
  }

  const renderPhaseIcon = () => {
    switch (status.phase) {
      case 'syncing':
        return <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />;
      case 'offline':
        return <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
      case 'error':
        return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
      case 'synced':
      default:
        return <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
    }
  };

  return (
    <button
      type="button"
      onClick={onOpenDetails}
      title={tooltipLines.join('\n')}
      aria-label={`Estado Firestore: ${status.label}. ${status.totalPending} ${
        status.totalPending === 1 ? 'operación pendiente' : 'operaciones pendientes'
      } de carga. Ver detalles de sincronización`}
      data-testid="topbar-firestore-sync-indicator"
      className={`inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[36px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e8d090]/60 ${palette.container}`}
    >
      {/* Real-time Firestore Status Segment */}
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          {palette.ping && (
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-60 ${palette.ping}`}
            />
          )}
          <span className={`relative inline-flex rounded-full h-2 w-2 ${palette.dot}`} />
        </span>
        {renderPhaseIcon()}
        <span className="hidden sm:inline xl:hidden tracking-tight">{status.shortLabel}</span>
        <span className="hidden xl:inline tracking-tight">{status.label}</span>
      </span>

      <span className="h-4 w-px bg-white/15 shrink-0" aria-hidden="true" />

      {/* Persistent Pending Uploads Counter Segment */}
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[11px] font-mono tabular-nums transition-colors shrink-0 ${
          hasPending ? palette.counterActive : palette.counterZero
        }`}
        data-testid="topbar-pending-uploads-count"
      >
        <CloudUpload
          className={`w-3.5 h-3.5 shrink-0 ${hasPending ? 'animate-pulse' : 'opacity-75'}`}
          aria-hidden="true"
        />
        <span className="font-bold leading-none">{status.totalPending}</span>
        <span className="hidden md:inline font-sans text-caption font-semibold tracking-tight opacity-85">
          pend.
        </span>
      </span>

      {/* Active Terminals Count (subtle desktop badge) */}
      <span
        className="hidden 2xl:inline-flex items-center gap-1 pl-1 border-l border-white/15 text-caption font-mono tabular-nums text-white/70 shrink-0"
        title={`${activeTerminalsCount} terminal(es) activa(s)`}
      >
        <MonitorSmartphone className="w-3 h-3 opacity-80" aria-hidden="true" />
        <span>{activeTerminalsCount}</span>
      </span>
    </button>
  );
};
