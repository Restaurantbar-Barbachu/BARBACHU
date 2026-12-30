import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowRight, Loader2, Package, ShieldAlert, TrendingUp } from 'lucide-react';
import type { FullPosState } from '../../types';
import { formatMoney } from '../../storage';
import {
  buildHourlySalesTrend,
  buildInventoryLevels,
  buildSalesTrend,
  buildStockThresholdMonitor,
  type InventoryHealthStatus,
} from '../../utils/dashboardMetrics';
import type { SalesHistoryCoverageState } from '../../utils/salesWindow';
import { DailyCashCutSummaryPanel } from '../pos/DailyCashCutSummaryPanel';

interface PosDashboardPanelProps {
  state: FullPosState;
  canViewInventory: boolean;
  canViewFinancials?: boolean;
  canViewPos: boolean;
  historyStatus?: SalesHistoryCoverageState;
  onEnsureRangeDays?: (days: number) => void;
  onOpenInventory: () => void;
  onOpenPos: () => void;
  onOpenCashier?: () => void;
}

const INVENTORY_STATUS_META: Record<
  InventoryHealthStatus,
  { label: string; color: string; textClass: string }
> = {
  critico: {
    label: 'Crítico',
    color: '#e05252',
    textClass: 'text-danger',
  },
  bajo: {
    label: 'Bajo',
    color: '#e5a43b',
    textClass: 'text-warning',
  },
  optimo: {
    label: 'Óptimo',
    color: '#25d366',
    textClass: 'text-success',
  },
};

const SalesTooltip = ({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ value?: number; payload?: { tickets?: number } }>;
  label?: string;
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0];
  const amount = typeof point.value === 'number' ? point.value : 0;
  const tickets = point.payload?.tickets ?? 0;

  return (
    <div className="rounded-2xl bg-surface-elevated/95 backdrop-blur-xl border border-white/15 px-3.5 py-2.5 text-xs shadow-2xl space-y-1">
      <div className="font-serif font-bold text-white">{label}</div>
      <div className="font-mono font-bold text-accent-bright tabular-nums">
        ${amount.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN
      </div>
      <div className="text-[rgba(240,230,211,0.68)] tabular-nums">
        {tickets} {tickets === 1 ? 'ticket cobrado' : 'tickets cobrados'}
      </div>
    </div>
  );
};

const InventoryTooltip = ({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{
    payload?: {
      fullName: string;
      stock: number;
      minStock: number;
      maxStock?: number;
      unidad: string;
      categoria: string;
      status: InventoryHealthStatus;
    };
  }>;
}) => {
  if (!active || !payload || !payload[0]?.payload) return null;
  const item = payload[0].payload;
  const meta = INVENTORY_STATUS_META[item.status];

  return (
    <div className="rounded-2xl bg-surface-elevated/95 backdrop-blur-xl border border-white/15 px-3.5 py-2.5 text-xs shadow-2xl space-y-1">
      <div className="font-semibold text-white">{item.fullName}</div>
      <div className="text-[rgba(240,230,211,0.68)]">
        {item.categoria} · Estado: <strong className={meta.textClass}>{meta.label}</strong>
      </div>
      <div className="font-mono text-white tabular-nums pt-0.5">
        Existencia: <strong className="text-accent-bright">{item.stock}</strong> {item.unidad}
        {' / '}Mín: {item.minStock}
        {item.maxStock && item.maxStock > 0 ? ` · Máx: ${item.maxStock}` : ''} {item.unidad}
      </div>
    </div>
  );
};

export const PosDashboardPanel: React.FC<PosDashboardPanelProps> = ({
  state,
  canViewInventory,
  canViewFinancials = true,
  canViewPos,
  historyStatus,
  onEnsureRangeDays,
  onOpenInventory,
  onOpenPos,
  onOpenCashier,
}) => {
  const [salesMode, setSalesMode] = useState<'daily' | 'hourly'>('daily');

  useEffect(() => {
    if (canViewFinancials) {
      onEnsureRangeDays?.(7);
    }
  }, [canViewFinancials, onEnsureRangeDays]);

  const isLoadingHistory = Boolean(historyStatus?.loading && historyStatus.loadedDays < 7);
  const hasPartialNotice = Boolean(!isLoadingHistory && historyStatus && (historyStatus.error || !historyStatus.complete));

  const dailyTrend = useMemo(() => buildSalesTrend(state.sales, 7), [state.sales]);
  const hourlyTrend = useMemo(() => buildHourlySalesTrend(state.sales), [state.sales]);
  const inventoryMetrics = useMemo(() => buildInventoryLevels(state.inventory, 8), [state.inventory]);
  const thresholdMonitor = useMemo(() => buildStockThresholdMonitor(state.inventory), [state.inventory]);

  const weeklyTotalCents = useMemo(
    () => Math.round(dailyTrend.reduce((acc, p) => acc + p.ventas * 100, 0)),
    [dailyTrend]
  );

  const hasAnySales = useMemo(
    () =>
      salesMode === 'daily'
        ? dailyTrend.some((d) => d.ventas > 0)
        : hourlyTrend.some((h) => h.ventas > 0),
    [salesMode, dailyTrend, hourlyTrend]
  );

  if (!canViewFinancials && !canViewInventory) {
    return null;
  }

  const colSpanClass = canViewFinancials && canViewInventory ? 'xl:col-span-6' : 'xl:col-span-12';

  return (
    <section
      aria-label="Panel de control de ventas e inventario"
      className="grid grid-cols-1 xl:grid-cols-12 gap-6"
    >
      {/* Left: Sales Trends Chart */}
      {canViewFinancials && (
      <div className={`${colSpanClass} surface-card p-5 sm:p-6 flex flex-col justify-between gap-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-separator">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-inner bg-accent/15 border border-accent/30 flex items-center justify-center text-accent-bright shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
                Tendencia de Ventas
              </h3>
              <p className="text-xs text-[rgba(240,230,211,0.68)] tabular-nums">
                {salesMode === 'daily'
                  ? `Últimos 7 días · ${formatMoney(weeklyTotalCents)} acumulados`
                  : 'Distribución por hora del día en curso'}
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="Periodo de tendencia de ventas"
            className="inline-flex p-1 rounded-2xl bg-surface-bg/80 border border-white/10 self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setSalesMode('daily')}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                salesMode === 'daily'
                  ? 'bg-accent text-surface-bg font-bold'
                  : 'text-[rgba(240,230,211,0.68)] hover:text-white'
              }`}
            >
              7 Días
            </button>
            <button
              type="button"
              onClick={() => setSalesMode('hourly')}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                salesMode === 'hourly'
                  ? 'bg-accent text-surface-bg font-bold'
                  : 'text-[rgba(240,230,211,0.68)] hover:text-white'
              }`}
            >
              Por Hora
            </button>
          </div>
        </div>

        {(isLoadingHistory || hasPartialNotice) && (
          <div className="px-3 py-2 rounded-xl bg-surface-bg/60 border border-accent/25 text-xs text-accent-bright flex items-center gap-2">
            {isLoadingHistory && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-accent" />}
            <span>
              {isLoadingHistory
                ? 'Cargando historial de últimos 7 días...'
                : historyStatus?.error || 'Mostrando historial parcial según límite de consulta.'}
            </span>
          </div>
        )}

        <div className="h-64 w-full">
          {!hasAnySales ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 rounded-2xl bg-white/[0.02] border border-dashed border-white/10 gap-3">
              <p className="text-sm font-semibold text-white">
                {isLoadingHistory ? 'Consultando ventas de los últimos 7 días...' : 'Sin ventas registradas en este periodo'}
              </p>
              <p className="text-xs text-[rgba(240,230,211,0.68)] max-w-sm">
                Las curvas de ingresos aparecerán automáticamente al cerrar tu primera cuenta en Caja.
              </p>
              {canViewPos && (
                <button
                  type="button"
                  onClick={onOpenPos}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-accent hover:bg-accent-bright text-surface-bg text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  Abrir Comandero <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {salesMode === 'daily' ? (
                <AreaChart data={dailyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dashboardGoldArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#c8a84b" stopOpacity={0.45} />
                      <stop offset="95%" stopColor="#c8a84b" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(240,230,211,0.06)" />
                  <XAxis
                    dataKey="date"
                    stroke="rgba(240,230,211,0.45)"
                    tick={{ fill: 'rgba(240,230,211,0.72)', fontSize: 11 }}
                  />
                  <YAxis
                    stroke="rgba(240,230,211,0.45)"
                    tick={{ fill: 'rgba(240,230,211,0.72)', fontSize: 11 }}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip content={<SalesTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="ventas"
                    name="Ventas"
                    stroke="#c8a84b"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#dashboardGoldArea)"
                  />
                </AreaChart>
              ) : (
                <BarChart data={hourlyTrend} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(240,230,211,0.06)" />
                  <XAxis
                    dataKey="hora"
                    stroke="rgba(240,230,211,0.45)"
                    tick={{ fill: 'rgba(240,230,211,0.72)', fontSize: 11 }}
                  />
                  <YAxis
                    stroke="rgba(240,230,211,0.45)"
                    tick={{ fill: 'rgba(240,230,211,0.72)', fontSize: 11 }}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip content={<SalesTooltip />} />
                  <Bar dataKey="ventas" name="Ventas por Hora" fill="#c8a84b" radius={[6, 6, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </div>
      )}

      {/* Right: Current Inventory Levels Chart */}
      {canViewInventory && (
      <div className={`${colSpanClass} surface-card p-5 sm:p-6 flex flex-col justify-between gap-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-separator">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-inner bg-success-surface border border-success/30 flex items-center justify-center text-success shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
                Niveles de Inventario Actuales
              </h3>
              <p className="text-xs text-[rgba(240,230,211,0.72)] tabular-nums">
                {inventoryMetrics.totalItems} insumos · {inventoryMetrics.criticalCount} críticos ·{' '}
                {inventoryMetrics.lowCount} bajos · Valor{' '}
                {formatMoney(Math.round(inventoryMetrics.totalValuation * 100))}
              </p>
            </div>
          </div>

          {canViewInventory && (
            <button
              type="button"
              onClick={onOpenInventory}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-accent-bright inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 transition-colors"
            >
              Gestionar Stock <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="h-64 w-full">
          {inventoryMetrics.chartItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 rounded-2xl bg-white/[0.02] border border-dashed border-white/10 gap-3">
              <p className="text-sm font-semibold text-white">Sin insumos registrados en inventario</p>
              <p className="text-xs text-[rgba(240,230,211,0.68)] max-w-sm">
                Registra insumos y existencias mínimas para monitorear alertas de resurtido aquí.
              </p>
              {canViewInventory && (
                <button
                  type="button"
                  onClick={onOpenInventory}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-success text-surface-bg text-xs font-bold whitespace-nowrap"
                >
                  Ir a Inventario
                </button>
              )}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                layout="vertical"
                data={inventoryMetrics.chartItems}
                margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(240,230,211,0.06)" />
                <XAxis
                  type="number"
                  stroke="rgba(240,230,211,0.45)"
                  tick={{ fill: 'rgba(240,230,211,0.72)', fontSize: 11 }}
                />
                <YAxis
                  type="category"
                  dataKey="shortName"
                  width={118}
                  stroke="rgba(240,230,211,0.45)"
                  tick={{ fill: '#f0e6d3', fontSize: 11 }}
                />
                <Tooltip content={<InventoryTooltip />} />
                <Bar dataKey="stock" name="Existencia" radius={[0, 6, 6, 0]}>
                  {inventoryMetrics.chartItems.map((entry) => (
                    <Cell
                      key={entry.clave}
                      fill={INVENTORY_STATUS_META[entry.status].color}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Accessible legend with explicit text labels (not color-only) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs text-[rgba(240,230,211,0.72)] tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-danger" aria-hidden="true" />
              Crítico ({inventoryMetrics.criticalCount})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#e5a43b]" aria-hidden="true" />
              Bajo ({inventoryMetrics.lowCount})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-success" aria-hidden="true" />
              Óptimo ({inventoryMetrics.healthyCount})
            </span>
          </div>
          <span className="text-[rgba(240,230,211,0.68)]">Prioridad de resurtido</span>
        </div>
      </div>
      )}

      {/* Full-width Stock Threshold Monitor Card */}
      {canViewInventory && (
      <div
        role={thresholdMonitor.hasLowStockWarning ? 'alert' : undefined}
        aria-live={thresholdMonitor.hasLowStockWarning ? 'polite' : undefined}
        className={`xl:col-span-12 surface-card p-5 sm:p-6 space-y-4 ${
          thresholdMonitor.hasLowStockWarning
            ? 'border-danger/45 bg-surface-elevated'
            : 'border-separator'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                thresholdMonitor.hasLowStockWarning
                  ? 'bg-danger/20 border-danger/40 text-danger'
                  : thresholdMonitor.nearMinItems.length > 0
                  ? 'bg-warning/15 border-warning/35 text-warning'
                  : 'bg-success/15 border-success/30 text-success'
              }`}
            >
              {thresholdMonitor.hasLowStockWarning ? (
                <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div>
              <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
                {thresholdMonitor.hasLowStockWarning
                  ? 'Advertencia: Stock bajo en inventario'
                  : 'Monitor de Umbrales de Stock (Mín / Máx)'}
              </h3>
              <p className="text-xs text-[rgba(240,230,211,0.75)] tabular-nums">
                {thresholdMonitor.hasLowStockWarning
                  ? `${thresholdMonitor.belowMinItems.length} por debajo del mínimo · ${thresholdMonitor.atMinItems.length} en el límite · ${thresholdMonitor.monitoredCount} monitoreados`
                  : thresholdMonitor.monitoredCount > 0
                  ? `${thresholdMonitor.monitoredCount} insumos monitoreados · ${thresholdMonitor.nearMinItems.length} próximos al mínimo · ${thresholdMonitor.healthyCount} en rango óptimo`
                  : 'Sin umbrales mínimos definidos todavía · Configura Stock Mínimo y Máximo en Inventario'}
              </p>
            </div>
          </div>

          {canViewInventory && (
            <button
              type="button"
              onClick={onOpenInventory}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 transition-colors ${
                thresholdMonitor.hasLowStockWarning
                  ? 'bg-danger hover:bg-danger/90 text-white'
                  : 'bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-accent-bright'
              }`}
            >
              {thresholdMonitor.hasLowStockWarning ? 'Reabastecer Stock' : 'Configurar Mín / Máx'}
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {thresholdMonitor.warningItems.length > 0 ? (
          <div className="divide-y divide-white/10">
            {thresholdMonitor.warningItems.slice(0, 6).map((entry) => (
              <div
                key={entry.clave}
                className="py-3 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold text-white truncate">{entry.descripcion}</span>
                    <span aria-hidden="true" className="text-[rgba(240,230,211,0.35)]">·</span>
                    <span className="text-[rgba(240,230,211,0.68)]">{entry.categoria}</span>
                    <span aria-hidden="true" className="text-[rgba(240,230,211,0.35)]">·</span>
                    <span className="font-semibold text-danger inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      {entry.stock <= 0
                        ? 'Stock bajo (Agotado)'
                        : entry.isBelowMin
                        ? `Stock bajo (−${entry.deficitToMin} ${entry.unidad} bajo mínimo)`
                        : 'Stock bajo (En límite mínimo)'}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <svg
                      viewBox="0 0 100 6"
                      className="w-40 sm:w-52 h-1.5 rounded-full overflow-hidden shrink-0"
                      role="img"
                      aria-label={`Nivel de ${entry.descripcion}: ${entry.stock} de mínimo ${entry.minStock} ${entry.unidad}`}
                    >
                      <rect x="0" y="0" width="100" height="6" rx="3" fill="rgba(255,255,255,0.1)" />
                      <rect
                        x="0"
                        y="0"
                        width={Math.max(entry.stock > 0 ? 4 : 0, entry.fillPercent)}
                        height="6"
                        rx="3"
                        fill={entry.isBelowMin ? '#e05252' : '#e5a43b'}
                      />
                      {entry.minMarkerPercent > 0 && (
                        <line
                          x1={entry.minMarkerPercent}
                          y1="0"
                          x2={entry.minMarkerPercent}
                          y2="6"
                          stroke="#f0e6d3"
                          strokeWidth="1.5"
                        />
                      )}
                    </svg>
                    <span className="font-mono tabular-nums text-[rgba(240,230,211,0.75)]">
                      Actual <strong className="text-danger">{entry.stock}</strong> / Mín{' '}
                      <strong className="text-white">{entry.minStock}</strong>
                      {entry.maxStock > 0 ? ` / Máx ${entry.maxStock}` : ''} {entry.unidad}
                    </span>
                  </div>
                </div>

                <div className="font-mono tabular-nums text-left md:text-right shrink-0">
                  <div className="text-[rgba(240,230,211,0.65)]">Compra sugerida</div>
                  <div className="font-bold text-accent-bright">
                    +{entry.suggestedReorder} {entry.unidad}
                  </div>
                </div>
              </div>
            ))}
            {thresholdMonitor.warningItems.length > 6 && (
              <div className="pt-3 text-xs text-[rgba(240,230,211,0.72)] tabular-nums">
                Y {thresholdMonitor.warningItems.length - 6} artículo(s) más con advertencia de stock bajo en Inventario.
              </div>
            )}
          </div>
        ) : thresholdMonitor.nearMinItems.length > 0 ? (
          <div className="divide-y divide-white/10">
            {thresholdMonitor.nearMinItems.slice(0, 4).map((entry) => (
              <div
                key={entry.clave}
                className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs tabular-nums"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-white">{entry.descripcion}</span>
                  <span className="text-[rgba(240,230,211,0.65)]"> · Próximo a umbral mínimo</span>
                </div>
                <span className="font-mono text-warning shrink-0">
                  {entry.stock} / Mín {entry.minStock} {entry.unidad}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      )}

      {canViewFinancials && (
        <div className="col-span-full xl:col-span-12 w-full min-w-0">
          <DailyCashCutSummaryPanel
            state={state}
            onEnsureRangeDays={onEnsureRangeDays}
            onOpenCashier={onOpenCashier}
          />
        </div>
      )}
    </section>
  );
};
