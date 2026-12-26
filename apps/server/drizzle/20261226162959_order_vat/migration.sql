CREATE TYPE "TaxScheme" AS ENUM('DOMESTIC', 'FRANCHISE', 'EXPORT');--> statement-breakpoint
ALTER TABLE "Category" ADD COLUMN "defaultTaxRate" integer DEFAULT 2000 NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "taxRate" integer;--> statement-breakpoint
-- Until now no store of a merchant that charges VAT could sell: every order was without VAT.
ALTER TABLE "Order" ADD COLUMN "taxScheme" "TaxScheme" DEFAULT 'FRANCHISE' NOT NULL;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "taxScheme" DROP DEFAULT;--> statement-breakpoint
UPDATE "OrderItem" SET "taxRate" = 0 WHERE "parentId" IS NULL;--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "taxRate" integer DEFAULT 2000;--> statement-breakpoint
ALTER TABLE "Category" ADD CONSTRAINT "Category_defaultTaxRate_check" CHECK ("defaultTaxRate" in (210, 550, 1000, 2000));--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_taxRate_check" CHECK ("taxRate" in (0, 210, 550, 1000, 2000));--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_tax_check" CHECK ("taxAmount" between 0 and "totalAmount" and ("taxScheme" = 'DOMESTIC' or "taxAmount" = 0));--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_taxRate_check" CHECK (case when "taxRate" is null then "kind" = 'BUNDLE' else "taxRate" in (210, 550, 1000, 2000) end);--> statement-breakpoint
-- Spices are food: 5.5 %. The packs of the shop keep 20 %, the safest rate, until someone sets theirs.
UPDATE "Category" SET "defaultTaxRate" = 550
  FROM "CategoryTranslation", "organization"
  WHERE "CategoryTranslation"."categoryId" = "Category"."id"
    AND "CategoryTranslation"."locale" = 'fr'
    AND "CategoryTranslation"."name" IN ('graines et épices entières', 'herbes séchées', 'mélanges', 'épices', 'épices moulues', 'épices précieuses')
    AND "organization"."id" = "Category"."organizationId"
    AND "organization"."slug" = 'spice-world';--> statement-breakpoint
UPDATE "Product" SET "taxRate" = "Category"."defaultTaxRate"
  FROM "Category"
  WHERE "Category"."id" = "Product"."categoryId"
    AND "Category"."defaultTaxRate" <> "Product"."taxRate";
