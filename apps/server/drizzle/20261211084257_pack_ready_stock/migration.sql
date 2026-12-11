ALTER TABLE "OrderItemInventory" RENAME COLUMN "quantityPerUnit" TO "quantity";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" RENAME CONSTRAINT "OrderItemInventory_quantityPerUnit_check" TO "OrderItemInventory_quantity_check";--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD COLUMN "readyStockId" uuid;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_id_productId_key" UNIQUE("id","productId");--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_readyStockId_key" UNIQUE("readyStockId");--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_readyStockId_fkey" FOREIGN KEY ("readyStockId","productId") REFERENCES "Inventory"("id","productId");--> statement-breakpoint
UPDATE "OrderItemInventory" SET "quantity" = "OrderItemInventory"."quantity" * "OrderItem"."quantity" FROM "OrderItem" WHERE "OrderItem"."id" = "OrderItemInventory"."orderItemId";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_quantity_check", ADD CONSTRAINT "OrderItemInventory_quantity_check" CHECK ("quantity" >= 1);