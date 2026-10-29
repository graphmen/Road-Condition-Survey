# Data services on localhost. Next.js stays on this machine (npm run dev), not in a container.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
node scripts/init-docker-env.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/write-localhost-env.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker compose --env-file .env.docker up -d
exit $LASTEXITCODE
