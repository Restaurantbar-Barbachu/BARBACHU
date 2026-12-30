import type {
  CashCutRecord,
  CashRegister,
  ExpenseCategory,
  ExpenseRecord,
  InventoryItem,
  ProductRecipe,
  Sale,
} from '../types';
import { computeRecipeCostCents } from './recipes';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Insumos',
  'Renta',
  'Servicios',
  'Nómina',
  'Mantenimiento',
  'Otros',
];

export const DEFAULT_CASH_REGISTERS: CashRegister[] = [
  { id: 'caja-principal', name: 'Caja Principal', area: 'Salón', isActive: true, isDefault: true },
  { id: 'caja-barra', name: 'Barra', area: 'Barra', isActive: true },
  { id: 'caja-terraza', name: 'Terraza', area: 'Terraza', isActive: true },
];

const LS_KEYS = {
  cashRegisters: 'barbachu_cash_registers_v1',
  userRegisterMap: 'barbachu_user_register_map_v1',
  activeRegisterId: 'barbachu_active_register_id_v1',
  cutHistory: 'barbachu_cash_cut_history_v1',
  blindCutEnabled: 'barbachu_blind_cut_enabled_v1',
  expenses: 'barbachu_expenses_v1',
  saleRegisterMap: 'barbachu_sale_register_map_v1',
} as const;

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCashRegisters(): CashRegister[] {
  const list = safeReadJson<CashRegister[]>(LS_KEYS.cashRegisters, DEFAULT_CASH_REGISTERS);
  if (!Array.isArray(list) || list.length === 0) return DEFAULT_CASH_REGISTERS;
  return list;
}

export function saveCashRegisters(registers: CashRegister[]): void {
  safeWriteJson(LS_KEYS.cashRegisters, registers);
}

export function loadUserRegisterAssignments(): Record<string, string[]> {
  return safeReadJson<Record<string, string[]>>(LS_KEYS.userRegisterMap, {});
}

export function saveUserRegisterAssignments(map: Record<string, string[]>): void {
  safeWriteJson(LS_KEYS.userRegisterMap, map);
}

export function getAllowedRegistersForUser(
  userId: string,
  role: string,
  registers: CashRegister[],
  assignments: Record<string, string[]>
): CashRegister[] {
  const active = registers.filter((r) => r.isActive);
  if (role === 'admin') return active;
  const assigned = assignments[userId];
  if (!assigned || assigned.length === 0) return active;
  const filtered = active.filter((r) => assigned.includes(r.id));
  return filtered.length > 0 ? filtered : active;
}

export function loadActiveCashRegisterId(): string {
  const stored = safeReadJson<string>(LS_KEYS.activeRegisterId, '');
  return stored || DEFAULT_CASH_REGISTERS[0].id;
}

export function saveActiveCashRegisterId(id: string): void {
  safeWriteJson(LS_KEYS.activeRegisterId, id);
}

export function loadSaleRegisterMap(): Record<string, string> {
  return safeReadJson<Record<string, string>>(LS_KEYS.saleRegisterMap, {});
}

export function recordSaleRegister(saleId: string, registerId: string): void {
  if (!saleId || !registerId) return;
  const map = loadSaleRegisterMap();
  map[saleId] = registerId;
  // Keep map bounded to the latest 1,500 sales
  const keys = Object.keys(map);
  if (keys.length > 1500) {
    for (const k of keys.slice(0, keys.length - 1500)) delete map[k];
  }
  safeWriteJson(LS_KEYS.saleRegisterMap, map);
}

export function loadBlindCutEnabled(): boolean {
  return safeReadJson<boolean>(LS_KEYS.blindCutEnabled, true);
}

export function saveBlindCutEnabled(enabled: boolean): void {
  safeWriteJson(LS_KEYS.blindCutEnabled, enabled);
}

export function loadCashCutHistory(): CashCutRecord[] {
  const rows = safeReadJson<CashCutRecord[]>(LS_KEYS.cutHistory, []);
  return Array.isArray(rows) ? rows : [];
}

export function appendCashCutRecord(record: CashCutRecord): CashCutRecord[] {
  const existing = loadCashCutHistory();
  const next = [record, ...existing.filter((r) => r.id !== record.id)].slice(0, 120);
  safeWriteJson(LS_KEYS.cutHistory, next);
  return next;
}

export function loadExpenses(): ExpenseRecord[] {
  const rows = safeReadJson<ExpenseRecord[]>(LS_KEYS.expenses, []);
  return Array.isArray(rows) ? rows : [];
}

export function saveExpenses(expenses: ExpenseRecord[]): void {
  safeWriteJson(LS_KEYS.expenses, expenses);
}

export interface BlindCutCalculation {
  expectedCashCents: number;
  actualCashCents: number;
  differenceCents: number;
  expectedCardCents: number;
  countedCardCents: number;
  cardDifferenceCents: number;
  expectedTransferCents: number;
  countedTransferCents: number;
  transferDifferenceCents: number;
  totalDifferenceCents: number;
}

export function computeBlindCutSummary(params: {
  expectedCashCents: number;
  expectedCardCents: number;
  expectedTransferCents: number;
  countedCashCents: number;
  countedCardCents: number;
  countedTransferCents: number;
}): BlindCutCalculation {
  const expectedCashCents = Math.round(params.expectedCashCents || 0);
  const expectedCardCents = Math.round(params.expectedCardCents || 0);
  const expectedTransferCents = Math.round(params.expectedTransferCents || 0);
  const actualCashCents = Math.round(params.countedCashCents || 0);
  const countedCardCents = Math.round(params.countedCardCents || 0);
  const countedTransferCents = Math.round(params.countedTransferCents || 0);

  const differenceCents = actualCashCents - expectedCashCents;
  const cardDifferenceCents = countedCardCents - expectedCardCents;
  const transferDifferenceCents = countedTransferCents - expectedTransferCents;

  return {
    expectedCashCents,
    actualCashCents,
    differenceCents,
    expectedCardCents,
    countedCardCents,
    cardDifferenceCents,
    expectedTransferCents,
    countedTransferCents,
    transferDifferenceCents,
    totalDifferenceCents: differenceCents + cardDifferenceCents + transferDifferenceCents,
  };
}

export type ExpenseDueAlert = 'pagado' | 'vencido' | 'proximo' | 'ok';

export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getExpenseDueAlert(
  expense: Pick<ExpenseRecord, 'status' | 'dueDate'>,
  now: Date = new Date()
): ExpenseDueAlert {
  if (expense.status === 'pagado') return 'pagado';
  const todayStr = toLocalIsoDate(now);
  if (!expense.dueDate) return 'ok';
  if (expense.dueDate < todayStr) return 'vencido';
  const soonDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
  const soonStr = toLocalIsoDate(soonDate);
  if (expense.dueDate <= soonStr) return 'proximo';
  return 'ok';
}

export interface IncomeStatementSummary {
  rangeDays: 1 | 7 | 30;
  netSalesCents: number;
  cogsCents: number;
  insumosExpensesCents: number;
  operatingExpensesCents: number;
  totalExpensesCents: number;
  estimatedProfitCents: number;
  marginPct: number;
  ticketsCount: number;
  overdueExpensesCount: number;
  upcomingExpensesCount: number;
}

export function computeIncomeStatement(params: {
  sales: Sale[];
  expenses: ExpenseRecord[];
  recipes: ProductRecipe[];
  inventory: Record<number, InventoryItem>;
  rangeDays: 1 | 7 | 30;
  now?: Date;
}): IncomeStatementSummary {
  const now = params.now ? new Date(params.now.getTime()) : new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (params.rangeDays - 1));
  const cutoffStr = toLocalIsoDate(cutoff);
  const cutoffMs = cutoff.getTime();

  const recipeCostByKey = new Map<string, number>();
  for (const r of params.recipes || []) {
    recipeCostByKey.set(r.productKey, computeRecipeCostCents(r, params.inventory || {}));
  }

  let netSalesCents = 0;
  let cogsCents = 0;
  let ticketsCount = 0;

  for (const sale of params.sales || []) {
    if (!sale?.paidAt) continue;
    const paidMs = new Date(sale.paidAt).getTime();
    if (Number.isNaN(paidMs) || paidMs < cutoffMs) continue;
    netSalesCents += Math.max(0, Math.round(Number(sale.totalCents) || 0));
    ticketsCount += 1;
    if (typeof sale.recipeCostCents === 'number' && sale.recipeCostCents > 0) {
      cogsCents += Math.round(sale.recipeCostCents);
    } else {
      for (const item of sale.items || []) {
        const unitCost =
          typeof item.recipeCostCents === 'number' && item.recipeCostCents > 0
            ? item.recipeCostCents
            : recipeCostByKey.get(item.key) || 0;
        cogsCents += Math.round(unitCost * (item.qty || 1));
      }
    }
  }

  let insumosExpensesCents = 0;
  let operatingExpensesCents = 0;
  let overdueExpensesCount = 0;
  let upcomingExpensesCount = 0;

  for (const exp of params.expenses || []) {
    const alert = getExpenseDueAlert(exp, now);
    if (alert === 'vencido') overdueExpensesCount += 1;
    if (alert === 'proximo') upcomingExpensesCount += 1;

    const refDate = (exp.paidAt ? exp.paidAt.slice(0, 10) : exp.dueDate || exp.createdAt.slice(0, 10));
    if (refDate < cutoffStr) continue;
    const amt = Math.max(0, Math.round(Number(exp.amountCents) || 0));
    if (exp.category === 'Insumos') {
      insumosExpensesCents += amt;
    } else {
      operatingExpensesCents += amt;
    }
  }

  // If no recipe COGS is tracked, include Insumos expenses as COGS proxy to avoid double counting.
  const effectiveCogsCents = cogsCents > 0 ? cogsCents : insumosExpensesCents;
  const totalExpensesCents = operatingExpensesCents + (cogsCents > 0 ? 0 : insumosExpensesCents);
  const estimatedProfitCents = netSalesCents - effectiveCogsCents - operatingExpensesCents;
  const marginPct =
    netSalesCents > 0 ? Math.round((estimatedProfitCents / netSalesCents) * 1000) / 10 : 0;

  return {
    rangeDays: params.rangeDays,
    netSalesCents,
    cogsCents: effectiveCogsCents,
    insumosExpensesCents,
    operatingExpensesCents,
    totalExpensesCents,
    estimatedProfitCents,
    marginPct,
    ticketsCount,
    overdueExpensesCount,
    upcomingExpensesCount,
  };
}
