CREATE TABLE "BundleOptionPrice" (
	"priceListId" uuid,
	"optionId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "BundleOptionPrice_pkey" PRIMARY KEY("priceListId","optionId"),
	CONSTRAINT "BundleOptionPrice_amount_check" CHECK ("amount" between 0 and 99999999)
);
--> statement-breakpoint
ALTER TABLE "BundleOptionPrice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_id_organizationId_key" UNIQUE("id","organizationId");--> statement-breakpoint
CREATE INDEX "BundleOptionPrice_optionId_idx" ON "BundleOptionPrice" ("optionId");--> statement-breakpoint
ALTER TABLE "BundleOptionPrice" ADD CONSTRAINT "BundleOptionPrice_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleOptionPrice" ADD CONSTRAINT "BundleOptionPrice_optionId_fkey" FOREIGN KEY ("optionId","organizationId") REFERENCES "BundleSlotOption"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
UPDATE "Price" price
SET amount = price.amount + fixed.extra
FROM (
  SELECT slot."bundleVariantId", sum(option."priceDelta" * slot.quantity) AS extra
  FROM "BundleSlot" slot
  JOIN "BundleSlotOption" option ON option."slotId" = slot.id
  WHERE option."collectionId" IS NULL
    AND (SELECT count(*) FROM "BundleSlotOption" other WHERE other."slotId" = slot.id) = 1
  GROUP BY slot."bundleVariantId"
  HAVING sum(option."priceDelta") > 0
) fixed
WHERE price."variantId" = fixed."bundleVariantId";--> statement-breakpoint
INSERT INTO "BundleOptionPrice" ("priceListId", "optionId", "organizationId", "amount")
SELECT price."priceListId", option.id, option."organizationId", option."priceDelta"
FROM "BundleSlotOption" option
JOIN "BundleSlot" slot ON slot.id = option."slotId"
JOIN "Price" price ON price."variantId" = slot."bundleVariantId"
WHERE option."priceDelta" > 0
  AND (
    option."collectionId" IS NOT NULL
    OR (SELECT count(*) FROM "BundleSlotOption" other WHERE other."slotId" = slot.id) > 1
  );--> statement-breakpoint
UPDATE "ProductListing" listing
SET "variantCount" = shown.variants, "stockState" = shown.state::"StockState"
FROM (
  SELECT "productId", count(*) AS variants,
    CASE WHEN NOT bool_or(sellable) THEN 'out' WHEN bool_or(NOT sellable OR low) THEN 'low' ELSE 'in' END AS state
  FROM (
    SELECT variant.id, variant."productId",
      coalesce(bool_and(stock."c_onHand" - stock."c_reserved" >= drawn."quantityPerUnit"), true) AS sellable,
      coalesce(bool_or(stock."c_onHand" - stock."c_reserved" <= stock."lowStockAt") FILTER (WHERE stock."productId" = variant."productId"), false) AS low
    FROM "ProductVariant" variant
    LEFT JOIN "VariantInventory" drawn ON drawn."variantId" = variant.id
    LEFT JOIN "Inventory" stock ON stock.id = drawn."inventoryId"
    WHERE variant."productId" IN (SELECT "productId" FROM "ProductVariant" WHERE "bundleOnly")
    GROUP BY variant.id
  ) states
  GROUP BY "productId"
) shown
WHERE listing."productId" = shown."productId";--> statement-breakpoint
DELETE FROM "Price" WHERE "variantId" IN (SELECT id FROM "ProductVariant" WHERE "bundleOnly");--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_priceDelta_check";--> statement-breakpoint
DROP INDEX "ProductVariant_bundleOnly_productId_idx";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP COLUMN "bundleOnly";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP COLUMN "priceDelta";--> statement-breakpoint
CREATE POLICY "tenant" ON "BundleOptionPrice" AS PERMISSIVE FOR ALL TO public USING ("BundleOptionPrice"."organizationId" = (select current_setting('app.organization_id', true)));