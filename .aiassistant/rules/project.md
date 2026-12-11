---
apply: always
---

# Road Condition Survey

These rules are the source of truth for AI-assisted changes in this repository. Inspect the relevant files before editing. Do not invent a portfolio site, a `features/` tree, or a Pages Router.

## What this repo is

The MOTID road condition system. Field collectors sync surveys. The dashboard lists, charts, and maps them.

- Next.js 14 App Router dashboard at the repo root. Dev server: `npm run dev` on port **3101**.
- `app/api/roads/route.ts` is the dashboard survey API. Collectors sync through Auth `db-token` then Supabase Storage + `submit_survey`, not `/api/roads`.
- `mobile/` is the Vite + Capacitor collector. Its dev server proxies `/api` to `127.0.0.1:3101` (auth may proxy to FastAPI via `AUTH_API_URL`).
- `backend/` is the FastAPI Auth/API service and `supabase_schema.sql`.
- Docker runs Postgres/PostGIS, PostgREST, the nginx API, Studio, and GeoServer. See `.aiassistant/rules/data-plane.md`.
- The map draws from GeoServer WMS. See `.aiassistant/rules/map-geoserver.md`.
- `data/roads-cache.json` is the offline list cache. It is not served publicly. See `.aiassistant/rules/offline-cache.md`.

## Layout

```text
app/                  Next.js routes, including app/api/roads/route.ts
components/           Dashboard UI, MapView, panels
lib/                  mapLayers, shared helpers used by the dashboard
mobile/               Collector app
backend/              FastAPI and supabase_schema.sql
docker/               GeoServer publisher, nginx, Caddy, SQL grants and views
scripts/              Local env, Docker up, collector build
public/               collector build, downloads
data/                 roads-cache.json (not public), account seed files
```

## How to change it

- Reuse the existing modules. Do not add a parallel data client or a second map stack.
- Match names already in the code: workspace `road_condition`, categories in `categoryToTable`, layer keys in `lib/mapLayers.ts`.
- The dashboard uses client components, Leaflet, and inline styles. Do not convert it to Tailwind, `next/image`, or Server Components as a drive-by.
- Do not commit `.env`, `.env.local`, `.env.docker`, dumps, or APK build output.
- Do not commit unless the user asks.
