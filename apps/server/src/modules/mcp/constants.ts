export const MAX_CHAT_TURNS = 25;

export const MAX_CHAT_BYTES = 500_000;

export const MAX_CHAT_PHOTOS = 8;

export const MAX_MESSAGE_PHOTOS = 4;

export const MAX_PHOTO_BYTES = 1_000_000;

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const VIEW_PHOTOS = "view_photos";

export const MAX_VIEWED_PHOTOS = 8;

export const MAX_PAGE_CHARS = 200;

export const PHOTO_REF = /^photo:[1-9]\d?$/u;

export const RESUMES_PER_MESSAGE = 10;

export const BUYER_DATA = { "x-buyer-data": true } as const;

export const ANY_TEXT = String.raw`[\s\S]*`;

export const PATTERN_ONLY_ECMASCRIPT_COMPILES = /\\[pP]\{|\(\?<[^=!]/u;
