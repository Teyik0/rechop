CREATE TABLE "Withdrawal" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"storeId" uuid NOT NULL,
	"orderId" uuid,
	"orderNumber" integer NOT NULL,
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
CREATE INDEX "Withdrawal_storeId_idx" ON "Withdrawal" ("storeId");--> statement-breakpoint
CREATE INDEX "Withdrawal_email_idx" ON "Withdrawal" ("email");--> statement-breakpoint
CREATE INDEX "Withdrawal_organizationId_receivedAt_idx" ON "Withdrawal" ("organizationId","receivedAt");--> statement-breakpoint
CREATE INDEX "Withdrawal_receipt_unsent_idx" ON "Withdrawal" ("receivedAt") WHERE "receiptEmailAt" is null;--> statement-breakpoint
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "Withdrawal" AS PERMISSIVE FOR ALL TO public USING ("Withdrawal"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- A withdrawal sent without an account is found by its email, once the account proved that address.
CREATE OR REPLACE FUNCTION customer_tenants(account text) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT "organizationId" FROM "Customer" WHERE "userId" = account
    UNION
    SELECT "Withdrawal"."organizationId" FROM "Withdrawal"
      JOIN "user" ON "user"."email" = "Withdrawal"."email"
      WHERE "user"."id" = account AND "user"."emailVerified"
    ORDER BY 1
  $$;--> statement-breakpoint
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
