import { HTTPError } from "elysia";

export class ChatTooLong extends HTTPError.id(
  "CHAT_TOO_LONG",
  "Payload Too Large",
) {
  override readonly detail =
    "This conversation is too long for the assistant. Start a new one.";
}

export class ChatHoldsBuyers extends HTTPError.id(
  "CHAT_HOLDS_BUYERS",
  "Conflict",
) {
  override readonly detail =
    "This conversation holds customer data, which the assistant no longer reads. Start a new one.";
}

export class ChatLimitReached extends HTTPError.id(
  "CHAT_LIMIT_REACHED",
  "Too Many Requests",
) {
  readonly resetAt: Date;

  constructor(detail: string, resetAt: Date) {
    super(detail);
    this.resetAt = resetAt;
  }

  override extension() {
    return { resetAt: this.resetAt.toISOString() };
  }
}
