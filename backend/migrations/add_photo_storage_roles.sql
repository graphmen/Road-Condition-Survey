-- Lets the storage service (supabase/storage-api) run on a database that already exists.
-- A fresh volume gets the same grants from docker/supabase/99-roles.sql.
-- Self-hosted stacks only; hosted Supabase already sets this up.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    EXECUTE 'ALTER SCHEMA storage OWNER TO supabase_storage_admin';
    EXECUTE 'GRANT USAGE, CREATE ON SCHEMA storage TO supabase_storage_admin';
  END IF;
END
$$;

GRANT anon, authenticated, service_role TO supabase_storage_admin;
