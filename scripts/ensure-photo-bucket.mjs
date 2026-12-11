const bucket = "survey-photos";

function readEnv(name) {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

const supabaseUrl = readEnv("SUPABASE_URL").replace(/\/$/, "");
const serviceKey = readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("SUPABASE_SERVICE_KEY");

if (!supabaseUrl || !serviceKey) {
  console.error(`bucket ${bucket} failed: storage URL or service key is not set`);
  process.exit(1);
}

const res = await fetch(`${supabaseUrl}/storage/v1/bucket`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  },
  body: JSON.stringify({
    id: bucket,
    name: bucket,
    public: false,
    file_size_limit: 5 * 1024 * 1024,
    allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
  }),
});

const body = await res.text();
const alreadyExists = res.status === 409 || /already exists|duplicate/i.test(body);

if (res.ok) {
  console.log(`bucket ${bucket} created`);
} else if (alreadyExists) {
  console.log(`bucket ${bucket} already exists`);
} else {
  console.error(`bucket ${bucket} failed: HTTP ${res.status}`);
  process.exit(1);
}
