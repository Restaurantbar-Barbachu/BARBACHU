export interface RawFirebaseConfigSources {
  envApiKey?: string;
  envAuthDomain?: string;
  envProjectId?: string;
  envStorageBucket?: string;
  envMessagingSenderId?: string;
  envAppId?: string;
  envDatabaseId?: string;
  localApiKey?: string;
  localAuthDomain?: string;
  localProjectId?: string;
  localStorageBucket?: string;
  localMessagingSenderId?: string;
  localAppId?: string;
  localDatabaseId?: string;
}

export interface NormalizedFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId: string;
}

function cleanConfigString(value?: string): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeFirebaseConfigSources(
  sources: RawFirebaseConfigSources
): NormalizedFirebaseConfig {
  return {
    apiKey: cleanConfigString(sources.envApiKey) || cleanConfigString(sources.localApiKey),
    authDomain:
      cleanConfigString(sources.envAuthDomain) || cleanConfigString(sources.localAuthDomain),
    projectId: cleanConfigString(sources.envProjectId) || cleanConfigString(sources.localProjectId),
    storageBucket:
      cleanConfigString(sources.envStorageBucket) || cleanConfigString(sources.localStorageBucket),
    messagingSenderId:
      cleanConfigString(sources.envMessagingSenderId) ||
      cleanConfigString(sources.localMessagingSenderId),
    appId: cleanConfigString(sources.envAppId) || cleanConfigString(sources.localAppId),
    firestoreDatabaseId:
      cleanConfigString(sources.envDatabaseId) ||
      cleanConfigString(sources.localDatabaseId) ||
      '(default)',
  };
}

export function isCompleteFirebaseConfig(cfg: Partial<NormalizedFirebaseConfig>): boolean {
  const apiKey = cleanConfigString(cfg.apiKey);
  const authDomain = cleanConfigString(cfg.authDomain);
  const projectId = cleanConfigString(cfg.projectId);
  const appId = cleanConfigString(cfg.appId);
  if (!apiKey || !authDomain || !projectId || !appId) return false;
  if (
    apiKey.includes('unconfigured') ||
    authDomain.endsWith('.invalid') ||
    projectId === 'barbachu-unconfigured' ||
    appId.endsWith(':unconfigured')
  ) {
    return false;
  }
  return true;
}

export function isOfflineFirestoreProbeError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof (error as { code?: unknown }).code === 'string'
    ? String((error as { code?: string }).code).toLowerCase()
    : '';
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('the client is offline') ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore') ||
    msg.includes("backend didn't respond") ||
    msg.includes('network error') ||
    msg.includes('failed to fetch')
  );
}
