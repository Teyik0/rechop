import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray } from "drizzle-orm";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  imageTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { DiscountNotApplicable } from "../../discounts/errors";
import type { Applied, Offer } from "../../discounts/helpers/engine";
import { applyOffers, giftItems, isGift } from "../../discounts/helpers/engine";
import type { Offers } from "../../discounts/helpers/redeem";
import type { languageCode } from "../../locales/model";
import { InsufficientStock } from "../../products/errors";
import { available } from "../../products/helpers/listing";
import { variantLabel } from "../../products/helpers/variants";
import { MAX_PRICE } from "../../products/model";
import { CARD_MINIMUM } from "../constants";
import {
  ChoiceIncomplete,
  ChoiceOutOfStock,
  ChoiceUnavailable,
  OrderAmountTooLarge,
  PriceChanged,
  VariantBundleOnly,
  VariantNotAvailable,
} from "../errors";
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
  currency: (typeof productVariantTable.$inferSelect)["currency"];
  stock: { inventoryId: string; quantityPerUnit: number }[];
  ready: { inventoryId: string; quantity: number } | null;
};

export interface CartItem {
  key: string;
  quantity: number;
  selections?: Chosen[];
  variantId: string;
}

export const readCart = (
  tx: Tx | typeof db,
  variantIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      price: productVariantTable.price,
      currency: productVariantTable.currency,
      productId: productTable.id,
      productName: productTranslationTable.name,
      productStatus: productTable.status,
      bundleOnly: productVariantTable.bundleOnly,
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
    .where(inArray(productVariantTable.id, variantIds));

type StockLink = Awaited<ReturnType<typeof readStock>>[number];

export const readCovers = (tx: Tx | typeof db, productIds: string[]) =>
  tx
    .selectDistinctOn([imageTable.productId], {
      productId: imageTable.productId,
      url: imageTable.urlMedium,
    })
    .from(imageTable)
    .where(inArray(imageTable.productId, productIds))
    .orderBy(asc(imageTable.productId), asc(imageTable.position));

export const readStock = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      variantId: variantInventoryTable.variantId,
      inventoryId: variantInventoryTable.inventoryId,
      quantityPerUnit: variantInventoryTable.quantityPerUnit,
      left: available.mapWith(Number),
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(inArray(variantInventoryTable.variantId, variantIds));

const readReady = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      variantId: productVariantTable.id,
      inventoryId: inventoryTable.id,
      left: available.mapWith(Number),
    })
    .from(productVariantTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, productVariantTable.readyStockId),
    )
    .where(inArray(productVariantTable.id, variantIds));

export async function readLines(
  tx: Tx | typeof db,
  items: CartItem[],
  locale: languageCode,
) {
  const variantIds = [...new Set(items.map(({ variantId }) => variantId))];
  if (!variantIds.length) {
    return {
      rows: [],
      links: [],
      linksOf: new Map<string, StockLink[]>(),
      levels: [],
      ready: new Map<string, { inventoryId: string; left: number }>(),
      plans: new Map() as Plans,
    };
  }
  const plans = await readPlans(tx, items, locale);
  const direct = [
    ...new Set(
      [...plans.values()].flatMap(({ children }) =>
        children.flatMap(({ inventoryId }) => inventoryId ?? []),
      ),
    ),
  ];
  const links = await readStock(tx, [...variantIds, ...planVariants(plans)]);
  const packs = [
    ...new Set(
      items.flatMap(({ key, variantId }) =>
        plans.get(key)?.choice === false ? [variantId] : [],
      ),
    ),
  ];
  const ready = packs.length ? await readReady(tx, packs) : [];
  return {
    rows: await readCart(tx, variantIds, locale),
    links,
    linksOf: Map.groupBy(links, (link) => link.variantId),
    levels: direct.length
      ? await tx
          .select({
            inventoryId: inventoryTable.id,
            left: available.mapWith(Number),
          })
          .from(inventoryTable)
          .where(inArray(inventoryTable.id, direct))
      : [],
    ready: new Map(
      ready.map(({ variantId, ...stock }) => [variantId, stock] as const),
    ),
    plans,
  };
}

export type ReadLines = Awaited<ReturnType<typeof readLines>>;

export const lineInventories = ({ links, levels, ready }: ReadLines) => [
  ...new Set(
    [...links, ...levels, ...ready.values()].map(
      ({ inventoryId }) => inventoryId,
    ),
  ),
];

type LineIssue =
  | VariantNotAvailable
  | VariantBundleOnly
  | InsufficientStock
  | ChoiceIncomplete
  | ChoiceUnavailable;

type Stock = { inventoryId: string; quantityPerUnit: number; left: number }[];

const unsold = (variantId: string) =>
  new VariantNotAvailable(`Variant ${variantId} is not available for purchase`);

function lineIssue(
  variant: ReadLines["rows"][number],
  plan: Plan | undefined,
  stock: Stock,
  lockedIds?: Set<string>,
) {
  if (
    variant.productStatus !== "PUBLISHED" ||
    (lockedIds && stock.some((link) => !lockedIds.has(link.inventoryId)))
  ) {
    return unsold(variant.id);
  }
  if (variant.bundleOnly) {
    return new VariantBundleOnly(variant.id);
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
  { key, quantity }: { key: string; quantity: number },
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
  if (isGift(key)) {
    return { stock, left, take: left >= quantity ? quantity : 0 };
  }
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
): CartLine {
  const unitPrice = variant.price + (plan?.surcharge ?? 0);
  return {
    key,
    configKey: chosenKey(plan),
    productId: variant.productId,
    productName: variant.productName,
    variantId: variant.id,
    variantName: variant.label,
    variantSku: variant.sku,
    currency: variant.currency,
    stock: stock.map(({ inventoryId, quantityPerUnit }) => ({
      inventoryId,
      quantityPerUnit,
    })),
    unitPrice,
    quantity,
    totalPrice: unitPrice * quantity,
    discountAmount: 0,
    ready: share.stock
      ? { inventoryId: share.stock.inventoryId, quantity: share.take }
      : null,
  };
}

export function checkLines(
  items: CartItem[],
  { rows, links, linksOf, levels, plans, ready }: ReadLines,
  lockedIds?: Set<string>,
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
    const share = readyShare(
      ready.get(variantId),
      { key, quantity },
      leftOf,
      demand,
    );
    const line = lineOf(key, variant, plan, quantity, stock, share);
    lines.push(line);
    const issue = lineIssue(
      variant,
      plan,
      share.stock ? [...stock, { ...share.stock, quantityPerUnit: 1 }] : stock,
      lockedIds,
    );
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

function checkGifted(
  items: CartItem[],
  read: ReadLines,
  offers: Offer[],
  lockedIds?: Set<string>,
) {
  const first = checkLines(items, read, lockedIds);
  const gifts = giftItems(
    offers,
    first.lines.filter(({ key }) => !first.issues.has(key)),
  );
  return gifts.length
    ? checkLines([...items, ...gifts], read, lockedIds)
    : first;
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

function priceLines(lines: CartLine[], gifts: Gifts, offers: Offers) {
  const cart = applyOffers(lines, offers.list, gifts);
  const { code } = offers;
  return {
    cart,
    code: code
      ? {
          offer: code,
          applied: codeApplied(cart, code),
          problem: codeProblem(cart, code),
        }
      : undefined,
  };
}

export function refusal(
  { subtotalAmount, shippingAmount, totalAmount }: Totals<CartLine>,
  problem?: DiscountNotApplicable,
) {
  if (subtotalAmount + shippingAmount > MAX_PRICE) {
    return new OrderAmountTooLarge();
  }
  if (problem) {
    return problem;
  }
  if (totalAmount > 0 && totalAmount < CARD_MINIMUM) {
    return new DiscountNotApplicable(
      "The promotions bring the total under the 0.50 card payment minimum",
    );
  }
}

export const unseenTotal = (
  { totalAmount }: { totalAmount: number },
  expected: number | undefined,
) =>
  expected === undefined || expected === totalAmount
    ? undefined
    : new PriceChanged();

export const readOffered = (
  tx: Tx | typeof db,
  items: CartItem[],
  offers: Offers,
  locale: languageCode,
) => readLines(tx, [...items, ...giftItems(offers.list)], locale);

export function quoteLines(
  items: CartItem[],
  read: ReadLines,
  offers: Offers,
  lockedIds?: Set<string>,
) {
  const { lines, issues } = checkGifted(items, read, offers.list, lockedIds);
  const sellable = lines.filter(({ key }) => !(issues.has(key) || isGift(key)));
  const { gifts } = splitGifts(lines, issues);
  const [issue] = [...issues].flatMap(([key, problem]) =>
    isGift(key) ? [] : [problem],
  );
  return { lines, issues, issue, ...priceLines(sellable, gifts, offers) };
}

export function priceCart(
  items: CartItem[],
  read: ReadLines,
  offers: Offers,
  lockedIds?: Set<string>,
) {
  const { issue, cart, code } = quoteLines(items, read, offers, lockedIds);
  return (
    issue ??
    refusal(cart, code?.problem) ?? {
      ...cart,
      code: code?.applied ? code.offer : null,
    }
  );
}
