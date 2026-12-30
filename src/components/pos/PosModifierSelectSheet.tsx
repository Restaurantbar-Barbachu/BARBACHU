import React, { useEffect, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { OrderItemModifier, ProductModifierGroup } from '../../types';
import type { ModifierOption } from '../../utils/modifiers';
import { formatMoney } from '../../storage';
import {
  calculateExtraModifiersCents,
  flattenSelectedModifiers,
  validateModifierSelections,
  type ModifierSelectionsMap,
} from '../../utils/productModifiers';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { GlassSurface, IconButton } from '../ui';
import { ProductModifiers } from './ProductModifiers';

interface PosModifierSelectSheetProps {
  open: boolean;
  mode: 'add' | 'edit';
  productName: string;
  basePriceCents: number;
  structuredGroups: ProductModifierGroup[];
  legacyModifiers: ModifierOption[];
  initialStructuredSelections?: ModifierSelectionsMap;
  initialLegacySelection?: Record<string, boolean>;
  initialNote?: string;
  onConfirm: (payload: {
    modifiers: OrderItemModifier[];
    note: string;
    legacySelection: Record<string, boolean>;
  }) => void;
  onClose: () => void;
}

/**
 * Strictly read-only modifier selection sheet for the POS comandero.
 * Waiters and cashiers can pick required/optional modifiers and add a short
 * kitchen note, with zero create/edit/delete admin controls.
 */
export const PosModifierSelectSheet: React.FC<PosModifierSelectSheetProps> = ({
  open,
  mode,
  productName,
  basePriceCents,
  structuredGroups,
  legacyModifiers,
  initialStructuredSelections,
  initialLegacySelection,
  initialNote = '',
  onConfirm,
  onClose,
}) => {
  const [groupSelections, setGroupSelections] = useState<ModifierSelectionsMap>({});
  const [legacySelected, setLegacySelected] = useState<Record<string, boolean>>({});
  const [kitchenNote, setKitchenNote] = useState<string>('');
  const [legacySearch, setLegacySearch] = useState<string>('');
  const [showValidation, setShowValidation] = useState<boolean>(false);

  useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) return;
    setGroupSelections(initialStructuredSelections || {});
    setLegacySelected(initialLegacySelection || {});
    setKitchenNote(initialNote || '');
    setLegacySearch('');
    setShowValidation(false);
  }, [open, productName, initialNote, initialLegacySelection, initialStructuredSelections]);

  const hasStructured = structuredGroups.length > 0;

  const validation = useMemo(
    () => validateModifierSelections(structuredGroups, groupSelections),
    [structuredGroups, groupSelections]
  );

  const structuredExtraCents = useMemo(
    () => calculateExtraModifiersCents(structuredGroups, groupSelections),
    [structuredGroups, groupSelections]
  );

  const legacyExtraCents = useMemo(() => {
    return legacyModifiers.reduce((sum, m) => {
      return legacySelected[m.id] ? sum + Math.max(0, m.priceCents) : sum;
    }, 0);
  }, [legacyModifiers, legacySelected]);

  const visibleLegacyModifiers = useMemo(() => {
    const q = legacySearch.trim().toLocaleLowerCase('es-MX');
    if (!q) return legacyModifiers;
    return legacyModifiers.filter((m) => m.name.toLocaleLowerCase('es-MX').includes(q));
  }, [legacyModifiers, legacySearch]);

  const selectedLegacyCount = useMemo(
    () => legacyModifiers.filter((m) => legacySelected[m.id]).length,
    [legacyModifiers, legacySelected]
  );

  const unitTotalCents = basePriceCents + structuredExtraCents + legacyExtraCents;

  if (!open) return null;

  const handleSubmit = () => {
    if (hasStructured && !validation.valid) {
      setShowValidation(true);
      return;
    }
    const structuredMods = flattenSelectedModifiers(structuredGroups, groupSelections);
    const legacyMods: OrderItemModifier[] = legacyModifiers
      .filter((m) => legacySelected[m.id])
      .map((m) => ({
        name: m.name,
        priceCents: Math.max(0, m.priceCents),
      }));

    // Deduplicate identical names (case-insensitive)
    const seen = new Set<string>();
    const combined: OrderItemModifier[] = [];
    for (const mod of [...structuredMods, ...legacyMods]) {
      const key = mod.name.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(mod);
    }

    onConfirm({
      modifiers: combined,
      note: kitchenNote.trim().slice(0, 120),
      legacySelection: legacySelected,
    });
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 ios-scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-mod-sheet-title"
      data-testid="pos-modifier-select-sheet"
    >
      <GlassSurface
        variant="sheet"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
        className="w-full max-w-lg sm:rounded-sheet max-h-[90dvh] flex flex-col overflow-hidden text-left border border-separator-strong"
      >
        {/* Header */}
        <div className="shrink-0 px-5 pt-3 pb-3.5 border-b border-separator">
          <div className="w-10 h-1 rounded-full bg-separator-strong mx-auto mb-3 sm:hidden" aria-hidden="true" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3
                id="pos-mod-sheet-title"
                className="font-serif font-bold text-xl text-label-primary tracking-[-0.02em] truncate"
              >
                {productName}
              </h3>
              <p className="text-xs text-label-secondary mt-0.5 tabular-nums">
                Base: {formatMoney(basePriceCents)}
                {structuredExtraCents + legacyExtraCents > 0 && (
                  <> · Extras: +{formatMoney(structuredExtraCents + legacyExtraCents)}</>
                )}
              </p>
            </div>
            <IconButton
              aria-label="Cerrar selector de modificadores"
              onClick={onClose}
              className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0"
            >
              <X className="w-4 h-4" />
            </IconButton>
          </div>
        </div>

        {/* Scrollable read-only options body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {hasStructured && (
            <ProductModifiers
              groups={structuredGroups}
              selections={groupSelections}
              onChange={(next) => {
                setGroupSelections(next);
                if (showValidation) {
                  setShowValidation(false);
                }
              }}
              showValidationErrors={showValidation}
            />
          )}

          {legacyModifiers.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-label-primary">
                  Extras Disponibles ({visibleLegacyModifiers.length})
                </h4>
                {selectedLegacyCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setLegacySelected({})}
                    className="text-xs font-semibold text-danger hover:underline min-h-[32px]"
                  >
                    Limpiar extras ({selectedLegacyCount})
                  </button>
                )}
              </div>

              {legacyModifiers.length > 6 && (
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-label-tertiary pointer-events-none" />
                  <input
                    type="text"
                    value={legacySearch}
                    onChange={(e) => setLegacySearch(e.target.value)}
                    placeholder="Buscar extra o ingrediente..."
                    aria-label="Buscar extra o ingrediente"
                    className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-inner bg-surface-bg/70 border border-separator text-sm text-label-primary placeholder:text-label-tertiary focus:outline-none focus:border-accent"
                  />
                  {legacySearch && (
                    <button
                      type="button"
                      onClick={() => setLegacySearch('')}
                      aria-label="Limpiar búsqueda de extras"
                      className="w-9 h-9 rounded-full flex items-center justify-center text-label-tertiary hover:text-label-primary absolute right-1 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {visibleLegacyModifiers.length === 0 ? (
                  <p className="sm:col-span-2 py-4 text-center text-xs text-label-tertiary">
                    No hay extras que coincidan con &ldquo;{legacySearch}&rdquo;.
                  </p>
                ) : (
                  visibleLegacyModifiers.map((mod) => {
                    const isSelected = Boolean(legacySelected[mod.id]);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        onClick={() =>
                          setLegacySelected((prev) => ({ ...prev, [mod.id]: !prev[mod.id] }))
                        }
                        className={`min-h-[44px] px-3 py-2 rounded-inner border text-left flex items-center justify-between gap-2 transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] ${
                          isSelected
                            ? 'bg-accent/18 border-accent text-label-primary'
                            : 'bg-surface-bg/65 border-separator text-label-secondary hover:border-separator-strong hover:text-label-primary'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded shrink-0 flex items-center justify-center border ${
                              isSelected
                                ? 'bg-accent border-accent text-label-inverse'
                                : 'border-separator-strong bg-transparent'
                            }`}
                            aria-hidden="true"
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <span className="text-xs font-semibold truncate">{mod.name}</span>
                        </span>
                        <span
                          className={`text-xs tabular-nums shrink-0 ${
                            mod.priceCents > 0
                              ? 'text-accent-bright font-bold'
                              : 'text-label-tertiary font-medium'
                          }`}
                        >
                          {mod.priceCents > 0 ? `+${formatMoney(mod.priceCents)}` : 'Incluido'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {!hasStructured && legacyModifiers.length === 0 && (
            <p className="py-4 text-center text-xs text-label-secondary">
              Este producto no tiene modificadores asignados. Puedes agregar una nota para cocina.
            </p>
          )}

          {/* Optional free-text kitchen note */}
          <div className="space-y-1.5">
            <label
              htmlFor="pos-mod-kitchen-note"
              className="block text-xs font-semibold text-label-primary"
            >
              Nota para cocina o barra (opcional)
            </label>
            <input
              id="pos-mod-kitchen-note"
              type="text"
              maxLength={120}
              value={kitchenNote}
              onChange={(e) => setKitchenNote(e.target.value)}
              placeholder="Ej. Sin cebolla, salsa aparte, poco picante..."
              className="w-full min-h-[44px] px-3.5 py-2 rounded-inner bg-surface-bg/70 border border-separator text-sm text-label-primary placeholder:text-label-tertiary focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Sticky action footer */}
        <div className="shrink-0 px-5 pt-3 pb-[calc(16px+env(safe-area-inset-bottom,0px))] border-t border-separator bg-surface-glass-deep space-y-2.5">
          {hasStructured && !validation.valid && (
            <p className="text-xs text-danger font-medium" role="status">
              Falta seleccionar: {validation.missingGroups.map((g) => g.label).join(', ')}
            </p>
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-4 rounded-inner bg-surface-elevated-2/80 hover:bg-surface-elevated-2 text-label-primary font-semibold text-sm transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={hasStructured && !validation.valid}
              onClick={handleSubmit}
              data-testid="pos-mod-confirm-btn"
              className="flex-1 min-h-[48px] px-4 rounded-inner bg-accent hover:bg-accent-bright disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.99] text-label-inverse font-bold text-sm flex items-center justify-between gap-2 transition-[background-color,transform,opacity] duration-150"
            >
              <span>{mode === 'edit' ? 'Guardar Cambios' : 'Agregar a Comanda'}</span>
              <span className="tabular-nums font-bold">{formatMoney(unitTotalCents)}</span>
            </button>
          </div>
        </div>
      </GlassSurface>
    </div>
  );
};
