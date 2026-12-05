CREATE TABLE "VariantComponent" (
	"variantId" uuid,
	"productId" uuid NOT NULL,
	"componentId" uuid,
	"componentProductId" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "VariantComponent_pkey" PRIMARY KEY("variantId","componentId"),
	CONSTRAINT "VariantComponent_quantity_check" CHECK ("quantity" between 1 and 1000),
	CONSTRAINT "VariantComponent_product_check" CHECK ("productId" <> "componentProductId")
);
--> statement-breakpoint
CREATE INDEX "VariantComponent_componentId_idx" ON "VariantComponent" ("componentId","variantId","productId","quantity");--> statement-breakpoint
CREATE INDEX "VariantComponent_productId_idx" ON "VariantComponent" ("productId","variantId");--> statement-breakpoint
CREATE INDEX "VariantComponent_componentProductId_idx" ON "VariantComponent" ("componentProductId","productId");--> statement-breakpoint
ALTER TABLE "VariantComponent" ADD CONSTRAINT "VariantComponent_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantComponent" ADD CONSTRAINT "VariantComponent_componentId_fkey" FOREIGN KEY ("componentId","componentProductId") REFERENCES "ProductVariant"("id","productId") ON UPDATE CASCADE;