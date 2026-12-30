import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Flame,
  Maximize2,
  Minimize2,
  Play,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wine,
} from 'lucide-react';
import { locationLabel, nextItemStatus } from '../../core';
import { playKdsOverdueAlertSound } from '../../lib/pushNotifications';
import {
  loadKdsNewOrderSoundPref,
  playKdsNewOrderChime,
  saveKdsNewOrderSoundPref,
} from '../../utils/customers';
import { formatMoney } from '../../storage';
import type { ItemStatus, Order, OrderStatus } from '../../types';
import {
  aggregateKdsPrepItems,
  computeKdsBoardSlaSummary,
  countKdsOrdersByStation,
  evaluateKdsTicketSla,
  filterKdsOrderItems,
  formatKdsChronometer,
  getKdsTicketLayoutId,
  KDS_CARD_SPRING_TRANSITION,
  partitionKdsOrders,
  sortKdsTicketsByUrgency,
} from '../../utils/kdsBoard';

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
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onExitKds?: () => void;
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

const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  pending: 'Pendiente',
  preparing: 'Preparando',
  ready: 'Listo',
  served: 'Entregado',
};

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  sent: 'Recibida',
  preparing: 'En preparación',
  ready: 'Lista',
  served: 'Entregada',
  delivered: 'Entregada',
  closed: 'Cerrada',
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
    isFullscreen = false,
    onToggleFullscreen,
    onExitKds,
  }) => {
    const [nowMs, setNowMs] = useState<number>(() => Date.now());
    const [showPrepSummary, setShowPrepSummary] = useState<boolean>(true);
    const [onlyOverdue, setOnlyOverdue] = useState<boolean>(false);
    const [localChimeEnabled, setLocalChimeEnabled] = useState<boolean>(() =>
      loadKdsNewOrderSoundPref()
    );
    const announcedOverdueIdsRef = useRef<Set<string>>(new Set());
    const seenOrderIdsRef = useRef<Set<string>>(new Set());
    const hasSeededSeenOrdersRef = useRef<boolean>(false);
    const effectiveSoundEnabled = Boolean(soundEnabled && localChimeEnabled);

    useEffect(() => {
      const id = window.setInterval(() => {
        setNowMs(Date.now());
      }, 1000);
      return () => window.clearInterval(id);
    }, []);

    useEffect(() => {
      if (!isFullscreen || !onToggleFullscreen) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onToggleFullscreen();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isFullscreen, onToggleFullscreen]);

    const stationCounts = useMemo(() => countKdsOrdersByStation(openOrders), [openOrders]);

    const slaSummary = useMemo(
      () => computeKdsBoardSlaSummary(openOrders, kitchenStation, nowMs),
      [openOrders, kitchenStation, nowMs]
    );

    const overdueIdSet = useMemo(
      () => new Set(slaSummary.overdueOrderIds),
      [slaSummary.overdueOrderIds]
    );

    useEffect(() => {
      const prevSet = announcedOverdueIdsRef.current;
      let hasNewOverdue = false;
      for (const orderId of slaSummary.overdueOrderIds) {
        if (!prevSet.has(orderId)) {
          hasNewOverdue = true;
          prevSet.add(orderId);
        }
      }
      for (const existingId of Array.from(prevSet)) {
        if (!overdueIdSet.has(existingId)) {
          prevSet.delete(existingId);
        }
      }
      if (hasNewOverdue && effectiveSoundEnabled) {
        playKdsOverdueAlertSound();
      }
    }, [slaSummary.overdueOrderIds, overdueIdSet, effectiveSoundEnabled]);

    // Web Audio API synthesized chime when a brand-new pending order arrives in KDS
    useEffect(() => {
      const seen = seenOrderIdsRef.current;
      if (!hasSeededSeenOrdersRef.current) {
        for (const o of openOrders) seen.add(o.id);
        hasSeededSeenOrdersRef.current = true;
        return;
      }
      let hasNewIncoming = false;
      for (const o of openOrders) {
        if (!seen.has(o.id)) {
          seen.add(o.id);
          if (o.status === 'sent' || o.status === 'preparing') {
            hasNewIncoming = true;
          }
        }
      }
      if (hasNewIncoming && effectiveSoundEnabled) {
        playKdsNewOrderChime();
      }
    }, [openOrders, effectiveSoundEnabled]);

    const {
      sent: rawSentOrders,
      preparing: rawPreparingOrders,
      readyOrServed: rawReadyOrServedOrders,
    } = useMemo(
      () => partitionKdsOrders(openOrders, kitchenStation),
      [openOrders, kitchenStation]
    );

    const sentOrders = useMemo(() => {
      const filtered = onlyOverdue
        ? rawSentOrders.filter((o) => overdueIdSet.has(o.id))
        : rawSentOrders;
      return sortKdsTicketsByUrgency(filtered, kitchenStation, nowMs);
    }, [onlyOverdue, overdueIdSet, rawSentOrders, kitchenStation, nowMs]);

    const preparingOrders = useMemo(() => {
      const filtered = onlyOverdue
        ? rawPreparingOrders.filter((o) => overdueIdSet.has(o.id))
        : rawPreparingOrders;
      return sortKdsTicketsByUrgency(filtered, kitchenStation, nowMs);
    }, [onlyOverdue, overdueIdSet, rawPreparingOrders, kitchenStation, nowMs]);

    const readyOrServedOrders = useMemo(
      () => (onlyOverdue ? [] : rawReadyOrServedOrders),
      [onlyOverdue, rawReadyOrServedOrders]
    );

    const prepSummary = useMemo(
      () => aggregateKdsPrepItems(openOrders, kitchenStation),
      [openOrders, kitchenStation]
    );

    const renderTicketMetaHeader = (order: Order) => {
      const sla = evaluateKdsTicketSla(order, kitchenStation, nowMs);
      const filteredItems = filterKdsOrderItems(order.items, kitchenStation);
      const readyCount = filteredItems.filter(
        (it) => it.itemStatus === 'ready' || it.itemStatus === 'served'
      ).length;

      return (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-bold text-white flex flex-wrap items-center gap-1.5 tabular-nums">
                <span>Cuenta #{order.number}</span>
                <span className="text-xs text-accent-bright">
                  · {locationLabel(order.service, order.location)}
                </span>
              </div>
              <div className="text-xs text-label-secondary tabular-nums mt-0.5">
                {order.waiter} ·{' '}
                {new Date(order.createdAt).toLocaleTimeString('es-MX', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {readyCount}/{filteredItems.length} listos
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              <div className="flex items-center gap-1.5">
                <span
                  data-testid={`kds-timer-${order.id}`}
                  className={`px-2 py-0.5 rounded-lg text-xs font-mono font-bold tabular-nums inline-flex items-center gap-1 border ${
                    sla.isOverdue || sla.severity === 'critical'
                      ? 'bg-danger/25 text-danger border-danger/70'
                      : sla.severity === 'warning'
                      ? 'bg-accent/20 text-accent-bright border-accent/50'
                      : 'bg-white/[0.06] text-white/85 border-white/10'
                  }`}
                  title={`Cronómetro en vivo · Meta SLA ${sla.dominantStation}: ${sla.targetMinutes} min`}
                >
                  {sla.isOverdue ? (
                    <AlertTriangle className="w-3 h-3 text-danger" aria-hidden="true" />
                  ) : (
                    <Clock className="w-3 h-3" aria-hidden="true" />
                  )}
                  {formatKdsChronometer(sla.elapsedSeconds)}
                </span>
                {order.priority === 'alta' && (
                  <span className="px-2 py-0.5 rounded text-[11px] bg-danger text-white font-bold">
                    ALTA
                  </span>
                )}
              </div>

              {sla.isActiveForSla && (
                <span
                  data-testid={`kds-sla-badge-${order.id}`}
                  className={`text-caption font-mono font-bold tracking-wide inline-flex items-center gap-1 tabular-nums ${
                    sla.isOverdue
                      ? 'text-danger'
                      : sla.severity === 'warning'
                      ? 'text-accent-bright'
                      : 'text-success'
                  }`}
                >
                  {sla.isOverdue ? (
                    <>
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {kitchenStation === 'todas'
                        ? `EXCEDIDA ${sla.dominantStation.toUpperCase()} +${formatKdsChronometer(sla.overdueSeconds)}`
                        : `EXCEDIDA +${formatKdsChronometer(sla.overdueSeconds)}`}
                    </>
                  ) : sla.severity === 'warning' ? (
                    <>POR VENCER · META {sla.targetMinutes}m</>
                  ) : (
                    <>EN TIEMPO · META {sla.targetMinutes}m</>
                  )}
                </span>
              )}
            </div>
          </div>

          {sla.isActiveForSla && (
            <div
              className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden"
              aria-hidden="true"
            >
              <div
                className={`h-full rounded-full transition-transform duration-300 ${
                  sla.isOverdue || sla.severity === 'critical'
                    ? 'bg-danger'
                    : sla.severity === 'warning'
                    ? 'bg-accent'
                    : 'bg-success'
                }`}
                style={{
                  transform: `scaleX(${Math.max(0.04, sla.progressPct / 100)})`,
                  transformOrigin: 'left',
                }}
              />
            </div>
          )}
        </div>
      );
    };

    const getTicketUrgencyClass = (order: Order): string => {
      const sla = evaluateKdsTicketSla(order, kitchenStation, nowMs);
      const classes: string[] = [];
      if (order.priority === 'alta') classes.push('priority-alta');
      if (sla.isOverdue || sla.severity === 'critical') {
        classes.push('sla-critical');
      } else if (sla.severity === 'warning') {
        classes.push('sla-warning');
      }
      return classes.join(' ');
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 p-4 surface-card">
          <div className="flex items-start gap-3">
            {isFullscreen && (onExitKds || onToggleFullscreen) && (
              <button
                type="button"
                onClick={onExitKds || onToggleFullscreen}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0 active:scale-[0.98] transition-[background-color,transform]"
                aria-label="Volver al POS"
              >
                <ArrowLeft className="w-4 h-4 text-accent-bright" />
                <span>POS</span>
              </button>
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
                  Pantalla de Producción (KDS)
                </h3>
                <span className="text-xs font-mono font-bold text-accent-bright tabular-nums">
                  · {stationCounts[kitchenStation]} {stationCounts[kitchenStation] === 1 ? 'cuenta activa' : 'cuentas activas'}
                </span>
              </div>
              <p className="text-xs text-[rgba(240,230,211,0.72)] mt-0.5">
                Gestiona platillos de cocina y bebidas de barra en tiempo real por estado y prioridad.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = !localChimeEnabled;
                  setLocalChimeEnabled(next);
                  saveKdsNewOrderSoundPref(next);
                  if (onToggleSound && next !== soundEnabled) onToggleSound();
                }}
                aria-pressed={effectiveSoundEnabled}
                aria-label={
                  effectiveSoundEnabled
                    ? 'Silenciar alertas sonoras KDS'
                    : 'Activar alertas sonoras KDS'
                }
                className={`min-h-[44px] px-3.5 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-[background-color,transform] ${
                  effectiveSoundEnabled
                    ? 'bg-accent/18 border-accent/60 text-accent-bright hover:bg-accent/28'
                    : 'bg-white/[0.04] border-white/15 text-[rgba(240,230,211,0.72)] hover:text-white'
                }`}
              >
                {effectiveSoundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
                <span>{effectiveSoundEnabled ? 'Audio KDS' : 'Silencio'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playKdsNewOrderChime();
                  onTestSound?.();
                }}
                aria-label="Probar tono de alerta KDS"
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-xs font-semibold text-white active:scale-[0.98] transition-[background-color,transform]"
              >
                Probar
              </button>
            </div>

            <div className="flex gap-1 text-xs p-1 rounded-2xl bg-white/[0.04] border border-white/10">
              {(
                [
                  { id: 'todas', label: 'Todas', count: stationCounts.todas },
                  { id: 'cocina', label: 'Cocina', count: stationCounts.cocina },
                  { id: 'barra', label: 'Barra', count: stationCounts.barra },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onChangeKitchenStation(st.id)}
                  className={`min-h-[44px] px-3.5 py-1.5 rounded-xl font-bold uppercase transition-[background-color,color,transform] duration-150 active:scale-[0.98] inline-flex items-center gap-1.5 ${
                    kitchenStation === st.id
                      ? 'bg-accent text-label-inverse'
                      : 'text-[rgba(240,230,211,0.72)] hover:text-white'
                  }`}
                >
                  <span>{st.label}</span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      kitchenStation === st.id ? 'text-label-inverse/80' : 'text-accent-bright'
                    }`}
                  >
                    ({st.count})
                  </span>
                </button>
              ))}
            </div>

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-pressed={isFullscreen}
                className={`min-h-[44px] px-4 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-[background-color,transform] ${
                  isFullscreen
                    ? 'bg-accent border-accent text-label-inverse'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-white'
                }`}
                title={isFullscreen ? 'Salir de pantalla KDS dedicada (Esc)' : 'Expandir a pantalla KDS dedicada'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4 text-accent-bright" />}
                <span>{isFullscreen ? 'Salir KDS' : 'Pantalla Completa'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Real-Time SLA Monitor & Overdue Alert Banner */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3 surface-card">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-bold text-accent-bright">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              SLA Cocina 18m / Barra 8m
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              En preparación:{' '}
              <strong className="font-mono text-white">{slaSummary.totalActive}</strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Por vencer:{' '}
              <strong className="font-mono text-accent-bright">{slaSummary.warningCount}</strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Cocina excedidas:{' '}
              <strong
                className={`font-mono ${
                  slaSummary.cocinaOverdueCount > 0 ? 'text-danger' : 'text-success'
                }`}
              >
                {slaSummary.cocinaOverdueCount}
              </strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Barra excedidas:{' '}
              <strong
                className={`font-mono ${
                  slaSummary.barraOverdueCount > 0 ? 'text-danger' : 'text-success'
                }`}
              >
                {slaSummary.barraOverdueCount}
              </strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Mayor espera:{' '}
              <strong className="font-mono text-white">
                {formatKdsChronometer(slaSummary.maxElapsedSeconds)}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="kds-overdue-filter"
              aria-pressed={onlyOverdue}
              onClick={() => setOnlyOverdue((prev) => !prev)}
              className={`min-h-[44px] px-3.5 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.98] transition-[background-color,transform] whitespace-nowrap shrink-0 ${
                onlyOverdue
                  ? 'bg-danger border-danger text-white'
                  : slaSummary.overdueCount > 0
                  ? 'bg-danger/18 border-danger/65 text-danger hover:bg-danger/28'
                  : 'bg-white/[0.05] border-white/15 text-[rgba(240,230,211,0.78)] hover:text-white'
              }`}
            >
              <Filter className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Solo Excedidas ({slaSummary.overdueCount})</span>
            </button>
          </div>
        </div>

        {slaSummary.overdueCount > 0 && (
          <div
            data-testid="kds-overdue-banner"
            role="status"
            aria-live="polite"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-danger/18 border border-danger/70 text-xs text-white"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-bold text-danger">
                  Alerta SLA · {slaSummary.overdueCount}{' '}
                  {slaSummary.overdueCount === 1 ? 'comanda excedida' : 'comandas excedidas'}
                </span>
                <span className="text-[rgba(240,230,211,0.85)] ml-2 font-mono tabular-nums">
                  · Cocina: {slaSummary.cocinaOverdueCount} · Barra: {slaSummary.barraOverdueCount}{' '}
                  · Retraso máx +{formatKdsChronometer(slaSummary.maxOverdueSeconds)}
                </span>
              </div>
            </div>
            {!onlyOverdue && (
              <button
                type="button"
                onClick={() => setOnlyOverdue(true)}
                className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-danger hover:bg-danger/90 text-white font-bold text-xs whitespace-nowrap shrink-0 active:scale-[0.98] transition-[background-color,transform]"
              >
                Filtrar excedidas
              </button>
            )}
          </div>
        )}

        {/* All-Day Active Production Summary Strip */}
        {prepSummary.length > 0 && (
          <div className="surface-card p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowPrepSummary((prev) => !prev)}
              className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left rounded-inner"
              aria-expanded={showPrepSummary}
            >
              <div className="flex items-center gap-2 text-footnote font-bold text-accent-bright">
                <Flame className="w-4 h-4 text-warning" aria-hidden="true" />
                <span>Resumen de Producción Activa ({prepSummary.reduce((acc, item) => acc + item.qty, 0)} por preparar)</span>
              </div>
              <span className="text-xs text-[rgba(240,230,211,0.72)] inline-flex items-center gap-1">
                {showPrepSummary ? 'Ocultar' : 'Mostrar'}
                {showPrepSummary ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </span>
            </button>

            {showPrepSummary && (
              <div className="flex flex-wrap gap-2 pt-1">
                {prepSummary.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3 py-2 rounded-xl bg-surface-bg/75 border border-white/10 flex items-center gap-2 text-xs"
                  >
                    <span className="font-mono font-bold text-sm text-accent-bright tabular-nums">
                      {entry.qty}×
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-white flex items-center gap-1.5">
                        {entry.station === 'barra' ? (
                          <Wine className="w-3.5 h-3.5 text-info shrink-0" aria-hidden="true" />
                        ) : (
                          <Flame className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
                        )}
                        <span className="truncate">{entry.name}</span>
                      </div>
                      {entry.modifiersLabel && (
                        <div className="text-[11px] text-accent-bright truncate">
                          {entry.modifiersLabel}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Kanban Columns */}
        <LayoutGroup id="kds-board">
          <div className="kds-board">
            {/* Column 1: Recibida */}
            <div className="kds-column" data-testid="kds-column-sent">
              <div className="kds-column-header">
                <span className="font-bold text-sm text-warning tracking-tight">RECIBIDAS</span>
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
                      className="py-16 text-center text-label-secondary text-xs"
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
                        className={`kds-ticket mb-0 ${getTicketUrgencyClass(order)}`}
                      >
                        {renderTicketMetaHeader(order)}

                        <div className="my-3 py-2.5 border-y border-separator-strong space-y-2.5 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            const itemStation = i.station === 'barra' ? 'barra' : 'cocina';
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-surface-elevated/80"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-baseline gap-2 leading-snug">
                                    <span className="font-mono font-bold text-sm text-accent-bright tabular-nums shrink-0">
                                      {i.qty}×
                                    </span>
                                    <span className="font-bold text-[13px] text-white break-words">
                                      {i.name}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-label-secondary flex items-center gap-1.5 mt-1">
                                    <span className={itemStation === 'barra' ? 'text-info font-semibold capitalize' : 'text-warning font-semibold capitalize'}>
                                      {itemStation}
                                    </span>
                                    <span>·</span>
                                    <span>{ITEM_STATUS_LABELS[st]}</span>
                                  </div>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-2 py-0.5 rounded-md bg-accent/15 text-accent-bright text-[11px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-accent-bright font-medium block mt-1 leading-snug">
                                      Nota: {i.note}
                                    </span>
                                  )}
                                </div>
                                {nxt && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, nxt)}
                                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-warning/20 hover:bg-warning hover:text-black text-warning font-bold text-xs shrink-0 inline-flex items-center gap-1.5 active:scale-[0.97] transition-[background-color,color,transform]"
                                  >
                                    <Play className="w-3.5 h-3.5 fill-current" /> Preparar
                                  </button>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>

                        {order.note && (
                          <p className="text-xs text-accent-bright/90 mb-3 italic leading-snug">
                            Nota general: {order.note}
                          </p>
                        )}

                        <button
                          type="button"
                          onClick={() => onAdvanceOrderStatus(order.id, 'sent')}
                          className="w-full min-h-[48px] py-2.5 rounded-xl bg-warning hover:bg-accent text-black font-bold text-xs inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-[background-color,transform]"
                        >
                          <Play className="w-4 h-4 fill-current" /> Iniciar Preparación Completa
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
                <span className="font-bold text-sm text-info tracking-tight">EN PREPARACIÓN</span>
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
                      className="py-16 text-center text-label-secondary text-xs"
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
                        className={`kds-ticket mb-0 ${getTicketUrgencyClass(order)}`}
                      >
                        {renderTicketMetaHeader(order)}

                        <div className="my-3 py-2.5 border-y border-separator-strong space-y-2.5 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            const itemStation = i.station === 'barra' ? 'barra' : 'cocina';
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-surface-elevated/80"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-baseline gap-2 leading-snug">
                                    <span className="font-mono font-bold text-sm text-accent-bright tabular-nums shrink-0">
                                      {i.qty}×
                                    </span>
                                    <span className="font-bold text-[13px] text-white break-words">
                                      {i.name}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-label-secondary flex items-center gap-1.5 mt-1">
                                    <span className={itemStation === 'barra' ? 'text-info font-semibold capitalize' : 'text-warning font-semibold capitalize'}>
                                      {itemStation}
                                    </span>
                                    <span>·</span>
                                    <span className={st === 'ready' || st === 'served' ? 'text-success font-semibold' : ''}>
                                      {ITEM_STATUS_LABELS[st]}
                                    </span>
                                  </div>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-2 py-0.5 rounded-md bg-accent/15 text-accent-bright text-[11px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-accent-bright font-medium block mt-1 leading-snug">
                                      Nota: {i.note}
                                    </span>
                                  )}
                                </div>
                                {nxt && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, nxt)}
                                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-success/20 hover:bg-success hover:text-black text-success font-bold text-xs shrink-0 inline-flex items-center gap-1.5 active:scale-[0.97] transition-[background-color,color,transform]"
                                  >
                                    {nxt === 'ready' ? (
                                      <>
                                        <Check className="w-4 h-4" /> Listo
                                      </>
                                    ) : nxt === 'served' ? (
                                      <>
                                        <UtensilsCrossed className="w-4 h-4" /> Servido
                                      </>
                                    ) : (
                                      <>
                                        <Play className="w-3.5 h-3.5 fill-current" /> Preparar
                                      </>
                                    )}
                                  </button>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>

                        {order.note && (
                          <p className="text-xs text-accent-bright/90 mb-3 italic leading-snug">
                            Nota general: {order.note}
                          </p>
                        )}

                        <button
                          type="button"
                          onClick={() => onAdvanceOrderStatus(order.id, 'preparing')}
                          className="w-full min-h-[48px] py-2.5 rounded-xl bg-success hover:bg-success text-black font-bold text-xs inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-[background-color,transform]"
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
                <span className="font-bold text-sm text-success tracking-tight">LISTA PARA ENTREGAR</span>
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
                      className="py-16 text-center text-label-secondary text-xs"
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
                        className="kds-ticket mb-0 border-success/40"
                      >
                        {renderTicketMetaHeader(order)}
                        <div className="text-[11px] text-label-secondary mt-1">
                          Estado:{' '}
                          <span className="text-success font-bold">
                            {ORDER_STATUS_LABELS[order.status] || order.status}
                          </span>
                        </div>

                        <div className="my-3 py-2.5 border-y border-separator-strong space-y-2 text-xs">
                          {filterKdsOrderItems(order.items, kitchenStation).map((i, idx) => {
                            const st = i.itemStatus || 'pending';
                            const nxt = nextItemStatus(st);
                            const mods = i.modifiers || i.modificadores || [];
                            return (
                              <motion.div
                                key={i.lineId || `${i.key}-${idx}`}
                                layout="position"
                                transition={KDS_EMPTY_TRANSITION}
                                className="flex items-start justify-between gap-3 py-1"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-baseline gap-2 leading-snug">
                                    <span className="font-mono font-bold text-sm text-accent-bright tabular-nums shrink-0">
                                      {i.qty}×
                                    </span>
                                    <span className="font-medium text-[13px] text-white break-words">
                                      {i.name}{' '}
                                      <span className="text-[11px] text-label-secondary">
                                        ({ITEM_STATUS_LABELS[st]})
                                      </span>
                                    </span>
                                  </div>
                                  {mods.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-1">
                                      {mods.map((mod, mi) => (
                                        <span
                                          key={mi}
                                          className="px-2 py-0.5 rounded-md bg-accent/15 text-accent-bright text-[11px] font-semibold"
                                        >
                                          {mod.name}
                                          {mod.priceCents > 0 ? ` (+${formatMoney(mod.priceCents)})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {i.note && (
                                    <span className="text-xs text-accent-bright block mt-0.5 leading-snug">
                                      Nota: {i.note}
                                    </span>
                                  )}
                                </div>
                                {nxt === 'served' && (
                                  <button
                                    type="button"
                                    onClick={() => onAdvanceItemStatus(order.id, i.lineId || i.key, 'served')}
                                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-success-surface hover:bg-success-surface-2 text-success font-bold text-xs shrink-0 inline-flex items-center gap-1.5 active:scale-[0.97] transition-[background-color,transform]"
                                  >
                                    <UtensilsCrossed className="w-4 h-4" /> Servir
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
                            className="w-full min-h-[48px] py-2.5 rounded-xl bg-surface-elevated-2 hover:bg-separator-strong border border-separator-strong text-white font-bold text-xs inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-[background-color,transform]"
                          >
                            <CheckCheck className="w-4 h-4 text-success" /> Marcar Todo Entregado en Mesa
                          </button>
                        ) : onGoToCash ? (
                          <button
                            type="button"
                            onClick={() => onGoToCash(order.id)}
                            className="w-full min-h-[48px] py-2.5 rounded-xl bg-accent hover:bg-accent-bright text-black font-bold text-xs inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-[background-color,transform]"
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
