CREATE TABLE "ShippingRate" (
	"storeId" uuid,
	"country" text,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"currency" "Currency" NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "ShippingRate_pkey" PRIMARY KEY("storeId","country"),
	CONSTRAINT "ShippingRate_country_check" CHECK ("country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "ShippingRate_amount_check" CHECK ("amount" between 0 and 99999999)
);
--> statement-breakpoint
ALTER TABLE "ShippingRate" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "Store_id_currency_key" ON "Store" ("id","currency");--> statement-breakpoint
ALTER TABLE "ShippingRate" ADD CONSTRAINT "ShippingRate_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ShippingRate" ADD CONSTRAINT "ShippingRate_currency_fkey" FOREIGN KEY ("storeId","currency") REFERENCES "Store"("id","currency") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "ShippingRate" AS PERMISSIVE FOR ALL TO public USING ("ShippingRate"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
INSERT INTO "ShippingRate" ("storeId", "country", "organizationId", "currency", "amount")
  SELECT "id", 'FR', "organizationId", "currency", 500 FROM "Store";--> statement-breakpoint
WITH "offer" AS (
  INSERT INTO "Discount" ("id", "organizationId", "kind", "appliesTo", "automatic", "combinable")
    SELECT uuidv7(), "organizationId", 'FREE_SHIPPING', 'ORDER', true, true
    FROM (SELECT DISTINCT "organizationId" FROM "Store") AS "seller"
    RETURNING "id", "organizationId"
), "minimum" AS (
  INSERT INTO "DiscountAmount" ("discountId", "currency", "organizationId", "minSubtotal")
    SELECT DISTINCT "offer"."id", "Store"."currency", "offer"."organizationId", 5000
    FROM "offer" JOIN "Store" ON "Store"."organizationId" = "offer"."organizationId"
)
INSERT INTO "DiscountTranslation" ("discountId", "organizationId", "locale", "name")
  SELECT "offer"."id", "offer"."organizationId", "Locale"."code",
    CASE "Locale"."code" WHEN 'fr' THEN 'Livraison offerte' ELSE 'Free shipping' END
  FROM "offer" JOIN "Locale" ON "Locale"."organizationId" = "offer"."organizationId" AND "Locale"."enabled";
