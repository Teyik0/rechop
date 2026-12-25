import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";
import { and, eq, isNotNull } from "drizzle-orm";

import { withdrawalTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { sentEmails } from "./utils/auth-services";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { withdrawalRouter } = await import("@rechop/server/modules/withdrawals");
const { sweepOrders } = await import("@rechop/server/modules/orders/sweep");
const { createTestOrder, createTestUser, LOCALE, randomLowerString, waitFor } =
  await import("./utils/helper");

const anyIp = () =>
  `203.0.113.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`;
const anyEmail = () => `${randomLowerString(14)}@example.com`;

const paidOrder = async () => {
  const order = await createTestOrder(
    testDb,
    await createTestUser(testDb),
    "PAID",
  );
  return { email: order.buyerEmail, orderNumber: order.number };
};

const declareFrom = async (
  ip: string,
  typed: { email: string; name?: string; orderNumber: number },
) =>
  await treaty(withdrawalRouter, {
    headers: { [SHOPPER_IP_HEADER]: ip, [PROXY_SECRET_HEADER]: PROXY_SECRET },
  })
    .stores({ storeId: spiceWorldStoreId })
    .withdrawals.post(
      { name: "Camille Durand", ...typed },
      { query: { locale: LOCALE } },
    );

const flood = async (ipOf: (index: number) => string) => {
  const answers = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      declareFrom(ipOf(index), { email: anyEmail(), orderNumber: index + 1 }),
    ),
  );
  return answers.flatMap(({ error }) =>
    error?.status === 429 ? [error.value.code] : [],
  );
};

describe.concurrent("Withdrawal limits", () => {
  test("one email gets 5 receipts a day, whoever asks, and every withdrawal is recorded", async () => {
    const typed = await paidOrder();
    const { email } = typed;
    const answers = await Promise.all(
      Array.from({ length: 7 }, (_, index) =>
        declareFrom(anyIp(), { ...typed, name: `Camille ${index + 1}` }),
      ),
    );
    expect(answers.map(({ status }) => status)).toEqual(
      Array.from({ length: 7 }, () => 201),
    );
    expect(answers.map(({ data }) => data?.receipt).toSorted()).toEqual([
      "HELD",
      "HELD",
      ...Array.from({ length: 5 }, () => "SENDING" as const),
    ]);
    const recorded = () =>
      testDb.db.query.withdrawal.findMany({ where: { email } });
    expect(await recorded()).toHaveLength(7);
    await waitFor(async () =>
      expect(
        (await recorded()).filter(({ receiptEmailAt }) => receiptEmailAt),
      ).toHaveLength(5),
    );
    await sweepOrders();
    expect(
      sentEmails.filter(
        ({ key, to }) =>
          key?.includes("/withdrawal-received/") && to.includes(email),
      ),
    ).toHaveLength(5);
  });

  test("withdrawals sent at once from several orders share the 5 receipts of their email", async () => {
    const userId = await createTestUser(testDb);
    const placed = await Promise.all(
      Array.from({ length: 8 }, () => createTestOrder(testDb, userId, "PAID")),
    );
    const answers = await Promise.all(
      placed.map(({ buyerEmail, number }) =>
        declareFrom(anyIp(), { email: buyerEmail, orderNumber: number }),
      ),
    );
    expect(answers.map(({ data }) => data?.receipt).toSorted()).toEqual([
      ...Array.from({ length: 3 }, () => "HELD" as const),
      ...Array.from({ length: 5 }, () => "SENDING" as const),
    ]);
  });

  test("withdrawals dated at the same millisecond never pass the limit of their email", async () => {
    const typed = await paidOrder();
    const { email } = typed;
    const names = Array.from({ length: 6 }, (_, index) => `Camille ${index}`);
    const declareAll = async () => {
      const answers = await Promise.all(
        names.map((name) => declareFrom(anyIp(), { ...typed, name })),
      );
      return answers.map(({ data }) => data?.receipt);
    };
    await declareAll();
    const ofEmail = eq(withdrawalTable.email, email);
    await waitFor(async () =>
      expect(
        await testDb.db.$count(
          withdrawalTable,
          and(ofEmail, isNotNull(withdrawalTable.receiptEmailAt)),
        ),
      ).toBe(5),
    );
    await testDb.db
      .update(withdrawalTable)
      .set({ receivedAt: new Date(), receiptEmailAt: null })
      .where(ofEmail);
    expect(await declareAll()).toEqual(names.map(() => "HELD"));
  });

  test("one address of the network makes 10 tries an hour, refused ones included", async () => {
    const ip = anyIp();
    expect(await flood(() => ip)).toEqual([
      "WITHDRAWAL_LIMIT_REACHED",
      "WITHDRAWAL_LIMIT_REACHED",
    ]);
    expect((await declareFrom(anyIp(), await paidOrder())).status).toBe(201);
  });

  test("the addresses of one IPv6 network count as one, those of another do not", async () => {
    const group = () => (Math.floor(Math.random() * 65_000) + 1).toString(16);
    const site = `2001:db8:${group()}`;
    const network = `${site}:1`;
    expect(await flood((index) => `${network}::${index + 1}`)).toHaveLength(2);
    const typed = await paidOrder();
    expect((await declareFrom(`${network}:a:b:c:d`, typed)).status).toBe(429);
    expect((await declareFrom(`${site}::1`, typed)).status).toBe(201);
  });
});
