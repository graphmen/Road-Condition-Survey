import { Capacitor } from "@capacitor/core";

const viteEnv =
  typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : ({} as Record<string, string | undefined>);

/** Production dashboard URL baked into the APK (Settings → Server URL to change). */
export const DEFAULT_SERVER_URL =
  viteEnv.VITE_DEFAULT_SERVER_URL ||
  "https://road-condition-survey.vercel.app";

/**
 * Optional FastAPI Auth base (login / me / db-token).
 * When unset, auth uses the dashboard server URL (Next may proxy to Auth API).
 */
export const AUTH_API_URL = (viteEnv.VITE_AUTH_API_URL || "").trim().replace(/\/$/, "");

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/$/, "");
}

/** Base for /api/auth/* — Auth API when flagged, otherwise the survey server URL. */
export function resolveAuthApiBase(apiBase: string): string {
  if (AUTH_API_URL) return AUTH_API_URL;
  return normalizeServerUrl(apiBase);
}

/** localhost / emulator URLs cannot work on a physical phone. */
export function isLocalDevServerUrl(url: string | null | undefined): boolean {
  if (!url?.trim()) return true;
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "10.0.2.2" ||
      host === "[::1]"
    );
  } catch {
    return true;
  }
}

/** Resolve the backend URL, replacing stale localhost values on native devices. */
export function resolveStoredServerUrl(): string {
  const saved =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("roads_server_url")
      : null;

  if (Capacitor.isNativePlatform()) {
    if (!saved || isLocalDevServerUrl(saved)) {
      return normalizeServerUrl(DEFAULT_SERVER_URL);
    }
    return normalizeServerUrl(saved);
  }

  // Vite collector: talk to this origin so /api is same-origin (see vite proxy).
  // Ignore a saved production URL — browsers block localhost → vercel CORS.
  if (typeof window !== "undefined" && window.location.port === "5173") {
    return window.location.origin;
  }

  if (saved && !isLocalDevServerUrl(saved)) {
    return normalizeServerUrl(saved);
  }

  if (typeof window !== "undefined") {
    return normalizeServerUrl(window.location.origin);
  }

  return normalizeServerUrl(DEFAULT_SERVER_URL);
}

/** Persist production URL when a phone still has localhost from dev builds. */
export function ensureNativeServerUrl(): string {
  const resolved = resolveStoredServerUrl();
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem("roads_server_url");
    if (Capacitor.isNativePlatform() && saved !== resolved) {
      localStorage.setItem("roads_server_url", resolved);
    }
  }
  return resolved;
}
