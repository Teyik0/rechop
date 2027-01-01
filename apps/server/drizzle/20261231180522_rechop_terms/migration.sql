CREATE TABLE "TermsAcceptance" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"userId" text,
	"version" integer NOT NULL,
	"acceptedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "TermsAcceptance_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
ALTER TABLE "TermsAcceptance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "TermsAcceptance_organizationId_version_key" ON "TermsAcceptance" ("organizationId","version");--> statement-breakpoint
ALTER TABLE "TermsAcceptance" ADD CONSTRAINT "TermsAcceptance_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "TermsAcceptance" ADD CONSTRAINT "TermsAcceptance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
CREATE POLICY "tenant" ON "TermsAcceptance" AS PERMISSIVE FOR ALL TO public USING ("TermsAcceptance"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
REVOKE UPDATE, DELETE ON "TermsAcceptance" FROM rechop_app;
