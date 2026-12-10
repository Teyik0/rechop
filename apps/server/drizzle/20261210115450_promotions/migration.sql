CREATE TYPE "DiscountTargetRole" AS ENUM('BUY', 'GET');--> statement-breakpoint
CREATE TYPE "DiscountType" AS ENUM('STANDARD', 'BUY_GET');--> statement-breakpoint
ALTER TYPE "DiscountKind" ADD VALUE 'FIXED_PRICE';--> statement-breakpoint
CREATE TABLE "DiscountTranslation" (
	"discountId" uuid,
	"locale" text,
	"name" text NOT NULL,
	CONSTRAINT "DiscountTranslation_pkey" PRIMARY KEY("discountId","locale")
);
--> statement-breakpoint
CREATE TABLE "OrderDiscount" (
	"orderId" uuid,
	"discountId" uuid,
	"name" text NOT NULL,
	"amount" integer NOT NULL,
	"shippingAmount" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "OrderDiscount_pkey" PRIMARY KEY("orderId","discountId"),
	CONSTRAINT "OrderDiscount_amount_check" CHECK ("amount" >= 0 and "shippingAmount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "DiscountCode" DROP CONSTRAINT "DiscountCode_discountId_Discount_id_fkey";--> statement-breakpoint
DROP INDEX "Discount_name_trgm_idx";--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD COLUMN "discountAutomatic" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "type" "DiscountType" DEFAULT 'STANDARD'::"DiscountType" NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "automatic" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "combinable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "minQuantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "getQuantity" integer;--> statement-breakpoint
ALTER TABLE "Discount" ADD COLUMN "gift" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD COLUMN "role" "DiscountTargetRole" DEFAULT 'BUY'::"DiscountTargetRole" NOT NULL;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD COLUMN "giftOf" uuid;--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_id_automatic_key" UNIQUE("id","automatic");--> statement-breakpoint
ALTER TABLE "DiscountTarget" DROP CONSTRAINT "DiscountTarget_key";--> statement-breakpoint
ALTER TABLE "DiscountTarget" ADD CONSTRAINT "DiscountTarget_key" UNIQUE NULLS NOT DISTINCT("discountId","role","productId","variantId","categoryId","collectionId","inventoryId");--> statement-breakpoint
CREATE INDEX "Discount_automatic_idx" ON "Discount" ("id") WHERE "automatic" and "active";--> statement-breakpoint
CREATE INDEX "DiscountTranslation_name_trgm_idx" ON "DiscountTranslation" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "OrderDiscount_discountId_orderId_idx" ON "OrderDiscount" ("discountId","orderId");--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_discountId_fkey" FOREIGN KEY ("discountId","discountAutomatic") REFERENCES "Discount"("id","automatic") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ADD CONSTRAINT "DiscountTranslation_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountTranslation" ADD CONSTRAINT "DiscountTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale"("code") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ADD CONSTRAINT "OrderDiscount_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderDiscount" ADD CONSTRAINT "OrderDiscount_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_giftOf_fkey" FOREIGN KEY ("orderId","giftOf") REFERENCES "OrderDiscount"("orderId","discountId") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_discountAutomatic_check" CHECK (not "discountAutomatic");--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_type_check" CHECK (case "type" when 'BUY_GET' then "kind" = 'PERCENT' and coalesce("getQuantity" between 1 and 100, false) else "getQuantity" is null end);--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_gift_check" CHECK (not "gift" or ("type" = 'BUY_GET' and "value" = 100));--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_fixedPrice_check" CHECK ("kind"::text <> 'FIXED_PRICE' or ("appliesTo" = 'ITEMS' and "minQuantity" >= 2));--> statement-breakpoint
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_minQuantity_check" CHECK ("minQuantity" between 1 and 100);--> statement-breakpoint
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_gift_check" CHECK ("giftOf" is null or ("parentId" is null and "discountAmount" > 0));--> statement-breakpoint
ALTER TABLE "Discount" DROP CONSTRAINT "Discount_value_check", ADD CONSTRAINT "Discount_value_check" CHECK (case "kind" when 'PERCENT' then coalesce("value" between 1 and 100, false) when 'FREE_SHIPPING' then "value" is null else coalesce("value" > 0, false) end);--> statement-breakpoint
ALTER TABLE "Order" DROP CONSTRAINT "Order_discount_check", ADD CONSTRAINT "Order_discount_check" CHECK ("discountAmount" between 0 and "subtotalAmount" and ("discountCodeId" is null) = ("discountCode" is null));--> statement-breakpoint
INSERT INTO "DiscountTranslation" ("discountId", "locale", "name") SELECT d."id", l."code", d."name" FROM "Discount" d CROSS JOIN "Locale" l WHERE l."enabled";--> statement-breakpoint
INSERT INTO "OrderDiscount" ("orderId", "discountId", "name", "amount", "shippingAmount") SELECT o."id", dc."discountId", d."name", o."discountAmount", CASE WHEN o."shippingAmount" = 0 AND o."subtotalAmount" - o."discountAmount" <= 5000 THEN 500 ELSE 0 END FROM "Order" o JOIN "DiscountCode" dc ON dc."id" = o."discountCodeId" JOIN "Discount" d ON d."id" = dc."discountId";--> statement-breakpoint
ALTER TABLE "Discount" DROP COLUMN "name";
