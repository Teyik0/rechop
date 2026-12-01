CREATE TYPE "Currency" AS ENUM('EUR');--> statement-breakpoint
ALTER TABLE "Attribute" DROP CONSTRAINT "Attribute_categoryId_fkey";--> statement-breakpoint
ALTER TABLE "AttributeValue" DROP CONSTRAINT "AttributeValue_attributeId_fkey";--> statement-breakpoint
ALTER TABLE "Category" DROP CONSTRAINT "Category_imageId_fkey";--> statement-breakpoint
ALTER TABLE "CollectionProduct" DROP CONSTRAINT "CollectionProduct_collectionId_Collection_id_fkey";--> statement-breakpoint
ALTER TABLE "CollectionProduct" DROP CONSTRAINT "CollectionProduct_productId_Product_id_fkey";--> statement-breakpoint
ALTER TABLE "Comment" DROP CONSTRAINT "Comment_productId_fkey";--> statement-breakpoint
ALTER TABLE "Image" DROP CONSTRAINT "Image_productId_fkey";--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_productId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_orderId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItem" DROP CONSTRAINT "OrderItem_variantId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_orderItemId_fkey";--> statement-breakpoint
ALTER TABLE "Product" DROP CONSTRAINT "Product_categoryId_fkey";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_productId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_productId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_variantId_fkey";--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" DROP CONSTRAINT "_AttributeValueToProductVariant_A_fkey";--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" DROP CONSTRAINT "_AttributeValueToProductVariant_B_fkey";--> statement-breakpoint
DROP INDEX "Inventory_urgency_name_id_idx";--> statement-breakpoint
DROP INDEX "Product_status_idx";--> statement-breakpoint
DROP INDEX "Product_priceMin_id_idx";--> statement-breakpoint
DROP INDEX "Product_priceMax_id_idx";--> statement-breakpoint
DROP INDEX "Product_stockState_totalStock_idx";--> statement-breakpoint
DROP INDEX "ProductVariant_productId_idx";--> statement-breakpoint
DROP INDEX "VariantInventory_inventoryId_idx";--> statement-breakpoint
DROP INDEX "VariantInventory_productId_idx";--> statement-breakpoint
ALTER TABLE "Attribute" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Attribute" ALTER COLUMN "categoryId" SET DATA TYPE uuid USING "categoryId"::uuid;--> statement-breakpoint
ALTER TABLE "AttributeValue" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "AttributeValue" ALTER COLUMN "attributeId" SET DATA TYPE uuid USING "attributeId"::uuid;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ALTER COLUMN "A" SET DATA TYPE uuid USING "A"::uuid;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ALTER COLUMN "B" SET DATA TYPE uuid USING "B"::uuid;--> statement-breakpoint
ALTER TABLE "Category" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Category" ALTER COLUMN "imageId" SET DATA TYPE uuid USING "imageId"::uuid;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ALTER COLUMN "collectionId" SET DATA TYPE uuid USING "collectionId"::uuid;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "Collection" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Comment" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Comment" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "Image" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Image" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "Inventory" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Inventory" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItem" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItem" ALTER COLUMN "orderId" SET DATA TYPE uuid USING "orderId"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItem" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItem" ALTER COLUMN "variantId" SET DATA TYPE uuid USING "variantId"::uuid;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "Product" ALTER COLUMN "categoryId" SET DATA TYPE uuid USING "categoryId"::uuid;--> statement-breakpoint
ALTER TABLE "ProductVariant" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "ProductVariant" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "orderItemId" SET DATA TYPE uuid USING "orderItemId"::uuid;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "inventoryId" SET DATA TYPE uuid USING "inventoryId"::uuid;--> statement-breakpoint
ALTER TABLE "VariantInventory" ALTER COLUMN "variantId" SET DATA TYPE uuid USING "variantId"::uuid;--> statement-breakpoint
ALTER TABLE "VariantInventory" ALTER COLUMN "inventoryId" SET DATA TYPE uuid USING "inventoryId"::uuid;--> statement-breakpoint
ALTER TABLE "VariantInventory" ALTER COLUMN "productId" SET DATA TYPE uuid USING "productId"::uuid;--> statement-breakpoint
ALTER TABLE "ProductVariant" ALTER COLUMN "currency" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "ProductVariant" ALTER COLUMN "currency" SET DATA TYPE "Currency" USING "currency"::"Currency";--> statement-breakpoint
ALTER TABLE "ProductVariant" ALTER COLUMN "currency" SET DEFAULT 'EUR'::"Currency";--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_price_check" CHECK ("price" >= 0);--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_quantity_check";--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_quantity_max_check";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "quantity" TO "onHand";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "leastUsage" TO "c_leastUsage";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "mostUsage" TO "c_mostUsage";--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "reserved" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "Inventory" i SET "reserved" = open.total, "onHand" = i."onHand" + open.total
FROM (
  SELECT oii."inventoryId", sum(oi."quantity" * oii."usage") AS total
  FROM "OrderItemInventory" oii
  JOIN "OrderItem" oi ON oi.id = oii."orderItemId"
  JOIN "Order" o ON o.id = oi."orderId"
  WHERE o."status" IN ('PENDING', 'PAID') AND oii."inventoryId" IS NOT NULL
  GROUP BY oii."inventoryId"
) open
WHERE open."inventoryId" = i.id;--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "urgency" smallint GENERATED ALWAYS AS (case
    when "onHand" - "reserved" < coalesce("c_leastUsage", 1) then 0
    when "onHand" - "reserved" <= "lowStockAt" or "onHand" - "reserved" < coalesce("c_mostUsage", 0) then 1
    else 2 end) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_onHand_check" CHECK ("onHand" >= 0);--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_onHand_max_check" CHECK ("onHand" <= 1000000000000);--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_reserved_check" CHECK ("reserved" between 0 and "onHand");--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_usage_check" CHECK (("c_leastUsage" is null) = ("c_mostUsage" is null) and "c_leastUsage" <= "c_mostUsage");--> statement-breakpoint
ALTER TABLE "Inventory" SET (fillfactor = 85);--> statement-breakpoint
CREATE INDEX "Inventory_urgency_name_id_idx" ON "Inventory" ("urgency","name","id");--> statement-breakpoint
ALTER TABLE "Attribute" ADD CONSTRAINT "Attribute_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValue" ADD CONSTRAINT "AttributeValue_attributeId_fkey" FOREIGN KEY ("attributeId") REFERENCES "Attribute"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Category" ADD CONSTRAINT "Category_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Image"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ADD CONSTRAINT "CollectionProduct_collectionId_Collection_id_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ADD CONSTRAINT "CollectionProduct_productId_Product_id_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Image" ADD CONSTRAINT "Image_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_variantId_fkey" FOREIGN KEY ("variantId","productId") REFERENCES "ProductVariant"("id","productId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ADD CONSTRAINT "_AttributeValueToProductVariant_A_fkey" FOREIGN KEY ("A") REFERENCES "AttributeValue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ADD CONSTRAINT "_AttributeValueToProductVariant_B_fkey" FOREIGN KEY ("B") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
CREATE INDEX "ProductVariant_productId_idx" ON "ProductVariant" ("productId","id","price");--> statement-breakpoint
CREATE INDEX "VariantInventory_productId_idx" ON "VariantInventory" ("productId","variantId","inventoryId","usage");--> statement-breakpoint
CREATE INDEX "VariantInventory_inventoryId_usage_idx" ON "VariantInventory" ("inventoryId","usage","productId");--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "stockState";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "totalStock";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "priceMin";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "priceMax";--> statement-breakpoint
CREATE INDEX "Product_createdAt_id_idx" ON "Product" ("createdAt","id");--> statement-breakpoint
CREATE INDEX "Product_updatedAt_id_idx" ON "Product" ("updatedAt","id");--> statement-breakpoint
CREATE TABLE "ProductListing" (
	"productId" uuid PRIMARY KEY,
	"stockState" "StockState" NOT NULL,
	"stockDimension" "StockDimension",
	"totalStock" bigint,
	"stockCount" integer NOT NULL,
	"variantCount" integer NOT NULL,
	"priceMin" integer,
	"priceMax" integer,
	CONSTRAINT "ProductListing_price_check" CHECK (("priceMin" is null) = ("variantCount" = 0) and "priceMin" <= "priceMax"),
	CONSTRAINT "ProductListing_totalStock_check" CHECK (("totalStock" is null) = ("stockDimension" is null) and "totalStock" >= 0)
) WITH (fillfactor = 85);
--> statement-breakpoint
ALTER TABLE "ProductListing" ADD CONSTRAINT "ProductListing_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
INSERT INTO "ProductListing" ("productId", "stockState", "stockDimension", "totalStock", "stockCount", "variantCount", "priceMin", "priceMax")
SELECT p.id,
  coalesce(s."stockState", 'out'),
  k."stockDimension",
  k."totalStock",
  coalesce(k."stockCount", 0),
  coalesce(s."variantCount", 0),
  s."priceMin",
  s."priceMax"
FROM "Product" p
LEFT JOIN (
  SELECT v."productId",
    (CASE WHEN NOT bool_or(v.sellable) THEN 'out'
      WHEN bool_or(NOT v.sellable OR v.low) THEN 'low'
      ELSE 'in' END)::"StockState" AS "stockState",
    min(v.price) AS "priceMin",
    max(v.price) AS "priceMax",
    count(*)::int AS "variantCount"
  FROM (
    SELECT pv."productId", pv.price,
      coalesce(bool_and(i."onHand" - i."reserved" >= vi."usage"), true) AS sellable,
      coalesce(bool_or(i."onHand" - i."reserved" <= i."lowStockAt") FILTER (WHERE i."productId" = pv."productId"), false) AS low
    FROM "ProductVariant" pv
    LEFT JOIN "VariantInventory" vi ON vi."variantId" = pv.id
    LEFT JOIN "Inventory" i ON i.id = vi."inventoryId"
    GROUP BY pv.id
  ) v
  GROUP BY v."productId"
) s ON s."productId" = p.id
LEFT JOIN (
  SELECT d."productId",
    count(*)::int AS "stockCount",
    CASE WHEN count(DISTINCT i."dimension") FILTER (WHERE i."productId" = d."productId") = 1
      THEN min(i."dimension") FILTER (WHERE i."productId" = d."productId") END AS "stockDimension",
    CASE WHEN count(DISTINCT i."dimension") FILTER (WHERE i."productId" = d."productId") = 1
      THEN (sum(i."onHand" - i."reserved") FILTER (WHERE i."productId" = d."productId"))::bigint END AS "totalStock"
  FROM (SELECT DISTINCT "productId", "inventoryId" FROM "VariantInventory") d
  JOIN "Inventory" i ON i.id = d."inventoryId"
  GROUP BY d."productId"
) k ON k."productId" = p.id;--> statement-breakpoint
CREATE INDEX "ProductListing_priceMin_productId_idx" ON "ProductListing" ("priceMin","productId");--> statement-breakpoint
CREATE INDEX "ProductListing_priceMax_productId_idx" ON "ProductListing" ("priceMax","productId");--> statement-breakpoint
CREATE INDEX "ProductListing_stock_productId_idx" ON "ProductListing" ("stockState","stockDimension","totalStock","productId");
