---
apply: always
---

# Map and GeoServer

Follow `.aiassistant/rules/project.md`.

- `components/MapView.tsx` requests one WMS image for the visible layers. A bad layer name fails the whole image. Check every name against GeoServer before combining them.
- Workspace: `road_condition`. Store: `roads_postgis` on host `db`, database `postgres`, schema `public`.
- Road layers read views `gs_survey_sealed_roads`, `gs_survey_gravel_roads`, and `gs_survey_earth_roads` (`geom_segment` as `geom`). Point layers read the survey tables.
- The Shelverts layer is `road_condition:survey_shelvets`. The category key remains `shelvet`.
- `road_condition:ref_road_network` is the national road-line overlay. It is off until the user turns it on.
- Styles come from `docker/geoserver/publish.mjs`. Roads use `road_condition`. Each point layer uses its own condition column. Colors match `getStatusColor` in `components/helpers.ts`: good `#006633`, fair `#f59e0b`, poor `#dc2626`, mixed `#7c3aed`, under construction `#2563eb`, anything else `#6b7280`.
- Republish with `docker compose --env-file .env.docker run --rm --no-deps geoserver-init`.
- A click uses `GetFeatureInfo` and looks up `survey_id` in the loaded records.
- Do not put `segment_geojson` back on the bulk `/api/roads` payload to draw the map.
