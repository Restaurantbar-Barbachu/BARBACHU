// Modo de pruebas/diseño de Barbachu.
//
// ÚNICO punto donde se lee el flag de demo. Solo se activa en un build de
// pruebas separado (`npm run dev:demo` / `npm run build:demo`, que compilan
// con `--mode demo` y fijan VITE_BARBACHU_DEMO=1 vía `define` en
// vite.config.ts). En el build de producción el flag vale "0", así que Vite
// elimina el código demo del bundle (dead-code elimination): no existe
// bypass por URL, query param ni localStorage en producción.
//
// Con el flag activo la app entra sin verificación de cuenta (sin Google ni
// PIN) pero queda aislada de producción: config de Firebase ficticia, cero
// suscripciones/escrituras a Firestore real, datos semilla locales y
// WhatsApp simulado. Ver README, sección "Versión de pruebas y diseño".
declare const __BARBACHU_DEMO__: boolean | undefined;

// __BARBACHU_DEMO__ lo fija vite.config.ts desde el modo de compilación
// (equivalente a VITE_BARBACHU_DEMO=1 solo con --mode demo). Se usa una
// constante de compilación, no import.meta.env, para que el build de
// producción elimine el código demo y los tests de Node no truenen.
export const IS_DEMO_MODE: boolean =
  typeof __BARBACHU_DEMO__ !== 'undefined' && __BARBACHU_DEMO__ === true;
