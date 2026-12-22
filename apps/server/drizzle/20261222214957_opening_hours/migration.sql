CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
CREATE TABLE "LocationException" (
	"id" uuid PRIMARY KEY,
	"locationId" uuid NOT NULL,
	"organizationId" text DEFAULT nullif(current_setting('app.organization_id', true), '') NOT NULL,
	"startsOn" date NOT NULL,
	"endsOn" date NOT NULL,
	"label" text,
	"ranges" jsonb NOT NULL,
	CONSTRAINT "LocationException_dates_check" CHECK ("startsOn" <= "endsOn"),
	CONSTRAINT "LocationException_label_check" CHECK (char_length("label") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "LocationException" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "address" jsonb;--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "hours" jsonb;--> statement-breakpoint
ALTER TABLE "Location" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "LocationException" ADD CONSTRAINT "LocationException_locationId_fkey" FOREIGN KEY ("locationId","organizationId") REFERENCES "Location"("id","organizationId") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "tenant" ON "LocationException" AS PERMISSIVE FOR ALL TO public USING ("LocationException"."organizationId" = (select current_setting('app.organization_id', true)));--> statement-breakpoint
-- One answer per day: checked at commit, so one edit can swap the dates of two exceptions.
ALTER TABLE "LocationException" ADD CONSTRAINT "LocationException_overlap"
  EXCLUDE USING gist ("locationId" WITH =, daterange("startsOn", "endsOn", '[]') WITH &&)
  DEFERRABLE INITIALLY DEFERRED;
