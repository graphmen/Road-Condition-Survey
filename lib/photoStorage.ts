import { supabasePublicUrl, supabaseServerKey, supabaseUrl } from "./supabaseServer.ts";

/** Survey photo objects in Supabase Storage. Old data: URLs stay in the survey row. */

export const SURVEY_PHOTO_BUCKET = "survey-photos";

/** Signed upload and view links. Storage's own default upload token lasts 60 seconds. */
export const SIGNED_URL_EXPIRES_IN = 3600;

const STORAGE_PHOTO_PATH = /^surveys\/[A-Za-z0-9_-]+\/\d+\.(jpg|png|webp)$/;

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];

export function isStoragePhotoPath(value: string): boolean {
  return STORAGE_PHOTO_PATH.test(value);
}

export function photoPathPrefix(surveyId: string): string {
  return `surveys/${surveyId}/`;
}

export function extensionForContentType(contentType: string | undefined): string {
  if (!contentType) return "jpg";
  return EXTENSION_BY_TYPE[contentType] || "jpg";
}

function publicSupabaseUrl(): string {
  return supabasePublicUrl();
}

const SIGNED_VIEW_PATH = new RegExp(`/storage/v1/object/sign/${SURVEY_PHOTO_BUCKET}/(surveys/[^?]+)`);

/** The storage path inside a signed view link this server handed out, or "". */
export function storagePathFromSignedUrl(value: string): string {
  if (!/^https?:\/\//i.test(value)) return "";
  try {
    const match = SIGNED_VIEW_PATH.exec(new URL(value).pathname);
    return match ? decodeURIComponent(match[1]) : "";
  } catch {
    return "";
  }
}

function serviceKey(): string {
  return supabaseServerKey();
}

export function photoStorageConfigured(): boolean {
  return supabaseUrl().length > 0 && serviceKey().length > 0;
}

function absoluteStorageUrl(relative: string): string {
  const base = publicSupabaseUrl();
  if (/^https?:\/\//i.test(relative)) {
    const parsed = new URL(relative);
    const path = `${parsed.pathname}${parsed.search}`;
    if (path.startsWith("/storage/v1")) return `${base}${path}`;
    return `${base}/storage/v1${path}`;
  }
  const path = relative.startsWith("/") ? relative : `/${relative}`;
  if (path.startsWith("/storage/v1")) return `${base}${path}`;
  return `${base}/storage/v1${path}`;
}

function tokenFromUrl(relative: string): string {
  try {
    const parsed = new URL(relative, "http://storage.local");
    return parsed.searchParams.get("token") || "";
  } catch {
    return "";
  }
}

async function storageRequest(path: string, init: RequestInit): Promise<Response> {
  const key = serviceKey();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(`${supabaseUrl()}/storage/v1${path}`, { ...init, headers, cache: "no-store" });
}

async function storageError(res: Response, action: string): Promise<never> {
  const detail = await res.text().catch(() => "");
  console.error(`Photo storage ${action} failed: HTTP ${res.status} ${detail.slice(0, 300)}`);
  throw new Error(`Photo storage ${action} failed`);
}

export type SignedUpload = { path: string; url: string; token: string };

export async function createSignedUploadUrls(
  surveyId: string,
  count: number,
  contentType?: string
): Promise<{ uploads: SignedUpload[]; expiresIn: number }> {
  const ext = extensionForContentType(contentType);
  const expiresIn = SIGNED_URL_EXPIRES_IN;
  const uploads: SignedUpload[] = [];
  for (let n = 1; n <= count; n += 1) {
    const path = `${photoPathPrefix(surveyId)}${n}.${ext}`;
    const res = await storageRequest(
      `/object/upload/sign/${SURVEY_PHOTO_BUCKET}/${path}`,
      {
        method: "POST",
        headers: { "x-upsert": "true", "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn }),
      }
    );
    if (!res.ok) await storageError(res, "upload sign");
    const body = (await res.json()) as { url?: unknown; token?: unknown };
    const relative = typeof body.url === "string" ? body.url : "";
    if (!relative) {
      console.error("Photo storage upload sign returned no url");
      throw new Error("Photo storage upload sign failed");
    }
    const token = typeof body.token === "string" && body.token ? body.token : tokenFromUrl(relative);
    uploads.push({ path, url: absoluteStorageUrl(relative), token });
  }
  return { uploads, expiresIn };
}

/** Replace storage paths with signed view URLs. data: URLs and other entries stay put. */
export async function createSignedViewUrls(paths: string[], expiresIn = SIGNED_URL_EXPIRES_IN): Promise<string[]> {
  const storagePaths = paths.filter((item) => isStoragePhotoPath(item));
  if (storagePaths.length === 0) return paths.slice();

  const res = await storageRequest(`/object/sign/${SURVEY_PHOTO_BUCKET}`, {
    method: "POST",
    body: JSON.stringify({ expiresIn, paths: storagePaths }),
  });
  if (!res.ok) await storageError(res, "view sign");

  const body: unknown = await res.json();
  const rows = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as { urls?: unknown }).urls)
      ? (body as { urls: unknown[] }).urls
      : [];

  const signedByPath = new Map<string, string>();
  rows.forEach((row, index) => {
    if (!row || typeof row !== "object") return;
    const item = row as { path?: unknown; signedURL?: unknown; signedUrl?: unknown; error?: unknown };
    if (item.error) {
      console.error("Photo storage view sign skipped a path");
      return;
    }
    const objectPath = typeof item.path === "string" && item.path ? item.path : storagePaths[index];
    const relative = typeof item.signedURL === "string" ? item.signedURL : typeof item.signedUrl === "string" ? item.signedUrl : "";
    if (!objectPath || !relative) return;
    signedByPath.set(objectPath, absoluteStorageUrl(relative));
  });

  return paths.map((item) => {
    if (!isStoragePhotoPath(item)) return item;
    const signed = signedByPath.get(item);
    if (!signed) {
      console.error("Photo storage view sign missed a path");
      return "";
    }
    return signed;
  }).filter((item) => item.length > 0);
}
