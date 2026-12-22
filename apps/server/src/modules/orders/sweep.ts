import {
  db,
  SNAPSHOT,
  tenantsToSweep,
  withTenant,
} from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { log } from "evlog";

import { organizationTable } from "../../../drizzle/schema";
import { ownAccount } from "../payments/helpers/account";
import { RESEND_HOURS } from "./constants";
import { accountOf } from "./helpers/payee";
import { orderService } from "./service";
import { recentlyMoved } from "./stripe";

const HOURLY = "0 * * * *";
const DAILY = "0 3 * * *";

async function attempt(task: string, run: () => Promise<unknown>, about = {}) {
  try {
    await run();
  } catch (error) {
    log.error({ message: "Sweep failed", task, ...about, error });
  }
}

async function inTurn<T>(items: T[], run: (item: T) => Promise<unknown>) {
  for (const item of items) {
    // biome-ignore lint/performance/noAwaitInLoops: one at a time leaves the database connections to the requests
    await run(item);
  }
}

export const sweepOrders = () =>
  attempt("orders", async () => {
    await inTurn(await tenantsToSweep(RESEND_HOURS), async (organizationId) => {
      const about = { organizationId };
      await attempt(
        "expired orders",
        () => orderService.settleAllExpired(organizationId),
        about,
      );
      await attempt(
        "unsent emails",
        () => orderService.sendUnsent(organizationId),
        about,
      );
    });
  });

async function rereadMerchant(organizationId: string) {
  const account = await withTenant(organizationId, ownAccount, SNAPSHOT);
  if (!account || account.status === "DISCONNECTED") {
    return;
  }
  const payee = {
    organizationId,
    paymentAccountId: account.id,
    stripeAccountId: account.stripeAccountId,
  };
  await inTurn(await recentlyMoved(accountOf(payee)), (paymentIntentId) =>
    attempt(
      "refunds and disputes of a payment",
      () => orderService.syncPayment(payee, paymentIntentId),
      { organizationId, paymentIntentId },
    ),
  );
}

export const rereadPayments = () =>
  attempt("refunds and disputes", async () => {
    const merchants = await db
      .select({ id: organizationTable.id })
      .from(organizationTable);
    await inTurn(merchants, ({ id }) =>
      attempt("refunds and disputes", () => rereadMerchant(id), {
        organizationId: id,
      }),
    );
  });

export async function startSweeps() {
  if (env.NODE_ENV === "production") {
    Bun.cron(HOURLY, sweepOrders).unref();
    Bun.cron(DAILY, rereadPayments).unref();
  }
  await sweepOrders();
  await rereadPayments();
}
