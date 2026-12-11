---
apply: always
---

# Verification

Follow `.aiassistant/rules/project.md`.

- This repo has no root Vitest, Playwright, or Storybook script. Do not add those tools for a small change.
- After a dashboard UI change, load `http://localhost:3101` and use the affected screen. A screenshot of a static page is not enough.
- After a map change, confirm a WMS `GetMap` for `road_condition:survey_sealed_roads` returns `image/png`, and that the layer names in `lib/mapLayers.ts` exist in GeoServer.
- After an API change, request `/api/roads` and check the `source` or `fallback` field. Do not treat a timeout as an empty database.
- Type-check the dashboard with `npx tsc --noEmit`. `npm run build` runs the same check that Vercel runs.
- After a collector change, run `npm run lint --prefix mobile` and `npm run build:web --prefix mobile`. After a road-snap change, run `node scripts/check-road-snap.mjs`.
- Before an APK release, run `npm run check:apk`. It checks the sync payload, survey row, road snap, collector client, direct writes, app users, and the collector HTTP API. It does not stop the database.
- After an Auth API change, run `npm run check:auth` against the FastAPI service. After a proxy or `AUTH_API_URL` change, run `npm run check:auth-proxy` against the dashboard. After users/recover changes, run `npm run check:auth-users`. After deletions changes, run `npm run check:auth-deletions`.
- When you fix a bug in pure logic (snapping, segment limits, payload shaping), add a case to a small check script like `scripts/check-road-snap.mjs` if it fits.
- Do not weaken or delete a check to make a change pass. Find out whether the code or the check is wrong.
- Say what you could not run. Do not claim a container or a browser check that did not happen.
