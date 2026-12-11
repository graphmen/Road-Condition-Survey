# Fix: photo capture buttons disappear on tablets

Run from the repo root. Follow `.aiassistant/rules/project.md`, `.aiassistant/rules/collector.md` and `.aiassistant/rules/clean-code.md`.

## Problem

On a Samsung Galaxy Tab S11 (Android 16, 2560x1600, usually landscape) the Cancel and Capture buttons of the in-app camera are not visible, so collectors cannot take survey photos. Phones in portrait are fine.

## Likely cause

`mobile/src/components/PhotoCapture.tsx`, `captureViaGetUserMedia()` builds a full-screen overlay (`position: fixed; inset: 0; display: flex; flex-direction: column`) with a `<video>` (`flex: 1; width: 100%; object-fit: cover`) above a button bar.

The video has no `min-height: 0`, so as a flex item it keeps its intrinsic height. The stream asks for 1920x1080. At full tablet width in landscape the video is taller than the viewport and pushes the button bar below the screen. In phone portrait the video is short, so the bar shows.

Confirm this before changing anything else.

## Fix

Only touch `mobile/src/components/PhotoCapture.tsx`.

- Let the video shrink: `minHeight: "0"` (and a zero flex basis, e.g. `flex: "1 1 0"`), keep `objectFit: "cover"`.
- Stop the bar from shrinking: `flexShrink: "0"` on the button bar.
- Keep the existing safe-area bottom padding. Also respect `env(safe-area-inset-left/right)` if the bar can sit under the navigation bar in landscape.
- Use `100dvh` (with a `100vh` fallback) for the overlay height only if `inset: 0` alone is not enough.
- Do not change the capture logic, compression, camera constraints, or anything else in the file. Do not add a library. Do not lock screen orientation.

Also check the multi-photo grid rendered by `PhotoCapture` (the Add Photo button and thumbnails near the bottom of the file) for the same problem in a wide landscape layout, and fix it the same way if it applies.

## Check

- `npm run lint --prefix mobile`
- `npm run build:web --prefix mobile`
- In a browser at 1280x800 (tablet landscape, CSS px) and 412x915 (phone portrait), open the camera overlay and confirm Cancel and Capture are fully visible and tappable. If you cannot open the camera, say so.

## Report

Files changed, the root cause you confirmed, check results, and what you could not test. Do not commit. Do not build or install the APK.
