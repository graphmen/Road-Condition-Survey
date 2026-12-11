import fs from "fs";

const dockerPath = ".env.docker";
const localPath = ".env.local";

if (!fs.existsSync(dockerPath)) {
  console.error("Missing .env.docker. Run: node scripts/init-docker-env.mjs");
  process.exit(1);
}

let docker = fs.readFileSync(dockerPath, "utf8");

function readValue(name) {
  const match = docker.match(new RegExp("^" + name + "=(.*)$", "m"));
  if (!match || !match[1].trim()) {
    console.error(`Missing ${name} in .env.docker`);
    process.exit(1);
  }
  return match[1].trim();
}

const localOrigins = ["http://localhost:3101", "http://127.0.0.1:3101"];
if (!/^GEOSERVER_CORS_ORIGINS=/m.test(docker)) {
  docker += `\nGEOSERVER_CORS_ORIGINS=${localOrigins.join(",")}\n`;
} else {
  docker = docker.replace(/^GEOSERVER_CORS_ORIGINS=(.*)$/m, (_line, value) => {
    const origins = new Set(
      String(value)
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item && item !== "*")
    );
    for (const origin of localOrigins) origins.add(origin);
    return `GEOSERVER_CORS_ORIGINS=${[...origins].join(",")}`;
  });
}
fs.writeFileSync(dockerPath, docker);

const anonKey = readValue("ANON_KEY");
const serviceRoleKey = readValue("SERVICE_ROLE_KEY");
const jwtSecret = readValue("JWT_SECRET");
const apiPort = /^SUPABASE_API_PORT=(\d+)$/m.test(docker)
  ? docker.match(/^SUPABASE_API_PORT=(\d+)$/m)[1]
  : "8000";
const localEnv = `SUPABASE_URL=http://127.0.0.1:${apiPort}
SUPABASE_ANON_KEY=${anonKey}
SUPABASE_SERVICE_ROLE_KEY=${serviceRoleKey}
SUPABASE_JWT_SECRET=${jwtSecret}
AUTH_SECRET=zim-roads-dev-secret-change-in-production
AUTH_API_URL=http://127.0.0.1:8001
OFFLINE_MODE=false
NEXT_PUBLIC_GEOSERVER_URL=http://127.0.0.1:8080/geoserver
`;
fs.writeFileSync(localPath, localEnv);
console.log("Wrote .env.local for the Next.js app on this machine.");
console.log(`PostgREST: http://127.0.0.1:${apiPort}/rest/v1/`);
console.log("GeoServer: http://127.0.0.1:8080/geoserver");
console.log("Auth API proxy: http://127.0.0.1:8001 (AUTH_API_URL)");
