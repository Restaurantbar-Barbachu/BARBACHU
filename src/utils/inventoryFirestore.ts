import type { InventoryItem } from '../types';

const ALLOWED_INVENTORY_KEYS = new Set([
  'clave',
  'descripcion',
  'unidad',
  'categoria',
  'costo',
  'stock',
  'minStock',
  'maxStock',
  'ownerUid',
  'authorizedEmails',
  'updatedAt',
]);

const REQUIRED_INVENTORY_KEYS = [
  'clave',
  'descripcion',
  'unidad',
  'categoria',
  'costo',
  'stock',
  'minStock',
  'ownerUid',
  'authorizedEmails',
] as const;

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Checks whether an existing Firestore `/inventory/{itemId}` document has schema drift
 * (missing required fields, unexpected legacy fields like `costoPromedio`, empty
 * `authorizedEmails`, or non-integer `clave`) that would cause a partial `tx.update`
 * to fail `isValidInventoryItem(incoming())` in `firestore.rules`.
 */
export function needsInventorySchemaRepair(existingData: Record<string, unknown> | undefined | null): boolean {
  if (!existingData || typeof existingData !== 'object') return true;

  for (const key of REQUIRED_INVENTORY_KEYS) {
    if (!(key in existingData)) return true;
  }

  for (const key of Object.keys(existingData)) {
    if (!ALLOWED_INVENTORY_KEYS.has(key)) return true;
  }

  const clave = existingData.clave;
  if (typeof clave !== 'number' || !Number.isInteger(clave)) return true;

  const descripcion = existingData.descripcion;
  if (typeof descripcion !== 'string' || descripcion.length < 1 || descripcion.length > 140) return true;

  const unidad = existingData.unidad;
  if (typeof unidad !== 'string' || unidad.length > 20) return true;

  const categoria = existingData.categoria;
  if (typeof categoria !== 'string' || categoria.length > 80) return true;

  for (const numField of ['costo', 'stock', 'minStock'] as const) {
    const val = existingData[numField];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return true;
  }

  if ('maxStock' in existingData) {
    const maxVal = existingData.maxStock;
    if (typeof maxVal !== 'number' || !Number.isFinite(maxVal) || maxVal < 0) return true;
  }

  const ownerUid = existingData.ownerUid;
  if (
    typeof ownerUid !== 'string' ||
    ownerUid.length < 1 ||
    ownerUid.length > 128 ||
    !VALID_ID_REGEX.test(ownerUid)
  ) {
    return true;
  }

  const emails = existingData.authorizedEmails;
  if (
    !Array.isArray(emails) ||
    emails.length < 1 ||
    emails.length > 50 ||
    typeof emails[0] !== 'string'
  ) {
    return true;
  }

  return false;
}

export function buildFullInventoryDocPayload(params: {
  item: InventoryItem;
  existingData?: Record<string, unknown> | null;
  fallbackOwnerUid: string;
  authorizedEmails: string[];
  updatedAtValue: unknown;
  overrideStock?: number;
  overrideCost?: number;
  includeMetadataFromItem?: boolean;
}): Record<string, unknown> {
  const {
    item,
    existingData,
    fallbackOwnerUid,
    authorizedEmails,
    updatedAtValue,
    overrideStock,
    overrideCost,
    includeMetadataFromItem = false,
  } = params;

  const existing = existingData || {};
  const existingOwner =
    typeof existing.ownerUid === 'string' &&
    existing.ownerUid.length >= 1 &&
    existing.ownerUid.length <= 128 &&
    VALID_ID_REGEX.test(existing.ownerUid)
      ? existing.ownerUid
      : fallbackOwnerUid;

  const existingEmails = Array.isArray(existing.authorizedEmails)
    ? existing.authorizedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
    : [];
  const mergedEmails = Array.from(new Set([...authorizedEmails, ...existingEmails])).slice(0, 50);

  const rawDesc = includeMetadataFromItem
    ? item.descripcion
    : String(existing.descripcion || item.descripcion || 'Insumo');
  const rawUnit = includeMetadataFromItem
    ? item.unidad
    : String(existing.unidad || item.unidad || 'PZA');
  const rawCategory = includeMetadataFromItem
    ? item.categoria
    : String(existing.categoria || item.categoria || 'GENERAL');

  const rawCost =
    overrideCost !== undefined
      ? overrideCost
      : includeMetadataFromItem
      ? item.costo
      : Number.isFinite(Number(existing.costo))
      ? Number(existing.costo)
      : item.costo;

  const rawStock =
    overrideStock !== undefined
      ? overrideStock
      : Number.isFinite(Number(existing.stock))
      ? Number(existing.stock)
      : item.stock;

  const maxCandidate =
    item.maxStock !== undefined
      ? Number(item.maxStock)
      : existing.maxStock !== undefined
      ? Number(existing.maxStock)
      : Number.NaN;

  return {
    clave: Math.round(Number(item.clave) || Number(existing.clave) || 0),
    descripcion: rawDesc.trim().slice(0, 140) || 'Insumo',
    unidad: rawUnit.trim().slice(0, 20) || 'PZA',
    categoria: rawCategory.trim().slice(0, 80) || 'GENERAL',
    costo: Math.max(0, Number(rawCost) || 0),
    stock: Math.max(0, Number(rawStock) || 0),
    minStock: Math.max(0, Number(item.minStock) || 0),
    ...(Number.isFinite(maxCandidate) && maxCandidate >= 0 ? { maxStock: Math.max(0, maxCandidate) } : {}),
    ownerUid: existingOwner,
    authorizedEmails: mergedEmails,
    updatedAt: updatedAtValue,
  };
}
