UPDATE "organization"
SET "slug" = "slug" || '-' || left("id", 8)
WHERE "slug" IN ('account', 'api', 'consent', 'en', 'forgot-password', 'fr', 'invitation', 'mcp', 'oauth', 'platform', 'public', 'reset-password', 'select-organization', 'signin', 'signup', 'two-factor', 'welcome');
--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_slug_check" CHECK ("slug" not in ('account', 'api', 'consent', 'en', 'forgot-password', 'fr', 'invitation', 'mcp', 'oauth', 'platform', 'public', 'reset-password', 'select-organization', 'signin', 'signup', 'two-factor', 'welcome'));
