---
apply: always
---

# Auth, users, and roles

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/security.md`.

## Progress: Auth API vs dashboard

- **Auth API (FastAPI)** owns login, `me`, `db-token`, passwords, `recover`, users admin, deletion approvals, and system health/overview (`backend/routers/auth.py`, `users.py`, `deletions.py`, `system.py`). Session HMAC and scrypt hashes must stay byte-compatible with `lib/auth/session.ts` and `lib/auth/password.ts` (shared `AUTH_SECRET`).
- **Dashboard BFF** keeps `app/api/auth/*`, `app/api/users/*`, `app/api/deletions`, and `app/api/system/health|overview`. When `AUTH_API_URL` is set (Docker `web` → `http://api:8000`), those routes proxy via `lib/auth/proxyToAuthApi.ts`. When unset, the Next handlers still run for local dual-run. Prom/Loki observability charts stay on the Next BFF (`app/api/system/observability/*`).
- **Collector** signs in through `<server>/api/auth/*` (or `VITE_AUTH_API_URL`). After login it mints a short-lived `db-token` and syncs surveys to Supabase Storage + `submit_survey` — not `/api/roads`. See `.aiassistant/rules/collector.md`.
- **Domains:** browser SPA origin is `https://motid.zingsa.dev` (plus local `:3101`). Data gateway `motid-data.zingsa.dev` and maps `motid-maps.zingsa.dev` are not SPA origins for Auth CORS. Set `CORS_ORIGINS` / `CORS_ALLOWED_ORIGINS` accordingly.

## Rules

- Login and accounts live in `app/api/auth/*` and `app/api/users`; deletion approvals in `app/api/deletions` (proxied to FastAPI when `AUTH_API_URL` is set).
- Sessions are HMAC-signed bearer tokens from `lib/auth/session.ts` / `backend/services/session.py`, valid for 7 days. Passwords are scrypt hashes (`scrypt:<salt>:<hash>`). Do not store or compare plaintext passwords.
- `AUTH_SECRET` is required when `APP_ENV=production` or `NODE_ENV=production`. Do not ship with the built-in dev fallback.
- `MASTER_RECOVERY_KEY` has no hardcoded default. Unset means recover returns 503.
- A Next route that needs a signed-in user calls `authenticateRequest` from `lib/auth/requestAuth.ts` and returns `unauthorized()` or `forbidden()`. Take the caller's role and jurisdiction from the authenticated user, never from the query string or the request body.
- Roles are the `UserRole` type in `components/helpers.ts`. FastAPI mirrors them in `backend/services/roles.py` — keep both aligned. `data_collector` cannot open the web dashboard. `developer` (System Developer) has nationwide survey/user/deletion visibility and is the only role that can open System observability (`canAccessSystemObservability` / `can_access_system_observability`) and the Export page (`canAccessDataExport`). Only Master Admin / super admin may provision `developer`. It is not `is_super_admin` and cannot create Master Admin accounts.
- Deletion requests go up one level through `getSupervisorRole` / `get_supervisor_role`. `GET /api/deletions` returns only the caller's own requests plus those in their review scope — never nationwide history for collectors.
- Users, deletion requests, and the audit log live in Postgres (`app_users`, `app_deletion_requests`, `app_audit_logs`). When the database cannot be reached, sign-in returns 503. Do not fall back to a built-in password.
- Login gives one message for an unknown name and a wrong password, and checks `is_active` only after the password is right. Five wrong passwords in 15 minutes lock that account (or that unknown name) for 15 minutes with a 429.
- Auth API validation failures on `/api/auth/*`, `/api/users`, `/api/deletions`, and `/api/system` must return HTTP 400 with `{ success: false, error: "..." }` (not FastAPI's default 422 `detail` shape).
- The training account comes from `lib/trainingCredentials.ts` and `mobile/src/lib/trainingCredentials.ts`. Production screens do not advertise or fill that login. Do not add more shared or default passwords.
- Cohort accounts use `scripts/provision-cohort-users.mjs` with `COHORT_TEMP_PASSWORD`; flagged users must change it before entering web/mobile on login or restore, and `db-token` is denied until then.
- Smoke: `npm run check:auth`, `check:auth-proxy`, `check:auth-users`, `check:auth-deletions`, `check:system-health`, `check:must-change-password`.

## Known issues

Do not copy these patterns into new code. Fix them only when the user asks.

- Local Docker still injects a default `AUTH_SECRET` for dual-run convenience. Production and VPS must set a strong secret explicitly.
