export const MAX_CHAT_TURNS = 25;

export const MAX_CHAT_BYTES = 1_000_000;

export const MAX_CHAT_PHOTOS = 8;

export const MAX_MESSAGE_PHOTOS = 4;

export const MAX_PHOTO_BYTES = 1_000_000;

export const MAX_FILE_BYTES = 200_000;

export const MAX_CHAT_FILES_BYTES = 400_000;

export const MAX_FILE_NAME_CHARS = 200;

export const FILE_TYPES = ["text/csv", "text/plain"] as const;

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const VIEW_PHOTOS = "view_photos";

export const MAX_VIEWED_PHOTOS = 8;

export const SEARCH_WEB = "search_web";

export const MAX_WEB_RESULTS = 5;

export const MAX_WEB_RESULT_CHARS = 3000;

export const MAX_PAGE_CHARS = 200;

export const PHOTO_REF = /^photo:[1-9]\d?$/u;

export const RESUMES_PER_MESSAGE = 10;

export const BUYER_DATA = { "x-buyer-data": true } as const;

export const ANY_TEXT = String.raw`[\s\S]*`;

export const PATTERN_ONLY_ECMASCRIPT_COMPILES = /\\[pP]\{|\(\?<[^=!]/u;

export const MAX_MCP_BATCH = 100;
