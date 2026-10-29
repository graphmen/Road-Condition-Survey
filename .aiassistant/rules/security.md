---
apply: always
---

# Security

Follow `.aiassistant/rules/project.md`.

- Never commit or print `.env`, `.env.local`, `.env.docker`, anon JWTs, service-role keys, or `POSTGRES_PASSWORD`.
- `NEXT_PUBLIC_` values are public. Only the GeoServer browser URL belongs there.
- GeoServer admin and PostGIS stay on localhost binds. Do not publish `/geoserver/web` or `/geoserver/rest` on the public maps host. Caddy already refuses those paths.
- Do not put a database password or a hosted Supabase URL back into `mobile/`.
- Do not log survey photo payloads or full record dumps.
- Check permissions on the server. Hiding a button in React or the collector is not access control. See `.aiassistant/rules/auth.md`.
- Never trust input from the browser or the phone. Validate the fields an API route uses before it writes them.
- Check uploaded photos for type and size. Do not trust a file name or extension that the client sends.
- Do not return stack traces, PostgREST or Postgres error bodies, or internal paths to the client. Log them on the server.
- Do not return password hashes or reset tokens from an API. Use `stripSecrets` for user objects.
- `OFFLINE_MODE=false` means the app tries the server first. Do not flip it to skip the database unless the user asks.
