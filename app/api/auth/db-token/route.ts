import { NextResponse } from "next/server";
import { authenticateRequest, rejectWriter } from "@/lib/auth/requestAuth";
import { collectorDbTokenConfigured, mintCollectorDbToken } from "@/lib/auth/dbToken";
import { supabaseAnonKey, supabasePublicUrl } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const rejected = rejectWriter(req, false);
  if (rejected) return rejected;

  const auth = authenticateRequest(req);
  if (!auth) {
    return NextResponse.json(
      { success: false, error: "Your session ended or the account is blocked. Sign in again to save surveys." },
      { status: 401 }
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
}
