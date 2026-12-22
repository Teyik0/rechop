CREATE TABLE "VariantImage" (
	"variantId" uuid,
	"imageId" uuid,
	"productId" uuid NOT NULL,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "VariantImage_pkey" PRIMARY KEY("variantId","imageId")
);
--> statement-breakpoint
ALTER TABLE "VariantImage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "Image_id_productId_organizationId_key" ON "Image" ("id","productId","organizationId");--> statement-breakpoint
CREATE INDEX "VariantImage_variantId_position_idx" ON "VariantImage" ("variantId","position");--> statement-breakpoint
CREATE INDEX "VariantImage_imageId_idx" ON "VariantImage" ("imageId");--> statement-breakpoint
ALTER TABLE "VariantImage" ADD CONSTRAINT "VariantImage_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantImage" ADD CONSTRAINT "VariantImage_imageId_fkey" FOREIGN KEY ("imageId","productId","organizationId") REFERENCES "Image"("id","productId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "VariantImage" AS PERMISSIVE FOR ALL TO public USING ("VariantImage"."organizationId" = (select current_setting('app.organization_id', true)));