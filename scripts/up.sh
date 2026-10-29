#!/bin/sh
# Local full stack only (includes the Next.js and FastAPI containers).
# On the VPS, use the command in the README. Do not run this script there.
set -e
cd "$(dirname "$0")/.."
node scripts/init-docker-env.mjs
exec docker compose --env-file .env.docker --profile local up -d --build "$@"
