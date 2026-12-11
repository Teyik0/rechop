CREATE TABLE "StoreDomain" (
	"host" text PRIMARY KEY,
	"storeId" uuid NOT NULL,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "StoreDomain_host_check" CHECK ("host" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$' and char_length("host") <= 251),
	CONSTRAINT "StoreDomain_host_canonical" CHECK ("host" !~ '^(?:localhost|127\.0\.0\.1|.+\.localhost):80$' and ("host" !~ ':443$' or "host" ~ '^(?:localhost|127\.0\.0\.1|.+\.localhost):') and ("host" !~ '(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)(?::[0-9]+)?$' or "host" ~ '^127\.0\.0\.1(?::|$)'))
);
--> statement-breakpoint
CREATE TABLE "StoreLocale" (
	"storeId" uuid,
	"locale" text,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"isDefault" boolean DEFAULT false NOT NULL,
	"c_localeLive" boolean GENERATED ALWAYS AS (true) STORED NOT NULL,
	CONSTRAINT "StoreLocale_pkey" PRIMARY KEY("storeId","locale")
);
--> statement-breakpoint
CREATE TABLE "Store" (
	"id" uuid PRIMARY KEY,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Store_handle_check" CHECK ("handle" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$' and "handle" not in ('api', 'app', 'www')),
	CONSTRAINT "Store_name_check" CHECK (char_length("name") between 1 and 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_code_enabled_key" ON "Locale" ("code","enabled");--> statement-breakpoint
CREATE INDEX "StoreDomain_storeId_idx" ON "StoreDomain" ("storeId");--> statement-breakpoint
CREATE UNIQUE INDEX "StoreLocale_storeId_isDefault_key" ON "StoreLocale" ("storeId") WHERE "isDefault";--> statement-breakpoint
CREATE UNIQUE INDEX "Store_handle_key" ON "Store" ("handle");--> statement-breakpoint
CREATE UNIQUE INDEX "Store_id_organizationId_key" ON "Store" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Store_organizationId_idx" ON "Store" ("organizationId");--> statement-breakpoint
ALTER TABLE "StoreDomain" ADD CONSTRAINT "StoreDomain_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "StoreLocale" ADD CONSTRAINT "StoreLocale_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreLocale" ADD CONSTRAINT "StoreLocale_locale_fkey" FOREIGN KEY ("locale","c_localeLive") REFERENCES "Locale"("code","enabled") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
CREATE FUNCTION store_shop(store uuid) RETURNS TABLE ("organizationId" text, "name" text, "locales" jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "Store"."organizationId", "Store"."name",
          jsonb_agg(jsonb_build_object('code', "StoreLocale"."locale", 'isDefault', "StoreLocale"."isDefault")
            ORDER BY "StoreLocale"."isDefault" DESC, "StoreLocale"."locale")
        FROM "Store" JOIN "StoreLocale" ON "StoreLocale"."storeId" = "Store"."id"
        WHERE "Store"."id" = store
        GROUP BY "Store"."id" $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_shop(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION host_store(requested text) RETURNS TABLE ("id" uuid, "organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "storeId", "organizationId" FROM "StoreDomain" WHERE "host" = requested $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION host_store(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION "StoreLocale_default"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  stores uuid[];
BEGIN
  IF TG_TABLE_NAME = 'Store' THEN
    stores := ARRAY[NEW."id"];
  ELSIF TG_OP = 'DELETE' THEN
    stores := ARRAY[OLD."storeId"];
  ELSIF TG_OP = 'UPDATE' THEN
    stores := ARRAY[OLD."storeId", NEW."storeId"];
  ELSE
    stores := ARRAY[NEW."storeId"];
  END IF;
  IF EXISTS (SELECT 1 FROM "Store" WHERE "id" = ANY (stores)
    AND NOT EXISTS (SELECT 1 FROM "StoreLocale" WHERE "storeId" = "Store"."id" AND "isDefault")) THEN
    RAISE EXCEPTION 'A store serves one default language'
      USING ERRCODE = 'check_violation', TABLE = 'StoreLocale', CONSTRAINT = 'StoreLocale_default_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "StoreLocale_default_check" AFTER INSERT OR UPDATE OR DELETE ON "StoreLocale"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "StoreLocale_default"();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "Store_default_locale_check" AFTER INSERT ON "Store"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "StoreLocale_default"();--> statement-breakpoint
INSERT INTO "Store" ("id", "organizationId", "handle", "name")
  SELECT uuidv7(), "id", 'spice-world', 'Spice World' FROM "organization"
  WHERE "slug" = 'spice-world' AND EXISTS (SELECT 1 FROM "Locale" WHERE "isDefault" AND "enabled");--> statement-breakpoint
INSERT INTO "StoreLocale" ("storeId", "locale", "organizationId", "isDefault")
  SELECT "Store"."id", "Locale"."code", "Store"."organizationId", "Locale"."isDefault"
  FROM "Store" CROSS JOIN "Locale" WHERE "Locale"."enabled";--> statement-breakpoint
INSERT INTO "StoreDomain" ("host", "storeId", "organizationId")
  SELECT 'spice-world-storefront.vercel.app', "id", "organizationId" FROM "Store";--> statement-breakpoint
INSERT INTO "oauth_resource" ("id", "identifier", "name", "allowed_scopes", "created_at", "updated_at")
  SELECT gen_random_uuid()::text, 'https://spice-world-storefront.vercel.app/shop/mcp', 'https://spice-world-storefront.vercel.app/shop/mcp',
    ARRAY['openid', 'profile', 'email', 'offline_access', 'shop:read', 'shop:write'], now(), now()
  FROM "Store"
  ON CONFLICT ("identifier") DO NOTHING;
