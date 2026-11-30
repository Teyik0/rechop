import type { SQLWrapper } from "drizzle-orm";
import {
  and,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  notExists,
  sql,
} from "drizzle-orm";
import { reset, seed } from "drizzle-seed";

import * as schema from "../drizzle/schema";
import {
  attributeTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  categoryTable,
  imageTable,
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../drizzle/schema";
import { db } from "../src/lib/db";
import { refreshListing, refreshUsage } from "../src/modules/products/service";

const NUM_PRODUCTS = 100_000; // variants (×5) and images (×2) are set via `with` in seedProductBatch
const BATCH_SIZE = 5000; // products per seed() call, one log line each

const ATTRIBUTE_VALUES: Record<string, string[]> = {
  size: ["small", "medium", "large", "xxl"],
  color: ["black", "white", "red", "blue", "green"],
  weight: ["50g", "100g", "250g", "500g", "1kg"],
  material: ["cotton", "polyester", "leather", "metal", "wood"],
  style: ["classic", "modern", "vintage", "minimalist"],
  origin: ["france", "italy", "japan", "usa", "spain"],
};
const ATTRIBUTE_NAMES = Object.keys(ATTRIBUTE_VALUES);
const CATEGORY_NAMES = [
  "electronics",
  "clothing",
  "food and beverages",
  "home and garden",
  "sports and outdoors",
  "books and media",
  "health and beauty",
  "toys and games",
  "automotive",
  "office supplies",
];
const PACKAGING = ["sachet", "jar", "gift box"];
const STOCK_LAYOUTS = {
  perOrigin: sql`between 0 and 49`,
  kit: sql`between 50 and 54`,
  untracked: sql`between 55 and 57`,
  bundle: sql`between 58 and 59`,
};
const analyze = (tx: Pick<typeof db, "execute">) =>
  step(
    "statistics",
    tx.execute(
      sql`analyze ${productTable}, ${productVariantTable}, ${variantInventoryTable}, ${inventoryTable}, ${attributeValueToProductVariantTable}`,
    ),
  );
const bucketOf = (productId: SQLWrapper) =>
  sql`abs(hashtext(${productId}::text)::bigint) % 100`;

const ADJECTIVES = ["rustic", "smoked", "organic", "sleek", "vintage", "wild"];
const NOUNS = ["paprika", "pepper", "saffron", "lamp", "chair", "bottle"];

const imageUrls = (size: number) =>
  Array.from(
    { length: 20 },
    (_, i) => `https://picsum.photos/seed/${i}/${size}/${size}`,
  );

async function seedCategories() {
  const categories = CATEGORY_NAMES.map((name, i) => ({
    id: Bun.randomUUIDv7(),
    name,
    imageId: Bun.randomUUIDv7(),
    image: {
      position: 0,
      keyThumb: `category-${i}-thumb`,
      keyMedium: `category-${i}-medium`,
      keyLarge: `category-${i}-large`,
      urlThumb: `https://picsum.photos/seed/category-${i}/128/128`,
      urlMedium: `https://picsum.photos/seed/category-${i}/500/500`,
      urlLarge: `https://picsum.photos/seed/category-${i}/1200/1200`,
    },
  }));
  // 2-3 attributes per category, rotating through ATTRIBUTE_NAMES
  const attributes = categories.flatMap(({ id: categoryId }, i) =>
    ATTRIBUTE_NAMES.slice(i % 4, (i % 4) + 2 + (i % 2)).map((name) => ({
      id: Bun.randomUUIDv7(),
      name,
      categoryId,
    })),
  );
  const values = attributes.flatMap(({ id: attributeId, name }) =>
    (ATTRIBUTE_VALUES[name] ?? []).map((value) => ({
      id: Bun.randomUUIDv7(),
      value,
      attributeId,
    })),
  );

  await db.transaction(async (tx) => {
    await tx
      .insert(imageTable)
      .values(
        categories.map(({ imageId, image }) => ({ id: imageId, ...image })),
      );
    await tx.insert(categoryTable).values(categories);
    await tx.insert(attributeTable).values(attributes);
    await tx.insert(attributeValueTable).values(values);
  });
  // Every attribute value combination of each category, one row per value: variants pick combos by index
  const combos = categories.flatMap(({ id: categoryId }) => {
    const all = attributes
      .filter((a) => a.categoryId === categoryId)
      .map((a) => values.filter((v) => v.attributeId === a.id).map((v) => v.id))
      .reduce<string[][]>(
        (acc, ids) => acc.flatMap((c) => ids.map((id) => [...c, id])),
        [[]],
      );
    return all.flatMap((valueIds, idx) =>
      valueIds.map((valueId) => ({
        categoryId,
        idx,
        total: all.length,
        valueId,
      })),
    );
  });
  return { categoryIds: categories.map(({ id }) => id), combos };
}

// Uniqueness is only guaranteed within one seed() call: cross-batch unique columns use uuid().
function seedProductBatch(categoryIds: string[], offset: number, size: number) {
  return seed(
    db,
    { productTable, productVariantTable, imageTable },
    { seed: offset },
  ).refine((f) => ({
    productTable: {
      count: size,
      columns: {
        id: f.uuid(),
        name: f.valuesFromArray({
          values: Array.from({ length: size }, (_, j) => {
            const i = offset + j;
            // Letters only, as nameLowerPattern requires
            const suffix = i
              .toString(16)
              .replace(/\d/gu, (digit) => "ghijklmnop".charAt(Number(digit)));
            return `${ADJECTIVES[i % ADJECTIVES.length]} ${NOUNS[Math.floor(i / ADJECTIVES.length) % NOUNS.length]} ${suffix}`;
          }),
          isUnique: true,
        }),
        slug: f.uuid(), // overwritten from name in fixInvariants()
        description: f.loremIpsum({ sentencesCount: 2 }),
        categoryId: f.valuesFromArray({ values: categoryIds }),
        version: false,
      },
      with: { productVariantTable: 5, imageTable: 2 },
    },
    productVariantTable: {
      columns: {
        id: f.uuid(),
        sku: false,
        currency: false,
        price: f.int({ minValue: 500, maxValue: 10_000 }),
      },
    },
    imageTable: {
      columns: {
        id: f.uuid(),
        altText: false,
        position: f.default({ defaultValue: 0 }), // fixed by fixInvariants
        keyThumb: f.uuid(),
        keyMedium: f.uuid(),
        keyLarge: f.uuid(),
        urlThumb: f.valuesFromArray({ values: imageUrls(128) }),
        urlMedium: f.valuesFromArray({ values: imageUrls(500) }),
        urlLarge: f.valuesFromArray({ values: imageUrls(1200) }),
      },
    },
  }));
}

async function step(label: string, query: PromiseLike<unknown>) {
  const start = performance.now();
  await query;
  console.log(
    `  ✓ ${label} in ${((performance.now() - start) / 1000).toFixed(1)}s`,
  );
}

// Invariants drizzle-seed can't express: derived slug, image positions 0..n-1 per product,
// variants on the product of their inventory, one distinct attribute value combination per
// variant within a product, and a SHARED MASS stock for the products sold by weight.
function fixInvariants(
  combos: Awaited<ReturnType<typeof seedCategories>>["combos"],
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = 0`);
    await step(
      "slugs",
      tx.update(productTable).set({
        slug: sql`regexp_replace(lower(${productTable.name}), '[^a-z0-9]+', '-', 'g')`,
      }),
    );
    const ordered = tx
      .select({
        id: imageTable.id,
        position:
          sql<number>`row_number() over (partition by ${imageTable.productId} order by ${imageTable.id}) - 1`.as(
            "position",
          ),
      })
      .from(imageTable)
      .where(isNotNull(imageTable.productId))
      .as("ordered");

    await step(
      "image positions",
      tx
        .update(imageTable)
        .set({ position: sql`${ordered.position}` })
        .from(ordered)
        .where(eq(imageTable.id, ordered.id)),
    );
    await step(
      "inventories",
      tx.insert(inventoryTable).select((qb) =>
        qb
          .select({
            id: productVariantTable.id,
            productId: productVariantTable.productId,
            name: sql<string>`'stock ' || row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id})`.as(
              "name",
            ),
            onHand:
              sql<number>`abs(hashtext(${productVariantTable.id}::text)::bigint) % 501`.as(
                "onHand",
              ),
          })
          .from(productVariantTable),
      ),
    );
    await step(
      "variant stocks",
      tx.insert(variantInventoryTable).select((qb) =>
        qb
          .select({
            variantId: productVariantTable.id,
            inventoryId: productVariantTable.id,
            productId: productVariantTable.productId,
            usage: sql<number>`1`.as("usage"),
          })
          .from(productVariantTable),
      ),
    );
    await analyze(tx);
    const combo = tx.$with("combo").as(
      tx
        .select({
          categoryId: sql<string>`column1`.as("categoryId"),
          idx: sql<number>`column2`.as("idx"),
          total: sql<number>`column3`.as("total"),
          valueId: sql<string>`column4`.as("valueId"),
        })
        .from(
          sql`(values ${sql.join(
            combos.map(
              (c) =>
                sql`(${c.categoryId}::uuid, ${c.idx}::int, ${c.total}::int, ${c.valueId}::uuid)`,
            ),
            sql`, `,
          )}) as rows`,
        ),
    );
    const totals = tx
      .selectDistinct({ categoryId: combo.categoryId, total: combo.total })
      .from(combo)
      .as("totals");
    const ranked = tx
      .select({
        id: productVariantTable.id,
        categoryId: totals.categoryId,
        idx: sql<number>`(row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id}) - 1
          + abs(hashtext(${productVariantTable.productId}::text)::bigint)) % ${totals.total}`.as(
          "idx",
        ),
      })
      .from(productVariantTable)
      .innerJoin(
        productTable,
        eq(productTable.id, productVariantTable.productId),
      )
      .innerJoin(totals, eq(totals.categoryId, productTable.categoryId))
      .as("ranked");
    await step(
      "variant attribute values",
      tx
        .with(combo)
        .insert(attributeValueToProductVariantTable)
        .select((qb) =>
          qb
            .select({ a: combo.valueId, b: ranked.id })
            .from(ranked)
            .innerJoin(
              combo,
              and(
                eq(combo.categoryId, ranked.categoryId),
                eq(combo.idx, ranked.idx),
              ),
            ),
        ),
    );
    const attributed = tx
      .select({
        variantId: variantInventoryTable.variantId,
        productId: variantInventoryTable.productId,
        inventoryId: variantInventoryTable.inventoryId,
        valueId: attributeValueTable.id,
        value: attributeValueTable.value,
        attribute: attributeTable.name,
      })
      .from(variantInventoryTable)
      .innerJoin(
        attributeValueToProductVariantTable,
        eq(
          attributeValueToProductVariantTable.b,
          variantInventoryTable.variantId,
        ),
      )
      .innerJoin(
        attributeValueTable,
        eq(attributeValueTable.id, attributeValueToProductVariantTable.a),
      )
      .innerJoin(
        attributeTable,
        eq(attributeTable.id, attributeValueTable.attributeId),
      )
      .as("attributed");
    const weighed = tx.$with("weighed").as(
      tx
        .select({
          id: attributed.variantId,
          usage: sql<number>`case when ${attributed.value} like '%kg'
            then left(${attributed.value}, -2)::bigint * 1000000
            else left(${attributed.value}, -1)::bigint * 1000 end`.as("usage"),
          shared:
            sql<string>`first_value(${attributed.inventoryId}) over (partition by ${attributed.productId} order by ${attributed.inventoryId})`.as(
              "shared",
            ),
        })
        .from(attributed)
        .where(eq(attributed.attribute, "weight")),
    );
    const massStocks = tx.$with("massStocks").as(
      tx
        .update(inventoryTable)
        .set({
          dimension: "MASS",
          onHand: sql`${inventoryTable.onHand} * 10000`,
          lowStockAt: 500_000,
        })
        .where(
          inArray(
            inventoryTable.id,
            tx.select({ id: weighed.shared }).from(weighed),
          ),
        )
        .returning({ id: inventoryTable.id }),
    );
    await step(
      "shared stocks",
      tx
        .with(weighed, massStocks)
        .update(variantInventoryTable)
        .set({
          inventoryId: sql`${weighed.shared}`,
          usage: sql`${weighed.usage}`,
        })
        .from(weighed)
        .where(eq(variantInventoryTable.variantId, weighed.id)),
    );
    const grouped = tx.$with("grouped").as(
      tx
        .select({
          id: attributed.variantId,
          value: attributed.value,
          stock:
            sql<string>`first_value(${attributed.inventoryId}) over (partition by ${attributed.productId}, ${attributed.valueId} order by ${attributed.inventoryId})`.as(
              "stock",
            ),
        })
        .from(attributed)
        .where(
          and(
            eq(attributed.attribute, "origin"),
            sql`${bucketOf(attributed.productId)} ${STOCK_LAYOUTS.perOrigin}`,
          ),
        ),
    );
    const origins = tx
      .selectDistinct({ stock: grouped.stock, value: grouped.value })
      .from(grouped)
      .as("origins");
    const named = tx.$with("named").as(
      tx
        .update(inventoryTable)
        .set({ name: sql`${origins.value}` })
        .from(origins)
        .where(eq(inventoryTable.id, origins.stock))
        .returning({ id: inventoryTable.id }),
    );
    await step(
      "stocks per origin",
      tx
        .with(grouped, named)
        .update(variantInventoryTable)
        .set({ inventoryId: sql`${grouped.stock}` })
        .from(grouped)
        .where(eq(variantInventoryTable.variantId, grouped.id)),
    );
    await step(
      "untracked variants",
      tx
        .delete(variantInventoryTable)
        .where(
          sql`${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.untracked}`,
        ),
    );
    const bundled = tx.$with("bundled").as(
      tx
        .delete(variantInventoryTable)
        .where(
          sql`${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.bundle}`,
        )
        .returning({
          variantId: variantInventoryTable.variantId,
          productId: variantInventoryTable.productId,
        }),
    );
    const partners = tx.$with("partners").as(
      tx
        .selectDistinctOn([inventoryTable.productId], {
          id: inventoryTable.id,
          dimension: inventoryTable.dimension,
          rank: sql<number>`dense_rank() over (order by ${inventoryTable.productId}) - 1`.as(
            "rank",
          ),
        })
        .from(inventoryTable)
        .where(
          and(
            sql`${bucketOf(inventoryTable.productId)} not ${STOCK_LAYOUTS.bundle}`,
            exists(
              tx
                .select({ id: variantInventoryTable.variantId })
                .from(variantInventoryTable)
                .where(
                  and(
                    eq(variantInventoryTable.inventoryId, inventoryTable.id),
                    eq(
                      variantInventoryTable.productId,
                      inventoryTable.productId,
                    ),
                  ),
                ),
            ),
          ),
        ),
    );
    const queued = tx
      .select({
        variantId: bundled.variantId,
        productId: bundled.productId,
        rank: sql<number>`row_number() over (order by ${bundled.variantId})`.as(
          "queuedRank",
        ),
      })
      .from(bundled)
      .as("queued");
    const total = tx
      .select({ count: count().as("count") })
      .from(partners)
      .as("total");
    const picks = tx.$with("picks").as(
      tx
        .select({
          variantId: queued.variantId,
          productId: queued.productId,
          rank: sql<number>`unnest(array[(${queued.rank} * 7919) % ${total.count}, (${queued.rank} * 104729) % ${total.count}])`.as(
            "pickRank",
          ),
        })
        .from(queued)
        .crossJoin(total),
    );
    await step(
      "bundles",
      tx
        .with(bundled, partners, picks)
        .insert(variantInventoryTable)
        .select((qb) =>
          qb
            .select({
              variantId: picks.variantId,
              inventoryId: partners.id,
              productId: picks.productId,
              usage:
                sql<number>`case when ${partners.dimension} = 'MASS' then 50000 else 1 end`.as(
                  "usage",
                ),
            })
            .from(picks)
            .innerJoin(partners, eq(partners.rank, picks.rank)),
        )
        .onConflictDoNothing(),
    );
    const packaging = PACKAGING.map((name) => ({
      id: Bun.randomUUIDv7(),
      name,
      onHand: 1_000_000,
      lowStockAt: 10_000,
    }));
    await step("packaging", tx.insert(inventoryTable).values(packaging));
    await step(
      "kits",
      tx.insert(variantInventoryTable).select((qb) =>
        qb
          .select({
            variantId: variantInventoryTable.variantId,
            inventoryId: sql<string>`(array[${sql.join(
              packaging.map(({ id }) => sql`${id}::uuid`),
              sql`, `,
            )}])[${bucketOf(variantInventoryTable.productId)} % ${PACKAGING.length} + 1]`.as(
              "inventoryId",
            ),
            productId: variantInventoryTable.productId,
            usage: sql<number>`1`.as("usage"),
          })
          .from(variantInventoryTable)
          .where(
            sql`${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.kit}`,
          ),
      ),
    );
    await step(
      "unused inventories",
      tx
        .delete(inventoryTable)
        .where(
          notExists(
            tx
              .select({ id: variantInventoryTable.variantId })
              .from(variantInventoryTable)
              .where(eq(variantInventoryTable.inventoryId, inventoryTable.id)),
          ),
        ),
    );
    await analyze(tx);
    await step("stock usage", refreshUsage(tx));
    await step("listing columns", refreshListing(tx));
  });
}

async function main() {
  const start = performance.now();
  const {
    accountTable,
    sessionTable,
    userTable,
    verificationTable,
    verificationTokenTable,
    twoFactorTable,
    passkeyTable,
    ...catalog
  } = schema;
  await reset(db, catalog);
  const { categoryIds, combos } = await seedCategories();
  console.log(`✓ Seeded ${CATEGORY_NAMES.length} categories with attributes`);

  for (let offset = 0; offset < NUM_PRODUCTS; offset += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, NUM_PRODUCTS - offset);
    const batchStart = performance.now();
    // biome-ignore lint/performance/noAwaitInLoops: Keep seed writes sequential to bound database load.
    await seedProductBatch(categoryIds, offset, size);
    const done = offset + size;
    const rate = done / ((performance.now() - start) / 1000);
    console.log(
      `Batch ${offset / BATCH_SIZE + 1}/${Math.ceil(NUM_PRODUCTS / BATCH_SIZE)} in ${((performance.now() - batchStart) / 1000).toFixed(1)}s | ` +
        `${done.toLocaleString()}/${NUM_PRODUCTS.toLocaleString()} | ${rate.toFixed(0)}/s | ETA ${((NUM_PRODUCTS - done) / rate).toFixed(0)}s`,
    );
  }

  console.log("Linking variants to attribute values, thumbnails, slugs...");
  await fixInvariants(combos);
  console.log(
    `✓ Seeded ${NUM_PRODUCTS.toLocaleString()} products in ${((performance.now() - start) / 1000).toFixed(1)}s`,
  );
}

main()
  .catch((e) => console.error(e))
  .finally(async () => await db.$client.close());
