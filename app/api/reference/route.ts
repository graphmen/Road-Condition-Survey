import { NextResponse } from "next/server";
import { appDbRead } from "@/lib/auth/appDb";
import { authenticateRequest, authFailure, unauthorized } from "@/lib/auth/requestAuth";

export const dynamic = "force-dynamic";

const CACHE_MS = 5 * 60 * 1000;

type ReferenceBody = {
  provinces: { name: string; sort_order: number }[];
  districts: { province: string; name: string }[];
  places: { name: string; province: string; district: string }[];
  highways: { id: string; name: string; color: string; km: number; geom?: string }[];
  categories: {
    key: string;
    table_name: string;
    label: string;
    condition_column: string | null;
    name_column: string | null;
    geometry_kind: string;
    sort_order: number;
  }[];
  documents: {
    id: string;
    kind: string;
    title: string;
    description: string | null;
    url: string | null;
    category: string | null;
    sort_order: number;
    details: Record<string, unknown> | null;
    created_at: string;
  }[];
};

let cached: { at: number; withGeometry: boolean; body: ReferenceBody } | null = null;

async function loadReference(withGeometry: boolean): Promise<ReferenceBody> {
  if (cached && cached.withGeometry === withGeometry && Date.now() - cached.at < CACHE_MS) {
    return cached.body;
  }
  const highwayColumns = withGeometry ? "id,name,color,km,geom" : "id,name,color,km";
  const [provinces, districts, places, highways, categories, documents] = await Promise.all([
    appDbRead<ReferenceBody["provinces"]>("ref_provinces?select=name,sort_order&order=sort_order.asc"),
    appDbRead<ReferenceBody["districts"]>("ref_districts?select=province,name&order=province.asc,name.asc"),
    appDbRead<ReferenceBody["places"]>("ref_places?select=name,province,district&order=name.asc"),
    appDbRead<ReferenceBody["highways"]>(`ref_highways?select=${highwayColumns}&order=id.asc`),
    appDbRead<ReferenceBody["categories"]>("ref_categories?select=key,table_name,label,condition_column,name_column,geometry_kind,sort_order&order=sort_order.asc"),
    appDbRead<ReferenceBody["documents"]>("app_documents?select=id,kind,title,description,url,category,sort_order,details,created_at&order=kind.asc,sort_order.asc"),
  ]);
  const body = { provinces, districts, places, highways, categories, documents };
  cached = { at: Date.now(), withGeometry, body };
  return body;
}

/** GET /api/reference — provinces, districts, places, highways, categories, documents. */
export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    if (!auth) return unauthorized();
    const geometry = new URL(request.url).searchParams.get("geometry") === "1";
    const body = await loadReference(geometry);
    return NextResponse.json({ success: true, ...body });
  } catch (error) {
    const down = authFailure(error);
    if (down) return down;
    console.error("Reference data was not loaded");
    return NextResponse.json({ success: false, error: "Reference data is unavailable right now." }, { status: 503 });
  }
}
