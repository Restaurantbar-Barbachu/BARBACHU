import React, { useMemo } from 'react';
import type { FullPosState } from '../../types';
import { formatMoney } from '../../storage';
import { buildProfitabilityFromSales } from '../../utils/recipes';
import { aggregateTipsByWaiter } from '../../utils/tips';

interface ProfitabilityTipsPanelProps {
  state: FullPosState;
  rangeDays: number;
}

export const ProfitabilityTipsPanel: React.FC<ProfitabilityTipsPanelProps> = React.memo(
  ({ state, rangeDays }) => {
    const scopedSales = useMemo(() => {
      const cutoffMs = Date.now() - Math.max(1, rangeDays) * 24 * 60 * 60 * 1000;
      return state.sales.filter((s) => {
        const ms = Date.parse(s.paidAt);
        return Number.isNaN(ms) ? true : ms >= cutoffMs;
      });
    }, [state.sales, rangeDays]);

    const profitability = useMemo(
      () => buildProfitabilityFromSales(scopedSales, state.recipes || [], state.inventory),
      [scopedSales, state.recipes, state.inventory]
    );

    const waiterTips = useMemo(() => aggregateTipsByWaiter(scopedSales), [scopedSales]);

    return (
      <div className="space-y-5">
        {/* Clean KPI Row (Single elevation, zero card sandwiches) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
          <div className="ios-glass-card p-4">
            <div className="text-xs text-[rgba(240,230,211,0.65)]">Ventas Netas ({rangeDays}d)</div>
            <div className="text-xl sm:text-2xl font-mono font-bold text-white mt-1">
              {formatMoney(profitability.summary.grossRevenueCents)}
            </div>
          </div>
          <div className="ios-glass-card p-4">
            <div className="text-xs text-[rgba(240,230,211,0.65)]">Costo de Recetas</div>
            <div className="text-xl sm:text-2xl font-mono font-bold text-[#e5a43b] mt-1">
              {formatMoney(profitability.summary.recipeCostCents)}
            </div>
          </div>
          <div className="ios-glass-card p-4">
            <div className="text-xs text-[rgba(240,230,211,0.65)]">Margen Bruto</div>
            <div className="text-xl sm:text-2xl font-mono font-bold text-[#25d366] mt-1">
              {profitability.summary.grossMarginPct.toFixed(1)}%
            </div>
          </div>
          <div className="ios-glass-card p-4">
            <div className="text-xs text-[rgba(240,230,211,0.65)]">Propinas Totales</div>
            <div className="text-xl sm:text-2xl font-mono font-bold text-[#e8d090] mt-1">
              {formatMoney(profitability.summary.tipsCents)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Tips by Waiter */}
          <div className="lg:col-span-5 ios-glass-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <h4 className="font-serif text-base font-bold text-white">Propinas por Mesero</h4>
              <span className="text-xs text-[rgba(240,230,211,0.6)] tabular-nums">
                {waiterTips.length} activos
              </span>
            </div>
            {waiterTips.length === 0 ? (
              <p className="py-6 text-center text-xs text-[rgba(240,230,211,0.6)]">
                Sin ventas registradas en este periodo.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06] overflow-x-auto">
                {waiterTips.map((row) => (
                  <div key={row.waiter} className="py-2.5 flex items-center justify-between gap-3 text-xs tabular-nums">
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{row.waiter}</div>
                      <div className="text-[11px] text-[rgba(240,230,211,0.6)]">
                        {row.ordersCount} cuentas · Venta {formatMoney(row.salesTotalCents)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-[#e8d090] text-sm">
                        {formatMoney(row.tipsTotalCents)}
                      </div>
                      <div className="text-[11px] text-[rgba(240,230,211,0.58)]">
                        Ef {formatMoney(row.tipsCashCents)} · Tj {formatMoney(row.tipsCardCents)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Product Profitability */}
          <div className="lg:col-span-7 ios-glass-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <h4 className="font-serif text-base font-bold text-white">Rentabilidad por Platillo</h4>
              <span className="text-xs text-[rgba(240,230,211,0.6)] tabular-nums">
                Top {Math.min(12, profitability.byProduct.length)}
              </span>
            </div>
            {profitability.byProduct.length === 0 ? (
              <p className="py-6 text-center text-xs text-[rgba(240,230,211,0.6)]">
                Sin consumo registrado en este periodo.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="text-[rgba(240,230,211,0.6)] border-b border-white/10 text-left">
                      <th className="pb-2 font-medium">Producto</th>
                      <th className="pb-2 font-medium text-right">Cant.</th>
                      <th className="pb-2 font-medium text-right">Venta</th>
                      <th className="pb-2 font-medium text-right">Costo</th>
                      <th className="pb-2 font-medium text-right">Margen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {profitability.byProduct.slice(0, 12).map((row) => (
                      <tr key={row.productKey}>
                        <td className="py-2.5 pr-2 font-medium text-white truncate max-w-[180px]">
                          {row.productName}
                        </td>
                        <td className="py-2.5 text-right text-[rgba(240,230,211,0.75)]">{row.qtySold}</td>
                        <td className="py-2.5 text-right font-mono text-white">
                          {formatMoney(row.revenueCents)}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[#e5a43b]">
                          {formatMoney(row.recipeCostCents)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono font-bold ${
                            row.marginPct >= 60 ? 'text-[#25d366]' : 'text-[#e8d090]'
                          }`}
                        >
                          {row.marginPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);

ProfitabilityTipsPanel.displayName = 'ProfitabilityTipsPanel';
