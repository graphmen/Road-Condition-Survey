# Zimbabwe Ministry of Transport - Road Condition Survey System

A comprehensive central repository and data collection system built for the Zimbabwe Ministry of Transport Infrastructural Development (Department of Roads). 

This system enables field surveyors to collect detailed road condition data (bridges, culverts, shelvets, road signs) offline in remote areas and sync them to a central analytics dashboard.

---

## 📂 Directory Structure

The project is structured as a monorepo:

*   `app/` - Next.js React frontend dashboard layout, pages, assets, and proxy API router.
*   `components/` - Shared UI components (dynamic Leaflet Map rendering, custom markers).
*   `public/` - Static assets, the collector build, and downloads. The survey list cache is `data/roads-cache.json` and is not served from `public/`.
*   `backend/` - FastAPI Python server connecting to Supabase database.
*   `mobile/` - Vite + React + TypeScript mobile app wrapped with Capacitor.

---

## ⚡ Setup & Local Development

### Prerequisites
*   Node.js (v18+) & npm
*   Python (v3.9+) & pip

### 1. Run the Next.js Frontend Dashboard
1.  Navigate to the root directory.
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Run the development server:
    ```bash
    npm run dev
    ```
4.  Open [http://localhost:3101](http://localhost:3101) in your browser.

### 2. Run the FastAPI Backend Service
1.  Navigate to the `backend/` directory.
2.  Install python dependencies:
    ```bash
    pip install -r requirements.txt
    ```
3.  Configure variables in `backend/.env` (override Supabase credentials or database settings here).
4.  Run the server:
    ```bash
    python -m uvicorn main:app --reload --port 8000
    ```
    *   API Documentation (Swagger UI) is available at [http://localhost:8000/docs](http://localhost:8000/docs).

### 3. Run the Mobile Client App
1.  Navigate to the `mobile/` directory.
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Run Vite dev server:
    ```bash
    npm run dev
    ```
4.  Open [http://localhost:5173](http://localhost:5173) in your browser to test the surveyor collect form interface.
5.  To build and sync with Capacitor:
    ```bash
    npm run build
    npx cap sync
    ```

---

## Test on localhost

Use this before the VPS. The Next.js app runs on your machine. Postgres, PostgREST, and GeoServer run in Docker and listen only on localhost.

```powershell
powershell -ExecutionPolicy Bypass -File scripts/localhost.ps1
npm run dev
```

That writes `.env.local` (gitignored) so `/api/roads` calls `http://127.0.0.1:8000` (or `SUPABASE_API_PORT` from `.env.docker` when 8000 is already taken) and the map calls `http://127.0.0.1:8080/geoserver`. It copies `SERVICE_ROLE_KEY` into `SUPABASE_SERVICE_ROLE_KEY` and `JWT_SECRET` into `SUPABASE_JWT_SECRET` for the dashboard server. Those names are server-only. Do not put them in a `NEXT_PUBLIC_` variable. If `SUPABASE_SERVICE_ROLE_KEY` is unset, the server also reads `SUPABASE_SERVICE_KEY`. It does not start Caddy or the Next.js container.

| Check | Address |
|---|---|
| Dashboard | http://localhost:3101 |
| Survey API | http://localhost:3101/api/roads |
| PostgREST | http://127.0.0.1:8000/rest/v1/ (host port is `SUPABASE_API_PORT` when set) |
| Photo storage | http://127.0.0.1:8000/storage/v1/status (same host port) |
| GeoServer admin | http://127.0.0.1:8080/geoserver/web |
| Studio | http://127.0.0.1:54323 |

The collector dev server proxies `/api` to the dashboard:

```powershell
npm run dev:mobile
```

Open http://localhost:5173/collector/ and keep the server URL on that same origin. Sync posts to `/api/roads` on port 3101.

Before the next collector APK, run `npm run check:apk` with the dashboard on port 3101 and the local data stack up. That exercises the requests the phone makes. It does not build an APK.

## User accounts

User accounts, deletion requests, and the audit log are rows in Postgres (`app_users`, `app_deletion_requests`, `app_audit_logs`). The dashboard server reads and writes them with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The anon key cannot read those tables. There are no built-in default passwords. If Postgres cannot be reached, sign-in returns an error instead of a fallback account.

A new database has no users until you seed it from `data/users-db.json`. That file is gitignored because it holds password hashes.

```powershell
node scripts/seed-app-users.mjs
```

The script also imports `data/deletions-db.json` and `data/audit-logs.json` when those files are present. It keeps each user's id. A second run updates names, roles, and flags, and leaves an existing password hash alone. Add `--overwrite-passwords` only when you mean to copy password hashes from the file again. Pass a JSON path as the first argument to read users from a different file.

On the VPS, apply `backend/migrations/add_app_users.sql` first, then run the same script with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set in the environment. Those variables override `.env.local`.

`scripts/ensure-training-user.ts` upserts the shared training account into `app_users` and does not replace a password hash that is already stored.

## Docker on a VPS

Vercel hosts the Next.js dashboard, `/api/roads`, and the collector download. The VPS hosts the database and the map server. Phones keep using the Vercel URL. The dashboard calls the VPS over HTTPS.

The VPS Compose profile starts Postgres/PostGIS, PostgREST, the Supabase nginx API, Studio, GeoServer, the one-shot layer publisher, Caddy, and the Collect backup worker. The Next.js `web` service and the FastAPI `api` service stay in the file for a local stack. They are not part of the VPS profile. The backup worker reads surveys from the internal Supabase API and copies new rows and photos to Collect.

| Public HTTPS | What it serves |
|---|---|
| `https://DATA_HOST/rest/v1/` | PostgREST. `SUPABASE_URL` is `https://DATA_HOST` with no `/rest/v1` suffix. |
| `https://MAPS_HOST/geoserver/.../wms` | GeoServer map services for workspace `road_condition`. |

Studio stays on `127.0.0.1:54323`. Postgres stays on `127.0.0.1:54322`. The Supabase API and GeoServer also bind to `127.0.0.1` (`8000` and `8080`) so the public internet reaches them only through Caddy. `/geoserver/web` and `/geoserver/rest` are refused on the public maps hostname. The admin UI is the SSH tunnel to `127.0.0.1:8080`, and GeoServer still asks for the admin password.

### Before the first start

Create `.env.docker` on the server with `node scripts/init-docker-env.mjs` if it does not exist yet. Do not commit that file. If it already exists, add these lines yourself:

```
DATA_HOST=data.your-domain
MAPS_HOST=maps.your-domain
GEOSERVER_CORS_ORIGINS=https://your-app.vercel.app
COLLECT_URL=http://41.174.184.62:8206
COLLECT_USERNAME=motid
COLLECT_PASSWORD=the-motid-collect-password
COLLECT_PROJECT_ID=551bc697-86a8-46e6-a31e-b7a64385d09f
```

`DATA_HOST` and `MAPS_HOST` are hostnames only. Point both DNS records at the VPS. `GEOSERVER_CORS_ORIGINS` is the browser origin of the Vercel site. Add a custom domain as a comma-separated second origin if you use one. Do not set this to `*`.

Open firewall ports `80` and `443` only.

### Start

Run this on the VPS. It does not build or start the Next.js dashboard:

```bash
docker compose --env-file .env.docker --profile vps up -d
```

A local machine that should also run the dashboard containers can use `scripts/up.ps1` or `scripts/up.sh`. Those scripts pass `--profile local` and are not the VPS command.

The first start loads `backend/supabase_schema.sql` into an empty database volume. Later starts keep that volume. Changing `POSTGRES_PASSWORD` after the first start does not update an existing volume.

### Vercel environment

Set these on the existing Vercel project, then redeploy so `NEXT_PUBLIC_GEOSERVER_URL` is baked into the browser bundle. `/api/roads` reads `SUPABASE_URL` at runtime. Until that variable is set, the route still falls back to the previous hosted project, so set it before you redeploy if this VPS database should be the one the site uses.

* `SUPABASE_URL` = `https://DATA_HOST` (no `/rest/v1` suffix)
* `SUPABASE_ANON_KEY` = `ANON_KEY` from the server `.env.docker`
* `SUPABASE_SERVICE_ROLE_KEY` = `SERVICE_ROLE_KEY` from the server `.env.docker` (server only; the photo routes also accept `SUPABASE_SERVICE_KEY` when this name is unset)
* `SUPABASE_JWT_SECRET` = `JWT_SECRET` from the server `.env.docker` (server only; signs the short-lived collector database token)
* `SUPABASE_PUBLIC_URL` (optional) = the address phones and browsers use for photo links, when it differs from `SUPABASE_URL`. Unset means `SUPABASE_URL`.
* `OFFLINE_MODE` = `false`
* `NEXT_PUBLIC_GEOSERVER_URL` = `https://MAPS_HOST/geoserver`
* `CORS_ALLOWED_ORIGINS` = the custom site origin, if you use one besides `*.vercel.app`

The API middleware already allows `*.vercel.app`. Collectors keep the Vercel URL in the app. Sync posts only to that server's `/api/roads`.

### Checks

On the VPS, after the stack is up:

```bash
curl -sI http://127.0.0.1:8000/rest/v1/
curl -s "http://127.0.0.1:8000/rest/v1/survey_bridges?select=survey_id&limit=1" \
  -H "apikey: YOUR_ANON_KEY" \
  -H "Authorization: Bearer YOUR_ANON_KEY"
curl -s "http://127.0.0.1:8080/geoserver/road_condition/wms?service=WMS&request=GetCapabilities" | grep road_condition
curl -sI "https://DATA_HOST/rest/v1/"
curl -s "https://MAPS_HOST/geoserver/road_condition/wms?service=WMS&request=GetCapabilities" | grep road_condition
```

The keyed request should return a JSON array (empty until rows exist). GetCapabilities should mention `road_condition`. Then open the Vercel site, or:

```bash
curl -s "https://YOUR_VERCEL_HOST/api/roads" 
```

That response should list the same survey rows the VPS database holds.

`https://MAPS_HOST/geoserver/web` should return 403. Studio and the admin UI:

```bash
ssh -L 54323:127.0.0.1:54323 -L 8080:127.0.0.1:8080 user@YOUR_VPS
```

Then use `http://127.0.0.1:54323` and `http://127.0.0.1:8080/geoserver/web` on your laptop.

### Copy existing survey rows

Run this from a machine that can reach the hosted database. It copies public table rows into the local Docker Postgres and does not drop the hosted project.

```powershell
node scripts/copy-hosted-data.mjs
```

`DATABASE_URL` in `.env` is the hosted database. The local password comes from the running Postgres container. To dump by hand instead:

```bash
pg_dump "postgresql://postgres:PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres?sslmode=require" \
  --data-only --no-owner --no-privileges \
  --table=survey_sealed_roads \
  --table=survey_gravel_roads \
  --table=survey_earth_roads \
  --table=survey_bridges \
  --table=survey_footbridges \
  --table=survey_rail_crossings \
  --table=survey_tollgates \
  --table=survey_laybys \
  --table=survey_busstops \
  --table=survey_junctions \
  --table=survey_road_ruptures \
  --table=survey_road_signs \
  --table=survey_shelvets \
  --table=survey_culverts \
  --table=survey_piped_causeways \
  --table=survey_drifts \
  --table=survey_grids \
  --table=survey_catchpits \
  --table=survey_traffic_calming \
  --table=survey_traffic_lights \
  --table=survey_streetlights \
  -f surveys.sql
```

Copy `surveys.sql` to the VPS and restore it into the local Postgres. The schema is already created by the container, so this load is rows only:

```bash
psql "postgresql://postgres:PASSWORD@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f surveys.sql
```

Use the `POSTGRES_PASSWORD` from `.env.docker` as `PASSWORD` in that local URL. Reload the GeoServer layers from the admin UI if GetCapabilities was checked before the restore.

## GitHub Setup & Push Guide

To push this monorepo to your GitHub repository:

1.  **Initialize Git**:
    ```bash
    git init
    ```
2.  **Add files to tracking**:
    ```bash
    git add .
    ```
3.  **Commit changes**:
    ```bash
    git commit -m "feat: initial commit of Zimbabwe Roads condition survey system stack"
    ```
4.  **Link to your remote GitHub repository** (replace with your URL):
    ```bash
    git remote add origin https://github.com/your-username/zimbabwe-roads-condition-survey.git
    git branch -M main
    ```
5.  **Push to GitHub**:
    ```bash
    git push -u origin main
    ```

---

## 🌐 Vercel Web App Deployment

Vercel natively builds and hosts the Next.js web application serverlessly.

### Steps to Deploy:
1.  Go to the [Vercel Dashboard](https://vercel.com) and click **Add New > Project**.
2.  Import your GitHub repository: `zimbabwe-roads-condition-survey`.
3.  Configure Project Settings:
    *   **Framework Preset**: Next.js
    *   **Root Directory**: `./` (Root directory of the monorepo, since Next.js configuration sits at the root).
4.  Add **Environment Variables** on Vercel:
    *   `SUPABASE_URL` = `https://DATA_HOST` (the VPS data API origin, with no `/rest/v1` suffix)
    *   `SUPABASE_ANON_KEY` = the `ANON_KEY` from the server `.env.docker`
    *   `SUPABASE_SERVICE_ROLE_KEY` = the `SERVICE_ROLE_KEY` from the server `.env.docker` (server only, never `NEXT_PUBLIC_`)
    *   `SUPABASE_JWT_SECRET` = the `JWT_SECRET` from the server `.env.docker` (server only, never `NEXT_PUBLIC_`)
    *   `OFFLINE_MODE` = `false`
    *   `NEXT_PUBLIC_GEOSERVER_URL` = `https://MAPS_HOST/geoserver`
    *   `CORS_ALLOWED_ORIGINS` = your custom site origin, if you use one besides `*.vercel.app`
5.  Click **Deploy**. The middleware already allows `*.vercel.app`.

---

## 📱 Mobile App Native Build (Android)

To add Android platform capabilities to the Capacitor app:

1.  Navigate to `mobile/`:
    ```bash
    cd mobile
    ```
2.  Add Android platform support:
    ```bash
    npx cap add android
    ```
3.  Build and copy assets:
    ```bash
    npm run build
    npx cap sync
    ```
4.  Open the project in Android Studio:
    ```bash
    npx cap open android
    ```
5.  Run/Build APK in Android Studio. The `CapacitorHttp` plugin is pre-configured in `capacitor.config.ts` to automatically bypass strict CORS webview constraints.

Or build from the command line:

```bash
cd mobile/android
.\gradlew.bat assembleDebug
```

The APK is written to `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

---

## 📲 Distribute APK to field collectors

Collectors install the app from a public download page on the web dashboard:

**Share this link:** `https://<your-domain>/download`

### Publish a new APK build

1. Build the Android APK (Android Studio or `gradlew assembleDebug` as above).
2. From the repo root, copy it into the hosted downloads folder:

```powershell
npm run publish:apk
# or with options:
powershell -ExecutionPolicy Bypass -File scripts/publish-apk.ps1 -Version "1.1" -ApkPath "path\to\app.apk"
```

This copies the file to `public/downloads/motid-road-survey.apk` and updates `public/downloads/app-info.json`.

3. Commit the APK + `app-info.json`, then redeploy the Next.js app (e.g. push to Vercel).
4. Send collectors: `https://<your-domain>/download`

Local test: [http://localhost:3101/download](http://localhost:3101/download)

The Settings panel on the dashboard also links to this page.
