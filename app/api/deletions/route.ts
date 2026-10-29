import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { DeletionRequest, UserProfile, getSupervisorRole } from "@/components/helpers";
import { authenticateRequest, forbidden, unauthorized } from "@/lib/auth/requestAuth";
import { appendAuditLog } from "@/lib/auth/auditLog";

const DELETIONS_FILE = path.resolve(process.cwd(), "data", "deletions-db.json");

function getDeletionsStore(): DeletionRequest[] {
  try {
    if (fs.existsSync(DELETIONS_FILE)) {
      const data = fs.readFileSync(DELETIONS_FILE, "utf-8");
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error("Error reading deletions-db.json:", e);
  }
  return [];
}

function writeDeletionsStore(items: DeletionRequest[]): void {
  try {
    fs.mkdirSync(path.dirname(DELETIONS_FILE), { recursive: true });
    fs.writeFileSync(DELETIONS_FILE, JSON.stringify(items, null, 2), "utf-8");
  } catch (e) {
    console.error("Error writing deletions-db.json:", e);
  }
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

/** GET /api/deletions — List deletion requests assigned to caller role/jurisdiction */
export async function GET(request: Request) {
  const auth = authenticateRequest(request);
  if (!auth) return unauthorized();

  const scopedRequests = getDeletionsStore().filter(
    r => r.status !== "pending" || canReview(auth.user, r) // Show historical reviewed too
  );

  return NextResponse.json({ success: true, count: scopedRequests.length, requests: scopedRequests });
}

/** POST /api/deletions — Submit a new deletion request or review an existing request */
export async function POST(request: Request) {
  const auth = authenticateRequest(request);
  if (!auth) return unauthorized();
  const { user } = auth;

  try {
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

      const store = getDeletionsStore();
      store.unshift(newRequest);
      writeDeletionsStore(store);

      appendAuditLog({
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
        request: newRequest
      });
    }

    // Action B: Review (Approve / Reject) Deletion
    if (action === "review_deletion") {
      const { request_id, decision, review_notes } = body;

      if (!request_id || !decision || !["approved", "rejected"].includes(decision)) {
        return NextResponse.json({ success: false, error: "Missing request_id or valid decision" }, { status: 400 });
      }

      const store = getDeletionsStore();
      const target = store.find(r => r.id === request_id);

      if (!target) {
        return NextResponse.json({ success: false, error: "Deletion request not found" }, { status: 404 });
      }
      if (target.status !== "pending") {
        return NextResponse.json({ success: false, error: "Deletion request was already reviewed" }, { status: 409 });
      }
      if (!canReview(user, target)) {
        return forbidden("This deletion request is not assigned to you");
      }

      target.status = decision;
      target.reviewed_by = user.id;
      target.reviewed_by_name = user.full_name;
      target.reviewed_at = new Date().toISOString();
      target.review_notes = review_notes || "";

      writeDeletionsStore(store);

      appendAuditLog({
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
        request: target
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message || "Failed to process request" }, { status: 500 });
  }
}
