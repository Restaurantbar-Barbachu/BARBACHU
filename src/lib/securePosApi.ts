import type { User } from 'firebase/auth';
import { locationLabel } from '../core';
import {
  fsCancelOrder,
  fsMergeOrders,
  fsRecordAudit,
  fsSaveOrder,
  fsSplitOrder,
  fsUpdateOrder,
} from './firestoreSync';
import {
  enqueueOrderOp,
  isTransientNetworkError,
  type QueuedOrderOp,
  type QueuedOrderPayload,
} from './offlineOrderQueue';
import { isE2eHarnessEnabled } from '../utils/e2eHarness';
import type { AuditLogEntry, Order } from '../types';

export type SecurePosStatus = 'idle' | 'pending' | 'confirmed' | 'queued' | 'error';

export type SecurePosOperation =
  | 'save_order'
  | 'update_order'
  | 'split_order'
  | 'merge_orders'
  | 'cancel_order'
  | 'record_audit';

export type ToastVariant = 'confirmed' | 'info' | 'pending' | 'error';

export interface OrderToastEvent {
  id: string;
  variant: ToastVariant;
  title: string;
  detail?: string;
  operation?: SecurePosOperation;
  orderNumber?: number;
  confirmedAt?: string;
}

export interface SecurePosState {
  status: SecurePosStatus;
  operation: SecurePosOperation | null;
  error: string | null;
  confirmedAt: string | null;
  lastOrderNumber: number | null;
}

export interface SecurePosResult<T = void> {
  status: 'confirmed' | 'queued' | 'error';
  data?: T;
  error?: string;
  confirmedAt?: string;
  queuedOpId?: string;
  queuedCount?: number;
  toast?: OrderToastEvent;
}

export interface SecurePosMutationOptions {
  firebaseUser: User | null;
  authorizedEmails: string[];
  isOnline?: boolean;
  onStatusChange?: (next: SecurePosState) => void;
  onConfirmedToast?: (toast: OrderToastEvent) => void;
}

export function createInitialSecurePosState(): SecurePosState {
  return {
    status: 'idle',
    operation: null,
    error: null,
    confirmedAt: null,
    lastOrderNumber: null,
  };
}

export function transitionSecurePosPending(
  operation: SecurePosOperation
): SecurePosState {
  return {
    status: 'pending',
    operation,
    error: null,
    confirmedAt: null,
    lastOrderNumber: null,
  };
}

export function transitionSecurePosConfirmed(
  operation: SecurePosOperation,
  confirmedAt: string,
  orderNumber?: number
): SecurePosState {
  return {
    status: 'confirmed',
    operation,
    error: null,
    confirmedAt,
    lastOrderNumber: typeof orderNumber === 'number' ? orderNumber : null,
  };
}

export function transitionSecurePosQueued(
  operation: SecurePosOperation,
  orderNumber?: number
): SecurePosState {
  return {
    status: 'queued',
    operation,
    error: null,
    confirmedAt: null,
    lastOrderNumber: typeof orderNumber === 'number' ? orderNumber : null,
  };
}

export function transitionSecurePosError(
  operation: SecurePosOperation,
  errorMessage: string
): SecurePosState {
  return {
    status: 'error',
    operation,
    error: errorMessage,
    confirmedAt: null,
    lastOrderNumber: null,
  };
}

export function formatSecurePosError(
  err: unknown,
  fallback = 'No se pudo completar la transacción en el servidor.'
): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  const cleaned = raw
    .replace(
      /^(ORDER_CLOSED|ALREADY_PAID|SHIFT_CLOSED|SHIFT_ALREADY_CLOSED|SHIFT_ALREADY_OPEN|SHIFT_NOT_FOUND|INSUFFICIENT_CASH|ITEM_EXISTS|ITEM_NOT_FOUND):/,
      ''
    )
    .trim();
  return cleaned || fallback;
}

export function createOrderConfirmationToast(params: {
  operation: SecurePosOperation;
  order?: Pick<Order, 'number' | 'service' | 'location' | 'totalCents'>;
  assignedNumber?: number;
  isNewOrder?: boolean;
  customTitle?: string;
  customDetail?: string;
  confirmedAt?: string;
}): OrderToastEvent {
  const confirmedAt = params.confirmedAt || new Date().toISOString();
  const orderNumber = params.assignedNumber ?? params.order?.number;
  const loc = params.order
    ? locationLabel(params.order.service, params.order.location)
    : undefined;
  const id = `${params.operation}-${orderNumber ?? 'audit'}-${Date.now()}`;

  if (params.customTitle) {
    return {
      id,
      variant: 'confirmed',
      title: params.customTitle,
      detail: params.customDetail ?? (loc && orderNumber ? `Cuenta #${orderNumber} · ${loc}` : undefined),
      operation: params.operation,
      orderNumber,
      confirmedAt,
    };
  }

  switch (params.operation) {
    case 'save_order':
      return {
        id,
        variant: 'confirmed',
        title: params.isNewOrder
          ? `Pedido #${orderNumber ?? ''} confirmado`.trim()
          : `Comanda #${orderNumber ?? ''} actualizada`.trim(),
        detail: loc ? `Enviado a cocina/barra · ${loc}` : 'Sincronizado en Firestore',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
    case 'update_order':
      return {
        id,
        variant: 'confirmed',
        title: `Comanda #${orderNumber ?? ''} confirmada`.trim(),
        detail: loc ? `Cambio guardado · ${loc}` : 'Sincronizado en Firestore',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
    case 'split_order':
      return {
        id,
        variant: 'confirmed',
        title: `Cuenta dividida (#${orderNumber ?? ''})`.trim(),
        detail: loc ? `Nueva cuenta en ${loc}` : 'Transacción confirmada',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
    case 'merge_orders':
      return {
        id,
        variant: 'confirmed',
        title: `Cuentas unidas en #${orderNumber ?? ''}`.trim(),
        detail: loc ? `Consolidado en ${loc}` : 'Transacción confirmada',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
    case 'cancel_order':
      return {
        id,
        variant: 'confirmed',
        title: `Cuenta #${orderNumber ?? ''} cancelada`.trim(),
        detail: 'Registrado en bitácora de auditoría',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
    case 'record_audit':
    default:
      return {
        id,
        variant: 'confirmed',
        title: 'Registro confirmado en bitácora',
        detail: 'Sincronizado en Firestore',
        operation: params.operation,
        orderNumber,
        confirmedAt,
      };
  }
}

interface QueueableMeta<T> {
  orderId: string;
  orderNumber: number;
  summary: string;
  payload: QueuedOrderPayload;
  fallbackData: T;
}

async function runSecureTransaction<T>(
  operation: SecurePosOperation,
  options: SecurePosMutationOptions,
  executor: () => Promise<T>,
  buildToast: (data: T, confirmedAt: string) => OrderToastEvent,
  resolveOrderNumber?: (data: T) => number | undefined,
  queueMeta?: QueueableMeta<T>
): Promise<SecurePosResult<T>> {
  const { firebaseUser, authorizedEmails, onStatusChange, onConfirmedToast } = options;

  onStatusChange?.(transitionSecurePosPending(operation));

  const enqueueAsOffline = async (): Promise<SecurePosResult<T> | null> => {
    if (!queueMeta) return null;
    const { op, count } = await enqueueOrderOp({
      orderId: queueMeta.orderId,
      orderNumber: queueMeta.orderNumber,
      summary: queueMeta.summary,
      payload: queueMeta.payload,
      authorizedEmails,
    });
    const toast: OrderToastEvent = {
      id: `queued-${op.queueId}`,
      variant: 'pending',
      title: `Comanda #${queueMeta.orderNumber} guardada en cola local`,
      detail: `Sin conexión estable · Se enviará automáticamente (${count} en cola).`,
      operation,
      orderNumber: queueMeta.orderNumber,
    };
    onStatusChange?.(transitionSecurePosQueued(operation, queueMeta.orderNumber));
    onConfirmedToast?.(toast);
    return {
      status: 'queued',
      data: queueMeta.fallbackData,
      queuedOpId: op.queueId,
      queuedCount: count,
      toast,
    };
  };

  try {
    if (!firebaseUser) {
      if (isE2eHarnessEnabled()) {
        const confirmedAt = new Date().toISOString();
        const fallbackData = queueMeta?.fallbackData as T;
        const orderNum = resolveOrderNumber ? resolveOrderNumber(fallbackData) : undefined;
        const toast = buildToast(fallbackData, confirmedAt);
        onStatusChange?.(transitionSecurePosConfirmed(operation, confirmedAt, orderNum));
        onConfirmedToast?.(toast);
        return {
          status: 'confirmed',
          data: fallbackData,
          confirmedAt,
          toast,
        };
      }
      throw new Error('Se requiere sesión autenticada en Firestore para confirmar la operación.');
    }

    const browserOffline =
      options.isOnline === false ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (browserOffline && queueMeta) {
      const queuedResult = await enqueueAsOffline();
      if (queuedResult) return queuedResult;
    }

    const data = await executor();
    const confirmedAt = new Date().toISOString();
    const orderNum = resolveOrderNumber ? resolveOrderNumber(data) : undefined;
    const toast = buildToast(data, confirmedAt);

    onStatusChange?.(transitionSecurePosConfirmed(operation, confirmedAt, orderNum));
    onConfirmedToast?.(toast);

    return {
      status: 'confirmed',
      data,
      confirmedAt,
      toast,
    };
  } catch (err) {
    if (firebaseUser && queueMeta && isTransientNetworkError(err)) {
      try {
        const queuedResult = await enqueueAsOffline();
        if (queuedResult) return queuedResult;
      } catch {
        // Fallback to standard error reporting if IndexedDB & memory queue fail
      }
    }

    const message = formatSecurePosError(err);
    onStatusChange?.(transitionSecurePosError(operation, message));
    return {
      status: 'error',
      error: message,
    };
  }
}

export async function flushQueuedOrderOp(
  op: QueuedOrderOp,
  firebaseUser: User,
  fallbackAuthorizedEmails: string[] = []
): Promise<{ assignedNumber?: number }> {
  const emailSet = new Set<string>();
  for (const raw of [...(op.authorizedEmails || []), ...fallbackAuthorizedEmails]) {
    const clean = (raw || '').trim().toLowerCase();
    if (clean) emailSet.add(clean);
  }
  const emails = Array.from(emailSet);
  switch (op.payload.type) {
    case 'save_order': {
      const assignedNumber = await fsSaveOrder(
        op.payload.order,
        op.payload.isNew,
        firebaseUser,
        emails,
        op.payload.auditEntry
      );
      return { assignedNumber };
    }
    case 'update_order':
      await fsUpdateOrder(
        op.payload.order,
        firebaseUser,
        emails,
        op.payload.auditEntry
      );
      return {};
    case 'split_order': {
      const assignedNumber = await fsSplitOrder(
        op.payload.originalOrder,
        op.payload.newOrder,
        firebaseUser,
        emails,
        op.payload.auditEntry
      );
      return { assignedNumber };
    }
    case 'merge_orders':
      await fsMergeOrders(
        op.payload.targetOrder,
        op.payload.sourceOrderId,
        firebaseUser,
        emails,
        op.payload.auditEntry
      );
      return {};
    case 'cancel_order':
      await fsCancelOrder(
        {
          id: op.payload.orderId,
          number: op.payload.orderNumber,
          service: 'mesa',
          location: '1',
          table: '1',
          waiter: op.payload.auditEntry.user || 'Staff',
          note: '',
          items: [],
          totalCents: 0,
          discountCents: 0,
          priority: 'normal',
          status: 'sent',
          paid: false,
          createdAt: op.payload.auditEntry.at,
          updatedAt: op.payload.auditEntry.at,
        },
        op.payload.isAdmin,
        firebaseUser,
        emails,
        op.payload.auditEntry
      );
      return {};
  }
}

export const securePosApi = {
  saveOrder(
    order: Order,
    isNewOrder: boolean,
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<number>> {
    const loc = locationLabel(order.service, order.location);
    return runSecureTransaction(
      'save_order',
      options,
      () =>
        fsSaveOrder(
          order,
          isNewOrder,
          options.firebaseUser!,
          options.authorizedEmails,
          auditEntry
        ),
      (assignedNumber, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'save_order',
          order,
          assignedNumber,
          isNewOrder,
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        }),
      (assignedNumber) => assignedNumber,
      {
        orderId: order.id,
        orderNumber: order.number,
        summary: `${isNewOrder ? 'Nueva comanda' : 'Actualizar comanda'} #${order.number} (${loc})`,
        payload: {
          type: 'save_order',
          order,
          isNew: isNewOrder,
          auditEntry,
        },
        fallbackData: order.number,
      }
    );
  },

  updateOrder(
    order: Order,
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<void>> {
    const loc = locationLabel(order.service, order.location);
    return runSecureTransaction(
      'update_order',
      options,
      () =>
        fsUpdateOrder(
          order,
          options.firebaseUser!,
          options.authorizedEmails,
          auditEntry
        ),
      (_data, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'update_order',
          order,
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        }),
      () => order.number,
      {
        orderId: order.id,
        orderNumber: order.number,
        summary: `${toastOverride?.title || `Actualizar comanda #${order.number}`} (${loc})`,
        payload: {
          type: 'update_order',
          order,
          auditEntry,
        },
        fallbackData: undefined,
      }
    );
  },

  splitOrder(
    originalOrder: Order,
    splitOrder: Order,
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<number>> {
    return runSecureTransaction(
      'split_order',
      options,
      () =>
        fsSplitOrder(
          originalOrder,
          splitOrder,
          options.firebaseUser!,
          options.authorizedEmails,
          auditEntry
        ),
      (assignedNumber, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'split_order',
          order: splitOrder,
          assignedNumber,
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        }),
      (assignedNumber) => assignedNumber,
      {
        orderId: splitOrder.id,
        orderNumber: splitOrder.number,
        summary: `Dividir cuenta #${originalOrder.number} → #${splitOrder.number}`,
        payload: {
          type: 'split_order',
          originalOrder,
          newOrder: splitOrder,
          auditEntry,
        },
        fallbackData: splitOrder.number,
      }
    );
  },

  mergeOrders(
    targetOrder: Order,
    sourceOrderId: string,
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<void>> {
    return runSecureTransaction(
      'merge_orders',
      options,
      () =>
        fsMergeOrders(
          targetOrder,
          sourceOrderId,
          options.firebaseUser!,
          options.authorizedEmails,
          auditEntry
        ),
      (_data, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'merge_orders',
          order: targetOrder,
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        }),
      () => targetOrder.number,
      {
        orderId: targetOrder.id,
        orderNumber: targetOrder.number,
        summary: `Unir cuentas en #${targetOrder.number}`,
        payload: {
          type: 'merge_orders',
          sourceOrderId,
          targetOrder,
          auditEntry,
        },
        fallbackData: undefined,
      }
    );
  },

  cancelOrder(
    order: Order,
    isAdmin: boolean,
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<void>> {
    return runSecureTransaction(
      'cancel_order',
      options,
      () =>
        fsCancelOrder(
          order,
          isAdmin,
          options.firebaseUser!,
          options.authorizedEmails,
          auditEntry
        ),
      (_data, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'cancel_order',
          order,
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        }),
      () => order.number,
      {
        orderId: order.id,
        orderNumber: order.number,
        summary: `Cancelar cuenta #${order.number}`,
        payload: {
          type: 'cancel_order',
          orderId: order.id,
          orderNumber: order.number,
          isAdmin,
          auditEntry,
        },
        fallbackData: undefined,
      }
    );
  },

  recordAudit(
    auditEntry: AuditLogEntry,
    options: SecurePosMutationOptions,
    toastOverride?: { title?: string; detail?: string }
  ): Promise<SecurePosResult<void>> {
    return runSecureTransaction(
      'record_audit',
      options,
      () =>
        fsRecordAudit(
          auditEntry,
          options.firebaseUser!,
          options.authorizedEmails
        ),
      (_data, confirmedAt) =>
        createOrderConfirmationToast({
          operation: 'record_audit',
          customTitle: toastOverride?.title,
          customDetail: toastOverride?.detail,
          confirmedAt,
        })
    );
  },
};
