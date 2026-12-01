ALTER TABLE "Inventory" RENAME COLUMN "c_leastUsage" TO "c_minPerUnit";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "c_mostUsage" TO "c_maxPerUnit";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" RENAME COLUMN "usage" TO "quantityPerUnit";--> statement-breakpoint
ALTER TABLE "VariantInventory" RENAME COLUMN "usage" TO "quantityPerUnit";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME CONSTRAINT "Inventory_usage_check" TO "Inventory_perUnit_check";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" RENAME CONSTRAINT "OrderItemInventory_usage_check" TO "OrderItemInventory_quantityPerUnit_check";--> statement-breakpoint
ALTER TABLE "VariantInventory" RENAME CONSTRAINT "VariantInventory_usage_check" TO "VariantInventory_quantityPerUnit_check";--> statement-breakpoint
ALTER INDEX "VariantInventory_inventoryId_usage_idx" RENAME TO "VariantInventory_inventoryId_quantityPerUnit_idx";
