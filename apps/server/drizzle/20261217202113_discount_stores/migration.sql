CREATE TABLE "DiscountAmount" (
	"discountId" uuid,
	"currency" "Currency",
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"value" integer,
	"minSubtotal" integer NOT NULL,
	CONSTRAINT "DiscountAmount_pkey" PRIMARY KEY("discountId","currency"),
	CONSTRAINT "DiscountAmount_value_check" CHECK ("value" > 0),
	CONSTRAINT "DiscountAmount_minSubtotal_check" CHECK ("minSubtotal" >= 0)
);
--> statement-breakpoint
ALTER TABLE "DiscountAmount" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "DiscountStore" (
	"discountId" uuid,
	"storeId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	CONSTRAINT "DiscountStore_pkey" PRIMARY KEY("discountId","storeId")
);
--> statement-breakpoint
ALTER TABLE "DiscountStore" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "DiscountAmount" ("discountId", "currency", "organizationId", "value", "minSubtotal")
  SELECT "id", 'EUR', "organizationId", CASE WHEN "kind" IN ('AMOUNT', 'FIXED_PRICE') THEN "value" END, "minSubtotal"
  FROM "Discount"
  WHERE "kind" IN ('AMOUNT', 'FIXED_PRICE') OR "minSubtotal" > 0;--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_value_check";--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_minSubtotal_check";--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_type_check";--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_gift_check";--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_fixedPrice_check";--> statement-breakpoint
ALTER TABLE "Discount" RENAME COLUMN "value" TO "percent";--> statement-breakpoint
UPDATE "Discount" SET "percent" = NULL WHERE "kind" IN ('AMOUNT', 'FIXED_PRICE');--> statement-breakpoint
ALTER TABLE "Discount" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "DiscountKind";--> statement-breakpoint
CREATE TYPE "DiscountKind" AS ENUM('PERCENT', 'AMOUNT', 'FIXED_PRICE', 'FREE_SHIPPING', 'BUY_GET');--> statement-breakpoint
ALTER TABLE "Discount" ALTER COLUMN "kind" SET DATA TYPE "DiscountKind" USING (CASE WHEN "type" = 'BUY_GET' THEN 'BUY_GET' ELSE "kind" END)::"DiscountKind";--> statement-breakpoint
ALTER TABLE "Discount" DROP COLUMN "minSubtotal";--> statement-breakpoint
ALTER TABLE "Discount" DROP COLUMN "type";--> statement-breakpoint
CREATE INDEX "DiscountStore_storeId_idx" ON "DiscountStore" ("storeId");--> statement-breakpoint
ALTER TABLE "DiscountAmount" ADD CONSTRAINT "DiscountAmount_discountId_fkey" FOREIGN KEY ("discountId","organizationId") REFERENCES "Discount"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountStore" ADD CONSTRAINT "DiscountStore_discountId_fkey" FOREIGN KEY ("discountId","organizationId") REFERENCES "Discount"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountStore" ADD CONSTRAINT "DiscountStore_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_percent_check" CHECK (case when "kind" in ('PERCENT', 'BUY_GET') then coalesce("percent" between 1 and 100, false) else "percent" is null end);--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_getQuantity_check" CHECK (case "kind" when 'BUY_GET' then coalesce("getQuantity" between 1 and 100, false) else "getQuantity" is null end);--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_gift_check" CHECK (not "gift" or ("kind" = 'BUY_GET' and "percent" = 100));--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_fixedPrice_check" CHECK ("kind" <> 'FIXED_PRICE' or ("appliesTo" = 'ITEMS' and "minQuantity" >= 2));--> statement-breakpoint
CREATE POLICY "tenant" ON "DiscountAmount" AS PERMISSIVE FOR ALL TO public USING ("DiscountAmount"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "DiscountStore" AS PERMISSIVE FOR ALL TO public USING ("DiscountStore"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
DROP TYPE "DiscountType";