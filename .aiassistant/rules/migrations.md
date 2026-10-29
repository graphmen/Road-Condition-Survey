---
apply: always
---

# Schema and migrations

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/data-plane.md`.

- `backend/supabase_schema.sql` is the full schema. The db container runs it with `docker/supabase/99-roles.sql`, `zz-02-geoserver-views.sql` and `zz-03-grants.sql` only on first boot of an empty `supabase_db_data` volume. Editing those files does not change a database that already exists.
- To change an existing database, add an additive script in `backend/migrations/` (for example `add_survey_road_ruptures.sql`). Use `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` and `CREATE OR REPLACE VIEW`. Do not drop or rename a table or a column that holds survey data.
- Put the same change in `supabase_schema.sql` so that a fresh volume matches.
- Apply a migration to the local stack with `docker compose --env-file .env.docker exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < backend/migrations/<file>.sql`. Run it only when the user asks. Never apply it to the VPS or a hosted database without the user's go-ahead.
- `backend/migrate_db.py` runs the full schema against `DATABASE_URL`. Do not use it as the way to apply a single migration.
- Keep the table and column spellings the code already uses (`survey_shelvets`, `culvet_serviceability`).
- Store geometry as `GEOMETRY(..., 4326)`. Fill `geom_point` and `geom_segment` with the existing triggers (`update_point_asset_geom`, `update_road_segment_geom`). Do not compute geometry in the API.
- Add a GiST index on every new geometry column. GeoServer filters each WMS request by bounding box.
- Measure lengths and distances in metres with `::geography` or a projected CRS, never on raw degrees.
- PostgREST roles (`anon`, `authenticated`, `service_role`) need access to every survey table. `docker/supabase/zz-03-grants.sql` sets default privileges for tables created by `postgres`, so run migrations as `postgres`. If you run one as another role, add an explicit `GRANT` in it. Without access, `/api/roads` fails quietly for that category.

## A new survey category

Change all of these together:

1. Table in `backend/migrations/` and `backend/supabase_schema.sql`, plus grants.
2. For a road (line) type, a `gs_survey_*` view in `docker/supabase/zz-02-geoserver-views.sql` that exposes `geom_segment` as `geom`.
3. The layer and its condition column in `docker/geoserver/publish.mjs`, then republish (see `.aiassistant/rules/map-geoserver.md`).
4. The category in `categoryToTable` in `app/api/roads/route.ts`.
5. The key and `geoserverLayer` in `lib/mapLayers.ts`.
6. The form config in `mobile/src/pointAssetConfig.ts` or `sealedRoadConfig.ts`.
