CREATE TYPE "CustomerIdentityProvider" AS ENUM('google');--> statement-breakpoint
CREATE TABLE "CustomerIdentity" (
	"customerId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"provider" "CustomerIdentityProvider",
	"subject" text NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "CustomerIdentity_pkey" PRIMARY KEY("customerId","provider")
);
--> statement-breakpoint
ALTER TABLE "CustomerIdentity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CustomerCode" ADD COLUMN "googleSubject" text;--> statement-breakpoint
CREATE UNIQUE INDEX "CustomerIdentity_organizationId_provider_subject_key" ON "CustomerIdentity" ("organizationId","provider","subject");--> statement-breakpoint
ALTER TABLE "CustomerIdentity" ADD CONSTRAINT "CustomerIdentity_customerId_fkey" FOREIGN KEY ("customerId","organizationId") REFERENCES "Customer"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "CustomerIdentity" AS PERMISSIVE FOR ALL TO public USING ("CustomerIdentity"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- A sheet forgotten loses the Google account that opened it too: the next sign-in with it starts
-- an empty sheet.
CREATE OR REPLACE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "CustomerLogin" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerIdentity" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerSession" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerCode" WHERE "email" = OLD."email" AND "organizationId" = NEW."organizationId";
  PERFORM 1 FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
    ORDER BY "storeId" FOR UPDATE;
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;
