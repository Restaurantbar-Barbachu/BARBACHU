import React, { useMemo } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { Banknote, Check, CheckCheck, Play, UtensilsCrossed, Volume2, VolumeX } from 'lucide-react';
import { locationLabel, nextItemStatus } from '../core';
import { formatMoney } from '../storage';
import type { ItemStatus, Order, OrderStatus } from '../types';
import {
  filterKdsOrderItems,
  getKdsTicketLayoutId,
  KDS_CARD_SPRING_TRANSITION,
  partitionKdsOrders,
} from '../utils/kdsBoard';

interface KitchenViewProps {
  openOrders: Order[];
  kitchenStation: 'todas' | 'cocina' | 'barra';
  onChangeKitchenStation: (station: 'todas' | 'cocina' | 'barra') => void;
  onAdvanceItemStatus: (orderId: string, itemTargetId: string, targetStatus: ItemStatus) => void;
  onAdvanceOrderStatus: (orderId: string, currentStatus: OrderStatus) => void;
  onGoToCash?: (orderId: string) => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onTestSound?: () => void;
}

const KDS_CARD_TRANSITION = {
  layout: KDS_CARD_SPRING_TRANSITION,
  opacity: { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const },
  scale: { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const },
  y: { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const },
};

const KDS_EMPTY_TRANSITION = {
  duration: 0.18,
  ease: [0.22, 1, 0.36, 1] as const,
};

export const KitchenView: React.FC<KitchenViewProps> = React.memo(
  ({
    openOrders,
    kitchenStation,
    onChangeKitchenStation,
    onAdvanceItemStatus,
    onAdvanceOrderStatus,
    onGoToCash,
    soundEnabled = true,
    onToggleSound,
    onTestSound,
  }) => {
    const {
      sent: sentOrders,
      preparing: preparingOrders,
      readyOrServed: readyOrServedOrders,
    } = useMemo(() => partitionKdsOrders(openOrders), [openOrders]);

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 ios-glass-card">
          <div>
            <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
              Comandero de Producción (KDS)
            </h3>
            <p className="text-xs text-[rgba(240,230,211,0.72)]">
              Avanza cada ticket conforme se prepara y entrega al comensal.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onToggleSound && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleSound}
                  aria-pressed={soundEnabled}
                  aria-label={
                    soundEnabled ? 'Silenciar alertas sonoras KDS' : 'Activar alertas sonoras KDS'
                  }
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                    soundEnabled
                      ? 'bg-[#c8a84b]/18 border-[#c8a84b]/60 text-[#e8d090] hover:bg-[#c8a84b]/28'
                      : 'bg-white/[0.04] border-white/15 text-[rgba(240,230,211,0.72)] hover:text-white'
                  }`}
                >
                  {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  <span>{soundEnabled ? 'Audio KDS' : 'Silencio'}</span>
                </button>
                {onTestSound && (
                  <button
                    type="button"
                    onClick={onTestSound}
                    aria-label="Probar tono de alerta KDS"
                    className="min-h-[42px] px-3 py-1.5 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-xs font-semibold text-white transition-colors"
                  >
                    Probar
                  </button>
                )}
              </div>
            )}
            <div className="flex gap-1.5 text-xs p-1 rounded-2xl bg-white/[0.04] border border-white/10">
              {(['todas', 'cocina', 'barra'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => onChangeKitchenStation(st)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl font-bold uppercase transition-[background-color,color] duration-150 ${
                    kitchenStation === st
                      ? 'bg-[#c8a84b] text-[#0a0a0b]'
                      : 'text-[rgba(240,230,211,0.72)] hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Kanban Columns */}
        <LayoutGroup id="kds-board">
          <div className="kds-board">
            {/* Column 1: Recibida */}
            <div className="kds-column" data-testid="kds-column-sent">
              <div className="kds-column-header">
                <span className="font-bold text-sm text-[#e5a43b] tracking-tight">RECIBIDAS</span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/10 text-white tabular-nums">
                  {sentOrders.length}
                </span>
              </div>

              <div className="flex flex-col gap-3">
                <AnimatePresence mode="popLayout" initial={false}>
                  {sentOrders.length === 0 ? (
                    <motion.div
                      key="empty-sent"
                      layout="position"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={KDS_EMPTY_TRANSITION}
                      className="py-16 text-center text-[#9da5b4] text-xs"
                    >
                      Sin órdenes en espera
                    </motion.div>
                  ) : (
                    sentOrders.map((order) => (
                      <motion.div
                        key={order.id}
                        layoutId={getKdsTicketLayoutId(order.id)}
                        layout
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
                        transition={KDS_CARD_TRANSITION}
                        data-testid={`kds-ticket-${order.id}`}
                        data-kds-status={order.status}
                        className={`kds-ticket mb-0 ${order.priority === 'alta' ? 'priority-alta' : ''}`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="text-sm font-bold text-white flex items-center gap-1.5 tabular-nums">
                              <span>Cuenta #{order.number}</span>
                              <span className="text-xs text-[#eed889]">
                                · {locationLabel(order.service, order.location)}
                              </span>
                            </div>
                            <div className="text-xs text-[#9da5b4] tabular-nums">
                              {order.waiter} ·{' '}
                              {new Date(order.createdAt).toLocaleTimeString('es-MX', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                          {order.priority === 'alta' && (
                            <span className="px-2 py-0.5 rounded text-xs bg-[#e05252] text-white font-bold">
                              ALTA
                            </span>
                          )}
                        </div>

                        <div className="my-3 py-2 border-y border-[#2b303c] space-y-2 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#16191f]/70"
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-white truncate tabular-nums">
                                    {i.qty} × {i.name}
                                  </div>
                                  <div className="text-xs text-[#9da5b4] uppercase">
                                    {i.station || 'cocina'} · {st}
                                  </div>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-1.5 py-0.5 rounded bg-[#c8a84b]/15 text-[#eed889] text-[10px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-[#eed889] block">Nota: {i.note}</span>
                                  )}
                                </div>
                                {nxt && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, nxt)}
                                    className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#e5a43b]/20 hover:bg-[#e5a43b] hover:text-black text-[#e5a43b] font-bold text-xs shrink-0 inline-flex items-center gap-1 transition-colors"
                                  >
                                    <Play className="w-3 h-3 fill-current" /> Preparar
                                  </button>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>

                        {order.note && (
                          <p className="text-xs text-[#9da5b4] mb-3 italic">Nota general: {order.note}</p>
                        )}

                        <button
                          type="button"
                          onClick={() => onAdvanceOrderStatus(order.id, 'sent')}
                          className="w-full min-h-[42px] py-2.5 rounded-xl bg-[#e5a43b] hover:bg-[#d4af37] text-black font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Iniciar Preparación Completa
                        </button>
                      </motion.div>
                    ))
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Column 2: Preparando */}
            <div className="kds-column" data-testid="kds-column-preparing">
              <div className="kds-column-header">
                <span className="font-bold text-sm text-[#3b82f6] tracking-tight">EN PREPARACIÓN</span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/10 text-white tabular-nums">
                  {preparingOrders.length}
                </span>
              </div>

              <div className="flex flex-col gap-3">
                <AnimatePresence mode="popLayout" initial={false}>
                  {preparingOrders.length === 0 ? (
                    <motion.div
                      key="empty-preparing"
                      layout="position"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={KDS_EMPTY_TRANSITION}
                      className="py-16 text-center text-[#9da5b4] text-xs"
                    >
                      Sin órdenes en cocción
                    </motion.div>
                  ) : (
                    preparingOrders.map((order) => (
                      <motion.div
                        key={order.id}
                        layoutId={getKdsTicketLayoutId(order.id)}
                        layout
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
                        transition={KDS_CARD_TRANSITION}
                        data-testid={`kds-ticket-${order.id}`}
                        data-kds-status={order.status}
                        className={`kds-ticket mb-0 ${order.priority === 'alta' ? 'priority-alta' : ''}`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="text-sm font-bold text-white flex items-center gap-1.5 tabular-nums">
                              <span>Cuenta #{order.number}</span>
                              <span className="text-xs text-[#eed889]">
                                · {locationLabel(order.service, order.location)}
                              </span>
                            </div>
                            <div className="text-xs text-[#9da5b4] tabular-nums">
                              {order.waiter} ·{' '}
                              {new Date(order.createdAt).toLocaleTimeString('es-MX', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                          {order.priority === 'alta' && (
                            <span className="px-2 py-0.5 rounded text-xs bg-[#e05252] text-white font-bold">
                              ALTA
                            </span>
                          )}
                        </div>

                        <div className="my-3 py-2 border-y border-[#2b303c] space-y-2 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#16191f]/70"
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-white truncate tabular-nums">
                                    {i.qty} × {i.name}
                                  </div>
                                  <div className="text-xs text-[#9da5b4] uppercase">
                                    {i.station || 'cocina'} · {st}
                                  </div>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-1.5 py-0.5 rounded bg-[#c8a84b]/15 text-[#eed889] text-[10px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-[#eed889] block">Nota: {i.note}</span>
                                  )}
                                </div>
                                {nxt && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, nxt)}
                                    className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#25d366]/20 hover:bg-[#25d366] hover:text-black text-[#25d366] font-bold text-xs shrink-0 inline-flex items-center gap-1 transition-colors"
                                  >
                                    {nxt === 'ready' ? (
                                      <>
                                        <Check className="w-3.5 h-3.5" /> Listo
                                      </>
                                    ) : nxt === 'served' ? (
                                      <>
                                        <UtensilsCrossed className="w-3.5 h-3.5" /> Servido
                                      </>
                                    ) : (
                                      <>
                                        <Play className="w-3 h-3 fill-current" /> Preparar
                                      </>
                                    )}
                                  </button>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>

                        {order.note && (
                          <p className="text-xs text-[#9da5b4] mb-3 italic">Nota general: {order.note}</p>
                        )}

                        <button
                          type="button"
                          onClick={() => onAdvanceOrderStatus(order.id, 'preparing')}
                          className="w-full min-h-[42px] py-2.5 rounded-xl bg-[#25d366] hover:bg-[#20b858] text-black font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Check className="w-4 h-4" /> Marcar Estación Lista
                        </button>
                      </motion.div>
                    ))
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Column 3: Lista / Entregada */}
            <div className="kds-column" data-testid="kds-column-ready">
              <div className="kds-column-header">
                <span className="font-bold text-sm text-[#25d366] tracking-tight">LISTA PARA ENTREGAR</span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/10 text-white tabular-nums">
                  {readyOrServedOrders.length}
                </span>
              </div>

              <div className="flex flex-col gap-3">
                <AnimatePresence mode="popLayout" initial={false}>
                  {readyOrServedOrders.length === 0 ? (
                    <motion.div
                      key="empty-ready"
                      layout="position"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={KDS_EMPTY_TRANSITION}
                      className="py-16 text-center text-[#9da5b4] text-xs"
                    >
                      Sin órdenes por servir
                    </motion.div>
                  ) : (
                    readyOrServedOrders.map((order) => (
                      <motion.div
                        key={order.id}
                        layoutId={getKdsTicketLayoutId(order.id)}
                        layout
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
                        transition={KDS_CARD_TRANSITION}
                        data-testid={`kds-ticket-${order.id}`}
                        data-kds-status={order.status}
                        className="kds-ticket mb-0 border-[#25d366]/40"
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="text-sm font-bold text-white flex items-center gap-1.5 tabular-nums">
                              <span>Cuenta #{order.number}</span>
                              <span className="text-xs text-[#eed889]">
                                · {locationLabel(order.service, order.location)}
                              </span>
                            </div>
                            <div className="text-xs text-[#9da5b4]">
                              Mesero: {order.waiter} · Estado:{' '}
                              <span className="text-[#25d366] font-bold uppercase">{order.status}</span>
                            </div>
                          </div>
                        </div>

                        <div className="my-3 py-2 border-y border-[#2b303c] space-y-1.5 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-center justify-between gap-2 py-0.5"
                              >
                                <div className="min-w-0">
                                  <span className="font-medium text-white truncate block tabular-nums">
                                    {i.qty} × {i.name}{' '}
                                    <span className="text-xs text-[#9da5b4]">({st})</span>
                                  </span>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-0.5">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-1.5 py-0.5 rounded bg-[#c8a84b]/15 text-[#eed889] text-[10px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-[#eed889] block mt-0.5">
                                      Nota: {i.note}
                                    </span>
                                  )}
                                </div>
                                {nxt === 'served' && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, 'served')}
                                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#173c34] hover:bg-[#28584c] text-[#25d366] font-bold text-xs shrink-0 inline-flex items-center gap-1 transition-colors"
                                  >
                                    <UtensilsCrossed className="w-3.5 h-3.5" /> Servir
                                  </button>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>

                        {order.status !== 'served' ? (
                          <button
                            type="button"
                            onClick={() => onAdvanceOrderStatus(order.id, 'ready')}
                            className="w-full min-h-[42px] py-2.5 rounded-xl bg-[#1e222b] hover:bg-[#2b303c] border border-[#2b303c] text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <CheckCheck className="w-4 h-4 text-[#25d366]" /> Marcar Todo Entregado en Mesa
                          </button>
                        ) : onGoToCash ? (
                          <button
                            type="button"
                            onClick={() => onGoToCash(order.id)}
                            className="w-full min-h-[42px] py-2.5 rounded-xl bg-[#d4af37] hover:bg-[#e8d090] text-black font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Banknote className="w-4 h-4" /> Lista para Cobrar en Caja
                          </button>
                        ) : null}
                      </motion.div>
                    ))
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </LayoutGroup>
      </div>
    );
  }
);

KitchenView.displayName = 'KitchenView';
