import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Landmark,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  CashRegister,
  ExpenseCategory,
  ExpenseRecord,
  FullPosState,
  InventoryMovement,
} from '../../types';
import { formatMoney } from '../../storage';
import { uid } from '../../core';
import {
  EXPENSE_CATEGORIES,
  computeIncomeStatement,
  getExpenseDueAlert,
  loadCashRegisters,
  loadExpenses,
  loadUserRegisterAssignments,
  saveCashRegisters,
  saveExpenses,
  saveUserRegisterAssignments,
  toLocalIsoDate,
} from '../../utils/expenses';
import { SectionHeader } from '../ui';
import { auth } from '../../lib/firebase';
import {
  fsDeleteExpense,
  fsSaveCashRegister,
  fsSaveExpense,
  fsSubscribeCashRegisters,
  fsSubscribeExpenses,
  fsUpdateStaffAllowedRegisters,
} from '../../lib/firestoreSync';

interface ExpensesPanelProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  notify: (msg: string) => void;
}

export const ExpensesPanel: React.FC<ExpensesPanelProps> = ({ state, setState, notify }) => {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => loadExpenses());
  const [registers, setRegisters] = useState<CashRegister[]>(() => loadCashRegisters());
  const [assignments, setAssignments] = useState<Record<string, string[]>>(() =>
    loadUserRegisterAssignments()
  );

  // Sync live expenses & cashRegisters from Firestore (fallback stays in localStorage)
  useEffect(() => {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return undefined;
    const unsubExp = fsSubscribeExpenses(
      fbUser,
      (rows) => {
        setExpenses(rows);
        saveExpenses(rows);
      },
      () => undefined
    );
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
    return () => {
      unsubExp();
      unsubReg();
    };
  }, []);

  // Hydrate allowedCashRegisterIds from synced Firestore staff_users
  useEffect(() => {
    const next: Record<string, string[]> = {};
    let hasRemote = false;
    for (const u of state.users || []) {
      if (Array.isArray(u.allowedCashRegisterIds) && u.allowedCashRegisterIds.length > 0) {
        next[u.id] = u.allowedCashRegisterIds;
        hasRemote = true;
      }
    }
    if (hasRemote) {
      setAssignments((prev) => {
        const merged = { ...prev, ...next };
        saveUserRegisterAssignments(merged);
        return merged;
      });
    }
  }, [state.users]);
  const [rangeDays, setRangeDays] = useState<1 | 7 | 30>(7);
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'todas'>('todas');

  // Expense form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Insumos');
  const [amountPesos, setAmountPesos] = useState('');
  const [dueDate, setDueDate] = useState(() => toLocalIsoDate(new Date()));
  const [status, setStatus] = useState<'pagado' | 'pendiente'>('pagado');
  const [notes, setNotes] = useState('');
  const [inventoryClave, setInventoryClave] = useState<string>('');
  const [inventoryQty, setInventoryQty] = useState<string>('');
  const [updateCostAndStock, setUpdateCostAndStock] = useState<boolean>(false);

  // Cash register form
  const [newRegName, setNewRegName] = useState('');
  const [newRegArea, setNewRegArea] = useState('');

  const inventoryList = useMemo(
    () =>
      Object.values(state.inventory || {}).sort((a, b) =>
        a.descripcion.localeCompare(b.descripcion, 'es')
      ),
    [state.inventory]
  );

  const pnl = useMemo(
    () =>
      computeIncomeStatement({
        sales: state.sales || [],
        expenses,
        recipes: state.recipes || [],
        inventory: state.inventory || {},
        rangeDays,
      }),
    [state.sales, expenses, state.recipes, state.inventory, rangeDays]
  );

  const visibleExpenses = useMemo(() => {
    const filtered =
      categoryFilter === 'todas'
        ? expenses
        : expenses.filter((e) => e.category === categoryFilter);
    return filtered.slice().sort((a, b) => (b.dueDate || b.createdAt).localeCompare(a.dueDate || a.createdAt));
  }, [expenses, categoryFilter]);

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const pesos = Number(amountPesos);
    if (!cleanTitle || !Number.isFinite(pesos) || pesos <= 0) {
      notify('Ingresa concepto y monto válido mayor a $0.00.');
      return;
    }
    const amountCents = Math.round(pesos * 100);
    const nowIso = new Date().toISOString();
    const claveNum = Number(inventoryClave);
    const qtyNum = Number(inventoryQty);
    const shouldUpdateInv =
      category === 'Insumos' &&
      updateCostAndStock &&
      Number.isFinite(claveNum) &&
      claveNum > 0 &&
      Number.isFinite(qtyNum) &&
      qtyNum > 0 &&
      Boolean(state.inventory?.[claveNum]);

    const record: ExpenseRecord = {
      id: uid(),
      title: cleanTitle,
      category,
      amountCents,
      dueDate: dueDate || toLocalIsoDate(new Date()),
      status,
      paidAt: status === 'pagado' ? nowIso : undefined,
      notes: notes.trim() || undefined,
      inventoryClave: shouldUpdateInv ? claveNum : undefined,
      inventoryQty: shouldUpdateInv ? qtyNum : undefined,
      updateCostAndStock: shouldUpdateInv || undefined,
      createdAt: nowIso,
      createdBy: state.activeUser?.name || 'Admin',
    };

    const next = [record, ...expenses];
    setExpenses(next);
    saveExpenses(next);
    const fbUser = auth.currentUser;
    if (fbUser?.emailVerified) {
      void fsSaveExpense(record, fbUser, state.authorizedEmails || []).catch(() => {
        notify('Gasto guardado en respaldo local (sin conexión o permiso).');
      });
    }

    if (shouldUpdateInv) {
      const unitCostPesos = Math.round((pesos / qtyNum) * 100) / 100;
      setState((prev) => {
        const existing = prev.inventory[claveNum];
        if (!existing) return prev;
        const updatedItem = {
          ...existing,
          stock: Math.round((existing.stock + qtyNum) * 1000) / 1000,
          costo: unitCostPesos > 0 ? unitCostPesos : existing.costo,
        };
        const mov: InventoryMovement = {
          id: uid(),
          at: nowIso,
          clave: claveNum,
          descripcion: existing.descripcion,
          type: 'entrada',
          qty: qtyNum,
          costUnit: unitCostPesos,
          reason: `Gasto insumos: ${cleanTitle}`,
          user: prev.activeUser?.name || 'Admin',
        };
        return {
          ...prev,
          inventory: { ...prev.inventory, [claveNum]: updatedItem },
          inventoryMovements: [...prev.inventoryMovements, mov],
        };
      });
      notify(`Gasto guardado y stock/costo de ${state.inventory[claveNum].descripcion} actualizado.`);
    } else {
      notify(`Gasto "${cleanTitle}" registrado.`);
    }

    setTitle('');
    setAmountPesos('');
    setNotes('');
    setInventoryClave('');
    setInventoryQty('');
    setUpdateCostAndStock(false);
  };

  const handleToggleStatus = (id: string) => {
    let updatedItem: ExpenseRecord | null = null;
    const next = expenses.map((item) => {
      if (item.id !== id) return item;
      const nextStatus: 'pagado' | 'pendiente' = item.status === 'pagado' ? 'pendiente' : 'pagado';
      updatedItem = {
        ...item,
        status: nextStatus,
        paidAt: nextStatus === 'pagado' ? new Date().toISOString() : undefined,
        updatedAt: new Date().toISOString(),
      };
      return updatedItem;
    });
    setExpenses(next);
    saveExpenses(next);
    const fbUser = auth.currentUser;
    if (updatedItem && fbUser?.emailVerified) {
      void fsSaveExpense(updatedItem, fbUser, state.authorizedEmails || []).catch(() => undefined);
    }
  };

  const handleDeleteExpense = (id: string) => {
    const next = expenses.filter((item) => item.id !== id);
    setExpenses(next);
    saveExpenses(next);
    if (auth.currentUser?.emailVerified) {
      void fsDeleteExpense(id).catch(() => undefined);
    }
    notify('Gasto eliminado.');
  };

  const handleAddRegister = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newRegName.trim();
    if (!name) return;
    const reg: CashRegister = {
      id: `caja-${uid().slice(0, 8)}`,
      name,
      area: newRegArea.trim() || undefined,
      isActive: true,
    };
    const next = [...registers, reg];
    setRegisters(next);
    saveCashRegisters(next);
    const fbUser = auth.currentUser;
    if (fbUser?.emailVerified) {
      void fsSaveCashRegister(reg, fbUser, state.authorizedEmails || []).catch(() => undefined);
    }
    setNewRegName('');
    setNewRegArea('');
    notify(`Caja "${name}" creada.`);
  };

  const handleToggleRegisterActive = (id: string) => {
    let toggled: CashRegister | null = null;
    const next = registers.map((r) => {
      if (r.id !== id) return r;
      toggled = { ...r, isActive: !r.isActive, updatedAt: new Date().toISOString() };
      return toggled;
    });
    if (!next.some((r) => r.isActive)) {
      notify('Debe permanecer al menos una caja activa.');
      return;
    }
    setRegisters(next);
    saveCashRegisters(next);
    const fbUser = auth.currentUser;
    if (toggled && fbUser?.emailVerified) {
      void fsSaveCashRegister(toggled, fbUser, state.authorizedEmails || []).catch(() => undefined);
    }
  };

  const handleToggleUserRegister = (userId: string, registerId: string) => {
    const current = assignments[userId] || registers.filter((r) => r.isActive).map((r) => r.id);
    const exists = current.includes(registerId);
    const nextIds = exists ? current.filter((id) => id !== registerId) : [...current, registerId];
    const nextMap = { ...assignments, [userId]: nextIds };
    setAssignments(nextMap);
    saveUserRegisterAssignments(nextMap);
    setState((prev) => ({
      ...prev,
      users: (prev.users || []).map((u) =>
        u.id === userId ? { ...u, allowedCashRegisterIds: nextIds } : u
      ),
    }));
    if (auth.currentUser?.emailVerified) {
      void fsUpdateStaffAllowedRegisters(userId, nextIds).catch(() => undefined);
    }
  };

  return (
    <div className="space-y-6">
      {/* Compact P&L (Estado de Resultados) */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-separator">
          <SectionHeader
            as="h3"
            title="Estado de Resultados"
            subtitle="Ventas netas menos costo de ventas/recetas y gastos operativos"
            className="!pt-0 !pb-0"
          />
          <div
            role="tablist"
            aria-label="Periodo del estado de resultados"
            className="inline-flex p-1 rounded-inner bg-surface-bg/75 border border-separator self-start sm:self-auto"
          >
            {([1, 7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={rangeDays === d}
                onClick={() => setRangeDays(d)}
                className={`min-h-[36px] px-3 rounded-[10px] text-xs font-bold whitespace-nowrap transition-colors ${
                  rangeDays === d
                    ? 'bg-accent text-label-inverse'
                    : 'text-label-secondary hover:text-label-primary'
                }`}
              >
                {d === 1 ? 'Hoy' : `${d} días`}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
          <div className="p-4 rounded-inner bg-surface-elevated-2 border border-separator">
            <div className="text-xs text-label-tertiary">Ventas netas ({pnl.ticketsCount} tickets)</div>
            <div className="text-xl font-mono font-bold text-white mt-1">
              {formatMoney(pnl.netSalesCents)}
            </div>
          </div>
          <div className="p-4 rounded-inner bg-surface-elevated-2 border border-separator">
            <div className="text-xs text-label-tertiary">Costo de ventas / recetas</div>
            <div className="text-xl font-mono font-bold text-warning mt-1">
              −{formatMoney(pnl.cogsCents)}
            </div>
          </div>
          <div className="p-4 rounded-inner bg-surface-elevated-2 border border-separator">
            <div className="text-xs text-label-tertiary">Gastos operativos</div>
            <div className="text-xl font-mono font-bold text-danger mt-1">
              −{formatMoney(pnl.operatingExpensesCents)}
            </div>
          </div>
          <div
            className={`p-4 rounded-inner bg-surface-elevated-2 border ${
              pnl.estimatedProfitCents >= 0 ? 'border-success/40' : 'border-danger/45'
            }`}
          >
            <div className="flex items-center justify-between text-xs text-label-tertiary">
              <span>Utilidad estimada</span>
              <span className="font-mono font-bold">{pnl.marginPct}%</span>
            </div>
            <div
              className={`text-xl font-mono font-bold mt-1 flex items-center gap-1.5 ${
                pnl.estimatedProfitCents >= 0 ? 'text-success' : 'text-danger'
              }`}
            >
              {pnl.estimatedProfitCents >= 0 ? (
                <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <TrendingDown className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{formatMoney(pnl.estimatedProfitCents)}</span>
            </div>
          </div>
        </div>

        {(pnl.overdueExpensesCount > 0 || pnl.upcomingExpensesCount > 0) && (
          <div className="flex flex-wrap items-center gap-3 text-xs px-3.5 py-2.5 rounded-inner bg-warning/10 border border-warning/35 text-warning">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {pnl.overdueExpensesCount > 0 && (
                <strong>{pnl.overdueExpensesCount} gasto(s) vencido(s). </strong>
              )}
              {pnl.upcomingExpensesCount > 0 && (
                <span>{pnl.upcomingExpensesCount} próximo(s) a vencer en los siguientes 3 días.</span>
              )}
            </span>
          </div>
        )}
      </section>

      {/* Register New Expense */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <SectionHeader
          as="h3"
          title="Registrar Gasto Operativo"
          subtitle="Controla vencimientos y actualiza costos o stock de insumos opcionalmente"
          className="!pt-0 !pb-0"
        />
        <form onSubmit={handleAddExpense} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
          <div className="md:col-span-4 space-y-1">
            <label htmlFor="exp-title" className="text-label-secondary font-semibold">
              Concepto
            </label>
            <input
              id="exp-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Gas LP, Compra de limón, Renta"
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="exp-cat" className="text-label-secondary font-semibold">
              Categoría
            </label>
            <select
              id="exp-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="exp-amount" className="text-label-secondary font-semibold">
              Monto ($ MXN)
            </label>
            <input
              id="exp-amount"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={amountPesos}
              onChange={(e) => setAmountPesos(e.target.value)}
              placeholder="0.00"
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="exp-due" className="text-label-secondary font-semibold">
              Vencimiento
            </label>
            <input
              id="exp-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white tabular-nums"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="exp-status" className="text-label-secondary font-semibold">
              Estado
            </label>
            <select
              id="exp-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'pagado' | 'pendiente')}
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
            >
              <option value="pagado">Pagado</option>
              <option value="pendiente">Pendiente</option>
            </select>
          </div>

          {category === 'Insumos' && inventoryList.length > 0 && (
            <div className="md:col-span-12 p-3.5 rounded-inner bg-surface-elevated-2 border border-separator space-y-2.5">
              <label className="inline-flex items-center gap-2 text-xs text-label-primary font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={updateCostAndStock}
                  onChange={(e) => setUpdateCostAndStock(e.target.checked)}
                  className="w-4 h-4 accent-accent"
                />
                Actualizar stock y costo unitario de un insumo al guardar
              </label>
              {updateCostAndStock && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    aria-label="Insumo a actualizar"
                    value={inventoryClave}
                    onChange={(e) => setInventoryClave(e.target.value)}
                    className="min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
                  >
                    <option value="">Selecciona insumo...</option>
                    {inventoryList.map((item) => (
                      <option key={item.clave} value={String(item.clave)}>
                        {item.descripcion} (Actual: {item.stock} {item.unidad})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    aria-label="Cantidad comprada"
                    value={inventoryQty}
                    onChange={(e) => setInventoryQty(e.target.value)}
                    placeholder="Cantidad comprada"
                    className="min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <div className="md:col-span-9">
            <input
              type="text"
              aria-label="Notas del gasto"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notas opcionales (proveedor, folio, método de pago)..."
              className="w-full min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
            />
          </div>
          <div className="md:col-span-3">
            <button
              type="submit"
              className="w-full min-h-[44px] px-4 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Guardar gasto
            </button>
          </div>
        </form>
      </section>

      {/* Expenses List */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-separator">
          <SectionHeader
            as="h3"
            title="Historial de Gastos"
            subtitle={`${visibleExpenses.length} registro(s)`}
            className="!pt-0 !pb-0"
          />
          <select
            aria-label="Filtrar gastos por categoría"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as ExpenseCategory | 'todas')}
            className="min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-xs text-white"
          >
            <option value="todas">Todas las categorías</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {visibleExpenses.length === 0 ? (
          <p className="text-xs text-label-tertiary py-8 text-center">
            No hay gastos registrados en este filtro todavía.
          </p>
        ) : (
          <div className="divide-y divide-separator">
            {visibleExpenses.map((exp) => {
              const alert = getExpenseDueAlert(exp);
              return (
                <div
                  key={exp.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white">{exp.title}</span>
                      <span className="text-label-tertiary">· {exp.category}</span>
                      {alert === 'vencido' && (
                        <span className="inline-flex items-center gap-1 text-danger font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          Vencido ({exp.dueDate})
                        </span>
                      )}
                      {alert === 'proximo' && (
                        <span className="inline-flex items-center gap-1 text-warning font-semibold">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          Próximo a vencer ({exp.dueDate})
                        </span>
                      )}
                      {alert === 'pagado' && (
                        <span className="inline-flex items-center gap-1 text-success font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Pagado
                        </span>
                      )}
                    </div>
                    {exp.notes && <p className="text-label-tertiary">{exp.notes}</p>}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-bold text-sm text-white tabular-nums">
                      {formatMoney(exp.amountCents)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(exp.id)}
                      className="min-h-[44px] px-3 rounded-inner bg-surface-elevated-2 hover:bg-white/10 border border-separator text-label-primary font-semibold transition-colors"
                    >
                      {exp.status === 'pagado' ? 'Marcar pendiente' : 'Marcar pagado'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar gasto ${exp.title}`}
                      onClick={() => handleDeleteExpense(exp.id)}
                      className="min-h-[44px] min-w-[44px] rounded-inner bg-danger/10 hover:bg-danger/20 border border-danger/30 text-danger flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Multiple Cash Registers & User Assignment */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-inner bg-accent/15 border border-accent/35 text-accent-bright flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5" aria-hidden="true" />
          </div>
          <SectionHeader
            as="h3"
            title="Cajas Registradoras y Asignación"
            subtitle="Opera múltiples cajas simultáneas y define cuáles puede usar cada empleado"
            className="!pt-0 !pb-0"
          />
        </div>

        <form onSubmit={handleAddRegister} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <input
            type="text"
            aria-label="Nombre de nueva caja"
            value={newRegName}
            onChange={(e) => setNewRegName(e.target.value)}
            placeholder="Ej. Barra Exterior"
            className="sm:col-span-5 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
          <input
            type="text"
            aria-label="Área de la caja"
            value={newRegArea}
            onChange={(e) => setNewRegArea(e.target.value)}
            placeholder="Área (opcional)"
            className="sm:col-span-4 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
          <button
            type="submit"
            className="sm:col-span-3 min-h-[44px] px-4 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold transition-colors"
          >
            + Agregar caja
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {registers.map((r) => (
            <div
              key={r.id}
              className="p-3 rounded-inner bg-surface-elevated-2 border border-separator flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="font-bold text-white truncate">{r.name}</div>
                <div className="text-label-tertiary">{r.area || 'General'}</div>
              </div>
              <button
                type="button"
                onClick={() => handleToggleRegisterActive(r.id)}
                className={`min-h-[36px] px-2.5 rounded-inner border font-semibold transition-colors ${
                  r.isActive
                    ? 'bg-success/15 border-success/35 text-success'
                    : 'bg-surface-bg border-separator text-label-tertiary'
                }`}
              >
                {r.isActive ? 'Activa' : 'Inactiva'}
              </button>
            </div>
          ))}
        </div>

        {(state.users || []).length > 0 && (
          <div className="overflow-x-auto pt-2 border-t border-separator">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-label-tertiary border-b border-separator">
                  <th className="py-2 pr-3 font-semibold">Empleado</th>
                  {registers.map((r) => (
                    <th key={r.id} className="py-2 px-2 text-center font-semibold">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {state.users.map((u) => {
                  const userAssigned =
                    u.role === 'admin'
                      ? registers.map((r) => r.id)
                      : assignments[u.id] || registers.filter((r) => r.isActive).map((r) => r.id);
                  return (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-3">
                        <span className="font-semibold text-white">{u.name}</span>
                        <span className="text-label-tertiary ml-1.5">({u.role})</span>
                      </td>
                      {registers.map((r) => (
                        <td key={r.id} className="py-2.5 px-2 text-center">
                          <input
                            type="checkbox"
                            disabled={u.role === 'admin'}
                            checked={userAssigned.includes(r.id)}
                            aria-label={`Permitir caja ${r.name} a ${u.name}`}
                            onChange={() => handleToggleUserRegister(u.id, r.id)}
                            className="w-4 h-4 accent-accent cursor-pointer disabled:opacity-45"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
