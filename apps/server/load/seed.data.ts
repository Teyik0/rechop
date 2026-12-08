import { hashPassword } from "better-auth/crypto";
import { SQL } from "bun";
import type { SQLWrapper } from "drizzle-orm";
import {
  and,
  between,
  count,
  eq,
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
  attributeTranslationTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  bundleItemTable,
  categoryTable,
  categoryTranslationTable,
  imageTable,
  inventoryTable,
  localeTable,
  orderItemContentTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  passkeyTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  sessionTable,
  twoFactorTable,
  userTable,
  variantInventoryTable,
  verificationTable,
  verificationTokenTable,
} from "../drizzle/schema";
import { env } from "../src/lib/env";
import { LANGUAGES } from "../src/modules/locales/model";
import {
  priceCart,
  readCart,
  readContents,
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

const LOCALE = "en" as const;
const LOCALES = [LOCALE, "fr"] as const;
type Text = Record<(typeof LOCALES)[number], string>;
const texts = (en: string, fr: string) => {
  const french = words(fr);
  return words(en).map((text, i): Text => ({ en: text, fr: french[i] ?? "" }));
};
const DESCRIBE = {
  en: (lead: string, range: string, house: string) =>
    `${lead}, ${range} range, by ${house}.`,
  fr: (lead: string, range: string, house: string) =>
    `${lead}, gamme ${range}, par ${house}.`,
};
const WEIGHT = { en: "weight", fr: "poids" };
const HARVEST = { en: "harvest", fr: "récolte" };
const weights = texts(
  "50g, 100g, 250g, 500g, 1kg",
  "50g, 100g, 250g, 500g, 1kg",
);
const harvests = texts(
  "2022, 2023, 2024, 2025, 2026",
  "2022, 2023, 2024, 2025, 2026",
);
const CATALOG = [
  {
    name: { en: "peppers", fr: "poivres" },
    attributes: [
      { name: WEIGHT, values: weights },
      {
        name: { en: "grind", fr: "mouture" },
        values: texts(
          "whole, cracked, mignonette, ground, mill",
          "grains, concassé, mignonnette, moulu, moulin",
        ),
      },
    ],
    bases: texts(
      "black pepper, white pepper, green pepper, red pepper, long pepper, sichuan pepper, timut pepper, cubeb pepper, pink peppercorns, wild pepper, selim pepper, grains of paradise",
      "poivre noir, poivre blanc, poivre vert, poivre rouge, poivre long, poivre de sichuan, poivre de timut, poivre cubèbe, baies roses, poivre sauvage, poivre de selim, maniguette",
    ),
    origins: texts(
      "from kampot, from kerala, from sarawak, from madagascar, from tellicherry, from penja, from lampong, from vietnam, from sumatra, from nepal, from cambodia, from brazil",
      "de kampot, du kerala, de sarawak, de madagascar, de tellicherry, de penja, de lampong, du vietnam, de sumatra, du népal, du cambodge, du brésil",
    ),
    blurb: {
      en: "Ground to order to keep its full aromatic strength.",
      fr: "Moulu à la commande pour garder toute sa puissance aromatique.",
    },
  },
  {
    name: { en: "spices", fr: "épices" },
    attributes: [
      { name: WEIGHT, values: weights },
      {
        name: { en: "packaging", fr: "conditionnement" },
        values: texts(
          "pouch, jar, tin, refill, tube",
          "sachet, bocal, boîte, recharge, tube",
        ),
      },
    ],
    bases: texts(
      "cumin, turmeric, coriander, cinnamon, nutmeg, cloves, green cardamom, black cardamom, ginger, star anise, fenugreek, caraway",
      "cumin, curcuma, coriandre, cannelle, muscade, girofle, cardamome verte, cardamome noire, gingembre, anis étoilé, fenugrec, carvi",
    ),
    origins: texts(
      "from kerala, from ceylon, from zanzibar, from morocco, from turkey, from grenada, from guatemala, from tunisia, from rajasthan, from java, from the moluccas, from sri lanka",
      "du kerala, de ceylan, de zanzibar, du maroc, de turquie, de grenade, du guatemala, de tunisie, du rajasthan, de java, des moluques, du sri lanka",
    ),
    blurb: {
      en: "Sourced from small growers and roasted in France.",
      fr: "Sélectionnée chez de petits producteurs et torréfiée en France.",
    },
  },
  {
    name: { en: "chillies", fr: "piments" },
    attributes: [
      {
        name: { en: "heat", fr: "intensité" },
        values: texts(
          "mild, medium, hot, extra hot",
          "doux, moyen, fort, extra fort",
        ),
      },
      { name: HARVEST, values: harvests },
    ],
    bases: texts(
      "paprika, smoked paprika, cayenne pepper, basque chilli, chipotle chilli, ancho chilli, habanero chilli, thai chilli, jalapeño chilli, urfa chilli, guajillo chilli, chilli flakes",
      "paprika, paprika fumé, piment de cayenne, piment basque, piment chipotle, piment ancho, piment habanero, piment oiseau, piment jalapeño, piment urfa, piment guajillo, flocons de piment",
    ),
    origins: texts(
      "from mexico, from la vera, from hungary, from szeged, from the basque country, from cayenne, from turkey, from korea, from sichuan, from thailand, from peru, from new mexico",
      "du mexique, de la vera, de hongrie, de szeged, du pays basque, de cayenne, de turquie, de corée, du sichuan, de thaïlande, du pérou, du nouveau mexique",
    ),
    blurb: {
      en: "Sun-dried, every harvest has its own character.",
      fr: "Séché au soleil, chaque récolte a son caractère.",
    },
  },
  {
    name: { en: "vanilla", fr: "vanilles" },
    attributes: [
      {
        name: { en: "length", fr: "calibre" },
        values: texts(
          "12 cm, 14 cm, 16 cm, 18 cm",
          "12 cm, 14 cm, 16 cm, 18 cm",
        ),
      },
      { name: HARVEST, values: harvests },
    ],
    bases: texts(
      "bourbon vanilla, black vanilla, tahitensis vanilla, frosted vanilla, pompona vanilla, vanilla powder, vanilla pods, vanilla caviar, vanilla extract, vanilla sugar, split vanilla, gourmet vanilla",
      "vanille bourbon, vanille noire, vanille tahitensis, vanille givrée, vanille pompona, vanille en poudre, gousses de vanille, caviar de vanille, extrait de vanille, sucre vanillé, vanille fendue, vanille gourmet",
    ),
    origins: texts(
      "from madagascar, from tahiti, from the comoros, from réunion, from mexico, from papua, from tonga, from mayotte, from java, from the antilles, from sri lanka, from nosy be",
      "de madagascar, de tahiti, des comores, de la réunion, du mexique, de papouasie, de tonga, de mayotte, de java, des antilles, du sri lanka, de nosy be",
    ),
    blurb: {
      en: "Plump pods, aged for several months in trunks.",
      fr: "Gousses charnues, affinées plusieurs mois en malle.",
    },
  },
  {
    name: { en: "herbs", fr: "herbes" },
    attributes: [
      {
        name: { en: "format", fr: "format" },
        values: texts(
          "pouch, jar, tin, refill",
          "sachet, bocal, boîte, recharge",
        ),
      },
      {
        name: { en: "cut", fr: "coupe" },
        values: texts(
          "whole, chopped, crumbled, powdered, freeze-dried",
          "entière, ciselée, émiettée, en poudre, lyophilisée",
        ),
      },
    ],
    bases: texts(
      "thyme, rosemary, oregano, basil, savory, tarragon, marjoram, sage, bay leaf, dill, chives, mint",
      "thym, romarin, origan, basilic, sarriette, estragon, marjolaine, sauge, laurier, aneth, ciboulette, menthe",
    ),
    origins: texts(
      "from provence, from greece, from sicily, from crete, from morocco, from tuscany, from corsica, from the alps, from lebanon, from cyprus, from the luberon, from the drôme",
      "de provence, de grèce, de sicile, de crète, du maroc, de toscane, de corse, des alpes, du liban, de chypre, du luberon, de la drôme",
    ),
    blurb: {
      en: "Hand-picked and dried at low temperature.",
      fr: "Cueillie à la main et séchée à basse température.",
    },
  },
  {
    name: { en: "blends", fr: "mélanges" },
    attributes: [
      {
        name: { en: "format", fr: "format" },
        values: texts(
          "pouch, jar, gift box, refill",
          "sachet, bocal, coffret, recharge",
        ),
      },
      {
        name: { en: "grind", fr: "mouture" },
        values: texts(
          "whole, cracked, ground, fine, extra fine",
          "entière, concassée, moulue, fine, extra fine",
        ),
      },
    ],
    bases: texts(
      "ras el hanout, garam masala, curry, colombo, four spice, five spice, zaatar, dukkah, baharat, berbere, tandoori, gingerbread spice",
      "ras el hanout, garam masala, curry, colombo, quatre épices, cinq épices, zaatar, dukkah, baharat, berbéré, tandoori, épices à pain",
    ),
    origins: texts(
      "from marrakech, from tunis, from bombay, from beirut, from cairo, from new orleans, from the antilles, from pondicherry, from zanzibar, from harar, from madras, from damascus",
      "de marrakech, de tunis, de bombay, de beyrouth, du caire, de la nouvelle orléans, des antilles, de pondichéry, de zanzibar, de harar, de madras, de damas",
    ),
    blurb: {
      en: "Blended by hand from a family recipe.",
      fr: "Assemblé à la main selon une recette de famille.",
    },
  },
  {
    name: { en: "salts", fr: "sels" },
    attributes: [
      { name: WEIGHT, values: weights },
      {
        name: { en: "grain", fr: "grain" },
        values: texts(
          "fine, medium, coarse, flakes, crystals",
          "fin, moyen, gros, paillettes, cristaux",
        ),
      },
    ],
    bases: texts(
      "fleur de sel, grey salt, pink salt, black salt, smoked salt, herb salt, chilli salt, truffle salt, sea salt, blue salt, lemon salt, sesame salt",
      "fleur de sel, sel gris, sel rose, sel noir, sel fumé, sel aux herbes, sel au piment, sel à la truffe, sel de mer, sel bleu, sel au citron, sel au sésame",
    ),
    origins: texts(
      "from guérande, from camargue, from noirmoutier, from île de ré, from pakistan, from hawaii, from brittany, from sicily, from portugal, from persia, from bali, from denmark",
      "de guérande, de camargue, de noirmoutier, de ré, du pakistan, de hawaï, de bretagne, de sicile, du portugal, de perse, de bali, du danemark",
    ),
    blurb: {
      en: "Raked by hand with wooden tools, no additives.",
      fr: "Récolté au râteau de bois, sans additif.",
    },
  },
  {
    name: { en: "teas and infusions", fr: "thés et infusions" },
    attributes: [
      { name: WEIGHT, values: weights },
      {
        name: { en: "packaging", fr: "conditionnement" },
        values: texts(
          "loose, tea bags, metal tin, gift box, refill",
          "vrac, sachets, boîte métal, coffret, recharge",
        ),
      },
    ],
    bases: texts(
      "green tea, black tea, white tea, oolong tea, smoked tea, matcha, chai, rooibos, mate, verbena, chamomile, hibiscus",
      "thé vert, thé noir, thé blanc, thé oolong, thé fumé, matcha, chaï, rooibos, maté, verveine, camomille, hibiscus",
    ),
    origins: texts(
      "from yunnan, from darjeeling, from ceylon, from japan, from taiwan, from nepal, from kenya, from shizuoka, from fujian, from the cape, from paraguay, from georgia",
      "du yunnan, de darjeeling, de ceylan, du japon, de taïwan, du népal, du kenya, de shizuoka, du fujian, du cap, du paraguay, de géorgie",
    ),
    blurb: {
      en: "Long finish, best enjoyed without sugar.",
      fr: "Infusion longue en bouche, à déguster sans sucre.",
    },
  },
];
const RANGES = texts(
  "tradition, reserve, grand cru, selection, prestige, signature, organic, natural, premium, chef edition, classic, rare, extra, first harvest, wild harvest, special cuvée, limited edition, terroir",
  "tradition, réserve, grand cru, sélection, prestige, signature, bio, nature, premium, du chef, classique, rare, extra, première récolte, cueillette sauvage, cuvée spéciale, édition limitée, terroir",
);
const HOUSES = words(
  "maison verdier, comptoir delorme, atelier marceau, maison albaret, comptoir vidal",
);
const MAX_PRODUCTS =
  CATALOG.reduce(
    (total, { bases, origins }) => total + bases.length * origins.length,
    0,
  ) *
  RANGES.length *
  HOUSES.length;
const PACKAGING = words("kraft pouch, glass jar, gift box");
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
      sql`analyze ${productTable}, ${productTranslationTable}, ${productVariantTable}, ${variantInventoryTable}, ${bundleItemTable}, ${inventoryTable}, ${attributeValueToProductVariantTable}, ${attributeValueTranslationTable}`,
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
  const categories = CATALOG.map((entry, i) => ({
    id: nextId(),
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
    entry.attributes.map(({ name, values }) => ({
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
  await tx.insert(categoryTranslationTable).values(
    LOCALES.flatMap((locale) =>
      categories.map(({ id, entry }) => ({
        categoryId: id,
        locale,
        name: entry.name[locale],
      })),
    ),
  );
  await tx.insert(attributeTable).values(attributes);
  await tx.insert(attributeTranslationTable).values(
    LOCALES.flatMap((locale) =>
      attributes.map(({ id, categoryId, name }) => ({
        attributeId: id,
        categoryId,
        locale,
        name: name[locale],
      })),
    ),
  );
  const options = attributes.flatMap(({ id: attributeId, values }) =>
    values.map((option) => ({ ...option, attributeId })),
  );
  await tx.insert(attributeValueTable).values(options);
  await tx.insert(attributeValueTranslationTable).values(
    LOCALES.flatMap((locale) =>
      options.map(({ id, attributeId, value }) => ({
        attributeValueId: id,
        attributeId,
        locale,
        value: value[locale],
      })),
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
              translations: LOCALES.map((locale) => {
                const name = `${base[locale]} ${origin[locale]} ${range[locale]} ${house}`;
                const lead = `${base[locale].charAt(0).toUpperCase()}${base[locale].slice(1)} ${origin[locale]}`;
                return {
                  locale,
                  searchConfig: LANGUAGES[locale],
                  name,
                  slug: slugOf(name),
                  description: `${DESCRIBE[locale](lead, range[locale], house)} ${blurb[locale]}`,
                };
              }),
            })),
          ),
        ),
      ),
    )
    .map((product) => ({
      product,
      rank: Bun.hash.crc32(product.translations[0]?.name ?? ""),
    }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, NUM_PRODUCTS)
    .map(({ product }, i) => ({
      ...product,
      id: nextId(),
      status: productStatus(i),
      createdAt: new Date(NOW - ((i + 1) / NUM_PRODUCTS) * HISTORY_DAYS * DAY),
    }));
  return step(
    `${products.length.toLocaleString()} products`,
    insertAll(products, async (chunk) => {
      await tx.insert(productTable).values(chunk);
      await tx
        .insert(productTranslationTable)
        .values(
          chunk.flatMap(({ id, translations }) =>
            translations.map((text) => ({ productId: id, ...text })),
          ),
        );
    }),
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
    (await readCart(tx, variantIds, LOCALE)).map((row) => [row.id, row]),
  );
  const stockRows = Map.groupBy(
    (await readStock(tx, variantIds))
      .toSorted((a, b) => a.inventoryId.localeCompare(b.inventoryId))
      .map((link) => ({ ...link, left: Number.POSITIVE_INFINITY })),
    ({ variantId }) => variantId,
  );
  const contentRows = Map.groupBy(
    await readContents(tx, variantIds, LOCALE),
    ({ bundleId }) => bundleId,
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
      items.flatMap(({ variantId }) => contentRows.get(variantId) ?? []),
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
        locale: LOCALE,
        stripeSessionId: `cs_seed_${id}`,
        stripePaymentIntentId: order.paidAt && `pi_seed_${id}`,
        trackingNumber: order.shippedAt && `LP${id.slice(-10).toUpperCase()}FR`,
        shippingAddress: customer.address,
        subtotalAmount: cart.subtotalAmount,
        shippingAmount: cart.shippingAmount,
        totalAmount: cart.subtotalAmount + cart.shippingAmount,
      },
      items: lines.map(({ stock, currency, contents, ...line }) => line),
      contents: lines.flatMap(({ id: orderItemId, contents }) =>
        contents.map((content) => ({
          ...content,
          id: nextId(),
          orderItemId,
        })),
      ),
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
    const held = chunk.flatMap(({ contents }) => contents);
    if (held.length) {
      await tx.insert(orderItemContentTable).values(held);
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
          name: sql<string>`${productTranslationTable.name} || ' · ' || string_agg(${attributeValueTranslationTable.value}, ' · ' order by ${attributeValueTranslationTable.attributeId})`.as(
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
          productTranslationTable,
          and(
            eq(
              productTranslationTable.productId,
              productVariantTable.productId,
            ),
            eq(productTranslationTable.locale, LOCALE),
          ),
        )
        .innerJoin(
          attributeValueToProductVariantTable,
          eq(attributeValueToProductVariantTable.b, productVariantTable.id),
        )
        .innerJoin(
          attributeValueTranslationTable,
          and(
            eq(
              attributeValueTranslationTable.attributeValueId,
              attributeValueToProductVariantTable.a,
            ),
            eq(attributeValueTranslationTable.locale, LOCALE),
          ),
        )
        .groupBy(productVariantTable.id, productTranslationTable.name),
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
      valueId: attributeValueTranslationTable.attributeValueId,
      value: attributeValueTranslationTable.value,
      attribute: attributeTranslationTable.name,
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
      attributeValueTranslationTable,
      and(
        eq(
          attributeValueTranslationTable.attributeValueId,
          attributeValueToProductVariantTable.a,
        ),
        eq(attributeValueTranslationTable.locale, LOCALE),
      ),
    )
    .innerJoin(
      attributeTranslationTable,
      and(
        eq(
          attributeTranslationTable.attributeId,
          attributeValueTranslationTable.attributeId,
        ),
        eq(attributeTranslationTable.locale, LOCALE),
      ),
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
      .where(eq(attributed.attribute, WEIGHT[LOCALE])),
  );
  const productName = tx
    .select({ name: productTranslationTable.name })
    .from(productTranslationTable)
    .where(
      and(
        eq(productTranslationTable.productId, inventoryTable.productId),
        eq(productTranslationTable.locale, LOCALE),
      ),
    );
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
          eq(attributed.attribute, HARVEST[LOCALE]),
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
      .selectDistinctOn([productVariantTable.productId], {
        id: productVariantTable.id,
        productId: productVariantTable.productId,
        rank: sql<number>`dense_rank() over (order by ${productVariantTable.productId}) - 1`.as(
          "rank",
        ),
      })
      .from(productVariantTable)
      .orderBy(productVariantTable.productId, productVariantTable.id)
      .where(
        not(inLayout(productVariantTable.productId, STOCK_LAYOUTS.bundle)),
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
    "bundle products",
    tx
      .update(productTable)
      .set({ kind: "BUNDLE" })
      .where(inLayout(productTable.id, STOCK_LAYOUTS.bundle)),
  );
  await step(
    "bundles",
    tx
      .with(bundled, partners, picks)
      .insert(bundleItemTable)
      .select((qb) =>
        qb
          .select({
            variantId: picks.variantId,
            productId: picks.productId,
            kind: sql<"BUNDLE">`'BUNDLE'::"ProductKind"`.as("kind"),
            itemId: partners.id,
            itemProductId: partners.productId,
            itemKind: sql<"STANDARD">`'STANDARD'::"ProductKind"`.as("itemKind"),
            quantity: sql<number>`1`.as("quantity"),
            position:
              sql<number>`(row_number() over (partition by ${picks.variantId} order by ${picks.rank}) - 1)::smallint`.as(
                "position",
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
    await tx.insert(localeTable).values(
      LOCALES.map((code) => ({
        code,
        searchConfig: LANGUAGES[code],
        enabled: true,
        isDefault: code === LOCALE,
      })),
    );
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
