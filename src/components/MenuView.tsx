import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  MapPin,
  Minus,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { RESTAURANT_MENU_SECTIONS } from '../data/restaurantMenu';
import {
  DigitalMenuOrder,
  DigitalMenuServiceType,
  MenuItemData,
  MenuSectionConfig,
  OrderItem,
  OrderItemModifier,
  SoftProduct,
} from '../types';
import { BarbachuLogo } from './BarbachuLogo';
import { ProductModifiers } from './ProductModifiers';
import { OrderStatusView } from './OrderStatusView';
import { testConnection } from '../lib/firebase';
import {
  fsSubmitDigitalMenuOrder,
  subscribePublicMenuProducts,
  subscribePublicMenuSections,
} from '../lib/firestoreSync';
import { notifyServiceWorkerMenuOrder } from '../lib/pushNotifications';
import { formatMoney } from '../storage';
import { PWAInstallButton } from './PwaControls';
import { SwipeToDeleteRow } from './SwipeToDeleteRow';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { setActiveOrderDraftState } from '../utils/swUpdate';
import {
  buildSyncedMenuSections,
  buildWhatsAppOrderUrl,
  extractLiveNuevosItems,
  inferMenuItemStation,
  matchesMenuItemFilter,
  MENU_BASE_CHIPS,
  MENU_ITEM_TO_PRODUCT_KEY,
  MENU_QUICK_FILTERS,
  parseMenuPriceToCents,
  preloadDefaultCatalogMetadata,
  type MenuQuickFilter,
} from '../utils/menuSync';
import {
  buildCartEntryKey,
  calculateConfiguredUnitPriceCents,
  calculateExtraModifiersCents,
  flattenSelectedModifiers,
  resolveItemModifierGroups,
  validateModifierSelections,
  type ModifierSelectionsMap,
} from '../utils/productModifiers';

interface MenuViewProps {
  onSwitchToPos?: () => void;
}

interface MenuCartEntry {
  entryKey: string;
  item: MenuItemData;
  qty: number;
  basePriceCents: number;
  extraCents: number;
  modifiers: OrderItemModifier[];
  note: string;
  station: 'cocina' | 'barra';
  productKey: string;
}

interface TrackedOrderSnapshot {
  orderId: string;
  summary: {
    folio: string;
    customerName: string;
    service: DigitalMenuServiceType;
    tableOrLocation: string;
    totalCents: number;
    itemCount: number;
  };
}

const NUEVOS_CACHE_KEY = 'barbachu_menu_nuevos_cache_v1';
const LAST_ORDER_TRACK_KEY = 'barbachu_last_order_status_v1';

function loadCachedNuevos(): MenuItemData[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(NUEVOS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadTrackedOrder(): TrackedOrderSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_ORDER_TRACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.orderId === 'string' && parsed.orderId) {
      return parsed as TrackedOrderSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}

function saveTrackedOrder(snapshot: TrackedOrderSnapshot | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (snapshot) {
      window.localStorage.setItem(LAST_ORDER_TRACK_KEY, JSON.stringify(snapshot));
    } else {
      window.localStorage.removeItem(LAST_ORDER_TRACK_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function resolveDisplayEmoji(item: MenuItemData): string {
  if (item.icon && item.icon.trim()) return item.icon;
  return inferMenuItemStation(item) === 'barra' ? '🍺' : '🍽️';
}

export const MenuView: React.FC<MenuViewProps> = ({ onSwitchToPos }) => {
  const [selectedItem, setSelectedItem] = useState<MenuItemData | null>(null);
  const [sheetQty, setSheetQty] = useState<number>(1);
  const [modifierSelections, setModifierSelections] = useState<ModifierSelectionsMap>({});
  const [sheetItemNote, setSheetItemNote] = useState<string>('');
  const [showModifierValidation, setShowModifierValidation] = useState<boolean>(false);

  const [activeChip, setActiveChip] = useState<string>('espec');
  const [isBarStuck, setIsBarStuck] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [quickFilter, setQuickFilter] = useState<MenuQuickFilter>('todos');

  const [liveProducts, setLiveProducts] = useState<SoftProduct[]>([]);
  const [liveSections, setLiveSections] = useState<MenuSectionConfig[]>([]);
  const [cachedNuevos, setCachedNuevos] = useState<MenuItemData[]>(() => loadCachedNuevos());

  const [cartEntries, setCartEntries] = useState<MenuCartEntry[]>([]);
  const [isCartOpen, setIsCartOpen] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [orderService, setOrderService] = useState<DigitalMenuServiceType>('mesa');
  const [tableOrLocation, setTableOrLocation] = useState<string>('Mesa 1');
  const [orderNote, setOrderNote] = useState<string>('');
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [trackedOrder, setTrackedOrder] = useState<TrackedOrderSnapshot | null>(() => loadTrackedOrder());
  const [viewMode, setViewMode] = useState<'menu' | 'status'>('menu');

  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  useDialogA11y(Boolean(selectedItem), () => setSelectedItem(null));
  useDialogA11y(isCartOpen, () => setIsCartOpen(false));

  useEffect(() => {
    if (selectedItem) {
      setSheetQty(1);
      setModifierSelections({});
      setSheetItemNote('');
      setShowModifierValidation(false);
    }
  }, [selectedItem]);

  const [catalogMetadataReady, setCatalogMetadataReady] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void preloadDefaultCatalogMetadata().then(() => {
      if (active) setCatalogMetadataReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void testConnection();
    const unsubProducts = subscribePublicMenuProducts((products) => {
      setLiveProducts(products);
      const nextNuevos = extractLiveNuevosItems(products);
      setCachedNuevos(nextNuevos);
      try {
        if (nextNuevos.length > 0) {
          window.localStorage.setItem(NUEVOS_CACHE_KEY, JSON.stringify(nextNuevos));
        } else {
          window.localStorage.removeItem(NUEVOS_CACHE_KEY);
        }
      } catch {
        // Ignore storage quota errors
      }
    });
    const unsubSections = subscribePublicMenuSections((sections) => {
      setLiveSections(sections);
    });
    return () => {
      unsubProducts();
      unsubSections();
    };
  }, []);

  useEffect(() => {
    setActiveOrderDraftState({ hasActiveCart: cartEntries.length > 0 });
    return () => {
      setActiveOrderDraftState({ hasActiveCart: false });
    };
  }, [cartEntries.length]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const liveByKey = useMemo(() => {
    const map = new Map<string, SoftProduct>();
    for (const prod of liveProducts) {
      if (prod.key && !map.has(prod.key)) {
        map.set(prod.key, prod);
      }
    }
    return map;
  }, [liveProducts]);

  const menuSections = useMemo(
    () => buildSyncedMenuSections(RESTAURANT_MENU_SECTIONS, liveProducts, cachedNuevos, liveSections),
    [liveProducts, cachedNuevos, liveSections, catalogMetadataReady]
  );

  const filteredMenuSections = useMemo(() => {
    const hasFilter = searchQuery.trim().length > 0 || quickFilter !== 'todos';
    if (!hasFilter) return menuSections;

    return menuSections
      .map((sec) => {
        const direct = sec.items.filter((it) =>
          matchesMenuItemFilter(it, sec.title, searchQuery, quickFilter)
        );
        const subs = sec.subcategories
          ?.map((sub) => ({
            ...sub,
            items: sub.items.filter((it) =>
              matchesMenuItemFilter(it, `${sec.title} ${sub.caption}`, searchQuery, quickFilter)
            ),
          }))
          .filter((sub) => sub.items.length > 0);
        return {
          ...sec,
          items: direct,
          subcategories: subs,
        };
      })
      .filter((sec) => sec.items.length > 0 || (sec.subcategories?.length ?? 0) > 0);
  }, [menuSections, searchQuery, quickFilter]);

  const chips = useMemo(() => {
    const baseLabelById = new Map(MENU_BASE_CHIPS.map((c) => [c.id, c.label]));
    const visible = filteredMenuSections.map((sec) => ({
      id: sec.id,
      label: baseLabelById.get(sec.id) || sec.title,
    }));
    return visible.length > 0 ? visible : MENU_BASE_CHIPS;
  }, [filteredMenuSections]);

  const getStickyHeaderOffset = () => {
    const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 58;
    const navHeight = navRef.current?.getBoundingClientRect().height ?? 58;
    return Math.ceil(headerHeight + navHeight + 16);
  };

  useEffect(() => {
    if (viewMode !== 'menu') return;
    const handleScroll = () => {
      setIsBarStuck(window.scrollY > 180);

      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;
      if (atBottom && chips.length > 0) {
        setActiveChip(chips[chips.length - 1].id);
        return;
      }

      const threshold = getStickyHeaderOffset() + 24;
      let currentId = chips[0]?.id || 'espec';
      for (const chip of chips) {
        const el = document.getElementById(chip.id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= threshold) {
            currentId = chip.id;
          }
        }
      }
      setActiveChip(currentId);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [chips, viewMode]);

  const handleScrollToSection = (id: string) => {
    setActiveChip(id);
    const chipEl = document.getElementById(`chip-${id}`);
    const navEl = navRef.current;
    if (chipEl && navEl) {
      const targetLeft =
        chipEl.offsetLeft - navEl.clientWidth / 2 + chipEl.clientWidth / 2;
      navEl.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
    }

    const el = document.getElementById(id);
    if (el) {
      const yOffset = -getStickyHeaderOffset();
      const y = el.getBoundingClientRect().top + window.scrollY + yOffset;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
  };

  const getWhatsAppUrl = (item?: MenuItemData) => buildWhatsAppOrderUrl(item);

  const cartItemsCount = useMemo(
    () => cartEntries.reduce((sum, entry) => sum + entry.qty, 0),
    [cartEntries]
  );

  const cartTotalCents = useMemo(
    () =>
      cartEntries.reduce(
        (sum, entry) => sum + (entry.basePriceCents + entry.extraCents) * entry.qty,
        0
      ),
    [cartEntries]
  );

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3200);
  };

  const selectedModifierGroups = useMemo(() => {
    if (!selectedItem) return [];
    const pKey =
      selectedItem.productKey ||
      MENU_ITEM_TO_PRODUCT_KEY[selectedItem.id] ||
      (selectedItem.id.startsWith('live-') ? selectedItem.id.slice(5) : undefined);
    return resolveItemModifierGroups(selectedItem, pKey ? liveByKey.get(pKey) : undefined);
  }, [selectedItem, liveByKey]);

  const selectedValidation = useMemo(
    () => validateModifierSelections(selectedModifierGroups, modifierSelections),
    [selectedModifierGroups, modifierSelections]
  );

  const selectedBasePriceCents = selectedItem
    ? parseMenuPriceToCents(selectedItem.price, selectedItem.priceCents)
    : 0;

  const selectedUnitPriceCents = useMemo(
    () =>
      calculateConfiguredUnitPriceCents(
        selectedBasePriceCents,
        selectedModifierGroups,
        modifierSelections
      ),
    [selectedBasePriceCents, selectedModifierGroups, modifierSelections]
  );

  const handleAddToCart = (item: MenuItemData, qty: number) => {
    if (item.soldOut) return;
    if (!selectedValidation.valid) {
      setShowModifierValidation(true);
      return;
    }

    const basePriceCents = parseMenuPriceToCents(item.price, item.priceCents);
    if (basePriceCents <= 0) return;
    const rawLiveKey = item.id.startsWith('live-') ? item.id.slice(5) : '';
    const productKey = item.productKey || MENU_ITEM_TO_PRODUCT_KEY[item.id] || rawLiveKey || item.id;
    const station = inferMenuItemStation(item);

    const modifiers = flattenSelectedModifiers(selectedModifierGroups, modifierSelections);
    const extraCents = calculateExtraModifiersCents(selectedModifierGroups, modifierSelections);
    const cleanNote = sheetItemNote.trim().slice(0, 120);
    const entryKey = buildCartEntryKey(item.id, modifiers, cleanNote);

    setSubmitError(null);
    setCartEntries((prev) => {
      const idx = prev.findIndex((e) => e.entryKey === entryKey);
      if (idx >= 0) {
        return prev.map((e, i) => (i === idx ? { ...e, qty: Math.min(20, e.qty + qty) } : e));
      }
      return [
        ...prev,
        {
          entryKey,
          item,
          qty: Math.max(1, qty),
          basePriceCents,
          extraCents,
          modifiers,
          note: cleanNote,
          station,
          productKey,
        },
      ];
    });
    setSelectedItem(null);
    showToast(`${qty}× ${item.name} agregado a tu pedido`);
  };

  const handleUpdateCartEntryQty = (entryKey: string, delta: number) => {
    setCartEntries((prev) =>
      prev
        .map((e) => (e.entryKey === entryKey ? { ...e, qty: e.qty + delta } : e))
        .filter((e) => e.qty > 0)
    );
  };

  const handleUpdateCartEntryNote = (entryKey: string, note: string) => {
    const clean = note.slice(0, 120);
    setCartEntries((prev) =>
      prev.map((e) => (e.entryKey === entryKey ? { ...e, note: clean } : e))
    );
  };

  const handleRemoveCartEntry = (entryKey: string) => {
    setCartEntries((prev) => prev.filter((e) => e.entryKey !== entryKey));
  };

  const handleSubmitDigitalOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingOrder || cartEntries.length === 0) return;
    const cleanName = customerName.trim();
    if (!cleanName) {
      setSubmitError('Por favor escribe tu nombre para identificar el pedido.');
      return;
    }
    if (orderService === 'domicilio') {
      if (!customerPhone.trim()) {
        setSubmitError('Ingresa un teléfono de contacto para envío a domicilio.');
        return;
      }
      if (!tableOrLocation.trim()) {
        setSubmitError('Ingresa la dirección o referencia de entrega.');
        return;
      }
    }

    const orderItems: OrderItem[] = cartEntries.map((entry, idx) => ({
      key: entry.productKey,
      name: entry.item.name,
      priceCents: entry.basePriceCents,
      qty: entry.qty,
      note: entry.note.trim(),
      ...(entry.modifiers.length > 0 ? { modifiers: entry.modifiers } : {}),
      lineId: `${entry.productKey}-${idx}`,
      station: entry.station,
      itemStatus: 'pending',
    }));

    const resolvedLocation =
      orderService === 'para_llevar'
        ? 'Mostrador'
        : tableOrLocation.trim() || (orderService === 'mesa' ? 'Mesa 1' : 'Domicilio');

    const totalItemsCount = cartEntries.reduce((sum, entry) => sum + entry.qty, 0);

    setSubmittingOrder(true);
    setSubmitError(null);
    try {
      const created: DigitalMenuOrder = await fsSubmitDigitalMenuOrder({
        customerName: cleanName,
        customerPhone: customerPhone.trim() || undefined,
        service: orderService,
        tableOrLocation: resolvedLocation,
        note: orderNote.trim() || undefined,
        items: orderItems,
        totalCents: cartTotalCents,
      });
      await notifyServiceWorkerMenuOrder(created).catch(() => undefined);

      const snapshot: TrackedOrderSnapshot = {
        orderId: created.id,
        summary: {
          folio: created.id.slice(-6).toUpperCase(),
          customerName: created.customerName,
          service: created.service,
          tableOrLocation: created.tableOrLocation,
          totalCents: created.totalCents,
          itemCount: totalItemsCount,
        },
      };
      setTrackedOrder(snapshot);
      saveTrackedOrder(snapshot);
      setCartEntries([]);
      setOrderNote('');
      setIsCartOpen(false);
      setViewMode('status');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSubmitError(
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo enviar tu pedido. Intenta de nuevo o usa WhatsApp.'
      );
    } finally {
      setSubmittingOrder(false);
    }
  };

  const renderCartFormBody = (context: 'sidebar' | 'modal') => {
    if (cartEntries.length === 0) {
      return (
        <div className="py-8 text-center space-y-3">
          <div className="w-11 h-11 mx-auto rounded-full bg-[#c8a84b]/12 border border-[#c8a84b]/30 text-[#c8a84b] flex items-center justify-center">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <p className="text-xs text-[rgba(240,230,211,0.78)] leading-relaxed px-2">
            Toca cualquier platillo o bebida de la carta para personalizarlo y armar tu pedido digital.
          </p>
          <a
            href={getWhatsAppUrl()}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center justify-center min-h-[42px] px-4 rounded-xl bg-[#25d366]/15 hover:bg-[#25d366]/25 border border-[#25d366]/40 text-[#25d366] font-bold text-xs transition-colors"
          >
            ¿Prefieres atención por chat? WhatsApp
          </a>
        </div>
      );
    }

    return (
      <form onSubmit={(e) => void handleSubmitDigitalOrder(e)} className="space-y-4">
        {context === 'modal' && (
          <p className="sm:hidden text-[11px] text-[rgba(240,230,211,0.72)]">
            Desliza un artículo a la izquierda para eliminarlo rápidamente.
          </p>
        )}

        <div
          className={`space-y-2 overflow-y-auto pr-1 ${
            context === 'sidebar' ? 'max-h-[280px]' : 'max-h-40'
          }`}
        >
          {cartEntries.map((entry) => {
            const lineCents = (entry.basePriceCents + entry.extraCents) * entry.qty;
            const rowCard = (
              <div className="p-3 rounded-2xl bg-[#18191d] border border-white/10 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-white leading-snug">
                      {entry.item.name}
                    </div>
                    {entry.modifiers.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-[11px] text-[rgba(240,230,211,0.78)]">
                        {entry.modifiers.map((m, idx) => (
                          <li key={`${entry.entryKey}-m-${idx}`}>
                            + {m.name}
                            {m.priceCents > 0 ? ` (+${formatMoney(m.priceCents)})` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="text-[#e8d090] font-mono font-bold tabular-nums mt-1">
                      {formatMoney(lineCents)} MXN
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleUpdateCartEntryQty(entry.entryKey, -1)}
                      aria-label={`Quitar uno de ${entry.item.name}`}
                      className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white"
                    >
                      {entry.qty === 1 ? (
                        <Trash2 className="w-3.5 h-3.5 text-[#e05252]" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <span className="w-6 text-center font-mono font-bold text-white tabular-nums">
                      {entry.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUpdateCartEntryQty(entry.entryKey, 1)}
                      aria-label={`Agregar uno más de ${entry.item.name}`}
                      className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  maxLength={120}
                  value={entry.note}
                  onChange={(e) => handleUpdateCartEntryNote(entry.entryKey, e.target.value)}
                  placeholder="Nota para este platillo (ej. sin cebolla)"
                  aria-label={`Nota para ${entry.item.name}`}
                  className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0a0a0b]/75 border border-white/10 text-[11px] text-[#f0e6d3] placeholder:text-[rgba(240,230,211,0.45)] focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
            );

            if (context === 'modal') {
              return (
                <SwipeToDeleteRow
                  key={entry.entryKey}
                  itemName={entry.item.name}
                  onDelete={() => handleRemoveCartEntry(entry.entryKey)}
                >
                  {rowCard}
                </SwipeToDeleteRow>
              );
            }
            return <div key={entry.entryKey}>{rowCard}</div>;
          })}
        </div>

        <div className="space-y-2.5 text-xs">
          <div>
            <label className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1">
              Tipo de servicio
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'mesa', label: 'En Mesa' },
                  { id: 'para_llevar', label: 'Para Llevar' },
                  { id: 'domicilio', label: 'Domicilio' },
                ] as Array<{ id: DigitalMenuServiceType; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setOrderService(opt.id);
                    if (opt.id === 'mesa' && !tableOrLocation.startsWith('Mesa')) {
                      setTableOrLocation('Mesa 1');
                    } else if (opt.id === 'para_llevar') {
                      setTableOrLocation('Mostrador');
                    } else if (
                      opt.id === 'domicilio' &&
                      (tableOrLocation.startsWith('Mesa') || tableOrLocation === 'Mostrador')
                    ) {
                      setTableOrLocation('');
                    }
                  }}
                  className={`min-h-[40px] rounded-xl border font-bold transition-colors ${
                    orderService === opt.id
                      ? 'bg-[#c8a84b] border-[#c8a84b] text-[#0a0a0b]'
                      : 'bg-white/[0.05] border-white/10 text-white hover:bg-white/[0.1]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor={`menu-customer-name-${context}`}
                className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1"
              >
                Tu Nombre *
              </label>
              <input
                id={`menu-customer-name-${context}`}
                required
                maxLength={80}
                placeholder="Ej. Carlos"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
              />
            </div>

            {orderService === 'mesa' ? (
              <div>
                <label
                  htmlFor={`menu-table-select-${context}`}
                  className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1"
                >
                  Mesa / Barra
                </label>
                <select
                  id={`menu-table-select-${context}`}
                  value={tableOrLocation}
                  onChange={(e) => setTableOrLocation(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
                >
                  {[
                    ...Array.from({ length: 8 }, (_, i) => `Mesa ${i + 1}`),
                    'Barra Exterior',
                    'Barra Interior',
                  ].map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label
                  htmlFor={`menu-customer-phone-${context}`}
                  className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1"
                >
                  Teléfono {orderService === 'domicilio' ? '*' : '(opcional)'}
                </label>
                <input
                  id={`menu-customer-phone-${context}`}
                  type="tel"
                  maxLength={30}
                  placeholder="33 1234 5678"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
                />
              </div>
            )}
          </div>

          {orderService === 'domicilio' && (
            <div>
              <label
                htmlFor={`menu-delivery-address-${context}`}
                className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1"
              >
                Dirección y referencias *
              </label>
              <input
                id={`menu-delivery-address-${context}`}
                required
                maxLength={40}
                placeholder="Calle, número y colonia"
                value={tableOrLocation}
                onChange={(e) => setTableOrLocation(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
              />
            </div>
          )}

          <div>
            <label
              htmlFor={`menu-order-note-${context}`}
              className="block text-[rgba(240,230,211,0.78)] font-semibold mb-1"
            >
              Indicaciones generales (opcional)
            </label>
            <input
              id={`menu-order-note-${context}`}
              maxLength={250}
              placeholder="Ej. Salsa aparte, servilletas extra..."
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
            />
          </div>
        </div>

        {submitError && (
          <div className="p-3 rounded-xl bg-[#e05252]/15 border border-[#e05252]/40 text-xs text-[#e05252]">
            {submitError}
          </div>
        )}

        <div className="pt-2 border-t border-white/10 space-y-2.5">
          <div className="flex items-center justify-between text-sm font-bold text-white tabular-nums">
            <span>Total ({cartItemsCount})</span>
            <span className="text-[#e8d090] text-lg">
              {formatMoney(cartTotalCents)} MXN
            </span>
          </div>
          <p className="text-[11px] text-[rgba(240,230,211,0.7)] leading-snug">
            Envía directo a cocina y barra (el pago se realiza al entregar o en caja).
          </p>
          <button
            type="submit"
            disabled={submittingOrder}
            className="w-full min-h-[48px] rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold text-sm transition-colors disabled:opacity-60"
          >
            {submittingOrder ? 'Enviando pedido al POS...' : 'Enviar Pedido al POS'}
          </button>
        </div>
      </form>
    );
  };

  const renderMenuItemCard = (item: MenuItemData) => {
    const pKey =
      item.productKey ||
      MENU_ITEM_TO_PRODUCT_KEY[item.id] ||
      (item.id.startsWith('live-') ? item.id.slice(5) : undefined);
    const groups = resolveItemModifierGroups(item, pKey ? liveByKey.get(pKey) : undefined);
    const isSoldOut = Boolean(item.soldOut);
    const emoji = resolveDisplayEmoji(item);

    return (
      <button
        key={item.id}
        type="button"
        disabled={isSoldOut}
        aria-disabled={isSoldOut}
        onClick={() => {
          if (!isSoldOut) setSelectedItem(item);
        }}
        className={`w-full text-left p-3.5 rounded-2xl border flex items-start gap-3 transition-[background-color,border-color,transform] duration-150 ${
          isSoldOut
            ? 'bg-[#161618]/45 border-white/[0.06] opacity-60 cursor-not-allowed'
            : 'bg-[#161618]/85 border-white/10 hover:border-[#c8a84b]/60 hover:bg-[#1a1b1f] active:scale-[0.99]'
        }`}
      >
        <span
          className="w-10 h-10 rounded-full bg-[#c8a84b]/15 border border-[#c8a84b]/35 flex items-center justify-center text-lg shrink-0"
          aria-hidden="true"
        >
          {emoji}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="font-semibold text-[15px] text-[#f0e6d3] leading-snug">
              {item.name}
            </span>
            <span className="font-bold text-sm text-[#e8d090] tabular-nums shrink-0">
              {item.price}
            </span>
          </div>

          {(item.desc || item.sub) && (
            <p className="text-xs text-[rgba(240,230,211,0.78)] mt-1 leading-snug line-clamp-2">
              {item.desc || item.sub}
            </p>
          )}

          <div className="mt-2 flex items-center justify-between gap-2">
            {isSoldOut ? (
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#e05252] bg-[#e05252]/12 border border-[#e05252]/35 px-2 py-0.5 rounded-md">
                Agotado
              </span>
            ) : groups.length > 0 ? (
              <span className="text-[11px] font-medium text-[#c8a84b]">
                Personalizable
              </span>
            ) : (
              <span className="text-[11px] text-[rgba(240,230,211,0.62)]">
                Agregar al pedido
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div className="min-h-dvh bg-[#0a0a0b] text-[#f0e6d3] selection:bg-[#c8a84b] selection:text-[#0a0a0b] pb-28 lg:pb-12">
      {/* Top Banner & Quick Switcher */}
      <header
        ref={headerRef}
        className="min-h-[calc(52px+env(safe-area-inset-top,0px))] sm:min-h-[calc(56px+env(safe-area-inset-top,0px))] bg-[#161618]/88 backdrop-blur-2xl backdrop-saturate-[180%] border-b border-white/[0.08] px-3 sm:px-6 pt-[calc(6px+env(safe-area-inset-top,0px))] pb-1.5 sm:pb-2 flex items-center justify-between gap-2 text-xs sticky top-0 z-40"
      >
        <button
          type="button"
          onClick={() => {
            setViewMode('menu');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="text-[#e8d090] font-semibold tracking-wide flex items-center gap-2 min-w-0 flex-1 text-left"
        >
          <BarbachuLogo className="w-4 h-4 shrink-0" />
          <span className="truncate">
            Barbachu <span className="hidden md:inline">· Restaurante Bar</span>
          </span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {trackedOrder && (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'status' ? 'menu' : 'status'))}
              className={`min-h-[40px] px-3 py-1.5 rounded-xl border font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === 'status'
                  ? 'bg-[#c8a84b] text-[#0a0a0b] border-[#c8a84b]'
                  : 'bg-[#c8a84b]/15 hover:bg-[#c8a84b]/25 text-[#e8d090] border-[#c8a84b]/40'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span>{viewMode === 'status' ? 'Ver Carta' : 'Estado de Pedido'}</span>
            </button>
          )}
          <PWAInstallButton compact />
          {onSwitchToPos && (
            <button
              type="button"
              onClick={onSwitchToPos}
              aria-label="Acceso Personal (POS)"
              className="min-h-[40px] px-3 sm:px-3.5 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-[#e8d090] border border-white/15 font-semibold transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-95 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <span className="sm:hidden">POS</span>
              <span className="hidden sm:inline">Acceso Personal (POS)</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pb-10" id="main">
        {viewMode === 'status' && trackedOrder ? (
          <div className="pt-6">
            <OrderStatusView
              orderId={trackedOrder.orderId}
              initialSummary={trackedOrder.summary}
              onBackToMenu={() => setViewMode('menu')}
              onStartNewOrder={() => {
                setTrackedOrder(null);
                saveTrackedOrder(null);
                setViewMode('menu');
              }}
            />
          </div>
        ) : (
          <div className="lg:grid lg:grid-cols-12 lg:gap-8 lg:items-start">
            {/* Left / Main Menu Column */}
            <div className="lg:col-span-8 min-w-0">
              {/* Hero Section */}
              <header className="hero text-center lg:text-left pt-6 pb-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-white/[0.08]">
                <div className="flex flex-col lg:flex-row items-center gap-4">
                  <BarbachuLogo className="w-20 sm:w-24 h-auto drop-shadow-[0_0_24px_rgba(240,230,211,0.18)] shrink-0" />
                  <div>
                    <h1 className="font-serif font-bold text-4xl sm:text-5xl uppercase tracking-tight text-[#f0e6d3] text-balance">
                      Barbachu
                    </h1>
                    <p className="tag text-[#c8a84b] font-semibold text-xs tracking-widest uppercase mt-1">
                      Restaurante Bar · Menú Digital
                    </p>
                  </div>
                </div>

                <div className="text-xs text-[rgba(240,230,211,0.82)] space-y-1 lg:text-right">
                  <div className="inline-flex lg:flex items-center lg:justify-end gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#c8a84b] shrink-0" />
                    <a
                      href="https://www.google.com/maps/search/?api=1&query=Poza+Rica+4984+San+Pedrito"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-[#e8d090] underline decoration-white/25"
                    >
                      Poza Rica #4984, San Pedrito
                    </a>
                  </div>
                  <div className="flex flex-wrap items-center justify-center lg:justify-end gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#c8a84b]" />
                      <span>Mar–Dom · 1:00 p.m. – 11:30 p.m.</span>
                    </span>
                    {(() => {
                      const publicPhone = (
                        (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_PHONE || ''
                      ).trim();
                      if (!publicPhone) return null;
                      const telHref = `tel:${publicPhone.replace(/[^+\d]/g, '')}`;
                      return (
                        <a
                          href={telHref}
                          className="inline-flex items-center gap-1 text-[#e8d090] hover:underline tabular-nums"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>{publicPhone}</span>
                        </a>
                      );
                    })()}
                  </div>
                  <p className="text-[11px] text-[rgba(240,230,211,0.72)]">
                    Precios expresados en pesos mexicanos ($ MXN).
                  </p>
                </div>
              </header>

              <div ref={sentinelRef} id="sentinel" aria-hidden="true"></div>

              {/* Sticky Section Nav + Search & Quick Filters */}
              <div
                className={`sticky top-[calc(52px+env(safe-area-inset-top,0px))] sm:top-[calc(56px+env(safe-area-inset-top,0px))] z-30 -mx-4 px-4 sm:mx-0 sm:px-0 transition-[background-color,box-shadow,border-color] duration-200 ${
                  isBarStuck
                    ? 'py-2.5 bg-[#0a0a0b]/92 backdrop-blur-2xl border-b border-white/[0.08] shadow-[0_10px_28px_rgba(0,0,0,0.45)]'
                    : 'py-3'
                }`}
              >
                <nav
                  ref={navRef}
                  className="bar flex gap-2 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible pb-2"
                  aria-label="Secciones del menú"
                >
                  {chips.map((chip) => (
                    <button
                      key={chip.id}
                      id={`chip-${chip.id}`}
                      type="button"
                      data-section-id={chip.id}
                      aria-controls={chip.id}
                      aria-current={activeChip === chip.id ? 'true' : undefined}
                      onClick={() => handleScrollToSection(chip.id)}
                      className={`chip flex-none min-h-[38px] px-3 rounded-xl text-xs font-semibold tracking-wide transition-[background-color,border-color,color,transform] duration-150 active:scale-95 border whitespace-nowrap ${
                        activeChip === chip.id
                          ? 'bg-[#c8a84b] text-[#0a0a0b] border-[#c8a84b] font-bold shadow-md'
                          : 'bg-[#161618]/90 text-[rgba(240,230,211,0.82)] border-white/10 hover:border-[#c8a84b]/60 hover:text-[#f0e6d3]'
                      }`}
                    >
                      <span>{chip.label}</span>
                    </button>
                  ))}
                </nav>

                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[rgba(240,230,211,0.65)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar platillo, bebida o ingrediente..."
                      aria-label="Buscar en el menú"
                      className="w-full min-h-[40px] pl-9 pr-8 py-1.5 rounded-xl bg-[#161618] border border-white/15 text-xs text-[#f0e6d3] placeholder:text-[rgba(240,230,211,0.55)] focus:outline-none focus:border-[#c8a84b]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Limpiar búsqueda"
                        className="w-7 h-7 rounded-lg text-[rgba(240,230,211,0.7)] hover:text-white flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5" role="group" aria-label="Filtros rápidos">
                    {MENU_QUICK_FILTERS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={quickFilter === f.id}
                        onClick={() => setQuickFilter(f.id)}
                        className={`flex-none min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                          quickFilter === f.id
                            ? 'bg-[#c8a84b]/20 border-[#c8a84b] text-[#e8d090]'
                            : 'bg-[#161618] border-white/10 text-[rgba(240,230,211,0.78)] hover:border-white/25'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Menu Sections */}
              <div className="space-y-10 mt-4">
                {filteredMenuSections.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[#161618]/85 border border-white/10 text-center space-y-3">
                    <p className="font-serif font-bold text-lg text-[#f0e6d3]">
                      No encontramos coincidencias en la carta
                    </p>
                    <p className="text-xs text-[rgba(240,230,211,0.78)]">
                      Prueba con otra palabra o quita los filtros activos para ver todo el menú.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setQuickFilter('todos');
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold text-xs"
                    >
                      Limpiar filtros
                    </button>
                  </div>
                ) : (
                  filteredMenuSections.map((sec) => (
                    <section key={sec.id} id={sec.id} className="sec scroll-mt-[170px]">
                      {sec.part && (
                        <p className="part font-serif font-bold text-2xl sm:text-3xl text-[#c8a84b] mb-2 tracking-tight text-balance">
                          {sec.part}
                        </p>
                      )}

                      {sec.id !== 'espec' && (
                        <h2 className="font-serif font-bold text-xl sm:text-2xl text-[#f0e6d3] mb-1 text-balance">
                          {sec.title}
                        </h2>
                      )}

                      {sec.note && (
                        <p className="text-xs text-[rgba(240,230,211,0.78)] mb-3">{sec.note}</p>
                      )}

                      {/* Especialidades Strip (mobile scroll, multi-col on tablet/desktop) */}
                      {sec.id === 'espec' && (
                        <div className="strip flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-2 xl:grid-cols-2 sm:overflow-visible">
                          {sec.items.map((item) => {
                            const isSoldOut = Boolean(item.soldOut);
                            const pKey =
                              item.productKey ||
                              MENU_ITEM_TO_PRODUCT_KEY[item.id] ||
                              (item.id.startsWith('live-') ? item.id.slice(5) : undefined);
                            const groups = resolveItemModifierGroups(
                              item,
                              pKey ? liveByKey.get(pKey) : undefined
                            );
                            return (
                              <button
                                key={item.id}
                                type="button"
                                disabled={isSoldOut}
                                aria-disabled={isSoldOut}
                                onClick={() => {
                                  if (!isSoldOut) setSelectedItem(item);
                                }}
                                className={`card flex-none w-[240px] sm:w-auto min-h-[164px] snap-start text-left p-4 rounded-2xl border transition-[border-color,transform] duration-150 group ${
                                  isSoldOut
                                    ? 'bg-[#161618]/50 border-white/[0.06] opacity-60 cursor-not-allowed'
                                    : 'bg-gradient-to-br from-[#c8a84b]/14 via-[#161618]/92 to-[#121215] border-white/15 hover:border-[#c8a84b]/70 active:scale-[0.98]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2 mb-2">
                                  <span
                                    className="w-10 h-10 rounded-full bg-[#c8a84b]/18 border border-[#c8a84b]/40 flex items-center justify-center text-xl"
                                    aria-hidden="true"
                                  >
                                    {resolveDisplayEmoji(item)}
                                  </span>
                                  <span className="font-bold text-sm text-[#e8d090] tabular-nums">
                                    {item.price}
                                  </span>
                                </div>
                                <strong className="c-name block font-serif font-bold text-base text-[#f0e6d3] group-hover:text-[#c8a84b] transition-colors tracking-[-0.01em] text-balance">
                                  {item.name}
                                </strong>
                                {item.desc && (
                                  <span className="c-desc block text-xs text-[rgba(240,230,211,0.78)] mt-1 leading-snug">
                                    {item.desc}
                                  </span>
                                )}
                                <div className="mt-2.5">
                                  {isSoldOut ? (
                                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#e05252] bg-[#e05252]/12 border border-[#e05252]/35 px-2 py-0.5 rounded-md">
                                      Agotado
                                    </span>
                                  ) : groups.length > 0 ? (
                                    <span className="text-[11px] font-medium text-[#c8a84b]">
                                      Personalizable
                                    </span>
                                  ) : null}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Standard Section Items */}
                      {sec.items.length > 0 && sec.id !== 'espec' && (
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {sec.items.map(renderMenuItemCard)}
                        </div>
                      )}

                      {/* Subcategories */}
                      {sec.subcategories && (
                        <div className="space-y-6 mt-3">
                          {sec.subcategories.map((sub, idx) => (
                            <div key={idx}>
                              <p className="cap text-xs uppercase tracking-[0.06em] font-bold text-[rgba(240,230,211,0.8)] mb-1 px-1">
                                {sub.caption}
                              </p>
                              {sub.description && (
                                <p className="desc text-xs text-[rgba(240,230,211,0.75)] mb-2 px-1">
                                  {sub.description}
                                </p>
                              )}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {sub.items.map(renderMenuItemCard)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Michelada Flavors Editorial List */}
                      {sec.id === 'sec-mich' && (
                        <div className="mt-4">
                          <p className="cap text-xs uppercase tracking-[0.08em] font-bold text-[rgba(240,230,211,0.8)] mb-2 px-1">
                            Sabores disponibles a elegir
                          </p>
                          <ul className="flav flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 bg-[#161618]/85 border border-[rgba(240,230,211,0.12)] rounded-2xl">
                            {['Clamato', 'Mango', 'Durazno', 'Piña', 'Tamarindo'].map((flavor) => (
                              <li
                                key={flavor}
                                className="inline-flex items-center gap-2 text-xs font-semibold text-[#e8d090]"
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full bg-[#c8a84b]"
                                  aria-hidden="true"
                                />
                                <span>{flavor}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  ))
                )}
              </div>

              {/* Footer */}
              <footer className="mt-14 pt-8 border-t border-[rgba(240,230,211,0.12)] text-center lg:text-left text-xs text-[rgba(240,230,211,0.8)] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <a
                      href="https://www.google.com/maps/search/?api=1&query=Poza+Rica+4984+San+Pedrito"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#f0e6d3] hover:text-[#e8d090] underline decoration-white/25"
                    >
                      Poza Rica #4984, San Pedrito
                    </a>
                    <p className="text-[rgba(240,230,211,0.75)] mt-0.5">
                      Mar–Dom · 1:00 p.m. – 11:30 p.m.
                      {(() => {
                        const publicPhone = (
                          (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_PHONE || ''
                        ).trim();
                        if (!publicPhone) return null;
                        const telHref = `tel:${publicPhone.replace(/[^+\d]/g, '')}`;
                        return (
                          <>
                            {' · '}
                            <a href={telHref} className="text-[#e8d090] hover:underline tabular-nums">
                              {publicPhone}
                            </a>
                          </>
                        );
                      })()}
                    </p>
                  </div>

                  <div className="flex items-center justify-center sm:justify-end gap-3">
                    <a
                      href="https://www.instagram.com/barbachu__oficial/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#c8a84b] hover:underline min-h-[44px] inline-flex items-center px-3 rounded-xl font-semibold"
                    >
                      Instagram
                    </a>
                    <a
                      href="https://www.facebook.com/share/1JYTVujzkT/?mibextid=wwXIfr"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#c8a84b] hover:underline min-h-[44px] inline-flex items-center px-3 rounded-xl font-semibold"
                    >
                      Facebook
                    </a>
                  </div>
                </div>
                <p className="text-[rgba(240,230,211,0.75)]">
                  Barbachu © Restaurante Bar. Precios en MXN. Todos los derechos reservados.
                </p>
              </footer>
            </div>

            {/* Desktop Sticky Cart Sidebar */}
            <aside
              aria-label="Tu Pedido Digital"
              className="hidden lg:block lg:col-span-4 lg:sticky lg:top-[84px] mt-6"
            >
              <div className="p-5 rounded-[24px] bg-[#161618]/92 border border-white/12 shadow-[0_18px_40px_rgba(0,0,0,0.45)] space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
                  <div>
                    <h2 className="font-serif font-bold text-xl text-[#f0e6d3]">
                      Tu Pedido Digital
                    </h2>
                    <p className="text-xs text-[rgba(240,230,211,0.75)]">
                      Directo al POS y cocina de Barbachu.
                    </p>
                  </div>
                  {cartItemsCount > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-[#c8a84b]/20 border border-[#c8a84b]/40 text-xs font-bold text-[#e8d090] tabular-nums">
                      {cartItemsCount}
                    </span>
                  )}
                </div>

                {renderCartFormBody('sidebar')}
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* Non-intrusive Add Toast */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="fixed left-4 right-4 sm:left-auto sm:right-6 bottom-[84px] lg:bottom-20 z-40 sm:max-w-sm p-3 rounded-2xl bg-[#161618]/95 border border-[#c8a84b]/50 shadow-2xl flex items-center justify-between gap-3 text-xs"
            role="status"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#25d366] shrink-0" />
              <span className="text-[#f0e6d3] font-medium truncate">{toastMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setToastMsg(null);
                if (window.innerWidth < 1024) {
                  setIsCartOpen(true);
                }
              }}
              className="lg:hidden px-2.5 py-1.5 rounded-lg bg-[#c8a84b] text-[#0a0a0b] font-bold shrink-0"
            >
              Ver pedido
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Compact Bottom CTA Bar + Desktop WhatsApp FAB */}
      <div className="fixed right-3 sm:right-5 bottom-[calc(14px+env(safe-area-inset-bottom,0px))] z-40 flex items-center justify-end gap-2 max-w-[calc(100vw-1.5rem)]">
        {cartItemsCount > 0 && viewMode === 'menu' && (
          <button
            type="button"
            onClick={() => setIsCartOpen(true)}
            aria-label="Abrir tu pedido para enviar al POS"
            className="lg:hidden flex items-center gap-2 min-h-[46px] px-4 py-2.5 rounded-full bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold text-xs shadow-[0_12px_28px_rgba(0,0,0,0.55)] active:scale-95 transition-transform duration-150 tabular-nums"
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span>
              Tu Pedido ({cartItemsCount}) · {formatMoney(cartTotalCents)}
            </span>
          </button>
        )}
        <a
          href={getWhatsAppUrl()}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label="Pedir por WhatsApp"
          className="fab flex items-center gap-2 min-h-[46px] px-4 py-2.5 rounded-full bg-[#25d366] text-[#0a0a0b] font-bold text-xs shadow-[0_12px_28px_rgba(0,0,0,0.55)] hover:scale-[1.03] active:scale-95 transition-transform duration-150"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 shrink-0">
            <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.39 1.26 4.82L2 22l5.4-1.42a9.9 9.9 0 0 0 4.64 1.18h.01c5.46 0 9.91-4.45 9.91-9.91C21.96 6.45 17.5 2 12.04 2Zm5.8 14.07c-.24.68-1.4 1.3-1.93 1.37-.5.07-1.1.1-1.77-.11a16 16 0 0 1-1.6-.59c-2.8-1.21-4.63-4.04-4.77-4.23-.14-.18-1.14-1.52-1.14-2.9s.72-2.06.97-2.34c.25-.28.55-.35.73-.35h.53c.17 0 .4-.03.62.48.24.56.8 1.95.87 2.09.07.14.12.3.02.49-.1.18-.15.3-.3.46-.14.16-.3.36-.43.48-.14.14-.3.29-.13.57.17.28.76 1.25 1.63 2.03 1.12 1 2.06 1.3 2.34 1.45.28.14.44.12.6-.07.17-.19.72-.84.91-1.13.19-.28.38-.23.63-.14.26.1 1.64.77 1.92.91.28.14.47.21.54.33.07.12.07.68-.17 1.36Z" />
          </svg>
          <span>Pedir por WhatsApp</span>
        </a>
      </div>

      {/* Product Detail & Modifiers Modal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {selectedItem && (
              <motion.div
                key="menu-item-sheet-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-[100] ios-scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setSelectedItem(null)}
                role="dialog"
                aria-modal="true"
                aria-labelledby="menu-item-sheet-title"
              >
                <motion.div
                  key={selectedItem.id}
                  initial={{ opacity: 0, y: 48 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 36 }}
                  transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
                  className="w-full sm:max-w-lg ios-glass-modal rounded-b-none sm:rounded-[28px] text-left max-h-[90dvh] flex flex-col overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span
                          className="w-12 h-12 rounded-full bg-[#c8a84b]/18 border border-[#c8a84b]/40 flex items-center justify-center text-2xl shrink-0"
                          aria-hidden="true"
                        >
                          {resolveDisplayEmoji(selectedItem)}
                        </span>
                        <div>
                          <p className="text-[11px] text-[rgba(240,230,211,0.75)] uppercase tracking-[0.06em] font-semibold">
                            {selectedItem.group}
                          </p>
                          <h2
                            id="menu-item-sheet-title"
                            className="font-serif font-bold text-2xl text-[#f0e6d3] tracking-[-0.02em] text-balance"
                          >
                            {selectedItem.name}
                          </h2>
                          <p className="font-semibold text-lg text-[#e8d090] mt-0.5 tabular-nums">
                            {selectedItem.price} MXN
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedItem(null)}
                        aria-label="Cerrar detalle de producto"
                        className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {selectedItem.sub && (
                      <p className="text-sm text-[#f0e6d3] leading-relaxed">
                        {selectedItem.sub}
                      </p>
                    )}
                    {selectedItem.desc && selectedItem.desc !== selectedItem.sub && (
                      <p className="text-sm text-[rgba(240,230,211,0.78)] leading-relaxed">
                        {selectedItem.desc}
                      </p>
                    )}

                    {selectedBasePriceCents > 0 && (
                      <>
                        {selectedModifierGroups.length > 0 && (
                          <ProductModifiers
                            groups={selectedModifierGroups}
                            selections={modifierSelections}
                            onChange={setModifierSelections}
                            showValidationErrors={showModifierValidation}
                          />
                        )}

                        <div>
                          <label
                            htmlFor="menu-item-note-input"
                            className="block text-xs font-semibold text-[rgba(240,230,211,0.78)] mb-1"
                          >
                            Nota para este platillo (opcional)
                          </label>
                          <input
                            id="menu-item-note-input"
                            type="text"
                            maxLength={120}
                            value={sheetItemNote}
                            onChange={(e) => setSheetItemNote(e.target.value)}
                            placeholder="Ej. Poco picante, sin cebolla, hielo aparte..."
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-xs text-white placeholder:text-[rgba(240,230,211,0.48)] focus:outline-none focus:border-[#c8a84b]"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Pinned Action Footer */}
                  <div className="shrink-0 px-5 sm:px-6 pt-3 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:pb-5 border-t border-white/10 bg-[#121317]/95 space-y-2.5">
                    {selectedBasePriceCents > 0 && (
                      <>
                        {!selectedValidation.valid && (
                          <p className="text-xs text-[#e8d090] bg-[#c8a84b]/12 border border-[#c8a84b]/35 rounded-xl px-3 py-1.5">
                            Pendiente elegir:{' '}
                            <strong>
                              {selectedValidation.missingGroups.map((g) => g.label).join(', ')}
                            </strong>
                          </p>
                        )}
                        <div className="flex items-center gap-2.5">
                          <div className="flex items-center gap-1 p-1 rounded-2xl bg-white/[0.06] border border-white/10 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSheetQty((q) => Math.max(1, q - 1))}
                              aria-label="Disminuir cantidad"
                              className="w-10 h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white flex items-center justify-center"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="w-7 text-center font-mono font-bold text-white tabular-nums text-sm">
                              {sheetQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSheetQty((q) => Math.min(20, q + 1))}
                              aria-label="Aumentar cantidad"
                              className="w-10 h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white flex items-center justify-center"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={!selectedValidation.valid}
                            onClick={() => handleAddToCart(selectedItem, sheetQty)}
                            className="flex-1 min-h-[48px] px-4 rounded-2xl bg-[#c8a84b] hover:bg-[#e8d090] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed text-[#0a0a0b] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-[background-color,transform,opacity] duration-150 shadow-lg tabular-nums"
                          >
                            <ShoppingBag className="w-4 h-4 shrink-0" />
                            <span>
                              Agregar a Mi Pedido (
                              {formatMoney(selectedUnitPriceCents * sheetQty)})
                            </span>
                          </button>
                        </div>
                      </>
                    )}

                    <div className="flex items-center gap-2">
                      <a
                        href={getWhatsAppUrl(selectedItem)}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="flex-1 min-h-[42px] rounded-xl bg-[#25d366] hover:bg-[#20b858] text-[#0a0a0b] font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        Pedir por WhatsApp
                      </a>
                      <button
                        type="button"
                        onClick={() => setSelectedItem(null)}
                        className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-[rgba(240,230,211,0.82)] hover:bg-white/[0.06] border border-white/10 transition-colors"
                      >
                        Cerrar
                      </button>
                    </div>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Mobile Digital Order Checkout Sheet */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isCartOpen && (
              <motion.div
                key="menu-cart-sheet-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-[105] ios-scrim flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setIsCartOpen(false)}
                role="dialog"
                aria-modal="true"
                aria-labelledby="menu-cart-sheet-title"
              >
                <motion.div
                  initial={{ opacity: 0, y: 48 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 36 }}
                  transition={{ duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
                  className="w-full sm:max-w-lg ios-glass-modal rounded-b-none sm:rounded-[28px] p-5 pb-[calc(18px+env(safe-area-inset-bottom,0px))] sm:p-6 text-left max-h-[90dvh] overflow-y-auto space-y-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <div>
                      <h2
                        id="menu-cart-sheet-title"
                        className="font-serif font-bold text-xl text-[#f0e6d3]"
                      >
                        Tu Pedido Digital
                      </h2>
                      <p className="text-xs text-[rgba(240,230,211,0.75)]">
                        Se envía directo al sistema POS y cocina de Barbachu.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsCartOpen(false)}
                      aria-label="Cerrar carrito"
                      className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {renderCartFormBody('modal')}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
