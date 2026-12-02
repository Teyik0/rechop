DROP INDEX "Product_name_fts_idx";--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "nameSearch" tsvector GENERATED ALWAYS AS (to_tsvector('french'::regconfig, "name")) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "Inventory_name_trgm_idx" ON "Inventory" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "ProductListing_stockRatio_desc_productId_idx" ON "ProductListing" ("stockRatio" DESC NULLS LAST,"productId" DESC);--> statement-breakpoint
CREATE INDEX "Product_nameSearch_idx" ON "Product" USING gin ("nameSearch");--> statement-breakpoint
CREATE INDEX "user_email_trgm_idx" ON "user" USING gin ("email" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "user_name_trgm_idx" ON "user" USING gin ("name" gin_trgm_ops);