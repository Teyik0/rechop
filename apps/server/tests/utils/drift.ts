import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  count,
  eq,
  isNotNull,
  isNull,
  max,
  min,
  ne,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  cartItemSelectionTable,
  cartItemTable,
  collectionProductTable,
  customerLoginTable,
  customerSessionTable,
  customerTable,
  discountAmountTable,
  discountCodeTable,
  discountTable,
  fulfillmentTable,
  inventoryLevelTable,
  inventoryTable,
  orderDiscountTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  priceListListingTable,
  priceListTable,
  priceTable,
  productListingTable,
  productTable,
  productVariantTable,
  shelfListingTable,
  shelfTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeOrderCounterTable,
  storeTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import { FIRST_ORDER_NUMBER } from "../../src/modules/orders/constants";
import { taxesOf, taxTotal } from "../../src/modules/orders/helpers/taxes";
import type { ChoiceFill } from "../../src/modules/products/helpers/fill";
import { fillChoices } from "../../src/modules/products/helpers/fill";
import type { TestDatabase } from "./db-manager";

interface Reader {
  db: Pick<TestDatabase["db"], "select" | "selectDistinct">;
}

const differs = (left: SQLWrapper, right: SQLWrapper) =>
  sql`${left} is distinct from ${right}`;

const choiceIds = ({ db }: Reader) =>
  db
    .selectDistinct({ variantId: bundleSlotTable.bundleVariantId })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    )
    .groupBy(bundleSlotTable.id)
    .having(
      sql`count(*) > 1 or count(${bundleSlotOptionTable.collectionId}) > 0`,
    );

const choiceDraws = async ({ db }: Reader) => {
  const left = sql`st."c_onHand" - st."c_reserved"`;
  const rows = await db.select({
    bundleVariantId: sql<string>`d.pv`,
    slotId: sql<string>`d.slot`,
    quantity: sql<number>`d.q`.mapWith(Number),
    source: sql<string | null>`d.source`,
    stockId: sql<string | null>`d.stock`,
    perUnit: sql<number | null>`d.per`.mapWith(Number),
    left: sql<number | null>`d.stock_left`.mapWith(Number),
    low: sql<boolean | null>`d.low`,
  }).from(sql`(with src as (
      select distinct s.id as slot, coalesce(o."componentVariantId", mv.id) as variant, o."inventoryId" as direct
      from ${bundleSlotTable} s
      join ${bundleSlotOptionTable} o on o."slotId" = s.id
      left join ${collectionProductTable} cp on cp."collectionId" = o."collectionId"
      left join ${productTable} m on m.id = cp."productId" and m.status = 'PUBLISHED' and m.kind = 'SINGLE'
      left join ${productVariantTable} mv on mv."productId" = m.id
      where o."collectionId" is null or mv.id is not null
    )
    select s."bundleVariantId" as pv, s.id as slot, s.quantity as q,
      coalesce(src.variant, src.direct)::text as source,
      coalesce(vi."inventoryId", src.direct) as stock,
      coalesce(vi."quantityPerUnit", 1) as per,
      case when st.id is not null then ${left} end as stock_left,
      ${left} <= st."lowStockAt" as low
    from ${bundleSlotTable} s
    left join src on src.slot = s.id
    left join ${variantInventoryTable} vi on vi."variantId" = src.variant
    left join ${inventoryTable} st on st.id = coalesce(vi."inventoryId", src.direct)
    where s."bundleVariantId" in (${choiceIds({ db })})) as d`);
  return fillChoices(rows);
};

const packTerms = ({ db }: Reader, fills: Map<string, ChoiceFill>) => {
  const listed = (pick: (fill: ChoiceFill) => boolean) =>
    `{${[...fills].flatMap(([id, fill]) => (pick(fill) ? [id] : [])).join(",")}}`;
  const inner = sql`with shapes as (
      select s.id as slot, s."bundleVariantId" as pv,
        count(*) > 1 or count(o."collectionId") > 0 as choice
      from ${bundleSlotTable} s
      join ${bundleSlotOptionTable} o on o."slotId" = s.id
      where s."bundleProductId" = ${productTable.id}
      group by s.id
    )
    select shapes.pv as "packVariantId",
      bool_or(shapes.choice) as "packChoice",
      shapes.pv <> all(${listed((fill) => !fill.sellable)}::uuid[]) as "packSellable",
      shapes.pv = any(${listed((fill) => fill.low)}::uuid[]) as "packLow"
    from shapes
    group by shapes.pv`;
  return db
    .select({
      variantId: sql<string>`terms."packVariantId"`.as("packVariantId"),
      choice: sql<boolean>`terms."packChoice"`.as("packChoice"),
      sellable: sql<boolean>`terms."packSellable"`.as("packSellable"),
      low: sql<boolean>`terms."packLow"`.as("packLow"),
    })
    .from(sql`(${inner}) as terms`)
    .as("packTerms");
};

export const listingDrift = async ({
  db: client,
}: {
  db: Pick<TestDatabase["db"], "transaction">;
}) =>
  await client.transaction((db) => listingRows({ db }), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });

const variantRows = ({ db }: Reader, packs: ReturnType<typeof packTerms>) => {
  const readyStock = alias(inventoryTable, "readyStock");
  const available = sql`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
  const choice = sql`coalesce(bool_or(${packs.choice}), false)`;
  const readyLeft = sql`${readyStock.onHand} - ${readyStock.reserved}`;
  return db
    .select({
      id: productVariantTable.id,
      sellable:
        sql<boolean>`case when ${choice} then bool_and(${packs.sellable}) else coalesce(bool_and(${available} >= ${variantInventoryTable.quantityPerUnit}), true) or coalesce(max(${readyLeft}) > 0, false) end`.as(
          "sellable",
        ),
      low: sql<boolean>`case when ${choice} then bool_or(${packs.low}) else coalesce(bool_or(${available} <= ${inventoryTable.lowStockAt}) filter (where ${or(eq(inventoryTable.productId, productTable.id), eq(productTable.kind, "BUNDLE"))}), false) and coalesce(max(${readyLeft} - ${readyStock.lowStockAt}) <= 0, true) end`.as(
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
    .leftJoin(packs, eq(packs.variantId, productVariantTable.id))
    .leftJoin(readyStock, eq(readyStock.id, productVariantTable.readyStockId))
    .where(eq(productVariantTable.productId, productTable.id))
    .groupBy(productVariantTable.id)
    .as("v");
};

const stateOf = (rows: { sellable: SQLWrapper; low: SQLWrapper }) =>
  sql<string>`case when not coalesce(bool_or(${rows.sellable}), false) then 'out'
    when bool_or(not ${rows.sellable} or ${rows.low}) then 'low'
    else 'in' end`;

const leastSurcharge = sql`coalesce((
  select sum(slot.least) from (
    select s.quantity * coalesce(
      min(coalesce(op.amount, 0)) filter (where o."collectionId" is null or exists (
        select 1 from ${collectionProductTable} cp
        join ${productTable} m on m.id = cp."productId" and m.status = 'PUBLISHED' and m.kind = 'SINGLE'
        where cp."collectionId" = o."collectionId"
      )),
      min(coalesce(op.amount, 0))
    ) as least
    from ${bundleSlotTable} s
    join ${bundleSlotOptionTable} o on o."slotId" = s.id
    left join ${bundleOptionPriceTable} op on op."optionId" = o.id and op."priceListId" = ${priceTable.priceListId}
    where s."bundleVariantId" = ${priceTable.variantId}
    group by s.id
  ) as slot
), 0)`;

const listingRows = async ({ db }: Reader) => {
  const available = sql`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
  const own = (aggregate: SQL) =>
    sql`${aggregate} filter (where ${eq(inventoryTable.productId, productTable.id)})`;
  const variants = variantRows(
    { db },
    packTerms({ db }, await choiceDraws({ db })),
  );
  const sales = db
    .select({
      state: stateOf(variants).as("state"),
      variants: count().as("variants"),
    })
    .from(variants)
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
        ne(listing.variantCount, sales.variants),
        ne(listing.stockCount, stocks.stocks),
        differs(sql`${listing.stockDimension}::text`, stocks.dimension),
        differs(listing.totalStock, stocks.total),
        differs(listing.stockRatio, stocks.ratio),
      ),
    );
  return rows.map(({ id }) => id);
};

export const priceListListingDrift = async ({
  db: client,
}: {
  db: Pick<TestDatabase["db"], "transaction">;
}) =>
  await client.transaction((db) => priceListListingRows({ db }), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });

const priceListListingRows = async ({ db }: Reader) => {
  const variants = variantRows(
    { db },
    packTerms({ db }, await choiceDraws({ db })),
  );
  const offer = db
    .select({
      priceListId: sql<string>`${priceTable.priceListId}`.as("priceListId"),
      productId: sql<string>`${productTable.id}`.as("productId"),
      priceMin: sql<number>`min(${priceTable.amount} + ${leastSurcharge})`.as(
        "priceMin",
      ),
      priceMax: sql<number>`max(${priceTable.amount} + ${leastSurcharge})`.as(
        "priceMax",
      ),
      variants: sql<number>`count(*)`.as("variants"),
    })
    .from(productTable)
    .crossJoinLateral(variants)
    .innerJoin(priceTable, eq(priceTable.variantId, variants.id))
    .groupBy(priceTable.priceListId, productTable.id)
    .as("o");
  const listing = priceListListingTable;
  return await db
    .select({
      priceListId: sql<string>`coalesce(${listing.priceListId}, ${offer.priceListId})`,
      productId: sql<string>`coalesce(${listing.productId}, ${offer.productId})`,
    })
    .from(listing)
    .fullJoin(
      offer,
      and(
        eq(listing.priceListId, offer.priceListId),
        eq(listing.productId, offer.productId),
      ),
    )
    .where(
      or(
        isNull(listing.productId),
        isNull(offer.productId),
        ne(listing.priceMin, offer.priceMin),
        ne(listing.priceMax, offer.priceMax),
        ne(listing.variantCount, offer.variants),
      ),
    );
};

export const surchargeDrift = async ({ db }: Reader) => {
  const rows = await db
    .select({
      optionId: sql<string>`d.option`,
    })
    .from(
      sql`(
        select o.id as option
        from ${bundleSlotOptionTable} o
        join ${bundleSlotTable} s on s.id = o."slotId"
        join ${bundleOptionPriceTable} op on op."optionId" = o.id
        left join ${priceTable} p on p."variantId" = s."bundleVariantId" and p."priceListId" = op."priceListId"
        group by o.id, s.id
        having max(op.amount) > 0 and (bool_or(p."variantId" is null)
          or count(*) <> (select count(*) from ${priceTable} sold where sold."variantId" = s."bundleVariantId")
          or s."bundleVariantId" not in (${choiceIds({ db })})
          or (bool_and(o."collectionId" is null) and not exists (
            select 1 from ${bundleSlotOptionTable} other where other."slotId" = s.id and other.id <> o.id
          )))
      ) as d`,
    );
  return rows.map(({ optionId }) => optionId);
};

export const unusedPriceListDrift = async ({ db }: Reader) =>
  await db
    .select({ id: priceListTable.id })
    .from(priceListTable)
    .where(
      notExists(
        db
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.priceListId, priceListTable.id)),
      ),
    );

export const levelDrift = async ({ db }: Reader) => {
  const held = db
    .select({
      inventoryId: inventoryLevelTable.inventoryId,
      onHand: sql<number>`sum(${inventoryLevelTable.onHand})`.as("heldOnHand"),
      reserved: sql<number>`sum(${inventoryLevelTable.reserved})`.as(
        "heldReserved",
      ),
    })
    .from(inventoryLevelTable)
    .groupBy(inventoryLevelTable.inventoryId)
    .as("levels");
  const rows = await db
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .leftJoin(held, eq(held.inventoryId, inventoryTable.id))
    .where(
      or(
        ne(inventoryTable.onHand, sql`coalesce(${held.onHand}, 0)`),
        ne(inventoryTable.reserved, sql`coalesce(${held.reserved}, 0)`),
      ),
    );
  return rows.map(({ id }) => id);
};

export const usageDrift = async ({ db }: Reader) => {
  const used = db
    .select({
      inventoryId: sql<string>`u."inventoryId"`.as("usedInventoryId"),
      least: sql<number>`min(u.least)`.as("least"),
      most: sql<number>`max(u.most)`.as("most"),
      selling: sql<boolean>`bool_or(p.status = 'PUBLISHED')`.as("selling"),
    })
    .from(
      sql`(select vi."inventoryId", vi."quantityPerUnit" as least, vi."quantityPerUnit" as most, vi."productId"
        from ${variantInventoryTable} vi
        union all
        select o."inventoryId",
          case when exists (select 1 from ${bundleSlotOptionTable} other where other."slotId" = o."slotId" and other.id <> o.id)
            then 1 else s.quantity end,
          s.quantity, s."bundleProductId"
        from ${bundleSlotOptionTable} o
        join ${bundleSlotTable} s on s.id = o."slotId"
        where o."inventoryId" is not null and s."bundleVariantId" in (${choiceIds({ db })})
        union all
        select v."readyStockId", 1, 1, v."productId"
        from ${productVariantTable} v
        where v."readyStockId" is not null) as u
      join ${productTable} p on p.id = u."productId"`,
    )
    .groupBy(sql`u."inventoryId"`)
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
      locationId: fulfillmentTable.locationId,
      total: sql<number>`sum(${orderItemInventoryTable.quantity})`.as("total"),
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      fulfillmentTable,
      eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
    )
    .where(
      and(
        eq(fulfillmentTable.status, "PENDING"),
        isNotNull(orderItemInventoryTable.inventoryId),
      ),
    )
    .groupBy(orderItemInventoryTable.inventoryId, fulfillmentTable.locationId)
    .as("held");
  const rows = await db
    .select({
      id: sql<string>`coalesce(${inventoryLevelTable.inventoryId}, ${held.inventoryId})`,
    })
    .from(inventoryLevelTable)
    .fullJoin(
      held,
      and(
        eq(held.inventoryId, inventoryLevelTable.inventoryId),
        eq(held.locationId, inventoryLevelTable.locationId),
      ),
    )
    .where(
      ne(
        sql`coalesce(${inventoryLevelTable.reserved}, 0)`,
        sql`coalesce(${held.total}, 0)`,
      ),
    );
  return rows.map(({ id }) => id);
};

const PARCELS_OF = {
  PENDING: ["PENDING"],
  PAID: ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"],
  CANCELLED: ["CANCELLED"],
  REFUNDED: ["SHIPPED", "DELIVERED", "CANCELLED"],
};

export const fulfillmentDrift = async ({ db }: Reader) => {
  const allowed = sql.join(
    Object.entries(PARCELS_OF).flatMap(([order, parcels]) =>
      parcels.map((parcel) => sql`(${order}, ${parcel})`),
    ),
    sql`, `,
  );
  const rows = await db.select({ id: sql<string>`drift.id` }).from(sql`(
    select o.id from ${orderTable} o
    where not exists (select 1 from ${fulfillmentTable} f where f."orderId" = o.id)
    union all
    select f.id from ${fulfillmentTable} f join ${orderTable} o on o.id = f."orderId"
    where (o.status::text, f.status::text) not in (${allowed})
      or not exists (
        select 1 from ${orderItemInventoryTable} s
        join ${orderItemTable} i on i.id = s."orderItemId"
        where s."fulfillmentId" = f.id and i."orderId" = f."orderId"
      )
    union all
    select s.id from ${orderItemInventoryTable} s
    join ${orderItemTable} i on i.id = s."orderItemId"
    join ${fulfillmentTable} f on f.id = s."fulfillmentId"
    where f."orderId" <> i."orderId"
    union all
    select i.id from ${orderItemTable} i
    left join ${orderItemTable} pack on pack.id = i."parentId"
    where not exists (select 1 from ${orderItemInventoryTable} s where s."orderItemId" = i.id)
      and not exists (select 1 from ${orderItemTable} child where child."parentId" = i.id)
      and (pack.id is null or pack.quantity > (
        select coalesce(sum(s.quantity), 0) from ${orderItemInventoryTable} s where s."orderItemId" = pack.id
      ))
    union all
    select o.id from ${orderTable} o join ${fulfillmentTable} f on f."orderId" = o.id
    where o.delivery = 'PICKUP'
    group by o.id
    having count(*) <> 1
      or bool_or(f."locationId"::text <> o.pickup ->> 'locationId' or f."shippedAt" is not null)
    ) as drift`);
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

export const discountAmountDrift = async ({ db }: Reader) => {
  const priced = sql`${discountTable.kind} in ('AMOUNT', 'FIXED_PRICE')`;
  const rows = await db
    .selectDistinct({ id: discountTable.id })
    .from(discountTable)
    .leftJoin(
      discountAmountTable,
      eq(discountAmountTable.discountId, discountTable.id),
    )
    .where(
      or(
        and(priced, isNull(discountAmountTable.value)),
        and(not(priced), isNotNull(discountAmountTable.value)),
      ),
    );
  return rows.map(({ id }) => id);
};

export const orderDiscountDrift = async ({ db }: Reader) => {
  const given = db
    .select({
      orderId: orderDiscountTable.orderId,
      total: sql<number>`sum(${orderDiscountTable.amount})`.as("total"),
    })
    .from(orderDiscountTable)
    .groupBy(orderDiscountTable.orderId)
    .as("given");
  const rows = await db
    .select({ id: orderTable.id })
    .from(orderTable)
    .leftJoin(given, eq(given.orderId, orderTable.id))
    .leftJoin(
      discountCodeTable,
      eq(discountCodeTable.id, orderTable.discountCodeId),
    )
    .where(
      or(
        ne(orderTable.discountAmount, sql`coalesce(${given.total}, 0)`),
        and(
          isNotNull(discountCodeTable.id),
          sql`not exists (select 1 from ${orderDiscountTable} where ${orderDiscountTable.orderId} = ${orderTable.id} and ${orderDiscountTable.discountId} = ${discountCodeTable.discountId})`,
        ),
      ),
    );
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
        and(
          or(
            isNotNull(component.inventoryId),
            isNotNull(bundleSlotOptionTable.inventoryId),
          ),
          sql`${bundleSlotTable.bundleVariantId} not in (${choiceIds({ db })})`,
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

export const taxDrift = async ({ db }: Reader) => {
  const orders = await db
    .select({
      id: orderTable.id,
      shippingAmount: orderTable.shippingAmount,
      taxAmount: orderTable.taxAmount,
      taxScheme: orderTable.taxScheme,
      totalAmount: orderTable.totalAmount,
    })
    .from(orderTable);
  const items = await db
    .select({
      id: orderItemTable.id,
      orderId: orderItemTable.orderId,
      parentId: orderItemTable.parentId,
      allocatedAmount: orderItemTable.allocatedAmount,
      discountAmount: orderItemTable.discountAmount,
      taxRate: orderItemTable.taxRate,
      totalPrice: orderItemTable.totalPrice,
    })
    .from(orderItemTable);
  const byOrder = Map.groupBy(items, ({ orderId }) => orderId);
  return orders.flatMap(
    ({ id, shippingAmount, taxAmount, taxScheme, totalAmount }) => {
      const rows = byOrder.get(id) ?? [];
      const taxes = taxesOf(rows, shippingAmount);
      const contents = Map.groupBy(rows, ({ parentId }) => parentId);
      const countedOnce = rows.every((row) =>
        row.parentId === null
          ? (contents.get(row.id) ?? []).every(
              (child) => (child.taxRate === null) !== (row.taxRate === null),
            ) &&
            (row.taxRate !== null || contents.has(row.id)) &&
            (row.taxRate === 0) === (taxScheme !== "DOMESTIC")
          : row.taxRate !== 0,
      );
      const covered =
        taxScheme !== "DOMESTIC" ||
        taxes.reduce((sum, tax) => sum + tax.netAmount + tax.taxAmount, 0) ===
          totalAmount;
      return countedOnce && covered && taxTotal(taxes) === taxAmount
        ? []
        : [id];
    },
  );
};

export const orderNumberDrift = async ({ db }: Reader) => {
  const placed = db
    .select({
      storeId: orderTable.storeId,
      first: min(orderTable.number).as("first"),
      last: max(orderTable.number).as("last"),
      placed: count().as("placed"),
    })
    .from(orderTable)
    .groupBy(orderTable.storeId)
    .as("placed");
  const rows = await db
    .select({
      storeId: sql<string>`coalesce(${placed.storeId}, ${storeOrderCounterTable.storeId})`,
    })
    .from(placed)
    .fullJoin(
      storeOrderCounterTable,
      eq(storeOrderCounterTable.storeId, placed.storeId),
    )
    .where(
      or(
        differs(placed.last, storeOrderCounterTable.last),
        differs(placed.first, sql`${FIRST_ORDER_NUMBER}::int`),
        differs(placed.placed, sql`${placed.last} - ${placed.first} + 1`),
      ),
    );
  return rows.map(({ storeId }) => storeId);
};

export const accountDrift = async ({ db }: Reader) => {
  const misplaced = await db
    .select({ id: customerTable.id })
    .from(customerTable)
    .innerJoin(orderTable, eq(orderTable.customerId, customerTable.id))
    .where(
      and(
        isNotNull(customerTable.email),
        isNotNull(orderTable.guestId),
        or(
          isNull(orderTable.paidAt),
          ne(sql`lower(${orderTable.buyerEmail})`, customerTable.email),
        ),
      ),
    );
  const unproven = isNull(customerTable.emailVerifiedAt);
  const entered = await db
    .select({ id: customerTable.id })
    .from(customerTable)
    .innerJoin(
      customerSessionTable,
      eq(customerSessionTable.customerId, customerTable.id),
    )
    .where(unproven);
  const secured = await db
    .select({ id: customerTable.id })
    .from(customerTable)
    .innerJoin(
      customerLoginTable,
      eq(customerLoginTable.customerId, customerTable.id),
    )
    .where(unproven);
  const miscased = await db
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(ne(customerTable.email, sql`lower(${customerTable.email})`));
  return [...misplaced, ...entered, ...secured, ...miscased].map(
    ({ id }) => id,
  );
};

export const cartKeyDrift = async ({ db }: Reader) => {
  const { cartItemId, slotId, optionId, variantId, quantity } =
    cartItemSelectionTable;
  const entry = sql`${slotId}::text || ':' || ${optionId}::text || ':' || coalesce(${variantId}::text, '-') || ':' || ${quantity}::text`;
  const keys = db
    .select({
      cartItemId,
      key: sql<string>`encode(sha256(convert_to(string_agg(${entry}, ',' order by ${entry} collate "C"), 'UTF8')), 'hex')`.as(
        "key",
      ),
    })
    .from(cartItemSelectionTable)
    .groupBy(cartItemId)
    .as("keys");
  const rows = await db
    .select({ id: cartItemTable.id })
    .from(cartItemTable)
    .leftJoin(keys, eq(keys.cartItemId, cartItemTable.id))
    .where(ne(cartItemTable.configKey, sql`coalesce(${keys.key}, '')`));
  return rows.map(({ id }) => id);
};

const expectedShelves = async ({ db }: Reader) => {
  const left = db
    .select({
      id: inventoryLevelTable.inventoryId,
      poolId: sql<string>`${stockPoolLocationTable.stockPoolId}`.as("poolId"),
      units:
        sql<number>`sum(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved})`.as(
          "units",
        ),
    })
    .from(inventoryLevelTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.locationId, inventoryLevelTable.locationId),
    )
    .groupBy(
      inventoryLevelTable.inventoryId,
      stockPoolLocationTable.stockPoolId,
    )
    .as("left");
  const units = sql`coalesce(${left.units}, 0)`;
  const { productId, priceListId } = priceListListingTable;
  return await db
    .select({
      stockPoolId: shelfTable.stockPoolId,
      priceListId: shelfTable.priceListId,
      ready: shelfTable.ready,
      filledTo: shelfTable.filledTo,
      id: productTable.id,
      kind: productTable.kind,
      quantity: sql<
        number | null
      >`case when count(distinct ${inventoryTable.dimension}) = 1 then sum(${units}) end`.mapWith(
        Number,
      ),
      ratio: sql<
        number | null
      >`min(${units}::float8 / greatest(${inventoryTable.lowStockAt}, 1)) filter (where ${isNotNull(inventoryTable.id)})`,
    })
    .from(shelfTable)
    .innerJoin(priceListListingTable, eq(priceListId, shelfTable.priceListId))
    .innerJoin(productTable, eq(productTable.id, productId))
    .leftJoin(
      inventoryTable,
      and(
        eq(inventoryTable.productId, productTable.id),
        sql`exists (select 1 from ${variantInventoryTable} where ${variantInventoryTable.inventoryId} = ${inventoryTable.id} and ${variantInventoryTable.productId} = ${productTable.id})`,
      ),
    )
    .leftJoin(
      left,
      and(
        eq(left.id, inventoryTable.id),
        eq(left.poolId, shelfTable.stockPoolId),
      ),
    )
    .where(
      sql`exists (select 1 from ${storeTable} where ${storeTable.stockPoolId} = ${shelfTable.stockPoolId} and ${storeTable.priceListId} = ${shelfTable.priceListId})`,
    )
    .groupBy(shelfTable.stockPoolId, shelfTable.priceListId, productTable.id);
};

export const storeStockDrift = async ({ db }: Reader) => {
  const { SNAPSHOT, withTenant } = await import("@rechop/server/lib/db");
  const { countedShelves } =
    await import("@rechop/server/modules/products/helpers/shelf");
  const keyOf = (row: { priceListId: string; stockPoolId: string }) =>
    `${row.stockPoolId} ${row.priceListId}`;
  const drifted = async (organizationId: string) =>
    await withTenant(
      organizationId,
      async (tx) => {
        const listed = await expectedShelves({ db: tx });
        const states = new Map(
          (
            await countedShelves(
              tx,
              [...new Map(listed.map((row) => [keyOf(row), row])).values()],
              [...new Map(listed.map((row) => [row.id, row])).values()],
            )
          ).map((row) => [`${keyOf(row)} ${row.productId}`, row.stockState]),
        );
        const rows = new Map(
          (
            await tx
              .select({
                stockPoolId: shelfListingTable.stockPoolId,
                priceListId: shelfListingTable.priceListId,
                id: shelfListingTable.productId,
                state: shelfListingTable.stockState,
                quantity: shelfListingTable.totalStock,
                ratio: shelfListingTable.stockRatio,
              })
              .from(shelfListingTable)
          ).map(({ id, state, quantity, ratio, ...shelf }) => [
            `${keyOf(shelf)} ${id}`,
            { state, quantity, ratio },
          ]),
        );
        return listed.flatMap(({ id, quantity, ratio, ...shelf }) => {
          const key = `${keyOf(shelf)} ${id}`;
          const expected = { state: states.get(key) ?? null, quantity, ratio };
          const found = rows.get(key);
          const filled = shelf.ready || (shelf.filledTo ?? "") >= id;
          return !filled || Bun.deepEquals(found, expected)
            ? []
            : [{ key, expected, found }];
        });
      },
      SNAPSHOT,
    );
  const priced = await db
    .selectDistinct({ id: priceListListingTable.organizationId })
    .from(priceListListingTable);
  const found: Awaited<ReturnType<typeof drifted>> = [];
  for (const { id } of priced) {
    // biome-ignore lint/performance/noAwaitInLoops: one connection at a time leaves the others to the tests still running
    found.push(...(await drifted(id)));
  }
  return found;
};

const brokenPools = ({ db }: Pick<TestDatabase, "db">) =>
  db
    .select({ id: stockPoolTable.id })
    .from(stockPoolTable)
    .where(
      or(
        sql`not exists (select 1 from ${shelfTable} where ${shelfTable.stockPoolId} = ${stockPoolTable.id})`,
        sql`exists (select 1 from ${storeTable} where ${storeTable.stockPoolId} = ${stockPoolTable.id}) and not exists (select 1 from ${stockPoolLocationTable} where ${stockPoolLocationTable.stockPoolId} = ${stockPoolTable.id})`,
      ),
    );

const stockPoolDrift = async (
  reader: Pick<TestDatabase, "db">,
  tries = 50,
): Promise<{ id: string }[]> => {
  const broken = await brokenPools(reader);
  if (!(broken.length && tries)) {
    return broken;
  }
  await Bun.sleep(100);
  return await stockPoolDrift(reader, tries - 1);
};

export const allDrifts = async (reader: Pick<TestDatabase, "db">) => ({
  listing: await listingDrift(reader),
  priceListListing: await priceListListingDrift(reader),
  unusedPriceList: await unusedPriceListDrift(reader),
  surcharge: await surchargeDrift(reader),
  level: await levelDrift(reader),
  usage: await usageDrift(reader),
  reserved: await reservedDrift(reader),
  fulfillment: await fulfillmentDrift(reader),
  discountUsed: await discountUsedDrift(reader),
  discountAmount: await discountAmountDrift(reader),
  orderDiscount: await orderDiscountDrift(reader),
  bundleStock: await bundleStockDrift(reader),
  allocation: await allocationDrift(reader),
  orderNumber: await orderNumberDrift(reader),
  tax: await taxDrift(reader),
  account: await accountDrift(reader),
  cartKey: await cartKeyDrift(reader),
  storeStock: await storeStockDrift(reader),
  stockPool: await stockPoolDrift(reader),
});
