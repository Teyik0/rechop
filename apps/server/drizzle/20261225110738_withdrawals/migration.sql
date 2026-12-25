CREATE TABLE "Withdrawal" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"orderId" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"items" text,
	"locale" text NOT NULL,
	"receivedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"receiptEmailAt" timestamp(3) with time zone,
	"handledAt" timestamp(3) with time zone
);
--> statement-breakpoint
ALTER TABLE "Withdrawal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "Withdrawal_orderId_idx" ON "Withdrawal" ("orderId");--> statement-breakpoint
CREATE INDEX "Withdrawal_unhandled_idx" ON "Withdrawal" ("organizationId") WHERE "handledAt" is null;--> statement-breakpoint
CREATE INDEX "Withdrawal_receipt_unsent_idx" ON "Withdrawal" ("receivedAt") WHERE "receiptEmailAt" is null;--> statement-breakpoint
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "Withdrawal" AS PERMISSIVE FOR ALL TO public USING ("Withdrawal"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE OR REPLACE FUNCTION tenants_to_sweep(resend_within interval) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PENDING' AND "expiresAt" < now()
    UNION
    SELECT "organizationId" FROM "Order" WHERE "status" = 'PAID' AND "confirmedEmailAt" IS NULL AND "paidAt" > now() - resend_within
    UNION
    SELECT "organizationId" FROM "Fulfillment" WHERE "shippedEmailAt" IS NULL AND "shippedAt" > now() - resend_within
    UNION
    SELECT "organizationId" FROM "Withdrawal" WHERE "receiptEmailAt" IS NULL AND "receivedAt" > now() - resend_within
  $$;
