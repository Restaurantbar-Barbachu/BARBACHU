export const SW_UPDATE_EVENT = 'barbachu:sw-update-available';
export const SW_ORDER_STATE_EVENT = 'barbachu:order-draft-state';

export interface ActiveOrderDraftState {
  hasActiveCart: boolean;
  hasUnsavedChanges: boolean;
  queuedOpsCount: number;
}

const DEFAULT_DRAFT_STATE: ActiveOrderDraftState = {
  hasActiveCart: false,
  hasUnsavedChanges: false,
  queuedOpsCount: 0,
};

let currentDraftState: ActiveOrderDraftState = { ...DEFAULT_DRAFT_STATE };
let pendingWaitingWorker: ServiceWorker | null = null;
let pendingRegistration: ServiceWorkerRegistration | null = null;
let userApprovedReload = false;

export function shouldDeferSwReload(state: ActiveOrderDraftState): boolean {
  return Boolean(state.hasActiveCart || state.hasUnsavedChanges || state.queuedOpsCount > 0);
}

export function setActiveOrderDraftState(partial: Partial<ActiveOrderDraftState>): ActiveOrderDraftState {
  currentDraftState = {
    ...currentDraftState,
    ...partial,
  };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<ActiveOrderDraftState>(SW_ORDER_STATE_EVENT, {
        detail: currentDraftState,
      })
    );
  }
  return currentDraftState;
}

export function getActiveOrderDraftState(): ActiveOrderDraftState {
  return { ...currentDraftState };
}

export function registerPendingSwUpdate(
  reg: ServiceWorkerRegistration | null,
  waitingWorker: ServiceWorker | null
): void {
  pendingRegistration = reg;
  pendingWaitingWorker = waitingWorker;
  if (typeof window !== 'undefined' && waitingWorker) {
    window.dispatchEvent(
      new CustomEvent(SW_UPDATE_EVENT, {
        detail: {
          hasWaitingWorker: true,
          deferredByActiveOrder: shouldDeferSwReload(currentDraftState),
        },
      })
    );
  }
}

export function hasPendingSwUpdate(): boolean {
  return Boolean(pendingWaitingWorker || pendingRegistration?.waiting);
}

export function isSwReloadApproved(): boolean {
  return userApprovedReload || !shouldDeferSwReload(currentDraftState);
}

export function markSwReloadApproved(): void {
  userApprovedReload = true;
}

export function applyPendingServiceWorkerUpdate(): boolean {
  const worker = pendingWaitingWorker || pendingRegistration?.waiting || null;
  if (!worker) return false;
  userApprovedReload = true;
  try {
    worker.postMessage({ type: 'CLEANUP_OLD_SW_CACHES' });
    worker.postMessage({ type: 'SKIP_WAITING' });
    return true;
  } catch {
    return false;
  }
}
