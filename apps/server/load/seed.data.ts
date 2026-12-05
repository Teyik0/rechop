import { hashPassword } from "better-auth/crypto";
import { SQL } from "bun";
import type { SQLWrapper } from "drizzle-orm";
import {
  and,
  between,
  count,
  eq,
  exists,
  inArray,
  is,
  like,
  lt,
  not,
  notExists,
  sql,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { PgTable } from "drizzle-orm/pg-core";

import { relations } from "../drizzle/relations";
import * as schema from "../drizzle/schema";
import {
  accountTable,
  attributeTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  categoryTable,
  imageTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  passkeyTable,
  productTable,
  productVariantTable,
  sessionTable,
  twoFactorTable,
  userTable,
  variantInventoryTable,
  verificationTable,
  verificationTokenTable,
} from "../drizzle/schema";
import { env } from "../src/lib/env";
import {
  priceCart,
  readCart,
  readStock,
} from "../src/modules/orders/helpers/cart";
import {
  refreshListing,
  refreshPerUnit,
} from "../src/modules/products/helpers/listing";
import { slugOf } from "../src/modules/products/helpers/slug";
import { listingDrift, reservedDrift, usageDrift } from "../tests/utils/drift";

const db = drizzle({ client: new SQL(env.DATABASE_URL), relations });
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const NUM_PRODUCTS = Number(Bun.argv[2] ?? 100_000);
const NUM_CUSTOMERS = NUM_PRODUCTS;
const NUM_ORDERS = Math.ceil(NUM_PRODUCTS * 0.6);
const BUYER_EVERY = 3;
const ORDER_DAYS = 90;
const HISTORY_DAYS = 400;
const BEST_SELLERS = 5000;
const CHUNK = 1000;
const DAY = 86_400_000;
const NOW = Date.now();
const SEED_DOMAIN = "seed.spiceworld.test";
const ADMIN = { email: `admin@${SEED_DOMAIN}`, password: "spice-world-admin" };

const words = (list: string) => list.split(", ");
let randomState = 42;
let idCount = 0;
const nextId = () => {
  idCount += 1;
  return `00000000-0000-7000-8000-${idCount.toString(16).padStart(12, "0")}`;
};
const random = () => {
  randomState = (randomState * 48_271) % 2_147_483_647;
  return randomState / 2_147_483_647;
};
const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)] as T;
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const WEIGHT = "poids";
const HARVEST = "récolte";
const weights = words("50g, 100g, 250g, 500g, 1kg");
const harvests = words("2022, 2023, 2024, 2025, 2026");
const CATALOG = {
  poivres: {
    attributes: {
      [WEIGHT]: weights,
      mouture: words("grains, concassé, mignonnette, moulu, moulin"),
    },
    bases: words(
      "poivre noir, poivre blanc, poivre vert, poivre rouge, poivre long, poivre de sichuan, poivre de timut, poivre cubèbe, baies roses, poivre sauvage, poivre de selim, maniguette",
    ),
    origins: words(
      "de kampot, du kerala, de sarawak, de madagascar, de tellicherry, de penja, de lampong, du vietnam, de sumatra, du népal, du cambodge, du brésil",
    ),
    blurb: "Moulu à la commande pour garder toute sa puissance aromatique.",
  },
  épices: {
    attributes: {
      [WEIGHT]: weights,
      conditionnement: words("sachet, bocal, boîte, recharge, tube"),
    },
    bases: words(
      "cumin, curcuma, coriandre, cannelle, muscade, girofle, cardamome verte, cardamome noire, gingembre, anis étoilé, fenugrec, carvi",
    ),
    origins: words(
      "du kerala, de ceylan, de zanzibar, du maroc, de turquie, de grenade, du guatemala, de tunisie, du rajasthan, de java, des moluques, du sri lanka",
    ),
    blurb: "Sélectionnée chez de petits producteurs et torréfiée en France.",
  },
  piments: {
    attributes: {
      intensité: words("doux, moyen, fort, extra fort"),
      [HARVEST]: harvests,
    },
    bases: words(
      "paprika, paprika fumé, piment de cayenne, piment basque, piment chipotle, piment ancho, piment habanero, piment oiseau, piment jalapeño, piment urfa, piment guajillo, flocons de piment",
    ),
    origins: words(
      "du mexique, de la vera, de hongrie, de szeged, du pays basque, de cayenne, de turquie, de corée, du sichuan, de thaïlande, du pérou, du nouveau mexique",
    ),
    blurb: "Séché au soleil, chaque récolte a son caractère.",
  },
  vanilles: {
    attributes: {
      calibre: words("12 cm, 14 cm, 16 cm, 18 cm"),
      [HARVEST]: harvests,
    },
    bases: words(
      "vanille bourbon, vanille noire, vanille tahitensis, vanille givrée, vanille pompona, vanille en poudre, gousses de vanille, caviar de vanille, extrait de vanille, sucre vanillé, vanille fendue, vanille gourmet",
    ),
    origins: words(
      "de madagascar, de tahiti, des comores, de la réunion, du mexique, de papouasie, de tonga, de mayotte, de java, des antilles, du sri lanka, de nosy be",
    ),
    blurb: "Gousses charnues, affinées plusieurs mois en malle.",
  },
  herbes: {
    attributes: {
      format: words("sachet, bocal, boîte, recharge"),
      coupe: words("entière, ciselée, émiettée, en poudre, lyophilisée"),
    },
    bases: words(
      "thym, romarin, origan, basilic, sarriette, estragon, marjolaine, sauge, laurier, aneth, ciboulette, menthe",
    ),
    origins: words(
      "de provence, de grèce, de sicile, de crète, du maroc, de toscane, de corse, des alpes, du liban, de chypre, du luberon, de la drôme",
    ),
    blurb: "Cueillie à la main et séchée à basse température.",
  },
  mélanges: {
    attributes: {
      format: words("sachet, bocal, coffret, recharge"),
      mouture: words("entière, concassée, moulue, fine, extra fine"),
    },
    bases: words(
      "ras el hanout, garam masala, curry, colombo, quatre épices, cinq épices, zaatar, dukkah, baharat, berbéré, tandoori, épices à pain",
    ),
    origins: words(
      "de marrakech, de tunis, de bombay, de beyrouth, du caire, de la nouvelle orléans, des antilles, de pondichéry, de zanzibar, de harar, de madras, de damas",
    ),
    blurb: "Assemblé à la main selon une recette de famille.",
  },
  sels: {
    attributes: {
      [WEIGHT]: weights,
      grain: words("fin, moyen, gros, paillettes, cristaux"),
    },
    bases: words(
      "fleur de sel, sel gris, sel rose, sel noir, sel fumé, sel aux herbes, sel au piment, sel à la truffe, sel de mer, sel bleu, sel au citron, sel au sésame",
    ),
    origins: words(
      "de guérande, de camargue, de noirmoutier, de ré, du pakistan, de hawaï, de bretagne, de sicile, du portugal, de perse, de bali, du danemark",
    ),
    blurb: "Récolté au râteau de bois, sans additif.",
  },
  "thés et infusions": {
    attributes: {
      [WEIGHT]: weights,
      conditionnement: words("vrac, sachets, boîte métal, coffret, recharge"),
    },
    bases: words(
      "thé vert, thé noir, thé blanc, thé oolong, thé fumé, matcha, chaï, rooibos, maté, verveine, camomille, hibiscus",
    ),
    origins: words(
      "du yunnan, de darjeeling, de ceylan, du japon, de taïwan, du népal, du kenya, de shizuoka, du fujian, du cap, du paraguay, de géorgie",
    ),
    blurb: "Infusion longue en bouche, à déguster sans sucre.",
  },
};
const RANGES = words(
  "tradition, réserve, grand cru, sélection, prestige, signature, bio, nature, premium, du chef, classique, rare, extra, première récolte, cueillette sauvage, cuvée spéciale, édition limitée, terroir",
);
const HOUSES = words(
  "maison verdier, comptoir delorme, atelier marceau, maison albaret, comptoir vidal",
);
const MAX_PRODUCTS =
  Object.values(CATALOG).reduce(
    (total, { bases, origins }) => total + bases.length * origins.length,
    0,
  ) *
  RANGES.length *
  HOUSES.length;
const PACKAGING = words("sachet kraft, bocal en verre, coffret cadeau");
const FIRST_NAMES = words(
  "Camille, Léa, Louis, Hugo, Manon, Chloé, Jules, Inès, Gabriel, Emma, Lucas, Sarah, Nathan, Jade, Arthur, Zoé, Théo, Alice, Raphaël, Lina",
);
const LAST_NAMES = words(
  "Martin, Bernard, Dubois, Thomas, Robert, Richard, Petit, Durand, Leroy, Moreau, Simon, Laurent, Lefebvre, Michel, Garcia, David, Bertrand, Roux, Vincent, Fournier",
);
const STREETS = words(
  "rue de la Paix, rue des Lilas, avenue Jean Jaurès, boulevard Voltaire, rue Victor Hugo, place de la République, quai des Chartrons, rue Sainte Catherine",
);
const CITIES = words(
  "Paris 75011, Lyon 69003, Marseille 13006, Bordeaux 33000, Lille 59000, Nantes 44000, Toulouse 31000, Strasbourg 67000, Rennes 35000, Montpellier 34000",
);
const STOCK_LAYOUTS = {
  perHarvest: [0, 49],
  kit: [50, 54],
  untracked: [55, 57],
  bundle: [58, 59],
} as const;
const bucketOf = (productId: SQLWrapper) =>
  sql`abs(hashtext(${productId}::text)::bigint) % 100`;
const inLayout = (
  productId: SQLWrapper,
  [low, high]: readonly [number, number],
) => between(bucketOf(productId), low, high);
const AUTH_TABLES = new Set<unknown>([
  accountTable,
  passkeyTable,
  sessionTable,
  twoFactorTable,
  userTable,
  verificationTable,
  verificationTokenTable,
]);
const picsum = (seed: SQLWrapper, size: number) =>
  sql<string>`${"https://picsum.photos/seed/"} || ${seed} || ${`/${size}/${size}`}`;
const analyze = (tx: Pick<typeof db, "execute">) =>
  step(
    "statistics",
    tx.execute(
      sql`analyze ${productTable}, ${productVariantTable}, ${variantInventoryTable}, ${inventoryTable}, ${attributeValueToProductVariantTable}`,
    ),
  );

async function step<T>(label: string, query: PromiseLike<T>) {
  const start = performance.now();
  const result = await query;
  console.log(
    `  ✓ ${label} in ${((performance.now() - start) / 1000).toFixed(1)}s`,
  );
  return result;
}

async function insertAll<TRow>(
  rows: TRow[],
  insert: (chunk: TRow[]) => PromiseLike<unknown>,
) {
  for (let offset = 0; offset < rows.length; offset += CHUNK) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep seed writes sequential to bound database load.
    await insert(rows.slice(offset, offset + CHUNK));
  }
}

async function seedCategories(tx: Tx) {
  const categories = Object.entries(CATALOG).map(([name, entry], i) => ({
    id: nextId(),
    name,
    imageId: nextId(),
    entry,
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
  const attributes = categories.flatMap(({ id: categoryId, entry }) =>
    Object.entries(entry.attributes).map(([name, values]) => ({
      id: nextId(),
      name,
      categoryId,
      values: values.map((value) => ({ id: nextId(), value })),
    })),
  );
  await tx
    .insert(imageTable)
    .values(
      categories.map(({ imageId, image }) => ({ id: imageId, ...image })),
    );
  await tx.insert(categoryTable).values(categories);
  await tx.insert(attributeTable).values(attributes);
  await tx
    .insert(attributeValueTable)
    .values(
      attributes.flatMap(({ id: attributeId, values }) =>
        values.map((value) => ({ ...value, attributeId })),
      ),
    );
  const combos = categories.flatMap(({ id: categoryId }) => {
    const all = attributes
      .filter((attribute) => attribute.categoryId === categoryId)
      .map(({ values }) => values.map(({ id }) => id))
      .reduce<string[][]>(
        (acc, ids) => acc.flatMap((combo) => ids.map((id) => [...combo, id])),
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
  return { categories, combos };
}

function seedProducts(
  tx: Tx,
  categories: Awaited<ReturnType<typeof seedCategories>>["categories"],
) {
  const products = categories
    .flatMap(({ id: categoryId, entry: { bases, origins, blurb } }) =>
      bases.flatMap((base) =>
        origins.flatMap((origin) =>
          RANGES.flatMap((range) =>
            HOUSES.map((house) => ({
              categoryId,
              name: `${base} ${origin} ${range} ${house}`,
              description: `${base.charAt(0).toUpperCase()}${base.slice(1)} ${origin}, gamme ${range}, par ${house}. ${blurb}`,
            })),
          ),
        ),
      ),
    )
    .map((product) => ({ product, rank: Bun.hash.crc32(product.name) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, NUM_PRODUCTS)
    .map(({ product }, i) => ({
      ...product,
      id: nextId(),
      slug: slugOf(product.name),
      status: productStatus(i),
      createdAt: new Date(NOW - ((i + 1) / NUM_PRODUCTS) * HISTORY_DAYS * DAY),
    }));
  return step(
    `${products.length.toLocaleString()} products`,
    insertAll(products, (chunk) => tx.insert(productTable).values(chunk)),
  );
}

async function seedUsers(tx: Tx) {
  const customers = Array.from({ length: NUM_CUSTOMERS }, (_, i) => {
    const first = FIRST_NAMES[i % FIRST_NAMES.length] as string;
    const last = LAST_NAMES[
      Math.floor(i / FIRST_NAMES.length) % LAST_NAMES.length
    ] as string;
    const [city, postalCode] = pick(CITIES).split(" ") as [string, string];
    return {
      id: nextId(),
      name: `${first} ${last}`,
      email: `${plain(first)}.${plain(last)}.${i}@${SEED_DOMAIN}`,
      emailVerified: true,
      createdAt: new Date(NOW - ((i + 1) / NUM_CUSTOMERS) * HISTORY_DAYS * DAY),
      address: {
        name: `${first} ${last}`,
        line1: `${1 + (i % 120)} ${pick(STREETS)}`,
        city,
        postalCode,
        country: "FR",
      },
    };
  });
  const adminId = nextId();
  await tx.insert(userTable).values({
    id: adminId,
    name: "Admin Seed",
    email: ADMIN.email,
    emailVerified: true,
    role: "admin",
  });
  await tx.insert(accountTable).values({
    id: nextId(),
    userId: adminId,
    accountId: adminId,
    providerId: "credential",
    password: await hashPassword(ADMIN.password),
    createdAt: new Date(),
  });
  await step(
    `${customers.length.toLocaleString()} customers`,
    insertAll(customers, (chunk) =>
      tx.insert(userTable).values(chunk.map(({ address, ...user }) => user)),
    ),
  );
  return customers;
}

type OrderStatus = (typeof orderTable.$inferSelect)["status"];
type ShippingStatus = (typeof orderTable.$inferSelect)["shippingStatus"];
const CLOSED_AFTER: Partial<Record<OrderStatus, number>> = {
  CANCELLED: 0.03,
  REFUNDED: 1,
};

function orderStatus(ageDays: number): OrderStatus {
  if (ageDays < 2) {
    return "PAID";
  }
  const roll = random();
  if (roll < 0.08) {
    return "CANCELLED";
  }
  return roll < 0.14 ? "REFUNDED" : "FULFILLED";
}

function shippingOf(status: OrderStatus, ageDays: number): ShippingStatus {
  if (status !== "FULFILLED" || ageDays < 3) {
    return "PENDING";
  }
  return ageDays < 6 ? "SHIPPED" : "DELIVERED";
}

function lifecycle() {
  const ageDays = ORDER_DAYS * random();
  const createdAt = new Date(NOW - ageDays * DAY);
  const at = (days?: number) =>
    days === undefined ? null : new Date(createdAt.getTime() + days * DAY);
  const status = orderStatus(ageDays);
  const shippingStatus = shippingOf(status, ageDays);
  const paid = status !== "CANCELLED";
  return {
    ageDays,
    status,
    shippingStatus,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 35 * 60_000),
    paidAt: at(paid ? Math.min(0.002, ageDays) : undefined),
    fulfilledAt: at(status === "FULFILLED" ? 1 : undefined),
    shippedAt: at(shippingStatus === "PENDING" ? undefined : 1.5),
    deliveredAt: at(shippingStatus === "DELIVERED" ? 4 : undefined),
    closedAt: at(CLOSED_AFTER[status]),
  };
}

function productStatus(
  i: number,
): (typeof productTable.$inferSelect)["status"] {
  const slot = i % 20;
  if (slot < 17) {
    return "PUBLISHED";
  }
  return slot < 19 ? "DRAFT" : "ARCHIVED";
}

async function seedOrders(
  tx: Tx,
  customers: Awaited<ReturnType<typeof seedUsers>>,
) {
  const sellable = await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(
      and(
        eq(productTable.status, "PUBLISHED"),
        lt(productTable.createdAt, new Date(NOW - ORDER_DAYS * DAY)),
      ),
    )
    .orderBy(productVariantTable.id)
    .limit(BEST_SELLERS);
  const variantIds = sellable.map(({ id }) => id);
  const buyers = customers.filter((_, i) => i % BUYER_EVERY === 0);
  const cartRows = new Map(
    (await readCart(tx, variantIds)).map((row) => [row.id, row]),
  );
  const stockRows = Map.groupBy(
    (await readStock(tx, variantIds))
      .toSorted((a, b) => a.inventoryId.localeCompare(b.inventoryId))
      .map((link) => ({ ...link, left: Number.POSITIVE_INFINITY })),
    ({ variantId }) => variantId,
  );
  const orders = Array.from({ length: NUM_ORDERS }, () => {
    const items = [
      ...new Set(
        Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
          pick(variantIds),
        ),
      ),
    ].map((variantId) => ({
      variantId,
      quantity: 1 + Math.floor(random() ** 3 * 4),
    }));
    const cart = priceCart(
      items,
      items.flatMap(({ variantId }) => cartRows.get(variantId) ?? []),
      items.flatMap(({ variantId }) => stockRows.get(variantId) ?? []),
    );
    if (cart instanceof Error) {
      throw cart;
    }
    const { ageDays, ...order } = lifecycle();
    const oldEnough = Math.ceil(
      Math.floor((ageDays / HISTORY_DAYS) * NUM_CUSTOMERS) / BUYER_EVERY,
    );
    const customer = buyers[
      oldEnough + Math.floor(random() * (buyers.length - oldEnough))
    ] as (typeof customers)[number];
    const id = nextId();
    const lines = cart.lines.map((line) => ({
      ...line,
      id: nextId(),
      orderId: id,
    }));
    return {
      order: {
        ...order,
        id,
        userId: customer.id,
        stripeSessionId: `cs_seed_${id}`,
        stripePaymentIntentId: order.paidAt && `pi_seed_${id}`,
        trackingNumber: order.shippedAt && `LP${id.slice(-10).toUpperCase()}FR`,
        shippingAddress: customer.address,
        subtotalAmount: cart.subtotalAmount,
        shippingAmount: cart.shippingAmount,
        totalAmount: cart.subtotalAmount + cart.shippingAmount,
      },
      items: lines.map(({ stock, currency, ...line }) => line),
      stock: lines.flatMap(({ id: orderItemId, stock }) =>
        stock.map((link) => ({
          ...link,
          id: nextId(),
          orderItemId,
        })),
      ),
    };
  }).toSorted(
    (a, b) => a.order.createdAt.getTime() - b.order.createdAt.getTime(),
  );
  await insertAll(orders, async (chunk) => {
    await tx.insert(orderTable).values(chunk.map(({ order }) => order));
    await tx.insert(orderItemTable).values(chunk.flatMap(({ items }) => items));
    const links = chunk.flatMap(({ stock }) => stock);
    if (links.length) {
      await tx.insert(orderItemInventoryTable).values(links);
    }
  });
  return orders.length;
}

function holdOpenOrders(tx: Tx) {
  const held = tx.$with("held").as(
    tx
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
      .groupBy(orderItemInventoryTable.inventoryId),
  );
  return tx
    .with(held)
    .update(inventoryTable)
    .set({
      reserved: sql`${held.total}`,
      onHand: sql`${inventoryTable.onHand} + ${held.total}`,
    })
    .from(held)
    .where(eq(inventoryTable.id, held.inventoryId));
}

async function seedCatalog(
  tx: Tx,
  combos: Awaited<ReturnType<typeof seedCategories>>["combos"],
  customers: Awaited<ReturnType<typeof seedUsers>>,
) {
  await step(
    "variants",
    tx.insert(productVariantTable).select((qb) =>
      qb
        .select({
          id: sql<string>`md5(${productTable.id}::text || n)::uuid`.as("id"),
          productId: productTable.id,
          createdAt: productTable.createdAt,
          price:
            sql<number>`300 + abs(hashtext(${productTable.id}::text || n)::bigint) % 2700`.as(
              "price",
            ),
        })
        .from(productTable)
        .crossJoin(sql`generate_series(1, 5) as n`),
    ),
  );
  const imageSeed = sql`abs(hashtext(${productTable.id}::text || n)::bigint) % 50`;
  await step(
    "images",
    tx.insert(imageTable).select((qb) =>
      qb
        .select({
          id: sql<string>`md5(${productTable.id}::text || 'image' || n)::uuid`.as(
            "id",
          ),
          productId: productTable.id,
          position: sql<number>`n`.as("position"),
          keyThumb:
            sql<string>`md5(${productTable.id}::text || 'thumb' || n)`.as(
              "keyThumb",
            ),
          keyMedium:
            sql<string>`md5(${productTable.id}::text || 'medium' || n)`.as(
              "keyMedium",
            ),
          keyLarge:
            sql<string>`md5(${productTable.id}::text || 'large' || n)`.as(
              "keyLarge",
            ),
          urlThumb: picsum(imageSeed, 128).as("urlThumb"),
          urlMedium: picsum(imageSeed, 500).as("urlMedium"),
          urlLarge: picsum(imageSeed, 1200).as("urlLarge"),
        })
        .from(productTable)
        .crossJoin(sql`generate_series(0, 1) as n`),
    ),
  );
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
      idx: sql<number>`((row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id}) - 1) * 11 / 2
        + abs(hashtext(${productVariantTable.productId}::text)::bigint)) % ${totals.total}`.as(
        "idx",
      ),
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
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
  await step(
    "inventories",
    tx.insert(inventoryTable).select((qb) =>
      qb
        .select({
          id: productVariantTable.id,
          productId: productVariantTable.productId,
          name: sql<string>`${productTable.name} || ' · ' || string_agg(${attributeValueTable.value}, ' · ' order by ${attributeValueTable.attributeId})`.as(
            "name",
          ),
          onHand:
            sql<number>`abs(hashtext(${productVariantTable.id}::text)::bigint) % 501`.as(
              "onHand",
            ),
          lowStockAt: sql<number>`20`.as("lowStockAt"),
        })
        .from(productVariantTable)
        .innerJoin(
          productTable,
          eq(productTable.id, productVariantTable.productId),
        )
        .innerJoin(
          attributeValueToProductVariantTable,
          eq(attributeValueToProductVariantTable.b, productVariantTable.id),
        )
        .innerJoin(
          attributeValueTable,
          eq(attributeValueTable.id, attributeValueToProductVariantTable.a),
        )
        .groupBy(productVariantTable.id, productTable.id),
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
          quantityPerUnit: sql<number>`1`.as("quantityPerUnit"),
        })
        .from(productVariantTable),
    ),
  );
  await analyze(tx);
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
        quantityPerUnit: sql<number>`case when ${attributed.value} like '%kg'
          then left(${attributed.value}, -2)::bigint * 1000000
          else left(${attributed.value}, -1)::bigint * 1000 end`.as(
          "quantityPerUnit",
        ),
        shared:
          sql<string>`first_value(${attributed.inventoryId}) over (partition by ${attributed.productId} order by ${attributed.inventoryId})`.as(
            "shared",
          ),
      })
      .from(attributed)
      .where(eq(attributed.attribute, WEIGHT)),
  );
  const productName = tx
    .select({ name: productTable.name })
    .from(productTable)
    .where(eq(productTable.id, inventoryTable.productId));
  const massStocks = tx.$with("massStocks").as(
    tx
      .update(inventoryTable)
      .set({
        dimension: "MASS",
        onHand: sql`${inventoryTable.onHand} * 10000`,
        lowStockAt: 500_000,
        name: sql`${productName}`,
      })
      .where(
        inArray(
          inventoryTable.id,
          tx.select({ id: weighed.shared }).from(weighed),
        ),
      )
      .returning({ id: inventoryTable.id }),
  );
  const pricedByWeight = tx.$with("pricedByWeight").as(
    tx
      .update(productVariantTable)
      .set({
        price: sql`(300 + abs(hashtext(${productVariantTable.productId}::text)::bigint) % 900) * ${weighed.quantityPerUnit} / 100000`,
      })
      .from(weighed)
      .where(eq(productVariantTable.id, weighed.id))
      .returning({ id: productVariantTable.id }),
  );
  await step(
    "shared stocks",
    tx
      .with(weighed, massStocks, pricedByWeight)
      .update(variantInventoryTable)
      .set({
        inventoryId: sql`${weighed.shared}`,
        quantityPerUnit: sql`${weighed.quantityPerUnit}`,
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
          eq(attributed.attribute, HARVEST),
          inLayout(attributed.productId, STOCK_LAYOUTS.perHarvest),
        ),
      ),
  );
  const harvestStocks = tx
    .selectDistinct({ stock: grouped.stock, value: grouped.value })
    .from(grouped)
    .as("harvestStocks");
  const named = tx.$with("named").as(
    tx
      .update(inventoryTable)
      .set({ name: sql`${productName} || ' · ' || ${harvestStocks.value}` })
      .from(harvestStocks)
      .where(eq(inventoryTable.id, harvestStocks.stock))
      .returning({ id: inventoryTable.id }),
  );
  await step(
    "stocks per harvest",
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
        inLayout(variantInventoryTable.productId, STOCK_LAYOUTS.untracked),
      ),
  );
  const bundled = tx.$with("bundled").as(
    tx
      .delete(variantInventoryTable)
      .where(inLayout(variantInventoryTable.productId, STOCK_LAYOUTS.bundle))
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
      .orderBy(inventoryTable.productId, inventoryTable.id)
      .where(
        and(
          not(inLayout(inventoryTable.productId, STOCK_LAYOUTS.bundle)),
          exists(
            tx
              .select({ id: variantInventoryTable.variantId })
              .from(variantInventoryTable)
              .where(
                and(
                  eq(variantInventoryTable.inventoryId, inventoryTable.id),
                  eq(variantInventoryTable.productId, inventoryTable.productId),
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
        rank: sql<number>`unnest(array[(${queued.rank} * 7919) % nullif(${total.count}, 0), (${queued.rank} * 7919 + 1) % nullif(${total.count}, 0)])`.as(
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
            quantityPerUnit:
              sql<number>`case when ${partners.dimension} = 'MASS' then 50000 else 1 end`.as(
                "quantityPerUnit",
              ),
          })
          .from(picks)
          .innerJoin(partners, eq(partners.rank, picks.rank)),
      )
      .onConflictDoNothing(),
  );
  const packaging = PACKAGING.map((name) => ({
    id: nextId(),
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
          quantityPerUnit: sql<number>`1`.as("quantityPerUnit"),
        })
        .from(variantInventoryTable)
        .where(inLayout(variantInventoryTable.productId, STOCK_LAYOUTS.kit)),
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
  const placed = await step("orders", seedOrders(tx, customers));
  console.log(`  · ${placed.toLocaleString()} orders placed`);
  await step("reserved stock", holdOpenOrders(tx));
  await analyze(tx);
  await step("stock per unit", refreshPerUnit(tx));
  await step("listing columns", refreshListing(tx));
}

async function main() {
  if (
    !Number.isInteger(NUM_PRODUCTS) ||
    NUM_PRODUCTS < 1 ||
    NUM_PRODUCTS > MAX_PRODUCTS
  ) {
    throw new Error(
      `The product count must be an integer between 1 and ${MAX_PRODUCTS}, got ${Bun.argv[2]}`,
    );
  }
  const start = performance.now();
  const tables = Object.values(schema).filter((table) => is(table, PgTable));
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`truncate ${sql.join(
        tables.filter((table) => !AUTH_TABLES.has(table)),
        sql`, `,
      )} restart identity cascade`,
    );
    await tx.delete(userTable).where(like(userTable.email, `%@${SEED_DOMAIN}`));
    const { categories, combos } = await seedCategories(tx);
    console.log(`✓ ${categories.length} categories with attributes`);
    const customers = await seedUsers(tx);
    await seedProducts(tx, categories);
    console.log("Variants, stocks and orders...");
    await seedCatalog(tx, combos, customers);
    const drift = {
      listing: await step("listing drift", listingDrift({ db: tx })),
      usage: await step("usage drift", usageDrift({ db: tx })),
      reserved: await step("reserved drift", reservedDrift({ db: tx })),
    };
    if (Object.values(drift).some((ids) => ids.length)) {
      throw new Error(`Seed drift: ${JSON.stringify(drift)}`);
    }
  });
  await step(
    "vacuum",
    db.execute(sql`vacuum (analyze) ${sql.join(tables, sql`, `)}`),
  );
  console.log(
    `✓ Seeded in ${((performance.now() - start) / 1000).toFixed(1)}s. Admin: ${ADMIN.email} / ${ADMIN.password}`,
  );
}

try {
  await main();
} finally {
  await db.$client.close();
}
