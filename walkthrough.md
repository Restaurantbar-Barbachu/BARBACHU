# Security Summary

## Hardened Access Control & Financial Integrity (`firestore.rules`)
- **Separated `mesero` vs `caja` order permissions**: `mesero` accounts can only create or edit open orders (`paid == false`, non-closed status) with `canTakeOrders`, cannot mark an order as `paid: true`, cannot transition an order to `closed` without explicit `canCancelOrders` permission, and cannot change `discountCents` without `canApplyDiscount`. `caja` accounts require `canCollectPayment` to close paid orders and `canApplyDiscount` to apply discounts.
- **Role helper enforcement**: `isWorkspaceRoleMember(allowedRoles)` now enforces `hasPosAccess()` alongside workspace membership and role verification so disabled roles are blocked server-side even if listed in `authorizedEmails`.
- **Inventory protection**: Non-admin inventory updates on `/inventory/{itemId}` are restricted exclusively to `caja` with `canCollectPayment` modifying only `['stock', 'updatedAt']`; `minStock`, `maxStock`, costs, and descriptions are strictly admin-only, and `mesero`/`cocina` have zero write access to `/inventory`.
- **Cash shift integrity**: Non-admin updates to `/shifts/{shiftId}` enforce `totalSalesCents == cashSalesCents + cardSalesCents + transferSalesCents`, require `canCashShiftCut`, verify `closedAt == request.time`, and validate `differenceCents == actualCashCents - expectedCashCents` on shift close.
- **Masked staff PIN storage**: Writes to `/staff_users/{staffId}` require masked `pin == '****'` and salted `pinHash` (allowing legacy email-whitelist reconciliation only when `affectedKeys` is strictly `['authorizedEmails']`).

## Authentication & PIN Hardening (`src/utils/pinSecurity.ts`)
- Upgraded PBKDF2-SHA256 work factor from `10,000` to `100,000` iterations for all new hashes while preserving verification compatibility with existing `10,000`-iteration hashes stored in Firestore.
- Removed the insecure `Math.random()` fallback in `randomSaltHex()` so missing `crypto.getRandomValues` fails closed with an explicit error.

## Server, Build & Code Quality Hardening
- Fixed production startup (`package.json` `build` compiles `server.ts` + `api/pedir.js` via `tsconfig.server.json` into `dist-server/`, and `npm start` executes `NODE_ENV=production node dist-server/server.js` cleanly on Node 20/22).
- Added strict HTTP response security headers (`Content-Security-Policy` in production, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `/sw.js` cache headers) in `server.ts` matching `vercel.json`.
- Deduplicated `/api/pedir` handling by importing `api/pedir.js` directly inside `vite.config.ts` and `server.ts`.
- Expanded linting across TypeScript, React Hooks, JSX, JavaScript, and Firestore rules (`tsc --noEmit`, `oxlint`, and `eslint`), removed silent error handlers and unnecessary metadata-only Firestore snapshot emissions on public menu queries, and removed the orphaned `android/android/` duplicate folder.
- Dependency audit note (`npm audit --omit=dev`): 10 advisories remain in upstream transitive packages (`firebase` / `@grpc/grpc-js` and PWA build dependencies) with no safe non-breaking automatic patch available; runtime public surfaces remain unexposed to customer writes.

---

## PoC Verification

- **Firestore rules & adversarial payloads (`firestore.rules.test.ts`)**: Verified all 12 adversarial cases plus new assertions confirming `mesero` cannot write `paid: true` or alter discounts without `canApplyDiscount`, `mesero`/`cocina` cannot write `/inventory`, `caja` cannot modify `minStock`/`maxStock`, `isWorkspaceRoleMember` enforces `hasPosAccess()`, `/shifts` validates sales totals and closing cash differences, and `/staff_users` enforces `pin == '****'` and `pinHash`.
- **PIN hashing upgrade (`src/utils/pinSecurity.test.ts`)**: Verified `hashPin()` produces unique salted `pbkdf2_sha256$100000$...` hashes and `verifyPinSecret()` verifies both 100k-iteration hashes and existing 10k-iteration Firestore hashes while rejecting `****` sentinels.
- **Full automated suite & build verification**:
  - `npm run lint`: Passed with 0 errors (`tsc --noEmit`, `oxlint`, `eslint` including `@firebase/eslint-plugin-security-rules`).
  - `npm test`: Passed 144 / 144 tests across 9 suites.
  - `npm run build` & production server smoke test (`NODE_ENV=production node dist-server/server.js`): Served `HTTP 200` on `/` and `/api/pedir` with `X-Content-Type-Options`, `Content-Security-Policy`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security` headers.
- **Live Firestore rules deployment**: Deployed updated `firestore.rules` via `DeployRules` RPC cleanly.
