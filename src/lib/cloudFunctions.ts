import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Order, PaymentMethod, PosUser } from '../types';
import { firebaseApp, isFirebaseConfigured } from './firebase';

function getViteEnv(key: string): string | undefined {
  return (import.meta as { env?: Record<string, string | undefined> }).env?.[key];
}

export function isCloudFunctionsEnabled(): boolean {
  return isFirebaseConfigured && getViteEnv('VITE_ENABLE_CLOUD_FUNCTIONS') === 'true';
}

function getFunctionsClient() {
  return getFunctions(firebaseApp, 'us-central1');
}

export interface ServerVerifyPinResponse {
  ok: boolean;
  user?: PosUser;
}

export interface ServerSaveOrderResponse {
  orderNumber: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

export interface ServerClosePaymentResponse {
  assignedReceipt: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  changeGiven: number;
}

export function extractCallableErrorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code.replace(/^functions\//, '') : '';
}

export function extractCallableErrorMessage(err: unknown, fallback: string): string {
  const msg = (err as { message?: unknown } | null)?.message;
  if (typeof msg === 'string' && msg.trim()) {
    return msg.replace(/^FirebaseError:\s*/i, '').trim();
  }
  return fallback;
}

export async function callServerVerifyEmployeePin(
  staffId: string,
  pin: string
): Promise<ServerVerifyPinResponse> {
  const fn = httpsCallable<{ staffId: string; pin: string }, ServerVerifyPinResponse>(
    getFunctionsClient(),
    'verifyEmployeePin'
  );
  const res = await fn({ staffId, pin });
  return res.data;
}

export async function callServerSaveOrder(params: {
  order: Order;
  isNew: boolean;
}): Promise<ServerSaveOrderResponse> {
  const fn = httpsCallable<
    {
      orderId: string;
      isNew: boolean;
      service: Order['service'];
      location: string;
      waiter: string;
      note: string;
      priority: Order['priority'];
      discountCents: number;
      items: Order['items'];
      customer?: Order['customer'];
    },
    ServerSaveOrderResponse
  >(getFunctionsClient(), 'validateAndSaveOrder');

  const res = await fn({
    orderId: params.order.id,
    isNew: params.isNew,
    service: params.order.service,
    location: params.order.location,
    waiter: params.order.waiter,
    note: params.order.note,
    priority: params.order.priority,
    discountCents: params.order.discountCents,
    items: params.order.items,
    ...(params.order.customer ? { customer: params.order.customer } : {}),
  });
  return res.data;
}

export async function callServerClosePayment(params: {
  orderId: string;
  saleId: string;
  shiftId: string;
  paymentMethod: PaymentMethod;
  discountCents?: number;
  amountCash?: number;
  amountCard?: number;
}): Promise<ServerClosePaymentResponse> {
  const fn = httpsCallable<typeof params, ServerClosePaymentResponse>(
    getFunctionsClient(),
    'validateAndClosePayment'
  );
  const res = await fn(params);
  return res.data;
}
