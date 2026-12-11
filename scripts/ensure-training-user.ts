import fs from "fs";
import path from "path";
import { hashPassword } from "../lib/auth/password.ts";
import { supabaseServiceKey, supabaseUrl } from "../lib/supabaseServer.ts";
import {
  TRAINING_PASSWORD,
  TRAINING_USER_PROFILE,
  TRAINING_USERNAME,
} from "../lib/trainingCredentials.ts";

function loadEnvFile(): void {
  const file = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key]) continue;
    process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
}

async function rest(tableAndQuery: string, init: RequestInit = {}): Promise<Response> {
  const key = supabaseServiceKey();
  const base = supabaseUrl();
  if (!base || !key) throw new Error("database is not configured");
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  return fetch(`${base}/rest/v1/${tableAndQuery}`, { ...init, headers });
}

async function main(): Promise<void> {
  loadEnvFile();
  const existing = await rest(
    `app_users?id=eq.${encodeURIComponent(TRAINING_USER_PROFILE.id)}&select=id,role,is_active,is_training_account,must_change_password`
  );
  if (!existing.ok) {
    console.error("Training user was not saved:", existing.status);
    process.exit(1);
  }
  const rows = (await existing.json()) as Array<{
    id: string;
    role: string;
    is_active: boolean;
    is_training_account: boolean;
    must_change_password: boolean;
  }>;
  const current = rows[0];

  const hashProbe = await rest(
    `app_users?id=eq.${encodeURIComponent(TRAINING_USER_PROFILE.id)}&password_hash=not.is.null&select=id`
  );
  if (!hashProbe.ok) {
    console.error("Training user was not saved:", hashProbe.status);
    process.exit(1);
  }
  const hashed = ((await hashProbe.json()) as unknown[]).length > 0;

  const complete =
    !!current &&
    hashed &&
    current.is_training_account &&
    current.is_active &&
    current.role === TRAINING_USER_PROFILE.role &&
    current.must_change_password === false;

  if (!complete) {
    const profile = {
      ...TRAINING_USER_PROFILE,
      username: TRAINING_USERNAME,
      is_active: true,
      must_change_password: false,
      is_training_account: true,
      ...(hashed ? {} : { password_hash: hashPassword(TRAINING_PASSWORD) }),
    };
    const saved = await rest(current ? `app_users?id=eq.${encodeURIComponent(current.id)}` : "app_users", {
      method: current ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(profile),
    });
    if (!saved.ok) {
      console.error("Training user was not saved:", saved.status);
      process.exit(1);
    }
  }

  console.log("Training user ensured in app_users");
}

main().catch(() => {
  console.error("Training user was not saved");
  process.exit(1);
});
