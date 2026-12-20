import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Minus,
  Package,
  Plus,
  Search,
} from 'lucide-react';
import type {
  AuditLogEntry,
  FullPosState,
  InventoryItem,
  InventoryMovement,
  ProductRecipe,
  SoftProduct,
} from '../../types';
import { uid } from '../../core';
import { formatMoney } from '../../storage';
import { fsSaveInventoryMovement, fsSaveProduct } from '../../lib/firestoreSync';

interface DishStockAdjustmentPanelProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  firebaseUser: User | null;
  authorizedEmails: string[];
  workspaceOwnerUid?: string;
  actingAdminName: string;
  isAdminAuthorized: boolean;
  notify: (msg: string, variant?: 'confirmed' | 'error' | 'info') => void;
}

type StockFilterMode = 'all' | 'soldOut' | 'lowStock' | 'withRecipe';

interface DishStockSummary {
  product: SoftProduct;
  recipe?: ProductRecipe;
  ingredients: Array<{
    clave: number;
    descripcion: string;
    unidad: string;
    qtyPerDish: number;
    item?: InventoryItem;
    isLow: boolean;
    isZero: boolean;
    possiblePortions: number | null;
  }>;
  estimatedPortions: number | null;
  hasLowStockIngredient: boolean;
  hasZeroStockIngredient: boolean;
}

function roundQty(value: number): number {
  return Math.max(0, Math.round(value * 1000) / 1000);
}

function getQuickStep(item: InventoryItem): number {
  const u = String(item.unidad || '').toLowerCase();
  if (u.includes('kg') || u.includes('lt') || u === 'l') return 0.5;
  return 1;
}

export const DishStockAdjustmentPanel: React.FC<DishStockAdjustmentPanelProps> = ({
  state,
  setState,
  firebaseUser,
  authorizedEmails,
  workspaceOwnerUid,
  actingAdminName,
  isAdminAuthorized,
  notify,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('TODOS');
  const [filterMode, setFilterMode] = useState<StockFilterMode>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [draftStocks, setDraftStocks] = useState<Record<number, string>>({});
  const [savingProductKey, setSavingProductKey] = useState<string | null>(null);
  const [savingInvClave, setSavingInvClave] = useState<number | null>(null);

  const recipeByProductKey = useMemo(() => {
    const map = new Map<string, ProductRecipe>();
    for (const r of state.recipes || []) {
      if (r?.productKey) map.set(String(r.productKey), r);
    }
    return map;
  }, [state.recipes]);

  const summaries = useMemo<DishStockSummary[]>(() => {
    return (state.products || []).map((product) => {
      const recipe = recipeByProductKey.get(String(product.key));
      const yieldQty = Math.max(0.01, Number(recipe?.yieldQty) || 1);
      const ingredients = (recipe?.ingredients || []).map((ing) => {
        const item = state.inventory?.[ing.inventoryClave];
        const qtyPerDish = Math.max(0, (Number(ing.qty) || 0) / yieldQty);
        const stock = item ? Number(item.stock) || 0 : 0;
        const minStock = item ? Number(item.minStock) || 0 : 0;
        const isZero = Boolean(item && stock <= 0);
        const isLow = Boolean(item && (isZero || (minStock > 0 && stock <= minStock)));
        const possiblePortions =
          item && qtyPerDish > 0 ? Math.max(0, Math.floor(stock / qtyPerDish)) : null;

        return {
          clave: ing.inventoryClave,
          descripcion: item?.descripcion || ing.inventoryName || `Insumo #${ing.inventoryClave}`,
          unidad: item?.unidad || ing.unidad || 'pza',
          qtyPerDish: roundQty(qtyPerDish),
          item,
          isLow,
          isZero,
          possiblePortions,
        };
      });

      const portionValues = ingredients
        .map((i) => i.possiblePortions)
        .filter((v): v is number => v !== null);

      return {
        product,
        recipe,
        ingredients,
        estimatedPortions: portionValues.length > 0 ? Math.min(...portionValues) : null,
        hasLowStockIngredient: ingredients.some((i) => i.isLow),
        hasZeroStockIngredient: ingredients.some((i) => i.isZero),
      };
    });
  }, [state.products, state.inventory, recipeByProductKey]);

  const categories = useMemo(() => {
    const set = new Set((state.products || []).map((p) => p.category).filter(Boolean));
    return ['TODOS', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'es'))];
  }, [state.products]);

  const counters = useMemo(() => {
    let soldOut = 0;
    let lowStock = 0;
    let withRecipe = 0;
    for (const row of summaries) {
      if (row.product.soldOut) soldOut += 1;
      if (row.hasLowStockIngredient) lowStock += 1;
      if (row.recipe && row.ingredients.length > 0) withRecipe += 1;
    }
    return {
      total: summaries.length,
      soldOut,
      lowStock,
      withRecipe,
    };
  }, [summaries]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summaries
      .filter((row) => {
        const matchCat = selectedCategory === 'TODOS' || row.product.category === selectedCategory;
        const matchMode =
          filterMode === 'all' ||
          (filterMode === 'soldOut' && Boolean(row.product.soldOut)) ||
          (filterMode === 'lowStock' && row.hasLowStockIngredient) ||
          (filterMode === 'withRecipe' && Boolean(row.recipe && row.ingredients.length > 0));
        const matchQuery =
          !q ||
          row.product.name.toLowerCase().includes(q) ||
          row.product.key.toLowerCase().includes(q) ||
          row.product.category.toLowerCase().includes(q) ||
          row.ingredients.some((i) => i.descripcion.toLowerCase().includes(q));
        return matchCat && matchMode && matchQuery;
      })
      .sort((a, b) => {
        if (Boolean(a.product.soldOut) !== Boolean(b.product.soldOut)) {
          return a.product.soldOut ? -1 : 1;
        }
        if (a.hasLowStockIngredient !== b.hasLowStockIngredient) {
          return a.hasLowStockIngredient ? -1 : 1;
        }
        return a.product.name.localeCompare(b.product.name, 'es');
      });
  }, [summaries, selectedCategory, filterMode, searchQuery]);

  const handleToggleSoldOut = async (prod: SoftProduct) => {
    if (!isAdminAuthorized) {
      notify('Acceso restringido: se requiere rol de Administrador.', 'error');
      return;
    }
    const nextSoldOut = !prod.soldOut;
    const updatedProd: SoftProduct = { ...prod, soldOut: nextSoldOut };
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: new Date().toISOString(),
      user: actingAdminName,
      action: nextSoldOut ? 'Platillo agotado' : 'Platillo disponible',
      detail: `Ajuste rápido "${prod.name}" (${prod.key}) → ${nextSoldOut ? 'AGOTADO' : 'DISPONIBLE'}.`,
    };

    setSavingProductKey(prod.key);
    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.key === prod.key ? updatedProd : p)),
      audit: [...prev.audit, auditEntry],
    }));

    try {
      if (firebaseUser) {
        await fsSaveProduct(
          updatedProd,
          firebaseUser,
          auditEntry,
          authorizedEmails,
          workspaceOwnerUid || firebaseUser.uid
        );
      }
      notify(
        `${prod.name} marcado como ${nextSoldOut ? 'AGOTADO' : 'DISPONIBLE'}.`,
        'confirmed'
      );
    } catch (err) {
      notify(
        `No se pudo sincronizar "${prod.name}": ${err instanceof Error ? err.message : 'Sin permisos'}`,
        'error'
      );
    } finally {
      setSavingProductKey(null);
    }
  };

  const applyIngredientStockAdjustment = async (
    item: InventoryItem,
    nextStockRaw: number,
    dishName: string
  ) => {
    if (!isAdminAuthorized) {
      notify('Acceso restringido: se requiere rol de Administrador.', 'error');
      return;
    }
    if (!Number.isFinite(nextStockRaw) || nextStockRaw < 0) {
      notify('Ingresa una existencia válida mayor o igual a 0.', 'error');
      return;
    }
    const nextStock = roundQty(nextStockRaw);
    const prevStock = roundQty(Number(item.stock) || 0);
    if (nextStock === prevStock) return;

    const now = new Date().toISOString();
    const updatedItem: InventoryItem = { ...item, stock: nextStock };
    // For 'ajuste' movements in fsSaveInventoryMovement, qty is the absolute resulting stock.
    const movement: InventoryMovement = {
      id: uid(),
      at: now,
      clave: item.clave,
      descripcion: item.descripcion,
      type: 'ajuste',
      qty: nextStock,
      costUnit: item.costo,
      reason: `Ajuste rápido por platillo: ${dishName} (${prevStock} → ${nextStock} ${item.unidad})`,
      user: actingAdminName,
    };
    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: now,
      user: actingAdminName,
      action: 'Ajuste rápido de existencia',
      detail: `${item.descripcion} (${dishName}): ${prevStock} → ${nextStock} ${item.unidad}`,
    };

    setSavingInvClave(item.clave);
    setState((prev) => ({
      ...prev,
      inventory: {
        ...prev.inventory,
        [item.clave]: updatedItem,
      },
      inventoryMovements: [movement, ...prev.inventoryMovements],
      audit: [...prev.audit, auditEntry],
    }));

    try {
      if (firebaseUser) {
        await fsSaveInventoryMovement(
          updatedItem,
          movement,
          firebaseUser,
          authorizedEmails,
          auditEntry
        );
      }
      setDraftStocks((prev) => {
        const copy = { ...prev };
        delete copy[item.clave];
        return copy;
      });
      notify(`${item.descripcion} ajustado a ${nextStock} ${item.unidad}.`, 'confirmed');
    } catch (err) {
      notify(
        `Error guardando ajuste de "${item.descripcion}": ${err instanceof Error ? err.message : 'Sin conexión'}`,
        'error'
      );
    } finally {
      setSavingInvClave(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Quick KPIs */}
      <div className="p-5 bg-[#161618]/80 backdrop-blur-xl rounded-[22px] border border-white/10 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-serif font-bold text-lg text-white text-balance">
              Ajuste Rápido de Existencias por Platillo
            </h3>
            <p className="text-xs text-[rgba(240,230,211,0.72)] mt-0.5">
              Activa o agota platillos al instante y corrige existencias de sus insumos ligados en receta.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
            <span className="text-[rgba(240,230,211,0.72)]">
              Platillos: <strong className="font-mono text-white">{counters.total}</strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Agotados:{' '}
              <strong className={`font-mono ${counters.soldOut > 0 ? 'text-[#ff8a8a]' : 'text-[#6ee7b7]'}`}>
                {counters.soldOut}
              </strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Insumos bajos:{' '}
              <strong className={`font-mono ${counters.lowStock > 0 ? 'text-[#e8d090]' : 'text-[#6ee7b7]'}`}>
                {counters.lowStock}
              </strong>
            </span>
            <span className="text-[rgba(240,230,211,0.72)]">
              Con receta: <strong className="font-mono text-white">{counters.withRecipe}</strong>
            </span>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-[rgba(240,230,211,0.5)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar platillo, clave, categoría o insumo..."
              className="w-full min-h-[44px] pl-10 pr-4 rounded-2xl bg-[#0a0a0b]/75 border border-white/10 text-xs text-white placeholder:text-[rgba(240,230,211,0.45)] focus:outline-none focus:border-[#c8a84b]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Todos (${counters.total})` },
                { id: 'soldOut', label: `Agotados (${counters.soldOut})` },
                { id: 'lowStock', label: `Stock bajo (${counters.lowStock})` },
                { id: 'withRecipe', label: `Con receta (${counters.withRecipe})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className={`min-h-[44px] px-3.5 rounded-2xl text-xs font-semibold transition-colors whitespace-nowrap ${
                  filterMode === f.id
                    ? 'bg-[#c8a84b] text-[#0a0a0b]'
                    : 'bg-white/[0.05] text-[rgba(240,230,211,0.75)] hover:text-white border border-white/10'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Category Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`min-h-[38px] px-3 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                selectedCategory === cat
                  ? 'bg-white/15 text-[#e8d090] border border-[#c8a84b]/60'
                  : 'bg-white/[0.04] text-[rgba(240,230,211,0.68)] hover:text-white border border-transparent'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Dish List */}
      <div className="bg-[#161618]/80 backdrop-blur-xl rounded-[22px] border border-white/10 divide-y divide-white/[0.08] overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <Package className="w-7 h-7 text-[rgba(240,230,211,0.35)] mx-auto" aria-hidden="true" />
            <div className="text-sm font-semibold text-white">Sin platillos para este filtro</div>
            <p className="text-xs text-[rgba(240,230,211,0.62)]">
              Ajusta la búsqueda o cambia la categoría seleccionada.
            </p>
          </div>
        ) : (
          filteredRows.map((row) => {
            const { product, ingredients, estimatedPortions } = row;
            const isExpanded = expandedKey === product.key;
            const isSavingProd = savingProductKey === product.key;
            const hasRecipe = ingredients.length > 0;

            return (
              <div key={product.key} className="p-4 sm:px-5 space-y-3">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-sm text-white leading-snug">
                        {product.emoji ? `${product.emoji} ` : ''}
                        {product.name}
                      </span>
                      <span aria-hidden="true" className="text-[rgba(240,230,211,0.3)]">
                        ·
                      </span>
                      <span className="text-xs font-mono text-[#e8d090] tabular-nums">
                        {formatMoney(product.priceCents)}
                      </span>
                      <span aria-hidden="true" className="text-[rgba(240,230,211,0.3)]">
                        ·
                      </span>
                      <span className="text-xs text-[rgba(240,230,211,0.62)]">{product.category}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                      <span className="font-mono text-[rgba(240,230,211,0.52)]">#{product.key}</span>
                      {hasRecipe ? (
                        <span
                          className={
                            row.hasZeroStockIngredient
                              ? 'text-[#ff8a8a] font-semibold inline-flex items-center gap-1'
                              : row.hasLowStockIngredient
                              ? 'text-[#e8d090] font-semibold inline-flex items-center gap-1'
                              : 'text-[#6ee7b7]'
                          }
                        >
                          {row.hasLowStockIngredient && (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          )}
                          {estimatedPortions !== null
                            ? `≈ ${estimatedPortions} ${estimatedPortions === 1 ? 'porción' : 'porciones'} según receta`
                            : `${ingredients.length} insumos vinculados`}
                        </span>
                      ) : (
                        <span className="text-[rgba(240,230,211,0.5)]">Sin receta vinculada</span>
                      )}
                      {!product.saleEnabled && (
                        <span className="text-[#e8d090]">· Oculto en menú</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {hasRecipe && (
                      <button
                        type="button"
                        onClick={() => setExpandedKey((prev) => (prev === product.key ? null : product.key))}
                        aria-expanded={isExpanded}
                        className="min-h-[44px] px-3.5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                      >
                        <span>Insumos ({ingredients.length})</span>
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isSavingProd}
                      onClick={() => void handleToggleSoldOut(product)}
                      className={`min-h-[44px] px-4 rounded-2xl text-xs font-bold inline-flex items-center gap-1.5 transition-[background-color,color,transform] duration-150 active:scale-[0.98] disabled:opacity-60 whitespace-nowrap ${
                        product.soldOut
                          ? 'bg-[#e05252]/20 hover:bg-[#e05252]/30 border border-[#e05252]/60 text-[#ff9b9b]'
                          : 'bg-[#173c34] hover:bg-[#205146] border border-[#25d366]/45 text-[#6ee7b7]'
                      }`}
                    >
                      {product.soldOut ? (
                        <>
                          <Ban className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Agotado</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Disponible</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable Linked Recipe Ingredients Quick Adjust */}
                {isExpanded && hasRecipe && (
                  <div className="pt-2 border-t border-white/[0.06] space-y-2">
                    {ingredients.map((ing) => {
                      const inv = ing.item;
                      if (!inv) {
                        return (
                          <div
                            key={ing.clave}
                            className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-[#0a0a0b]/50 text-xs text-[rgba(240,230,211,0.58)]"
                          >
                            <span>{ing.descripcion}</span>
                            <span>No encontrado en inventario</span>
                          </div>
                        );
                      }

                      const step = getQuickStep(inv);
                      const isBusy = savingInvClave === inv.clave;
                      const draftVal = draftStocks[inv.clave];
                      const displayVal = draftVal !== undefined ? draftVal : String(inv.stock);

                      return (
                        <div
                          key={inv.clave}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-[#0a0a0b]/60 border border-white/[0.08]"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white leading-snug">
                              {inv.descripcion}
                            </div>
                            <div className="text-[11px] text-[rgba(240,230,211,0.62)] tabular-nums mt-0.5">
                              Usa {ing.qtyPerDish} {ing.unidad}/platillo · Mín {inv.minStock} {inv.unidad}
                              {ing.isZero && (
                                <span className="text-[#ff8a8a] font-semibold"> · Sin existencia</span>
                              )}
                              {!ing.isZero && ing.isLow && (
                                <span className="text-[#e8d090] font-semibold"> · Stock bajo</span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy || inv.stock <= 0}
                              onClick={() =>
                                void applyIngredientStockAdjustment(
                                  inv,
                                  Math.max(0, inv.stock - step),
                                  product.name
                                )
                              }
                              aria-label={`Restar ${step} ${inv.unidad} a ${inv.descripcion}`}
                              className="w-11 h-11 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform"
                            >
                              <Minus className="w-4 h-4" />
                            </button>

                            <input
                              type="number"
                              min="0"
                              step={step}
                              value={displayVal}
                              disabled={isBusy}
                              onChange={(e) =>
                                setDraftStocks((prev) => ({
                                  ...prev,
                                  [inv.clave]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void applyIngredientStockAdjustment(
                                    inv,
                                    Number(displayVal),
                                    product.name
                                  );
                                }
                              }}
                              aria-label={`Existencia de ${inv.descripcion} en ${inv.unidad}`}
                              className="w-20 min-h-[44px] px-2.5 rounded-xl bg-[#161618] border border-white/15 text-center text-xs font-mono font-bold text-white tabular-nums focus:outline-none focus:border-[#c8a84b]"
                            />

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void applyIngredientStockAdjustment(inv, inv.stock + step, product.name)
                              }
                              aria-label={`Sumar ${step} ${inv.unidad} a ${inv.descripcion}`}
                              className="w-11 h-11 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform"
                            >
                              <Plus className="w-4 h-4" />
                            </button>

                            {draftVal !== undefined && Number(draftVal) !== inv.stock && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void applyIngredientStockAdjustment(
                                    inv,
                                    Number(draftVal),
                                    product.name
                                  )
                                }
                                aria-label={`Guardar existencia de ${inv.descripcion}`}
                                className="min-h-[44px] px-3 rounded-xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold text-xs inline-flex items-center gap-1 transition-colors"
                              >
                                <Check className="w-4 h-4" />
                                <span>OK</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
