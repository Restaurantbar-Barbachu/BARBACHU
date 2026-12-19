import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Ban,
  Bell,
  BookOpen,
  Check,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wine,
  X,
} from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { AuditLogEntry, FullPosState, InventoryItem, InventoryMovement, SoftProduct } from '../../types';
import { formatMoney } from '../../storage';
import { uid } from '../../core';
import {
  buildStockGuideCsvData,
  computeSuggestedReorderQty,
  STOCK_THRESHOLDS_GUIDELINES,
  suggestStockThresholds,
} from '../../data/stockThresholdsGuide';
import {
  fsCreateInventoryItem,
  fsDeleteInventoryItem,
  fsFetchAllInventorySnapshot,
  fsFetchInventoryMovementsPage,
  fsSaveInventoryMovement,
  fsSaveProduct,
  fsUpdateInventoryItemMetadata,
  fsVerifyAnyAdminPinFromFirestore,
} from '../../lib/firestoreSync';
import { downloadCsvFile } from '../../utils/csv';
import { verifyPinSecret } from '../../utils/pinSecurity';
import { mergeRecordsUpsert } from '../../utils/salesWindow';
import {
  classifyIngredientLevel,
  computeInventoryFillRatio,
  computeRestaurantStockSummary,
  filterCatalogProductsStock,
  type ProductStationFilter,
  type ProductStockFilterMode,
} from '../../utils/inventoryStock';
import { IosPinPadModal } from '../common/IosPinPadModal';
import { RecipeCostManagerPanel } from './RecipeCostManagerPanel';
import { SuppliersPurchasesPanel } from './SuppliersPurchasesPanel';

interface InventoryManagementViewProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  firebaseUser: User | null;
  authorizedEmails: string[];
  workspaceOwnerUid?: string;
  notify: (msg: string) => void;
  isFirebaseAdmin: boolean;
}

export const InventoryManagementView: React.FC<InventoryManagementViewProps> = ({
  state,
  setState,
  firebaseUser,
  authorizedEmails,
  workspaceOwnerUid,
  notify,
  isFirebaseAdmin,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'insumos' | 'productos' | 'recetas' | 'compras' | 'nuevo' | 'alertas' | 'historial'>('insumos');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('TODOS');
  const [onlyLowStock, setOnlyLowStock] = useState<boolean>(false);

  // Catalog Products Stock state
  const [productSearch, setProductSearch] = useState<string>('');
  const [productStationFilter, setProductStationFilter] = useState<ProductStationFilter>('todas');
  const [productCatFilter, setProductCatFilter] = useState<string>('TODOS');
  const [productModeFilter, setProductModeFilter] = useState<ProductStockFilterMode>('all');
  const [updatingProductKey, setUpdatingProductKey] = useState<string | null>(null);

  // New Insumo / Product form state
  const [newClave, setNewClave] = useState<string>(() => String(Date.now().toString().slice(-5)));
  const [newDesc, setNewDesc] = useState<string>('');
  const [newCategory, setNewCategory] = useState<string>('Bebidas y Licores');
  const [newUnit, setNewUnit] = useState<string>('Pza');
  const [newCost, setNewCost] = useState<string>('0');
  const [newStock, setNewStock] = useState<string>('10');
  const [newMinStock, setNewMinStock] = useState<string>('3');
  const [newMaxStock, setNewMaxStock] = useState<string>('12');
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);

  // Modal action state
  const [modalAction, setModalAction] = useState<{
    item: InventoryItem;
    type: 'entrada' | 'ajuste' | 'merma' | 'minStock';
  } | null>(null);
  const [modalQty, setModalQty] = useState<string>('');
  const [modalMaxStock, setModalMaxStock] = useState<string>('');
  const [modalCost, setModalCost] = useState<string>('');
  const [modalReason, setModalReason] = useState<string>('');
  const [pendingMermaAuth, setPendingMermaAuth] = useState<{
    item: InventoryItem;
    type: 'merma' | 'ajuste';
    qtyVal: number;
    costVal: number;
    reasonText: string;
  } | null>(null);

  // Delete confirmation
  const [confirmDeleteClave, setConfirmDeleteClave] = useState<number | null>(null);

  // Admin Edit Metadata Modal
  const [editMetaItem, setEditMetaItem] = useState<InventoryItem | null>(null);
  const [editDesc, setEditDesc] = useState<string>('');
  const [editCategory, setEditCategory] = useState<string>('');
  const [editUnit, setEditUnit] = useState<string>('');
  const [editCost, setEditCost] = useState<string>('0');
  const [editMinStock, setEditMinStock] = useState<string>('0');
  const [editMaxStock, setEditMaxStock] = useState<string>('0');

  const [cloudSyncing, setCloudSyncing] = useState<boolean>(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [loadingMoreMovements, setLoadingMoreMovements] = useState<boolean>(false);
  const [hasMoreMovements, setHasMoreMovements] = useState<boolean>(false);
  const movementsCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const movementsLoadedOnceRef = useRef<boolean>(false);
  const inventoryLoadedOnceRef = useRef<boolean>(false);

  const canEditInventoryMeta = isFirebaseAdmin || state.activeUser.role === 'admin';

  const refreshInventoryFromCloud = useCallback(async () => {
    if (!firebaseUser) return;
    setCloudSyncing(true);
    setCloudError(null);
    try {
      const [invSnap, movPage] = await Promise.all([
        fsFetchAllInventorySnapshot(firebaseUser),
        fsFetchInventoryMovementsPage(firebaseUser, { pageSize: 100 }),
      ]);
      movementsCursorRef.current = movPage.nextCursor;
      setHasMoreMovements(movPage.hasMore);
      setState((prev) => ({
        ...prev,
        inventory: invSnap.complete
          ? invSnap.inventory
          : { ...prev.inventory, ...invSnap.inventory },
        inventoryMovements: mergeRecordsUpsert(
          prev.inventoryMovements || [],
          movPage.items,
          (m) => m.id
        ).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
      }));
    } catch (err) {
      setCloudError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar inventario y movimientos desde Firestore.'
      );
    } finally {
      setCloudSyncing(false);
    }
  }, [firebaseUser, setState]);

  const handleLoadMoreMovements = useCallback(async () => {
    if (!firebaseUser || !movementsCursorRef.current || loadingMoreMovements) return;
    setLoadingMoreMovements(true);
    setCloudError(null);
    try {
      const movPage = await fsFetchInventoryMovementsPage(firebaseUser, {
        cursor: movementsCursorRef.current,
        pageSize: 100,
      });
      movementsCursorRef.current = movPage.nextCursor;
      setHasMoreMovements(movPage.hasMore);
      setState((prev) => ({
        ...prev,
        inventoryMovements: mergeRecordsUpsert(
          prev.inventoryMovements || [],
          movPage.items,
          (m) => m.id
        ).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
      }));
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'No se pudieron cargar movimientos anteriores.'
      );
    } finally {
      setLoadingMoreMovements(false);
    }
  }, [firebaseUser, loadingMoreMovements, setState]);

  useEffect(() => {
    movementsLoadedOnceRef.current = false;
    inventoryLoadedOnceRef.current = false;
    movementsCursorRef.current = null;
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseUser) return;
    if (Object.keys(state.inventory || {}).length === 0 && !inventoryLoadedOnceRef.current) {
      inventoryLoadedOnceRef.current = true;
      void fsFetchAllInventorySnapshot(firebaseUser)
        .then((invSnap) => {
          setState((prev) => ({
            ...prev,
            inventory: invSnap.complete
              ? invSnap.inventory
              : { ...prev.inventory, ...invSnap.inventory },
          }));
        })
        .catch(() => {
          inventoryLoadedOnceRef.current = false;
        });
    }
    if (activeSubTab === 'historial' && !movementsLoadedOnceRef.current) {
      movementsLoadedOnceRef.current = true;
      setCloudSyncing(true);
      void fsFetchInventoryMovementsPage(firebaseUser, { pageSize: 100 })
        .then((movPage) => {
          movementsCursorRef.current = movPage.nextCursor;
          setHasMoreMovements(movPage.hasMore);
          setState((prev) => ({
            ...prev,
            inventoryMovements: mergeRecordsUpsert(
              prev.inventoryMovements || [],
              movPage.items,
              (m) => m.id
            ).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
          }));
        })
        .catch((err) => {
          movementsLoadedOnceRef.current = false;
          setCloudError(
            err instanceof Error
              ? err.message
              : 'No se pudo actualizar movimientos desde Firestore.'
          );
        })
        .finally(() => {
          setCloudSyncing(false);
        });
    }
  }, [firebaseUser, activeSubTab, state.inventory, setState]);

  const openEditMetaModal = (item: InventoryItem) => {
    setEditMetaItem(item);
    setEditDesc(item.descripcion);
    setEditCategory(item.categoria);
    setEditUnit(item.unidad);
    setEditCost(String(item.costo));
    setEditMinStock(String(item.minStock));
    setEditMaxStock(String(item.maxStock ?? 0));
  };

  const openActionModal = (item: InventoryItem, type: 'entrada' | 'ajuste' | 'merma' | 'minStock') => {
    setModalQty(type === 'minStock' ? String(item.minStock ?? 0) : type === 'ajuste' ? String(item.stock ?? 0) : '');
    setModalMaxStock(type === 'minStock' ? String(item.maxStock ?? 0) : '');
    setModalCost(item.costo > 0 ? String(item.costo) : '');
    setModalReason('');
    setModalAction({ item, type });
  };

  useDialogA11y(Boolean(modalAction), () => setModalAction(null));
  useDialogA11y(confirmDeleteClave !== null, () => setConfirmDeleteClave(null));
  useDialogA11y(Boolean(editMetaItem), () => setEditMetaItem(null));
  useDialogA11y(isGuideOpen, () => setIsGuideOpen(false));

  const inventoryList = useMemo(() => Object.values(state.inventory || {}), [state.inventory]);
  const catalogProducts = useMemo(() => state.products || [], [state.products]);

  const stockSummary = useMemo(
    () => computeRestaurantStockSummary(inventoryList, catalogProducts),
    [inventoryList, catalogProducts]
  );

  const productCategories = useMemo(() => {
    const set = new Set(catalogProducts.map((p) => p.category).filter(Boolean));
    return ['TODOS', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'es'))];
  }, [catalogProducts]);

  const filteredCatalogProducts = useMemo(
    () =>
      filterCatalogProductsStock(catalogProducts, {
        search: productSearch,
        station: productStationFilter,
        category: productCatFilter,
        mode: productModeFilter,
      }),
    [catalogProducts, productSearch, productStationFilter, productCatFilter, productModeFilter]
  );

  const soldOutCatalogProducts = useMemo(
    () => catalogProducts.filter((p) => Boolean(p.soldOut)),
    [catalogProducts]
  );

  const categories = useMemo(() => {
    const set = new Set(inventoryList.map((i) => i.categoria).filter(Boolean));
    return ['TODOS', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'es'))];
  }, [inventoryList]);

  const lowStockItems = useMemo(() => {
    return inventoryList.filter((i) => i.minStock > 0 && i.stock <= i.minStock);
  }, [inventoryList]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inventoryList.filter((item) => {
      const matchCat = categoryFilter === 'TODOS' || item.categoria === categoryFilter;
      const matchLow = !onlyLowStock || (item.minStock > 0 && item.stock <= item.minStock);
      const matchQ =
        !q ||
        item.descripcion.toLowerCase().includes(q) ||
        String(item.clave).includes(q) ||
        item.categoria.toLowerCase().includes(q) ||
        item.unidad.toLowerCase().includes(q);
      return matchCat && matchLow && matchQ;
    });
  }, [inventoryList, searchQuery, categoryFilter, onlyLowStock]);

  const handleUpdateProductStockFlags = async (
    prod: SoftProduct,
    patch: Partial<Pick<SoftProduct, 'soldOut' | 'saleEnabled'>>
  ) => {
    if (!canEditInventoryMeta) {
      notify('Solo un Administrador puede cambiar la disponibilidad de productos en el catálogo.');
      return;
    }
    setUpdatingProductKey(prod.key);
    const updatedProd: SoftProduct = {
      ...prod,
      ...patch,
    };
    const statusParts: string[] = [];
    if (patch.soldOut !== undefined) {
      statusParts.push(patch.soldOut ? 'AGOTADO' : 'DISPONIBLE');
    }
    if (patch.saleEnabled !== undefined) {
      statusParts.push(patch.saleEnabled ? 'HABILITADO' : 'OCULTO');
    }
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: new Date().toISOString(),
      user: state.activeUser.name,
      action: 'Stock de Producto Actualizado',
      detail: `${prod.name} (${prod.key}): ${statusParts.join(' · ')}`,
    };

    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.key === prod.key ? updatedProd : p)),
      audit: [...prev.audit, auditEntry],
    }));

    if (firebaseUser) {
      try {
        await fsSaveProduct(
          updatedProd,
          firebaseUser,
          auditEntry,
          authorizedEmails,
          workspaceOwnerUid || firebaseUser.uid
        );
        notify(`"${prod.name}" actualizado (${statusParts.join(' · ')}).`);
      } catch (err) {
        notify(`Error guardando disponibilidad en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
      } finally {
        setUpdatingProductKey(null);
      }
    } else {
      setUpdatingProductKey(null);
      notify(`"${prod.name}" actualizado (${statusParts.join(' · ')}).`);
    }
  };

  const handleRegisterItem = (e: React.FormEvent) => {
    e.preventDefault();
    const claveNum = Number(newClave);
    const costNum = Number(newCost);
    const stockNum = Number(newStock);
    const minStockNum = Number(newMinStock);
    const maxStockNum = Number(newMaxStock);

    if (!newDesc.trim()) {
      notify('Ingresa la descripción del insumo o producto.');
      return;
    }
    if (!Number.isFinite(claveNum) || claveNum <= 0) {
      notify('Ingresa una clave numérica válida.');
      return;
    }
    if (state.inventory[claveNum]) {
      notify(`La clave ${claveNum} ya existe en el inventario.`);
      return;
    }

    if (firebaseUser && !isFirebaseAdmin) {
      notify('Solo un Administrador puede registrar nuevos insumos en Firestore.');
      return;
    }

    const safeMin = Number.isFinite(minStockNum) && minStockNum >= 0 ? minStockNum : 0;
    const safeMax = Number.isFinite(maxStockNum) && maxStockNum >= 0 ? maxStockNum : 0;
    if (safeMax > 0 && safeMax < safeMin) {
      notify('El stock máximo debe ser mayor o igual al stock mínimo.');
      return;
    }

    const newItem: InventoryItem = {
      clave: claveNum,
      descripcion: newDesc.trim(),
      categoria: newCategory.trim(),
      unidad: newUnit.trim(),
      costo: Number.isFinite(costNum) && costNum >= 0 ? costNum : 0,
      stock: Number.isFinite(stockNum) && stockNum >= 0 ? stockNum : 0,
      minStock: safeMin,
      ...(safeMax > 0 ? { maxStock: safeMax } : {}),
    };

    const now = new Date().toISOString();
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: now,
      user: state.activeUser.name,
      action: 'Insumo registrado',
      detail: `Nuevo insumo: ${newItem.descripcion} (Clave ${newItem.clave}) · Stock inicial: ${newItem.stock} ${newItem.unidad}`,
    };

    setState((prev) => ({
      ...prev,
      inventory: {
        ...prev.inventory,
        [newItem.clave]: newItem,
      },
      audit: [...prev.audit, auditEntry],
    }));

    if (firebaseUser) {
      void fsCreateInventoryItem(newItem, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
        notify(`Error guardando insumo en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
      });
    }

    notify(`Insumo "${newItem.descripcion}" registrado con éxito.`);
    setNewDesc('');
    setNewClave(String(Math.floor(10000 + Math.random() * 90000)));
    setActiveSubTab('insumos');
  };

  const commitInventoryMovement = (
    payload: {
      item: InventoryItem;
      type: 'entrada' | 'ajuste' | 'merma';
      qtyVal: number;
      costVal: number;
      reasonText: string;
    },
    authorizingAdminName?: string
  ) => {
    const { item, type, qtyVal, costVal, reasonText } = payload;
    const now = new Date().toISOString();

    let nextStock = item.stock;
    if (type === 'entrada') {
      nextStock += qtyVal;
    } else if (type === 'merma') {
      nextStock = Math.max(0, item.stock - qtyVal);
    } else {
      nextStock = qtyVal; // Ajuste directo
    }

    const updatedItem: InventoryItem = {
      ...item,
      stock: Math.max(0, nextStock),
      costo: costVal > 0 ? costVal : item.costo,
    };

    const defaultReason =
      type === 'entrada'
        ? 'Compra / Recepción'
        : type === 'merma'
        ? 'Merma / Desperdicio'
        : 'Ajuste de inventario físico';

    const baseReason = reasonText.trim() || defaultReason;
    const finalReason = authorizingAdminName
      ? `${baseReason} (Autorizado por Admin: ${authorizingAdminName})`
      : baseReason;

    const mov: InventoryMovement = {
      id: uid(),
      at: now,
      clave: item.clave,
      descripcion: item.descripcion,
      type,
      qty: qtyVal,
      costUnit: costVal > 0 ? costVal : item.costo,
      reason: finalReason,
      user: state.activeUser.name,
    };

    const actionVerb =
      type === 'entrada'
        ? `+${qtyVal}`
        : type === 'merma'
        ? `-${qtyVal} (Merma)`
        : `ajustado a ${qtyVal}`;

    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: now,
      user: state.activeUser.name,
      action: `Inventario: ${type.toUpperCase()}`,
      detail: `${item.descripcion} (${item.unidad}) · ${actionVerb} · Stock final: ${updatedItem.stock}${
        authorizingAdminName ? ` · Autorizó: ${authorizingAdminName}` : ''
      }`,
      reason: finalReason,
    };

    setState((prev) => ({
      ...prev,
      inventory: { ...prev.inventory, [item.clave]: updatedItem },
      inventoryMovements: [...(prev.inventoryMovements || []), mov],
      audit: [...prev.audit, auditEntry],
    }));

    if (firebaseUser) {
      const costChanged = isFirebaseAdmin && costVal > 0 && costVal !== item.costo;
      void fsSaveInventoryMovement(updatedItem, mov, firebaseUser, authorizedEmails, auditEntry, {
        updateCost: costChanged,
      })
        .then((committedStock) => {
          setState((prev) => {
            const current = prev.inventory[item.clave];
            if (!current || current.stock === committedStock) return prev;
            return {
              ...prev,
              inventory: { ...prev.inventory, [item.clave]: { ...current, stock: committedStock } },
            };
          });
        })
        .catch((err) => {
          notify(`Error guardando movimiento en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
        });
    }

    setModalAction(null);
    setModalQty('');
    setModalCost('');
    setModalReason('');
    notify(`Inventario actualizado: ${item.descripcion} (${updatedItem.stock} ${item.unidad}).`);
  };

  const handleExecuteModalAction = () => {
    if (!modalAction) return;
    const { item, type } = modalAction;
    const qtyVal = Number(modalQty);
    const costVal = Number(modalCost);
    const now = new Date().toISOString();

    if (type === 'minStock') {
      const maxVal = Number(modalMaxStock || 0);
      if (!Number.isFinite(qtyVal) || qtyVal < 0) {
        notify('Ingresa un umbral de stock mínimo válido.');
        return;
      }
      if (!Number.isFinite(maxVal) || maxVal < 0) {
        notify('Ingresa un stock máximo válido (0 para sin límite).');
        return;
      }
      if (maxVal > 0 && maxVal < qtyVal) {
        notify('El stock máximo debe ser mayor o igual al stock mínimo.');
        return;
      }
      const updatedItem: InventoryItem = {
        ...item,
        minStock: qtyVal,
        ...(maxVal > 0 ? { maxStock: maxVal } : { maxStock: 0 }),
      };
      const auditEntry: AuditLogEntry = {
        id: uid(),
        at: now,
        user: state.activeUser.name,
        action: 'Umbrales Mín/Máx actualizados',
        detail: `${item.descripcion}: Mín ${qtyVal} / Máx ${maxVal > 0 ? maxVal : 'Sin tope'} ${item.unidad}`,
      };

      setState((prev) => ({
        ...prev,
        inventory: { ...prev.inventory, [item.clave]: updatedItem },
        audit: [...prev.audit, auditEntry],
      }));

      if (firebaseUser) {
        void fsSaveInventoryMovement(updatedItem, null, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
          notify(`Error actualizando umbrales en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
        });
      }

      setModalAction(null);
      setModalQty('');
      setModalMaxStock('');
      notify(`Umbrales de ${item.descripcion} actualizados (Mín ${qtyVal}${maxVal > 0 ? ` / Máx ${maxVal}` : ''} ${item.unidad}).`);
      return;
    }

    if (!Number.isFinite(qtyVal) || (type === 'ajuste' ? qtyVal < 0 : qtyVal <= 0)) {
      notify(type === 'ajuste' ? 'Ingresa un conteo válido (0 o mayor).' : 'Ingresa una cantidad mayor a 0.');
      return;
    }

    if ((type === 'merma' || type === 'ajuste') && state.activeUser.role !== 'admin') {
      setPendingMermaAuth({
        item,
        type,
        qtyVal,
        costVal: Number.isFinite(costVal) ? costVal : 0,
        reasonText: modalReason.trim(),
      });
      return;
    }

    commitInventoryMovement(
      {
        item,
        type,
        qtyVal,
        costVal: Number.isFinite(costVal) ? costVal : 0,
        reasonText: modalReason.trim(),
      },
      type === 'merma' || type === 'ajuste' ? state.activeUser.name : undefined
    );
  };

  const handleDeleteItem = (clave: number) => {
    const item = state.inventory[clave];
    if (!item) return;
    if (firebaseUser && !isFirebaseAdmin) {
      notify('Solo un Administrador puede eliminar insumos.');
      setConfirmDeleteClave(null);
      return;
    }

    const now = new Date().toISOString();
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: now,
      user: state.activeUser.name,
      action: 'Insumo eliminado',
      detail: `Insumo eliminado: ${item.descripcion} (Clave ${item.clave})`,
    };

    setState((prev) => {
      const copy = { ...prev.inventory };
      delete copy[clave];
      return {
        ...prev,
        inventory: copy,
        audit: [...prev.audit, auditEntry],
      };
    });

    if (firebaseUser) {
      void fsDeleteInventoryItem(clave, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
        notify(`Error eliminando insumo en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
      });
    }

    setConfirmDeleteClave(null);
    notify(`Insumo "${item.descripcion}" eliminado del inventario.`);
  };

  const handleSaveEditMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editMetaItem) return;
    if (!canEditInventoryMeta) {
      notify('Solo un Administrador puede editar la ficha del insumo.');
      return;
    }
    const cleanDesc = editDesc.trim();
    if (!cleanDesc) {
      notify('La descripción del insumo es obligatoria.');
      return;
    }
    const cleanCategory = editCategory.trim() || editMetaItem.categoria;
    const cleanUnit = editUnit.trim() || editMetaItem.unidad;
    const costNum = Number(editCost);
    const minNum = Number(editMinStock);
    const maxNum = Number(editMaxStock || 0);
    if (!Number.isFinite(costNum) || costNum < 0) {
      notify('Ingresa un costo válido ($0.00 o mayor).');
      return;
    }
    if (!Number.isFinite(minNum) || minNum < 0) {
      notify('Ingresa un stock mínimo válido.');
      return;
    }
    if (!Number.isFinite(maxNum) || maxNum < 0) {
      notify('Ingresa un stock máximo válido.');
      return;
    }
    if (maxNum > 0 && maxNum < minNum) {
      notify('El stock máximo debe ser mayor o igual al stock mínimo.');
      return;
    }

    const updatedItem: InventoryItem = {
      ...editMetaItem,
      descripcion: cleanDesc,
      categoria: cleanCategory,
      unidad: cleanUnit,
      costo: costNum,
      minStock: minNum,
      maxStock: maxNum,
    };
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: new Date().toISOString(),
      user: state.activeUser.name,
      action: 'Insumo editado',
      detail: `Clave ${updatedItem.clave}: ${cleanDesc} (${cleanCategory} · ${cleanUnit}) · Costo $${costNum.toFixed(2)} · Mín ${minNum} · Máx ${maxNum}`,
    };

    setState((prev) => ({
      ...prev,
      inventory: { ...prev.inventory, [updatedItem.clave]: updatedItem },
      audit: [...prev.audit, auditEntry],
    }));

    if (firebaseUser) {
      void fsUpdateInventoryItemMetadata(updatedItem, firebaseUser, authorizedEmails, auditEntry).catch((err) => {
        notify(`Error actualizando insumo en Firestore: ${err instanceof Error ? err.message : 'Sin permisos'}`);
      });
    }

    setEditMetaItem(null);
    notify(`Insumo "${cleanDesc}" actualizado.`);
  };

  const handleExportCsv = () => {
    const headers = ['Clave', 'Descripcion', 'Categoria', 'Unidad', 'Costo_Unitario', 'Stock_Actual', 'Stock_Minimo', 'Stock_Maximo'];
    const rows = inventoryList.map((i) => [
      i.clave,
      i.descripcion,
      i.categoria,
      i.unidad,
      i.costo.toFixed(2),
      i.stock,
      i.minStock,
      i.maxStock ?? 0,
    ]);
    downloadCsvFile(`inventario_barbachu_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    notify('Inventario exportado en CSV.');
  };

  const handleDownloadThresholdsGuideCsv = () => {
    const { headers, rows } = buildStockGuideCsvData();
    downloadCsvFile(`guia_stock_min_max_barbachu.csv`, headers, rows);
    notify('Plantilla guía de Stock Mínimo y Máximo descargada en CSV.');
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Top Header Card */}
      <div className="p-5 ios-glass-card space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-9 h-9 rounded-2xl bg-[#c8a84b]/15 text-[#c8a84b] flex items-center justify-center font-bold">
                <Package className="w-5 h-5" />
              </span>
              <h2 className="font-serif font-bold text-2xl text-white tracking-[-0.02em] text-balance">
                Control de Stock: Insumos y Productos
              </h2>
            </div>
            <p className="text-xs text-[rgba(240,230,211,0.72)] mt-1">
              Seguimiento de ingredientes con umbrales mínimo/máximo, alertas de reposición y disponibilidad de platillos y bebidas en cocina, barra y carta.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {firebaseUser && (
              <button
                type="button"
                onClick={() => void refreshInventoryFromCloud()}
                disabled={cloudSyncing}
                className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-[#e8d090] border border-white/15 text-xs font-semibold flex items-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-60"
              >
                {cloudSyncing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{cloudSyncing ? 'Sincronizando...' : 'Actualizar nube'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsGuideOpen(true)}
              className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-white border border-white/15 text-xs font-semibold flex items-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98]"
            >
              <BookOpen className="w-4 h-4 text-[#c8a84b]" /> Guía Mín / Máx
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-[#e8d090] border border-white/15 text-xs font-semibold flex items-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98]"
            >
              <Download className="w-4 h-4" /> Exportar CSV
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('nuevo')}
              className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold flex items-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98] shadow-lg"
            >
              <Plus className="w-4 h-4" /> Nuevo Insumo
            </button>
          </div>
        </div>

        {(cloudSyncing || cloudError) && (
          <div
            className={`px-3.5 py-2.5 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
              cloudError
                ? 'bg-[#e05252]/10 border-[#e05252]/40 text-[#f0e6d3]'
                : 'bg-[#c8a84b]/10 border-[#c8a84b]/30 text-[#e8d090]'
            }`}
          >
            <div className="flex items-center gap-2">
              {cloudSyncing && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              <span>
                {cloudError
                  ? `Error al refrescar inventario: ${cloudError}`
                  : 'Actualizando catálogo de insumos y movimientos desde Firestore...'}
              </span>
            </div>
            {cloudError && (
              <button
                type="button"
                onClick={() => void refreshInventoryFromCloud()}
                className="px-3 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold"
              >
                Reintentar
              </button>
            )}
          </div>
        )}

        {/* Stats Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/60 border border-white/10">
            <div className="text-xs text-[rgba(240,230,211,0.68)] font-semibold">Insumos Registrados</div>
            <div className="text-lg font-bold font-mono text-white mt-1 tabular-nums">{stockSummary.totalIngredients}</div>
            <div className="text-[11px] text-[rgba(240,230,211,0.62)] tabular-nums mt-0.5">
              {stockSummary.outOfStockIngredients > 0
                ? `${stockSummary.outOfStockIngredients} en existencia 0`
                : 'Todos con existencia'}
            </div>
          </div>
          <div className={`p-3.5 rounded-2xl border ${stockSummary.lowStockIngredients > 0 ? 'bg-[#e05252]/15 border-[#e05252]/40' : 'bg-[#0a0a0b]/60 border-white/10'}`}>
            <div className="text-xs text-[rgba(240,230,211,0.68)] font-semibold flex items-center gap-1.5">
              {stockSummary.lowStockIngredients > 0 && (
                <AlertTriangle className="w-3.5 h-3.5 text-[#e05252] shrink-0" aria-hidden="true" />
              )}
              <span>Alertas Stock Bajo</span>
            </div>
            <div className={`text-lg font-bold font-mono mt-1 tabular-nums ${stockSummary.lowStockIngredients > 0 ? 'text-[#e05252]' : 'text-[#25d366]'}`}>
              {stockSummary.lowStockIngredients}
            </div>
            <div className="text-[11px] text-[rgba(240,230,211,0.62)] mt-0.5">
              {stockSummary.lowStockIngredients > 0 ? 'Requieren compra / reposición' : 'Niveles sobre mínimo'}
            </div>
          </div>
          <div className={`p-3.5 rounded-2xl border ${stockSummary.soldOutProducts > 0 ? 'bg-[#e5a43b]/12 border-[#e5a43b]/40' : 'bg-[#0a0a0b]/60 border-white/10'}`}>
            <div className="text-xs text-[rgba(240,230,211,0.68)] font-semibold">Productos Agotados (Carta)</div>
            <div className={`text-lg font-bold font-mono mt-1 tabular-nums ${stockSummary.soldOutProducts > 0 ? 'text-[#e8d090]' : 'text-[#25d366]'}`}>
              {stockSummary.soldOutProducts} <span className="text-xs font-normal text-[rgba(240,230,211,0.6)]">/ {stockSummary.totalProducts}</span>
            </div>
            <div className="text-[11px] text-[rgba(240,230,211,0.62)] tabular-nums mt-0.5">
              Cocina {stockSummary.cocinaSoldOut} · Barra {stockSummary.barraSoldOut}
            </div>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/60 border border-white/10">
            <div className="text-xs text-[rgba(240,230,211,0.68)] font-semibold">Valor en Insumos</div>
            <div className="text-lg font-bold font-mono text-[#e8d090] mt-1 tabular-nums">
              {formatMoney(stockSummary.totalInventoryValueCents)}
            </div>
            <div className="text-[11px] text-[rgba(240,230,211,0.62)] tabular-nums mt-0.5">
              {(state.inventoryMovements || []).length} movimientos registrados
            </div>
          </div>
        </div>

        {/* Segmented Sub-Tabs */}
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 overflow-x-auto">
          {(
            [
              { id: 'insumos', label: `Insumos (${stockSummary.totalIngredients})` },
              { id: 'productos', label: `Productos de Carta (${stockSummary.totalProducts})` },
              { id: 'recetas', label: `Recetas (${(state.recipes || []).length})` },
              { id: 'compras', label: `Compras (${(state.purchaseOrders || []).length})` },
              { id: 'alertas', label: `Alertas (${stockSummary.lowStockIngredients + stockSummary.soldOutProducts})` },
              { id: 'nuevo', label: 'Registrar Insumo' },
              { id: 'historial', label: 'Historial' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition-colors duration-150 whitespace-nowrap shrink-0 flex items-center gap-2 ${
                activeSubTab === tab.id
                  ? 'bg-[#c8a84b] text-[#0a0a0b] shadow-md'
                  : 'text-[rgba(240,230,211,0.72)] hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* SUBTAB 1 & 2: INSUMOS CATALOG / ALERTS */}
      {(activeSubTab === 'insumos' || activeSubTab === 'alertas') && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="p-4 ios-glass-card flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative w-full md:w-80">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Buscar insumos por descripción, clave o unidad"
                placeholder="Buscar por descripción, clave o unidad..."
                className="w-full min-h-[44px] pl-10 pr-9 py-2 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 text-xs text-white placeholder-[rgba(240,230,211,0.52)] focus:outline-none focus:border-[#c8a84b]"
              />
              <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-[rgba(240,230,211,0.68)]" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda de insumos"
                  className="absolute right-2 top-2 w-7 h-7 rounded-xl flex items-center justify-center text-[rgba(240,230,211,0.68)] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 overflow-x-auto">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-colors duration-150 whitespace-nowrap ${
                      categoryFilter === cat ? 'bg-white/15 text-white' : 'text-[rgba(240,230,211,0.68)] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setOnlyLowStock(!onlyLowStock)}
                className={`min-h-[42px] px-4 py-2 rounded-2xl text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                  onlyLowStock || activeSubTab === 'alertas'
                    ? 'bg-[#e05252] text-white border-[#e05252]'
                    : 'bg-white/[0.05] text-[rgba(240,230,211,0.72)] border-white/10 hover:text-white'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" /> Solo Stock Bajo ({lowStockItems.length})
              </button>
            </div>
          </div>

          {/* Table / Cards Grid */}
          <div className="p-4 ios-glass-card overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/15 text-[rgba(240,230,211,0.68)] uppercase tracking-wider text-xs">
                  <th className="pb-3 pl-2">Clave</th>
                  <th className="pb-3">Descripción</th>
                  <th className="pb-3">Categoría</th>
                  <th className="pb-3">Costo Unitario</th>
                  <th className="pb-3">Existencia</th>
                  <th className="pb-3">Umbrales (Mín / Máx)</th>
                  <th className="pb-3 pr-2 text-right">Acciones Rápidas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {(activeSubTab === 'alertas' ? lowStockItems : filteredItems).map((item) => {
                  const isLow = item.minStock > 0 && item.stock <= item.minStock;
                  const level = classifyIngredientLevel(item);
                  const fillPct = Math.round(computeInventoryFillRatio(item) * 100);
                  const reorderQty = isLow ? computeSuggestedReorderQty(item) : 0;
                  return (
                    <tr key={item.clave} className={`hover:bg-white/[0.03] transition-colors ${isLow ? 'bg-[#e05252]/10' : ''}`}>
                      <td className="py-3.5 pl-2 font-mono tabular-nums text-[rgba(240,230,211,0.72)]">{item.clave}</td>
                      <td className="py-3.5 font-bold text-white">
                        <div className="flex items-center gap-2">
                          {isLow && (
                            <AlertTriangle
                              className="w-4 h-4 text-[#e05252] shrink-0"
                              aria-label="Stock en nivel crítico"
                            />
                          )}
                          <span>{item.descripcion}</span>
                        </div>
                      </td>
                      <td className="py-3.5 text-[rgba(240,230,211,0.72)]">{item.categoria}</td>
                      <td className="py-3.5 font-mono tabular-nums text-[#e8d090]">${item.costo.toFixed(2)}</td>
                      <td className="py-3.5 font-mono tabular-nums font-bold">
                        <div className="space-y-1.5 min-w-[110px]">
                          <span className={`inline-block px-2.5 py-1 rounded-xl ${isLow || level === 'critical' ? 'bg-[#e05252]/20 text-[#e05252] border border-[#e05252]/40' : 'bg-[#25d366]/15 text-[#25d366]'}`}>
                            {item.stock} {item.unidad}
                          </span>
                          <div className="h-1.5 w-24 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                level === 'critical'
                                  ? 'bg-[#e05252]'
                                  : level === 'low'
                                  ? 'bg-[#e5a43b]'
                                  : level === 'healthy'
                                  ? 'bg-[#25d366]'
                                  : 'bg-[#9da5b4]'
                              }`}
                              style={{ width: `${Math.max(4, fillPct)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 font-mono tabular-nums text-[rgba(240,230,211,0.72)]">
                        <div>
                          Mín {item.minStock} · Máx {item.maxStock && item.maxStock > 0 ? item.maxStock : '—'} {item.unidad}
                        </div>
                        {reorderQty > 0 && (
                          <div className="text-[11px] text-[#e8d090] font-semibold">
                            Reponer +{reorderQty} {item.unidad}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pr-2 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openActionModal(item, 'minStock')}
                          className="min-h-[38px] px-2.5 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#e8d090] border border-white/15 font-semibold inline-flex items-center gap-1 transition-colors"
                          title="Establecer umbrales mínimo y máximo"
                        >
                          <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Mín/Máx</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal(item, 'entrada')}
                          className="min-h-[38px] px-2.5 py-1 rounded-xl bg-[#173c34] hover:bg-[#28584c] text-[#25d366] border border-[#25d366]/40 font-bold transition-colors"
                          title="Registrar compra / entrada"
                        >
                          + Compra
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal(item, 'merma')}
                          className="min-h-[38px] px-2.5 py-1 rounded-xl bg-[#e05252]/15 hover:bg-[#e05252]/25 text-[#e05252] border border-[#e05252]/40 font-bold transition-colors"
                          title="Registrar merma o salida por desperdicio (requiere autorización de Admin)"
                        >
                          − Merma
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal(item, 'ajuste')}
                          className="min-h-[38px] px-2.5 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-white border border-white/15 font-semibold transition-colors"
                          title="Ajustar conteo físico (requiere autorización de Admin)"
                        >
                          Ajustar
                        </button>
                        {canEditInventoryMeta && (
                          <button
                            type="button"
                            onClick={() => openEditMetaModal(item)}
                            aria-label={`Editar ${item.descripcion}`}
                            className="min-h-[38px] min-w-[38px] px-2 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#e8d090] border border-white/15 inline-flex items-center justify-center transition-colors"
                            title="Editar ficha de insumo"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isFirebaseAdmin && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteClave(item.clave)}
                            aria-label={`Eliminar ${item.descripcion}`}
                            className="min-h-[38px] min-w-[38px] px-2 py-1 rounded-xl bg-[#e05252]/15 hover:bg-[#e05252]/25 text-[#e05252] border border-[#e05252]/30 inline-flex items-center justify-center transition-colors"
                            title="Eliminar insumo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {(activeSubTab === 'alertas' ? lowStockItems : filteredItems).length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[rgba(240,230,211,0.65)]">
                      {activeSubTab === 'alertas'
                        ? 'Sin insumos en nivel bajo o crítico.'
                        : 'No hay insumos que coincidan con los filtros.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {activeSubTab === 'alertas' && (
            <div className="p-4 ios-glass-card space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-serif font-bold text-base text-white">
                    Productos de Carta Agotados ({soldOutCatalogProducts.length})
                  </h3>
                  <p className="text-xs text-[rgba(240,230,211,0.68)]">
                    Platillos y bebidas marcados como agotados en POS y menú digital.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('productos')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-semibold text-[#e8d090]"
                >
                  Ver todos los productos
                </button>
              </div>
              {soldOutCatalogProducts.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#25d366]">
                  Todos los productos activos de cocina y barra están disponibles.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {soldOutCatalogProducts.map((prod) => (
                    <div
                      key={prod.key}
                      className="p-3 rounded-2xl bg-[#e05252]/10 border border-[#e05252]/35 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="text-xl shrink-0">{prod.emoji || '🍽️'}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{prod.name}</div>
                          <div className="text-[11px] text-[rgba(240,230,211,0.68)]">
                            {prod.category} · {(prod.station || 'cocina').toUpperCase()}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!canEditInventoryMeta || updatingProductKey === prod.key}
                        onClick={() => void handleUpdateProductStockFlags(prod, { soldOut: false })}
                        className="min-h-[36px] px-3 py-1 rounded-xl bg-[#25d366] hover:bg-[#20b858] text-black text-xs font-bold shrink-0 disabled:opacity-50"
                      >
                        Reactivar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2B: PRODUCTOS DE CARTA (ALIMENTOS Y BEBIDAS) */}
      {activeSubTab === 'productos' && (
        <div className="space-y-4">
          <div className="p-4 ios-glass-card space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative w-full lg:w-80">
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  aria-label="Buscar producto de carta por nombre, categoría o clave"
                  placeholder="Buscar platillo o bebida..."
                  className="w-full min-h-[44px] pl-10 pr-9 py-2 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 text-xs text-white placeholder-[rgba(240,230,211,0.52)] focus:outline-none focus:border-[#c8a84b]"
                />
                <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-[rgba(240,230,211,0.68)]" />
                {productSearch && (
                  <button
                    type="button"
                    onClick={() => setProductSearch('')}
                    aria-label="Limpiar búsqueda de productos"
                    className="absolute right-2 top-2 w-7 h-7 rounded-xl flex items-center justify-center text-[rgba(240,230,211,0.68)] hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10">
                  {(
                    [
                      { id: 'todas', label: 'Todas' },
                      { id: 'cocina', label: 'Cocina' },
                      { id: 'barra', label: 'Barra' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setProductStationFilter(st.id)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                        productStationFilter === st.id
                          ? 'bg-[#c8a84b] text-[#0a0a0b]'
                          : 'text-[rgba(240,230,211,0.72)] hover:text-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#0a0a0b]/70 border border-white/10">
                  {(
                    [
                      { id: 'all', label: `Todos (${stockSummary.totalProducts})` },
                      { id: 'available', label: `Disponibles (${stockSummary.availableProducts})` },
                      { id: 'soldOut', label: `Agotados (${stockSummary.soldOutProducts})` },
                      { id: 'disabled', label: `Ocultos (${stockSummary.disabledProducts})` },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setProductModeFilter(mode.id)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap ${
                        productModeFilter === mode.id
                          ? mode.id === 'soldOut'
                            ? 'bg-[#e05252] text-white'
                            : 'bg-white/15 text-white'
                          : 'text-[rgba(240,230,211,0.72)] hover:text-white'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {productCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setProductCatFilter(cat)}
                  className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    productCatFilter === cat
                      ? 'bg-[#c8a84b]/20 border-[#c8a84b] text-[#e8d090]'
                      : 'bg-white/[0.04] border-white/10 text-[rgba(240,230,211,0.7)] hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 ios-glass-card">
            {!canEditInventoryMeta && (
              <div className="mb-3 px-3.5 py-2.5 rounded-2xl bg-[#c8a84b]/10 border border-[#c8a84b]/30 text-xs text-[#e8d090]">
                Modo lectura: solo el rol Administrador puede cambiar disponibilidad de productos del catálogo.
              </div>
            )}

            {filteredCatalogProducts.length === 0 ? (
              <div className="py-12 text-center text-xs text-[rgba(240,230,211,0.68)]">
                No se encontraron productos con los filtros seleccionados.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredCatalogProducts.map((prod) => {
                  const isSoldOut = Boolean(prod.soldOut);
                  const isEnabled = Boolean(prod.saleEnabled);
                  const isBusy = updatingProductKey === prod.key;
                  const station = prod.station === 'barra' ? 'barra' : 'cocina';

                  return (
                    <div
                      key={prod.key}
                      className={`p-3.5 rounded-2xl border flex flex-col justify-between gap-3 transition-colors ${
                        isSoldOut
                          ? 'bg-[#e05252]/10 border-[#e05252]/40'
                          : !isEnabled
                          ? 'bg-white/[0.03] border-white/10 opacity-75'
                          : 'bg-[#0a0a0b]/60 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="text-2xl select-none shrink-0">{prod.emoji || '🍽️'}</span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">{prod.name}</div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[rgba(240,230,211,0.68)] mt-0.5">
                              <span>{prod.category}</span>
                              <span>·</span>
                              <span className={`inline-flex items-center gap-1 font-semibold uppercase ${station === 'barra' ? 'text-[#60a5fa]' : 'text-[#e5a43b]'}`}>
                                {station === 'barra' ? <Wine className="w-3 h-3" /> : <Flame className="w-3 h-3" />}
                                {station}
                              </span>
                              <span>·</span>
                              <span className="font-mono text-[#e8d090] tabular-nums">
                                {formatMoney(prod.priceCents)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-bold uppercase shrink-0 ${
                            isSoldOut
                              ? 'bg-[#e05252] text-white'
                              : !isEnabled
                              ? 'bg-white/10 text-[#9da5b4]'
                              : 'bg-[#25d366]/18 text-[#25d366]'
                          }`}
                        >
                          {isSoldOut ? 'Agotado' : !isEnabled ? 'Oculto' : 'Disponible'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy || !canEditInventoryMeta}
                          onClick={() => void handleUpdateProductStockFlags(prod, { soldOut: !isSoldOut })}
                          className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${
                            isSoldOut
                              ? 'bg-[#25d366] hover:bg-[#20b858] text-black'
                              : 'bg-[#e05252]/18 hover:bg-[#e05252]/30 text-[#ff8a8a] border border-[#e05252]/40'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isSoldOut ? (
                            <>
                              <Check className="w-3.5 h-3.5" /> Disponible
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5" /> Marcar Agotado
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy || !canEditInventoryMeta}
                          onClick={() => void handleUpdateProductStockFlags(prod, { saleEnabled: !isEnabled })}
                          title={isEnabled ? 'Ocultar del comandero y carta' : 'Mostrar en comandero y carta'}
                          aria-label={isEnabled ? `Ocultar ${prod.name}` : `Mostrar ${prod.name}`}
                          className="min-h-[40px] min-w-[40px] px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/15 text-white inline-flex items-center justify-center gap-1 text-xs font-semibold disabled:opacity-50"
                        >
                          {isEnabled ? <Eye className="w-3.5 h-3.5 text-[#25d366]" /> : <EyeOff className="w-3.5 h-3.5 text-[#9da5b4]" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: REGISTRAR NUEVO INSUMO / PRODUCTO */}
      {activeSubTab === 'nuevo' && (
        <div className="max-w-2xl mx-auto p-6 ios-glass-card space-y-5 text-left">
          <div>
            <h3 className="font-serif font-bold text-xl text-white tracking-[-0.02em] text-balance">Registrar Nuevo Insumo o Producto</h3>
            <p className="text-xs text-[rgba(240,230,211,0.72)] mt-1">
              Añade un nuevo ingrediente, bebida o artículo al inventario del restaurante con su respectiva unidad, costo y umbral de alerta.
            </p>
          </div>

          <form onSubmit={handleRegisterItem} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="inv-new-clave" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Clave Numérica de Control *</label>
                <input
                  id="inv-new-clave"
                  type="number"
                  value={newClave}
                  onChange={(e) => setNewClave(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                  required
                />
              </div>
              <div>
                <label htmlFor="inv-new-desc" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Nombre / Descripción *</label>
                <input
                  id="inv-new-desc"
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Ej. Tequila Don Julio 750ml, Limón, Carne..."
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="inv-new-cat" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Categoría *</label>
                <input
                  id="inv-new-cat"
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Ej. Bebidas, Alimentos..."
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                  required
                />
              </div>
              <div>
                <label htmlFor="inv-new-unit" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Unidad de Medida *</label>
                <select
                  id="inv-new-unit"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                >
                  <option value="Pza">Pieza (Pza)</option>
                  <option value="Botella">Botella</option>
                  <option value="Kg">Kilogramo (Kg)</option>
                  <option value="Lt">Litro (Lt)</option>
                  <option value="Porción">Porción</option>
                  <option value="Paquete">Paquete</option>
                </select>
              </div>
              <div>
                <label htmlFor="inv-new-cost" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Costo Unitario ($ MXN)</label>
                <input
                  id="inv-new-cost"
                  type="number"
                  step="0.01"
                  value={newCost}
                  onChange={(e) => setNewCost(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="inv-new-stock" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Stock Inicial en Existencia</label>
                <input
                  id="inv-new-stock"
                  type="number"
                  min="0"
                  step="any"
                  value={newStock}
                  onChange={(e) => setNewStock(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
              <div>
                <label htmlFor="inv-new-minstock" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Stock Mínimo (Alerta)</label>
                <input
                  id="inv-new-minstock"
                  type="number"
                  min="0"
                  step="any"
                  value={newMinStock}
                  onChange={(e) => setNewMinStock(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
              <div>
                <label htmlFor="inv-new-maxstock" className="block text-[rgba(240,230,211,0.72)] mb-1.5 font-semibold">Stock Máximo (Par)</label>
                <input
                  id="inv-new-maxstock"
                  type="number"
                  min="0"
                  step="any"
                  value={newMaxStock}
                  onChange={(e) => setNewMaxStock(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[rgba(240,230,211,0.72)]">
              <span>Usa la guía de categoría para definir mínimo y máximo de compra.</span>
              <button
                type="button"
                onClick={() => {
                  const s = suggestStockThresholds(newCategory);
                  setNewMinStock(String(s.minStock));
                  setNewMaxStock(String(s.maxStock));
                  notify(`Sugerencia aplicada para ${s.guideline.categoryName}: Mín ${s.minStock} / Máx ${s.maxStock}.`);
                }}
                className="min-h-[34px] px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#e8d090] font-semibold inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> Sugerir Mín / Máx
              </button>
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setActiveSubTab('insumos')}
                className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-white font-semibold transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold shadow-lg transition-[background-color,transform] duration-150 active:scale-[0.98]"
              >
                Registrar Insumo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB RECETAS Y COSTOS */}
      {activeSubTab === 'recetas' && (
        <RecipeCostManagerPanel state={state} setState={setState} notify={notify} />
      )}

      {/* SUBTAB PROVEEDORES Y COMPRAS */}
      {activeSubTab === 'compras' && (
        <SuppliersPurchasesPanel
          state={state}
          setState={setState}
          notify={notify}
          onPersistInventoryChange={(nextInventory, movements) => {
            if (!firebaseUser) return;
            for (const mov of movements) {
              const updatedItem = nextInventory[mov.clave];
              if (!updatedItem) continue;
              const auditEntry: AuditLogEntry = {
                id: `aud-po-${mov.id}`,
                at: mov.at,
                user: state.activeUser.name,
                action: 'Recepción orden de compra',
                detail: `${updatedItem.descripcion}: +${mov.qty} ${updatedItem.unidad} (${mov.reason})`,
              };
              void fsSaveInventoryMovement(updatedItem, mov, firebaseUser, authorizedEmails, auditEntry, {
                updateCost: true,
              }).catch(() => {
                // Non-blocking: local state and Cloud SQL already recorded the receipt
              });
            }
          }}
        />
      )}

      {/* SUBTAB 4: HISTORIAL DE MOVIMIENTOS */}
      {activeSubTab === 'historial' && (
        <div className="p-4 ios-glass-card space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-serif font-bold text-lg text-white text-balance">Historial de Movimientos de Inventario</h3>
              <p className="text-xs text-[rgba(240,230,211,0.72)]">Registro de entradas por compra, ajustes físicos y consumo operativo.</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/15 text-[rgba(240,230,211,0.68)] uppercase tracking-wider text-xs">
                  <th className="pb-3 pl-2">Fecha / Hora</th>
                  <th className="pb-3">Insumo</th>
                  <th className="pb-3">Tipo</th>
                  <th className="pb-3">Cantidad</th>
                  <th className="pb-3">Costo Unit.</th>
                  <th className="pb-3">Motivo / Proveedor</th>
                  <th className="pb-3 pr-2">Responsable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {(!state.inventoryMovements || state.inventoryMovements.length === 0) ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-[rgba(240,230,211,0.68)]">
                      No hay movimientos de inventario registrados aún.
                    </td>
                  </tr>
                ) : (
                  state.inventoryMovements.slice().reverse().map((mov) => (
                    <tr key={mov.id} className="hover:bg-white/[0.03]">
                      <td className="py-3 pl-2 font-mono tabular-nums text-[rgba(240,230,211,0.72)]">
                        {new Date(mov.at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                      </td>
                      <td className="py-3 font-bold text-white">{mov.descripcion}</td>
                      <td className="py-3">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-xs font-bold uppercase ${
                            mov.type === 'entrada'
                              ? 'bg-[#25d366]/20 text-[#25d366]'
                              : mov.type === 'merma'
                              ? 'bg-[#e05252]/20 text-[#e05252]'
                              : 'bg-[#e8d090]/20 text-[#e8d090]'
                          }`}
                        >
                          {mov.type}
                        </span>
                      </td>
                      <td className="py-3 font-mono font-bold text-white tabular-nums">
                        {mov.type === 'entrada' ? `+${mov.qty}` : mov.type === 'merma' ? `-${mov.qty}` : mov.qty}
                      </td>
                      <td className="py-3 font-mono tabular-nums text-[#e8d090]">${mov.costUnit.toFixed(2)}</td>
                      <td className="py-3 text-[rgba(240,230,211,0.75)]">{mov.reason}</td>
                      <td className="py-3 pr-2 text-[rgba(240,230,211,0.72)]">{mov.user}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {hasMoreMovements && firebaseUser && (
            <div className="pt-2 flex items-center justify-center">
              <button
                type="button"
                onClick={() => void handleLoadMoreMovements()}
                disabled={loadingMoreMovements}
                className="min-h-[40px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-semibold text-[#e8d090] flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                {loadingMoreMovements && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {loadingMoreMovements
                    ? 'Cargando movimientos anteriores...'
                    : 'Cargar movimientos anteriores'}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* MODAL: ACCIÓN EN INSUMO (ENTRADA / MERMA / AJUSTE / MÍNIMO) */}
      {modalAction &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-action-modal-title"
            onClick={() => setModalAction(null)}
          >
            <div
              className="ios-glass-modal max-w-sm w-full p-6 space-y-4 text-left max-h-[90dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 id="inv-action-modal-title" className="font-serif font-bold text-base text-white text-balance">
                  {modalAction.type === 'entrada'
                    ? 'Registrar Compra / Entrada'
                    : modalAction.type === 'merma'
                    ? 'Registrar Merma / Baja'
                    : modalAction.type === 'ajuste'
                    ? 'Ajustar Conteo Físico'
                    : 'Configurar Umbrales Mín / Máx'}
                </h3>
                <button
                  type="button"
                  onClick={() => setModalAction(null)}
                  aria-label="Cerrar modal de inventario"
                  className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <div className="text-sm font-bold text-[#e8d090]">{modalAction.item.descripcion}</div>
                <div className="text-xs text-[rgba(240,230,211,0.72)] tabular-nums">
                  Stock actual: <strong className="text-white">{modalAction.item.stock} {modalAction.item.unidad}</strong>
                </div>
              </div>

              {(modalAction.type === 'merma' || modalAction.type === 'ajuste') && state.activeUser.role !== 'admin' && (
                <div className="p-2.5 rounded-2xl bg-[#f2a93b]/15 border border-[#f2a93b]/40 text-[11px] text-[#f2a93b] flex items-center gap-2 font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Al guardar se solicitará el PIN de un Administrador para autorizar la baja.</span>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="inv-modal-qty" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                    {modalAction.type === 'entrada'
                      ? 'Cantidad a sumar (Compra)'
                      : modalAction.type === 'merma'
                      ? 'Cantidad a descontar (Merma)'
                      : modalAction.type === 'ajuste'
                      ? 'Nueva existencia física total'
                      : 'Stock Mínimo (dispara alerta de Stock Bajo)'}
                  </label>
                  <input
                    id="inv-modal-qty"
                    type="number"
                    autoFocus
                    min="0"
                    step="any"
                    value={modalQty}
                    onChange={(e) => setModalQty(e.target.value)}
                    placeholder="Cantidad..."
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                  />
                </div>

                {modalAction.type === 'minStock' && (
                  <div className="space-y-2">
                    <div>
                      <label htmlFor="inv-modal-maxstock" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                        Stock Máximo (Nivel Par / Tope de Compra)
                      </label>
                      <input
                        id="inv-modal-maxstock"
                        type="number"
                        min="0"
                        step="any"
                        value={modalMaxStock}
                        onChange={(e) => setModalMaxStock(e.target.value)}
                        placeholder="0 = Sin límite definido"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const s = suggestStockThresholds(modalAction.item.categoria);
                        setModalQty(String(s.minStock));
                        setModalMaxStock(String(s.maxStock));
                      }}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[#e8d090] font-semibold inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Sugerir valores para {modalAction.item.categoria}
                    </button>
                  </div>
                )}

                {modalAction.type !== 'minStock' && (
                  <>
                    <div>
                      <label htmlFor="inv-modal-cost" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Costo Unitario ($ MXN)</label>
                      <input
                        id="inv-modal-cost"
                        type="number"
                        min="0"
                        step="0.01"
                        value={modalCost}
                        onChange={(e) => setModalCost(e.target.value)}
                        placeholder={String(modalAction.item.costo || 0)}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                      />
                    </div>
                    <div>
                      <label htmlFor="inv-modal-reason" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Motivo / Factura / Proveedor</label>
                      <input
                        id="inv-modal-reason"
                        type="text"
                        value={modalReason}
                        onChange={(e) => setModalReason(e.target.value)}
                        placeholder={
                          modalAction.type === 'merma'
                            ? 'Ej. Producto caducado, derrame o merma de preparación...'
                            : 'Ej. Factura #492, Conteo semanal...'
                        }
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalAction(null)}
                  className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleExecuteModalAction}
                  className="min-h-[42px] px-5 py-2 rounded-2xl text-xs font-bold bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] transition-colors"
                >
                  {modalAction.type === 'merma' && state.activeUser.role !== 'admin'
                    ? 'Autorizar y Guardar'
                    : 'Guardar'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* CONFIRM DELETE MODAL */}
      {confirmDeleteClave !== null &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-delete-modal-title"
            onClick={() => setConfirmDeleteClave(null)}
          >
            <div className="ios-glass-modal max-w-sm w-full p-6 space-y-4 text-left" onClick={(e) => e.stopPropagation()}>
              <h3 id="inv-delete-modal-title" className="font-serif font-bold text-base text-[#e05252] text-balance">Eliminar Insumo</h3>
              <p className="text-xs text-[rgba(240,230,211,0.8)]">
                ¿Estás seguro de eliminar este insumo del sistema? Esta acción no se puede deshacer.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteClave(null)}
                  className="min-h-[40px] px-4 py-2 rounded-2xl bg-white/[0.06] text-white text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteItem(confirmDeleteClave)}
                  className="min-h-[40px] px-4 py-2 rounded-2xl bg-[#e05252] text-white text-xs font-bold"
                >
                  Sí, Eliminar
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ADMIN EDIT INVENTORY METADATA MODAL */}
      {editMetaItem &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-edit-meta-title"
            onClick={() => setEditMetaItem(null)}
          >
            <div
              className="ios-glass-modal max-w-md w-full p-6 space-y-4 text-left max-h-[90dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-white/10">
                <div>
                  <h3 id="inv-edit-meta-title" className="font-serif font-bold text-base text-white text-balance">Editar Ficha de Insumo</h3>
                  <p className="text-xs text-[rgba(240,230,211,0.68)] font-mono tabular-nums">Clave {editMetaItem.clave}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditMetaItem(null)}
                  aria-label="Cerrar edición de insumo"
                  className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditMeta} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="inv-edit-desc" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Descripción *</label>
                  <input
                    id="inv-edit-desc"
                    required
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="inv-edit-cat" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Categoría *</label>
                    <input
                      id="inv-edit-cat"
                      required
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                    />
                  </div>
                  <div>
                    <label htmlFor="inv-edit-unit" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Unidad *</label>
                    <input
                      id="inv-edit-unit"
                      required
                      value={editUnit}
                      onChange={(e) => setEditUnit(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="inv-edit-cost" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Costo ($)</label>
                    <input
                      id="inv-edit-cost"
                      type="number"
                      min="0"
                      step="0.01"
                      value={editCost}
                      onChange={(e) => setEditCost(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                    />
                  </div>
                  <div>
                    <label htmlFor="inv-edit-minstock" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Mínimo</label>
                    <input
                      id="inv-edit-minstock"
                      type="number"
                      min="0"
                      step="any"
                      value={editMinStock}
                      onChange={(e) => setEditMinStock(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                    />
                  </div>
                  <div>
                    <label htmlFor="inv-edit-maxstock" className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">Máximo</label>
                    <input
                      id="inv-edit-maxstock"
                      type="number"
                      min="0"
                      step="any"
                      value={editMaxStock}
                      onChange={(e) => setEditMaxStock(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-white font-mono tabular-nums focus:outline-none focus:border-[#c8a84b]"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditMetaItem(null)}
                    className="min-h-[42px] px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="min-h-[42px] px-5 py-2 rounded-2xl text-xs font-bold bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] transition-colors"
                  >
                    Guardar Cambios
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ADMIN PIN AUTHORIZATION FOR MERMA / AJUSTE */}
      <IosPinPadModal
        open={Boolean(pendingMermaAuth)}
        title="Autorización de Administrador — Merma"
        subtitle={`Confirma el registro de ${pendingMermaAuth?.type === 'merma' ? 'merma' : 'ajuste'} para "${pendingMermaAuth?.item.descripcion || ''}" (${pendingMermaAuth?.qtyVal ?? ''} ${pendingMermaAuth?.item.unidad || ''}).`}
        rateLimitScope="inventory-merma-admin"
        allowCancel={true}
        onCancel={() => setPendingMermaAuth(null)}
        onValidatePin={async (enteredPin) => {
          if (!pendingMermaAuth) return false;
          let adminName: string | null = null;
          if (firebaseUser) {
            const res = await fsVerifyAnyAdminPinFromFirestore(enteredPin, firebaseUser, authorizedEmails);
            if (res.ok && res.user) {
              adminName = res.user.name;
            }
          } else {
            for (const u of (state.users || []).filter((usr) => usr.role === 'admin')) {
              const ok = await verifyPinSecret(enteredPin, u.pinHash, u.pin);
              if (ok) {
                adminName = u.name;
                break;
              }
            }
          }
          if (!adminName) return false;
          const payload = pendingMermaAuth;
          setPendingMermaAuth(null);
          commitInventoryMovement(payload, adminName);
          return true;
        }}
      />

      {/* GUIDE MODAL: STOCK MIN & MAX */}
      {isGuideOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inv-minmax-guide-title"
            onClick={() => setIsGuideOpen(false)}
          >
            <div
              className="ios-glass-modal max-w-3xl w-full p-6 space-y-5 text-left max-h-[90dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
                <div>
                  <h3 id="inv-minmax-guide-title" className="font-serif font-bold text-lg text-white text-balance">
                    Guía de Stock Mínimo y Stock Máximo
                  </h3>
                  <p className="text-xs text-[rgba(240,230,211,0.72)] mt-0.5">
                    Referencia práctica para evitar faltantes en horas pico y controlar compras en Barbachu (archivo incluido: docs/GUIA_STOCK_MIN_MAX.md).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsGuideOpen(false)}
                  aria-label="Cerrar guía de stock mínimo y máximo"
                  className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 space-y-1">
                  <div className="font-bold text-[#e8d090]">1. Stock Mínimo (Reorden)</div>
                  <p className="text-[rgba(240,230,211,0.75)] leading-relaxed">
                    (Consumo Diario × Días de Entrega) + 20% a 30% de seguridad. Si cae debajo, el POS muestra advertencia de Stock Bajo.
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 space-y-1">
                  <div className="font-bold text-[#25d366]">2. Stock Máximo (Nivel Par)</div>
                  <p className="text-[rgba(240,230,211,0.75)] leading-relaxed">
                    Stock Mínimo + (Consumo Diario × Días entre compras). Limita compras en perecederos y cámara fría.
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 space-y-1">
                  <div className="font-bold text-white">3. Compra Sugerida</div>
                  <p className="text-[rgba(240,230,211,0.75)] leading-relaxed">
                    Stock Máximo − Existencia Actual. El monitor de umbrales calcula automáticamente cuánto pedir.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto border border-white/10 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[rgba(240,230,211,0.68)] bg-white/[0.03]">
                      <th className="py-2.5 px-3">Categoría</th>
                      <th className="py-2.5 px-3">Cobertura Mín / Máx</th>
                      <th className="py-2.5 px-3">Ejemplos Barbachu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {STOCK_THRESHOLDS_GUIDELINES.map((g) => (
                      <tr key={g.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-3 align-top">
                          <div className="font-bold text-white">{g.categoryName}</div>
                          <div className="text-[11px] text-[rgba(240,230,211,0.65)] mt-0.5">
                            Entrega ~{g.leadTimeDays}d · +{g.safetyBufferPct}% colchón
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top font-mono tabular-nums text-[#e8d090] whitespace-nowrap">
                          {g.minCoverageDays}d / {g.maxCoverageDays}d
                        </td>
                        <td className="py-3 px-3 align-top space-y-1 text-[rgba(240,230,211,0.82)]">
                          {g.examples.map((ex) => (
                            <div key={ex.item} className="tabular-nums">
                              <strong className="text-white">{ex.item}</strong>: Mín {ex.minStock} / Máx {ex.maxStock} {ex.unidad}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleDownloadThresholdsGuideCsv}
                  className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#173c34] hover:bg-[#28584c] text-[#25d366] border border-[#25d366]/40 text-xs font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" /> Descargar Plantilla Mín/Máx (CSV)
                </button>
                <button
                  type="button"
                  onClick={() => setIsGuideOpen(false)}
                  className="min-h-[42px] px-5 py-2 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold transition-colors"
                >
                  Entendido
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
