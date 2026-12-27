import React, { useState, useEffect, Component, ErrorInfo, ReactNode, Suspense } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { OfflineIndicator, SwUpdateBanner } from './components/common/PwaControls';
const MenuView = lazyWithRetry(
  () => import('./components/menu/MenuView').then((m) => ({ default: m.MenuView })),
  'MenuView'
);
import {
  getFirestoreConnectionConfig,
  getFirestorePersistenceMode,
  purgeFirestorePersistenceCache,
  recoverFromFirestoreInternalError,
} from './lib/firebase';
import {
  getAppDiagnosticState,
  logErrorBoundaryDiagnostics,
  updateAppDiagnosticState,
} from './utils/errorDiagnostics';
import {
  startPosTabCoordinator,
  stopPosTabCoordinator,
} from './utils/posTabCoordinator';
import {
  isFirestoreInternalAssertionError,
  shouldPurgePersistenceOnReset,
} from './utils/firestoreRecovery';
import { clearStaleSwAndCaches, isDynamicImportError, lazyWithRetry } from './utils/lazyWithRetry';

const PosView = lazyWithRetry(
  () => import('./components/pos/PosView').then((m) => ({ default: m.PosView })),
  'PosView'
);

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
  errorInfo?: ErrorInfo;
  resetting?: boolean;
  isExiting?: boolean;
  diagnosticLoggedCount?: number;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, resetting: false, isExiting: false, diagnosticLoggedCount: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error, isExiting: false };
  }

  logDiagnosticReport = (error: Error, errorInfo?: ErrorInfo | null) => {
    const connCfg = getFirestoreConnectionConfig();
    logErrorBoundaryDiagnostics(error, errorInfo, {
      ...getAppDiagnosticState(),
      persistenceMode: getFirestorePersistenceMode(),
      firestoreConnection: {
        ...getAppDiagnosticState().firestoreConnection,
        ...connCfg,
      },
    });
  };

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ errorInfo, isExiting: false });
    this.logDiagnosticReport(error, errorInfo);
    if (isFirestoreInternalAssertionError(error)) {
      void recoverFromFirestoreInternalError(error);
    }
  }

  handleReset = async (forceMemoryMode = false) => {
    this.setState({ resetting: true });
    const isChunkError = isDynamicImportError(this.state.error);
    const shouldPurge = shouldPurgePersistenceOnReset({
      error: this.state.error,
      forceMemoryMode,
    });
    if (isChunkError || forceMemoryMode) {
      try {
        await clearStaleSwAndCaches();
      } catch {
        // Proceed with reload even if cache cleanup reported an error
      }
    }
    if (shouldPurge) {
      try {
        await purgeFirestorePersistenceCache({ forceMemoryMode });
      } catch {
        // Proceed with reload even if cache cleanup reported an error
      }
    }
    this.setState({ isExiting: true });
    await new Promise((resolve) => setTimeout(resolve, 230));
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      let parsedFsError: {
        error?: string;
        operationType?: string;
        path?: string | null;
        authInfo?: { email?: string | null };
      } | null = null;
      const rawMsg = this.state.error?.message || '';
      if (rawMsg.startsWith('{') && rawMsg.includes('"operationType"')) {
        try {
          parsedFsError = JSON.parse(rawMsg);
        } catch {
          parsedFsError = null;
        }
      }
      const isInternalFsCrash = isFirestoreInternalAssertionError(this.state.error);
      const isChunkError = isDynamicImportError(this.state.error);
      const errorVariantKey = isInternalFsCrash
        ? 'internal-fs'
        : isChunkError
        ? 'chunk'
        : parsedFsError
        ? `fs-${parsedFsError.operationType || 'op'}`
        : 'generic';

      return (
        <div className="min-h-dvh bg-surface-bg text-label-primary flex items-center justify-center p-6 overflow-hidden">
          <AnimatePresence mode="wait">
            {!this.state.isExiting && (
              <motion.div
                key="error-recovery-card"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="error-boundary-title"
                initial={{ opacity: 0, y: 18, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -14, scale: 0.96 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="max-w-md w-full bg-surface-elevated border border-accent/40 rounded-card p-6 text-center shadow-2xl space-y-4"
              >
                <motion.div
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.24, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
                  className="w-12 h-12 mx-auto rounded-full bg-danger/20 text-danger flex items-center justify-center text-2xl font-bold"
                >
                  !
                </motion.div>
                <h2 id="error-boundary-title" className="font-serif font-bold text-title text-label-primary">
                  Barbachu POS · Recuperación
                </h2>
                <AnimatePresence mode="wait">
                  <motion.div
                    key={errorVariantKey}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {isInternalFsCrash ? (
                      <div className="space-y-2 text-left bg-surface-elevated-2 border border-separator-strong rounded-inner p-3.5">
                        <p className="text-footnote font-semibold text-accent-bright">
                          Se detectó un conflicto en la caché local de sincronización.
                        </p>
                        <p className="text-footnote text-label-secondary">
                          Puedes reparar la caché local sin perder los pedidos guardados en Cloud Firestore.
                        </p>
                        <div className="p-2.5 bg-surface-grouped rounded-lg font-mono text-caption text-label-primary/90 break-words max-h-24 overflow-auto">
                          {parsedFsError?.error || rawMsg || 'INTERNAL ASSERTION FAILED'}
                        </div>
                      </div>
                    ) : isChunkError ? (
                      <div className="space-y-2 text-left bg-surface-elevated-2 border border-separator-strong rounded-inner p-3.5">
                        <p className="text-footnote font-semibold text-accent-bright">
                          Hay una nueva versión disponible o expiró un módulo en caché.
                        </p>
                        <p className="text-footnote text-label-secondary">
                          Al recargar se limpiará la caché temporal del navegador para cargar los archivos actualizados.
                        </p>
                      </div>
                    ) : parsedFsError ? (
                      <div className="space-y-2 text-left bg-surface-elevated-2 border border-separator-strong rounded-inner p-3.5">
                        <div className="flex items-center justify-between text-footnote text-label-secondary">
                          <span className="font-semibold">Error de Permisos / Sincronización</span>
                          <span className="font-mono text-accent">{parsedFsError.operationType || 'read/write'}</span>
                        </div>
                        {parsedFsError.path && (
                          <p className="text-footnote font-mono text-label-primary/90 break-all">
                            Ruta: {parsedFsError.path}
                          </p>
                        )}
                        {parsedFsError.authInfo?.email && (
                          <p className="text-footnote text-label-secondary break-all">
                            Cuenta: {parsedFsError.authInfo.email}
                          </p>
                        )}
                        <p className="text-footnote text-accent-bright break-words">
                          {parsedFsError.error || 'No fue posible completar la operación en Firestore.'}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-footnote text-label-secondary">
                          Se detectó una interrupción temporal en la interfaz (por ejemplo, traducción automática del navegador o recarga de nodo).
                        </p>
                        <div className="p-3 bg-surface-elevated-2 rounded-inner text-left font-mono text-footnote text-accent-bright break-words max-h-28 overflow-auto">
                          {rawMsg || 'Error de sincronización'}
                        </div>
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>

                <AnimatePresence>
                  {this.state.resetting && (
                    <motion.div
                      key="recovery-progress-msg"
                      initial={{ opacity: 0, height: 0, y: -4 }}
                      animate={{ opacity: 1, height: 'auto', y: 0 }}
                      exit={{ opacity: 0, height: 0, y: -4 }}
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                      className="overflow-hidden"
                    >
                      <p className="text-footnote text-accent-bright bg-accent/10 border border-accent/25 rounded-lg px-3 py-2">
                        Limpiando caché y preparando reinicio seguro del POS...
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={this.state.resetting}
                    onClick={() => void this.handleReset(false)}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-inner bg-accent hover:bg-accent-bright text-label-inverse font-bold text-footnote tracking-wide shadow-lg disabled:opacity-60 transition-colors"
                  >
                    {this.state.resetting
                      ? 'Reparando caché...'
                      : isInternalFsCrash
                      ? 'Reparar Caché y Reiniciar POS'
                      : isChunkError
                      ? 'Actualizar y Recargar'
                      : 'Reiniciar Sistema POS'}
                  </button>
                  {(isInternalFsCrash || parsedFsError) && (
                    <button
                      type="button"
                      disabled={this.state.resetting}
                      onClick={() => void this.handleReset(true)}
                      className="w-full min-h-[44px] py-2 px-4 rounded-inner border border-separator-strong bg-surface-elevated-2 text-label-primary font-semibold text-footnote hover:bg-surface-elevated-2/80 transition-colors disabled:opacity-60"
                    >
                      Iniciar en Modo Seguro (sin caché local)
                    </button>
                  )}
                  {this.state.error && (
                    <button
                      type="button"
                      disabled={this.state.resetting}
                      onClick={() => {
                        if (this.state.error) {
                          this.logDiagnosticReport(this.state.error, this.state.errorInfo);
                          this.setState((prev) => ({
                            diagnosticLoggedCount: (prev.diagnosticLoggedCount || 0) + 1,
                          }));
                        }
                      }}
                      className="w-full min-h-[44px] py-2 px-4 rounded-inner border border-separator bg-transparent text-label-secondary hover:text-label-primary font-medium text-footnote transition-colors disabled:opacity-60"
                    >
                      <AnimatePresence mode="wait">
                        <motion.span
                          key={(this.state.diagnosticLoggedCount || 0) > 0 ? 'logged' : 'idle'}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16 }}
                          className="inline-block"
                        >
                          {(this.state.diagnosticLoggedCount || 0) > 0
                            ? 'Diagnóstico enviado a la consola ✓'
                            : 'Registrar diagnóstico en consola'}
                        </motion.span>
                      </AnimatePresence>
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      );
    }

    return this.props.children;
  }
}

export const App: React.FC = () => {
  const [activeView, setActiveView] = useState<'pos' | 'menu'>(() => {
    if (typeof window !== 'undefined') {
      const search = new URLSearchParams(window.location.search);
      if (search.get('view') === 'pos') return 'pos';
      if (window.location.pathname.startsWith('/pos')) return 'pos';
    }
    return 'menu';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (activeView === 'pos') {
      params.set('view', 'pos');
    } else {
      params.delete('view');
    }
    const newRelativePathQuery = window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
    window.history.replaceState(null, '', newRelativePathQuery);

    // Rule 6: At /pos, add <meta name="robots" content="noindex, nofollow">
    let metaRobots = document.querySelector('meta[name="robots"]');
    if (activeView === 'pos') {
      if (!metaRobots) {
        metaRobots = document.createElement('meta');
        metaRobots.setAttribute('name', 'robots');
        document.head.appendChild(metaRobots);
      }
      metaRobots.setAttribute('content', 'noindex, nofollow');
    } else if (metaRobots) {
      metaRobots.remove();
    }

    updateAppDiagnosticState({
      appView: activeView,
      persistenceMode: getFirestorePersistenceMode(),
      firestoreConnection: getFirestoreConnectionConfig(),
    });

    if (activeView === 'pos') {
      startPosTabCoordinator();
      return () => {
        stopPosTabCoordinator();
      };
    }
    stopPosTabCoordinator();
  }, [activeView]);

  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <div className="w-full min-h-dvh flex flex-col">
          <OfflineIndicator />
          <SwUpdateBanner />
          <div className="flex-1">
            <Suspense fallback={
              <div className="min-h-dvh bg-surface-bg text-label-primary flex items-center justify-center">
                <div className="text-footnote text-accent font-semibold">Cargando Barbachu...</div>
              </div>
            }>
              {activeView === 'pos' ? (
                <PosView onSwitchToMenu={() => setActiveView('menu')} />
              ) : (
                <MenuView onSwitchToPos={() => setActiveView('pos')} />
              )}
            </Suspense>
          </div>
        </div>
      </ErrorBoundary>
    </MotionConfig>
  );
};

export default App;
