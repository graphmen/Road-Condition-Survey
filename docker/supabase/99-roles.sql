-- Set Supabase role passwords to POSTGRES_PASSWORD.
-- Roles that this stack does not use are skipped.
\set pgpass `echo "$POSTGRES_PASSWORD"`

SELECT format('ALTER ROLE %I WITH PASSWORD %L', rolname, :'pgpass')
FROM pg_roles
WHERE rolname IN (
  'authenticator',
  'pgbouncer',
  'supabase_auth_admin',
  'supabase_functions_admin',
  'supabase_storage_admin',
  'postgres'
)
\gexec

-- storage-api migrates this schema itself. It needs to own it, and to
-- assume anon / authenticated / service_role when a request arrives.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    EXECUTE 'ALTER SCHEMA storage OWNER TO supabase_storage_admin';
    EXECUTE 'GRANT USAGE, CREATE ON SCHEMA storage TO supabase_storage_admin';
  END IF;
END
$$;

GRANT anon, authenticated, service_role TO supabase_storage_admin;
