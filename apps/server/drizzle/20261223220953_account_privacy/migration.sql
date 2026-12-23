DROP POLICY "tenant" ON "Comment";--> statement-breakpoint
DROP TABLE "Comment";--> statement-breakpoint
-- The merchants an account ordered from or filled a cart at, for its deletion and its export:
-- every other read of "Customer" stays inside one merchant.
CREATE FUNCTION customer_tenants(account text) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Customer" WHERE "userId" = account ORDER BY 1 $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION customer_tenants(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION customer_tenants(text) TO rechop_app;--> statement-breakpoint
-- A deleted account keeps its sheet and its paid orders. Its carts go, and so does the buyer
-- of the orders never paid: no law asks to keep them, only their number stays.
DROP TRIGGER "Customer_drop_carts" ON "Customer";--> statement-breakpoint
DROP FUNCTION "Customer_drop_carts"();--> statement-breakpoint
CREATE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "Cart" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Customer_forget" AFTER UPDATE OF "userId" ON "Customer"
  FOR EACH ROW WHEN (OLD."userId" IS NOT NULL AND NEW."userId" IS NULL)
  EXECUTE FUNCTION "Customer_forget"();
