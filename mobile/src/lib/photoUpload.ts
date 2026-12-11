// .ts extension so a node check can load this file the same way as prepareSyncPayload.ts.
import { Capacitor } from "@capacitor/core";
import { describeSyncResponse, fetchWithTimeout, syncTimeoutMs } from "./prepareSyncPayload.ts";

export class SessionEndedError extends Error {
  constructor() {
    super("Your session ended or the account is blocked. Sign in again to save surveys.");
    this.name = "SessionEndedError";
  }
}

type UploadLink = { path: string; url: string };

/**
 * CapacitorHttp replaces window.fetch on Android (capacitor.config.ts).
 * native-bridge convertBody does not send raw JPEG bytes for the usual body types:
 * - Uint8Array and ReadableStream are passed through TextDecoder, so a JPEG becomes
 *   a UTF-8 string. Content-Type image/* is tagged dataType "image", and
 *   CapacitorHttpUrlConnection only base64-decodes dataType "file". "image" and
 *   "binary" are written with body.toString() as UTF-8.
 * - ArrayBuffer and Blob are not special-cased, so they go out as dataType "json".
 * - File is read as base64 with dataType "file". Android then Base64-decodes it
 *   and writes the original bytes. Browser and Node fetch send a File as raw bytes.
 * So the PUT body is a File, through the same fetchWithTimeout the survey post uses.
 */
export function jpegFile(bytes: Uint8Array, name: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy], name, { type: "image/jpeg" });
}

/**
 * CapacitorHttpUrlConnection writes a "file" body only on Android 8+ (API 26); older phones
 * would store an empty photo and still get 200. minSdk is 24, so they keep sending base64.
 */
export function fileUploadWorks(): boolean {
  if (Capacitor.getPlatform() !== "android") return true;
  const major = Number(/Android (\d+)/.exec(navigator.userAgent)?.[1]);
  return !Number.isFinite(major) || major >= 8;
}

function isDataPhoto(photo: string): boolean {
  return photo.startsWith("data:");
}

function isBareBase64(photo: string): boolean {
  if (
    isDataPhoto(photo) ||
    photo.startsWith("http://") ||
    photo.startsWith("https://") ||
    photo.startsWith("surveys/")
  ) {
    return false;
  }
  return photo.length >= 16 && photo.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(photo);
}

export function needsUpload(photo: string): boolean {
  return isDataPhoto(photo) || isBareBase64(photo);
}

export function photoFingerprint(photo: string): string {
  return `${photo.length}:${photo.slice(-40)}`;
}

export function assignedPath(surveyId: string, index: number): string {
  return `surveys/${surveyId}/${index + 1}.jpg`;
}

export function jpegBytes(photo: string): Uint8Array {
  const payload = isDataPhoto(photo) ? photo.slice(photo.indexOf(",") + 1) : photo;
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function jsonContentType(res: Response): boolean {
  const type = res.headers.get("content-type") || "";
  return type.includes("json");
}

function readUploadLinks(data: unknown, count: number): UploadLink[] {
  if (!data || typeof data !== "object") {
    throw new Error("Photo storage returned an unexpected upload link.");
  }
  const body = data as { success?: unknown; uploads?: unknown };
  if (body.success !== true || !Array.isArray(body.uploads) || body.uploads.length !== count) {
    throw new Error("Photo storage returned an unexpected upload link.");
  }
  return body.uploads.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("Photo storage returned an unexpected upload link.");
    }
    const path = (item as { path?: unknown }).path;
    const url = (item as { url?: unknown }).url;
    if (typeof path !== "string" || !path || typeof url !== "string" || !url) {
      throw new Error("Photo storage returned an unexpected upload link.");
    }
    return { path, url };
  });
}

export async function uploadDraftPhotos(input: {
  apiBase: string;
  token: string;
  surveyId: string;
  photos: string[];
  uploaded: Record<string, string>;
  onUploaded?: (fingerprint: string, path: string) => void | Promise<void>;
  onProgress?: (done: number, total: number) => void;
}): Promise<string[] | null> {
  const { photos, uploaded, surveyId } = input;
  if (!photos.some(needsUpload)) return photos;
  if (!fileUploadWorks()) return null;

  const apiBase = input.apiBase.replace(/\/$/, "");
  const total = photos.length;
  const signBody = JSON.stringify({
    survey_id: surveyId,
    count: total,
    content_type: "image/jpeg",
  });
  const signRes = await fetchWithTimeout(
    `${apiBase}/api/photos/sign`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.token}`,
      },
      body: signBody,
    },
    syncTimeoutMs(signBody.length)
  );

  if (signRes.status === 401) throw new SessionEndedError();
  if (!jsonContentType(signRes)) return null;
  if (signRes.status === 404 || signRes.status === 503) return null;
  if (!signRes.ok) throw new Error(await describeSyncResponse(signRes));

  const links = readUploadLinks(await signRes.json(), total);
  const paths: string[] = [];

  for (let index = 0; index < photos.length; index++) {
    const photo = photos[index];
    const link = links[index];
    if (!needsUpload(photo)) {
      paths.push(photo);
      continue;
    }

    const fingerprint = photoFingerprint(photo);
    const expected = assignedPath(surveyId, index);
    if (uploaded[fingerprint] === expected && link.path === expected) {
      paths.push(expected);
      input.onProgress?.(index + 1, total);
      continue;
    }

    const bytes = jpegBytes(photo);
    const putRes = await fetchWithTimeout(
      link.url,
      {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg", "x-upsert": "true" },
        body: jpegFile(bytes, `${index + 1}.jpg`),
      },
      syncTimeoutMs(bytes.length)
    );
    if (!putRes.ok) {
      throw new Error(`Photo ${index + 1} of ${total} did not upload (HTTP ${putRes.status}).`);
    }
    paths.push(link.path);
    await input.onUploaded?.(fingerprint, link.path);
    input.onProgress?.(index + 1, total);
  }

  return paths;
}
