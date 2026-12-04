import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid. Silakan login kembali." }, 401);
    }

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    return kp4Json({ success: true, access });
  } catch (err) {
    console.error("[GET /api/kp4/access] error:", err);
    return kp4Json({ success: false, message: "Gagal memeriksa hak akses KP4." }, 500);
  }
}
