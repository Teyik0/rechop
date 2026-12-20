CREATE TABLE "StoreSite" (
	"storeId" uuid,
	"host" text,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"verifiedAt" timestamp(3) with time zone,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "StoreSite_pkey" PRIMARY KEY("storeId","host"),
	CONSTRAINT "StoreSite_host_check" CHECK ("host" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$' and char_length("host") <= 251)
);
--> statement-breakpoint
ALTER TABLE "StoreSite" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "StoreSite_host_key" ON "StoreSite" ("host") WHERE "verifiedAt" is not null;--> statement-breakpoint
ALTER TABLE "StoreSite" ADD CONSTRAINT "StoreSite_storeId_fkey" FOREIGN KEY ("storeId","organizationId") REFERENCES "Store"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "StoreSite" AS PERMISSIVE FOR ALL TO public USING ("StoreSite"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- A merchant's own site, on a domain it proved: it may call the public routes of its store from a browser.
CREATE FUNCTION store_site(store uuid, requested text)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM "StoreSite"
      WHERE "storeId" = store AND "host" = requested AND "verifiedAt" IS NOT NULL
    )
  $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_site(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_site(uuid, text) TO rechop_app;--> statement-breakpoint
-- The latest proof wins: a domain proven by one store leaves the store, of any merchant, that held it.
-- Only the claimant's merchant can call it for its own claim, and it locks that claim first.
CREATE FUNCTION release_site(requested text, claimant uuid)
  RETURNS TABLE ("storeId" uuid, "organizationId" text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    DELETE FROM "StoreSite" held
    WHERE held."host" = requested AND held."verifiedAt" IS NOT NULL AND held."storeId" <> claimant
      AND EXISTS (
        SELECT 1 FROM "StoreSite" claim
        WHERE claim."storeId" = claimant AND claim."host" = requested
          AND claim."organizationId" = current_setting('app.organization_id', true)
      )
    RETURNING held."storeId", held."organizationId"
  $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION release_site(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION release_site(text, uuid) TO rechop_app;
