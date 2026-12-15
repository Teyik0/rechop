CREATE TABLE "PriceListListing" (
	"priceListId" uuid,
	"productId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"stockState" "StockState" NOT NULL,
	"variantCount" integer NOT NULL,
	"priceMin" integer NOT NULL,
	"priceMax" integer NOT NULL,
	CONSTRAINT "PriceListListing_pkey" PRIMARY KEY("priceListId","productId"),
	CONSTRAINT "PriceListListing_price_check" CHECK ("variantCount" > 0 and "priceMin" <= "priceMax")
);
--> statement-breakpoint
ALTER TABLE "PriceListListing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "PriceListListing" ("priceListId", "productId", "organizationId", "stockState", "variantCount", "priceMin", "priceMax")
  SELECT DISTINCT
    "Store"."priceListId", "StoreListing"."productId", "StoreListing"."organizationId", "StoreListing"."stockState", "StoreListing"."variantCount", "StoreListing"."priceMin", "StoreListing"."priceMax"
  FROM "StoreListing"
  JOIN "Store" ON "Store"."id" = "StoreListing"."storeId" AND "Store"."organizationId" = "StoreListing"."organizationId"
  WHERE "StoreListing"."variantCount" > 0;--> statement-breakpoint
DROP POLICY "tenant" ON "StoreListing";--> statement-breakpoint
DROP TABLE "StoreListing";--> statement-breakpoint
CREATE INDEX "PriceListListing_productId_idx" ON "PriceListListing" ("productId");--> statement-breakpoint
CREATE INDEX "PriceListListing_priceListId_priceMin_productId_idx" ON "PriceListListing" ("priceListId","priceMin","productId");--> statement-breakpoint
CREATE INDEX "PriceListListing_priceListId_priceMax_productId_idx" ON "PriceListListing" ("priceListId","priceMax","productId");--> statement-breakpoint
ALTER TABLE "PriceListListing" ADD CONSTRAINT "PriceListListing_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "PriceListListing" ADD CONSTRAINT "PriceListListing_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "PriceListListing" AS PERMISSIVE FOR ALL TO public USING ("PriceListListing"."organizationId" = (select current_setting('app.organization_id', true)));