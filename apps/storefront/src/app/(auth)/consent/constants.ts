import { m } from "../../../paraglide/messages";

export const SCOPES: Record<string, () => string> = {
  email: m.auth_consent_scope_email,
  offline_access: m.auth_consent_scope_offline_access,
  openid: m.auth_consent_scope_openid,
  profile: m.auth_consent_scope_profile,
  "shop:read": m.auth_consent_scope_shop_read,
  "shop:write": m.auth_consent_scope_shop_write,
};

export const AGENT_PERKS = [
  m.auth_consent_perk_search,
  m.auth_consent_perk_revocable,
  m.auth_consent_perk_no_payment,
] as const;
