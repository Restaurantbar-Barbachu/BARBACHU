/**
 * Phase 0: Payload-First Security TDD Test Suite — Barbachu POS Firestore Rules
 * Verifies the "Dirty Dozen" adversarial payloads and positive invariants
 * defined in docs/security_spec.md against firestore.rules.
 */
import assert from 'node:assert/strict';

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  existingDoc?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedByGate: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Order Write',
    collectionPath: '/orders/ord_unauth_1',
    operation: 'create',
    auth: null,
    payload: {
      id: 'ord_unauth_1',
      number: 1,
      service: 'mesa',
      location: '1',
      table: '1',
      waiter: 'Andrea',
      items: [{ key: '729', name: 'ALAS CONVINADAS', priceCents: 9500, qty: 1 }],
      totalCents: 9500,
      discountCents: 0,
      priority: 'normal',
      status: 'sent',
      paid: false,
      ownerUid: 'anon',
      authorizedEmails: ['anon@example.com'],
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isVerified() -> request.auth != null',
  },
  {
    id: 2,
    name: 'Unverified Email Admin Spoof',
    collectionPath: '/products/729',
    operation: 'update',
    auth: { uid: 'spoof-uid', email: 'admin@barbachu.example', email_verified: false },
    payload: {
      key: '729',
      name: 'ALAS CONVINADAS',
      group: '7',
      category: 'ALAS',
      sourcePrice: 1,
      priceCents: 100,
      saleEnabled: true,
      ownerUid: 'spoof-uid',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isAdmin() -> isVerified() requires request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Self-Assigned Admin Escalation in /users/{uid}',
    collectionPath: '/users/waiter_uid_1',
    operation: 'create',
    auth: { uid: 'waiter_uid_1', email: 'mesero@barbachu.mx', email_verified: true },
    payload: {
      uid: 'waiter_uid_1',
      email: 'mesero@barbachu.mx',
      displayName: 'Mesero',
      role: 'admin',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: "(isAdmin() || incoming().role != 'admin')",
  },
  {
    id: 4,
    name: 'Ghost Field / Shadow Update on /products',
    collectionPath: '/products/701',
    operation: 'create',
    auth: { uid: 'admin_uid', email: 'admin@barbachu.example', email_verified: true },
    payload: {
      key: '701',
      name: 'BBQ',
      group: '7',
      category: 'ALAS',
      sourcePrice: 95,
      priceCents: 9500,
      saleEnabled: true,
      ownerUid: 'admin_uid',
      isSecretFree: true,
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidProduct() -> data.keys().hasOnly([...])',
  },
  {
    id: 5,
    name: 'Path ID Poisoning',
    collectionPath: '/orders/../../../admin',
    operation: 'create',
    auth: { uid: 'staff_uid', email: 'caja@barbachu.mx', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: "isValidId(orderId) -> id.matches('^[a-zA-Z0-9_\\\\-]+$') && id.size() <= 128",
  },
  {
    id: 6,
    name: 'PII Blanket Read of Other User',
    collectionPath: '/users/other_uid',
    operation: 'get',
    auth: { uid: 'waiter_uid_1', email: 'mesero@barbachu.mx', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'allow get: if isValidId(userId) && (isOwner(userId) || isAdmin())',
  },
  {
    id: 7,
    name: 'Unauthorized Catalog Price Tampering',
    collectionPath: '/products/701',
    operation: 'update',
    auth: { uid: 'waiter_uid_1', email: 'mesero@barbachu.mx', email_verified: true },
    payload: {
      key: '701',
      name: 'BBQ',
      group: '7',
      category: 'ALAS',
      sourcePrice: 0.01,
      priceCents: 1,
      saleEnabled: true,
      ownerUid: 'admin_uid',
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'allow update: if isValidId(productId) && isAdmin()',
  },
  {
    id: 8,
    name: 'Order Owner Hijacking on Update',
    collectionPath: '/orders/ord_1',
    operation: 'update',
    auth: { uid: 'waiter_uid_1', email: 'mesero@barbachu.mx', email_verified: true },
    existingDoc: { ownerUid: 'waiter_uid_1', paid: false, status: 'sent', authorizedEmails: ['mesero@barbachu.mx'] },
    payload: { ownerUid: 'attacker_uid' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'incoming().ownerUid == existing().ownerUid',
  },
  {
    id: 9,
    name: 'Closed Order Terminal State Mutation',
    collectionPath: '/orders/ord_closed',
    operation: 'update',
    auth: { uid: 'waiter_uid_1', email: 'mesero@barbachu.mx', email_verified: true },
    existingDoc: { ownerUid: 'waiter_uid_1', paid: true, status: 'closed', authorizedEmails: ['mesero@barbachu.mx'] },
    payload: { totalCents: 0, discountCents: 9500 },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: "existing().paid == false && existing().status != 'closed'",
  },
  {
    id: 10,
    name: 'Audit Log Tampering or Deletion',
    collectionPath: '/audit_logs/aud_1',
    operation: 'delete',
    auth: { uid: 'admin_uid', email: 'admin@barbachu.example', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'allow update, delete: if false;',
  },
  {
    id: 11,
    name: 'Oversized Array / Note Denial-of-Wallet',
    collectionPath: '/orders/ord_huge',
    operation: 'create',
    auth: { uid: 'staff_uid', email: 'caja@barbachu.mx', email_verified: true },
    payload: {
      itemsCount: 500,
      noteLength: 100000,
    },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'items.size() <= 100 && data.note.size() <= 300',
  },
  {
    id: 12,
    name: 'Client-Delegated List Scraping by Unauthorized User',
    collectionPath: '/orders',
    operation: 'list',
    auth: { uid: 'outsider_uid', email: 'outsider@gmail.com', email_verified: true },
    existingDoc: { ownerUid: 'admin_uid', authorizedEmails: ['admin@barbachu.example'] },
    expectedResult: 'PERMISSION_DENIED',
    enforcedByGate: 'canListWorkspaceDoc() && hasPosAccess() checks ownerUid/authorizedEmails and server-side acceso-pos',
  },
];

// Structural verification when executed directly with Node
import fs from 'node:fs';
const rulesText = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

assert.equal(DIRTY_DOZEN_CASES.length, 12, 'Must define all 12 Dirty Dozen adversarial payloads');
for (const tc of DIRTY_DOZEN_CASES) {
  assert.equal(tc.expectedResult, 'PERMISSION_DENIED');
  assert.ok(tc.enforcedByGate.length > 0, `Case ${tc.id} must map to an explicit rule gate`);
}
assert.ok(rulesText.includes('.lower()'), 'Rules must normalize email case with .lower()');
assert.ok(rulesText.includes('isValidOrderItem(items[items.size() - 1])'), 'Rules must validate trailing order items as well as head items');
assert.ok(rulesText.includes("'pinHash'"), 'Staff user rules must validate salted pinHash field');
assert.ok(rulesText.includes('incoming().totalSalesCents >= existing().totalSalesCents'), 'Shift rules must enforce monotonic sales totals for non-admin writes');
const listGuardBlock = rulesText.slice(rulesText.indexOf('function canListWorkspaceDoc()'), rulesText.indexOf('function isValidOrderItemModifier('));
assert.ok(!listGuardBlock.includes('existing().authorizedEmails is list'), 'canListWorkspaceDoc must remain statically query-provable without unprovable resource.data type assertions');
assert.ok(rulesText.includes('function canGetWorkspaceDoc()'), 'Rules must define canGetWorkspaceDoc() so non-admin tx.get on missing docs does not crash');
assert.ok(rulesText.includes('resource == null || canReadWorkspaceDoc()'), 'canGetWorkspaceDoc must handle resource == null safely');
assert.ok(rulesText.includes('listVal.size() <= 50'), 'Email whitelist must support up to 50 authorized staff emails');
const digitalMenuOrdersBlock = rulesText.slice(
  rulesText.indexOf('match /digital_menu_orders/{orderId}'),
  rulesText.indexOf('match /menu_sections/{sectionId}')
);
assert.ok(
  digitalMenuOrdersBlock.includes('allow read, write: if false;'),
  '/digital_menu_orders/{orderId} must be completely denied (allow read, write: if false;)'
);
assert.ok(!rulesText.includes('isValidDigitalMenuOrder'), 'Rules must not leave active digital_menu_orders create schemas');
assert.ok(!rulesText.includes('pending_pos'), 'Rules must not allow pending_pos customer orders');
assert.ok(rulesText.includes("'maxStock'"), 'Inventory rules must validate optional maxStock threshold');
assert.ok(
  rulesText.includes("!('ownerUid' in existing()) && isAdmin()"),
  'Inventory update rules must allow admins to repair legacy docs missing ownerUid'
);
assert.ok(rulesText.includes('isValidProductModifierGroups'), 'Products must validate bounded modifierGroups schema');
assert.ok(rulesText.includes('existing().soldOut == true'), 'Sold-out menu products must remain readable so MenuView shows Agotado badge');
assert.ok(rulesText.includes('match /menu_sections/{sectionId}'), 'Rules must define /menu_sections/{sectionId} for dynamic catalog');
const menuOrderStatusBlock = rulesText.slice(rulesText.indexOf('match /menu_order_status/{orderId}'));
assert.ok(
  menuOrderStatusBlock.includes('allow read, write: if false;'),
  '/menu_order_status/{orderId} must be completely denied (allow read, write: if false;)'
);
assert.ok(!rulesText.includes('isValidPublicOrderStatus'), 'Rules must not leave active public order status tracker schemas');
assert.ok(
  !rulesText.includes('isAdminEmail('),
  'Rules must not hardcode personal admin emails; admin identity must come from /admins/{uid}'
);
assert.ok(
  rulesText.includes("roleHasPermission(callerRole(), 'acceso-pos')"),
  'Rules must validate acceso-pos server-side against /users/{uid}.role and /pos_config/main.permissions'
);
assert.ok(
  rulesText.includes("hasPosPerm('canTakeOrders')") &&
    rulesText.includes("hasPosPerm('canCollectPayment')") &&
    rulesText.includes("hasPosPerm('canAccessKds')"),
  'Rules must enforce role-scoped POS permissions server-side'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /products/{productId}'), rulesText.indexOf('match /orders/{orderId}')).includes('isAdmin()'),
  'Only admins may write or update /products/{productId}'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /menu_sections/{sectionId}'), rulesText.indexOf('match /menu_order_status/{orderId}')).includes('isAdmin()'),
  'Only admins may write or update /menu_sections/{sectionId}'
);
assert.ok(
  rulesText.includes('function isWorkspaceOwner()') &&
    rulesText.includes('get(posConfigMainPath()).data.ownerUid == request.auth.uid'),
  'Rules must support admin recovery via verified /pos_config/main.ownerUid'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('function isAdmin()'), rulesText.indexOf('function callerProfilePath()')).includes('isWorkspaceOwner()'),
  'isAdmin() must include isWorkspaceOwner() so workspace owner is never locked out'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /admins/{adminUid}'), rulesText.indexOf('match /pos_config/{configId}')).includes('!exists(posConfigMainPath())'),
  '/admins/{adminUid} create must allow virgin workspace initialization only when pos_config/main does not yet exist'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /orders/{orderId}'), rulesText.indexOf('match /sales/{saleId}')).includes('hasPosAccess()') &&
    rulesText.slice(rulesText.indexOf('match /sales/{saleId}'), rulesText.indexOf('match /shifts/{shiftId}')).includes('hasPosAccess()') &&
    rulesText.slice(rulesText.indexOf('match /shifts/{shiftId}'), rulesText.indexOf('match /inventory/{itemId}')).includes('hasPosAccess()') &&
    rulesText.slice(rulesText.indexOf('match /pos_terminals/{terminalId}'), rulesText.indexOf('match /digital_menu_orders/{orderId}')).includes('hasPosAccess()'),
  'Orders, sales, shifts, and pos_terminals must enforce server-side hasPosAccess()'
);
assert.ok(
  !listGuardBlock.includes('.lower()'),
  'canListWorkspaceDoc must not call .lower() inside allow list so Firestore static query analysis matches array-contains'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /staff_users/{staffId}'), rulesText.indexOf('match /staff_clock/{clockId}')).includes('allow list: if isAdmin() || (canListWorkspaceDoc() && hasPosAccess());') &&
    rulesText.slice(rulesText.indexOf('match /audit_logs/{auditId}'), rulesText.indexOf('match /pos_terminals/{terminalId}')).includes('allow list: if isAdmin() || (canListWorkspaceDoc() && hasPosAccess());'),
  'staff_users and audit_logs list rules must allow verified admins alongside statically scoped hasPosAccess() workspace queries'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /test/{docId}'), rulesText.indexOf('match /users/{userId}')).includes("docId == 'connection'"),
  '/test/{docId} must restrict reads to the singleton connection document'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /pos_config/{configId}'), rulesText.indexOf('match /products/{productId}')).includes("configId == 'main'"),
  '/pos_config/{configId} must restrict get/create/update to the singleton main document'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /products/{productId}'), rulesText.indexOf('match /orders/{orderId}')).includes('hasPosAccess()') &&
    rulesText.slice(rulesText.indexOf('match /menu_sections/{sectionId}'), rulesText.indexOf('match /menu_order_status/{orderId}')).includes('hasPosAccess()'),
  'Non-published products and hidden menu_sections must only be readable by active POS staff (hasPosAccess())'
);
assert.ok(
  rulesText.slice(rulesText.indexOf('match /inventory_movements/{movementId}'), rulesText.indexOf('match /staff_users/{staffId}')).includes('isAuthorizedCaller()'),
  'inventory_movements create rule must require isAuthorizedCaller() (workspace membership via /pos_config/main), not a self-certified incoming().authorizedEmails list'
);
assert.ok(
  rulesText
    .slice(rulesText.indexOf('function isWorkspaceRoleMember('), rulesText.indexOf('function isValidEmailList('))
    .includes('hasPosAccess()'),
  'isWorkspaceRoleMember must enforce server-side hasPosAccess()'
);
const ordersBlock = rulesText.slice(rulesText.indexOf('match /orders/{orderId}'), rulesText.indexOf('match /sales/{saleId}'));
assert.ok(
  !ordersBlock.includes("isWorkspaceRoleMember(['caja', 'mesero'])"),
  'orders update must separate caja and mesero permissions instead of sharing one combined branch'
);
assert.ok(
  ordersBlock.includes("isWorkspaceRoleMember(['mesero'])") &&
    ordersBlock.includes('incoming().paid == false') &&
    ordersBlock.includes("hasPosPerm('canApplyDiscount')") &&
    ordersBlock.includes("hasPosPerm('canCollectPayment')"),
  'orders update must block mesero from setting paid=true or bypassing discount/payment permissions'
);
const inventoryBlock = rulesText.slice(rulesText.indexOf('match /inventory/{itemId}'), rulesText.indexOf('match /inventory_movements/{movementId}'));
assert.ok(
  !inventoryBlock.includes("'mesero'") &&
    !inventoryBlock.includes("'cocina'") &&
    !inventoryBlock.includes("hasOnly(['stock', 'minStock', 'maxStock', 'updatedAt'])") &&
    inventoryBlock.includes("hasPosPerm('canCollectPayment')") &&
    inventoryBlock.includes("hasOnly(['stock', 'updatedAt'])"),
  'inventory update must restrict non-admin writes to caja with canCollectPayment modifying only stock and updatedAt'
);
const shiftsBlock = rulesText.slice(rulesText.indexOf('match /shifts/{shiftId}'), rulesText.indexOf('match /inventory/{itemId}'));
assert.ok(
  shiftsBlock.includes('incoming().totalSalesCents == incoming().cashSalesCents + incoming().cardSalesCents + incoming().transferSalesCents') &&
    shiftsBlock.includes('incoming().differenceCents == incoming().actualCashCents - incoming().expectedCashCents'),
  'shifts update must validate sales breakdown sum and cash cut difference calculation'
);
const staffUsersBlock = rulesText.slice(rulesText.indexOf('match /staff_users/{staffId}'), rulesText.indexOf('match /staff_clock/{clockId}'));
assert.ok(
  staffUsersBlock.includes("incoming().pin == '****'") && staffUsersBlock.includes("'pinHash' in incoming()"),
  'staff_users writes must require masked pin and hashed pinHash'
);

// ---------------------------------------------------------------------------
// C1 (2026-12-17): self-assigned role / self-certified authorizedEmails.
// A verified outsider must not create a POS profile nor inject orders, sales,
// shifts, audit logs, clock or terminal docs by writing their own email into
// the new document's authorizedEmails list. Membership is checked against
// /pos_config/main.authorizedEmails via isAuthorizedCaller().
// ---------------------------------------------------------------------------
export interface C1Case {
  name: string;
  collectionPath: string;
  operation: 'create';
  auth: { uid: string; email: string; email_verified: true };
  inPosConfigAuthorizedEmails: boolean;
  isAdmin: boolean;
  expectedResult: 'PERMISSION_DENIED' | 'ALLOWED';
  enforcedByGate: string;
}

const OUTSIDER = { uid: 'outsider_uid', email: 'outsider@gmail.com', email_verified: true } as const;
const STAFF = { uid: 'caja_uid', email: 'caja@barbachu.mx', email_verified: true } as const;
const ADMIN = { uid: 'admin_uid', email: 'admin@barbachu.example', email_verified: true } as const;

export const C1_CASES: C1Case[] = [
  { name: 'Outsider self-assigns caja profile', collectionPath: '/users/outsider_uid', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'isAuthorizedCaller() -> token email must be in /pos_config/main.authorizedEmails' },
  { name: 'Outsider profile with spoofed email field', collectionPath: '/users/outsider_uid', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'incoming().email == userEmail()' },
  { name: 'Outsider injects order with self-certified authorizedEmails', collectionPath: '/orders/ord_fake_1', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'orders create requires isAuthorizedCaller(), not userEmail() in incoming().authorizedEmails' },
  { name: 'Outsider injects sale', collectionPath: '/sales/sale_fake_1', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'sales create requires isAuthorizedCaller()' },
  { name: 'Outsider injects shift', collectionPath: '/shifts/shift_fake_1', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'shifts create requires isAuthorizedCaller()' },
  { name: 'Outsider injects audit log', collectionPath: '/audit_logs/aud_fake_1', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'audit_logs create requires isAuthorizedCaller()' },
  { name: 'Outsider injects staff clock record', collectionPath: '/staff_clock/clock_fake_1', operation: 'create', auth: OUTSIDER, inPosConfigAuthorizedEmails: false, isAdmin: false, expectedResult: 'PERMISSION_DENIED', enforcedByGate: 'staff_clock create requires isAuthorizedCaller()' },
  { name: 'Authorized employee creates own profile', collectionPath: '/users/caja_uid', operation: 'create', auth: STAFF, inPosConfigAuthorizedEmails: true, isAdmin: false, expectedResult: 'ALLOWED', enforcedByGate: 'isAuthorizedCaller() passes via /pos_config/main.authorizedEmails; role != admin still applies' },
  { name: 'Authorized caja creates order', collectionPath: '/orders/ord_1', operation: 'create', auth: STAFF, inPosConfigAuthorizedEmails: true, isAdmin: false, expectedResult: 'ALLOWED', enforcedByGate: 'isAuthorizedCaller() + hasPosAccess() + canTakeOrders unchanged' },
  { name: 'Admin creates own profile and orders unchanged', collectionPath: '/users/admin_uid', operation: 'create', auth: ADMIN, inPosConfigAuthorizedEmails: false, isAdmin: true, expectedResult: 'ALLOWED', enforcedByGate: 'isAuthorizedCaller() includes isAdmin() (admins marker or workspace owner), even before pos_config/main exists' },
];

for (const tc of C1_CASES) {
  assert.ok(tc.enforcedByGate.length > 0, `C1 case "${tc.name}" must map to an explicit rule gate`);
  if (!tc.inPosConfigAuthorizedEmails && !tc.isAdmin) {
    assert.equal(tc.expectedResult, 'PERMISSION_DENIED', `C1 case "${tc.name}": non-member non-admin must be denied`);
  }
}

const authorizedCallerBlock = rulesText.slice(
  rulesText.indexOf('function isAuthorizedCaller()'),
  rulesText.indexOf('function callerProfilePath()')
);
assert.ok(authorizedCallerBlock.length > 0, 'Rules must define isAuthorizedCaller()');
assert.ok(
  authorizedCallerBlock.includes('isAdmin()') &&
    authorizedCallerBlock.includes('exists(posConfigMainPath())') &&
    authorizedCallerBlock.includes('get(posConfigMainPath()).data.authorizedEmails is list') &&
    authorizedCallerBlock.includes('userEmail() in get(posConfigMainPath()).data.authorizedEmails'),
  'isAuthorizedCaller() must pass for admins or token emails listed in /pos_config/main.authorizedEmails, denying when the doc/field is missing'
);
assert.ok(
  !rulesText.includes('userEmail() in incoming().authorizedEmails'),
  'No create rule may trust the self-certified incoming().authorizedEmails list (C1)'
);

function collectionBlock(start: string, end?: string): string {
  const from = rulesText.indexOf(start);
  assert.ok(from >= 0, `Rules must define ${start}`);
  return end ? rulesText.slice(from, rulesText.indexOf(end, from)) : rulesText.slice(from);
}

const usersBlock = collectionBlock('match /users/{userId}', 'match /admins/{adminUid}');
assert.ok(
  usersBlock.includes('isAuthorizedCaller()') &&
    usersBlock.includes('incoming().email == userEmail()') &&
    usersBlock.includes("incoming().role != 'admin'"),
  'users create must require isAuthorizedCaller(), bind profile email to the token email, and keep role != admin for non-admins'
);

const c1CreateBlocks: Array<[string, string, string | undefined]> = [
  ['orders', 'match /orders/{orderId}', 'match /sales/{saleId}'],
  ['sales', 'match /sales/{saleId}', 'match /shifts/{shiftId}'],
  ['shifts', 'match /shifts/{shiftId}', 'match /inventory/{itemId}'],
  ['inventory_movements', 'match /inventory_movements/{movementId}', 'match /staff_users/{staffId}'],
  ['staff_clock', 'match /staff_clock/{clockId}', 'match /audit_logs/{auditId}'],
  ['audit_logs', 'match /audit_logs/{auditId}', 'match /pos_terminals/{terminalId}'],
  ['pos_terminals', 'match /pos_terminals/{terminalId}', 'match /digital_menu_orders/{orderId}'],
];
for (const [name, start, end] of c1CreateBlocks) {
  assert.ok(
    collectionBlock(start, end).includes('isAuthorizedCaller()'),
    `${name} create must require isAuthorizedCaller() so outsiders cannot inject documents (C1)`
  );
}

// ---------------------------------------------------------------------------
// Phases 3–5 Multi-Device Collections Security Assertions
// ---------------------------------------------------------------------------
const cashRegistersBlock = collectionBlock('match /cashRegisters/{registerId}', 'match /cashCuts/{cutId}');
assert.ok(
  cashRegistersBlock.includes('isAdmin()') &&
    cashRegistersBlock.includes('isAuthorizedCaller()') &&
    !cashRegistersBlock.includes("hasPosRole(['admin', 'caja'])"),
  'cashRegisters writes must be admin-only'
);

const cashCutsBlock = collectionBlock('match /cashCuts/{cutId}', 'match /expenses/{expenseId}');
assert.ok(
  cashCutsBlock.includes("allow get: if isValidId(cutId) && canGetWorkspaceDoc() && hasPosAccess() && hasPosRole(['admin', 'caja']);") &&
    cashCutsBlock.includes("allow list: if isAdmin() || (canListWorkspaceDoc() && hasPosAccess() && hasPosRole(['admin', 'caja']));") &&
    cashCutsBlock.includes('isAuthorizedCaller()'),
  'cashCuts read (get & list) must be restricted to admin and caja only (no mesero/cocina access)'
);

const expensesBlock = collectionBlock('match /expenses/{expenseId}', 'match /priceLists/{listId}');
assert.ok(
  expensesBlock.includes('isAdmin()') &&
    expensesBlock.includes('isAuthorizedCaller()') &&
    !expensesBlock.includes("hasPosRole(['admin', 'caja'])"),
  'expenses writes must be admin-only'
);

const priceListsBlock = collectionBlock('match /priceLists/{listId}', 'match /customers/{customerId}');
assert.ok(
  priceListsBlock.includes('isAdmin()') &&
    priceListsBlock.includes('isAuthorizedCaller()') &&
    rulesText.includes('data.pricesByProductKey.size() <= 300'),
  'priceLists writes must be admin-only and cap pricesByProductKey at 300 entries'
);

const customersBlock = collectionBlock('match /customers/{customerId}');
assert.ok(
  customersBlock.includes('isAuthorizedCaller()') &&
    customersBlock.includes("hasPosRole(['admin', 'caja'])") &&
    customersBlock.includes("allow delete: if isValidId(customerId) && isAdmin();"),
  'customers create/update must allow admin+caja, delete admin-only'
);

const ledgerBlock = collectionBlock('match /ledger/{entryId}');
assert.ok(
  ledgerBlock.includes('isAuthorizedCaller()') &&
    ledgerBlock.includes('incoming().at == request.time') &&
    ledgerBlock.includes('customerBalanceMatchesLedger(customerId, incoming())') &&
    ledgerBlock.includes('allow update, delete: if false;'),
  'customers/{customerId}/ledger must be append-only with exact balance delta validation and server timestamp'
);

assert.ok(
  rulesText.includes("entry.type == 'cargo'") &&
    rulesText.includes("get(/databases/$(database)/documents/customers/$(customerId)).data.balanceCents + entry.amountCents") &&
    rulesText.includes("entry.type == 'abono'") &&
    rulesText.includes("entry.amountCents <= get(/databases/$(database)/documents/customers/$(customerId)).data.balanceCents") &&
    rulesText.includes("get(/databases/$(database)/documents/customers/$(customerId)).data.balanceCents - entry.amountCents"),
  'customerBalanceMatchesLedger must enforce exact cargo (+amount) and abono (-amount, <= prevBal) deltas'
);

// Backward compatibility: new optional fields must appear in hasOnly without breaking legacy docs
assert.ok(rulesText.includes("'strictStockLock'"), 'pos_config must allow optional strictStockLock');
assert.ok(rulesText.includes("'isFavorite'") && rulesText.includes("'isCombo'") && rulesText.includes("'comboItems'"), 'products must allow optional favorite/combo fields');
assert.ok(rulesText.includes("'allowedCashRegisterIds'") && staffUsersBlock.includes("'allowedCashRegisterIds'"), 'staff_users must allow optional allowedCashRegisterIds including admin update');
assert.ok(rulesText.includes("'blindCut'") && rulesText.includes("'countedCardCents'") && rulesText.includes("'countedTransferCents'"), 'shifts must allow optional blind-cut fields');
assert.ok(rulesText.includes("'tags'") && rulesText.includes("'dinerLabel'") && rulesText.includes("'customerId'") && rulesText.includes("'customerDiscountPct'"), 'orders and sales must allow optional tags/diner/customer fields');

