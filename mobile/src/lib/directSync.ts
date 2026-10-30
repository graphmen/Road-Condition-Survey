import { categoryToTable, mapDraftToSupabaseTable, normaliseRecord } from "../../../lib/surveyRow.ts";
import type { SurveyDraft } from "./db.ts";
import { getDbToken, type DbToken } from "./dbToken.ts";
import {
  assignedPath,
  fileUploadWorks,
  jpegBytes,
  jpegFile,
  needsUpload,
  photoFingerprint,
} from "./photoUpload.ts";
import {
  collectSyncPhotos,
  describeSyncResponse,
  fetchWithTimeout,
  prepareSyncPayload,
  syncTimeoutMs,
} from "./prepareSyncPayload.ts";

type DraftDb = {
  updateDraft(id: string, fields: Partial<SurveyDraft>): Promise<unknown>;
};

function plainMessage(resStatus: number, message: string): string {
  const plain = message
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "")
    .trim();
  if (plain) return plain;
  if (resStatus >= 500) return `Server problem (HTTP ${resStatus}). Try again later.`;
  return `Server refused the survey (HTTP ${resStatus}).`;
}

async function refusedMessage(res: Response): Promise<string> {
  const data = await res.json().catch(() => null);
  const message = data && typeof data === "object" && typeof data.message === "string" ? data.message : "";
  return plainMessage(res.status, message);
}

function authHeaders(creds: DbToken, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${creds.token}`,
    apikey: creds.anonKey,
    ...extra,
  };
}

/** PostgREST answers a stale token with 401; Storage answers 400 or 403 with "jwt" in the body. */
async function tokenRejected(res: Response): Promise<boolean> {
  if (res.status === 401) return true;
  if (res.status !== 400 && res.status !== 403) return false;
  const text = await res.clone().text().catch(() => "");
  return /jwt|token.*expired/i.test(text);
}

async function callOnce(
  apiBase: string,
  sessionToken: string,
  creds: { current: DbToken },
  run: (token: DbToken) => Promise<Response>
): Promise<Response> {
  const first = await run(creds.current);
  if (!(await tokenRejected(first))) return first;
  // A 401 here from the dashboard throws SessionEndedError. Any other refusal is not a sign-out:
  // the 7-day session is still good, so the survey just stays queued.
  const fresh = await getDbToken(apiBase, sessionToken, { forceRefresh: true });
  if (!fresh) throw new Error("The server could not renew upload access. Try again later.");
  creds.current = fresh;
  const second = await run(fresh);
  if (await tokenRejected(second)) throw new Error("The server refused upload access. Try again later.");
  return second;
}

export async function sendSurveyDirect(input: {
  draft: SurveyDraft;
  db: DraftDb;
  apiBase: string;
  sessionToken: string;
  uploaded: Record<string, string>;
  onUploaded?: (fingerprint: string, path: string) => void | Promise<void>;
  onProgress?: (done: number, total: number) => void;
}): Promise<"sent" | "fallback"> {
  const creds = await getDbToken(input.apiBase, input.sessionToken);
  if (!creds) return "fallback";

  const draftRecord = input.draft as unknown as Record<string, unknown>;
  const photos = collectSyncPhotos(draftRecord);
  if (photos.some(needsUpload) && !fileUploadWorks()) return "fallback";

  const holder = { current: creds };
  const known = { ...input.uploaded };
  const paths: string[] = [];
  const total = photos.length;
  const persist = input.onUploaded
    ? input.onUploaded
    : async (fingerprint: string, path: string) => {
        known[fingerprint] = path;
        await input.db.updateDraft(input.draft.id, { uploaded_photos: { ...known } });
      };

  for (let index = 0; index < photos.length; index++) {
    const photo = photos[index];
    if (!needsUpload(photo)) {
      paths.push(photo);
      continue;
    }

    const fingerprint = photoFingerprint(photo);
    const expected = assignedPath(input.draft.id, index);
    if (known[fingerprint] === expected) {
      paths.push(expected);
      input.onProgress?.(index + 1, total);
      continue;
    }

    const bytes = jpegBytes(photo);
    const url = `${holder.current.supabaseUrl}/storage/v1/object/survey-photos/${expected}`;
    const put = await callOnce(input.apiBase, input.sessionToken, holder, (token) =>
      fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: authHeaders(token, { "Content-Type": "image/jpeg", "x-upsert": "true" }),
          body: jpegFile(bytes, `${index + 1}.jpg`),
        },
        syncTimeoutMs(bytes.length)
      )
    );
    if (!put.ok) {
      const putType = put.headers.get("content-type") || "";
      if (put.status === 404 || put.status === 503 || !putType.includes("json")) return "fallback";
      if (put.status >= 500) throw new Error(await describeSyncResponse(put));
      throw new Error(`Photo ${index + 1} of ${total} did not upload (HTTP ${put.status}).`);
    }
    paths.push(expected);
    known[fingerprint] = expected;
    await persist(fingerprint, expected);
    input.onProgress?.(index + 1, total);
  }

  const prepared = prepareSyncPayload(draftRecord, paths);
  const record = normaliseRecord(prepared);
  const category = String(record.asset_category || "");
  const table = categoryToTable[category];
  if (!table) {
    throw new Error(`Unknown survey category "${category}". Update the app and try again.`);
  }
  const row = mapDraftToSupabaseTable(record, table);
  row.survey_id = input.draft.id;
  row.asset_category = category;

  const body = JSON.stringify({ p_record: row });
  const res = await callOnce(input.apiBase, input.sessionToken, holder, (token) =>
    fetchWithTimeout(
      `${token.supabaseUrl}/rest/v1/rpc/submit_survey`,
      {
        method: "POST",
        headers: authHeaders(token, { "Content-Type": "application/json" }),
        body,
      },
      syncTimeoutMs(body.length)
    )
  );
  if (res.ok) return "sent";
  if (res.status === 400 || res.status === 403) throw new Error(await refusedMessage(res));
  const rpcType = res.headers.get("content-type") || "";
  if (res.status === 404 || res.status === 503 || !rpcType.includes("json")) return "fallback";
  throw new Error(await describeSyncResponse(res));
}
