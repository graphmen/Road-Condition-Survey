import { NextResponse } from "next/server";
import { authenticateRequest, authFailure, unauthorized } from "@/lib/auth/requestAuth";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth) return unauthorized("Session expired. Please sign in again.");
    return NextResponse.json({ success: true, user: auth.user });
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    throw error;
  }
}
