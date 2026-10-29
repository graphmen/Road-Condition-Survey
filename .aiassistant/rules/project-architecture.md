---
apply: always
---

# Project Architecture

Follow `.aiassistant/rules/project.md`.

- Dashboard routes stay in `app/`. Shared UI stays in `components/`. Map layer names stay in `lib/mapLayers.ts`.
- Survey reads and writes go through `app/api/roads/route.ts`. Do not add a second public survey API.
- Collector changes stay in `mobile/`. The collector posts to the dashboard `/api/roads`, never to a Supabase URL baked into the app.
- Schema, GeoServer views, and grants stay in `backend/supabase_schema.sql` and `docker/supabase/`.
- Do not introduce `features/projects`, Django apps, or a Pages Router.
- Keep one-off screens simple. Do not add a layer that nothing else uses.
