import fs from "fs";
import path from "path";

/** Outside public/ so the log is never served as a static file. */
const AUDIT_FILE = path.resolve(process.cwd(), "data", "audit-logs.json");

/** Keep the newest 500 entries of who did what to which record or account. */
export function appendAuditLog(log: Record<string, unknown>): void {
  try {
    let logs: unknown[] = [];
    if (fs.existsSync(AUDIT_FILE)) {
      logs = JSON.parse(fs.readFileSync(AUDIT_FILE, "utf-8"));
    }
    logs.unshift({ id: `log-${Date.now()}`, ...log, created_at: new Date().toISOString() });
    fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
    fs.writeFileSync(AUDIT_FILE, JSON.stringify(logs.slice(0, 500), null, 2), "utf-8");
  } catch (e) {
    console.error("Error appending audit log:", e);
  }
}
