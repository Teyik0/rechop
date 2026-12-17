CREATE TYPE "FulfillmentStatus" AS ENUM('PENDING', 'PREPARED', 'SHIPPED', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "Fulfillment" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"orderId" uuid NOT NULL,
	"locationId" uuid NOT NULL,
	"status" "FulfillmentStatus" DEFAULT 'PENDING'::"FulfillmentStatus" NOT NULL,
	"trackingNumber" text,
	"preparedAt" timestamp(3) with time zone,
	"shippedAt" timestamp(3) with time zone,
	"deliveredAt" timestamp(3) with time zone,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "Fulfillment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_locationId_fkey";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_orderItemId_inventoryId_locationId_key";--> statement-breakpoint
DROP INDEX "OrderItemInventory_locationId_idx";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD COLUMN "fulfillmentId" uuid;--> statement-breakpoint
INSERT INTO "Fulfillment" ("id", "organizationId", "orderId", "locationId", "status", "trackingNumber", "preparedAt", "shippedAt", "deliveredAt", "createdAt", "updatedAt")
  SELECT uuidv7(), placed."organizationId", placed."orderId", placed."locationId",
    (CASE
      WHEN placed."status" IN ('PENDING', 'PAID') THEN 'PENDING'
      WHEN placed."status" = 'CANCELLED' THEN 'CANCELLED'
      WHEN placed."shippingStatus" <> 'PENDING' THEN placed."shippingStatus"::text
      WHEN placed."status" = 'FULFILLED' THEN 'PREPARED'
      ELSE 'CANCELLED'
    END)::"FulfillmentStatus",
    placed."trackingNumber", placed."fulfilledAt", placed."shippedAt", placed."deliveredAt", placed."createdAt", placed."updatedAt"
  FROM (
    SELECT o.*, o."id" AS "orderId", coalesce(places."locationId", first."locationId") AS "locationId"
    FROM "Order" o
    JOIN "Store" s ON s."id" = o."storeId"
    LEFT JOIN (
      SELECT DISTINCT i."orderId", taken."locationId"
      FROM "OrderItem" i JOIN "OrderItemInventory" taken ON taken."orderItemId" = i."id"
    ) places ON places."orderId" = o."id"
    LEFT JOIN (
      SELECT DISTINCT ON (pooled."stockPoolId") pooled."stockPoolId", pooled."locationId"
      FROM "StockPoolLocation" pooled
      ORDER BY pooled."stockPoolId", pooled."priority", pooled."locationId"
    ) first ON first."stockPoolId" = s."stockPoolId"
    LEFT JOIN "StockPoolLocation" ranked ON ranked."stockPoolId" = s."stockPoolId" AND ranked."locationId" = places."locationId"
    ORDER BY o."createdAt", o."id", ranked."priority" NULLS LAST, places."locationId"
  ) placed;--> statement-breakpoint
CREATE INDEX "Fulfillment_orderId_status_idx" ON "Fulfillment" ("orderId","status");--> statement-breakpoint
ANALYZE "Fulfillment";--> statement-breakpoint
UPDATE "OrderItemInventory" SET "fulfillmentId" = f."id"
  FROM "OrderItem" i, "Fulfillment" f
  WHERE i."id" = "OrderItemInventory"."orderItemId" AND f."orderId" = i."orderId" AND f."locationId" = "OrderItemInventory"."locationId";--> statement-breakpoint
INSERT INTO "OrderItemInventory" ("id", "organizationId", "orderItemId", "locationId", "fulfillmentId", "quantity")
  SELECT uuidv7(), line."organizationId", line."id", home."locationId", home."id", line."units"
  FROM (
    SELECT i."id", i."orderId", i."organizationId",
      CASE WHEN pack."id" IS NULL THEN i."quantity"
        ELSE i."quantity"::bigint * (pack."quantity" - coalesce(ready."packs", 0)) / pack."quantity"
      END AS "units"
    FROM "OrderItem" i
    LEFT JOIN "OrderItem" pack ON pack."id" = i."parentId"
    LEFT JOIN (
      SELECT taken."orderItemId", sum(taken."quantity") AS "packs" FROM "OrderItemInventory" taken GROUP BY taken."orderItemId"
    ) ready ON ready."orderItemId" = pack."id"
    WHERE NOT EXISTS (SELECT 1 FROM "OrderItemInventory" taken WHERE taken."orderItemId" = i."id")
      AND NOT EXISTS (SELECT 1 FROM "OrderItem" child WHERE child."parentId" = i."id")
  ) line
  JOIN (
    SELECT DISTINCT ON (f."orderId") f."orderId", f."id", f."locationId" FROM "Fulfillment" f ORDER BY f."orderId", f."id"
  ) home ON home."orderId" = line."orderId"
  WHERE line."units" >= 1;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "fulfillmentId" SET NOT NULL;--> statement-breakpoint
DROP INDEX "Order_expiresAt_pending_idx";--> statement-breakpoint
DROP INDEX "Order_userId_discountCodeId_pending_key";--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
UPDATE "Order" SET "status" = 'PAID' WHERE "status" = 'FULFILLED';--> statement-breakpoint
DROP TYPE "OrderStatus";--> statement-breakpoint
CREATE TYPE "OrderStatus" AS ENUM('PENDING', 'PAID', 'CANCELLED', 'REFUNDED');--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "status" SET DATA TYPE "OrderStatus" USING "status"::"OrderStatus";--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "status" SET DEFAULT 'PENDING'::"OrderStatus";--> statement-breakpoint
CREATE INDEX "Order_expiresAt_pending_idx" ON "Order" ("expiresAt") WHERE "status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "Order_userId_discountCodeId_pending_key" ON "Order" ("userId","discountCodeId") WHERE "status" = 'PENDING';--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP COLUMN "locationId";--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "shippingStatus";--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "trackingNumber";--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "fulfilledAt";--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "shippedAt";--> statement-breakpoint
ALTER TABLE "Order" DROP COLUMN "deliveredAt";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_inventoryId_fulfillmentId_key" UNIQUE("orderItemId","inventoryId","fulfillmentId");--> statement-breakpoint
CREATE UNIQUE INDEX "Fulfillment_id_organizationId_key" ON "Fulfillment" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Fulfillment_orderId_locationId_pending_key" ON "Fulfillment" ("orderId","locationId") WHERE "status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "Fulfillment_organizationId_locationId_status_createdAt_idx" ON "Fulfillment" ("organizationId","locationId","status","createdAt");--> statement-breakpoint
CREATE INDEX "OrderItemInventory_fulfillmentId_idx" ON "OrderItemInventory" ("fulfillmentId");--> statement-breakpoint
ALTER TABLE "Fulfillment" ADD CONSTRAINT "Fulfillment_orderId_fkey" FOREIGN KEY ("orderId","organizationId") REFERENCES "Order"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Fulfillment" ADD CONSTRAINT "Fulfillment_locationId_fkey" FOREIGN KEY ("locationId","organizationId") REFERENCES "Location"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_fulfillmentId_fkey" FOREIGN KEY ("fulfillmentId","organizationId") REFERENCES "Fulfillment"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "Fulfillment" AS PERMISSIVE FOR ALL TO public USING ("Fulfillment"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
DROP TYPE "ShippingStatus";