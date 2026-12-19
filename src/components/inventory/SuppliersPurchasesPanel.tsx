import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type {
  FullPosState,
  PurchaseOrder,
  PurchaseOrderItem,
  Supplier,
} from '../../types';
import { formatMoney } from '../../storage';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  applyPurchaseOrderReceipt,
  buildSuggestedRestockItems,
  buildSupplierWhatsAppUrl,
  computeNextPurchaseOrderFolio,
  computePurchaseOrderTotalCents,
  previewPurchaseOrderReceipt,
} from '../../utils/purchases';
import {
  sqlDeleteSupplier,
  sqlFetchPurchaseOrders,
  sqlFetchSuppliers,
  sqlSyncInventory,
  sqlSyncPurchaseOrder,
  sqlSyncSupplier,
} from '../../lib/sqlApi';

interface SuppliersPurchasesPanelProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  notify: (msg: string) => void;
  onPersistInventoryChange?: (
    nextInventory: FullPosState['inventory'],
    movements: FullPosState['inventoryMovements']
  ) => void;
}

const STATUS_LABELS: Record<PurchaseOrder['status'], { label: string; color: string }> = {
  borrador: { label: 'Borrador', color: 'text-[rgba(240,230,211,0.72)]' },
  enviada: { label: 'Enviada', color: 'text-[#e8d090]' },
  recibida: { label: 'Recibida', color: 'text-[#25d366]' },
  cancelada: { label: 'Cancelada', color: 'text-[#e05252]' },
};

type PoFilter = 'todas' | 'pendientes' | 'recibidas' | 'canceladas';

export const SuppliersPurchasesPanel: React.FC<SuppliersPurchasesPanelProps> = React.memo(
  ({ state, setState, notify, onPersistInventoryChange }) => {
    const [section, setSection] = useState<'orders' | 'suppliers'>('orders');
    const [poFilter, setPoFilter] = useState<PoFilter>('todas');
    const [supplierSearch, setSupplierSearch] = useState('');
    const [expandedPoId, setExpandedPoId] = useState<string | null>(null);
    const [refreshingSql, setRefreshingSql] = useState(false);

    // Supplier create/edit form
    const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
    const [supName, setSupName] = useState('');
    const [supContact, setSupContact] = useState('');
    const [supPhone, setSupPhone] = useState('');
    const [supEmail, setSupEmail] = useState('');
    const [supCategory, setSupCategory] = useState('Abarrotes');
    const [supLeadDays, setSupLeadDays] = useState('2');
    const [supNotes, setSupNotes] = useState('');

    // Purchase Order draft form
    const [poSupplierId, setPoSupplierId] = useState('');
    const [poNotes, setPoNotes] = useState('');
    const [draftItems, setDraftItems] = useState<PurchaseOrderItem[]>([]);
    const [pickClave, setPickClave] = useState('');
    const [pickQty, setPickQty] = useState('1');
    const [pickCost, setPickCost] = useState('');

    // Automatic Inventory Receipt Sheet state
    const [receivingPo, setReceivingPo] = useState<PurchaseOrder | null>(null);
    const [receiveDraftItems, setReceiveDraftItems] = useState<PurchaseOrderItem[]>([]);
    const [busy, setBusy] = useState(false);

    useDialogA11y(Boolean(receivingPo), () => {
      if (!busy) setReceivingPo(null);
    });

    const suppliers = useMemo(() => state.suppliers || [], [state.suppliers]);
    const purchaseOrders = useMemo(() => state.purchaseOrders || [], [state.purchaseOrders]);
    const inventoryList = useMemo(
      () =>
        Object.values(state.inventory || {}).sort((a, b) =>
          a.descripcion.localeCompare(b.descripcion, 'es')
        ),
      [state.inventory]
    );

    const lowStockCount = useMemo(
      () => buildSuggestedRestockItems(state.inventory || {}).length,
      [state.inventory]
    );

    const filteredSuppliers = useMemo(() => {
      const q = supplierSearch.trim().toLowerCase();
      if (!q) return suppliers;
      return suppliers.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          (s.contactName || '').toLowerCase().includes(q) ||
          (s.phone || '').toLowerCase().includes(q)
      );
    }, [suppliers, supplierSearch]);

    const filteredPurchaseOrders = useMemo(() => {
      if (poFilter === 'todas') return purchaseOrders;
      if (poFilter === 'pendientes') {
        return purchaseOrders.filter((po) => po.status === 'borrador' || po.status === 'enviada');
      }
      if (poFilter === 'recibidas') return purchaseOrders.filter((po) => po.status === 'recibida');
      return purchaseOrders.filter((po) => po.status === 'cancelada');
    }, [purchaseOrders, poFilter]);

    const hydrateFromSql = async (showFeedback = false) => {
      if (refreshingSql) return;
      setRefreshingSql(true);
      try {
        const [sqlSup, sqlPo] = await Promise.all([
          sqlFetchSuppliers(),
          sqlFetchPurchaseOrders(),
        ]);
        if (sqlSup !== null || sqlPo !== null) {
          setState((prev) => ({
            ...prev,
            suppliers: sqlSup !== null && sqlSup.length > 0 ? sqlSup : prev.suppliers || [],
            purchaseOrders: sqlPo !== null && sqlPo.length > 0 ? sqlPo : prev.purchaseOrders || [],
          }));
          if (showFeedback) {
            notify('Proveedores y órdenes actualizados desde PostgreSQL (SQL).');
          }
        } else if (showFeedback) {
          notify('No se pudo conectar con SQL; se conservan los datos locales.');
        }
      } finally {
        setRefreshingSql(false);
      }
    };

    // Hydrate once on mount
    useEffect(() => {
      void hydrateFromSql(false);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const resetSupplierForm = () => {
      setEditingSupplierId(null);
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupCategory('Abarrotes');
      setSupLeadDays('2');
      setSupNotes('');
    };

    const handleStartEditSupplier = (sup: Supplier) => {
      setEditingSupplierId(sup.id);
      setSupName(sup.name);
      setSupContact(sup.contactName || '');
      setSupPhone(sup.phone || '');
      setSupEmail(sup.email || '');
      setSupCategory(sup.category || 'Abarrotes');
      setSupLeadDays(String(sup.leadTimeDays ?? 1));
      setSupNotes(sup.notes || '');
      setSection('suppliers');
    };

    const handleSaveSupplier = async (e: React.FormEvent) => {
      e.preventDefault();
      const name = supName.trim();
      if (!name) {
        notify('Escribe el nombre del proveedor.');
        return;
      }
      const next: Supplier = {
        id: editingSupplierId || `sup-${Date.now().toString(36)}`,
        name,
        contactName: supContact.trim() || undefined,
        phone: supPhone.trim() || undefined,
        email: supEmail.trim() || undefined,
        category: supCategory.trim() || 'General',
        leadTimeDays: Math.max(0, Math.round(Number(supLeadDays) || 1)),
        notes: supNotes.trim() || undefined,
        active: true,
        updatedAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        suppliers: editingSupplierId
          ? (prev.suppliers || []).map((s) => (s.id === editingSupplierId ? next : s))
          : [...(prev.suppliers || []), next],
      }));
      const ok = await sqlSyncSupplier(next);
      resetSupplierForm();
      notify(
        ok
          ? `Proveedor "${name}" guardado en SQL.`
          : `Proveedor "${name}" guardado localmente.`
      );
    };

    const handleDeleteSupplier = async (sup: Supplier) => {
      setState((prev) => ({
        ...prev,
        suppliers: (prev.suppliers || []).filter((s) => s.id !== sup.id),
      }));
      if (editingSupplierId === sup.id) resetSupplierForm();
      void sqlDeleteSupplier(sup.id);
      notify(`Proveedor "${sup.name}" eliminado.`);
    };

    const handleSuggestLowStock = () => {
      const suggested = buildSuggestedRestockItems(state.inventory || {});
      if (suggested.length === 0) {
        notify('No hay insumos por debajo del stock mínimo.');
        return;
      }
      setDraftItems(suggested);
      notify(`${suggested.length} insumos agregados desde alertas de stock mínimo.`);
    };

    const handleAddDraftItem = () => {
      const inv = state.inventory?.[Number(pickClave)];
      const qty = Number(pickQty);
      if (!inv || !Number.isFinite(qty) || qty <= 0) {
        notify('Selecciona un insumo y cantidad válida.');
        return;
      }
      const unitCostPesos = pickCost.trim() !== '' ? Number(pickCost) : Number(inv.costo || 0);
      const unitCostCents = Math.max(
        0,
        Math.round((Number.isFinite(unitCostPesos) ? unitCostPesos : 0) * 100)
      );
      setDraftItems((prev) => [
        ...prev.filter((i) => i.inventoryClave !== inv.clave),
        {
          inventoryClave: inv.clave,
          descripcion: inv.descripcion,
          unidad: inv.unidad,
          qty,
          unitCostCents,
        },
      ]);
      setPickQty('1');
      setPickCost('');
    };

    const handleCreateOrder = async () => {
      if (draftItems.length === 0) {
        notify('Agrega al menos un insumo a la orden de compra.');
        return;
      }
      const sup = suppliers.find((s) => s.id === poSupplierId);
      const po: PurchaseOrder = {
        id: `po-${Date.now().toString(36)}`,
        folio: computeNextPurchaseOrderFolio(purchaseOrders),
        supplierId: sup?.id,
        supplierName: sup?.name || 'Proveedor general',
        status: 'borrador',
        items: draftItems,
        totalCents: computePurchaseOrderTotalCents(draftItems),
        notes: poNotes.trim() || undefined,
        createdAt: new Date().toISOString(),
        createdBy: state.activeUser.name,
      };
      setState((prev) => ({
        ...prev,
        purchaseOrders: [po, ...(prev.purchaseOrders || [])],
      }));
      const ok = await sqlSyncPurchaseOrder(po);
      setDraftItems([]);
      setPoNotes('');
      setExpandedPoId(po.id);
      notify(ok ? `Orden ${po.folio} creada y guardada en SQL.` : `Orden ${po.folio} creada localmente.`);
    };

    const handleChangePoStatus = async (po: PurchaseOrder, nextStatus: PurchaseOrder['status']) => {
      const updated: PurchaseOrder = { ...po, status: nextStatus };
      setState((prev) => ({
        ...prev,
        purchaseOrders: (prev.purchaseOrders || []).map((x) => (x.id === po.id ? updated : x)),
      }));
      void sqlSyncPurchaseOrder(updated);
      notify(`Orden ${po.folio} marcada como ${nextStatus}.`);
    };

    const openReceiveSheet = (po: PurchaseOrder) => {
      setReceivingPo(po);
      setReceiveDraftItems(po.items.map((it) => ({ ...it })));
    };

    const updateReceiveLine = (clave: number, field: 'qty' | 'costPesos', rawVal: string) => {
      const parsed = Number(rawVal);
      setReceiveDraftItems((prev) =>
        prev.map((it) => {
          if (it.inventoryClave !== clave) return it;
          if (field === 'qty') {
            return { ...it, qty: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 };
          }
          const cents =
            Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;
          return { ...it, unitCostCents: cents };
        })
      );
    };

    const handleConfirmReceiveOrder = async () => {
      if (!receivingPo || busy) return;
      setBusy(true);
      try {
        const { nextInventory, movements, receivedOrder } = applyPurchaseOrderReceipt({
          order: receivingPo,
          inventory: state.inventory || {},
          receivedItemsOverride: receiveDraftItems,
          receivedBy: state.activeUser.name,
        });
        setState((prev) => ({
          ...prev,
          inventory: nextInventory,
          inventoryMovements: [...movements, ...prev.inventoryMovements],
          purchaseOrders: (prev.purchaseOrders || []).map((x) =>
            x.id === receivingPo.id ? receivedOrder : x
          ),
        }));
        onPersistInventoryChange?.(nextInventory, movements);
        const [poOk, invOk] = await Promise.all([
          sqlSyncPurchaseOrder(receivedOrder),
          sqlSyncInventory(
            receivedOrder.items
              .map((it) => nextInventory[it.inventoryClave])
              .filter((x): x is NonNullable<typeof x> => Boolean(x))
          ),
        ]);
        const folio = receivingPo.folio;
        setReceivingPo(null);
        notify(
          poOk && invOk
            ? `Orden ${folio} recibida: stock, movimientos y costos actualizados en SQL y Firestore.`
            : `Orden ${folio} recibida: stock, movimientos y costos actualizados en inventario.`
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo recibir la orden.');
      } finally {
        setBusy(false);
      }
    };

    const handleExportBackupJson = () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        restaurant: state.config.name,
        inventory: Object.values(state.inventory || {}),
        recipes: state.recipes || [],
        suppliers,
        purchaseOrders,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `barbachu-respaldo-compras-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Respaldo JSON descargado.');
    };

    const draftTotalCents = computePurchaseOrderTotalCents(draftItems);
    const receivePreviews = useMemo(
      () => previewPurchaseOrderReceipt(receiveDraftItems, state.inventory || {}),
      [receiveDraftItems, state.inventory]
    );
    const receiveTotalCents = computePurchaseOrderTotalCents(receiveDraftItems);

    return (
      <div className="space-y-5">
        {/* Top segmented header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/75 border border-white/10">
            <button
              type="button"
              onClick={() => setSection('orders')}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold whitespace-nowrap transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                section === 'orders'
                  ? 'bg-[#c8a84b] text-[#0a0a0b]'
                  : 'text-[rgba(240,230,211,0.72)] hover:text-white'
              }`}
            >
              Órdenes ({purchaseOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setSection('suppliers')}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold whitespace-nowrap transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                section === 'suppliers'
                  ? 'bg-[#c8a84b] text-[#0a0a0b]'
                  : 'text-[rgba(240,230,211,0.72)] hover:text-white'
              }`}
            >
              Proveedores ({suppliers.length})
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshingSql}
              onClick={() => void hydrateFromSql(true)}
              className="min-h-[44px] px-3.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#f0e6d3] inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-[background-color,transform] duration-150 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingSql ? 'animate-spin' : ''}`} />
              SQL
            </button>
            <button
              type="button"
              onClick={handleExportBackupJson}
              className="min-h-[44px] px-3.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#e8d090] inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-[background-color,transform] duration-150"
            >
              <Download className="w-3.5 h-3.5" /> Respaldo JSON
            </button>
          </div>
        </div>

        {section === 'suppliers' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={(e) => void handleSaveSupplier(e)}
              className="lg:col-span-5 ios-glass-card p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-serif text-base font-bold text-white flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#e8d090]" />
                  {editingSupplierId ? 'Editar proveedor' : 'Nuevo proveedor'}
                </h3>
                {editingSupplierId && (
                  <button
                    type="button"
                    onClick={resetSupplierForm}
                    className="min-h-[36px] px-2.5 rounded-xl text-xs text-[rgba(240,230,211,0.72)] hover:text-white"
                  >
                    Cancelar edición
                  </button>
                )}
              </div>
              <input
                type="text"
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Razón social o nombre comercial"
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={supContact}
                  onChange={(e) => setSupContact(e.target.value)}
                  placeholder="Contacto"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
                />
                <input
                  type="tel"
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  placeholder="Teléfono / WhatsApp"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
                />
              </div>
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder="Correo electrónico (opcional)"
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={supCategory}
                  onChange={(e) => setSupCategory(e.target.value)}
                  placeholder="Categoría"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  value={supLeadDays}
                  onChange={(e) => setSupLeadDays(e.target.value)}
                  placeholder="Días entrega"
                  className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                />
              </div>
              <input
                type="text"
                value={supNotes}
                onChange={(e) => setSupNotes(e.target.value)}
                placeholder="Días de reparto, crédito o notas"
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
              />
              <button
                type="submit"
                className="w-full min-h-[48px] rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-[background-color,transform] duration-150"
              >
                <Plus className="w-4 h-4" />
                {editingSupplierId ? 'Actualizar proveedor' : 'Guardar proveedor'}
              </button>
            </form>

            <div className="lg:col-span-7 ios-glass-card p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <h3 className="font-serif text-base font-bold text-white">Catálogo de proveedores</h3>
                <div className="relative w-full sm:w-56">
                  <input
                    type="text"
                    value={supplierSearch}
                    onChange={(e) => setSupplierSearch(e.target.value)}
                    placeholder="Buscar proveedor..."
                    className="w-full min-h-[44px] pl-9 pr-3 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 text-xs text-white placeholder:text-[rgba(240,230,211,0.5)] focus:border-[#c8a84b] focus:outline-none"
                  />
                  <Search className="w-3.5 h-3.5 absolute left-3 top-3.5 text-[rgba(240,230,211,0.6)]" />
                </div>
              </div>
              {filteredSuppliers.length === 0 ? (
                <p className="py-10 text-center text-xs text-[rgba(240,230,211,0.6)]">
                  {suppliers.length === 0
                    ? 'Aún no hay proveedores registrados. Agrega tu primero para ligar órdenes de compra.'
                    : 'No hay proveedores que coincidan con tu búsqueda.'}
                </p>
              ) : (
                <div className="divide-y divide-white/[0.07]">
                  {filteredSuppliers.map((sup) => (
                    <div key={sup.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{sup.name}</div>
                        <div className="text-xs text-[rgba(240,230,211,0.64)] tabular-nums truncate">
                          {sup.category}
                          {sup.contactName ? ` · ${sup.contactName}` : ''}
                          {sup.phone ? ` · ${sup.phone}` : ''}
                          {sup.leadTimeDays !== undefined ? ` · ${sup.leadTimeDays}d` : ''}
                        </div>
                        {sup.notes && (
                          <div className="text-[11px] text-[rgba(240,230,211,0.5)] truncate mt-0.5">
                            {sup.notes}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEditSupplier(sup)}
                          aria-label={`Editar ${sup.name}`}
                          className="w-11 h-11 rounded-xl hover:bg-white/[0.08] text-[#e8d090] flex items-center justify-center active:scale-95 transition-[background-color,transform] duration-150"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSupplier(sup)}
                          aria-label={`Eliminar ${sup.name}`}
                          className="w-11 h-11 rounded-xl hover:bg-[#e05252]/15 text-[#e05252] flex items-center justify-center active:scale-95 transition-[background-color,transform] duration-150"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Builder */}
            <div className="lg:col-span-5 ios-glass-card p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-serif text-base font-bold text-white">Nueva orden</h3>
                <button
                  type="button"
                  onClick={handleSuggestLowStock}
                  className="min-h-[40px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-[#c8a84b]/35 text-[11px] font-bold text-[#e8d090] inline-flex items-center gap-1 whitespace-nowrap active:scale-[0.97] transition-[background-color,transform] duration-150"
                >
                  <Sparkles className="w-3 h-3" />
                  Sugerir ({lowStockCount})
                </button>
              </div>

              <select
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
                aria-label="Proveedor"
                className="w-full min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white focus:border-[#c8a84b] focus:outline-none"
              >
                <option value="">Proveedor general</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.category})
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-12 gap-2">
                <select
                  value={pickClave}
                  onChange={(e) => setPickClave(e.target.value)}
                  aria-label="Insumo"
                  className="col-span-12 sm:col-span-6 min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white focus:border-[#c8a84b] focus:outline-none"
                >
                  <option value="">Elegir insumo...</option>
                  {inventoryList.map((inv) => (
                    <option key={inv.clave} value={inv.clave}>
                      {inv.descripcion} ({inv.unidad})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={pickQty}
                  onChange={(e) => setPickQty(e.target.value)}
                  placeholder="Cant."
                  className="col-span-5 sm:col-span-3 min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={pickCost}
                  onChange={(e) => setPickCost(e.target.value)}
                  placeholder="$ c/u"
                  className="col-span-5 sm:col-span-3 min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddDraftItem}
                  aria-label="Agregar partida"
                  className="col-span-2 sm:col-span-12 min-h-[44px] rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/12 text-xs font-bold text-[#e8d090] flex items-center justify-center gap-1 active:scale-[0.98] transition-[background-color,transform] duration-150"
                >
                  <Plus className="w-4 h-4" />
                  <span className="hidden sm:inline">Agregar partida</span>
                </button>
              </div>

              {draftItems.length > 0 && (
                <div className="divide-y divide-white/[0.07] max-h-[220px] overflow-y-auto pr-1">
                  {draftItems.map((it) => (
                    <div
                      key={it.inventoryClave}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-white font-medium truncate">{it.descripcion}</div>
                        <div className="text-[rgba(240,230,211,0.6)] tabular-nums">
                          {it.qty} {it.unidad} × {formatMoney(it.unitCostCents)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDraftItems((prev) =>
                            prev.filter((x) => x.inventoryClave !== it.inventoryClave)
                          )
                        }
                        aria-label={`Quitar ${it.descripcion}`}
                        className="w-10 h-10 rounded-xl hover:bg-[#e05252]/15 text-[#e05252] flex items-center justify-center shrink-0 active:scale-95"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <input
                type="text"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Notas opcionales de entrega o factura"
                className="w-full min-h-[44px] px-3.5 rounded-2xl bg-[#0a0a0b]/75 border border-white/12 text-xs text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
              />

              <div className="flex items-center justify-between pt-2 border-t border-white/10 tabular-nums">
                <span className="text-xs text-[rgba(240,230,211,0.68)]">Total estimado</span>
                <span className="font-mono text-base font-bold text-[#e8d090]">
                  {formatMoney(draftTotalCents)}
                </span>
              </div>

              <button
                type="button"
                disabled={draftItems.length === 0}
                onClick={() => void handleCreateOrder()}
                className="w-full min-h-[48px] rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold disabled:opacity-40 active:scale-[0.98] transition-[background-color,transform] duration-150"
              >
                Crear orden de compra
              </button>
            </div>

            {/* Purchase Orders List */}
            <div className="lg:col-span-7 ios-glass-card p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <h3 className="font-serif text-base font-bold text-white">Historial y recepción</h3>
                <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 overflow-x-auto no-scrollbar">
                  {(
                    [
                      { id: 'todas', label: 'Todas' },
                      { id: 'pendientes', label: 'Pendientes' },
                      { id: 'recibidas', label: 'Recibidas' },
                      { id: 'canceladas', label: 'Canceladas' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setPoFilter(f.id)}
                      className={`min-h-[38px] px-3 rounded-xl text-[11px] font-bold whitespace-nowrap transition-colors ${
                        poFilter === f.id
                          ? 'bg-white/15 text-white'
                          : 'text-[rgba(240,230,211,0.66)] hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredPurchaseOrders.length === 0 ? (
                <p className="py-10 text-center text-xs text-[rgba(240,230,211,0.6)]">
                  {purchaseOrders.length === 0
                    ? 'Aún no hay órdenes de compra. Usa “Sugerir” para armar tu primera reposición.'
                    : 'No hay órdenes en este estado.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {filteredPurchaseOrders.map((po) => {
                    const st = STATUS_LABELS[po.status];
                    const isExpanded = expandedPoId === po.id;
                    const linkedSupplier = suppliers.find((s) => s.id === po.supplierId);
                    const waUrl = buildSupplierWhatsAppUrl(
                      linkedSupplier,
                      po,
                      state.config.name
                    );

                    return (
                      <div
                        key={po.id}
                        className="p-4 rounded-2xl bg-[#0a0a0b]/55 border border-white/10 space-y-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedPoId(isExpanded ? null : po.id)}
                          className="w-full text-left flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white flex items-center gap-2">
                              <span className="font-mono">{po.folio}</span>
                              <span aria-hidden="true" className="text-white/25">
                                ·
                              </span>
                              <span className={`text-xs font-semibold ${st.color}`}>{st.label}</span>
                            </div>
                            <div className="text-xs text-[rgba(240,230,211,0.65)] tabular-nums truncate mt-0.5">
                              {po.supplierName} · {po.items.length} insumo
                              {po.items.length !== 1 ? 's' : ''} ·{' '}
                              {new Date(po.createdAt).toLocaleDateString('es-MX')}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="font-mono text-sm font-bold text-[#e8d090] tabular-nums">
                              {formatMoney(po.totalCents)}
                            </div>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-[rgba(240,230,211,0.55)]" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-[rgba(240,230,211,0.55)]" />
                            )}
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                            {po.items.map((it) => (
                              <div
                                key={`${po.id}-${it.inventoryClave}`}
                                className="flex items-center justify-between gap-2 text-xs tabular-nums"
                              >
                                <span className="text-[rgba(240,230,211,0.85)] truncate">
                                  {it.qty} {it.unidad} · {it.descripcion}
                                </span>
                                <span className="font-mono text-[rgba(240,230,211,0.7)] shrink-0">
                                  {formatMoney(Math.round(it.qty * it.unitCostCents))}
                                </span>
                              </div>
                            ))}
                            {po.notes && (
                              <p className="text-[11px] text-[rgba(240,230,211,0.56)] pt-1">
                                Notas: {po.notes}
                              </p>
                            )}
                            {po.receivedAt && (
                              <p className="text-[11px] text-[#25d366]/90 pt-0.5 tabular-nums">
                                Recibida el {new Date(po.receivedAt).toLocaleString('es-MX')} por{' '}
                                {po.receivedBy || 'Staff'}.
                              </p>
                            )}
                          </div>
                        )}

                        {po.status !== 'recibida' && po.status !== 'cancelada' && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] px-3.5 rounded-xl bg-[#25d366]/14 hover:bg-[#25d366]/24 border border-[#25d366]/35 text-[#25d366] text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-[background-color,transform] duration-150"
                              >
                                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                              </a>
                            )}
                            {po.status === 'borrador' && (
                              <button
                                type="button"
                                onClick={() => void handleChangePoStatus(po, 'enviada')}
                                className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#e8d090] active:scale-[0.97] transition-[background-color,transform] duration-150"
                              >
                                Marcar enviada
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openReceiveSheet(po)}
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#25d366]/18 hover:bg-[#25d366] text-[#25d366] hover:text-[#0a0a0b] text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-[background-color,color,transform] duration-150"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Recibir orden
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleChangePoStatus(po, 'cancelada')}
                              className="min-h-[44px] px-3 rounded-xl hover:bg-[#e05252]/15 text-[#e05252] text-xs font-semibold active:scale-[0.97] transition-[background-color,transform] duration-150"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Automatic Inventory Receipt Verification Sheet */}
        <AnimatePresence>
          {receivingPo && (
            <motion.div
              key="po-receive-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !busy && setReceivingPo(null)}
              className="fixed inset-0 z-50 ios-scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="po-receive-title"
            >
              <motion.div
                key={receivingPo.id}
                initial={{ opacity: 0, y: 36 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 24 }}
                transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="ios-glass-modal w-full sm:max-w-xl rounded-b-none sm:rounded-[28px] p-5 sm:p-6 space-y-4 max-h-[88dvh] overflow-y-auto text-left pb-[calc(20px+env(safe-area-inset-bottom,0px))]"
              >
                <div className="w-10 h-1 rounded-full bg-white/20 mx-auto sm:hidden" />
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
                  <div>
                    <h3 id="po-receive-title" className="font-serif text-xl font-bold text-white">
                      Recibir {receivingPo.folio}
                    </h3>
                    <p className="text-xs text-[rgba(240,230,211,0.7)] mt-0.5">
                      {receivingPo.supplierName} · Ajusta cantidades o costos reales antes de sumar al inventario.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReceivingPo(null)}
                    aria-label="Cerrar recepción"
                    className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-[rgba(240,230,211,0.72)] hover:text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="divide-y divide-white/[0.08] max-h-[320px] overflow-y-auto pr-1">
                  {receiveDraftItems.map((line, idx) => {
                    const preview = receivePreviews[idx];
                    return (
                      <div key={line.inventoryClave} className="py-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {line.descripcion}
                          </span>
                          <span className="text-xs text-[rgba(240,230,211,0.6)] tabular-nums shrink-0">
                            Actual: {preview?.prevStock ?? 0} {line.unidad}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="text-[11px] text-[rgba(240,230,211,0.65)] space-y-1">
                            <span>Cantidad recibida ({line.unidad})</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.qty}
                              onChange={(e) =>
                                updateReceiveLine(line.inventoryClave, 'qty', e.target.value)
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                            />
                          </label>
                          <label className="text-[11px] text-[rgba(240,230,211,0.65)] space-y-1">
                            <span>Costo unitario ($)</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={(line.unitCostCents / 100).toFixed(2)}
                              onChange={(e) =>
                                updateReceiveLine(line.inventoryClave, 'costPesos', e.target.value)
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0a0a0b]/75 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                            />
                          </label>
                        </div>
                        {preview && (
                          <p className="text-[11px] text-[#25d366]/90 tabular-nums">
                            Nuevo stock: <strong>{preview.nextStock} {line.unidad}</strong> · Costo prom.:{' '}
                            <strong>${preview.nextWeightedCost.toFixed(2)}</strong>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/10 tabular-nums">
                  <span className="text-xs text-[rgba(240,230,211,0.7)]">Total real de recepción</span>
                  <span className="font-mono text-lg font-bold text-[#e8d090]">
                    {formatMoney(receiveTotalCents)}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReceivingPo(null)}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-[#f0e6d3] active:scale-[0.98]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmReceiveOrder()}
                    className="flex-1 min-h-[48px] px-4 rounded-2xl bg-[#25d366] hover:bg-[#31df71] text-[#0a0a0b] text-xs font-bold disabled:opacity-45 inline-flex items-center justify-center gap-1.5 active:scale-[0.98]"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {busy ? 'Aplicando...' : 'Confirmar entrada'}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }
);

SuppliersPurchasesPanel.displayName = 'SuppliersPurchasesPanel';
