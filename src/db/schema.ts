import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workspaces = pgTable('workspaces', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  name: text('name').notNull().default('Barbachu Restaurante Bar'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    clave: integer('clave').notNull(),
    descripcion: text('descripcion').notNull(),
    unidad: text('unidad').notNull().default('pza'),
    categoria: text('categoria').notNull().default('General'),
    costoCents: integer('costo_cents').notNull().default(0),
    stock: doublePrecision('stock').notNull().default(0),
    minStock: doublePrecision('min_stock').notNull().default(0),
    maxStock: doublePrecision('max_stock'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('inventory_items_workspace_clave_idx').on(table.workspaceId, table.clave),
  ]
);

export const recipes = pgTable(
  'recipes',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    productKey: text('product_key').notNull(),
    productName: text('product_name').notNull(),
    salePriceCents: integer('sale_price_cents').notNull().default(0),
    yieldQty: doublePrecision('yield_qty').notNull().default(1),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('recipes_workspace_product_key_idx').on(table.workspaceId, table.productKey),
  ]
);

export const recipeIngredients = pgTable(
  'recipe_ingredients',
  {
    id: serial('id').primaryKey(),
    recipeId: integer('recipe_id')
      .references(() => recipes.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryClave: integer('inventory_clave').notNull(),
    inventoryName: text('inventory_name').notNull(),
    qty: doublePrecision('qty').notNull(),
    unidad: text('unidad').notNull().default('pza'),
    unitCostCents: integer('unit_cost_cents').notNull().default(0),
  },
  (table) => [index('recipe_ingredients_recipe_id_idx').on(table.recipeId)]
);

export const shifts = pgTable(
  'shifts',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    openedAt: timestamp('opened_at').notNull(),
    closedAt: timestamp('closed_at'),
    initialCashCents: integer('initial_cash_cents').notNull().default(0),
    expectedCashCents: integer('expected_cash_cents').notNull().default(0),
    actualCashCents: integer('actual_cash_cents'),
    differenceCents: integer('difference_cents'),
    cashSalesCents: integer('cash_sales_cents').notNull().default(0),
    cardSalesCents: integer('card_sales_cents').notNull().default(0),
    transferSalesCents: integer('transfer_sales_cents').notNull().default(0),
    totalSalesCents: integer('total_sales_cents').notNull().default(0),
    tipsCashCents: integer('tips_cash_cents').notNull().default(0),
    tipsCardCents: integer('tips_card_cents').notNull().default(0),
    tipsTransferCents: integer('tips_transfer_cents').notNull().default(0),
    totalTipsCents: integer('total_tips_cents').notNull().default(0),
    retirosCents: integer('retiros_cents').notNull().default(0),
    depositosCents: integer('depositos_cents').notNull().default(0),
    closedByUser: text('closed_by_user'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('shifts_workspace_external_id_idx').on(table.workspaceId, table.externalId),
  ]
);

export const sales = pgTable(
  'sales',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    receipt: text('receipt').notNull(),
    orderExternalId: text('order_external_id'),
    service: text('service').notNull(),
    location: text('location').notNull(),
    waiter: text('waiter').notNull(),
    paymentMethod: text('payment_method').notNull(),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    tipCents: integer('tip_cents').notNull().default(0),
    tipMethod: text('tip_method'),
    amountCashCents: integer('amount_cash_cents'),
    amountCardCents: integer('amount_card_cents'),
    changeGivenCents: integer('change_given_cents'),
    recipeCostCents: integer('recipe_cost_cents').notNull().default(0),
    paidAt: timestamp('paid_at').notNull(),
  },
  (table) => [
    uniqueIndex('sales_workspace_external_id_idx').on(table.workspaceId, table.externalId),
    index('sales_workspace_paid_at_idx').on(table.workspaceId, table.paidAt),
  ]
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: serial('id').primaryKey(),
    saleId: integer('sale_id')
      .references(() => sales.id, { onDelete: 'cascade' })
      .notNull(),
    productKey: text('product_key').notNull(),
    productName: text('product_name').notNull(),
    station: text('station').notNull().default('cocina'),
    qty: integer('qty').notNull().default(1),
    unitPriceCents: integer('unit_price_cents').notNull().default(0),
    lineTotalCents: integer('line_total_cents').notNull().default(0),
    recipeCostCents: integer('recipe_cost_cents').notNull().default(0),
  },
  (table) => [index('sale_items_sale_id_idx').on(table.saleId)]
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    clave: integer('clave').notNull(),
    descripcion: text('descripcion').notNull(),
    type: text('type').notNull(),
    qty: doublePrecision('qty').notNull(),
    costUnitCents: integer('cost_unit_cents').notNull().default(0),
    reason: text('reason').notNull(),
    performedBy: text('performed_by').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('inv_movements_workspace_external_id_idx').on(
      table.workspaceId,
      table.externalId
    ),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    category: text('category').notNull().default('General'),
    leadTimeDays: integer('lead_time_days').notNull().default(1),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('suppliers_workspace_external_id_idx').on(table.workspaceId, table.externalId),
  ]
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: serial('id').primaryKey(),
    workspaceId: integer('workspace_id')
      .references(() => workspaces.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    folio: text('folio').notNull(),
    supplierExternalId: text('supplier_external_id'),
    supplierName: text('supplier_name').notNull(),
    status: text('status').notNull().default('borrador'),
    totalCents: integer('total_cents').notNull().default(0),
    notes: text('notes'),
    createdBy: text('created_by').notNull(),
    receivedBy: text('received_by'),
    createdAt: timestamp('created_at').notNull(),
    receivedAt: timestamp('received_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('purchase_orders_workspace_external_id_idx').on(
      table.workspaceId,
      table.externalId
    ),
    index('purchase_orders_workspace_created_at_idx').on(table.workspaceId, table.createdAt),
  ]
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: serial('id').primaryKey(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryClave: integer('inventory_clave').notNull(),
    descripcion: text('descripcion').notNull(),
    unidad: text('unidad').notNull().default('pza'),
    qty: doublePrecision('qty').notNull(),
    unitCostCents: integer('unit_cost_cents').notNull().default(0),
  },
  (table) => [index('purchase_order_items_order_id_idx').on(table.purchaseOrderId)]
);

export const usersRelations = relations(users, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [users.id],
    references: [workspaces.ownerUserId],
  }),
}));

export const recipesRelations = relations(recipes, ({ many }) => ({
  ingredients: many(recipeIngredients),
}));

export const recipeIngredientsRelations = relations(recipeIngredients, ({ one }) => ({
  recipe: one(recipes, {
    fields: [recipeIngredients.recipeId],
    references: [recipes.id],
  }),
}));

export const salesRelations = relations(sales, ({ many }) => ({
  items: many(saleItems),
}));

export const saleItemsRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, {
    fields: [saleItems.saleId],
    references: [sales.id],
  }),
}));

export const purchaseOrdersRelations = relations(purchaseOrders, ({ many }) => ({
  items: many(purchaseOrderItems),
}));

export const purchaseOrderItemsRelations = relations(purchaseOrderItems, ({ one }) => ({
  purchaseOrder: one(purchaseOrders, {
    fields: [purchaseOrderItems.purchaseOrderId],
    references: [purchaseOrders.id],
  }),
}));
