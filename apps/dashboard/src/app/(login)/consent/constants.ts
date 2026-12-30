import { m } from "../../../paraglide/messages";

export const scopeLabels: Partial<Record<string, () => string>> = {
  "catalog:read": m.auth_scope_catalog_read,
  "catalog:write": m.auth_scope_catalog_write,
  email: m.auth_scope_email,
  "gallery:write": m.auth_scope_gallery_write,
  "hours:write": m.auth_scope_hours_write,
  "mcp:read": m.auth_scope_mcp_read,
  "mcp:write": m.auth_scope_mcp_write,
  offline_access: m.auth_scope_offline_access,
  openid: m.auth_scope_openid,
  profile: m.auth_scope_profile,
};

export const WRITE_SCOPES = new Set([
  "catalog:write",
  "gallery:write",
  "hours:write",
  "mcp:write",
]);
