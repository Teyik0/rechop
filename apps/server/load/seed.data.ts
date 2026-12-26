import { hashPassword } from "better-auth/crypto";
import { SQL } from "bun";
import type { SQLWrapper } from "drizzle-orm";
import {
  and,
  between,
  count,
  eq,
  exists,
  gt,
  inArray,
  is,
  isNull,
  like,
  lt,
  ne,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { alias, PgTable } from "drizzle-orm/pg-core";

import { relations } from "../drizzle/relations";
import * as schema from "../drizzle/schema";
import {
  accountTable,
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  bundleVariantTranslationTable,
  cartTable,
  categoryTable,
  categoryTranslationTable,
  collectionProductTable,
  collectionTable,
  collectionTranslationTable,
  customerTable,
  discountAmountTable,
  discountTable,
  discountTranslationTable,
  fulfillmentTable,
  imageCaptionTable,
  imageTable,
  inventoryLevelTable,
  inventoryTable,
  invitationTable,
  legalTextTable,
  localeTable,
  locationExceptionTable,
  locationTable,
  memberTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  organizationTable,
  passkeyTable,
  paymentAccountTable,
  priceListTable,
  priceTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  sellerTable,
  sessionTable,
  shelfTable,
  shippingRateTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeLocaleTable,
  storeOrderCounterTable,
  storeTable,
  subscriptionTable,
  twoFactorTable,
  userTable,
  variantImageTable,
  variantInventoryTable,
  verificationTable,
  verificationTokenTable,
  withdrawalItemTable,
  withdrawalTable,
} from "../drizzle/schema";
import { setTenant } from "../src/lib/db/tenant";
import { env } from "../src/lib/env";
import type { Selection } from "../src/modules/carts/helpers/choices";
import type { CartLineWrite } from "../src/modules/carts/helpers/selections";
import { writeCartSelections } from "../src/modules/carts/helpers/selections";
import { LANGUAGES } from "../src/modules/locales/model";
import { pickupTimes } from "../src/modules/locations/helpers/pickup-times";
import { addDays, localNow } from "../src/modules/locations/opening-hours";
import { FIRST_ORDER_NUMBER } from "../src/modules/orders/constants";
import type { Plans } from "../src/modules/orders/helpers/bundles";
import {
  orderRows,
  planVariants,
  readPlans,
} from "../src/modules/orders/helpers/bundles";
import type { ReadLines } from "../src/modules/orders/helpers/cart";
import {
  checkLines,
  priceCart,
  readCart,
  readLines,
  readStock,
} from "../src/modules/orders/helpers/cart";
import { applicationFeeOf } from "../src/modules/orders/helpers/payee";
import { splitParcels } from "../src/modules/orders/helpers/split";
import type { deliveryAddress } from "../src/modules/orders/model";
import { addPaymentAccount } from "../src/modules/payments/helpers/account";
import {
  openStripeAccount,
  stateOf,
} from "../src/modules/payments/helpers/stripe";
import { InsufficientStock } from "../src/modules/products/errors";
import { refreshBundleStock } from "../src/modules/products/helpers/bundle-stock";
import {
  refreshListing,
  refreshPerUnit,
} from "../src/modules/products/helpers/listing";
import { slugOf } from "../src/modules/products/helpers/slug";
import { addDomains } from "../src/modules/stores/helpers/writes";
import {
  allocationDrift,
  bundleStockDrift,
  cartKeyDrift,
  fulfillmentDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  surchargeDrift,
  taxDrift,
  usageDrift,
} from "../tests/utils/drift";
import { dropMerchants, seedMerchants } from "./merchants";

const db = drizzle({ client: new SQL(env.DATABASE_URL), relations });
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const NUM_PRODUCTS = Number(Bun.argv[2] ?? 100_000);
const OFFLINE = Bun.argv.includes("--offline");
const NUM_PACKS = Math.floor(NUM_PRODUCTS * 0.03);
const NUM_SINGLES = NUM_PRODUCTS - NUM_PACKS;
const HOT_PACKS = Math.ceil(NUM_PACKS / 6);
const SLEEVED_VARIANTS = Math.ceil(NUM_PACKS / 3);
const UNPRICED_SHARE = 0.01;
const PACKAGING_SHARE = 0.2;
const PACK_LINE_SHARE = 0.05;
const PARTLY_REFUNDED_EVERY = 40;
const DISPUTED_EVERY = 150;
const CHOICE_SHARE = 0.3;
const PICK_SHARE = 0.5;
const COLLECTION_SIZE = 40;
const NUM_COLLECTIONS = Math.ceil(NUM_PRODUCTS / 2000);
const CART_EVERY = 50;
const CART_CHOICE_SHARE = 0.5;
const NUM_CUSTOMERS = NUM_PRODUCTS;
const NUM_ORDERS = Math.ceil(NUM_PRODUCTS * 0.6);
const BUYER_EVERY = 3;
const GUEST_EVERY = 4;
const WITHDRAWAL_PAGE = "http://localhost:4172/fr/withdrawal";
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
const STOREFRONT_HOST = "localhost:4172";
const PRICING = {
  priceListId: "00000000-0000-7000-8000-ffffffffffff",
  currency: "EUR",
} as const;
const SHIPPING = { country: "FR", amount: 500, maxDays: 5 } as const;
const RELAY_AMOUNT = 390;
const FREE_SHIPPING_FROM = 5000;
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
const SLEEVE = "pack sleeve";
const PACK_THEMES = texts(
  "discovery box, tasting set, gift box, starter kit, cooking set, world tour",
  "coffret découverte, set dégustation, coffret cadeau, kit découverte, set cuisine, tour du monde",
);
const PACK_SIZES = texts(
  "classic, large, gift edition",
  "classique, grand format, édition cadeau",
);
const COLLECTION_THEMES = texts(
  "smoky picks, fiery picks, sweet picks, floral picks, earthy picks, citrus picks",
  "sélection fumée, sélection ardente, sélection douce, sélection florale, sélection terreuse, sélection agrumes",
);
const PACK_BASES = CATALOG.flatMap(({ bases }) => bases);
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
const GALLERY = texts(
  "A tower on a street corner, A bridge in the fog, A rocky island on a calm sea, A gorge in the mist, Tents in the snow below the mountains, Yellow trams climbing a street",
  "Une tour à l’angle de deux rues, Un pont dans le brouillard, Un îlot rocheux sur une mer calme, Une gorge dans la brume, Des tentes dans la neige au pied des montagnes, Des tramways jaunes dans une rue en pente",
);
const KEPT_TABLES = new Set<unknown>([
  accountTable,
  invitationTable,
  legalTextTable,
  memberTable,
  organizationTable,
  passkeyTable,
  paymentAccountTable,
  sellerTable,
  sessionTable,
  subscriptionTable,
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
      sql`analyze ${productTable}, ${productTranslationTable}, ${productVariantTable}, ${variantInventoryTable}, ${inventoryTable}, ${attributeValueToProductVariantTable}, ${attributeValueTranslationTable}, ${bundleSlotTable}, ${bundleSlotOptionTable}, ${bundleVariantTranslationTable}`,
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
    position: i,
    defaultTaxRate: 550 as const,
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
    .slice(0, NUM_SINGLES)
    .map(({ product }, i) => ({
      ...product,
      id: nextId(),
      status: productStatus(i),
      taxRate: 550 as const,
      createdAt: new Date(NOW - ((i + 1) / NUM_SINGLES) * HISTORY_DAYS * DAY),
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

async function seedOrganization(tx: Tx) {
  await tx
    .insert(organizationTable)
    .values({
      id: nextId(),
      name: "Spice World",
      slug: "spice-world",
      createdAt: new Date(),
    })
    .onConflictDoNothing({ target: organizationTable.slug });
  const [organization] = await tx
    .select({ id: organizationTable.id })
    .from(organizationTable)
    .where(eq(organizationTable.slug, "spice-world"));
  if (!organization) {
    throw new Error("The Spice World organization is missing.");
  }
  await setTenant(tx, organization.id);
  return organization.id;
}

async function seedPlan(tx: Tx) {
  const paid = {
    plan: "MAX",
    status: "ACTIVE",
    periodEnd: new Date(NOW + 30 * DAY),
  } as const;
  await tx
    .insert(subscriptionTable)
    .values({
      ...paid,
      stripeCustomerId: "cus_seed_spice_world",
      stripeSubscriptionId: "sub_seed_spice_world",
    })
    .onConflictDoUpdate({
      target: subscriptionTable.organizationId,
      set: {
        ...paid,
        stripeSubscriptionId: sql`coalesce(${subscriptionTable.stripeSubscriptionId}, excluded."stripeSubscriptionId")`,
      },
      setWhere: eq(subscriptionTable.status, "INACTIVE"),
    });
}

async function seedPaymentAccount(tx: Tx, organizationId: string) {
  const kept = await tx.query.paymentAccount.findFirst({
    columns: { id: true },
    where: { organizationId, replacedAt: { isNull: true } },
  });
  if (kept) {
    return;
  }
  if (OFFLINE) {
    await addPaymentAccount(tx, `acct_seed_${organizationId}`, {
      status: "ACTIVE",
      dueBy: null,
    });
    return;
  }
  const account = await openStripeAccount({ organizationId, country: "FR" });
  await addPaymentAccount(tx, account.id, stateOf(account));
}

const readPaymentAccountId = async (tx: Tx) => {
  const [account] = await tx
    .select({ id: paymentAccountTable.id })
    .from(paymentAccountTable)
    .where(
      and(
        eq(
          paymentAccountTable.organizationId,
          sql`current_setting('app.organization_id')`,
        ),
        isNull(paymentAccountTable.replacedAt),
      ),
    );
  if (!account) {
    throw new Error("The Spice World payment account is missing.");
  }
  return account.id;
};

const STOCK = { poolId: "", locationId: "" };

const SPLIT_DAY = [
  { opens: "10:00", closes: "13:00" },
  { opens: "14:30", closes: "19:00" },
];
const SHOP_ADDRESS = {
  line1: "12 rue des Martyrs",
  postalCode: "75009",
  city: "Paris",
  country: "FR" as const,
};
const SHOP_HOURS = {
  timeZone: "Europe/Paris",
  week: {
    mon: [],
    tue: SPLIT_DAY,
    wed: SPLIT_DAY,
    thu: SPLIT_DAY,
    fri: SPLIT_DAY,
    sat: [{ opens: "10:00", closes: "19:00" }],
    sun: [],
  },
};

const PICKUP = { readyMinutes: 120, instructions: null };
const PICKUP_EVERY = 6;
const RELAY_SLOT = 1;

const RELAY_POINTS = [
  {
    network: "MONDIAL_RELAY" as const,
    code: "SEED1",
    name: "ÉPICERIE DES CÉLESTINS",
    address: {
      line1: "8 rue de l’Exemple",
      postalCode: "69002",
      city: "LYON",
      country: "FR",
    },
    position: { latitude: 45.7597, longitude: 4.8321 },
  },
  {
    network: "CHRONOPOST" as const,
    code: "SEED2",
    name: "TABAC DE LA PLACE",
    address: {
      line1: "3 place de l’Exemple",
      postalCode: "33000",
      city: "BORDEAUX",
      country: "FR",
    },
    position: { latitude: 44.8412, longitude: -0.5739 },
  },
];

const methodOf = (n: number) => {
  const slot = n % PICKUP_EVERY;
  if (slot === 0) {
    return "PICKUP" as const;
  }
  return slot === RELAY_SLOT ? ("RELAY" as const) : ("HOME" as const);
};

function deliveryOf(n: number, address: deliveryAddress | null, times: Date[]) {
  const delivery = methodOf(n);
  switch (delivery) {
    case "PICKUP":
      return {
        delivery,
        pickup: {
          locationId: STOCK.locationId,
          name: "Principal",
          address: SHOP_ADDRESS,
          ...PICKUP,
          timeZone: SHOP_HOURS.timeZone,
        },
        pickupAt: times[n % times.length],
      };
    case "RELAY": {
      const [firstName = "", ...rest] = address?.name.split(" ") ?? [];
      const recipient = address && {
        firstName,
        lastName: rest.join(" "),
        phone: "+33639980000",
      };
      return { delivery, relay: { ...pick(RELAY_POINTS), recipient } };
    }
    default:
      return { delivery, shippingAddress: address };
  }
}

async function seedOpeningHours(tx: Tx, locationId: string) {
  await tx
    .update(locationTable)
    .set({
      address: SHOP_ADDRESS,
      hours: SHOP_HOURS,
      pickup: PICKUP,
    })
    .where(eq(locationTable.id, locationId));
  const today = localNow(SHOP_HOURS.timeZone, new Date()).date;
  await tx
    .delete(locationExceptionTable)
    .where(eq(locationExceptionTable.locationId, locationId));
  await tx.insert(locationExceptionTable).values([
    {
      id: nextId(),
      locationId,
      startsOn: addDays(today, 10),
      endsOn: addDays(today, 10),
      label: "Inventaire",
      ranges: [{ opens: "10:00", closes: "16:00" }],
    },
    {
      id: nextId(),
      locationId,
      startsOn: addDays(today, 11),
      endsOn: addDays(today, 24),
      label: "Congés",
      ranges: [],
    },
  ]);
}

async function seedStore(tx: Tx) {
  const [pool] = await tx
    .select({ id: stockPoolTable.id })
    .from(stockPoolTable);
  const [location] = await tx
    .select({ id: locationTable.id })
    .from(locationTable);
  STOCK.poolId = pool?.id ?? nextId();
  STOCK.locationId = location?.id ?? nextId();
  if (!location) {
    await tx
      .insert(locationTable)
      .values({ id: STOCK.locationId, name: "Principal" });
  }
  await seedOpeningHours(tx, STOCK.locationId);
  if (!pool) {
    await tx.insert(stockPoolTable).values({ id: STOCK.poolId });
    await tx.insert(stockPoolLocationTable).values({
      stockPoolId: STOCK.poolId,
      locationId: STOCK.locationId,
      priority: 0,
    });
  }
  const id = nextId();
  await tx.insert(priceListTable).values({
    id: PRICING.priceListId,
    currency: PRICING.currency,
  });
  await tx.insert(shelfTable).values({
    stockPoolId: STOCK.poolId,
    priceListId: PRICING.priceListId,
    ready: true,
  });
  await tx.insert(storeTable).values({
    id,
    handle: "spice-world",
    name: "Spice World",
    ...PRICING,
    stockPoolId: STOCK.poolId,
  });
  await tx.insert(storeLocaleTable).values(
    LOCALES.map((locale) => ({
      storeId: id,
      locale,
      isDefault: locale === LOCALE,
    })),
  );
  const photos = GALLERY.map((caption, position) => ({
    id: nextId(),
    storeId: id,
    position,
    caption,
    keyThumb: `gallery-${position}-thumb`,
    keyMedium: `gallery-${position}-medium`,
    keyLarge: `gallery-${position}-large`,
    urlThumb: `https://picsum.photos/seed/gallery-${position}/128/128`,
    urlMedium: `https://picsum.photos/seed/gallery-${position}/500/500`,
    urlLarge: `https://picsum.photos/seed/gallery-${position}/1200/1200`,
  }));
  await tx.insert(imageTable).values(photos);
  await tx.insert(imageCaptionTable).values(
    LOCALES.flatMap((locale) =>
      photos.map(({ id: imageId, caption }) => ({
        imageId,
        locale,
        caption: caption[locale],
      })),
    ),
  );
  await addDomains(tx, id, [STOREFRONT_HOST]);
  await tx.insert(shippingRateTable).values({
    storeId: id,
    currency: PRICING.currency,
    relayAmount: RELAY_AMOUNT,
    ...SHIPPING,
  });
  const discountId = nextId();
  await tx.insert(discountTable).values({
    id: discountId,
    kind: "FREE_SHIPPING",
    appliesTo: "ORDER",
    automatic: true,
    combinable: true,
  });
  await tx.insert(discountAmountTable).values({
    discountId,
    currency: PRICING.currency,
    minSubtotal: FREE_SHIPPING_FROM,
  });
  await tx.insert(discountTranslationTable).values([
    { discountId, locale: "en", name: "Free shipping" },
    { discountId, locale: "fr", name: "Livraison offerte" },
  ]);
}

async function replaceAdmin(tx: Tx, organizationId: string) {
  const adminId = crypto.randomUUID();
  await tx
    .update(userTable)
    .set({ email: `previous@${SEED_DOMAIN}` })
    .where(eq(userTable.email, ADMIN.email));
  await tx.insert(userTable).values({
    id: adminId,
    name: "Admin Seed",
    email: ADMIN.email,
    emailVerified: true,
    role: "admin",
  });
  await tx.insert(accountTable).values({
    id: crypto.randomUUID(),
    userId: adminId,
    accountId: adminId,
    providerId: "credential",
    password: await hashPassword(ADMIN.password),
    createdAt: new Date(),
  });
  await tx.insert(memberTable).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: adminId,
    role: "owner",
    createdAt: new Date(),
  });
  await tx
    .delete(userTable)
    .where(
      and(like(userTable.email, `%@${SEED_DOMAIN}`), ne(userTable.id, adminId)),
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
  await seedStore(tx);
  await step(
    `${customers.length.toLocaleString()} customers`,
    insertAll(customers, (chunk) =>
      tx.insert(userTable).values(chunk.map(({ address, ...user }) => user)),
    ),
  );
  return customers;
}

type OrderStatus = (typeof orderTable.$inferSelect)["status"];
type FulfillmentStatus = (typeof fulfillmentTable.$inferSelect)["status"];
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
  return roll < 0.14 ? "REFUNDED" : "PAID";
}

function parcelStatus(status: OrderStatus, ageDays: number): FulfillmentStatus {
  if (status !== "PAID") {
    return "CANCELLED";
  }
  if (ageDays < 3) {
    return ageDays < 2 ? "PENDING" : "PREPARED";
  }
  return ageDays < 6 ? "SHIPPED" : "DELIVERED";
}

function lifecycle(collected: boolean) {
  const ageDays = ORDER_DAYS * random();
  const createdAt = new Date(NOW - ageDays * DAY);
  const at = (days?: number) =>
    days === undefined ? null : new Date(createdAt.getTime() + days * DAY);
  const status = orderStatus(ageDays);
  const usual = parcelStatus(status, ageDays);
  const shipping = collected && usual === "SHIPPED" ? "DELIVERED" : usual;
  const reached = (...steps: FulfillmentStatus[]) => steps.includes(shipping);
  const paid = status !== "CANCELLED";
  const preparedAt = at(
    reached("PREPARED", "SHIPPED", "DELIVERED") ? 1 : undefined,
  );
  const shippedAt = at(
    !collected && reached("SHIPPED", "DELIVERED") ? 1.5 : undefined,
  );
  return {
    ageDays,
    order: {
      status,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 35 * 60_000),
      paidAt: at(paid ? Math.min(0.002, ageDays) : undefined),
      confirmedEmailAt: at(paid ? Math.min(0.002, ageDays) : undefined),
      closedAt: at(CLOSED_AFTER[status]),
    },
    parcel: {
      status: shipping,
      createdAt,
      preparedAt,
      shippedAt,
      emailedAt: collected ? preparedAt : shippedAt,
      deliveredAt: at(
        reached("DELIVERED") ? Math.min(4, collected ? ageDays : 4) : undefined,
      ),
      trackingNumber:
        shippedAt && `LP${Math.round(shippedAt.getTime()).toString(36)}FR`,
    },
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

async function seedLines(
  tx: Tx,
  keyed: {
    key: string;
    quantity: number;
    selections: Selection[];
    variantId: string;
  }[],
  {
    packs,
    cartRows,
    stockRows,
  }: {
    cartRows: Map<string, Awaited<ReturnType<typeof readCart>>[number]>;
    packs: Set<string>;
    stockRows: Map<string, Awaited<ReturnType<typeof readStock>>>;
  },
) {
  const plans = keyed.some(({ variantId }) => packs.has(variantId))
    ? await readPlans(tx, keyed, LOCALE, PRICING)
    : (new Map() as Plans);
  const unread = planVariants(plans).filter((id) => !stockRows.has(id));
  const read = unread.length ? await readStock(tx, unread, STOCK.poolId) : [];
  if (read.length) {
    for (const [variantId, found] of Map.groupBy(
      read,
      (link) => link.variantId,
    )) {
      stockRows.set(
        variantId,
        found.map((link) => ({ ...link, left: Number.POSITIVE_INFINITY })),
      );
    }
  }
  const links = [
    ...new Set([
      ...keyed.map(({ variantId }) => variantId),
      ...planVariants(plans),
    ]),
  ].flatMap((variantId) => stockRows.get(variantId) ?? []);
  return {
    currency: PRICING.currency,
    country: SHIPPING.country,
    delivery: undefined,
    rate: SHIPPING,
    relayAmount: RELAY_AMOUNT,
    rows: keyed.flatMap(({ variantId }) => cartRows.get(variantId) ?? []),
    links,
    linksOf: Map.groupBy(links, (link) => link.variantId),
    levels: [...plans.values()].flatMap(({ children }) =>
      children.flatMap(({ inventoryId }) =>
        inventoryId ? [{ inventoryId, left: Number.POSITIVE_INFINITY }] : [],
      ),
    ),
    ready: new Map<string, { inventoryId: string; left: number }>(),
    plans,
  };
}

async function readSellable(tx: Tx) {
  const sellable = (kind: "SINGLE" | "BUNDLE", limit?: number) =>
    tx
      .select({ id: productVariantTable.id })
      .from(productVariantTable)
      .innerJoin(
        productTable,
        eq(productTable.id, productVariantTable.productId),
      )
      .innerJoin(priceTable, eq(priceTable.variantId, productVariantTable.id))
      .where(
        and(
          eq(productTable.kind, kind),
          eq(productTable.status, "PUBLISHED"),
          lt(productTable.createdAt, new Date(NOW - ORDER_DAYS * DAY)),
        ),
      )
      .orderBy(productVariantTable.id)
      .limit(limit ?? NUM_PRODUCTS * 5);
  return {
    variantIds: (await sellable("SINGLE", BEST_SELLERS)).map(({ id }) => id),
    packIds: (await sellable("BUNDLE")).map(({ id }) => id),
  };
}

type Sellable = Awaited<ReturnType<typeof readSellable>>;

const readStoreId = async (tx: Tx) => {
  const [store] = await tx.select({ id: storeTable.id }).from(storeTable);
  if (!store) {
    throw new Error("The Spice World store is missing.");
  }
  return store.id;
};

const WITHDRAWN_EVERY = 40;
const TAX_SCHEME = "FRANCHISE";

function withdrawalsOf(
  placed: {
    items: (typeof orderItemTable.$inferInsert)[];
    order: typeof orderTable.$inferInsert & { createdAt: Date };
  }[],
) {
  const received = (order: { createdAt: Date }) =>
    new Date(Math.min(order.createdAt.getTime() + 5 * DAY, NOW - DAY / 4));
  return placed
    .filter(({ order }) => order.paidAt)
    .filter((_, index) => index % WITHDRAWN_EVERY === 0)
    .map(({ items, order }, index) => {
      const receivedAt = received(order);
      const late = NOW - receivedAt.getTime() > 20 * DAY;
      const id = nextId();
      const [line, ...others] = items.filter(({ parentId }) => !parentId);
      return {
        id,
        items:
          line && others.length && index % 3 === 0
            ? [
                {
                  withdrawalId: id,
                  orderId: order.id,
                  orderItemId: line.id,
                  quantity: 1,
                },
              ]
            : [],
        orderId: order.id,
        name: order.buyerName,
        email: order.buyerEmail,
        locale: LOCALE,
        receivedAt,
        receiptEmailAt: receivedAt,
        handledAt: late ? new Date(receivedAt.getTime() + 6 * DAY) : null,
      };
    });
}

function buyerOf(
  sheets: Map<string, typeof customerTable.$inferInsert>,
  customer: Awaited<ReturnType<typeof seedUsers>>[number],
  order: { createdAt: Date; paidAt: Date | null },
  guest: boolean,
) {
  if (guest && !order.paidAt) {
    return {
      customerId: null,
      buyerName: "",
      buyerEmail: "",
      shippingAddress: null,
    };
  }
  const email = guest ? `guest.${customer.email}` : customer.email;
  const sheet = sheets.get(email) ?? {
    id: nextId(),
    ...(guest ? { email } : { userId: customer.id }),
    createdAt: order.createdAt,
  };
  sheets.set(email, {
    ...sheet,
    createdAt: new Date(
      Math.min(order.createdAt.getTime(), sheet.createdAt?.getTime() ?? 0),
    ),
  });
  return {
    customerId: sheet.id,
    buyerName: customer.name,
    buyerEmail: email,
    shippingAddress: customer.address,
  };
}

async function seedOrders(
  tx: Tx,
  customers: Awaited<ReturnType<typeof seedUsers>>,
  { variantIds, packIds }: Sellable,
  packed: Packed,
) {
  const storeId = await readStoreId(tx);
  const paymentAccountId = await readPaymentAccountId(tx);
  const packs = new Set(packIds);
  const buyers = customers.filter((_, i) => i % BUYER_EVERY === 0);
  const cartRows = new Map(
    (
      await readCart(tx, [...variantIds, ...packIds], LOCALE, {
        ...PRICING,
        id: storeId,
        assortment: "ALL",
        stockPoolId: STOCK.poolId,
      })
    ).map((row) => [row.id, row]),
  );
  const stockRows = Map.groupBy(
    (await readStock(tx, [...variantIds, ...packIds], STOCK.poolId))
      .toSorted((a, b) => a.inventoryId.localeCompare(b.inventoryId))
      .map((link) => ({ ...link, left: Number.POSITIVE_INFINITY })),
    ({ variantId }) => variantId,
  );
  const orders: {
    order: Omit<typeof orderTable.$inferInsert, "number" | "storeId"> & {
      createdAt: Date;
    };
    items: (typeof orderItemTable.$inferInsert)[];
    children: (typeof orderItemTable.$inferInsert)[];
    fulfillments: (typeof fulfillmentTable.$inferInsert)[];
    stock: (typeof orderItemInventoryTable.$inferInsert)[];
  }[] = [];
  const sheets = new Map<string, typeof customerTable.$inferInsert>();
  for (let n = 0; n < NUM_ORDERS; n += 1) {
    const items = [
      ...new Set(
        Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
          packIds.length && random() < PACK_LINE_SHARE
            ? pick(packIds)
            : pick(variantIds),
        ),
      ),
    ].map((variantId) => ({
      variantId,
      quantity: 1 + Math.floor(random() ** 3 * 4),
      selections: selectionsOf(variantId, packed),
    }));
    const keyed = items.map((item, index) => ({
      ...item,
      key: String(index),
    }));
    // biome-ignore lint/performance/noAwaitInLoops: Keep seed reads sequential inside the transaction.
    const read = await seedLines(tx, keyed, { packs, cartRows, stockRows });
    const { plans } = read;
    const method = methodOf(n);
    const collected = method === "PICKUP";
    const cart = priceCart(
      keyed,
      {
        ...read,
        delivery: method === "RELAY" ? method : undefined,
        pickupLocationId: collected ? STOCK.locationId : undefined,
      },
      { code: null, list: [] },
    );
    if (cart instanceof Error) {
      throw cart;
    }
    const { ageDays, order, parcel } = lifecycle(collected);
    const oldEnough = Math.ceil(
      Math.floor((ageDays / HISTORY_DAYS) * NUM_CUSTOMERS) / BUYER_EVERY,
    );
    const customer = buyers[
      oldEnough + Math.floor(random() * (buyers.length - oldEnough))
    ] as (typeof customers)[number];
    const guest = n % GUEST_EVERY === 1;
    const { shippingAddress, ...buyer } = buyerOf(
      sheets,
      customer,
      order,
      guest,
    );
    const times = pickupTimes(
      { ...PICKUP, exceptions: [], hours: SHOP_HOURS },
      order.createdAt,
    );
    const id = nextId();
    const total = cart.subtotalAmount + cart.shippingAmount;
    const every = (nth: number) => order.status === "PAID" && n % nth === 0;
    const {
      items: lines,
      children,
      stock: taken,
      untracked,
    } = orderRows(cart.lines, plans, read.linksOf, {
      orderId: id,
      newId: nextId,
      taxScheme: TAX_SCHEME,
    });
    const { fulfillments, stock } = splitParcels(
      id,
      {
        taken: taken.map((link) => ({ ...link, locationId: STOCK.locationId })),
        untracked,
      },
      STOCK.locationId,
      nextId,
    );
    orders.push({
      order: {
        ...order,
        id,
        ...buyer,
        guestId: guest ? id : null,
        withdrawalUrl: WITHDRAWAL_PAGE,
        locale: LOCALE,
        currency: PRICING.currency,
        stripeSessionId: `cs_seed_${id}`,
        stripePaymentIntentId: order.paidAt && `pi_seed_${id}`,
        ...deliveryOf(n, shippingAddress, times),
        subtotalAmount: cart.subtotalAmount,
        shippingAmount: cart.shippingAmount,
        taxScheme: TAX_SCHEME,
        totalAmount: total,
        refundedAmount:
          order.status === "REFUNDED"
            ? total
            : Math.round(every(PARTLY_REFUNDED_EVERY) ? total / 4 : 0),
        disputed: every(DISPUTED_EVERY),
        paymentAccountId,
        applicationFeeAmount: applicationFeeOf(total, "FREE"),
      },
      items: lines,
      children,
      fulfillments: fulfillments.map((placed) => ({ ...placed, ...parcel })),
      stock,
    });
  }
  orders.sort(
    (a, b) => a.order.createdAt.getTime() - b.order.createdAt.getTime(),
  );
  const numbered = orders.map((placed, index) => ({
    ...placed,
    order: { ...placed.order, storeId, number: FIRST_ORDER_NUMBER + index },
  }));
  await insertAll([...sheets.values()], (chunk) =>
    tx.insert(customerTable).values(chunk),
  );
  await insertAll(numbered, async (chunk) => {
    await tx.insert(orderTable).values(chunk.map(({ order }) => order));
    await tx.insert(orderItemTable).values(chunk.flatMap(({ items }) => items));
    const children = chunk.flatMap((placed) => placed.children);
    if (children.length) {
      await tx.insert(orderItemTable).values(children);
    }
    await tx
      .insert(fulfillmentTable)
      .values(chunk.flatMap(({ fulfillments }) => fulfillments));
    await tx
      .insert(orderItemInventoryTable)
      .values(chunk.flatMap(({ stock }) => stock));
  });
  const withdrawn = withdrawalsOf(numbered);
  await insertAll(withdrawn, (chunk) =>
    tx.insert(withdrawalTable).values(chunk),
  );
  await insertAll(
    withdrawn.flatMap(({ items }) => items),
    (chunk) => tx.insert(withdrawalItemTable).values(chunk),
  );
  if (numbered.length) {
    await tx.insert(storeOrderCounterTable).values({
      storeId,
      last: FIRST_ORDER_NUMBER + numbered.length - 1,
    });
  }
  return {
    placed: orders.length,
    withPacks: orders.filter((placed) => placed.children.length).length,
    withChoices: orders.filter(({ items }) =>
      items.some((item) => item.configKey),
    ).length,
  };
}

async function writeCarts(
  tx: Tx,
  storeId: string,
  carts: { lines: CartLineWrite[]; customerId: string }[],
) {
  for (const { customerId, lines } of carts) {
    // biome-ignore lint/performance/noAwaitInLoops: writeCartSelections writes one cart per call.
    await writeCartSelections(tx, {
      set: { cart: { storeId, customerId }, combine: "add", lines },
    });
  }
}

async function seedCarts(
  tx: Tx,
  customers: Awaited<ReturnType<typeof seedUsers>>,
  { variantIds, packIds }: Sellable,
  packed: Packed,
) {
  const shoppers = customers.filter((_, i) => i % CART_EVERY === 1);
  if (!(shoppers.length && variantIds.length)) {
    return { carts: 0, withChoices: 0 };
  }
  const storeId = await readStoreId(tx);
  await insertAll(shoppers, (chunk) =>
    tx
      .insert(customerTable)
      .values(chunk.map(({ id }) => ({ id: nextId(), userId: id })))
      .onConflictDoNothing({
        target: [customerTable.organizationId, customerTable.userId],
      }),
  );
  const sheets = new Map(
    (
      await tx
        .select({ id: customerTable.id, userId: customerTable.userId })
        .from(customerTable)
        .where(
          inArray(
            customerTable.userId,
            shoppers.map(({ id }) => id),
          ),
        )
    ).map(({ id, userId }) => [userId, id]),
  );
  const choicePacks = packIds.filter((id) => packed.choices.has(id));
  const carts = shoppers.map(({ id: userId }) => ({
    customerId: sheets.get(userId) as string,
    lines: Array.from({ length: 1 + Math.floor(random() * 3) }, (_, n) => {
      const variantId =
        n === 0 && choicePacks.length && random() < CART_CHOICE_SHARE
          ? pick(choicePacks)
          : pick(variantIds);
      return {
        variantId,
        quantity: 1 + Math.floor(random() * 2),
        selections: selectionsOf(variantId, packed),
      };
    }),
  }));
  const read = await readLines(
    tx,
    carts.flatMap(({ customerId, lines }) => keyedLines(customerId, lines)),
    LOCALE,
    {
      ...PRICING,
      id: storeId,
      assortment: "ALL",
      stockPoolId: STOCK.poolId,
      rate: SHIPPING,
      relayAmount: RELAY_AMOUNT,
    },
  );
  const stocked = carts.map(({ customerId, lines }) => ({
    customerId,
    lines: fitStock(keyedLines(customerId, lines), read),
  }));
  await insertAll(stocked, (chunk) =>
    tx
      .insert(cartTable)
      .values(chunk.map(({ customerId }) => ({ storeId, customerId }))),
  );
  await writeCarts(tx, storeId, stocked);
  return {
    carts: stocked.length,
    withChoices: stocked.filter(({ lines }) =>
      lines.some(({ selections }) => selections.length),
    ).length,
  };
}

const keyedLines = (customerId: string, lines: CartLineWrite[]) =>
  lines.map((line, n) => ({ ...line, key: `${customerId}:${n}` }));

function fitStock(
  lines: ReturnType<typeof keyedLines>,
  read: ReadLines,
): CartLineWrite[] {
  let kept = lines;
  let { issues } = checkLines(kept, read);
  while (issues.size) {
    const found = issues;
    kept = kept.flatMap((line) => {
      const issue = found.get(line.key);
      if (!issue) {
        return [line];
      }
      return issue instanceof InsufficientStock && issue.available
        ? [{ ...line, quantity: issue.available }]
        : [];
    });
    ({ issues } = checkLines(kept, read));
  }
  return kept.map(({ key, ...line }) => line);
}

const placeStock = (tx: Tx) =>
  tx.insert(inventoryLevelTable).select(
    tx
      .select({
        inventoryId: inventoryTable.id,
        locationId: sql<string>`${locationTable.id}`.as("locationId"),
        organizationId: inventoryTable.organizationId,
        onHand: inventoryTable.onHand,
        reserved: inventoryTable.reserved,
      })
      .from(inventoryTable)
      .innerJoin(
        locationTable,
        eq(locationTable.organizationId, inventoryTable.organizationId),
      )
      .where(gt(inventoryTable.onHand, 0)),
  );

function holdOpenOrders(tx: Tx) {
  const held = tx.$with("held").as(
    tx
      .select({
        inventoryId: orderItemInventoryTable.inventoryId,
        total: sql<number>`sum(${orderItemInventoryTable.quantity})`.as(
          "total",
        ),
      })
      .from(orderItemInventoryTable)
      .innerJoin(
        fulfillmentTable,
        eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
      )
      .where(eq(fulfillmentTable.status, "PENDING"))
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

interface Component {
  id: string;
  price: number;
  productId: string;
}

function pickUnpriced(singles: Component[], hotId: string) {
  const byProduct = Map.groupBy(
    singles.filter(({ id }) => id !== hotId),
    ({ productId }) => productId,
  );
  const products = [...byProduct.keys()];
  const target = Math.round(singles.length * UNPRICED_SHARE);
  const chosen = new Set<string>();
  while (chosen.size < target / 5) {
    for (const { id } of byProduct.get(pick(products)) ?? []) {
      chosen.add(id);
    }
  }
  while (chosen.size < target) {
    const { id } = pick(singles);
    if (id !== hotId) {
      chosen.add(id);
    }
  }
  return chosen;
}

async function readComponents(tx: Tx) {
  const singles = await tx
    .select({
      id: productVariantTable.id,
      price: priceTable.amount,
      productId: productVariantTable.productId,
      status: productTable.status,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .innerJoin(priceTable, eq(priceTable.variantId, productVariantTable.id))
    .where(inArray(productTable.status, ["PUBLISHED", "DRAFT"]))
    .orderBy(productVariantTable.id);
  const other = alias(variantInventoryTable, "other");
  const [hot] = await tx
    .select({ id: variantInventoryTable.variantId })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      and(
        eq(inventoryTable.id, variantInventoryTable.inventoryId),
        eq(inventoryTable.productId, variantInventoryTable.productId),
        eq(inventoryTable.dimension, "COUNT"),
      ),
    )
    .innerJoin(
      productTable,
      eq(productTable.id, variantInventoryTable.productId),
    )
    .where(
      and(
        eq(productTable.status, "PUBLISHED"),
        lt(productTable.createdAt, new Date(NOW - ORDER_DAYS * DAY)),
        notExists(
          tx
            .select({ id: other.variantId })
            .from(other)
            .where(
              and(
                or(
                  eq(other.inventoryId, variantInventoryTable.inventoryId),
                  eq(other.variantId, variantInventoryTable.variantId),
                ),
                sql`(${other.variantId}, ${other.inventoryId}) <> (${variantInventoryTable.variantId}, ${variantInventoryTable.inventoryId})`,
              ),
            ),
        ),
      ),
    )
    .orderBy(variantInventoryTable.variantId)
    .limit(1);
  const published = singles.filter(({ status }) => status === "PUBLISHED");
  return {
    singles,
    published,
    hot: (published.find(({ id }) => id === hot?.id) ??
      published[0]) as Component,
  };
}

function packName() {
  const theme = pick(PACK_THEMES);
  const house = pick(HOUSES);
  const first = pick(PACK_BASES);
  let second = pick(PACK_BASES);
  while (second === first) {
    second = pick(PACK_BASES);
  }
  return LOCALES.map((locale) => {
    const name = `${theme[locale]} ${first[locale]} ${locale === "en" ? "and" : "et"} ${second[locale]} ${house}`;
    return {
      locale,
      searchConfig: LANGUAGES[locale],
      name,
      slug: slugOf(name),
      description:
        locale === "en"
          ? `A ${theme.en} of ${first.en} and ${second.en}, assembled by ${house}.`
          : `Un ${theme.fr} : ${first.fr} et ${second.fr}, assemblé par ${house}.`,
    };
  });
}

interface Member {
  productId: string;
  variantId: string;
}

interface ChoiceSlot {
  options: { collectionId: string | null; optionId: string }[];
  quantity: number;
  slotId: string;
}

interface Choice {
  alternatives: Component[];
  collectionId: string | null;
  quantity: number;
}

interface Packed {
  choices: Map<string, ChoiceSlot>;
  members: Map<string, Member[]>;
}

function selectionsOf(bundleVariantId: string, packed: Packed) {
  const slot = packed.choices.get(bundleVariantId);
  if (!slot) {
    return [];
  }
  const first = 1 + Math.floor(random() * slot.quantity);
  const chosen = new Map<string, Selection>();
  for (const quantity of [first, slot.quantity - first].filter(Boolean)) {
    const { optionId, collectionId } = pick(slot.options);
    const member = collectionId
      ? pick(packed.members.get(collectionId) ?? [])
      : undefined;
    const at = `${optionId}/${member?.variantId}`;
    chosen.set(at, {
      bundleVariantId,
      slotId: slot.slotId,
      optionId,
      picks: Boolean(collectionId),
      collectionId,
      productId: member?.productId ?? null,
      variantId: member?.variantId ?? null,
      quantity: (chosen.get(at)?.quantity ?? 0) + quantity,
    });
  }
  return [...chosen.values()];
}

function choiceOf(pool: Component[], collectionIds: string[]): Choice | null {
  if (random() >= CHOICE_SHARE) {
    return null;
  }
  const quantity = 2 + Math.floor(random() * 2);
  if (collectionIds.length && random() < PICK_SHARE) {
    return { quantity, collectionId: pick(collectionIds), alternatives: [] };
  }
  const alternatives = new Map<string, Component>();
  const wanted = Math.min(2 + Math.floor(random() * 2), pool.length);
  while (alternatives.size < wanted) {
    const component = pick(pool);
    alternatives.set(component.id, component);
  }
  return wanted < 2
    ? null
    : {
        quantity,
        collectionId: null,
        alternatives: [...alternatives.values()],
      };
}

async function seedCollections(tx: Tx, published: Component[]) {
  const byProduct = Map.groupBy(published, ({ productId }) => productId);
  const products = [...byProduct.keys()];
  const size = Math.min(COLLECTION_SIZE, products.length);
  const collections = Array.from(
    { length: size ? NUM_COLLECTIONS : 0 },
    (_, i) => {
      const members = new Set<string>();
      while (members.size < size) {
        members.add(pick(products));
      }
      const theme = COLLECTION_THEMES[i % COLLECTION_THEMES.length] as Text;
      return {
        id: nextId(),
        handle: `${slugOf(theme.en)}-${i + 1}`,
        names: LOCALES.map((locale) => ({
          locale,
          name: `${theme[locale]} ${i + 1}`,
        })),
        members: [...members],
      };
    },
  );
  if (collections.length) {
    await tx
      .insert(collectionTable)
      .values(collections.map(({ id, handle }) => ({ id, handle })));
    await tx
      .insert(collectionTranslationTable)
      .values(
        collections.flatMap(({ id, names }) =>
          names.map((name) => ({ ...name, collectionId: id })),
        ),
      );
    await insertAll(
      collections.flatMap(({ id, members }) =>
        members.map((productId, position) => ({
          collectionId: id,
          productId,
          position,
        })),
      ),
      (chunk) => tx.insert(collectionProductTable).values(chunk),
    );
  }
  return new Map(
    collections.map(({ id, members }) => [
      id,
      members.flatMap((productId) =>
        (byProduct.get(productId) ?? []).map((variant) => ({
          productId,
          variantId: variant.id,
        })),
      ),
    ]),
  );
}

interface PackRows {
  choices: Map<string, ChoiceSlot>;
  images: (typeof imageTable.$inferInsert)[];
  names: (typeof bundleVariantTranslationTable.$inferInsert)[];
  options: (typeof bundleSlotOptionTable.$inferInsert)[];
  prices: (typeof priceTable.$inferInsert)[];
  products: (typeof productTable.$inferInsert)[];
  slots: (typeof bundleSlotTable.$inferInsert)[];
  surcharges: (typeof bundleOptionPriceTable.$inferInsert)[];
  translations: (typeof productTranslationTable.$inferInsert)[];
  variants: (typeof productVariantTable.$inferInsert)[];
}

function choiceSlot(
  rows: PackRows,
  slot: { bundleVariantId: string; bundleProductId: string; position: number },
  choice: Choice,
) {
  const slotId = nextId();
  rows.slots.push({ ...slot, id: slotId, quantity: choice.quantity });
  const options: (typeof bundleSlotOptionTable.$inferInsert & {
    id: string;
  })[] = choice.collectionId
    ? [
        {
          id: nextId(),
          slotId,
          collectionId: choice.collectionId,
          picks: true,
        },
      ]
    : choice.alternatives.map((component) => ({
        id: nextId(),
        slotId,
        componentVariantId: component.id,
        componentProductId: component.productId,
      }));
  rows.options.push(...options);
  const extra = choice.collectionId ? 50 * Math.floor(random() * 2) : 100;
  rows.surcharges.push(
    ...options.map(({ id: optionId }, i) => ({
      priceListId: PRICING.priceListId,
      optionId,
      amount: choice.collectionId ? extra : extra * i,
    })),
  );
  rows.choices.set(slot.bundleVariantId, {
    slotId,
    quantity: choice.quantity,
    options: options.map(({ id, collectionId }) => ({
      optionId: id,
      collectionId: collectionId ?? null,
    })),
  });
}

function packVariant(
  rows: PackRows,
  pack: { id: string; createdAt: Date; size: Text },
  parts: { component: Component; quantity: number }[],
  extra: { choice: Choice | null; packaging: string | undefined },
) {
  const { choice, packaging } = extra;
  const variantId = nextId();
  rows.variants.push({
    id: variantId,
    productId: pack.id,
    createdAt: pack.createdAt,
  });
  rows.prices.push({
    priceListId: PRICING.priceListId,
    variantId,
    amount: Math.max(
      100,
      Math.round(
        parts.reduce(
          (sum, { component, quantity }) => sum + component.price * quantity,
          choice ? choice.quantity * (choice.alternatives[0]?.price ?? 500) : 0,
        ) * 0.9,
      ),
    ),
  });
  rows.names.push(
    ...LOCALES.map((locale) => ({
      variantId,
      productId: pack.id,
      locale,
      name: pack.size[locale],
    })),
  );
  const held = [
    ...parts.map(({ component, quantity }) => ({
      quantity,
      componentVariantId: component.id,
      componentProductId: component.productId,
    })),
    ...(packaging ? [{ quantity: 1, inventoryId: packaging }] : []),
  ];
  held.forEach(({ quantity, ...option }, position) => {
    const slotId = nextId();
    rows.slots.push({
      id: slotId,
      bundleVariantId: variantId,
      bundleProductId: pack.id,
      quantity,
      position,
    });
    rows.options.push({ id: nextId(), slotId, ...option });
  });
  if (choice) {
    choiceSlot(
      rows,
      {
        bundleVariantId: variantId,
        bundleProductId: pack.id,
        position: held.length,
      },
      choice,
    );
  }
}

async function insertPacks(tx: Tx, rows: PackRows, unpriced: Set<string>) {
  for (const [table, list] of [
    [productTable, rows.products],
    [productTranslationTable, rows.translations],
    [imageTable, rows.images],
    [productVariantTable, rows.variants],
    [priceTable, rows.prices],
    [bundleVariantTranslationTable, rows.names],
    [bundleSlotTable, rows.slots],
    [bundleSlotOptionTable, rows.options],
    [bundleOptionPriceTable, rows.surcharges],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Keep seed writes sequential to bound database load.
    await insertAll<object>(list, (chunk) =>
      tx.insert(table).values(chunk as never),
    );
  }
  await insertAll([...unpriced], (chunk) =>
    tx.delete(priceTable).where(inArray(priceTable.variantId, chunk)),
  );
}

function packProduct(rows: PackRows, i: number, taken: Set<string>) {
  const id = nextId();
  const status = productStatus(i);
  const createdAt = new Date(NOW - random() * HISTORY_DAYS * DAY);
  let translated = packName();
  while (taken.has(translated[0]?.name ?? "")) {
    translated = packName();
  }
  taken.add(translated[0]?.name ?? "");
  rows.products.push({ id, kind: "BUNDLE", status, createdAt });
  rows.translations.push(
    ...translated.map((text) => ({ ...text, productId: id })),
  );
  rows.images.push({
    id: nextId(),
    productId: id,
    position: 0,
    keyThumb: `pack-${i}-thumb`,
    keyMedium: `pack-${i}-medium`,
    keyLarge: `pack-${i}-large`,
    urlThumb: `https://picsum.photos/seed/pack-${i}/128/128`,
    urlMedium: `https://picsum.photos/seed/pack-${i}/500/500`,
    urlLarge: `https://picsum.photos/seed/pack-${i}/1200/1200`,
  });
  return { id, status, createdAt };
}

function packParts(
  first: Component[],
  queue: string[][],
  pool: Component[],
  byId: Map<string, Component>,
) {
  const held = new Map(first.map((component) => [component.id, component]));
  const wanted = 2 + Math.floor(random() * 3);
  while (held.size < wanted) {
    const queued =
      held.size < 2 ? queue.find((ids) => ids.length)?.pop() : undefined;
    const next = queued ? (byId.get(queued) as Component) : pick(pool);
    held.set(next.id, next);
  }
  return [...held.values()].map((component) => ({
    component,
    quantity: 1 + Math.floor(random() ** 2 * 3),
  }));
}

async function seedPacks(
  tx: Tx,
  packaging: { id: string }[],
  { singles, published, hot }: Awaited<ReturnType<typeof readComponents>>,
  members: Packed["members"],
) {
  const collectionIds = [...members.keys()];
  const unpriced = pickUnpriced(singles, hot.id);
  const statusOf = new Map(singles.map(({ id, status }) => [id, status]));
  const queues = {
    PUBLISHED: [...unpriced].filter((id) => statusOf.get(id) === "PUBLISHED"),
    DRAFT: [...unpriced].filter((id) => statusOf.get(id) === "DRAFT"),
  };
  const byId = new Map(singles.map((single) => [single.id, single]));
  const sleeve = {
    id: nextId(),
    name: SLEEVE,
    onHand: 200_000,
    lowStockAt: 5000,
  };
  const taken = new Set<string>();
  const rows: PackRows = {
    choices: new Map(),
    products: [],
    translations: [],
    images: [],
    variants: [],
    prices: [],
    names: [],
    slots: [],
    options: [],
    surcharges: [],
  };
  let hotPacks = 0;
  let packed = 0;
  for (let i = 0; i < NUM_PACKS; i += 1) {
    const pack = packProduct(rows, i, taken);
    const draft = pack.status === "DRAFT";
    const pool = draft ? singles : published;
    const holdsHot = pack.status === "PUBLISHED" && hotPacks < HOT_PACKS;
    hotPacks += Number(holdsHot);
    const sizes = 1 + Math.floor(random() * PACK_SIZES.length);
    for (let v = 0; v < sizes; v += 1) {
      const parts = packParts(
        holdsHot ? [hot] : [],
        draft ? [queues.DRAFT, queues.PUBLISHED] : [queues.PUBLISHED],
        pool,
        byId,
      );
      const boxed = random() < PACKAGING_SHARE;
      packed += Number(boxed);
      const box = packed <= SLEEVED_VARIANTS ? sleeve.id : pick(packaging).id;
      packVariant(rows, { ...pack, size: PACK_SIZES[v] as Text }, parts, {
        choice: choiceOf(pool, collectionIds),
        packaging: boxed ? box : undefined,
      });
    }
  }
  for (const id of [...queues.PUBLISHED, ...queues.DRAFT]) {
    unpriced.delete(id);
  }
  await tx.insert(inventoryTable).values(sleeve);
  await insertPacks(tx, rows, unpriced);
  await refreshBundleStock(
    tx,
    rows.variants.map((variant) => variant.id as string),
  );
  console.log(
    `  · ${rows.variants.length.toLocaleString()} pack variants, ${rows.choices.size.toLocaleString()} with a choice slot, ${members.size} collections, ${unpriced.size.toLocaleString()} variants sold only in packs, hot variant ${hot.id} in ${hotPacks} packs, ${SLEEVE} in ${Math.min(packed, SLEEVED_VARIANTS)} pack variants`,
  );
  return { choices: rows.choices, members };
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
        })
        .from(productTable)
        .crossJoin(sql`generate_series(1, 5) as n`),
    ),
  );
  await step(
    "prices",
    tx.insert(priceTable).select((qb) =>
      qb
        .select({
          priceListId: sql<string>`${PRICING.priceListId}::uuid`.as(
            "priceListId",
          ),
          variantId: sql<string>`md5(${productTable.id}::text || n)::uuid`.as(
            "variantId",
          ),
          amount:
            sql<number>`300 + abs(hashtext(${productTable.id}::text || n)::bigint) % 2700`.as(
              "amount",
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
  const ordered = tx
    .select({
      variantId: productVariantTable.id,
      productId: productVariantTable.productId,
      rank: sql<number>`row_number() over (partition by ${productVariantTable.productId} order by ${productVariantTable.id})`.as(
        "rank",
      ),
    })
    .from(productVariantTable)
    .as("ordered");
  await step(
    "variant images",
    tx.insert(variantImageTable).select((qb) =>
      qb
        .select({
          variantId: ordered.variantId,
          imageId: imageTable.id,
          productId: ordered.productId,
          position: sql<number>`0`.as("position"),
        })
        .from(ordered)
        .innerJoin(
          imageTable,
          and(
            eq(imageTable.productId, ordered.productId),
            eq(imageTable.position, 1),
          ),
        )
        .where(eq(ordered.rank, 2)),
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
        productId: attributed.productId,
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
      .update(priceTable)
      .set({
        amount: sql`(300 + abs(hashtext(${weighed.productId}::text)::bigint) % 900) * ${weighed.quantityPerUnit} / 100000`,
      })
      .from(weighed)
      .where(eq(priceTable.variantId, weighed.id))
      .returning({ id: priceTable.variantId }),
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
    "cross-product stocks",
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
  const components = await readComponents(tx);
  const members = await step(
    "collections",
    seedCollections(tx, components.published),
  );
  const packed: Packed = NUM_PACKS
    ? await step("packs", seedPacks(tx, packaging, components, members))
    : { choices: new Map(), members };
  await analyze(tx);
  const sellable = await readSellable(tx);
  const { placed, withPacks, withChoices } = await step(
    "orders",
    seedOrders(tx, customers, sellable, packed),
  );
  console.log(
    `  · ${placed.toLocaleString()} orders placed, ${withPacks.toLocaleString()} with a pack, ${withChoices.toLocaleString()} with chosen contents`,
  );
  await step("reserved stock", holdOpenOrders(tx));
  await step("stock levels", placeStock(tx));
  const carts = await step("carts", seedCarts(tx, customers, sellable, packed));
  console.log(
    `  · ${carts.carts.toLocaleString()} carts, ${carts.withChoices.toLocaleString()} holding a pack with chosen contents`,
  );
  await analyze(tx);
  await step("stock per unit", refreshPerUnit(tx));
  await step("listing columns", refreshListing(tx));
}

async function main() {
  if (
    !Number.isInteger(NUM_PRODUCTS) ||
    NUM_SINGLES < 1 ||
    NUM_SINGLES > MAX_PRODUCTS
  ) {
    throw new Error(
      `The product count must be an integer between 1 and ${Math.floor(MAX_PRODUCTS / 0.97)}, got ${Bun.argv[2]}`,
    );
  }
  const start = performance.now();
  const tables = Object.values(schema).filter((table) => is(table, PgTable));
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`truncate ${sql.join(
        tables.filter((table) => !KEPT_TABLES.has(table)),
        sql`, `,
      )} restart identity cascade`,
    );
    await dropMerchants(tx);
    const organizationId = await seedOrganization(tx);
    await replaceAdmin(tx, organizationId);
    await seedPaymentAccount(tx, organizationId);
    await seedPlan(tx);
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
    await step("other merchants", seedMerchants(tx, SEED_DOMAIN));
    const drift = {
      listing: await step("listing drift", listingDrift({ db: tx })),
      priceListListing: await step(
        "price list listing drift",
        priceListListingDrift({ db: tx }),
      ),
      surcharge: await step("surcharge drift", surchargeDrift({ db: tx })),
      level: await step("level drift", levelDrift({ db: tx })),
      fulfillment: await step("parcel drift", fulfillmentDrift({ db: tx })),
      usage: await step("usage drift", usageDrift({ db: tx })),
      reserved: await step("reserved drift", reservedDrift({ db: tx })),
      bundleStock: await step("pack stock drift", bundleStockDrift({ db: tx })),
      allocation: await step("allocation drift", allocationDrift({ db: tx })),
      tax: await step("VAT drift", taxDrift({ db: tx })),
      cartKey: await step("cart key drift", cartKeyDrift({ db: tx })),
      orderNumber: await step(
        "order number drift",
        orderNumberDrift({ db: tx }),
      ),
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
