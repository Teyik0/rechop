-- A site connected by an organization (oauth_client.reference_id) is consented to
-- and signs in for that organization only: no consent nor refresh token of another
-- one, whatever the page of consent let through.
CREATE OR REPLACE FUNCTION "oauth_client_reference"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner text;
BEGIN
  SELECT "reference_id" INTO owner FROM "oauth_client" WHERE "client_id" = NEW."client_id";
  IF owner IS NOT NULL AND owner IS DISTINCT FROM NEW."reference_id" THEN
    RAISE EXCEPTION 'A connected site acts for its own organization only'
      USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = 'oauth_client_reference_check';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "oauth_client_reference_check" BEFORE INSERT OR UPDATE OF "reference_id", "client_id" ON "oauth_consent"
  FOR EACH ROW EXECUTE FUNCTION "oauth_client_reference"();--> statement-breakpoint
CREATE TRIGGER "oauth_client_reference_check" BEFORE INSERT OR UPDATE OF "reference_id", "client_id" ON "oauth_refresh_token"
  FOR EACH ROW EXECUTE FUNCTION "oauth_client_reference"();
