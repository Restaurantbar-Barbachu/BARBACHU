import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Package, Plus, Star, Tag, Trash2 } from 'lucide-react';
import type { ComboComponent, FullPosState, PriceList } from '../../types';
import { formatMoney } from '../../storage';
import { uid } from '../../core';
import {
  loadComboMap,
  loadFavoriteKeys,
  loadPriceLists,
  loadStrictStockLock,
  saveComboMap,
  saveFavoriteKeys,
  savePriceLists,
  saveStrictStockLock,
} from '../../utils/catalogExtras';
import { SectionHeader } from '../ui';
import { auth } from '../../lib/firebase';
import {
  fsSavePriceList,
  fsSubscribePriceLists,
  fsUpdateProductExtras,
  fsUpdateStrictStockLock,
} from '../../lib/firestoreSync';

interface CatalogExtrasPanelProps {
  state: FullPosState;
  notify: (msg: string) => void;
}

export const CatalogExtrasPanel: React.FC<CatalogExtrasPanelProps> = ({ state, notify }) => {
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>(() => loadFavoriteKeys());
  const [comboMap, setComboMap] = useState<Record<string, ComboComponent[]>>(() => loadComboMap());
  const [priceLists, setPriceLists] = useState<PriceList[]>(() => loadPriceLists());
  const [strictStockLock, setStrictStockLock] = useState<boolean>(() =>
    typeof state.config?.strictStockLock === 'boolean' ? state.config.strictStockLock : loadStrictStockLock()
  );

  // Sync live price lists from Firestore
  useEffect(() => {
    const fbUser = auth.currentUser;
    if (!fbUser?.emailVerified) return undefined;
    return fsSubscribePriceLists(
      fbUser,
      (rows) => {
        if (rows.length > 0) {
          setPriceLists(rows);
          savePriceLists(rows);
        }
      },
      () => undefined
    );
  }, []);

  // Hydrate strictStockLock, favorites, and combos from synced Firestore docs when present
  useEffect(() => {
    if (typeof state.config?.strictStockLock === 'boolean') {
      setStrictStockLock(state.config.strictStockLock);
      saveStrictStockLock(state.config.strictStockLock);
    }
  }, [state.config?.strictStockLock]);

  useEffect(() => {
    const remoteFavs = (state.products || []).filter((p) => p.isFavorite).map((p) => p.key);
    const remoteCombos: Record<string, ComboComponent[]> = {};
    for (const p of state.products || []) {
      if (Array.isArray(p.comboItems) && p.comboItems.length > 0) {
        remoteCombos[p.key] = p.comboItems;
      }
    }
    if (remoteFavs.length > 0) {
      setFavoriteKeys(remoteFavs);
      saveFavoriteKeys(remoteFavs);
    }
    if (Object.keys(remoteCombos).length > 0) {
      setComboMap(remoteCombos);
      saveComboMap(remoteCombos);
    }
  }, [state.products]);

  // Combo editor state
  const [comboParentKey, setComboParentKey] = useState<string>('');
  const [comboChildKey, setComboChildKey] = useState<string>('');
  const [comboChildQty, setComboChildQty] = useState<string>('1');

  // Price list editor state
  const [newListName, setNewListName] = useState('');
  const [newListDiscount, setNewListDiscount] = useState('');
  const [editingListId, setEditingListId] = useState<string>(() => loadPriceLists()[0]?.id || 'general');
  const [overrideProductKey, setOverrideProductKey] = useState('');
  const [overridePricePesos, setOverridePricePesos] = useState('');

  const saleProducts = useMemo(
    () =>
      (state.products || [])
        .filter((p) => p.saleEnabled)
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    [state.products]
  );

  const productByKey = useMemo(
    () => new Map(saleProducts.map((p) => [p.key, p])),
    [saleProducts]
  );

  const basePriceByKey = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of saleProducts) map[p.key] = Math.round(Number(p.priceCents) || 0);
    return map;
  }, [saleProducts]);

  const handleToggleFavorite = (key: string) => {
    const nextIsFav = !favoriteKeys.includes(key);
    const next = nextIsFav
      ? [...favoriteKeys, key]
      : favoriteKeys.filter((k) => k !== key);
    setFavoriteKeys(next);
    saveFavoriteKeys(next);
    if (auth.currentUser?.emailVerified) {
      void fsUpdateProductExtras(key, { isFavorite: nextIsFav }).catch(() => undefined);
    }
  };

  const handleToggleStrictLock = () => {
    const next = !strictStockLock;
    setStrictStockLock(next);
    saveStrictStockLock(next);
    if (auth.currentUser?.emailVerified) {
      void fsUpdateStrictStockLock(next).catch(() => undefined);
    }
    notify(
      next
        ? 'Bloqueo estricto sin stock activado en comandero y carta QR.'
        : 'Bloqueo estricto sin stock desactivado.'
    );
  };

  const handleAddComboComponent = (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(comboChildQty);
    if (!comboParentKey || !comboChildKey || comboParentKey === comboChildKey || !Number.isFinite(qty) || qty <= 0) {
      notify('Selecciona producto combo, componente distinto y cantidad mayor a 0.');
      return;
    }
    const current = comboMap[comboParentKey] || [];
    const filtered = current.filter((c) => c.productKey !== comboChildKey);
    const nextParts = [...filtered, { productKey: comboChildKey, qty }];
    const next = {
      ...comboMap,
      [comboParentKey]: nextParts,
    };
    setComboMap(next);
    saveComboMap(next);
    if (auth.currentUser?.emailVerified) {
      void fsUpdateProductExtras(comboParentKey, { isCombo: true, comboItems: nextParts }).catch(() => undefined);
    }
    setComboChildKey('');
    setComboChildQty('1');
    notify('Componente vinculado al combo.');
  };

  const handleRemoveComboComponent = (parentKey: string, childKey: string) => {
    const current = comboMap[parentKey] || [];
    const updated = current.filter((c) => c.productKey !== childKey);
    const next = { ...comboMap };
    if (updated.length === 0) delete next[parentKey];
    else next[parentKey] = updated;
    setComboMap(next);
    saveComboMap(next);
    if (auth.currentUser?.emailVerified) {
      void fsUpdateProductExtras(parentKey, { isCombo: updated.length > 0, comboItems: updated }).catch(() => undefined);
    }
  };

  const handleCreatePriceList = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    const disc = newListDiscount.trim() === '' ? undefined : Math.max(0, Math.min(90, Number(newListDiscount)));
    const nextList: PriceList = {
      id: `lista-${uid().slice(0, 6)}`,
      name,
      discountPct: disc,
      pricesByProductKey: {},
      updatedAt: new Date().toISOString(),
    };
    const next = [...priceLists, nextList];
    setPriceLists(next);
    savePriceLists(next);
    const fbUser = auth.currentUser;
    if (fbUser?.emailVerified) {
      void fsSavePriceList(nextList, fbUser, state.authorizedEmails || [], basePriceByKey).catch(() => undefined);
    }
    setEditingListId(nextList.id);
    setNewListName('');
    setNewListDiscount('');
    notify(`Lista de precios "${name}" creada.`);
  };

  const handleAddPriceOverride = (e: React.FormEvent) => {
    e.preventDefault();
    const pesos = Number(overridePricePesos);
    if (!overrideProductKey || overridePricePesos.trim() === '' || !Number.isFinite(pesos) || pesos < 0) {
      notify('Selecciona producto y precio válido.');
      return;
    }
    let updatedList: PriceList | null = null;
    const next = priceLists.map((list) => {
      if (list.id !== editingListId) return list;
      updatedList = {
        ...list,
        pricesByProductKey: {
          ...list.pricesByProductKey,
          [overrideProductKey]: Math.round(pesos * 100),
        },
        updatedAt: new Date().toISOString(),
      };
      return updatedList;
    });
    setPriceLists(next);
    savePriceLists(next);
    const fbUser = auth.currentUser;
    if (updatedList && fbUser?.emailVerified) {
      void fsSavePriceList(updatedList, fbUser, state.authorizedEmails || [], basePriceByKey).catch(() => undefined);
    }
    setOverrideProductKey('');
    setOverridePricePesos('');
    notify('Precio especial guardado en la lista.');
  };

  const editingList = priceLists.find((l) => l.id === editingListId) || priceLists[0];

  return (
    <div className="space-y-6">
      {/* Strict Stock Lock */}
      <section className="surface-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-inner bg-danger/15 border border-danger/35 text-danger flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="font-serif font-bold text-base text-white">
              Prohibir venta sin disponibilidad
            </h3>
            <p className="text-xs text-label-secondary mt-0.5">
              Cuando un platillo o insumo de receta/combo llega a stock 0, se bloquea en comandero y
              carta QR con etiqueta <strong>Agotado</strong>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleToggleStrictLock}
          className={`min-h-[44px] px-4 rounded-inner border text-xs font-bold whitespace-nowrap transition-colors ${
            strictStockLock
              ? 'bg-danger text-white border-danger'
              : 'bg-surface-bg border-separator text-label-secondary hover:text-white'
          }`}
        >
          {strictStockLock ? 'Bloqueo activo' : 'Bloqueo inactivo'}
        </button>
      </section>

      {/* Favorites Manager */}
      <section className="surface-card p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <Star className="w-4 h-4 text-accent-bright" aria-hidden="true" />
          <SectionHeader
            as="h3"
            title="Productos Favoritos"
            subtitle={`Marca los más vendidos para acceso rápido al inicio del comandero (${favoriteKeys.length} seleccionados)`}
            className="!pt-0 !pb-0"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1 text-xs">
          {saleProducts.map((p) => {
            const isFav = favoriteKeys.includes(p.key);
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => handleToggleFavorite(p.key)}
                className={`min-h-[44px] px-3 rounded-inner border flex items-center justify-between gap-2 text-left transition-colors ${
                  isFav
                    ? 'bg-accent/15 border-accent/45 text-accent-bright font-bold'
                    : 'bg-surface-elevated-2 border-separator text-label-secondary hover:text-white'
                }`}
              >
                <span className="truncate">{p.name}</span>
                <Star className={`w-4 h-4 shrink-0 ${isFav ? 'fill-current' : ''}`} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Combos */}
      <section className="surface-card p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <Package className="w-4 h-4 text-accent-bright" aria-hidden="true" />
          <SectionHeader
            as="h3"
            title="Combos y Vinculación de Stock"
            subtitle="Al cobrar un combo se descuenta automáticamente la receta/stock de cada componente"
            className="!pt-0 !pb-0"
          />
        </div>
        <form onSubmit={handleAddComboComponent} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <select
            aria-label="Producto combo"
            value={comboParentKey}
            onChange={(e) => setComboParentKey(e.target.value)}
            className="sm:col-span-4 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          >
            <option value="">Selecciona producto combo...</option>
            {saleProducts.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Producto componente"
            value={comboChildKey}
            onChange={(e) => setComboChildKey(e.target.value)}
            className="sm:col-span-4 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          >
            <option value="">Agregar componente...</option>
            {saleProducts.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min="1"
            step="1"
            aria-label="Cantidad del componente"
            value={comboChildQty}
            onChange={(e) => setComboChildQty(e.target.value)}
            className="sm:col-span-2 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
          />
          <button
            type="submit"
            className="sm:col-span-2 min-h-[44px] px-3 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Vincular
          </button>
        </form>

        {Object.keys(comboMap).length > 0 && (
          <div className="space-y-2 text-xs">
            {Object.entries(comboMap).map(([parentKey, comps]) => (
              <div key={parentKey} className="p-3 rounded-inner bg-surface-elevated-2 border border-separator space-y-1.5">
                <div className="font-bold text-white">
                  {productByKey.get(parentKey)?.name || parentKey}
                </div>
                <div className="flex flex-wrap gap-2">
                  {comps.map((c) => (
                    <span
                      key={c.productKey}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-inner bg-surface-bg border border-separator text-label-secondary"
                    >
                      {c.qty}× {productByKey.get(c.productKey)?.name || c.productKey}
                      <button
                        type="button"
                        aria-label={`Quitar ${c.productKey} del combo`}
                        onClick={() => handleRemoveComboComponent(parentKey, c.productKey)}
                        className="text-danger hover:text-white"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Price Lists */}
      <section className="surface-card p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <Tag className="w-4 h-4 text-accent-bright" aria-hidden="true" />
          <SectionHeader
            as="h3"
            title="Listas de Precios Múltiples"
            subtitle="Recalcula el carrito en comandero sin sobrescribir el precio base del catálogo"
            className="!pt-0 !pb-0"
          />
        </div>

        <form onSubmit={handleCreatePriceList} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <input
            type="text"
            aria-label="Nombre de nueva lista de precios"
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="Ej. Delivery / App"
            className="sm:col-span-6 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
          />
          <input
            type="number"
            min="0"
            max="90"
            aria-label="Descuento global opcional en porcentaje"
            value={newListDiscount}
            onChange={(e) => setNewListDiscount(e.target.value)}
            placeholder="% descuento (opcional)"
            className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
          />
          <button
            type="submit"
            className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold"
          >
            + Crear lista
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {priceLists.map((list) => (
            <button
              key={list.id}
              type="button"
              onClick={() => setEditingListId(list.id)}
              className={`min-h-[40px] px-3.5 rounded-inner border text-xs font-semibold transition-colors ${
                editingList?.id === list.id
                  ? 'bg-accent text-label-inverse border-accent font-bold'
                  : 'bg-surface-elevated-2 border-separator text-label-secondary hover:text-white'
              }`}
            >
              {list.name}
              {list.discountPct ? ` (−${list.discountPct}%)` : ''}
            </button>
          ))}
        </div>

        {editingList && !editingList.isDefault && (
          <div className="space-y-3 pt-2 border-t border-separator">
            <form onSubmit={handleAddPriceOverride} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
              <select
                aria-label="Producto con precio especial"
                value={overrideProductKey}
                onChange={(e) => setOverrideProductKey(e.target.value)}
                className="sm:col-span-6 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white"
              >
                <option value="">Selecciona producto...</option>
                {saleProducts.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} (Base: {formatMoney(p.priceCents)})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                aria-label="Precio especial en MXN"
                value={overridePricePesos}
                onChange={(e) => setOverridePricePesos(e.target.value)}
                placeholder="Precio especial ($ MXN)"
                className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-surface-bg border border-separator text-white font-mono tabular-nums"
              />
              <button
                type="submit"
                className="sm:col-span-3 min-h-[44px] px-3 rounded-inner bg-surface-elevated-2 hover:bg-white/10 border border-separator text-accent-bright font-bold"
              >
                Fijar precio
              </button>
            </form>

            {Object.keys(editingList.pricesByProductKey || {}).length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                {Object.entries(editingList.pricesByProductKey).map(([k, cents]) => (
                  <span
                    key={k}
                    className="px-2.5 py-1 rounded-inner bg-surface-bg border border-separator text-label-primary"
                  >
                    {productByKey.get(k)?.name || k}:{' '}
                    <strong className="font-mono text-accent-bright">{formatMoney(cents)}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
