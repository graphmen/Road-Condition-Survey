import { NextResponse } from "next/server";
import { DeletionRequest, UserProfile, getSupervisorRole } from "@/components/helpers";
import { appDb, appDbRead } from "@/lib/auth/appDb";
import { appendAuditLog } from "@/lib/auth/auditLog";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { authenticateRequest, authFailure, forbidden, unauthorized } from "@/lib/auth/requestAuth";

function text(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  return String(value);
}

function fromRow(row: Record<string, unknown>): DeletionRequest {
  return {
    id: String(row.id),
    survey_id: String(row.survey_id),
    table_name: String(row.table_name),
    asset_category: String(row.asset_category),
    asset_name: text(row.asset_name),
    requested_by: String(row.requested_by),
    requested_by_name: text(row.requested_by_name),
    assigned_approver_role: row.assigned_approver_role as DeletionRequest["assigned_approver_role"],
    assigned_approver_id: text(row.assigned_approver_id),
    province: text(row.province),
    district: text(row.district),
    reason: text(row.reason),
    status: row.status as DeletionRequest["status"],
    reviewed_by: text(row.reviewed_by),
    reviewed_by_name: text(row.reviewed_by_name),
    reviewed_at: text(row.reviewed_at),
    review_notes: text(row.review_notes),
    created_at: text(row.created_at) || new Date().toISOString(),
  };
}

async function listDeletions(): Promise<DeletionRequest[]> {
  const rows = await appDbRead<Record<string, unknown>[]>(
    "app_deletion_requests?select=*&order=created_at.desc"
  );
  return rows.map(fromRow);
}

async function findDeletion(id: string): Promise<DeletionRequest | null> {
  const rows = await appDbRead<Record<string, unknown>[]>(
    `app_deletion_requests?id=eq.${encodeURIComponent(id)}&select=*&limit=1`
  );
  return rows[0] ? fromRow(rows[0]) : null;
}

async function insertDeletion(request: DeletionRequest): Promise<DeletionRequest> {
  const response = await appDb("app_deletion_requests", {
    method: "POST",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    console.error("Deletion request was not saved:", response.status);
    throw new Error("Failed to process request");
  }
  const rows = (await response.json()) as Record<string, unknown>[];
  return fromRow(rows[0]);
}

async function updateDeletion(id: string, patch: Partial<DeletionRequest>): Promise<DeletionRequest | null> {
  const response = await appDb(`app_deletion_requests?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    console.error("Deletion request was not updated:", response.status);
    throw new Error("Failed to process request");
  }
  const rows = (await response.json()) as Record<string, unknown>[];
  return rows[0] ? fromRow(rows[0]) : null;
}

function sameArea(callerArea: string | undefined, requestArea: string | undefined): boolean {
  return !callerArea || !requestArea || requestArea.toLowerCase() === callerArea.toLowerCase();
}

/** Whether a pending request falls under the caller's approval scope. */
function canReview(user: UserProfile, r: DeletionRequest): boolean {
  if (user.role === "master_admin") return true;
  if (user.role === "national_coordinator") return r.assigned_approver_role === "national_coordinator";
  if (user.role === "provincial_coordinator") {
    return r.assigned_approver_role === "provincial_coordinator" && sameArea(user.province, r.province);
  }
  if (user.role === "district_coordinator") {
    return r.assigned_approver_role === "district_coordinator" && sameArea(user.district, r.district);
  }
  return false;
}

function failed(error: unknown) {
  const down = authFailure(error);
  if (down) return down;
  const message = error instanceof Error && error.message === "Failed to process request"
    ? error.message
    : "Failed to process request";
  return NextResponse.json({ success: false, error: message }, { status: 500 });
}

/** GET /api/deletions — List deletion requests assigned to caller role/jurisdiction */
export async function GET(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/deletions");
  if (proxied) return proxied;

  try {
    const auth = await authenticateRequest(request);
    if (!auth) return unauthorized();

    const scopedRequests = (await listDeletions()).filter(
      r => r.status !== "pending" || canReview(auth.user, r) // Show historical reviewed too
    );

    return NextResponse.json({ success: true, count: scopedRequests.length, requests: scopedRequests });
  } catch (error) {
    return failed(error);
  }
}

/** POST /api/deletions — Submit a new deletion request or review an existing request */
export async function POST(request: Request) {
  const proxied = await proxyAuthIfConfigured(request, "/api/deletions");
  if (proxied) return proxied;

  try {
    const auth = await authenticateRequest(request);
    if (!auth) return unauthorized();
    const { user } = auth;

    const body = await request.json();
    const { action } = body;

    // Action A: Request Deletion
    if (action === "request_deletion") {
      const { survey_id, table_name, asset_category, asset_name, reason } = body;

      if (!survey_id) {
        return NextResponse.json({ success: false, error: "Missing survey_id" }, { status: 400 });
      }

      const assigned_approver_role = getSupervisorRole(user.role);

      const newRequest: DeletionRequest = {
        id: `del-${Date.now()}`,
        survey_id,
        table_name: table_name || "road_surveys",
        asset_category: asset_category || "unknown",
        asset_name: asset_name || survey_id,
        requested_by: user.id,
        requested_by_name: user.full_name,
        assigned_approver_role,
        province: user.province || undefined,
        district: user.district || undefined,
        reason: reason || "Field defect error / duplicate entry",
        status: "pending",
        created_at: new Date().toISOString()
      };

      const saved = await insertDeletion(newRequest);

      await appendAuditLog({
        user_id: user.id,
        user_role: user.role,
        action: "DELETION_REQUESTED",
        target_id: survey_id,
        target_table: table_name,
        details: { reason, assigned_approver_role }
      });

      return NextResponse.json({
        success: true,
        message: `Deletion request submitted. Escalated to ${assigned_approver_role.replace(/_/g, " ")} for review.`,
        request: saved
      });
    }

    // Action B: Review (Approve / Reject) Deletion
    if (action === "review_deletion") {
      const { request_id, decision, review_notes } = body;

      if (!request_id || !decision || !["approved", "rejected"].includes(decision)) {
        return NextResponse.json({ success: false, error: "Missing request_id or valid decision" }, { status: 400 });
      }

      const target = await findDeletion(String(request_id));

      if (!target) {
        return NextResponse.json({ success: false, error: "Deletion request not found" }, { status: 404 });
      }
      if (target.status !== "pending") {
        return NextResponse.json({ success: false, error: "Deletion request was already reviewed" }, { status: 409 });
      }
      if (!canReview(user, target)) {
        return forbidden("This deletion request is not assigned to you");
      }

      const saved = await updateDeletion(target.id, {
        status: decision,
        reviewed_by: user.id,
        reviewed_by_name: user.full_name,
        reviewed_at: new Date().toISOString(),
        review_notes: review_notes || "",
      });
      if (!saved) {
        return NextResponse.json({ success: false, error: "Deletion request not found" }, { status: 404 });
      }

      await appendAuditLog({
        user_id: user.id,
        user_role: user.role,
        action: decision === "approved" ? "DELETION_APPROVED" : "DELETION_REJECTED",
        target_id: target.survey_id,
        target_table: target.table_name,
        details: { decision, review_notes }
      });

      return NextResponse.json({
        success: true,
        message: `Deletion request ${decision} successfully.`,
        request: saved
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ success: false, error: "Failed to process request" }, { status: 500 });
    }
    return failed(error);
  }
}
