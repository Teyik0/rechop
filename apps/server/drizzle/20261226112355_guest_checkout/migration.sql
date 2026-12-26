ALTER TABLE "Customer" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "withdrawalUrl" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "guestId" uuid;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "customerId" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "Customer_email_organizationId_key" ON "Customer" ("email","organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "Order_guestId_key" ON "Order" ("guestId") WHERE "status" <> 'CANCELLED';--> statement-breakpoint
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_guest_check" CHECK ("userId" is null or "email" is null);--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_customer_check" CHECK ("customerId" is not null or ("guestId" is not null and "status" in ('PENDING', 'CANCELLED')));--> statement-breakpoint
-- Emails share 1024 locks, so a transaction that writes many accounts at once (the seed, the
-- masking of a preview) never fills the lock table of Postgres.
CREATE FUNCTION lock_email("email" text) RETURNS void
  LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(1, hashtext(lower("email")) & 1023)
$$;--> statement-breakpoint
-- Once an account proves its email, what a guest bought with it is theirs, at every merchant.
-- openGuest takes the same lock, so a payment settled meanwhile is either seen here or sees the
-- account. An account that has its own sheet, or opens one meanwhile, makes the link fail on
-- "Customer_organizationId_userId_key": the orders then move to that sheet.
CREATE FUNCTION user_adopt() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  guest record;
  own uuid;
BEGIN
  PERFORM lock_email(NEW."email");
  FOR guest IN
    SELECT "id", "organizationId", "createdAt" FROM "Customer"
      WHERE "email" = lower(NEW."email") ORDER BY "organizationId" FOR UPDATE
  LOOP
    BEGIN
      UPDATE "Customer" SET "userId" = NEW."id", "email" = NULL WHERE "id" = guest."id";
    EXCEPTION WHEN unique_violation THEN
      UPDATE "Customer" SET "createdAt" = least("createdAt", guest."createdAt")
        WHERE "organizationId" = guest."organizationId" AND "userId" = NEW."id"
        RETURNING "id" INTO own;
      PERFORM 1 FROM "Order" WHERE "customerId" = guest."id" ORDER BY "id" FOR NO KEY UPDATE;
      UPDATE "Order" SET "customerId" = own WHERE "customerId" = guest."id";
      DELETE FROM "Customer" WHERE "id" = guest."id";
    END;
  END LOOP;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "user_adopt" AFTER INSERT OR UPDATE OF "email", "emailVerified" ON "user"
  FOR EACH ROW WHEN (NEW."emailVerified") EXECUTE FUNCTION user_adopt();
