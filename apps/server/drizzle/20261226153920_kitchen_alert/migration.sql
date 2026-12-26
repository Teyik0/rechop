ALTER TABLE "Fulfillment" ADD COLUMN "alertedAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "alertEmail" text;--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "alertsFrom" timestamp(3) with time zone;--> statement-breakpoint
CREATE INDEX "Fulfillment_unalerted_idx" ON "Fulfillment" ("organizationId","locationId") WHERE "status" = 'PENDING' and "alertedAt" is null;--> statement-breakpoint
ALTER TABLE "Location" ADD CONSTRAINT "Location_alert_check" CHECK ("alertEmail" is null or "alertsFrom" is not null);--> statement-breakpoint
-- A location also has emails to send again: the new orders it has to prepare.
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
    UNION
    SELECT parcel."organizationId" FROM "Location" place
    JOIN "Fulfillment" parcel ON parcel."organizationId" = place."organizationId" AND parcel."locationId" = place."id"
    JOIN "Order" sale ON sale."id" = parcel."orderId"
    WHERE place."alertEmail" IS NOT NULL AND parcel."status" = 'PENDING' AND parcel."alertedAt" IS NULL AND sale."status" = 'PAID'
      AND greatest(sale."paidAt", parcel."createdAt") >= place."alertsFrom"
      AND greatest(sale."paidAt", parcel."createdAt") > now() - resend_within
    UNION
    SELECT "organizationId" FROM "Withdrawal" WHERE "receiptEmailAt" IS NULL AND "receivedAt" > now() - resend_within
  $$;
