---
apply: always
---

# Auth, users, and roles

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/security.md`.

- Login and accounts live in `app/api/auth/*` (`login`, `me`, `change-password`, `recover`, `reset-password`) and `app/api/users/route.ts`. Deletion approvals live in `app/api/deletions/route.ts`. These are the only non-survey APIs. Do not add another auth path or an auth library.
- Sessions are HMAC-signed bearer tokens from `lib/auth/session.ts`, valid for 7 days. Passwords are scrypt hashes from `lib/auth/password.ts` (`scrypt:<salt>:<hash>`). Do not store or compare plaintext passwords.
- A route that needs a signed-in user calls `authenticateRequest` from `lib/auth/requestAuth.ts` and returns `unauthorized()` or `forbidden()`. Take the caller's role and jurisdiction from the authenticated user, never from the query string or the request body.
- Roles are the `UserRole` type in `components/helpers.ts`: `master_admin`, `ict_admin`, `national_coordinator`, `provincial_coordinator`, `district_coordinator`, `data_collector`. Use the helpers there (`canAccessWebDashboard`, `getSupervisorRole`, the manage and scope checks) instead of writing a new role check. `data_collector` cannot open the web dashboard.
- Deletion requests go up one level through `getSupervisorRole`. Keep that chain when you change approvals.
- Users, deletion requests, and the audit log live in Postgres (`app_users`, `app_deletion_requests`, `app_audit_logs`). The dashboard server reaches them with the service role key. `data/users-db.json` is only the seed file. Never put these stores under `public/`, because everything there is served as a static file. When the database cannot be reached, sign-in returns 503. Do not fall back to a built-in password.
- Login gives one message for an unknown name and a wrong password, and checks `is_active` only after the password is right, so it never reveals which accounts exist. Five wrong passwords in 15 minutes lock that account (or that unknown name) for 15 minutes with a 429. The counts live in `app_login_attempts` through `lib/auth/loginThrottle.ts` (`backend/migrations/add_login_throttle.sql`). Keep these when you change login.
- The training account comes from `lib/trainingCredentials.ts` and `mobile/src/lib/trainingCredentials.ts`. It is a shared, published training login. Do not add more shared or default passwords.

## Known issues

Do not copy these patterns into new code. Fix them only when the user asks.

- `lib/auth/session.ts` falls back to a built-in secret when `AUTH_SECRET` is unset. Production must set `AUTH_SECRET`.
