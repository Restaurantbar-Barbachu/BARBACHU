import React from 'react';
import { GlassSurface } from '../ui';
import { locationLabel } from '../../core';
import { formatMoney } from '../../storage';
import type { ServiceType } from '../../types';

interface PosFloatingComandaBarProps {
  itemCount: number;
  service: ServiceType;
  table: string;
  totalCents: number;
  isMutating: boolean;
  onOpenSheet: () => void;
  onSendOrder: () => void;
}

/**
 * Floating translucent comanda summary bar for mobile/tablet viewports.
 * Uses GlassSurface because it hovers directly above the scrollable catalog.
 */
export const PosFloatingComandaBar: React.FC<PosFloatingComandaBarProps> = React.memo(
  ({ itemCount, service, table, totalCents, isMutating, onOpenSheet, onSendOrder }) => {
    if (itemCount <= 0) return null;

    return (
      <GlassSurface
        variant="toolbar"
        className="xl:hidden fixed bottom-[calc(74px+env(safe-area-inset-bottom,0px))] lg:bottom-5 left-3 right-3 lg:left-[284px] lg:right-6 z-40 rounded-card px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2.5 sm:gap-3 border-accent/45"
      >
        <button
          type="button"
          onClick={onOpenSheet}
          className="min-w-0 min-h-[44px] flex-1 text-left tabular-nums touch-manipulation active:scale-[0.98] transition-transform"
        >
          <div className="text-footnote font-bold text-label-primary truncate">
            {itemCount} art. · {locationLabel(service, table)}
          </div>
          <div className="text-body font-mono font-bold text-accent-bright">
            {formatMoney(totalCents)}
          </div>
        </button>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSheet}
            className="min-h-[44px] px-3 py-1.5 rounded-inner bg-white/[0.08] text-label-primary text-footnote font-semibold whitespace-nowrap touch-manipulation active:scale-[0.97] transition-transform"
          >
            Ver Comanda
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={onSendOrder}
            className="min-h-[44px] px-4 py-1.5 rounded-inner bg-success text-label-inverse text-footnote font-bold disabled:opacity-50 whitespace-nowrap touch-manipulation active:scale-[0.97] transition-transform"
          >
            {isMutating ? 'Confirmando...' : 'Enviar'}
          </button>
        </div>
      </GlassSurface>
    );
  }
);

PosFloatingComandaBar.displayName = 'PosFloatingComandaBar';
