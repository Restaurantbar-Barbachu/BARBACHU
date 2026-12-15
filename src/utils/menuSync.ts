import type {
  MenuItemData,
  MenuSectionConfig,
  MenuSectionData,
  ProductModifierGroup,
  SoftProduct,
} from '../types';
import { getDefaultModifierGroupsForMenuItem } from './productModifiers';

export const MENU_BASE_CHIPS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'espec', label: 'Especialidades' },
  { id: 'sec-platillos', label: 'Platillos' },
  { id: 'sec-hambur', label: 'Hamburguesas' },
  { id: 'sec-extras', label: 'Extras' },
  { id: 'sec-botana', label: 'Botana' },
  { id: 'sec-cecina', label: 'Cecina' },
  { id: 'sec-mich', label: 'Micheladas' },
  { id: 'sec-cerveza', label: 'Cerveza' },
  { id: 'sec-na', label: 'Sin alcohol' },
  { id: 'sec-nuevos', label: 'Nuevos' },
];

export type MenuQuickFilter = 'todos' | 'picante' | 'sin_alcohol' | 'cortes' | 'camarones';

export const MENU_QUICK_FILTERS: ReadonlyArray<{ id: MenuQuickFilter; label: string }> = [
  { id: 'todos', label: 'Todos' },
  { id: 'picante', label: 'Picante' },
  { id: 'sin_alcohol', label: 'Sin alcohol' },
  { id: 'cortes', label: 'Cortes' },
  { id: 'camarones', label: 'Camarones' },
];

/**
 * 1-to-1 mapping from public MenuItemData.id to SoftProduct.key.
 */
export const MENU_ITEM_TO_PRODUCT_KEY: Readonly<Record<string, string>> = {
  'esp-elote': '1420',
  'esp-salchicha': '726',
  'esp-alas': '707',
  'esp-boneles': '722',
  'plat-camarones-cajun': '509',
  'plat-ribeye': '603',
  'plat-newyork': '602',
  'plat-pechuga': '604',
  'ham-res': '801',
  'ham-pollo': '809',
  'ext-papa-dorada': '723',
  'ext-papa-salchicha': '724',
  'ext-papa-gajo': '717',
  'ext-papa-francesa': '716',
  'ext-dedos-queso': '714',
  'ext-aros-cebolla': '715',
  'ext-salchichas': '725',
  'bot-barbachu': '709',
  'bot-chica': '709',
  'bot-grande': '710',
  'cec-orden': '711',
  'cec-chica': '711',
  'cec-grande': '712',
  'mich-sencilla': '1701',
  'mich-barbachu': '225',
  'cerv-corona-extra': '102',
  'cerv-corona-ambar': '101',
  'cerv-victoria': '1513',
  'cerv-pacifico': '1514',
  'cerv-modelo-esp': '106',
  'cerv-modelo-negra': '107',
  'cerv-coronita-extra': '108',
  'cerv-coronita-ambar': '109',
  'cerv-cubeta-355': '112',
  'cerv-cubeta-210': '113',
  'prep-rusa-cerveza': '114',
  'prep-lim-vodka': '120',
  'prep-new-mix': '115',
  'prep-jack': '116',
  'na-rusa': '301',
  'na-pepsi': '308',
  'na-boing': '320',
  'na-agua': '305',
  'na-limonada': '119',
  'na-lim-frutos': '303',
  'na-corona-cero': '1516',
  'na-clamato': '128',
  'na-clamato-chico': '128',
  'na-clamato-grande': '727',
};

const DEFAULT_PRODUCT_KEYS = new Set<string>();
const DEFAULT_SOFT_NAME_BY_KEY = new Map<string, string>();
let catalogMetadataPromise: Promise<void> | null = null;

export function preloadDefaultCatalogMetadata(): Promise<void> {
  if (DEFAULT_PRODUCT_KEYS.size > 0) return Promise.resolve();
  if (!catalogMetadataPromise) {
    catalogMetadataPromise = import('../data/softRestaurantCatalog')
      .then(({ SOFT_PRODUCTS }) => {
        for (const p of SOFT_PRODUCTS) {
          DEFAULT_PRODUCT_KEYS.add(p.key);
          DEFAULT_SOFT_NAME_BY_KEY.set(p.key, p.name.trim().toLowerCase());
        }
      })
      .catch((err) => {
        catalogMetadataPromise = null;
        console.warn('No se pudo precargar el catálogo base:', err);
      });
  }
  return catalogMetadataPromise;
}
const MAPPED_LIVE_PRODUCT_KEYS = new Set(Object.values(MENU_ITEM_TO_PRODUCT_KEY));

const PAIRED_LARGE_VARIANT_KEY: Readonly<Record<string, { largeKey: string; optionId: string }>> = {
  'bot-barbachu': { largeKey: '710', optionId: 'grande' },
  'cec-orden': { largeKey: '712', optionId: 'grande-120g' },
  'na-clamato': { largeKey: '727', optionId: 'grande' },
};

export function formatMenuPrice(priceCents: number): string {
  const pesos = priceCents / 100;
  return Number.isInteger(pesos) ? `$${pesos}` : `$${pesos.toFixed(2)}`;
}

export function parseMenuPriceToCents(priceStr: string, priceCents?: number): number {
  if (typeof priceCents === 'number' && Number.isFinite(priceCents) && priceCents > 0) {
    return Math.round(priceCents);
  }
  const match = String(priceStr || '').replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return 0;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) : 0;
}

export function inferMenuItemStation(item: Pick<MenuItemData, 'group' | 'name'>): 'cocina' | 'barra' {
  const text = `${item.group || ''} ${item.name || ''}`.toLowerCase();
  if (
    /\b(cerveza|cervezas|michelada|micheladas|bebida|bebidas|sin alcohol|refresco|agua|limonada|clamato|copa|preparado|preparados|vodka|jack|mega|cubeta|cubetas)\b/.test(
      text
    )
  ) {
    return 'barra';
  }
  return 'cocina';
}

export const WHATSAPP_DELIVERY_FEE_MIN_CENTS = 2000;
export const WHATSAPP_DELIVERY_FEE_MAX_CENTS = 3000;

export interface DeliveryEstimateRange {
  subtotalCents: number;
  deliveryMinCents: number;
  deliveryMaxCents: number;
  estimatedMinCents: number;
  estimatedMaxCents: number;
}

export interface WhatsAppCartOrderLine {
  name: string;
  qty: number;
  unitPriceCents: number;
  modifiers?: ReadonlyArray<{ name: string; priceCents: number }>;
  note?: string;
}

export interface WhatsAppCartOrderInput {
  items: ReadonlyArray<WhatsAppCartOrderLine>;
  customerName: string;
  customerPhone: string;
  address: string;
  generalNote?: string;
}

export function calculateDeliveryEstimateRange(subtotalCents: number): DeliveryEstimateRange {
  const safeSubtotal = Math.max(0, Math.round(Number(subtotalCents) || 0));
  return {
    subtotalCents: safeSubtotal,
    deliveryMinCents: WHATSAPP_DELIVERY_FEE_MIN_CENTS,
    deliveryMaxCents: WHATSAPP_DELIVERY_FEE_MAX_CENTS,
    estimatedMinCents: safeSubtotal + WHATSAPP_DELIVERY_FEE_MIN_CENTS,
    estimatedMaxCents: safeSubtotal + WHATSAPP_DELIVERY_FEE_MAX_CENTS,
  };
}

export function validateWhatsAppCartOrder(input: {
  itemCount: number;
  customerName: string;
  customerPhone: string;
  address: string;
}): { valid: true; error: null } | { valid: false; error: string } {
  if (!Number.isFinite(input.itemCount) || input.itemCount <= 0) {
    return {
      valid: false,
      error: 'Agrega al menos un platillo o bebida a tu pedido antes de enviarlo por WhatsApp.',
    };
  }
  if (!input.customerName.trim()) {
    return {
      valid: false,
      error: 'Por favor escribe tu nombre para identificar tu pedido.',
    };
  }
  const phoneDigits = input.customerPhone.replace(/\D/g, '');
  if (!input.customerPhone.trim() || phoneDigits.length < 8) {
    return {
      valid: false,
      error: 'Ingresa un teléfono de contacto válido para confirmar tu envío.',
    };
  }
  if (!input.address.trim()) {
    return {
      valid: false,
      error: 'Ingresa la dirección y referencias de entrega a domicilio.',
    };
  }
  return { valid: true, error: null };
}

export const WHATSAPP_ORDER_MESSAGE_MAX_CHARS = 1800;

export function buildWhatsAppCartOrderMessage(input: WhatsAppCartOrderInput): string {
  const subtotalCents = input.items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.unitPriceCents)) * Math.max(1, Math.round(item.qty)),
    0
  );
  const estimate = calculateDeliveryEstimateRange(subtotalCents);

  // Delivery data and totals go first: they must never be the part lost
  // when a long order hits the message length limit.
  const headerLines: string[] = [
    'Hola Barbachu, quiero hacer un pedido a domicilio:',
    '',
    '*Servicio:* A domicilio',
    '',
    '*Datos de entrega:*',
    `Nombre: ${input.customerName.trim()}`,
    `Teléfono: ${input.customerPhone.trim()}`,
    `Dirección / Referencia: ${input.address.trim()}`,
  ];
  const cleanGeneralNote = input.generalNote?.trim();
  if (cleanGeneralNote) {
    headerLines.push(`Notas generales: ${cleanGeneralNote}`);
  }
  headerLines.push(
    '',
    `*Subtotal de productos:* ${formatMenuPrice(estimate.subtotalCents)} MXN`,
    `*Envío estimado (según zona):* ${formatMenuPrice(estimate.deliveryMinCents)} - ${formatMenuPrice(estimate.deliveryMaxCents)} MXN`,
    `*Total estimado:* ${formatMenuPrice(estimate.estimatedMinCents)} - ${formatMenuPrice(estimate.estimatedMaxCents)} MXN`,
    '(Total estimado: el restaurante confirma el costo exacto de envío según tu zona, precio final, disponibilidad y tiempo de entrega por WhatsApp.)',
    '',
    '*Productos:*'
  );

  const itemBlocks: string[] = [];
  for (const item of input.items) {
    const qty = Math.max(1, Math.round(item.qty));
    const lineCents = Math.max(0, Math.round(item.unitPriceCents)) * qty;
    const block = [`- ${qty}x ${item.name.trim()} (${formatMenuPrice(lineCents)} MXN)`];
    if (item.modifiers && item.modifiers.length > 0) {
      const modSummary = item.modifiers
        .map((m) =>
          m.priceCents > 0 ? `${m.name} (+${formatMenuPrice(m.priceCents)})` : m.name
        )
        .join(' · ');
      block.push(`  • Modificadores: ${modSummary}`);
    }
    const cleanItemNote = item.note?.trim();
    if (cleanItemNote) {
      block.push(`  • Nota: ${cleanItemNote}`);
    }
    itemBlocks.push(block.join('\n'));
  }

  const header = headerLines.join('\n');
  const full = [header, ...itemBlocks].join('\n');
  if (full.length <= WHATSAPP_ORDER_MESSAGE_MAX_CHARS) {
    return full;
  }

  // Compact form (product + qty + price, no modifiers/notes) keeps far
  // more of a long order visible; the omission is still stated visibly.
  const compactBlocks = input.items.map((item) => {
    const qty = Math.max(1, Math.round(item.qty));
    const lineCents = Math.max(0, Math.round(item.unitPriceCents)) * qty;
    return `- ${qty}x ${item.name.trim()} (${formatMenuPrice(lineCents)} MXN)`;
  });
  const compactNote = '(Pedido largo: modificadores y notas se confirman por WhatsApp.)';
  const compactFull = [header, ...compactBlocks, compactNote].join('\n');
  if (compactFull.length <= WHATSAPP_ORDER_MESSAGE_MAX_CHARS) {
    return compactFull;
  }

  // Long order: keep header (delivery + totals) intact, fit as many
  // product lines as possible, and say visibly what was omitted instead
  // of silently cutting the end of the message.
  const kept: string[] = [];
  let omitted = 0;
  for (const block of compactBlocks) {
    const marker = `… (pedido largo: faltan ${compactBlocks.length - kept.length} producto(s) en esta lista; el total estimado de arriba ya los incluye, por favor confírmalos por WhatsApp)`;
    const candidate = [header, ...kept, block, marker].join('\n');
    if (candidate.length <= WHATSAPP_ORDER_MESSAGE_MAX_CHARS) {
      kept.push(block);
    } else {
      omitted = compactBlocks.length - kept.length;
      break;
    }
  }
  if (omitted === 0) omitted = compactBlocks.length - kept.length;
  const marker = `… (pedido largo: faltan ${omitted} producto(s) en esta lista; el total estimado de arriba ya los incluye, por favor confírmalos por WhatsApp)`;
  const trimmed = [header, ...kept, marker].join('\n');
  // Header alone is short by construction; this guard only covers
  // pathological inputs (e.g. a multi-thousand-char address).
  return trimmed.length <= WHATSAPP_ORDER_MESSAGE_MAX_CHARS
    ? trimmed
    : trimmed.slice(0, WHATSAPP_ORDER_MESSAGE_MAX_CHARS - marker.length - 1) + '\n' + marker;
}

export const WHATSAPP_DIRECT_BASE_URL = 'https://wa.me/523314456850';
export const WHATSAPP_DIRECT_DEFAULT_URL =
  'https://wa.me/523314456850?text=Hola%2C%20quiero%20hacer%20un%20pedido%20a%20domicilio%20en%20Barbachu.';

export function buildWhatsAppCartOrderUrl(input: WhatsAppCartOrderInput): string {
  const msg = buildWhatsAppCartOrderMessage(input);
  return `${WHATSAPP_DIRECT_BASE_URL}?text=${encodeURIComponent(msg)}`;
}

export function buildWhatsAppOrderUrl(item?: Pick<MenuItemData, 'name' | 'price'> | null): string {
  if (!item) {
    return WHATSAPP_DIRECT_DEFAULT_URL;
  }
  const msg = `Hola Barbachu, tengo una consulta sobre: ${item.name} (${item.price} MXN)`;
  return `${WHATSAPP_DIRECT_BASE_URL}?text=${encodeURIComponent(msg)}`;
}

function mapSoftProductToLiveMenuItem(p: SoftProduct, sectionLabel?: string): MenuItemData {
  return {
    id: `live-${p.key}`,
    name: p.name,
    price: formatMenuPrice(p.priceCents),
    priceCents: p.priceCents,
    group: sectionLabel || p.category || 'Especiales',
    sub: p.description || p.category,
    desc: p.description || undefined,
    icon: p.emoji || undefined,
    soldOut: Boolean(p.soldOut),
    sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : undefined,
    sectionId: p.sectionId || undefined,
    productKey: p.key,
    modifierGroups:
      Array.isArray(p.modifierGroups) && p.modifierGroups.length > 0
        ? p.modifierGroups
        : getDefaultModifierGroupsForMenuItem(`live-${p.key}`, p.key),
  };
}

export function extractLiveNuevosItems(liveProducts: SoftProduct[]): MenuItemData[] {
  return liveProducts
    .filter(
      (p) =>
        (p.saleEnabled || p.soldOut) &&
        p.category !== 'MODIFICADORES' &&
        !DEFAULT_PRODUCT_KEYS.has(p.key) &&
        !MAPPED_LIVE_PRODUCT_KEYS.has(p.key) &&
        !p.sectionId
    )
    .sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999))
    .map((p) => mapSoftProductToLiveMenuItem(p));
}

function applyLiveSizeDiffIfNeeded(
  item: MenuItemData,
  baseMatch: SoftProduct,
  byKey: Map<string, SoftProduct>,
  baseModifierGroups: ProductModifierGroup[]
): ProductModifierGroup[] {
  if (Array.isArray(baseMatch.modifierGroups) && baseMatch.modifierGroups.length > 0) {
    return baseMatch.modifierGroups;
  }
  const paired = PAIRED_LARGE_VARIANT_KEY[item.id];
  if (!paired) return baseModifierGroups;
  const largeProd = byKey.get(paired.largeKey);
  if (!largeProd || largeProd.priceCents <= 0 || baseMatch.priceCents <= 0) {
    return baseModifierGroups;
  }
  const diff = Math.max(0, largeProd.priceCents - baseMatch.priceCents);
  return baseModifierGroups.map((g) => ({
    ...g,
    options: g.options.map((o) =>
      o.id === paired.optionId ? { ...o, priceCents: diff } : o
    ),
  }));
}

export function buildSyncedMenuSections(
  baseSections: MenuSectionData[],
  liveProducts: SoftProduct[],
  cachedNuevosItems: MenuItemData[] = [],
  liveSections: MenuSectionConfig[] = []
): MenuSectionData[] {
  const hasLiveSnapshot = liveProducts.length > 0;
  const hasSeededCatalogInSnapshot =
    hasLiveSnapshot && liveProducts.some((p) => DEFAULT_PRODUCT_KEYS.has(p.key));

  const byKey = new Map<string, SoftProduct>();
  for (const prod of liveProducts) {
    const cleanKey = String(prod.key || '').trim();
    if (cleanKey && !byKey.has(cleanKey)) {
      byKey.set(cleanKey, prod);
    }
  }

  const sectionConfigById = new Map<string, MenuSectionConfig>(
    liveSections.map((s) => [s.id, s])
  );

  const mapItem = (item: MenuItemData): MenuItemData | null => {
    const defaultGroups = getDefaultModifierGroupsForMenuItem(item.id, item.productKey);
    if (!hasLiveSnapshot) {
      return {
        ...item,
        modifierGroups:
          item.modifierGroups && item.modifierGroups.length > 0 ? item.modifierGroups : defaultGroups,
      };
    }

    const productKey = item.productKey || MENU_ITEM_TO_PRODUCT_KEY[item.id];
    if (!productKey) {
      return {
        ...item,
        modifierGroups:
          item.modifierGroups && item.modifierGroups.length > 0 ? item.modifierGroups : defaultGroups,
      };
    }

    const match = byKey.get(productKey);
    if (match) {
      if (!match.saleEnabled && !match.soldOut) {
        return null;
      }
      const nextGroups = applyLiveSizeDiffIfNeeded(item, match, byKey, defaultGroups);
      const liveName = (match.name || '').trim();
      const defaultSoftName = DEFAULT_SOFT_NAME_BY_KEY.get(productKey);
      const isUneditedSoftName = Boolean(
        defaultSoftName && liveName.toLowerCase() === defaultSoftName
      );
      return {
        ...item,
        productKey,
        name: liveName && !isUneditedSoftName ? liveName : item.name,
        desc: match.description !== undefined ? match.description : item.desc,
        sub: match.description !== undefined && match.description ? match.description : item.sub,
        icon: match.emoji !== undefined && match.emoji ? match.emoji : item.icon,
        soldOut: Boolean(match.soldOut),
        sortOrder: typeof match.sortOrder === 'number' ? match.sortOrder : item.sortOrder,
        price: match.priceCents > 0 ? formatMenuPrice(match.priceCents) : item.price,
        priceCents: match.priceCents > 0 ? match.priceCents : item.priceCents,
        modifierGroups: nextGroups,
      };
    }

    if (hasSeededCatalogInSnapshot && DEFAULT_PRODUCT_KEYS.has(productKey)) {
      return null;
    }

    return {
      ...item,
      modifierGroups:
        item.modifierGroups && item.modifierGroups.length > 0 ? item.modifierGroups : defaultGroups,
    };
  };

  // Products explicitly assigned to a known sectionId (created via Catalog CRUD)
  const extraProductsBySection = new Map<string, MenuItemData[]>();
  const baseMappedKeys = new Set<string>(Object.values(MENU_ITEM_TO_PRODUCT_KEY));
  for (const prod of liveProducts) {
    if (
      prod.sectionId &&
      (prod.saleEnabled || prod.soldOut) &&
      prod.category !== 'MODIFICADORES' &&
      !baseMappedKeys.has(prod.key)
    ) {
      const list = extraProductsBySection.get(prod.sectionId) || [];
      list.push(mapSoftProductToLiveMenuItem(prod, sectionConfigById.get(prod.sectionId)?.title));
      extraProductsBySection.set(prod.sectionId, list);
    }
  }

  const sortItems = (list: MenuItemData[]): MenuItemData[] =>
    [...list].sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));

  const updatedSections: MenuSectionData[] = baseSections
    .map((sec): MenuSectionData | null => {
      const cfg = sectionConfigById.get(sec.id);
      if (cfg && cfg.active === false) {
        return null;
      }
      const mappedDirect = hasLiveSnapshot
        ? sec.items.map(mapItem).filter((x): x is MenuItemData => x !== null)
        : sec.items.map((x) => mapItem(x)!);
      const extraInSection = extraProductsBySection.get(sec.id) || [];
      const combinedItems = sortItems([...mappedDirect, ...extraInSection]);

      const subcategories = sec.subcategories
        ?.map((sub) => ({
          ...sub,
          items: sortItems(
            hasLiveSnapshot
              ? sub.items.map(mapItem).filter((x): x is MenuItemData => x !== null)
              : sub.items.map((x) => mapItem(x)!)
          ),
        }))
        .filter((sub) => sub.items.length > 0);

      return {
        ...sec,
        title: cfg?.title || sec.title,
        part: cfg?.part ?? sec.part,
        note: cfg?.note ?? sec.note,
        sortOrder: cfg?.sortOrder ?? sec.sortOrder ?? 99,
        items: combinedItems,
        subcategories,
      };
    })
    .filter((sec): sec is MenuSectionData => sec !== null)
    .filter((sec) => sec.items.length > 0 || (sec.subcategories?.length ?? 0) > 0);

  const baseSectionIds = new Set(baseSections.map((s) => s.id));
  for (const cfg of liveSections) {
    if (baseSectionIds.has(cfg.id) || !cfg.active || cfg.id === 'sec-nuevos') continue;
    const assigned = sortItems(extraProductsBySection.get(cfg.id) || []);
    if (assigned.length === 0) continue;
    updatedSections.push({
      id: cfg.id,
      title: cfg.title,
      part: cfg.part,
      note: cfg.note,
      sortOrder: cfg.sortOrder,
      items: assigned,
    });
  }

  updatedSections.sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));

  const nuevosItems = hasLiveSnapshot ? extractLiveNuevosItems(liveProducts) : cachedNuevosItems;
  if (nuevosItems.length > 0) {
    updatedSections.push({
      id: 'sec-nuevos',
      title: 'Nuevos en Carta',
      part: 'Especiales del Día',
      sortOrder: 999,
      items: nuevosItems,
    });
  }

  return updatedSections;
}

export function matchesMenuItemFilter(
  item: MenuItemData,
  sectionTitle: string,
  searchQuery: string,
  quickFilter: MenuQuickFilter
): boolean {
  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const haystack = `${item.name} ${item.desc || ''} ${item.sub || ''} ${item.group || ''} ${sectionTitle}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  if (quickFilter === 'todos') return true;

  const text = `${item.name} ${item.desc || ''} ${item.sub || ''} ${item.group || ''} ${sectionTitle}`.toLowerCase();
  const tags = item.tags || [];

  if (quickFilter === 'picante') {
    return (
      tags.includes('picante') ||
      /aguachile|alas|boneles|elote|diabla|spicy|habanero|búfalo|bufalo|michelada|chile/.test(text)
    );
  }
  if (quickFilter === 'sin_alcohol') {
    return (
      tags.includes('sin_alcohol') ||
      /sin alcohol|s\/alcohol|clamato|refresco|agua|boing|limonada|corona cero/.test(text)
    );
  }
  if (quickFilter === 'cortes') {
    return tags.includes('cortes') || /rib eye|new york|cecina|pechuga/.test(text);
  }
  if (quickFilter === 'camarones') {
    return tags.includes('camarones') || /camar[oó]n|aguachile|botana barbachu/.test(text);
  }
  return true;
}
