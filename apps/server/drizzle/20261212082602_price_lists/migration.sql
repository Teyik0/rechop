ALTER TYPE "Currency" ADD VALUE 'GBP';--> statement-breakpoint
ALTER TYPE "Currency" ADD VALUE 'USD';--> statement-breakpoint
ALTER TYPE "Currency" ADD VALUE 'CHF';--> statement-breakpoint
CREATE TABLE "PriceList" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"currency" "Currency" NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "PriceList_name_check" CHECK (char_length("name") between 1 and 100)
);--> statement-breakpoint
ALTER TABLE "PriceList" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "Price" (
	"priceListId" uuid,
	"variantId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "Price_pkey" PRIMARY KEY("priceListId","variantId"),
	CONSTRAINT "Price_amount_check" CHECK ("amount" between 0 and 99999999)
);--> statement-breakpoint
ALTER TABLE "Price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "PriceListListing" (
	"priceListId" uuid,
	"productId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"stockState" "StockState" NOT NULL,
	"variantCount" integer NOT NULL,
	"priceMin" integer NOT NULL,
	"priceMax" integer NOT NULL,
	CONSTRAINT "PriceListListing_pkey" PRIMARY KEY("priceListId","productId"),
	CONSTRAINT "PriceListListing_price_check" CHECK ("variantCount" > 0 and "priceMin" <= "priceMax")
);--> statement-breakpoint
ALTER TABLE "PriceListListing" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "PriceList_organizationId_name_key" ON "PriceList" ("organizationId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "PriceList_id_organizationId_key" ON "PriceList" ("id","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "PriceList_id_currency_key" ON "PriceList" ("id","currency");--> statement-breakpoint
INSERT INTO "PriceList" ("id", "organizationId", "name", "currency")
  SELECT uuidv7(), "id", 'Prix EUR', 'EUR' FROM "organization";--> statement-breakpoint
INSERT INTO "Price" ("priceListId", "variantId", "organizationId", "amount")
  SELECT "PriceList"."id", "ProductVariant"."id", "ProductVariant"."organizationId", "ProductVariant"."price"
  FROM "ProductVariant"
  JOIN "PriceList" ON "PriceList"."organizationId" = "ProductVariant"."organizationId";--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "priceListId" uuid;--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "currency" "Currency";--> statement-breakpoint
UPDATE "Store" SET "priceListId" = "PriceList"."id", "currency" = "PriceList"."currency"
  FROM "PriceList" WHERE "PriceList"."organizationId" = "Store"."organizationId";--> statement-breakpoint
ALTER TABLE "Store" ALTER COLUMN "priceListId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Store" ALTER COLUMN "currency" SET NOT NULL;--> statement-breakpoint
INSERT INTO "PriceListListing" ("priceListId", "productId", "organizationId", "stockState", "variantCount", "priceMin", "priceMax")
  SELECT "PriceList"."id", "ProductListing"."productId", "ProductListing"."organizationId", "ProductListing"."stockState", "ProductListing"."variantCount", "ProductListing"."priceMin", "ProductListing"."priceMax"
  FROM "ProductListing"
  JOIN "PriceList" ON "PriceList"."organizationId" = "ProductListing"."organizationId"
  WHERE "ProductListing"."variantCount" > 0;--> statement-breakpoint
ALTER TABLE "ProductListing" DROP CONSTRAINT "ProductListing_price_check";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP CONSTRAINT "ProductVariant_price_check";--> statement-breakpoint
DROP INDEX "ProductListing_organizationId_priceMin_productId_idx";--> statement-breakpoint
DROP INDEX "ProductListing_organizationId_priceMax_productId_idx";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP COLUMN "price";--> statement-breakpoint
ALTER TABLE "ProductVariant" DROP COLUMN "currency";--> statement-breakpoint
ALTER TABLE "ProductListing" DROP COLUMN "priceMin";--> statement-breakpoint
ALTER TABLE "ProductListing" DROP COLUMN "priceMax";--> statement-breakpoint
CREATE INDEX "Price_variantId_idx" ON "Price" ("variantId");--> statement-breakpoint
CREATE INDEX "PriceListListing_productId_idx" ON "PriceListListing" ("productId");--> statement-breakpoint
CREATE INDEX "PriceListListing_priceListId_priceMin_productId_idx" ON "PriceListListing" ("priceListId","priceMin","productId");--> statement-breakpoint
CREATE INDEX "PriceListListing_priceListId_priceMax_productId_idx" ON "PriceListListing" ("priceListId","priceMax","productId");--> statement-breakpoint
CREATE INDEX "Store_priceListId_idx" ON "Store" ("priceListId");--> statement-breakpoint
CREATE INDEX "ProductVariant_productId_idx" ON "ProductVariant" ("productId","id");--> statement-breakpoint
ALTER TABLE "PriceList" ADD CONSTRAINT "PriceList_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Price" ADD CONSTRAINT "Price_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Price" ADD CONSTRAINT "Price_variantId_fkey" FOREIGN KEY ("variantId","organizationId") REFERENCES "ProductVariant"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "PriceListListing" ADD CONSTRAINT "PriceListListing_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "PriceListListing" ADD CONSTRAINT "PriceListListing_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_currency_fkey" FOREIGN KEY ("priceListId","currency") REFERENCES "PriceList"("id","currency") ON DELETE RESTRICT;--> statement-breakpoint
CREATE POLICY "tenant" ON "PriceList" AS PERMISSIVE FOR ALL TO public USING ("PriceList"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Price" AS PERMISSIVE FOR ALL TO public USING ("Price"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "PriceListListing" AS PERMISSIVE FOR ALL TO public USING ("PriceListListing"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
DROP FUNCTION store_shop(uuid);--> statement-breakpoint
CREATE FUNCTION store_shop(store uuid) RETURNS TABLE ("organizationId" text, "name" text, "priceListId" uuid, "currency" "Currency", "locales" jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "Store"."organizationId", "Store"."name", "Store"."priceListId", "Store"."currency",
          jsonb_agg(jsonb_build_object('code', "StoreLocale"."locale", 'isDefault', "StoreLocale"."isDefault")
            ORDER BY "StoreLocale"."isDefault" DESC, "StoreLocale"."locale")
        FROM "Store" JOIN "StoreLocale" ON "StoreLocale"."storeId" = "Store"."id"
        WHERE "Store"."id" = store
        GROUP BY "Store"."id" $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_shop(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_shop(uuid) TO rechop_app;
--> statement-breakpoint
CREATE FUNCTION "PriceList_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "organization"
    WHERE id IN (SELECT "organizationId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "PriceList"
    WHERE "organizationId" IN (SELECT "organizationId" FROM added)
    GROUP BY "organizationId"
    HAVING count(*) > 50
  ) THEN
    RAISE EXCEPTION 'An organization has at most 50 price lists'
      USING ERRCODE = 'check_violation', TABLE = 'PriceList', CONSTRAINT = 'PriceList_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "PriceList_limit_check" AFTER INSERT ON "PriceList"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "PriceList_limit"();
