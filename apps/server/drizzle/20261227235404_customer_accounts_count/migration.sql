-- The Rechop team reads how many customer accounts each merchant has: a total, never a customer.
DROP FUNCTION platform_merchants(timestamptz, text);--> statement-breakpoint
CREATE FUNCTION platform_merchants(since timestamptz, merchant text) RETURNS TABLE (
  "id" text, "name" text, "createdAt" timestamptz, "ownerName" text, "ownerEmail" text, "plan" "Plan", "stores" int, "products" int,
  "priced" boolean, "ships" boolean, "vatExempt" boolean, "siren" text, "hasTexts" boolean, "hasSite" boolean,
  "paymentStatus" "PaymentAccountStatus", "paymentDueBy" timestamptz, "stripeAccountId" text,
  "firstSaleAt" timestamptz, "lastSaleAt" timestamptz, "sales" json, "customerAccounts" int
)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT o."id", o."name", o."createdAt", owner."name", owner."email", plan_of(o."id"),
      (SELECT count(*)::int FROM "Store" WHERE "organizationId" = o."id"),
      (SELECT count(*)::int FROM (SELECT 1 FROM "Product" WHERE "organizationId" = o."id" LIMIT 10000) counted),
      coalesce(best."priced", false), coalesce(best."ships", false),
      coalesce(seller."vatExempt", false), seller."siren", coalesce(best."hasTexts", false),
      coalesce(best."hasSite", false),
      account."status", account."dueBy", account."stripeAccountId",
      sold."first", sold."last", coalesce(sold."sales", '[]'::json),
      (SELECT count(*)::int FROM "Customer" WHERE "organizationId" = o."id" AND "emailVerifiedAt" IS NOT NULL)
    FROM "organization" o
    LEFT JOIN LATERAL (
      SELECT "user"."name", "user"."email" FROM "member" JOIN "user" ON "user"."id" = "member"."userId"
      WHERE "member"."organizationId" = o."id" AND "member"."role" = 'owner'
      ORDER BY "member"."createdAt", "member"."id" LIMIT 1
    ) owner ON true
    -- The store closest to selling: a price, a delivery (a rate or a pickup location), a site and the legal texts only add up in one same store.
    LEFT JOIN LATERAL (
      SELECT * FROM (SELECT EXISTS (
          SELECT 1 FROM "PriceListListing" listing JOIN "Product" product ON product."id" = listing."productId"
          WHERE listing."priceListId" = store."priceListId" AND product."status" = 'PUBLISHED'
            AND (store."assortment" = 'SELECTED') = EXISTS (
              SELECT 1 FROM "StoreProduct" WHERE "storeId" = store."id" AND "productId" = product."id"
            )
        ) AS "priced",
        EXISTS (SELECT 1 FROM "ShippingRate" WHERE "storeId" = store."id")
          OR EXISTS (
            SELECT 1 FROM "StockPoolLocation" pooled JOIN "Location" location ON location."id" = pooled."locationId"
            WHERE pooled."stockPoolId" = store."stockPoolId" AND location."pickup" IS NOT NULL
          ) AS "ships",
        EXISTS (SELECT 1 FROM "StoreDomain" WHERE "storeId" = store."id")
          OR EXISTS (SELECT 1 FROM "StoreSite" WHERE "storeId" = store."id" AND "verifiedAt" IS NOT NULL) AS "hasSite",
        EXISTS (
          SELECT 1 FROM "StoreLocale" served WHERE served."storeId" = store."id" AND 2 = (
            SELECT count(DISTINCT "kind") FROM "LegalText"
            WHERE "organizationId" = o."id" AND "locale" = served."locale"
          )
        ) AS "hasTexts"
      FROM "Store" store WHERE store."organizationId" = o."id") stores
      ORDER BY "priced"::int + "ships"::int + "hasSite"::int + "hasTexts"::int DESC, "priced" DESC, "ships" DESC LIMIT 1
    ) best ON true
    LEFT JOIN LATERAL (
      SELECT "vatExempt", "siren" FROM "Seller" WHERE "organizationId" = o."id" ORDER BY "version" DESC LIMIT 1
    ) seller ON true
    LEFT JOIN "PaymentAccount" account ON account."organizationId" = o."id" AND account."replacedAt" IS NULL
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
