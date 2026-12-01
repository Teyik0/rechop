CREATE TABLE "OrderItemInventory" (
	"id" text PRIMARY KEY,
	"orderItemId" text NOT NULL,
	"inventoryId" text,
	"usage" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "VariantInventory" (
	"variantId" text,
	"inventoryId" text,
	"productId" text NOT NULL,
	"usage" bigint NOT NULL,
	CONSTRAINT "VariantInventory_pkey" PRIMARY KEY("variantId","inventoryId"),
	CONSTRAINT "VariantInventory_usage_check" CHECK ("usage" between 1 and 1000000000000)
);
--> statement-breakpoint
INSERT INTO "VariantInventory" ("variantId", "inventoryId", "productId", "usage")
SELECT "id", "inventoryId", "productId", "stockUsage" FROM "ProductVariant";--> statement-breakpoint
INSERT INTO "OrderItemInventory" ("id", "orderItemId", "inventoryId", "usage")
SELECT gen_random_uuid()::text, "id", "inventoryId", "stockUsage" FROM "OrderItem";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_stockUsage_check";--> statement-breakpoint
DROP INDEX "ProductVariant_inventoryId_idx";--> statement-breakpoint
DROP INDEX "Inventory_productId_idx";--> statement-breakpoint
DROP INDEX "Inventory_id_productId_key";--> statement-breakpoint
DROP INDEX "OrderItem_inventoryId_idx";--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "name" text;--> statement-breakpoint
UPDATE "Inventory" AS inventory
SET "name" = named."name"
FROM (
  SELECT numbered."id", CASE
      WHEN numbered."stocks" > 1
      THEN left(numbered."productName", 99 - length(numbered."position"::text)) || ' ' || numbered."position"
      ELSE numbered."productName" END AS "name"
  FROM (
    SELECT stock."id", product."name" AS "productName",
      count(*) OVER (PARTITION BY stock."productId") AS "stocks",
      row_number() OVER (PARTITION BY stock."productId" ORDER BY stock."id") AS "position"
    FROM "Inventory" AS stock
    JOIN "Product" AS product ON product."id" = stock."productId"
  ) AS numbered
) AS named
WHERE named."id" = inventory."id";--> statement-breakpoint
ALTER TABLE "Inventory" ALTER COLUMN "name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "composite" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "stockMode";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP COLUMN "inventoryId";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP COLUMN "stockUsage";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP COLUMN "inventoryId";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP COLUMN "stockUsage";--> statement-breakpoint
ALTER TABLE "Inventory" ALTER COLUMN "productId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "totalStock" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "totalStock" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_productId_name_key" UNIQUE NULLS NOT DISTINCT("productId","name");--> statement-breakpoint
CREATE INDEX "OrderItemInventory_orderItemId_idx" ON "OrderItemInventory" ("orderItemId");--> statement-breakpoint
CREATE INDEX "OrderItemInventory_inventoryId_idx" ON "OrderItemInventory" ("inventoryId");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductVariant_id_productId_key" ON "ProductVariant" ("id","productId");--> statement-breakpoint
CREATE INDEX "VariantInventory_inventoryId_idx" ON "VariantInventory" ("inventoryId");--> statement-breakpoint
CREATE INDEX "VariantInventory_productId_idx" ON "VariantInventory" ("productId");--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON UPDATE CASCADE;--> statement-breakpoint
DROP TYPE "StockMode";