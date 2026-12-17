CREATE TABLE "ShelfListing" (
	"priceListId" uuid,
	"productId" uuid,
	"stockPoolId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"stockState" "StockState" NOT NULL,
	"stockDimension" "StockDimension",
	"totalStock" bigint,
	"stockRatio" double precision,
	CONSTRAINT "ShelfListing_pkey" PRIMARY KEY("priceListId","productId","stockPoolId"),
	CONSTRAINT "ShelfListing_totalStock_check" CHECK (("totalStock" is null) = ("stockDimension" is null) and "totalStock" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ShelfListing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "Shelf" (
	"stockPoolId" uuid,
	"priceListId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"filledTo" uuid,
	CONSTRAINT "Shelf_pkey" PRIMARY KEY("stockPoolId","priceListId")
);
--> statement-breakpoint
ALTER TABLE "Shelf" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "ShelfListing_shelf_stock_productId_idx" ON "ShelfListing" ("stockPoolId","priceListId","stockState","stockDimension","totalStock","productId");--> statement-breakpoint
CREATE INDEX "ShelfListing_shelf_stockRatio_productId_idx" ON "ShelfListing" ("stockPoolId","priceListId","stockRatio","productId");--> statement-breakpoint
CREATE INDEX "ShelfListing_shelf_stockRatio_desc_productId_idx" ON "ShelfListing" ("stockPoolId","priceListId","stockRatio" DESC NULLS LAST,"productId" DESC);--> statement-breakpoint
CREATE INDEX "Shelf_priceListId_idx" ON "Shelf" ("priceListId");--> statement-breakpoint
CREATE INDEX "Shelf_organizationId_idx" ON "Shelf" ("organizationId");--> statement-breakpoint
ALTER TABLE "ShelfListing" ADD CONSTRAINT "ShelfListing_productId_fkey" FOREIGN KEY ("priceListId","productId") REFERENCES "PriceListListing"("priceListId","productId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ShelfListing" ADD CONSTRAINT "ShelfListing_shelf_fkey" FOREIGN KEY ("stockPoolId","priceListId") REFERENCES "Shelf"("stockPoolId","priceListId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Shelf" ADD CONSTRAINT "Shelf_stockPoolId_fkey" FOREIGN KEY ("stockPoolId","organizationId") REFERENCES "StockPool"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Shelf" ADD CONSTRAINT "Shelf_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
INSERT INTO "Shelf" ("stockPoolId", "priceListId", "organizationId")
  SELECT DISTINCT "stockPoolId", "priceListId", "organizationId" FROM "Store";--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_shelf_fkey" FOREIGN KEY ("stockPoolId","priceListId") REFERENCES "Shelf"("stockPoolId","priceListId") ON DELETE RESTRICT;--> statement-breakpoint
CREATE POLICY "tenant" ON "ShelfListing" AS PERMISSIVE FOR ALL TO public USING ("ShelfListing"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Shelf" AS PERMISSIVE FOR ALL TO public USING ("Shelf"."organizationId" = (select current_setting('app.organization_id', true)));