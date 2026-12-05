CREATE TYPE "DiscountKind" AS ENUM('PERCENT', 'AMOUNT', 'FREE_SHIPPING');--> statement-breakpoint
CREATE TYPE "DiscountScope" AS ENUM('ORDER', 'ITEMS');--> statement-breakpoint
CREATE TABLE "DiscountAttempt" (
	"key" text PRIMARY KEY,
	"count" integer NOT NULL,
	"resetAt" timestamp(3) with time zone NOT NULL,
	CONSTRAINT "DiscountAttempt_count_check" CHECK ("count" >= 1)
);
--> statement-breakpoint
CREATE TABLE "DiscountCode" (
	"id" uuid PRIMARY KEY,
	"code" text NOT NULL,
	"discountId" uuid NOT NULL,
	"usageLimit" integer,
	"used" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "DiscountCode_usageLimit_check" CHECK ("usageLimit" >= 1),
	CONSTRAINT "DiscountCode_used_check" CHECK ("used" between 0 and coalesce("usageLimit", "used"))
);
--> statement-breakpoint
CREATE TABLE "Discount" (
	"id" uuid PRIMARY KEY,
	"name" text NOT NULL,
	"kind" "DiscountKind" NOT NULL,
	"value" integer,
	"appliesTo" "DiscountScope" NOT NULL,
	"minSubtotal" integer DEFAULT 0 NOT NULL,
	"oncePerCustomer" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"startsAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"endsAt" timestamp(3) with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Discount_value_check" CHECK (case "kind" when 'PERCENT' then coalesce("value" between 1 and 100, false) when 'AMOUNT' then coalesce("value" > 0, false) else "value" is null end),
	CONSTRAINT "Discount_minSubtotal_check" CHECK ("minSubtotal" >= 0),
	CONSTRAINT "Discount_period_check" CHECK ("endsAt" > "startsAt")
);
--> statement-breakpoint
CREATE TABLE "DiscountTarget" (
	"id" uuid PRIMARY KEY,
	"discountId" uuid NOT NULL,
	"productId" uuid,
	"variantId" uuid,
	"categoryId" uuid,
	"collectionId" uuid,
	"inventoryId" uuid,
	CONSTRAINT "DiscountTarget_key" UNIQUE NULLS NOT DISTINCT("discountId","productId","variantId","categoryId","collectionId","inventoryId"),
	CONSTRAINT "DiscountTarget_one_check" CHECK (num_nonnulls("productId", "variantId", "categoryId", "collectionId", "inventoryId") = 1)
);
--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "discountAmount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "discountCodeId" uuid;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "discountCode" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "discountAmount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "stripeCouponId" text;--> statement-breakpoint
CREATE INDEX "DiscountAttempt_resetAt_idx" ON "DiscountAttempt" ("resetAt");--> statement-breakpoint
CREATE UNIQUE INDEX "DiscountCode_code_key" ON "DiscountCode" ("code");--> statement-breakpoint
CREATE INDEX "DiscountCode_discountId_idx" ON "DiscountCode" ("discountId","code");--> statement-breakpoint
CREATE INDEX "DiscountCode_discountId_id_idx" ON "DiscountCode" ("discountId","id");--> statement-breakpoint
CREATE INDEX "DiscountCode_code_trgm_idx" ON "DiscountCode" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "Discount_createdAt_id_idx" ON "Discount" ("createdAt","id");--> statement-breakpoint
CREATE INDEX "Discount_name_trgm_idx" ON "Discount" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "DiscountTarget_productId_idx" ON "DiscountTarget" ("productId") WHERE "productId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_variantId_idx" ON "DiscountTarget" ("variantId") WHERE "variantId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_categoryId_idx" ON "DiscountTarget" ("categoryId") WHERE "categoryId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_collectionId_idx" ON "DiscountTarget" ("collectionId") WHERE "collectionId" is not null;--> statement-breakpoint
CREATE INDEX "DiscountTarget_inventoryId_idx" ON "DiscountTarget" ("inventoryId") WHERE "inventoryId" is not null;--> statement-breakpoint
CREATE INDEX "Order_discountCodeId_idx" ON "Order" ("discountCodeId");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_userId_discountCodeId_pending_key" ON "Order" ("userId","discountCodeId") WHERE "status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "ProductVariant_sku_trgm_idx" ON "ProductVariant" USING gin ("sku" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_discountId_Discount_id_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_discountId_Discount_id_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_productId_Product_id_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_variantId_ProductVariant_id_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_categoryId_Category_id_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_collectionId_Collection_id_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_inventoryId_Inventory_id_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountCodeId_fkey" FOREIGN KEY ("discountCodeId") REFERENCES "DiscountCode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_discountAmount_check" CHECK ("discountAmount" between 0 and "totalPrice");--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_discount_check" CHECK ("discountAmount" between 0 and "subtotalAmount" and ("discountCodeId" is null) = ("discountCode" is null) and ("discountCodeId" is not null or "discountAmount" = 0));