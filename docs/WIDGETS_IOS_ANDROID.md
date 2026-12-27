# Arquitectura de Widgets Nativos — Barbachu POS (Android e iOS)

Los widgets de pantalla de inicio son componentes nativos (`AppWidgetProvider` en Android y `WidgetKit` / `SwiftUI` en iOS): **no ejecutan HTML ni React**. Esta guía documenta el contrato de datos compartido, la integración ya incluida en Android y la plantilla lista para Xcode en iOS.

---

## 1. Contrato de datos (`BarbachuWidgetSnapshot`)

Definido en `src/lib/widgetBridge.ts`. Solo almacena métricas operativas no sensibles (sin PIN, sin datos personales, sin tokens):

```json
{
  "openOrdersCount": 4,
  "readyKitchenCount": 2,
  "dailySalesCents": 1245000,
  "syncStatus": "synced",
  "updatedAt": "2026-12-27T18:30:00.000Z"
}
```

| Campo | Tipo | Descripción |
| :--- | :--- | :--- |
| `openOrdersCount` | `number` | Pedidos abiertos actualmente en salón / barra / reparto. |
| `readyKitchenCount` | `number` | Comandas listas en cocina (`status === 'ready'`). |
| `dailySalesCents` | `number` | Ventas acumuladas del día en centavos MXN. |
| `syncStatus` | `'synced' \| 'syncing' \| 'offline' \| 'error'` | Estado actual de sincronización con Firestore. |
| `updatedAt` | `string` (ISO-8601) | Última actualización emitida por el POS. |

### Claves de almacenamiento compartidas
- **Web / PWA (`localStorage`)**: `barbachu.widget.snapshot.v1`
- **Android (`SharedPreferences`)**: archivo `barbachu_widget_prefs`, clave `barbachu_widget_snapshot`
- **iOS (`UserDefaults` con App Group)**: suite `group.com.barbachu.pos`, clave `barbachu_widget_snapshot`
- **Plugin de Capacitor**: `BarbachuWidget` (`updateSnapshot({ json })` y `clearSnapshot()`)

---

## 2. Flujo de datos desde la app hacia el widget

1. Cuando cambian pedidos abiertos, órdenes listas, ventas del día o el estado de sincronización en `PosView.tsx`, se invoca `saveAndSyncWidgetSnapshot(...)`.
2. `widgetBridge.ts` valida y limpia el objeto (descarta campos extra), guarda en `localStorage` de forma síncrona y, si detecta entorno nativo (`Capacitor.isNativePlatform()`), envía el JSON de forma no bloqueante al plugin nativo `BarbachuWidget`.
3. **En Android**, `BarbachuWidgetPlugin.java` guarda el JSON en `SharedPreferences("barbachu_widget_prefs")` y dispara `BarbachuWidgetProvider.updateAllWidgets(context)`.
4. **En iOS**, un plugin nativo equivalente escribe el JSON en `UserDefaults(suiteName: "group.com.barbachu.pos")` y llama a `WidgetCenter.shared.reloadAllTimelines()`.

---

## 3. Android (implementado en `android/`)

### Archivos creados/modificados
- `android/app/src/main/java/com/barbachu/pos/widget/WidgetSnapshotStore.java`
- `android/app/src/main/java/com/barbachu/pos/widget/BarbachuWidgetProvider.java`
- `android/app/src/main/java/com/barbachu/pos/widget/BarbachuWidgetPlugin.java`
- `android/app/src/main/java/com/barbachu/pos/MainActivity.java` (registra `BarbachuWidgetPlugin`)
- `android/app/src/main/res/layout/barbachu_widget.xml`
- `android/app/src/main/res/xml/barbachu_widget_info.xml`
- `android/app/src/main/res/drawable/widget_bg_barbachu.xml`
- `android/app/src/main/res/drawable/widget_btn_gold.xml`
- `android/app/src/main/res/drawable/widget_btn_surface.xml`
- `android/app/src/main/res/values/strings.xml`
- `android/app/src/main/AndroidManifest.xml`

### Cómo compilar y probar en Android Studio
1. Ejecuta `npm run android:sync` para compilar el frontend y sincronizar assets en `android/`.
2. Abre el proyecto en Android Studio con `npm run android:open`.
3. Ejecuta la app en un emulador o dispositivo Android (API 26+).
4. Inicia sesión en Barbachu POS para generar el primer snapshot.
5. Mantén presionada la pantalla de inicio → **Widgets** → **Barbachu POS**.
6. Verifica:
   - Actualización manual tocando el botón de recarga del widget (`ACTION_REFRESH_WIDGET`).
   - Deep links: tocar **POS** abre `/?view=pos` y tocar **Cocina** abre `/?view=kitchen`.
   - Fondo oscuro `#0A0A0B`, texto `#F0E6D3`, acento dorado `#C8A84B` y `contentDescription` en íconos.

---

## 4. iOS (plantilla en `native/ios-widget/`)

El repositorio no incluye la carpeta `ios/` para no afectar `npm run android:sync`. Cuando compiles en macOS con Xcode:

### Archivos plantilla listos
- `native/ios-widget/WidgetSnapshot.swift`
- `native/ios-widget/BarbachuWidget.swift`
- `native/ios-widget/BarbachuWidgetBundle.swift`

### Pasos manuales en Xcode
1. Instala la plataforma iOS (requiere macOS):
   ```bash
   npm run build
   npx cap add ios
   npx cap sync ios
   npx cap open ios
   ```
2. En Xcode, añade un nuevo target: **File → New → Target → Widget Extension** llamado `BarbachuWidget`.
3. Reemplaza los archivos generados por las tres plantillas de `native/ios-widget/`.
4. Habilita **App Groups** (`Signing & Capabilities → + Capability → App Groups`) en **ambos** targets (`App` y `BarbachuWidget`) usando exactamente el identificador:
   ```
   group.com.barbachu.pos
   ```
5. Registra el esquema URL `barbachupos` en **Info → URL Types** del target `App` para atender los deep links:
   - `barbachupos://pos`
   - `barbachupos://kitchen`
6. Añade un plugin Swift (`BarbachuWidgetPlugin.swift`) dentro del target `App` que guarde el string `json` en `UserDefaults(suiteName: "group.com.barbachu.pos")?.set(json, forKey: "barbachu_widget_snapshot")` y ejecute `WidgetCenter.shared.reloadAllTimelines()`.
7. Ejecuta ambos targets en el simulador de iOS, abre la galería de widgets y agrega **Barbachu POS** en tamaño pequeño (`systemSmall`) o mediano (`systemMedium`).

---

## 5. Deep links en el cliente web

Si deseas enrutar automáticamente al tocar el widget cuando la app ya está abierta, lee `window.location.search` (`?view=pos` / `?view=kitchen`) o el evento `appUrlOpen` de `@capacitor/app` para esquemas `barbachupos://pos` y `barbachupos://kitchen`.
