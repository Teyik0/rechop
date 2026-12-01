ALTER TABLE "OrderItem" ALTER COLUMN "productId" DROP NOT NULL;--> statement-breakpoint
UPDATE "OrderItem" SET "productId" = NULL WHERE NOT EXISTS (SELECT 1 FROM "Product" WHERE "Product"."id" = "OrderItem"."productId");--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
