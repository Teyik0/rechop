CREATE TABLE "invitation" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expiresAt" timestamp(3) with time zone NOT NULL,
	"createdAt" timestamp(3) with time zone NOT NULL,
	"inviterId" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"userId" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"createdAt" timestamp(3) with time zone NOT NULL,
	"lastActiveAt" timestamp(3) with time zone
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"metadata" text,
	"createdAt" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apikey" DROP CONSTRAINT "apikey_referenceId_user_id_fkey";--> statement-breakpoint
INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES (gen_random_uuid()::text, 'Spice World', 'spice-world', CURRENT_TIMESTAMP);--> statement-breakpoint
INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") SELECT gen_random_uuid()::text, "organization"."id", "user"."id", 'owner', CURRENT_TIMESTAMP FROM "user" CROSS JOIN "organization" WHERE "user"."role" = 'admin';--> statement-breakpoint
UPDATE "apikey" SET "metadata" = jsonb_build_object('createdBy', "referenceId")::text, "referenceId" = (SELECT "id" FROM "organization");--> statement-breakpoint
UPDATE "oauth_consent" SET "reference_id" = (SELECT "id" FROM "organization") WHERE "scopes" && ARRAY['mcp:read', 'mcp:write'];--> statement-breakpoint
UPDATE "oauth_refresh_token" SET "reference_id" = (SELECT "id" FROM "organization") WHERE "scopes" && ARRAY['mcp:read', 'mcp:write'];--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "activeOrganizationId" text;--> statement-breakpoint
UPDATE "session" SET "activeOrganizationId" = "member"."organizationId" FROM "member" WHERE "member"."userId" = "session"."userId";--> statement-breakpoint
CREATE INDEX "invitation_organizationId_idx" ON "invitation" ("organizationId");--> statement-breakpoint
CREATE INDEX "invitation_email_idx" ON "invitation" ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "member_organizationId_userId_key" ON "member" ("organizationId","userId");--> statement-breakpoint
CREATE INDEX "member_userId_idx" ON "member" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_key" ON "organization" ("slug");--> statement-breakpoint
ALTER TABLE "apikey" ADD CONSTRAINT "apikey_referenceId_organization_id_fkey" FOREIGN KEY ("referenceId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviterId_user_id_fkey" FOREIGN KEY ("inviterId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_activeOrganizationId_fkey" FOREIGN KEY ("activeOrganizationId") REFERENCES "organization"("id") ON DELETE SET NULL;