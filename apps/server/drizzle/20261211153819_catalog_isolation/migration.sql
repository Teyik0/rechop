SET CONSTRAINTS ALL IMMEDIATE;--> statement-breakpoint
SELECT set_config('app.organization_id', (SELECT "id" FROM "organization" WHERE "slug" = 'spice-world'), true);--> statement-breakpoint
ALTER TABLE "Attribute" DROP CONSTRAINT "Attribute_categoryId_fkey";--> statement-breakpoint
ALTER TABLE "AttributeValue" DROP CONSTRAINT "AttributeValue_attributeId_fkey";--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" DROP CONSTRAINT "_AttributeValueToProductVariant_A_fkey";--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" DROP CONSTRAINT "_AttributeValueToProductVariant_B_fkey";--> statement-breakpoint
ALTER TABLE "Category" DROP CONSTRAINT "Category_imageId_fkey";--> statement-breakpoint
ALTER TABLE "CollectionProduct" DROP CONSTRAINT "CollectionProduct_collectionId_Collection_id_fkey";--> statement-breakpoint
ALTER TABLE "CollectionProduct" DROP CONSTRAINT "CollectionProduct_productId_Product_id_fkey";--> statement-breakpoint
ALTER TABLE "Comment" DROP CONSTRAINT "Comment_productId_fkey";--> statement-breakpoint
ALTER TABLE "Image" DROP CONSTRAINT "Image_productId_fkey";--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_productId_fkey";--> statement-breakpoint
ALTER TABLE "Product" DROP CONSTRAINT "Product_categoryId_fkey";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_productId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_variantId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_productId_fkey";--> statement-breakpoint
ALTER TABLE "VariantInventory" DROP CONSTRAINT "VariantInventory_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "ProductListing" DROP CONSTRAINT "ProductListing_productId_fkey";--> statement-breakpoint
ALTER TABLE "AttributeTranslation" DROP CONSTRAINT "AttributeTranslation_attributeId_fkey";--> statement-breakpoint
ALTER TABLE "AttributeTranslation" DROP CONSTRAINT "AttributeTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" DROP CONSTRAINT "AttributeValueTranslation_attributeValueId_fkey";--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" DROP CONSTRAINT "AttributeValueTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "CategoryTranslation" DROP CONSTRAINT "CategoryTranslation_categoryId_fkey";--> statement-breakpoint
ALTER TABLE "CategoryTranslation" DROP CONSTRAINT "CategoryTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "CollectionTranslation" DROP CONSTRAINT "CollectionTranslation_collectionId_fkey";--> statement-breakpoint
ALTER TABLE "CollectionTranslation" DROP CONSTRAINT "CollectionTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "Order" DROP CONSTRAINT "Order_locale_fkey";--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" DROP CONSTRAINT "ProductSlugRedirect_productId_fkey";--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" DROP CONSTRAINT "ProductSlugRedirect_locale_fkey";--> statement-breakpoint
ALTER TABLE "ProductTranslation" DROP CONSTRAINT "ProductTranslation_productId_fkey";--> statement-breakpoint
ALTER TABLE "ProductTranslation" DROP CONSTRAINT "ProductTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_slotId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_componentVariantId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_componentProductId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_inventoryId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlot" DROP CONSTRAINT "BundleSlot_bundleVariantId_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlot" DROP CONSTRAINT "BundleSlot_bundleProductId_fkey";--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" DROP CONSTRAINT "BundleVariantTranslation_variantId_fkey";--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" DROP CONSTRAINT "BundleVariantTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "BundleSlotOption" DROP CONSTRAINT "BundleSlotOption_collectionId_fkey";--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" DROP CONSTRAINT "BundleVariantTranslation_productId_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTranslation" DROP CONSTRAINT "DiscountTranslation_discountId_fkey";--> statement-breakpoint
ALTER TABLE "DiscountTranslation" DROP CONSTRAINT "DiscountTranslation_locale_fkey";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_readyStockId_fkey";--> statement-breakpoint
ALTER TABLE "StoreLocale" DROP CONSTRAINT "StoreLocale_locale_fkey";--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_productId_name_key";--> statement-breakpoint
ALTER TABLE "Inventory" DROP CONSTRAINT "Inventory_id_productId_key";--> statement-breakpoint
DROP INDEX "Attribute_id_categoryId_key";--> statement-breakpoint
DROP INDEX "AttributeValue_id_attributeId_key";--> statement-breakpoint
DROP INDEX "CategoryTranslation_locale_name_key";--> statement-breakpoint
DROP INDEX "Collection_handle_key";--> statement-breakpoint
DROP INDEX "Inventory_urgency_name_id_idx";--> statement-breakpoint
DROP INDEX "Inventory_selling_urgency_name_id_idx";--> statement-breakpoint
DROP INDEX "Locale_code_searchConfig_key";--> statement-breakpoint
DROP INDEX "Locale_isDefault_key";--> statement-breakpoint
DROP INDEX "Locale_code_enabled_key";--> statement-breakpoint
DROP INDEX "Order_locale_idx";--> statement-breakpoint
DROP INDEX "ProductListing_priceMin_productId_idx";--> statement-breakpoint
DROP INDEX "ProductListing_priceMax_productId_idx";--> statement-breakpoint
DROP INDEX "ProductListing_stock_productId_idx";--> statement-breakpoint
DROP INDEX "ProductListing_stockRatio_productId_idx";--> statement-breakpoint
DROP INDEX "ProductListing_stockRatio_desc_productId_idx";--> statement-breakpoint
DROP INDEX "Product_createdAt_id_idx";--> statement-breakpoint
DROP INDEX "Product_updatedAt_id_idx";--> statement-breakpoint
DROP INDEX "ProductTranslation_locale_name_key";--> statement-breakpoint
DROP INDEX "ProductTranslation_locale_slug_key";--> statement-breakpoint
DROP INDEX "ProductVariant_sku_key";--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" DROP CONSTRAINT "ProductSlugRedirect_pkey";--> statement-breakpoint
ALTER TABLE "Locale" DROP CONSTRAINT "Locale_pkey";--> statement-breakpoint
ALTER TABLE "Attribute" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "AttributeValue" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Category" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Collection" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Comment" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Image" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Inventory" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "Locale" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductListing" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '');--> statement-breakpoint
ALTER TABLE "Product" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD COLUMN "organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD CONSTRAINT "ProductSlugRedirect_pkey" PRIMARY KEY("organizationId","locale","slug");--> statement-breakpoint
ALTER TABLE "Locale" ADD CONSTRAINT "Locale_pkey" PRIMARY KEY("organizationId","code");--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_id_organizationId_key" UNIQUE("id","organizationId");--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_id_organizationId_key" UNIQUE("id","organizationId");--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_organizationId_productId_name_key" UNIQUE NULLS NOT DISTINCT("organizationId","productId","name");--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_id_organizationId_key" UNIQUE("id","organizationId");--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_id_productId_organizationId_key" UNIQUE("id","productId","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Attribute_id_categoryId_organizationId_key" ON "Attribute" ("id","categoryId","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Attribute_id_organizationId_key" ON "Attribute" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "AttributeValue_id_attributeId_organizationId_key" ON "AttributeValue" ("id","attributeId","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "AttributeValue_id_organizationId_key" ON "AttributeValue" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Category_organizationId_id_key" ON "Category" ("organizationId","id");--> statement-breakpoint
CREATE UNIQUE INDEX "CategoryTranslation_organizationId_locale_name_key" ON "CategoryTranslation" ("organizationId","locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "Collection_organizationId_handle_key" ON "Collection" ("organizationId","handle");--> statement-breakpoint
CREATE UNIQUE INDEX "Collection_id_organizationId_key" ON "Collection" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Image_id_organizationId_key" ON "Image" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Inventory_organizationId_urgency_name_id_idx" ON "Inventory" ("organizationId","urgency","name","id");--> statement-breakpoint
CREATE INDEX "Inventory_organizationId_selling_urgency_name_id_idx" ON "Inventory" ("organizationId","c_selling","urgency","name","id");--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_organizationId_code_searchConfig_key" ON "Locale" ("organizationId","code","searchConfig");--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_organizationId_code_enabled_key" ON "Locale" ("organizationId","code","enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_organizationId_isDefault_key" ON "Locale" ("organizationId") WHERE "isDefault";--> statement-breakpoint
CREATE INDEX "Order_organizationId_locale_idx" ON "Order" ("organizationId","locale");--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_priceMin_productId_idx" ON "ProductListing" ("organizationId","priceMin","productId");--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_priceMax_productId_idx" ON "ProductListing" ("organizationId","priceMax","productId");--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_stockRatio_productId_idx" ON "ProductListing" ("organizationId","stockRatio","productId");--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_stockRatio_desc_productId_idx" ON "ProductListing" ("organizationId","stockRatio" DESC NULLS LAST,"productId" DESC);--> statement-breakpoint
CREATE INDEX "ProductListing_organizationId_stock_productId_idx" ON "ProductListing" ("organizationId","stockState","stockDimension","totalStock","productId");--> statement-breakpoint
CREATE UNIQUE INDEX "Product_id_organizationId_key" ON "Product" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Product_id_kind_organizationId_key" ON "Product" ("id","kind","organizationId");--> statement-breakpoint
CREATE INDEX "Product_organizationId_createdAt_id_idx" ON "Product" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE INDEX "Product_organizationId_updatedAt_id_idx" ON "Product" ("organizationId","updatedAt","id");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductTranslation_organizationId_locale_name_key" ON "ProductTranslation" ("organizationId","locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductTranslation_organizationId_locale_slug_key" ON "ProductTranslation" ("organizationId","locale","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductVariant_organizationId_sku_key" ON "ProductVariant" ("organizationId","sku");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductVariant_id_organizationId_key" ON "ProductVariant" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductVariant_id_productId_organizationId_key" ON "ProductVariant" ("id","productId","organizationId");--> statement-breakpoint
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Image" ADD CONSTRAINT "Image_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Locale" ADD CONSTRAINT "Locale_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Attribute" ADD CONSTRAINT "Attribute_categoryId_fkey" FOREIGN KEY ("categoryId","organizationId") REFERENCES "Category"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValue" ADD CONSTRAINT "AttributeValue_attributeId_fkey" FOREIGN KEY ("attributeId","organizationId") REFERENCES "Attribute"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ADD CONSTRAINT "_AttributeValueToProductVariant_A_fkey" FOREIGN KEY ("A","organizationId") REFERENCES "AttributeValue"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ADD CONSTRAINT "_AttributeValueToProductVariant_B_fkey" FOREIGN KEY ("B","organizationId") REFERENCES "ProductVariant"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Category" ADD CONSTRAINT "Category_imageId_fkey" FOREIGN KEY ("imageId","organizationId") REFERENCES "Image"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ADD CONSTRAINT "CollectionProduct_collectionId_Collection_id_fkey" FOREIGN KEY ("collectionId","organizationId") REFERENCES "Collection"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ADD CONSTRAINT "CollectionProduct_productId_Product_id_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Image" ADD CONSTRAINT "Image_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId","organizationId") REFERENCES "Category"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_variantId_fkey" FOREIGN KEY ("variantId","productId","organizationId") REFERENCES "ProductVariant"("id","productId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "VariantInventory" ADD CONSTRAINT "VariantInventory_inventoryId_fkey" FOREIGN KEY ("inventoryId","organizationId") REFERENCES "Inventory"("id","organizationId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductListing" ADD CONSTRAINT "ProductListing_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ADD CONSTRAINT "AttributeTranslation_attributeId_fkey" FOREIGN KEY ("attributeId","c_categoryId","organizationId") REFERENCES "Attribute"("id","categoryId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ADD CONSTRAINT "AttributeTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ADD CONSTRAINT "AttributeValueTranslation_attributeValueId_fkey" FOREIGN KEY ("attributeValueId","c_attributeId","organizationId") REFERENCES "AttributeValue"("id","attributeId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ADD CONSTRAINT "AttributeValueTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ADD CONSTRAINT "CategoryTranslation_categoryId_fkey" FOREIGN KEY ("categoryId","organizationId") REFERENCES "Category"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ADD CONSTRAINT "CategoryTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ADD CONSTRAINT "CollectionTranslation_collectionId_fkey" FOREIGN KEY ("collectionId","organizationId") REFERENCES "Collection"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ADD CONSTRAINT "CollectionTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD CONSTRAINT "ProductSlugRedirect_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD CONSTRAINT "ProductSlugRedirect_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ADD CONSTRAINT "ProductTranslation_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ADD CONSTRAINT "ProductTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale","c_searchConfig") REFERENCES "Locale"("organizationId","code","searchConfig") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_slotId_fkey" FOREIGN KEY ("slotId","organizationId") REFERENCES "BundleSlot"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_componentVariantId_fkey" FOREIGN KEY ("componentVariantId","componentProductId","organizationId") REFERENCES "ProductVariant"("id","productId","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_componentProductId_fkey" FOREIGN KEY ("componentProductId","componentKind","organizationId") REFERENCES "Product"("id","kind","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_inventoryId_fkey" FOREIGN KEY ("inventoryId","organizationId") REFERENCES "Inventory"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_bundleVariantId_fkey" FOREIGN KEY ("bundleVariantId","bundleProductId","organizationId") REFERENCES "ProductVariant"("id","productId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlot" ADD CONSTRAINT "BundleSlot_bundleProductId_fkey" FOREIGN KEY ("bundleProductId","bundleKind","organizationId") REFERENCES "Product"("id","kind","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_variantId_fkey" FOREIGN KEY ("variantId","productId","organizationId") REFERENCES "ProductVariant"("id","productId","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ADD CONSTRAINT "BundleSlotOption_collectionId_fkey" FOREIGN KEY ("collectionId","organizationId") REFERENCES "Collection"("id","organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ADD CONSTRAINT "BundleVariantTranslation_productId_fkey" FOREIGN KEY ("productId","bundleKind","organizationId") REFERENCES "Product"("id","kind","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ADD CONSTRAINT "DiscountTranslation_discountId_fkey" FOREIGN KEY ("discountId","organizationId") REFERENCES "Discount"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ADD CONSTRAINT "DiscountTranslation_locale_fkey" FOREIGN KEY ("organizationId","locale") REFERENCES "Locale"("organizationId","code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_readyStockId_fkey" FOREIGN KEY ("readyStockId","productId","organizationId") REFERENCES "Inventory"("id","productId","organizationId");--> statement-breakpoint
ALTER TABLE "StoreLocale" ADD CONSTRAINT "StoreLocale_locale_fkey" FOREIGN KEY ("organizationId","locale","c_localeLive") REFERENCES "Locale"("organizationId","code","enabled") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Attribute" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "AttributeValue" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "_AttributeValueToProductVariant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Category" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CollectionProduct" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Collection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Comment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Image" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Inventory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Product" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ProductVariant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "VariantInventory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ProductListing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Locale" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "BundleSlotOption" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "BundleSlot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "BundleVariantTranslation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "StoreDomain" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "StoreLocale" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Store" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant" ON "Attribute" AS PERMISSIVE FOR ALL TO public USING ("Attribute"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "AttributeTranslation" AS PERMISSIVE FOR ALL TO public USING ("AttributeTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "AttributeValue" AS PERMISSIVE FOR ALL TO public USING ("AttributeValue"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "_AttributeValueToProductVariant" AS PERMISSIVE FOR ALL TO public USING ("_AttributeValueToProductVariant"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "AttributeValueTranslation" AS PERMISSIVE FOR ALL TO public USING ("AttributeValueTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "BundleSlotOption" AS PERMISSIVE FOR ALL TO public USING ("BundleSlotOption"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "BundleSlot" AS PERMISSIVE FOR ALL TO public USING ("BundleSlot"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "BundleVariantTranslation" AS PERMISSIVE FOR ALL TO public USING ("BundleVariantTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Category" AS PERMISSIVE FOR ALL TO public USING ("Category"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CategoryTranslation" AS PERMISSIVE FOR ALL TO public USING ("CategoryTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CollectionProduct" AS PERMISSIVE FOR ALL TO public USING ("CollectionProduct"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Collection" AS PERMISSIVE FOR ALL TO public USING ("Collection"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "CollectionTranslation" AS PERMISSIVE FOR ALL TO public USING ("CollectionTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Comment" AS PERMISSIVE FOR ALL TO public USING ("Comment"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Image" AS PERMISSIVE FOR ALL TO public USING ("Image"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Inventory" AS PERMISSIVE FOR ALL TO public USING ("Inventory"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Locale" AS PERMISSIVE FOR ALL TO public USING ("Locale"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "ProductListing" AS PERMISSIVE FOR ALL TO public USING ("ProductListing"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "ProductSlugRedirect" AS PERMISSIVE FOR ALL TO public USING ("ProductSlugRedirect"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Product" AS PERMISSIVE FOR ALL TO public USING ("Product"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "ProductTranslation" AS PERMISSIVE FOR ALL TO public USING ("ProductTranslation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "ProductVariant" AS PERMISSIVE FOR ALL TO public USING ("ProductVariant"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreDomain" AS PERMISSIVE FOR ALL TO public USING ("StoreDomain"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreLocale" AS PERMISSIVE FOR ALL TO public USING ("StoreLocale"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Store" AS PERMISSIVE FOR ALL TO public USING ("Store"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "VariantInventory" AS PERMISSIVE FOR ALL TO public USING ("VariantInventory"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
DO $$ BEGIN
  CREATE ROLE rechop_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO rechop_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rechop_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rechop_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rechop_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO rechop_app;--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON "StoreDomain" FROM rechop_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_shop(uuid) TO rechop_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION host_store(text) TO rechop_app;--> statement-breakpoint
CREATE FUNCTION referenced_image_keys(keys text[]) RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "key" FROM "Image" CROSS JOIN LATERAL unnest(ARRAY["keyThumb", "keyMedium", "keyLarge"]) AS "key"
        WHERE ("keyThumb" = ANY (keys) OR "keyMedium" = ANY (keys) OR "keyLarge" = ANY (keys)) AND "key" = ANY (keys) $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION referenced_image_keys(text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION referenced_image_keys(text[]) TO rechop_app;--> statement-breakpoint
SELECT set_config('app.organization_id', '', true);
