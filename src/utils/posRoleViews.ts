import type { PosViewRoute } from '../components/EmployeePinAuthPanel';
import type { RolePermissions, UserRole } from '../types';

export interface PosRoleViewCapabilities {
  isAdminRole: boolean;
  canViewPos: boolean;
  canViewTables: boolean;
  canViewKitchen: boolean;
  canViewCash: boolean;
  canViewHistory: boolean;
  canViewInventory: boolean;
  canViewReports: boolean;
  canViewAdmin: boolean;
  canEditCatalog: boolean;
  canQuickStock: boolean;
  canViewFinancials: boolean;
  canManageDigitalOrders: boolean;
  canApplyDiscount: boolean;
  canCancelOrders: boolean;
  canCollectPayment: boolean;
  canCashCut: boolean;
}

/**
 * Resolves strict per-role UI capabilities for Barbachu POS:
 * - admin: full access including catalog/pricing, quick stock, inventory, and administration
 * - caja: cash register, payments, shift cuts, reports, tables, and order taking (no catalog/admin edits)
 * - mesero: Comandero, tables, and order history only (no cash/inventory/catalog/financial KPIs)
 * - cocina: Kitchen/Bar KDS queue only (no comandero, tables, cash, inventory, catalog, or financial KPIs)
 */
export function resolvePosRoleCapabilities(
  role: UserRole,
  perms: RolePermissions
): PosRoleViewCapabilities {
  const isAdminRole = role === 'admin';
  const hasPosAccess = isAdminRole || perms['acceso-pos'] === true;

  if (!hasPosAccess) {
    return {
      isAdminRole: false,
      canViewPos: false,
      canViewTables: false,
      canViewKitchen: false,
      canViewCash: false,
      canViewHistory: false,
      canViewInventory: false,
      canViewReports: false,
      canViewAdmin: false,
      canEditCatalog: false,
      canQuickStock: false,
      canViewFinancials: false,
      canManageDigitalOrders: false,
      canApplyDiscount: false,
      canCancelOrders: false,
      canCollectPayment: false,
      canCashCut: false,
    };
  }

  if (isAdminRole) {
    return {
      isAdminRole: true,
      canViewPos: true,
      canViewTables: true,
      canViewKitchen: true,
      canViewCash: true,
      canViewHistory: true,
      canViewInventory: true,
      canViewReports: true,
      canViewAdmin: true,
      canEditCatalog: true,
      canQuickStock: true,
      canViewFinancials: true,
      canManageDigitalOrders: true,
      canApplyDiscount: true,
      canCancelOrders: true,
      canCollectPayment: true,
      canCashCut: true,
    };
  }

  const canTakeOrders = Boolean(perms.canTakeOrders);
  const canCollectPayment = Boolean(perms.canCollectPayment);
  const canCashCut = Boolean(perms.canCashShiftCut);
  const canAccessKds = Boolean(perms.canAccessKds);
  const canViewReports = Boolean(perms.canViewReports);

  const canViewPos = role === 'cocina' ? false : canTakeOrders;
  const canViewTables = role === 'cocina' ? false : canTakeOrders || canCollectPayment;
  const canViewKitchen = role === 'cocina' ? canAccessKds || true : canAccessKds;
  const canViewCash = role === 'caja' ? canCollectPayment || canCashCut : false;
  const canViewHistory =
    role === 'caja'
      ? canCollectPayment || canTakeOrders || canViewReports
      : role === 'mesero'
      ? canTakeOrders
      : false;
  const canViewReportsScoped = role === 'caja' && canViewReports;
  const canViewFinancials = role === 'caja' && (canCollectPayment || canCashCut || canViewReports);

  return {
    isAdminRole: false,
    canViewPos,
    canViewTables,
    canViewKitchen,
    canViewCash,
    canViewHistory,
    canViewInventory: false,
    canViewReports: canViewReportsScoped,
    canViewAdmin: false,
    canEditCatalog: false,
    canQuickStock: false,
    canViewFinancials,
    canManageDigitalOrders: role === 'caja' || (role === 'mesero' && canTakeOrders),
    canApplyDiscount: role === 'caja' && Boolean(perms.canApplyDiscount),
    canCancelOrders: role === 'caja' && Boolean(perms.canCancelOrders),
    canCollectPayment: role === 'caja' && canCollectPayment,
    canCashCut: role === 'caja' && canCashCut,
  };
}

export function getAllowedViewsMap(caps: PosRoleViewCapabilities): Record<PosViewRoute, boolean> {
  return {
    dashboard: true,
    pos: caps.canViewPos,
    tables: caps.canViewTables,
    kitchen: caps.canViewKitchen,
    cash: caps.canViewCash,
    history: caps.canViewHistory,
    inventory: caps.canViewInventory,
    reports: caps.canViewReports,
    admin: caps.canViewAdmin,
  };
}
