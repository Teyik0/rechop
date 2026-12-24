-- Every merchant with its setup and its totals, across all of them: no buyer, no order, no product leaves this function.
CREATE FUNCTION platform_merchants(since timestamptz, merchant text) RETURNS TABLE (
  "id" text, "name" text, "createdAt" timestamptz, "ownerName" text, "ownerEmail" text, "stores" int,
  "hasProduct" boolean, "priced" boolean, "ships" boolean, "identified" boolean, "hasSite" boolean,
  "paymentStatus" "PaymentAccountStatus", "paymentDueBy" timestamptz, "stripeAccountId" text,
  "firstSaleAt" timestamptz, "lastSaleAt" timestamptz, "sales" json
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT o."id", o."name", o."createdAt", owner."name", owner."email",
      (SELECT count(*)::int FROM "Store" WHERE "organizationId" = o."id"),
      EXISTS (SELECT 1 FROM "Product" WHERE "organizationId" = o."id"),
      EXISTS (
        SELECT 1 FROM "Store" JOIN "PriceListListing" ON "PriceListListing"."priceListId" = "Store"."priceListId"
        WHERE "Store"."organizationId" = o."id"
      ),
      EXISTS (SELECT 1 FROM "ShippingRate" WHERE "organizationId" = o."id"),
      EXISTS (SELECT 1 FROM "Seller" WHERE "organizationId" = o."id" AND "vatExempt"),
      EXISTS (SELECT 1 FROM "StoreDomain" WHERE "organizationId" = o."id")
        OR EXISTS (SELECT 1 FROM "StoreSite" WHERE "organizationId" = o."id" AND "verifiedAt" IS NOT NULL),
      account."status", account."dueBy", account."stripeAccountId",
      sold."first", sold."last", coalesce(sold."sales", '[]'::json)
    FROM "organization" o
    LEFT JOIN LATERAL (
      SELECT "user"."name", "user"."email" FROM "member" JOIN "user" ON "user"."id" = "member"."userId"
      WHERE "member"."organizationId" = o."id" AND "member"."role" = 'owner'
      ORDER BY "member"."createdAt", "member"."id" LIMIT 1
    ) owner ON true
    LEFT JOIN "PaymentAccount" account ON account."organizationId" = o."id"
    LEFT JOIN (
      SELECT "organizationId", min("first") AS "first", max("last") AS "last",
        json_agg(
          json_build_object('currency', "currency", 'amount', "amount", 'orders', "orders", 'fees', "fees")
          ORDER BY "amount" DESC, "currency"
        ) FILTER (WHERE "recent") AS "sales"
      FROM (
        SELECT "organizationId", "currency", min("paidAt") AS "first", max("paidAt") AS "last",
          bool_or("createdAt" >= since) AS "recent",
          count(*) FILTER (WHERE "createdAt" >= since AND "status" = 'PAID') AS "orders",
          sum("totalAmount" - "refundedAmount" - "lostAmount") FILTER (WHERE "createdAt" >= since) AS "amount",
          sum("applicationFeeAmount") FILTER (WHERE "createdAt" >= since) AS "fees"
        FROM "Order"
        WHERE "paidAt" IS NOT NULL AND (merchant IS NULL OR "organizationId" = merchant)
        GROUP BY "organizationId", "currency"
      ) per_currency
      GROUP BY "organizationId"
    ) sold ON sold."organizationId" = o."id"
    WHERE merchant IS NULL OR o."id" = merchant
    ORDER BY o."createdAt" DESC, o."id"
  $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION platform_merchants(timestamptz, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform_merchants(timestamptz, text) TO rechop_app;
