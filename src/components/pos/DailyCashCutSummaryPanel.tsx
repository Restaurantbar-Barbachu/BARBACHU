import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, CalendarDays, CreditCard, Landmark, ReceiptText } from 'lucide-react';
import type { CashCutRecord, CashRegister, FullPosState } from '../../types';
import { formatMoney } from '../../storage';
import { buildDailyCashCutSummary, type PaymentBreakdownKey } from '../../utils/dailyCashSummary';
import {
  loadCashCutHistory,
  loadCashRegisters,
  loadSaleRegisterMap,
  saveCashRegisters,
} from '../../utils/expenses';
import { SectionHeader } from '../ui';
import { auth } from '../../lib/firebase';
import { fsSubscribeCashCuts, fsSubscribeCashRegisters } from '../../lib/firestoreSync';

interface DailyCashCutSummaryPanelProps {
  state: FullPosState;
  onEnsureRangeDays?: (days: number) => void;
  onOpenCashier?: () => void;
}

const METHOD_STYLE: Record<
  PaymentBreakdownKey,
  { icon: React.FC<{ className?: string }>; barClass: string; textClass: string }
> = {
  efectivo: {
    icon: Banknote,
    barClass: 'bg-success',
    textClass: 'text-success',
  },
  tarjeta: {
    icon: CreditCard,
    barClass: 'bg-accent',
    textClass: 'text-accent-bright',
  },
  transferencia: {
    icon: Landmark,
    barClass: 'bg-info',
    textClass: 'text-info',
  },
};

export const DailyCashCutSummaryPanel: React.FC<DailyCashCutSummaryPanelProps> = ({
  state,
  onEnsureRangeDays,
  onOpenCashier,
}) => {
  const [rangeDays, setRangeDays] = useState<1 | 7>(1);
  const [selectedRegisterId, setSelectedRegisterId] = useState<string>('todas');
  const isAdmin = state.activeUser?.role === 'admin';
  const activeRole = state.activeUser?.role || 'mesero';
  const [registers, setRegisters] = useState<CashRegister[]>(() => loadCashRegisters());
  const [blindCutHistory, setBlindCutHistory] = useState<CashCutRecord[]>(() =>
    activeRole === 'admin' || activeRole === 'caja' ? loadCashCutHistory() : []
  );

  useEffect(() => {
    const fbUser = auth.currentUser;
    if (!fbUser?.emailVerified) return undefined;
    const unsubReg = fsSubscribeCashRegisters(
      fbUser,
      (rows) => {
        if (rows.length > 0) {
          setRegisters(rows);
          saveCashRegisters(rows);
        }
      },
      () => undefined
    );
    const unsubCuts = fsSubscribeCashCuts(
      fbUser,
      activeRole,
      (rows) => setBlindCutHistory(rows),
      () => undefined
    );
    return () => {
      unsubReg();
      unsubCuts();
    };
  }, [activeRole]);

  const saleRegisterMap = useMemo(
    () => (state.sales.length >= 0 ? loadSaleRegisterMap() : {}),
    [state.sales]
  );

  const filteredSales = useMemo(() => {
    const all = state.sales || [];
    if (selectedRegisterId === 'todas') return all;
    return all.filter((s) => (s.cashRegisterId || saleRegisterMap[s.id] || 'caja-principal') === selectedRegisterId);
  }, [state.sales, selectedRegisterId, saleRegisterMap]);

  const filteredBlindCuts = useMemo(() => {
    if (selectedRegisterId === 'todas') return blindCutHistory;
    return blindCutHistory.filter((c) => (c.cashRegisterId || 'caja-principal') === selectedRegisterId);
  }, [blindCutHistory, selectedRegisterId]);

  const summary = useMemo(
    () =>
      buildDailyCashCutSummary({
        sales: filteredSales,
        audit: state.audit || [],
        shift: state.shift,
        rangeDays,
      }),
    [filteredSales, state.audit, state.shift, rangeDays]
  );

  const handleSelectRange = (days: 1 | 7) => {
    setRangeDays(days);
    if (days === 7) onEnsureRangeDays?.(7);
  };

  return (
    <section
      aria-label="Cortes de Caja y Métodos de Pago"
      className="w-full min-w-0 block col-span-full xl:col-span-12 bg-surface-elevated border border-separator rounded-card p-5 sm:p-6 space-y-5 shadow-[0_6px_20px_rgba(0,0,0,0.28)]"
    >
      {/* Header + Segmented Range */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-separator">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-10 h-10 rounded-inner bg-accent/15 border border-accent/35 text-accent-bright flex items-center justify-center shrink-0">
            <ReceiptText className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <SectionHeader
              as="h3"
              title="Cortes de Caja y Métodos de Pago"
              subtitle={`${rangeDays === 1 ? 'Resumen del día de hoy' : 'Resumen de los últimos 7 días'}${
                summary.activeShift.isOpen ? ' · Turno abierto' : ' · Turno cerrado'
              }${
                summary.mixedSalesCount > 0
                  ? ` · ${summary.mixedSalesCount} cobro(s) mixtos desglosados`
                  : ''
              }`}
              className="!pt-0 !pb-0"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {registers.length > 0 && (
            <select
              aria-label="Filtrar cortes por caja"
              value={selectedRegisterId}
              onChange={(e) => setSelectedRegisterId(e.target.value)}
              className="min-h-[40px] px-2.5 rounded-inner bg-surface-bg border border-separator text-xs text-label-primary"
            >
              {isAdmin && <option value="todas">Todas las cajas</option>}
              {registers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <div
            role="tablist"
            aria-label="Periodo de cortes de caja"
            className="inline-flex items-center gap-1 p-1 rounded-inner bg-surface-bg/75 border border-separator"
          >
            {(
              [
                { id: 1, label: 'Hoy' },
                { id: 7, label: '7 días' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={rangeDays === opt.id}
                onClick={() => handleSelectRange(opt.id)}
                className={`min-h-[38px] px-3.5 rounded-[10px] text-xs font-bold whitespace-nowrap transition-colors ${
                  rangeDays === opt.id
                    ? 'bg-accent text-label-inverse'
                    : 'text-label-secondary hover:text-label-primary'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {onOpenCashier && (
            <button
              type="button"
              onClick={onOpenCashier}
              className="min-h-[44px] px-3.5 rounded-inner bg-surface-elevated-2/80 hover:bg-surface-elevated-2 border border-separator text-xs font-semibold text-accent-bright whitespace-nowrap transition-colors"
            >
              Ir a Caja
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="min-w-0 p-3.5 rounded-inner bg-surface-bg/60 border border-separator">
          <div className="text-caption text-label-tertiary">Total Cobrado</div>
          <div className="text-lg font-mono font-bold text-accent-bright mt-1 whitespace-nowrap">
            {formatMoney(summary.totalSalesCents)}
          </div>
          <div className="text-caption text-label-tertiary mt-0.5 whitespace-nowrap">
            {summary.ticketsCount} {summary.ticketsCount === 1 ? 'ticket' : 'tickets'}
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-inner bg-surface-bg/60 border border-separator">
          <div className="text-caption text-label-tertiary">Ticket Promedio</div>
          <div className="text-lg font-mono font-bold text-label-primary mt-1 whitespace-nowrap">
            {formatMoney(summary.avgTicketCents)}
          </div>
          <div className="text-caption text-label-tertiary mt-0.5 whitespace-nowrap">
            Desc: {formatMoney(summary.totalDiscountCents)}
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-inner bg-surface-bg/60 border border-separator">
          <div className="text-caption text-label-tertiary">Propinas</div>
          <div className="text-lg font-mono font-bold text-success mt-1 whitespace-nowrap">
            {formatMoney(summary.totalTipsCents)}
          </div>
          <div className="text-caption text-label-tertiary mt-0.5 whitespace-nowrap">
            En turno: {formatMoney(summary.activeShift.totalTipsCents)}
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-inner bg-surface-bg/60 border border-accent/35">
          <div className="text-caption text-accent-bright">Esperado en Cajón</div>
          <div className="text-lg font-mono font-bold text-label-primary mt-1 whitespace-nowrap">
            {formatMoney(summary.activeShift.expectedCashCents)}
          </div>
          <div className="text-caption text-label-secondary mt-0.5 whitespace-nowrap">
            Fondo: {formatMoney(summary.activeShift.initialCashCents)}
          </div>
        </div>
      </div>

      {/* Payment Methods Breakdown + Daily Cuts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 min-w-0 space-y-3">
          <h4 className="text-xs font-semibold text-label-secondary">
            Desglose por Método de Pago
          </h4>

          <div className="space-y-3">
            {summary.methods.map((row) => {
              const style = METHOD_STYLE[row.method];
              const Icon = style.icon;
              return (
                <div key={row.method} className="space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${style.textClass}`} aria-hidden="true" />
                      <span className="font-semibold text-label-primary truncate">{row.label}</span>
                      <span className="text-label-tertiary whitespace-nowrap">
                        · {row.ticketsCount} {row.ticketsCount === 1 ? 'cobro' : 'cobros'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                      <span className="text-label-secondary">{row.sharePct}%</span>
                      <span className="font-mono font-bold text-label-primary">
                        {formatMoney(row.amountCents)}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-pill bg-separator overflow-hidden">
                    <div
                      className={`h-full rounded-pill ${style.barClass}`}
                      style={{
                        transform: `scaleX(${Math.max(row.amountCents > 0 ? 0.03 : 0, row.sharePct / 100)})`,
                        transformOrigin: 'left',
                      }}
                    />
                  </div>
                  {row.tipsCents > 0 && (
                    <div className="text-caption text-label-tertiary text-right whitespace-nowrap">
                      Propinas {row.label.toLowerCase()}: {formatMoney(row.tipsCents)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-label-secondary inline-flex items-center gap-1.5 min-w-0">
              <CalendarDays className="w-3.5 h-3.5 text-accent-bright shrink-0" aria-hidden="true" />
              <span className="truncate">{rangeDays === 1 ? 'Corte del Día' : 'Cortes Diarios'}</span>
            </h4>
            {summary.activeShift.closedAt && summary.activeShift.differenceCents !== undefined && (
              <span className="text-caption font-mono tabular-nums text-label-secondary whitespace-nowrap shrink-0">
                Última dif.:{' '}
                <strong
                  className={
                    summary.activeShift.differenceCents === 0
                      ? 'text-success'
                      : 'text-accent-bright'
                  }
                >
                  {formatMoney(summary.activeShift.differenceCents)}
                </strong>
              </span>
            )}
          </div>

          <div className="divide-y divide-separator rounded-inner bg-surface-bg/55 border border-separator px-3.5">
            {summary.dailyRows.map((day) => (
              <div
                key={day.dateKey}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs tabular-nums min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-label-primary capitalize truncate">{day.label}</span>
                    <span className="text-label-tertiary whitespace-nowrap">
                      · {day.salesCount} {day.salesCount === 1 ? 'venta' : 'ventas'}
                      {day.cutsRecorded > 0 ? ` · ${day.cutsRecorded} corte(s) Z` : ''}
                    </span>
                  </div>
                  <div className="text-caption text-label-tertiary whitespace-nowrap overflow-x-auto">
                    Efe {formatMoney(day.cashCents)} · Tar {formatMoney(day.cardCents)} · Transf{' '}
                    {formatMoney(day.transferCents)}
                  </div>
                </div>
                <div className="font-mono font-bold text-accent-bright shrink-0 whitespace-nowrap">
                  {formatMoney(day.totalCents)}
                </div>
              </div>
            ))}
          </div>

          {summary.recentCuts.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-caption font-semibold text-label-tertiary">
                Últimos Cortes Z Registrados
              </div>
              <div className="space-y-1">
                {summary.recentCuts.slice(0, 3).map((cut) => (
                  <div
                    key={cut.id}
                    className="flex items-start justify-between gap-2 text-caption text-label-secondary tabular-nums min-w-0"
                  >
                    <span className="min-w-0 truncate">
                      <strong className="text-label-primary">{cut.user}</strong> · {cut.detail}
                    </span>
                    <span className="font-mono text-label-tertiary shrink-0 whitespace-nowrap">
                      {new Date(cut.at).toLocaleTimeString('es-MX', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {isAdmin && filteredBlindCuts.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-separator">
              <div className="text-caption font-semibold text-label-tertiary">
                Historial de Arqueos Ciegos (Admin)
              </div>
              <div className="space-y-1.5">
                {filteredBlindCuts.slice(0, 4).map((cut) => (
                  <div
                    key={cut.id}
                    className="flex items-center justify-between gap-2 text-caption tabular-nums min-w-0"
                  >
                    <span className="min-w-0 truncate text-label-secondary">
                      <strong className="text-label-primary">{cut.closedByUser}</strong> ·{' '}
                      {cut.cashRegisterName || 'Caja'}
                    </span>
                    <span
                      className={`font-mono font-bold shrink-0 whitespace-nowrap ${
                        cut.differenceCents === 0
                          ? 'text-success'
                          : cut.differenceCents > 0
                          ? 'text-warning'
                          : 'text-danger'
                      }`}
                    >
                      {cut.differenceCents === 0
                        ? 'Exacto'
                        : `${cut.differenceCents > 0 ? '+' : ''}${formatMoney(cut.differenceCents)}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
