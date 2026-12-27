import { HTTPError } from "elysia";

import type * as SubscriptionModel from "../subscriptions/model";
import {
  MAX_CHAT_FILES_BYTES,
  MAX_CHAT_PHOTOS,
  MAX_FILE_BYTES,
  MAX_MESSAGE_PHOTOS,
  MAX_PHOTO_BYTES,
} from "./constants";
import type * as McpModel from "./model";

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

export class ChatFilesRefused extends HTTPError.id(
  "CHAT_FILES_REFUSED",
  "Unprocessable Content",
) {
  override readonly detail = `A file holds up to ${MAX_FILE_BYTES / 1000} KB of text and a conversation ${MAX_CHAT_FILES_BYTES / 1000} KB of files, each a CSV or the text of a PDF.`;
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
  readonly reached: McpModel.chatLimit;
  readonly plan: SubscriptionModel.plan;
  readonly resetAt: Date;

  constructor(
    detail: string,
    limit: {
      reached: McpModel.chatLimit;
      plan: SubscriptionModel.plan;
      resetAt: Date;
    },
  ) {
    super(detail);
    this.reached = limit.reached;
    this.plan = limit.plan;
    this.resetAt = limit.resetAt;
  }

  override extension() {
    return {
      reached: this.reached,
      plan: this.plan,
      resetAt: this.resetAt.toISOString(),
    };
  }
}
