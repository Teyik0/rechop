CREATE TABLE "Customer" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"userId" text,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "Customer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant" ON "Customer" AS PERMISSIVE FOR ALL TO public USING ("Customer"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE UNIQUE INDEX "Customer_id_organizationId_key" ON "Customer" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Customer_organizationId_userId_key" ON "Customer" ("organizationId","userId");--> statement-breakpoint
CREATE INDEX "Customer_organizationId_createdAt_id_idx" ON "Customer" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE INDEX "Customer_userId_idx" ON "Customer" ("userId");--> statement-breakpoint
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
-- A cart without a line or a code holds nothing: it makes no customer.
DELETE FROM "Cart" WHERE "discountCodeId" IS NULL AND NOT EXISTS (
  SELECT 1 FROM "CartItem"
  WHERE "CartItem"."storeId" = "Cart"."storeId" AND "CartItem"."userId" = "Cart"."userId"
);--> statement-breakpoint
-- One sheet per merchant and account that ordered or filled a cart there, dated by the first of them.
INSERT INTO "Customer" ("id", "organizationId", "userId", "createdAt")
  SELECT uuidv7(), "organizationId", "userId", min("createdAt")
  FROM (
    SELECT "organizationId", "userId", "createdAt" FROM "Order"
    UNION ALL
    SELECT "organizationId", "userId", "createdAt" FROM "Cart"
  ) AS "bought"
  GROUP BY "organizationId", "userId";--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "customerId" uuid;--> statement-breakpoint
ALTER TABLE "Cart" ADD COLUMN "customerId" uuid;--> statement-breakpoint
ALTER TABLE "CartItem" ADD COLUMN "customerId" uuid;--> statement-breakpoint
UPDATE "Order" SET "customerId" = "Customer"."id" FROM "Customer"
  WHERE "Customer"."organizationId" = "Order"."organizationId"
    AND "Customer"."userId" = "Order"."userId";--> statement-breakpoint
UPDATE "Cart" SET "customerId" = "Customer"."id" FROM "Customer"
  WHERE "Customer"."organizationId" = "Cart"."organizationId"
    AND "Customer"."userId" = "Cart"."userId";--> statement-breakpoint
UPDATE "CartItem" SET "customerId" = "Cart"."customerId" FROM "Cart"
  WHERE "Cart"."storeId" = "CartItem"."storeId"
    AND "Cart"."userId" = "CartItem"."userId";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_cart_fkey";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_storeId_userId_variantId_configKey_key";--> statement-breakpoint
ALTER TABLE "Cart" DROP CONSTRAINT "Cart_storeId_userId_organizationId_key";--> statement-breakpoint
ALTER TABLE "Cart" DROP CONSTRAINT "Cart_pkey";--> statement-breakpoint
ALTER TABLE "Cart" DROP CONSTRAINT "Cart_userId_fkey";--> statement-breakpoint
ALTER TABLE "Order" DROP CONSTRAINT "Order_userId_fkey";--> statement-breakpoint
DROP INDEX "Cart_userId_idx";--> statement-breakpoint
DROP INDEX "Order_userId_idx";--> statement-breakpoint
DROP INDEX "Order_userId_discountCodeId_pending_key";--> statement-breakpoint
ALTER TABLE "CartItem" DROP COLUMN "userId", ALTER COLUMN "customerId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Cart" DROP COLUMN "userId", ALTER COLUMN "customerId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "userId", DROP COLUMN "metadata", ALTER COLUMN "customerId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_pkey" PRIMARY KEY("storeId","customerId");--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_storeId_customerId_organizationId_key" UNIQUE("storeId","customerId","organizationId");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_storeId_customerId_variantId_configKey_key" UNIQUE("storeId","customerId","variantId","c_configKey");--> statement-breakpoint
CREATE INDEX "Cart_customerId_idx" ON "Cart" ("customerId");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_customerId_discountCodeId_pending_key" ON "Order" ("customerId","discountCodeId") WHERE "status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "Order_customerId_createdAt_idx" ON "Order" ("customerId","createdAt");--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_customerId_fkey" FOREIGN KEY ("customerId","organizationId") REFERENCES "Customer"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId","organizationId") REFERENCES "Customer"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_cart_fkey" FOREIGN KEY ("storeId","customerId","organizationId") REFERENCES "Cart"("storeId","customerId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
-- Drizzle does not see this trigger function: it counted lines by "userId".
CREATE OR REPLACE FUNCTION "CartItem_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Cart"
    WHERE ("storeId", "customerId") IN (SELECT "storeId", "customerId" FROM added)
    ORDER BY "storeId", "customerId" FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "CartItem"
    WHERE ("storeId", "customerId") IN (SELECT "storeId", "customerId" FROM added)
    GROUP BY "storeId", "customerId"
    HAVING count(*) > 100
  ) THEN
    RAISE EXCEPTION 'A cart holds at most 100 lines'
      USING ERRCODE = 'check_violation', TABLE = 'CartItem', CONSTRAINT = 'CartItem_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
-- A deleted account keeps its sheet and its orders, but its carts go with it, as before.
CREATE FUNCTION "Customer_drop_carts"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Customer_drop_carts" AFTER UPDATE OF "userId" ON "Customer"
  FOR EACH ROW WHEN (OLD."userId" IS NOT NULL AND NEW."userId" IS NULL)
  EXECUTE FUNCTION "Customer_drop_carts"();
