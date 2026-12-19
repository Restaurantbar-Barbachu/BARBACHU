# Compilar APK Android — Barbachu POS

El proyecto incluye una aplicación Android nativa generada con **Capacitor (`com.barbachu.pos`)** en la carpeta `android/`, conectada al mismo build de React/Vite, IndexedDB offline y Firebase Firestore.

## Requisitos en tu computadora
- **Node.js 22+**
- **Android Studio** (con Android SDK 36 y JDK 21)

## Comandos rápidos
1. Instalar dependencias exactas:
   ```bash
   npm ci
   ```
2. Compilar el proyecto web y sincronizar los archivos dentro de Android:
   ```bash
   npm run android:sync
   ```
3. Abrir en Android Studio para generar el APK o instalar por USB:
   ```bash
   npm run android:open
   ```
   O compilar directamente el APK Debug desde terminal:
   ```bash
   cd android && ./gradlew assembleDebug
   ```
   El APK queda en: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Nota de CI
Los flujos activos en `.github/workflows/` verifican la web app (`POS Vite CI`, `CodeQL Advanced`, `UI Check`). Si deseas compilación automática del APK en GitHub Actions, puedes agregar un workflow dedicado de Android más adelante sin bloquear los PRs web.
