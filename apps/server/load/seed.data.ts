import type { SQLWrapper } from "drizzle-orm";
import { eq, notExists, sql } from "drizzle-orm";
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
function seedProductBatch(
  categoryIds: string[],
  offset: number,
  count: number,
) {
  return seed(
    db,
    { productTable, productVariantTable, imageTable },
    { seed: offset },
  ).refine((f) => ({
    productTable: {
      count,
      columns: {
        id: f.uuid(),
        name: f.valuesFromArray({
          values: Array.from({ length: count }, (_, j) => {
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
    await step(
      "image positions",
      tx.execute(sql`
        update ${imageTable} set position = ordered.position
        from (
          select id, row_number() over (partition by ${imageTable.productId} order by id) - 1 as position
          from ${imageTable} where ${imageTable.productId} is not null
        ) as ordered
        where ${imageTable.id} = ordered.id`),
    );
    await step(
      "variant stocks",
      tx.execute(sql`
        with stocks as (
          select ${productVariantTable.id} as variant_id, ${productVariantTable.productId} as product_id,
            gen_random_uuid() as inventory_id,
            'stock ' || row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id}) as name,
            abs(hashtext(${productVariantTable.id}::text)::bigint) % 501 as quantity
          from ${productVariantTable}
        ), inventories as (
          insert into ${inventoryTable} (id, "productId", name, "onHand")
          select inventory_id, product_id, name, quantity from stocks
        )
        insert into ${variantInventoryTable} ("variantId", "inventoryId", "productId", usage)
        select variant_id, inventory_id, product_id, 1 from stocks`),
    );
    await analyze(tx);
    await step(
      "variant attribute values",
      // (variant rank + per-product offset) % category combo count (≥ 20 > 5 variants): no duplicates.
      // idx is computed before joining so the join is an equi-join on (category_id, idx).
      tx.execute(sql`
        insert into ${attributeValueToProductVariantTable}
        with c(category_id, idx, total, value_id) as (values ${sql.join(
          combos.map(
            (c) =>
              sql`(${c.categoryId}, ${c.idx}::int, ${c.total}::int, ${c.valueId})`,
          ),
          sql`, `,
        )})
        select c.value_id, v.id
        from (
          select ${productVariantTable.id} as id, t.category_id,
            (row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id}) - 1
              + abs(hashtext(${productVariantTable.productId}::text)::bigint)) % t.total as idx
          from ${productVariantTable}
          join ${productTable} on ${productTable.id} = ${productVariantTable.productId}
          join (select distinct category_id, total from c) t on t.category_id = ${productTable.categoryId}
        ) v
        join c on c.category_id = v.category_id and c.idx = v.idx
      `),
    );
    await step(
      "shared stocks",
      // Variants with a weight value draw from one MASS inventory: "250g" takes 250000 mg.
      tx.execute(sql`
        with weighed as (
          select ${variantInventoryTable.variantId} as id,
            case when ${attributeValueTable.value} like '%kg'
              then left(${attributeValueTable.value}, -2)::bigint * 1000000
              else left(${attributeValueTable.value}, -1)::bigint * 1000 end as usage,
            first_value(${variantInventoryTable.inventoryId}) over (partition by ${variantInventoryTable.productId} order by ${variantInventoryTable.inventoryId}) as shared
          from ${variantInventoryTable}
          join ${attributeValueToProductVariantTable} on ${attributeValueToProductVariantTable.b} = ${variantInventoryTable.variantId}
          join ${attributeValueTable} on ${attributeValueTable.id} = ${attributeValueToProductVariantTable.a}
          join ${attributeTable} on ${attributeTable.id} = ${attributeValueTable.attributeId}
          where ${attributeTable.name} = 'weight'
        ), stocks as (
          update ${inventoryTable} set dimension = 'MASS', "onHand" = "onHand" * 10000, "lowStockAt" = 500000
          where ${inventoryTable.id} in (select shared from weighed)
        )
        update ${variantInventoryTable} set "inventoryId" = weighed.shared, usage = weighed.usage
        from weighed where ${variantInventoryTable.variantId} = weighed.id
      `),
    );
    await step(
      "stocks per origin",
      tx.execute(sql`
        with grouped as (
          select ${variantInventoryTable.variantId} as id, ${attributeValueTable.value} as value,
            first_value(${variantInventoryTable.inventoryId}) over (partition by ${variantInventoryTable.productId}, ${attributeValueTable.id} order by ${variantInventoryTable.inventoryId}) as stock
          from ${variantInventoryTable}
          join ${attributeValueToProductVariantTable} on ${attributeValueToProductVariantTable.b} = ${variantInventoryTable.variantId}
          join ${attributeValueTable} on ${attributeValueTable.id} = ${attributeValueToProductVariantTable.a}
          join ${attributeTable} on ${attributeTable.id} = ${attributeValueTable.attributeId}
          where ${attributeTable.name} = 'origin'
            and ${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.perOrigin}
        ), named as (
          update ${inventoryTable} set name = stocks.value
          from (select distinct stock, value from grouped) as stocks
          where ${inventoryTable.id} = stocks.stock
        )
        update ${variantInventoryTable} set "inventoryId" = grouped.stock
        from grouped where ${variantInventoryTable.variantId} = grouped.id
      `),
    );
    await step(
      "untracked variants",
      tx.execute(sql`
        delete from ${variantInventoryTable}
        where ${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.untracked}`),
    );
    await step(
      "bundles",
      tx.execute(sql`
        with bundled as (
          delete from ${variantInventoryTable}
          where ${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.bundle}
          returning "variantId", "productId"
        ), partners as (
          select distinct on (${inventoryTable.productId}) ${inventoryTable.id} as id, ${inventoryTable.dimension} as dimension,
            dense_rank() over (order by ${inventoryTable.productId}) - 1 as rank
          from ${inventoryTable}
          where ${bucketOf(inventoryTable.productId)} not ${STOCK_LAYOUTS.bundle}
            and exists (
              select 1 from ${variantInventoryTable}
              where ${variantInventoryTable.inventoryId} = ${inventoryTable.id}
                and ${variantInventoryTable.productId} = ${inventoryTable.productId}
            )
        ), picks as (
          select bundled."variantId", bundled."productId",
            unnest(array[(bundled.rank * 7919) % total.count, (bundled.rank * 104729) % total.count]) as rank
          from (
            select *, row_number() over (order by "variantId") as rank from bundled
          ) as bundled
          cross join (select count(*) from partners) as total
        )
        insert into ${variantInventoryTable} ("variantId", "inventoryId", "productId", usage)
        select picks."variantId", partners.id, picks."productId",
          case when partners.dimension = 'MASS' then 50000 else 1 end
        from picks join partners on partners.rank = picks.rank
        on conflict do nothing`),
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
      tx.execute(sql`
        insert into ${variantInventoryTable} ("variantId", "inventoryId", "productId", usage)
        select ${variantInventoryTable.variantId},
          (array[${sql.join(
            packaging.map(({ id }) => sql`${id}::uuid`),
            sql`, `,
          )}])[${bucketOf(variantInventoryTable.productId)} % ${PACKAGING.length} + 1],
          ${variantInventoryTable.productId}, 1
        from ${variantInventoryTable}
        where ${bucketOf(variantInventoryTable.productId)} ${STOCK_LAYOUTS.kit}`),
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
    const count = Math.min(BATCH_SIZE, NUM_PRODUCTS - offset);
    const batchStart = performance.now();
    // biome-ignore lint/performance/noAwaitInLoops: Keep seed writes sequential to bound database load.
    await seedProductBatch(categoryIds, offset, count);
    const done = offset + count;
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
