CREATE TABLE "StoreOrderCounter" (
	"storeId" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "StoreOrderCounter_last_check" CHECK ("last" > 0)
);
--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_userId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_cartItemId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_slotId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_optionId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_collectionId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_variantId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_productId_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_membership_fkey";--> statement-breakpoint
ALTER TABLE "DiscountCode" DROP CONSTRAINT "DiscountCode_discountId_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_discountId_Discount_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_productId_Product_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_variantId_ProductVariant_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_categoryId_Category_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_collectionId_Collection_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_inventoryId_Inventory_id_fkey";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_orderId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_variantId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_productId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_orderItemId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "Order" DROP CONSTRAINT "Order_discountCodeId_fkey";--> statement-breakpoint
ALTER TABLE "OrderDiscount" DROP CONSTRAINT "OrderDiscount_orderId_fkey";--> statement-breakpoint
ALTER TABLE "OrderDiscount" DROP CONSTRAINT "OrderDiscount_discountId_fkey";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_variantId_fkey";--> statement-breakpoint
ALTER TABLE "Cart" DROP CONSTRAINT "Cart_discountCodeId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_id_slotId_picks_key";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_id_collectionId_key";--> statement-breakpoint
ALTER TABLE "BundleSlot" DROP CONSTRAINT "BundleSlot_id_bundleVariantId_key";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_userId_variantId_configKey_key";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_id_variantId_key";--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_id_automatic_key";--> statement-breakpoint
ALTER TABLE "Cart" DROP CONSTRAINT "Cart_pkey";--> statement-breakpoint
DROP INDEX "DiscountCode_code_key";--> statement-breakpoint
DROP INDEX "Discount_createdAt_id_idx";--> statement-breakpoint
DROP INDEX "Discount_automatic_idx";--> statement-breakpoint
DROP INDEX "Order_createdAt_idx";--> statement-breakpoint
DROP INDEX "Order_status_idx";--> statement-breakpoint
DROP INDEX "Order_number_key";--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "CartItem" ADD COLUMN "storeId" uuid;--> statement-breakpoint
ALTER TABLE "CartItem" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "Cart" ADD COLUMN "storeId" uuid;--> statement-breakpoint
ALTER TABLE "Cart" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "OrderDiscount" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "storeId" uuid;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "number" DROP IDENTITY;--> statement-breakpoint
UPDATE "DiscountCode" SET "organizationId" = "Discount"."organizationId" FROM "Discount" WHERE "Discount"."id" = "DiscountCode"."discountId";--> statement-breakpoint
UPDATE "DiscountTarget" SET "organizationId" = "Discount"."organizationId" FROM "Discount" WHERE "Discount"."id" = "DiscountTarget"."discountId";--> statement-breakpoint
UPDATE "OrderItem" SET "organizationId" = "Order"."organizationId" FROM "Order" WHERE "Order"."id" = "OrderItem"."orderId";--> statement-breakpoint
UPDATE "OrderItemInventory" SET "organizationId" = "OrderItem"."organizationId" FROM "OrderItem" WHERE "OrderItem"."id" = "OrderItemInventory"."orderItemId";--> statement-breakpoint
UPDATE "OrderDiscount" SET "organizationId" = "Order"."organizationId" FROM "Order" WHERE "Order"."id" = "OrderDiscount"."orderId";--> statement-breakpoint
UPDATE "Order" SET "storeId" = (
  SELECT "Store"."id" FROM "Store" WHERE "Store"."organizationId" = "Order"."organizationId"
  ORDER BY "Store"."createdAt", "Store"."id" LIMIT 1
);--> statement-breakpoint
UPDATE "Order" SET "number" = "numbered"."number"
FROM (
  SELECT "id", 1000 + row_number() OVER (PARTITION BY "storeId" ORDER BY "number", "id") AS "number" FROM "Order"
) AS "numbered"
WHERE "numbered"."id" = "Order"."id";--> statement-breakpoint
INSERT INTO "StoreOrderCounter" ("storeId", "organizationId", "last")
  SELECT "storeId", "organizationId", max("number") FROM "Order" GROUP BY "storeId", "organizationId";--> statement-breakpoint
UPDATE "CartItem" SET
  "organizationId" = "ProductVariant"."organizationId",
  "storeId" = (
    SELECT "Store"."id" FROM "Store" WHERE "Store"."organizationId" = "ProductVariant"."organizationId"
    ORDER BY "Store"."createdAt", "Store"."id" LIMIT 1
  )
FROM "ProductVariant" WHERE "ProductVariant"."id" = "CartItem"."variantId";--> statement-breakpoint
DELETE FROM "CartItemSelection" WHERE "cartItemId" IN (SELECT "id" FROM "CartItem" WHERE "storeId" IS NULL);--> statement-breakpoint
DELETE FROM "CartItem" WHERE "storeId" IS NULL;--> statement-breakpoint
UPDATE "CartItemSelection" SET "organizationId" = "CartItem"."organizationId" FROM "CartItem" WHERE "CartItem"."id" = "CartItemSelection"."cartItemId";--> statement-breakpoint
INSERT INTO "Cart" ("storeId", "userId", "organizationId", "discountCodeId", "createdAt", "updatedAt")
  SELECT DISTINCT "CartItem"."storeId", "CartItem"."userId", "CartItem"."organizationId",
    (SELECT "DiscountCode"."id" FROM "DiscountCode"
      WHERE "DiscountCode"."id" = "Cart"."discountCodeId" AND "DiscountCode"."organizationId" = "CartItem"."organizationId"),
    "Cart"."createdAt", "Cart"."updatedAt"
  FROM "CartItem" JOIN "Cart" ON "Cart"."userId" = "CartItem"."userId" AND "Cart"."storeId" IS NULL;--> statement-breakpoint
DELETE FROM "Cart" WHERE "storeId" IS NULL;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "CartItem" ALTER COLUMN "storeId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "CartItem" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Cart" ALTER COLUMN "storeId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Cart" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "DiscountCode" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItem" ALTER COLUMN "organizationId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "storeId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_pkey" PRIMARY KEY("storeId","userId");--> statement-breakpoint
CREATE INDEX "Discount_automatic_idx" ON "Discount" ("organizationId","id") WHERE "automatic" and "active";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_id_slotId_picks_organizationId_key" UNIQUE("id","slotId","picks","organizationId");--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_id_collectionId_organizationId_key" UNIQUE("id","collectionId","organizationId");--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_id_bundleVariantId_organizationId_key" UNIQUE("id","bundleVariantId","organizationId");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_storeId_userId_variantId_configKey_key" UNIQUE("storeId","userId","variantId","c_configKey");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_id_variantId_organizationId_key" UNIQUE("id","variantId","organizationId");--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_storeId_userId_organizationId_key" UNIQUE("storeId","userId","organizationId");--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_id_automatic_organizationId_key" UNIQUE("id","automatic","organizationId");--> statement-breakpoint
CREATE INDEX "Cart_userId_idx" ON "Cart" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "CollectionProduct_collectionId_productId_organizationId_key" ON "CollectionProduct" ("collectionId","productId","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "DiscountCode_organizationId_code_key" ON "DiscountCode" ("organizationId","code");--> statement-breakpoint
CREATE UNIQUE INDEX "DiscountCode_id_organizationId_key" ON "DiscountCode" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Discount_organizationId_createdAt_id_idx" ON "Discount" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE UNIQUE INDEX "OrderItem_id_organizationId_key" ON "OrderItem" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_id_organizationId_key" ON "Order" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Order_organizationId_createdAt_id_idx" ON "Order" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE INDEX "Order_organizationId_status_idx" ON "Order" ("organizationId","status");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_storeId_number_key" ON "Order" ("storeId","number");--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_number_check" CHECK ("number" > 0);--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_cart_fkey" FOREIGN KEY ("storeId","userId","organizationId") REFERENCES "Cart"("storeId","userId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_discountId_fkey" FOREIGN KEY ("discountId","organizationId") REFERENCES "Discount"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_variantId_fkey" FOREIGN KEY ("variantId","organizationId") REFERENCES "ProductVariant"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_categoryId_fkey" FOREIGN KEY ("categoryId","organizationId") REFERENCES "Category"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_collectionId_fkey" FOREIGN KEY ("collectionId","organizationId") REFERENCES "Collection"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_inventoryId_fkey" FOREIGN KEY ("inventoryId","organizationId") REFERENCES "Inventory"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreOrderCounter" ADD CONSTRAINT "StoreOrderCounter_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_variantId_fkey" FOREIGN KEY ("variantId","organizationId") REFERENCES "ProductVariant"("id","organizationId") ON DELETE SET NULL ("variantId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE SET NULL ("productId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_fkey" FOREIGN KEY ("orderItemId","organizationId") REFERENCES "OrderItem"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId","organizationId") REFERENCES "Inventory"("id","organizationId") ON DELETE SET NULL ("inventoryId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountCodeId_fkey" FOREIGN KEY ("discountCodeId","organizationId") REFERENCES "DiscountCode"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_variantId_fkey" FOREIGN KEY ("variantId","organizationId") REFERENCES "ProductVariant"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_discountCodeId_fkey" FOREIGN KEY ("discountCodeId","organizationId") REFERENCES "DiscountCode"("id","organizationId") ON DELETE SET NULL ("discountCodeId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_cartItemId_fkey" FOREIGN KEY ("cartItemId","bundleVariantId","organizationId") REFERENCES "CartItem"("id","variantId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_slotId_fkey" FOREIGN KEY ("slotId","bundleVariantId","organizationId") REFERENCES "BundleSlot"("id","bundleVariantId","organizationId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_optionId_fkey" FOREIGN KEY ("optionId","slotId","picks","organizationId") REFERENCES "BundleSlotOption"("id","slotId","picks","organizationId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_collectionId_fkey" FOREIGN KEY ("optionId","collectionId","organizationId") REFERENCES "BundleSlotOption"("id","collectionId","organizationId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_variantId_fkey" FOREIGN KEY ("variantId","productId","organizationId") REFERENCES "ProductVariant"("id","productId","organizationId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_productId_fkey" FOREIGN KEY ("productId","productKind","organizationId") REFERENCES "Product"("id","kind","organizationId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_membership_fkey" FOREIGN KEY ("collectionId","productId","organizationId") REFERENCES "CollectionProduct"("collectionId","productId","organizationId");--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_discountId_fkey" FOREIGN KEY ("discountId","discountAutomatic","organizationId") REFERENCES "Discount"("id","automatic","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ADD CONSTRAINT "OrderDiscount_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ADD CONSTRAINT "OrderDiscount_discountId_fkey" FOREIGN KEY ("discountId","organizationId") REFERENCES "Discount"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreOrderCounter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "OrderItem" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "DiscountCode" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Discount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CartItem" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Cart" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant" ON "CartItemSelection" AS PERMISSIVE FOR ALL TO public USING ("CartItemSelection"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CartItem" AS PERMISSIVE FOR ALL TO public USING ("CartItem"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Cart" AS PERMISSIVE FOR ALL TO public USING ("Cart"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "DiscountCode" AS PERMISSIVE FOR ALL TO public USING ("DiscountCode"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Discount" AS PERMISSIVE FOR ALL TO public USING ("Discount"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "DiscountTarget" AS PERMISSIVE FOR ALL TO public USING ("DiscountTarget"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "DiscountTranslation" AS PERMISSIVE FOR ALL TO public USING ("DiscountTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "OrderDiscount" AS PERMISSIVE FOR ALL TO public USING ("OrderDiscount"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "OrderItemInventory" AS PERMISSIVE FOR ALL TO public USING ("OrderItemInventory"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "OrderItem" AS PERMISSIVE FOR ALL TO public USING ("OrderItem"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Order" AS PERMISSIVE FOR ALL TO public USING ("Order"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreOrderCounter" AS PERMISSIVE FOR ALL TO public USING ("StoreOrderCounter"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "CartItem_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Cart"
    WHERE ("storeId", "userId") IN (SELECT "storeId", "userId" FROM added)
    ORDER BY "storeId", "userId" FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "CartItem"
    WHERE ("storeId", "userId") IN (SELECT "storeId", "userId" FROM added)
    GROUP BY "storeId", "userId"
    HAVING count(*) > 100
  ) THEN
    RAISE EXCEPTION 'A cart holds at most 100 lines'
      USING ERRCODE = 'check_violation', TABLE = 'CartItem', CONSTRAINT = 'CartItem_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE FUNCTION order_tenant(placed uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Order" WHERE "id" = placed $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION order_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION order_tenant(uuid) TO rechop_app;--> statement-breakpoint
CREATE FUNCTION payment_tenant(intent text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Order" WHERE "stripePaymentIntentId" = intent $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION payment_tenant(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION payment_tenant(text) TO rechop_app;--> statement-breakpoint
CREATE FUNCTION user_order_tenants(buyer text) RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT "organizationId" FROM "Order" WHERE "userId" = buyer $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION user_order_tenants(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION user_order_tenants(text) TO rechop_app;
