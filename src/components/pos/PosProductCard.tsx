import React from 'react';
import { Minus, Plus, Star, Tag } from 'lucide-react';
import type { SoftProduct } from '../../types';
import { formatMoney } from '../../storage';

interface PosProductCardProps {
  product: SoftProduct;
  qtyInCart: number;
  hasModifiers?: boolean;
  canManageModifiers?: boolean;
  isFavorite?: boolean;
  isOutOfStock?: boolean;
  displayPriceCents?: number;
  onAddProduct: (product: SoftProduct) => void;
  onDecrementByKey: (key: string) => void;
  onOpenModifiers: (product: SoftProduct) => void;
}

export const PosProductCard: React.FC<PosProductCardProps> = React.memo(
  ({
    product: p,
    qtyInCart,
    hasModifiers = false,
    canManageModifiers = false,
    isFavorite = false,
    isOutOfStock = false,
    displayPriceCents,
    onAddProduct,
    onDecrementByKey,
    onOpenModifiers,
  }) => {
    const isSelected = qtyInCart > 0;
    const isBlocked = !p.saleEnabled || isOutOfStock;
    const effectivePriceCents =
      typeof displayPriceCents === 'number' ? displayPriceCents : p.priceCents;

    return (
      <div
        className={`pos-prod-card ${isBlocked ? 'opacity-50' : ''} ${
          isSelected ? 'is-selected' : ''
        }`}
      >
        <button
          type="button"
          disabled={isBlocked}
          aria-label={
            isOutOfStock
              ? `${p.name} (Agotado)`
              : `Agregar ${p.name}${hasModifiers ? ' (seleccionar opciones)' : ''}`
          }
          onClick={() => {
            if (!isBlocked) onAddProduct(p);
          }}
          className="flex-1 w-full text-left flex flex-col justify-between gap-2 min-w-0 cursor-pointer disabled:cursor-not-allowed touch-manipulation active:scale-[0.98] transition-transform duration-120 rounded-xl"
        >
          <div className="min-w-0 w-full">
            <span className="prod-key flex items-center gap-1 w-full">
              {isFavorite && (
                <Star className="w-3 h-3 text-accent-bright fill-current shrink-0" aria-label="Favorito" />
              )}
              <span className="truncate">
                {p.key} · {p.category}
                {hasModifiers && !canManageModifiers ? ' · Opciones' : ''}
              </span>
            </span>
            <div className="prod-name">{p.name}</div>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 w-full min-w-0 pt-0.5">
            <span className={`prod-price tabular-nums whitespace-nowrap ${isOutOfStock ? 'text-danger' : ''}`}>
              {isOutOfStock
                ? 'Agotado'
                : p.saleEnabled
                ? formatMoney(effectivePriceCents)
                : 'Sin precio'}
            </span>
            {isSelected && (
              <span
                className="text-xs font-mono font-bold text-success tabular-nums shrink-0"
                aria-label={`${qtyInCart} en comanda`}
              >
                ×{qtyInCart}
              </span>
            )}
          </div>
        </button>

        <div className="mt-2 pt-2 border-t border-separator flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 w-full">
            {isSelected && (
              <button
                type="button"
                onClick={() => onDecrementByKey(p.key)}
                aria-label={`Quitar uno de ${p.name}`}
                className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] rounded-inner bg-danger/18 hover:bg-danger text-danger hover:text-white border border-danger/25 font-bold flex items-center justify-center shrink-0 touch-manipulation active:scale-95 transition-[background-color,color,transform] duration-150"
              >
                <Minus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              disabled={isBlocked}
              onClick={() => {
                if (!isBlocked) onAddProduct(p);
              }}
              aria-label={isOutOfStock ? `${p.name} agotado` : `Sumar uno de ${p.name}`}
              className="flex-1 min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] rounded-inner bg-success-surface hover:bg-success-surface-2 disabled:opacity-45 text-success border border-success/25 font-bold flex items-center justify-center gap-1 text-xs touch-manipulation active:scale-95 transition-[background-color,transform] duration-150"
            >
              {isOutOfStock ? (
                <span className="text-danger font-bold">Agotado</span>
              ) : (
                <>
                  <Plus className="w-4 h-4 shrink-0" />
                  {!isSelected && p.saleEnabled && (
                    <span className="prod-add-label">
                      {hasModifiers ? 'Elegir' : 'Agregar'}
                    </span>
                  )}
                </>
              )}
            </button>
          </div>
          {p.saleEnabled && canManageModifiers && (
            <button
              type="button"
              onClick={() => onOpenModifiers(p)}
              aria-label={`Modificar ${p.name}`}
              title="Agregar o configurar modificadores"
              className="w-full min-h-[44px] sm:min-h-[38px] px-2.5 rounded-inner bg-accent/12 hover:bg-accent text-accent-bright hover:text-label-inverse border border-accent/28 text-caption font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap touch-manipulation active:scale-[0.97] transition-[background-color,color,transform] duration-150"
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
