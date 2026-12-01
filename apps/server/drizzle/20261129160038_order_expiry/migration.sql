DROP INDEX "OrderItemInventory_orderItemId_idx";--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "expiresAt" timestamp(3) with time zone;--> statement-breakpoint
UPDATE "Order" SET "expiresAt" = "createdAt" + interval '35 minutes';--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "expiresAt" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_inventoryId_key" UNIQUE("orderItemId","inventoryId");--> statement-breakpoint
CREATE INDEX "Order_expiresAt_pending_idx" ON "Order" ("expiresAt") WHERE "status" = 'PENDING';--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_usage_check" CHECK ("usage" between 1 and 1000000000000);