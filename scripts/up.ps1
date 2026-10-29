# Local full stack only (includes the Next.js and FastAPI containers).
# On the VPS, use the command in the README. Do not run this script there.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
node scripts/init-docker-env.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
docker compose --env-file .env.docker --profile local up -d --build @args
exit $LASTEXITCODE
