# Barbachu — Restaurante Bar & POS Operativo

Sistema integral de **Punto de Venta (POS)** en tiempo real y **Menú Digital** para **Barbachu Restaurante Bar**, desarrollado en React, TypeScript, Tailwind CSS, Vite, Express y Firebase/Firestore.

---

## Estructura del Repositorio

- `src/` — Código fuente de la aplicación (`components/{admin,common,firebase,inventory,kds,menu,pos}`, `data/`, `db/`, `hooks/`, `lib/`, `middleware/`, `utils/` y pruebas unitarias `*.test.ts`).
- `public/` — Iconos PWA (`favicon.ico`, `icon.svg`, `pwa-*.png`, `apple-touch-icon.png`, `og-image.png`), `manifest.json`, `robots.txt`, `sitemap.xml` y `sw-push.js`.
- `api/` — Endpoint serverless `/api/pedir.js` para redirección segura a WhatsApp (pedidos a domicilio y consultas del menú) leyendo `WA_NUMBER` desde variables de entorno.
- `functions/` — Firebase Cloud Functions v2 para validación de PIN, precios, descuentos y cobros en servidor.
- `e2e/` — Pruebas End-to-End con Playwright (`cashier-checkout.spec.ts`, `waiter-and-kds.spec.ts`).
- `docs/` — Documentación técnica (`ANDROID_BUILD.md`, `GUIA_STOCK_MIN_MAX.md`, `security_spec.md`).
- `android/` — Proyecto nativo Capacitor (`com.barbachu.pos`) conectado al build web (excluye `android/app/src/main/assets/public/`, `*.apk` y `*.aab` en Git).
- `.github/workflows/` — Flujos de CI (`vite-ci.yml`, `codeql.yml`, `ui-check.yml`, `playwright-e2e.yml`) con `npm ci`, caché de `npm` y acciones fijadas por SHA.
- `.github/dependabot.yml` — Actualizaciones semanales automáticas para `npm` y `github-actions`.
- Raíz — Reglas e índices de Firestore (`firestore.rules`, `firestore.rules.test.ts`, `firestore.indexes.json`), configuración (`package.json`, `package-lock.json`, `capacitor.config.ts`, `firebase.json`, `server.ts`, `vite.config.ts`, `vercel.json`) y `README.md`.

---

## Flujo de Ramas y GitHub (`Restaurantbar-Barbachu/Barbachu`)

- Repositorio **privado** dentro de la organización `Restaurantbar-Barbachu`.
- La rama principal **`main` está protegida**: todo cambio entra mediante **Pull Request** con revisión aprobada y checks de CI en verde (`POS Vite CI`, `CodeQL Advanced`, `UI Check`).
- Usa ramas descriptivas para cada cambio:
  - `feature/<nombre>` para nuevas funcionalidades (ej. `feature/product-modifiers`)
  - `fix/<nombre>` para correcciones (ej. `fix/kds-routing`)

---

## Roles y Seguridad en POS y Firestore

- **`admin`**: Acceso total, único rol autorizado para editar catálogo, precios, disponibilidad rápida (agotado/stock), empleados, matriz de permisos e inventario.
- **`caja`**: Cobro de cuentas, apertura/corte de turno (Corte Z), caja e historial operativo.
- **`mesero`**: Comandero, Mapa de Mesas e Historial de cuentas sin acceso a caja, catálogo/precios, administración ni totales financieros.
- **`cocina`**: Tablero KDS (Cocina y Barra) para preparar/marcar comandas sin acceso a comandero, caja, catálogo ni finanzas.
- El permiso **`acceso-pos`** se valida tanto al iniciar sesión con PIN como en las reglas de seguridad de servidor (`firestore.rules`).
- **Canal de clientes (solo WhatsApp):** El Menú Digital arma pedidos a domicilio y consultas exclusivamente por WhatsApp (`/api/pedir`). Las colecciones heredadas `digital_menu_orders` y `menu_order_status` están cerradas por completo (`allow read, write: if false;`) en `firestore.rules`.

---

## Configuración Local y Variables de Entorno

1. Copia `.env.example` a `.env` y completa tus variables reales (nunca versiones `.env` ni credenciales):
   - `WA_NUMBER` — Número de WhatsApp Business utilizado únicamente en el servidor (`/api/pedir`).
   - `VITE_PUBLIC_PHONE` — Teléfono público opcional mostrado en el menú digital.
   - `VITE_ADMIN_EMAIL` — Correo administrador inicial opcional (el acceso Admin principal se gestiona vía `/admins/{uid}` y recuperación de propietario en `/pos_config/main.ownerUid`).
   - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` — Credenciales de proyecto Firebase para builds fuera de AI Studio.
   - `VITE_VAPID_PUBLIC_KEY` — Llave pública VAPID opcional para notificaciones Web Push.
2. Instala dependencias exactas desde `package-lock.json` y ejecuta:

```bash
npm ci
npm run dev      # Servidor unificado Express + Vite + /api/pedir en el puerto 3000
npm run lint     # Verificación de TypeScript y ESLint (incluye firestore.rules)
npm test         # Pruebas unitarias y verificación estructural de firestore.rules
npm run build    # Compilación para producción en dist/
npm start        # Servidor Express de producción en el puerto 3000
```
