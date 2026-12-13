import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PERMISSIONS } from '../storage';
import { getAllowedViewsMap, resolvePosRoleCapabilities } from './posRoleViews';

test('admin role is the only role allowed to edit catalog, quick stock, inventory, and admin', () => {
  const adminCaps = resolvePosRoleCapabilities('admin', DEFAULT_PERMISSIONS.admin);
  assert.equal(adminCaps.canEditCatalog, true);
  assert.equal(adminCaps.canQuickStock, true);
  assert.equal(adminCaps.canViewInventory, true);
  assert.equal(adminCaps.canViewAdmin, true);
  assert.equal(adminCaps.canViewFinancials, true);

  for (const role of ['caja', 'mesero', 'cocina'] as const) {
    const escalatedPerms = { ...DEFAULT_PERMISSIONS[role], canEditCatalog: true, canManageUsers: true };
    const caps = resolvePosRoleCapabilities(role, escalatedPerms);
    assert.equal(caps.canEditCatalog, false, `${role} must not edit catalog/prices`);
    assert.equal(caps.canQuickStock, false, `${role} must not mutate quick stock`);
    assert.equal(caps.canViewInventory, false, `${role} must not access inventory admin`);
    assert.equal(caps.canViewAdmin, false, `${role} must not access admin module`);
  }
});

test('mesero role only sees Comandero, Mesas, and Historial without cash, KDS, catalog, or financials', () => {
  const caps = resolvePosRoleCapabilities('mesero', DEFAULT_PERMISSIONS.mesero);
  const views = getAllowedViewsMap(caps);

  assert.equal(views.pos, true);
  assert.equal(views.tables, true);
  assert.equal(views.history, true);
  assert.equal(views.kitchen, false);
  assert.equal(views.cash, false);
  assert.equal(views.inventory, false);
  assert.equal(views.reports, false);
  assert.equal(views.admin, false);
  assert.equal(caps.canViewFinancials, false);
  assert.equal(caps.canEditCatalog, false);
});

test('cocina role only sees Kitchen KDS without comandero, tables, cash, inventory, or financials', () => {
  const caps = resolvePosRoleCapabilities('cocina', DEFAULT_PERMISSIONS.cocina);
  const views = getAllowedViewsMap(caps);

  assert.equal(views.kitchen, true);
  assert.equal(views.pos, false);
  assert.equal(views.tables, false);
  assert.equal(views.cash, false);
  assert.equal(views.history, false);
  assert.equal(views.inventory, false);
  assert.equal(views.reports, false);
  assert.equal(views.admin, false);
  assert.equal(caps.canViewFinancials, false);
  assert.equal(caps.canManageDigitalOrders, false);
});

test('revoking acceso-pos disables all non-admin operational views', () => {
  const revokedPerms = { ...DEFAULT_PERMISSIONS.caja, 'acceso-pos': false };
  const caps = resolvePosRoleCapabilities('caja', revokedPerms);

  assert.equal(caps.canViewPos, false);
  assert.equal(caps.canViewCash, false);
  assert.equal(caps.canViewTables, false);
  assert.equal(caps.canViewReports, false);
  assert.equal(caps.canViewFinancials, false);
});
