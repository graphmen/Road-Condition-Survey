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
- Users are stored in `data/users-db.json` through `lib/auth/usersStore.ts`. Deletions and audit logs use `data/deletions-db.json` and `data/audit-logs.json`. Never put these stores under `public/`, because everything there is served as a static file. `next.config.js` bundles `data/users-db.json` with the API functions. On Vercel the bundle is read-only, so writes do not persist there.
- The training account comes from `lib/trainingCredentials.ts` and `mobile/src/lib/trainingCredentials.ts`. It is a shared, published training login. Do not add more shared or default passwords.

## Known issues

Do not copy these patterns into new code. Fix them only when the user asks.

- `lib/auth/session.ts` falls back to a built-in secret when `AUTH_SECRET` is unset. Production must set `AUTH_SECRET`.
