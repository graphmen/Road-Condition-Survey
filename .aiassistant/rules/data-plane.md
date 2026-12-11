---
apply: always
---

# Data plane

Follow `.aiassistant/rules/project.md`.

Vercel hosts the Next.js dashboard. Docker hosts the database and the map server.

| Service | Local bind |
|---|---|
| Dashboard | `localhost:3101` |
| PostgREST gateway | `127.0.0.1` and `SUPABASE_API_PORT` from `.env.docker` (54321 on this machine; 8000 if that port is free) |
| Postgres | `127.0.0.1:54322` |
| Studio | `127.0.0.1:54323` |
| GeoServer | `127.0.0.1:8080` |

- Local data stack: `powershell -ExecutionPolicy Bypass -File scripts/localhost.ps1`, then `npm run dev`.
- VPS data stack: `docker compose --env-file .env.docker --profile vps up -d`. Do not start the `web` or `api` profile on the VPS.
- `scripts/up.ps1` is the full local stack, not the VPS command.
- The database volume is `supabase_db_data`. Do not delete it. Do not run `init-docker-env.mjs --force` on an existing `.env.docker`; that rotates passwords and breaks the volume.
- Postgres in the db container must keep `POSTGRES_HOST=/var/run/postgresql` so first boot can create roles.
- PostgREST needs `PGRST_ADMIN_SERVER_PORT=3001` or its health check stays failed and the API never starts.
- Inside Compose, services reach each other by service name (`db`, `rest`, `supabase-api`, `geoserver`). `localhost` inside a container is that container.
- `depends_on` alone does not mean a service is ready. Use `condition: service_healthy` and a health check, as the existing services do.
- Bind new ports to `127.0.0.1` unless the service must be reachable from outside.
- Put setup in Compose, the SQL init files, or `scripts/`. Do not rely on manual changes inside a running container. A one-off migration is the exception (see `.aiassistant/rules/migrations.md`).
- Pin image versions. Do not use `latest`.
- Copy hosted rows with `node scripts/copy-hosted-data.mjs` only when the user asks. That script is read-only on the hosted database.
