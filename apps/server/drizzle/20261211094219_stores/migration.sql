CREATE TABLE "StoreDomain" (
	"host" text PRIMARY KEY,
	"storeId" uuid NOT NULL,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "StoreDomain_host_check" CHECK ("host" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[0-9]{1,5})?$')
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
	"archivedAt" timestamp(3) with time zone,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Store_handle_check" CHECK ("handle" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$' and "handle" not in ('api', 'app', 'www'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "Locale_code_enabled_key" ON "Locale" ("code","enabled");--> statement-breakpoint
CREATE INDEX "StoreDomain_storeId_idx" ON "StoreDomain" ("storeId");--> statement-breakpoint
CREATE UNIQUE INDEX "StoreLocale_storeId_isDefault_key" ON "StoreLocale" ("storeId") WHERE "isDefault";--> statement-breakpoint
CREATE UNIQUE INDEX "Store_handle_key" ON "Store" ("handle");--> statement-breakpoint
CREATE UNIQUE INDEX "Store_id_organizationId_key" ON "Store" ("id","organizationId");--> statement-breakpoint
CREATE INDEX "Store_organizationId_idx" ON "Store" ("organizationId");--> statement-breakpoint
ALTER TABLE "StoreDomain" ADD CONSTRAINT "StoreDomain_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreLocale" ADD CONSTRAINT "StoreLocale_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "StoreLocale" ADD CONSTRAINT "StoreLocale_locale_fkey" FOREIGN KEY ("locale","c_localeLive") REFERENCES "Locale"("code","enabled") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "Store" ADD CONSTRAINT "Store_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
CREATE FUNCTION store_tenant(store uuid) RETURNS TABLE ("organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "organizationId" FROM "Store" WHERE "id" = store AND "archivedAt" IS NULL $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION host_store(requested text) RETURNS TABLE ("id" uuid, "organizationId" text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT "Store"."id", "Store"."organizationId" FROM "StoreDomain"
        JOIN "Store" ON "Store"."id" = "StoreDomain"."storeId"
        WHERE "StoreDomain"."host" = requested AND "Store"."archivedAt" IS NULL $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION host_store(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION "StoreDomain_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Store"
    WHERE id IN (SELECT "storeId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "StoreDomain"
    WHERE "storeId" IN (SELECT "storeId" FROM added)
    GROUP BY "storeId"
    HAVING count(*) > 10
  ) THEN
    RAISE EXCEPTION 'A store serves at most 10 domains'
      USING ERRCODE = 'check_violation', TABLE = 'StoreDomain', CONSTRAINT = 'StoreDomain_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "StoreDomain_limit_check" AFTER INSERT ON "StoreDomain"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "StoreDomain_limit"();--> statement-breakpoint
INSERT INTO "Store" ("id", "organizationId", "handle", "name") SELECT uuidv7(), "id", 'spice-world', 'Spice World' FROM "organization" WHERE "slug" = 'spice-world';--> statement-breakpoint
INSERT INTO "StoreLocale" ("storeId", "locale", "organizationId", "isDefault") SELECT "Store"."id", "Locale"."code", "Store"."organizationId", "Locale"."isDefault" FROM "Store" CROSS JOIN "Locale" WHERE "Locale"."enabled";--> statement-breakpoint
INSERT INTO "StoreDomain" ("host", "storeId", "organizationId") SELECT 'spice-world-storefront.vercel.app', "id", "organizationId" FROM "Store";;--> statement-breakpoint
INSERT INTO "oauth_resource" ("id", "identifier", "name", "allowed_scopes", "created_at", "updated_at") VALUES (gen_random_uuid()::text, 'https://spice-world-storefront.vercel.app/shop/mcp', 'https://spice-world-storefront.vercel.app/shop/mcp', ARRAY['openid', 'profile', 'email', 'offline_access', 'shop:read', 'shop:write'], now(), now()) ON CONFLICT ("identifier") DO NOTHING;
