import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  min,
  ne,
  or,
  sql,
} from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  discountCodeTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productListingTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import type { TestDatabase } from "./db-manager";

interface Reader {
  db: Pick<TestDatabase["db"], "select" | "selectDistinct">;
}

const differs = (left: SQLWrapper, right: SQLWrapper) =>
  sql`${left} is distinct from ${right}`;

export const listingDrift = async ({ db }: Reader) => {
  const available = sql`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
  const own = (aggregate: SQL) =>
    sql`${aggregate} filter (where ${eq(inventoryTable.productId, productTable.id)})`;
  const variants = db
    .select({
      price: productVariantTable.price,
      bundleOnly: productVariantTable.bundleOnly,
      sellable:
        sql<boolean>`coalesce(bool_and(${available} >= ${variantInventoryTable.quantityPerUnit}), true)`.as(
          "sellable",
        ),
      low: sql<boolean>`coalesce(bool_or(${available} <= ${inventoryTable.lowStockAt}) filter (where ${or(eq(inventoryTable.productId, productTable.id), eq(productTable.kind, "BUNDLE"))}), false)`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .leftJoin(
      variantInventoryTable,
      eq(variantInventoryTable.variantId, productVariantTable.id),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(eq(productVariantTable.productId, productTable.id))
    .groupBy(productVariantTable.id)
    .as("v");
  const shown = db
    .select({
      sellable: variants.sellable,
      low: variants.low,
      price: sql<
        number | null
      >`case when not ${variants.bundleOnly} then ${variants.price} end`.as(
        "shownPrice",
      ),
    })
    .from(variants)
    .where(
      or(
        eq(variants.bundleOnly, false),
        sql`not exists (select 1 from ${productVariantTable} where ${productVariantTable.productId} = ${productTable.id} and not ${productVariantTable.bundleOnly})`,
      ),
    )
    .as("shown");
  const sales = db
    .select({
      state:
        sql<string>`case when not coalesce(bool_or(${shown.sellable}), false) then 'out'
        when bool_or(not ${shown.sellable} or ${shown.low}) then 'low'
        else 'in' end`.as("state"),
      priceMin: min(shown.price).as("priceMin"),
      priceMax: max(shown.price).as("priceMax"),
      variants: count(shown.price).as("variants"),
    })
    .from(shown)
    .as("s");
  const drawn = db
    .selectDistinct({ inventoryId: variantInventoryTable.inventoryId })
    .from(variantInventoryTable)
    .where(eq(variantInventoryTable.productId, productTable.id))
    .as("drawn");
  const single = sql`${own(sql`count(distinct ${inventoryTable.dimension})`)} = 1`;
  const stocks = db
    .select({
      stocks: count().as("stocks"),
      dimension:
        sql<string>`case when ${single} then ${own(sql`min(${inventoryTable.dimension}::text)`)} end`.as(
          "dimension",
        ),
      total:
        sql`case when ${single} then ${own(sql`sum(${available})`)} end`.as(
          "total",
        ),
      ratio: own(
        sql`min((${available})::float8 / greatest(${inventoryTable.lowStockAt}, 1))`,
      ).as("ratio"),
    })
    .from(drawn)
    .innerJoin(inventoryTable, eq(inventoryTable.id, drawn.inventoryId))
    .as("k");
  const listing = productListingTable;
  const rows = await db
    .select({ id: productTable.id })
    .from(productTable)
    .leftJoin(listing, eq(listing.productId, productTable.id))
    .crossJoinLateral(sales)
    .crossJoinLateral(stocks)
    .where(
      or(
        isNull(listing.productId),
        ne(sql`${listing.stockState}::text`, sales.state),
        differs(listing.priceMin, sales.priceMin),
        differs(listing.priceMax, sales.priceMax),
        ne(listing.variantCount, sales.variants),
        ne(listing.stockCount, stocks.stocks),
        differs(sql`${listing.stockDimension}::text`, stocks.dimension),
        differs(listing.totalStock, stocks.total),
        differs(listing.stockRatio, stocks.ratio),
      ),
    );
  return rows.map(({ id }) => id);
};

export const usageDrift = async ({ db }: Reader) => {
  const { inventoryId, quantityPerUnit } = variantInventoryTable;
  const used = db
    .select({
      inventoryId,
      least: min(quantityPerUnit).as("least"),
      most: max(quantityPerUnit).as("most"),
      selling:
        sql<boolean>`bool_or(${eq(productTable.status, "PUBLISHED")})`.as(
          "selling",
        ),
    })
    .from(variantInventoryTable)
    .innerJoin(
      productTable,
      eq(productTable.id, variantInventoryTable.productId),
    )
    .groupBy(inventoryId)
    .as("used");
  const rows = await db
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .leftJoin(used, eq(used.inventoryId, inventoryTable.id))
    .where(
      or(
        differs(inventoryTable.minPerUnit, used.least),
        differs(inventoryTable.maxPerUnit, used.most),
        ne(inventoryTable.selling, sql`coalesce(${used.selling}, false)`),
      ),
    );
  return rows.map(({ id }) => id);
};

export const reservedDrift = async ({ db }: Reader) => {
  const held = db
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      total:
        sql<number>`sum(${orderItemTable.quantity} * ${orderItemInventoryTable.quantityPerUnit})`.as(
          "total",
        ),
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
    .where(inArray(orderTable.status, ["PENDING", "PAID"]))
    .groupBy(orderItemInventoryTable.inventoryId)
    .as("held");
  const rows = await db
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .leftJoin(held, eq(held.inventoryId, inventoryTable.id))
    .where(ne(inventoryTable.reserved, sql`coalesce(${held.total}, 0)`));
  return rows.map(({ id }) => id);
};

export const discountUsedDrift = async ({ db }: Reader) => {
  const redeemed = db
    .select({ codeId: orderTable.discountCodeId, total: count().as("total") })
    .from(orderTable)
    .where(ne(orderTable.status, "CANCELLED"))
    .groupBy(orderTable.discountCodeId)
    .as("redeemed");
  const rows = await db
    .select({ id: discountCodeTable.id })
    .from(discountCodeTable)
    .leftJoin(redeemed, eq(redeemed.codeId, discountCodeTable.id))
    .where(ne(discountCodeTable.used, sql`coalesce(${redeemed.total}, 0)`));
  return rows.map(({ id }) => id);
};

export const bundleStockDrift = async ({ db }: Reader) => {
  const component = variantInventoryTable;
  const expected = () =>
    db
      .select({
        variantId: bundleSlotTable.bundleVariantId,
        inventoryId:
          sql<string>`coalesce(${component.inventoryId}, ${bundleSlotOptionTable.inventoryId})`.as(
            "inventoryId",
          ),
        quantityPerUnit:
          sql<number>`sum(${bundleSlotTable.quantity} * coalesce(${component.quantityPerUnit}, 1))::bigint`.as(
            "quantityPerUnit",
          ),
      })
      .from(bundleSlotTable)
      .innerJoin(
        bundleSlotOptionTable,
        eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
      )
      .leftJoin(
        component,
        eq(component.variantId, bundleSlotOptionTable.componentVariantId),
      )
      .where(
        or(
          isNotNull(component.inventoryId),
          isNotNull(bundleSlotOptionTable.inventoryId),
        ),
      )
      .groupBy(
        bundleSlotTable.bundleVariantId,
        sql`coalesce(${component.inventoryId}, ${bundleSlotOptionTable.inventoryId})`,
      );
  const actual = () =>
    db
      .select({
        variantId: variantInventoryTable.variantId,
        inventoryId: variantInventoryTable.inventoryId,
        quantityPerUnit: variantInventoryTable.quantityPerUnit,
      })
      .from(variantInventoryTable)
      .innerJoin(
        productTable,
        and(
          eq(productTable.id, variantInventoryTable.productId),
          eq(productTable.kind, "BUNDLE"),
        ),
      );
  const [missing, extra] = await Promise.all([
    expected().except(actual()),
    actual().except(expected()),
  ]);
  return [...new Set([...missing, ...extra].map(({ variantId }) => variantId))];
};

export const allocationDrift = async ({ db }: Reader) => {
  const children = db
    .select({
      parentId: orderItemTable.parentId,
      allocated: sql<number>`sum(${orderItemTable.allocatedAmount})`.as(
        "allocated",
      ),
      discounted: sql<number>`sum(${orderItemTable.discountAmount})`.as(
        "discounted",
      ),
    })
    .from(orderItemTable)
    .where(isNotNull(orderItemTable.parentId))
    .groupBy(orderItemTable.parentId)
    .as("children");
  const rows = await db
    .select({ id: orderItemTable.id })
    .from(orderItemTable)
    .innerJoin(children, eq(children.parentId, orderItemTable.id))
    .where(
      or(
        ne(orderItemTable.totalPrice, children.allocated),
        ne(orderItemTable.discountAmount, children.discounted),
      ),
    );
  return rows.map(({ id }) => id);
};
