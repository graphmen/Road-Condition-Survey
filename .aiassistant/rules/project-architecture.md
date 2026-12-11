---
apply: always
---

# Project Architecture

Follow `.aiassistant/rules/project.md`.

- Dashboard routes stay in `app/`. Shared UI stays in `components/`. Map layer names stay in `lib/mapLayers.ts`.
- Dashboard survey reads stay on `app/api/roads/route.ts`. Collector sync uses Auth `db-token` then Supabase Storage + `submit_survey` (see `.aiassistant/rules/collector.md`). Do not bake a Supabase URL into the APK beyond what `db-token` returns.
- Auth login/`me`/`db-token`/password routes may run on FastAPI (`backend/routers/auth.py`) with Next proxying when `AUTH_API_URL` is set. See `.aiassistant/rules/auth.md`.
- Collector changes stay in `mobile/`.
- Schema, GeoServer views, and grants stay in `backend/supabase_schema.sql` and `docker/supabase/`.
- Do not introduce `features/projects`, Django apps, or a Pages Router.
- Keep one-off screens simple. Do not add a layer that nothing else uses.
