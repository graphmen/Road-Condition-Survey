---
name: release-apk
description: Use when the user asks to build, publish, or release a new MOTID Road Survey collector APK or to refresh the /collector web preview. Covers raising the version in both places, writing the changelog, running build:collector and build:apk, and checking the /download page.
---

# Release the collector APK

Follow `.aiassistant/rules/release.md` and `.aiassistant/rules/collector.md`. Build only when the user asks. Do not commit unless the user asks.

## 1. Agree the release

- Read the current version in `public/downloads/app-info.json` (`versionName`, `versionCode`).
- Propose the next version: `versionCode` + 1, and a `versionName` bump that fits the change. Draft a one-line changelog in plain words for field collectors from the commits since the last release (`git log --oneline`).
- Confirm the version and the changelog with the user before building.

## 2. Raise the version in both places

- `mobile/android/app/build.gradle`: `versionCode` and `versionName`.
- `scripts/build-apk.ps1`: the `-Version`, `-VersionCode` and `-Changelog` defaults.

Leave `app-info.json` alone. `publish-apk.ps1` writes it.

## 3. Check before building

```bash
npm run lint --prefix mobile
```

```bash
npm run build:web --prefix mobile
```

If road snapping changed, also run `node scripts/check-road-snap.mjs`. Stop and report if any check fails.

## 4. Build

Refresh the web preview (it also supplies the assets the APK copies):

```bash
npm run build:collector
```

Build and publish the APK. Gradle takes several minutes, so run it in the background:

```bash
npm run build:apk
```

Make sure the server URL is the production dashboard, not `localhost`.

## 5. Verify

- `public/downloads/app-info.json` shows the new `versionName`, `versionCode`, `changelog`, and a plausible `sizeBytes`.
- With the dashboard running, open `http://localhost:3101/download` and check that it shows the new version and the download link works.
- Open `http://localhost:3101/collector` if the preview changed.
- `git status` should show the new APK, `app-info.json`, `build.gradle`, `build-apk.ps1`, and a replaced `public/collector/`. Nothing from `mobile/android/app/build/` should be staged.

## 6. Report

Version, changelog, check results, build result, what you checked on `/download`, and that nothing is committed yet. Remind the user that collectors get the APK only after the dashboard is deployed.
