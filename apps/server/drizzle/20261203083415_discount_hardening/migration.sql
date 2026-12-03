ALTER TABLE "DiscountAttempt" DROP CONSTRAINT "DiscountAttempt_userId_user_id_fkey";--> statement-breakpoint
ALTER TABLE "DiscountAttempt" RENAME COLUMN "userId" TO "key";--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "stripeCouponId" text;--> statement-breakpoint
CREATE INDEX "DiscountCode_discountId_id_idx" ON "DiscountCode" ("discountId","id");--> statement-breakpoint
CREATE INDEX "DiscountCode_code_trgm_idx" ON "DiscountCode" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "Discount_name_trgm_idx" ON "Discount" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "DiscountTarget_productId_idx" ON "DiscountTarget" ("productId") WHERE "productId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_variantId_idx" ON "DiscountTarget" ("variantId") WHERE "variantId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_categoryId_idx" ON "DiscountTarget" ("categoryId") WHERE "categoryId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_collectionId_idx" ON "DiscountTarget" ("collectionId") WHERE "collectionId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_inventoryId_idx" ON "DiscountTarget" ("inventoryId") WHERE "inventoryId" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "Order_userId_discountCodeId_pending_key" ON "Order" ("userId","discountCodeId") WHERE "status" = 'PENDING';