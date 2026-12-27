import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { OrderItem } from '../../types';
import { formatMoney } from '../../storage';
import { GlassSurface, IconButton } from '../ui';

interface PosComandaSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  items: OrderItem[];
  totalCents: number;
  onSendOrder: () => void;
  isMutating: boolean;
}

export const PosComandaSheet: React.FC<PosComandaSheetProps> = React.memo(
  ({ open, onClose, title, items, totalCents, onSendOrder, isMutating }) => {
    return (
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="xl:hidden fixed inset-0 z-50 ios-scrim flex items-end justify-center"
            role="dialog"
            aria-modal="true"
            aria-label="Resumen rápido de comanda"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl"
            >
              <GlassSurface
                variant="sheet"
                className="w-full max-h-[82dvh] flex flex-col pb-[calc(14px+env(safe-area-inset-bottom,0px))]"
              >
                <div className="pt-3 pb-2 px-5 shrink-0">
                  <div className="w-10 h-1.5 rounded-pill bg-white/20 mx-auto mb-3" />
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-headline font-bold text-label-primary truncate">{title}</h3>
                      <p className="text-footnote text-label-secondary tabular-nums">
                        {items.reduce((s, i) => s + i.qty, 0)} artículos · {formatMoney(totalCents)}
                      </p>
                    </div>
                    <IconButton
                      aria-label="Cerrar hoja de comanda"
                      onClick={onClose}
                    >
                      <X className="w-4 h-4" />
                    </IconButton>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-2 space-y-2">
                  {items.map((item, idx) => {
                    const mods = item.modifiers || item.modificadores || [];
                    const modTotal = mods.reduce((s, m) => s + (Number(m.priceCents) || 0), 0);
                    const lineTotal = ((Number(item.priceCents) || 0) + modTotal) * item.qty;
                    return (
                      <div
                        key={item.lineId || `${item.key}-${idx}`}
                        className="flex items-start justify-between gap-3 py-2.5 border-b border-separator"
                      >
                        <div className="min-w-0">
                          <div className="text-body font-semibold text-label-primary truncate">
                            {item.qty}× {item.name}
                          </div>
                          {mods.length > 0 && (
                            <div className="text-footnote text-accent-bright/90 truncate">
                              {mods.map((m) => m.name).join(' · ')}
                            </div>
                          )}
                          {item.note && (
                            <div className="text-footnote text-label-secondary italic truncate">
                              {item.note}
                            </div>
                          )}
                        </div>
                        <span className="text-body font-mono font-bold text-accent-bright tabular-nums shrink-0">
                          {formatMoney(lineTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="px-5 pt-3 border-t border-separator flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      document
                        .getElementById('pos-comanda-panel')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="min-h-[48px] px-4 rounded-inner bg-white/[0.08] text-label-primary text-footnote font-semibold whitespace-nowrap touch-manipulation active:scale-[0.98] transition-transform"
                  >
                    Editar todo
                  </button>
                  <button
                    type="button"
                    disabled={isMutating || items.length === 0}
                    onClick={() => {
                      onClose();
                      onSendOrder();
                    }}
                    className="flex-1 min-h-[48px] px-4 rounded-inner bg-success text-label-inverse text-body font-bold disabled:opacity-50 whitespace-nowrap touch-manipulation active:scale-[0.98] transition-transform"
                  >
                    {isMutating ? 'Confirmando...' : `Enviar · ${formatMoney(totalCents)}`}
                  </button>
                </div>
              </GlassSurface>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);

PosComandaSheet.displayName = 'PosComandaSheet';
