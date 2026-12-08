import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { recordSystemActivity } from "@/lib/logs/activity-log";
import rpcHandler from "@/server/legacy-api/rpc.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

interface RpcResetInternals {
  resetUserPasswordToDefault: (
    db: ReturnType<typeof getKp4Supabase>,
    targetNip: string,
    actorNip: string
  ) => Promise<{
    ok: boolean;
    message?: string;
    nip?: string;
    reset_at?: string;
    reset_by?: string | null;
  }>;
}

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, message: "Sesi tidak valid. Silakan login kembali." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    // Ketat: Reset password melalui menu LOG → Password hanya untuk Super Admin
    if (user.roleNormalized !== "super_admin") {
      return NextResponse.json(
        {
          success: false,
          message:
            "Akses ditolak. Reset password pengguna hanya dapat dilakukan oleh Super Admin.",
        },
        { status: 403, headers: NO_STORE_HEADERS }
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

    const rawNip = String(body.nip || "").trim();
    const reason = String(body.reason || "").trim().slice(0, 240);
    if (!rawNip) {
      return NextResponse.json(
        { success: false, message: "NIP/NPPU/NUPK pegawai target wajib diisi." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const db = getKp4Supabase();
    const { data: emp, error: empErr } = await db
      .from("data_utama")
      .select("nip,nama_lengkap,nama,unit_es_ii,status_kepegawaian")
      .eq("nip", rawNip)
      .maybeSingle();

    if (empErr) {
      return NextResponse.json(
        { success: false, message: "Gagal memverifikasi data pegawai target." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    if (!emp || !emp.nip) {
      return NextResponse.json(
        { success: false, message: "Data pegawai dengan NIP/NPPU/NUPK tersebut tidak ditemukan." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const targetNip = String(emp.nip).trim();
    const targetNama = String(emp.nama_lengkap || emp.nama || targetNip).trim();
    const internals = (rpcHandler as unknown as { _internals: RpcResetInternals })._internals;

    const resetRes = await internals.resetUserPasswordToDefault(db, targetNip, user.nip);
    if (!resetRes.ok) {
      return NextResponse.json(
        { success: false, message: resetRes.message || "Gagal mereset password pengguna." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    // Rekam log audit tanpa pernah mencantumkan password, hash, atau token
    await recordSystemActivity(db, {
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      actor_unit: user.unitEsIi || null,
      action_type: "update",
      menu_key: "activity-log",
      menu_label: "LOG · Password",
      route_path: "/log/password",
      resource_type: "Reset Password Akun",
      resource_id: targetNip,
      summary: `Mereset password akun ${targetNama} (${targetNip}) kembali ke password default`,
      details: {
        targetNip,
        targetNama,
        targetUnit: emp.unit_es_ii || null,
        reason: reason || "Reset password oleh Super Admin",
        resetAt: resetRes.reset_at || new Date().toISOString(),
      },
    });

    return NextResponse.json(
      {
        success: true,
        nip: targetNip,
        nama: targetNama,
        reset_at: resetRes.reset_at || new Date().toISOString(),
        message: `Password akun ${targetNama} (${targetNip}) berhasil direset ke password default. Pengguna akan diminta mengganti password saat login berikutnya.`,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[POST /api/logs/passwords/reset] error:", err);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat mereset password pengguna." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
