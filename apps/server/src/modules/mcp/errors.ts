import { HTTPError } from "elysia";

import {
  MAX_CHAT_PHOTOS,
  MAX_MESSAGE_PHOTOS,
  MAX_PHOTO_BYTES,
} from "./constants";

export class ChatTooLong extends HTTPError.id(
  "CHAT_TOO_LONG",
  "Payload Too Large",
) {
  override readonly detail =
    "This conversation is too long for the assistant. Start a new one.";
}

export class ChatPhotosRefused extends HTTPError.id(
  "CHAT_PHOTOS_REFUSED",
  "Unprocessable Content",
) {
  override readonly detail = `A message takes up to ${MAX_MESSAGE_PHOTOS} photos and a conversation ${MAX_CHAT_PHOTOS}, each a JPEG, PNG or WebP file of ${MAX_PHOTO_BYTES / 1_000_000} MB at most.`;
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
