CREATE TABLE "WithdrawalItem" (
	"withdrawalId" uuid,
	"orderItemId" uuid,
	"orderId" uuid NOT NULL,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "WithdrawalItem_pkey" PRIMARY KEY("withdrawalId","orderItemId"),
	CONSTRAINT "WithdrawalItem_quantity_check" CHECK ("quantity" >= 1)
);
--> statement-breakpoint
ALTER TABLE "WithdrawalItem" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "Withdrawal" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"orderId" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"locale" text NOT NULL,
	"receivedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"receiptEmailAt" timestamp(3) with time zone,
	"handledAt" timestamp(3) with time zone
);
--> statement-breakpoint
ALTER TABLE "Withdrawal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "WithdrawalItem_orderItemId_idx" ON "WithdrawalItem" ("orderItemId");--> statement-breakpoint
CREATE INDEX "WithdrawalItem_orderId_idx" ON "WithdrawalItem" ("orderId");--> statement-breakpoint
CREATE UNIQUE INDEX "Withdrawal_id_orderId_key" ON "Withdrawal" ("id","orderId");--> statement-breakpoint
CREATE INDEX "Withdrawal_orderId_idx" ON "Withdrawal" ("orderId");--> statement-breakpoint
CREATE INDEX "Withdrawal_email_receivedAt_idx" ON "Withdrawal" ("email","receivedAt");--> statement-breakpoint
CREATE INDEX "Withdrawal_unhandled_idx" ON "Withdrawal" ("organizationId") WHERE "handledAt" is null;--> statement-breakpoint
CREATE INDEX "Withdrawal_receipt_unsent_idx" ON "Withdrawal" ("receivedAt") WHERE "receiptEmailAt" is null;--> statement-breakpoint
ALTER TABLE "WithdrawalItem" ADD CONSTRAINT "WithdrawalItem_withdrawalId_fkey" FOREIGN KEY ("withdrawalId","orderId") REFERENCES "Withdrawal"("id","orderId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "WithdrawalItem" ADD CONSTRAINT "WithdrawalItem_orderItemId_fkey" FOREIGN KEY ("orderItemId","orderId") REFERENCES "OrderItem"("id","orderId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "WithdrawalItem" ADD CONSTRAINT "WithdrawalItem_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "WithdrawalItem" AS PERMISSIVE FOR ALL TO public USING ("WithdrawalItem"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Withdrawal" AS PERMISSIVE FOR ALL TO public USING ("Withdrawal"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- A withdrawal also has an email to send again: its receipt.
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
    SELECT "organizationId" FROM "Withdrawal" WHERE "receiptEmailAt" IS NULL AND "receivedAt" > now() - resend_within
  $$;
