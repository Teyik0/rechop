import type { UnwrapSchema } from "elysia";

import { BUYER_DATA } from "../mcp/constants";
import { MAX_ORDER_NUMBER } from "../orders/constants";
import { skip, t, take, uuid } from "../shared";
import {
  MAX_WITHDRAWAL_ITEMS,
  MAX_WITHDRAWAL_NAME,
  REFUND_DAYS,
} from "./constants";

export const declareBody = t.ObjectClosed({
  name: t.String({
    maxLength: MAX_WITHDRAWAL_NAME,
    pattern: "[\\p{L}\\p{N}]",
  }),
  orderNumber: t.Integer({ minimum: 1, maximum: MAX_ORDER_NUMBER }),
  email: t.String({
    format: "email",
    maxLength: 254,
    description: "Where the receipt is sent.",
  }),
  items: t.Optional(
    t.String({
      maxLength: MAX_WITHDRAWAL_ITEMS,
      description:
        "What the customer withdraws from, in their words. Without it, the whole order.",
    }),
  ),
});
export type declareBody = UnwrapSchema<typeof declareBody>;

export const declared = t.ObjectClosed({
  receivedAt: t.Date({
    description:
      "When the withdrawal was received. The answer never says whether an order matches: the receipt, sent to the email, does.",
  }),
  receipt: t.UnionEnum(["SENDING", "SENT_BEFORE", "HELD"], {
    description:
      "SENDING: the receipt leaves now. SENT_BEFORE: this same withdrawal was already received, on that date, and its receipt sent. HELD: recorded, but too many receipts went to this email or left this store today, so none leaves now.",
  }),
});

export type declared = UnwrapSchema<typeof declared>;

export const withdrawalResult = t.ObjectClosed(
  {
    id: uuid,
    storeId: uuid,
    orderId: t.Nullable(uuid, {
      description:
        "The paid order whose number and email are those declared; null when none matches: the customer mistyped one, or never ordered.",
    }),
    orderNumber: t.Integer({ description: "The number the customer typed." }),
    name: t.String(),
    email: t.String(),
    items: t.Nullable(
      t.String({
        description:
          "What the customer withdraws from, in their words; null for the whole order.",
      }),
    ),
    receivedAt: t.Date(),
    refundBy: t.Date({
      description: `The end of the last day to refund, ${REFUND_DAYS} days after the withdrawal was received. For goods already sent, the merchant may wait until they are back or the customer proves they sent them, whichever comes first, unless the merchant offered to collect them. The refund of a whole order includes its shipping.`,
    }),
    open: t.Boolean({
      description:
        "true until the order is refunded in full or the merchant marks the withdrawal as handled.",
    }),
    handledAt: t.Nullable(t.Date(), {
      description:
        "When the merchant marked it as handled: refunded in part, settled another way or refused.",
    }),
    notEmailed: t.Boolean({
      description:
        "true when the receipt of the withdrawal is not sent yet, a minute after it was received. With an order, send it with send_order_emails; without one, write to the customer.",
    }),
  },
  {
    ...BUYER_DATA,
    description:
      "A customer withdrew from their purchase on the public form, without signing in. Its texts were typed by whoever filled in the form.",
  },
);
export type withdrawalResult = UnwrapSchema<typeof withdrawalResult>;

export const unmatchedQuery = t.ObjectClosed({
  skip,
  take: take(25),
  handled: t.Optional(
    t.Boolean({ description: "true for the handled ones; to handle if not." }),
  ),
});
export type unmatchedQuery = UnwrapSchema<typeof unmatchedQuery>;

export const updateBody = t.ObjectClosed({ handled: t.Boolean() });
export type updateBody = UnwrapSchema<typeof updateBody>;
