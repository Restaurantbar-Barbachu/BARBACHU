import React from 'react';
import { Minus, Plus, Tag } from 'lucide-react';
import type { SoftProduct } from '../../types';
import { formatMoney } from '../../storage';

interface PosProductCardProps {
  product: SoftProduct;
  qtyInCart: number;
  onAddProduct: (product: SoftProduct) => void;
  onDecrementByKey: (key: string) => void;
  onOpenModifiers: (product: SoftProduct) => void;
}

export const PosProductCard: React.FC<PosProductCardProps> = React.memo(
  ({ product: p, qtyInCart, onAddProduct, onDecrementByKey, onOpenModifiers }) => {
    return (
      <div
        className={`pos-prod-card ${!p.saleEnabled ? 'opacity-45' : ''} ${
          qtyInCart > 0 ? '!border-[#c8a84b] ring-1 ring-[#c8a84b]/40' : ''
        }`}
      >
        <button
          type="button"
          disabled={!p.saleEnabled}
          aria-label={`Agregar ${p.name}`}
          onClick={() => onAddProduct(p)}
          className="flex-1 w-full text-left flex flex-col min-w-0 cursor-pointer disabled:cursor-not-allowed active:scale-[0.98] transition-transform duration-100 rounded-lg"
        >
          <div className="min-w-0 w-full">
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <span className="prod-key flex-1 min-w-0">
                {p.key} · {p.category}
              </span>
              {qtyInCart > 0 && (
                <span className="text-xs font-mono font-bold text-[#25d366] tabular-nums shrink-0">
                  ×{qtyInCart}
                </span>
              )}
            </div>
            <div className="prod-name">{p.name}</div>
          </div>
        </button>
        <div className="mt-auto pt-2 border-t border-white/10 space-y-1.5">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <span className="prod-price truncate tabular-nums">
              {p.saleEnabled ? formatMoney(p.priceCents) : 'Sin precio'}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {qtyInCart > 0 && (
                <button
                  type="button"
                  onClick={() => onDecrementByKey(p.key)}
                  aria-label={`Quitar uno de ${p.name}`}
                  className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] rounded-xl bg-[#e05252]/20 hover:bg-[#e05252] text-[#e05252] hover:text-white font-bold flex items-center justify-center active:scale-92 transition-[background-color,color,transform] duration-120"
                >
                  <Minus className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                disabled={!p.saleEnabled}
                onClick={() => onAddProduct(p)}
                aria-label={`Sumar uno de ${p.name}`}
                className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] rounded-xl bg-[#173c34] hover:bg-[#235449] disabled:opacity-40 text-[#25d366] font-bold flex items-center justify-center text-xs active:scale-92 transition-[background-color,transform] duration-120"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
          {p.saleEnabled && (
            <button
              type="button"
              onClick={() => onOpenModifiers(p)}
              aria-label={`Modificar ${p.name}`}
              title="Agregar con modificadores"
              className="w-full min-h-[40px] sm:min-h-[36px] px-2.5 rounded-xl bg-[#c8a84b]/14 hover:bg-[#c8a84b] text-[#e8d090] hover:text-[#0a0a0b] border border-[#c8a84b]/30 text-[11px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-[background-color,color,transform] duration-120"
            >
              <Tag className="w-3.5 h-3.5 shrink-0" /> Modificar
            </button>
          )}
        </div>
      </div>
    );
  }
);

PosProductCard.displayName = 'PosProductCard';
