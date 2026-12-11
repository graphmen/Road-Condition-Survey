---
apply: always
---

# Collector app

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/api.md`.

- `mobile/` is a separate app: Vite, Capacitor 8, React 19, TypeScript 6. The dashboard uses React 18 and Next.js 14. Do not share components or packages between them. Copy a small helper only when both sides need it, as with `trainingCredentials.ts`.
- Progress: auth may hit the dashboard BFF or FastAPI Auth API (`AUTH_API_URL` / `VITE_AUTH_API_URL`); sync no longer uses `/api/roads`. See `.aiassistant/rules/auth.md`.
- The server URL comes from `mobile/src/lib/serverConfig.ts`. `VITE_DEFAULT_SERVER_URL` is baked in at build time. On a phone, a saved `localhost`, `127.0.0.1` or `10.0.2.2` URL is replaced with the default URL. Auth uses `<server>/api/auth/*` (or `VITE_AUTH_API_URL`). Sync goes straight to Supabase (`db-token` → Storage + `submit_survey`). Do not post surveys to `/api/roads` from the collector.
- Drafts are stored on the device (`mobile/src/lib/db.ts`, `SurveyDraft`). A sync failure must keep the draft. Upload one survey at a time and keep going when one fails.
- Shrink the upload with `prepareSyncPayload.ts` and `slimRawData.ts`. Do not send full-size photos or the whole `raw_data` again.
- Line surveys (sealed, gravel, earth) record a GPS segment in `components/SegmentTracker.tsx`. Start stays blocked until a road class is chosen. The road class comes back after a point pause. Keep both behaviours.
- Segment length limits come from `lib/segmentLimits.ts`: 500 m for urban sealed roads, 5 km for urban gravel and all rural roads, with a 75 m tolerance. Change the limits there, not in the tracker.
- GPS settings come from `lib/gpsConfig.ts` (high accuracy, 3 m target). Recording uses `@capgo/background-geolocation` and keep-awake (`lib/screenAwake.ts`), so it keeps working with the screen off. Do not swap in `navigator.geolocation` for segment recording.
- Road snapping in `lib/roadSnap.ts` matches points to `public/zimbabwe_roads.geojson` within `SNAP_MAX_METERS` (10 m) and checks direction and one-way roads. After you change it, run `node scripts/check-road-snap.mjs`.
- Point and road form fields come from `pointAssetConfig.ts` and `sealedRoadConfig.ts`. A new category needs the matching table and key on the server side. See `.aiassistant/rules/migrations.md`.
- Check with `npm run lint --prefix mobile` and `npm run build:web --prefix mobile`.
