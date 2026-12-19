import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRightLeft, GitMerge, Minus, Plus, Scissors, X } from 'lucide-react';
import type { Order, ServiceType } from '../../types';
import { formatMoney } from '../../storage';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { computeOrderItemLineTotal, computeOrderSubtotalCents } from '../../utils/orderOps';
import type { TableLocationOption } from './TableMap';

export type OrderOperationTab = 'split' | 'transfer' | 'merge';

interface OrderOperationsModalProps {
  order: Order | null;
  openOrders: Order[];
  tableLocations: TableLocationOption[];
  initialTab?: OrderOperationTab;
  onClose: () => void;
  onSplit: (params: {
    sourceOrder: Order;
    selectedQtyByIndex: Record<number, number>;
    targetService: ServiceType;
    targetLocation: string;
  }) => Promise<void> | void;
  onTransfer: (params: {
    sourceOrder: Order;
    targetService: ServiceType;
    targetLocation: string;
  }) => Promise<void> | void;
  onMerge: (params: {
    targetOrder: Order;
    sourceOrder: Order;
  }) => Promise<void> | void;
}

export const OrderOperationsModal: React.FC<OrderOperationsModalProps> = ({
  order,
  openOrders,
  tableLocations,
  initialTab = 'split',
  onClose,
  onSplit,
  onTransfer,
  onMerge,
}) => {
  const [tab, setTab] = useState<OrderOperationTab>(initialTab);
  const [selectedQty, setSelectedQty] = useState<Record<number, number>>({});
  const [targetLocKey, setTargetLocKey] = useState<string>('');
  const [mergeSourceId, setMergeSourceId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  useDialogA11y(Boolean(order), onClose);

  React.useEffect(() => {
    if (!order) return;
    setTab(initialTab);
    setSelectedQty({});
    setTargetLocKey(`${order.service}::${order.location}`);
    setMergeSourceId('');
    setSubmitting(false);
  }, [order, initialTab]);

  const otherOrders = useMemo(() => {
    if (!order) return [];
    return openOrders.filter((o) => o.id !== order.id && !o.paid && o.status !== 'closed');
  }, [openOrders, order]);

  const splitPreview = useMemo(() => {
    if (!order) return { movedCount: 0, movedSubtotal: 0, leftCount: 0, leftSubtotal: 0 };
    let movedCount = 0;
    let movedSubtotal = 0;
    let leftCount = 0;
    let leftSubtotal = 0;

    order.items.forEach((item, idx) => {
      const maxQty = Math.max(0, Math.round(Number(item.qty) || 0));
      const move = Math.max(0, Math.min(maxQty, Math.round(Number(selectedQty[idx]) || 0)));
      const left = maxQty - move;
      const unit = maxQty > 0 ? Math.round(computeOrderItemLineTotal(item) / maxQty) : 0;
      movedCount += move;
      movedSubtotal += move * unit;
      leftCount += left;
      leftSubtotal += left * unit;
    });

    return { movedCount, movedSubtotal, leftCount, leftSubtotal };
  }, [order, selectedQty]);

  const parseLocKey = (key: string, fallback: Order): { service: ServiceType; location: string } => {
    const [svc, loc] = key.split('::');
    if (svc && loc) return { service: svc as ServiceType, location: loc };
    return { service: fallback.service, location: fallback.location };
  };

  const handleConfirm = async () => {
    if (!order || submitting) return;
    setSubmitting(true);
    try {
      if (tab === 'split') {
        const dest = parseLocKey(targetLocKey, order);
        await onSplit({
          sourceOrder: order,
          selectedQtyByIndex: selectedQty,
          targetService: dest.service,
          targetLocation: dest.location,
        });
      } else if (tab === 'transfer') {
        const dest = parseLocKey(targetLocKey, order);
        await onTransfer({
          sourceOrder: order,
          targetService: dest.service,
          targetLocation: dest.location,
        });
      } else {
        const src = otherOrders.find((o) => o.id === mergeSourceId);
        if (!src) {
          setSubmitting(false);
          return;
        }
        await onMerge({ targetOrder: order, sourceOrder: src });
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const adjustQty = (idx: number, delta: number, maxQty: number) => {
    setSelectedQty((prev) => {
      const cur = Number(prev[idx]) || 0;
      const next = Math.max(0, Math.min(maxQty, cur + delta));
      return { ...prev, [idx]: next };
    });
  };

  const canSubmit =
    tab === 'split'
      ? splitPreview.movedCount > 0 && splitPreview.leftCount > 0
      : tab === 'transfer'
      ? Boolean(order && targetLocKey && targetLocKey !== `${order.service}::${order.location}`)
      : Boolean(mergeSourceId);

  return (
    <AnimatePresence>
      {order && (
        <motion.div
          key="order-ops-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 ios-scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-ops-title"
        >
          <motion.div
            key={order.id}
            initial={{ opacity: 0, y: 36 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="ios-glass-modal w-full sm:max-w-xl rounded-b-none sm:rounded-[28px] p-5 sm:p-6 space-y-5 max-h-[88dvh] overflow-y-auto text-left"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
              <div>
                <h3 id="order-ops-title" className="font-serif text-xl font-bold text-white tracking-[-0.02em]">
                  Cuenta #{order.number}
                </h3>
                <p className="text-xs text-[rgba(240,230,211,0.72)] tabular-nums mt-0.5">
                  Mesa {order.location} · {order.waiter} · {formatMoney(computeOrderSubtotalCents(order.items) - (order.discountCents || 0))}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar operaciones de cuenta"
                className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-[rgba(240,230,211,0.72)] hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Segmented Control */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-[#0a0a0b]/75 border border-white/10">
              {(
                [
                  { id: 'split', label: 'Dividir', Icon: Scissors },
                  { id: 'transfer', label: 'Cambiar', Icon: ArrowRightLeft },
                  { id: 'merge', label: 'Unir', Icon: GitMerge },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`min-h-[42px] px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    tab === id
                      ? 'bg-[#c8a84b] text-[#0a0a0b]'
                      : 'text-[rgba(240,230,211,0.72)] hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>

            {/* Split Tab */}
            {tab === 'split' && (
              <div className="space-y-4">
                <p className="text-xs text-[rgba(240,230,211,0.72)]">
                  Elige qué platillos y cantidades pasarán a la nueva cuenta independiente.
                </p>
                <div className="divide-y divide-white/[0.07] max-h-[260px] overflow-y-auto pr-1">
                  {order.items.map((item, idx) => {
                    const maxQty = Math.max(0, Math.round(Number(item.qty) || 0));
                    const moveQty = Math.max(0, Math.min(maxQty, Number(selectedQty[idx]) || 0));
                    return (
                      <div key={item.lineId || `${item.key}-${idx}`} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{item.name}</div>
                          <div className="text-xs text-[rgba(240,230,211,0.62)] tabular-nums">
                            {maxQty} disponibles · {formatMoney(computeOrderItemLineTotal(item))}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => adjustQty(idx, -1, maxQty)}
                            disabled={moveQty <= 0}
                            aria-label={`Restar ${item.name}`}
                            className="w-10 h-10 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center disabled:opacity-35"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-7 text-center font-mono text-sm font-bold text-[#e8d090] tabular-nums">
                            {moveQty}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustQty(idx, 1, maxQty)}
                            disabled={moveQty >= maxQty}
                            aria-label={`Sumar ${item.name}`}
                            className="w-10 h-10 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center disabled:opacity-35"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <label htmlFor="split-target-loc" className="block text-xs text-[rgba(240,230,211,0.72)] mb-1">
                    Ubicación de la nueva cuenta
                  </label>
                  <select
                    id="split-target-loc"
                    value={targetLocKey}
                    onChange={(e) => setTargetLocKey(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white focus:border-[#c8a84b] focus:outline-none"
                  >
                    {tableLocations.map((t) => (
                      <option key={`${t.service}::${t.loc}`} value={`${t.service}::${t.loc}`}>
                        {t.label} ({t.section})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-[#0a0a0b]/55 border border-white/10 tabular-nums">
                  <div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.6)]">Permanece en #{order.number}</div>
                    <div className="font-mono text-sm font-bold text-white">
                      {formatMoney(splitPreview.leftSubtotal)}
                    </div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.55)]">{splitPreview.leftCount} art.</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-[rgba(240,230,211,0.6)]">Nueva cuenta</div>
                    <div className="font-mono text-sm font-bold text-[#e8d090]">
                      {formatMoney(splitPreview.movedSubtotal)}
                    </div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.55)]">{splitPreview.movedCount} art.</div>
                  </div>
                </div>
              </div>
            )}

            {/* Transfer Tab */}
            {tab === 'transfer' && (
              <div className="space-y-4">
                <p className="text-xs text-[rgba(240,230,211,0.72)]">
                  Mueve esta cuenta completa a otra mesa, barra o servicio conservando sus platillos y tiempos de cocina.
                </p>
                <div>
                  <label htmlFor="transfer-target-loc" className="block text-xs text-[rgba(240,230,211,0.72)] mb-1">
                    Destino
                  </label>
                  <select
                    id="transfer-target-loc"
                    value={targetLocKey}
                    onChange={(e) => setTargetLocKey(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white focus:border-[#c8a84b] focus:outline-none"
                  >
                    {tableLocations.map((t) => (
                      <option key={`${t.service}::${t.loc}`} value={`${t.service}::${t.loc}`}>
                        {t.label} ({t.section})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Merge Tab */}
            {tab === 'merge' && (
              <div className="space-y-3">
                <p className="text-xs text-[rgba(240,230,211,0.72)]">
                  Selecciona otra cuenta abierta para sumar sus platillos y descuentos dentro de la cuenta #{order.number}.
                </p>
                {otherOrders.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[rgba(240,230,211,0.58)]">
                    No hay otras cuentas abiertas para unir en este momento.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                    {otherOrders.map((cand) => {
                      const active = mergeSourceId === cand.id;
                      return (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => setMergeSourceId(cand.id)}
                          className={`w-full min-h-[56px] px-4 py-3 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors ${
                            active
                              ? 'bg-[#c8a84b]/18 border-[#c8a84b] text-white'
                              : 'bg-[#0a0a0b]/55 border-white/10 hover:border-white/25 text-[#f0e6d3]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold truncate">
                              #{cand.number} · Mesa {cand.location}
                            </div>
                            <div className="text-xs text-[rgba(240,230,211,0.62)] tabular-nums">
                              {cand.waiter} · {cand.items.reduce((s, i) => s + i.qty, 0)} art.
                            </div>
                          </div>
                          <div className="font-mono text-sm font-bold text-[#e8d090] tabular-nums shrink-0">
                            {formatMoney(cand.totalCents)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#f0e6d3] transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canSubmit || submitting}
                onClick={() => void handleConfirm()}
                className="flex-1 min-h-[46px] px-4 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold disabled:opacity-40 transition-colors"
              >
                {submitting
                  ? 'Aplicando...'
                  : tab === 'split'
                  ? 'Confirmar división'
                  : tab === 'transfer'
                  ? 'Mover cuenta'
                  : 'Unir cuentas'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
