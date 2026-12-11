---
name: verify-map
description: Use after any change to components/MapView.tsx, lib/mapLayers.ts, docker/geoserver/publish.mjs, the gs_survey_* views or a survey table, or when the dashboard map is blank or missing a layer. Checks that every layer in lib/mapLayers.ts is published in GeoServer and that WMS GetMap returns a PNG, and republishes if not.
---

# Verify the map

Follow `.aiassistant/rules/map-geoserver.md` and `.aiassistant/rules/testing.md`. The stack must be up (use `local-stack` first if needed).

## 1. Layers the dashboard asks for

Collect every `geoserverLayer` from `lib/mapLayers.ts` (`road_condition:survey_*`). These must match `roadLayers` and `pointLayers` in `docker/geoserver/publish.mjs`. Report any name that is in one file and not in the other.

## 2. Layers GeoServer serves

Request WMS GetCapabilities and list the published `road_condition:` layer names:

```bash
curl -s "http://127.0.0.1:8080/geoserver/road_condition/wms?service=WMS&version=1.1.1&request=GetCapabilities" | grep -o "<Name>road_condition:[a-z_]*</Name>" | sort -u
```

Every name from step 1 must be in this list. One missing name blanks the whole map, because `MapView` asks for all visible layers in one image.

## 3. GetMap returns an image

```bash
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" "http://127.0.0.1:8080/geoserver/road_condition/wms?service=WMS&version=1.1.1&request=GetMap&layers=road_condition:survey_sealed_roads&styles=&bbox=25,-23,34,-15&width=256&height=256&srs=EPSG:4326&format=image/png&transparent=true"
```

Expect `200 image/png`. A `text/xml` or `application/vnd.ogc.se_xml` response is a GeoServer error. Repeat the request without `-o /dev/null` to read it. Check any layer you changed the same way.

## 4. Republish if needed

If a layer or style is missing or out of date:

```bash
docker compose --env-file .env.docker run --rm --no-deps geoserver-init
```

Then repeat steps 2 and 3. If a table or view is missing, the schema change was not applied to the existing database. See `.aiassistant/rules/migrations.md`.

## 5. In the browser

For a visible change, open `http://localhost:3101` in the browser pane, turn on the affected layers, check that lines or points draw, click one to check that GetFeatureInfo opens the right record, and read the console for errors.

## 6. Report

Layers checked, any missing names, GetMap results, whether you republished, and whether you did the browser check.
