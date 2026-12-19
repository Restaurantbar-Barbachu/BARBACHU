import React from 'react';
import { ChefHat, DollarSign, LayoutDashboard, Receipt, UtensilsCrossed } from 'lucide-react';
import type { PosViewRoute } from '../EmployeePinAuthPanel';

interface PosMobileBottomBarProps {
  view: PosViewRoute;
  onSelectView: (view: PosViewRoute) => void;
  canViewPos: boolean;
  canViewTables: boolean;
  canViewKitchen: boolean;
  canViewCash: boolean;
}

export const PosMobileBottomBar: React.FC<PosMobileBottomBarProps> = React.memo(
  ({ view, onSelectView, canViewPos, canViewTables, canViewKitchen, canViewCash }) => {
    return (
      <nav
        className="pos-mobile-bar flex items-center justify-around"
        aria-label="Navegación principal móvil"
      >
        <button
          type="button"
          className={`pos-mobile-btn flex-1 ${view === 'dashboard' ? 'active' : ''}`}
          onClick={() => onSelectView('dashboard')}
          aria-current={view === 'dashboard' ? 'page' : undefined}
        >
          <LayoutDashboard className="w-[20px] h-[20px]" strokeWidth={view === 'dashboard' ? 2.25 : 1.75} />
          <span>Resumen</span>
        </button>
        {canViewPos && (
          <button
            type="button"
            className={`pos-mobile-btn flex-1 ${view === 'pos' ? 'active' : ''}`}
            onClick={() => onSelectView('pos')}
            aria-current={view === 'pos' ? 'page' : undefined}
          >
            <Receipt className="w-[20px] h-[20px]" strokeWidth={view === 'pos' ? 2.25 : 1.75} />
            <span>Comanda</span>
          </button>
        )}
        {canViewTables && (
          <button
            type="button"
            className={`pos-mobile-btn flex-1 ${view === 'tables' ? 'active' : ''}`}
            onClick={() => onSelectView('tables')}
            aria-current={view === 'tables' ? 'page' : undefined}
          >
            <UtensilsCrossed className="w-[20px] h-[20px]" strokeWidth={view === 'tables' ? 2.25 : 1.75} />
            <span>Mesas</span>
          </button>
        )}
        {canViewKitchen && (
          <button
            type="button"
            className={`pos-mobile-btn flex-1 ${view === 'kitchen' ? 'active' : ''}`}
            onClick={() => onSelectView('kitchen')}
            aria-current={view === 'kitchen' ? 'page' : undefined}
          >
            <ChefHat className="w-[20px] h-[20px]" strokeWidth={view === 'kitchen' ? 2.25 : 1.75} />
            <span>Cocina</span>
          </button>
        )}
        {canViewCash && (
          <button
            type="button"
            className={`pos-mobile-btn flex-1 ${view === 'cash' ? 'active' : ''}`}
            onClick={() => onSelectView('cash')}
            aria-current={view === 'cash' ? 'page' : undefined}
          >
            <DollarSign className="w-[20px] h-[20px]" strokeWidth={view === 'cash' ? 2.25 : 1.75} />
            <span>Caja</span>
          </button>
        )}
      </nav>
    );
  }
);

PosMobileBottomBar.displayName = 'PosMobileBottomBar';
