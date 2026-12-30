# Security Specification & Payload-First TDD — Barbachu POS Firestore

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every unspecified path in `/databases/{database}/documents` is denied read and write access (`allow read, write: if false;`).
2. **Email Verification, Case Normalization & Identity Integrity**: All write operations require `request.auth != null && request.auth.token.email_verified == true`. Email comparisons normalize `request.auth.token.email.lower()`. Any `ownerUid` or `uid` field set on creation must equal `request.auth.uid` and remain immutable on updates.
3. **Admin Privileges, Recovery & No Self-Escalation**: Only administrators registered in `/admins/{uid}` or the verified workspace owner recorded in `/pos_config/main.ownerUid` (`isWorkspaceOwner()`) can modify catalog products (`/products`), menu sections (`/menu_sections`), delete sales/orders/inventory, manage `/staff_users`, restore `/admins/{uid}`, or edit `/pos_config` permissions and authorized emails. Initial self-provisioning on `/admins/{uid}` is strictly limited to an uninitialized workspace (`!exists(posConfigMainPath())`). Self-registered `/users/{userId}` profiles cannot escalate `role` to `'admin'`.
4. **Server-Side `acceso-pos` & Role Matrix Enforcement**: Authenticated operators must hold an active role in `/users/{uid}` whose `/pos_config/main.permissions[role]['acceso-pos'] == true` (`hasPosAccess()`). Role permissions are enforced server-side:
   - `admin`: full workspace, catalog/price CRUD, staff, inventory configuration.
   - `caja`: payments (`/sales`), cash shifts (`/shifts`), discounts (if enabled), closing paid orders.
   - `mesero`: order taking and open order edits (`/orders`) without modifying prices/catalog, closing paid orders, applying unauthorized discounts, or managing cash shifts.
   - `cocina`: KDS preparation status transitions (`items`, `status`, `updatedAt`) on open orders only, with zero access to totals, discounts, payments, or catalog edits.
5. **Terminal State & Append-Only Audit**: Audit logs (`/audit_logs`) and inventory movements (`/inventory_movements`) are strictly append-only (no client `update` or `delete`). Closed & paid orders (`paid == true && status == 'closed'`) and closed shifts (`isOpen == false`) cannot be modified by non-admin staff.
6. **PII Isolation & Hashed Staff PINs**: `/users/{userId}` (containing `email`) can ONLY be read by the document owner (`request.auth.uid == userId`) or verified Admin (`isAdmin()`). Staff records in `/staff_users` store salted PBKDF2-SHA256 `pinHash` values and masked `pin` (`'****'`) rather than plaintext PINs.
7. **Bounded Payloads, Multi-Item Order Guard & Path Hardening**: Every document ID path variable must satisfy `isValidId(id)` (`^[a-zA-Z0-9_\\-]+$`, `size() <= 128`). Order/sale `items` validate head (`items[0]`) and tail (`items[size-1]`) element schemas, types, prices, and quantities (`1..99`), bounded to `1..100` lines, and product `modifierGroups` validate bounded lists (`<= 8` groups, `<= 20` options) keeping multi-document transactions well within Firestore's evaluation budget.
8. **Server Timestamps & Closed Public Order Channels**: `createdAt`, `updatedAt`, `grantedAt` are validated against `request.time`. Customers cannot write directly to the POS database: `/digital_menu_orders/{orderId}` and `/menu_order_status/{orderId}` are locked down completely (`allow read, write: if false;`), and customer delivery orders are routed exclusively via WhatsApp (`/api/pedir`).

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Order Write**: Unauthenticated client attempts `create /orders/ord1` -> Denied (`isVerified()` fails).
2. **Unverified Email Admin Spoof**: User with `email_verified: false` attempts admin write -> Denied (`isVerified()` / `email_verified == true` check fails).
3. **Self-Assigned Admin Escalation**: Non-admin user creates `/users/{uid}` with `role: "admin"` -> Denied (`isAdmin() || incoming().role != 'admin'`).
4. **Ghost Field / Shadow Update**: Authenticated user creates `/products/701` with valid fields plus `"isSecretFree": true` -> Denied (`keys().hasOnly(...)` fails).
5. **Path ID Poisoning**: User attempts `create /orders/../../../admin` or 500-char ID -> Denied (`isValidId` regex & size check fails).
6. **PII Blanket Read**: Non-admin user B attempts `get /users/userA` or `list /users` -> Denied (`isOwner(userId) || isAdmin()` blocks cross-user reads).
7. **Unauthorized Catalog Price Tampering**: Non-admin waiter/cashier/kitchen updates `/products/701` priceCents -> Denied (only `isAdmin()` can write `/products`).
8. **Order Owner Hijacking on Update**: Waiter updates `/orders/ord1` changing `ownerUid` to another UID -> Denied (`incoming().ownerUid == existing().ownerUid` check fails).
9. **Closed Order Mutability**: Non-admin waiter updates `/orders/ord1` after `existing().paid == true` -> Denied (terminal state lock).
10. **Audit Log Tampering / Deletion**: Admin or staff attempts `update` or `delete` on `/audit_logs/aud1` -> Denied (`allow update, delete: if false;`).
11. **Oversized Array / Note Denial-of-Wallet**: Client submits an order with 500 items or 100KB note -> Denied (`items.size() <= 100` and `note.size() <= 300` fail).
12. **Client-Delegated List Scraping**: Unauthorized user outside `authorizedEmails` attempts `list /orders` -> Denied (`canListWorkspaceDoc()` blocks unauthorized queries).

## 3. Phases 3–5 Multi-Device Collections & Hardening
1. **`cashRegisters`, `expenses`, `priceLists`**: Readable only by verified workspace staff with `acceso-pos`; writable (`create`/`update`/`delete`) **exclusively by `isAdmin()`**. `priceLists.pricesByProductKey` is bounded to `<= 300` entries.
2. **`cashCuts` Privacy**: Restricted **`get` and `list` to `admin` and `caja` only** (`hasPosRole(['admin', 'caja'])`); `mesero` and `cocina` cannot inspect cash shift cuts or discrepancies. `create` allowed for `admin` and `caja`; `update`/`delete` restricted to `admin`. Difference fields (`differenceCents`, `cardDifferenceCents`, `transferDifferenceCents`) are validated against expected vs counted values.
3. **`customers` & `customers/{customerId}/ledger` Exact-Delta Atomicity**: `customers` readable by workspace staff with `acceso-pos`, `create`/`update` by `admin` and `caja`, `delete` by `admin`. `ledger` is strictly **append-only** (`update`/`delete: if false;`) and enforces via `customerBalanceMatchesLedger()` that `getAfter(customer).balanceCents` equals `balanceAfterCents` AND matches the exact delta of `prevBal + amountCents` (for `cargo`) or `prevBal - amountCents` (for `abono`, requiring `amountCents <= prevBal`), with `at == request.time`.
4. **Backward Compatibility**: All new fields on `pos_config/main`, `products`, `staff_users`, `orders`, `sales`, and `shifts` are strictly optional in `hasOnly([...])` and excluded from `hasAll([...])`, preserving full compatibility with legacy documents.

