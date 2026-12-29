import {
  db,
  SNAPSHOT,
  tenantsToSweep,
  withTenant,
} from "@rechop/server/lib/db";
import { log } from "evlog";

import { organizationTable } from "../../../drizzle/schema";
import { dropExpired } from "../customer-accounts/helpers/expired";
import type { Payee } from "../payments/helpers/account";
import { reachableAccounts } from "../payments/helpers/account";
import { followSubscription } from "../subscriptions/helpers/subscription";
import { RESEND_HOURS } from "./constants";
import { accountOf } from "./helpers/payee";
import { orderService } from "./service";
import { recentlyMoved } from "./stripe";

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

async function rereadAccount(payee: Payee) {
  const { organizationId } = payee;
  await inTurn(await recentlyMoved(accountOf(payee)), (paymentIntentId) =>
    attempt(
      "refunds and disputes of a payment",
      () => orderService.syncPayment(payee, paymentIntentId),
      { organizationId, paymentIntentId },
    ),
  );
}

async function rereadMerchant(organizationId: string) {
  const accounts = await withTenant(
    organizationId,
    reachableAccounts,
    SNAPSHOT,
  );
  await inTurn(accounts, (account) =>
    attempt(
      "refunds and disputes of an account",
      () => rereadAccount({ organizationId, ...account }),
      { organizationId, ...account },
    ),
  );
}

const everyMerchant = () =>
  db.select({ id: organizationTable.id }).from(organizationTable);

export const rereadSubscriptions = () =>
  attempt("subscriptions", async () => {
    await inTurn(await everyMerchant(), ({ id }) =>
      attempt("subscription", () => followSubscription(id), {
        organizationId: id,
      }),
    );
  });

export const rereadPayments = () =>
  attempt("refunds and disputes", async () => {
    await inTurn(await everyMerchant(), ({ id }) =>
      attempt("refunds and disputes", () => rereadMerchant(id), {
        organizationId: id,
      }),
    );
  });

export const sweepAccounts = () =>
  attempt("customer accounts", async () => {
    await inTurn(await everyMerchant(), ({ id }) =>
      attempt("expired codes and sessions", () => dropExpired(id), {
        organizationId: id,
      }),
    );
  });

export async function sweep() {
  await sweepOrders();
  await rereadSubscriptions();
  await rereadPayments();
  await sweepAccounts();
}
