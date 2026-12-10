ALTER TABLE "BundleSlotOption" ADD COLUMN "collectionId" uuid;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD COLUMN "priceDelta" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD COLUMN "picks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD COLUMN "bundleKind" "ProductKind" DEFAULT 'BUNDLE'::"ProductKind" NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_id_slotId_picks_key" UNIQUE("id","slotId","picks");--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_id_collectionId_key" UNIQUE("id","collectionId");--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_id_bundleVariantId_key" UNIQUE("id","bundleVariantId");--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_key";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_key" UNIQUE NULLS NOT DISTINCT("slotId","componentVariantId","inventoryId","collectionId");--> statement-breakpoint
CREATE INDEX "BundleSlotOption_collectionId_idx" ON "BundleSlotOption" ("collectionId") WHERE "collectionId" is not null;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_productId_fkey" FOREIGN KEY ("productId","bundleKind") REFERENCES "Product"("id","kind") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_priceDelta_check" CHECK ("priceDelta" >= 0);--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_picks_check" CHECK ("picks" = ("collectionId" is not null));--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_bundleKind_check" CHECK ("bundleKind" = 'BUNDLE');--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_one_check", ADD CONSTRAINT "BundleSlotOption_one_check" CHECK (num_nonnulls("componentVariantId", "inventoryId", "collectionId") = 1 and ("componentVariantId" is null) = ("componentProductId" is null));