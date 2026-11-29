ALTER TABLE "Inventory" ADD COLUMN "leastUsage" bigint;--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "mostUsage" bigint;--> statement-breakpoint
UPDATE "Inventory" AS inventory
SET "leastUsage" = usage.least, "mostUsage" = usage.most
FROM (
	SELECT "inventoryId", min("usage") AS least, max("usage") AS most
	FROM "VariantInventory"
	GROUP BY "inventoryId"
) AS usage
WHERE inventory."id" = usage."inventoryId";
