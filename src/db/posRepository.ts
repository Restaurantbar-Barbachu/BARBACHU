import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from './index.js';
import {
  inventoryItems,
  inventoryMovements,
  purchaseOrderItems,
  purchaseOrders,
  recipeIngredients,
  recipes,
  saleItems,
  sales,
  shifts,
  suppliers,
  users,
  workspaces,
} from './schema.js';

function sanitizeDbError(context: string, error: unknown): Error {
  console.error(`SQL repository error (${context}):`, error);
  return new Error('Database query failed. Please try again later.');
}

function toSafeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num) : fallback;
}

function toOptionalSafeInt(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num) : null;
}

export async function getOrCreateWorkspaceForUser(uid: string, email: string) {
  try {
    const [existingUser] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    let user = existingUser;
    if (!user) {
      [user] = await db
        .insert(users)
        .values({ uid, email, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email, updatedAt: new Date() },
        })
        .returning();
    } else if (email && user.email !== email) {
      [user] = await db
        .update(users)
        .set({ email, updatedAt: new Date() })
        .where(eq(users.id, user.id))
        .returning();
    }

    const [existingWorkspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.ownerUserId, user.id))
      .limit(1);

    let workspace = existingWorkspace;
    if (!workspace) {
      [workspace] = await db
        .insert(workspaces)
        .values({ ownerUserId: user.id })
        .onConflictDoUpdate({
          target: workspaces.ownerUserId,
          set: { name: 'Barbachu Restaurante Bar' },
        })
        .returning();
    }

    return { user, workspace };
  } catch (error) {
    throw sanitizeDbError('getOrCreateWorkspaceForUser', error);
  }
}

export interface UpsertInventoryInput {
  clave: number;
  descripcion: string;
  unidad: string;
  categoria: string;
  costoCents: number;
  stock: number;
  minStock: number;
  maxStock?: number | null;
}

export async function upsertInventoryBatch(workspaceId: number, items: UpsertInventoryInput[]) {
  try {
    if (items.length === 0) return { synced: 0 };
    const now = new Date();
    const deduped = new Map<number, typeof inventoryItems.$inferInsert>();
    for (const item of items) {
      const clave = toSafeInt(item.clave, Number.NaN);
      if (!Number.isFinite(clave)) continue;
      deduped.set(clave, {
        workspaceId,
        clave,
        descripcion: String(item.descripcion ?? ''),
        unidad: String(item.unidad || 'pza'),
        categoria: String(item.categoria || 'General'),
        costoCents: Math.max(0, toSafeInt(item.costoCents)),
        stock: Number.isFinite(Number(item.stock)) ? Number(item.stock) : 0,
        minStock: Number.isFinite(Number(item.minStock)) ? Number(item.minStock) : 0,
        maxStock:
          item.maxStock !== undefined && item.maxStock !== null && Number.isFinite(Number(item.maxStock))
            ? Number(item.maxStock)
            : null,
        updatedAt: now,
      });
    }
    const rows = Array.from(deduped.values());
    if (rows.length === 0) return { synced: 0 };

    const CHUNK_SIZE = 200;
    await db.transaction(async (tx) => {
      for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
        const chunk = rows.slice(i, i + CHUNK_SIZE);
        await tx
          .insert(inventoryItems)
          .values(chunk)
          .onConflictDoUpdate({
            target: [inventoryItems.workspaceId, inventoryItems.clave],
            set: {
              descripcion: sql`excluded.descripcion`,
              unidad: sql`excluded.unidad`,
              categoria: sql`excluded.categoria`,
              costoCents: sql`excluded.costo_cents`,
              stock: sql`excluded.stock`,
              minStock: sql`excluded.min_stock`,
              maxStock: sql`excluded.max_stock`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
    });
    return { synced: rows.length };
  } catch (error) {
    throw sanitizeDbError('upsertInventoryBatch', error);
  }
}

export interface UpsertRecipeInput {
  productKey: string;
  productName: string;
  salePriceCents: number;
  yieldQty?: number;
  ingredients: Array<{
    inventoryClave: number;
    inventoryName: string;
    qty: number;
    unidad: string;
    unitCostCents: number;
  }>;
}

export async function listRecipesWithIngredients(workspaceId: number) {
  try {
    const recipeRows = await db
      .select()
      .from(recipes)
      .where(eq(recipes.workspaceId, workspaceId))
      .orderBy(recipes.productName);

    if (recipeRows.length === 0) return [];

    const ingredientRows = await db
      .select()
      .from(recipeIngredients)
      .innerJoin(recipes, eq(recipeIngredients.recipeId, recipes.id))
      .where(eq(recipes.workspaceId, workspaceId));

    const byRecipe = new Map<number, typeof ingredientRows>();
    for (const row of ingredientRows) {
      const list = byRecipe.get(row.recipe_ingredients.recipeId) || [];
      list.push(row);
      byRecipe.set(row.recipe_ingredients.recipeId, list);
    }

    return recipeRows.map((r) => ({
      productKey: r.productKey,
      productName: r.productName,
      salePriceCents: r.salePriceCents,
      yieldQty: r.yieldQty,
      updatedAt: r.updatedAt.toISOString(),
      ingredients: (byRecipe.get(r.id) || []).map((x) => ({
        inventoryClave: x.recipe_ingredients.inventoryClave,
        inventoryName: x.recipe_ingredients.inventoryName,
        qty: x.recipe_ingredients.qty,
        unidad: x.recipe_ingredients.unidad,
        unitCostCents: x.recipe_ingredients.unitCostCents,
      })),
    }));
  } catch (error) {
    throw sanitizeDbError('listRecipesWithIngredients', error);
  }
}

export async function upsertRecipe(workspaceId: number, input: UpsertRecipeInput) {
  try {
    return await db.transaction(async (tx) => {
      const [recipe] = await tx
        .insert(recipes)
        .values({
          workspaceId,
          productKey: input.productKey,
          productName: input.productName,
          salePriceCents: Math.max(0, toSafeInt(input.salePriceCents)),
          yieldQty: Math.max(0.01, Number(input.yieldQty) || 1),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [recipes.workspaceId, recipes.productKey],
          set: {
            productName: input.productName,
            salePriceCents: Math.max(0, toSafeInt(input.salePriceCents)),
            yieldQty: Math.max(0.01, Number(input.yieldQty) || 1),
            updatedAt: new Date(),
          },
        })
        .returning();

      await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, recipe.id));

      if (input.ingredients.length > 0) {
        await tx.insert(recipeIngredients).values(
          input.ingredients.map((ing) => ({
            recipeId: recipe.id,
            inventoryClave: toSafeInt(ing.inventoryClave),
            inventoryName: ing.inventoryName,
            qty: Math.max(0.001, Number(ing.qty) || 0),
            unidad: ing.unidad || 'pza',
            unitCostCents: Math.max(0, toSafeInt(ing.unitCostCents)),
          }))
        );
      }

      return recipe;
    });
  } catch (error) {
    throw sanitizeDbError('upsertRecipe', error);
  }
}

export async function deleteRecipe(workspaceId: number, productKey: string) {
  try {
    await db
      .delete(recipes)
      .where(and(eq(recipes.workspaceId, workspaceId), eq(recipes.productKey, productKey)));
    return { deleted: true };
  } catch (error) {
    throw sanitizeDbError('deleteRecipe', error);
  }
}

export interface UpsertShiftInput {
  externalId: string;
  isOpen: boolean;
  openedAt: string;
  closedAt?: string | null;
  initialCashCents: number;
  expectedCashCents: number;
  actualCashCents?: number | null;
  differenceCents?: number | null;
  cashSalesCents: number;
  cardSalesCents: number;
  transferSalesCents: number;
  totalSalesCents: number;
  tipsCashCents: number;
  tipsCardCents: number;
  tipsTransferCents: number;
  totalTipsCents: number;
  retirosCents: number;
  depositosCents: number;
  closedByUser?: string | null;
}

export async function upsertShift(workspaceId: number, input: UpsertShiftInput) {
  try {
    const openedDate = new Date(input.openedAt);
    const closedDate = input.closedAt ? new Date(input.closedAt) : null;
    const validClosedDate = closedDate && !Number.isNaN(closedDate.getTime()) ? closedDate : null;
    const actualCashCents = toOptionalSafeInt(input.actualCashCents);
    const differenceCents = toOptionalSafeInt(input.differenceCents);
    const [row] = await db
      .insert(shifts)
      .values({
        workspaceId,
        externalId: input.externalId,
        isOpen: input.isOpen,
        openedAt: Number.isNaN(openedDate.getTime()) ? new Date() : openedDate,
        closedAt: validClosedDate,
        initialCashCents: toSafeInt(input.initialCashCents),
        expectedCashCents: toSafeInt(input.expectedCashCents),
        actualCashCents,
        differenceCents,
        cashSalesCents: toSafeInt(input.cashSalesCents),
        cardSalesCents: toSafeInt(input.cardSalesCents),
        transferSalesCents: toSafeInt(input.transferSalesCents),
        totalSalesCents: toSafeInt(input.totalSalesCents),
        tipsCashCents: toSafeInt(input.tipsCashCents),
        tipsCardCents: toSafeInt(input.tipsCardCents),
        tipsTransferCents: toSafeInt(input.tipsTransferCents),
        totalTipsCents: toSafeInt(input.totalTipsCents),
        retirosCents: toSafeInt(input.retirosCents),
        depositosCents: toSafeInt(input.depositosCents),
        closedByUser: input.closedByUser ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [shifts.workspaceId, shifts.externalId],
        set: {
          isOpen: input.isOpen,
          closedAt: validClosedDate,
          expectedCashCents: toSafeInt(input.expectedCashCents),
          actualCashCents,
          differenceCents,
          cashSalesCents: toSafeInt(input.cashSalesCents),
          cardSalesCents: toSafeInt(input.cardSalesCents),
          transferSalesCents: toSafeInt(input.transferSalesCents),
          totalSalesCents: toSafeInt(input.totalSalesCents),
          tipsCashCents: toSafeInt(input.tipsCashCents),
          tipsCardCents: toSafeInt(input.tipsCardCents),
          tipsTransferCents: toSafeInt(input.tipsTransferCents),
          totalTipsCents: toSafeInt(input.totalTipsCents),
          retirosCents: toSafeInt(input.retirosCents),
          depositosCents: toSafeInt(input.depositosCents),
          closedByUser: input.closedByUser ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    throw sanitizeDbError('upsertShift', error);
  }
}

export interface UpsertSaleInput {
  externalId: string;
  receipt: string;
  orderExternalId?: string | null;
  service: string;
  location: string;
  waiter: string;
  paymentMethod: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  tipCents: number;
  tipMethod?: string | null;
  amountCashCents?: number | null;
  amountCardCents?: number | null;
  changeGivenCents?: number | null;
  recipeCostCents: number;
  paidAt: string;
  items: Array<{
    productKey: string;
    productName: string;
    station: string;
    qty: number;
    unitPriceCents: number;
    lineTotalCents: number;
    recipeCostCents: number;
  }>;
  movements?: Array<{
    externalId: string;
    clave: number;
    descripcion: string;
    type: string;
    qty: number;
    costUnitCents: number;
    reason: string;
    performedBy: string;
    createdAt: string;
  }>;
}

export async function upsertSaleWithItems(workspaceId: number, input: UpsertSaleInput) {
  try {
    return await db.transaction(async (tx) => {
      const paidDate = new Date(input.paidAt);
      const [sale] = await tx
        .insert(sales)
        .values({
          workspaceId,
          externalId: input.externalId,
          receipt: input.receipt,
          orderExternalId: input.orderExternalId ?? null,
          service: input.service,
          location: input.location,
          waiter: input.waiter,
          paymentMethod: input.paymentMethod,
          subtotalCents: Math.round(input.subtotalCents) || 0,
          discountCents: Math.round(input.discountCents) || 0,
          totalCents: Math.round(input.totalCents) || 0,
          tipCents: Math.round(input.tipCents) || 0,
          tipMethod: input.tipMethod ?? null,
          amountCashCents:
            input.amountCashCents === undefined || input.amountCashCents === null
              ? null
              : Math.round(input.amountCashCents),
          amountCardCents:
            input.amountCardCents === undefined || input.amountCardCents === null
              ? null
              : Math.round(input.amountCardCents),
          changeGivenCents:
            input.changeGivenCents === undefined || input.changeGivenCents === null
              ? null
              : Math.round(input.changeGivenCents),
          recipeCostCents: Math.round(input.recipeCostCents) || 0,
          paidAt: Number.isNaN(paidDate.getTime()) ? new Date() : paidDate,
        })
        .onConflictDoUpdate({
          target: [sales.workspaceId, sales.externalId],
          set: {
            tipCents: Math.round(input.tipCents) || 0,
            tipMethod: input.tipMethod ?? null,
            recipeCostCents: Math.round(input.recipeCostCents) || 0,
          },
        })
        .returning();

      await tx.delete(saleItems).where(eq(saleItems.saleId, sale.id));
      if (input.items.length > 0) {
        await tx.insert(saleItems).values(
          input.items.map((item) => ({
            saleId: sale.id,
            productKey: item.productKey,
            productName: item.productName,
            station: item.station || 'cocina',
            qty: Math.max(1, Math.round(item.qty) || 1),
            unitPriceCents: Math.round(item.unitPriceCents) || 0,
            lineTotalCents: Math.round(item.lineTotalCents) || 0,
            recipeCostCents: Math.round(item.recipeCostCents) || 0,
          }))
        );
      }

      if (input.movements && input.movements.length > 0) {
        const movementRows = input.movements.map((mov) => {
          const movDate = new Date(mov.createdAt);
          return {
            workspaceId,
            externalId: mov.externalId,
            clave: toSafeInt(mov.clave),
            descripcion: mov.descripcion,
            type: mov.type,
            qty: Number.isFinite(Number(mov.qty)) ? Number(mov.qty) : 0,
            costUnitCents: toSafeInt(mov.costUnitCents),
            reason: mov.reason,
            performedBy: mov.performedBy,
            createdAt: Number.isNaN(movDate.getTime()) ? new Date() : movDate,
          };
        });
        await tx
          .insert(inventoryMovements)
          .values(movementRows)
          .onConflictDoNothing({
            target: [inventoryMovements.workspaceId, inventoryMovements.externalId],
          });
      }

      return sale;
    });
  } catch (error) {
    throw sanitizeDbError('upsertSaleWithItems', error);
  }
}

export async function getProfitabilityReport(workspaceId: number, days = 30) {
  try {
    const safeDays = Math.min(365, Math.max(1, Math.round(days) || 30));
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
    const salesFilter = and(eq(sales.workspaceId, workspaceId), gte(sales.paidAt, since));

    const [[totals], byWaiter, byProduct] = await Promise.all([
      db
        .select({
          ordersCount: sql<number>`count(*)::int`,
          grossRevenueCents: sql<number>`coalesce(sum(${sales.totalCents}), 0)::int`,
          discountsCents: sql<number>`coalesce(sum(${sales.discountCents}), 0)::int`,
          tipsCents: sql<number>`coalesce(sum(${sales.tipCents}), 0)::int`,
          recipeCostCents: sql<number>`coalesce(sum(${sales.recipeCostCents}), 0)::int`,
        })
        .from(sales)
        .where(salesFilter),
      db
        .select({
          waiter: sales.waiter,
          ordersCount: sql<number>`count(*)::int`,
          revenueCents: sql<number>`coalesce(sum(${sales.totalCents}), 0)::int`,
          tipsCents: sql<number>`coalesce(sum(${sales.tipCents}), 0)::int`,
          tipsCashCents: sql<number>`coalesce(sum(case when ${sales.tipMethod} = 'efectivo' then ${sales.tipCents} else 0 end), 0)::int`,
          tipsCardCents: sql<number>`coalesce(sum(case when ${sales.tipMethod} = 'tarjeta' then ${sales.tipCents} else 0 end), 0)::int`,
          tipsTransferCents: sql<number>`coalesce(sum(case when ${sales.tipMethod} = 'transferencia' then ${sales.tipCents} else 0 end), 0)::int`,
        })
        .from(sales)
        .where(salesFilter)
        .groupBy(sales.waiter)
        .orderBy(desc(sql`coalesce(sum(${sales.tipCents}), 0)`)),
      db
        .select({
          productKey: saleItems.productKey,
          productName: saleItems.productName,
          station: saleItems.station,
          qtySold: sql<number>`coalesce(sum(${saleItems.qty}), 0)::int`,
          revenueCents: sql<number>`coalesce(sum(${saleItems.lineTotalCents}), 0)::int`,
          recipeCostCents: sql<number>`coalesce(sum(${saleItems.recipeCostCents}), 0)::int`,
        })
        .from(saleItems)
        .innerJoin(sales, eq(saleItems.saleId, sales.id))
        .where(salesFilter)
        .groupBy(saleItems.productKey, saleItems.productName, saleItems.station)
        .orderBy(desc(sql`coalesce(sum(${saleItems.lineTotalCents}), 0)`))
        .limit(50),
    ]);

    const grossRevenueCents = totals?.grossRevenueCents ?? 0;
    const recipeCostCents = totals?.recipeCostCents ?? 0;
    const grossMarginCents = grossRevenueCents - recipeCostCents;
    const grossMarginPct =
      grossRevenueCents > 0 ? Math.round((grossMarginCents / grossRevenueCents) * 1000) / 10 : 0;

    return {
      periodDays: safeDays,
      summary: {
        ordersCount: totals?.ordersCount ?? 0,
        grossRevenueCents,
        discountsCents: totals?.discountsCents ?? 0,
        tipsCents: totals?.tipsCents ?? 0,
        recipeCostCents,
        grossMarginCents,
        grossMarginPct,
      },
      byWaiter,
      byProduct: byProduct.map((p) => ({
        ...p,
        marginCents: p.revenueCents - p.recipeCostCents,
        marginPct:
          p.revenueCents > 0
            ? Math.round(((p.revenueCents - p.recipeCostCents) / p.revenueCents) * 1000) / 10
            : 0,
      })),
    };
  } catch (error) {
    throw sanitizeDbError('getProfitabilityReport', error);
  }
}

export interface UpsertSupplierInput {
  externalId: string;
  name: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  category: string;
  leadTimeDays?: number;
  notes?: string | null;
  active?: boolean;
}

export async function listSuppliers(workspaceId: number) {
  try {
    const rows = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.workspaceId, workspaceId))
      .orderBy(suppliers.name);

    return rows.map((r) => ({
      id: r.externalId,
      name: r.name,
      contactName: r.contactName ?? undefined,
      phone: r.phone ?? undefined,
      email: r.email ?? undefined,
      category: r.category,
      leadTimeDays: r.leadTimeDays,
      notes: r.notes ?? undefined,
      active: r.active,
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listSuppliers', error);
  }
}

export async function upsertSupplier(workspaceId: number, input: UpsertSupplierInput) {
  try {
    const [row] = await db
      .insert(suppliers)
      .values({
        workspaceId,
        externalId: input.externalId,
        name: input.name.trim(),
        contactName: input.contactName ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        category: input.category || 'General',
        leadTimeDays: Math.max(0, Math.round(Number(input.leadTimeDays) || 1)),
        notes: input.notes ?? null,
        active: input.active !== false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [suppliers.workspaceId, suppliers.externalId],
        set: {
          name: input.name.trim(),
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          category: input.category || 'General',
          leadTimeDays: Math.max(0, Math.round(Number(input.leadTimeDays) || 1)),
          notes: input.notes ?? null,
          active: input.active !== false,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    throw sanitizeDbError('upsertSupplier', error);
  }
}

export async function deleteSupplier(workspaceId: number, externalId: string) {
  try {
    await db
      .delete(suppliers)
      .where(and(eq(suppliers.workspaceId, workspaceId), eq(suppliers.externalId, externalId)));
    return { deleted: true };
  } catch (error) {
    throw sanitizeDbError('deleteSupplier', error);
  }
}

export interface UpsertPurchaseOrderInput {
  externalId: string;
  folio: string;
  supplierId?: string | null;
  supplierName: string;
  status: string;
  totalCents: number;
  notes?: string | null;
  createdBy: string;
  receivedBy?: string | null;
  createdAt: string;
  receivedAt?: string | null;
  items: Array<{
    inventoryClave: number;
    descripcion: string;
    unidad: string;
    qty: number;
    unitCostCents: number;
  }>;
}

export async function listPurchaseOrdersWithItems(workspaceId: number) {
  try {
    const orderRows = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.workspaceId, workspaceId))
      .orderBy(desc(purchaseOrders.createdAt))
      .limit(100);

    if (orderRows.length === 0) return [];

    const orderIds = orderRows.map((o) => o.id);
    const itemRows = await db
      .select()
      .from(purchaseOrderItems)
      .where(inArray(purchaseOrderItems.purchaseOrderId, orderIds));

    const byOrder = new Map<number, typeof itemRows>();
    for (const row of itemRows) {
      const list = byOrder.get(row.purchaseOrderId) || [];
      list.push(row);
      byOrder.set(row.purchaseOrderId, list);
    }

    return orderRows.map((o) => ({
      id: o.externalId,
      folio: o.folio,
      supplierId: o.supplierExternalId ?? undefined,
      supplierName: o.supplierName,
      status: o.status,
      totalCents: o.totalCents,
      notes: o.notes ?? undefined,
      createdBy: o.createdBy,
      receivedBy: o.receivedBy ?? undefined,
      createdAt: o.createdAt.toISOString(),
      receivedAt: o.receivedAt ? o.receivedAt.toISOString() : undefined,
      items: (byOrder.get(o.id) || []).map((x) => ({
        inventoryClave: x.inventoryClave,
        descripcion: x.descripcion,
        unidad: x.unidad,
        qty: x.qty,
        unitCostCents: x.unitCostCents,
      })),
    }));
  } catch (error) {
    throw sanitizeDbError('listPurchaseOrdersWithItems', error);
  }
}

export async function upsertPurchaseOrder(
  workspaceId: number,
  input: UpsertPurchaseOrderInput
) {
  try {
    return await db.transaction(async (tx) => {
      const createdDate = new Date(input.createdAt);
      const receivedDate = input.receivedAt ? new Date(input.receivedAt) : null;
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          workspaceId,
          externalId: input.externalId,
          folio: input.folio,
          supplierExternalId: input.supplierId ?? null,
          supplierName: input.supplierName,
          status: input.status || 'borrador',
          totalCents: Math.max(0, Math.round(input.totalCents) || 0),
          notes: input.notes ?? null,
          createdBy: input.createdBy,
          receivedBy: input.receivedBy ?? null,
          createdAt: Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
          receivedAt: receivedDate && !Number.isNaN(receivedDate.getTime()) ? receivedDate : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [purchaseOrders.workspaceId, purchaseOrders.externalId],
          set: {
            supplierExternalId: input.supplierId ?? null,
            supplierName: input.supplierName,
            status: input.status || 'borrador',
            totalCents: Math.max(0, Math.round(input.totalCents) || 0),
            notes: input.notes ?? null,
            receivedBy: input.receivedBy ?? null,
            receivedAt: receivedDate && !Number.isNaN(receivedDate.getTime()) ? receivedDate : null,
            updatedAt: new Date(),
          },
        })
        .returning();

      await tx.delete(purchaseOrderItems).where(eq(purchaseOrderItems.purchaseOrderId, po.id));
      if (input.items.length > 0) {
        await tx.insert(purchaseOrderItems).values(
          input.items.map((it) => ({
            purchaseOrderId: po.id,
            inventoryClave: it.inventoryClave,
            descripcion: it.descripcion,
            unidad: it.unidad || 'pza',
            qty: Math.max(0.001, Number(it.qty) || 0),
            unitCostCents: Math.max(0, Math.round(it.unitCostCents) || 0),
          }))
        );
      }

      return po;
    });
  } catch (error) {
    throw sanitizeDbError('upsertPurchaseOrder', error);
  }
}
