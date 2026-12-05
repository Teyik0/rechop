CREATE EXTENSION IF NOT EXISTS btree_gin;--> statement-breakpoint
CREATE TABLE "AttributeTranslation" (
	"attributeId" uuid,
	"categoryId" uuid NOT NULL,
	"locale" text,
	"name" text NOT NULL,
	CONSTRAINT "AttributeTranslation_pkey" PRIMARY KEY("attributeId","locale")
);
--> statement-breakpoint
CREATE TABLE "AttributeValueTranslation" (
	"attributeValueId" uuid,
	"attributeId" uuid NOT NULL,
	"locale" text,
	"value" text NOT NULL,
	CONSTRAINT "AttributeValueTranslation_pkey" PRIMARY KEY("attributeValueId","locale")
);
--> statement-breakpoint
CREATE TABLE "CategoryTranslation" (
	"categoryId" uuid,
	"locale" text,
	"name" text NOT NULL,
	CONSTRAINT "CategoryTranslation_pkey" PRIMARY KEY("categoryId","locale")
);
--> statement-breakpoint
CREATE TABLE "CollectionTranslation" (
	"collectionId" uuid,
	"locale" text,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "CollectionTranslation_pkey" PRIMARY KEY("collectionId","locale")
);
--> statement-breakpoint
CREATE TABLE "Locale" (
	"code" text PRIMARY KEY,
	"searchConfig" regconfig NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"isDefault" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Locale_default_enabled_check" CHECK (not "isDefault" or "enabled")
);
--> statement-breakpoint
CREATE TABLE "ProductSlugRedirect" (
	"locale" text,
	"slug" text,
	"productId" uuid NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "ProductSlugRedirect_pkey" PRIMARY KEY("locale","slug")
);
--> statement-breakpoint
CREATE TABLE "ProductTranslation" (
	"productId" uuid,
	"locale" text,
	"c_searchConfig" regconfig NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text NOT NULL,
	"searchVector" tsvector GENERATED ALWAYS AS (setweight(to_tsvector("ProductTranslation"."c_searchConfig", "ProductTranslation"."name"), 'A') || setweight(to_tsvector("ProductTranslation"."c_searchConfig", "ProductTranslation"."description"), 'B')) STORED,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "ProductTranslation_pkey" PRIMARY KEY("productId","locale")
);
--> statement-breakpoint
LOCK TABLE "Product", "Category", "Attribute", "AttributeValue", "Collection" IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
INSERT INTO "Locale" ("code", "searchConfig", "enabled", "isDefault") VALUES ('fr', 'french', true, true);--> statement-breakpoint
INSERT INTO "ProductTranslation" ("productId", "locale", "c_searchConfig", "name", "slug", "description") SELECT "id", 'fr', 'french', "name", "slug", "description" FROM "Product";--> statement-breakpoint
INSERT INTO "CategoryTranslation" ("categoryId", "locale", "name") SELECT "id", 'fr', "name" FROM "Category";--> statement-breakpoint
INSERT INTO "AttributeTranslation" ("attributeId", "categoryId", "locale", "name") SELECT "id", "categoryId", 'fr', "name" FROM "Attribute";--> statement-breakpoint
INSERT INTO "AttributeValueTranslation" ("attributeValueId", "attributeId", "locale", "value") SELECT "id", "attributeId", 'fr', "value" FROM "AttributeValue";--> statement-breakpoint
INSERT INTO "CollectionTranslation" ("collectionId", "locale", "handle", "name") SELECT "id", 'fr', "handle", "name" FROM "Collection";--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "locale" text NOT NULL DEFAULT 'fr';--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "locale" DROP DEFAULT;--> statement-breakpoint
DROP INDEX "Attribute_categoryId_name_key";--> statement-breakpoint
DROP INDEX "AttributeValue_attributeId_value_key";--> statement-breakpoint
DROP INDEX "Category_name_key";--> statement-breakpoint
DROP INDEX "Collection_handle_key";--> statement-breakpoint
DROP INDEX "Product_name_key";--> statement-breakpoint
DROP INDEX "Product_slug_key";--> statement-breakpoint
DROP INDEX "Product_name_trgm_idx";--> statement-breakpoint
DROP INDEX "Product_nameSearch_idx";--> statement-breakpoint
ALTER TABLE "Attribute" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "AttributeValue" DROP COLUMN "value";--> statement-breakpoint
ALTER TABLE "Category" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "Collection" DROP COLUMN "handle";--> statement-breakpoint
ALTER TABLE "Collection" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "nameSearch";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "slug";--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "description";--> statement-breakpoint
CREATE UNIQUE INDEX "Attribute_id_categoryId_key" ON "Attribute" ("id","categoryId");--> statement-breakpoint
CREATE UNIQUE INDEX "AttributeTranslation_categoryId_locale_name_key" ON "AttributeTranslation" ("categoryId","locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "AttributeValue_id_attributeId_key" ON "AttributeValue" ("id","attributeId");--> statement-breakpoint
CREATE UNIQUE INDEX "AttributeValueTranslation_attributeId_locale_value_key" ON "AttributeValueTranslation" ("attributeId","locale","value");--> statement-breakpoint
CREATE UNIQUE INDEX "CategoryTranslation_locale_name_key" ON "CategoryTranslation" ("locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "CollectionTranslation_locale_handle_key" ON "CollectionTranslation" ("locale","handle");--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_code_searchConfig_key" ON "Locale" ("code","searchConfig");--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_isDefault_key" ON "Locale" ("isDefault") WHERE "isDefault";--> statement-breakpoint
CREATE INDEX "ProductSlugRedirect_productId_idx" ON "ProductSlugRedirect" ("productId");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductTranslation_locale_name_key" ON "ProductTranslation" ("locale","name");--> statement-breakpoint
CREATE UNIQUE INDEX "ProductTranslation_locale_slug_key" ON "ProductTranslation" ("locale","slug");--> statement-breakpoint
CREATE INDEX "ProductTranslation_locale_search_idx" ON "ProductTranslation" USING gin ("locale","searchVector");--> statement-breakpoint
CREATE INDEX "ProductTranslation_name_trgm_idx" ON "ProductTranslation" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ADD CONSTRAINT "AttributeTranslation_attributeId_fkey" FOREIGN KEY ("attributeId","categoryId") REFERENCES "Attribute"("id","categoryId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeTranslation" ADD CONSTRAINT "AttributeTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ADD CONSTRAINT "AttributeValueTranslation_attributeValueId_fkey" FOREIGN KEY ("attributeValueId","attributeId") REFERENCES "AttributeValue"("id","attributeId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "AttributeValueTranslation" ADD CONSTRAINT "AttributeValueTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ADD CONSTRAINT "CategoryTranslation_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CategoryTranslation" ADD CONSTRAINT "CategoryTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ADD CONSTRAINT "CollectionTranslation_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CollectionTranslation" ADD CONSTRAINT "CollectionTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD CONSTRAINT "ProductSlugRedirect_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductSlugRedirect" ADD CONSTRAINT "ProductSlugRedirect_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ADD CONSTRAINT "ProductTranslation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ProductTranslation" ADD CONSTRAINT "ProductTranslation_locale_fkey" FOREIGN KEY ("locale","c_searchConfig") REFERENCES "Locale"("code","searchConfig") ON DELETE RESTRICT ON UPDATE CASCADE;