---
apply: always
---

# Dashboard UI

Follow `.aiassistant/rules/project.md`.

- The dashboard is a client app. `"use client"` on map and panel modules is expected. Do not split them into Server Components unless the task is a server data change.
- Map drawing belongs in `components/MapView.tsx` and uses `WMSTileLayer`. Do not plot every survey as a Leaflet polyline or marker.
- Keep the existing inline styles and CSS variables (`--green`, `--text-muted`). Do not introduce Tailwind or a new component library.
- Layer toggles use the keys in `lib/mapLayers.ts`. A new survey category needs a table, a GeoServer layer, and a matching key.
- Selection from the map uses GeoServer GetFeatureInfo and the loaded record list. Keep that lookup by `survey_id`.
- Show loading, empty, and error states for data the user waits on. A failed request must not look the same as an empty list.
- Put a reused fetch or a reused piece of state logic in a hook in `hooks/` (like `useCategoryBrowse`). Keep one-off state local.
- Use real buttons and labelled inputs so the screen works from the keyboard. A map colour scale needs a legend.
