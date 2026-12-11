-- App accounts, deletion requests, and the audit log.
-- profiles, deletion_requests, and audit_logs stay as they are.
-- Those UUID tables are unused and superseded. Do not drop or rename them.
-- anon and authenticated have no access. service_role bypasses row level security.

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ict_admin';

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  username TEXT,
  full_name TEXT NOT NULL,
  phone_number TEXT,
  role user_role NOT NULL,
  province TEXT,
  district TEXT,
  created_by TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  is_super_admin BOOLEAN NOT NULL DEFAULT false,
  is_training_account BOOLEAN NOT NULL DEFAULT false,
  password_hash TEXT,
  last_login_at TIMESTAMPTZ,
  sessions_revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_lower_idx
  ON app_users (lower(email));

CREATE UNIQUE INDEX IF NOT EXISTS app_users_username_lower_idx
  ON app_users (lower(username))
  WHERE username IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS app_users_one_super_admin
  ON app_users (is_super_admin)
  WHERE is_super_admin;

CREATE OR REPLACE FUNCTION app_users_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER app_users_set_updated_at
  BEFORE UPDATE ON app_users
  FOR EACH ROW
  EXECUTE FUNCTION app_users_touch_updated_at();

CREATE TABLE IF NOT EXISTS app_deletion_requests (
  id TEXT PRIMARY KEY,
  survey_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  asset_category TEXT NOT NULL,
  asset_name TEXT,
  requested_by TEXT NOT NULL,
  requested_by_name TEXT,
  assigned_approver_role user_role NOT NULL,
  assigned_approver_id TEXT,
  province TEXT,
  district TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_by_name TEXT,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_deletion_requests_status
  ON app_deletion_requests (status);

CREATE TABLE IF NOT EXISTS app_audit_logs (
  id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id TEXT,
  user_email TEXT,
  user_role TEXT,
  action TEXT NOT NULL,
  target_id TEXT,
  target_table TEXT,
  details JSONB,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_app_audit_logs_created_at
  ON app_audit_logs (created_at DESC);

ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE app_users FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE app_deletion_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE app_audit_logs FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE app_users TO service_role;
GRANT ALL ON TABLE app_deletion_requests TO service_role;
GRANT ALL ON TABLE app_audit_logs TO service_role;

NOTIFY pgrst, 'reload schema';
