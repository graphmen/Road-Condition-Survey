# Developer System observability

System observability is available only to an active user whose role is `developer` (System Developer). Both `components/helpers.ts` (`canAccessSystemObservability`) and `backend/services/roles.py` (`can_access_system_observability`) enforce this role. Training status and administrative roles do not grant access.

## Open System

Sign in to the dashboard with a developer account, then select **System** in the left navigation. A saved System page is discarded on reload if the current account is not a developer. The API independently enforces the same gate; hiding navigation is not the security boundary.

The System page shows a single header chrome (no duplicate module bar), then:

- Situation banner and compact KPIs
- Performance panels: Machine, Network, Traffic, Storage (Prometheus / node-exporter when the overlay is up)
- Live service health cards
- Audit / traffic trend charts (Recharts)
- Active-user trend (last sign-in by hour) and Security section (lockouts, failure reasons, sessions, security events)
- Ops log (¾ viewport height): Audit or Container (Loki), containers-with-errors pane, Copy / Clear
- Container “errors focus” drops Loki querier cancel/EOF self-noise and GeoServer `Exceptions=SE_XML` request-parameter lines; Loki’s own service is omitted from the default stream (still selectable in Containers)
- Coverage gaps when Prom/Loki are missing

## Health and observability APIs

All routes require the normal dashboard bearer session and an active `developer` role:

| Method | Path | Notes |
|--------|------|--------|
| GET | `/api/system/health` | `overall` + services (Postgres, Supabase gateway, GeoServer, Storage, FastAPI). Proxied to FastAPI when `AUTH_API_URL` is set |
| GET | `/api/system/overview` | Inventory: users, survey category totals, pending deletions, locked logins, recent audit. Proxied to FastAPI when `AUTH_API_URL` is set |
| GET | `/api/system/observability/overview?hours=` | Situation, KPIs, platform services, latency snapshot, `unavailable[]` (hours 1–48) |
| GET | `/api/system/observability/metrics?hours=` | Chart series: audit/deletions per hour, survey categories, Prometheus rate series |
| GET | `/api/system/observability/failures?hours=&source=audit\|container` | Paginated audit security events or Loki container lines |
| GET | `/api/system/observability/stream?hours=&source=` | SSE live snapshots (`overview` / `metrics` / `failures` / `heartbeat` every ~10s). Auth via `Authorization: Bearer` (not EventSource). Max 2 concurrent streams per developer |

The System page opens a fetch-based SSE subscription (Live chip) and still supports manual **Refresh** via the REST GETs above. Cloudflare-friendly: no WebSocket upgrade.

Auth responses:

- Missing or invalid session: HTTP `401`
- Authenticated user without the active `developer` role: HTTP `403`
- Too many concurrent streams for the same account: HTTP `429`

Checks have a four-second timeout and report dependencies independently. Dependency response bodies, credentials, connection strings, and internal URLs are never included in JSON responses.

## Optional Prometheus / Grafana / Loki overlay

Grafana is **localhost ops tooling** — it is not embedded in the product UI. The dashboard BFF queries Prometheus and Loki server-side when env URLs are set.

```powershell
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.observability.yml --profile local up -d
```

Host ports (bound to `127.0.0.1`):

| Service | Port |
|---------|------|
| Prometheus | 9091 |
| Grafana | 3301 |
| Loki | 3102 |

Env keys (see `.env.docker.example`):

- `PROMETHEUS_URL` — inside compose: `http://prometheus:9090`
- `LOKI_URL` — inside compose: `http://loki:3100`
- `GRAFANA_ADMIN_PASSWORD` — Grafana login (default user `admin`)

FastAPI exposes unauthenticated `GET /metrics` for Prometheus scrape on the private Docker network (`road_condition_http_request_duration_seconds`).

When Prom/Loki are not running, observability endpoints still return HTTP `200` with `configured: false` / `unavailable[]` and the System page keeps working on in-app audit and inventory data.

Smoke: `npm run check:system-health` (expects 403 for non-developer / training). Set `SYSTEM_CHECK_DEVELOPER=1` with a developer login to assert 200.

SSE smoke: `npm run check:system-stream` against the dashboard (`DASHBOARD_URL`, default `http://127.0.0.1:3101`). Same `SYSTEM_CHECK_DEVELOPER=1` gate for a full first-tick assertion.

## Out of scope

- Embedding Grafana in the dashboard
- Redis request-metrics middleware / Celery metrics
- Public status page
- Full NSDI Platform section (Activity, Reach, Security, Maintenance as separate nav)
