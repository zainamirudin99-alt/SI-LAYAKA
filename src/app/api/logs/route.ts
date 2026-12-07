import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { querySystemActivityLogs } from "@/lib/logs/activity-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: "Sesi tidak valid. Silakan login kembali." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    // Ketat: Menu LOG hanya untuk Super Admin (Admin, User, Normal ditolak 403)
    if (user.roleNormalized !== "super_admin") {
      return NextResponse.json(
        {
          success: false,
          message:
            "Akses ditolak. Menu LOG hanya dapat diakses oleh role Super Admin (Admin tidak memiliki izin).",
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const sp = req.nextUrl.searchParams;
    const db = getKp4Supabase();
    const result = await querySystemActivityLogs(db, {
      q: sp.get("q") || undefined,
      role: sp.get("role") || undefined,
      menu: sp.get("menu") || undefined,
      action: sp.get("action") || undefined,
      dateFrom: sp.get("dateFrom") || undefined,
      dateTo: sp.get("dateTo") || undefined,
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 50),
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/logs] error:", err);
    return NextResponse.json(
      { success: false, message: "Gagal memuat data Log Aktivitas Sistem." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
