DROP INDEX "Product_categoryId_idx";--> statement-breakpoint
DROP INDEX "Product_bundle_id_idx";--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "level" double precision GENERATED ALWAYS AS (("c_onHand" - "c_reserved")::float8 / greatest("lowStockAt", "c_maxPerUnit" - 1, 1)) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "Inventory_organizationId_urgency_level_name_id_idx" ON "Inventory" ("organizationId","urgency","level","name","id");--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_productId_low_idx" ON "ProductListing" ("organizationId","productId") WHERE "stockState" = 'low';--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_productId_out_idx" ON "ProductListing" ("organizationId","productId") WHERE "stockState" = 'out';--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_productId_untracked_idx" ON "ProductListing" ("organizationId","productId") WHERE "stockCount" = 0;--> statement-breakpoint
CREATE INDEX "Product_organizationId_id_bundle_idx" ON "Product" ("organizationId","id") WHERE "kind" = 'BUNDLE';--> statement-breakpoint
CREATE INDEX "Product_organizationId_id_draft_idx" ON "Product" ("organizationId","id") WHERE "status" = 'DRAFT';--> statement-breakpoint
CREATE INDEX "Product_organizationId_id_published_idx" ON "Product" ("organizationId","id") WHERE "status" = 'PUBLISHED';--> statement-breakpoint
CREATE INDEX "Product_organizationId_id_archived_idx" ON "Product" ("organizationId","id") WHERE "status" = 'ARCHIVED';--> statement-breakpoint
CREATE INDEX "Product_categoryId_organizationId_id_idx" ON "Product" ("categoryId","organizationId","id");--> statement-breakpoint
CREATE INDEX "ShelfListing_shelf_productId_low_idx" ON "ShelfListing" ("stockPoolId","priceListId","organizationId","productId") WHERE "stockState" = 'low';--> statement-breakpoint
CREATE INDEX "ShelfListing_shelf_productId_out_idx" ON "ShelfListing" ("stockPoolId","priceListId","organizationId","productId") WHERE "stockState" = 'out';