ALTER TABLE "Store" DROP CONSTRAINT "Store_handle_check", ADD CONSTRAINT "Store_handle_check" CHECK ("handle" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$' and "handle" not in ('api', 'app', 'dashboard', 'shop', 'ssh', 'www') and position('-pr-' in "handle") = 0);--> statement-breakpoint
CREATE FUNCTION store_handle_free(wanted text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT NOT EXISTS (SELECT 1 FROM "Store" WHERE "handle" = wanted) $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION store_handle_free(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_handle_free(text) TO rechop_app;
