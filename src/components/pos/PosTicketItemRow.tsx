import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Copy, Edit3, SlidersHorizontal, X } from 'lucide-react';
import type { OrderItem } from '../../types';
import { formatMoney } from '../../storage';
import { SwipeToDeleteRow } from '../common/SwipeToDeleteRow';

function modifiersTotalCents(item: OrderItem): number {
  const mods = item.modifiers || item.modificadores || [];
  return mods.reduce((s, m) => s + (Number(m.priceCents) || 0), 0);
}

function unitTotalCents(item: OrderItem): number {
  return (Number(item.priceCents) || 0) + modifiersTotalCents(item);
}

function lineTotalCents(item: OrderItem): number {
  return unitTotalCents(item) * (Number(item.qty) || 1);
}

interface PosTicketItemRowProps {
  item: OrderItem;
  index: number;
  isOrderMutating: boolean;
  onCancelItem: (targetId: string) => void;
  onUpdateQty: (targetId: string, delta: number) => void;
  onRemoveModifier: (targetId: string, modIndex: number) => void;
  onEditFields: (
    targetId: string,
    fields: { pricePesos: number; qty: number; station: 'cocina' | 'barra' }
  ) => boolean;
  onOpenModifiers: (item: OrderItem, index: number) => void;
  onEditNote: (targetId: string) => void;
  onDuplicateItem: (targetId: string) => void;
  canEditPrice?: boolean;
}

export const PosTicketItemRow: React.FC<PosTicketItemRowProps> = React.memo(
  ({
    item,
    index,
    isOrderMutating,
    onCancelItem,
    onUpdateQty,
    onRemoveModifier,
    onEditFields,
    onOpenModifiers,
    onEditNote,
    onDuplicateItem,
    canEditPrice = true,
  }) => {
    const targetId = item.lineId || item.key;
    const [isEditingFields, setIsEditingFields] = useState(false);
    const [editLinePrice, setEditLinePrice] = useState<string>(() => String(item.priceCents / 100));
    const [editLineQty, setEditLineQty] = useState<string>(() => String(item.qty));
    const [editLineStation, setEditLineStation] = useState<'cocina' | 'barra'>(item.station || 'cocina');

    const toggleEditFields = () => {
      if (isEditingFields) {
        setIsEditingFields(false);
      } else {
        setEditLinePrice(String(item.priceCents / 100));
        setEditLineQty(String(item.qty));
        setEditLineStation(item.station || 'cocina');
        setIsEditingFields(true);
      }
    };

    const mods = item.modifiers || item.modificadores || [];

    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
      >
        <SwipeToDeleteRow
          itemName={item.name}
          onDelete={() => onCancelItem(targetId)}
          disabled={isOrderMutating}
          deleteLabel="Eliminar"
        >
          <div className="p-3 rounded-2xl bg-[#131418] border border-white/10 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white leading-snug">{item.name}</div>
                <div className="text-xs text-[rgba(240,230,211,0.68)] tabular-nums mt-0.5">
                  {modifiersTotalCents(item) > 0
                    ? `${formatMoney(item.priceCents)} + ${formatMoney(modifiersTotalCents(item))} extras = ${formatMoney(unitTotalCents(item))} c/u`
                    : `${formatMoney(item.priceCents)} c/u`}{' '}
                  · {(item.station || 'cocina').toUpperCase()}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateQty(targetId, -1)}
                  aria-label={`Restar uno de ${item.name}`}
                  className="min-w-[42px] min-h-[42px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-white text-base font-bold flex items-center justify-center active:scale-92 transition-[background-color,transform] duration-120"
                >
                  −
                </button>
                <span className="font-bold text-sm text-white min-w-[22px] text-center tabular-nums">
                  {item.qty}
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateQty(targetId, 1)}
                  aria-label={`Sumar uno de ${item.name}`}
                  className="min-w-[42px] min-h-[42px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-white text-base font-bold flex items-center justify-center active:scale-92 transition-[background-color,transform] duration-120"
                >
                  +
                </button>
              </div>
            </div>

            {mods.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {mods.map((mod, mi) => (
                  <span
                    key={`${mod.name}-${mi}`}
                    className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-[#c8a84b]/15 text-[#e8d090] text-caption font-semibold border border-[#c8a84b]/30"
                  >
                    <span>
                      {mod.name} {mod.priceCents > 0 ? `(+${formatMoney(mod.priceCents)})` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveModifier(targetId, mi)}
                      aria-label={`Quitar modificador ${mod.name}`}
                      title={`Quitar ${mod.name}`}
                      className="w-8 h-8 -my-1 rounded-full hover:bg-[#e05252]/30 text-[#e8d090] hover:text-white flex items-center justify-center active:scale-90 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {item.note && (
              <div className="text-xs text-[#e8d090] bg-white/[0.04] px-2.5 py-1 rounded-xl">
                Nota: {item.note}
              </div>
            )}

            {isEditingFields && (
              <div className="p-2.5 rounded-xl bg-[#16191f] border border-[#c8a84b]/40 space-y-2 text-[11px]">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[rgba(240,230,211,0.68)] mb-0.5 font-semibold">
                      {canEditPrice ? 'Precio ($)' : 'Precio (Admin)'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={editLinePrice}
                      disabled={!canEditPrice}
                      onChange={(e) => setEditLinePrice(e.target.value)}
                      className="w-full min-h-[34px] px-2 py-1 rounded-lg bg-[#0a0a0b] border border-white/15 text-white font-mono tabular-nums disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-[rgba(240,230,211,0.68)] mb-0.5 font-semibold">
                      Cantidad
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="99"
                      value={editLineQty}
                      onChange={(e) => setEditLineQty(e.target.value)}
                      className="w-full min-h-[34px] px-2 py-1 rounded-lg bg-[#0a0a0b] border border-white/15 text-white font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[rgba(240,230,211,0.68)] mb-0.5 font-semibold">
                      Estación
                    </label>
                    <select
                      value={editLineStation}
                      onChange={(e) => setEditLineStation(e.target.value as 'cocina' | 'barra')}
                      className="w-full min-h-[34px] px-2 py-1 rounded-lg bg-[#0a0a0b] border border-white/15 text-white font-semibold"
                    >
                      <option value="cocina">Cocina</option>
                      <option value="barra">Barra</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingFields(false)}
                    className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white/[0.06] text-white font-semibold"
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ok = onEditFields(targetId, {
                        pricePesos: canEditPrice ? Number(editLinePrice) : item.priceCents / 100,
                        qty: Number(editLineQty),
                        station: editLineStation,
                      });
                      if (ok) setIsEditingFields(false);
                    }}
                    className="min-h-[30px] px-3 py-1 rounded-lg bg-[#c8a84b] text-[#0a0a0b] font-bold"
                  >
                    Aplicar
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-1.5 border-t border-white/10 text-[11px] gap-1.5">
              <div className="flex flex-wrap items-center gap-x-1 gap-y-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenModifiers(item, index)}
                  title="Modificar extras y preparación"
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-xl text-[#c8a84b] hover:bg-[#c8a84b]/10 font-semibold inline-flex items-center gap-1 whitespace-nowrap active:scale-95 transition-transform"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" /> Mods
                </button>
                <button
                  type="button"
                  onClick={() => onEditNote(targetId)}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-xl text-[rgba(240,230,211,0.75)] hover:text-[#e8d090] hover:bg-white/[0.05] font-semibold whitespace-nowrap active:scale-95 transition-transform"
                >
                  {item.note ? 'Nota' : '+ Nota'}
                </button>
                <button
                  type="button"
                  onClick={toggleEditFields}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-xl text-[rgba(240,230,211,0.75)] hover:text-white hover:bg-white/[0.05] font-semibold inline-flex items-center gap-1 whitespace-nowrap active:scale-95 transition-transform"
                  title="Editar precio, cantidad o estación"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar
                </button>
                <button
                  type="button"
                  onClick={() => onDuplicateItem(targetId)}
                  aria-label={`Duplicar ${item.name}`}
                  className="min-w-[38px] min-h-[38px] sm:min-w-[34px] sm:min-h-[34px] px-2 py-1 rounded-xl text-[rgba(240,230,211,0.75)] hover:text-white hover:bg-white/[0.05] font-semibold inline-flex items-center justify-center whitespace-nowrap active:scale-95 transition-transform"
                  title="Duplicar línea en comanda"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onCancelItem(targetId)}
                  className="min-h-[38px] sm:min-h-[34px] px-2.5 py-1 rounded-xl text-[#e05252] hover:bg-[#e05252]/10 font-semibold whitespace-nowrap active:scale-95 transition-transform"
                >
                  Cancelar
                </button>
              </div>
              <span className="font-mono text-xs font-bold text-white tabular-nums shrink-0">
                {formatMoney(lineTotalCents(item))}
              </span>
            </div>
          </div>
        </SwipeToDeleteRow>
      </motion.div>
    );
  }
);

PosTicketItemRow.displayName = 'PosTicketItemRow';
