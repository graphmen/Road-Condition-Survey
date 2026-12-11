import { NextResponse } from "next/server";

/** Upstream FastAPI Auth base, e.g. http://127.0.0.1:8001 or http://api:8000 in Docker. */
export function authApiUpstream(): string {
  const value = process.env.AUTH_API_URL;
  return typeof value === "string" ? value.trim().replace(/\/$/, "") : "";
}

export function authApiProxyEnabled(): boolean {
  return authApiUpstream().length > 0;
}

/**
 * Forward an auth request to FastAPI when AUTH_API_URL is set.
 * Returns null when the flag is off so the local Next handler runs.
 */
export async function proxyAuthIfConfigured(
  req: Request,
  path: string
): Promise<NextResponse | null> {
  const base = authApiUpstream();
  if (!base) return null;

  const headers = new Headers();
  const authorization = req.headers.get("authorization");
  if (authorization) headers.set("authorization", authorization);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const init: RequestInit = {
    method: req.method,
    headers,
    cache: "no-store",
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${base}${path}`, init);
  } catch (error) {
    console.error("Auth API proxy failed:", error instanceof Error ? error.name : "error");
    return NextResponse.json(
      { success: false, error: "Sign-in is unavailable right now. Try again shortly." },
      { status: 503 }
    );
  }

  const body = await upstream.arrayBuffer();
  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get("content-type");
  if (upstreamType) responseHeaders.set("content-type", upstreamType);

  return new NextResponse(body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
