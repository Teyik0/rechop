ALTER TABLE "ProductListing" ADD COLUMN "stockLevel" double precision;--> statement-breakpoint
UPDATE "ProductListing" AS listing
SET "stockLevel" = owned."level"
FROM (
  SELECT drawn."productId", min((i."onHand" - i."reserved")::float8 / greatest(i."lowStockAt", 1)) AS "level"
  FROM (SELECT DISTINCT "productId", "inventoryId" FROM "VariantInventory") AS drawn
  JOIN "Inventory" AS i ON i."id" = drawn."inventoryId" AND i."productId" = drawn."productId"
  GROUP BY drawn."productId"
) AS owned
WHERE owned."productId" = listing."productId";--> statement-breakpoint
CREATE INDEX "ProductListing_stockLevel_productId_idx" ON "ProductListing" ("stockLevel","productId");
