import type { AuditLogEntry, CashShift, PaymentMethod, Sale } from '../types';

export type PaymentBreakdownKey = 'efectivo' | 'tarjeta' | 'transferencia';

export interface PaymentMethodSummaryRow {
  method: PaymentBreakdownKey;
  label: string;
  amountCents: number;
  tipsCents: number;
  ticketsCount: number;
  sharePct: number;
}

export interface DailyCutRow {
  dateKey: string;
  label: string;
  salesCount: number;
  grossCents: number;
  discountCents: number;
  totalCents: number;
  tipsCents: number;
  cashCents: number;
  cardCents: number;
  transferCents: number;
  mixedCount: number;
  cutsRecorded: number;
}

export interface RecordedShiftCut {
  id: string;
  at: string;
  user: string;
  detail: string;
}

export interface DailyCashCutSummary {
  rangeDays: 1 | 7;
  totalSalesCents: number;
  totalDiscountCents: number;
  totalTipsCents: number;
  ticketsCount: number;
  avgTicketCents: number;
  mixedSalesCount: number;
  methods: PaymentMethodSummaryRow[];
  dailyRows: DailyCutRow[];
  recentCuts: RecordedShiftCut[];
  activeShift: {
    isOpen: boolean;
    openedAt: string;
    closedAt?: string;
    initialCashCents: number;
    cashSalesCents: number;
    cardSalesCents: number;
    transferSalesCents: number;
    depositosCents: number;
    retirosCents: number;
    expectedCashCents: number;
    actualCashCents?: number;
    differenceCents?: number;
    totalTipsCents: number;
  };
}

const METHOD_LABELS: Record<PaymentBreakdownKey, string> = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
};

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'Hoy';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('es-MX', { weekday: 'short', day: '2-digit', month: 'short' });
}

function splitSalePaymentAmounts(sale: Sale): {
  cashCents: number;
  cardCents: number;
  transferCents: number;
  isMixed: boolean;
} {
  const total = Math.max(0, Math.round(Number(sale.totalCents) || 0));
  const method: PaymentMethod = sale.paymentMethod || 'efectivo';

  if (method === 'efectivo') {
    return { cashCents: total, cardCents: 0, transferCents: 0, isMixed: false };
  }
  if (method === 'tarjeta') {
    return { cashCents: 0, cardCents: total, transferCents: 0, isMixed: false };
  }
  if (method === 'transferencia') {
    return { cashCents: 0, cardCents: 0, transferCents: total, isMixed: false };
  }

  // Mixto: split using recorded cash/card amounts, clamping against total.
  const rawCash = Math.max(0, Math.round(Number(sale.amountCash) || 0));
  const rawCard = Math.max(0, Math.round(Number(sale.amountCard) || 0));
  const change = Math.max(0, Math.round(Number(sale.changeGiven) || 0));
  const netCash = Math.max(0, rawCash - change);

  if (netCash + rawCard > 0) {
    const clampedCard = Math.min(rawCard, total);
    const remainingForCash = Math.max(0, total - clampedCard);
    const assignedCash = Math.min(netCash, remainingForCash);
    const residual = Math.max(0, total - assignedCash - clampedCard);
    return {
      cashCents: assignedCash + (rawCard === 0 ? residual : 0),
      cardCents: clampedCard + (rawCard > 0 ? residual : 0),
      transferCents: 0,
      isMixed: true,
    };
  }

  // Fallback when mixto lacks explicit split fields.
  const half = Math.floor(total / 2);
  return { cashCents: half, cardCents: total - half, transferCents: 0, isMixed: true };
}

function resolveTipMethod(sale: Sale): PaymentBreakdownKey {
  if (sale.tipMethod === 'efectivo' || sale.tipMethod === 'tarjeta' || sale.tipMethod === 'transferencia') {
    return sale.tipMethod;
  }
  if (sale.paymentMethod === 'tarjeta') return 'tarjeta';
  if (sale.paymentMethod === 'transferencia') return 'transferencia';
  return 'efectivo';
}

export function isCashCutAuditEntry(entry: AuditLogEntry): boolean {
  const action = String(entry.action || '').toLowerCase();
  return action.includes('corte de caja') || action.includes('corte z');
}

export function buildDailyCashCutSummary(params: {
  sales: Sale[];
  audit: AuditLogEntry[];
  shift: CashShift;
  rangeDays: 1 | 7;
  now?: Date;
}): DailyCashCutSummary {
  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const todayKey = toLocalDateKey(now);

  const allowedDateKeys: string[] = [];
  for (let offset = params.rangeDays - 1; offset >= 0; offset--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    allowedDateKeys.push(toLocalDateKey(day));
  }
  const allowedKeySet = new Set(allowedDateKeys);

  const methodTotals: Record<PaymentBreakdownKey, { amountCents: number; tipsCents: number; ticketsCount: number }> = {
    efectivo: { amountCents: 0, tipsCents: 0, ticketsCount: 0 },
    tarjeta: { amountCents: 0, tipsCents: 0, ticketsCount: 0 },
    transferencia: { amountCents: 0, tipsCents: 0, ticketsCount: 0 },
  };

  const dailyMap = new Map<string, DailyCutRow>();
  for (const dateKey of allowedDateKeys) {
    dailyMap.set(dateKey, {
      dateKey,
      label: formatDayLabel(dateKey, todayKey),
      salesCount: 0,
      grossCents: 0,
      discountCents: 0,
      totalCents: 0,
      tipsCents: 0,
      cashCents: 0,
      cardCents: 0,
      transferCents: 0,
      mixedCount: 0,
      cutsRecorded: 0,
    });
  }

  let totalSalesCents = 0;
  let totalDiscountCents = 0;
  let totalTipsCents = 0;
  let ticketsCount = 0;
  let mixedSalesCount = 0;

  for (const sale of params.sales || []) {
    if (!sale?.paidAt) continue;
    const paidDate = new Date(sale.paidAt);
    if (Number.isNaN(paidDate.getTime())) continue;
    const dateKey = toLocalDateKey(paidDate);
    if (!allowedKeySet.has(dateKey)) continue;

    const totalCents = Math.max(0, Math.round(Number(sale.totalCents) || 0));
    const discountCents = Math.max(0, Math.round(Number(sale.discountCents) || 0));
    const tipCents = Math.max(0, Math.round(Number(sale.tipCents) || 0));
    const split = splitSalePaymentAmounts(sale);

    totalSalesCents += totalCents;
    totalDiscountCents += discountCents;
    totalTipsCents += tipCents;
    ticketsCount += 1;
    if (split.isMixed) mixedSalesCount += 1;

    if (split.cashCents > 0) {
      methodTotals.efectivo.amountCents += split.cashCents;
      methodTotals.efectivo.ticketsCount += 1;
    }
    if (split.cardCents > 0) {
      methodTotals.tarjeta.amountCents += split.cardCents;
      methodTotals.tarjeta.ticketsCount += 1;
    }
    if (split.transferCents > 0) {
      methodTotals.transferencia.amountCents += split.transferCents;
      methodTotals.transferencia.ticketsCount += 1;
    }
    if (tipCents > 0) {
      const tipKey = resolveTipMethod(sale);
      methodTotals[tipKey].tipsCents += tipCents;
    }

    const row = dailyMap.get(dateKey);
    if (row) {
      row.salesCount += 1;
      row.grossCents += totalCents + discountCents;
      row.discountCents += discountCents;
      row.totalCents += totalCents;
      row.tipsCents += tipCents;
      row.cashCents += split.cashCents;
      row.cardCents += split.cardCents;
      row.transferCents += split.transferCents;
      if (split.isMixed) row.mixedCount += 1;
    }
  }

  const cutEntries = (params.audit || [])
    .filter(isCashCutAuditEntry)
    .filter((entry) => {
      const dt = new Date(entry.at);
      return !Number.isNaN(dt.getTime());
    })
    .sort((a, b) => b.at.localeCompare(a.at));

  for (const entry of cutEntries) {
    const dateKey = toLocalDateKey(new Date(entry.at));
    const row = dailyMap.get(dateKey);
    if (row) row.cutsRecorded += 1;
  }

  const recentCuts: RecordedShiftCut[] = cutEntries
    .filter((entry) => allowedKeySet.has(toLocalDateKey(new Date(entry.at))))
    .slice(0, 6)
    .map((entry) => ({
      id: entry.id,
      at: entry.at,
      user: entry.user || 'Caja',
      detail: entry.detail || entry.action,
    }));

  const methods: PaymentMethodSummaryRow[] = (['efectivo', 'tarjeta', 'transferencia'] as const).map(
    (method) => {
      const bucket = methodTotals[method];
      const sharePct = totalSalesCents > 0 ? Math.round((bucket.amountCents / totalSalesCents) * 1000) / 10 : 0;
      return {
        method,
        label: METHOD_LABELS[method],
        amountCents: bucket.amountCents,
        tipsCents: bucket.tipsCents,
        ticketsCount: bucket.ticketsCount,
        sharePct,
      };
    }
  );

  const dailyRows = Array.from(dailyMap.values()).reverse();
  const avgTicketCents = ticketsCount > 0 ? Math.round(totalSalesCents / ticketsCount) : 0;
  const shift = params.shift;

  return {
    rangeDays: params.rangeDays,
    totalSalesCents,
    totalDiscountCents,
    totalTipsCents,
    ticketsCount,
    avgTicketCents,
    mixedSalesCount,
    methods,
    dailyRows,
    recentCuts,
    activeShift: {
      isOpen: Boolean(shift?.isOpen),
      openedAt: shift?.openedAt || now.toISOString(),
      closedAt: shift?.closedAt,
      initialCashCents: Math.max(0, Math.round(Number(shift?.initialCashCents) || 0)),
      cashSalesCents: Math.max(0, Math.round(Number(shift?.cashSalesCents) || 0)),
      cardSalesCents: Math.max(0, Math.round(Number(shift?.cardSalesCents) || 0)),
      transferSalesCents: Math.max(0, Math.round(Number(shift?.transferSalesCents) || 0)),
      depositosCents: Math.max(0, Math.round(Number(shift?.depositosCents) || 0)),
      retirosCents: Math.max(0, Math.round(Number(shift?.retirosCents) || 0)),
      expectedCashCents: Math.round(Number(shift?.expectedCashCents) || 0),
      actualCashCents:
        typeof shift?.actualCashCents === 'number' ? Math.round(shift.actualCashCents) : undefined,
      differenceCents:
        typeof shift?.differenceCents === 'number' ? Math.round(shift.differenceCents) : undefined,
      totalTipsCents: Math.max(0, Math.round(Number(shift?.totalTipsCents) || 0)),
    },
  };
}
