CREATE TABLE "InventoryLevel" (
	"inventoryId" uuid,
	"locationId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"onHand" bigint DEFAULT 0 NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "InventoryLevel_pkey" PRIMARY KEY("inventoryId","locationId"),
	CONSTRAINT "InventoryLevel_onHand_check" CHECK ("onHand" >= 0),
	CONSTRAINT "InventoryLevel_onHand_max_check" CHECK ("onHand" <= 1000000000000),
	CONSTRAINT "InventoryLevel_reserved_check" CHECK ("reserved" between 0 and "onHand")
);
--> statement-breakpoint
ALTER TABLE "InventoryLevel" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "Location" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Location_name_check" CHECK (char_length("name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "Location" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ShelfStock" (
	"priceListId" uuid,
	"stockPoolId" uuid,
	"productId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"stockState" "StockState" NOT NULL,
	CONSTRAINT "ShelfStock_pkey" PRIMARY KEY("priceListId","stockPoolId","productId"),
	CONSTRAINT "ShelfStock_stockState_check" CHECK ("stockState" <> 'out')
);
--> statement-breakpoint
ALTER TABLE "ShelfStock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "StockPoolLocation" (
	"stockPoolId" uuid,
	"locationId" uuid,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"priority" integer NOT NULL,
	CONSTRAINT "StockPoolLocation_pkey" PRIMARY KEY("stockPoolId","locationId"),
	CONSTRAINT "StockPoolLocation_priority_check" CHECK ("priority" >= 0)
);
--> statement-breakpoint
ALTER TABLE "StockPoolLocation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "StockPool" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "StockPool_name_check" CHECK (char_length("name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "StockPool" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "onHand" TO "c_onHand";--> statement-breakpoint
ALTER TABLE "Inventory" RENAME COLUMN "reserved" TO "c_reserved";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" DROP CONSTRAINT "OrderItemInventory_orderItemId_inventoryId_key";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD COLUMN "locationId" uuid;--> statement-breakpoint
ALTER TABLE "Store" ADD COLUMN "stockPoolId" uuid;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_orderItemId_inventoryId_locationId_key" UNIQUE("orderItemId","inventoryId","locationId");--> statement-breakpoint
CREATE INDEX "InventoryLevel_locationId_inventoryId_idx" ON "InventoryLevel" ("locationId","inventoryId");--> statement-breakpoint
CREATE UNIQUE INDEX "Location_organizationId_name_key" ON "Location" ("organizationId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "Location_id_organizationId_key" ON "Location" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Location_organizationId_createdAt_id_idx" ON "Location" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE INDEX "OrderItemInventory_locationId_idx" ON "OrderItemInventory" ("locationId");--> statement-breakpoint
CREATE INDEX "ShelfStock_productId_idx" ON "ShelfStock" ("productId");--> statement-breakpoint
CREATE INDEX "ShelfStock_stockPoolId_idx" ON "ShelfStock" ("stockPoolId");--> statement-breakpoint
CREATE INDEX "StockPoolLocation_locationId_idx" ON "StockPoolLocation" ("locationId");--> statement-breakpoint
CREATE UNIQUE INDEX "StockPool_organizationId_name_key" ON "StockPool" ("organizationId","name");--> statement-breakpoint
CREATE UNIQUE INDEX "StockPool_id_organizationId_key" ON "StockPool" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "StockPool_organizationId_createdAt_id_idx" ON "StockPool" ("organizationId","createdAt","id");--> statement-breakpoint
CREATE INDEX "Store_stockPoolId_idx" ON "Store" ("stockPoolId");--> statement-breakpoint
ALTER TABLE "InventoryLevel" ADD CONSTRAINT "InventoryLevel_inventoryId_fkey" FOREIGN KEY ("inventoryId","organizationId") REFERENCES "Inventory"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "InventoryLevel" ADD CONSTRAINT "InventoryLevel_locationId_fkey" FOREIGN KEY ("locationId","organizationId") REFERENCES "Location"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Location" ADD CONSTRAINT "Location_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ADD CONSTRAINT "OrderItemInventory_locationId_fkey" FOREIGN KEY ("locationId","organizationId") REFERENCES "Location"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "ShelfStock" ADD CONSTRAINT "ShelfStock_priceListId_fkey" FOREIGN KEY ("priceListId","organizationId") REFERENCES "PriceList"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ShelfStock" ADD CONSTRAINT "ShelfStock_stockPoolId_fkey" FOREIGN KEY ("stockPoolId","organizationId") REFERENCES "StockPool"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ShelfStock" ADD CONSTRAINT "ShelfStock_productId_fkey" FOREIGN KEY ("productId","organizationId") REFERENCES "Product"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StockPoolLocation" ADD CONSTRAINT "StockPoolLocation_stockPoolId_fkey" FOREIGN KEY ("stockPoolId","organizationId") REFERENCES "StockPool"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StockPoolLocation" ADD CONSTRAINT "StockPoolLocation_locationId_fkey" FOREIGN KEY ("locationId","organizationId") REFERENCES "Location"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StockPool" ADD CONSTRAINT "StockPool_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_stockPoolId_fkey" FOREIGN KEY ("stockPoolId","organizationId") REFERENCES "StockPool"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
INSERT INTO "Location" ("id", "organizationId", "name")
  SELECT uuidv7(), "id", 'Principal' FROM "organization";--> statement-breakpoint
INSERT INTO "StockPool" ("id", "organizationId", "name")
  SELECT uuidv7(), "id", 'Principal' FROM "organization";--> statement-breakpoint
INSERT INTO "StockPoolLocation" ("stockPoolId", "locationId", "organizationId", "priority")
  SELECT "StockPool"."id", "Location"."id", "StockPool"."organizationId", 0
  FROM "StockPool" JOIN "Location" ON "Location"."organizationId" = "StockPool"."organizationId";--> statement-breakpoint
INSERT INTO "InventoryLevel" ("inventoryId", "locationId", "organizationId", "onHand", "reserved")
  SELECT "Inventory"."id", "Location"."id", "Inventory"."organizationId", "Inventory"."c_onHand", "Inventory"."c_reserved"
  FROM "Inventory" JOIN "Location" ON "Location"."organizationId" = "Inventory"."organizationId"
  WHERE "Inventory"."c_onHand" > 0;--> statement-breakpoint
UPDATE "OrderItemInventory" SET "locationId" = "Location"."id"
  FROM "Location" WHERE "Location"."organizationId" = "OrderItemInventory"."organizationId";--> statement-breakpoint
ALTER TABLE "OrderItemInventory" ALTER COLUMN "locationId" SET NOT NULL;--> statement-breakpoint
UPDATE "Store" SET "stockPoolId" = "StockPool"."id"
  FROM "StockPool" WHERE "StockPool"."organizationId" = "Store"."organizationId";--> statement-breakpoint
ALTER TABLE "Store" ALTER COLUMN "stockPoolId" SET NOT NULL;--> statement-breakpoint
INSERT INTO "ShelfStock" ("priceListId", "stockPoolId", "productId", "organizationId", "stockState")
  SELECT "PriceListListing"."priceListId", "StockPool"."id", "PriceListListing"."productId", "PriceListListing"."organizationId", "PriceListListing"."stockState"
  FROM "PriceListListing" JOIN "StockPool" ON "StockPool"."organizationId" = "PriceListListing"."organizationId"
  WHERE "PriceListListing"."stockState" <> 'out';--> statement-breakpoint
ALTER TABLE "PriceListListing" DROP COLUMN "stockState";--> statement-breakpoint
CREATE FUNCTION "Organization_stock"() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  location uuid := uuidv7();
  pool uuid := uuidv7();
BEGIN
  INSERT INTO "Location" ("id", "organizationId", "name") VALUES (location, NEW."id", 'Principal');
  INSERT INTO "StockPool" ("id", "organizationId", "name") VALUES (pool, NEW."id", 'Principal');
  INSERT INTO "StockPoolLocation" ("stockPoolId", "locationId", "organizationId", "priority")
    VALUES (pool, location, NEW."id", 0);
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Organization_stock_create" AFTER INSERT ON "organization"
  FOR EACH ROW EXECUTE FUNCTION "Organization_stock"();--> statement-breakpoint
CREATE FUNCTION "Location_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "organization"
    WHERE id IN (SELECT "organizationId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "Location"
    WHERE "organizationId" IN (SELECT "organizationId" FROM added)
    GROUP BY "organizationId"
    HAVING count(*) > 200
  ) THEN
    RAISE EXCEPTION 'An organization has at most 200 stock locations'
      USING ERRCODE = 'check_violation', TABLE = 'Location', CONSTRAINT = 'Location_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Location_limit_check" AFTER INSERT ON "Location"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "Location_limit"();--> statement-breakpoint
CREATE FUNCTION "StockPool_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "organization"
    WHERE id IN (SELECT "organizationId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "StockPool"
    WHERE "organizationId" IN (SELECT "organizationId" FROM added)
    GROUP BY "organizationId"
    HAVING count(*) > 200
  ) THEN
    RAISE EXCEPTION 'An organization has at most 200 stock pools'
      USING ERRCODE = 'check_violation', TABLE = 'StockPool', CONSTRAINT = 'StockPool_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "StockPool_limit_check" AFTER INSERT ON "StockPool"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "StockPool_limit"();--> statement-breakpoint
DROP FUNCTION store_shop(uuid);--> statement-breakpoint
CREATE FUNCTION store_shop(store uuid) RETURNS TABLE ("organizationId" text, "name" text, "priceListId" uuid, "currency" "Currency", "assortment" "Assortment", "stockPoolId" uuid, "locales" jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "Store"."organizationId", "Store"."name", "Store"."priceListId", "Store"."currency", "Store"."assortment", "Store"."stockPoolId",
          jsonb_agg(jsonb_build_object('code', "StoreLocale"."locale", 'isDefault', "StoreLocale"."isDefault")
            ORDER BY "StoreLocale"."isDefault" DESC, "StoreLocale"."locale")
        FROM "Store" JOIN "StoreLocale" ON "StoreLocale"."storeId" = "Store"."id"
        WHERE "Store"."id" = store
        GROUP BY "Store"."id" $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_shop(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_shop(uuid) TO rechop_app;--> statement-breakpoint
CREATE POLICY "tenant" ON "InventoryLevel" AS PERMISSIVE FOR ALL TO public USING ("InventoryLevel"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "Location" AS PERMISSIVE FOR ALL TO public USING ("Location"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "ShelfStock" AS PERMISSIVE FOR ALL TO public USING ("ShelfStock"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "StockPoolLocation" AS PERMISSIVE FOR ALL TO public USING ("StockPoolLocation"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
CREATE POLICY "tenant" ON "StockPool" AS PERMISSIVE FOR ALL TO public USING ("StockPool"."organizationId" = (select current_setting('app.organization_id', true)));