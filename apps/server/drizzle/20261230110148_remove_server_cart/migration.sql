-- The server cart is gone: a cart lives in the browser of the customer (@rechop/sdk), and an
-- account orders the items it sends. Its lines and their choices go, with the keys that only
-- their foreign keys used.
DROP POLICY "tenant" ON "CartItemSelection";--> statement-breakpoint
DROP POLICY "tenant" ON "CartItem";--> statement-breakpoint
DROP POLICY "tenant" ON "Cart";--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_cart_fkey";--> statement-breakpoint
ALTER TABLE "CartItemSelection" DROP CONSTRAINT "CartItemSelection_cartItemId_fkey";--> statement-breakpoint
DROP TABLE "CartItem";--> statement-breakpoint
DROP TABLE "Cart";--> statement-breakpoint
DROP TABLE "CartItemSelection";--> statement-breakpoint
DROP FUNCTION "CartItem_limit"();--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_id_slotId_picks_organizationId_key";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_id_collectionId_organizationId_key";--> statement-breakpoint
ALTER TABLE "BundleSlot" DROP CONSTRAINT "BundleSlot_id_bundleVariantId_organizationId_key";--> statement-breakpoint
DROP INDEX "CollectionProduct_collectionId_productId_organizationId_key";--> statement-breakpoint
-- configKey matched a paid line to the cart line it emptied: nothing reads it any more.
ALTER TABLE "OrderItem" DROP COLUMN "configKey";--> statement-breakpoint
-- A sheet forgotten loses what signed it in, and the buyer of its orders never paid.
CREATE OR REPLACE FUNCTION "Customer_forget"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM "CustomerLogin" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerIdentity" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerSession" WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId";
  DELETE FROM "CustomerCode" WHERE "email" = OLD."email" AND "organizationId" = NEW."organizationId";
  UPDATE "Order" SET "buyerName" = '', "buyerEmail" = '', "shippingAddress" = NULL
    WHERE "customerId" = NEW."id" AND "organizationId" = NEW."organizationId"
      AND "status" = 'CANCELLED' AND "paidAt" IS NULL;
  RETURN NULL;
END $$;