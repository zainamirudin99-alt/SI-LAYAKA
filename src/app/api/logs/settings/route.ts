import { NextResponse, type NextRequest } from "next/server";
import { getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import {
  getLoginRegisterSetting,
  LOGIN_REGISTER_SETTING_KEY,
  setLoginRegisterSetting,
} from "@/lib/auth-registration-setting";
import { recordSystemActivity } from "@/lib/logs/activity-log";
import rpcHandler from "@/server/legacy-api/rpc.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

interface RpcSettingInternals {
  setLoginRegisterEnabledCache?: (enabled: boolean) => void;
}

async function assertSuperAdmin(req: NextRequest) {
  const user = await getKp4AuthenticatedUser(req);
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { success: false, message: "Sesi tidak valid. Silakan login kembali." },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
      user: null,
    };
  }

  // Ketat: Pengaturan di menu LOG hanya untuk Super Admin
  if (user.roleNormalized !== "super_admin") {
    return {
      errorResponse: NextResponse.json(
        {
          success: false,
          message:
            "Akses ditolak. Pengaturan sistem pada menu LOG hanya dapat diakses oleh Super Admin.",
        },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
      user: null,
    };
  }

  return { errorResponse: null, user };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await assertSuperAdmin(req);
    if (auth.errorResponse) return auth.errorResponse;

    const db = getKp4Supabase();
    const setting = await getLoginRegisterSetting(db);

    return NextResponse.json(
      {
        success: true,
        loginRegisterEnabled: setting.enabled,
        updatedAt: setting.updatedAt,
        updatedBy: setting.updatedBy,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/logs/settings] error:", err);
    return NextResponse.json(
      { success: false, message: "Gagal memuat pengaturan sistem pada menu LOG." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await assertSuperAdmin(req);
    if (auth.errorResponse || !auth.user) return auth.errorResponse!;

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, message: "Payload JSON tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (typeof body.loginRegisterEnabled !== "boolean") {
      return NextResponse.json(
        {
          success: false,
          message: "Field loginRegisterEnabled wajib berupa boolean (true/false).",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const enabled = body.loginRegisterEnabled;
    const db = getKp4Supabase();
    const actorLabel = auth.user.nama
      ? `${auth.user.nama} (${auth.user.nip})`
      : auth.user.nip;

    const updated = await setLoginRegisterSetting(db, enabled, actorLabel);

    try {
      const internals = (rpcHandler as unknown as { _internals?: RpcSettingInternals })
        ._internals;
      internals?.setLoginRegisterEnabledCache?.(enabled);
    } catch {
      // Non-fatal: rpc.js tetap membaca langsung dari Supabase
    }

    await recordSystemActivity(db, {
      actor_nip: auth.user.nip,
      actor_nama: auth.user.nama || auth.user.nip,
      actor_role: auth.user.roleNormalized,
      actor_unit: auth.user.unitEsIi || null,
      action_type: "update",
      menu_key: "activity-log",
      menu_label: "LOG · Aktivitas Sistem",
      route_path: "/log/aktivitas",
      resource_type: "Pengaturan Login",
      resource_id: LOGIN_REGISTER_SETTING_KEY,
      summary: enabled
        ? "Mengaktifkan opsi Daftar Akun pada halaman login"
        : "Menonaktifkan opsi Daftar Akun pada halaman login",
      details: {
        settingKey: LOGIN_REGISTER_SETTING_KEY,
        loginRegisterEnabled: enabled,
      },
    });

    return NextResponse.json(
      {
        success: true,
        loginRegisterEnabled: updated.enabled,
        updatedAt: updated.updatedAt,
        updatedBy: updated.updatedBy,
        message: enabled
          ? "Opsi Daftar Akun pada halaman login berhasil diaktifkan kembali."
          : "Opsi Daftar Akun pada halaman login berhasil dinonaktifkan.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[PATCH /api/logs/settings] error:", err);
    return NextResponse.json(
      { success: false, message: "Gagal menyimpan pengaturan Daftar Akun pada login." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
