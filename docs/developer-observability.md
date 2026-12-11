# Developer System health

System observability is available only to an active user whose role is `developer` (System Developer). Both `components/helpers.ts` (`canAccessSystemObservability`) and `backend/services/roles.py` (`can_access_system_observability`) enforce this role. Training status and administrative roles do not grant access.

## Open System

Sign in to the dashboard with a developer account, then select **System** in the left navigation. A saved System page is discarded on reload if the current account is not a developer. The API independently enforces the same gate; hiding navigation is not the security boundary.

## Health API

`GET /api/system/health` requires the normal dashboard bearer session:

- Missing or invalid session: HTTP `401`.
- Authenticated user without the active `developer` role: HTTP `403`.
- Developer: HTTP `200` with `success`, `checked_at`, and per-service `id`, `label`, `status`, optional sanitized `detail`, and optional `latency_ms`.

The endpoint checks Postgres through the existing `app_users` PostgREST endpoint, the Supabase API gateway (`/health`, falling back to the REST root when that health path is not available), and GeoServer WMS `GetCapabilities`. FastAPI `/health` is included when `AUTH_API_URL` is set, or in local development when the service is available at `127.0.0.1:8001`. Checks have a four-second timeout and report dependencies independently, so an unavailable service does not prevent the remaining statuses from being returned. Unconfigured optional services report `unknown`; dependency response bodies, credentials, connection strings, and internal URLs are never included in the response.

GeoServer checks use `GEOSERVER_URL` when configured, then `NEXT_PUBLIC_GEOSERVER_URL`, followed by the local or Docker service address. Supabase probes use the existing server-side `SUPABASE_URL` configuration.

This phase intentionally does not add Prometheus, Grafana, Loki, worker metrics, or a public status page.
