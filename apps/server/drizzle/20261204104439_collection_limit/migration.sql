CREATE FUNCTION "CollectionProduct_limit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Collection"
    WHERE id IN (SELECT "collectionId" FROM added)
    ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "CollectionProduct"
    WHERE "collectionId" IN (SELECT "collectionId" FROM added)
    GROUP BY "collectionId"
    HAVING count(*) > 100
  ) THEN
    RAISE EXCEPTION 'A collection holds at most 100 products'
      USING ERRCODE = 'check_violation', TABLE = 'CollectionProduct', CONSTRAINT = 'CollectionProduct_limit_check';
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE TRIGGER "CollectionProduct_limit_check" AFTER INSERT ON "CollectionProduct"
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION "CollectionProduct_limit"();
