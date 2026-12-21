DO $$ BEGIN
  IF NOT pg_has_role(current_user, 'rechop_app', 'SET') THEN
    GRANT rechop_app TO current_user WITH INHERIT FALSE, SET TRUE;
  END IF;
END $$;
