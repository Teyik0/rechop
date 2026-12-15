ALTER TABLE "Order" ADD COLUMN "currency" "Currency";--> statement-breakpoint
UPDATE "Order" SET "currency" = "Store"."currency" FROM "Store" WHERE "Store"."id" = "Order"."storeId";--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "currency" SET NOT NULL;
