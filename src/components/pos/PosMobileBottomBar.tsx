import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ChefHat, DollarSign, LayoutDashboard, Receipt, UtensilsCrossed } from 'lucide-react';
import { GlassSurface } from '../ui';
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
    const [minimized, setMinimized] = useState(false);

    // Expand immediately when switching views
    useEffect(() => {
      setMinimized(false);
    }, [view]);

    // SwiftUI-style .tabBarMinimizeBehavior(.onScrollDown)
    useEffect(() => {
      if (typeof window === 'undefined') return;
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) return;

      let lastScrollY = 0;
      let rafId = 0;

      const handleScroll = (target: EventTarget | null) => {
        if (rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          const el =
            target && target !== document && target !== window && 'scrollTop' in target
              ? (target as HTMLElement)
              : null;
          const currentY = el ? el.scrollTop : window.scrollY || document.documentElement.scrollTop || 0;
          const delta = currentY - lastScrollY;
          if (currentY <= 36) {
            setMinimized(false);
          } else if (delta > 14) {
            setMinimized(true);
          } else if (delta < -10) {
            setMinimized(false);
          }
          lastScrollY = currentY;
        });
      };

      const onWindowScroll = () => handleScroll(window);
      const onCaptureScroll = (e: Event) => {
        const node = e.target as HTMLElement | null;
        if (node && node.classList?.contains('pos-content')) {
          handleScroll(node);
        }
      };

      window.addEventListener('scroll', onWindowScroll, { passive: true });
      document.addEventListener('scroll', onCaptureScroll, { passive: true, capture: true });
      return () => {
        window.removeEventListener('scroll', onWindowScroll);
        document.removeEventListener('scroll', onCaptureScroll, { capture: true });
        if (rafId) window.cancelAnimationFrame(rafId);
      };
    }, []);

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
        className={`pos-mobile-bar ${minimized ? 'is-minimized' : ''}`}
        aria-label="Navegación principal móvil"
      >
        <GlassSurface
          variant="nav"
          className="pos-mobile-bar-inner"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))` }}
        >
          {items.map(({ id, label, Icon, count, countTone }) => {
            const active = view === id;
            const toneClass =
              countTone === 'green'
                ? 'bg-success text-label-inverse'
                : countTone === 'amber'
                ? 'bg-warning text-label-inverse'
                : 'bg-accent text-label-inverse';

            return (
              <motion.button
                key={id}
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={{ duration: 0.12, ease: [0.23, 1, 0.32, 1] }}
                className={`pos-mobile-btn relative ${active ? 'active' : ''}`}
                aria-label={label}
                onClick={() => {
                  setMinimized(false);
                  onSelectView(id);
                }}
                aria-current={active ? 'page' : undefined}
              >
                {active && (
                  <motion.span
                    layoutId="pos-mobile-active-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-[calc(var(--radius-sheet)-5px)] bg-accent/15 border border-accent/30 shadow-[inset_0_1px_0_rgba(232,208,144,0.18)] pointer-events-none"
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
                      className={`absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-pill text-caption font-bold leading-none flex items-center justify-center tabular-nums shadow-sm ${toneClass}`}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </span>
                <span className="pos-mobile-btn-label relative text-caption leading-tight tracking-[-0.01em] truncate max-w-full">
                  {label}
                </span>
              </motion.button>
            );
          })}
        </GlassSurface>
      </nav>
    );
  }
);

PosMobileBottomBar.displayName = 'PosMobileBottomBar';
