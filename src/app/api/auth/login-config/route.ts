import { NextResponse } from "next/server";
import { getKp4Supabase } from "@/lib/kp4/db";
import { getLoginRegisterSetting } from "@/lib/auth-registration-setting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

/**
 * Endpoint publik ringan untuk menyinkronkan status tombol "Daftar Akun"
 * pada halaman login (tidak memuat data sensitif maupun PII).
 */
export async function GET() {
  try {
    const db = getKp4Supabase();
    const setting = await getLoginRegisterSetting(db);
    return NextResponse.json(
      {
        success: true,
        loginRegisterEnabled: setting.enabled,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      {
        success: true,
        loginRegisterEnabled: true,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }
}
