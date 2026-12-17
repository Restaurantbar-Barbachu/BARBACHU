// Datos semilla de la versión de pruebas/diseño (solo build demo).
//
// Todo es ficticio y evidente ("Prueba" en nombres y folios). El estado vive
// en memoria y se persiste únicamente en localStorage con namespace propio
// `barbachu.demo.*`, nunca en las claves de producción ni en Firestore.
import { DEFAULT_CONFIG, DEFAULT_DEVICE_CONFIG, DEFAULT_PERMISSIONS } from '../storage';
import type {
  FullPosState,
  InventoryItem,
  Order,
  OrderItem,
  PosUser,
  Sale,
  SoftProduct,
  UserRole,
} from '../types';

export const DEMO_STATE_STORAGE_KEY = 'barbachu.demo.state.v1';
export const DEMO_ROLE_STORAGE_KEY = 'barbachu.demo.role.v1';

export const DEMO_ROLES: UserRole[] = ['admin', 'caja', 'mesero', 'cocina'];

export function loadDemoRole(): UserRole {
  try {
    const raw = window.localStorage.getItem(DEMO_ROLE_STORAGE_KEY);
    if (raw && (DEMO_ROLES as string[]).includes(raw)) return raw as UserRole;
  } catch {
    // Sin localStorage se usa admin por defecto.
  }
  return 'admin';
}

export function saveDemoRole(role: UserRole): void {
  try {
    window.localStorage.setItem(DEMO_ROLE_STORAGE_KEY, role);
  } catch {
    // Ignorar: el rol solo vive en memoria en ese caso.
  }
}

const DEMO_USERS: PosUser[] = [
  { id: 'demo-admin', name: 'Admin Prueba', role: 'admin', avatar: 'AP', pin: '****', area: 'Gerencia (prueba)', email: 'admin@prueba.invalid' },
  { id: 'demo-caja', name: 'Caja Prueba', role: 'caja', avatar: 'CP', pin: '****', area: 'Caja (prueba)', email: 'caja@prueba.invalid' },
  { id: 'demo-mesero', name: 'Mesero Prueba', role: 'mesero', avatar: 'MP', pin: '****', area: 'Salón (prueba)', email: 'mesero@prueba.invalid' },
  { id: 'demo-cocina', name: 'Cocina Prueba', role: 'cocina', avatar: 'KP', pin: '****', area: 'Cocina (prueba)', email: 'cocina@prueba.invalid' },
];

const TERMINO_GROUP = {
  id: 'demo-termino',
  label: 'Término (prueba)',
  type: 'single_required' as const,
  min: 1,
  max: 1,
  options: [
    { id: 'demo-termino-medio', name: 'Término medio', priceCents: 0 },
    { id: 'demo-termino-tres-cuartos', name: 'Tres cuartos', priceCents: 0 },
    { id: 'demo-termino-bien-cocido', name: 'Bien cocido', priceCents: 0 },
  ],
};

const EXTRAS_GROUP = {
  id: 'demo-extras',
  label: 'Extras (prueba)',
  type: 'multiple' as const,
  min: 0,
  max: 3,
  options: [
    { id: 'demo-extra-queso', name: 'Queso extra', priceCents: 2000 },
    { id: 'demo-extra-tocino', name: 'Tocino', priceCents: 2500 },
    { id: 'demo-extra-papas', name: 'Papas extra', priceCents: 3000 },
  ],
};

const SALSA_GROUP = {
  id: 'demo-salsa',
  label: 'Salsa (prueba)',
  type: 'single_optional' as const,
  min: 0,
  max: 1,
  options: [
    { id: 'demo-salsa-bbq', name: 'BBQ', priceCents: 0 },
    { id: 'demo-salsa-bufalo', name: 'Búfalo', priceCents: 0 },
    { id: 'demo-salsa-mango', name: 'Mango habanero', priceCents: 0 },
  ],
};

function demoProduct(
  key: string,
  name: string,
  category: string,
  priceCents: number,
  emoji: string,
  extra: Partial<SoftProduct> = {}
): SoftProduct {
  return {
    key: `demo-${key}`,
    name: `${name} (prueba)`,
    group: 'demo',
    category,
    station: ['CERVEZA', 'DESTILADOS', 'BEBIDAS S/ALCOHOL'].includes(category) ? 'barra' : 'cocina',
    sourcePrice: priceCents / 100,
    priceCents,
    saleEnabled: true,
    emoji,
    description: 'Producto ficticio para pruebas de diseño.',
    ...extra,
  };
}

const DEMO_PRODUCTS: SoftProduct[] = [
  demoProduct('alas-bbq', 'Alas BBQ', 'ALAS', 12000, '🍗', { modifierGroups: [SALSA_GROUP, EXTRAS_GROUP] }),
  demoProduct('alas-bufalo', 'Alas Búfalo', 'ALAS', 12000, '🔥', { modifierGroups: [SALSA_GROUP] }),
  demoProduct('hamburguesa', 'Hamburguesa Barbachu', 'HAMBURGUESA', 16500, '🍔', { modifierGroups: [TERMINO_GROUP, EXTRAS_GROUP] }),
  demoProduct('camarones', 'Camarones al ajillo', 'CAMARONES', 21000, '🦐'),
  demoProduct('botana', 'Botana mixta', 'BOTANAS', 15000, '🍟'),
  demoProduct('papas', 'Papas a la francesa', 'BOTANAS', 7500, '🍟', { soldOut: true }),
  demoProduct('limonada', 'Limonada mineral', 'BEBIDAS S/ALCOHOL', 4500, '🍋'),
  demoProduct('refresco', 'Refresco 355 ml', 'BEBIDAS S/ALCOHOL', 3500, '🥤'),
  demoProduct('cerveza', 'Cerveza media', 'CERVEZA', 4500, '🍺'),
  demoProduct('michelada', 'Michelada', 'MICHELADA', 7000, '🍺'),
  demoProduct('paloma', 'Paloma', 'DESTILADOS', 9500, '🍹'),
  demoProduct('extra-queso', 'Orden de queso fundido', 'EXTRAS', 6000, '🧀'),
];

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function demoItem(product: SoftProduct, qty: number, itemStatus: OrderItem['itemStatus'], note = ''): OrderItem {
  return {
    lineId: `demo-line-${product.key}-${itemStatus}`,
    key: product.key,
    name: product.name,
    priceCents: product.priceCents,
    qty,
    note,
    station: product.station,
    itemStatus,
    modifiers: [],
  };
}

function demoOrder(
  number: number,
  table: string,
  status: Order['status'],
  items: OrderItem[],
  createdMinutesAgo: number,
  extra: Partial<Order> = {}
): Order {
  const totalCents = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  return {
    id: `demo-order-${number}`,
    number,
    service: 'mesa',
    location: table,
    table,
    waiter: 'Mesero Prueba',
    note: 'Comanda ficticia de prueba',
    items,
    totalCents,
    discountCents: 0,
    priority: 'normal',
    status,
    paid: false,
    createdAt: minutesAgo(createdMinutesAgo),
    updatedAt: minutesAgo(Math.max(0, createdMinutesAgo - 2)),
    ...extra,
  };
}

const DEMO_INVENTORY: Record<number, InventoryItem> = {
  9001: { clave: 9001, descripcion: 'Alitas de pollo (prueba)', unidad: 'KG', categoria: 'COCINA', costo: 85, stock: 12, minStock: 5 },
  9002: { clave: 9002, descripcion: 'Cerveza media (prueba)', unidad: 'PZA', categoria: 'BARRA', costo: 18, stock: 48, minStock: 24 },
  9003: { clave: 9003, descripcion: 'Queso manchego (prueba)', unidad: 'KG', categoria: 'COCINA', costo: 140, stock: 2, minStock: 3 },
  9004: { clave: 9004, descripcion: 'Limón (prueba)', unidad: 'KG', categoria: 'BARRA', costo: 32, stock: 6, minStock: 2 },
};

export function createDemoPosState(role: UserRole = 'admin'): FullPosState {
  const byKey = (key: string) => DEMO_PRODUCTS.find((p) => p.key === `demo-${key}`) as SoftProduct;

  const orders: Order[] = [
    demoOrder(101, '1', 'sent', [demoItem(byKey('alas-bbq'), 1, 'pending'), demoItem(byKey('cerveza'), 2, 'pending')], 6),
    demoOrder(102, '2', 'preparing', [demoItem(byKey('hamburguesa'), 2, 'preparing', 'Sin cebolla (prueba)')], 14),
    demoOrder(103, '3', 'ready', [demoItem(byKey('camarones'), 1, 'ready'), demoItem(byKey('limonada'), 2, 'ready')], 22),
    demoOrder(104, '4', 'served', [demoItem(byKey('botana'), 1, 'served'), demoItem(byKey('michelada'), 1, 'served')], 35),
    demoOrder(105, '5', 'preparing', [demoItem(byKey('paloma'), 2, 'preparing')], 9, { priority: 'alta' }),
  ];

  const sales: Sale[] = [
    {
      id: 'demo-sale-1',
      receipt: 'PRUEBA-001',
      service: 'mesa',
      location: '6',
      table: '6',
      waiter: 'Mesero Prueba',
      items: [demoItem(byKey('alas-bufalo'), 1, 'served'), demoItem(byKey('refresco'), 2, 'served')],
      subtotalCents: 19000,
      discountCents: 0,
      totalCents: 19000,
      paymentMethod: 'efectivo',
      paidAt: minutesAgo(50),
      amountCash: 20000,
      changeGiven: 1000,
    },
    {
      id: 'demo-sale-2',
      receipt: 'PRUEBA-002',
      service: 'para_llevar',
      location: 'Para llevar',
      table: '',
      waiter: 'Caja Prueba',
      items: [demoItem(byKey('hamburguesa'), 1, 'served')],
      subtotalCents: 16500,
      discountCents: 0,
      totalCents: 16500,
      paymentMethod: 'tarjeta',
      paidAt: minutesAgo(30),
      amountCard: 16500,
    },
  ];

  const activeUser = DEMO_USERS.find((u) => u.role === role) || DEMO_USERS[0];

  return {
    products: DEMO_PRODUCTS.map((p) => ({ ...p })),
    orders,
    sales,
    audit: [
      {
        id: 'demo-audit-1',
        at: minutesAgo(60),
        user: 'Admin Prueba',
        action: 'Modo prueba iniciado',
        detail: 'Datos ficticios locales; sin conexión a producción.',
      },
    ],
    shift: {
      id: 'demo-shift-1',
      initialCashCents: 100000,
      isOpen: true,
      openedAt: minutesAgo(180),
      cashSalesCents: 19000,
      cardSalesCents: 16500,
      transferSalesCents: 0,
      totalSalesCents: 35500,
      expectedCashCents: 119000,
      retirosCents: 0,
      depositosCents: 0,
    },
    inventory: { ...DEMO_INVENTORY },
    inventoryMovements: [
      {
        id: 'demo-mov-1',
        at: minutesAgo(120),
        clave: 9002,
        descripcion: 'Cerveza media (prueba)',
        type: 'entrada',
        qty: 24,
        costUnit: 18,
        reason: 'Entrada ficticia de prueba',
        user: 'Admin Prueba',
      },
    ],
    nextOrderNumber: 106,
    nextReceiptNumber: 3,
    users: DEMO_USERS.map((u) => ({ ...u })),
    activeUser: { ...activeUser },
    permissions: DEFAULT_PERMISSIONS,
    deviceConfig: { ...DEFAULT_DEVICE_CONFIG },
    config: { ...DEFAULT_CONFIG, name: 'Barbachu (prueba)', whatsappNumber: '' },
    staffClock: [
      {
        id: 'demo-clock-1',
        userId: 'demo-mesero',
        userName: 'Mesero Prueba',
        role: 'mesero',
        clockIn: minutesAgo(170),
        status: 'activo',
      },
    ],
    authorizedEmails: DEMO_USERS.map((u) => u.email as string),
  };
}

// Estado demo persistido (namespace propio). Si no hay nada guardado o el
// contenido no es válido, se parte de la semilla.
export function loadDemoPosState(role: UserRole = 'admin'): FullPosState {
  try {
    const raw = window.localStorage.getItem(DEMO_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FullPosState;
      if (parsed && Array.isArray(parsed.products) && Array.isArray(parsed.orders) && parsed.shift) {
        const activeUser =
          parsed.users?.find((u) => u.role === role) ||
          DEMO_USERS.find((u) => u.role === role) ||
          parsed.activeUser;
        return { ...parsed, activeUser: { ...activeUser } };
      }
    }
  } catch {
    // Caer a la semilla.
  }
  return createDemoPosState(role);
}

export function persistDemoPosState(state: FullPosState): void {
  try {
    window.localStorage.setItem(DEMO_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Cuota llena o sin localStorage: el demo sigue en memoria.
  }
}

export function resetDemoPosState(role: UserRole = 'admin'): FullPosState {
  try {
    window.localStorage.removeItem(DEMO_STATE_STORAGE_KEY);
  } catch {
    // Ignorar.
  }
  return createDemoPosState(role);
}
