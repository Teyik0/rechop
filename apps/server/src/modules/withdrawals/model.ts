import type { UnwrapSchema } from "elysia";

import { BUYER_DATA } from "../mcp/constants";
import { MAX_CHECKOUT_ITEMS, MAX_ORDER_NUMBER } from "../orders/constants";
import { t, uuid } from "../shared";
import { MAX_WITHDRAWAL_NAME, REFUND_DAYS } from "./constants";

const withdrawnItem = t.ObjectClosed({
  orderItemId: uuid,
  quantity: t.Integer({ minimum: 1 }),
});

export const declareBody = t.ObjectClosed({
  name: t.String({
    maxLength: MAX_WITHDRAWAL_NAME,
    pattern: "[\\p{L}\\p{N}]",
  }),
  orderNumber: t.Integer({ minimum: 1, maximum: MAX_ORDER_NUMBER }),
  email: t.String({
    format: "email",
    maxLength: 254,
    description:
      "The one of the order, or of the account that placed it. The receipt is sent there.",
  }),
  items: t.Optional(
    t.Array(withdrawnItem, {
      minItems: 1,
      maxItems: MAX_CHECKOUT_ITEMS * 2,
      description:
        "The lines of the order the customer withdraws from. Without it, or with every line in full, the whole order.",
    }),
  ),
});
export type declareBody = UnwrapSchema<typeof declareBody>;

export const declared = t.ObjectClosed({
  receivedAt: t.Date({
    description: "When the withdrawal was received.",
  }),
  receipt: t.UnionEnum(["SENDING", "SENT_BEFORE", "HELD"], {
    description:
      "SENDING: the receipt leaves now. SENT_BEFORE: this same withdrawal was already received, on that date, and its receipt sent. HELD: recorded, but this email already sent too many withdrawals in the last 24 hours, so its receipt does not leave by itself: the merchant can send it.",
  }),
});

export type declared = UnwrapSchema<typeof declared>;

export const withdrawalResult = t.ObjectClosed(
  {
    id: uuid,
    orderId: uuid,
    name: t.String(),
    email: t.String(),
    items: t.ArrayUnbounded(withdrawnItem, {
      description:
        "The lines of the order the customer withdraws from, with their quantity; empty for the whole order.",
    }),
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
        "true when the receipt of the withdrawal is not sent yet, a minute after it was received: send it with send_order_emails.",
    }),
  },
  {
    ...BUYER_DATA,
    description:
      "A customer withdrew from their purchase on the public form, without signing in. Its name was typed by whoever filled in the form.",
  },
);
export type withdrawalResult = UnwrapSchema<typeof withdrawalResult>;

export const updateBody = t.ObjectClosed({ handled: t.Boolean() });
export type updateBody = UnwrapSchema<typeof updateBody>;
