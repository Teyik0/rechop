ALTER TABLE "Order" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "Order" SET "number" = numbered."number" FROM (SELECT "id", 1000 + row_number() OVER (ORDER BY "createdAt", "id") AS "number" FROM "Order") AS numbered WHERE numbered."id" = "Order"."id";--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "number" ADD GENERATED ALWAYS AS IDENTITY (sequence name "Order_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1001 CACHE 1);--> statement-breakpoint
SELECT setval('"Order_number_seq"', (SELECT greatest(coalesce(max("number"), 0), 1000) FROM "Order"));--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "paidAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "fulfilledAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "shippedAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "deliveredAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "closedAt" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "OrderItem" DROP COLUMN "productImage";--> statement-breakpoint
CREATE UNIQUE INDEX "Order_number_key" ON "Order" ("number");