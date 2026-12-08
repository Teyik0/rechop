CREATE TYPE "ProductKind" AS ENUM('STANDARD', 'BUNDLE');--> statement-breakpoint
CREATE TABLE "BundleItem" (
	"variantId" uuid,
	"productId" uuid NOT NULL,
	"kind" "ProductKind" DEFAULT 'BUNDLE'::"ProductKind" NOT NULL,
	"itemId" uuid,
	"itemProductId" uuid NOT NULL,
	"itemKind" "ProductKind" DEFAULT 'STANDARD'::"ProductKind" NOT NULL,
	"quantity" integer NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "BundleItem_pkey" PRIMARY KEY("variantId","itemId"),
	CONSTRAINT "BundleItem_variantId_position_key" UNIQUE("variantId","position"),
	CONSTRAINT "BundleItem_kind_check" CHECK ("kind" = 'BUNDLE' and "itemKind" = 'STANDARD'),
	CONSTRAINT "BundleItem_quantity_check" CHECK ("quantity" between 1 and 1000),
	CONSTRAINT "BundleItem_position_check" CHECK ("position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "OrderItemContent" (
	"id" uuid PRIMARY KEY,
	"orderItemId" uuid NOT NULL,
	"position" smallint NOT NULL,
	"productId" uuid,
	"variantId" uuid,
	"productName" text NOT NULL,
	"variantName" text,
	"variantSku" text,
	"quantity" integer NOT NULL,
	CONSTRAINT "OrderItemContent_orderItemId_position_key" UNIQUE("orderItemId","position"),
	CONSTRAINT "OrderItemContent_quantity_check" CHECK ("quantity" between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "kind" "ProductKind" DEFAULT 'STANDARD'::"ProductKind" NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_id_kind_key" UNIQUE("id","kind");--> statement-breakpoint
CREATE INDEX "BundleItem_itemId_idx" ON "BundleItem" ("itemId","variantId","productId","quantity");--> statement-breakpoint
CREATE INDEX "BundleItem_productId_idx" ON "BundleItem" ("productId","variantId");--> statement-breakpoint
CREATE INDEX "BundleItem_itemProductId_idx" ON "BundleItem" ("itemProductId","productId");--> statement-breakpoint
CREATE INDEX "OrderItemContent_productId_idx" ON "OrderItemContent" ("productId");--> statement-breakpoint
CREATE INDEX "OrderItemContent_variantId_idx" ON "OrderItemContent" ("variantId");--> statement-breakpoint
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_itemId_fkey" FOREIGN KEY ("itemId","itemProductId") REFERENCES "ProductVariant"("id","productId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_kind_fkey" FOREIGN KEY ("productId","kind") REFERENCES "Product"("id","kind") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_itemKind_fkey" FOREIGN KEY ("itemProductId","itemKind") REFERENCES "Product"("id","kind") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemContent" ADD CONSTRAINT "OrderItemContent_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemContent" ADD CONSTRAINT "OrderItemContent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemContent" ADD CONSTRAINT "OrderItemContent_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;