import type { Tx } from "@rechop/server/lib/db";
import { setTenant } from "@rechop/server/lib/db/tenant";
import {
  DEMO_SIREN,
  LEGAL_TEXT_KINDS,
} from "@rechop/server/modules/legal/constants";
import { legalTemplate } from "@rechop/server/modules/legal/templates";
import { addFirstLocale } from "@rechop/server/modules/organizations/helpers/open";
import { addPaymentAccount } from "@rechop/server/modules/payments/helpers/account";
import { createStore } from "@rechop/server/modules/stores/helpers/create";
import { addDomains } from "@rechop/server/modules/stores/helpers/writes";
import { inArray, sql } from "drizzle-orm";

import {
  categoryTable,
  categoryTranslationTable,
  customerTable,
  fulfillmentTable,
  imageTable,
  legalTextTable,
  memberTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  organizationTable,
  paymentAccountTable,
  priceTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  rateLimitTable,
  sellerTable,
  storeOrderCounterTable,
  storeTable,
  subscriptionTable,
  userTable,
} from "../drizzle/schema";
import { LANGUAGES } from "../src/modules/locales/model";
import { FIRST_ORDER_NUMBER } from "../src/modules/orders/constants";
import { applicationFeeOf } from "../src/modules/orders/helpers/payee";
import { refreshListing } from "../src/modules/products/helpers/listing";
import { slugOf } from "../src/modules/products/helpers/slug";

const DAY = 86_400_000;
const SHIPPING = 500;
const LOCALE = "en" as const;

interface Merchant {
  handle: string;
  joined: number;
  messages?: number;
  name: string;
  owner: string;
  plan?: "PRO" | "MAX";
  product: string;
  sales?: { every: number; from: number; price: number };
  steps: number;
  teammate?: string;
}

const MERCHANTS: Merchant[] = [
  {
    name: "Maison Verdier",
    handle: "maison-verdier",
    owner: "Léa Verdier",
    teammate: "Tom Garnier",
    joined: 40,
    product: "linen tablecloth",
    steps: 6,
    sales: { price: 5300, every: 1, from: 36 },
    plan: "MAX",
    messages: 4,
  },
  {
    name: "Cave Aubrac",
    handle: "cave-aubrac",
    owner: "Paul Aubrac",
    joined: 70,
    product: "chestnut honey",
    steps: 6,
    sales: { price: 2400, every: 3, from: 60 },
    plan: "PRO",
  },
  {
    name: "Atelier Brume",
    handle: "atelier-brume",
    owner: "Inès Moreau",
    joined: 15,
    product: "stoneware bowl",
    steps: 6,
  },
  {
    name: "Savonnerie Lune",
    handle: "savonnerie-lune",
    owner: "Marie Lune",
    joined: 9,
    product: "olive oil soap",
    steps: 5,
  },
  {
    name: "Café Lointain",
    handle: "cafe-lointain",
    owner: "Sami Haddad",
    teammate: "Nora Klein",
    joined: 8,
    product: "ethiopian coffee",
    steps: 4,
    messages: 17,
  },
  {
    name: "Les Ruches du Lac",
    handle: "ruches-du-lac",
    owner: "Hugo Lac",
    joined: 5,
    product: "mountain honey",
    steps: 3,
  },
  {
    name: "Papeterie Nord",
    handle: "papeterie-nord",
    owner: "Anna Nord",
    joined: 3,
    product: "dotted notebook",
    steps: 1,
  },
  {
    name: "Studio Argile",
    handle: "studio-argile",
    owner: "Jo Martin",
    joined: 1,
    product: "",
    steps: 0,
  },
];

const slugFor = ({ handle }: Merchant) => `demo-${handle}`;

export async function dropMerchants(tx: Tx) {
  const demo = tx
    .select({ id: organizationTable.id })
    .from(organizationTable)
    .where(inArray(organizationTable.slug, MERCHANTS.map(slugFor)));
  await tx
    .delete(paymentAccountTable)
    .where(inArray(paymentAccountTable.organizationId, demo));
  await tx
    .delete(subscriptionTable)
    .where(inArray(subscriptionTable.organizationId, demo));
  await tx.delete(sellerTable).where(inArray(sellerTable.organizationId, demo));
  await tx
    .delete(legalTextTable)
    .where(inArray(legalTextTable.organizationId, demo));
  await tx
    .delete(organizationTable)
    .where(inArray(organizationTable.slug, MERCHANTS.map(slugFor)));
}

async function addTeam(tx: Tx, merchant: Merchant, emailDomain: string) {
  const { handle, name, owner, teammate } = merchant;
  const createdAt = new Date(Date.now() - merchant.joined * DAY);
  const organizationId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const people = [
    { id: ownerId, name: owner, email: `${handle}.owner@${emailDomain}` },
    ...(teammate
      ? [
          {
            id: crypto.randomUUID(),
            name: teammate,
            email: `${handle}.team@${emailDomain}`,
          },
        ]
      : []),
  ];
  await tx
    .insert(organizationTable)
    .values({ id: organizationId, name, slug: slugFor(merchant), createdAt });
  await tx.insert(userTable).values(
    people.map((person) => ({
      ...person,
      createdAt,
      emailVerified: true,
      twoFactorEnabled: person.id === ownerId,
    })),
  );
  await tx.insert(memberTable).values(
    people.map(({ id: userId }) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: userId === ownerId ? ("owner" as const) : ("member" as const),
      createdAt,
    })),
  );
  return organizationId;
}

const BUYER = { name: "Demo Buyer", email: "buyer@seed.spiceworld.test" };

function pictureOf(name: string) {
  const id = Bun.randomUUIDv7();
  const url = (size: number) =>
    `https://picsum.photos/seed/${slugOf(name)}/${size}/${size}`;
  return {
    id,
    position: 0,
    keyThumb: `${id}-thumb`,
    keyMedium: `${id}-medium`,
    keyLarge: `${id}-large`,
    urlThumb: url(128),
    urlMedium: url(500),
    urlLarge: url(1200),
  };
}

async function addProduct(
  tx: Tx,
  { product, sales, steps }: Merchant,
  storeId: string,
) {
  const productId = Bun.randomUUIDv7();
  const variantId = Bun.randomUUIDv7();
  const price = sales?.price ?? 1800;
  const priced = steps >= 2;
  const cover = pictureOf("everything");
  const categoryId = Bun.randomUUIDv7();
  await tx.insert(imageTable).values(cover);
  await tx.insert(categoryTable).values({
    id: categoryId,
    imageId: cover.id,
    position: 0,
  });
  await tx
    .insert(categoryTranslationTable)
    .values({ categoryId, locale: LOCALE, name: "everything" });
  await tx.insert(productTable).values({
    id: productId,
    categoryId,
    status: priced ? "PUBLISHED" : "DRAFT",
  });
  await tx.insert(productTranslationTable).values({
    productId,
    locale: LOCALE,
    searchConfig: LANGUAGES[LOCALE],
    name: product,
    slug: slugOf(product),
    description: "",
  });
  await tx.insert(imageTable).values({ ...pictureOf(product), productId });
  await tx.insert(productVariantTable).values({ id: variantId, productId });
  if (priced) {
    const [store] = await tx
      .select({ priceListId: storeTable.priceListId })
      .from(storeTable)
      .where(sql`${storeTable.id} = ${storeId}`);
    if (!store) {
      throw new Error(`The store of ${product} is missing.`);
    }
    await tx
      .insert(priceTable)
      .values({ priceListId: store.priceListId, variantId, amount: price });
  }
  await refreshListing(tx, [productId]);
  return { name: product, productId, unitPrice: price, variantId };
}

async function addSales(
  tx: Tx,
  { every, from }: NonNullable<Merchant["sales"]>,
  {
    plan,
    locationId,
    product,
    storeId,
  }: {
    plan: NonNullable<Merchant["plan"]> | "FREE";
    locationId: string;
    product: Awaited<ReturnType<typeof addProduct>>;
    storeId: string;
  },
) {
  const account = await tx.query.paymentAccount.findFirst({
    columns: { id: true },
  });
  if (!account) {
    throw new Error("A merchant sells without a payment account.");
  }
  const customerId = Bun.randomUUIDv7();
  await tx.insert(customerTable).values({
    id: customerId,
    ...BUYER,
    emailVerifiedAt: new Date(Date.now() - from * DAY),
  });
  const { productId, unitPrice, variantId } = product;
  const orders = Array.from({ length: Math.floor(from / every) }, (_, n) => {
    const at = new Date(Date.now() - (from - n * every) * DAY + DAY / 2);
    const quantity = 1 + (n % 2);
    const id = Bun.randomUUIDv7();
    const itemId = Bun.randomUUIDv7();
    const parcelId = Bun.randomUUIDv7();
    const subtotalAmount = unitPrice * quantity;
    const totalAmount = subtotalAmount + SHIPPING;
    return {
      item: {
        id: itemId,
        orderId: id,
        productId,
        productName: product.name,
        variantId,
        unitPrice,
        quantity,
        totalPrice: subtotalAmount,
        taxRate: 0 as const,
      },
      order: {
        id,
        storeId,
        customerId,
        number: FIRST_ORDER_NUMBER + n,
        paymentAccountId: account.id,
        status: "PAID" as const,
        locale: LOCALE,
        currency: "EUR" as const,
        buyerName: BUYER.name,
        buyerEmail: BUYER.email,
        createdAt: at,
        paidAt: at,
        closedAt: at,
        confirmedEmailAt: at,
        expiresAt: at,
        stripeSessionId: `cs_seed_${id}`,
        stripePaymentIntentId: `pi_seed_${id}`,
        subtotalAmount,
        shippingAmount: SHIPPING,
        taxScheme: "FRANCHISE" as const,
        totalAmount,
        applicationFeeAmount: applicationFeeOf(totalAmount, plan),
      },
      parcel: {
        id: parcelId,
        orderId: id,
        locationId,
        status: "DELIVERED" as const,
        preparedAt: at,
        shippedAt: at,
        emailedAt: at,
        deliveredAt: at,
      },
      shipped: {
        id: Bun.randomUUIDv7(),
        orderItemId: itemId,
        fulfillmentId: parcelId,
        quantity,
      },
    };
  });
  await tx.insert(orderTable).values(orders.map(({ order }) => order));
  await tx.insert(orderItemTable).values(orders.map(({ item }) => item));
  await tx.insert(fulfillmentTable).values(orders.map(({ parcel }) => parcel));
  await tx
    .insert(orderItemInventoryTable)
    .values(orders.map(({ shipped }) => shipped));
  await tx.insert(storeOrderCounterTable).values({
    storeId,
    last: FIRST_ORDER_NUMBER + orders.length - 1,
  });
}

async function seedMerchant(tx: Tx, merchant: Merchant, emailDomain: string) {
  const { handle, messages, name, owner, plan, sales, steps } = merchant;
  const organizationId = await addTeam(tx, merchant, emailDomain);
  await setTenant(tx, organizationId);
  await tx.execute(sql`set local role rechop_app`);
  await addFirstLocale(tx, LOCALE);
  if (plan) {
    await tx.insert(subscriptionTable).values({
      stripeCustomerId: `cus_seed_${handle}`,
      stripeSubscriptionId: `sub_seed_${handle}`,
      plan,
      status: "ACTIVE",
      periodEnd: new Date(Date.now() + 20 * DAY),
    });
  }
  const store = await createStore(tx, organizationId, {
    name,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    shipping:
      steps >= 3 ? [{ country: "FR", amount: SHIPPING, maxDays: 5 }] : [],
  });
  if (store instanceof Error) {
    throw store;
  }
  const product =
    steps >= 1 ? await addProduct(tx, merchant, store.id) : undefined;
  if (steps >= 4) {
    const seller = {
      id: Bun.randomUUIDv7(),
      version: 1,
      legalName: name,
      legalForm: "SAS",
      shareCapital: 1000,
      siren: DEMO_SIREN,
      registry: "RCS Lyon",
      vatExempt: true,
      address: {
        line1: "1 rue de la Démo",
        postalCode: "69001",
        city: "Lyon",
      },
      email: `${handle}.contact@${emailDomain}`,
      phone: "+33400000000",
      publisher: owner,
      mediator: {
        name: "Médiateur de démonstration",
        url: "https://example.com",
      },
    } satisfies typeof sellerTable.$inferInsert;
    await tx.insert(sellerTable).values(seller);
    await tx.insert(legalTextTable).values(
      LEGAL_TEXT_KINDS.map((kind) => ({
        id: Bun.randomUUIDv7(),
        kind,
        locale: LOCALE,
        version: 1,
        text: legalTemplate(kind, LOCALE, {
          ...seller,
          packagingId: null,
          vatNumber: null,
        }).text,
      })),
    );
    await addPaymentAccount(
      tx,
      `acct_seed_${handle}`,
      steps >= 5
        ? { status: "ACTIVE", dueBy: null }
        : {
            status: "ACTION_REQUIRED",
            dueBy: new Date(Date.now() + 5 * DAY),
          },
    );
  }
  const location = await tx.query.location.findFirst({ columns: { id: true } });
  if (sales && product && location) {
    await addSales(tx, sales, {
      plan: plan ?? "FREE",
      locationId: location.id,
      product,
      storeId: store.id,
    });
  }
  await tx.execute(sql`reset role`);
  if (steps >= 6) {
    await addDomains(tx, store.id, [`${handle}.localhost:4172`]);
  }
  if (messages) {
    await tx.insert(rateLimitTable).values({
      key: `chat:organization:${organizationId}`,
      count: messages,
      resetAt: new Date(Date.now() + DAY),
    });
  }
}

export async function seedMerchants(tx: Tx, emailDomain: string) {
  for (const merchant of MERCHANTS) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction writes one merchant at a time
    await seedMerchant(tx, merchant, emailDomain);
  }
  return MERCHANTS.length;
}
