---
name: survey-category
description: Use when adding a new survey category (a new point asset or road type) or a new field that must flow from the collector through /api/roads into Postgres, GeoServer and the dashboard map. Covers the change in every layer, in order, and checking that the names match end to end.
---

# Add a survey category or field

Follow `.aiassistant/rules/migrations.md`, `api.md`, `map-geoserver.md` and `collector.md`. Do not commit unless the user asks.

## 1. Agree the names first

Write down, and confirm with the user:

- Category key (snake_case, like `road_rupture`), table name (`survey_<plural>`), and map layer key.
- Point or line. A line type needs a `gs_survey_*` view.
- The condition column GeoServer colours by, and its values (good, fair, poor, and so on, matching `getStatusColor`).
- The new fields: name, type, required or optional.

Check that no existing category already covers it.

## 2. Change each layer in order

1. Migration in `backend/migrations/add_<table>.sql`: table, geometry trigger and GiST index, run as `postgres` so the default grants apply. Use `add_survey_road_ruptures.sql` as the pattern. Mirror it in `backend/supabase_schema.sql`.
2. For a line type, the view in `docker/supabase/zz-02-geoserver-views.sql`.
3. `docker/geoserver/publish.mjs`: add the layer to `roadLayers` or `pointLayers`, and its condition column.
4. `app/api/roads/route.ts`: add it to `categoryToTable`. Keep the bulk list slim.
5. `lib/mapLayers.ts`: add the `OverlayLayerKey` and the layer entry with `geoserverLayer`.
6. Collector: the form in `mobile/src/pointAssetConfig.ts` or `sealedRoadConfig.ts`.

## 3. Apply and verify locally

- Apply the migration to the local database only, after the user agrees (see `migrations.md`).
- Republish GeoServer and run the `verify-map` skill for the new layer.
- Save one test survey from the collector dev server (`collector-dev` in `.claude/launch.json`) and check that it appears in `/api/roads` and on the map.
- Run `npx tsc --noEmit`, `npm run lint --prefix mobile` and `npm run build:web --prefix mobile`.

## 4. Report

Files changed in each layer, the final names, check results, and what still needs to happen outside localhost: applying the migration on the VPS, republishing GeoServer there, deploying the dashboard, and releasing a new APK with `release-apk`.
