import { InvalidStatusTransition, OrderRequiresRefund } from "../errors";
import * as OrderModel from "../model";

export function transitionError(
  from: OrderModel.OrderStatus,
  to: OrderModel.OrderStatus,
) {
  if (OrderModel.NEXT_STATUSES[from].includes(to)) {
    return;
  }
  return to === "CANCELLED" && (from === "PAID" || from === "FULFILLED")
    ? new OrderRequiresRefund()
    : new InvalidStatusTransition(`A ${from} order cannot become ${to}`);
}
