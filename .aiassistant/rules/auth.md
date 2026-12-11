---
apply: always
---

# Auth, users, and roles

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/security.md`.

## Progress: Auth API vs dashboard

- **Auth API (FastAPI)** in `backend/routers/auth.py` owns login, session (`me`), `db-token`, `change-password`, and `reset-password`. Session HMAC and scrypt hashes must stay byte-compatible with `lib/auth/session.ts` and `lib/auth/password.ts` (shared `AUTH_SECRET`).
- **Dashboard BFF** keeps `app/api/auth/*`. When `AUTH_API_URL` is set (Docker `web` → `http://api:8000`), those routes proxy via `lib/auth/proxyToAuthApi.ts`. When unset, the Next handlers still run for local dual-run.
- **Collector** signs in through `<server>/api/auth/*` (or `VITE_AUTH_API_URL`). After login it mints a short-lived `db-token` and syncs surveys to Supabase Storage + `submit_survey` — not `/api/roads`. See `.aiassistant/rules/collector.md`.
- User CRUD, recover, and deletion approvals stay on Next for now (`app/api/users`, `app/api/auth/recover`, `app/api/deletions`). Do not add a second auth library.

## Rules

- Login and accounts live in `app/api/auth/*` (`login`, `me`, `change-password`, `recover`, `reset-password`) and `app/api/users/route.ts`. Deletion approvals live in `app/api/deletions/route.ts`. These are the only non-survey dashboard APIs besides the Auth API extract above.
- Sessions are HMAC-signed bearer tokens from `lib/auth/session.ts` / `backend/services/session.py`, valid for 7 days. Passwords are scrypt hashes (`scrypt:<salt>:<hash>`). Do not store or compare plaintext passwords.
- A Next route that needs a signed-in user calls `authenticateRequest` from `lib/auth/requestAuth.ts` and returns `unauthorized()` or `forbidden()`. Take the caller's role and jurisdiction from the authenticated user, never from the query string or the request body.
- Roles are the `UserRole` type in `components/helpers.ts`: `master_admin`, `ict_admin`, `national_coordinator`, `provincial_coordinator`, `district_coordinator`, `data_collector`. Use the helpers there (`canAccessWebDashboard`, `getSupervisorRole`, the manage and scope checks) instead of writing a new role check. FastAPI password-reset checks live in `backend/services/roles.py` and must stay aligned. `data_collector` cannot open the web dashboard.
- Deletion requests go up one level through `getSupervisorRole`. Keep that chain when you change approvals.
- Users, deletion requests, and the audit log live in Postgres (`app_users`, `app_deletion_requests`, `app_audit_logs`). The dashboard server and Auth API reach them with the service role key. `data/users-db.json` is only the seed file. Never put these stores under `public/`. When the database cannot be reached, sign-in returns 503. Do not fall back to a built-in password.
- Login gives one message for an unknown name and a wrong password, and checks `is_active` only after the password is right. Five wrong passwords in 15 minutes lock that account (or that unknown name) for 15 minutes with a 429. Counts live in `app_login_attempts`. Keep these when you change login.
- Auth API validation failures on `/api/auth/*` must return HTTP 400 with `{ success: false, error: "..." }` (not FastAPI's default 422 `detail` shape).
- The training account comes from `lib/trainingCredentials.ts` and `mobile/src/lib/trainingCredentials.ts`. It is a shared, published training login. Do not add more shared or default passwords.
- Smoke: `npm run check:auth` (FastAPI `:8001`) and `npm run check:auth-proxy` (dashboard `:3101` with `AUTH_API_URL`).

## Known issues

Do not copy these patterns into new code. Fix them only when the user asks.

- `lib/auth/session.ts` falls back to a built-in secret when `AUTH_SECRET` is unset. Production must set `AUTH_SECRET`.
