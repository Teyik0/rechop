import { expect, spyOn } from "bun:test";
import { basename } from "node:path";

import { treaty } from "@elysia/eden";
import { currentTenant, setTenant } from "@rechop/server/lib/db/tenant";
import type * as CartModel from "@rechop/server/modules/carts/model";
import { LEGAL_TEXT_KINDS } from "@rechop/server/modules/legal/constants";
import type * as LegalModel from "@rechop/server/modules/legal/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { nextOrderNumber } from "@rechop/server/modules/orders/helpers/number";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import type { productsRouter } from "@rechop/server/modules/products";
import {
  refreshListing,
  refreshPerUnit,
} from "@rechop/server/modules/products/helpers/listing";
import type * as ProductModel from "@rechop/server/modules/products/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import Stripe from "stripe";
import type { UploadedFileData, UploadFileResult } from "uploadthing/types";

import type {
  apikeyTable,
  customerCodeTable,
  discountTable,
  organizationTable,
  sessionTable,
  verificationTable,
} from "../../drizzle/schema";
import {
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  categoryTable,
  categoryTranslationTable,
  customerTable,
  fulfillmentTable,
  imageDeletionTable,
  imageTable,
  inventoryLevelTable,
  inventoryTable,
  localeTable,
  locationTable,
  memberTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  paymentAccountTable,
  priceListTable,
  priceTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  shelfTable,
  shippingRateTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeLocaleTable,
  storeTable,
  userTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import type { createTestDatabase, TestDatabase } from "./db-manager";
import { allDrifts } from "./drift";
import { openTestPayments } from "./stores";
import { createBillingMock } from "./stripe-billing";

export const LOCALE = "fr" as const;

export const translated = (
  name: string,
  description = "Test product description",
) => [{ locale: LOCALE, name, description }];

export const named = (name: string) => [{ locale: LOCALE, name }];

export const insertProducts = async (
  tx: Pick<TestDatabase["db"], "insert">,
  rows: (typeof productTable.$inferInsert & {
    id: string;
    name: string;
    description: string;
  })[],
) => {
  const products = await tx
    .insert(productTable)
    .values(rows.map(({ name: _, description: __, ...row }) => row))
    .returning();
  const translations = await tx
    .insert(productTranslationTable)
    .values(
      rows.map(({ id, name, description }) => ({
        productId: id,
        locale: LOCALE,
        searchConfig: "french",
        name,
        slug: name.replaceAll(" ", "-"),
        description,
      })),
    )
    .returning();
  return products.map((product, index) => {
    const { name, slug, description } = translations[
      index
    ] as (typeof translations)[number];
    return { ...product, name, slug, description };
  });
};

export const inLocale = <T>(translations: Record<string, T>) => {
  const text = translations[LOCALE];
  expectDefined(text);
  return text;
};

export const exactly = <T extends Record<string, number>>(counts: T) =>
  Object.fromEntries(
    Object.entries(counts).map(([key, count]) => [key, { count, more: false }]),
  ) as Record<keyof T, ProductModel.counted>;

export function expectDefined<T>(value: T): asserts value is NonNullable<T> {
  expect(value).not.toBeUndefined();
  expect(value).not.toBeNull();
}

export function expectSingle<T extends { kind: string } | null | undefined>(
  value: T,
): asserts value is Extract<NonNullable<T>, { kind: "SINGLE" }> {
  expectDefined(value);
  expect(value.kind).toBe("SINGLE");
}

/** Retries an assertion until it passes, for work running after the response. */
export const waitFor = async (
  assertion: () => Promise<void>,
  deadline = Date.now() + 15_000,
): Promise<void> => {
  try {
    await assertion();
  } catch (error) {
    if (Date.now() >= deadline) {
      throw error;
    }
    await Bun.sleep(20);
    await waitFor(assertion, deadline);
  }
};

export const mockUtapi = async () => {
  const imagesModule = await import("@rechop/server/lib/images");
  const uploadedFiles: UploadedFileData[] = [];

  const createUploadedFileData = (uploadedFile: File): UploadedFileData => ({
    key: `mock-key-${Date.now()}-${crypto.randomUUID()}`,
    url: "https://mock-uploadthing.com/image.webp",
    appUrl: "https://mock-uploadthing.com/image.webp",
    ufsUrl: "https://mock-uploadthing.com/image.webp",
    name: uploadedFile.name,
    size: uploadedFile.size,
    customId: (uploadedFile as File & { customId?: string }).customId ?? null,
    type: "image/webp",
    fileHash: "mock-hash",
  });

  const createResult = (uploadedFile: File): UploadFileResult => {
    const data = createUploadedFileData(uploadedFile);
    uploadedFiles.push(data);
    return { data, error: null };
  };

  const uploadFiles = spyOn(
    imagesModule.utapi,
    "uploadFiles",
  ).mockImplementation(((files: File | File[]) =>
    Promise.resolve(
      Array.isArray(files) ? files.map(createResult) : createResult(files),
    )) as typeof imagesModule.utapi.uploadFiles);

  /** Like UTApi: the next batch resolves, with an error for one file. Returns its keys, filled on upload. */
  const failNextUpload = (failedIndex: number) => {
    const keys: string[] = [];
    uploadFiles.mockImplementationOnce(((
      files: (File & { customId: string })[],
    ) => {
      keys.push(...files.map(({ customId }) => customId));
      return Promise.resolve(
        files.map((uploadedFile, index): UploadFileResult =>
          index === failedIndex
            ? {
                data: null,
                error: {
                  code: "UPLOAD_FAILED",
                  message: "boom",
                  data: undefined,
                },
              }
            : createResult(uploadedFile),
        ),
      );
    }) as unknown as typeof imagesModule.utapi.uploadFiles);
    return keys;
  };

  const deleteFiles = spyOn(
    imagesModule.utapi,
    "deleteFiles",
  ).mockImplementation(((keys: string | string[]) =>
    Promise.resolve({
      success: true,
      deletedCount: [keys].flat().length,
    })) as typeof imagesModule.utapi.deleteFiles);

  return { uploadedFiles, uploadFiles, deleteFiles, failNextUpload };
};

export const mockRemoteImages = async () => {
  const { network } = await import("@rechop/server/lib/remote-file");
  const answers = new Map<string, () => Response>();
  const addresses = new Map<string, string[]>();
  const silent = new Set<string>();
  const resolve = spyOn(network, "resolve").mockImplementation((host) =>
    silent.has(host)
      ? Promise.withResolvers<string[]>().promise
      : Promise.resolve(addresses.get(host) ?? ["93.184.215.14"]),
  );
  const request = spyOn(network, "request").mockImplementation((url, init) => {
    const host = new Headers(init.headers as Record<string, string>).get(
      "host",
    );
    const answer = answers.get(`https://${host}${url.pathname}`);
    return Promise.resolve(answer?.() ?? new Response(null, { status: 404 }));
  });
  const serve = (
    answer: () => Response,
    path = `${crypto.randomUUID()}.jpg`,
  ) => {
    const url = `https://${crypto.randomUUID()}.example.com/${path}`;
    answers.set(url, answer);
    return url;
  };
  return {
    addresses,
    answers,
    request,
    resolve,
    serve,
    silent,
    serveFile: (path: string) => serve(() => new Response(Bun.file(path))),
  };
};

export const verifyEmail = async ({ db }: TestDatabase, userId: string) => {
  await db.transaction((tx) =>
    tx
      .update(userTable)
      .set({ emailVerified: true })
      .where(eq(userTable.id, userId)),
  );
};

export const enableTwoFactor = async ({ db }: TestDatabase, userId: string) => {
  await db
    .update(userTable)
    .set({ twoFactorEnabled: true })
    .where(eq(userTable.id, userId));
};

export const createSessionCookie = async (
  testDb: TestDatabase,
  kind: "customer" | "member" = "member",
) => (await createSession(testDb, kind)).cookie;

export const createSession = async (
  testDb: TestDatabase,
  kind: "customer" | "member" = "member",
  {
    role = "user",
    twoFactor = kind === "member",
    organization = "shop",
  }: {
    role?: "admin" | "user";
    twoFactor?: boolean;
    organization?: "shop" | "own";
  } = {},
) => {
  await mockStripe();
  const { auth } = await import("@rechop/server/plugins/auth.plugin");
  const email = `${randomLowerString()}@example.com`;
  const { user } = await auth.api.createUser({
    body: { email, password: "password", name: kind, role },
  });
  await verifyEmail(testDb, user.id);
  const organizationId =
    kind === "member"
      ? await joinOrganization(testDb, user.id, organization)
      : null;
  const { headers } = await auth.api.signInEmail({
    body: { email, password: "password" },
    returnHeaders: true,
  });
  if (twoFactor) {
    await enableTwoFactor(testDb, user.id);
  }
  const cookie = headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  return { userId: user.id, email, organizationId, cookie };
};

const joinOrganization = async (
  testDb: TestDatabase,
  userId: string,
  organization: "shop" | "own",
) => {
  if (organization === "shop") {
    await testDb.db.insert(memberTable).values({
      id: crypto.randomUUID(),
      organizationId: testDb.shopOrganizationId,
      userId,
      role: "owner",
      createdAt: new Date(),
    });
    return testDb.shopOrganizationId;
  }
  const { auth } = await import("@rechop/server/plugins/auth.plugin");
  const { id } = await auth.api.createOrganization({
    body: {
      name: `Shop ${userId}`,
      slug: randomLowerString(16),
      userId,
    },
  });
  await testDb.db.transaction(async (tx) => {
    await setTenant(tx, id);
    await tx.insert(localeTable).values({
      code: LOCALE,
      searchConfig: "french",
      enabled: true,
      isDefault: true,
    });
  });
  return id;
};

export const speakEnglish = async (cookie: string) => {
  const { localeRouter } = await import("@rechop/server/modules/locales");
  const { locales } = treaty(localeRouter, { headers: { cookie } });
  await locales.post({ code: "en" });
  const { data } = await locales({ code: "en" }).patch({
    enabled: true,
    isDefault: true,
  });
  expect(data).toEqual({ code: "en", enabled: true, isDefault: true });
};

export const createMember = async (
  testDb: TestDatabase,
  organization: "shop" | "own" = "own",
) => {
  const { userId, organizationId, cookie } = await createSession(
    testDb,
    "member",
    { organization },
  );
  const [user] = await testDb.db
    .select()
    .from(userTable)
    .where(eq(userTable.id, userId));
  expectDefined(user);
  expectDefined(organizationId);
  return { cookie, organizationId, user };
};

type Filled = "cancelUrl" | "returnUrl" | "termsId" | "withdrawalUrl";
type CheckoutBody = Omit<OrderModel.checkoutBody, Filled> &
  Partial<Pick<OrderModel.checkoutBody, Filled>>;

export const pagesOf = (site: string) => ({
  returnUrl: `${site}/checkout/success`,
  cancelUrl: `${site}/cart`,
  withdrawalUrl: `${site}/withdrawal`,
});

type PlacedOrder = CheckoutBody &
  CartModel.itemsBody & { discountCode?: string; locale?: languageCode };

export const termsIdOf = async (
  storeId: string,
  locale: languageCode = LOCALE,
) => {
  const { legalRouter } = await import("@rechop/server/modules/legal");
  const { data } = await treaty(legalRouter)
    .stores({ storeId })
    .legal.get({ query: { locale } });
  return data?.terms?.id ?? Bun.randomUUIDv7();
};

export const shopperAt = async (
  headers: Record<string, string>,
  storeId: string,
) => {
  const [{ cartRouter }, { storeOrdersRouter }] = await Promise.all([
    import("@rechop/server/modules/carts"),
    import("@rechop/server/modules/orders"),
  ]);
  const { cart, checkout: asked } = treaty<typeof cartRouter>(cartRouter, {
    headers,
  }).stores({ storeId });
  const site = "origin" in headers ? headers.origin : shopOrigin;
  const checkout = {
    ...asked,
    return: asked.return,
    post: async (
      { termsId, ...body }: CheckoutBody,
      options: Parameters<typeof asked.post>[1],
    ) =>
      await asked.post(
        {
          ...pagesOf(`${site}/${options.query.locale}`),
          ...body,
          termsId: termsId ?? (await termsIdOf(storeId, options.query.locale)),
        },
        options,
      ),
  };
  const { orders } = treaty<typeof storeOrdersRouter>(storeOrdersRouter, {
    headers,
  }).stores({ storeId });
  const replaceCartAndPay = async ({
    items,
    discountCode,
    locale = LOCALE,
    ...body
  }: PlacedOrder) => {
    const query = { locale };
    const held = await cart.get({ query });
    if (held.error) {
      return held;
    }
    const filled = await cart.patch(
      {
        items: {
          remove: held.data.lines.flatMap(({ id }) => id ?? []),
          add: items,
        },
        discountCode: discountCode ?? null,
      },
      { query },
    );
    return filled.error ? filled : await checkout.post(body, { query });
  };
  let last: Promise<unknown> = Promise.resolve();
  const placeAfter = async (previous: typeof last, body: PlacedOrder) => {
    await Promise.allSettled([previous]);
    return await replaceCartAndPay(body);
  };
  const order = (body: PlacedOrder) => {
    const placed = placeAfter(last, body);
    last = placed;
    return placed;
  };
  return { cart, checkout, order, orders };
};

export const BUYER_NAME = "Test User";

export const buyerEmail = (buyer: string) =>
  `${buyer.toLowerCase()}@example.com`;

export const signInShopper = async ({
  buyer = crypto.randomUUID(),
  origin = shopOrigin,
  proxyHeaders = {},
  storeId,
}: {
  buyer?: string;
  origin?: string;
  proxyHeaders?: Record<string, string>;
  storeId: string;
}) => {
  const { visitorOn } = await import("./customers");
  const visitor = visitorOn(origin, storeId);
  const email = buyerEmail(buyer);
  const { customer, token } = await visitor.enterByCode(email);
  const { error } = await visitor.account.patch({ name: BUYER_NAME });
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  const headers = { ...proxyHeaders, authorization: `Bearer ${token}`, origin };
  return {
    account: visitor.account,
    askCode: visitor.askCode,
    buyer,
    customerId: customer.id,
    email,
    headers,
    token,
    ...(await shopperAt(headers, storeId)),
  };
};

export const newBuyer = () => crypto.randomUUID();

export const shopperHeaders = async (
  origin = shopOrigin,
  storeId?: string,
  buyer?: string,
) => {
  const { spiceWorldStoreId } = await import("../setup");
  const { headers } = await signInShopper({
    buyer,
    origin,
    storeId: storeId ?? spiceWorldStoreId,
  });
  return headers;
};

export const createShopper = async (_testDb?: TestDatabase) => {
  const { spiceWorldStoreId } = await import("../setup");
  const buyer = crypto.randomUUID();
  const shopAt = (origin: string, storeId: string) =>
    signInShopper({ buyer, origin, storeId });
  return { ...(await shopAt(shopOrigin, spiceWorldStoreId)), shopAt };
};

export type Shopper = Awaited<ReturnType<typeof createShopper>>;

export const WHOLE_PAYMENT = 1_000_000_000;

const createStripeMock = async () => {
  const [{ stripeClient }, { deployment }] = await Promise.all([
    import("@rechop/server/lib/stripe"),
    import("@rechop/server/lib/env"),
  ]);
  const onAccount = (options?: Stripe.RequestOptions) => {
    if (!options?.stripeAccount) {
      throw new Error("Stripe call made on the platform account");
    }
    return options.stripeAccount;
  };
  const owned = (
    owners: Map<string, string>,
    id: string,
    options?: Stripe.RequestOptions,
  ) => {
    const account = onAccount(options);
    const owner = owners.get(id);
    if (owner && owner !== account) {
      throw new Error(`No such object: '${id}' on ${account}`);
    }
  };
  const statuses = new Map<string, "open" | "complete" | "expired">();
  const amounts = new Map<string, number>();
  const paymentIntents = new Map<string, string>();
  const unreadable = new Set<string>();
  const movedPayments = new Map<string, string[]>();
  const listEvents = spyOn(stripeClient.events, "list").mockImplementation(((
    _params: unknown,
    options?: Stripe.RequestOptions,
  ) => {
    const account = onAccount(options);
    if (unreadable.has(account)) {
      throw new Error("Stripe is down for this account");
    }
    return (movedPayments.get(account) ?? []).map((payment_intent) => ({
      data: { object: { payment_intent } },
    }));
  }) as never);
  const couponAmounts = new Map<string, number>();
  const sessionAccounts = new Map<string, string>();
  const couponAccounts = new Map<string, string>();
  const beforeCreate = new Map<string, () => Promise<unknown>>();
  const beforeExpire = new Map<string, () => Promise<unknown>>();
  const beforeDeleteCoupon = new Map<string, () => Promise<unknown>>();
  const refunds = new Map<string, { amount: number; status: string }[]>();
  const disputes = new Map<string, { amount: number; status: string }[]>();
  const paymentDeployments = new Map<string, string>();
  const afterListRefunds = new Map<string, () => Promise<unknown>>();
  const beforeRetrievePayment = new Map<string, () => Promise<unknown>>();
  const fees = new Map<
    string,
    { amount: number; amount_refunded: number; id: string }
  >();
  const listRefunds = spyOn(stripeClient.refunds, "list").mockImplementation(((
    { payment_intent = "" }: Stripe.RefundListParams,
    options?: Stripe.RequestOptions,
  ) => {
    onAccount(options);
    return {
      autoPagingToArray: async () => {
        if (unreadable.has(payment_intent)) {
          throw new Error("Stripe is down for this payment");
        }
        const rows = refunds.get(payment_intent) ?? [];
        const next = afterListRefunds.get(payment_intent);
        afterListRefunds.delete(payment_intent);
        await next?.();
        return rows;
      },
    };
  }) as never);
  const listDisputes = spyOn(stripeClient.disputes, "list").mockImplementation(
    ((
      { payment_intent = "" }: Stripe.DisputeListParams,
      options?: Stripe.RequestOptions,
    ) => {
      onAccount(options);
      return {
        autoPagingToArray: () =>
          Promise.resolve(disputes.get(payment_intent) ?? []),
      };
    }) as never,
  );
  const retrievePayment = spyOn(
    stripeClient.paymentIntents,
    "retrieve",
  ).mockImplementation((async (
    id: string,
    _params: unknown,
    options?: Stripe.RequestOptions,
  ) => {
    onAccount(options);
    const next = beforeRetrievePayment.get(id);
    beforeRetrievePayment.delete(id);
    await next?.();
    return {
      id,
      metadata: {
        orderId: id.replace("pi_", ""),
        deployment: paymentDeployments.get(id) ?? deployment,
      },
      latest_charge: { application_fee: fees.get(id) ?? null },
    };
  }) as never);
  const returnFee = spyOn(
    stripeClient.applicationFees,
    "createRefund",
  ).mockResolvedValue({} as never);
  const refundOutcomes = new Map<
    string,
    () => Promise<Pick<Stripe.Refund, "status">>
  >();
  const { sessions } = stripeClient.checkout;
  const billing = createBillingMock(stripeClient);
  const create = spyOn(sessions, "create").mockImplementation((async (
    params: Stripe.Checkout.SessionCreateParams,
    options?: Stripe.RequestOptions,
  ) => {
    if (params.mode === "subscription") {
      return billing.openPage(params);
    }
    const { line_items = [], discounts = [] } = params;
    const account = onAccount(options);
    await Promise.all(
      line_items.map(({ price_data }) =>
        beforeCreate.get(price_data?.product_data?.name ?? "")?.(),
      ),
    );
    const id = `cs_test_${crypto.randomUUID()}`;
    statuses.set(id, "open");
    sessionAccounts.set(id, account);
    amounts.set(
      id,
      line_items.reduce(
        (sum, { price_data, quantity }) =>
          sum + (price_data?.unit_amount ?? 0) * (quantity ?? 1),
        0,
      ) -
        discounts.reduce(
          (sum, { coupon }) => sum + (couponAmounts.get(coupon ?? "") ?? 0),
          0,
        ),
    );
    return { id, url: "https://checkout.example.com", status: "open" };
  }) as never);
  const coupons = spyOn(stripeClient.coupons, "create").mockImplementation(((
    { amount_off }: Stripe.CouponCreateParams,
    options?: Stripe.RequestOptions,
  ) => {
    const id = `co_${crypto.randomUUID()}`;
    couponAccounts.set(id, onAccount(options));
    couponAmounts.set(id, amount_off ?? 0);
    return Promise.resolve({ id });
  }) as never);
  const deleteCoupon = spyOn(stripeClient.coupons, "del").mockImplementation(
    (async (id: string, _params: unknown, options?: Stripe.RequestOptions) => {
      owned(couponAccounts, id, options);
      await beforeDeleteCoupon.get(id)?.();
      return { id, deleted: true };
    }) as never,
  );
  const retrieve = spyOn(sessions, "retrieve").mockImplementation(((
    id: string,
    _params: unknown,
    options?: Stripe.RequestOptions,
  ) => {
    owned(sessionAccounts, id, options);
    if (unreadable.has(id)) {
      return Promise.reject(new Error("Stripe is down for this session"));
    }
    return Promise.resolve({
      id,
      status: statuses.get(id),
      amount_total: amounts.get(id) ?? null,
      payment_intent: paymentIntents.get(id) ?? null,
    });
  }) as never);
  const expire = spyOn(sessions, "expire").mockImplementation((async (
    id: string,
    _params: unknown,
    options?: Stripe.RequestOptions,
  ) => {
    if (billing.pages.has(id)) {
      return await billing.expirePage(id);
    }
    owned(sessionAccounts, id, options);
    await beforeExpire.get(id)?.();
    if (statuses.get(id) !== "open") {
      throw new Error("Only an open Checkout Session can be expired");
    }
    statuses.set(id, "expired");
    return { id, status: "expired" };
  }) as never);
  const refund = spyOn(stripeClient.refunds, "create").mockImplementation(
    (async (
      { payment_intent = "" }: Stripe.RefundCreateParams,
      options?: Stripe.RequestOptions,
    ) => {
      onAccount(options);
      const status =
        (await refundOutcomes.get(payment_intent)?.())?.status ?? "succeeded";
      refunds.set(payment_intent, [
        ...(refunds.get(payment_intent) ?? []),
        { amount: WHOLE_PAYMENT, status },
      ]);
      return { id: `re_${crypto.randomUUID()}`, status };
    }) as never,
  );
  const { accounts, accountLinks } = stripeClient.v2.core;
  const cardPayments = new Map<string, "active" | "pending" | "rejected">();
  const closedAccounts = new Set<string>();
  const accountOf = (id: string, include: readonly string[] = []) => ({
    id,
    closed: closedAccounts.has(id),
    configuration: include.includes("configuration.merchant")
      ? {
          merchant: {
            capabilities: {
              card_payments: { status: cardPayments.get(id) ?? "pending" },
            },
          },
        }
      : null,
    requirements: include.includes("requirements")
      ? {
          summary: {
            minimum_deadline:
              cardPayments.get(id) === "active"
                ? undefined
                : { status: "currently_due", time: "2027-01-31T00:00:00.000Z" },
          },
        }
      : null,
  });
  const accountIds = new Map<string, { id: string; params: string }>();
  const downFor = new Set<string>();
  const beforeOpenAccount = new Map<string, () => Promise<unknown>>();
  const openAccount = spyOn(accounts, "create").mockImplementation((async (
    params: Stripe.V2.Core.AccountCreateParams,
    options?: Stripe.RequestOptions,
  ) => {
    const key = options?.idempotencyKey ?? crypto.randomUUID();
    const sent = JSON.stringify(params);
    if (sent.includes('"contact_email"') || sent.includes('"display_name"')) {
      return Promise.reject(
        new Error("Connect platforms based in FR send these by account token"),
      );
    }
    if ([...downFor].some((organizationId) => sent.includes(organizationId))) {
      return Promise.reject(
        new Stripe.errors.StripeAPIError({ message: "down" }),
      );
    }
    const known = accountIds.get(key);
    if (known && known.params !== sent) {
      return Promise.reject(
        new Error(
          "Keys for idempotent requests can only be used with the same parameters",
        ),
      );
    }
    const id = known?.id ?? `acct_${crypto.randomUUID()}`;
    accountIds.set(key, { id, params: sent });
    if (sent.includes('"country":"kp"')) {
      return Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "capability_not_available_in_country",
          message: "Requested capability is not available in your country.",
          type: "invalid_request_error",
        }),
      );
    }
    const merchantId = String(params.metadata?.organizationId);
    await beforeOpenAccount.get(merchantId)?.();
    return accountOf(id, params.include);
  }) as never);
  const afterReadAccount = new Map<string, () => Promise<unknown>>();
  const readAccount = spyOn(accounts, "retrieve").mockImplementation((async (
    id: string,
    params?: Stripe.V2.Core.AccountRetrieveParams,
  ) => {
    const account = accountOf(id, params?.include);
    await afterReadAccount.get(id)?.();
    return account;
  }) as never);
  const linkAccount = spyOn(accountLinks, "create").mockImplementation(((
    params: Stripe.V2.Core.AccountLinkCreateParams,
  ) =>
    Promise.resolve({
      url: `https://connect.stripe.com/${params.use_case.type}/${params.account}`,
    })) as never);
  return {
    afterListRefunds,
    amounts,
    billing,
    listEvents,
    movedPayments,
    paymentIntents,
    unreadable,
    afterReadAccount,
    beforeCreate,
    beforeDeleteCoupon,
    beforeExpire,
    beforeOpenAccount,
    beforeRetrievePayment,
    cardPayments,
    closedAccounts,
    coupons,
    create,
    downFor,
    deleteCoupon,
    disputes,
    expire,
    fees,
    linkAccount,
    openAccount,
    paymentDeployments,
    readAccount,
    refund,
    refundOutcomes,
    refunds,
    returnFee,
    sessionAccounts,
    statuses,
    restore: () => {
      activeStripe = undefined;
      billing.restore();
      for (const spy of [
        coupons,
        deleteCoupon,
        create,
        retrieve,
        expire,
        refund,
        listEvents,
        listRefunds,
        listDisputes,
        retrievePayment,
        returnFee,
        openAccount,
        readAccount,
        linkAccount,
      ]) {
        spy.mockRestore();
      }
    },
  };
};

let activeStripe: ReturnType<typeof createStripeMock> | undefined;

export const mockStripe = () => {
  activeStripe ??= createStripeMock();
  return activeStripe;
};

export function randomLowerString(length = 10): string {
  const chars = "abcdefghijklmnopqrstuvwxyz";
  let result = "";
  for (let i = 0; i < length; i += 1) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

const randomInt = (low: number, high: number) =>
  low + Math.floor(Math.random() * (high - low + 1));

const pick = <T>(items: readonly T[], amount: number): T[] =>
  items.toSorted(() => Math.random() - 0.5).slice(0, amount);

const ATTRIBUTE_VALUES = {
  size: ["small", "medium", "large", "extra large", "xxl"],
  color: ["black", "white", "red", "blue", "green"],
  weight: ["50g", "100g", "250g", "500g", "1kg"],
  material: ["cotton", "polyester", "leather", "metal", "wood"],
  style: ["classic", "modern", "vintage", "minimalist", "rustic"],
  origin: ["france", "italy", "japan", "usa", "spain"],
} as const satisfies Record<string, readonly string[]>;

export const ATTRIBUTE_NAMES = Object.keys(ATTRIBUTE_VALUES) as Array<
  keyof typeof ATTRIBUTE_VALUES
>;

interface CreateTestCategoryOptions {
  attributeCount?: number;
  attributeValueCount?: number;
  name?: string;
  organizationId?: string;
  testDb: Awaited<ReturnType<typeof createTestDatabase>>;
}

/**
 * Creates a test category with randomized attributes and values for integration tests.
 *
 * @param testDb - The test database instance
 * @param name - Optional category name (defaults to "test category {random}")
 * @param attributeCount - Number of attributes to create (default: 0)
 *   - 0: No attributes created
 *   - 1-6: Creates exactly that many random attributes
 * @param attributeValueCount - Optional number of values per attribute (default: random 2-5)
 *   - When undefined: Each attribute gets 2-5 random values (current behavior)
 *   - When 1-5: Each attribute gets exactly N values (deterministic)
 *   - Throws if > 5 (exceeds pool size)
 *   - Throws if <= 0 (invalid)
 *   - Throws if attributeCount is 0 (logical mismatch)
 *
 * @returns Category with nested attributes and their values
 *
 * @example
 * // Random behavior (backward compatible)
 * const category = await createTestCategory({ testDb, attributeCount: 2 });
 * // Each attribute has 2-5 random values
 *
 * @example
 * // Deterministic behavior (new)
 * const category = await createTestCategory({ testDb, attributeCount: 2, attributeValueCount: 3 });
 * // Each attribute has exactly 3 values
 *
 * @throws {Error} If attributeValueCount > 5
 * @throws {Error} If attributeValueCount <= 0
 * @throws {Error} If attributeCount is 0 but attributeValueCount is provided
 */
export const createTestCategory = async ({
  testDb,
  name,
  attributeCount = 0,
  attributeValueCount,
  organizationId,
}: CreateTestCategoryOptions) => {
  const testId = randomLowerString(8);
  const categoryName = name ?? `test category ${testId}`;

  if (attributeCount > ATTRIBUTE_NAMES.length) {
    throw new Error(
      `attributeCount cannot be greater than ${ATTRIBUTE_NAMES.length}`,
    );
  }

  // Validate attributeValueCount if provided
  if (attributeValueCount !== undefined) {
    if (attributeValueCount <= 0) {
      throw new Error(
        `attributeValueCount must be greater than 0, got ${attributeValueCount}`,
      );
    }

    if (attributeValueCount > 5) {
      throw new Error(
        `attributeValueCount cannot exceed maximum pool size of 5, got ${attributeValueCount}`,
      );
    }

    if (attributeCount === 0 && attributeValueCount > 0) {
      throw new Error(
        `attributeCount must be greater than 0 when attributeValueCount is specified (received attributeCount: 0, attributeValueCount: ${attributeValueCount})`,
      );
    }
  }

  // Support attributeCount: 0 for categories without attributes
  const selectedAttributes =
    attributeCount === 0 ? [] : pick(ATTRIBUTE_NAMES, attributeCount);

  return await testDb.db.transaction(async (tx) => {
    if (organizationId) {
      await setTenant(tx, organizationId);
    }
    const categoryId = Bun.randomUUIDv7();
    const imageId = Bun.randomUUIDv7();
    await tx.insert(imageTable).values({
      id: imageId,
      keyThumb: `key-thumb-${testId}`,
      keyMedium: `key-medium-${testId}`,
      keyLarge: `key-large-${testId}`,
      urlThumb: `https://test-url.com/${testId}-thumb.webp`,
      urlMedium: `https://test-url.com/${testId}-medium.webp`,
      urlLarge: `https://test-url.com/${testId}-large.webp`,
      position: 0,
    });
    const date = new Date();
    await tx.insert(categoryTable).values({
      id: categoryId,
      imageId,
      position: 0,
      createdAt: date,
      updatedAt: date,
    });
    await tx
      .insert(categoryTranslationTable)
      .values({ categoryId, locale: LOCALE, name: categoryName });
    const attributes = selectedAttributes.map((attrName) => ({
      id: Bun.randomUUIDv7(),
      name: attrName,
      categoryId,
      values: pick(
        ATTRIBUTE_VALUES[attrName],
        attributeValueCount ?? randomInt(2, ATTRIBUTE_VALUES[attrName].length),
      ),
    }));
    const values = attributes.flatMap((attribute) =>
      attribute.values.map((value) => ({
        id: Bun.randomUUIDv7(),
        attributeId: attribute.id,
        value,
      })),
    );
    if (attributes.length) {
      await tx.insert(attributeTable).values(
        attributes.map(({ id, categoryId: owner }) => ({
          id,
          categoryId: owner,
        })),
      );
      await tx.insert(attributeTranslationTable).values(
        attributes.map((attribute) => ({
          attributeId: attribute.id,
          categoryId,
          locale: LOCALE,
          name: attribute.name,
        })),
      );
      await tx
        .insert(attributeValueTable)
        .values(values.map(({ id, attributeId }) => ({ id, attributeId })));
      await tx.insert(attributeValueTranslationTable).values(
        values.map(({ id, attributeId, value }) => ({
          attributeValueId: id,
          attributeId,
          locale: LOCALE,
          value,
        })),
      );
    }
    const category = await tx.query.category.findFirst({
      where: { id: categoryId },
      with: { attributes: { with: { values: true } } },
    });
    expectDefined(category);
    return {
      ...category,
      name: categoryName,
      attributes: category.attributes.map((attribute) => ({
        ...attribute,
        name: attributes.find(({ id }) => id === attribute.id)?.name as string,
        values: attribute.values.map((value) => ({
          ...value,
          value: values.find(({ id }) => id === value.id)?.value as string,
        })),
      })),
    };
  });
};

type Db = Pick<TestDatabase["db"], "transaction">;

type VariantInput = ProductModel.singlePostBody["variants"][number];
export type OwnStockVariant = Omit<VariantInput, "stock"> & {
  inventory: { lowStockAt?: number; quantity: number };
};

export const ownStock = <
  T extends { inventory: { lowStockAt?: number; quantity: number } },
>(
  variants: T[],
) => ({
  inventories: variants.map(({ inventory }, index) => ({
    ref: `own-${index}`,
    name: `stock ${index}`,
    dimension: "COUNT" as const,
    ...inventory,
  })),
  variants: variants.map(({ inventory, ...variant }, index) => ({
    ...(variant as Omit<T, "inventory">),
    stock: [{ ref: `own-${index}`, quantityPerUnit: 1 }],
  })),
});

export const inventoryOf = (
  product: Pick<ProductModel.singleResult, "inventories">,
  variant: Pick<ProductModel.singleResult["variants"][number], "stock">,
) => {
  const inventory = product.inventories.find(
    ({ id }) => id === variant.stock?.[0]?.inventoryId,
  );
  expectDefined(inventory);
  return inventory;
};

type TenantTx = Pick<TestTx, "select" | "insert">;

export const tenantPriceList = async (tx: TenantTx) => {
  const storeId = await merchantStoreId(tx);
  const [store] = await tx
    .select({ id: storeTable.priceListId, currency: storeTable.currency })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  expectDefined(store);
  return store;
};

export const tenantLocation = async (tx: Pick<TestTx, "select">) => {
  const [location] = await tx
    .select({ id: locationTable.id })
    .from(locationTable)
    .where(eq(locationTable.organizationId, currentTenant))
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id))
    .limit(1);
  expectDefined(location);
  return location.id;
};

export const tenantPool = async (tx: Pick<TestTx, "insert" | "select">) => {
  const [pool] = await tx
    .select({ id: stockPoolTable.id })
    .from(stockPoolTable)
    .where(eq(stockPoolTable.organizationId, currentTenant))
    .orderBy(asc(stockPoolTable.createdAt), asc(stockPoolTable.id))
    .limit(1);
  if (pool) {
    return pool.id;
  }
  const stockPoolId = Bun.randomUUIDv7();
  await tx.insert(stockPoolTable).values({ id: stockPoolId });
  await tx.insert(stockPoolLocationTable).values({
    stockPoolId,
    locationId: await tenantLocation(tx),
    priority: 0,
  });
  return stockPoolId;
};

export const placeStock = async (
  tx: Pick<TestTx, "select" | "insert">,
  inventoryIds: string[],
) => {
  const locationId = await tenantLocation(tx);
  await tx.insert(inventoryLevelTable).select(
    tx
      .select({
        inventoryId: inventoryTable.id,
        locationId: sql<string>`${locationId}::uuid`.as("locationId"),
        organizationId: inventoryTable.organizationId,
        onHand: inventoryTable.onHand,
        reserved: inventoryTable.reserved,
      })
      .from(inventoryTable)
      .where(inArray(inventoryTable.id, inventoryIds)),
  );
};

export const holdStock = async (
  tx: Pick<TestTx, "select" | "update">,
  inventoryId: string,
  quantity: number,
) => {
  const locationId = await tenantLocation(tx);
  await tx
    .update(inventoryLevelTable)
    .set({ reserved: sql`${inventoryLevelTable.reserved} + ${quantity}` })
    .where(
      and(
        eq(inventoryLevelTable.inventoryId, inventoryId),
        eq(inventoryLevelTable.locationId, locationId),
      ),
    );
  await tx
    .update(inventoryTable)
    .set({ reserved: sql`${inventoryTable.reserved} + ${quantity}` })
    .where(eq(inventoryTable.id, inventoryId));
};

export const insertPrices = async (
  tx: TenantTx,
  prices: { variantId: string; amount: number }[],
) => {
  if (!prices.length) {
    return;
  }
  const list = await tenantPriceList(tx);
  await tx
    .insert(priceTable)
    .values(prices.map((price) => ({ ...price, priceListId: list.id })));
};

export const insertVariant = async (
  db: Db,
  {
    stock = 10,
    lowStockAt = 0,
    price,
    ...variant
  }: Omit<typeof productVariantTable.$inferInsert, "id"> & {
    lowStockAt?: number;
    price: number;
    stock?: number;
  },
) => {
  const inventoryId = Bun.randomUUIDv7();
  return await db.transaction(async (tx) => {
    await tx.insert(inventoryTable).values({
      id: inventoryId,
      productId: variant.productId,
      name: `stock ${inventoryId}`,
      onHand: stock,
      lowStockAt,
    });
    await placeStock(tx, [inventoryId]);
    const [inserted] = await tx
      .insert(productVariantTable)
      .values({ ...variant, id: Bun.randomUUIDv7() })
      .returning();
    expectDefined(inserted);
    await insertPrices(tx, [{ variantId: inserted.id, amount: price }]);
    await tx.insert(variantInventoryTable).values({
      variantId: inserted.id,
      productId: variant.productId,
      inventoryId,
      quantityPerUnit: 1,
    });
    await refreshPerUnit(tx, [inventoryId]);
    await refreshListing(tx, [variant.productId]);
    return { ...inserted, price, inventoryId };
  });
};

/** Inserts a product with one variant using the given attribute values. */
export const createProductUsingValues = async (
  testDb: TestDatabase,
  categoryId: string,
  valueIds: string[],
) => {
  const id = Bun.randomUUIDv7();
  await testDb.db.transaction(async (tx) => {
    await insertProducts(tx, [
      {
        id,
        name: `product ${randomLowerString()}`,
        description: "uses attribute values",
        categoryId,
      },
    ]);
    const variant = await insertVariant(tx, { productId: id, price: 100 });
    await tx
      .insert(attributeValueToProductVariantTable)
      .values(valueIds.map((a) => ({ a, b: variant.id })));
  });
  return id;
};

/** Inserts bare products (no variants, no images) in a fresh category. */
export const createTestProducts = async (
  testDb: TestDatabase,
  amount: number,
  status: ProductModel.productStatus = "PUBLISHED",
  organizationId?: string,
) => {
  const category = await createTestCategory({ testDb, organizationId });
  return await testDb.db.transaction(async (tx) => {
    if (organizationId) {
      await setTenant(tx, organizationId);
    }
    const products = await insertProducts(
      tx,
      Array.from({ length: amount }, () => ({
        id: Bun.randomUUIDv7(),
        name: `test product ${randomLowerString(8)}`,
        description: "Test product description",
        status,
        categoryId: category.id,
        updatedAt: new Date(),
      })),
    );
    await refreshListing(
      tx,
      products.map(({ id }) => id),
    );
    return products;
  });
};

export const insertImage = async (
  { db }: TestDatabase,
  productId: string,
  position = 0,
) => {
  const key = crypto.randomUUID();
  const [image] = await db
    .insert(imageTable)
    .values({
      id: Bun.randomUUIDv7(),
      productId,
      position,
      keyThumb: `thumb-${key}`,
      keyMedium: `medium-${key}`,
      keyLarge: `large-${key}`,
      urlThumb: `https://images.test/${key}-thumb.webp`,
      urlMedium: `https://images.test/${key}-medium.webp`,
      urlLarge: `https://images.test/${key}-large.webp`,
    })
    .returning();
  expectDefined(image);
  return image;
};

/** Inserts a variant in a fresh product. */
export const createTestVariant = async (
  testDb: TestDatabase,
  {
    price = 1099,
    stock = 10,
    lowStockAt = 0,
    status = "PUBLISHED",
    cover = false,
  }: {
    cover?: boolean;
    lowStockAt?: number;
    price?: number;
    status?: ProductModel.productStatus;
    stock?: number;
  } = {},
) => {
  const [product] = await createTestProducts(testDb, 1, status);
  expectDefined(product);
  if (cover) {
    await insertImage(testDb, product.id);
  }
  const variant = await insertVariant(testDb.db, {
    productId: product.id,
    price,
    stock,
    lowStockAt,
    sku: crypto.randomUUID(),
  });
  return { ...variant, productName: product.name };
};

export const meetAtStripe = (
  beforeCreate: Map<string, () => Promise<unknown>>,
  productName: string,
  count: number,
) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  let arrived = 0;
  beforeCreate.set(productName, () => {
    arrived += 1;
    if (arrived === count) {
      resolve();
    }
    return promise;
  });
};

export const createSharedVariants = async (
  testDb: TestDatabase,
  { quantity, usages }: { quantity: number; usages: number[] },
) => {
  const [product] = await createTestProducts(testDb, 1);
  expectDefined(product);
  const inventoryId = Bun.randomUUIDv7();
  return await testDb.db.transaction(async (tx) => {
    await tx.insert(inventoryTable).values({
      id: inventoryId,
      productId: product.id,
      name: "shared stock",
      dimension: "MASS",
      onHand: quantity,
    });
    await placeStock(tx, [inventoryId]);
    const variants = await tx
      .insert(productVariantTable)
      .values(
        usages.map(() => ({
          id: Bun.randomUUIDv7(),
          productId: product.id,
        })),
      )
      .returning();
    await insertPrices(
      tx,
      variants.map(({ id }, index) => ({
        variantId: id,
        amount: (usages[index] as number) / 100,
      })),
    );
    await tx.insert(variantInventoryTable).values(
      variants.map(({ id }, index) => ({
        variantId: id,
        productId: product.id,
        inventoryId,
        quantityPerUnit: usages[index] as number,
      })),
    );
    await refreshPerUnit(tx, [inventoryId]);
    await refreshListing(tx, [product.id]);
    return variants.map((variant, index) => ({
      ...variant,
      price: (usages[index] as number) / 100,
      inventoryId,
    }));
  });
};

export const seenByStaff = ({
  withdrawable: _withdrawable,
  withdrawnAt: _withdrawnAt,
  ...order
}: OrderModel.shopperOrder): OrderModel.orderResult => ({
  ...order,
  withdrawals: [],
  applicationFeeAmount: 0,
  disputed: false,
  lostAmount: 0,
  notEmailed: false,
  customer: {
    id: expect.any(String),
    name: expect.any(String),
    email: expect.any(String),
  },
  stripeAccountId: expect.any(String),
  stripeSessionId: expect.any(String),
  stripePaymentIntentId: null,
  fulfillments: order.fulfillments.map((parcel) => ({
    ...parcel,
    location: { id: expect.any(String), name: expect.any(String) },
    notAlerted: false,
    notEmailed: false,
  })),
});

export const createTestStock = async (
  { db }: TestDatabase,
  stock: Partial<typeof inventoryTable.$inferInsert> = {},
) => {
  const inserted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(inventoryTable)
      .values({
        id: Bun.randomUUIDv7(),
        name: `stock ${randomLowerString()}`,
        onHand: 10,
        ...stock,
      })
      .returning();
    expectDefined(row);
    await placeStock(tx, [row.id]);
    return row;
  });
  return inserted;
};

export const createLinkedVariant = async (
  testDb: TestDatabase,
  links: { inventoryId: string; quantityPerUnit: number }[],
  price = 1000,
) => {
  const [product] = await createTestProducts(testDb, 1);
  expectDefined(product);
  return await testDb.db.transaction(async (tx) => {
    await tx
      .select({ id: inventoryTable.id })
      .from(inventoryTable)
      .where(
        inArray(
          inventoryTable.id,
          links.map((link) => link.inventoryId),
        ),
      )
      .orderBy(inventoryTable.id)
      .for("update");
    const [variant] = await tx
      .insert(productVariantTable)
      .values({ id: Bun.randomUUIDv7(), productId: product.id })
      .returning();
    expectDefined(variant);
    await insertPrices(tx, [{ variantId: variant.id, amount: price }]);
    if (links.length) {
      await tx.insert(variantInventoryTable).values(
        links.map((link) => ({
          ...link,
          variantId: variant.id,
          productId: product.id,
        })),
      );
    }
    await refreshPerUnit(
      tx,
      links.map((link) => link.inventoryId),
    );
    await refreshListing(tx, [product.id]);
    return { ...variant, price };
  });
};

export const sentSlots = ({
  slots,
}: ProductModel.bundleResult["variants"][number]): ProductModel.slotWrite[] =>
  slots.map(({ id, quantity, options }) => ({
    id,
    quantity,
    options: options.map((option) => {
      const surcharges = Object.entries(option.surcharges).map(
        ([storeId, amount]) => ({ storeId, amount }),
      );
      if ("variantId" in option) {
        return { variantId: option.variantId, surcharges };
      }
      return "inventoryId" in option
        ? { inventoryId: option.inventoryId, surcharges }
        : { collectionId: option.collectionId, surcharges };
    }),
  }));

export const expectNoDrift = async (testDb: Pick<TestDatabase, "db">) => {
  const drifts = await allDrifts(testDb);
  expect(Object.entries(drifts).filter(([, rows]) => rows.length)).toEqual([]);
};

/** The quantity left in the inventory a variant draws from. */
export const stockOf = async (testDb: TestDatabase, variantId: string) => {
  const [link, ...more] = await testDb.db.query.variantInventory.findMany({
    where: { variantId },
    with: { inventory: { columns: { onHand: true, reserved: true } } },
  });
  expectDefined(link);
  expect(more).toEqual([]);
  return link.inventory.onHand - link.inventory.reserved;
};

export const shopOrigin = "http://localhost:4172";
export const shopPages = pagesOf(`${shopOrigin}/${LOCALE}`);

const shippingAddress = {
  name: "Test User",
  line1: "123 Test St",
  city: "Test City",
  postalCode: "12345",
  country: "FR" as const,
};

export const FR_SHIPPING = [
  { country: "FR" as const, amount: 500, maxDays: 5 },
];

export const deliveryTo = (address: Partial<OrderModel.shippingAddress>) => ({
  method: "HOME" as const,
  address: { ...shippingAddress, ...address },
});

export const delivery = deliveryTo({});

export const testCustomer = async (tx: TenantTx, buyer: string) => {
  const email = buyerEmail(buyer);
  const [opened] = await tx
    .insert(customerTable)
    .values({
      id: Bun.randomUUIDv7(),
      email,
      name: BUYER_NAME,
      emailVerifiedAt: new Date(),
    })
    .onConflictDoNothing({
      target: [customerTable.email, customerTable.organizationId],
    })
    .returning({ id: customerTable.id });
  if (opened) {
    return opened.id;
  }
  const [known] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.organizationId, currentTenant),
        eq(customerTable.email, email),
      ),
    );
  return (known as { id: string }).id;
};

export const testBuyer = async (tx: TenantTx, buyer: string) => ({
  customerId: await testCustomer(tx, buyer),
  buyerName: BUYER_NAME,
  buyerEmail: buyerEmail(buyer),
});

export const customerIdOf = async ({ db }: TestDatabase, buyer: string) =>
  await testCustomer(db, buyer);

export const placedBy = (...buyers: string[]) =>
  inArray(
    orderTable.customerId,
    new QueryBuilder()
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(inArray(customerTable.email, buyers.map(buyerEmail))),
  );

export const merchantStoreId = async (tx: TenantTx) => {
  const [store] = await tx
    .select({ id: storeTable.id })
    .from(storeTable)
    .where(eq(storeTable.organizationId, currentTenant))
    .orderBy(asc(storeTable.createdAt), asc(storeTable.id))
    .limit(1);
  if (store) {
    return store.id;
  }
  const handle = `shop-${randomLowerString(12)}`;
  const priceListId = Bun.randomUUIDv7();
  await tx.insert(priceListTable).values({ id: priceListId, currency: "EUR" });
  const stockPoolId = await tenantPool(tx);
  await tx.insert(shelfTable).values({ stockPoolId, priceListId, ready: true });
  const [created] = await tx
    .insert(storeTable)
    .values({
      id: Bun.randomUUIDv7(),
      handle,
      name: `Shop ${handle}`,
      priceListId,
      currency: "EUR",
      stockPoolId,
    })
    .returning({ id: storeTable.id });
  expectDefined(created);
  await tx
    .insert(storeLocaleTable)
    .values({ storeId: created.id, locale: LOCALE, isDefault: true });
  await tx.insert(shippingRateTable).values(
    FR_SHIPPING.map((rate) => ({
      storeId: created.id,
      currency: "EUR" as const,
      ...rate,
    })),
  );
  return created.id;
};

const PARCEL_OF = {
  PENDING: "PENDING",
  PAID: "PENDING",
  CANCELLED: "CANCELLED",
  REFUNDED: "CANCELLED",
} as const;

const insertParcel = async (
  tx: TestTx,
  {
    inventoryId,
    orderId,
    orderItemId,
    status = "PENDING",
  }: {
    inventoryId: string;
    orderId: string;
    orderItemId: string;
    status?: OrderModel.FulfillmentStatus;
  },
) => {
  const fulfillmentId = Bun.randomUUIDv7();
  await tx.insert(fulfillmentTable).values({
    id: fulfillmentId,
    orderId,
    locationId: await tenantLocation(tx),
    status,
  });
  await tx.insert(orderItemInventoryTable).values({
    id: Bun.randomUUIDv7(),
    orderItemId,
    inventoryId,
    fulfillmentId,
    quantity: 1,
  });
  return fulfillmentId;
};

export const sheetOf = ({
  customerId,
}: Pick<typeof orderTable.$inferSelect, "customerId">) => {
  if (!customerId) {
    throw new Error("The order has no customer sheet");
  }
  return customerId;
};

/** Inserts an order of one variant, without Stripe. */
export const createTestOrder = async (
  testDb: TestDatabase,
  buyer: string,
  status: OrderModel.OrderStatus = "PENDING",
  {
    shipping = PARCEL_OF[status],
    ...values
  }: Partial<typeof orderTable.$inferInsert> & {
    shipping?: OrderModel.FulfillmentStatus;
  } = {},
  stock = 10,
) => {
  const variant = await createTestVariant(testDb, { stock });
  const paymentAccountId = await openTestPayments(
    testDb,
    testDb.shopOrganizationId,
  );
  return await testDb.db.transaction(async (tx) => {
    const storeId = values.storeId ?? (await merchantStoreId(tx));
    const [order] = await tx
      .insert(orderTable)
      .values({
        id: Bun.randomUUIDv7(),
        paymentAccountId,
        applicationFeeAmount: Math.round((variant.price + 500) / 50),
        storeId,
        number: await nextOrderNumber(tx, storeId),
        ...(await testBuyer(tx, buyer)),
        status,
        locale: LOCALE,
        currency: "EUR",
        expiresAt: new Date(Date.now() + 35 * 60 * 1000),
        stripeSessionId: `cs_test_${crypto.randomUUID()}`,
        subtotalAmount: variant.price,
        shippingAmount: 500,
        taxScheme: "FRANCHISE",
        totalAmount: variant.price + 500,
        shippingAddress,
        paidAt:
          status === "PAID" || status === "REFUNDED"
            ? (values.createdAt ?? new Date())
            : null,
        refundedAmount:
          status === "REFUNDED"
            ? (values.totalAmount ?? variant.price + 500)
            : 0,
        ...values,
      })
      .returning();
    expectDefined(order);
    const orderItemId = Bun.randomUUIDv7();
    await tx.insert(orderItemTable).values({
      id: orderItemId,
      orderId: order.id,
      productId: variant.productId,
      productName: "test product",
      variantId: variant.id,
      variantSku: variant.sku,
      unitPrice: variant.price,
      quantity: 1,
      totalPrice: variant.price,
      taxRate: 0,
    });
    const fulfillmentId = await insertParcel(tx, {
      inventoryId: variant.inventoryId,
      orderId: order.id,
      orderItemId,
      status: shipping,
    });
    if (shipping === "PENDING") {
      await holdStock(tx, variant.inventoryId, 1);
      await refreshListing(tx, [variant.productId]);
    }
    return { ...order, customerId: sheetOf(order), fulfillmentId };
  });
};

interface SetupProductOptions {
  attributeCount: number;
  attributeValueCount: number;
  imagesCreate: { file: File; position: number; ref?: string }[];
  variants: OwnStockVariant[];
}

/**
 * Factory function that creates a setupProduct function bound to specific testDb and productRouter api instances.
 *
 * @param testDb - Test database instance
 * @param api - Treaty API client (typed from productsRouter)
 * @returns A setupProduct function that can be called multiple times in tests
 *
 * @example
 * const setupProduct = createSetupProduct(testDb, api);
 * const { product, category } = await setupProduct({
 *   attributeCount: 2,
 *   attributeValueCount: 2,
 *   variants: [{ price: 1000, sku: "TEST", inventory: { quantity: 10 }, attributeValueIds: [] }],
 *   imagesCreate: [{ position: 0, file: file(filePath) }]
 * });
 */
export const createSetupProduct =
  (
    testDb: TestDatabase,
    api: ReturnType<typeof treaty<typeof productsRouter>>,
  ) =>
  async ({
    attributeCount,
    attributeValueCount,
    variants,
    imagesCreate,
  }: SetupProductOptions) => {
    const category = await createTestCategory({
      testDb,
      attributeCount,
      attributeValueCount,
    });
    expectDefined(category);

    const testId = randomLowerString(8);
    const productName = `test product ${testId} ${category.name}`;

    const { data, status } = await api.products.post({
      translations: translated(productName),
      status: "DRAFT",
      categoryId: category.id,
      ...ownStock(variants),
      images: imagesCreate,
    });
    expect(status).toBe(201);
    expectSingle(data);
    return { product: data, category };
  };

export function file(path: string): File {
  const blob = Bun.file(path);
  return new File([blob], basename(path), { type: blob.type });
}

type TestTx = Parameters<Parameters<TestDatabase["db"]["transaction"]>[0]>[0];

const BLOCKED_DEADLINE_MS = 15_000;

/** Starts `request` while `lock` is held, then runs `meanwhile` once the lock blocks it. */
export const runBlocked = async <T>(
  { db }: TestDatabase,
  lock: (tx: TestTx) => PromiseLike<unknown>,
  request: () => PromiseLike<T>,
  meanwhile: (tx: TestTx) => PromiseLike<unknown>,
) => {
  // wrapped: an async callback would await the request before releasing the lock
  const { response } = await db.transaction(async (tx) => {
    await lock(tx);
    const [session] = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
    );
    const running = { response: Promise.resolve(request()) };
    await waitFor(async () => {
      const blocked = await db.execute(
        sql`select 1 from pg_stat_activity where ${session?.pid}::int = any(pg_blocking_pids(pid))`,
      );
      expect(blocked.length).toBeGreaterThan(0);
    }, Date.now() + BLOCKED_DEADLINE_MS);
    await meanwhile(tx);
    return running;
  });
  return await response;
};

/**
 * Makes the queued deletion of these files due now, as if every CDN copy that could show
 * them had expired (a replaced or deleted image waits MAX_CDN_AGE_MINUTES).
 */
export const expireCdnCopies = ({ db }: TestDatabase, keys: string[]) =>
  db
    .update(imageDeletionTable)
    .set({ notBefore: sql`statement_timestamp()` })
    .where(inArray(imageDeletionTable.fileKey, keys));

export const createMerchantOrder = async (
  testDb: TestDatabase,
  {
    organizationId,
    buyer,
    variantId,
  }: { organizationId: string; buyer: string; variantId: string },
) => {
  const paymentAccountId = await openTestPayments(testDb, organizationId);
  return await testDb.db.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    const [variant] = await tx
      .select({
        productId: productVariantTable.productId,
        sku: productVariantTable.sku,
        price: priceTable.amount,
        inventoryId: variantInventoryTable.inventoryId,
      })
      .from(productVariantTable)
      .innerJoin(
        variantInventoryTable,
        eq(variantInventoryTable.variantId, productVariantTable.id),
      )
      .innerJoin(priceTable, eq(priceTable.variantId, productVariantTable.id))
      .where(eq(productVariantTable.id, variantId));
    expectDefined(variant);
    const storeId = await merchantStoreId(tx);
    const [order] = await tx
      .insert(orderTable)
      .values({
        id: Bun.randomUUIDv7(),
        paymentAccountId,
        applicationFeeAmount: 0,
        storeId,
        number: await nextOrderNumber(tx, storeId),
        ...(await testBuyer(tx, buyer)),
        locale: LOCALE,
        currency: "EUR",
        expiresAt: new Date(Date.now() + 35 * 60 * 1000),
        stripeSessionId: `cs_test_${crypto.randomUUID()}`,
        subtotalAmount: variant.price,
        shippingAmount: 500,
        taxScheme: "FRANCHISE",
        totalAmount: variant.price + 500,
        shippingAddress,
      })
      .returning();
    expectDefined(order);
    const orderItemId = Bun.randomUUIDv7();
    await tx.insert(orderItemTable).values({
      id: orderItemId,
      orderId: order.id,
      productId: variant.productId,
      productName: "merchant product",
      variantId,
      variantSku: variant.sku,
      unitPrice: variant.price,
      quantity: 1,
      totalPrice: variant.price,
      taxRate: 0,
    });
    const fulfillmentId = await insertParcel(tx, {
      inventoryId: variant.inventoryId,
      orderId: order.id,
      orderItemId,
    });
    await holdStock(tx, variant.inventoryId, 1);
    await refreshListing(tx, [variant.productId]);
    return { ...order, customerId: sheetOf(order), fulfillmentId };
  });
};

export const createShop = async (
  cookie: string,
  {
    currency = "EUR",
    prices,
    shipping = FR_SHIPPING,
  }: Pick<
    Partial<StoreModel.postBody>,
    "currency" | "prices" | "shipping"
  > = {},
) => {
  const { storeRouter } = await import("@rechop/server/modules/stores");
  const handle = `shop-${randomLowerString(10)}`;
  const { data, error } = await treaty(storeRouter, {
    headers: { cookie },
  }).stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency,
    shipping,
    ...(prices && { prices }),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

export const sessionOf = async ({ db }: TestDatabase, orderId: string) => {
  const order = await db.query.order.findFirst({
    columns: { stripeSessionId: true },
    where: { id: orderId },
  });
  expectDefined(order);
  return order.stripeSessionId;
};

export const stripeAccountOf = async (
  { db }: Pick<TestDatabase, "db">,
  orderId: string,
) => {
  const [account] = await db
    .select({ stripeAccountId: paymentAccountTable.stripeAccountId })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(eq(orderTable.id, orderId));
  expectDefined(account);
  return account.stripeAccountId;
};

export const sendStripeEvent = async ({
  type,
  account,
  livemode = false,
  object,
  secret,
}: {
  account?: string;
  livemode?: boolean;
  object: Record<string, unknown>;
  secret?: string;
  type: string;
}) => {
  const [{ stripeClient }, { paymentRouter }, { env }] = await Promise.all([
    import("@rechop/server/lib/stripe"),
    import("@rechop/server/modules/payments"),
    import("@rechop/server/lib/env"),
  ]);
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    livemode,
    ...(account && { account }),
    data: { object },
  });
  const response = await paymentRouter.handle(
    new Request("http://localhost/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: secret ?? env.STRIPE_CONNECT_WEBHOOK_SECRET,
          }),
      },
      body: payload,
    }),
  );
  return response;
};

export const sendBillingEvent = async (
  type: string,
  object: Record<string, unknown>,
  { livemode = false, secret }: { livemode?: boolean; secret?: string } = {},
) => {
  const [{ stripeClient }, { subscriptionRouter }, { env }] = await Promise.all(
    [
      import("@rechop/server/lib/stripe"),
      import("@rechop/server/modules/subscriptions"),
      import("@rechop/server/lib/env"),
    ],
  );
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    livemode,
    data: { object },
  });
  return await subscriptionRouter.handle(
    new Request("http://localhost/stripe/subscriptions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: secret ?? env.STRIPE_BILLING_WEBHOOK_SECRET ?? "",
          }),
      },
      body: payload,
    }),
  );
};

export const paidSession = async (order: {
  id: string;
  totalAmount?: number;
}) => {
  const [{ testDb }, { deployment }] = await Promise.all([
    import("../setup"),
    import("@rechop/server/lib/env"),
  ]);
  return {
    mode: "payment",
    id: await sessionOf(testDb, order.id),
    metadata: { orderId: order.id, deployment },
    payment_status: "paid",
    payment_intent: `pi_${order.id}`,
    amount_total: order.totalAmount ?? null,
  };
};

export const sessionEvent = async (
  type:
    | "checkout.session.completed"
    | "checkout.session.expired"
    | "checkout.session.async_payment_failed",
  order: { id: string; totalAmount?: number },
  session: Record<string, unknown> = {},
) => {
  const { testDb } = await import("../setup");
  return await sendStripeEvent({
    type,
    account: await stripeAccountOf(testDb, order.id),
    object: { ...(await paidSession(order)), ...session },
  });
};

export const payOrder = async (
  order: { id: string; totalAmount: number },
  session: Record<string, unknown> = {},
) => {
  const response = await sessionEvent(
    "checkout.session.completed",
    order,
    session,
  );
  expect(response.status).toBe(200);
};

export const expireOrder = async (order: { id: string }) =>
  expect((await sessionEvent("checkout.session.expired", order)).status).toBe(
    200,
  );

export const refundEvent = async (
  order: { id: string },
  paymentIntentId: string,
) => {
  const { testDb } = await import("../setup");
  const { refunds } = await mockStripe();
  refunds.set(paymentIntentId, [
    { amount: WHOLE_PAYMENT, status: "succeeded" },
  ]);
  return await sendStripeEvent({
    type: "refund.created",
    account: await stripeAccountOf(testDb, order.id),
    object: {
      object: "refund",
      payment_intent: paymentIntentId,
      status: "succeeded",
    },
  });
};

export const business: LegalModel.sellerBody = {
  legalName: "Maison Test",
  legalForm: "SAS",
  shareCapital: 1000,
  siren: "732829320",
  registry: "RCS Lyon",
  vatExempt: true,
  vatNumber: null,
  address: { line1: "1 rue du Test", postalCode: "69001", city: "Lyon" },
  email: "contact@maison.test",
  phone: "01 99 00 12 34",
  publisher: "Camille Test",
  mediator: { name: "Test Mediator", url: "https://mediator.test" },
  packagingId: null,
};

export const publishTexts = async (
  cookie: string,
  locale: languageCode = LOCALE,
) => {
  const { legalRouter } = await import("@rechop/server/modules/legal");
  const api = treaty(legalRouter, { headers: { cookie } });
  for (const kind of LEGAL_TEXT_KINDS) {
    // biome-ignore lint/performance/noAwaitInLoops: Each text is published alone, as an owner does.
    const { error } = await api["legal-texts"].post(
      { kind, locale, text: `## ${kind}\n\nŒuvre à 42,70 € (${locale}).` },
      { headers: { "x-version": 0 } },
    );
    expect(error).toBeNull();
  }
};

export const openPayments = async (
  testDb: TestDatabase,
  { cookie, organizationId }: { cookie: string; organizationId: string },
  seller: LegalModel.sellerBody | null = business,
) => {
  const { paymentRouter } = await import("@rechop/server/modules/payments");
  const api = treaty(paymentRouter, { headers: { cookie } });
  const { error } = await api["payment-account"].link.post({ country: "FR" });
  expect(error).toBeNull();
  if (seller) {
    const { legalRouter } = await import("@rechop/server/modules/legal");
    const identified = await treaty(legalRouter, {
      headers: { cookie },
    }).seller.put(seller, { headers: { "x-version": 0 } });
    expect(identified.error).toBeNull();
    await publishTexts(cookie);
  }
  const account = await testDb.db.query.paymentAccount.findFirst({
    columns: { stripeAccountId: true },
    where: { organizationId, replacedAt: { isNull: true } },
  });
  expectDefined(account);
  const stripe = await mockStripe();
  stripe.cardPayments.set(account.stripeAccountId, "active");
  const response = await sendStripeEvent({
    type: "account.updated",
    account: account.stripeAccountId,
    object: { object: "account", id: account.stripeAccountId },
  });
  expect(response.status).toBe(200);
  return account.stripeAccountId;
};

type Lockable =
  | typeof apikeyTable
  | typeof categoryTable
  | typeof customerCodeTable
  | typeof customerTable
  | typeof discountTable
  | typeof inventoryTable
  | typeof locationTable
  | typeof orderTable
  | typeof organizationTable
  | typeof paymentAccountTable
  | typeof sessionTable
  | typeof stockPoolTable
  | typeof storeTable
  | typeof verificationTable;

const lockRow = (table: Lockable, id: string) => (tx: TestTx) =>
  tx.select({ id: table.id }).from(table).where(eq(table.id, id)).for("update");

export const bothWaiting =
  ({ db }: TestDatabase) =>
  async (tx: TestTx) => {
    const [session] = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
    );
    await waitFor(async () => {
      const waiting = await db.execute(
        sql`with recursive waiting as (
          select pid from pg_stat_activity where ${session?.pid}::int = any(pg_blocking_pids(pid))
          union
          select blocked.pid from pg_stat_activity blocked
            join waiting on waiting.pid = any(pg_blocking_pids(blocked.pid))
        ) select pid from waiting`,
      );
      expect(waiting.length).toBeGreaterThanOrEqual(2);
    });
  };

export const race = async <A, B>(
  testDb: TestDatabase,
  table: Lockable,
  id: string,
  first: () => PromiseLike<A>,
  second: () => PromiseLike<B>,
) =>
  await runBlocked(
    testDb,
    lockRow(table, id),
    () => Promise.all([first(), second()]),
    bothWaiting(testDb),
  );

export const inTurn = async <A, B>(
  testDb: TestDatabase,
  table: Lockable,
  id: string,
  first: () => PromiseLike<A>,
  second: () => PromiseLike<B>,
) => {
  const later = Promise.withResolvers<B>();
  return await Promise.all([
    runBlocked(testDb, lockRow(table, id), first, async (tx) => {
      later.resolve(second());
      await bothWaiting(testDb)(tx);
    }),
    later.promise,
  ]);
};
