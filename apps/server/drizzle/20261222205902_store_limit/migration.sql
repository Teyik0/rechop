CREATE FUNCTION "Store_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "organization"
    WHERE id IN (SELECT "organizationId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "Store"
    WHERE "organizationId" IN (SELECT "organizationId" FROM added)
    GROUP BY "organizationId"
    HAVING count(*) > 50
  ) THEN
    RAISE EXCEPTION 'An organization has at most 50 stores'
      USING ERRCODE = 'check_violation', TABLE = 'Store', CONSTRAINT = 'Store_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "Store_limit_check" AFTER INSERT ON "Store"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "Store_limit"();
