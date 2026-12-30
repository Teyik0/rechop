WITH "named" AS (
  SELECT
    "id",
    "createdAt",
    coalesce(
      nullif(
        trim(BOTH '-' FROM left(
          regexp_replace(
            lower(regexp_replace(normalize("name", NFD), U&'[\0300-\036F]', '', 'g')),
            '[^a-z0-9]+', '-', 'g'
          ),
          63
        )),
        ''
      ),
      'organization'
    ) AS "slug"
  FROM "organization"
  WHERE "slug" = "id"
),
"ranked" AS (
  SELECT
    "id",
    "slug",
    row_number() OVER (PARTITION BY "slug" ORDER BY "createdAt", "id") > 1
      OR EXISTS (SELECT FROM "organization" "other" WHERE "other"."slug" = "named"."slug") AS "taken"
  FROM "named"
)
UPDATE "organization"
SET "slug" = CASE
  WHEN "ranked"."taken" THEN "ranked"."slug" || '-' || left("ranked"."id", 8)
  ELSE "ranked"."slug"
END
FROM "ranked"
WHERE "organization"."id" = "ranked"."id";
