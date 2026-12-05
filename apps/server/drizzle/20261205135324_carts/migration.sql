CREATE TABLE "CartItem" (
	"userId" text,
	"variantId" uuid,
	"quantity" integer NOT NULL,
	"addedBy" text,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "CartItem_pkey" PRIMARY KEY("userId","variantId"),
	CONSTRAINT "CartItem_quantity_check" CHECK ("quantity" between 1 and 10000)
);
--> statement-breakpoint
CREATE TABLE "Cart" (
	"userId" text PRIMARY KEY,
	"discountCodeId" uuid,
	"createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX "CartItem_variantId_idx" ON "CartItem" ("variantId");--> statement-breakpoint
CREATE INDEX "Cart_discountCodeId_idx" ON "Cart" ("discountCodeId");--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Cart"("userId") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_discountCodeId_fkey" FOREIGN KEY ("discountCodeId") REFERENCES "DiscountCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
CREATE FUNCTION "CartItem_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Cart"
    WHERE "userId" IN (SELECT "userId" FROM added)
    ORDER BY "userId" FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "CartItem"
    WHERE "userId" IN (SELECT "userId" FROM added)
    GROUP BY "userId"
    HAVING count(*) > 100
  ) THEN
    RAISE EXCEPTION 'A cart holds at most 100 lines'
      USING ERRCODE = 'check_violation', TABLE = 'CartItem', CONSTRAINT = 'CartItem_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "CartItem_limit_check" AFTER INSERT ON "CartItem"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "CartItem_limit"();
