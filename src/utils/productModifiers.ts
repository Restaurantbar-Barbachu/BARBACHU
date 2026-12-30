import type {
  MenuItemData,
  OrderItemModifier,
  ProductModifierGroup,
  ProductModifierOption,
  SoftProduct,
} from '../types';

export type ModifierSelectionsMap = Record<string, string[]>;

const MICHELADA_FLAVOR_GROUP: ProductModifierGroup = {
  id: 'sabor',
  label: 'Sabor',
  type: 'single_required',
  min: 1,
  max: 1,
  options: [
    { id: 'clamato', name: 'Clamato', priceCents: 0 },
    { id: 'mango', name: 'Mango', priceCents: 0 },
    { id: 'durazno', name: 'Durazno', priceCents: 0 },
    { id: 'pina', name: 'Piña', priceCents: 0 },
    { id: 'tamarindo', name: 'Tamarindo', priceCents: 0 },
  ],
};

const WINGS_SAUCE_GROUP: ProductModifierGroup = {
  id: 'salsa',
  label: 'Salsa',
  type: 'single_required',
  min: 1,
  max: 1,
  options: [
    { id: 'bbq', name: 'BBQ', priceCents: 0 },
    { id: 'bufalo', name: 'Búfalo', priceCents: 0 },
    { id: 'pimienta-limon', name: 'Pimienta Limón', priceCents: 0 },
    { id: 'parmesano', name: 'Parmesano', priceCents: 0 },
    { id: 'spicy', name: 'Spicy', priceCents: 0 },
    { id: 'mango-habanero', name: 'Mango Habanero', priceCents: 0 },
  ],
};

const HEAT_LEVEL_GROUP: ProductModifierGroup = {
  id: 'picante',
  label: 'Nivel de picante',
  type: 'single_required',
  min: 1,
  max: 1,
  options: [
    { id: 'poco-chile', name: 'Poco chile', priceCents: 0 },
    { id: 'picosas', name: 'Picosas', priceCents: 0 },
    { id: 'medio', name: '1/2', priceCents: 0 },
  ],
};

export const DEFAULT_MENU_MODIFIER_GROUPS: Readonly<Record<string, ProductModifierGroup[]>> = {
  'esp-elote': [
    {
      id: 'salsa',
      label: 'Salsa',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'pimienta', name: 'Pimienta', priceCents: 0 },
        { id: 'bufalo', name: 'Búfalo', priceCents: 0 },
        { id: 'aderezo-barbachu', name: 'Aderezo Barbachu', priceCents: 0 },
        { id: 'bbq', name: 'BBQ', priceCents: 0 },
      ],
    },
  ],
  'esp-alas': [
    {
      id: 'presentacion',
      label: 'Presentación',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'clasicas', name: 'Clásicas', priceCents: 0 },
        { id: 'mamalonas', name: 'Mamalonas', priceCents: 2500 },
      ],
    },
    WINGS_SAUCE_GROUP,
    HEAT_LEVEL_GROUP,
  ],
  'esp-boneles': [
    {
      id: 'presentacion',
      label: 'Presentación',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'clasicos', name: 'Clásicos', priceCents: 0 },
        { id: 'mamalones', name: 'Mamalones', priceCents: 1000 },
      ],
    },
    HEAT_LEVEL_GROUP,
  ],
  'plat-camarones-gusto': [
    {
      id: 'preparacion',
      label: 'Preparación',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'zarandeados', name: 'Zarandeados', priceCents: 0 },
        { id: 'diabla', name: 'Diabla', priceCents: 0 },
        { id: 'mantequilla', name: 'Mantequilla', priceCents: 0 },
        { id: 'ajillo', name: 'Ajillo', priceCents: 0 },
      ],
    },
  ],
  'plat-aguachile': [
    {
      id: 'tipo',
      label: 'Tipo',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'verde', name: 'Verde', priceCents: 0 },
        { id: 'rojo', name: 'Rojo', priceCents: 0 },
        { id: 'negro', name: 'Negro', priceCents: 0 },
      ],
    },
  ],
  'bot-alas': [WINGS_SAUCE_GROUP],
  'bot-barbachu': [
    {
      id: 'tamano',
      label: 'Tamaño',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'chica', name: 'Chica', priceCents: 0 },
        { id: 'grande', name: 'Grande', priceCents: 7500 },
      ],
    },
  ],
  'cec-orden': [
    {
      id: 'tamano',
      label: 'Tamaño',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'chica-50g', name: 'Chica (50g)', priceCents: 0 },
        { id: 'grande-120g', name: 'Grande (120g)', priceCents: 6500 },
      ],
    },
  ],
  'na-clamato': [
    {
      id: 'tamano',
      label: 'Tamaño',
      type: 'single_required',
      min: 1,
      max: 1,
      options: [
        { id: 'chico', name: 'Chico', priceCents: 0 },
        { id: 'grande', name: 'Grande', priceCents: 4000 },
      ],
    },
  ],
  'mich-sencilla': [MICHELADA_FLAVOR_GROUP],
  'mich-salchicha': [MICHELADA_FLAVOR_GROUP],
  'mich-camaron': [MICHELADA_FLAVOR_GROUP],
  'mich-cecina': [MICHELADA_FLAVOR_GROUP],
  'mich-barbachu': [MICHELADA_FLAVOR_GROUP],
};

export const DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS: Readonly<Record<string, ProductModifierGroup[]>> = {
  '1420': DEFAULT_MENU_MODIFIER_GROUPS['esp-elote'],
  '707': DEFAULT_MENU_MODIFIER_GROUPS['esp-alas'],
  '722': DEFAULT_MENU_MODIFIER_GROUPS['esp-boneles'],
  '709': DEFAULT_MENU_MODIFIER_GROUPS['bot-barbachu'],
  '711': DEFAULT_MENU_MODIFIER_GROUPS['cec-orden'],
  '128': DEFAULT_MENU_MODIFIER_GROUPS['na-clamato'],
  '1701': DEFAULT_MENU_MODIFIER_GROUPS['mich-sencilla'],
  '225': DEFAULT_MENU_MODIFIER_GROUPS['mich-barbachu'],
};

function cloneGroups(groups: ProductModifierGroup[]): ProductModifierGroup[] {
  return groups.map((g) => ({
    ...g,
    options: g.options.map((o) => ({ ...o })),
  }));
}

export function getDefaultModifierGroupsForMenuItem(
  menuItemId: string,
  productKey?: string
): ProductModifierGroup[] {
  if (DEFAULT_MENU_MODIFIER_GROUPS[menuItemId]) {
    return cloneGroups(DEFAULT_MENU_MODIFIER_GROUPS[menuItemId]);
  }
  if (productKey && DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS[productKey]) {
    return cloneGroups(DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS[productKey]);
  }
  return [];
}

export function resolveItemModifierGroups(
  item: Pick<MenuItemData, 'id' | 'productKey' | 'modifierGroups'>,
  liveProduct?: Pick<SoftProduct, 'key' | 'modifierGroups'> | null
): ProductModifierGroup[] {
  if (Array.isArray(liveProduct?.modifierGroups) && liveProduct.modifierGroups.length > 0) {
    return cloneGroups(liveProduct.modifierGroups);
  }
  if (Array.isArray(item.modifierGroups) && item.modifierGroups.length > 0) {
    return cloneGroups(item.modifierGroups);
  }
  return getDefaultModifierGroupsForMenuItem(item.id, item.productKey || liveProduct?.key);
}

/**
 * Resolves structured modifier groups for a POS catalog product:
 * uses explicit `product.modifierGroups` if assigned, otherwise falls back
 * to `DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS[product.key]`.
 */
export function resolveProductModifierGroups(
  product?: Pick<SoftProduct, 'key' | 'modifierGroups'> | null
): ProductModifierGroup[] {
  if (!product) return [];
  if (Array.isArray(product.modifierGroups) && product.modifierGroups.length > 0) {
    return cloneGroups(product.modifierGroups);
  }
  if (product.key && DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS[product.key]) {
    return cloneGroups(DEFAULT_PRODUCT_KEY_MODIFIER_GROUPS[product.key]);
  }
  return [];
}

export function getEffectiveGroupBounds(group: ProductModifierGroup): { min: number; max: number } {
  if (group.type === 'single_required') {
    return { min: 1, max: 1 };
  }
  if (group.type === 'single_optional') {
    return { min: 0, max: 1 };
  }
  const min = Math.max(0, Math.round(group.min ?? 0));
  const maxRaw = group.max ?? Math.max(1, group.options.length);
  const max = Math.max(min, Math.round(maxRaw));
  return { min, max };
}

export function toggleModifierOptionSelection(
  group: ProductModifierGroup,
  currentSelections: ModifierSelectionsMap,
  optionId: string
): ModifierSelectionsMap {
  const prev = currentSelections[group.id] || [];
  const { max } = getEffectiveGroupBounds(group);

  if (group.type === 'single_required') {
    return {
      ...currentSelections,
      [group.id]: [optionId],
    };
  }

  if (group.type === 'single_optional') {
    const alreadySelected = prev.includes(optionId);
    return {
      ...currentSelections,
      [group.id]: alreadySelected ? [] : [optionId],
    };
  }

  const exists = prev.includes(optionId);
  if (exists) {
    return {
      ...currentSelections,
      [group.id]: prev.filter((id) => id !== optionId),
    };
  }
  if (prev.length >= max) {
    return currentSelections;
  }
  return {
    ...currentSelections,
    [group.id]: [...prev, optionId],
  };
}

export function validateModifierSelections(
  groups: ProductModifierGroup[],
  selections: ModifierSelectionsMap
): { valid: boolean; missingGroups: ProductModifierGroup[]; overLimitGroups: ProductModifierGroup[] } {
  const missingGroups: ProductModifierGroup[] = [];
  const overLimitGroups: ProductModifierGroup[] = [];

  for (const group of groups) {
    const selectedIds = selections[group.id] || [];
    const validOptionIds = new Set(group.options.map((o) => o.id));
    const count = selectedIds.filter((id) => validOptionIds.has(id)).length;
    const { min, max } = getEffectiveGroupBounds(group);
    if (count < min) {
      missingGroups.push(group);
    }
    if (count > max) {
      overLimitGroups.push(group);
    }
  }

  return {
    valid: missingGroups.length === 0 && overLimitGroups.length === 0,
    missingGroups,
    overLimitGroups,
  };
}

export function flattenSelectedModifiers(
  groups: ProductModifierGroup[],
  selections: ModifierSelectionsMap
): OrderItemModifier[] {
  const out: OrderItemModifier[] = [];
  for (const group of groups) {
    const selectedIds = selections[group.id] || [];
    const byId = new Map<string, ProductModifierOption>(group.options.map((o) => [o.id, o]));
    for (const id of selectedIds) {
      const opt = byId.get(id);
      if (!opt) continue;
      out.push({
        name: `${group.label}: ${opt.name}`,
        priceCents: Math.max(0, Math.round(Number(opt.priceCents) || 0)),
      });
    }
  }
  return out;
}

export function calculateExtraModifiersCents(
  groups: ProductModifierGroup[],
  selections: ModifierSelectionsMap
): number {
  return flattenSelectedModifiers(groups, selections).reduce((sum, m) => sum + m.priceCents, 0);
}

export function calculateConfiguredUnitPriceCents(
  basePriceCents: number,
  groups: ProductModifierGroup[],
  selections: ModifierSelectionsMap
): number {
  return Math.max(0, Math.round(basePriceCents)) + calculateExtraModifiersCents(groups, selections);
}

export function buildCartEntryKey(
  itemId: string,
  modifiers: OrderItemModifier[],
  note: string = ''
): string {
  const modPart = modifiers
    .map((m) => `${m.name.trim().toLowerCase()}:${m.priceCents}`)
    .sort()
    .join('|');
  const notePart = note.trim().toLowerCase();
  return `${itemId}::${modPart}::${notePart}`;
}

export function normalizeProductModifierGroups(raw: unknown): ProductModifierGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: ProductModifierGroup[] = [];
  for (let gIdx = 0; gIdx < raw.length && groups.length < 8; gIdx++) {
    const g = raw[gIdx];
    if (!g || typeof g !== 'object') continue;
    const obj = g as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 60);
    if (!label) continue;
    const rawType = String(obj.type || 'single_required');
    const type: ProductModifierGroup['type'] =
      rawType === 'single_optional' || rawType === 'multiple' ? rawType : 'single_required';
    const rawOpts = Array.isArray(obj.options) ? obj.options : [];
    const options: ProductModifierOption[] = [];
    for (let oIdx = 0; oIdx < rawOpts.length && options.length < 20; oIdx++) {
      const o = rawOpts[oIdx];
      if (!o || typeof o !== 'object') continue;
      const oObj = o as Record<string, unknown>;
      const optName = String(oObj.name || '').trim().slice(0, 50);
      if (!optName) continue;
      const optId =
        String(oObj.id || '')
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '-')
          .slice(0, 48) || `opt-${oIdx + 1}`;
      const priceCents = Math.max(0, Math.min(1_000_000, Math.round(Number(oObj.priceCents) || 0)));
      options.push({ id: optId, name: optName, priceCents });
    }
    if (options.length === 0) continue;
    const id =
      String(obj.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '-')
        .slice(0, 48) || `grp-${gIdx + 1}`;
    const min =
      type === 'single_required'
        ? 1
        : type === 'single_optional'
        ? 0
        : Math.max(0, Math.min(options.length, Math.round(Number(obj.min) || 0)));
    const max =
      type === 'multiple'
        ? Math.max(min, Math.min(options.length, Math.round(Number(obj.max) || options.length)))
        : 1;
    groups.push({ id, label, type, min, max, options });
  }
  return groups;
}
