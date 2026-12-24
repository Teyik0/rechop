import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { eq, sql } from "drizzle-orm";
import { status } from "elysia";

import { withdrawalTable } from "../../../drizzle/schema";
import type { languageCode } from "../locales/model";
import { notifyWithdrawn } from "../orders/helpers/notify";
import { receiptUnsent } from "../orders/helpers/unsent";
import type { uuidGuard } from "../shared";
import { WithdrawalNotFound } from "./errors";
import { limitSender, mayReceive } from "./helpers/limit";
import { recordWithdrawal, shownWithdrawal } from "./helpers/queries";
import type * as WithdrawalModel from "./model";

export const withdrawalService = {
  async declare({
    ip,
    organizationId,
    ...withdrawal
  }: WithdrawalModel.declareBody & {
    ip?: string | null;
    locale: languageCode;
    organizationId: string;
    storeId: string;
  }) {
    const refused = await limitSender(ip);
    if (refused) {
      return refused;
    }
    const email = withdrawal.email.toLowerCase();
    const { storeId } = withdrawal;
    const { id, receiptEmailAt, receivedAt } = await withTenant(
      organizationId,
      (tx) => recordWithdrawal(tx, { ...withdrawal, email }),
    );
    if (receiptEmailAt) {
      return status("Created", { receivedAt, receipt: "SENT_BEFORE" });
    }
    if (!(await mayReceive({ email, storeId }))) {
      return status("Created", { receivedAt, receipt: "HELD" });
    }
    notifyWithdrawn(organizationId, id, receiptUnsent);
    return status("Created", { receivedAt, receipt: "SENDING" });
  },

  async unmatched({
    handled = false,
    organizationId,
    skip = 0,
    take = 25,
  }: WithdrawalModel.unmatchedQuery & { organizationId: string }) {
    return await withTenant(
      organizationId,
      (tx) =>
        tx.query.withdrawal.findMany({
          ...shownWithdrawal,
          where: {
            orderId: { isNull: true },
            handledAt: handled ? { isNotNull: true } : { isNull: true },
          },
          orderBy: { receivedAt: "asc", id: "asc" },
          offset: skip,
          limit: take,
        }),
      SNAPSHOT,
    );
  },

  async update({
    handled,
    id,
    organizationId,
  }: WithdrawalModel.updateBody & uuidGuard & { organizationId: string }) {
    return await withTenant(organizationId, async (tx) => {
      await tx
        .update(withdrawalTable)
        .set({
          handledAt: handled
            ? sql`coalesce(${withdrawalTable.handledAt}, now())`
            : null,
        })
        .where(eq(withdrawalTable.id, id));
      return (
        (await tx.query.withdrawal.findFirst({
          ...shownWithdrawal,
          where: { id },
        })) ?? new WithdrawalNotFound()
      );
    });
  },
};
