ALTER TABLE "Category" ADD COLUMN "position" integer;--> statement-breakpoint
-- Until now categories were listed by name: each merchant keeps that order, in its main language.
UPDATE "Category" SET "position" = "ranked"."place"
  FROM (
    SELECT "Category"."id", row_number() OVER (
      PARTITION BY "Category"."organizationId" ORDER BY "CategoryTranslation"."name", "Category"."id"
    ) - 1 AS "place"
    FROM "Category"
    LEFT JOIN "Locale" ON "Locale"."organizationId" = "Category"."organizationId" AND "Locale"."isDefault"
    LEFT JOIN "CategoryTranslation" ON "CategoryTranslation"."categoryId" = "Category"."id" AND "CategoryTranslation"."locale" = "Locale"."code"
  ) "ranked"
  WHERE "ranked"."id" = "Category"."id";--> statement-breakpoint
ALTER TABLE "Category" ALTER COLUMN "position" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "Category" ADD CONSTRAINT "Category_position_check" CHECK ("position" >= 0);
