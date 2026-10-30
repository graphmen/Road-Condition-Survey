-- Failed sign-in attempts, so /api/auth/login can lock an account after repeated wrong passwords.
-- attempt_key is a SHA-256 hash made by the dashboard; no email or username is stored.
-- anon and authenticated have no access. Only the dashboard server (service_role) calls these.

CREATE TABLE IF NOT EXISTS app_login_attempts (
  attempt_key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ
);

-- 5 wrong passwords within 15 minutes lock the key for 15 minutes.
-- Returns the lock end time, or NULL while the key is still allowed to try.
CREATE OR REPLACE FUNCTION record_login_failure(p_key TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  attempt app_login_attempts;
BEGIN
  INSERT INTO app_login_attempts AS a (attempt_key, failures, window_started_at)
  VALUES (p_key, 1, NOW())
  ON CONFLICT (attempt_key) DO UPDATE SET
    failures = CASE WHEN a.window_started_at < NOW() - INTERVAL '15 minutes' THEN 1 ELSE a.failures + 1 END,
    window_started_at = CASE WHEN a.window_started_at < NOW() - INTERVAL '15 minutes' THEN NOW() ELSE a.window_started_at END
  RETURNING * INTO attempt;

  IF attempt.failures >= 5 THEN
    UPDATE app_login_attempts
    SET failures = 0, window_started_at = NOW(), locked_until = NOW() + INTERVAL '15 minutes'
    WHERE attempt_key = p_key
    RETURNING locked_until INTO attempt.locked_until;
    RETURN attempt.locked_until;
  END IF;
  RETURN NULL;
END;
$$;

ALTER TABLE app_login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_login_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE app_login_attempts TO service_role;
REVOKE ALL ON FUNCTION record_login_failure(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_login_failure(TEXT) TO service_role;
