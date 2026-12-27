import { m } from "../paraglide/messages";

export const REFUSALS: Partial<Record<string, () => string>> = {
  ALREADY_MERCHANT: m.refusal_already_merchant,
  APP_NOT_FOUND: m.refusal_app_not_found,
  DATABASE_WRITE_UNAVAILABLE: m.refusal_unavailable,
  SESSION_NOT_FOUND: m.refusal_session_not_found,
  STORE_HANDLE_RESERVED: m.refusal_store_handle_reserved,
  STORE_HANDLE_TAKEN: m.refusal_store_handle_taken,
  VERSION_CONFLICT: m.refusal_version_conflict,
};
