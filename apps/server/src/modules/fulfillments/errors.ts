import { HTTPError } from "elysia";

import { PREVIOUS_STATUS } from "./constants";
import type { FulfillmentStatus, patchBody } from "./model";

export class FulfillmentNotFound extends HTTPError.id(
  "FULFILLMENT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This fulfillment does not exist";
}

export class OrderNotPaid extends HTTPError.id("ORDER_NOT_PAID", "Conflict") {
  override readonly detail =
    "Only a paid order is prepared and shipped: this one is unpaid, cancelled or refunded";
}

export class InvalidFulfillmentTransition extends HTTPError.id(
  "INVALID_FULFILLMENT_TRANSITION",
  "Conflict",
) {
  constructor(from: FulfillmentStatus, to: patchBody["status"]) {
    super(
      `A ${from} fulfillment cannot become ${to}: only a ${PREVIOUS_STATUS[to]} one can`,
    );
  }
}
