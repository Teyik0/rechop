import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import type { stockDimension } from "../inventories/model";
import type * as OrderModel from "./model";

export class OrderNotFound extends HTTPError.id(
  "ORDER_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Order not found";
}

export class FulfillmentNotFound extends HTTPError.id(
  "FULFILLMENT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail =
    "This order has no such fulfillment: a move gives new ids to the fulfillments it changes, so read the order again";
}

export class OrderNotPaid extends HTTPError.id("ORDER_NOT_PAID", "Conflict") {
  override readonly detail =
    "Only a paid order is prepared and shipped: this one is unpaid, cancelled or refunded";
}

export class InvalidFulfillmentTransition extends HTTPError.id(
  "INVALID_FULFILLMENT_TRANSITION",
  "Conflict",
) {
  constructor(
    from: OrderModel.FulfillmentStatus,
    to: OrderModel.fulfillmentStep["status"],
    previous: OrderModel.FulfillmentStatus,
  ) {
    super(
      `A ${from} fulfillment cannot become ${to}: only a ${previous} one can`,
    );
  }
}

export class PickupNotShipped extends HTTPError.id(
  "PICKUP_NOT_SHIPPED",
  "Conflict",
) {
  override readonly detail =
    "The customer collects this order: once PREPARED, it becomes DELIVERED when they pick it up, with no tracking number";
}

export class PickupVatNotComputed extends unresolved(
  "PICKUP_VAT_NOT_COMPUTED",
) {
  constructor(locationId: string) {
    super(
      "delivery.locationId",
      "Rechop computes the VAT of mainland France and Monaco only: this store, whose merchant charges VAT, cannot sell an order collected elsewhere.",
      { ids: [locationId] },
    );
  }
}

export class ShippingVatNotComputed extends HTTPError.id(
  "SHIPPING_VAT_NOT_COMPUTED",
  "Conflict",
) {
  override readonly detail =
    "Rechop computes the VAT of goods that leave mainland France or Monaco only: this store, whose merchant charges VAT, sells the stock of a location elsewhere, so it cannot ship until that location is taken out of it.";
}

export class MoveVatNotComputed extends HTTPError.id(
  "MOVE_VAT_NOT_COMPUTED",
  "Conflict",
) {
  override readonly detail =
    "The VAT of this order is the one of goods that leave mainland France or Monaco: it cannot leave from a location elsewhere. Choose another location, or refund the order.";
}

export class PickupNotMovable extends HTTPError.id(
  "PICKUP_NOT_MOVABLE",
  "Conflict",
) {
  override readonly detail =
    "The customer collects this order at the location they chose, so it is prepared there: transfer the missing stock to it (transfer_stock), or refund the order";
}

export class FulfillmentNotMovable extends HTTPError.id(
  "FULFILLMENT_NOT_MOVABLE",
  "Conflict",
) {
  constructor(status: OrderModel.FulfillmentStatus) {
    super(
      `A ${status} fulfillment no longer changes location: only a PENDING or PREPARED one does`,
    );
  }
}

export class FulfillmentAlreadyThere extends HTTPError.id(
  "FULFILLMENT_ALREADY_THERE",
  "Conflict",
) {
  override readonly detail =
    "This fulfillment already leaves from this location: send another locationId";
}

export class NotInFulfillment extends unresolved("ORDER_ITEM_NOT_FOUND") {
  constructor(ids: string[]) {
    super(
      "items",
      `This fulfillment does not hold ${ids.join(", ")}. Send the orderItemId of the items it lists: a pack it holds whole moves as one item.`,
      { ids },
    );
  }
}

interface MissingStock {
  available: number;
  dimension: stockDimension;
  inventoryId: string;
  name: string;
  needed: number;
}

export class LocationLacksStock extends HTTPError.id(
  "LOCATION_LACKS_STOCK",
  "Conflict",
) {
  readonly missing: MissingStock[];

  constructor(missing: MissingStock[]) {
    super(
      `Nothing moved: this location is short of ${missing.map(({ available, name, needed }) => `${name} (${needed} needed, ${available} free)`).join(", ")}, in each stock's base unit. Move only the items it can serve, pick another location, or transfer stock there first (transfer_stock).`,
    );
    this.missing = missing;
  }

  override extension() {
    return { missing: this.missing };
  }
}

export class ShippingAddressRequired extends HTTPError.id(
  "SHIPPING_ADDRESS_REQUIRED",
  "Unprocessable Content",
) {
  override readonly detail =
    "This store never shipped to this customer: send a delivery, with the address to ship to or the location where they collect the order";
}

export class AddressNotFound extends HTTPError.id(
  "ADDRESS_NOT_FOUND",
  "Unprocessable Content",
) {
  override readonly detail = "This shipping address does not exist";
}

export class AddressUnconfirmed extends HTTPError.id(
  "ADDRESS_UNCONFIRMED",
  "Conflict",
) {
  override readonly detail =
    "This shipping address could not be verified: retry with addressConfirmed once the user confirms it";
}

export class CheckoutInProgress extends HTTPError.id(
  "CHECKOUT_IN_PROGRESS",
  "Conflict",
) {
  static readonly constraints = [
    "23505:Order_storeId_customerId_pending_key",
    "23505:Order_guestId_key",
  ];
  override readonly detail =
    "Another checkout of this customer in this store is open or being paid: pay it, or start again once it closes";
}

export class BuyerRequired extends HTTPError.id(
  "BUYER_REQUIRED",
  "Unauthorized",
) {
  override readonly detail =
    "Say who buys: send guest with an email, a name and the items, or sign in on a storefront of this store to order the cart of the account";
}

export class ReturnUrlNotAllowed extends HTTPError.id(
  "RETURN_URL_NOT_ALLOWED",
  "Unprocessable Content",
) {
  readonly field: string;
  readonly host: string | null;

  constructor(field: string, address: string) {
    const host = URL.parse(address)?.host || null;
    super(
      `${field} must be a page of this store: on a domain Rechop serves for it, or on a site the merchant proved for this store (Settings > Stores), over https, and the same site as the page that calls. http://localhost works while you build the site. ${host ? `Refused: ${host}.` : "This is not a full address."}`,
    );
    this.field = field;
    this.host = host;
  }

  override extension() {
    return { field: this.field, host: this.host };
  }
}

export class CheckoutLimitReached extends HTTPError.id(
  "CHECKOUT_LIMIT_REACHED",
  "Too Many Requests",
) {
  override readonly detail =
    "Too many orders were started from this network, or with this account, in the last hour: nothing was ordered. Try again later.";
}

export class OrderNotReplaceable extends HTTPError.id(
  "ORDER_NOT_REPLACEABLE",
  "Conflict",
) {
  override readonly detail =
    "The order sent in replaces, or the one that replaced it since, is paid or belongs to an account: nothing was ordered nor cancelled. Forget its id, and ask the customer before ordering again.";
}

export class BuyerGone extends HTTPError.id("BUYER_GONE", "Conflict") {
  override readonly detail =
    "The account of this customer was deleted: nothing was ordered";
}

export class StripeUnavailable extends HTTPError.id(
  "STRIPE_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail = "Stripe checkout could not be created";
}

export class PriceChanged extends HTTPError.id("PRICE_CHANGED", "Conflict") {
  override readonly detail =
    "A price, the delivery time, or whether a product can be returned changed during the checkout. Reload and retry.";
}

export class VariantNotAvailable extends HTTPError.id(
  "VARIANT_NOT_AVAILABLE",
  "Conflict",
) {}

const choiceProblem = <const Code extends string>(code: Code, hint: string) =>
  class extends HTTPError.id(code, "Conflict") {
    readonly variantId: string;

    constructor(variantId: string) {
      super(`The choices of pack variant ${variantId} ${hint}`);
      this.variantId = variantId;
    }

    override extension() {
      return { ids: [this.variantId] };
    }
  };

export class ChoiceIncomplete extends choiceProblem(
  "CHOICE_INCOMPLETE",
  "no longer fill its slots, since the pack changed: remove the line and choose again",
) {}

export class ChoiceUnavailable extends choiceProblem(
  "CHOICE_UNAVAILABLE",
  "include an item no longer for sale or out of stock: remove the line and choose another",
) {}

export class ChoiceOutOfStock extends ChoiceUnavailable {}

export class OrderAlreadyPaid extends HTTPError.id(
  "ORDER_ALREADY_PAID",
  "Conflict",
) {
  override readonly detail = "The checkout session is already completed";
}

export class OrderRequiresRefund extends HTTPError.id(
  "ORDER_REQUIRES_REFUND",
  "Conflict",
) {
  override readonly detail = "A paid order must be refunded, not cancelled";
}

export class InvalidStatusTransition extends HTTPError.id(
  "INVALID_STATUS_TRANSITION",
  "Conflict",
) {}

export class OrderAmountTooLarge extends HTTPError.id(
  "ORDER_AMOUNT_TOO_LARGE",
  "Unprocessable Content",
) {
  override readonly detail =
    "A single payment cannot exceed 999,999.99: split the order";
}

export class OrderAmountTooSmall extends HTTPError.id(
  "ORDER_AMOUNT_TOO_SMALL",
  "Unprocessable Content",
) {
  override readonly detail =
    "A card payment is at least 1.00 in the store's currency: add an item";
}

export class NoPaymentToRefund extends HTTPError.id(
  "NO_PAYMENT_TO_REFUND",
  "Conflict",
) {
  override readonly detail = "The order has no Stripe payment to refund";
}

export class OrderDisputed extends HTTPError.id("ORDER_DISPUTED", "Conflict") {
  override readonly detail =
    "The customer contests this payment with their bank, so Stripe refuses to refund it: follow the dispute in the merchant's Stripe Dashboard";
}

export class OrderEmailNotSent extends HTTPError.id(
  "ORDER_EMAIL_NOT_SENT",
  "Service Unavailable",
) {
  override readonly detail =
    "An email of this order could not be sent: retry later, or write to the customer at the email on the order, or on the withdrawal for its receipt";
}

export class RefundPending extends HTTPError.id("REFUND_PENDING", "Conflict") {
  override readonly detail =
    "Stripe is processing the refund: the order becomes refunded once Stripe confirms it";
}

export class RefundFailed extends HTTPError.id(
  "REFUND_FAILED",
  "Service Unavailable",
) {
  override readonly detail = "Stripe refund could not be created";
}

export class PaymentAmountMismatch extends HTTPError.id(
  "PAYMENT_AMOUNT_MISMATCH",
  "Conflict",
) {
  override readonly detail = "The amount paid differs from the order total";
}

export class PaymentAmountMissing extends HTTPError.id(
  "PAYMENT_AMOUNT_MISSING",
  "Bad Request",
) {
  override readonly detail = "Stripe sent no paid amount for this session";
}
