UPDATE "Product" p SET
  "stockState" = l."stockState",
  "priceMin" = l."priceMin",
  "priceMax" = l."priceMax",
  "totalStock" = t."totalStock"
FROM "Product" c
CROSS JOIN LATERAL (
  SELECT
    (CASE WHEN NOT coalesce(bool_or(v.sellable), false) THEN 'out'
      WHEN bool_or(NOT v.sellable OR v.low) THEN 'low'
      ELSE 'in' END)::"StockState" AS "stockState",
    min(v.price) FILTER (WHERE v.sellable) AS "priceMin",
    max(v.price) FILTER (WHERE v.sellable) AS "priceMax"
  FROM (
    SELECT pv.price,
      coalesce(bool_and(i."quantity" >= vi."usage"), true) AS sellable,
      coalesce(bool_or(i."quantity" <= i."lowStockAt"), false) AS low
    FROM "ProductVariant" pv
    LEFT JOIN "VariantInventory" vi ON vi."variantId" = pv.id
    LEFT JOIN "Inventory" i ON i.id = vi."inventoryId"
    WHERE pv."productId" = c.id
    GROUP BY pv.id
  ) v
) l
CROSS JOIN LATERAL (
  SELECT CASE WHEN count(DISTINCT i."dimension") FILTER (WHERE i."productId" = c.id) = 1
    THEN (sum(i."quantity") FILTER (WHERE i."productId" = c.id))::bigint END AS "totalStock"
  FROM "Inventory" i
  WHERE i.id IN (SELECT vi."inventoryId" FROM "VariantInventory" vi WHERE vi."productId" = c.id)
) t
WHERE c.id = p.id AND c."composite";
--> statement-breakpoint
ALTER TABLE "Product" DROP COLUMN "composite";
