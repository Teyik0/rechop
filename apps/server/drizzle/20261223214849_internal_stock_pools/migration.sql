CREATE OR REPLACE FUNCTION "Organization_stock"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO "Location" ("id", "organizationId", "name") VALUES (uuidv7(), NEW."id", 'Principal');
  RETURN NULL;
END $$;--> statement-breakpoint
DROP TRIGGER "StockPool_limit_check" ON "StockPool";--> statement-breakpoint
DROP FUNCTION "StockPool_limit"();--> statement-breakpoint
DELETE FROM "StockPool" pool
  WHERE NOT EXISTS (SELECT 1 FROM "Store" WHERE "Store"."stockPoolId" = pool."id")
    AND NOT EXISTS (SELECT 1 FROM "Shelf" WHERE "Shelf"."stockPoolId" = pool."id");--> statement-breakpoint
ALTER TABLE "StockPool" DROP CONSTRAINT "StockPool_name_check";--> statement-breakpoint
DROP INDEX "StockPool_organizationId_name_key";--> statement-breakpoint
DROP INDEX "StockPool_organizationId_createdAt_id_idx";--> statement-breakpoint
ALTER TABLE "StockPool" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "StockPool" DROP COLUMN "updatedAt";
