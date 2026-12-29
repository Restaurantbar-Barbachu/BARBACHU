import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  collection,
  connectFirestoreEmulator,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getDocsFromServer,
  initializeFirestore,
  limit,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  terminate,
  where,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import {
  buildFirestoreIndexedDbNames,
  evaluateRecoveryAction,
  FIRESTORE_CACHE_MODE_KEY,
  FIRESTORE_LAST_RECOVERY_KEY,
  isFirestoreInternalAssertionError,
  type FirestoreCacheMode,
} from '../utils/firestoreRecovery';
import {
  isCompleteFirebaseConfig,
  isOfflineFirestoreProbeError,
  normalizeFirebaseConfigSources,
} from '../utils/firebaseConfig';

function getViteEnv(key: string): string | undefined {
  return (import.meta as { env?: Record<string, string | undefined> }).env?.[key];
}

interface FirebaseAppletConfigShape {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  firestoreDatabaseId?: string;
}

function resolveFirebaseConfig(): FirebaseAppletConfigShape {
  let localCfg: Partial<FirebaseAppletConfigShape> = {};
  try {
    const localModules = import.meta.glob<{ default?: Partial<FirebaseAppletConfigShape> }>(
      '../../firebase-applet-config.json',
      { eager: true }
    );
    localCfg = Object.values(localModules)[0]?.default || {};
  } catch {
    // Non-Vite runtime (e.g., node:test via tsx) relies on environment variables
  }

  return normalizeFirebaseConfigSources({
    envApiKey: getViteEnv('VITE_FIREBASE_API_KEY'),
    envAuthDomain: getViteEnv('VITE_FIREBASE_AUTH_DOMAIN'),
    envProjectId: getViteEnv('VITE_FIREBASE_PROJECT_ID'),
    envStorageBucket: getViteEnv('VITE_FIREBASE_STORAGE_BUCKET'),
    envMessagingSenderId: getViteEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'),
    envAppId: getViteEnv('VITE_FIREBASE_APP_ID'),
    envDatabaseId: getViteEnv('VITE_FIREBASE_FIRESTORE_DATABASE_ID'),
    localApiKey: localCfg.apiKey,
    localAuthDomain: localCfg.authDomain,
    localProjectId: localCfg.projectId,
    localStorageBucket: localCfg.storageBucket,
    localMessagingSenderId: localCfg.messagingSenderId,
    localAppId: localCfg.appId,
    localDatabaseId: localCfg.firestoreDatabaseId,
  });
}

export const BOOTSTRAPPED_ADMIN_EMAIL = (getViteEnv('VITE_ADMIN_EMAIL') || '').trim().toLowerCase();

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return Boolean(
    BOOTSTRAPPED_ADMIN_EMAIL &&
      typeof email === 'string' &&
      email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );
}

const rawFirebaseConfig = resolveFirebaseConfig();
export const isFirebaseConfigured = isCompleteFirebaseConfig(rawFirebaseConfig);

const firebaseConfig: FirebaseAppletConfigShape = isFirebaseConfigured
  ? rawFirebaseConfig
  : {
      ...rawFirebaseConfig,
      apiKey: rawFirebaseConfig.apiKey || 'unconfigured-firebase-placeholder',
      authDomain: rawFirebaseConfig.authDomain || 'unconfigured.invalid',
      projectId: rawFirebaseConfig.projectId || 'barbachu-unconfigured',
      appId: rawFirebaseConfig.appId || '1:000000000000:web:unconfigured',
    };

export const FIREBASE_CONFIG = firebaseConfig;

export const firebaseApp = initializeApp(firebaseConfig);
const app = firebaseApp;

const isLocalhostBrowser =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

export const isFirebaseEmulatorActive =
  isLocalhostBrowser && getViteEnv('VITE_USE_FIREBASE_EMULATOR') === 'true';

function readPersistedCacheMode(): FirestoreCacheMode {
  if (typeof window === 'undefined') return 'persistent';
  if (isFirebaseEmulatorActive) return 'memory';
  try {
    return window.sessionStorage.getItem(FIRESTORE_CACHE_MODE_KEY) === 'memory'
      ? 'memory'
      : 'persistent';
  } catch {
    return 'persistent';
  }
}

const configuredDatabaseId = firebaseConfig.firestoreDatabaseId || '(default)';

let activeCacheMode: FirestoreCacheMode = readPersistedCacheMode();

export function getFirestorePersistenceMode(): FirestoreCacheMode {
  return activeCacheMode;
}

export function getFirestoreConnectionConfig() {
  return {
    projectId: firebaseConfig.projectId,
    databaseId: configuredDatabaseId,
    authDomain: firebaseConfig.authDomain,
    usingEmulator: isFirebaseEmulatorActive,
    emulatorAuthUrl: isFirebaseEmulatorActive
      ? getViteEnv('VITE_FIREBASE_AUTH_EMULATOR_URL') || 'http://127.0.0.1:9099'
      : null,
    emulatorFirestoreHost: isFirebaseEmulatorActive
      ? getViteEnv('VITE_FIRESTORE_EMULATOR_HOST') || '127.0.0.1'
      : null,
    emulatorFirestorePort: isFirebaseEmulatorActive
      ? Number(getViteEnv('VITE_FIRESTORE_EMULATOR_PORT') || 8080)
      : null,
    persistenceMode: activeCacheMode,
    tabManager: activeCacheMode === 'memory' ? 'memoryLocalCache' : 'persistentMultipleTabManager',
  };
}

function buildBaseFirestoreSettings(): FirestoreSettings {
  if (typeof window !== 'undefined' && !isFirebaseEmulatorActive) {
    // Auto-detect buffering proxies/iframes with a 25s long-poll timeout (avoids premature
    // hanging-GET drops without aggressive 15s resets that trigger watch-stream ID: ca9 on WebKit).
    return {
      experimentalAutoDetectLongPolling: true,
      experimentalLongPollingOptions: {
        timeoutSeconds: 25,
      },
    };
  }
  return {};
}

function createResilientFirestore(): Firestore {
  const baseSettings = buildBaseFirestoreSettings();
  if (activeCacheMode === 'memory') {
    return initializeFirestore(
      app,
      { ...baseSettings, localCache: memoryLocalCache() },
      configuredDatabaseId
    );
  }
  try {
    return initializeFirestore(
      app,
      {
        ...baseSettings,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      configuredDatabaseId
    );
  } catch (err) {
    console.warn('Persistent Firestore cache unavailable; falling back to memory cache.', err);
    activeCacheMode = 'memory';
    return initializeFirestore(
      app,
      { ...baseSettings, localCache: memoryLocalCache() },
      configuredDatabaseId
    );
  }
}

// CRITICAL: Configure Firestore with named database ID and resilient offline persistence
export const db = createResilientFirestore();

let firestoreTerminated = false;

export function isFirestoreClientTerminated(): boolean {
  return firestoreTerminated;
}

function deleteIndexedDbByName(dbName: string): Promise<void> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !dbName) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = window.setTimeout(done, 700);
    try {
      const req = window.indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => {
        window.clearTimeout(timer);
        done();
      };
      req.onerror = () => {
        window.clearTimeout(timer);
        done();
      };
      req.onblocked = () => {
        window.clearTimeout(timer);
        done();
      };
    } catch {
      window.clearTimeout(timer);
      done();
    }
  });
}

function clearFirestoreWebStorageKeys(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (
          key &&
          key !== FIRESTORE_CACHE_MODE_KEY &&
          key !== FIRESTORE_LAST_RECOVERY_KEY &&
          (/^firestore[_/]/i.test(key) || key.startsWith('firebase:persistence:'))
        ) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        store.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export async function purgeFirestorePersistenceCache(options?: {
  forceMemoryMode?: boolean;
  skipTerminate?: boolean;
}): Promise<void> {
  if (options?.forceMemoryMode && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(FIRESTORE_CACHE_MODE_KEY, 'memory');
    } catch {
      // Ignore storage errors
    }
  }

  if (!options?.skipTerminate) {
    firestoreTerminated = true;
    // Terminate with short timeout so a wedged AsyncQueue never hangs recovery
    await Promise.race([
      (async () => {
        try {
          await terminate(db);
          await clearIndexedDbPersistence(db);
        } catch {
          // Ignore if already terminated or failed
        }
      })(),
      new Promise<void>((resolve) => {
        if (typeof window !== 'undefined') {
          window.setTimeout(resolve, 800);
        } else {
          resolve();
        }
      }),
    ]);
  }

  const dbNames = new Set<string>(
    buildFirestoreIndexedDbNames(firebaseConfig.projectId, configuredDatabaseId)
  );
  if (typeof window !== 'undefined' && typeof window.indexedDB?.databases === 'function') {
    try {
      const existing = await Promise.race([
        window.indexedDB.databases(),
        new Promise<IDBDatabaseInfo[]>((resolve) => window.setTimeout(() => resolve([]), 500)),
      ]);
      for (const info of existing) {
        if (info.name && /^firestore/i.test(info.name)) {
          dbNames.add(info.name);
        }
      }
    } catch {
      // Ignore if databases() enumerator is restricted
    }
  }

  await Promise.all(Array.from(dbNames).map((name) => deleteIndexedDbByName(name)));
  clearFirestoreWebStorageKeys();
}

let recoveryInFlight = false;

export async function recoverFromFirestoreInternalError(error: unknown): Promise<boolean> {
  if (typeof window === 'undefined' || !isFirestoreInternalAssertionError(error)) {
    return false;
  }
  if (recoveryInFlight) return true;
  recoveryInFlight = true;

  try {
    let lastRaw: string | null = null;
    try {
      lastRaw = window.sessionStorage.getItem(FIRESTORE_LAST_RECOVERY_KEY);
    } catch {
      lastRaw = null;
    }
    const lastAutoReloadAt = lastRaw ? Number(lastRaw) : null;
    const now = Date.now();
    const action = evaluateRecoveryAction({
      lastAutoReloadAt: Number.isFinite(lastAutoReloadAt) ? lastAutoReloadAt : null,
      now,
      persistenceMode: activeCacheMode,
    });

    if (action === 'manual_prompt') {
      await purgeFirestorePersistenceCache({ forceMemoryMode: true, skipTerminate: true });
      return false;
    }

    try {
      window.sessionStorage.setItem(FIRESTORE_LAST_RECOVERY_KEY, String(now));
      if (action === 'fallback_memory') {
        window.sessionStorage.setItem(FIRESTORE_CACHE_MODE_KEY, 'memory');
      }
    } catch {
      // Ignore sessionStorage failures
    }

    await purgeFirestorePersistenceCache({
      forceMemoryMode: action === 'fallback_memory',
    });
    window.location.reload();
    return true;
  } catch {
    recoveryInFlight = false;
    return false;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    const candidate = event.error ?? event.message;
    if (isFirestoreInternalAssertionError(candidate)) {
      event.preventDefault();
      void recoverFromFirestoreInternalError(candidate);
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isFirestoreInternalAssertionError(event.reason)) {
      event.preventDefault();
      void recoverFromFirestoreInternalError(event.reason);
    }
  });

  let sawOfflineEvent = typeof navigator !== 'undefined' && navigator.onLine === false;
  let pausedForPageHide = false;

  const resumeFirestoreNetwork = (force = false) => {
    if (firestoreTerminated || !isFirebaseConfigured) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      sawOfflineEvent = true;
      return;
    }
    if (!force && !sawOfflineEvent && !pausedForPageHide) return;
    sawOfflineEvent = false;
    pausedForPageHide = false;
    void enableNetwork(db).catch(() => {
      sawOfflineEvent = true;
    });
  };

  window.addEventListener('offline', () => {
    sawOfflineEvent = true;
  });
  window.addEventListener('online', () => resumeFirestoreNetwork());
  window.addEventListener('pagehide', () => {
    if (firestoreTerminated || !isFirebaseConfigured) return;
    // Close active WebChannel Listen streams gracefully before BFCache/navigation kills them.
    pausedForPageHide = true;
    void disableNetwork(db).catch(() => undefined);
  });
  window.addEventListener('pageshow', () => {
    if (pausedForPageHide || sawOfflineEvent) {
      resumeFirestoreNetwork(true);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (sawOfflineEvent || pausedForPageHide)) {
      resumeFirestoreNetwork(true);
    }
  });
}

function createResilientAuth(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(app);
  }
  try {
    // Use localStorage-backed persistence instead of indexedDBLocalPersistence to avoid
    // Firebase Auth's 2.5s cross-tab IndexedDB polling timeout (Error: DB_TIMEOUT) on
    // iOS WebKit, iframes, and devices sharing IndexedDB with Firestore offline cache.
    return initializeAuth(app, {
      persistence: [browserLocalPersistence, browserSessionPersistence, inMemoryPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    // Reuse existing instance if already initialized (e.g., HMR)
    return getAuth(app);
  }
}

export const auth = createResilientAuth();

if (isFirebaseEmulatorActive) {
  const authUrl = getViteEnv('VITE_FIREBASE_AUTH_EMULATOR_URL') || 'http://127.0.0.1:9099';
  const fsHost = getViteEnv('VITE_FIRESTORE_EMULATOR_HOST') || '127.0.0.1';
  const fsPortRaw = Number(getViteEnv('VITE_FIRESTORE_EMULATOR_PORT') || 8080);
  connectAuthEmulator(auth, authUrl, { disableWarnings: true });
  connectFirestoreEmulator(db, fsHost, Number.isFinite(fsPortRaw) ? fsPortRaw : 8080);
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (isFirestoreInternalAssertionError(error)) {
    void recoverFromFirestoreInternalError(error);
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (!isFirebaseConfigured) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    if (auth.currentUser) {
      await getDocFromServer(doc(db, 'test', 'connection'));
    } else {
      await getDocsFromServer(
        query(collection(db, 'products'), where('saleEnabled', '==', true), limit(1))
      );
    }
    return true;
  } catch (error) {
    if (isOfflineFirestoreProbeError(error)) {
      console.warn('Client is offline; running in offline cache mode.');
      return false;
    }
    return true;
  }
}

export async function measureCloudLatencyMs(): Promise<number | null> {
  if (!isFirebaseConfigured || !auth.currentUser || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return null;
  }
  const start = performance.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return Math.max(1, Math.round(performance.now() - start));
  } catch (error) {
    if (isOfflineFirestoreProbeError(error)) {
      return null;
    }
    // Permission-denied or missing doc still confirms server round-trip completed
    return Math.max(1, Math.round(performance.now() - start));
  }
}

export function formatGoogleAuthError(error: unknown): string {
  const errObj = error as { code?: unknown; message?: unknown } | null;
  const code = typeof errObj?.code === 'string' ? errObj.code.toLowerCase() : '';
  const msg = error instanceof Error ? error.message : String(error || '');

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Se cerró la ventana de Google antes de completar el acceso.';
  }
  if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
    return 'El navegador bloqueó la ventana emergente de Google. Redirigiendo al acceso de Google...';
  }
  if (code === 'auth/network-request-failed') {
    return 'Error de red al conectar con Google. Revisa tu conexión WiFi o datos.';
  }
  if (msg.toLowerCase().includes('disallowed_useragent')) {
    return 'Google bloqueó el acceso dentro del WebView nativo. Usa tu correo y PIN de empleado para ingresar al POS.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Este dominio no está autorizado en Firebase Auth para iniciar sesión con Google.';
  }
  if (code === 'auth/user-disabled') {
    return 'Esta cuenta de Google está deshabilitada. Contacta al administrador.';
  }
  return msg || 'No se pudo iniciar sesión con Google.';
}

export async function resolveGoogleRedirectResult(
  onError?: (message: string) => void
): Promise<User | null> {
  if (!isFirebaseConfigured) return null;
  try {
    const res = await getRedirectResult(auth);
    return res?.user ?? null;
  } catch (error) {
    const formatted = formatGoogleAuthError(error);
    console.warn('Google redirect sign-in notice:', formatted);
    onError?.(formatted);
    return null;
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (!isFirebaseConfigured) {
    throw new Error(
      'Falta configurar las variables de entorno de Firebase (VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID).'
    );
  }
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, googleProvider);
      throw new Error('AUTH_REDIRECT_STARTED');
    }
    throw new Error(formatGoogleAuthError(error));
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}
