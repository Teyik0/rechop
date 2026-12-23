DROP POLICY "tenant" ON "Comment";--> statement-breakpoint
DROP TABLE "Comment";--> statement-breakpoint
-- The merchants an account ordered from or filled a cart at, for its deletion and its export:
-- every other read of "Customer" stays inside one merchant.
CREATE FUNCTION customer_tenants(account text) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Customer" WHERE "userId" = account ORDER BY 1 $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION customer_tenants(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION customer_tenants(text) TO rechop_app;--> statement-breakpoint
-- A deleted account keeps its sheet and its paid orders. Its carts and the invitations it received
-- go, and so does the buyer of the orders never paid, those cancelled later included: no law asks
-- to keep them, only their number stays.
DROP TRIGGER "Customer_drop_carts" ON "Customer";--> statement-breakpoint
DROP FUNCTION "Customer_drop_carts"();--> statement-breakpoint
CREATE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
    ORDER BY "storeId" FOR UPDATE;
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Customer_forget" AFTER UPDATE OF "userId" ON "Customer"
  FOR EACH ROW WHEN (OLD."userId" IS NOT NULL AND NEW."userId" IS NULL)
  EXECUTE FUNCTION "Customer_forget"();--> statement-breakpoint
-- FOR KEY SHARE waits for the account being deleted, whose trigger does not see this order cancelled.
CREATE FUNCTION "Order_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE account text;
BEGIN
  SELECT "userId" INTO account FROM "Customer" WHERE "id" = NEW."customerId" FOR KEY SHARE;
  IF account IS NULL THEN
    NEW."buyerName" := '';
    NEW."buyerEmail" := '';
    NEW."shippingAddress" := NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "Order_forget" BEFORE UPDATE OF "status" ON "Order"
  FOR EACH ROW WHEN (NEW."status" = 'CANCELLED' AND NEW."paidAt" IS NULL)
  EXECUTE FUNCTION "Order_forget"();--> statement-breakpoint
CREATE FUNCTION user_forget() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "invitation" WHERE "email" = lower(OLD."email");
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "user_forget" AFTER DELETE ON "user"
  FOR EACH ROW EXECUTE FUNCTION user_forget();--> statement-breakpoint
-- The accounts deleted before this migration.
UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
  FROM "Customer"
  WHERE "Customer"."id" = "Order"."customerId" AND "Customer"."userId" IS NULL
    AND "Order"."status" = 'CANCELLED' AND "Order"."paidAt" IS NULL;
