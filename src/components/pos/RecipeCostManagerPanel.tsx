import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import type { FullPosState, ProductRecipe, RecipeIngredient } from '../../types';
import { formatMoney } from '../../storage';
import { computeMarginMetrics, computeRecipeCostCents } from '../../utils/recipes';
import { sqlDeleteRecipe, sqlSyncRecipe } from '../../lib/sqlApi';

interface RecipeCostManagerPanelProps {
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  notify: (msg: string) => void;
}

export const RecipeCostManagerPanel: React.FC<RecipeCostManagerPanelProps> = React.memo(
  ({ state, setState, notify }) => {
    const [search, setSearch] = useState('');
    const [selectedProductKey, setSelectedProductKey] = useState<string>('');
    const [selectedClave, setSelectedClave] = useState<string>('');
    const [qtyInput, setQtyInput] = useState<string>('1');
    const [saving, setSaving] = useState(false);

    const recipes = useMemo(() => state.recipes || [], [state.recipes]);
    const recipeByKey = useMemo(
      () => new Map(recipes.map((r) => [String(r.productKey), r])),
      [recipes]
    );

    const inventoryList = useMemo(
      () =>
        Object.values(state.inventory || {}).sort((a, b) =>
          a.descripcion.localeCompare(b.descripcion, 'es')
        ),
      [state.inventory]
    );

    const products = useMemo(() => {
      const q = search.trim().toLowerCase();
      return state.products
        .filter((p) => p.saleEnabled)
        .filter((p) => !q || p.name.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
        .slice(0, 120);
    }, [state.products, search]);

    const activeProduct = useMemo(
      () => state.products.find((p) => p.key === selectedProductKey) || products[0] || null,
      [state.products, selectedProductKey, products]
    );

    const activeRecipe: ProductRecipe | undefined = activeProduct
      ? recipeByKey.get(String(activeProduct.key))
      : undefined;

    const persistRecipe = async (nextRecipe: ProductRecipe) => {
      setSaving(true);
      setState((prev) => {
        const list = (prev.recipes || []).filter((r) => r.productKey !== nextRecipe.productKey);
        return { ...prev, recipes: [...list, nextRecipe] };
      });
      if (activeProduct) {
        await sqlSyncRecipe(nextRecipe, activeProduct.priceCents);
      }
      setSaving(false);
    };

    const handleAddIngredient = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeProduct) return;
      const claveNum = Number(selectedClave);
      const invItem = state.inventory?.[claveNum];
      const qty = Number(qtyInput);
      if (!invItem) {
        notify('Selecciona un insumo válido del inventario.');
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        notify('Ingresa una cantidad mayor a 0.');
        return;
      }

      const existing = activeRecipe?.ingredients || [];
      const updatedIngredients: RecipeIngredient[] = [
        ...existing.filter((ing) => ing.inventoryClave !== invItem.clave),
        {
          inventoryClave: invItem.clave,
          inventoryName: invItem.descripcion,
          qty,
          unidad: invItem.unidad,
          unitCostCents: Math.round(Math.max(0, Number(invItem.costo) || 0) * 100),
        },
      ];

      await persistRecipe({
        productKey: activeProduct.key,
        productName: activeProduct.name,
        yieldQty: activeRecipe?.yieldQty || 1,
        ingredients: updatedIngredients,
        updatedAt: new Date().toISOString(),
      });
      setQtyInput('1');
      notify(`Ingrediente guardado en receta de ${activeProduct.name}.`);
    };

    const handleRemoveIngredient = async (clave: number) => {
      if (!activeProduct || !activeRecipe) return;
      const nextIngredients = activeRecipe.ingredients.filter((i) => i.inventoryClave !== clave);
      if (nextIngredients.length === 0) {
        setState((prev) => ({
          ...prev,
          recipes: (prev.recipes || []).filter((r) => r.productKey !== activeProduct.key),
        }));
        await sqlDeleteRecipe(activeProduct.key);
        notify(`Receta eliminada de ${activeProduct.name}.`);
        return;
      }
      await persistRecipe({
        ...activeRecipe,
        ingredients: nextIngredients,
        updatedAt: new Date().toISOString(),
      });
      notify('Ingrediente retirado de la receta.');
    };

    const activeCostCents = computeRecipeCostCents(activeRecipe, state.inventory);
    const activeMargin = activeProduct
      ? computeMarginMetrics(activeProduct.priceCents, activeCostCents)
      : { marginCents: 0, marginPct: 0 };

    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Product Selector List */}
        <div className="lg:col-span-5 ios-glass-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-serif text-base font-bold text-white">Recetas y Costos</h3>
            <span className="text-xs text-[rgba(240,230,211,0.65)] tabular-nums">
              {recipes.length} configuradas
            </span>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-[rgba(240,230,211,0.5)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar platillo o bebida..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 text-sm text-white placeholder:text-[rgba(240,230,211,0.45)] focus:border-[#c8a84b] focus:outline-none"
            />
          </div>
          <div className="max-h-[380px] overflow-y-auto divide-y divide-white/[0.06] pr-1">
            {products.map((prod) => {
              const r = recipeByKey.get(String(prod.key));
              const cost = computeRecipeCostCents(r, state.inventory);
              const margin = computeMarginMetrics(prod.priceCents, cost);
              const isSelected = activeProduct?.key === prod.key;
              return (
                <button
                  key={prod.key}
                  type="button"
                  onClick={() => setSelectedProductKey(prod.key)}
                  className={`w-full min-h-[54px] px-3 py-2.5 text-left flex items-center justify-between gap-3 rounded-xl transition-colors ${
                    isSelected ? 'bg-[#c8a84b]/15 text-white' : 'hover:bg-white/[0.04] text-[#f0e6d3]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{prod.name}</div>
                    <div className="text-xs text-[rgba(240,230,211,0.6)] tabular-nums">
                      {prod.key} · {formatMoney(prod.priceCents)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    {r ? (
                      <>
                        <div className="text-xs font-mono font-bold text-[#e8d090]">
                          {margin.marginPct.toFixed(1)}%
                        </div>
                        <div className="text-[11px] text-[rgba(240,230,211,0.58)]">
                          Costo {formatMoney(cost)}
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-[rgba(240,230,211,0.42)]">Sin receta</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Recipe Editor */}
        <div className="lg:col-span-7 ios-glass-card p-5 space-y-5">
          {!activeProduct ? (
            <div className="py-12 text-center text-sm text-[rgba(240,230,211,0.65)]">
              Selecciona un producto para definir su receta y costo.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/10">
                <div className="min-w-0">
                  <div className="text-xs text-[rgba(240,230,211,0.62)]">
                    {activeProduct.key} · {activeProduct.category}
                  </div>
                  <h4 className="font-serif text-xl font-bold text-white mt-0.5 truncate">
                    {activeProduct.name}
                  </h4>
                </div>
                <div className="grid grid-cols-3 gap-4 text-right tabular-nums">
                  <div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.6)]">Venta</div>
                    <div className="text-sm font-mono font-bold text-white">
                      {formatMoney(activeProduct.priceCents)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.6)]">Costo</div>
                    <div className="text-sm font-mono font-bold text-[#e5a43b]">
                      {formatMoney(activeCostCents)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[rgba(240,230,211,0.6)]">Margen</div>
                    <div
                      className={`text-sm font-mono font-bold ${
                        activeMargin.marginPct >= 60
                          ? 'text-[#25d366]'
                          : activeMargin.marginPct >= 35
                          ? 'text-[#e8d090]'
                          : 'text-[#e05252]'
                      }`}
                    >
                      {activeRecipe ? `${activeMargin.marginPct.toFixed(1)}%` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <form onSubmit={(e) => void handleAddIngredient(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-6">
                  <label htmlFor="recipe-ing-select" className="block text-xs text-[rgba(240,230,211,0.72)] mb-1">
                    Insumo del inventario
                  </label>
                  <select
                    id="recipe-ing-select"
                    value={selectedClave}
                    onChange={(e) => setSelectedClave(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/70 border border-white/12 text-sm text-white focus:border-[#c8a84b] focus:outline-none"
                  >
                    <option value="">Selecciona un insumo...</option>
                    {inventoryList.map((inv) => (
                      <option key={inv.clave} value={inv.clave}>
                        {inv.descripcion} ({inv.unidad} · ${Number(inv.costo || 0).toFixed(2)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="recipe-ing-qty" className="block text-xs text-[rgba(240,230,211,0.72)] mb-1">
                    Cantidad por platillo
                  </label>
                  <input
                    id="recipe-ing-qty"
                    type="number"
                    min="0.001"
                    step="0.001"
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-2xl bg-[#0a0a0b]/70 border border-white/12 text-sm text-white font-mono tabular-nums focus:border-[#c8a84b] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={saving || !selectedClave}
                    className="w-full min-h-[44px] px-4 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors"
                  >
                    <Plus className="w-4 h-4 shrink-0" /> Agregar
                  </button>
                </div>
              </form>

              <div className="divide-y divide-white/[0.07]">
                {!activeRecipe || activeRecipe.ingredients.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[rgba(240,230,211,0.6)]">
                    Aún no hay insumos en esta receta. Al cobrar se descontará automáticamente cada ingrediente agregado.
                  </p>
                ) : (
                  activeRecipe.ingredients.map((ing) => {
                    const liveItem = state.inventory?.[ing.inventoryClave];
                    const unitCostCents = liveItem
                      ? Math.round(Math.max(0, Number(liveItem.costo) || 0) * 100)
                      : ing.unitCostCents;
                    const lineCost = Math.round(unitCostCents * ing.qty);
                    return (
                      <div
                        key={ing.inventoryClave}
                        className="py-3 flex items-center justify-between gap-3 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-white truncate">{ing.inventoryName}</div>
                          <div className="text-xs text-[rgba(240,230,211,0.62)] tabular-nums">
                            {ing.qty} {ing.unidad} · Stock actual:{' '}
                            {liveItem ? `${liveItem.stock} ${liveItem.unidad}` : 'N/D'}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 tabular-nums">
                          <span className="font-mono text-sm font-semibold text-[#e8d090]">
                            {formatMoney(lineCost)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRemoveIngredient(ing.inventoryClave)}
                            aria-label={`Quitar ${ing.inventoryName}`}
                            className="w-10 h-10 rounded-xl hover:bg-[#e05252]/15 text-[#e05252] flex items-center justify-center transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }
);

RecipeCostManagerPanel.displayName = 'RecipeCostManagerPanel';
