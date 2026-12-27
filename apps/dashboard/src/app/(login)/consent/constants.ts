import { m } from "../../../paraglide/messages";

export const scopeLabels: Partial<Record<string, () => string>> = {
  email: m.auth_scope_email,
  "mcp:read": m.auth_scope_mcp_read,
  "mcp:write": m.auth_scope_mcp_write,
  "shop:read": m.auth_scope_shop_read,
  "shop:write": m.auth_scope_shop_write,
  offline_access: m.auth_scope_offline_access,
  openid: m.auth_scope_openid,
  profile: m.auth_scope_profile,
};
