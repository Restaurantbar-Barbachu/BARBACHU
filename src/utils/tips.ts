import type { PaymentMethod, Sale, TipMethod } from '../types';

export const QUICK_TIP_PERCENTAGES = [0, 10, 15, 20] as const;

export function computeTipCentsFromPct(subtotalCents: number, pct: number): number {
  const safeSubtotal = Math.max(0, Math.round(Number(subtotalCents) || 0));
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  return Math.round((safeSubtotal * safePct) / 100);
}

export function parseFixedTipPesosToCents(raw: string): number {
  const cleaned = raw.replace(/[^0-9.,]/g, '').replace(',', '.').trim();
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

export function resolveDefaultTipMethod(paymentMethod: PaymentMethod): TipMethod {
  if (paymentMethod === 'tarjeta') return 'tarjeta';
  if (paymentMethod === 'transferencia') return 'transferencia';
  return 'efectivo';
}

export interface WaiterTipSummary {
  waiter: string;
  ordersCount: number;
  salesTotalCents: number;
  tipsTotalCents: number;
  tipsCashCents: number;
  tipsCardCents: number;
  tipsTransferCents: number;
}

export function aggregateTipsByWaiter(sales: Sale[]): WaiterTipSummary[] {
  const map = new Map<string, WaiterTipSummary>();

  for (const sale of sales) {
    const waiter = (sale.waiter || 'Sin asignar').trim() || 'Sin asignar';
    const current = map.get(waiter) || {
      waiter,
      ordersCount: 0,
      salesTotalCents: 0,
      tipsTotalCents: 0,
      tipsCashCents: 0,
      tipsCardCents: 0,
      tipsTransferCents: 0,
    };

    const tipCents = Math.max(0, Math.round(Number(sale.tipCents) || 0));
    const method: TipMethod =
      sale.tipMethod || resolveDefaultTipMethod(sale.paymentMethod);

    current.ordersCount += 1;
    current.salesTotalCents += Math.max(0, Math.round(Number(sale.totalCents) || 0));
    current.tipsTotalCents += tipCents;
    if (method === 'efectivo') current.tipsCashCents += tipCents;
    else if (method === 'tarjeta') current.tipsCardCents += tipCents;
    else current.tipsTransferCents += tipCents;

    map.set(waiter, current);
  }

  return Array.from(map.values()).sort(
    (a, b) => b.tipsTotalCents - a.tipsTotalCents || b.salesTotalCents - a.salesTotalCents
  );
}

export function summarizeTipsByMethod(sales: Sale[]): {
  cashCents: number;
  cardCents: number;
  transferCents: number;
  totalCents: number;
} {
  let cashCents = 0;
  let cardCents = 0;
  let transferCents = 0;

  for (const sale of sales) {
    const tipCents = Math.max(0, Math.round(Number(sale.tipCents) || 0));
    if (tipCents <= 0) continue;
    const method: TipMethod =
      sale.tipMethod || resolveDefaultTipMethod(sale.paymentMethod);
    if (method === 'efectivo') cashCents += tipCents;
    else if (method === 'tarjeta') cardCents += tipCents;
    else transferCents += tipCents;
  }

  return {
    cashCents,
    cardCents,
    transferCents,
    totalCents: cashCents + cardCents + transferCents,
  };
}
