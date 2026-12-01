ALTER TABLE "Inventory" ADD COLUMN "c_selling" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "Inventory" AS i
SET "c_selling" = true
WHERE EXISTS (
  SELECT 1
  FROM "VariantInventory" AS drawn
  JOIN "Product" AS p ON p."id" = drawn."productId"
  WHERE drawn."inventoryId" = i."id" AND p."status" = 'PUBLISHED'
);--> statement-breakpoint
CREATE INDEX "Inventory_selling_urgency_name_id_idx" ON "Inventory" ("c_selling","urgency","name","id");
