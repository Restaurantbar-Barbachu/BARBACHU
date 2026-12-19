import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Printer, X } from 'lucide-react';
import { printReceiptText } from '../../core';
import type { RestaurantConfig, Sale } from '../../types';

interface PosReceiptModalProps {
  sale: Sale | null;
  config: RestaurantConfig;
  onClose: () => void;
}

export const PosReceiptModal: React.FC<PosReceiptModalProps> = React.memo(
  ({ sale, config, onClose }) => {
    return (
      <AnimatePresence>
        {sale && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="receipt-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white/95 backdrop-blur-xl text-black rounded-[28px] max-w-sm w-full p-6 shadow-2xl border border-white/40 space-y-4"
            >
              <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                <h3 id="receipt-modal-title" className="font-bold text-base tracking-tight">
                  Ticket de Venta
                </h3>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar ticket de venta"
                  className="w-11 h-11 rounded-full bg-black/5 hover:bg-black/10 flex items-center justify-center text-gray-600 hover:text-black font-bold transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <pre
                id="printable-receipt"
                className="text-xs leading-tight font-mono bg-gray-50 p-4 rounded-2xl border border-gray-200 overflow-x-auto whitespace-pre"
              >
                {printReceiptText(sale, config)}
              </pre>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 min-h-[44px] py-2.5 rounded-2xl bg-[#173c34] hover:bg-[#28584c] text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Printer className="w-4 h-4 shrink-0" /> Imprimir Ticket (80mm)
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-gray-200 hover:bg-gray-300 text-black font-bold text-xs transition-colors whitespace-nowrap"
                >
                  Cerrar
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);

PosReceiptModal.displayName = 'PosReceiptModal';
