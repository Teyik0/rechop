import { HTTPError } from "elysia";

export class CarrierAccountNotFound extends HTTPError.id(
  "CARRIER_ACCOUNT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail =
    "No Boxtal account yet: an owner connects it on Settings > Shipping";
}

export class CarrierAccountOwnerRequired extends HTTPError.id(
  "CARRIER_ACCOUNT_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail =
    "Only owners connect or disconnect the Boxtal account";
}

export class CarrierKeysRefused extends HTTPError.id(
  "CARRIER_KEYS_REFUSED",
  "Unprocessable Content",
) {
  override readonly detail =
    "Boxtal refuses these keys: copy both again from the same application";
}

export class CarrierUnavailable extends HTTPError.id(
  "CARRIER_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "Boxtal did not answer, so the keys were not checked nor saved: try again";
}

export class RelayNotOffered extends HTTPError.id(
  "RELAY_NOT_OFFERED",
  "Conflict",
) {
  override readonly detail =
    "This store does not deliver to relay points now: read the cart again and choose another delivery";
}

export class RelayUnavailable extends HTTPError.id(
  "RELAY_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "The relay points cannot be read now: retry in a moment, or choose another delivery";
}

export class RelayPointGone extends HTTPError.id(
  "RELAY_POINT_GONE",
  "Unprocessable Content",
) {
  override readonly detail =
    "This relay point is not listed any more: search again and choose another one";
}

export class RelayLimitReached extends HTTPError.id(
  "RELAY_LIMIT_REACHED",
  "Too Many Requests",
) {
  readonly resetAt: Date;

  constructor(resetAt: Date) {
    super(
      `Too many relay point searches: retry after ${resetAt.toISOString()}, or choose another delivery.`,
    );
    this.resetAt = resetAt;
  }

  override extension() {
    return { resetAt: this.resetAt.toISOString() };
  }
}
