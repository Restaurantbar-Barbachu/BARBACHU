import React from 'react';
import { motion } from 'framer-motion';
import { ChefHat, DollarSign, LayoutDashboard, Receipt, UtensilsCrossed } from 'lucide-react';
import type { PosViewRoute } from './EmployeePinAuthPanel';

interface PosMobileBottomBarProps {
  view: PosViewRoute;
  onSelectView: (view: PosViewRoute) => void;
  canViewPos: boolean;
  canViewTables: boolean;
  canViewKitchen: boolean;
  canViewCash: boolean;
  openOrdersCount?: number;
  readyKitchenCount?: number;
  queuedOpsCount?: number;
}

interface NavTabItem {
  id: PosViewRoute;
  label: string;
  Icon: React.FC<{ className?: string; strokeWidth?: number }>;
  count?: number;
  countTone?: 'gold' | 'green' | 'amber';
}

export const PosMobileBottomBar: React.FC<PosMobileBottomBarProps> = React.memo(
  ({
    view,
    onSelectView,
    canViewPos,
    canViewTables,
    canViewKitchen,
    canViewCash,
    openOrdersCount = 0,
    readyKitchenCount = 0,
    queuedOpsCount = 0,
  }) => {
    const items: NavTabItem[] = [
      { id: 'dashboard', label: 'Resumen', Icon: LayoutDashboard },
    ];
    if (canViewPos) {
      items.push({
        id: 'pos',
        label: 'Comanda',
        Icon: Receipt,
        count: queuedOpsCount > 0 ? queuedOpsCount : undefined,
        countTone: 'amber',
      });
    }
    if (canViewTables) {
      items.push({
        id: 'tables',
        label: 'Mesas',
        Icon: UtensilsCrossed,
        count: openOrdersCount > 0 ? openOrdersCount : undefined,
        countTone: 'gold',
      });
    }
    if (canViewKitchen) {
      items.push({
        id: 'kitchen',
        label: 'Cocina',
        Icon: ChefHat,
        count: readyKitchenCount > 0 ? readyKitchenCount : undefined,
        countTone: 'green',
      });
    }
    if (canViewCash) {
      items.push({
        id: 'cash',
        label: 'Caja',
        Icon: DollarSign,
      });
    }

    return (
      <nav
        className="pos-mobile-bar"
        aria-label="Navegación principal móvil"
      >
        <div
          className="pos-mobile-bar-inner"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))` }}
        >
          {items.map(({ id, label, Icon, count, countTone }) => {
            const active = view === id;
            const toneClass =
              countTone === 'green'
                ? 'bg-[#25d366] text-[#0a0a0b]'
                : countTone === 'amber'
                ? 'bg-[#e5a43b] text-[#0a0a0b]'
                : 'bg-[#c8a84b] text-[#0a0a0b]';

            return (
              <motion.button
                key={id}
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={{ duration: 0.12, ease: [0.23, 1, 0.32, 1] }}
                className={`pos-mobile-btn relative ${active ? 'active' : ''}`}
                onClick={() => onSelectView(id)}
                aria-current={active ? 'page' : undefined}
              >
                {active && (
                  <motion.span
                    layoutId="pos-mobile-active-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-[20px] bg-[#c8a84b]/16 border border-[#c8a84b]/30 shadow-[inset_0_1px_0_rgba(232,208,144,0.18)] pointer-events-none"
                    aria-hidden="true"
                  />
                )}
                <span className="relative flex items-center justify-center">
                  <Icon
                    className="w-[21px] h-[21px]"
                    strokeWidth={active ? 2.25 : 1.7}
                  />
                  {typeof count === 'number' && count > 0 && (
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9.5px] font-bold leading-none flex items-center justify-center tabular-nums shadow-sm ${toneClass}`}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </span>
                <span className="relative text-[10.5px] leading-tight tracking-[-0.01em] truncate max-w-full">
                  {label}
                </span>
              </motion.button>
            );
          })}
        </div>
      </nav>
    );
  }
);

PosMobileBottomBar.displayName = 'PosMobileBottomBar';
