import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
import { getKp4Supabase } from "@/lib/kp4/db";
import { checkGoogleDriveAccessibility } from "@/lib/kp4/drive";
import { kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);
    }

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canSeeMenu) {
      return kp4Json({ success: false, message: "Anda tidak memiliki akses ke fitur KP4." }, 403);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const result = await checkGoogleDriveAccessibility(String(body.url || ""));
    return kp4Json({ success: true, result });
  } catch (err) {
    console.error("[POST /api/kp4/verify-drive] error:", err);
    return kp4Json({ success: false, message: "Gagal memverifikasi tautan Google Drive." }, 500);
  }
}
