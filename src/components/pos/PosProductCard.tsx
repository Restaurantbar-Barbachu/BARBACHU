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
    const isSelected = qtyInCart > 0;
    return (
      <div
        className={`pos-prod-card ${!p.saleEnabled ? 'opacity-45' : ''} ${
          isSelected ? 'is-selected' : ''
        }`}
      >
        <button
          type="button"
          disabled={!p.saleEnabled}
          aria-label={`Agregar ${p.name}`}
          onClick={() => onAddProduct(p)}
          className="flex-1 w-full text-left flex flex-col justify-between gap-2 min-w-0 cursor-pointer disabled:cursor-not-allowed touch-manipulation active:scale-[0.98] transition-transform duration-120 rounded-xl"
        >
          <div className="min-w-0 w-full">
            <span className="prod-key block w-full">
              {p.key} · {p.category}
            </span>
            <div className="prod-name">{p.name}</div>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 w-full min-w-0 pt-0.5">
            <span className="prod-price tabular-nums whitespace-nowrap">
              {p.saleEnabled ? formatMoney(p.priceCents) : 'Sin precio'}
            </span>
            {isSelected && (
              <span
                className="text-xs font-mono font-bold text-[#25d366] tabular-nums shrink-0"
                aria-label={`${qtyInCart} en comanda`}
              >
                ×{qtyInCart}
              </span>
            )}
          </div>
        </button>

        <div className="mt-2 pt-2 border-t border-white/[0.08] flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 w-full">
            {isSelected && (
              <button
                type="button"
                onClick={() => onDecrementByKey(p.key)}
                aria-label={`Quitar uno de ${p.name}`}
                className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl bg-danger/18 hover:bg-danger text-[#ff8484] hover:text-white border border-danger/25 font-bold flex items-center justify-center shrink-0 touch-manipulation active:scale-95 transition-[background-color,color,transform] duration-150"
              >
                <Minus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              disabled={!p.saleEnabled}
              onClick={() => onAddProduct(p)}
              aria-label={`Sumar uno de ${p.name}`}
              className="flex-1 min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl bg-success-surface hover:bg-[#235449] disabled:opacity-40 text-[#48e582] border border-[#25d366]/25 font-bold flex items-center justify-center gap-1 text-xs touch-manipulation active:scale-95 transition-[background-color,transform] duration-150"
            >
              <Plus className="w-4 h-4 shrink-0" />
              {!isSelected && p.saleEnabled && (
                <span className="prod-add-label">Agregar</span>
              )}
            </button>
          </div>
          {p.saleEnabled && (
            <button
              type="button"
              onClick={() => onOpenModifiers(p)}
              aria-label={`Modificar ${p.name}`}
              title="Agregar con modificadores"
              className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-xl bg-accent/12 hover:bg-accent text-accent-bright hover:text-label-inverse border border-accent/28 text-[11.5px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap touch-manipulation active:scale-[0.97] transition-[background-color,color,transform] duration-150"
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
