import { withTenant } from "@rechop/server/lib/db";
import { eq, sql } from "drizzle-orm";
import { status } from "elysia";

import { withdrawalTable } from "../../../drizzle/schema";
import type { languageCode } from "../locales/model";
import { notifyWithdrawn } from "../orders/helpers/notify";
import { receiptUnsent } from "../orders/helpers/unsent";
import type { uuidGuard } from "../shared";
import { WithdrawalNotFound, WithdrawalOrderNotFound } from "./errors";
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
    const recorded = await withTenant(organizationId, (tx) =>
      recordWithdrawal(tx, { ...withdrawal, email }),
    );
    if (!recorded) {
      return new WithdrawalOrderNotFound();
    }
    const { id, receiptEmailAt, receivedAt } = recorded;
    if (receiptEmailAt) {
      return status("Created", { receivedAt, receipt: "SENT_BEFORE" });
    }
    if (!(await mayReceive(email))) {
      return status("Created", { receivedAt, receipt: "HELD" });
    }
    notifyWithdrawn(organizationId, id, receiptUnsent);
    return status("Created", { receivedAt, receipt: "SENDING" });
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
