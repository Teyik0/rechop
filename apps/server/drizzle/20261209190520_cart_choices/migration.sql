CREATE TABLE "CartItemSelection" (
	"cartItemId" uuid NOT NULL,
	"bundleVariantId" uuid NOT NULL,
	"slotId" uuid NOT NULL,
	"optionId" uuid NOT NULL,
	"picks" boolean NOT NULL,
	"collectionId" uuid,
	"productId" uuid,
	"productKind" "ProductKind" DEFAULT 'SINGLE'::"ProductKind" NOT NULL,
	"variantId" uuid,
	"quantity" integer NOT NULL,
	CONSTRAINT "CartItemSelection_key" UNIQUE NULLS NOT DISTINCT("cartItemId","optionId","variantId"),
	CONSTRAINT "CartItemSelection_productKind_check" CHECK ("productKind" = 'SINGLE'),
	CONSTRAINT "CartItemSelection_picks_check" CHECK (num_nonnulls("collectionId", "productId", "variantId") = case when "picks" then 3 else 0 end),
	CONSTRAINT "CartItemSelection_quantity_check" CHECK ("quantity" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "CartItem" ADD COLUMN "id" uuid;--> statement-breakpoint
UPDATE "CartItem" SET "id" = gen_random_uuid();--> statement-breakpoint
ALTER TABLE "CartItem" ADD COLUMN "c_configKey" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "configKey" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_pkey";--> statement-breakpoint
ALTER TABLE "CartItem" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_userId_variantId_configKey_key" UNIQUE("userId","variantId","c_configKey");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_id_variantId_key" UNIQUE("id","variantId");--> statement-breakpoint
CREATE INDEX "CartItemSelection_optionId_idx" ON "CartItemSelection" ("optionId");--> statement-breakpoint
CREATE INDEX "CartItemSelection_slotId_idx" ON "CartItemSelection" ("slotId");--> statement-breakpoint
CREATE INDEX "CartItemSelection_bundleVariantId_idx" ON "CartItemSelection" ("bundleVariantId");--> statement-breakpoint
CREATE INDEX "CartItemSelection_productId_idx" ON "CartItemSelection" ("productId","collectionId") WHERE "productId" is not null;--> statement-breakpoint
CREATE INDEX "CartItemSelection_variantId_idx" ON "CartItemSelection" ("variantId") WHERE "variantId" is not null;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_cartItemId_fkey" FOREIGN KEY ("cartItemId","bundleVariantId") REFERENCES "CartItem"("id","variantId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_slotId_fkey" FOREIGN KEY ("slotId","bundleVariantId") REFERENCES "BundleSlot"("id","bundleVariantId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_optionId_fkey" FOREIGN KEY ("optionId","slotId","picks") REFERENCES "BundleSlotOption"("id","slotId","picks");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_collectionId_fkey" FOREIGN KEY ("optionId","collectionId") REFERENCES "BundleSlotOption"("id","collectionId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_productId_fkey" FOREIGN KEY ("productId","productKind") REFERENCES "Product"("id","kind");--> statement-breakpoint
ALTER TABLE "CartItemSelection" ADD CONSTRAINT "CartItemSelection_membership_fkey" FOREIGN KEY ("collectionId","productId") REFERENCES "CollectionProduct"("collectionId","productId");