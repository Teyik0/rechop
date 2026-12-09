CREATE TYPE "ProductKind" AS ENUM('SINGLE', 'BUNDLE');--> statement-breakpoint
CREATE TABLE "BundleSlotOption" (
	"id" uuid PRIMARY KEY,
	"slotId" uuid NOT NULL,
	"componentVariantId" uuid,
	"componentProductId" uuid,
	"componentKind" "ProductKind" DEFAULT 'SINGLE'::"ProductKind" NOT NULL,
	"inventoryId" uuid,
	CONSTRAINT "BundleSlotOption_key" UNIQUE NULLS NOT DISTINCT("slotId","componentVariantId","inventoryId"),
	CONSTRAINT "BundleSlotOption_one_check" CHECK (num_nonnulls("componentVariantId", "inventoryId") = 1 and ("componentVariantId" is null) = ("componentProductId" is null)),
	CONSTRAINT "BundleSlotOption_componentKind_check" CHECK ("componentKind" = 'SINGLE')
);
--> statement-breakpoint
CREATE TABLE "BundleSlot" (
	"id" uuid PRIMARY KEY,
	"bundleVariantId" uuid NOT NULL,
	"bundleProductId" uuid NOT NULL,
	"bundleKind" "ProductKind" DEFAULT 'BUNDLE'::"ProductKind" NOT NULL,
	"quantity" integer NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "BundleSlot_bundleVariantId_position_key" UNIQUE("bundleVariantId","position"),
	CONSTRAINT "BundleSlot_bundleKind_check" CHECK ("bundleKind" = 'BUNDLE'),
	CONSTRAINT "BundleSlot_quantity_check" CHECK ("quantity" between 1 and 100),
	CONSTRAINT "BundleSlot_position_check" CHECK ("position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "BundleVariantTranslation" (
	"variantId" uuid,
	"productId" uuid NOT NULL,
	"locale" text,
	"name" text NOT NULL,
	CONSTRAINT "BundleVariantTranslation_pkey" PRIMARY KEY("variantId","locale")
);
--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "parentId" uuid;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "allocatedAmount" integer;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "kind" "ProductKind" DEFAULT 'SINGLE'::"ProductKind" NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD COLUMN "bundleOnly" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "categoryId" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "BundleSlotOption_componentVariantId_idx" ON "BundleSlotOption" ("componentVariantId") WHERE "componentVariantId" is not null;--> statement-breakpoint
CREATE INDEX "BundleSlotOption_inventoryId_idx" ON "BundleSlotOption" ("inventoryId") WHERE "inventoryId" is not null;--> statement-breakpoint
CREATE INDEX "BundleSlotOption_componentProductId_idx" ON "BundleSlotOption" ("componentProductId") WHERE "componentProductId" is not null;--> statement-breakpoint
CREATE INDEX "BundleSlot_bundleProductId_idx" ON "BundleSlot" ("bundleProductId");--> statement-breakpoint
CREATE UNIQUE INDEX "BundleVariantTranslation_productId_locale_name_key" ON "BundleVariantTranslation" ("productId","locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "OrderItem_id_orderId_key" ON "OrderItem" ("id","orderId");--> statement-breakpoint
CREATE INDEX "OrderItem_parentId_idx" ON "OrderItem" ("parentId") WHERE "parentId" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "Product_id_kind_key" ON "Product" ("id","kind");--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "BundleSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_componentVariantId_fkey" FOREIGN KEY ("componentVariantId","componentProductId") REFERENCES "ProductVariant"("id","productId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_componentProductId_fkey" FOREIGN KEY ("componentProductId","componentKind") REFERENCES "Product"("id","kind") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_bundleVariantId_fkey" FOREIGN KEY ("bundleVariantId","bundleProductId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_bundleProductId_fkey" FOREIGN KEY ("bundleProductId","bundleKind") REFERENCES "Product"("id","kind") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_parentId_fkey" FOREIGN KEY ("parentId","orderId") REFERENCES "OrderItem"("id","orderId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_parent_check" CHECK (("parentId" is null) = ("allocatedAmount" is null) and "allocatedAmount" >= 0);--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_kind_category_check" CHECK (("kind" = 'BUNDLE') = ("categoryId" is null));--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_discountAmount_check", ADD CONSTRAINT "OrderItem_discountAmount_check" CHECK ("discountAmount" between 0 and coalesce("allocatedAmount", "totalPrice"));