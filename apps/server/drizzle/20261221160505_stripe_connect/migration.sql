-- The orders so far were paid on the platform's own Stripe account, in test mode: none is real (plan Q7).
-- Their stock must have gone back first: deleting an order that still holds some would leave the levels and listings wrong.
-- The old API still serves while this runs: hold off its stock moves and orders until it commits, so no checkout reserves after the check.
LOCK TABLE "Order", "DiscountCode", "InventoryLevel" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryLevel" WHERE "reserved" <> 0) THEN
    RAISE EXCEPTION 'Cancel or refund the open orders before this migration: stock is still reserved';
  END IF;
END $$;--> statement-breakpoint
DELETE FROM "Order";--> statement-breakpoint
UPDATE "DiscountCode" SET "used" = 0 WHERE "used" <> 0;--> statement-breakpoint
DELETE FROM "StoreOrderCounter";--> statement-breakpoint
DROP FUNCTION order_tenant(uuid);--> statement-breakpoint
DROP FUNCTION payment_tenant(text);--> statement-breakpoint
CREATE TYPE "PaymentAccountStatus" AS ENUM('ACTION_REQUIRED', 'PENDING', 'ACTIVE', 'REJECTED', 'DISCONNECTED');--> statement-breakpoint
CREATE TABLE "PaymentAccount" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"stripeAccountId" text NOT NULL,
	"status" "PaymentAccountStatus" DEFAULT 'ACTION_REQUIRED'::"PaymentAccountStatus" NOT NULL,
	"dueBy" timestamp(3) with time zone,
	"reads" integer DEFAULT 0 NOT NULL,
	"syncedRead" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "PaymentAccount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "user_stripeCustomerId_key";--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "paymentAccountId" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "applicationFeeAmount" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "stripeCustomerId";--> statement-breakpoint
CREATE INDEX "Order_paymentAccountId_status_idx" ON "Order" ("paymentAccountId","status");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_storeId_customerId_pending_key" ON "Order" ("storeId","customerId") WHERE "status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "PaymentAccount_organizationId_key" ON "PaymentAccount" ("organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "PaymentAccount_stripeAccountId_key" ON "PaymentAccount" ("stripeAccountId");--> statement-breakpoint
CREATE UNIQUE INDEX "PaymentAccount_id_organizationId_key" ON "PaymentAccount" ("id","organizationId");--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId","organizationId") REFERENCES "PaymentAccount"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_applicationFee_check" CHECK ("applicationFeeAmount" between 0 and "totalAmount");--> statement-breakpoint
CREATE POLICY "tenant" ON "PaymentAccount" AS PERMISSIVE FOR ALL TO public USING ("PaymentAccount"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE FUNCTION payment_account_tenant(account text) RETURNS TABLE ("organizationId" text, "id" uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId", "id" FROM "PaymentAccount" WHERE "stripeAccountId" = account $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION payment_account_tenant(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION payment_account_tenant(text) TO rechop_app;
