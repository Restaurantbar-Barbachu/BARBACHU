export type ServiceType = 'mesa' | 'barra_exterior' | 'barra_interior' | 'para_llevar' | 'domicilio';

export type OrderStatus = 'sent' | 'preparing' | 'ready' | 'served' | 'closed' | 'delivered';
export type Priority = 'normal' | 'alta';
export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'mixto';
export type TipMethod = 'efectivo' | 'tarjeta' | 'transferencia';

export type ItemStatus = 'pending' | 'preparing' | 'ready' | 'served';
export type StationType = 'cocina' | 'barra';

export interface OrderItemModifier {
  name: string;
  priceCents: number;
}

export interface OrderItem {
  lineId?: string;
  key: string;
  name: string;
  priceCents: number;
  qty: number;
  note: string;
  station?: StationType;
  itemStatus?: ItemStatus;
  modifiers?: OrderItemModifier[];
  modificadores?: OrderItemModifier[];
  recipeCostCents?: number;
}

export interface CustomerDelivery {
  name: string;
  phone: string;
  address: string;
  reference: string;
}

export interface Order {
  id: string;
  number: number;
  service: ServiceType;
  location: string;
  table: string;
  waiter: string;
  note: string;
  customer?: CustomerDelivery;
  items: OrderItem[];
  totalCents: number;
  discountCents: number;
  priority: Priority;
  status: OrderStatus;
  paid: boolean;
  digitalMenuOrderId?: string;
  cashRegisterId?: string;
  tags?: string[];
  dinerLabel?: string;
  customerId?: string;
  customerName?: string;
  customerDiscountPct?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Sale {
  id: string;
  receipt: string;
  orderId?: string;
  service: ServiceType;
  location: string;
  table: string;
  waiter: string;
  items: OrderItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paymentMethod: PaymentMethod;
  paidAt: string;
  amountCash?: number;
  amountCard?: number;
  changeGiven?: number;
  tipCents?: number;
  tipMethod?: TipMethod;
  recipeCostCents?: number;
  cashRegisterId?: string;
  tags?: string[];
  dinerLabel?: string;
  customerId?: string;
  customerName?: string;
  customerDiscountPct?: number;
}

export interface AuditLogEntry {
  id: string;
  at: string;
  user: string;
  action: string;
  detail: string;
  reason?: string;
}

export interface CashShift {
  id: string;
  initialCashCents: number;
  isOpen: boolean;
  openedAt: string;
  closedAt?: string;
  cashSalesCents: number;
  cardSalesCents: number;
  transferSalesCents: number;
  totalSalesCents: number;
  expectedCashCents: number;
  retirosCents?: number;
  depositosCents?: number;
  actualCashCents?: number;
  differenceCents?: number;
  closedByUser?: string;
  tipsCashCents?: number;
  tipsCardCents?: number;
  tipsTransferCents?: number;
  totalTipsCents?: number;
  cashRegisterId?: string;
  blindCut?: boolean;
  countedCardCents?: number;
  countedTransferCents?: number;
  cardDifferenceCents?: number;
  transferDifferenceCents?: number;
}

export interface CashRegister {
  id: string;
  name: string;
  area?: string;
  isActive: boolean;
  isDefault?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CashCutRecord {
  id: string;
  closedAt: string;
  closedByUser: string;
  cashRegisterId?: string;
  cashRegisterName?: string;
  blindCut: boolean;
  expectedCashCents: number;
  actualCashCents: number;
  differenceCents: number;
  expectedCardCents: number;
  countedCardCents?: number;
  cardDifferenceCents?: number;
  expectedTransferCents: number;
  countedTransferCents?: number;
  transferDifferenceCents?: number;
  totalDifferenceCents: number;
  updatedAt?: string;
}

export type ExpenseCategory =
  | 'Insumos'
  | 'Renta'
  | 'Servicios'
  | 'Nómina'
  | 'Mantenimiento'
  | 'Otros';

export interface ExpenseRecord {
  id: string;
  title: string;
  category: ExpenseCategory;
  amountCents: number;
  dueDate: string; // YYYY-MM-DD
  status: 'pagado' | 'pendiente';
  paidAt?: string;
  notes?: string;
  inventoryClave?: number;
  inventoryQty?: number;
  updateCostAndStock?: boolean;
  cashRegisterId?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy: string;
}

export interface RecipeIngredient {
  inventoryClave: number;
  inventoryName: string;
  qty: number;
  unidad: string;
  unitCostCents: number;
}

export interface ProductRecipe {
  productKey: string;
  productName: string;
  yieldQty?: number;
  ingredients: RecipeIngredient[];
  updatedAt?: string;
}

export interface RecipeDeductionAlert {
  clave: number;
  descripcion: string;
  previousStock: number;
  newStock: number;
  minStock: number;
  unidad: string;
  severity: 'low' | 'zero';
}

export interface InventoryItem {
  clave: number;
  descripcion: string;
  unidad: string;
  categoria: string;
  costo: number;
  stock: number;
  minStock: number;
  maxStock?: number;
}

export interface InventoryMovement {
  id: string;
  at: string;
  clave: number;
  descripcion: string;
  type: 'entrada' | 'ajuste' | 'consumo' | 'merma';
  qty: number;
  costUnit: number;
  reason: string;
  user: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  category: string;
  leadTimeDays?: number;
  notes?: string;
  active: boolean;
  updatedAt?: string;
}

export type PurchaseOrderStatus = 'borrador' | 'enviada' | 'recibida' | 'cancelada';

export interface PurchaseOrderItem {
  inventoryClave: number;
  descripcion: string;
  unidad: string;
  qty: number;
  unitCostCents: number;
}

export interface PurchaseOrder {
  id: string;
  folio: string;
  supplierId?: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  items: PurchaseOrderItem[];
  totalCents: number;
  notes?: string;
  createdAt: string;
  receivedAt?: string;
  createdBy: string;
  receivedBy?: string;
}

export type UserRole = 'admin' | 'caja' | 'mesero' | 'cocina';

export interface RolePermissions {
  'acceso-pos': boolean;
  canEditCatalog: boolean;
  canApplyDiscount: boolean;
  canCancelOrders: boolean;
  canCashShiftCut: boolean;
  canViewReports: boolean;
  canManageUsers: boolean;
  canAccessKds: boolean;
  canTakeOrders: boolean;
  canCollectPayment: boolean;
}

export interface PosUser {
  id: string;
  name: string;
  role: UserRole;
  avatar: string;
  pin: string;
  pinHash?: string;
  mustChangePin?: boolean;
  area: string;
  email?: string;
  allowedCashRegisterIds?: string[];
}

export type DeviceStation = 'todos' | 'comandero' | 'caja' | 'cocina' | 'barra';

export interface DeviceConfig {
  station: DeviceStation;
  stationName: string;
  autoLockMinutes: number;
}

export interface TerminalSession {
  deviceId: string;
  station: DeviceStation;
  stationName: string;
  staffName: string;
  staffRole: UserRole;
  operatorEmail: string;
  online: boolean;
  platform: string;
  lastSeenAt: string;
  updatedAt: string;
}

export interface RestaurantConfig {
  name: string;
  tagline: string;
  address: string;
  phone: string;
  currency: string;
  whatsappNumber: string;
  receiptFooter?: string;
  suggestedTipPct?: number;
  autoLockMinutes?: number;
  strictStockLock?: boolean;
}

export interface ModifierScope {
  mode: 'all' | 'specific';
  productKeys?: string[];
  categories?: string[];
}

export type ProductModifierGroupType = 'single_required' | 'single_optional' | 'multiple';

export interface ProductModifierOption {
  id: string;
  name: string;
  priceCents: number;
}

export interface ProductModifierGroup {
  id: string;
  label: string;
  type: ProductModifierGroupType;
  min?: number;
  max?: number;
  options: ProductModifierOption[];
}

export interface MenuSectionConfig {
  id: string;
  title: string;
  part?: string;
  note?: string;
  sortOrder: number;
  active: boolean;
}

export interface SoftProduct {
  key: string;
  name: string;
  group: string;
  category: string;
  station?: StationType;
  sourcePrice: number;
  priceCents: number;
  saleEnabled: boolean;
  soldOut?: boolean;
  description?: string;
  emoji?: string;
  sortOrder?: number;
  sectionId?: string;
  modifierScope?: ModifierScope;
  modifierGroups?: ProductModifierGroup[];
  isFavorite?: boolean;
  isCombo?: boolean;
  comboItems?: ComboComponent[];
}

export interface ComboComponent {
  productKey: string;
  qty: number;
}

export interface PriceList {
  id: string;
  name: string;
  isDefault?: boolean;
  discountPct?: number;
  pricesByProductKey: Record<string, number>;
  updatedAt?: string;
}

export interface TimeClockRecord {
  id: string;
  userId: string;
  userName: string;
  role: string;
  clockIn: string;
  clockOut?: string;
  status: 'activo' | 'finalizado';
}

export interface FullPosState {
  products: SoftProduct[];
  orders: Order[];
  sales: Sale[];
  audit: AuditLogEntry[];
  shift: CashShift;
  inventory: Record<number, InventoryItem>;
  inventoryMovements: InventoryMovement[];
  nextOrderNumber: number;
  nextReceiptNumber?: number;
  users: PosUser[];
  activeUser: PosUser;
  permissions: Record<UserRole, RolePermissions>;
  deviceConfig: DeviceConfig;
  config: RestaurantConfig;
  staffClock: TimeClockRecord[];
  authorizedEmails?: string[];
  recipes?: ProductRecipe[];
  suppliers?: Supplier[];
  purchaseOrders?: PurchaseOrder[];
}

export interface MenuItemData {
  id: string;
  name: string;
  price: string;
  priceCents?: number;
  group: string;
  sub?: string;
  icon?: string;
  desc?: string;
  soldOut?: boolean;
  sortOrder?: number;
  sectionId?: string;
  productKey?: string;
  tags?: string[];
  modifierGroups?: ProductModifierGroup[];
}

export interface MenuSectionData {
  id: string;
  title: string;
  part?: string;
  items: MenuItemData[];
  note?: string;
  sortOrder?: number;
  subcategories?: {
    caption: string;
    description?: string;
    items: MenuItemData[];
  }[];
}
