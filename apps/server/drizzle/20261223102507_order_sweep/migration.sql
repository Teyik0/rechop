ALTER TABLE "Fulfillment" ADD COLUMN "shippedEmailAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "confirmedEmailAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "contactEmail" text;--> statement-breakpoint
-- What was paid or shipped so far counts as emailed: the sweep sends nothing for the past. An unpaid order stays unmarked, its confirmation is still to come.
UPDATE "Order" SET "confirmedEmailAt" = "paidAt" WHERE "paidAt" IS NOT NULL;--> statement-breakpoint
UPDATE "Fulfillment" SET "shippedEmailAt" = "shippedAt" WHERE "shippedAt" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "Fulfillment_shipping_unsent_idx" ON "Fulfillment" ("shippedAt") WHERE "shippedAt" is not null and "shippedEmailAt" is null;--> statement-breakpoint
CREATE INDEX "Order_confirmation_unsent_idx" ON "Order" ("paidAt") WHERE "status" = 'PAID' and "confirmedEmailAt" is null;--> statement-breakpoint
-- The merchants the sweep has work for, across all of them: an order to settle on Stripe, or an email to send again.
CREATE FUNCTION tenants_to_sweep(resend_within interval) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PENDING' AND "expiresAt" < now()
    UNION
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PAID' AND "confirmedEmailAt" IS NULL AND "paidAt" > now() - resend_within
    UNION
    SELECT "organizationId" FROM "Fulfillment" WHERE "shippedEmailAt" IS NULL AND "shippedAt" > now() - resend_within
  $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION tenants_to_sweep(interval) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tenants_to_sweep(interval) TO rechop_app;
