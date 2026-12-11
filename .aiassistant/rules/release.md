---
apply: always
---

# Collector releases

Follow `.aiassistant/rules/project.md` and `.aiassistant/rules/collector.md`.

There are two outputs:

| Output | Command | Lands in |
|---|---|---|
| Web preview of the collector | `npm run build:collector` | `public/collector/` (served at `/collector`) |
| Android APK | `npm run build:apk` | `public/downloads/motid-road-survey.apk` and `app-info.json` (served at `/download`) |

- `build:collector` deletes and replaces `public/collector/`. Old hashed files in `public/collector/assets/` disappearing from git is expected. Commit the new set together with `index.html`.
- `build:apk` (`scripts/build-apk.ps1`) writes `mobile/.env.capacitor` with the server URL, copies assets from `public/collector/`, runs `build:capacitor`, `npx cap sync android` and `gradlew assembleDebug`, and then calls `scripts/publish-apk.ps1`.
- `build:apk` needs `public/collector/coat_of_arms.png`, `zimbabwe_roads.geojson` and `favicon.svg`. Run `build:collector` first if they are missing.
- The version is in two places. Change both together: `versionCode` and `versionName` in `mobile/android/app/build.gradle`, and the `-Version`, `-VersionCode` and `-Changelog` defaults in `scripts/build-apk.ps1`. `versionCode` always goes up by one. `app-info.json` is generated, so do not edit it by hand.
- The default server URL is `https://road-condition-survey.vercel.app`. Do not build a release that points at `localhost` or a hosted Supabase URL.
- `.gitignore` excludes `*.apk` but keeps `public/downloads/*.apk`. Commit only the published APK, not the files under `mobile/android/app/build/`.
- Write the changelog in plain words for field collectors. Say what changed for them.
- Build or publish only when the user asks. Do not commit the release unless the user asks.
