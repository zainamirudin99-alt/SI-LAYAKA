import type { NextRequest } from "next/server";
import {
  getKp4AuthenticatedUser,
  invalidateKp4SettingsCache,
  loadKp4AccessSettings,
} from "@/lib/kp4/auth";
import { getKp4Supabase, isMissingTableError, logKp4Activity } from "@/lib/kp4/db";
import { kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid. Silakan login kembali." }, 401);
    }
    if (!user.isAdmin) {
      return kp4Json(
        { success: false, message: "Pengaturan Admin KP4 hanya dapat diakses oleh Admin dan Super Admin." },
        403
      );
    }

    const db = getKp4Supabase();
    const { toggles, migrationPending } = await loadKp4AccessSettings(db, { bypassCache: true });

    let history: unknown[] = [];
    if (!migrationPending) {
      const { data } = await db
        .from("kp4_activity_logs")
        .select("id, event_type, actor_nip, actor_nama, actor_role, summary, details, created_at")
        .in("event_type", ["access_setting_updated", "template_updated"])
        .order("created_at", { ascending: false })
        .limit(15);
      history = Array.isArray(data) ? data : [];
    }

    return kp4Json({
      success: true,
      migrationPending,
      toggles,
      history,
    });
  } catch (err) {
    console.error("[GET /api/kp4/settings] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat pengaturan akses KP4." }, 500);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) {
      return kp4Json({ success: false, message: "Sesi tidak valid. Silakan login kembali." }, 401);
    }
    if (!user.isAdmin) {
      return kp4Json(
        { success: false, message: "Hanya Admin dan Super Admin yang berwenang mengubah akses KP4." },
        403
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const roleKey = String(body.role_key || "").trim().toLowerCase();
    if (roleKey !== "user" && roleKey !== "normal") {
      return kp4Json(
        {
          success: false,
          message: "role_key harus bernilai 'user' atau 'normal'. Akses Admin & Super Admin selalu aktif.",
        },
        400
      );
    }

    if (typeof body.enabled !== "boolean") {
      return kp4Json({ success: false, message: "Nilai 'enabled' harus bertipe boolean." }, 400);
    }

    const db = getKp4Supabase();
    const nowIso = new Date().toISOString();

    const { error } = await db.from("kp4_access_settings").upsert(
      {
        role_key: roleKey,
        enabled: body.enabled,
        updated_by_nip: user.nip,
        updated_by_nama: user.nama || user.nip,
        updated_at: nowIso,
      },
      { onConflict: "role_key" }
    );

    if (error) {
      if (isMissingTableError(error)) {
        return kp4Json(
          {
            success: false,
            message:
              "Tabel kp4_access_settings belum tersedia di Supabase. Jalankan migration 20261204000001_kp4_module.sql terlebih dahulu.",
          },
          503
        );
      }
      throw error;
    }

    const label = roleKey === "user" ? "Role User" : "Akun Normal";
    await logKp4Activity(db, {
      event_type: "access_setting_updated",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: roleKey,
      summary: `${label} akses KP4 diubah menjadi ${body.enabled ? "AKTIF" : "NONAKTIF"}`,
      details: { role_key: roleKey, enabled: body.enabled, updated_at: nowIso },
    });

    invalidateKp4SettingsCache();
    const { toggles } = await loadKp4AccessSettings(db, { bypassCache: true });
    return kp4Json({
      success: true,
      message: `Akses KP4 untuk ${label} berhasil ${body.enabled ? "diaktifkan" : "dinonaktifkan"}.`,
      toggles,
    });
  } catch (err) {
    console.error("[PUT /api/kp4/settings] error:", err);
    return kp4Json({ success: false, message: "Gagal menyimpan pengaturan akses KP4." }, 500);
  }
}
