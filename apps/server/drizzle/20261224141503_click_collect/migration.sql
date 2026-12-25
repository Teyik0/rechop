CREATE TYPE "DeliveryMethod" AS ENUM('HOME', 'PICKUP');--> statement-breakpoint
ALTER TABLE "Fulfillment" RENAME COLUMN "shippedEmailAt" TO "emailedAt";--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "pickup" jsonb;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "delivery" "DeliveryMethod" DEFAULT 'HOME'::"DeliveryMethod" NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "pickup" jsonb;--> statement-breakpoint
DROP INDEX "Fulfillment_shipping_unsent_idx";--> statement-breakpoint
CREATE INDEX "Fulfillment_shipping_unsent_idx" ON "Fulfillment" ("shippedAt") WHERE "shippedAt" is not null and "emailedAt" is null;--> statement-breakpoint
CREATE INDEX "Fulfillment_ready_unsent_idx" ON "Fulfillment" ("preparedAt") WHERE "status" = 'PREPARED' and "emailedAt" is null;--> statement-breakpoint
ALTER TABLE "Location" ADD CONSTRAINT "Location_pickup_check" CHECK ("pickup" is null or ("address" is not null and "hours" is not null));--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_delivery_check" CHECK (("delivery" = 'PICKUP') = ("pickup" is not null) and ("delivery" = 'HOME' or "shippingAddress" is null));--> statement-breakpoint
-- An order to collect also has an email to send again: the one of its parcel once ready.
CREATE OR REPLACE FUNCTION tenants_to_sweep(resend_within interval) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PENDING' AND "expiresAt" < now()
    UNION
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PAID' AND "confirmedEmailAt" IS NULL AND "paidAt" > now() - resend_within
    UNION
    SELECT "organizationId" FROM "Fulfillment" WHERE "emailedAt" IS NULL AND "shippedAt" > now() - resend_within
    UNION
    SELECT parcel."organizationId" FROM "Fulfillment" parcel JOIN "Order" sale ON sale."id" = parcel."orderId"
    WHERE parcel."status" = 'PREPARED' AND parcel."emailedAt" IS NULL AND parcel."preparedAt" > now() - resend_within
      AND sale."delivery" = 'PICKUP' AND sale."status" = 'PAID'
  $$;
