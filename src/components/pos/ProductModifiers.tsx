import React from 'react';
import { Check } from 'lucide-react';
import type { ProductModifierGroup } from '../../types';
import { formatMoney } from '../../storage';
import {
  getEffectiveGroupBounds,
  toggleModifierOptionSelection,
  validateModifierSelections,
  type ModifierSelectionsMap,
} from '../../utils/productModifiers';

interface ProductModifiersProps {
  groups: ProductModifierGroup[];
  selections: ModifierSelectionsMap;
  onChange: (next: ModifierSelectionsMap) => void;
  showValidationErrors?: boolean;
}

export const ProductModifiers: React.FC<ProductModifiersProps> = ({
  groups,
  selections,
  onChange,
  showValidationErrors = false,
}) => {
  if (!groups || groups.length === 0) return null;

  return (
    <div className="space-y-4" data-testid="product-modifiers">
      {groups.map((group) => {
        const selectedIds = selections[group.id] || [];
        const { min, max } = getEffectiveGroupBounds(group);
        const groupValidation = validateModifierSelections([group], selections);
        const isMissing = showValidationErrors && groupValidation.missingGroups.length > 0;
        const isMultiple = group.type === 'multiple';

        const ruleText =
          group.type === 'single_required'
            ? 'Obligatorio · Elige 1'
            : group.type === 'single_optional'
            ? 'Opcional · Elige hasta 1'
            : min > 0
            ? `Elige ${min} a ${max}`
            : `Opcional · Máx. ${max}`;

        return (
          <fieldset
            key={group.id}
            className={`p-3.5 rounded-2xl border transition-colors ${
              isMissing
                ? 'bg-[#e05252]/10 border-[#e05252]/60'
                : 'bg-white/[0.03] border-white/10'
            }`}
          >
            <div className="flex items-baseline justify-between gap-2 mb-2.5">
              <legend className="font-semibold text-sm text-[#f0e6d3]">
                {group.label}
                {min > 0 && <span className="text-[#c8a84b] ml-1">*</span>}
              </legend>
              <span
                className={`text-[11px] font-medium ${
                  isMissing ? 'text-[#e05252] font-semibold' : 'text-[rgba(240,230,211,0.68)]'
                }`}
              >
                {ruleText}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {group.options.map((opt) => {
                const isSelected = selectedIds.includes(opt.id);
                const disabledMultipleCap = isMultiple && !isSelected && selectedIds.length >= max;

                return (
                  <button
                    key={opt.id}
                    type="button"
                    role={isMultiple ? 'checkbox' : 'radio'}
                    aria-checked={isSelected}
                    disabled={disabledMultipleCap}
                    onClick={() =>
                      onChange(toggleModifierOptionSelection(group, selections, opt.id))
                    }
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] disabled:opacity-45 ${
                      isSelected
                        ? 'bg-[#c8a84b]/18 border-[#c8a84b] text-[#f0e6d3] shadow-[0_0_0_1px_rgba(200,168,75,0.35)]'
                        : 'bg-[#0a0a0b]/60 border-white/10 text-[rgba(240,230,211,0.86)] hover:border-white/25 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-4 h-4 shrink-0 flex items-center justify-center border ${
                          isMultiple ? 'rounded' : 'rounded-full'
                        } ${
                          isSelected
                            ? 'bg-[#c8a84b] border-[#c8a84b] text-[#0a0a0b]'
                            : 'border-white/30 bg-transparent'
                        }`}
                        aria-hidden="true"
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span className="text-xs font-semibold truncate">{opt.name}</span>
                    </span>
                    <span
                      className={`text-xs tabular-nums shrink-0 ${
                        opt.priceCents > 0
                          ? 'text-[#e8d090] font-bold'
                          : 'text-[rgba(240,230,211,0.6)] font-medium'
                      }`}
                    >
                      {opt.priceCents > 0 ? `+${formatMoney(opt.priceCents)}` : 'Incluido'}
                    </span>
                  </button>
                );
              })}
            </div>

            {isMissing && (
              <p className="mt-2 text-xs text-[#e05252] font-medium">
                Selecciona una opción en &ldquo;{group.label}&rdquo; para continuar.
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
};
