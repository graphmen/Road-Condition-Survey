---
name: local-stack
description: Use to start, restart, or health-check the local Road Condition data stack (Postgres/PostGIS, PostgREST, nginx gateway, Studio, GeoServer in Docker) and the Next.js dashboard on port 3101, or when /api/roads returns fallback or the map is blank because a service is down.
---

# Local data stack

Follow `.aiassistant/rules/data-plane.md` and `.aiassistant/rules/security.md`. Never print values from `.env.docker` or `.env.local`.

## 1. Check what is running

```bash
docker compose --env-file .env.docker ps
```

Expect `db`, `rest`, `supabase-api`, `meta`, `studio` and `geoserver` to be running and healthy. `geoserver-init` exits once it has published the layers. That is normal.

## 2. Start it

If services are missing or stopped:

```bash
powershell -ExecutionPolicy Bypass -File scripts/localhost.ps1
```

This writes `.env.docker` only if it is missing, updates `.env.local`, and runs `docker compose up -d`. Never add `--force` to `init-docker-env.mjs` when `.env.docker` already exists. Never remove the `supabase_db_data` volume.

Then start the dashboard with `preview_start` and the name `dashboard-dev` (from `.claude/launch.json`), or run `npm run dev`. Restart it after changing `.env.local`, because `NEXT_PUBLIC_GEOSERVER_URL` is inlined at build time.

## 3. Health checks

Run these one at a time and report each result:

- Postgres: `docker compose --env-file .env.docker exec -T db pg_isready -U postgres -h localhost`
- PostgREST through the gateway: request `http://127.0.0.1:<SUPABASE_API_PORT>/rest/v1/` and expect a response, not a refused connection. Read only the port from `.env.docker`.
- GeoServer: `http://127.0.0.1:8080/geoserver/web/` returns 200.
- Dashboard API: `http://localhost:3101/api/roads`. The list requires a signed-in user. Check that `fallback` is not `true`. `fallback: true` means the dashboard is serving `data/roads-cache.json` because it could not reach Postgres. That file is not public.

## 4. If something fails

- PostgREST unhealthy: check that `PGRST_ADMIN_SERVER_PORT=3001` is set on `rest`. Read `docker compose logs rest --tail 50`.
- db will not start on first boot: check that `POSTGRES_HOST=/var/run/postgresql` is set on `db`.
- Map blank but GeoServer is up: run the `verify-map` skill.
- Port 8000 taken: the gateway uses `SUPABASE_API_PORT` from `.env.docker` (54321 on this machine).

## 5. Report

Which services are up, the result of each check, and anything you could not check.
