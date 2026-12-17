import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;

const { treaty } = await import("@elysia/eden");
const {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} = await import("@rechop/server/client");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createSessionCookie,
  createTestVariant,
  LOCALE,
  mockStripe,
  named,
  shippingAddress,
  shopOrigin,
} = await import("../utils/helper");
const {
  cartKeyDrift,
  discountUsedDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  priceListListingDrift,
} = await import("../utils/drift");
const { discountCodeTable, inventoryTable, orderTable } = await import(
  "../../drizzle/schema"
);
const { inArray } = await import("drizzle-orm");
const { spiceWorldStoreId } = await import("../tear/harness");

await mockStripe();
const adminCookie = await createSessionCookie(testDb);

const MISSING_VARIANT = "00000000-0000-4000-8000-000000000099";
const MISSING_DISCOUNT = "00000000-0000-4000-8000-000000000098";

type CartApi = ReturnType<typeof treaty<typeof cartRouter>>;
type OrdersApi = ReturnType<typeof treaty<typeof ordersRouter>>;
type DiscountsApi = ReturnType<typeof treaty<typeof discountRouter>>;

interface Check {
  detail: string;
  name: string;
  ok: boolean;
}

interface Reply {
  checks: Check[];
}

const check = (name: string, ok: boolean, detail: unknown = ""): Check => ({
  name,
  ok,
  detail: typeof detail === "string" ? detail : JSON.stringify(detail),
});

const errorValue = (error: unknown): Record<string, unknown> => {
  if (error && typeof error === "object" && "value" in error) {
    const value = (error as { value?: unknown }).value;
    if (value && typeof value === "object") {
      return value as Record<string, unknown>;
    }
  }
  return {};
};

const errorCode = (error: unknown): string | null => {
  const value = errorValue(error);
  return typeof value.code === "string" ? value.code : null;
};

const ruleOf = (discount: {
  active: boolean;
  appliesTo: string;
  combinable: boolean;
  endsAt: unknown;
  getQuantity: number | null;
  gift: boolean;
  kind: string;
  minQuantity: number;
  minSubtotal: number;
  oncePerCustomer: boolean;
  startsAt: unknown;
  targets: { id: string; role: string; type: string }[];
  type: string;
  value: number | null;
}) => ({
  type: discount.type,
  kind: discount.kind,
  value: discount.value,
  appliesTo: discount.appliesTo,
  combinable: discount.combinable,
  targets: discount.targets.map(({ type, role, id }) => ({
    [`${type}Id`]: id,
    role,
  })),
  minSubtotal: discount.minSubtotal,
  minQuantity: discount.minQuantity,
  getQuantity: discount.getQuantity,
  gift: discount.gift,
  oncePerCustomer: discount.oncePerCustomer,
  active: discount.active,
  startsAt: discount.startsAt,
  endsAt: discount.endsAt,
});

interface AttemptRecord {
  code: string | null;
  discountAmount: number;
  discountCode: string | null;
  giftLine: boolean;
  orderId: string | null;
  shippingAmount: number;
  status: number;
  subtotalAmount: number;
  totalAmount: number;
  who: string;
}

const emptyAttempt = (who: string, status: number, code: string | null) => ({
  who,
  status,
  code,
  orderId: null,
  discountCode: null,
  subtotalAmount: 0,
  discountAmount: 0,
  shippingAmount: 0,
  totalAmount: 0,
  giftLine: false,
});

interface UsageCancelSnap {
  cancelCodes: (string | null)[];
  cancelStatuses: number[];
  deleteCodeError: string | null;
  deleteCodeStatus: number;
  deleteDiscountError: string | null;
  deleteDiscountStatus: number;
  liveAfterCancel: string | null;
  orderStatus: string | null;
  releasedUsed: number | null;
  retryCode: string | null;
  retryErrorCode: string | null;
  retryOrderId: string | null;
  retryStatus: number;
  stateAfterRetry: string | null;
  usedAfterRetry: number | null;
}

interface GiftQuoteSnap {
  blockedBy: string | null;
  discountAmount: number;
  giftAmount: number | null;
  giftLineCount: number;
  giftStatus: string | null;
  lineCount: number;
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

interface ShopperRuntime {
  cartApi: CartApi;
  ordersApi: OrdersApi;
  userId: string;
}

interface VariantRef {
  id: string;
  inventoryId: string;
}

interface Trial {
  adminDiscounts: DiscountsApi;
  adminOrders: OrdersApi;
  boundaryAttempts: AttemptRecord[];
  burst: { a: CartApi; b: CartApi; c: CartApi; d: CartApi };
  burstAttempts: AttemptRecord[];
  crud: { id: string } | null;
  discounts: {
    ended: { id: string };
    exclusiveStack: { id: string | null };
    freeShip: { id: string };
    future: { id: string };
    giftPromo: { id: string };
    once: {
      codeOne: string;
      codeOneId: string;
      codeTwo: string;
      codeTwoId: string;
      id: string;
    };
    raceUsage: { code: string; codeId: string; id: string };
    stackItem: { id: string };
    stackOrder: { code: string; codeId: string; id: string };
    unitPercent: { id: string };
  };
  giftAttempts: AttemptRecord[];
  giftQuote: GiftQuoteSnap | null;
  guards: Record<string, boolean>;
  guestCart: CartApi;
  onceAttempts: AttemptRecord[];
  onceOther: AttemptRecord | null;
  otherIpCart: CartApi;
  shoppers: {
    a: ShopperRuntime;
    b: ShopperRuntime;
    c: ShopperRuntime;
    d: ShopperRuntime;
    e: ShopperRuntime;
    f: ShopperRuntime;
  };
  spoofRight: AttemptRecord | null;
  spoofRightCart: CartApi;
  spoofWrong: AttemptRecord | null;
  spoofWrongCart: CartApi;
  suffix: string;
  usageAttempts: AttemptRecord[];
  usageCancel: UsageCancelSnap | null;
  userOtherIp: AttemptRecord | null;
  variants: {
    buy: VariantRef;
    free: VariantRef;
    gift: VariantRef;
    race: VariantRef;
    stack: VariantRef;
    unit: VariantRef;
  };
}

interface OrderSnap {
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
  userId: string;
}

interface CodeSnap {
  code: string;
  id: string;
  usageLimit: number | null;
  used: number;
}

interface InventorySnap {
  id: string;
  onHand: number;
  reserved: number;
}

interface Snap {
  attempts: {
    boundary: AttemptRecord[];
    burst: AttemptRecord[];
    gift: AttemptRecord[];
    once: AttemptRecord[];
    onceOther: AttemptRecord | null;
    spoofRight: AttemptRecord | null;
    spoofWrong: AttemptRecord | null;
    usage: AttemptRecord[];
    userOtherIp: AttemptRecord | null;
  };
  codes: CodeSnap[];
  drifts: {
    cartKey: number;
    discountUsed: number;
    listing: number;
    orderDiscount: number;
    orderNumber: number;
    priceListListing: number;
  };
  fixtures: {
    buyVariantId: string;
    giftInventoryId: string;
    giftPromoId: string;
    giftVariantId: string;
    onceCodeOne: string;
    onceCodeTwo: string;
    raceCode: string;
    stackOrderCode: string;
  };
  giftQuote: GiftQuoteSnap | null;
  inventories: InventorySnap[];
  orders: OrderSnap[];
  usageCancel: UsageCancelSnap | null;
}

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(((rest % 26n) + 26n) % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

let trialSequence = 0;

const createDiscount = async (
  api: DiscountsApi,
  label: string,
  body: Record<string, unknown>,
) => {
  const result = await api.discounts.post(body as never);
  if (result.error || !result.data) {
    throw new Error(
      `${label} create failed: ${JSON.stringify(result.error)} status ${result.status}`,
    );
  }
  return result.data;
};

const codeRow = (
  discount: { codes: { code: string; id: string }[] },
  code: string,
) => {
  const row = discount.codes.find((one) => one.code === code);
  if (!row) {
    throw new Error(`missing code ${code}`);
  }
  return row;
};

const crudAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.crud) {
    return { checks: [] };
  }
  trial.guards.crud = true;
  const checks: Check[] = [];
  const admin = trial.adminDiscounts;
  const suffix = trial.suffix;
  const upper = suffix.toUpperCase();
  const lifeCode = `L${upper}`;
  const life = await admin.discounts.post({
    translations: named(`life ${suffix}`),
    kind: "PERCENT",
    value: 10,
    appliesTo: "ORDER",
    codes: { code: lifeCode, usageLimit: 2 },
  } as never);
  const lifeData = life.data;
  checks.push(
    check(
      "create-status",
      life.status === 201 && life.error === null && lifeData !== null,
      { status: life.status, error: life.error },
    ),
  );
  if (!lifeData) {
    return { checks };
  }
  checks.push(
    check("create-version", lifeData.version === 1, lifeData.version),
    check("create-state", lifeData.state === "live", lifeData.state),
    check(
      "create-codes",
      lifeData.codeCount === 1 &&
        lifeData.codes.length === 1 &&
        lifeData.codes[0]?.code === lifeCode &&
        lifeData.codes[0]?.usageLimit === 2 &&
        lifeData.codes[0]?.used === 0,
      lifeData.codes,
    ),
    check("create-targets", lifeData.targets.length === 0, lifeData.targets),
  );
  const read = await admin.discounts({ id: lifeData.id }).get();
  checks.push(
    check(
      "get-status",
      read.status === 200 && read.error === null && read.data !== null,
      { status: read.status, error: read.error },
    ),
    check(
      "get-equal",
      JSON.stringify(read.data) === JSON.stringify(lifeData),
      { read: read.data, created: lifeData },
    ),
  );
  const listed = await admin.discounts.get({ query: { q: lifeCode } });
  const row = listed.data?.[0];
  checks.push(
    check(
      "list-status",
      listed.status === 200 && listed.error === null,
      listed.error,
    ),
    check(
      "list-row",
      listed.data?.length === 1 &&
        row?.id === lifeData.id &&
        row.state === "live" &&
        row.codes.count === 1 &&
        row.codes.first === lifeCode &&
        row.codes.used === 0 &&
        row.codes.limit === 2 &&
        row.targets.length === 0,
      { list: listed.data, id: lifeData.id },
    ),
  );
  const duplicate = await admin.discounts.post({
    translations: named(`dup ${suffix}`),
    kind: "PERCENT",
    value: 10,
    appliesTo: "ORDER",
    codes: { code: lifeCode },
  } as never);
  checks.push(
    check(
      "dup-conflict",
      duplicate.status === 409 &&
        errorCode(duplicate.error) === "DISCOUNT_CODE_ALREADY_EXISTS",
      { status: duplicate.status, code: errorCode(duplicate.error) },
    ),
  );
  const badName = `invalid ${suffix}`;
  const invalidBody = (code: string, over: Record<string, unknown>) =>
    ({
      translations: named(badName),
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      codes: { code },
      ...over,
    }) as never;
  const invalid = await Promise.all([
    admin.discounts.post(invalidBody(`X1${upper}`, { value: 150 })),
    admin.discounts.post(invalidBody(`X2${upper}`, { appliesTo: "ITEMS" })),
    admin.discounts.post(
      invalidBody(`X3${upper}`, {
        startsAt: new Date(Date.now() - 1000),
        endsAt: new Date(Date.now() - 2000),
      }),
    ),
    admin.discounts.post(invalidBody(`X4${upper}`, { automatic: true })),
    admin.discounts.post(invalidBody(`lower-${suffix}`, {})),
    admin.discounts.post(
      invalidBody(`X5${upper}`, {
        appliesTo: "ITEMS",
        targets: [{ variantId: MISSING_VARIANT }],
      }),
    ),
  ]);
  const schemaCases = invalid.slice(0, 5);
  checks.push(
    check(
      "invalid-schema",
      schemaCases.every((result) => result.status === 422),
      schemaCases.map((result) => ({
        status: result.status,
        error: result.error,
      })),
    ),
    check(
      "invalid-target",
      invalid[5]?.status === 400 &&
        errorCode(invalid[5]?.error) === "DISCOUNT_TARGET_NOT_FOUND",
      { status: invalid[5]?.status, code: errorCode(invalid[5]?.error) },
    ),
  );
  const badListed = await admin.discounts.get({ query: { q: badName } });
  checks.push(
    check(
      "invalid-not-written",
      (badListed.data?.length ?? -1) === 0,
      badListed.data,
    ),
  );
  const autoCode = await admin
    .discounts({ id: trial.discounts.giftPromo.id })
    .codes.post({ code: `X6${upper}` } as never);
  checks.push(
    check(
      "auto-code-conflict",
      autoCode.status === 409 &&
        errorCode(autoCode.error) === "DISCOUNT_AUTOMATIC",
      { status: autoCode.status, code: errorCode(autoCode.error) },
    ),
  );
  const rule = ruleOf(lifeData);
  const patched = await admin
    .discounts({ id: lifeData.id })
    .patch({ ...rule, value: 12, combinable: true } as never, {
      headers: { "x-version": 1 },
    });
  checks.push(
    check(
      "patch-status",
      patched.status === 200 && patched.error === null && patched.data !== null,
      { status: patched.status, error: patched.error },
    ),
    check(
      "patch-fields",
      patched.data?.version === 2 &&
        patched.data.value === 12 &&
        patched.data.combinable === true &&
        patched.data.kind === "PERCENT" &&
        patched.data.state === "live",
      patched.data,
    ),
  );
  const stale = await admin.discounts({ id: lifeData.id }).patch(rule as never, {
    headers: { "x-version": 1 },
  });
  checks.push(
    check(
      "patch-stale",
      stale.status === 409 &&
        errorCode(stale.error) === "VERSION_CONFLICT" &&
        errorValue(stale.error).version === 2,
      { status: stale.status, value: stale.error },
    ),
  );
  const curRule = patched.data ? ruleOf(patched.data) : rule;
  const invalidPatch = await admin
    .discounts({ id: lifeData.id })
    .patch({ ...curRule, value: 150 } as never, {
      headers: { "x-version": 2 },
    });
  checks.push(
    check("patch-invalid", invalidPatch.status === 422, {
      status: invalidPatch.status,
      error: invalidPatch.error,
    }),
  );
  const missingPatch = await admin
    .discounts({ id: MISSING_DISCOUNT })
    .patch(rule as never, { headers: { "x-version": 1 } });
  checks.push(
    check(
      "patch-missing",
      missingPatch.status === 404 &&
        errorCode(missingPatch.error) === "DISCOUNT_NOT_FOUND",
      { status: missingPatch.status, code: errorCode(missingPatch.error) },
    ),
  );
  const genPrefix = `G${upper.slice(0, 4)}`;
  const added = await admin.discounts({ id: lifeData.id }).codes.post({
    count: 2,
    prefix: genPrefix,
    length: 6,
    usageLimit: 1,
  } as never);
  const addedData = added.data;
  checks.push(
    check(
      "codes-gen-status",
      added.status === 200 && added.error === null && addedData !== null,
      { status: added.status, error: added.error },
    ),
  );
  if (addedData) {
    const fresh = addedData.codes.filter(({ code }) => code !== lifeCode);
    const pattern = new RegExp(`^${genPrefix}[A-HJKMNP-Z2-9]{6}$`, "u");
    const original = addedData.codes.find(({ code }) => code === lifeCode);
    checks.push(
      check(
        "codes-gen-count",
        addedData.codeCount === 3 &&
          addedData.codes.length === 3 &&
          fresh.length === 2,
        addedData.codes,
      ),
      check(
        "codes-gen-pattern",
        fresh.every(
          ({ code, usageLimit, used }) =>
            pattern.test(code) && usageLimit === 1 && used === 0,
        ),
        fresh,
      ),
      check(
        "codes-gen-original",
        original?.usageLimit === 2 && original.used === 0,
        original,
      ),
    );
    const page1 = await admin
      .discounts({ id: lifeData.id })
      .codes.get({ query: { take: 1 } });
    const firstCode = page1.data?.[0];
    const page2 = firstCode
      ? await admin
          .discounts({ id: lifeData.id })
          .codes.get({ query: { after: firstCode.id } })
      : null;
    const allIds = [
      ...(page1.data ?? []),
      ...(page2?.data ?? []),
    ].map(({ id }) => id);
    checks.push(
      check(
        "codes-paging",
        page1.status === 200 &&
          page2?.status === 200 &&
          page1.data?.length === 1 &&
          page2?.data?.length === 2 &&
          new Set(allIds).size === 3 &&
          allIds.includes(addedData.codes[0]?.id ?? ""),
        { first: page1.data, second: page2?.data },
      ),
    );
    const doomed = fresh[0];
    if (doomed) {
      const deletedCode = await admin
        .discounts({ id: lifeData.id })
        .codes({ codeId: doomed.id })
        .delete();
      checks.push(
        check(
          "codes-delete",
          deletedCode.status === 200 &&
            deletedCode.data?.codeCount === 2 &&
            deletedCode.data.codes.every(({ id }) => id !== doomed.id),
          { status: deletedCode.status, data: deletedCode.data },
        ),
      );
    }
  }
  const badCodes = await admin.discounts({ id: lifeData.id }).codes.post({
    count: 0,
    prefix: genPrefix,
    length: 6,
  } as never);
  checks.push(
    check("codes-gen-invalid", badCodes.status === 422, {
      status: badCodes.status,
      error: badCodes.error,
    }),
  );
  const unused = await admin.discounts.post({
    translations: named(`unused ${suffix}`),
    kind: "AMOUNT",
    value: 100,
    appliesTo: "ORDER",
    codes: { code: `U${upper}` },
  } as never);
  const unusedData = unused.data;
  if (unusedData) {
    const deleted = await admin.discounts({ id: unusedData.id }).delete();
    checks.push(
      check("delete-unused", deleted.status === 200, {
        status: deleted.status,
        error: deleted.error,
      }),
    );
    const gone = await admin.discounts({ id: unusedData.id }).get();
    checks.push(
      check(
        "delete-gone",
        gone.status === 404 && errorCode(gone.error) === "DISCOUNT_NOT_FOUND",
        { status: gone.status, code: errorCode(gone.error) },
      ),
    );
    const again = await admin.discounts({ id: unusedData.id }).delete();
    checks.push(
      check(
        "delete-again",
        again.status === 404 &&
          errorCode(again.error) === "DISCOUNT_NOT_FOUND",
        { status: again.status, code: errorCode(again.error) },
      ),
    );
  } else {
    checks.push(check("unused-create", false, unused.error));
  }
  const scheduled = await admin.discounts.post({
    translations: named(`sched ${suffix}`),
    kind: "PERCENT",
    value: 10,
    appliesTo: "ORDER",
    startsAt: new Date(Date.now() + 86_400_000),
    codes: { code: `Y${upper}` },
  } as never);
  const ended = await admin.discounts.post({
    translations: named(`ended ${suffix}`),
    kind: "PERCENT",
    value: 10,
    appliesTo: "ORDER",
    startsAt: new Date(Date.now() - 2 * 86_400_000),
    endsAt: new Date(Date.now() - 86_400_000),
    codes: { code: `W${upper}` },
  } as never);
  checks.push(
    check(
      "scheduled-state",
      scheduled.status === 201 && scheduled.data?.state === "scheduled",
      {
        status: scheduled.status,
        state: scheduled.data?.state,
        error: scheduled.error,
      },
    ),
    check(
      "ended-state",
      ended.status === 201 && ended.data?.state === "ended",
      { status: ended.status, state: ended.data?.state, error: ended.error },
    ),
  );
  const schedList = await admin.discounts.get({
    query: { q: `sched ${suffix}`, state: "scheduled" },
  });
  checks.push(
    check(
      "list-state-filter",
      schedList.status === 200 &&
        schedList.data?.length === 1 &&
        schedList.data[0]?.id === scheduled.data?.id,
      schedList.data,
    ),
  );
  if (scheduled.data) {
    const schedTry = await trial.shoppers.e.cartApi
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: `Y${upper}` } as never, {
        query: { locale: LOCALE },
      });
    checks.push(
      check(
        "scheduled-code-refused",
        schedTry.status === 404 &&
          errorCode(schedTry.error) === "DISCOUNT_CODE_NOT_FOUND",
        { status: schedTry.status, code: errorCode(schedTry.error) },
      ),
    );
  }
  if (ended.data) {
    const endedTry = await trial.shoppers.e.cartApi
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: `W${upper}` } as never, {
        query: { locale: LOCALE },
      });
    checks.push(
      check(
        "ended-code-refused",
        endedTry.status === 404 &&
          errorCode(endedTry.error) === "DISCOUNT_CODE_NOT_FOUND",
        { status: endedTry.status, code: errorCode(endedTry.error) },
      ),
    );
  }
  trial.crud = { id: lifeData.id };
  return { checks };
};

const crudRaceAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.crudRace) {
    return { checks: [] };
  }
  trial.guards.crudRace = true;
  const checks: Check[] = [];
  const id = trial.crud?.id;
  if (!id) {
    return { checks: [check("crud-exists", false, "no crud discount")] };
  }
  const admin = trial.adminDiscounts;
  const before = await admin.discounts({ id }).get();
  const beforeData = before.data;
  if (!beforeData) {
    return {
      checks: [check("get-before", false, { status: before.status, error: before.error })],
    };
  }
  checks.push(
    check(
      "version-before",
      beforeData.version === 2 && beforeData.value === 12,
      { version: beforeData.version, value: beforeData.value },
    ),
  );
  const rule = ruleOf(beforeData);
  const [first, second] = await Promise.all([
    admin.discounts({ id }).patch({ ...rule, value: 13 } as never, {
      headers: { "x-version": 2 },
    }),
    admin.discounts({ id }).patch({ ...rule, value: 14 } as never, {
      headers: { "x-version": 2 },
    }),
  ]);
  const results = [first, second];
  const winners = results.filter((result) => result.status === 200 && result.data);
  const conflicts = results.filter((result) => result.status === 409);
  const winner = winners[0]?.data;
  const conflict = conflicts[0]?.error;
  checks.push(
    check(
      "race-one-winner",
      winners.length === 1 && conflicts.length === 1,
      results.map((result) => ({
        status: result.status,
        code: errorCode(result.error),
        value: result.data?.value,
        errorVersion: errorValue(result.error).version,
      })),
    ),
    check(
      "race-winner-version",
      winner?.version === 3 && (winner.value === 13 || winner.value === 14),
      winner,
    ),
    check(
      "race-conflict",
      errorCode(conflict) === "VERSION_CONFLICT" &&
        errorValue(conflict).version === 3,
      { code: errorCode(conflict), value: conflict },
    ),
  );
  const after = await admin.discounts({ id }).get();
  const afterData = after.data;
  checks.push(
    check(
      "race-get",
      after.status === 200 &&
        afterData?.version === 3 &&
        afterData.value === winner?.value,
      { read: afterData, winner },
    ),
  );
  if (afterData) {
    const invalid = await admin
      .discounts({ id })
      .patch({ ...ruleOf(afterData), value: 150 } as never, {
        headers: { "x-version": 3 },
      });
    checks.push(
      check("post-race-invalid", invalid.status === 422, {
        status: invalid.status,
        error: invalid.error,
      }),
    );
  }
  const deleted = await admin.discounts({ id }).delete();
  checks.push(
    check("delete-after-race", deleted.status === 200, {
      status: deleted.status,
      error: deleted.error,
    }),
  );
  const gone = await admin.discounts({ id }).get();
  checks.push(
    check(
      "delete-after-race-gone",
      gone.status === 404 && errorCode(gone.error) === "DISCOUNT_NOT_FOUND",
      { status: gone.status, code: errorCode(gone.error) },
    ),
  );
  const again = await admin.discounts({ id }).delete();
  checks.push(
    check(
      "delete-after-race-again",
      again.status === 404 &&
        errorCode(again.error) === "DISCOUNT_NOT_FOUND",
      { status: again.status, code: errorCode(again.error) },
    ),
  );
  return { checks };
};

const stackingAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.stacking) {
    return { checks: [] };
  }
  trial.guards.stacking = true;
  const checks: Check[] = [];
  const route = trial.shoppers.e.cartApi
    .stores({ storeId: spiceWorldStoreId })
    .cart;
  const code = trial.discounts.stackOrder.code;
  const first = await route.patch(
    {
      items: { add: [{ variantId: trial.variants.stack.id, quantity: 1 }] },
      discountCode: code,
    } as never,
    { query: { locale: LOCALE } },
  );
  const one = first.data;
  checks.push(
    check(
      "patch1-status",
      first.status === 200 && first.error === null && one !== null,
      { status: first.status, error: first.error },
    ),
  );
  if (one) {
    const itemPromo = one.promotions.find(
      (promotion) => promotion.discountId === trial.discounts.stackItem.id,
    );
    const codePromo = one.promotions.find(
      (promotion) => promotion.discountId === trial.discounts.stackOrder.id,
    );
    checks.push(
      check(
        "patch1-totals",
        one.subtotalAmount === 1000 &&
          one.discountAmount === 100 &&
          one.shippingAmount === 500 &&
          one.totalAmount === 1400,
        one,
      ),
      check(
        "patch1-code-problem",
        one.discount?.code === code &&
          one.discount.problem ===
            "This code needs 1800 cents of eligible items" &&
          one.discount.missing === 800 &&
          one.blockedBy !== null,
        one.discount,
      ),
      check(
        "patch1-lines",
        one.lines.length === 1 &&
          one.lines[0]?.variantId === trial.variants.stack.id &&
          one.lines[0].quantity === 1 &&
          one.lines[0].totalPrice === 1000 &&
          one.lines[0].discountAmount === 100,
        one.lines,
      ),
      check(
        "patch1-promotions",
        itemPromo?.status === "applied" &&
          itemPromo.amount === 100 &&
          codePromo?.status === "almost" &&
          codePromo.amount === 0 &&
          codePromo.missingAmount === 800,
        one.promotions,
      ),
    );
  }
  const second = await route.patch(
    {
      items: { add: [{ variantId: trial.variants.stack.id, quantity: 1 }] },
    } as never,
    { query: { locale: LOCALE } },
  );
  const two = second.data;
  checks.push(
    check(
      "patch2-status",
      second.status === 200 && second.error === null && two !== null,
      { status: second.status, error: second.error },
    ),
  );
  if (!two) {
    return { checks };
  }
  const line = two.lines[0];
  const itemPromo = two.promotions.find(
    (promotion) => promotion.discountId === trial.discounts.stackItem.id,
  );
  const codePromo = two.promotions.find(
    (promotion) => promotion.discountId === trial.discounts.stackOrder.id,
  );
  checks.push(
    check(
      "patch2-totals",
      two.subtotalAmount === 2000 &&
        two.discountAmount === 700 &&
        two.shippingAmount === 500 &&
        two.totalAmount === 1800,
      two,
    ),
    check(
      "patch2-code-applied",
      two.discount?.code === code &&
        two.discount.problem === null &&
        two.blockedBy === null,
      two.discount,
    ),
    check(
      "patch2-line",
      two.lines.length === 1 &&
        line?.variantId === trial.variants.stack.id &&
        line.quantity === 2 &&
        line.unitPrice === 1000 &&
        line.totalPrice === 2000 &&
        line.discountAmount === 700 &&
        line.discountAmount <= line.totalPrice,
      two.lines,
    ),
    check(
      "patch2-promotions",
      itemPromo?.status === "applied" &&
        itemPromo.amount === 200 &&
        codePromo?.status === "applied" &&
        codePromo.amount === 500,
      two.promotions,
    ),
  );
  const checkout = await trial.shoppers.e.cartApi.account.cart.checkout.post({
    shippingAddress,
    locale: LOCALE,
    expected: { total: two.totalAmount, currency: two.currency },
  } as never);
  const order = checkout.data?.order;
  checks.push(
    check(
      "checkout-status",
      checkout.status === 201 && checkout.error === null && order !== null,
      { status: checkout.status, error: checkout.error },
    ),
  );
  if (!order) {
    return { checks };
  }
  const items = order.items;
  const itemDiscounts = items.reduce(
    (sum, item) => sum + item.discountAmount,
    0,
  );
  const itemTotals = items.reduce((sum, item) => sum + item.totalPrice, 0);
  const discounts = order.discounts;
  const discountSum = discounts.reduce(
    (sum, discount) => sum + discount.amount,
    0,
  );
  checks.push(
    check(
      "checkout-totals",
      order.subtotalAmount === 2000 &&
        order.discountAmount === 700 &&
        order.shippingAmount === 500 &&
        order.totalAmount === 1800 &&
        order.discountCode === code &&
        order.discountCodeId !== null,
      order,
    ),
    check(
      "checkout-items",
      items.length === 1 &&
        items[0]?.variantId === trial.variants.stack.id &&
        items[0].unitPrice === 1000 &&
        items[0].quantity === 2 &&
        items[0].totalPrice === 2000 &&
        items[0].discountAmount === 700,
      items,
    ),
    check(
      "checkout-item-sums",
      itemDiscounts === order.discountAmount &&
        itemTotals === order.subtotalAmount,
      { itemDiscounts, itemTotals },
    ),
    check(
      "checkout-discounts",
      discounts.length === 2 &&
        discountSum === 700 &&
        discounts.some(
          (discount) =>
            discount.discountId === trial.discounts.stackItem.id &&
            discount.amount === 200,
        ) &&
        discounts.some(
          (discount) =>
            discount.discountId === trial.discounts.stackOrder.id &&
            discount.amount === 500,
        ),
      discounts,
    ),
    check(
      "checkout-formula",
      order.totalAmount ===
        order.subtotalAmount - order.discountAmount + order.shippingAmount &&
        order.discountAmount >= 0 &&
        order.discountAmount <= order.subtotalAmount,
      order,
    ),
  );
  return { checks };
};

const quotesAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.quotes) {
    return { checks: [] };
  }
  trial.guards.quotes = true;
  const checks: Check[] = [];
  const exclusive = await trial.adminDiscounts.discounts.post({
    translations: named(`exclusive ${trial.suffix}`),
    kind: "PERCENT",
    value: 25,
    appliesTo: "ITEMS",
    automatic: true,
    targets: [{ variantId: trial.variants.stack.id }],
  } as never);
  const exclusiveId = exclusive.data?.id ?? null;
  trial.discounts.exclusiveStack.id = exclusiveId;
  checks.push(
    check(
      "exclusive-create",
      exclusive.status === 201 && exclusiveId !== null,
      { status: exclusive.status, error: exclusive.error },
    ),
  );
  const quote = (variantId: string, quantity: number) =>
    trial.guestCart
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [{ variantId, quantity }] } as never,
        { query: { locale: LOCALE } },
      );
  const [unit1, unit16, free, stack] = await Promise.all([
    quote(trial.variants.unit.id, 1),
    quote(trial.variants.unit.id, 16),
    quote(trial.variants.free.id, 1),
    quote(trial.variants.stack.id, 1),
  ]);
  checks.push(
    check(
      "unit1-status",
      unit1.status === 200 && unit1.error === null && unit1.data !== null,
      { status: unit1.status, error: unit1.error },
    ),
  );
  const u1 = unit1.data;
  if (u1) {
    const promo = u1.promotions.find(
      (one) => one.discountId === trial.discounts.unitPercent.id,
    );
    checks.push(
      check(
        "unit1-totals",
        u1.subtotalAmount === 333 &&
          u1.discountAmount === 49 &&
          u1.shippingAmount === 500 &&
          u1.totalAmount === 784,
        u1,
      ),
      check(
        "unit1-line",
        u1.lines.length === 1 &&
          u1.lines[0]?.variantId === trial.variants.unit.id &&
          u1.lines[0].unitPrice === 333 &&
          u1.lines[0].quantity === 1 &&
          u1.lines[0].totalPrice === 333 &&
          u1.lines[0].discountAmount === 49,
        u1.lines,
      ),
      check(
        "unit1-promotions",
        u1.promotions.length === 1 &&
          promo?.status === "applied" &&
          promo.amount === 49,
        u1.promotions,
      ),
    );
  }
  const u16 = unit16.data;
  checks.push(
    check(
      "unit16-status",
      unit16.status === 200 && unit16.error === null && u16 !== null,
      { status: unit16.status, error: unit16.error },
    ),
  );
  if (u16) {
    const promo = u16.promotions.find(
      (one) => one.discountId === trial.discounts.unitPercent.id,
    );
    checks.push(
      check(
        "unit16-totals",
        u16.subtotalAmount === 5328 &&
          u16.discountAmount === 799 &&
          u16.shippingAmount === 500 &&
          u16.totalAmount === 5029,
        u16,
      ),
      check(
        "unit16-line",
        u16.lines.length === 1 &&
          u16.lines[0]?.variantId === trial.variants.unit.id &&
          u16.lines[0].quantity === 16 &&
          u16.lines[0].totalPrice === 5328 &&
          u16.lines[0].discountAmount === 799,
        u16.lines,
      ),
      check(
        "unit16-promotions",
        u16.promotions.length === 1 &&
          promo?.status === "applied" &&
          promo.amount === 799,
        u16.promotions,
      ),
    );
  }
  const freeCart = free.data;
  checks.push(
    check(
      "free-status",
      free.status === 200 && free.error === null && freeCart !== null,
      { status: free.status, error: free.error },
    ),
  );
  if (freeCart) {
    const promo = freeCart.promotions.find(
      (one) => one.discountId === trial.discounts.freeShip.id,
    );
    checks.push(
      check(
        "free-totals",
        freeCart.subtotalAmount === 1000 &&
          freeCart.discountAmount === 0 &&
          freeCart.shippingAmount === 0 &&
          freeCart.totalAmount === 1000,
        freeCart,
      ),
      check(
        "free-promotions",
        freeCart.promotions.length === 1 &&
          promo?.status === "applied" &&
          promo.amount === 0 &&
          promo.shippingAmount === 500,
        freeCart.promotions,
      ),
    );
  }
  const stackCart = stack.data;
  checks.push(
    check(
      "stack-status",
      stack.status === 200 && stack.error === null && stackCart !== null,
      { status: stack.status, error: stack.error },
    ),
  );
  if (stackCart) {
    const exclusivePromo = exclusiveId
      ? stackCart.promotions.find(
          (one) => one.discountId === exclusiveId,
        )
      : null;
    const combinablePromo = stackCart.promotions.find(
      (one) => one.discountId === trial.discounts.stackItem.id,
    );
    checks.push(
      check(
        "stack-totals",
        stackCart.subtotalAmount === 1000 &&
          stackCart.discountAmount === 250 &&
          stackCart.shippingAmount === 500 &&
          stackCart.totalAmount === 1250,
        stackCart,
      ),
      check(
        "stack-promotions",
        stackCart.promotions.length === 2 &&
          exclusivePromo?.status === "applied" &&
          exclusivePromo.amount === 250 &&
          combinablePromo?.status === "outranked" &&
          combinablePromo.amount === 0,
        stackCart.promotions,
      ),
    );
  }
  return { checks };
};

const usageRaceAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.usageRace) {
    return { checks: [] };
  }
  trial.guards.usageRace = true;
  const results = await Promise.all(
    (["a", "b"] as const).map(async (who) => {
      const result = await trial.shoppers[who].ordersApi.orders.checkout.post({
        items: [{ variantId: trial.variants.race.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
        discountCode: trial.discounts.raceUsage.code,
      });
      const order = result.data?.order ?? null;
      const code = errorCode(result.error);
      const record: AttemptRecord = order
        ? {
            who,
            status: result.status,
            code,
            orderId: order.id,
            discountCode: order.discountCode,
            subtotalAmount: order.subtotalAmount,
            discountAmount: order.discountAmount,
            shippingAmount: order.shippingAmount,
            totalAmount: order.totalAmount,
            giftLine: false,
          }
        : emptyAttempt(who, result.status, code);
      trial.usageAttempts.push(record);
      return { who, result, code, order };
    }),
  );
  const checks: Check[] = [];
  for (const { who, result, code, order } of results) {
    const created =
      result.status === 201 &&
      result.error === null &&
      order !== null &&
      order.discountCode === trial.discounts.raceUsage.code &&
      order.subtotalAmount === 1000 &&
      order.discountAmount === 200 &&
      order.shippingAmount === 500 &&
      order.totalAmount === 1300;
    const refused = result.status === 409 && code === "DISCOUNT_EXHAUSTED";
    checks.push(
      check(`outcome-${who}`, created || refused, {
        status: result.status,
        code,
        order,
      }),
    );
  }
  checks.push(
    check(
      "one-winner",
      results.filter(({ result }) => result.status === 201).length === 1 &&
        results.filter(({ result }) => result.status === 409).length === 1,
      results.map(({ who, result, code }) => ({
        who,
        status: result.status,
        code,
      })),
    ),
  );
  return { checks };
};

const usageCancelAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.usageCancel) {
    return { checks: [] };
  }
  trial.guards.usageCancel = true;
  const checks: Check[] = [];
  const winner = trial.usageAttempts.find(
    (attempt) => attempt.status === 201 && attempt.orderId,
  );
  const loser = trial.usageAttempts.find(
    (attempt) => attempt.status === 409,
  );
  if (!winner?.orderId) {
    return {
      checks: [check("winner-exists", false, trial.usageAttempts)],
    };
  }
  const id = winner.orderId;
  const cancel = () =>
    trial.adminOrders.orders({ id }).status.patch({ status: "CANCELLED" });
  const [firstCancel, secondCancel] = await Promise.all([cancel(), cancel()]);
  const cancelStatuses = [firstCancel.status, secondCancel.status];
  const cancelCodes = [
    errorCode(firstCancel.error),
    errorCode(secondCancel.error),
  ];
  checks.push(
    check(
      "cancel-statuses",
      cancelStatuses.every((status) => status === 200 || status === 409) &&
        cancelStatuses.includes(200),
      { cancelStatuses, cancelCodes },
    ),
  );
  const cancelled = await trial.adminOrders.orders({ id }).get();
  const orderStatus = cancelled.data?.status ?? null;
  checks.push(
    check(
      "cancelled-status",
      cancelled.status === 200 && orderStatus === "CANCELLED",
      { status: cancelled.status, orderStatus, error: cancelled.error },
    ),
  );
  const afterCancel = await trial.adminDiscounts
    .discounts({ id: trial.discounts.raceUsage.id })
    .get();
  const codeAfterCancel = afterCancel.data?.codes.find(
    ({ code }) => code === trial.discounts.raceUsage.code,
  );
  const releasedUsed = codeAfterCancel?.used ?? null;
  const liveAfterCancel = afterCancel.data?.state ?? null;
  checks.push(
    check(
      "released-used",
      releasedUsed === 0 && liveAfterCancel === "live",
      { releasedUsed, liveAfterCancel },
    ),
  );
  const retryWho = loser?.who === "b" ? "b" : "a";
  const retry = await trial.shoppers[retryWho].ordersApi.orders.checkout.post({
    items: [{ variantId: trial.variants.race.id, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
    discountCode: trial.discounts.raceUsage.code,
  });
  const retryOrder = retry.data?.order ?? null;
  const retryCode = errorCode(retry.error);
  checks.push(
    check(
      "retry-status",
      retry.status === 201 &&
        retry.error === null &&
        retryOrder !== null &&
        retryOrder.discountCode === trial.discounts.raceUsage.code &&
        retryOrder.subtotalAmount === 1000 &&
        retryOrder.discountAmount === 200 &&
        retryOrder.shippingAmount === 500 &&
        retryOrder.totalAmount === 1300,
      { status: retry.status, code: retryCode, order: retryOrder },
    ),
  );
  const afterRetry = await trial.adminDiscounts
    .discounts({ id: trial.discounts.raceUsage.id })
    .get();
  const codeAfterRetry = afterRetry.data?.codes.find(
    ({ code }) => code === trial.discounts.raceUsage.code,
  );
  const usedAfterRetry = codeAfterRetry?.used ?? null;
  const stateAfterRetry = afterRetry.data?.state ?? null;
  checks.push(
    check(
      "retry-used",
      usedAfterRetry === 1 &&
        stateAfterRetry === "used_up" &&
        afterRetry.data?.stats.orders === 1 &&
        afterRetry.data?.stats.pending === 1,
      {
        usedAfterRetry,
        stateAfterRetry,
        stats: afterRetry.data?.stats,
      },
    ),
  );
  const deleteDiscount = await trial.adminDiscounts
    .discounts({ id: trial.discounts.raceUsage.id })
    .delete();
  const deleteDiscountError = errorCode(deleteDiscount.error);
  const deleteCode = await trial.adminDiscounts
    .discounts({ id: trial.discounts.raceUsage.id })
    .codes({ codeId: trial.discounts.raceUsage.codeId })
    .delete();
  const deleteCodeError = errorCode(deleteCode.error);
  checks.push(
    check(
      "delete-used-discount",
      deleteDiscount.status === 409 &&
        deleteDiscountError === "DISCOUNT_IN_USE",
      { status: deleteDiscount.status, code: deleteDiscountError },
    ),
    check(
      "delete-used-code",
      deleteCode.status === 409 && deleteCodeError === "DISCOUNT_IN_USE",
      { status: deleteCode.status, code: deleteCodeError },
    ),
  );
  trial.usageCancel = {
    cancelCodes,
    cancelStatuses,
    deleteCodeError,
    deleteCodeStatus: deleteCode.status,
    deleteDiscountError,
    deleteDiscountStatus: deleteDiscount.status,
    liveAfterCancel,
    orderStatus,
    releasedUsed,
    retryCode,
    retryErrorCode: retryCode,
    retryOrderId: retryOrder?.id ?? null,
    retryStatus: retry.status,
    stateAfterRetry,
    usedAfterRetry,
  };
  return { checks };
};

const onceRaceAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.onceRace) {
    return { checks: [] };
  }
  trial.guards.onceRace = true;
  const results = await Promise.all(
    (
      [
        ["one", trial.discounts.once.codeOne],
        ["two", trial.discounts.once.codeTwo],
      ] as const
    ).map(async ([which, code]) => {
      const result = await trial.shoppers.c.ordersApi.orders.checkout.post({
        items: [{ variantId: trial.variants.race.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
        discountCode: code,
      });
      const order = result.data?.order ?? null;
      const resultCode = errorCode(result.error);
      trial.onceAttempts.push(
        order
          ? {
              who: which,
              status: result.status,
              code: resultCode,
              orderId: order.id,
              discountCode: order.discountCode,
              subtotalAmount: order.subtotalAmount,
              discountAmount: order.discountAmount,
              shippingAmount: order.shippingAmount,
              totalAmount: order.totalAmount,
              giftLine: false,
            }
          : emptyAttempt(which, result.status, resultCode),
      );
      return { which, code, result, resultCode, order };
    }),
  );
  const checks: Check[] = [];
  for (const { which, code, result, resultCode, order } of results) {
    const created =
      result.status === 201 &&
      result.error === null &&
      order !== null &&
      order.discountCode === code &&
      order.subtotalAmount === 1000 &&
      order.discountAmount === 100 &&
      order.shippingAmount === 500 &&
      order.totalAmount === 1400;
    const refused =
      result.status === 409 && resultCode === "DISCOUNT_ALREADY_USED";
    checks.push(
      check(`outcome-${which}`, created || refused, {
        status: result.status,
        code: resultCode,
        order,
      }),
    );
  }
  checks.push(
    check(
      "one-winner",
      results.filter(({ result }) => result.status === 201).length === 1 &&
        results.filter(({ result }) => result.status === 409).length === 1,
      results.map(({ which, result, resultCode }) => ({
        which,
        status: result.status,
        code: resultCode,
      })),
    ),
  );
  return { checks };
};

const onceOtherAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.onceOther) {
    return { checks: [] };
  }
  trial.guards.onceOther = true;
  const checks: Check[] = [];
  const code = trial.discounts.once.codeOne;
  const result = await trial.shoppers.d.ordersApi.orders.checkout.post({
    items: [{ variantId: trial.variants.race.id, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
    discountCode: code,
  });
  const order = result.data?.order ?? null;
  const resultCode = errorCode(result.error);
  trial.onceOther = order
    ? {
        who: "other",
        status: result.status,
        code: resultCode,
        orderId: order.id,
        discountCode: order.discountCode,
        subtotalAmount: order.subtotalAmount,
        discountAmount: order.discountAmount,
        shippingAmount: order.shippingAmount,
        totalAmount: order.totalAmount,
        giftLine: false,
      }
    : emptyAttempt("other", result.status, resultCode);
  checks.push(
    check(
      "other-status",
      result.status === 201 &&
        result.error === null &&
        order !== null &&
        order.discountCode === code &&
        order.subtotalAmount === 1000 &&
        order.discountAmount === 100 &&
        order.shippingAmount === 500 &&
        order.totalAmount === 1400,
      { status: result.status, code: resultCode, order },
    ),
  );
  const read = await trial.adminDiscounts
    .discounts({ id: trial.discounts.once.id })
    .get();
  const sumUsed =
    read.data?.codes.reduce((sum, row) => sum + row.used, 0) ?? null;
  checks.push(
    check(
      "discount-stats",
      read.status === 200 &&
        read.data?.state === "live" &&
        read.data.stats.orders === 2 &&
        read.data.stats.pending === 2 &&
        sumUsed === 2,
      { state: read.data?.state, stats: read.data?.stats, sumUsed },
    ),
  );
  return { checks };
};

const giftRaceAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.giftRace) {
    return { checks: [] };
  }
  trial.guards.giftRace = true;
  const results = await Promise.all(
    (["d", "e"] as const).map(async (who) => {
      const result = await trial.shoppers[who].ordersApi.orders.checkout.post({
        items: [{ variantId: trial.variants.buy.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      const order = result.data?.order ?? null;
      const code = errorCode(result.error);
      const giftItem = order?.items.find(
        (item) => item.variantId === trial.variants.gift.id,
      );
      const giftLine = Boolean(giftItem);
      trial.giftAttempts.push(
        order
          ? {
              who,
              status: result.status,
              code,
              orderId: order.id,
              discountCode: order.discountCode,
              subtotalAmount: order.subtotalAmount,
              discountAmount: order.discountAmount,
              shippingAmount: order.shippingAmount,
              totalAmount: order.totalAmount,
              giftLine,
            }
          : emptyAttempt(who, result.status, code),
      );
      return { who, result, code, order, giftItem, giftLine };
    }),
  );
  const checks: Check[] = [];
  for (const { who, result, code, order, giftItem, giftLine } of results) {
    if (result.status === 201 && order) {
      if (giftLine) {
        const buyItem = order.items.find(
          (item) => item.variantId === trial.variants.buy.id,
        );
        checks.push(
          check(
            `gift-totals-${who}`,
            order.subtotalAmount === 1500 &&
              order.discountAmount === 500 &&
              order.shippingAmount === 500 &&
              order.totalAmount === 1500 &&
              order.items.length === 2 &&
              buyItem?.quantity === 1 &&
              buyItem.unitPrice === 1000 &&
              buyItem.totalPrice === 1000 &&
              buyItem.discountAmount === 0 &&
              giftItem?.giftOf === trial.discounts.giftPromo.id &&
              giftItem.quantity === 1 &&
              giftItem.unitPrice === 500 &&
              giftItem.totalPrice === 500 &&
              giftItem.discountAmount === 500,
            order,
          ),
          check(
            `gift-discounts-${who}`,
            order.discounts.length === 1 &&
              order.discounts[0]?.discountId ===
                trial.discounts.giftPromo.id &&
              order.discounts[0].amount === 500 &&
              order.discounts[0].shippingAmount === 0,
            order.discounts,
          ),
        );
      } else {
        checks.push(
          check(
            `no-gift-totals-${who}`,
            order.subtotalAmount === 1000 &&
              order.discountAmount === 0 &&
              order.shippingAmount === 500 &&
              order.totalAmount === 1500 &&
              order.items.length === 1 &&
              order.items[0]?.variantId === trial.variants.buy.id &&
              order.items[0].quantity === 1 &&
              order.items[0].totalPrice === 1000 &&
              order.discounts.length === 0,
            order,
          ),
        );
      }
      checks.push(
        check(
          `formula-${who}`,
          order.totalAmount ===
            order.subtotalAmount - order.discountAmount + order.shippingAmount,
          order,
        ),
      );
    } else {
      checks.push(
        check(
          `refused-${who}`,
          result.status === 409 && code === "PRICE_CHANGED",
          { status: result.status, code },
        ),
      );
    }
  }
  checks.push(
    check(
      "one-gift",
      results.filter(({ result, giftLine }) => result.status === 201 && giftLine)
        .length === 1,
      results.map(({ who, result, code, giftLine }) => ({
        who,
        status: result.status,
        code,
        giftLine,
      })),
    ),
  );
  return { checks };
};

const giftQuoteAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.giftQuote) {
    return { checks: [] };
  }
  trial.guards.giftQuote = true;
  const result = await trial.guestCart
    .stores({ storeId: spiceWorldStoreId })
    .cart.quote.post(
      { items: [{ variantId: trial.variants.buy.id, quantity: 1 }] } as never,
      { query: { locale: LOCALE } },
    );
  const cart = result.data;
  const promo = cart?.promotions.find(
    ({ discountId }) => discountId === trial.discounts.giftPromo.id,
  );
  const giftLineCount =
    cart?.lines.filter(({ variantId }) => variantId === trial.variants.gift.id)
      .length ?? -1;
  trial.giftQuote = cart
    ? {
        blockedBy: cart.blockedBy,
        discountAmount: cart.discountAmount,
        giftAmount: promo?.amount ?? null,
        giftLineCount,
        giftStatus: promo?.status ?? null,
        lineCount: cart.lines.length,
        shippingAmount: cart.shippingAmount,
        subtotalAmount: cart.subtotalAmount,
        totalAmount: cart.totalAmount,
      }
    : null;
  return {
    checks: [
      check(
        "status",
        result.status === 200 && result.error === null && cart !== null,
        { status: result.status, error: result.error },
      ),
      check(
        "totals",
        cart?.subtotalAmount === 1000 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === 500 &&
          cart.totalAmount === 1500 &&
          cart.blockedBy === null,
        cart,
      ),
      check(
        "lines",
        cart?.lines.length === 1 &&
          giftLineCount === 0 &&
          cart.lines[0]?.variantId === trial.variants.buy.id,
        cart?.lines,
      ),
      check(
        "promotion",
        promo?.status === "unavailable" && promo.amount === 0,
        cart?.promotions,
      ),
    ],
  };
};

const boundaryAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.boundary) {
    return { checks: [] };
  }
  trial.guards.boundary = true;
  const upper = trial.suffix.toUpperCase();
  const prefix = `NOPE${upper.slice(0, 4)}`;
  const route = trial.shoppers.f.cartApi.stores({
    storeId: spiceWorldStoreId,
  }).cart;
  const results = await Promise.all(
    Array.from({ length: 11 }, (_, index) =>
      route.patch({ discountCode: `${prefix}${index}` } as never, {
        query: { locale: LOCALE },
      }),
    ),
  );
  results.forEach((result, index) => {
    trial.boundaryAttempts.push(
      emptyAttempt(String(index), result.status, errorCode(result.error)),
    );
  });
  const notFound = results.filter(
    (result) =>
      result.status === 404 &&
      errorCode(result.error) === "DISCOUNT_CODE_NOT_FOUND",
  ).length;
  const throttled = results.filter(
    (result) =>
      result.status === 429 &&
      errorCode(result.error) === "DISCOUNT_ATTEMPTS_EXCEEDED",
  ).length;
  const otherIp = await trial.otherIpCart
    .stores({ storeId: spiceWorldStoreId })
    .cart.patch({ discountCode: `${prefix}X` } as never, {
      query: { locale: LOCALE },
    });
  trial.userOtherIp = emptyAttempt(
    "other-ip",
    otherIp.status,
    errorCode(otherIp.error),
  );
  return {
    checks: [
      check("counts", results.length === 11 && notFound === 10 && throttled === 1, {
        notFound,
        throttled,
        statuses: results.map((result) => ({
          status: result.status,
          code: errorCode(result.error),
        })),
      }),
      check(
        "other-ip",
        otherIp.status === 429 &&
          errorCode(otherIp.error) === "DISCOUNT_ATTEMPTS_EXCEEDED",
        { status: otherIp.status, code: errorCode(otherIp.error) },
      ),
    ],
  };
};

const burstAction = async (trial: Trial): Promise<Reply> => {
  if (trial.guards.burst) {
    return { checks: [] };
  }
  trial.guards.burst = true;
  const upper = trial.suffix.toUpperCase();
  const prefix = `NOPE${upper.slice(0, 4)}B`;
  const routes = [
    ["a", trial.burst.a],
    ["b", trial.burst.b],
    ["c", trial.burst.c],
    ["d", trial.burst.d],
  ] as const;
  const results = await Promise.all(
    routes.flatMap(([who, api]) =>
      Array.from({ length: 8 }, async (_, index) => {
        const result = await api
          .stores({ storeId: spiceWorldStoreId })
          .cart.patch({ discountCode: `${prefix}${index}` } as never, {
            query: { locale: LOCALE },
          });
        return { who, result };
      }),
    ),
  );
  for (const { who, result } of results) {
    trial.burstAttempts.push(
      emptyAttempt(who, result.status, errorCode(result.error)),
    );
  }
  const notFound = results.filter(
    ({ result }) =>
      result.status === 404 &&
      errorCode(result.error) === "DISCOUNT_CODE_NOT_FOUND",
  ).length;
  const throttled = results.filter(
    ({ result }) =>
      result.status === 429 &&
      errorCode(result.error) === "DISCOUNT_ATTEMPTS_EXCEEDED",
  ).length;
  const spoofWrong = await trial.spoofWrongCart
    .stores({ storeId: spiceWorldStoreId })
    .cart.patch({ discountCode: `${prefix}SW` } as never, {
      query: { locale: LOCALE },
    });
  trial.spoofWrong = emptyAttempt(
    "spoof-wrong",
    spoofWrong.status,
    errorCode(spoofWrong.error),
  );
  const spoofRight = await trial.spoofRightCart
    .stores({ storeId: spiceWorldStoreId })
    .cart.patch({ discountCode: `${prefix}SR` } as never, {
      query: { locale: LOCALE },
    });
  trial.spoofRight = emptyAttempt(
    "spoof-right",
    spoofRight.status,
    errorCode(spoofRight.error),
  );
  return {
    checks: [
      check(
        "counts",
        results.length === 32 && notFound === 30 && throttled === 2,
        {
          notFound,
          throttled,
          statuses: results.map(({ who, result }) => ({
            who,
            status: result.status,
            code: errorCode(result.error),
          })),
        },
      ),
      check(
        "spoof-wrong-secret",
        spoofWrong.status === 404 &&
          errorCode(spoofWrong.error) === "DISCOUNT_CODE_NOT_FOUND",
        { status: spoofWrong.status, code: errorCode(spoofWrong.error) },
      ),
      check(
        "spoof-right-secret",
        spoofRight.status === 429 &&
          errorCode(spoofRight.error) === "DISCOUNT_ATTEMPTS_EXCEEDED",
        { status: spoofRight.status, code: errorCode(spoofRight.error) },
      ),
    ],
  };
};

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const upper = suffix.toUpperCase();
    const [variantResults, sessions] = await Promise.all([
      Promise.all([
        createTestVariant(testDb, { price: 1000, stock: 50 }),
        createTestVariant(testDb, { price: 500, stock: 1 }),
        createTestVariant(testDb, { price: 1000, stock: 50 }),
        createTestVariant(testDb, { price: 333, stock: 50 }),
        createTestVariant(testDb, { price: 1000, stock: 50 }),
        createTestVariant(testDb, { price: 1000, stock: 50 }),
      ]),
      Promise.all(
        Array.from({ length: 6 }, () => createSession(testDb, "customer")),
      ),
    ]);
    const [
      raceVariant,
      giftVariant,
      buyVariant,
      unitVariant,
      stackVariant,
      freeVariant,
    ] = variantResults;
    const sessionOf = (index: number) => {
      const session = sessions[index];
      if (!session) {
        throw new Error("shopper session missing");
      }
      return session;
    };
    const adminDiscounts = treaty(discountRouter, {
      headers: { cookie: adminCookie },
    });
    const adminOrders = treaty(ordersRouter, {
      headers: { cookie: adminCookie },
    });
    const normalIp = (name: string) => `ip-${suffix}-${name}`;
    const apiFor = (
      index: number,
      name: string,
      secret = PROXY_SECRET,
    ): ShopperRuntime => {
      const session = sessionOf(index);
      const headers = {
        cookie: session.cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        [SHOPPER_IP_HEADER]: normalIp(name),
        [PROXY_SECRET_HEADER]: secret,
      };
      return {
        userId: session.userId,
        cartApi: treaty(cartRouter, { headers }),
        ordersApi: treaty(ordersRouter, { headers }),
      };
    };
    const a = apiFor(0, "a");
    const b = apiFor(1, "b");
    const c = apiFor(2, "c");
    const d = apiFor(3, "d");
    const e = apiFor(4, "e");
    const f = apiFor(5, "f");
    const burstIp = `ip-${suffix}-burst`;
    const burstFor = (index: number) =>
      treaty(cartRouter, {
        headers: {
          cookie: sessionOf(index).cookie,
          [PUBLIC_ORIGIN_HEADER]: shopOrigin,
          [SHOPPER_IP_HEADER]: burstIp,
          [PROXY_SECRET_HEADER]: PROXY_SECRET,
        },
      });
    const spoofWrongCart = treaty(cartRouter, {
      headers: {
        cookie: sessionOf(4).cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        [SHOPPER_IP_HEADER]: burstIp,
        [PROXY_SECRET_HEADER]:
          "wrong-proxy-secret-long-enough-for-the-header",
      },
    });
    const spoofRightCart = treaty(cartRouter, {
      headers: {
        cookie: sessionOf(4).cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        [SHOPPER_IP_HEADER]: burstIp,
        [PROXY_SECRET_HEADER]: PROXY_SECRET,
      },
    });
    const otherIpCart = treaty(cartRouter, {
      headers: {
        cookie: sessionOf(5).cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        [SHOPPER_IP_HEADER]: normalIp("f2"),
        [PROXY_SECRET_HEADER]: PROXY_SECRET,
      },
    });
    const guestCart = treaty(cartRouter, {
      headers: { [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    });
    const raceCode = `R${upper}`;
    const onceCodeOne = `A${upper}`;
    const onceCodeTwo = `B${upper}`;
    const stackCode = `T${upper}`;
    const [
      raceUsage,
      once,
      giftPromo,
      stackItem,
      stackOrder,
      unitPercent,
      freeShip,
      future,
      ended,
    ] = await Promise.all([
      createDiscount(adminDiscounts, "raceUsage", {
        translations: named(`race ${suffix}`),
        kind: "PERCENT",
        value: 20,
        appliesTo: "ORDER",
        codes: { code: raceCode, usageLimit: 1 },
      }),
      createDiscount(adminDiscounts, "once", {
        translations: named(`once ${suffix}`),
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        oncePerCustomer: true,
        codes: { code: onceCodeOne },
      }),
      createDiscount(adminDiscounts, "giftPromo", {
        translations: named(`gift ${suffix}`),
        type: "BUY_GET",
        kind: "PERCENT",
        value: 100,
        appliesTo: "ITEMS",
        minQuantity: 1,
        getQuantity: 1,
        gift: true,
        automatic: true,
        targets: [
          { variantId: buyVariant.id, role: "BUY" },
          { variantId: giftVariant.id, role: "GET" },
        ],
      }),
      createDiscount(adminDiscounts, "stackItem", {
        translations: named(`stackItem ${suffix}`),
        kind: "PERCENT",
        value: 10,
        appliesTo: "ITEMS",
        combinable: true,
        automatic: true,
        targets: [{ variantId: stackVariant.id }],
      }),
      createDiscount(adminDiscounts, "stackOrder", {
        translations: named(`stackOrder ${suffix}`),
        kind: "AMOUNT",
        value: 500,
        appliesTo: "ORDER",
        combinable: true,
        minSubtotal: 1800,
        codes: { code: stackCode },
      }),
      createDiscount(adminDiscounts, "unitPercent", {
        translations: named(`unitPercent ${suffix}`),
        kind: "PERCENT",
        value: 15,
        appliesTo: "ITEMS",
        automatic: true,
        targets: [{ variantId: unitVariant.id }],
      }),
      createDiscount(adminDiscounts, "freeShip", {
        translations: named(`freeShip ${suffix}`),
        kind: "FREE_SHIPPING",
        appliesTo: "ITEMS",
        automatic: true,
        targets: [{ variantId: freeVariant.id }],
      }),
      createDiscount(adminDiscounts, "future", {
        translations: named(`future ${suffix}`),
        kind: "PERCENT",
        value: 50,
        appliesTo: "ITEMS",
        automatic: true,
        startsAt: new Date(Date.now() + 86_400_000),
        targets: [{ variantId: unitVariant.id }],
      }),
      createDiscount(adminDiscounts, "ended", {
        translations: named(`ended ${suffix}`),
        kind: "PERCENT",
        value: 50,
        appliesTo: "ITEMS",
        automatic: true,
        startsAt: new Date(Date.now() - 2 * 86_400_000),
        endsAt: new Date(Date.now() - 86_400_000),
        targets: [{ variantId: unitVariant.id }],
      }),
    ]);
    const raceRow = codeRow(raceUsage, raceCode);
    const onceAdded = await adminDiscounts
      .discounts({ id: once.id })
      .codes.post({ code: onceCodeTwo } as never);
    if (onceAdded.error || !onceAdded.data) {
      throw new Error(
        `once second code failed: ${JSON.stringify(onceAdded.error)}`,
      );
    }
    const onceRowOne = codeRow(onceAdded.data, onceCodeOne);
    const onceRowTwo = codeRow(onceAdded.data, onceCodeTwo);
    const stackRow = codeRow(stackOrder, stackCode);
    return {
      suffix,
      adminDiscounts,
      adminOrders,
      guestCart,
      variants: {
        race: { id: raceVariant.id, inventoryId: raceVariant.inventoryId },
        gift: { id: giftVariant.id, inventoryId: giftVariant.inventoryId },
        buy: { id: buyVariant.id, inventoryId: buyVariant.inventoryId },
        unit: { id: unitVariant.id, inventoryId: unitVariant.inventoryId },
        stack: { id: stackVariant.id, inventoryId: stackVariant.inventoryId },
        free: { id: freeVariant.id, inventoryId: freeVariant.inventoryId },
      },
      shoppers: { a, b, c, d, e, f },
      burst: {
        a: burstFor(0),
        b: burstFor(1),
        c: burstFor(2),
        d: burstFor(3),
      },
      spoofWrongCart,
      spoofRightCart,
      otherIpCart,
      discounts: {
        raceUsage: { id: raceUsage.id, code: raceCode, codeId: raceRow.id },
        once: {
          id: once.id,
          codeOne: onceCodeOne,
          codeTwo: onceCodeTwo,
          codeOneId: onceRowOne.id,
          codeTwoId: onceRowTwo.id,
        },
        giftPromo: { id: giftPromo.id },
        stackItem: { id: stackItem.id },
        stackOrder: { id: stackOrder.id, code: stackCode, codeId: stackRow.id },
        unitPercent: { id: unitPercent.id },
        freeShip: { id: freeShip.id },
        future: { id: future.id },
        ended: { id: ended.id },
        exclusiveStack: { id: null },
      },
      crud: null,
      guards: {},
      usageAttempts: [],
      usageCancel: null,
      onceAttempts: [],
      onceOther: null,
      giftAttempts: [],
      giftQuote: null,
      boundaryAttempts: [],
      userOtherIp: null,
      burstAttempts: [],
      spoofWrong: null,
      spoofRight: null,
    };
  },

  act: async (trial, action) => {
    switch (action.op) {
      case "crud":
        return await crudAction(trial);
      case "crudRace":
        return await crudRaceAction(trial);
      case "stacking":
        return await stackingAction(trial);
      case "quotes":
        return await quotesAction(trial);
      case "usageRace":
        return await usageRaceAction(trial);
      case "usageCancel":
        return await usageCancelAction(trial);
      case "onceRace":
        return await onceRaceAction(trial);
      case "onceOther":
        return await onceOtherAction(trial);
      case "giftRace":
        return await giftRaceAction(trial);
      case "giftQuote":
        return await giftQuoteAction(trial);
      case "boundary":
        return await boundaryAction(trial);
      case "burst":
        return await burstAction(trial);
      default:
        return { checks: [check("unknown-op", false, String(action))] };
    }
  },

  observe: async (trial) => {
    const shopperIds = Object.values(trial.shoppers).map(({ userId }) => userId);
    const codeIds = [
      trial.discounts.raceUsage.codeId,
      trial.discounts.once.codeOneId,
      trial.discounts.once.codeTwoId,
      trial.discounts.stackOrder.codeId,
    ];
    const inventoryIds = Object.values(trial.variants).map(
      ({ inventoryId }) => inventoryId,
    );
    const [
      orders,
      codes,
      inventories,
      discountUsed,
      orderDiscount,
      cartKey,
      listing,
      priceListListing,
      orderNumber,
    ] = await Promise.all([
      testDb.db
        .select({
          id: orderTable.id,
          userId: orderTable.userId,
          status: orderTable.status,
          discountCode: orderTable.discountCode,
          discountCodeId: orderTable.discountCodeId,
          subtotalAmount: orderTable.subtotalAmount,
          discountAmount: orderTable.discountAmount,
          shippingAmount: orderTable.shippingAmount,
          totalAmount: orderTable.totalAmount,
        })
        .from(orderTable)
        .where(inArray(orderTable.userId, shopperIds)),
      testDb.db
        .select({
          id: discountCodeTable.id,
          code: discountCodeTable.code,
          used: discountCodeTable.used,
          usageLimit: discountCodeTable.usageLimit,
        })
        .from(discountCodeTable)
        .where(inArray(discountCodeTable.id, codeIds)),
      testDb.db
        .select({
          id: inventoryTable.id,
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(inArray(inventoryTable.id, inventoryIds)),
      discountUsedDrift(testDb),
      orderDiscountDrift(testDb),
      cartKeyDrift(testDb),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      orderNumberDrift(testDb),
    ]);
    const copyAttempts = (attempts: AttemptRecord[]) =>
      attempts.map((attempt) => ({ ...attempt }));
    return {
      orders: orders
        .map((order) => ({
          ...order,
          status: String(order.status),
        }))
        .toSorted((left, right) => left.id.localeCompare(right.id)),
      codes: codes
        .map((code) => ({ ...code }))
        .toSorted((left, right) => left.code.localeCompare(right.code)),
      inventories: inventories
        .map((inventory) => ({ ...inventory }))
        .toSorted((left, right) => left.id.localeCompare(right.id)),
      drifts: {
        discountUsed: discountUsed.length,
        orderDiscount: orderDiscount.length,
        cartKey: cartKey.length,
        listing: listing.length,
        priceListListing: priceListListing.length,
        orderNumber: orderNumber.length,
      },
      fixtures: {
        raceCode: trial.discounts.raceUsage.code,
        onceCodeOne: trial.discounts.once.codeOne,
        onceCodeTwo: trial.discounts.once.codeTwo,
        stackOrderCode: trial.discounts.stackOrder.code,
        giftPromoId: trial.discounts.giftPromo.id,
        giftVariantId: trial.variants.gift.id,
        giftInventoryId: trial.variants.gift.inventoryId,
        buyVariantId: trial.variants.buy.id,
      },
      attempts: {
        usage: copyAttempts(trial.usageAttempts),
        once: copyAttempts(trial.onceAttempts),
        onceOther: trial.onceOther ? { ...trial.onceOther } : null,
        gift: copyAttempts(trial.giftAttempts),
        boundary: copyAttempts(trial.boundaryAttempts),
        userOtherIp: trial.userOtherIp ? { ...trial.userOtherIp } : null,
        burst: copyAttempts(trial.burstAttempts),
        spoofWrong: trial.spoofWrong ? { ...trial.spoofWrong } : null,
        spoofRight: trial.spoofRight ? { ...trial.spoofRight } : null,
      },
      usageCancel: trial.usageCancel
        ? {
            ...trial.usageCancel,
            cancelCodes: [...trial.usageCancel.cancelCodes],
            cancelStatuses: [...trial.usageCancel.cancelStatuses],
          }
        : null,
      giftQuote: trial.giftQuote ? { ...trial.giftQuote } : null,
    };
  },

  close: () => undefined,
});

type Act =
  | { op: "crud" }
  | { op: "crudRace" }
  | { op: "stacking" }
  | { op: "quotes" }
  | { op: "usageRace" }
  | { op: "usageCancel" }
  | { op: "onceRace" }
  | { op: "onceOther" }
  | { op: "giftRace" }
  | { op: "giftQuote" }
  | { op: "boundary" }
  | { op: "burst" };

interface State {
  boundary: boolean;
  burst: boolean;
  crud: boolean;
  crudRace: boolean;
  gift: boolean;
  giftQuote: boolean;
  once: boolean;
  onceOther: boolean;
  quotes: boolean;
  stacking: boolean;
  usage: boolean;
  usageCancel: boolean;
}

export default test<Act, State, { world: typeof world }>({
  id: "discount-behavior-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({
    crud: false,
    crudRace: false,
    stacking: false,
    quotes: false,
    usage: false,
    usageCancel: false,
    once: false,
    onceOther: false,
    gift: false,
    giftQuote: false,
    boundary: false,
    burst: false,
  }),
  choices(w): Choice<Act>[] {
    const state = w.state;
    if (!state.crud) {
      return [choice<Act>({ op: "crud" })];
    }
    if (!state.crudRace) {
      return [choice<Act>({ op: "crudRace" })];
    }
    if (!state.stacking) {
      return [choice<Act>({ op: "stacking" })];
    }
    if (!state.quotes) {
      return [choice<Act>({ op: "quotes" })];
    }
    if (!state.usage) {
      return [choice<Act>({ op: "usageRace" })];
    }
    if (!state.usageCancel) {
      return [choice<Act>({ op: "usageCancel" })];
    }
    if (!state.once) {
      return [choice<Act>({ op: "onceRace" })];
    }
    if (!state.onceOther) {
      return [choice<Act>({ op: "onceOther" })];
    }
    if (!state.gift) {
      return [choice<Act>({ op: "giftRace" })];
    }
    if (!state.giftQuote) {
      return [choice<Act>({ op: "giftQuote" })];
    }
    if (!state.boundary) {
      return [choice<Act>({ op: "boundary" })];
    }
    if (!state.burst) {
      return [choice<Act>({ op: "burst" })];
    }
    return [];
  },
  act(w, action) {
    if (action.op === "crud") {
      w.state.crud = true;
    } else if (action.op === "crudRace") {
      w.state.crudRace = true;
    } else if (action.op === "stacking") {
      w.state.stacking = true;
    } else if (action.op === "quotes") {
      w.state.quotes = true;
    } else if (action.op === "usageRace") {
      w.state.usage = true;
    } else if (action.op === "usageCancel") {
      w.state.usageCancel = true;
    } else if (action.op === "onceRace") {
      w.state.once = true;
    } else if (action.op === "onceOther") {
      w.state.onceOther = true;
    } else if (action.op === "giftRace") {
      w.state.gift = true;
    } else if (action.op === "giftQuote") {
      w.state.giftQuote = true;
    } else if (action.op === "boundary") {
      w.state.boundary = true;
    } else if (action.op === "burst") {
      w.state.burst = true;
    }
    w.hosts.world.send(action);
  },
  reply(_w, sent, raw) {
    const reply = raw as Reply;
    const label = (sent.action as Act).op;
    for (const one of reply.checks) {
      assert(one.ok, `${label}-${one.name}`, one.detail);
    }
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.drifts.discountUsed === 0,
      "drift-discount-used-empty",
      `${s.drifts.discountUsed} codes with usage drift`,
    );
    assert(
      s.drifts.orderDiscount === 0,
      "drift-order-discount-empty",
      `${s.drifts.orderDiscount} orders with discount drift`,
    );
    assert(
      s.drifts.cartKey === 0,
      "drift-cart-key-empty",
      `${s.drifts.cartKey} cart lines with key drift`,
    );
    assert(
      s.drifts.listing === 0,
      "drift-listing-empty",
      `${s.drifts.listing} products with listing drift`,
    );
    assert(
      s.drifts.priceListListing === 0,
      "drift-price-list-listing-empty",
      `${s.drifts.priceListListing} listings with price drift`,
    );
    assert(
      s.drifts.orderNumber === 0,
      "drift-order-number-empty",
      `${s.drifts.orderNumber} stores with order number drift`,
    );
    assert(
      s.orders.every(
        (order) =>
          order.subtotalAmount >= 0 &&
          order.discountAmount >= 0 &&
          order.shippingAmount >= 0 &&
          order.totalAmount >= 0 &&
          order.discountAmount <= order.subtotalAmount &&
          order.totalAmount ===
            order.subtotalAmount - order.discountAmount + order.shippingAmount,
      ),
      "orders-totals-valid",
      JSON.stringify(
        s.orders.filter(
          (order) =>
            order.subtotalAmount < 0 ||
            order.discountAmount < 0 ||
            order.shippingAmount < 0 ||
            order.totalAmount < 0 ||
            order.discountAmount > order.subtotalAmount ||
            order.totalAmount !==
              order.subtotalAmount - order.discountAmount + order.shippingAmount,
        ),
      ),
    );
    assert(
      s.orders.every(
        (order) => order.status === "PENDING" || order.status === "CANCELLED",
      ),
      "orders-known-statuses",
      JSON.stringify(s.orders.map(({ id, status }) => ({ id, status }))),
    );
    assert(
      s.codes.every(
        (code) =>
          code.used >= 0 &&
          (code.usageLimit === null || code.used <= code.usageLimit),
      ),
      "codes-used-bounded",
      JSON.stringify(s.codes),
    );
    const raceCode = s.codes.find((code) => code.code === s.fixtures.raceCode);
    const raceOrders = s.orders.filter(
      (order) => order.discountCode === s.fixtures.raceCode,
    );
    const raceLive = raceOrders.filter(
      (order) => order.status !== "CANCELLED",
    );
    assert(raceCode !== undefined, "race-code-present", s.fixtures.raceCode);
    assert(
      raceCode !== undefined &&
        raceCode.usageLimit === 1 &&
        raceCode.used >= 0 &&
        raceCode.used <= 1,
      "race-code-bounded",
      JSON.stringify(raceCode),
    );
    assert(
      raceCode !== undefined && raceCode.used === raceLive.length,
      "race-code-used-matches-orders",
      `used ${raceCode?.used}, live orders ${raceLive.length}`,
    );
    assert(
      raceOrders.length <= 2 && raceLive.length <= 1,
      "race-at-most-one-live-order",
      JSON.stringify(raceOrders),
    );
    assert(
      raceOrders.every(
        (order) =>
          order.subtotalAmount === 1000 &&
          order.discountAmount === 200 &&
          order.shippingAmount === 500 &&
          order.totalAmount === 1300 &&
          order.discountCodeId !== null,
      ),
      "race-orders-amounts",
      JSON.stringify(raceOrders),
    );
    const onceCodes = s.codes.filter(
      (code) =>
        code.code === s.fixtures.onceCodeOne ||
        code.code === s.fixtures.onceCodeTwo,
    );
    assert(
      onceCodes.length === 2 &&
        onceCodes.every(
          (code) =>
            code.usageLimit === null &&
            code.used ===
              s.orders.filter(
                (order) =>
                  order.status !== "CANCELLED" &&
                  order.discountCode === code.code,
              ).length,
        ),
      "once-code-used-matches-orders",
      JSON.stringify(onceCodes),
    );
    const onceOrders = s.orders.filter(
      (order) =>
        order.discountCode === s.fixtures.onceCodeOne ||
        order.discountCode === s.fixtures.onceCodeTwo,
    );
    const onceByUser = new Map<string, number>();
    for (const order of onceOrders) {
      if (order.status !== "CANCELLED") {
        onceByUser.set(order.userId, (onceByUser.get(order.userId) ?? 0) + 1);
      }
    }
    assert(
      [...onceByUser.values()].every((count) => count <= 1),
      "once-per-customer",
      JSON.stringify([...onceByUser.entries()]),
    );
    assert(
      onceOrders.length <= 2 &&
        onceOrders.every(
          (order) =>
            order.subtotalAmount === 1000 &&
            order.discountAmount === 100 &&
            order.shippingAmount === 500 &&
            order.totalAmount === 1400,
        ),
      "once-orders-amounts",
      JSON.stringify(onceOrders),
    );
    const usageAttempts = s.attempts.usage;
    assert(
      usageAttempts.length <= 2 &&
        usageAttempts.every(
          (attempt) =>
            (attempt.status === 201 &&
              attempt.orderId !== null &&
              attempt.subtotalAmount === 1000 &&
              attempt.discountAmount === 200 &&
              attempt.shippingAmount === 500 &&
              attempt.totalAmount === 1300) ||
            (attempt.status === 409 &&
              attempt.code === "DISCOUNT_EXHAUSTED" &&
              attempt.orderId === null),
        ),
      "usage-attempt-outcomes",
      JSON.stringify(usageAttempts),
    );
    if (usageAttempts.length === 2) {
      assert(
        usageAttempts.filter((attempt) => attempt.status === 201).length ===
          1 &&
          usageAttempts.filter((attempt) => attempt.status === 409).length ===
            1,
        "usage-race-one-winner",
        JSON.stringify(usageAttempts),
      );
    }
    if (s.usageCancel) {
      const cancel = s.usageCancel;
      assert(
        cancel.cancelStatuses.every(
          (status) => status === 200 || status === 409,
        ) && cancel.cancelStatuses.includes(200),
        "usage-cancel-statuses",
        JSON.stringify(cancel.cancelStatuses),
      );
      assert(
        cancel.orderStatus === "CANCELLED",
        "usage-cancel-order-cancelled",
        String(cancel.orderStatus),
      );
      assert(
        cancel.releasedUsed === 0 && cancel.liveAfterCancel === "live",
        "usage-cancel-releases",
        JSON.stringify(cancel),
      );
      assert(
        cancel.retryStatus === 201 &&
          cancel.usedAfterRetry === 1 &&
          cancel.stateAfterRetry === "used_up",
        "usage-retry-redeems",
        JSON.stringify(cancel),
      );
      assert(
        cancel.deleteDiscountStatus === 409 &&
          cancel.deleteDiscountError === "DISCOUNT_IN_USE" &&
          cancel.deleteCodeStatus === 409 &&
          cancel.deleteCodeError === "DISCOUNT_IN_USE",
        "usage-in-use-refuses-delete",
        JSON.stringify(cancel),
      );
    }
    const onceAttempts = s.attempts.once;
    assert(
      onceAttempts.length <= 2 &&
        onceAttempts.every(
          (attempt) =>
            (attempt.status === 201 &&
              attempt.orderId !== null &&
              attempt.subtotalAmount === 1000 &&
              attempt.discountAmount === 100 &&
              attempt.shippingAmount === 500 &&
              attempt.totalAmount === 1400) ||
            (attempt.status === 409 &&
              attempt.code === "DISCOUNT_ALREADY_USED" &&
              attempt.orderId === null),
        ),
      "once-attempt-outcomes",
      JSON.stringify(onceAttempts),
    );
    if (onceAttempts.length === 2) {
      assert(
        onceAttempts.filter((attempt) => attempt.status === 201).length === 1 &&
          onceAttempts.filter((attempt) => attempt.status === 409).length === 1,
        "once-race-one-winner",
        JSON.stringify(onceAttempts),
      );
    }
    if (s.attempts.onceOther) {
      const other = s.attempts.onceOther;
      assert(
        other.status === 201 &&
          other.discountCode === s.fixtures.onceCodeOne &&
          other.subtotalAmount === 1000 &&
          other.discountAmount === 100 &&
          other.shippingAmount === 500 &&
          other.totalAmount === 1400,
        "once-other-customer-success",
        JSON.stringify(other),
      );
    }
    const stackOrderRow = s.codes.find(
      (code) => code.code === s.fixtures.stackOrderCode,
    );
    const stackOrders = s.orders.filter(
      (order) => order.discountCode === s.fixtures.stackOrderCode,
    );
    assert(
      stackOrderRow !== undefined &&
        stackOrderRow.used ===
          stackOrders.filter((order) => order.status !== "CANCELLED").length,
      "stacking-code-used-matches-orders",
      JSON.stringify({ stackOrderRow, stackOrders }),
    );
    assert(
      stackOrders.length <= 1 &&
        stackOrders.every(
          (order) =>
            order.subtotalAmount === 2000 &&
            order.discountAmount === 700 &&
            order.shippingAmount === 500 &&
            order.totalAmount === 1800 &&
            order.status === "PENDING",
        ),
      "stacking-order-amounts",
      JSON.stringify(stackOrders),
    );
    const giftAttempts = s.attempts.gift;
    assert(
      giftAttempts.length <= 2 &&
        giftAttempts.every(
          (attempt) =>
            (attempt.status === 201 &&
              attempt.orderId !== null &&
              ((attempt.giftLine &&
                attempt.subtotalAmount === 1500 &&
                attempt.discountAmount === 500 &&
                attempt.shippingAmount === 500 &&
                attempt.totalAmount === 1500) ||
                (!attempt.giftLine &&
                  attempt.subtotalAmount === 1000 &&
                  attempt.discountAmount === 0 &&
                  attempt.shippingAmount === 500 &&
                  attempt.totalAmount === 1500))) ||
            (attempt.status === 409 &&
              attempt.code === "PRICE_CHANGED" &&
              attempt.orderId === null),
        ),
      "gift-attempt-outcomes",
      JSON.stringify(giftAttempts),
    );
    assert(
      giftAttempts.filter((attempt) => attempt.status === 201 && attempt.giftLine)
        .length <= 1 &&
        giftAttempts.filter((attempt) => attempt.status === 201 && attempt.giftLine)
          .length >= (giftAttempts.length > 0 ? 1 : 0),
      "gift-at-most-one-granted",
      JSON.stringify(giftAttempts),
    );
    const giftOrders = s.orders.filter((order) =>
      giftAttempts.some((attempt) => attempt.orderId === order.id),
    );
    assert(
      giftOrders.length <= 2 &&
        giftOrders.every((order) => order.status === "PENDING" && order.discountCode === null),
      "gift-orders-valid",
      JSON.stringify(giftOrders),
    );
    const giftInventory = s.inventories.find(
      (inventory) => inventory.id === s.fixtures.giftInventoryId,
    );
    const giftLiveOrders = giftOrders.filter(
      (order) =>
        giftAttempts.some(
          (attempt) =>
            attempt.orderId === order.id && attempt.status === 201 && attempt.giftLine,
        ) && (order.status === "PENDING" || order.status === "PAID"),
    );
    assert(
      giftInventory !== undefined &&
        giftInventory.onHand === 1 &&
        giftInventory.reserved >= 0 &&
        giftInventory.reserved <= 1 &&
        giftInventory.onHand - giftInventory.reserved >= 0,
      "gift-stock-valid",
      JSON.stringify(giftInventory),
    );
    assert(
      giftInventory !== undefined && giftInventory.reserved === giftLiveOrders.length,
      "gift-stock-reserved-matches-orders",
      JSON.stringify({ giftInventory, giftOrders }),
    );
    assert(
      s.inventories.every(
        (inventory) =>
          inventory.onHand >= 0 &&
          inventory.reserved >= 0 &&
          inventory.reserved <= inventory.onHand,
      ),
      "inventories-valid",
      JSON.stringify(s.inventories),
    );
    if (s.giftQuote) {
      assert(
        s.giftQuote.lineCount === 1 &&
          s.giftQuote.giftLineCount === 0 &&
          s.giftQuote.subtotalAmount === 1000 &&
          s.giftQuote.discountAmount === 0 &&
          s.giftQuote.shippingAmount === 500 &&
          s.giftQuote.totalAmount === 1500 &&
          s.giftQuote.blockedBy === null,
        "gift-quote-unavailable-cart",
        JSON.stringify(s.giftQuote),
      );
      assert(
        s.giftQuote.giftStatus === "unavailable" &&
          s.giftQuote.giftAmount === 0,
        "gift-quote-unavailable-promotion",
        JSON.stringify(s.giftQuote),
      );
    }
    const boundary = s.attempts.boundary;
    assert(
      boundary.length <= 11 &&
        boundary.every(
          (attempt) =>
            (attempt.status === 404 &&
              attempt.code === "DISCOUNT_CODE_NOT_FOUND") ||
            (attempt.status === 429 &&
              attempt.code === "DISCOUNT_ATTEMPTS_EXCEEDED"),
        ),
      "boundary-outcomes-known",
      JSON.stringify(boundary),
    );
    assert(
      boundary.filter((attempt) => attempt.status === 404).length <= 10 &&
        boundary.filter((attempt) => attempt.status === 429).length <= 1,
      "boundary-limits",
      JSON.stringify(boundary),
    );
    if (boundary.length === 11) {
      assert(
        boundary.filter((attempt) => attempt.status === 404).length === 10 &&
          boundary.filter((attempt) => attempt.status === 429).length === 1,
        "boundary-exact",
        JSON.stringify(boundary),
      );
    }
    if (s.attempts.userOtherIp) {
      assert(
        s.attempts.userOtherIp.status === 429 &&
          s.attempts.userOtherIp.code === "DISCOUNT_ATTEMPTS_EXCEEDED",
        "boundary-user-across-ip",
        JSON.stringify(s.attempts.userOtherIp),
      );
    }
    const burst = s.attempts.burst;
    assert(
      burst.length <= 32 &&
        burst.every(
          (attempt) =>
            (attempt.status === 404 &&
              attempt.code === "DISCOUNT_CODE_NOT_FOUND") ||
            (attempt.status === 429 &&
              attempt.code === "DISCOUNT_ATTEMPTS_EXCEEDED"),
        ),
      "burst-outcomes-known",
      JSON.stringify(burst),
    );
    assert(
      burst.filter((attempt) => attempt.status === 404).length <= 30 &&
        burst.filter((attempt) => attempt.status === 429).length <= 2,
      "burst-limits",
      JSON.stringify(burst),
    );
    if (burst.length === 32) {
      assert(
        burst.filter((attempt) => attempt.status === 404).length === 30 &&
          burst.filter((attempt) => attempt.status === 429).length === 2,
        "burst-exact",
        JSON.stringify(burst),
      );
    }
    if (s.attempts.spoofWrong) {
      assert(
        s.attempts.spoofWrong.status === 404 &&
          s.attempts.spoofWrong.code === "DISCOUNT_CODE_NOT_FOUND",
        "spoof-wrong-secret-not-ip-throttled",
        JSON.stringify(s.attempts.spoofWrong),
      );
    }
    if (s.attempts.spoofRight) {
      assert(
        s.attempts.spoofRight.status === 429 &&
          s.attempts.spoofRight.code === "DISCOUNT_ATTEMPTS_EXCEEDED",
        "spoof-right-secret-ip-throttled",
        JSON.stringify(s.attempts.spoofRight),
      );
    }
  },
});
