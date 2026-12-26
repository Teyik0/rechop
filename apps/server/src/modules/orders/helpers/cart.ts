import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  imageTable,
  inventoryTable,
  priceTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { RelayNotOffered } from "../../carriers/errors";
import { DiscountNotApplicable } from "../../discounts/errors";
import type { Applied, Offer } from "../../discounts/helpers/engine";
import { applyOffers, giftItems, isGift } from "../../discounts/helpers/engine";
import type { Offers } from "../../discounts/helpers/redeem";
import type { languageCode } from "../../locales/model";
import { leftAt } from "../../locations/helpers/pickup";
import { leftIn } from "../../locations/helpers/queries";
import { MAX_PRICE } from "../../price-lists/constants";
import type { currency, StorePricing } from "../../price-lists/model";
import { InsufficientStock } from "../../products/errors";
import { coverOf } from "../../products/helpers/covers";
import { readyStocksOf } from "../../products/helpers/ready";
import { variantLabel } from "../../products/helpers/variants";
import { CountryNotShipped } from "../../stores/errors";
import { carries } from "../../stores/helpers/assortment";
import type * as StoreModel from "../../stores/model";
import { CARD_MINIMUM } from "../constants";
import {
  ChoiceIncomplete,
  ChoiceOutOfStock,
  ChoiceUnavailable,
  OrderAmountTooLarge,
  OrderAmountTooSmall,
  PriceChanged,
  VariantNotAvailable,
} from "../errors";
import type { checkoutBody } from "../model";
import type { Chosen, Plan, Plans } from "./bundles";
import {
  chosenKey,
  chosenStock,
  packStock,
  planVariants,
  readPlans,
} from "./bundles";
import type { Totals } from "./totals";

export type CartLine = Omit<
  typeof orderItemTable.$inferInsert,
  "id" | "orderId" | "productId" | "variantId"
> & {
  configKey: string;
  key: string;
  productId: string;
  variantId: string;
  currency: currency;
  stock: { inventoryId: string; quantityPerUnit: number }[];
  ready: { inventoryId: string; quantity: number } | null;
};

export interface ShippedPricing extends StorePricing {
  country?: StoreModel.country;
  delivery?: "HOME" | "RELAY";
  pickupLocationId?: string;
  rate: StoreModel.homeRate | null;
  relayAmount: number | null;
}

interface StockRow {
  inventoryId: string | null;
  locationId: string;
  quantity: number;
}

export interface CartItem {
  key: string;
  quantity: number;
  selections?: Chosen[];
  variantId: string;
}

function stockOf(rows: StockRow[]) {
  const stock = new Map<string, number>();
  for (const { inventoryId, quantity } of rows) {
    if (inventoryId) {
      stock.set(inventoryId, (stock.get(inventoryId) ?? 0) + quantity);
    }
  }
  return stock;
}

export const readCart = (
  tx: Tx,
  variantIds: string[],
  locale: languageCode,
  store: StorePricing,
) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      price: priceTable.amount,
      productId: productTable.id,
      taxRate: productTable.taxRate,
      productName: productTranslationTable.name,
      productStatus: productTable.status,
      perishable: productTable.perishable,
      carried: sql<boolean>`${carries(store, productTable.id)}`,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .innerJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productTable.id),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .leftJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        eq(priceTable.priceListId, store.priceListId),
      ),
    )
    .where(inArray(productVariantTable.id, variantIds));

type StockLink = Awaited<ReturnType<typeof readStock>>[number];

export const readCovers = (tx: Tx, variantIds: string[]) =>
  tx
    .select({
      variantId: productVariantTable.id,
      url: coverOf(
        {
          productId: productVariantTable.productId,
          variantId: productVariantTable.id,
        },
        imageTable.urlMedium,
      ),
    })
    .from(productVariantTable)
    .where(inArray(productVariantTable.id, variantIds));

export const readStock = (tx: Tx, variantIds: string[], pool: string) =>
  tx
    .select({
      variantId: variantInventoryTable.variantId,
      inventoryId: variantInventoryTable.inventoryId,
      quantityPerUnit: variantInventoryTable.quantityPerUnit,
      left: leftIn(pool, inventoryTable.id).mapWith(Number),
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(inArray(variantInventoryTable.variantId, variantIds));

async function readPoolLines(
  tx: Tx,
  items: CartItem[],
  locale: languageCode,
  store: ShippedPricing,
  heldRows: StockRow[] = [],
) {
  const held = stockOf(heldRows);
  const {
    priceListId,
    currency: sold,
    stockPoolId: pool,
    country,
    delivery,
    pickupLocationId,
    rate,
    relayAmount,
  } = store;
  const sale = {
    currency: sold,
    country,
    delivery,
    rate,
    relayAmount,
    pickupLocationId,
  };
  const variantIds = [...new Set(items.map(({ variantId }) => variantId))];
  if (!variantIds.length) {
    return {
      ...sale,
      rows: [],
      links: [],
      linksOf: new Map<string, StockLink[]>(),
      levels: [],
      ready: new Map<string, { inventoryId: string; left: number }>(),
      plans: new Map() as Plans,
    };
  }
  const plans = await readPlans(tx, items, locale, { priceListId });
  const direct = [
    ...new Set(
      [...plans.values()].flatMap(({ children }) =>
        children.flatMap(({ inventoryId }) => inventoryId ?? []),
      ),
    ),
  ];
  const withHeld = <Row extends { inventoryId: string; left: number }>(
    rows: Row[],
  ) =>
    held.size
      ? rows.map((row) => ({
          ...row,
          left: row.left + (held.get(row.inventoryId) ?? 0),
        }))
      : rows;
  const links = withHeld(
    await readStock(tx, [...variantIds, ...planVariants(plans)], pool),
  );
  const packs = [
    ...new Set(
      items.flatMap(({ key, variantId }) =>
        plans.get(key)?.choice === false ? [variantId] : [],
      ),
    ),
  ];
  const ready = withHeld(await readyStocksOf(tx, packs, pool));
  return {
    ...sale,
    rows: await readCart(tx, variantIds, locale, store),
    links,
    linksOf: Map.groupBy(links, (link) => link.variantId),
    levels: direct.length
      ? withHeld(
          await tx
            .select({
              inventoryId: inventoryTable.id,
              left: leftIn(pool, inventoryTable.id).mapWith(Number),
            })
            .from(inventoryTable)
            .where(inArray(inventoryTable.id, direct)),
        )
      : [],
    ready: new Map(
      ready.map(
        ({ variantId, inventoryId, left }) =>
          [variantId, { inventoryId, left }] as const,
      ),
    ),
    plans,
  };
}

export type ReadLines = Awaited<ReturnType<typeof readPoolLines>>;

export function atLocation(
  read: ReadLines,
  rows: StockRow[],
  pickupLocationId: string,
): ReadLines {
  const left = stockOf(
    rows.filter(({ locationId }) => locationId === pickupLocationId),
  );
  const here = <Row extends { inventoryId: string }>(row: Row) => ({
    ...row,
    left: left.get(row.inventoryId) ?? 0,
  });
  const links = read.links.map(here);
  return {
    ...read,
    pickupLocationId,
    links,
    linksOf: Map.groupBy(links, (link) => link.variantId),
    levels: read.levels.map(here),
    ready: new Map(
      [...read.ready].map(([variantId, stock]) => [variantId, here(stock)]),
    ),
  };
}

export const lineInventories = ({ links, levels, ready }: ReadLines) => [
  ...new Set(
    [...links, ...levels, ...ready.values()].map(
      ({ inventoryId }) => inventoryId,
    ),
  ),
];

export const readStockAt = async (
  tx: Tx,
  read: ReadLines,
  locationIds: string[],
  held: StockRow[] = [],
): Promise<StockRow[]> => [
  ...(await leftAt(tx, locationIds, lineInventories(read))),
  ...held,
];

export async function readLines(
  tx: Tx,
  items: CartItem[],
  locale: languageCode,
  store: ShippedPricing,
  held: StockRow[] = [],
) {
  const read = await readPoolLines(tx, items, locale, store, held);
  const { pickupLocationId } = store;
  return pickupLocationId
    ? atLocation(
        read,
        await readStockAt(tx, read, [pickupLocationId], held),
        pickupLocationId,
      )
    : read;
}

type LineIssue =
  | VariantNotAvailable
  | InsufficientStock
  | ChoiceIncomplete
  | ChoiceUnavailable;

type Stock = { inventoryId: string; quantityPerUnit: number; left: number }[];

const unsold = (variantId: string) =>
  new VariantNotAvailable(`Variant ${variantId} is not available for purchase`);

function lineIssue(variant: ReadLines["rows"][number], plan: Plan | undefined) {
  if (variant.productStatus !== "PUBLISHED") {
    return unsold(variant.id);
  }
  if (!variant.carried) {
    return new VariantNotAvailable(
      `Variant ${variant.id} is a product this store does not carry`,
    );
  }
  if (variant.price === null) {
    return new VariantNotAvailable(
      `Variant ${variant.id} has no price in this store's price list`,
    );
  }
  if (plan?.problem === "incomplete") {
    return new ChoiceIncomplete(variant.id);
  }
  if (plan?.problem === "unavailable") {
    return new ChoiceUnavailable(variant.id);
  }
}

function shortIssue(
  {
    variantId,
    chosen,
    stock,
    ready,
  }: {
    variantId: string;
    chosen: Set<string>;
    stock: Stock;
    ready: number;
  },
  demand: Map<string, number>,
) {
  const rooms = stock.map(({ inventoryId, quantityPerUnit, left }) => ({
    inventoryId,
    room: Math.max(
      Math.floor((left - (demand.get(inventoryId) ?? 0)) / quantityPerUnit),
      0,
    ),
  }));
  const room = ready + Math.min(...rooms.map((one) => one.room));
  const empty = rooms.filter((one) => !one.room);
  return !ready &&
    empty.length &&
    empty.every(({ inventoryId }) => chosen.has(inventoryId))
    ? new ChoiceOutOfStock(variantId)
    : new InsufficientStock(
        `Insufficient stock for variant ${variantId}`,
        room,
      );
}

interface ReadyShare {
  left: number;
  stock: { inventoryId: string; left: number } | undefined;
  take: number;
}

function readyShare(
  stock: ReadyShare["stock"],
  quantity: number,
  leftOf: Map<string, number>,
  demand: Map<string, number>,
): ReadyShare {
  const left = stock
    ? Math.max(
        (leftOf.get(stock.inventoryId) ?? 0) -
          (demand.get(stock.inventoryId) ?? 0),
        0,
      )
    : 0;
  return { stock, left, take: Math.min(quantity, left) };
}

function claim(
  demand: Map<string, number>,
  stock: Stock,
  quantity: number,
  share: ReadyShare,
) {
  const assembled = quantity - share.take;
  const needs = stock.map(({ inventoryId, quantityPerUnit, left }) => ({
    inventoryId,
    left,
    needed: (demand.get(inventoryId) ?? 0) + assembled * quantityPerUnit,
  }));
  if (needs.some(({ left, needed }) => left < needed)) {
    return false;
  }
  for (const { inventoryId, needed } of needs) {
    demand.set(inventoryId, needed);
  }
  if (share.stock && share.take) {
    const { inventoryId } = share.stock;
    demand.set(inventoryId, (demand.get(inventoryId) ?? 0) + share.take);
  }
  return true;
}

function lineOf(
  key: string,
  variant: ReadLines["rows"][number],
  plan: Plan | undefined,
  quantity: number,
  stock: Stock,
  share: ReadyShare,
  sold: currency,
): CartLine {
  const unitPrice = (variant.price ?? 0) + (plan?.surcharge ?? 0);
  return {
    key,
    configKey: chosenKey(plan),
    productId: variant.productId,
    productName: variant.productName,
    variantId: variant.id,
    variantName: variant.label,
    variantSku: variant.sku,
    perishable: variant.perishable,
    currency: sold,
    stock: stock.map(({ inventoryId, quantityPerUnit }) => ({
      inventoryId,
      quantityPerUnit,
    })),
    unitPrice,
    quantity,
    totalPrice: unitPrice * quantity,
    discountAmount: 0,
    taxRate: variant.taxRate,
    ready: share.stock
      ? { inventoryId: share.stock.inventoryId, quantity: share.take }
      : null,
  };
}

export function checkLines(
  items: CartItem[],
  { rows, links, linksOf, levels, plans, ready, currency: sold }: ReadLines,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const demand = new Map<string, number>();
  const lines: CartLine[] = [];
  const issues = new Map<string, LineIssue>();
  const short: {
    key: string;
    variantId: string;
    chosen: Set<string>;
    stock: Stock;
    ready: number;
  }[] = [];
  const leftOf = new Map(
    [...links, ...levels, ...ready.values()].map(({ inventoryId, left }) => [
      inventoryId,
      left,
    ]),
  );
  for (const { key, variantId, quantity } of items) {
    const variant = byId.get(variantId);
    const plan = plans.get(key);
    if (!variant) {
      issues.set(key, unsold(variantId));
      continue;
    }
    const stock = plan
      ? packStock(plan, linksOf).map((link) => ({
          ...link,
          left: leftOf.get(link.inventoryId) ?? 0,
        }))
      : (linksOf.get(variantId) ?? []);
    const share = readyShare(ready.get(variantId), quantity, leftOf, demand);
    const line = lineOf(key, variant, plan, quantity, stock, share, sold);
    lines.push(line);
    const issue = lineIssue(variant, plan);
    if (issue) {
      issues.set(key, issue);
      continue;
    }
    if (!claim(demand, stock, quantity, share)) {
      short.push({
        key,
        variantId,
        chosen: chosenStock(plan, linksOf),
        stock,
        ready: share.left,
      });
    }
  }
  for (const line of short) {
    issues.set(line.key, shortIssue(line, demand));
  }
  return { lines, issues };
}

export type Gifts = Map<string, CartLine | Error>;

function checkGifted(items: CartItem[], read: ReadLines, offers: Offer[]) {
  const first = checkLines(items, read);
  const gifts = giftItems(
    offers,
    first.lines.filter(({ key }) => !first.issues.has(key)),
  );
  return gifts.length ? checkLines([...items, ...gifts], read) : first;
}

function unsoldGifts({ rows, plans }: ReadLines, offers: Offer[]): Gifts {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return new Map(
    giftItems(offers).flatMap(({ key, variantId }) => {
      const variant = byId.get(variantId);
      const issue = variant
        ? lineIssue(variant, plans.get(key))
        : unsold(variantId);
      return issue ? [[key, issue] as const] : [];
    }),
  );
}

function splitGifts(lines: CartLine[], issues: Map<string, Error>) {
  const paid = lines.filter(({ key }) => !isGift(key));
  const gifts: Gifts = new Map(
    lines
      .filter(({ key }) => isGift(key))
      .map((line) => [line.key, issues.get(line.key) ?? line]),
  );
  return { paid, gifts };
}

const codeApplied = (cart: Applied, code: Offer) =>
  cart.promotions.some(
    ({ discountId, status }) =>
      discountId === code.discountId && status === "applied",
  );

function codeProblem(cart: Applied, code: Offer) {
  if (codeApplied(cart, code)) {
    return;
  }
  const verdict = cart.verdictOf(code);
  if (!verdict.ok) {
    return new DiscountNotApplicable(
      verdict.reason,
      verdict.missingAmount ?? undefined,
    );
  }
}

function shippingOf({
  delivery,
  pickupLocationId,
  rate,
  relayAmount,
}: ReadLines) {
  if (pickupLocationId) {
    return 0;
  }
  const home = rate?.amount ?? 0;
  return delivery === "RELAY" ? (relayAmount ?? home) : home;
}

function priceLines(
  lines: CartLine[],
  gifts: Gifts,
  offers: Offers,
  read: ReadLines,
) {
  const { pickupLocationId } = read;
  const shippingRate = shippingOf(read);
  const cart = applyOffers(lines, offers.list, gifts, shippingRate);
  const { code } = offers;
  const unused = Boolean(pickupLocationId) && code?.kind === "FREE_SHIPPING";
  return {
    cart,
    code: code
      ? {
          offer: code,
          applied: codeApplied(cart, code),
          problem: unused ? undefined : codeProblem(cart, code),
          unused,
        }
      : undefined,
  };
}

export const amountTooLarge = ({
  subtotalAmount,
  shippingAmount,
}: Pick<Totals<CartLine>, "subtotalAmount" | "shippingAmount">) =>
  subtotalAmount + shippingAmount > MAX_PRICE
    ? new OrderAmountTooLarge()
    : undefined;

const amountTooSmall = ({ totalAmount }: Totals<CartLine>) =>
  totalAmount > 0 && totalAmount < CARD_MINIMUM
    ? new OrderAmountTooSmall()
    : undefined;

type Shipped = Pick<
  ShippedPricing,
  "country" | "delivery" | "pickupLocationId" | "rate" | "relayAmount"
>;

export function shippingRefusal({
  country,
  delivery,
  pickupLocationId,
  rate,
  relayAmount,
}: Shipped) {
  if (delivery === "RELAY") {
    return relayAmount === null ? new RelayNotOffered() : undefined;
  }
  return rate || pickupLocationId ? undefined : new CountryNotShipped(country);
}

export const refusal = <Problem extends Error>(
  totals: Totals<CartLine>,
  shipped: Shipped,
  problem?: Problem,
) =>
  problem ??
  shippingRefusal(shipped) ??
  amountTooLarge(totals) ??
  amountTooSmall(totals);

export interface Promised {
  maxDays?: number;
  pickup?: { at: Date; timeZone: string };
}

const slower = (
  now: Pick<Promised, "maxDays">,
  said: Pick<Promised, "maxDays">,
) => (now.maxDays ?? 0) > (said.maxDays ?? Number.POSITIVE_INFINITY);

export const unseenTotal = (
  quote: { totalAmount: number; currency: currency; promised: Promised },
  expected: checkoutBody["expected"],
) =>
  expected === undefined ||
  (expected.total === quote.totalAmount &&
    expected.currency === quote.currency &&
    !slower(quote.promised, expected))
    ? undefined
    : new PriceChanged();

export const readOffered = (
  tx: Tx,
  items: CartItem[],
  offers: Offers,
  locale: languageCode,
  pricing: ShippedPricing,
  held?: StockRow[],
) =>
  readLines(tx, [...items, ...giftItems(offers.list)], locale, pricing, held);

export const inStock = (items: CartItem[], read: ReadLines) =>
  [...checkLines(items, read).issues.values()].every(
    (issue) =>
      !(
        issue instanceof InsufficientStock || issue instanceof ChoiceOutOfStock
      ),
  );

export function quoteLines(items: CartItem[], read: ReadLines, offers: Offers) {
  const { lines, issues } = checkGifted(items, read, offers.list);
  const sellable = lines.filter(({ key }) => !(issues.has(key) || isGift(key)));
  const { gifts } = splitGifts(lines, issues);
  const [issue] = [...issues].flatMap(([key, problem]) =>
    isGift(key) ? [] : [problem],
  );
  return {
    lines,
    issues,
    issue,
    ...priceLines(
      sellable,
      new Map([...gifts, ...unsoldGifts(read, offers.list)]),
      offers,
      read,
    ),
  };
}

export function priceCart(items: CartItem[], read: ReadLines, offers: Offers) {
  const { issue, cart, code } = quoteLines(items, read, offers);
  return (
    issue ??
    refusal(cart, read, code?.problem) ?? {
      ...cart,
      code: code?.applied ? code.offer : null,
    }
  );
}

export const quoteChanged = (
  cart: Totals<CartLine> & { promised: Promised },
  quote: Totals<CartLine> & { promised: Promised },
) =>
  slower(cart.promised, quote.promised) ||
  cart.totalAmount !== quote.totalAmount ||
  cart.discountAmount !== quote.discountAmount ||
  cart.lines.length !== quote.lines.length ||
  cart.lines.some(
    (line, i) =>
      line.key !== quote.lines[i]?.key ||
      line.variantId !== quote.lines[i]?.variantId ||
      line.unitPrice !== quote.lines[i]?.unitPrice ||
      line.currency !== quote.lines[i]?.currency ||
      line.perishable !== quote.lines[i]?.perishable ||
      line.discountAmount !== quote.lines[i]?.discountAmount,
  );
