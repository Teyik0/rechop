CREATE TYPE "LegalForm" AS ENUM('EI', 'EURL', 'SARL', 'SASU', 'SAS', 'SA', 'SNC', 'EARL', 'GAEC', 'SCEA');--> statement-breakpoint
CREATE TABLE "Seller" (
	"organizationId" text PRIMARY KEY DEFAULT nullif(current_setting('app.organization_id', true), ''),
	"legalName" text NOT NULL,
	"legalForm" "LegalForm" NOT NULL,
	"shareCapital" integer,
	"siren" text NOT NULL,
	"registry" text NOT NULL,
	"vatExempt" boolean NOT NULL,
	"vatNumber" text,
	"address" jsonb NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"publisher" text NOT NULL,
	"mediator" jsonb NOT NULL,
	"packagingId" text,
	"version" integer DEFAULT 1 NOT NULL,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "Seller_shareCapital_check" CHECK (("legalForm" = 'EI') = ("shareCapital" is null)),
	CONSTRAINT "Seller_vatNumber_check" CHECK ("vatExempt" or "vatNumber" is not null)
);
--> statement-breakpoint
ALTER TABLE "Seller" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Seller" ADD CONSTRAINT "Seller_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT;--> statement-breakpoint
CREATE POLICY "tenant" ON "Seller" AS PERMISSIVE FOR ALL TO public USING ("Seller"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- Spice World is the demo merchant and sells in test mode only: an invented business, to delete before it takes real payments.
INSERT INTO "Seller" ("organizationId", "legalName", "legalForm", "siren", "registry", "vatExempt", "address", "email", "phone", "publisher", "mediator")
  SELECT "id", 'Spice World (boutique de démonstration)', 'EI', '000000000', 'RCS (démonstration)', true,
    '{"line1": "1 rue de l’Exemple", "postalCode": "75000", "city": "Paris"}', 'contact@spice-world.example', '01 99 00 00 00',
    'Personne fictive', '{"name": "Médiateur de démonstration", "url": "https://example.com"}'
  FROM "organization" WHERE "slug" = 'spice-world';
