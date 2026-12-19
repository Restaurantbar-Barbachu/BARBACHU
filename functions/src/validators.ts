export type UserRole = 'admin' | 'caja' | 'mesero' | 'cocina';
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'mixto';

export interface RolePermissions {
  'acceso-pos'?: boolean;
  canTakeOrders?: boolean;
  canApplyDiscount?: boolean;
  canCollectPayment?: boolean;
  canCancelOrders?: boolean;
  canAccessKds?: boolean;
  canCashShiftCut?: boolean;
  canEditCatalog?: boolean;
  canViewReports?: boolean;
  canManageUsers?: boolean;
  [key: string]: boolean | undefined;
}

export interface CatalogProductRecord {
  key: string;
  name: string;
  priceCents: number;
  saleEnabled?: boolean;
  station?: 'cocina' | 'barra';
}

export interface OrderItemModifierInput {
  name: string;
  priceCents: number;
}

export interface OrderItemInput {
  lineId?: string;
  key: string;
  name: string;
  priceCents: number;
  qty: number;
  note?: string;
  station?: 'cocina' | 'barra';
  itemStatus?: 'pending' | 'preparing' | 'ready' | 'served';
  modifiers?: OrderItemModifierInput[];
}

export interface ValidatedOrderItem {
  lineId?: string;
  key: string;
  name: string;
  priceCents: number;
  qty: number;
  note: string;
  station: 'cocina' | 'barra';
  itemStatus: 'pending' | 'preparing' | 'ready' | 'served';
  modifiers: OrderItemModifierInput[];
}

export class ValidationRuleError extends Error {
  readonly code: 'invalid-argument' | 'permission-denied' | 'failed-precondition';

  constructor(
    code: 'invalid-argument' | 'permission-denied' | 'failed-precondition',
    message: string
  ) {
    super(message);
    this.code = code;
    this.name = 'ValidationRuleError';
  }
}

export function hasPosPermission(
  permissionsMatrix: Partial<Record<UserRole, RolePermissions>> | undefined,
  role: UserRole,
  permKey: keyof RolePermissions
): boolean {
  if (role === 'admin') return true;
  const rolePerms = permissionsMatrix?.[role];
  if (!rolePerms) return false;
  if (rolePerms['acceso-pos'] === false) return false;
  return rolePerms[permKey] === true;
}

export function repriceOrderItemsFromCatalog(
  items: ReadonlyArray<OrderItemInput>,
  catalogByKey: ReadonlyMap<string, CatalogProductRecord>,
  options: { allowAdminOverride?: boolean } = {}
): { validatedItems: ValidatedOrderItem[]; subtotalCents: number } {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationRuleError('invalid-argument', 'La comanda debe incluir al menos un producto.');
  }
  if (items.length > 100) {
    throw new ValidationRuleError('invalid-argument', 'Máximo 100 renglones por comanda.');
  }

  let subtotalCents = 0;
  const validatedItems: ValidatedOrderItem[] = [];

  for (const item of items) {
    const cleanKey = String(item.key || '').trim();
    if (!cleanKey) {
      throw new ValidationRuleError('invalid-argument', 'Producto sin clave de catálogo válida.');
    }

    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new ValidationRuleError(
        'invalid-argument',
        `Cantidad inválida para "${item.name || cleanKey}".`
      );
    }

    const isManualItem = cleanKey.startsWith('MAN-');
    const catalogProd = catalogByKey.get(cleanKey);

    let resolvedPriceCents = 0;
    let resolvedName = String(item.name || '').trim().slice(0, 120);
    let resolvedStation: 'cocina' | 'barra' = item.station === 'barra' ? 'barra' : 'cocina';

    if (catalogProd) {
      if (catalogProd.saleEnabled === false) {
        throw new ValidationRuleError(
          'failed-precondition',
          `El producto "${catalogProd.name}" no está habilitado para venta.`
        );
      }
      const submittedPrice = Math.round(Number(item.priceCents));
      const authoritativePrice = Math.max(0, Math.round(Number(catalogProd.priceCents) || 0));

      if (!options.allowAdminOverride && submittedPrice !== authoritativePrice) {
        throw new ValidationRuleError(
          'permission-denied',
          `Precio alterado detectado en "${catalogProd.name}" (enviado ${submittedPrice}, catálogo ${authoritativePrice}).`
        );
      }

      resolvedPriceCents = options.allowAdminOverride
        ? Math.max(0, submittedPrice)
        : authoritativePrice;
      resolvedName = catalogProd.name || resolvedName;
      resolvedStation = catalogProd.station === 'barra' ? 'barra' : resolvedStation;
    } else if (isManualItem && options.allowAdminOverride) {
      const manualPrice = Math.round(Number(item.priceCents));
      if (!Number.isFinite(manualPrice) || manualPrice < 0 || manualPrice > 5_000_000) {
        throw new ValidationRuleError(
          'invalid-argument',
          `Precio manual inválido para "${resolvedName || cleanKey}".`
        );
      }
      resolvedPriceCents = manualPrice;
    } else {
      throw new ValidationRuleError(
        'invalid-argument',
        `Producto "${resolvedName || cleanKey}" no existe en el catálogo autorizado.`
      );
    }

    const rawMods = Array.isArray(item.modifiers) ? item.modifiers : [];
    if (rawMods.length > 20) {
      throw new ValidationRuleError('invalid-argument', 'Demasiados modificadores en un producto.');
    }
    const validatedMods: OrderItemModifierInput[] = [];
    let modSum = 0;
    for (const mod of rawMods) {
      const modName = String(mod?.name || '').trim().slice(0, 80);
      const modPrice = Math.round(Number(mod?.priceCents));
      if (!modName || !Number.isFinite(modPrice) || modPrice < 0 || modPrice > 100_000) {
        throw new ValidationRuleError(
          'invalid-argument',
          `Modificador inválido en "${resolvedName}".`
        );
      }
      modSum += modPrice;
      validatedMods.push({ name: modName, priceCents: modPrice });
    }

    const lineTotal = (resolvedPriceCents + modSum) * qty;
    subtotalCents += lineTotal;

    const validStatus =
      item.itemStatus === 'preparing' || item.itemStatus === 'ready' || item.itemStatus === 'served'
        ? item.itemStatus
        : 'pending';

    validatedItems.push({
      ...(item.lineId ? { lineId: String(item.lineId).trim().slice(0, 64) } : {}),
      key: cleanKey,
      name: resolvedName,
      priceCents: resolvedPriceCents,
      qty,
      note: String(item.note || '').trim().slice(0, 200),
      station: resolvedStation,
      itemStatus: validStatus,
      modifiers: validatedMods,
    });
  }

  return { validatedItems, subtotalCents };
}

export function authorizeAndClampDiscount(params: {
  requestedDiscountCents: number;
  subtotalCents: number;
  role: UserRole;
  permissionsMatrix: Partial<Record<UserRole, RolePermissions>> | undefined;
  existingDiscountCents?: number;
}): number {
  const requested = Math.round(Number(params.requestedDiscountCents) || 0);
  if (!Number.isFinite(requested) || requested < 0) {
    throw new ValidationRuleError('invalid-argument', 'El descuento no puede ser negativo.');
  }
  if (requested > params.subtotalCents) {
    throw new ValidationRuleError(
      'invalid-argument',
      'El descuento no puede superar el subtotal de la comanda.'
    );
  }

  const unchanged =
    typeof params.existingDiscountCents === 'number' &&
    requested === Math.round(params.existingDiscountCents);

  if (requested > 0 && !unchanged) {
    if (!hasPosPermission(params.permissionsMatrix, params.role, 'canApplyDiscount')) {
      throw new ValidationRuleError(
        'permission-denied',
        `El rol ${params.role.toUpperCase()} no tiene permiso para aplicar descuentos.`
      );
    }
  }

  return requested;
}

export function validatePaymentSettlement(params: {
  totalCents: number;
  paymentMethod: PaymentMethod;
  amountCash?: number;
  amountCard?: number;
}): {
  cashDelta: number;
  cardDelta: number;
  transferDelta: number;
  amountCash?: number;
  amountCard?: number;
  changeGiven: number;
} {
  const total = Math.max(0, Math.round(params.totalCents));
  if (params.paymentMethod === 'efectivo') {
    const tendered =
      typeof params.amountCash === 'number' && Number.isFinite(params.amountCash)
        ? Math.round(params.amountCash)
        : total;
    if (tendered < total) {
      throw new ValidationRuleError(
        'invalid-argument',
        'El efectivo recibido es menor al total a cobrar.'
      );
    }
    return {
      cashDelta: total,
      cardDelta: 0,
      transferDelta: 0,
      amountCash: tendered,
      changeGiven: Math.max(0, tendered - total),
    };
  }

  if (params.paymentMethod === 'mixto') {
    const cash = Math.round(Number(params.amountCash ?? NaN));
    const card = Math.round(Number(params.amountCard ?? NaN));
    if (!Number.isFinite(cash) || !Number.isFinite(card) || cash < 0 || card < 0) {
      throw new ValidationRuleError('invalid-argument', 'Montos de pago mixto inválidos.');
    }
    if (cash + card !== total) {
      throw new ValidationRuleError(
        'invalid-argument',
        `La suma efectivo (${cash}) + tarjeta (${card}) debe ser igual al total (${total}).`
      );
    }
    return {
      cashDelta: cash,
      cardDelta: card,
      transferDelta: 0,
      amountCash: cash,
      amountCard: card,
      changeGiven: 0,
    };
  }

  if (params.paymentMethod === 'tarjeta') {
    return { cashDelta: 0, cardDelta: total, transferDelta: 0, changeGiven: 0 };
  }

  if (params.paymentMethod === 'transferencia') {
    return { cashDelta: 0, cardDelta: 0, transferDelta: total, changeGiven: 0 };
  }

  throw new ValidationRuleError('invalid-argument', 'Método de pago no soportado.');
}
