---
apply: always
---

# Survey API

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/data-plane.md`.

- `GET/POST/PUT/DELETE` for surveys live in `app/api/roads/route.ts`. Inspect callers in `app/page.tsx` and `mobile/src/App.tsx` before changing the JSON shape.
- Read `SUPABASE_URL` and `SUPABASE_ANON_KEY` with `process.env["NAME"]` so the value is not inlined at build time.
- `NEXT_PUBLIC_GEOSERVER_URL` is inlined. Restart `npm run dev` after changing it.
- List responses stay slim. Do not attach `segment_geojson`, `raw_data`, or photo blobs to the bulk list. The map uses WMS. Photos load per record.
- When Postgres is down, return `data/roads-cache.json` with `fallback: true`. The file is not served publicly. Do not overwrite that file from a failed fetch. `GET /api/roads` requires a signed-in user.
- Return a clear status when a write cannot reach PostgREST. Do not pretend the save succeeded.
