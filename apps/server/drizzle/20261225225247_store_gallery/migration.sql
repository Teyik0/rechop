CREATE TABLE "ImageCaption" (
	"imageId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"locale" text,
	"caption" text NOT NULL,
	CONSTRAINT "ImageCaption_pkey" PRIMARY KEY("imageId","locale")
);
--> statement-breakpoint
ALTER TABLE "ImageCaption" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Image" ADD COLUMN "storeId" uuid;--> statement-breakpoint
CREATE INDEX "ImageCaption_organizationId_locale_idx" ON "ImageCaption" ("organizationId","locale");--> statement-breakpoint
CREATE INDEX "Image_storeId_position_idx" ON "Image" ("storeId","position") WHERE "storeId" is not null;--> statement-breakpoint
ALTER TABLE "ImageCaption" ADD CONSTRAINT "ImageCaption_imageId_fkey" FOREIGN KEY ("imageId","organizationId") REFERENCES "Image"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ImageCaption" ADD CONSTRAINT "ImageCaption_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Image" ADD CONSTRAINT "Image_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Image" ADD CONSTRAINT "Image_owner_check" CHECK (num_nonnulls("productId", "storeId") <= 1);--> statement-breakpoint
CREATE POLICY "tenant" ON "ImageCaption" AS PERMISSIVE FOR ALL TO public USING ("ImageCaption"."organizationId" = (select current_setting('app.organization_id', true)));