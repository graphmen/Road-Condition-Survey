import { NextResponse } from "next/server";
import { rejectWriter } from "@/lib/auth/requestAuth";
import { MAX_SYNC_PHOTOS } from "@/lib/syncPayload";
import {
  PHOTO_CONTENT_TYPES,
  SURVEY_PHOTO_BUCKET,
  createSignedUploadUrls,
  photoStorageConfigured,
  type PhotoContentType,
} from "@/lib/photoStorage";
import { recordedByForSurvey } from "@/lib/surveyOwner";

export const dynamic = "force-dynamic";

const SURVEY_ID = /^[A-Za-z0-9_-]{1,100}$/;

function badRequest(error: string) {
  return NextResponse.json({ success: false, error }, { status: 400 });
}

export async function POST(req: Request) {
  let body: { survey_id?: unknown; count?: unknown; content_type?: unknown } | null = null;
  let invalidJson = false;
  try {
    body = await req.json();
  } catch {
    invalidJson = true;
  }

  const rejected = await rejectWriter(req, false);
  if (rejected) return rejected;

  if (invalidJson || !body || typeof body !== "object") {
    return badRequest("Request body is not valid JSON");
  }

  const surveyId = typeof body.survey_id === "string" ? body.survey_id.trim() : "";
  if (!surveyId || !SURVEY_ID.test(surveyId)) {
    return badRequest("survey_id must be 1-100 characters: letters, numbers, _ or -");
  }

  const count = body.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_SYNC_PHOTOS) {
    return badRequest(`count must be an integer from 1 to ${MAX_SYNC_PHOTOS}`);
  }

  let contentType: PhotoContentType | undefined;
  if (body.content_type !== undefined && body.content_type !== null && body.content_type !== "") {
    if (typeof body.content_type !== "string" || !PHOTO_CONTENT_TYPES.includes(body.content_type as PhotoContentType)) {
      return badRequest("content_type must be image/jpeg, image/png, or image/webp");
    }
    contentType = body.content_type as PhotoContentType;
  }

  if (!photoStorageConfigured()) {
    return NextResponse.json({ success: false, error: "Photo storage is not configured" }, { status: 503 });
  }

  let recordedBy: unknown;
  try {
    recordedBy = await recordedByForSurvey(surveyId);
  } catch {
    return NextResponse.json(
      { success: false, error: "Could not check who recorded this survey." },
      { status: 502 }
    );
  }

  // A survey with no recorded collector is a dashboard entry: only dashboard users may add photos.
  const ownedBySomeoneElse = recordedBy === null ? await rejectWriter(req, true) : await rejectWriter(req, false, recordedBy);
  if (ownedBySomeoneElse) return ownedBySomeoneElse;

  try {
    const signed = await createSignedUploadUrls(surveyId, count, contentType);
    return NextResponse.json({
      success: true,
      bucket: SURVEY_PHOTO_BUCKET,
      uploads: signed.uploads,
      expires_in: signed.expiresIn,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Photo storage refused the upload link." },
      { status: 502 }
    );
  }
}
