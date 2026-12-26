ALTER TYPE "DeliveryMethod" ADD VALUE 'RELAY';--> statement-breakpoint
CREATE TABLE "CarrierAccount" (
	"organizationId" text PRIMARY KEY DEFAULT nullif(current_setting('app.organization_id', true), ''),
	"accessKey" text NOT NULL,
	"secretKey" text NOT NULL,
	"refusedAt" timestamp(3) with time zone,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "CarrierAccount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "relay" jsonb;--> statement-breakpoint
ALTER TABLE "ShippingRate" ADD COLUMN "relayAmount" integer;--> statement-breakpoint
ALTER TABLE "CarrierAccount" ADD CONSTRAINT "CarrierAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_relay_check" CHECK (("delivery" in ('HOME', 'PICKUP')) = ("relay" is null));--> statement-breakpoint
ALTER TABLE "ShippingRate" ADD CONSTRAINT "ShippingRate_relayAmount_check" CHECK ("relayAmount" between 0 and 99999999);--> statement-breakpoint
CREATE POLICY "tenant" ON "CarrierAccount" AS PERMISSIVE FOR ALL TO public USING ("CarrierAccount"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- An order never paid also forgets who was to collect it at a relay point: the point itself names nobody.
CREATE OR REPLACE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
    ORDER BY "storeId" FOR UPDATE;
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL,
      "relay" = jsonb_set("relay", '{recipient}', 'null')
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "Order_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE account text;
BEGIN
  SELECT "userId" INTO account FROM "Customer" WHERE "id" = NEW."customerId" FOR KEY SHARE;
  IF account IS NULL THEN
    NEW."buyerName" := '';
    NEW."buyerEmail" := '';
    NEW."shippingAddress" := NULL;
    NEW."relay" := jsonb_set(NEW."relay", '{recipient}', 'null');
  END IF;
  RETURN NEW;
END $$;
