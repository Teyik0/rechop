CREATE TYPE "MemberRole" AS ENUM('owner', 'member');--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "role" SET DATA TYPE "MemberRole" USING (CASE WHEN "role" ~ '(^|,)owner(,|$)' THEN 'owner' ELSE 'member' END)::"MemberRole";--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "role" SET DEFAULT 'member'::"MemberRole";--> statement-breakpoint
-- No screen sent an invitation before: any row comes from a direct call, without an email.
DELETE FROM "invitation";--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "role" SET DATA TYPE "MemberRole" USING "role"::"MemberRole";--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "role" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_pending_key" ON "invitation" ("organizationId","email") WHERE "status" = 'pending';--> statement-breakpoint
-- What "member_revoke" removes from now on, for those who left before it existed.
DELETE FROM "apikey" WHERE NOT EXISTS (
  SELECT 1 FROM "member"
  WHERE "member"."organizationId" = "apikey"."referenceId" AND "member"."userId" = "apikey"."metadata"::jsonb ->> 'createdBy'
);--> statement-breakpoint
DELETE FROM "oauth_access_token" WHERE "reference_id" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "member" WHERE "organizationId" = "reference_id" AND "userId" = "user_id"
);--> statement-breakpoint
DELETE FROM "oauth_refresh_token" WHERE "reference_id" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "member" WHERE "organizationId" = "reference_id" AND "userId" = "user_id"
);--> statement-breakpoint
DELETE FROM "oauth_consent" WHERE "reference_id" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "member" WHERE "organizationId" = "reference_id" AND "userId" = "user_id"
);--> statement-breakpoint
-- Two owners leaving at once: the second waits for the organization, then counts the owners left.
CREATE FUNCTION "member_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."role" = 'owner' THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM "organization" WHERE "id" = OLD."organizationId" FOR NO KEY UPDATE;
  IF FOUND AND NOT EXISTS (
    SELECT 1 FROM "member" WHERE "organizationId" = OLD."organizationId" AND "role" = 'owner'
  ) THEN
    RAISE EXCEPTION 'An organization keeps at least one owner'
      USING ERRCODE = 'check_violation', TABLE = 'member', CONSTRAINT = 'member_owner_check';
  END IF;
  DELETE FROM "invitation"
    WHERE "organizationId" = OLD."organizationId" AND "inviterId" = OLD."userId" AND "status" = 'pending';
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "member_owner_check" AFTER DELETE OR UPDATE OF "role" ON "member"
  FOR EACH ROW WHEN (OLD."role" = 'owner') EXECUTE FUNCTION "member_owner"();--> statement-breakpoint
CREATE FUNCTION "member_revoke"() RETURNS trigger LANGUAGE plpgsql AS $$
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
  UPDATE "session" SET "activeOrganizationId" = NULL
    WHERE "userId" = OLD."userId" AND "activeOrganizationId" = OLD."organizationId";
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "member_revoke" AFTER DELETE ON "member"
  FOR EACH ROW EXECUTE FUNCTION "member_revoke"();--> statement-breakpoint
-- An owner demoted or removed while sending an invitation: the share lock makes one wait for the other.
-- The user comes first, as a user's delete takes it before their memberships.
CREATE FUNCTION "invitation_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "user" WHERE "id" = NEW."inviterId" FOR KEY SHARE;
  PERFORM 1 FROM "member"
    WHERE "organizationId" = NEW."organizationId" AND "userId" = NEW."inviterId" AND "role" = 'owner'
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an owner invites'
      USING ERRCODE = 'check_violation', TABLE = 'invitation', CONSTRAINT = 'invitation_owner_check';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "invitation_owner_check" BEFORE INSERT ON "invitation"
  FOR EACH ROW EXECUTE FUNCTION "invitation_owner"();--> statement-breakpoint
-- A key or an agent's consent opened while its author is being removed: the share lock makes
-- one wait for the other, so nothing is left to revive when they come back.
CREATE FUNCTION "access_member"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  opened jsonb := to_jsonb(NEW);
  organization_id text := COALESCE(opened ->> 'referenceId', opened ->> 'reference_id');
  user_id text := CASE WHEN TG_TABLE_NAME = 'apikey'
    THEN (opened ->> 'metadata')::jsonb ->> 'createdBy' ELSE opened ->> 'user_id' END;
BEGIN
  IF organization_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "user" WHERE "id" = user_id FOR KEY SHARE;
  PERFORM 1 FROM "member"
    WHERE "organizationId" = organization_id AND "userId" = user_id
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a member opens an access'
      USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = 'access_member_check';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "access_member_check" BEFORE INSERT ON "apikey"
  FOR EACH ROW EXECUTE FUNCTION "access_member"();--> statement-breakpoint
CREATE TRIGGER "access_member_check" BEFORE INSERT ON "oauth_consent"
  FOR EACH ROW EXECUTE FUNCTION "access_member"();
