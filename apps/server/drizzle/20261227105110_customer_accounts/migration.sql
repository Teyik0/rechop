CREATE TYPE "CustomerCodePurpose" AS ENUM('signIn', 'password', 'deletion');--> statement-breakpoint
CREATE TYPE "CustomerSessionVia" AS ENUM('password', 'code', 'google');--> statement-breakpoint
CREATE TABLE "CustomerCode" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"purpose" "CustomerCodePurpose" NOT NULL,
	"email" text NOT NULL,
	"locale" text NOT NULL,
	"codeHash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"expiresAt" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "CustomerCode" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "CustomerLogin" (
	"customerId" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"passwordHash" text NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "CustomerLogin" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "CustomerSession" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"customerId" uuid NOT NULL,
	"storeId" uuid NOT NULL,
	"origin" text NOT NULL,
	"tokenHash" text NOT NULL,
	"via" "CustomerSessionVia" NOT NULL,
	"userAgent" text,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"lastSeenAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"expiresAt" timestamp(3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "CustomerSession" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Customer" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "Customer" ADD COLUMN "emailVerifiedAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "StoreSite" ADD COLUMN "checkedAt" timestamp(3) with time zone;--> statement-breakpoint
UPDATE "StoreSite" SET "checkedAt" = "verifiedAt" WHERE "verifiedAt" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "CustomerCode_organizationId_email_idx" ON "CustomerCode" ("organizationId","email");--> statement-breakpoint
CREATE INDEX "CustomerCode_organizationId_expiresAt_idx" ON "CustomerCode" ("organizationId","expiresAt");--> statement-breakpoint
CREATE UNIQUE INDEX "CustomerSession_tokenHash_key" ON "CustomerSession" ("tokenHash");--> statement-breakpoint
CREATE INDEX "CustomerSession_organizationId_customerId_idx" ON "CustomerSession" ("organizationId","customerId");--> statement-breakpoint
CREATE INDEX "CustomerSession_storeId_idx" ON "CustomerSession" ("storeId");--> statement-breakpoint
ALTER TABLE "CustomerCode" ADD CONSTRAINT "CustomerCode_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "CustomerLogin" ADD CONSTRAINT "CustomerLogin_customerId_fkey" FOREIGN KEY ("customerId","organizationId") REFERENCES "Customer"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "CustomerSession" ADD CONSTRAINT "CustomerSession_customerId_fkey" FOREIGN KEY ("customerId","organizationId") REFERENCES "Customer"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "CustomerSession" ADD CONSTRAINT "CustomerSession_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_account_check" CHECK ("email" is not null or ("name" is null and "emailVerifiedAt" is null));--> statement-breakpoint
ALTER TABLE "StoreSite" ADD CONSTRAINT "StoreSite_checked_check" CHECK (("verifiedAt" is null) = ("checkedAt" is null));--> statement-breakpoint
CREATE POLICY "tenant" ON "CustomerCode" AS PERMISSIVE FOR ALL TO public USING ("CustomerCode"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CustomerLogin" AS PERMISSIVE FOR ALL TO public USING ("CustomerLogin"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CustomerSession" AS PERMISSIVE FOR ALL TO public USING ("CustomerSession"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- A shopper's account now lives on its sheet, one merchant at a time: nothing links the sheets of
-- one email across merchants any more, and an account of the dashboard no longer takes the sheets
-- that carry its email.
DROP TRIGGER "user_adopt" ON "user";--> statement-breakpoint
DROP FUNCTION user_adopt();--> statement-breakpoint
DROP FUNCTION lock_email(text);--> statement-breakpoint
-- A sheet is forgotten when it loses its last identity, the shared account or its own email: what
-- signed it in goes with its carts, and so does the buyer of its orders never paid.
CREATE OR REPLACE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "CustomerLogin" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerSession" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerCode" WHERE "email" = OLD."email" AND "organizationId" = NEW."organizationId";
  PERFORM 1 FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
    ORDER BY "storeId" FOR UPDATE;
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER "Customer_forget" ON "Customer";--> statement-breakpoint
CREATE TRIGGER "Customer_forget" AFTER UPDATE OF "userId", "email" ON "Customer"
  FOR EACH ROW WHEN ((OLD."userId" IS NOT NULL OR OLD."email" IS NOT NULL) AND NEW."userId" IS NULL AND NEW."email" IS NULL)
  EXECUTE FUNCTION "Customer_forget"();--> statement-breakpoint
-- FOR KEY SHARE waits for the sheet being forgotten, whose trigger does not see this order cancelled.
CREATE OR REPLACE FUNCTION "Order_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE known boolean;
BEGIN
  SELECT "userId" IS NOT NULL OR "email" IS NOT NULL INTO known
    FROM "Customer" WHERE "id" = NEW."customerId" FOR KEY SHARE;
  IF known IS NOT TRUE THEN
    NEW."buyerName" := '';
    NEW."buyerEmail" := '';
    NEW."shippingAddress" := NULL;
  END IF;
  RETURN NEW;
END $$;
