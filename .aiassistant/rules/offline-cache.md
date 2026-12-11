---
apply: always
---

# Offline cache

Follow `.aiassistant/rules/project.md`.

- `data/roads-cache.json` is the list cache. It is not served from `public/`. The dashboard calls it "Offline Cache" when `/api/roads` returns `fallback: true`. A missing file returns an empty list.
- `writeLocalCache` runs only after a live read returns rows. A timeout or a connection error must leave the file unchanged.
- The in-memory `_cachedRecords` cache dies when the Next.js process restarts. The JSON file does not.
- The file is a slim list: counts, names, GPS, condition. It does not hold photo blobs, and it does not draw the map. Map lines need GeoServer and PostGIS.
- Do not delete or pretty-print that file as a cleanup. It is the copy the dashboard uses while Postgres is down.
- `node scripts/load-survey-cache.mjs` loads this file into the local survey tables. Run it only when the user wants that load.
