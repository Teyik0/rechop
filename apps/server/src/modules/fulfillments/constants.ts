import type { FulfillmentStatus, patchBody } from "./model";

export const STOCK_CHANGES = {
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  fulfil: { onHand: -1, reserved: -1 },
  return: { onHand: 1, reserved: 0 },
} as const;

export const PREVIOUS_STATUS = {
  PREPARED: "PENDING",
  SHIPPED: "PREPARED",
  DELIVERED: "SHIPPED",
} as const satisfies Record<patchBody["status"], FulfillmentStatus>;
