-- The shoppers leave the accounts of the dashboard: a customer's account is the sheet of their email
-- at one merchant. The release before it cannot read this schema: its deploy is a few minutes of
-- downtime. Nothing is half done: a refusal below rolls it all back.
LOCK TABLE "user", "Customer" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DO $$
DECLARE
  old record;
  kept uuid;
  moved int := 0;
  joined int := 0;
  emptied int;
  dropped int;
  gone int;
BEGIN
  -- 1. The sheet of a verified account takes its name and its email, proven. When the merchant
  -- already holds a sheet of that email, the orders join it and the cart of the old sheet goes.
  FOR old IN
    SELECT c."id", c."organizationId", c."createdAt", lower(u."email") AS "email", nullif(btrim(u."name"), '') AS "name"
    FROM "Customer" c JOIN "user" u ON u."id" = c."userId"
    WHERE u."emailVerified"
    ORDER BY c."organizationId", c."createdAt", c."id"
  LOOP
    SELECT "id" INTO kept FROM "Customer"
      WHERE "organizationId" = old."organizationId" AND "email" = old."email";
    IF kept IS NULL THEN
      UPDATE "Customer"
        SET "email" = old."email", "name" = old."name", "emailVerifiedAt" = CURRENT_TIMESTAMP, "userId" = NULL
        WHERE "id" = old."id";
      moved := moved + 1;
    ELSE
      IF EXISTS (
        SELECT 1 FROM "Order" mine JOIN "Order" theirs
          ON theirs."customerId" = kept AND theirs."status" = 'PENDING'
            AND (theirs."storeId" = mine."storeId" OR theirs."discountCodeId" = mine."discountCodeId")
        WHERE mine."customerId" = old."id" AND mine."status" = 'PENDING'
      ) THEN
        RAISE EXCEPTION 'Sheets % and % of merchant % are one email and both hold an order awaiting payment. Nothing was changed: start the previous version again, and run this migration once these orders are paid or expired (35 minutes after they were placed, settled when the API starts).',
          old."id", kept, old."organizationId";
      END IF;
      UPDATE "Order" SET "customerId" = kept
        WHERE "customerId" = old."id" AND "organizationId" = old."organizationId";
      DELETE FROM "Customer" WHERE "id" = old."id";
      UPDATE "Customer"
        SET "name" = coalesce("name", old."name"), "emailVerifiedAt" = coalesce("emailVerifiedAt", CURRENT_TIMESTAMP),
          "createdAt" = least("createdAt", old."createdAt")
        WHERE "id" = kept;
      joined := joined + 1;
    END IF;
  END LOOP;
  -- 2. An account never verified never signed in: its sheet is empty and goes. Should one hold an
  -- order all the same, it stays as the sheet of a deleted account does, so no order is lost.
  DELETE FROM "Customer" c USING "user" u
    WHERE u."id" = c."userId" AND NOT u."emailVerified"
      AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."customerId" = c."id");
  GET DIAGNOSTICS dropped = ROW_COUNT;
  UPDATE "Customer" SET "userId" = NULL WHERE "userId" IS NOT NULL;
  GET DIAGNOSTICS emptied = ROW_COUNT;
  -- 3. What is left of a shopper's shared account goes: in no team, not of Rechop, not signed up
  -- from the dashboard, with no invitation waiting. No password is copied to a sheet.
  DELETE FROM "user" u
    WHERE NOT u."fromDashboard"
      AND NOT ('admin' = ANY (string_to_array(coalesce(u."role", ''), ',')))
      AND NOT EXISTS (SELECT 1 FROM "member" m WHERE m."userId" = u."id")
      AND NOT EXISTS (
        SELECT 1 FROM "invitation" i WHERE i."email" = lower(u."email") AND i."status" = 'pending'
      );
  GET DIAGNOSTICS gone = ROW_COUNT;
  RAISE NOTICE 'storefront accounts: % sheets became accounts, % joined the sheet of their email, % empty sheets deleted, % kept without account, % shared accounts deleted',
    moved, joined, dropped, emptied, gone;
END $$;--> statement-breakpoint
DROP TRIGGER "Customer_forget" ON "Customer";--> statement-breakpoint
ALTER TABLE "Customer" DROP CONSTRAINT "Customer_userId_fkey";--> statement-breakpoint
ALTER TABLE "Customer" DROP CONSTRAINT "Customer_guest_check";--> statement-breakpoint
DROP INDEX "Customer_organizationId_userId_key";--> statement-breakpoint
DROP INDEX "Customer_userId_idx";--> statement-breakpoint
ALTER TABLE "Customer" DROP COLUMN "userId";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "fromDashboard";--> statement-breakpoint
-- A sheet is forgotten when it loses its email: what signed it in goes with its carts, and so does
-- the buyer of its orders never paid.
CREATE TRIGGER "Customer_forget" AFTER UPDATE OF "email" ON "Customer"
  FOR EACH ROW WHEN (OLD."email" IS NOT NULL AND NEW."email" IS NULL)
  EXECUTE FUNCTION "Customer_forget"();--> statement-breakpoint
-- FOR KEY SHARE waits for the sheet being forgotten, whose trigger does not see this order cancelled.
CREATE OR REPLACE FUNCTION "Order_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE known boolean;
BEGIN
  SELECT "email" IS NOT NULL INTO known
    FROM "Customer" WHERE "id" = NEW."customerId" FOR KEY SHARE;
  IF known IS NOT TRUE THEN
    NEW."buyerName" := '';
    NEW."buyerEmail" := '';
    NEW."shippingAddress" := NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP FUNCTION customer_tenants(text);
