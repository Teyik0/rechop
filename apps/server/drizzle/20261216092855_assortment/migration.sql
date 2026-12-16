CREATE TYPE "Assortment" AS ENUM('ALL', 'SELECTED');--> statement-breakpoint
CREATE TABLE "StoreProduct" (
	"storeId" uuid,
	"productId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	CONSTRAINT "StoreProduct_pkey" PRIMARY KEY("storeId","productId")
);
--> statement-breakpoint
ALTER TABLE "StoreProduct" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "assortment" "Assortment" DEFAULT 'ALL'::"Assortment" NOT NULL;--> statement-breakpoint
CREATE INDEX "StoreProduct_productId_idx" ON "StoreProduct" ("productId");--> statement-breakpoint
ALTER TABLE "StoreProduct" ADD CONSTRAINT "StoreProduct_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreProduct" ADD CONSTRAINT "StoreProduct_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreProduct" AS PERMISSIVE FOR ALL TO public USING ("StoreProduct"."organizationId" = (select current_setting('app.organization_id', true)));