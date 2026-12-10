-- Keys created before scopes acted with every admin right: keep them working until they expire.
UPDATE "apikey" SET "permissions" = '{"mcp":["read","write"]}' WHERE "permissions" IS NULL;
