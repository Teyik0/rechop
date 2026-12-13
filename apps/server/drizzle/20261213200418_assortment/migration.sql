CREATE TYPE "Assortment" AS ENUM('ALL', 'SELECTED');--> statement-breakpoint
CREATE TABLE "StoreProduct" (
	"storeId" uuid,
	"productId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	CONSTRAINT "StoreProduct_pkey" PRIMARY KEY("storeId","productId")
);
--> statement-breakpoint
ALTER TABLE "StoreProduct" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "assortment" "Assortment" DEFAULT 'ALL'::"Assortment" NOT NULL;--> statement-breakpoint
CREATE INDEX "StoreProduct_productId_idx" ON "StoreProduct" ("productId");--> statement-breakpoint
ALTER TABLE "StoreProduct" ADD CONSTRAINT "StoreProduct_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreProduct" ADD CONSTRAINT "StoreProduct_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreProduct" AS PERMISSIVE FOR ALL TO public USING ("StoreProduct"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
DROP FUNCTION store_shop(uuid);--> statement-breakpoint
CREATE FUNCTION store_shop(store uuid) RETURNS TABLE ("organizationId" text, "name" text, "priceListId" uuid, "currency" "Currency", "assortment" "Assortment", "locales" jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "Store"."organizationId", "Store"."name", "Store"."priceListId", "Store"."currency", "Store"."assortment",
          jsonb_agg(jsonb_build_object('code', "StoreLocale"."locale", 'isDefault', "StoreLocale"."isDefault")
            ORDER BY "StoreLocale"."isDefault" DESC, "StoreLocale"."locale")
        FROM "Store" JOIN "StoreLocale" ON "StoreLocale"."storeId" = "Store"."id"
        WHERE "Store"."id" = store
        GROUP BY "Store"."id" $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_shop(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_shop(uuid) TO rechop_app;
