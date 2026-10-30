import { randomBytes } from "crypto";
import { appDb, appDbRead, isAppDbUnavailable } from "./appDb";

const AUDIT_COLUMNS = "id,created_at,user_id,user_email,user_role,action,target_id,target_table,details,ip";

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

function detailsOf(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (value === undefined || value === null) return null;
  return { value: String(value) };
}

/**
 * Newest 500 rows. Older rows stay in the table.
 * A failed read is an outage, not an empty log.
 */
export async function listAuditLogs(): Promise<Record<string, unknown>[]> {
  return appDbRead<Record<string, unknown>[]>(
    `app_audit_logs?select=${AUDIT_COLUMNS}&order=created_at.desc&limit=500`
  );
}

/** Record who did what. A failed write must not fail the user's action. */
export async function appendAuditLog(log: Record<string, unknown>): Promise<void> {
  const entry = {
    id: typeof log.id === "string" && log.id ? log.id : `log-${Date.now()}-${randomBytes(4).toString("hex")}`,
    created_at: new Date().toISOString(),
    user_id: textOrNull(log.user_id),
    user_email: textOrNull(log.user_email),
    user_role: textOrNull(log.user_role),
    action: textOrNull(log.action) || "UNKNOWN",
    target_id: textOrNull(log.target_id),
    target_table: textOrNull(log.target_table),
    details: detailsOf(log.details),
    ip: textOrNull(log.ip ?? log.ip_address),
  };
  try {
    const response = await appDb("app_audit_logs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(entry),
    });
    if (!response.ok) console.warn("Audit log was not saved:", response.status);
  } catch (error) {
    console.warn("Audit log was not saved:", isAppDbUnavailable(error) ? "unavailable" : "error");
  }
}
