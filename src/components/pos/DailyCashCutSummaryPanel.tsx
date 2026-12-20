import React, { useMemo, useState } from 'react';
import { Banknote, CalendarDays, CreditCard, Landmark, ReceiptText } from 'lucide-react';
import type { FullPosState } from '../../types';
import { formatMoney } from '../../storage';
import { buildDailyCashCutSummary, type PaymentBreakdownKey } from '../../utils/dailyCashSummary';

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
    barClass: 'bg-[#25d366]',
    textClass: 'text-[#6ee7b7]',
  },
  tarjeta: {
    icon: CreditCard,
    barClass: 'bg-[#c8a84b]',
    textClass: 'text-[#e8d090]',
  },
  transferencia: {
    icon: Landmark,
    barClass: 'bg-[#60a5fa]',
    textClass: 'text-[#93c5fd]',
  },
};

export const DailyCashCutSummaryPanel: React.FC<DailyCashCutSummaryPanelProps> = ({
  state,
  onEnsureRangeDays,
  onOpenCashier,
}) => {
  const [rangeDays, setRangeDays] = useState<1 | 7>(1);

  const summary = useMemo(
    () =>
      buildDailyCashCutSummary({
        sales: state.sales || [],
        audit: state.audit || [],
        shift: state.shift,
        rangeDays,
      }),
    [state.sales, state.audit, state.shift, rangeDays]
  );

  const handleSelectRange = (days: 1 | 7) => {
    setRangeDays(days);
    if (days === 7) onEnsureRangeDays?.(7);
  };

  return (
    <div className="p-5 sm:p-6 ios-glass-card space-y-5">
      {/* Header + Segmented Range */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#c8a84b]/15 border border-[#c8a84b]/35 text-[#e8d090] flex items-center justify-center shrink-0">
            <ReceiptText className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
              Cortes de Caja y Métodos de Pago
            </h3>
            <p className="text-xs text-[rgba(240,230,211,0.72)] tabular-nums">
              {rangeDays === 1 ? 'Resumen del día de hoy' : 'Resumen de los últimos 7 días'}
              {summary.activeShift.isOpen ? ' · Turno abierto' : ' · Turno cerrado'}
              {summary.mixedSalesCount > 0
                ? ` · ${summary.mixedSalesCount} cobro(s) mixtos desglosados`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Periodo de cortes de caja"
            className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10"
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
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold transition-colors ${
                  rangeDays === opt.id
                    ? 'bg-[#c8a84b] text-[#0a0a0b]'
                    : 'text-[rgba(240,230,211,0.72)] hover:text-white'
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
              className="min-h-[42px] px-3.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#e8d090] whitespace-nowrap transition-colors"
            >
              Ir a Caja
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/55 border border-white/[0.08]">
          <div className="text-[11px] text-[rgba(240,230,211,0.62)]">Total Cobrado</div>
          <div className="text-lg font-mono font-bold text-[#e8d090] mt-1">
            {formatMoney(summary.totalSalesCents)}
          </div>
          <div className="text-[11px] text-[rgba(240,230,211,0.52)] mt-0.5">
            {summary.ticketsCount} {summary.ticketsCount === 1 ? 'ticket' : 'tickets'}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/55 border border-white/[0.08]">
          <div className="text-[11px] text-[rgba(240,230,211,0.62)]">Ticket Promedio</div>
          <div className="text-lg font-mono font-bold text-white mt-1">
            {formatMoney(summary.avgTicketCents)}
          </div>
          <div className="text-[11px] text-[rgba(240,230,211,0.52)] mt-0.5">
            Desc: {formatMoney(summary.totalDiscountCents)}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/55 border border-white/[0.08]">
          <div className="text-[11px] text-[rgba(240,230,211,0.62)]">Propinas</div>
          <div className="text-lg font-mono font-bold text-[#6ee7b7] mt-1">
            {formatMoney(summary.totalTipsCents)}
          </div>
          <div className="text-[11px] text-[rgba(240,230,211,0.52)] mt-0.5">
            En turno: {formatMoney(summary.activeShift.totalTipsCents)}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/55 border border-[#c8a84b]/35">
          <div className="text-[11px] text-[#e8d090]">Esperado en Cajón</div>
          <div className="text-lg font-mono font-bold text-white mt-1">
            {formatMoney(summary.activeShift.expectedCashCents)}
          </div>
          <div className="text-[11px] text-[rgba(240,230,211,0.6)] mt-0.5">
            Fondo: {formatMoney(summary.activeShift.initialCashCents)}
          </div>
        </div>
      </div>

      {/* Payment Methods Breakdown + Daily Cuts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-[rgba(240,230,211,0.65)]">
            Desglose por Método de Pago
          </div>

          <div className="space-y-3">
            {summary.methods.map((row) => {
              const style = METHOD_STYLE[row.method];
              const Icon = style.icon;
              return (
                <div key={row.method} className="space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${style.textClass}`} aria-hidden="true" />
                      <span className="font-semibold text-white">{row.label}</span>
                      <span className="text-[rgba(240,230,211,0.55)]">
                        · {row.ticketsCount} {row.ticketsCount === 1 ? 'cobro' : 'cobros'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[rgba(240,230,211,0.6)]">{row.sharePct}%</span>
                      <span className="font-mono font-bold text-white">
                        {formatMoney(row.amountCents)}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${style.barClass}`}
                      style={{
                        transform: `scaleX(${Math.max(row.amountCents > 0 ? 0.03 : 0, row.sharePct / 100)})`,
                        transformOrigin: 'left',
                      }}
                    />
                  </div>
                  {row.tipsCents > 0 && (
                    <div className="text-[11px] text-[rgba(240,230,211,0.58)] text-right">
                      Propinas {row.label.toLowerCase()}: {formatMoney(row.tipsCents)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[rgba(240,230,211,0.65)] inline-flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-[#e8d090]" aria-hidden="true" />
              <span>{rangeDays === 1 ? 'Corte del Día' : 'Cortes Diarios'}</span>
            </div>
            {summary.activeShift.closedAt && summary.activeShift.differenceCents !== undefined && (
              <span className="text-[11px] font-mono tabular-nums text-[rgba(240,230,211,0.68)]">
                Última dif.:{' '}
                <strong
                  className={
                    summary.activeShift.differenceCents === 0
                      ? 'text-[#6ee7b7]'
                      : 'text-[#e8d090]'
                  }
                >
                  {formatMoney(summary.activeShift.differenceCents)}
                </strong>
              </span>
            )}
          </div>

          <div className="divide-y divide-white/[0.08] rounded-2xl bg-[#0a0a0b]/50 border border-white/[0.08] px-3.5">
            {summary.dailyRows.map((day) => (
              <div
                key={day.dateKey}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs tabular-nums"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white capitalize">{day.label}</span>
                    <span className="text-[rgba(240,230,211,0.55)]">
                      · {day.salesCount} {day.salesCount === 1 ? 'venta' : 'ventas'}
                      {day.cutsRecorded > 0 ? ` · ${day.cutsRecorded} corte(s) Z` : ''}
                    </span>
                  </div>
                  <div className="text-[11px] text-[rgba(240,230,211,0.58)]">
                    Efe {formatMoney(day.cashCents)} · Tar {formatMoney(day.cardCents)} · Transf{' '}
                    {formatMoney(day.transferCents)}
                  </div>
                </div>
                <div className="font-mono font-bold text-[#e8d090] shrink-0">
                  {formatMoney(day.totalCents)}
                </div>
              </div>
            ))}
          </div>

          {summary.recentCuts.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-semibold text-[rgba(240,230,211,0.58)]">
                Últimos Cortes Z Registrados
              </div>
              <div className="space-y-1">
                {summary.recentCuts.slice(0, 3).map((cut) => (
                  <div
                    key={cut.id}
                    className="flex items-start justify-between gap-2 text-[11px] text-[rgba(240,230,211,0.72)] tabular-nums"
                  >
                    <span className="min-w-0 truncate">
                      <strong className="text-white">{cut.user}</strong> · {cut.detail}
                    </span>
                    <span className="font-mono text-[rgba(240,230,211,0.52)] shrink-0">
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
        </div>
      </div>
    </div>
  );
};
