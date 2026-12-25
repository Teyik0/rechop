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
