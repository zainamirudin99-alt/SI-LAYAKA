import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { recordSystemActivity } from "@/lib/logs/activity-log";
import { resolveRouteByPath } from "@/lib/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

const RECENT_NAV_CACHE = new Map<string, number>();
const DEDUPE_WINDOW_MS = 12_000;

function isDuplicateRecent(key: string): boolean {
  const now = Date.now();
  const prev = RECENT_NAV_CACHE.get(key);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return true;
  }
  RECENT_NAV_CACHE.set(key, now);
  if (RECENT_NAV_CACHE.size > 500) {
    for (const [k, ts] of RECENT_NAV_CACHE.entries()) {
      if (now - ts > DEDUPE_WINDOW_MS * 2) RECENT_NAV_CACHE.delete(k);
    }
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: "Sesi tidak valid." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, message: "Payload JSON tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rawPath = String(body.path || "").trim();
    const matchedRoute = rawPath ? resolveRouteByPath(rawPath) : null;

    if (!matchedRoute) {
      return NextResponse.json(
        { success: true, skipped: true },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    const dedupeKey = `${user.nip}|${matchedRoute.path}`;
    if (isDuplicateRecent(dedupeKey)) {
      return NextResponse.json(
        { success: true, deduplicated: true },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    const menuLabel = matchedRoute.subTitle
      ? `${matchedRoute.title} · ${matchedRoute.subTitle}`
      : matchedRoute.title;

    const db = getKp4Supabase();
    await recordSystemActivity(db, {
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      actor_unit: user.unitEsIi || null,
      action_type: "menu_access",
      menu_key: matchedRoute.view,
      menu_label: menuLabel,
      route_path: matchedRoute.path,
      resource_type: "Halaman Menu",
      summary: `Mengakses menu ${menuLabel}`,
      details: {
        subKey: matchedRoute.subKey || null,
        navId: matchedRoute.navId,
      },
    });

    return NextResponse.json({ success: true }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (err) {
    console.warn("[POST /api/logs/track] warning:", err);
    return NextResponse.json({ success: false }, { status: 200, headers: NO_STORE_HEADERS });
  }
}
