ALTER TABLE "ProductVariant" ADD COLUMN "readyStockId" uuid;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_id_productId_key" UNIQUE("id","productId");--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_readyStockId_key" UNIQUE("readyStockId");--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_readyStockId_fkey" FOREIGN KEY ("readyStockId","productId") REFERENCES "Inventory"("id","productId");