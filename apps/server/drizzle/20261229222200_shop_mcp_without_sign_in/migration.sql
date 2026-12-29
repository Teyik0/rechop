-- /shop/mcp answers without sign-in: the shop:read and shop:write scopes, and the
-- OAuth resource of each store's /shop/mcp, no longer exist. A grant held only for
-- shopping goes; a merchant's agent registered with shop:read beside its mcp:*
-- scopes keeps its grant, without the shop ones.
DELETE FROM "oauth_access_token"
WHERE "scopes" && ARRAY['shop:read', 'shop:write']
  AND NOT "scopes" && ARRAY['mcp:read', 'mcp:write'];
--> statement-breakpoint
DELETE FROM "oauth_refresh_token"
WHERE "scopes" && ARRAY['shop:read', 'shop:write']
  AND NOT "scopes" && ARRAY['mcp:read', 'mcp:write'];
--> statement-breakpoint
DELETE FROM "oauth_consent"
WHERE "scopes" && ARRAY['shop:read', 'shop:write']
  AND NOT "scopes" && ARRAY['mcp:read', 'mcp:write'];
--> statement-breakpoint
UPDATE "oauth_access_token"
SET "scopes" = array_remove(array_remove("scopes", 'shop:read'), 'shop:write')
WHERE "scopes" && ARRAY['shop:read', 'shop:write'];
--> statement-breakpoint
UPDATE "oauth_refresh_token"
SET "scopes" = array_remove(array_remove("scopes", 'shop:read'), 'shop:write')
WHERE "scopes" && ARRAY['shop:read', 'shop:write'];
--> statement-breakpoint
UPDATE "oauth_consent"
SET "scopes" = array_remove(array_remove("scopes", 'shop:read'), 'shop:write')
WHERE "scopes" && ARRAY['shop:read', 'shop:write'];
--> statement-breakpoint
UPDATE "oauth_client"
SET "scopes" = array_remove(array_remove("scopes", 'shop:read'), 'shop:write')
WHERE "scopes" && ARRAY['shop:read', 'shop:write'];
--> statement-breakpoint
DELETE FROM "oauth_resource" WHERE "identifier" LIKE '%/shop/mcp';
--> statement-breakpoint
UPDATE "oauth_resource"
SET "allowed_scopes" = array_remove(array_remove("allowed_scopes", 'shop:read'), 'shop:write')
WHERE "allowed_scopes" && ARRAY['shop:read', 'shop:write'];
