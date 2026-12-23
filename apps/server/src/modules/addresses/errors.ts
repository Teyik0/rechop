import { HTTPError } from "elysia";

export class AddressLimitReached extends HTTPError.id(
  "ADDRESS_LIMIT_REACHED",
  "Too Many Requests",
) {
  readonly resetAt: Date;

  constructor(resetAt: Date) {
    super(
      `Too many address searches. Type the address by hand, or retry after ${resetAt.toISOString()}.`,
    );
    this.resetAt = resetAt;
  }

  override extension() {
    return { resetAt: this.resetAt.toISOString() };
  }
}

export class AddressUnavailable extends HTTPError.id(
  "ADDRESS_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "This address could not be read. Type it by hand, or search again.";
}
