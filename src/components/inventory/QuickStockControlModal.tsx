import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Ban,
  Check,
  CheckCircle2,
  Package,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { AuditLogEntry, FullPosState, SoftProduct } from '../../types';
import { uid } from '../../core';
import { fsSaveProduct } from '../../lib/firestoreSync';

interface QuickStockControlModalProps {
  isOpen: boolean;
  onClose: () => void;
  state: FullPosState;
  setState: React.Dispatch<React.SetStateAction<FullPosState>>;
  firebaseUser: User | null;
  authorizedEmails: string[];
  workspaceOwnerUid?: string;
  notify: (msg: string, variant?: 'confirmed' | 'error' | 'info') => void;
}

export const QuickStockControlModal: React.FC<QuickStockControlModalProps> = ({
  isOpen,
  onClose,
  state,
  setState,
  firebaseUser,
  authorizedEmails,
  workspaceOwnerUid,
  notify,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'soldOut' | 'available' | 'lowStock'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('TODOS');
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  useDialogA11y(isOpen, onClose);

  const products = useMemo(() => state.products || [], [state.products]);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category).filter(Boolean));
    return ['TODOS', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'es'))];
  }, [products]);

  const soldOutCount = useMemo(() => products.filter((p) => p.soldOut).length, [products]);

  const lowStockProductKeys = useMemo(() => {
    const set = new Set<string>();
    const inv = state.inventory || {};
    for (const recipe of state.recipes || []) {
      if (!recipe?.productKey) continue;
      const hasLow = (recipe.ingredients || []).some((ing) => {
        const item = inv[ing.inventoryClave];
        if (!item) return false;
        const stock = Number(item.stock) || 0;
        const minStock = Number(item.minStock) || 0;
        return stock <= 0 || (minStock > 0 && stock <= minStock);
      });
      if (hasLow) set.add(String(recipe.productKey));
    }
    return set;
  }, [state.recipes, state.inventory]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((prod) => {
      const matchCat = categoryFilter === 'TODOS' || prod.category === categoryFilter;
      const isSoldOut = Boolean(prod.soldOut);
      const matchFilter =
        filterMode === 'all' ||
        (filterMode === 'soldOut' && isSoldOut) ||
        (filterMode === 'available' && !isSoldOut && prod.saleEnabled) ||
        (filterMode === 'lowStock' && lowStockProductKeys.has(String(prod.key)));

      const matchQ =
        !q ||
        prod.name.toLowerCase().includes(q) ||
        prod.category.toLowerCase().includes(q) ||
        prod.key.toLowerCase().includes(q);

      return matchCat && matchFilter && matchQ;
    });
  }, [products, searchQuery, filterMode, categoryFilter, lowStockProductKeys]);

  const handleToggleSoldOut = (prod: SoftProduct) => {
    if (state.activeUser?.role !== 'admin') {
      notify('Solo el rol Administrador puede modificar disponibilidad y catálogo.', 'error');
      return;
    }
    const nextSoldOut = !prod.soldOut;
    setUpdatingKey(prod.key);

    const updatedProd: SoftProduct = {
      ...prod,
      soldOut: nextSoldOut,
    };

    const auditEntry: AuditLogEntry = {
      id: uid(),
      at: new Date().toISOString(),
      user: state.activeUser?.name || 'Cajero POS',
      action: nextStatusLabel(nextSoldOut),
      detail: `Producto "${prod.name}" (${prod.key}) marcado como ${nextSoldOut ? 'AGOTADO' : 'DISPONIBLE'} desde Control Rápido POS.`,
    };

    setState((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.key === prod.key ? updatedProd : p)),
      audit: [...prev.audit, auditEntry],
    }));

    if (firebaseUser) {
      void fsSaveProduct(
        updatedProd,
        firebaseUser,
        auditEntry,
        authorizedEmails,
        workspaceOwnerUid || firebaseUser.uid
      )
        .then(() => {
          notify(
            `"${prod.name}" ahora está ${nextSoldOut ? '🔴 Agotado' : '🟢 Disponible'}. Sincronizado en tiempo real.`,
            'confirmed'
          );
        })
        .catch((err) => {
          notify(
            `Error sincronizando en Firestore: ${err instanceof Error ? err.message : 'Error'}`,
            'error'
          );
        })
        .finally(() => {
          setUpdatingKey(null);
        });
    } else {
      setTimeout(() => {
        setUpdatingKey(null);
        notify(
          `"${prod.name}" ahora está ${nextSoldOut ? '🔴 Agotado' : '🟢 Disponible'} (modo local).`,
          'info'
        );
      }, 150);
    }
  };

  const nextStatusLabel = (soldOut: boolean) => (soldOut ? 'Producto Agotado en POS' : 'Producto Disponible en POS');

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Panel de control rápido de stock y agotados"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-fade-in"
    >
      <div className="w-full max-w-4xl max-h-[92vh] rounded-3xl bg-[#121214] border border-white/15 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-gradient-to-r from-[#1c1c20] to-[#121214]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#c8a84b]/15 border border-[#c8a84b]/30 flex items-center justify-center text-[#e8d090]">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-serif font-bold text-white tracking-wide">
                Control Rápido de Stock y Agotados
              </h2>
              <p className="text-xs text-[rgba(240,230,211,0.68)]">
                Actualiza la disponibilidad de la carta con un solo toque. Los cambios se reflejan al instante en la barra, cocina y menú digital.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {soldOutCount > 0 && (
              <span className="px-3 py-1 rounded-full bg-red-500/15 border border-red-500/30 text-red-400 text-xs font-bold inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                {soldOutCount} {soldOutCount === 1 ? 'agotado' : 'agotados'}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel rápido"
              className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filters & Search Toolbar */}
        <div className="p-4 border-b border-white/10 bg-[#161618] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Search Input */}
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[rgba(240,230,211,0.5)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar producto por nombre o clave..."
                aria-label="Buscar producto"
                className="w-full min-h-[42px] pl-10 pr-4 rounded-xl bg-[#0a0a0b] border border-white/10 text-white text-xs placeholder:text-[rgba(240,230,211,0.4)] focus:outline-none focus:border-[#c8a84b]"
              />
            </div>

            {/* Filter Mode Tabs */}
            <div className="flex items-center gap-1 bg-[#0a0a0b] p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  filterMode === 'all'
                    ? 'bg-[#c8a84b] text-[#121214] font-bold'
                    : 'text-[rgba(240,230,211,0.7)] hover:text-white'
                }`}
              >
                Todos ({products.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('soldOut')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1 ${
                  filterMode === 'soldOut'
                    ? 'bg-red-500 text-white font-bold'
                    : 'text-red-400 hover:text-red-300'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                Agotados ({soldOutCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('available')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1 ${
                  filterMode === 'available'
                    ? 'bg-emerald-600 text-white font-bold'
                    : 'text-emerald-400 hover:text-emerald-300'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Disponibles
              </button>
            </div>
          </div>

          {/* Categories Horizontal Scroll */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors border ${
                  categoryFilter === cat
                    ? 'bg-[#c8a84b]/20 border-[#c8a84b] text-[#e8d090]'
                    : 'bg-white/5 border-white/10 text-[rgba(240,230,211,0.7)] hover:bg-white/10'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Grid / List */}
        <div className="flex-1 p-4 overflow-y-auto space-y-2.5">
          {filteredProducts.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <Package className="w-12 h-12 text-[rgba(240,230,211,0.3)] mx-auto" />
              <p className="text-sm text-[rgba(240,230,211,0.6)]">
                No se encontraron productos con los filtros seleccionados.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredProducts.map((prod) => {
                const isSoldOut = Boolean(prod.soldOut);
                const isBusy = updatingKey === prod.key;

                return (
                  <div
                    key={prod.key}
                    className={`p-3.5 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                      isSoldOut
                        ? 'bg-red-500/10 border-red-500/40'
                        : 'bg-[#1a1a1e] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="text-2xl select-none pt-0.5">
                          {prod.emoji || '🍽️'}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-white truncate">
                            {prod.name}
                          </h3>
                          <div className="flex items-center gap-2 text-[11px] text-[rgba(240,230,211,0.65)] pt-0.5">
                            <span>{prod.category}</span>
                            <span>·</span>
                            <span className="font-mono text-[#e8d090]">
                              ${(prod.priceCents / 100).toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Status Badge */}
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider shrink-0 ${
                          isSoldOut
                            ? 'bg-red-500 text-white shadow-lg shadow-red-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        }`}
                      >
                        {isSoldOut ? 'Agotado' : 'Disponible'}
                      </span>
                    </div>

                    {/* 1-Tap Toggle Action Button */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleSoldOut(prod)}
                      className={`w-full min-h-[42px] px-4 py-2 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 shadow-md ${
                        isSoldOut
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          : 'bg-red-600/90 hover:bg-red-500 text-white'
                      }`}
                    >
                      {isBusy ? (
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : isSoldOut ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Marcar Disponible (1 Toque)</span>
                        </>
                      ) : (
                        <>
                          <Ban className="w-4 h-4" />
                          <span>Marcar Agotado (1 Toque)</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#161618] flex items-center justify-between text-xs text-[rgba(240,230,211,0.6)]">
          <span>Mostrando {filteredProducts.length} de {products.length} productos</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-medium transition-colors"
          >
            Cerrar Panel
          </button>
        </div>
      </div>
    </div>
  );
};
