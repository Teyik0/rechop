ALTER TABLE "invitation" ADD COLUMN "fromPlatform" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- An invitation comes from an owner, or from the Rechop team when it says so. The share lock on
-- the author's account makes it wait for a change of their role, and the other way round.
CREATE OR REPLACE FUNCTION "invitation_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."fromPlatform" THEN
    PERFORM 1 FROM "user"
      WHERE "id" = NEW."inviterId" AND 'admin' = ANY (string_to_array("role", ','))
      FOR SHARE;
  ELSE
    PERFORM 1 FROM "user" WHERE "id" = NEW."inviterId" FOR KEY SHARE;
    PERFORM 1 FROM "member"
      WHERE "organizationId" = NEW."organizationId" AND "userId" = NEW."inviterId" AND "role" = 'owner'
      FOR SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an owner or the Rechop team invites'
      USING ERRCODE = 'check_violation', TABLE = 'invitation', CONSTRAINT = 'invitation_owner_check';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- Someone who leaves the Rechop team leaves no way into a merchant behind, like an owner demoted.
CREATE FUNCTION "platform_revoke"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "invitation" WHERE "inviterId" = NEW."id" AND "fromPlatform" AND "status" = 'pending';
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "platform_revoke" AFTER UPDATE OF "role" ON "user"
  FOR EACH ROW WHEN (
    'admin' = ANY (string_to_array(OLD."role", ','))
    AND NOT 'admin' = ANY (string_to_array(coalesce(NEW."role", ''), ','))
  ) EXECUTE FUNCTION "platform_revoke"();
--> statement-breakpoint
-- An invitation still waiting for someone who leaves the team would let them straight back in.
CREATE OR REPLACE FUNCTION "member_revoke"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "apikey"
    WHERE "referenceId" = OLD."organizationId" AND "metadata"::jsonb ->> 'createdBy' = OLD."userId";
  DELETE FROM "oauth_access_token" WHERE "user_id" = OLD."userId" AND "reference_id" = OLD."organizationId";
  DELETE FROM "oauth_refresh_token" WHERE "user_id" = OLD."userId" AND "reference_id" = OLD."organizationId";
  DELETE FROM "oauth_consent" WHERE "user_id" = OLD."userId" AND "reference_id" = OLD."organizationId";
  -- A code not exchanged yet would open an access after a return.
  DELETE FROM "verification"
    WHERE "value" LIKE '{"type":"authorization_code",%' AND "value" LIKE '%"userId":"' || OLD."userId" || '"%'
      AND "value" LIKE '%"referenceId":"' || OLD."organizationId" || '"%';
  DELETE FROM "invitation"
    WHERE "organizationId" = OLD."organizationId" AND "status" = 'pending'
      AND "email" = (SELECT "email" FROM "user" WHERE "id" = OLD."userId");
  UPDATE "session" SET "activeOrganizationId" = NULL
    WHERE "userId" = OLD."userId" AND "activeOrganizationId" = OLD."organizationId";
  RETURN NULL;
END $$;
