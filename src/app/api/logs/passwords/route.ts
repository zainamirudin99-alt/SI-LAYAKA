import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { queryPasswordMonitor } from "@/lib/logs/password-monitor";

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

    // Ketat: Submenu Password pada menu LOG hanya untuk Super Admin (Admin, User, Normal ditolak 403)
    if (user.roleNormalized !== "super_admin") {
      return NextResponse.json(
        {
          success: false,
          message:
            "Akses ditolak. Submenu Password pada menu LOG hanya dapat diakses oleh role Super Admin.",
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const sp = req.nextUrl.searchParams;
    const db = getKp4Supabase();
    const result = await queryPasswordMonitor(db, {
      q: sp.get("q") || undefined,
      unit: sp.get("unit") || undefined,
      status: sp.get("status") || undefined,
      sortBy: sp.get("sortBy") || undefined,
      sortDir: sp.get("sortDir") || undefined,
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 25),
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/logs/passwords] error:", err);
    return NextResponse.json(
      { success: false, message: "Gagal memuat data monitoring perubahan password." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
