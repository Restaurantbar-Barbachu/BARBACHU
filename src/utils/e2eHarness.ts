import { createInitialShift, DEFAULT_PERMISSIONS, loadInitialProductsAsync } from '../storage';
import type {
  CashShift,
  FullPosState,
  Order,
  PosUser,
  RolePermissions,
  Sale,
  UserRole,
} from '../types';
import { hashPin } from './pinSecurity';

export const E2E_SEED_STORAGE_KEY = 'barbachu.e2e.seed.v1';

export function isE2eHarnessEnabled(): boolean {
  const envVal = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_E2E_MODE;
  if (envVal !== 'true') return false;
  if (typeof window === 'undefined') return false;
  return window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
}

export interface E2eSeedPayload {
  orders?: Order[];
  sales?: Sale[];
  shift?: CashShift;
  permissions?: Record<UserRole, RolePermissions>;
  initialCashCents?: number;
}

function readE2eSeed(): E2eSeedPayload {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(E2E_SEED_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as E2eSeedPayload;
  } catch {
    return {};
  }
}

export async function buildE2eBootState(currentState: FullPosState): Promise<Partial<FullPosState>> {
  const [adminHash, cajaHash, meseroHash, cocinaHash, catalogProducts] = await Promise.all([
    hashPin('1234', '11111111111111111111111111111111'),
    hashPin('2222', '22222222222222222222222222222222'),
    hashPin('3333', '33333333333333333333333333333333'),
    hashPin('4444', '44444444444444444444444444444444'),
    currentState.products.length > 0
      ? Promise.resolve(currentState.products)
      : loadInitialProductsAsync(),
  ]);

  const users: PosUser[] = [
    {
      id: 'usr-admin',
      name: 'Administrador Principal',
      role: 'admin',
      pin: '****',
      pinHash: adminHash,
      avatar: 'AP',
      area: 'Gerencia',
      email: 'admin@barbachu.local',
      mustChangePin: false,
    },
    {
      id: 'usr-caja',
      name: 'Caja Principal',
      role: 'caja',
      pin: '****',
      pinHash: cajaHash,
      avatar: 'CP',
      area: 'Caja',
      email: 'caja@barbachu.local',
      mustChangePin: false,
    },
    {
      id: 'usr-mesero',
      name: 'Mesero Salón',
      role: 'mesero',
      pin: '****',
      pinHash: meseroHash,
      avatar: 'MS',
      area: 'Salón',
      email: 'mesero@barbachu.local',
      mustChangePin: false,
    },
    {
      id: 'usr-cocina',
      name: 'Cocina KDS',
      role: 'cocina',
      pin: '****',
      pinHash: cocinaHash,
      avatar: 'CK',
      area: 'Cocina & Barra',
      email: 'cocina@barbachu.local',
      mustChangePin: false,
    },
  ];

  const seed = readE2eSeed();
  const orders = Array.isArray(seed.orders) ? seed.orders : [];
  const sales = Array.isArray(seed.sales) ? seed.sales : [];
  const shift = seed.shift || createInitialShift(seed.initialCashCents ?? 100_000);
  const maxOrderNum = orders.reduce((m, o) => Math.max(m, o.number || 0), 0);

  return {
    users,
    activeUser: users[2],
    products: catalogProducts,
    orders,
    sales,
    shift,
    nextOrderNumber: Math.max(currentState.nextOrderNumber || 1, maxOrderNum + 1),
    nextReceiptNumber: Math.max(currentState.nextReceiptNumber || 1, sales.length + 1),
    permissions: seed.permissions || DEFAULT_PERMISSIONS,
    authorizedEmails: ['admin@barbachu.local', 'caja@barbachu.local', 'mesero@barbachu.local', 'cocina@barbachu.local'],
  };
}
