ALTER TABLE "Customer" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "Order" ADD COLUMN "withdrawalUrl" text;--> statement-breakpoint
ALTER TABLE "Order" ALTER COLUMN "customerId" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "Customer_email_organizationId_key" ON "Customer" ("email","organizationId");--> statement-breakpoint
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_guest_check" CHECK ("userId" is null or "email" is null);--> statement-breakpoint
ALTER TABLE "Order" ADD CONSTRAINT "Order_customer_check" CHECK ("customerId" is not null or "status" in ('PENDING', 'CANCELLED'));--> statement-breakpoint
-- Once an account proves its email, what a guest bought with it is theirs, at every merchant.
-- openGuest takes the same lock, so a payment settled meanwhile is either seen here or sees the
-- account. An account that opens its own sheet at the same time makes the link fail on
-- "Customer_organizationId_userId_key": the orders then move to that sheet.
CREATE FUNCTION user_adopt() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  guest record;
  own uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(NEW."email"), 1));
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
