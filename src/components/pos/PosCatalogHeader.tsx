import React from 'react';
import { Settings } from 'lucide-react';
import { IconButton, ToolbarGroup, ToolbarSpacer } from '../ui';

interface PosCatalogHeaderProps {
  title: string;
  count: number;
  showReset: boolean;
  resetLabel: string;
  onReset: () => void;
  canViewAdmin: boolean;
  onOpenAdmin: () => void;
}

export const PosCatalogHeader: React.FC<PosCatalogHeaderProps> = React.memo(
  ({ title, count, showReset, resetLabel, onReset, canViewAdmin, onOpenAdmin }) => (
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-footnote text-label-secondary">
      <span className="font-semibold truncate min-w-0 tabular-nums">
        {title} ({count})
      </span>
      <div className="flex items-center shrink-0">
        {(showReset || canViewAdmin) && (
          <ToolbarGroup
            mode="text"
            spacing="compact"
            ariaLabel="Acciones del catálogo"
          >
            {showReset && (
              <button
                type="button"
                onClick={onReset}
                className="min-h-[40px] inline-flex items-center px-2.5 rounded-inner text-footnote font-bold text-success hover:underline touch-manipulation active:scale-[0.97] transition-transform"
              >
                {resetLabel}
              </button>
            )}
            {canViewAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="min-h-[40px] inline-flex items-center px-2.5 rounded-inner text-footnote text-accent-bright hover:underline font-semibold touch-manipulation active:scale-[0.97] transition-transform"
              >
                Administrar
              </button>
            )}
          </ToolbarGroup>
        )}
        {canViewAdmin && (
          <>
            <ToolbarSpacer size="fixed" />
            <ToolbarGroup
              mode="icons"
              spacing="compact"
              ariaLabel="Acceso rápido a administración"
            >
              <IconButton
                aria-label="Abrir configuración de administración"
                onClick={onOpenAdmin}
              >
                <Settings className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            </ToolbarGroup>
          </>
        )}
      </div>
    </div>
  )
);

PosCatalogHeader.displayName = 'PosCatalogHeader';
