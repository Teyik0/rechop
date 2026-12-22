ALTER TABLE "Order" ADD COLUMN "buyerName" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "buyerEmail" text;--> statement-breakpoint
UPDATE "Order" SET "buyerName" = "user"."name", "buyerEmail" = "user"."email"
  FROM "Customer" JOIN "user" ON "user"."id" = "Customer"."userId"
  WHERE "Customer"."id" = "Order"."customerId";--> statement-breakpoint
-- An order whose account is gone has no buyer to copy: the migration stops here, and nothing of it is kept.
ALTER TABLE "Order" ALTER COLUMN "buyerName" SET NOT NULL, ALTER COLUMN "buyerEmail" SET NOT NULL;
