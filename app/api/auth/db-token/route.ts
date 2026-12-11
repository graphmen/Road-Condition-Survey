import { NextResponse } from "next/server";
import { authenticateRequest, authFailure, rejectWriter } from "@/lib/auth/requestAuth";
import { collectorDbTokenConfigured, mintCollectorDbToken } from "@/lib/auth/dbToken";
import { proxyAuthIfConfigured } from "@/lib/auth/proxyToAuthApi";
import { supabaseAnonKey, supabasePublicUrl } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const proxied = await proxyAuthIfConfigured(req, "/api/auth/db-token");
  if (proxied) return proxied;

  try {
    const rejected = await rejectWriter(req, false);
    if (rejected) return rejected;

    const auth = await authenticateRequest(req);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: "Your session ended or the account is blocked. Sign in again to save surveys." },
        { status: 401 }
      );
    }

    if (auth.stored.must_change_password) {
      return NextResponse.json(
        { success: false, error: "You must change your password before accessing survey data." },
        { status: 403 }
      );
    }

    if (!collectorDbTokenConfigured()) {
      return NextResponse.json(
        { success: false, error: "Survey upload tokens are not configured" },
        { status: 503 }
      );
    }

    const minted = mintCollectorDbToken(auth.user.id);
    return NextResponse.json({
      success: true,
      token: minted.token,
      expires_at: minted.expiresAt,
      supabase_url: supabasePublicUrl(),
      anon_key: supabaseAnonKey(),
    });
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
}
