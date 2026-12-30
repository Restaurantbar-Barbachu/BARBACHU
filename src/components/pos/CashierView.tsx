import React, { useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowRightLeft,
  ArrowUpCircle,
  Check,
  Download,
  Edit3,
  FileText,
  RotateCcw,
  X,
} from 'lucide-react';
import { closeAndPayOrder, hasUnservedItems, lineTotalCents, locationLabel, uid } from '../../core';
import { filterSalesForShift } from '../../utils/salesWindow';
import {
  QUICK_TIP_PERCENTAGES,
  aggregateTipsByWaiter,
  computeTipCentsFromPct,
  parseFixedTipPesosToCents,
  resolveDefaultTipMethod,
  summarizeTipsByMethod,
} from '../../utils/tips';
import { applyRecipeDeductionsForSale } from '../../utils/recipes';
import { expandComboOrderItems, loadComboMap } from '../../utils/catalogExtras';
import { sqlSyncSale, sqlSyncShift } from '../../lib/sqlApi';
import {
  fsCloseAndPayOrder,
  fsCloseShift,
  fsOpenNewShift,
  fsRecordCashDrawerMovement,
  fsSaveCashCut,
} from '../../lib/firestoreSync';
import { createInitialShift, formatMoney } from '../../storage';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  appendCashCutRecord,
  computeBlindCutSummary,
  getAllowedRegistersForUser,
  loadActiveCashRegisterId,
  loadBlindCutEnabled,
  loadCashRegisters,
  loadUserRegisterAssignments,
  recordSaleRegister,
  saveActiveCashRegisterId,
  saveBlindCutEnabled,
} from '../../utils/expenses';
import type {
  AuditLogEntry,
  CashCutRecord,
  FullPosState,
  ItemStatus,
  Order,
  PaymentMethod,
  Sale,
} from '../../types';

interface CashierViewProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  openOrders: Order[];
  payOrderId: string;
  setPayOrderId: React.Dispatch<React.SetStateAction<string>>;
  currentOrderId: string | null;
  onClearActiveDraft: () => void;
  canCollectPayment: boolean;
  canCashCut: boolean;
  firebaseUser: User | null;
  authorizedEmails: string[];
  hasMoreSales: boolean;
  loadingMoreSales: boolean;
  onLoadMoreSales: () => void;
  onExportSalesCsv: () => void;
  onReopenLastSale: () => void;
  onOpenPreCheck: (order: Order) => void;
  onEditOrder?: (order: Order) => void;
  onOpenOrderOps?: (order: Order, tab?: 'split' | 'transfer' | 'merge') => void;
  onOpenReceipt: React.Dispatch<React.SetStateAction<Sale | null>>;
  onNotify: (msg: string) => void;
}

function formatCashierError(err: unknown, fallback = 'Sin permisos'): string {
  const raw = err instanceof Error ? err.message : fallback;
  return raw.replace(
    /^(ORDER_CLOSED|ALREADY_PAID|SHIFT_CLOSED|SHIFT_ALREADY_CLOSED|SHIFT_ALREADY_OPEN|SHIFT_NOT_FOUND|INSUFFICIENT_CASH):/,
    ''
  );
}

export const CashierView: React.FC<CashierViewProps> = React.memo(
  ({
    state,
    setState,
    openOrders,
    payOrderId,
    setPayOrderId,
    currentOrderId,
    onClearActiveDraft,
    canCollectPayment,
    canCashCut,
    firebaseUser,
    authorizedEmails,
    hasMoreSales,
    loadingMoreSales,
    onLoadMoreSales,
    onExportSalesCsv,
    onReopenLastSale,
    onOpenPreCheck,
    onEditOrder,
    onOpenOrderOps,
    onOpenReceipt,
    onNotify,
  }) => {
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('efectivo');
    const [cashTendered, setCashTendered] = useState<string>('');
    const [mixedCashInput, setMixedCashInput] = useState<string>('');
    const [tipPct, setTipPct] = useState<number | 'fixed'>(0);
    const [fixedTipInput, setFixedTipInput] = useState<string>('');
    const [physicalCashCount, setPhysicalCashCount] = useState<string>('');
    const [physicalCardCount, setPhysicalCardCount] = useState<string>('');
    const [physicalTransferCount, setPhysicalTransferCount] = useState<string>('');
    const [openingCashInput, setOpeningCashInput] = useState<string>('0');
    const [confirmUnservedPay, setConfirmUnservedPay] = useState<boolean>(false);
    const [showAllLoadedSales, setShowAllLoadedSales] = useState<boolean>(false);

    // Fase 3: Múltiples cajas + Arqueo ciego
    const isAdminUser = state.activeUser?.role === 'admin';
    const [cashRegisters] = useState(() => loadCashRegisters());
    const [registerAssignments] = useState(() => loadUserRegisterAssignments());
    const allowedRegisters = useMemo(
      () =>
        getAllowedRegistersForUser(
          state.activeUser?.id || '',
          state.activeUser?.role || 'mesero',
          cashRegisters,
          registerAssignments
        ),
      [state.activeUser?.id, state.activeUser?.role, cashRegisters, registerAssignments]
    );
    const [activeRegisterId, setActiveRegisterId] = useState<string>(() => {
      const saved = loadActiveCashRegisterId();
      return saved || cashRegisters[0]?.id || 'caja-principal';
    });
    const effectiveRegisterId = useMemo(() => {
      if (allowedRegisters.some((r) => r.id === activeRegisterId)) return activeRegisterId;
      return allowedRegisters[0]?.id || 'caja-principal';
    }, [allowedRegisters, activeRegisterId]);
    const activeRegisterObj = useMemo(
      () => allowedRegisters.find((r) => r.id === effectiveRegisterId) || allowedRegisters[0],
      [allowedRegisters, effectiveRegisterId]
    );
    const [blindCutEnabled, setBlindCutEnabled] = useState<boolean>(() => loadBlindCutEnabled());
    const [lastConfirmedCut, setLastConfirmedCut] = useState<CashCutRecord | null>(null);

    // Cash Drawer Movement Modal
    const [drawerModalType, setDrawerModalType] = useState<'deposito' | 'retiro' | null>(null);
    const [drawerAmount, setDrawerAmount] = useState<string>('');
    const [drawerReason, setDrawerReason] = useState<string>('');

    useDialogA11y(Boolean(drawerModalType), () => setDrawerModalType(null));

    const stateRef = useRef(state);
    stateRef.current = state;

    const selectedPayOrder = useMemo(
      () => state.orders.find((o) => o.id === payOrderId) || null,
      [state.orders, payOrderId]
    );

    const shiftScopedSales = useMemo(
      () => filterSalesForShift(state.sales, state.shift),
      [state.sales, state.shift]
    );

    const visibleSales = useMemo(
      () => (showAllLoadedSales ? state.sales : shiftScopedSales),
      [showAllLoadedSales, shiftScopedSales, state.sales]
    );

    const reversedSales = useMemo(() => visibleSales.slice().reverse(), [visibleSales]);

    const shiftTipsSummary = useMemo(
      () => summarizeTipsByMethod(shiftScopedSales),
      [shiftScopedSales]
    );
    const shiftTipsByWaiter = useMemo(
      () => aggregateTipsByWaiter(shiftScopedSales),
      [shiftScopedSales]
    );

    const activeTipCents = useMemo(() => {
      if (!selectedPayOrder) return 0;
      if (tipPct === 'fixed') return parseFixedTipPesosToCents(fixedTipInput);
      return computeTipCentsFromPct(selectedPayOrder.totalCents, tipPct);
    }, [selectedPayOrder, tipPct, fixedTipInput]);

    const executePaymentConfirmed = (order: Order, forceMarkServed: boolean) => {
      if (!canCollectPayment) {
        onNotify('Tu rol no tiene permiso para cobrar cuentas.');
        return;
      }
      const latest = stateRef.current;
      if (!latest.shift.isOpen) {
        onNotify('El turno de caja está cerrado. Abre un nuevo turno antes de cobrar.');
        return;
      }

      const workingOrder: Order = forceMarkServed
        ? {
            ...order,
            items: order.items.map((it) => ({ ...it, itemStatus: 'served' as ItemStatus })),
            status: 'served',
          }
        : order;

      const preparedState: FullPosState = forceMarkServed
        ? {
            ...latest,
            orders: latest.orders.map((o) => (o.id === order.id ? workingOrder : o)),
          }
        : latest;

      const tipCentsToCharge =
        tipPct === 'fixed'
          ? parseFixedTipPesosToCents(fixedTipInput)
          : computeTipCentsFromPct(workingOrder.totalCents, tipPct);
      const tipMethodToCharge =
        tipCentsToCharge > 0 ? resolveDefaultTipMethod(paymentMethod) : undefined;
      const totalWithTipCents = workingOrder.totalCents + tipCentsToCharge;

      const cashVal =
        cashTendered.trim() !== '' && Number.isFinite(Number(cashTendered))
          ? Math.round(Number(cashTendered) * 100)
          : undefined;
      if (paymentMethod === 'efectivo' && cashVal !== undefined && cashVal < workingOrder.totalCents) {
        onNotify(
          `El efectivo entregado (${formatMoney(cashVal)}) es menor al total (${formatMoney(workingOrder.totalCents)}).`
        );
        return;
      }
      const change =
        paymentMethod === 'efectivo' && cashVal !== undefined && cashVal > totalWithTipCents
          ? cashVal - totalWithTipCents
          : 0;
      const mixedCashCents =
        paymentMethod === 'mixto'
          ? Math.min(
              workingOrder.totalCents,
              Math.max(0, Math.round((Number(mixedCashInput) || 0) * 100))
            )
          : undefined;

      const expandedItemsForStock = expandComboOrderItems(workingOrder.items, loadComboMap());
      const recipePreview = applyRecipeDeductionsForSale({
        items: expandedItemsForStock,
        recipes: preparedState.recipes || [],
        inventory: preparedState.inventory || {},
        receipt: 'PREVIEW',
        user: preparedState.activeUser?.name || 'Caja',
        nowIso: new Date().toISOString(),
        createId: uid,
      });

      try {
        const nextState = closeAndPayOrder(preparedState, {
          orderId: workingOrder.id,
          paymentMethod,
          amountCash: paymentMethod === 'efectivo' ? workingOrder.totalCents : mixedCashCents,
          amountCard:
            paymentMethod === 'tarjeta'
              ? workingOrder.totalCents
              : paymentMethod === 'mixto'
              ? workingOrder.totalCents - (mixedCashCents || 0)
              : undefined,
          tipCents: tipCentsToCharge,
          tipMethod: tipMethodToCharge,
        });

        setState(nextState);
        if (currentOrderId === workingOrder.id) {
          onClearActiveDraft();
        }
        const closedOrder = nextState.orders.find((o) => o.id === workingOrder.id);
        const sale = nextState.sales[nextState.sales.length - 1];
        const latestAudit = nextState.audit[nextState.audit.length - 1];

        if (sale) {
          recordSaleRegister(sale.id, effectiveRegisterId);
          void sqlSyncSale({ ...sale, changeGiven: change }, recipePreview.movements);
          void sqlSyncShift(nextState.shift);
        }

        if (firebaseUser && closedOrder && sale && latestAudit) {
          void fsCloseAndPayOrder(
            closedOrder,
            { ...sale, changeGiven: change },
            nextState.shift,
            firebaseUser,
            authorizedEmails,
            latestAudit
          )
            .then(({ assignedReceipt }) => {
              if (assignedReceipt && assignedReceipt !== sale.receipt) {
                setState((prev) => ({
                  ...prev,
                  sales: prev.sales.map((s) =>
                    s.id === sale.id ? { ...s, receipt: assignedReceipt } : s
                  ),
                }));
                onOpenReceipt((prev) =>
                  prev && prev.id === sale.id ? { ...prev, receipt: assignedReceipt } : prev
                );
              }
            })
            .catch((err) => {
              const rawMsg = err instanceof Error ? err.message : 'Sin permisos';
              if (
                rawMsg.startsWith('ALREADY_PAID:') ||
                rawMsg.startsWith('SHIFT_CLOSED:') ||
                /permission/i.test(rawMsg)
              ) {
                setState(latest);
                onOpenReceipt((prev) => (prev?.id === sale.id ? null : prev));
              }
              if (rawMsg.startsWith('ALREADY_PAID:')) {
                onNotify(rawMsg.replace('ALREADY_PAID:', ''));
              } else {
                onNotify(`Error guardando cobro en Firestore: ${formatCashierError(err)}`);
              }
            });
        }

        onOpenReceipt(sale);
        setPayOrderId('');
        setCashTendered('');
        setMixedCashInput('');
        setTipPct(0);
        setFixedTipInput('');
        setConfirmUnservedPay(false);

        const alertNote =
          recipePreview.alerts.length > 0
            ? ` · Alerta stock: ${recipePreview.alerts
                .map((a) => `${a.descripcion} (${a.severity === 'zero' ? 'AGOTADO' : `${a.newStock} ${a.unidad}`})`)
                .join(', ')}`
            : '';
        onNotify(
          `Cobro registrado con éxito. Folio: ${sale.receipt}${
            tipCentsToCharge > 0 ? ` · Propina: ${formatMoney(tipCentsToCharge)}` : ''
          }${change > 0 ? ` · Cambio: ${formatMoney(change)}` : ''}${alertNote}`
        );
      } catch (err: unknown) {
        onNotify(err instanceof Error ? err.message : 'Error al procesar cobro');
      }
    };

    const handleExecutePayment = (e: React.FormEvent) => {
      e.preventDefault();
      if (!canCollectPayment) {
        onNotify('Tu rol no tiene autorización para registrar cobros.');
        return;
      }
      if (!state.shift.isOpen) {
        onNotify('El turno de caja está cerrado. Abre un nuevo turno antes de cobrar.');
        return;
      }
      if (!payOrderId) {
        onNotify('Selecciona una cuenta pendiente de cobro.');
        return;
      }
      const order = state.orders.find((o) => o.id === payOrderId && !o.paid);
      if (!order) {
        onNotify('Cuenta no encontrada o ya está cobrada.');
        return;
      }
      if (paymentMethod === 'efectivo' && cashTendered.trim() !== '') {
        const cashVal = Number(cashTendered);
        if (!Number.isFinite(cashVal) || Math.round(cashVal * 100) < order.totalCents) {
          onNotify('El efectivo entregado por el cliente debe cubrir el total de la cuenta.');
          return;
        }
      }
      if (paymentMethod === 'mixto' && mixedCashInput.trim() !== '') {
        const mixedVal = Number(mixedCashInput);
        if (
          !Number.isFinite(mixedVal) ||
          mixedVal < 0 ||
          Math.round(mixedVal * 100) > order.totalCents
        ) {
          onNotify('El monto en efectivo del pago mixto debe estar entre $0.00 y el total de la cuenta.');
          return;
        }
      }
      if (hasUnservedItems(order) && !confirmUnservedPay) {
        setConfirmUnservedPay(true);
        onNotify('Esta cuenta aún tiene productos pendientes de marcar como servidos.');
        return;
      }
      executePaymentConfirmed(order, true);
    };

    const handlePerformCashCut = () => {
      if (!canCashCut) {
        onNotify('Tu rol no tiene autorización para realizar cortes de caja.');
        return;
      }
      const counted = Number(physicalCashCount);
      if (physicalCashCount.trim() === '' || !Number.isFinite(counted) || counted < 0) {
        onNotify('Ingresa el monto del conteo físico de efectivo en caja.');
        return;
      }
      const cardCountedNum = physicalCardCount.trim() === '' ? 0 : Number(physicalCardCount);
      const transferCountedNum =
        physicalTransferCount.trim() === '' ? 0 : Number(physicalTransferCount);
      if (
        (blindCutEnabled && (physicalCardCount.trim() === '' || !Number.isFinite(cardCountedNum) || cardCountedNum < 0)) ||
        (blindCutEnabled && (physicalTransferCount.trim() === '' || !Number.isFinite(transferCountedNum) || transferCountedNum < 0))
      ) {
        onNotify('En arqueo ciego ingresa el conteo de efectivo, tarjeta y transferencia.');
        return;
      }

      const calc = computeBlindCutSummary({
        expectedCashCents: state.shift.expectedCashCents,
        expectedCardCents: state.shift.cardSalesCents,
        expectedTransferCents: state.shift.transferSalesCents,
        countedCashCents: Math.round(counted * 100),
        countedCardCents: blindCutEnabled ? Math.round(cardCountedNum * 100) : state.shift.cardSalesCents,
        countedTransferCents: blindCutEnabled
          ? Math.round(transferCountedNum * 100)
          : state.shift.transferSalesCents,
      });

      const closedAt = new Date().toISOString();
      const shift = {
        ...state.shift,
        isOpen: false,
        closedAt,
        actualCashCents: calc.actualCashCents,
        differenceCents: calc.differenceCents,
        closedByUser: state.activeUser.name,
      };

      const cutRecord: CashCutRecord = {
        id: uid(),
        closedAt,
        closedByUser: state.activeUser.name,
        cashRegisterId: effectiveRegisterId,
        cashRegisterName: activeRegisterObj?.name || 'Caja Principal',
        blindCut: blindCutEnabled,
        expectedCashCents: calc.expectedCashCents,
        actualCashCents: calc.actualCashCents,
        differenceCents: calc.differenceCents,
        expectedCardCents: calc.expectedCardCents,
        countedCardCents: calc.countedCardCents,
        cardDifferenceCents: calc.cardDifferenceCents,
        expectedTransferCents: calc.expectedTransferCents,
        countedTransferCents: calc.countedTransferCents,
        transferDifferenceCents: calc.transferDifferenceCents,
        totalDifferenceCents: calc.totalDifferenceCents,
      };
      appendCashCutRecord(cutRecord);
      setLastConfirmedCut(cutRecord);

      let detail = `${blindCutEnabled ? 'Arqueo ciego' : 'Corte Z'} · ${activeRegisterObj?.name || 'Caja Principal'} · Efectivo esperado: ${formatMoney(calc.expectedCashCents)} · Contado: ${formatMoney(calc.actualCashCents)}`;
      if (calc.differenceCents === 0) detail += ' (Cuadre exacto)';
      else if (calc.differenceCents > 0) detail += ` (Sobrante: +${formatMoney(calc.differenceCents)})`;
      else detail += ` (Faltante: ${formatMoney(calc.differenceCents)})`;

      const auditEntry: AuditLogEntry = {
        id: uid(),
        at: closedAt,
        user: state.activeUser.name,
        action: blindCutEnabled ? 'Corte de caja Z (Arqueo ciego)' : 'Corte de caja Z',
        detail,
      };

      setState((prev) => ({
        ...prev,
        shift,
        audit: [...prev.audit, auditEntry],
      }));

      void sqlSyncShift(shift);
      if (firebaseUser) {
        void fsCloseShift(shift, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
          onNotify(`Error cerrando turno en Firestore: ${formatCashierError(err)}`);
        });
        void fsSaveCashCut(cutRecord, firebaseUser, authorizedEmails).catch(() => {
          // Backup remains intact in localStorage
        });
      }

      onNotify(`Corte registrado: ${detail}`);
    };

    const handleOpenNewShift = () => {
      if (!canCashCut) {
        onNotify('Tu rol no tiene autorización para abrir turnos de caja.');
        return;
      }
      const openingPesos = Number(openingCashInput);
      if (openingCashInput.trim() === '' || !Number.isFinite(openingPesos) || openingPesos < 0) {
        onNotify('Ingresa un fondo inicial válido ($0.00 o mayor).');
        return;
      }
      const initialCents = Math.round(openingPesos * 100);
      const newShift = createInitialShift(initialCents);
      const auditEntry: AuditLogEntry = {
        id: uid(),
        at: new Date().toISOString(),
        user: state.activeUser.name,
        action: 'Apertura de turno de caja',
        detail: `Nuevo turno ${newShift.id} abierto con fondo inicial ${formatMoney(newShift.initialCashCents)}`,
      };
      setState((prev) => ({
        ...prev,
        shift: newShift,
        audit: [...prev.audit, auditEntry],
      }));
      setPhysicalCashCount('');
      setPhysicalCardCount('');
      setPhysicalTransferCount('');
      setLastConfirmedCut(null);
      setOpeningCashInput('0');
      if (firebaseUser) {
        void fsOpenNewShift(newShift, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
          onNotify(`Error abriendo turno en Firestore: ${formatCashierError(err)}`);
        });
      }
      onNotify(`Nuevo turno abierto (${newShift.id}) con fondo ${formatMoney(initialCents)}.`);
    };

    const handleSaveDrawerMovement = (e: React.FormEvent) => {
      e.preventDefault();
      if (!canCashCut) {
        onNotify('Tu rol no tiene autorización para registrar movimientos de efectivo.');
        return;
      }
      if (!drawerModalType) return;
      if (!state.shift.isOpen) {
        onNotify('Abre un turno de caja antes de registrar ingresos o retiros.');
        return;
      }
      const pesos = Number(drawerAmount);
      if (drawerAmount.trim() === '' || !Number.isFinite(pesos) || pesos <= 0) {
        onNotify('Ingresa un monto mayor a $0.00.');
        return;
      }
      const cents = Math.round(pesos * 100);
      if (drawerModalType === 'retiro' && cents > state.shift.expectedCashCents) {
        onNotify('El retiro no puede superar el efectivo esperado en cajón.');
        return;
      }
      const movementType = drawerModalType;
      const reason =
        drawerReason.trim() ||
        (movementType === 'deposito' ? 'Ingreso de cambio a caja' : 'Retiro parcial de caja');
      const updatedShift = {
        ...state.shift,
        depositosCents: (state.shift.depositosCents || 0) + (movementType === 'deposito' ? cents : 0),
        retirosCents: (state.shift.retirosCents || 0) + (movementType === 'retiro' ? cents : 0),
        expectedCashCents:
          movementType === 'deposito'
            ? state.shift.expectedCashCents + cents
            : Math.max(0, state.shift.expectedCashCents - cents),
      };
      const auditEntry: AuditLogEntry = {
        id: uid(),
        at: new Date().toISOString(),
        user: state.activeUser.name,
        action: movementType === 'deposito' ? 'Ingreso de efectivo' : 'Retiro de efectivo',
        detail: `${movementType === 'deposito' ? '+' : '-'}${formatMoney(cents)} · Nuevo esperado: ${formatMoney(updatedShift.expectedCashCents)}`,
        reason,
      };

      setState((prev) => ({
        ...prev,
        shift: updatedShift,
        audit: [...prev.audit, auditEntry],
      }));

      if (firebaseUser) {
        void fsRecordCashDrawerMovement(
          { shiftId: state.shift.id, type: movementType, amountCents: cents },
          firebaseUser,
          authorizedEmails,
          auditEntry
        )
          .then(({ expectedCashCents }) => {
            if (typeof expectedCashCents === 'number') {
              setState((prev) => ({
                ...prev,
                shift: { ...prev.shift, expectedCashCents },
              }));
            }
          })
          .catch((err) => {
            onNotify(`Error registrando movimiento de caja: ${formatCashierError(err)}`);
          });
      }

      setDrawerModalType(null);
      setDrawerAmount('');
      setDrawerReason('');
      onNotify(`${movementType === 'deposito' ? 'Ingreso' : 'Retiro'} de ${formatMoney(cents)} registrado.`);
    };

    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Payment Processing Form */}
        <div className="lg:col-span-6 p-6 surface-card space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
              Módulo de Cobro en Caja
            </h3>
            <span className={`text-xs font-bold ${state.shift.isOpen ? 'text-success' : 'text-warning'}`}>
              {state.shift.isOpen ? 'Turno Abierto' : 'Turno Cerrado'}
            </span>
          </div>

          <form onSubmit={handleExecutePayment} className="space-y-4">
            <div>
              <label htmlFor="cashier-pay-order" className="block text-xs font-semibold text-label-secondary mb-1">
                Seleccionar Cuenta Pendiente de Cobro
              </label>
              <select
                id="cashier-pay-order"
                value={payOrderId}
                onChange={(e) => {
                  setPayOrderId(e.target.value);
                  setConfirmUnservedPay(false);
                }}
                className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-surface-elevated-2 border border-separator-strong text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright/60 focus:border-accent"
              >
                <option value="">-- Elige una cuenta por cobrar --</option>
                {openOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    Cuenta #{o.number} · {locationLabel(o.service, o.location)} · {formatMoney(o.totalCents)} (
                    {o.items.length} productos)
                  </option>
                ))}
              </select>
            </div>

            {/* Summary of chosen order */}
            {selectedPayOrder && (
              <div className="p-4 rounded-xl bg-surface-elevated-2 border border-separator-strong space-y-2 text-xs">
                <div className="flex justify-between items-center gap-2 font-bold text-white text-sm">
                  <span>
                    Cuenta #{selectedPayOrder.number} (
                    {locationLabel(selectedPayOrder.service, selectedPayOrder.location)})
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onEditOrder && (
                      <button
                        type="button"
                        onClick={() => onEditOrder(selectedPayOrder)}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-elevated border border-white/15 text-white text-xs font-semibold hover:border-accent inline-flex items-center gap-1 transition-colors"
                        title="Regresar esta cuenta al Comandero para editar"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-accent-bright" /> Editar
                      </button>
                    )}
                    {onOpenOrderOps && !selectedPayOrder.paid && selectedPayOrder.status !== 'closed' && (
                      <button
                        type="button"
                        onClick={() => onOpenOrderOps(selectedPayOrder, 'split')}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-elevated border border-white/15 text-accent-bright text-xs font-semibold hover:border-accent inline-flex items-center gap-1 transition-colors"
                        title="Dividir, cambiar mesa o unir cuentas"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" /> Dividir
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenPreCheck(selectedPayOrder)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-elevated border border-white/15 text-accent-bright text-xs font-semibold hover:border-accent inline-flex items-center gap-1 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5" /> Pre-cuenta
                    </button>
                    <span className="font-mono text-accent-bright tabular-nums">
                      {formatMoney(selectedPayOrder.totalCents)}
                    </span>
                  </div>
                </div>
                <div className="text-label-tertiary">Mesero responsable: {selectedPayOrder.waiter}</div>
                <div className="pt-2 border-t border-separator-strong space-y-1">
                  {selectedPayOrder.items.map((i, idx) => {
                    const mods = i.modifiers || i.modificadores || [];
                    return (
                      <div key={i.lineId || idx} className="flex justify-between gap-2 text-label-tertiary">
                        <div className="min-w-0">
                          <span>
                            {i.qty} × {i.name}{' '}
                            <span className="text-xs font-medium text-accent capitalize">
                              [{i.itemStatus || 'pending'}]
                            </span>
                          </span>
                          {mods.length > 0 && (
                            <div className="text-[11px] text-accent-bright/85 truncate">
                              Extras:{' '}
                              {mods
                                .map(
                                  (m) =>
                                    `${m.name}${m.priceCents > 0 ? ` (+${formatMoney(m.priceCents)})` : ''}`
                                )
                                .join(', ')}
                            </div>
                          )}
                        </div>
                        <span className="tabular-nums shrink-0">{formatMoney(lineTotalCents(i))}</span>
                      </div>
                    );
                  })}
                </div>
                {selectedPayOrder.discountCents > 0 && (
                  <div className="flex justify-between text-success font-bold pt-1 tabular-nums">
                    <span>Descuento aplicado</span>
                    <span>- {formatMoney(selectedPayOrder.discountCents)}</span>
                  </div>
                )}
              </div>
            )}

            {confirmUnservedPay && payOrderId && (
              <div className="p-3.5 rounded-xl bg-warning/15 border border-warning/50 text-xs space-y-2">
                <div className="font-bold text-accent-bright flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-warning" />
                  <span>Hay productos en esta orden aún no marcados como servidos en KDS.</span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ord = state.orders.find((o) => o.id === payOrderId && !o.paid);
                      if (ord) executePaymentConfirmed(ord, true);
                    }}
                    className="flex-1 min-h-[40px] py-2 px-3 rounded-lg bg-success hover:bg-success text-black font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Check className="w-4 h-4" /> Marcar Servido y Cobrar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmUnservedPay(false)}
                    className="min-h-[40px] px-3 py-2 rounded-lg bg-surface-elevated text-label-secondary hover:text-white transition-colors"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {/* Payment method selector */}
            <div>
              <span className="block text-xs font-semibold text-label-secondary mb-2">Método de Pago</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['efectivo', 'tarjeta', 'transferencia', 'mixto'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold uppercase transition-[background-color,color,border-color] duration-150 border ${
                      paymentMethod === m
                        ? 'bg-accent text-black border-accent'
                        : 'bg-surface-elevated-2 text-label-secondary border-separator-strong hover:text-white'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {/* Waiter Tip Selector (0% / 10% / 15% / 20% / Monto Fijo) */}
            {selectedPayOrder && (
              <div className="p-3.5 rounded-2xl bg-surface-elevated/80 border border-white/10 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[rgba(240,230,211,0.8)]">
                    Propina · {selectedPayOrder.waiter}
                  </span>
                  <span className="font-mono font-bold text-accent-bright tabular-nums">
                    {formatMoney(activeTipCents)}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {QUICK_TIP_PERCENTAGES.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setTipPct(pct)}
                      className={`min-h-[40px] rounded-xl font-bold text-xs tabular-nums transition-colors border ${
                        tipPct === pct
                          ? 'bg-accent text-label-inverse border-accent'
                          : 'bg-surface-bg/60 text-[rgba(240,230,211,0.75)] border-white/10 hover:text-white'
                      }`}
                    >
                      {pct === 0 ? 'Sin' : `${pct}%`}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTipPct('fixed')}
                    className={`min-h-[40px] rounded-xl font-bold text-xs transition-colors border ${
                      tipPct === 'fixed'
                        ? 'bg-accent text-label-inverse border-accent'
                        : 'bg-surface-bg/60 text-[rgba(240,230,211,0.75)] border-white/10 hover:text-white'
                    }`}
                  >
                    Fijo
                  </button>
                </div>
                {tipPct === 'fixed' && (
                  <input
                    id="cashier-tip-fixed"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Monto de propina ($ MXN)"
                    value={fixedTipInput}
                    onChange={(e) => setFixedTipInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-surface-bg/70 border border-white/12 text-white font-mono tabular-nums"
                  />
                )}
                {activeTipCents > 0 && (
                  <div className="flex justify-between items-center pt-1.5 border-t border-white/10 font-mono text-xs tabular-nums">
                    <span className="text-[rgba(240,230,211,0.7)]">Total con propina</span>
                    <span className="font-bold text-white">
                      {formatMoney(selectedPayOrder.totalCents + activeTipCents)}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Cash Change Calculator */}
            {paymentMethod === 'efectivo' && selectedPayOrder && (
              <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong space-y-2">
                <label htmlFor="cashier-cash-tendered" className="block text-xs font-semibold text-label-secondary">
                  Efectivo Entregado por Cliente ($)
                </label>
                <input
                  id="cashier-cash-tendered"
                  type="number"
                  placeholder="Monto entregado (ej. 200, 500)"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white text-sm font-mono tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[50, 100, 200, 500, 1000].map((billete) => (
                    <button
                      key={billete}
                      type="button"
                      onClick={() => setCashTendered(String(billete))}
                      className="flex-1 min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-elevated border border-separator-strong text-label-secondary hover:text-white tabular-nums transition-colors"
                    >
                      ${billete}
                    </button>
                  ))}
                </div>

                {(() => {
                  const val = Number(cashTendered);
                  if (!val) return null;
                  const change = val * 100 - selectedPayOrder.totalCents;
                  return (
                    <div className="pt-2 border-t border-separator-strong flex justify-between font-mono font-bold text-sm tabular-nums">
                      <span className="text-label-secondary">Cambio a Devolver:</span>
                      <span className={change >= 0 ? 'text-success' : 'text-danger'}>
                        {change >= 0 ? formatMoney(change) : `Faltan ${formatMoney(-change)}`}
                      </span>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Mixed Payment Split Input */}
            {paymentMethod === 'mixto' && selectedPayOrder && (
              <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong space-y-2 text-xs">
                <label htmlFor="cashier-mixed-cash" className="block font-semibold text-label-secondary">
                  Monto pagado en EFECTIVO ($ MXN) — el resto va a Tarjeta
                </label>
                <input
                  id="cashier-mixed-cash"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={mixedCashInput}
                  onChange={(e) => setMixedCashInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white text-sm font-mono tabular-nums"
                />
                {(() => {
                  const cashCents = Math.min(
                    selectedPayOrder.totalCents,
                    Math.max(0, Math.round((Number(mixedCashInput) || 0) * 100))
                  );
                  const cardCents = selectedPayOrder.totalCents - cashCents;
                  return (
                    <div className="flex justify-between font-mono font-bold pt-1 text-accent-bright tabular-nums">
                      <span>Efectivo: {formatMoney(cashCents)}</span>
                      <span>Tarjeta: {formatMoney(cardCents)}</span>
                    </div>
                  );
                })()}
              </div>
            )}

            <button
              type="submit"
              disabled={!payOrderId}
              className="w-full min-h-[48px] py-3.5 rounded-xl bg-success hover:bg-success active:scale-[0.99] text-black font-bold text-sm transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] shadow-lg disabled:opacity-40"
            >
              Confirmar Cobro e Imprimir Ticket
            </button>
          </form>

          {/* Operations: Reopen last sale & Export CSV */}
          <div className="pt-4 border-t border-separator-strong flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={onExportSalesCsv}
              className="flex-1 min-h-[40px] py-2 px-3 rounded-xl bg-surface-elevated-2 hover:bg-separator-strong border border-separator-strong text-white font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-accent-bright" /> Exportar Ventas (CSV)
            </button>
            <button
              type="button"
              onClick={onReopenLastSale}
              className="min-h-[40px] py-2 px-3 rounded-xl bg-surface-elevated-2 hover:bg-separator-strong border border-separator-strong text-accent-bright font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reabrir Última Venta
            </button>
          </div>
        </div>

        {/* Cash Shift Summary & Cut (Corte de Turno) */}
        <div className="lg:col-span-6 space-y-6">
          <div className="p-6 surface-card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div>
                <h3 className="font-serif font-bold text-lg text-white tracking-[-0.02em] text-balance">
                  Arqueo y Corte de Caja
                </h3>
                <span className="text-xs text-label-secondary tabular-nums">
                  Turno iniciado:{' '}
                  {new Date(state.shift.openedAt).toLocaleTimeString('es-MX', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Caja activa"
                  value={effectiveRegisterId}
                  onChange={(e) => {
                    setActiveRegisterId(e.target.value);
                    saveActiveCashRegisterId(e.target.value);
                  }}
                  className="min-h-[38px] px-2.5 rounded-inner bg-surface-bg border border-separator text-xs text-white"
                >
                  {allowedRegisters.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {isAdminUser && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !blindCutEnabled;
                      setBlindCutEnabled(next);
                      saveBlindCutEnabled(next);
                    }}
                    className={`min-h-[38px] px-2.5 rounded-inner border text-xs font-semibold transition-colors ${
                      blindCutEnabled
                        ? 'bg-accent/15 border-accent/40 text-accent-bright'
                        : 'bg-surface-bg border-separator text-label-secondary'
                    }`}
                  >
                    {blindCutEnabled ? 'Arqueo ciego: Sí' : 'Arqueo ciego: No'}
                  </button>
                )}
              </div>
            </div>

            {blindCutEnabled && state.shift.isOpen && !isAdminUser ? (
              <div className="p-4 rounded-inner bg-surface-elevated-2 border border-accent/35 text-xs text-label-secondary space-y-1">
                <p className="font-bold text-accent-bright">Arqueo ciego activo</p>
                <p>
                  Los montos esperados de efectivo, tarjeta y transferencia se mostrarán únicamente
                  después de capturar tu conteo físico y confirmar el corte.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong">
                  <div className="text-label-tertiary">Fondo Inicial</div>
                  <div className="text-base font-mono font-bold text-white mt-1">
                    {formatMoney(state.shift.initialCashCents)}
                  </div>
                </div>
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong">
                  <div className="text-label-tertiary">Ventas Efectivo</div>
                  <div className="text-base font-mono font-bold text-success mt-1">
                    {formatMoney(state.shift.cashSalesCents)}
                  </div>
                </div>
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong">
                  <div className="text-label-tertiary">Ventas Tarjeta</div>
                  <div className="text-base font-mono font-bold text-accent-bright mt-1">
                    {formatMoney(state.shift.cardSalesCents)}
                  </div>
                </div>
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong">
                  <div className="text-label-tertiary">Depósitos (+)</div>
                  <div className="text-base font-mono font-bold text-success mt-1">
                    +{formatMoney(state.shift.depositosCents || 0)}
                  </div>
                </div>
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-separator-strong">
                  <div className="text-label-tertiary">Retiros (-)</div>
                  <div className="text-base font-mono font-bold text-danger mt-1">
                    -{formatMoney(state.shift.retirosCents || 0)}
                  </div>
                </div>
                <div className="p-3 bg-surface-elevated-2 rounded-xl border border-accent/40">
                  <div className="text-accent-bright font-semibold">Esperado en Cajón</div>
                  <div className="text-base font-mono font-bold text-accent-bright mt-1">
                    {formatMoney(state.shift.expectedCashCents)}
                  </div>
                </div>
              </div>
            )}

            {/* Shift Tips Breakdown & Per-Waiter Summary */}
            {(shiftTipsSummary.totalCents > 0 || shiftTipsByWaiter.length > 0) && (
              <div className="p-3.5 rounded-2xl bg-surface-bg/55 border border-white/10 space-y-2.5 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
                  <span className="font-semibold text-white">Propinas del Turno</span>
                  <span className="font-mono font-bold text-accent-bright">
                    {formatMoney(shiftTipsSummary.totalCents)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] text-[rgba(240,230,211,0.72)]">
                  <div>
                    Efectivo:{' '}
                    <span className="font-mono text-white font-semibold">
                      {formatMoney(shiftTipsSummary.cashCents)}
                    </span>
                  </div>
                  <div>
                    Tarjeta:{' '}
                    <span className="font-mono text-white font-semibold">
                      {formatMoney(shiftTipsSummary.cardCents)}
                    </span>
                  </div>
                  <div>
                    Transf.:{' '}
                    <span className="font-mono text-white font-semibold">
                      {formatMoney(shiftTipsSummary.transferCents)}
                    </span>
                  </div>
                </div>
                {shiftTipsSummary.totalCents > 0 && (
                  <div className="pt-1.5 border-t border-white/[0.06] space-y-1">
                    {shiftTipsByWaiter
                      .filter((w) => w.tipsTotalCents > 0)
                      .map((w) => (
                        <div key={w.waiter} className="flex justify-between text-[11px]">
                          <span className="text-[rgba(240,230,211,0.78)] truncate">{w.waiter}</span>
                          <span className="font-mono text-accent-bright font-semibold">
                            {formatMoney(w.tipsTotalCents)}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* Cash Drawer Movements (Ingreso / Retiro) */}
            {state.shift.isOpen && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerModalType('deposito');
                    setDrawerAmount('');
                    setDrawerReason('');
                  }}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-success-surface hover:bg-success-surface border border-success/40 text-success text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ArrowDownCircle className="w-4 h-4" /> Ingreso de Efectivo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerModalType('retiro');
                    setDrawerAmount('');
                    setDrawerReason('');
                  }}
                  className="min-h-[44px] py-2 px-3 rounded-xl bg-danger/10 hover:bg-danger/20 border border-danger/40 text-danger text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ArrowUpCircle className="w-4 h-4" /> Retiro de Efectivo
                </button>
              </div>
            )}

            {/* Physical count input / Open New Shift with real cash fund */}
            <div className="p-4 bg-surface-elevated-2 rounded-xl border border-separator-strong space-y-3 text-xs">
              {state.shift.isOpen ? (
                <div className="space-y-3">
                  <div className={`grid grid-cols-1 ${blindCutEnabled ? 'sm:grid-cols-3' : ''} gap-2.5`}>
                    <div className="space-y-1">
                      <label htmlFor="cashier-physical-count" className="block text-label-secondary font-semibold">
                        Efectivo contado ($ MXN)
                      </label>
                      <input
                        id="cashier-physical-count"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={physicalCashCount}
                        onChange={(e) => setPhysicalCashCount(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white font-mono tabular-nums"
                      />
                    </div>
                    {blindCutEnabled && (
                      <>
                        <div className="space-y-1">
                          <label htmlFor="cashier-card-count" className="block text-label-secondary font-semibold">
                            Tarjeta vouchers ($ MXN)
                          </label>
                          <input
                            id="cashier-card-count"
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={physicalCardCount}
                            onChange={(e) => setPhysicalCardCount(e.target.value)}
                            className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white font-mono tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="cashier-transfer-count" className="block text-label-secondary font-semibold">
                            Transferencias ($ MXN)
                          </label>
                          <input
                            id="cashier-transfer-count"
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={physicalTransferCount}
                            onChange={(e) => setPhysicalTransferCount(e.target.value)}
                            className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white font-mono tabular-nums"
                          />
                        </div>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handlePerformCashCut}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-accent text-black font-bold hover:bg-accent-bright transition-colors"
                  >
                    {blindCutEnabled ? 'Confirmar Corte Ciego' : 'Hacer Corte Z'}
                  </button>
                </div>
              ) : (
                <>
                  <label htmlFor="cashier-opening-cash" className="block text-accent-bright font-semibold">
                    Fondo Inicial de Caja ($ MXN) para Nuevo Turno
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="cashier-opening-cash"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={openingCashInput}
                      onChange={(e) => setOpeningCashInput(e.target.value)}
                      className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-surface-elevated border border-separator-strong text-white font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={handleOpenNewShift}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-success text-black font-bold hover:bg-success transition-colors"
                    >
                      Abrir Nuevo Turno
                    </button>
                  </div>
                </>
              )}
              {lastConfirmedCut && (
                <div className="p-3 rounded-inner bg-surface-bg border border-separator space-y-1.5 text-xs tabular-nums">
                  <div className="font-bold text-white">
                    Resultado confirmado · {lastConfirmedCut.cashRegisterName}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-label-tertiary">Efectivo (Contado vs Esperado)</span>
                    <span className={lastConfirmedCut.differenceCents === 0 ? 'text-success font-bold' : lastConfirmedCut.differenceCents > 0 ? 'text-warning font-bold' : 'text-danger font-bold'}>
                      {formatMoney(lastConfirmedCut.differenceCents)} (
                      {lastConfirmedCut.differenceCents === 0
                        ? 'Exacto'
                        : lastConfirmedCut.differenceCents > 0
                        ? 'Sobrante'
                        : 'Faltante'}
                      )
                    </span>
                  </div>
                  {lastConfirmedCut.blindCut && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-label-tertiary">Tarjeta (dif.)</span>
                        <span className="font-mono text-white">{formatMoney(lastConfirmedCut.cardDifferenceCents || 0)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-label-tertiary">Transferencia (dif.)</span>
                        <span className="font-mono text-white">{formatMoney(lastConfirmedCut.transferDifferenceCents || 0)}</span>
                      </div>
                    </>
                  )}
                </div>
              )}
              {state.shift.closedAt && !lastConfirmedCut && (
                <div className="text-xs pt-1">
                  <span className="text-label-tertiary">Último corte registrado: </span>
                  <span className="font-bold text-white tabular-nums">
                    Diferencia: {formatMoney(state.shift.differenceCents || 0)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Sales history of current shift (paginated) */}
          <div className="p-6 surface-card">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-serif font-bold text-base text-white tracking-[-0.02em]">
                  {showAllLoadedSales ? 'Historial de Ventas Cargadas' : 'Cobros del Turno Actual'}
                </h3>
                <p className="text-[11px] text-[rgba(240,230,211,0.65)] tabular-nums">
                  {state.shift.isOpen
                    ? `Desde apertura: ${new Date(state.shift.openedAt).toLocaleString('es-MX', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}`
                    : 'Último turno registrado'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {state.sales.length > shiftScopedSales.length && (
                  <button
                    type="button"
                    onClick={() => setShowAllLoadedSales((prev) => !prev)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-accent-bright transition-colors"
                  >
                    {showAllLoadedSales
                      ? `Solo turno (${shiftScopedSales.length})`
                      : `Ver todos (${state.sales.length})`}
                  </button>
                )}
                <span className="text-xs text-[rgba(240,230,211,0.68)] tabular-nums">
                  {visibleSales.length} cobros
                </span>
              </div>
            </div>
            {reversedSales.length === 0 ? (
              <div className="py-8 text-center text-label-secondary text-xs">
                Sin ventas cobradas aún en este turno.
              </div>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {reversedSales.map((sale) => (
                  <div
                    key={sale.id}
                    className="flex items-center justify-between p-3 rounded-xl bg-surface-elevated-2 border border-separator-strong text-xs"
                  >
                    <div>
                      <div className="font-bold text-white flex items-center gap-2 tabular-nums">
                        <span>{sale.receipt}</span>
                        <span className="text-label-secondary">
                          · {locationLabel(sale.service, sale.location)}
                        </span>
                      </div>
                      <div className="text-xs text-label-secondary tabular-nums">
                        {sale.paymentMethod.toUpperCase()} · {sale.waiter} ·{' '}
                        {new Date(sale.paidAt).toLocaleTimeString('es-MX', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-sm text-accent-bright tabular-nums">
                        {formatMoney(sale.totalCents)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenReceipt(sale)}
                        className="min-h-[38px] px-3 py-1 rounded-lg bg-surface-elevated border border-separator-strong text-label-secondary hover:text-white transition-colors"
                      >
                        Ticket
                      </button>
                    </div>
                  </div>
                ))}
                {hasMoreSales && (
                  <button
                    type="button"
                    disabled={loadingMoreSales}
                    onClick={onLoadMoreSales}
                    className="w-full min-h-[40px] py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-bold text-accent-bright disabled:opacity-50 transition-colors"
                  >
                    {loadingMoreSales ? 'Cargando cobros...' : 'Cargar cobros anteriores'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Cash Drawer Movement Modal (Ingreso / Retiro) */}
        <AnimatePresence>
          {drawerModalType && (
            <motion.div
              key="cashier-drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setDrawerModalType(null)}
              className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="cashier-drawer-title"
            >
              <motion.div
                key={drawerModalType}
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="ios-glass-modal max-w-sm w-full p-6 space-y-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <h3 id="cashier-drawer-title" className="font-serif font-bold text-base text-white tracking-[-0.02em] text-balance">
                    {drawerModalType === 'deposito'
                      ? 'Ingreso de Efectivo a Caja'
                      : 'Retiro Parcial de Caja'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setDrawerModalType(null)}
                    aria-label="Cerrar modal de movimiento de caja"
                    className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-[rgba(240,230,211,0.75)] hover:text-white transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleSaveDrawerMovement} className="space-y-3 text-xs">
                  <div>
                    <label htmlFor="cashier-drawer-amount" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                      Monto ($ MXN) *
                    </label>
                    <input
                      id="cashier-drawer-amount"
                      autoFocus
                      type="number"
                      min="1"
                      step="0.01"
                      placeholder="0.00"
                      value={drawerAmount}
                      onChange={(e) => setDrawerAmount(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-surface-bg/75 border border-white/10 text-white font-mono text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright/60 focus:border-accent"
                    />
                  </div>
                  <div>
                    <label htmlFor="cashier-drawer-reason" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                      Concepto / Motivo
                    </label>
                    <input
                      id="cashier-drawer-reason"
                      type="text"
                      placeholder={
                        drawerModalType === 'deposito'
                          ? 'Ej. Cambio en monedas / fondo adicional'
                          : 'Ej. Pago a proveedor / corte parcial'
                      }
                      value={drawerReason}
                      onChange={(e) => setDrawerReason(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-surface-bg/75 border border-white/10 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-bright/60 focus:border-accent"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setDrawerModalType(null)}
                      className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] font-semibold text-white transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className={`min-h-[44px] px-5 py-2 rounded-2xl font-bold transition-colors ${
                        drawerModalType === 'deposito'
                          ? 'bg-success hover:bg-success text-label-inverse'
                          : 'bg-danger hover:bg-danger/90 text-white'
                      }`}
                    >
                      Registrar {drawerModalType === 'deposito' ? 'Ingreso' : 'Retiro'}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }
);

CashierView.displayName = 'CashierView';
