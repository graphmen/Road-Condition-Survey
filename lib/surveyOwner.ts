import { supabaseRestHeaders, supabaseServerKey, supabaseUrl } from "@/lib/supabaseServer";

/**
 * user_id stored with the survey: undefined when there is no such survey, null when it exists
 * without a recorded collector (dashboard entry or old import). Throws if the lookup fails.
 */
export async function recordedByForSurvey(surveyId: string): Promise<unknown> {
  const url = supabaseUrl();
  const key = supabaseServerKey();
  if (!url || !key || !surveyId) return undefined;

  const res = await fetch(
    `${url}/rest/v1/road_surveys?survey_id=eq.${encodeURIComponent(surveyId)}&select=raw_data&limit=1`,
    { headers: supabaseRestHeaders(), cache: "no-store" }
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error(`Survey owner lookup failed: HTTP ${res.status} ${detail.slice(0, 300)}`);
    throw new Error("Survey owner lookup failed");
  }

  const rows: unknown = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const row = rows[0] as { raw_data?: unknown };
  let raw = row?.raw_data;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const userId = (raw as { user_id?: unknown }).user_id;
  return userId ? userId : null;
}
