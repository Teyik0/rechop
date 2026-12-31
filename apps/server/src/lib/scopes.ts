export const IDENTITY_SCOPES = ["openid", "profile", "email", "offline_access"];
export const MCP_SCOPES = ["mcp:read", "mcp:write"];
export const SITE_SCOPES = [
  "catalog:read",
  "catalog:write",
  "gallery:write",
  "hours:write",
] as const;
