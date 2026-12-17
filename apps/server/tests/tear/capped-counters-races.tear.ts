import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter } = await import("@rechop/server/modules/locations");
const { LANGUAGES } = await import("@rechop/server/modules/locales/model");
const { productsRouter } = await import("@rechop/server/modules/products");
const { pgArray } = await import("@rechop/server/lib/db");
const mbt = await import("@anomaly/tear/mbt");
const { choice, expect, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createMember,
  createTestCategory,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  randomLowerString,
  translated,
} = await import("../utils/helper");
const { levelDrift, listingDrift, usageDrift } = await import(
  "../utils/drift"
);
const { and, asc, eq, like, sql } = await import("drizzle-orm");
const {
  inventoryLevelTable,
  inventoryTable,
  locationTable,
  productListingTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} = await import("../../drizzle/schema");

await mockStripe();
await mockUtapi();

const cumin = `${import.meta.dir}/../public/cumin.webp`;
const CAP = 10_000;
const MAX_STOCK = 1_000_000_000_000;
const SEEDED_CAP_PRODUCTS = CAP - 4;
const SEEDED_ROUTE_PRODUCTS = 4;
const STATE_NAMES = ["out", "low", "in"] as const;
const CAP_ACTION_LIMIT = 7;
const LEVEL_ACTION_LIMIT = 7;

let trialSequence = 0;

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed < 0n ? -seed : seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const scenarioOf = (seed: bigint): 0 | 1 | 2 => {
  const rest = seed < 0n ? -seed : seed;
  const bucket = Number(rest % 5n);
  if (bucket === 0) {
    return 0;
  }
  return bucket === 2 || bucket === 4 ? 2 : 1;
};

const codeOf = (error: unknown): string | null => {
  if (!error || typeof error !== "object") {
    return null;
  }
  const value = "value" in error ? error.value : undefined;
  if (value && typeof value === "object" && "code" in value) {
    const code = value.code;
    return typeof code === "string" ? code : null;
  }
  return null;
};

interface CountedSnap {
  count: number;
  more: boolean;
}

interface FacetsSnap {
  category: Record<string, CountedSnap>;
  kind: {
    ALL: CountedSnap;
    SINGLE: CountedSnap;
    BUNDLE: CountedSnap;
  };
  preparing: boolean;
  stats: {
    all: CountedSnap;
    published: CountedSnap;
    draft: CountedSnap;
    low: CountedSnap;
    out: CountedSnap;
  };
  status: {
    ALL: CountedSnap;
    PUBLISHED: CountedSnap;
    DRAFT: CountedSnap;
    ARCHIVED: CountedSnap;
  };
  stock: {
    low: CountedSnap;
    out: CountedSnap;
    untracked: CountedSnap;
  };
}

interface InventoryFacetsSnap {
  openOrders: number;
  owner: { shared: number; product: number };
  reserved: number;
  restock: { out: number; low: number };
  sale: { selling: number; idle: number };
  state: { all: number; out: number; low: number };
  unused: number;
}

interface InventoryRowSnap {
  id: string;
  lowStockAt: number;
  name: string;
  quantity: number;
  reserved: number;
  selling: boolean;
  state: string;
}

interface DbStockRow {
  id: string;
  level: number;
  lowStockAt: number;
  maxPerUnit: number | null;
  minPerUnit: number | null;
  name: string;
  onHand: number;
  productId: string | null;
  reserved: number;
  selling: boolean;
  urgency: number;
}

interface DbLevelRow {
  inventoryId: string;
  locationId: string;
  onHand: number;
  reserved: number;
}

interface CapDbSnap {
  archived: number;
  bundle: number;
  draft: number;
  listings: number;
  low: number;
  mismatch: number;
  otherCategory: number;
  out: number;
  outArchived: number;
  outBundle: number;
  outCategory: number;
  outDraft: number;
  outPublished: number;
  outSingle: number;
  published: number;
  total: number;
  untracked: number;
}

interface DriftsSnap {
  level: string[];
  listing: string[];
  usage: string[];
}

interface CapSnap {
  alive: string[];
  categoryId: string;
  db: CapDbSnap;
  drifts: { level: string[] };
  filtered: FacetsSnap | null;
  plain: FacetsSnap | null;
  scenario: 0;
  searched: FacetsSnap | null;
  statuses: { filtered: number; plain: number; searched: number };
}

interface LevelSnap {
  dbLevels: DbLevelRow[];
  dbRows: DbStockRow[];
  drifts: DriftsSnap;
  facets: InventoryFacetsSnap | null;
  firstLocationId: string;
  listLevel: InventoryRowSnap[];
  listName: InventoryRowSnap[];
  locFacets: InventoryFacetsSnap | null;
  locId: string | null;
  locList: InventoryRowSnap[];
  page: InventoryRowSnap[];
  prefix: string;
  principalId: string;
  scenario: 1 | 2;
  statuses: {
    facets: number;
    listLevel: number;
    listName: number;
    locFacets: number | null;
    locList: number | null;
    page: number;
  };
  stockIds: string[];
}

type Snap = CapSnap | LevelSnap;

interface Reply {
  code: string | null;
  facets?: FacetsSnap | null;
  filteredFacets?: FacetsSnap | null;
  ids?: string[];
  inventoryFacets?: InventoryFacetsSnap | null;
  kind: string;
  lengths?: number[];
  lowStockAt?: number;
  quantity?: number;
  rows?: InventoryRowSnap[];
  searchFacets?: FacetsSnap | null;
  searchFilteredFacets?: FacetsSnap | null;
  status: number;
  statuses?: number[];
}

interface Trial {
  alive: string[];
  categoryId: string;
  cookie: string;
  counter: number;
  inventories: ReturnType<typeof treaty<typeof inventoryRouter>>;
  locations: ReturnType<typeof treaty<typeof locationRouter>>;
  locId: string | null;
  organizationId: string;
  prefix: string;
  principalId: string;
  products: ReturnType<typeof treaty<typeof productsRouter>>;
  scenario: 0 | 1 | 2;
  suffix: string;
  word: string;
}

type Act =
  | { op: "capCreate" }
  | { op: "capDelete"; id: string }
  | { op: "capFacets" }
  | { op: "capList" }
  | { op: "createStock"; lowStockAt: number; quantity: number }
  | { op: "deleteStock"; id: string }
  | {
      op: "adjustStock";
      delta: number;
      id: string;
      locationId?: string;
    }
  | {
      op: "countStock";
      count: number;
      id: string;
      locationId?: string;
    }
  | { op: "changeLowStockAt"; id: string; lowStockAt: number }
  | { op: "transferStock"; from: string; id: string; quantity: number; to: string }
  | { op: "readLevels" }
  | { op: "readLevelsAtLocation" };

const asFacets = (data: unknown): FacetsSnap | null =>
  data && typeof data === "object" ? (data as FacetsSnap) : null;

const asInventoryFacets = (data: unknown): InventoryFacetsSnap | null =>
  data && typeof data === "object" ? (data as InventoryFacetsSnap) : null;

const idsOf = (data: unknown): string[] => {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((row) => {
    if (!row || typeof row !== "object" || !("id" in row)) {
      return [];
    }
    const id = row.id;
    return typeof id === "string" ? [id] : [];
  });
};

const inventoryRowsOf = (data: unknown): InventoryRowSnap[] => {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.flatMap((row): InventoryRowSnap[] => {
    if (!row || typeof row !== "object") {
      return [];
    }
    const value = row as Record<string, unknown>;
    if (
      typeof value.id !== "string" ||
      typeof value.name !== "string" ||
      typeof value.state !== "string" ||
      typeof value.quantity !== "number" ||
      typeof value.reserved !== "number" ||
      typeof value.lowStockAt !== "number" ||
      typeof value.selling !== "boolean"
    ) {
      return [];
    }
    return [
      {
        id: value.id,
        name: value.name,
        state: value.state,
        quantity: value.quantity,
        reserved: value.reserved,
        lowStockAt: value.lowStockAt,
        selling: value.selling,
      },
    ];
  });
};

const urgencyFor = (
  left: number,
  lowStockAt: number,
  minPerUnit: number | null,
  maxPerUnit: number | null,
) => {
  if (left < (minPerUnit ?? 1)) {
    return 0;
  }
  if (left <= lowStockAt || left < (maxPerUnit ?? 0)) {
    return 1;
  }
  return 2;
};

const levelFor = (
  left: number,
  lowStockAt: number,
  maxPerUnit: number | null,
) => left / Math.max(lowStockAt, (maxPerUnit ?? 1) - 1, 1);

const stateName = (urgency: number) => STATE_NAMES[urgency] ?? "out";

interface RankedStock {
  id: string;
  left: number;
  level: number;
  lowStockAt: number;
  name: string;
  reserved: number;
  selling: boolean;
  urgency: number;
}

const byLevel = (a: RankedStock, b: RankedStock) =>
  a.urgency - b.urgency ||
  a.level - b.level ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byName = (a: RankedStock, b: RankedStock) =>
  a.urgency - b.urgency ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const rowSnapOf = (stock: RankedStock, locationLeft?: number): InventoryRowSnap => ({
  id: stock.id,
  name: stock.name,
  state: stateName(stock.urgency),
  quantity: locationLeft ?? stock.left,
  reserved: stock.reserved,
  lowStockAt: stock.lowStockAt,
  selling: stock.selling,
});

const capped = (value: number): CountedSnap =>
  value > CAP ? { count: CAP, more: true } : { count: Math.max(value, 0), more: false };

const capFacetsOf = (db: CapDbSnap, categoryId: string): FacetsSnap => {
  const all = capped(db.total);
  const published = capped(db.published);
  const draft = capped(db.draft);
  const archived = capped(db.archived);
  const low = capped(db.low);
  const out = capped(db.out);
  const untracked = capped(db.untracked);
  return {
    status: { ALL: all, PUBLISHED: published, DRAFT: draft, ARCHIVED: archived },
    kind: {
      ALL: capped(db.total),
      SINGLE: capped(db.total - db.bundle),
      BUNDLE: capped(db.bundle),
    },
    stock: { low, out, untracked },
    category: db.total > 0 ? { [categoryId]: all } : {},
    stats: { all, published, draft, low, out },
    preparing: false,
  };
};

const untrackedFacetsOf = (db: CapDbSnap, categoryId: string): FacetsSnap => {
  const all = capped(db.total);
  const published = capped(db.published);
  const draft = capped(db.draft);
  const archived = capped(db.archived);
  const low = capped(db.low);
  const out = capped(db.out);
  const untracked = capped(db.untracked);
  return {
    status: { ALL: all, PUBLISHED: published, DRAFT: draft, ARCHIVED: archived },
    kind: {
      ALL: capped(db.total),
      SINGLE: capped(db.total - db.bundle),
      BUNDLE: capped(db.bundle),
    },
    stock: { low, out, untracked },
    category: db.total > 0 ? { [categoryId]: all } : {},
    stats: { all, published, draft, low, out },
    preparing: false,
  };
};

const checkCounted = (counted: CountedSnap, name: string) => {
  assert(
    Number.isInteger(counted.count) &&
      counted.count >= 0 &&
      counted.count <= CAP,
    `${name}-range`,
    JSON.stringify(counted),
  );
  assert(typeof counted.more === "boolean", `${name}-boolean`, JSON.stringify(counted));
  assert(
    !counted.more || counted.count === CAP,
    `${name}-more-at-cap`,
    JSON.stringify(counted),
  );
};

const checkFacetsCapShape = (facets: FacetsSnap, label: string) => {
  const statusEntries = Object.entries(facets.status);
  const kindEntries = Object.entries(facets.kind);
  const stockEntries = Object.entries(facets.stock);
  const statsEntries = Object.entries(facets.stats);
  for (const [key, value] of [
    ...statusEntries,
    ...kindEntries,
    ...stockEntries,
    ...statsEntries,
    ...Object.entries(facets.category),
  ]) {
    checkCounted(value, `${label}-${key}`);
  }
  assert(facets.preparing === false, `${label}-preparing`, JSON.stringify(facets));
};

const checkCapPlainShape = (facets: FacetsSnap, label: string) => {
  checkFacetsCapShape(facets, label);
  const all = facets.status.ALL;
  assert(
    facets.status.DRAFT.count === all.count &&
      facets.status.DRAFT.more === all.more,
    `${label}-draft-all`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.status.PUBLISHED.count === 0 && !facets.status.PUBLISHED.more,
    `${label}-published-zero`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.status.ARCHIVED.count === 0 && !facets.status.ARCHIVED.more,
    `${label}-archived-zero`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.kind.SINGLE.count === facets.kind.ALL.count &&
      facets.kind.SINGLE.more === facets.kind.ALL.more,
    `${label}-single-all`,
    JSON.stringify(facets.kind),
  );
  assert(
    facets.kind.BUNDLE.count === 0 && !facets.kind.BUNDLE.more,
    `${label}-bundle-zero`,
    JSON.stringify(facets.kind),
  );
  assert(
    facets.stock.low.count === 0 && !facets.stock.low.more,
    `${label}-low-zero`,
    JSON.stringify(facets.stock),
  );
  assert(
    facets.stock.untracked.count === all.count &&
      facets.stock.untracked.more === all.more,
    `${label}-untracked-all`,
    JSON.stringify(facets.stock),
  );
  assert(
    facets.stats.all.count === all.count && facets.stats.all.more === all.more,
    `${label}-stats-all`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.draft.count === all.count &&
      facets.stats.draft.more === all.more,
    `${label}-stats-draft`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.published.count === 0 && !facets.stats.published.more,
    `${label}-stats-published-zero`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.low.count === 0 && !facets.stats.low.more,
    `${label}-stats-low-zero`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.out.count === facets.stock.out.count &&
      facets.stats.out.more === facets.stock.out.more,
    `${label}-stats-out`,
    JSON.stringify({ stats: facets.stats, stock: facets.stock }),
  );
  const entries = Object.entries(facets.category);
  const inCategory = entries[0]?.[1];
  assert(
    entries.length === 1 &&
      inCategory !== undefined &&
      inCategory.count === all.count &&
      inCategory.more === all.more,
    `${label}-category-all`,
    JSON.stringify(facets.category),
  );
};

const checkCapFilteredShape = (facets: FacetsSnap, label: string) => {
  checkFacetsCapShape(facets, label);
  const all = facets.status.DRAFT;
  assert(
    facets.status.ALL.count === all.count && facets.status.ALL.more === all.more,
    `${label}-status-all`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.status.PUBLISHED.count === 0 && !facets.status.PUBLISHED.more,
    `${label}-published-zero`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.status.ARCHIVED.count === 0 && !facets.status.ARCHIVED.more,
    `${label}-archived-zero`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.kind.SINGLE.count === all.count &&
      facets.kind.SINGLE.more === all.more &&
      facets.kind.ALL.count === all.count &&
      facets.kind.ALL.more === all.more,
    `${label}-kind-all`,
    JSON.stringify(facets.kind),
  );
  assert(
    facets.kind.BUNDLE.count === 0 && !facets.kind.BUNDLE.more,
    `${label}-bundle-zero`,
    JSON.stringify(facets.kind),
  );
  assert(
    facets.stock.low.count === 0 && !facets.stock.low.more,
    `${label}-low-zero`,
    JSON.stringify(facets.stock),
  );
  assert(
    facets.stock.untracked.count === all.count &&
      facets.stock.untracked.more === all.more,
    `${label}-untracked-all`,
    JSON.stringify({ stock: facets.stock, status: facets.status }),
  );
  assert(
    facets.stats.all.count === all.count &&
      facets.stats.all.more === all.more &&
      facets.stats.draft.count === all.count &&
      facets.stats.draft.more === all.more,
    `${label}-stats-all`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.published.count === 0 && !facets.stats.published.more,
    `${label}-stats-published-zero`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.low.count === 0 && !facets.stats.low.more,
    `${label}-stats-low-zero`,
    JSON.stringify(facets.stats),
  );
  assert(
    facets.stats.out.count === facets.stock.out.count &&
      facets.stats.out.more === facets.stock.out.more,
    `${label}-stats-out`,
    JSON.stringify({ stats: facets.stats, stock: facets.stock }),
  );
  const entries = Object.entries(facets.category);
  const inCategory = entries[0]?.[1];
  assert(
    entries.length === 1 &&
      inCategory !== undefined &&
      inCategory.count === all.count &&
      inCategory.more === all.more,
    `${label}-category-all`,
    JSON.stringify(facets.category),
  );
};

const linkProductToStock = async (
  productsApi: ReturnType<typeof treaty<typeof productsRouter>>,
  categoryId: string,
  prefix: string,
  label: string,
  inventoryId: string,
  quantityPerUnit: number,
) => {
  const { data, error } = await productsApi.products.post({
    translations: translated(`${prefix} kit ${label}`, "stock level fixture"),
    status: "DRAFT",
    categoryId,
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices: [],
        attributeValueIds: [],
        stock: [{ inventoryId, quantityPerUnit }],
      },
    ],
  });
  if (error || !data) {
    throw new Error(`fixture link ${label}: ${JSON.stringify(error)}`);
  }
  return data.id;
};

const capDbOf = async (organizationId: string, categoryId: string) => {
  const [row] = await testDb.db
    .select({
      total: sql<number>`(count(${productTable.id}))::int`,
      listings: sql<number>`(count(${productListingTable.productId}))::int`,
      draft: sql<number>`(count(*) filter (where ${productTable.status} = 'DRAFT'))::int`,
      published: sql<number>`(count(*) filter (where ${productTable.status} = 'PUBLISHED'))::int`,
      archived: sql<number>`(count(*) filter (where ${productTable.status} = 'ARCHIVED'))::int`,
      bundle: sql<number>`(count(*) filter (where ${productTable.kind} = 'BUNDLE'))::int`,
      low: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'low'))::int`,
      out: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out'))::int`,
      untracked: sql<number>`(count(*) filter (where ${productListingTable.stockCount} = 0))::int`,
      otherCategory: sql<number>`(count(*) filter (where ${productTable.categoryId} is distinct from ${categoryId}))::int`,
      mismatch: sql<number>`(count(*) filter (where ${productListingTable.productId} is null or ((${productListingTable.stockState} = 'in') is distinct from (${productListingTable.variantCount} = 1)) or ${productListingTable.stockCount} <> 0 or ${productListingTable.stockDimension} is not null or ${productListingTable.totalStock} is not null or ${productListingTable.stockRatio} is not null))::int`,
      outDraft: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.status} = 'DRAFT'))::int`,
      outPublished: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.status} = 'PUBLISHED'))::int`,
      outArchived: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.status} = 'ARCHIVED'))::int`,
      outSingle: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.kind} = 'SINGLE'))::int`,
      outBundle: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.kind} = 'BUNDLE'))::int`,
      outCategory: sql<number>`(count(*) filter (where ${productListingTable.stockState} = 'out' and ${productTable.categoryId} = ${categoryId}))::int`,
    })
    .from(productTable)
    .leftJoin(
      productListingTable,
      eq(productListingTable.productId, productTable.id),
    )
    .where(eq(productTable.organizationId, organizationId));
  return { ...row } as CapDbSnap;
};

const openCapTrial = async (suffix: string): Promise<Trial> => {
  const member = await createMember(testDb);
  const products = treaty(productsRouter, {
    headers: { cookie: member.cookie },
  });
  const inventories = treaty(inventoryRouter, {
    headers: { cookie: member.cookie },
  });
  const locations = treaty(locationRouter, {
    headers: { cookie: member.cookie },
  });
  const category = await createTestCategory({
    testDb,
    organizationId: member.organizationId,
  });
  const word = `${randomLowerString(4)}${suffix}`;
  const seededIds = Array.from({ length: SEEDED_CAP_PRODUCTS }, () =>
    Bun.randomUUIDv7(),
  );
  const seededNames = Array.from(
    { length: SEEDED_CAP_PRODUCTS },
    (_, index) => `${word} ${lettersOf(index)}`,
  );
  const alive = Array.from({ length: SEEDED_ROUTE_PRODUCTS }, () =>
    Bun.randomUUIDv7(),
  );
  const aliveNames = Array.from(
    { length: SEEDED_ROUTE_PRODUCTS },
    (_, index) => `${word} seed ${lettersOf(index)}`,
  );
  const allIds = [...seededIds, ...alive];
  const allNames = [...seededNames, ...aliveNames];
  const seededRows = sql`unnest(${pgArray(seededIds)}::uuid[], ${pgArray(seededNames)}::text[]) as added(id, name)`;
  const aliveRows = sql`unnest(${pgArray(alive)}::uuid[], ${pgArray(aliveNames)}::text[]) as added(id, name)`;
  const allRows = sql`unnest(${pgArray(allIds)}::uuid[], ${pgArray(allNames)}::text[]) as added(id, name)`;
  await testDb.db.transaction(async (tx) => {
    await tx.execute(
      sql`insert into ${productTable} ("id", "organizationId", "status", "categoryId") select id, ${member.organizationId}, 'DRAFT', ${category.id} from ${allRows}`,
    );
    await tx.execute(
      sql`insert into ${productTranslationTable} ("productId", "organizationId", "locale", "name", "slug", "description", "c_searchConfig") select id, ${member.organizationId}, ${LOCALE}, name, name, '', ${LANGUAGES[LOCALE]}::regconfig from ${allRows}`,
    );
    await tx.execute(
      sql`insert into ${productListingTable} ("productId", "organizationId", "stockState", "stockCount", "variantCount") select id, ${member.organizationId}, 'out', 0, 0 from ${seededRows}`,
    );
    await tx.execute(
      sql`insert into ${productListingTable} ("productId", "organizationId", "stockState", "stockCount", "variantCount") select id, ${member.organizationId}, 'in', 0, 1 from ${aliveRows}`,
    );
    await tx.insert(productVariantTable).values(
      alive.map((productId) => ({
        id: Bun.randomUUIDv7(),
        productId,
        organizationId: member.organizationId,
      })),
    );
  });
  await testDb.db.execute(
    sql`analyze ${productTable}, ${productListingTable}, ${productTranslationTable}, ${productVariantTable}`,
  );
  return {
    scenario: 0,
    suffix,
    organizationId: member.organizationId,
    cookie: member.cookie,
    categoryId: category.id,
    word,
    prefix: "",
    alive,
    counter: 0,
    products,
    inventories,
    locations,
    principalId: "",
    locId: null,
  };
};

const openLevelTrial = async (
  suffix: string,
  scenario: 1 | 2,
): Promise<Trial> => {
  const member = await createMember(testDb);
  const products = treaty(productsRouter, {
    headers: { cookie: member.cookie },
  });
  const inventories = treaty(inventoryRouter, {
    headers: { cookie: member.cookie },
  });
  const locations = treaty(locationRouter, {
    headers: { cookie: member.cookie },
  });
  const category = await createTestCategory({
    testDb,
    organizationId: member.organizationId,
  });
  const prefix = `stock ${suffix}`;
  const startLocations = await locations.locations.get();
  const start = startLocations.data?.find(({ name }) => name === "Principal");
  const principalId = start?.id ?? startLocations.data?.[0]?.id;
  if (!principalId) {
    throw new Error(`no initial location: ${JSON.stringify(startLocations.error)}`);
  }
  const loc =
    scenario === 2
      ? await locations.locations.post({ name: `second ${suffix}` })
      : undefined;
  if (scenario === 2 && (loc?.error || !loc?.data)) {
    throw new Error(`second location: ${JSON.stringify(loc?.error)}`);
  }
  const locId = scenario === 2 && loc?.data ? loc.data.id : null;
  const fixtures = [
    { label: "alpha", quantity: 0, lowStockAt: 5 },
    { label: "bravo", quantity: 2, lowStockAt: 20 },
    { label: "charlie", quantity: 50, lowStockAt: 100 },
    { label: "delta", quantity: 50, lowStockAt: 5 },
    { label: "echo", quantity: 30, lowStockAt: 5 },
    { label: "foxtrot", quantity: 4, lowStockAt: 100 },
    { label: "golf", quantity: 1, lowStockAt: 4 },
    { label: "hotel", quantity: 2, lowStockAt: 8 },
    { label: "india", quantity: MAX_STOCK, lowStockAt: MAX_STOCK },
  ];
  const created = await Promise.all(
    fixtures.map(async ({ label, quantity, lowStockAt }) => {
      const { data, error } = await inventories.inventories.post({
        name: `${prefix} ${label}`,
        dimension: "COUNT",
        quantity,
        lowStockAt,
      });
      if (error || !data) {
        throw new Error(`fixture stock ${label}: ${JSON.stringify(error)}`);
      }
      return { label, id: data.id };
    }),
  );
  const stockId = (label: string) => {
    const found = created.find((item) => item.label === label);
    if (!found) {
      throw new Error(`missing fixture stock ${label}`);
    }
    return found.id;
  };
  await Promise.all([
    linkProductToStock(
      products,
      category.id,
      prefix,
      "one",
      stockId("echo"),
      1,
    ),
    linkProductToStock(
      products,
      category.id,
      prefix,
      "many",
      stockId("echo"),
      101,
    ),
    linkProductToStock(
      products,
      category.id,
      prefix,
      "five",
      stockId("foxtrot"),
      5,
    ),
  ]);
  return {
    scenario,
    suffix,
    organizationId: member.organizationId,
    cookie: member.cookie,
    categoryId: category.id,
    word: "",
    prefix,
    alive: [],
    counter: 0,
    products,
    inventories,
    locations,
    principalId,
    locId,
  };
};

const driftSnaps = async () => {
  const [level, usage, listing] = await Promise.all([
    levelDrift(testDb),
    usageDrift(testDb),
    listingDrift(testDb),
  ]);
  return { level, usage, listing };
};

const observeCap = async (trial: Trial): Promise<CapSnap> => {
  const [plain, searched, filtered, db, level] = await Promise.all([
    trial.products.products.facets.get({ query: { locale: LOCALE } }),
    trial.products.products.facets.get({
      query: { locale: LOCALE, name: trial.word },
    }),
    trial.products.products.facets.get({
      query: { locale: LOCALE, stock: "untracked" },
    }),
    capDbOf(trial.organizationId, trial.categoryId),
    levelDrift(testDb),
  ]);
  return {
    scenario: 0,
    categoryId: trial.categoryId,
    alive: [...trial.alive].toSorted(),
    db,
    plain: asFacets(plain.data),
    searched: asFacets(searched.data),
    filtered: asFacets(filtered.data),
    statuses: {
      plain: Number(plain.status),
      searched: Number(searched.status),
      filtered: Number(filtered.status),
    },
    drifts: { level },
  };
};

const observeLevels = async (
  trial: Trial,
  scenario: 1 | 2,
): Promise<LevelSnap> => {
  const query = { name: trial.prefix };
  const locQuery =
    trial.scenario === 2 && trial.locId
      ? { name: trial.prefix, locationId: trial.locId, sortBy: "level" as const, take: 100 }
      : undefined;
  const locFacetQuery =
    trial.scenario === 2 && trial.locId
      ? { name: trial.prefix, locationId: trial.locId }
      : undefined;
  const [
    listLevel,
    listName,
    page,
    facets,
    locList,
    locFacets,
    dbRowsRaw,
    dbLevels,
    firstLoc,
    drifts,
  ] = await Promise.all([
      trial.inventories.inventories.get({
        query: { ...query, sortBy: "level", take: 100 },
      }),
      trial.inventories.inventories.get({ query: { ...query, take: 100 } }),
      trial.inventories.inventories.get({
        query: { ...query, sortBy: "level", skip: 1, take: 2 },
      }),
      trial.inventories.inventories.facets.get({ query }),
      locQuery
        ? trial.inventories.inventories.get({ query: locQuery })
        : Promise.resolve({ data: undefined, status: 0 }),
      locFacetQuery
        ? trial.inventories.inventories.facets.get({ query: locFacetQuery })
        : Promise.resolve({ data: undefined, status: 0 }),
      testDb.db
        .select({
          id: inventoryTable.id,
          name: inventoryTable.name,
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
          lowStockAt: inventoryTable.lowStockAt,
          minPerUnit: inventoryTable.minPerUnit,
          maxPerUnit: inventoryTable.maxPerUnit,
          urgency: inventoryTable.urgency,
          level: inventoryTable.level,
          productId: inventoryTable.productId,
          selling: inventoryTable.selling,
        })
        .from(inventoryTable)
        .where(
          and(
            eq(inventoryTable.organizationId, trial.organizationId),
            like(inventoryTable.name, `${trial.prefix}%`),
          ),
        ),
      testDb.db
        .select({
          inventoryId: inventoryLevelTable.inventoryId,
          locationId: inventoryLevelTable.locationId,
          onHand: inventoryLevelTable.onHand,
          reserved: inventoryLevelTable.reserved,
        })
        .from(inventoryLevelTable)
        .where(eq(inventoryLevelTable.organizationId, trial.organizationId)),
      testDb.db
        .select({ id: locationTable.id })
        .from(locationTable)
        .where(eq(locationTable.organizationId, trial.organizationId))
        .orderBy(asc(locationTable.createdAt), asc(locationTable.id))
        .limit(1),
      driftSnaps(),
    ]);
  const dbRows = dbRowsRaw.toSorted((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const sortedLevels = dbLevels.toSorted((a, b) =>
    a.locationId === b.locationId
      ? a.inventoryId < b.inventoryId
        ? -1
        : a.inventoryId > b.inventoryId
          ? 1
          : 0
      : a.locationId < b.locationId
        ? -1
        : 1,
  );
  return {
    scenario,
    prefix: trial.prefix,
    principalId: trial.principalId,
    locId: trial.locId,
    firstLocationId: firstLoc[0]?.id ?? trial.principalId,
    stockIds: dbRows.map(({ id }) => id),
    listLevel: inventoryRowsOf(listLevel.data),
    listName: inventoryRowsOf(listName.data),
    page: inventoryRowsOf(page.data),
    locList: locQuery ? inventoryRowsOf(locList.data) : [],
    locFacets: asInventoryFacets(locFacets.data),
    facets: asInventoryFacets(facets.data),
    statuses: {
      listLevel: Number(listLevel.status),
      listName: Number(listName.status),
      page: Number(page.status),
      facets: Number(facets.status),
      locList: locQuery ? Number(locList.status) : null,
      locFacets: locFacetQuery ? Number(locFacets.status) : null,
    },
    dbRows,
    dbLevels: sortedLevels,
    drifts,
  };
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const current = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(current)}`;
    const scenario = scenarioOf(ctx.seed);
    if (scenario === 0) {
      return await openCapTrial(suffix);
    }
    return await openLevelTrial(suffix, scenario);
  },
  act: async (trial, action) => {
    if (action.op === "capCreate") {
      const label = `add ${lettersOf(trial.counter)}`;
      trial.counter += 1;
      const name = `${trial.word} ${label}`;
      const { data, error, status } = await trial.products.products.post({
        translations: translated(name, "capped counter action"),
        status: "DRAFT",
        categoryId: trial.categoryId,
        images: [{ position: 0, file: file(cumin) }],
        variants: [
          {
            prices: [],
            attributeValueIds: [],
            stock: null,
          },
        ],
      });
      if (data?.id) {
        trial.alive.push(data.id);
      }
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
        ids: data?.id ? [data.id] : [],
      };
    }
    if (action.op === "capDelete") {
      const { error, status } = await trial.products
        .products({ id: action.id })
        .delete();
      if (Number(status) === 200) {
        trial.alive = trial.alive.filter((id) => id !== action.id);
      }
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "capFacets") {
      const [plain, searched, filtered, searchFiltered] = await Promise.all([
        trial.products.products.facets.get({ query: { locale: LOCALE } }),
        trial.products.products.facets.get({
          query: { locale: LOCALE, name: trial.word },
        }),
        trial.products.products.facets.get({
          query: { locale: LOCALE, stock: "untracked" },
        }),
        trial.products.products.facets.get({
          query: { locale: LOCALE, name: trial.word, stock: "untracked" },
        }),
      ]);
      return {
        kind: action.op,
        status: Number(plain.status),
        code:
          codeOf(plain.error) ??
          codeOf(searched.error) ??
          codeOf(filtered.error) ??
          codeOf(searchFiltered.error),
        statuses: [
          Number(plain.status),
          Number(searched.status),
          Number(filtered.status),
          Number(searchFiltered.status),
        ],
        facets: asFacets(plain.data),
        searchFacets: asFacets(searched.data),
        filteredFacets: asFacets(filtered.data),
        searchFilteredFacets: asFacets(searchFiltered.data),
      };
    }
    if (action.op === "capList") {
      const [deep, deeper, fractional, zeroTake, hundred] = await Promise.all([
        trial.products.products.get({ query: { locale: LOCALE, skip: CAP } }),
        trial.products.products.get({
          query: { locale: LOCALE, skip: CAP + 1 } as never,
        }),
        trial.products.products.get({
          query: { locale: LOCALE, skip: 1.5 } as never,
        }),
        trial.products.products.get({
          query: { locale: LOCALE, take: 0 } as never,
        }),
        trial.products.products.get({
          query: { locale: LOCALE, take: 100 },
        }),
      ]);
      const deepIds = idsOf(deep.data);
      const hundredIds = idsOf(hundred.data);
      return {
        kind: action.op,
        status: Number(deep.status),
        code: codeOf(deep.error),
        statuses: [
          Number(deep.status),
          Number(deeper.status),
          Number(fractional.status),
          Number(zeroTake.status),
          Number(hundred.status),
        ],
        lengths: [deepIds.length, hundredIds.length],
        ids: hundredIds,
      };
    }
    if (action.op === "createStock") {
      const label = `made ${lettersOf(trial.counter)}`;
      trial.counter += 1;
      const { data, error, status } = await trial.inventories.inventories.post({
        name: `${trial.prefix} ${label}`,
        dimension: "COUNT",
        quantity: action.quantity,
        lowStockAt: action.lowStockAt,
      });
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
        quantity: data ? data.quantity : undefined,
        lowStockAt: data ? data.lowStockAt : undefined,
      };
    }
    if (action.op === "deleteStock") {
      const { error, status } = await trial.inventories
        .inventories({ id: action.id })
        .delete();
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "adjustStock") {
      const { error, status } = await trial.inventories
        .inventories({ id: action.id })
        .patch({
          adjust: action.delta,
          ...(action.locationId ? { locationId: action.locationId } : {}),
        });
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "countStock") {
      const { error, status } = await trial.inventories
        .inventories({ id: action.id })
        .patch({
          count: action.count,
          ...(action.locationId ? { locationId: action.locationId } : {}),
        });
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "changeLowStockAt") {
      const { error, status } = await trial.inventories
        .inventories({ id: action.id })
        .patch({ lowStockAt: action.lowStockAt });
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "transferStock") {
      const { error, status } = await trial.inventories
        .inventories({ id: action.id })
        .transfers.post({
          from: action.from,
          to: action.to,
          quantity: action.quantity,
        });
      return {
        kind: action.op,
        status: Number(status),
        code: codeOf(error),
      };
    }
    if (action.op === "readLevels") {
      const query = { name: trial.prefix };
      const [list, facets, skipMax, skipOver, fractional, zeroTake, overTake] =
        await Promise.all([
          trial.inventories.inventories.get({
            query: { ...query, sortBy: "level", take: 100 },
          }),
          trial.inventories.inventories.facets.get({ query }),
          trial.inventories.inventories.get({
            query: { ...query, skip: CAP },
          }),
          trial.inventories.inventories.get({
            query: { ...query, skip: CAP + 1 } as never,
          }),
          trial.inventories.inventories.get({
            query: { ...query, skip: 1.5 } as never,
          }),
          trial.inventories.inventories.get({
            query: { ...query, take: 0 } as never,
          }),
          trial.inventories.inventories.get({
            query: { ...query, take: 101 } as never,
          }),
        ]);
      return {
        kind: action.op,
        status: Number(list.status),
        code: codeOf(list.error),
        rows: inventoryRowsOf(list.data),
        inventoryFacets: asInventoryFacets(facets.data),
        statuses: [
          Number(skipMax.status),
          Number(skipOver.status),
          Number(fractional.status),
          Number(zeroTake.status),
          Number(overTake.status),
        ],
        lengths: [idsOf(skipMax.data).length],
      };
    }
    const locationId = trial.locId ?? trial.principalId;
    const { data, error, status } = await trial.inventories.inventories.get({
      query: {
        name: trial.prefix,
        locationId,
        sortBy: "level",
        take: 100,
      },
    });
    return {
      kind: action.op,
      status: Number(status),
      code: codeOf(error),
      rows: inventoryRowsOf(data),
    };
  },
  observe: async (trial) =>
    trial.scenario === 0
      ? await observeCap(trial)
      : await observeLevels(trial, trial.scenario),
  close: async (trial) => {
    await testDb.db.transaction(async (tx) => {
      await tx
        .delete(productTable)
        .where(eq(productTable.organizationId, trial.organizationId));
      await tx
        .delete(inventoryTable)
        .where(eq(inventoryTable.organizationId, trial.organizationId));
    });
  },
});

const capChoices = (s: CapSnap, step: number): Choice<Act>[] => {
  if (step >= CAP_ACTION_LIMIT) {
    return [];
  }
  const acts: Choice<Act>[] = [];
  const above = s.db.total > CAP;
  const createWeight = above ? 1 : 10 + s.alive.length * 2;
  const deleteWeight = above ? 5 : 1;
  acts.push(choice<Act>({ op: "capCreate" }, createWeight));
  for (const id of s.alive) {
    acts.push(choice<Act>({ op: "capDelete", id }, deleteWeight));
  }
  acts.push(choice<Act>({ op: "capFacets" }, 4));
  acts.push(choice<Act>({ op: "capList" }, 4));
  return acts;
};

const levelChoices = (s: LevelSnap, step: number): Choice<Act>[] => {
  if (step >= LEVEL_ACTION_LIMIT) {
    return [];
  }
  const acts: Choice<Act>[] = [];
  const shapes = [
    { quantity: 0, lowStockAt: 5 },
    { quantity: 1, lowStockAt: 4 },
    { quantity: 2, lowStockAt: 8 },
    { quantity: 5, lowStockAt: 5 },
    { quantity: 20, lowStockAt: 100 },
    { quantity: 3, lowStockAt: 10 },
  ] as const;
  const shape = shapes[step % shapes.length] ?? shapes[0];
  acts.push(choice<Act>({ op: "createStock", ...shape }, 2));
  const countValue = [0, 3, 7, 13][step % 4] ?? 0;
  const lowValues = [0, 5, 10, 20][step % 4] ?? 5;
  const stockCount = s.stockIds.length;
  const target = (offset: number) =>
    stockCount > 0 ? s.stockIds[(step + offset) % stockCount] : undefined;
  const first = target(0);
  const second = target(1);
  const third = target(2);
  if (first) {
    acts.push(choice<Act>({ op: "deleteStock", id: first }, 1));
    acts.push(choice<Act>({ op: "adjustStock", id: first, delta: 1 }, 2));
    acts.push(
      choice<Act>(
        {
          op: "countStock",
          id: first,
          count: countValue,
          ...(s.scenario === 2 && s.locId ? { locationId: s.locId } : {}),
        },
        2,
      ),
    );
  }
  if (second) {
    acts.push(choice<Act>({ op: "adjustStock", id: second, delta: -1 }, 2));
    acts.push(
      choice<Act>(
        { op: "changeLowStockAt", id: second, lowStockAt: lowValues },
        1,
      ),
    );
    if (s.scenario === 2 && s.locId) {
      acts.push(
        choice<Act>(
          {
            op: "adjustStock",
            id: second,
            delta: 1,
            locationId: s.locId,
          },
          1,
        ),
      );
    }
  }
  if (third) {
    acts.push(
      choice<Act>(
        { op: "changeLowStockAt", id: third, lowStockAt: lowValues },
        1,
      ),
    );
    if (s.scenario === 2 && s.locId) {
      acts.push(
        choice<Act>(
          {
            op: "transferStock",
            id: third,
            from: step % 2 === 0 ? s.principalId : s.locId,
            to: step % 2 === 0 ? s.locId : s.principalId,
            quantity: 1,
          },
          2,
        ),
      );
    }
  }
  acts.push(choice<Act>({ op: "readLevels" }, 3));
  if (s.scenario === 2 && s.locId) {
    acts.push(choice<Act>({ op: "readLevelsAtLocation" }, 2));
  }
  return acts;
};

const checkCap = (s: CapSnap, step: number) => {
  assert(s.statuses.plain === 200, "cap-plain-status", String(s.statuses.plain));
  assert(
    s.statuses.searched === 200,
    "cap-searched-status",
    String(s.statuses.searched),
  );
  assert(
    s.statuses.filtered === 200,
    "cap-filtered-status",
    String(s.statuses.filtered),
  );
  assert(s.plain, "cap-plain-present");
  assert(s.searched, "cap-searched-present");
  assert(s.filtered, "cap-filtered-present");
  assert(
    s.db.otherCategory === 0,
    "cap-db-other-category",
    JSON.stringify(s.db),
  );
  assert(
    s.db.outCategory === s.db.out,
    "cap-db-out-category",
    JSON.stringify(s.db),
  );
  assert(
    s.db.listings === s.db.total,
    "cap-db-listings",
    JSON.stringify(s.db),
  );
  assert(s.db.mismatch === 0, "cap-db-listing-mismatch", JSON.stringify(s.db));
  assert(
    s.db.out === SEEDED_CAP_PRODUCTS,
    "cap-db-out-seeded",
    JSON.stringify(s.db),
  );
  assert(
    s.db.untracked === s.db.total,
    "cap-db-untracked-total",
    JSON.stringify(s.db),
  );
  assert(
    s.db.total === s.db.out + s.alive.length,
    "cap-db-total-alive",
    JSON.stringify(s.db),
  );
  if (step === 0) {
    assert(
      s.db.total === CAP,
      "cap-initial-total",
      `total ${s.db.total}`,
    );
    assert(
      s.alive.length === SEEDED_ROUTE_PRODUCTS,
      "cap-initial-alive",
      JSON.stringify(s.alive),
    );
  }
  assert(
    new Set(s.alive).size === s.alive.length,
    "cap-alive-unique",
    JSON.stringify(s.alive),
  );
  checkCapPlainShape(s.plain, "cap-plain-shape");
  checkCapPlainShape(s.searched, "cap-searched-shape");
  checkCapFilteredShape(s.filtered, "cap-filtered-shape");
  expect(s.plain, "cap-plain-cap").toEqual(
    capFacetsOf(s.db, s.categoryId),
  );
  expect(s.searched, "cap-searched-cap").toEqual(
    capFacetsOf(s.db, s.categoryId),
  );
  expect(s.filtered, "cap-filtered-cap").toEqual(
    untrackedFacetsOf(s.db, s.categoryId),
  );
  expect(s.drifts.level, "cap-level-drift").toEqual([]);
};

const checkFacetsInvariants = (
  facets: InventoryFacetsSnap,
  label: string,
) => {
  for (const [key, value] of [
    ...Object.entries(facets.state),
    ...Object.entries(facets.owner),
    ...Object.entries(facets.sale),
    ...Object.entries(facets.restock),
    ["reserved", facets.reserved],
    ["unused", facets.unused],
    ["openOrders", facets.openOrders],
  ] as const) {
    assert(
      Number.isInteger(value) && value >= 0,
      `${label}-${key}-count`,
      JSON.stringify(facets),
    );
  }
  assert(
    facets.state.all === facets.owner.shared + facets.owner.product,
    `${label}-owner-sum`,
    JSON.stringify(facets),
  );
  assert(
    facets.state.all === facets.sale.selling + facets.sale.idle,
    `${label}-sale-sum`,
    JSON.stringify(facets),
  );
  assert(
    facets.state.out + facets.state.low <= facets.state.all,
    `${label}-state-sum`,
    JSON.stringify(facets),
  );
  assert(
    facets.restock.out <= facets.state.out &&
      facets.restock.low <= facets.state.low,
    `${label}-restock-bound`,
    JSON.stringify(facets),
  );
  assert(
    facets.unused <= facets.owner.shared,
    `${label}-unused-bound`,
    JSON.stringify(facets),
  );
};

const expectedSortedRows = (
  rows: RankedStock[],
  order: (a: RankedStock, b: RankedStock) => number,
) => [...rows].toSorted(order).map((row) => rowSnapOf(row));

const expectedFacetsOf = (
  rows: (RankedStock & DbStockRow)[],
): InventoryFacetsSnap => {
  const out = rows.filter(({ urgency }) => urgency === 0).length;
  const low = rows.filter(({ urgency }) => urgency === 1).length;
  const shared = rows.filter(({ productId }) => productId === null).length;
  const product = rows.length - shared;
  const selling = rows.filter((row) => row.selling).length;
  const unused = rows.filter(
    ({ productId, minPerUnit }) => productId === null && minPerUnit === null,
  ).length;
  const heldReserved = rows.filter(({ reserved }) => reserved > 0).length;
  return {
    state: { all: rows.length, out, low },
    owner: { shared, product },
    sale: { selling, idle: rows.length - selling },
    restock: { out: 0, low: 0 },
    reserved: heldReserved,
    unused,
    openOrders: 0,
  };
};

const checkLevels = (s: LevelSnap) => {
  assert(
    s.statuses.listLevel === 200,
    "levels-list-status",
    String(s.statuses.listLevel),
  );
  assert(
    s.statuses.listName === 200,
    "levels-name-status",
    String(s.statuses.listName),
  );
  assert(s.statuses.page === 200, "levels-page-status", String(s.statuses.page));
  assert(
    s.statuses.facets === 200,
    "levels-facets-status",
    String(s.statuses.facets),
  );
  assert(s.facets, "levels-facets-present");
  assert(s.dbRows.length > 0, "levels-db-rows", String(s.dbRows.length));
  const ranked = s.dbRows.map((row): RankedStock & typeof row => {
    const left = row.onHand - row.reserved;
    const urgency = urgencyFor(
      left,
      row.lowStockAt,
      row.minPerUnit,
      row.maxPerUnit,
    );
    const level = levelFor(left, row.lowStockAt, row.maxPerUnit);
    assert(
      row.reserved >= 0 && row.onHand >= 0 && row.reserved <= row.onHand,
      "levels-db-bounds",
      JSON.stringify(row),
    );
    assert(
      (row.minPerUnit === null) === (row.maxPerUnit === null) &&
        (row.minPerUnit === null ||
          (row.maxPerUnit !== null && row.minPerUnit <= row.maxPerUnit)),
      "levels-db-per-unit",
      JSON.stringify(row),
    );
    assert(
      row.urgency === urgency,
      "levels-db-urgency",
      `${row.id} stored ${row.urgency}, expected ${urgency}`,
    );
    assert(
      Math.abs(row.level - level) <=
        1e-9 * Math.max(1, Math.abs(level)),
      "levels-db-level",
      `${row.id} stored ${row.level}, expected ${level}`,
    );
    return { ...row, left, urgency, level };
  });
  const byLevelOrder = [...ranked].toSorted(byLevel);
  const byNameOrder = [...ranked].toSorted(byName);
  expect(s.listLevel, "levels-level-order").toEqual(
    expectedSortedRows(ranked, byLevel),
  );
  expect(
    s.listName.map(({ id }) => id),
    "levels-name-order",
  ).toEqual(byNameOrder.map(({ id }) => id));
  expect(
    s.page.map(({ id }) => id),
    "levels-page-slice",
  ).toEqual(byLevelOrder.slice(1, 3).map(({ id }) => id));
  expect(s.facets, "levels-facets").toEqual(expectedFacetsOf(ranked));
  checkFacetsInvariants(s.facets, "levels-facets-shape");
  if (s.scenario === 2) {
    assert(s.locId, "levels-loc-id");
    assert(
      s.statuses.locList === 200,
      "levels-loc-status",
      String(s.statuses.locList),
    );
    const locId = s.locId;
    const locLefts = new Map(
      s.dbLevels
        .filter(({ locationId }) => locationId === locId)
        .map(({ inventoryId, onHand, reserved }) => [
          inventoryId,
          { left: onHand - reserved, reserved },
        ]),
    );
    const heldAnywhere = new Set(s.dbLevels.map(({ inventoryId }) => inventoryId));
    const locRanked = ranked.flatMap((row): (RankedStock & DbStockRow)[] => {
      const held = locLefts.get(row.id);
      if (held) {
        return [
          {
            ...row,
            left: held.left,
            urgency: urgencyFor(
              held.left,
              row.lowStockAt,
              row.minPerUnit,
              row.maxPerUnit,
            ),
            level: levelFor(held.left, row.lowStockAt, row.maxPerUnit),
            reserved: held.reserved,
          },
        ];
      }
      if (s.firstLocationId === locId && !heldAnywhere.has(row.id)) {
        return [
          {
            ...row,
            left: 0,
            urgency: urgencyFor(
              0,
              row.lowStockAt,
              row.minPerUnit,
              row.maxPerUnit,
            ),
            level: levelFor(0, row.lowStockAt, row.maxPerUnit),
            reserved: 0,
          },
        ];
      }
      return [];
    });
    expect(s.locList, "levels-loc-order").toEqual(
      expectedSortedRows(locRanked, byLevel),
    );
    assert(
      s.statuses.locFacets === 200,
      "levels-loc-facets-status",
      String(s.statuses.locFacets),
    );
    assert(s.locFacets, "levels-loc-facets-present");
    expect(s.locFacets, "levels-loc-facets").toEqual(
      expectedFacetsOf(locRanked),
    );
    checkFacetsInvariants(s.locFacets, "levels-loc-facets-shape");
  }
  expect(s.drifts.level, "levels-level-drift").toEqual([]);
  expect(s.drifts.usage, "levels-usage-drift").toEqual([]);
  expect(s.drifts.listing, "levels-listing-drift").toEqual([]);
};

const checkReply = (action: Act, reply: Reply) => {
  const { code, status } = reply;
  if (action.op === "capCreate") {
    assert(status === 201, "cap-create-201", `status ${status} ${code ?? ""}`);
    assert(
      (reply.ids?.length ?? 0) === 1,
      "cap-create-id",
      JSON.stringify(reply.ids),
    );
    return;
  }
  if (action.op === "capDelete") {
    if (status === 200) {
      return;
    }
    assert(
      status === 404 && code === "PRODUCT_NOT_FOUND",
      "cap-delete-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "capFacets") {
    assert(
      reply.statuses?.length === 4 &&
        reply.statuses.every((value) => value === 200),
      "cap-facets-200",
      JSON.stringify(reply.statuses),
    );
    assert(reply.facets, "cap-facets-plain");
    assert(reply.searchFacets, "cap-facets-searched");
    assert(reply.filteredFacets, "cap-facets-filtered");
    assert(reply.searchFilteredFacets, "cap-facets-search-filtered");
    checkCapPlainShape(reply.facets, "cap-read-plain");
    checkCapPlainShape(reply.searchFacets, "cap-read-searched");
    checkCapFilteredShape(reply.filteredFacets, "cap-read-filtered");
    checkCapFilteredShape(
      reply.searchFilteredFacets,
      "cap-read-search-filtered",
    );
    return;
  }
  if (action.op === "capList") {
    assert(
      JSON.stringify(reply.statuses) === JSON.stringify([200, 422, 422, 422, 200]),
      "cap-list-statuses",
      JSON.stringify(reply.statuses),
    );
    assert(
      (reply.lengths?.[0] ?? -1) >= 0 && (reply.lengths?.[0] ?? -1) <= 25,
      "cap-list-deep-length",
      JSON.stringify(reply.lengths),
    );
    assert(
      reply.lengths?.[1] === 100,
      "cap-list-hundred-length",
      JSON.stringify(reply.lengths),
    );
    const ids = reply.ids ?? [];
    assert(
      new Set(ids).size === ids.length,
      "cap-list-unique",
      JSON.stringify(ids),
    );
    return;
  }
  if (action.op === "createStock") {
    assert(status === 201, "levels-create-201", `status ${status} ${code ?? ""}`);
    assert(
      reply.quantity === action.quantity &&
        reply.lowStockAt === action.lowStockAt,
      "levels-create-figures",
      JSON.stringify(reply),
    );
    return;
  }
  if (action.op === "deleteStock") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 404 && code === "INVENTORY_NOT_FOUND") ||
        (status === 409 && code === "STOCK_IN_USE"),
      "levels-delete-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "adjustStock") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 404 && code === "INVENTORY_NOT_FOUND") ||
        (status === 409 &&
          (code === "INSUFFICIENT_STOCK" || code === "STOCK_LIMIT_EXCEEDED")),
      "levels-adjust-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "countStock") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 404 && code === "INVENTORY_NOT_FOUND") ||
        (status === 409 &&
          (code === "INSUFFICIENT_STOCK" || code === "STOCK_LIMIT_EXCEEDED")),
      "levels-count-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "changeLowStockAt") {
    if (status === 200) {
      return;
    }
    assert(
      status === 404 && code === "INVENTORY_NOT_FOUND",
      "levels-low-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "transferStock") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 404 && code === "INVENTORY_NOT_FOUND") ||
        (status === 409 && code === "INSUFFICIENT_STOCK"),
      "levels-transfer-refusal",
      `status ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "readLevels") {
    assert(status === 200, "levels-read-200", `status ${status} ${code ?? ""}`);
    const rows = reply.rows ?? [];
    assert(rows.length > 0 && rows.length <= 100, "levels-read-length", String(rows.length));
    assert(
      new Set(rows.map(({ id }) => id)).size === rows.length,
      "levels-read-unique",
      JSON.stringify(rows.map(({ id }) => id)),
    );
    const ranks = rows.map(({ state }) =>
      state === "out" ? 0 : state === "low" ? 1 : 2,
    );
    assert(
      ranks.every((rank, index) => index === 0 || rank >= (ranks[index - 1] ?? 0)),
      "levels-read-state-order",
      JSON.stringify(rows.map(({ id, state }) => [id, state])),
    );
    assert(
      rows.every(
        ({ quantity, reserved, lowStockAt }) =>
          quantity >= 0 && reserved >= 0 && lowStockAt >= 0,
      ),
      "levels-read-bounds",
      JSON.stringify(rows),
    );
    assert(reply.inventoryFacets, "levels-read-facets");
    checkFacetsInvariants(reply.inventoryFacets, "levels-read-facets-shape");
    assert(
      JSON.stringify(reply.statuses) === JSON.stringify([200, 422, 422, 422, 422]),
      "levels-read-statuses",
      JSON.stringify(reply.statuses),
    );
    assert(
      reply.lengths?.[0] === 0,
      "levels-read-skip-max-empty",
      JSON.stringify(reply.lengths),
    );
    return;
  }
  assert(status === 200, "levels-loc-read-200", `status ${status} ${code ?? ""}`);
  const rows = reply.rows ?? [];
  assert(
    rows.length >= 0 && rows.length <= 100,
    "levels-loc-read-length",
    String(rows.length),
  );
  assert(
    new Set(rows.map(({ id }) => id)).size === rows.length,
    "levels-loc-read-unique",
    JSON.stringify(rows.map(({ id }) => id)),
  );
  const ranks = rows.map(({ state }) =>
    state === "out" ? 0 : state === "low" ? 1 : 2,
  );
  assert(
    ranks.every((rank, index) => index === 0 || rank >= (ranks[index - 1] ?? 0)),
    "levels-loc-read-order",
    JSON.stringify(rows.map(({ id, state }) => [id, state])),
  );
};

export default test<Act, {}, { shop: typeof shop }>({
  id: "capped-counters-races",
  maxSteps: 10,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    if (s.scenario === 0) {
      return capChoices(s, w.step);
    }
    return levelChoices(s, w.step);
  },
  act(w, action) {
    w.hosts.shop.send(action);
  },
  reply(_w, sent, raw) {
    checkReply(sent.action as Act, raw as Reply);
  },
  check(w) {
    const s = w.snapshots.shop;
    if (s.scenario === 0) {
      checkCap(s, w.step);
      return;
    }
    checkLevels(s);
  },
});
