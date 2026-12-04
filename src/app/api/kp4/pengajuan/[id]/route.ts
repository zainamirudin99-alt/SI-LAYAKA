import type { NextRequest } from "next/server";
import {
  canEditKp4Pengajuan,
  canReadKp4Pengajuan,
  getKp4AuthenticatedUser,
  resolveUserKp4Access,
} from "@/lib/kp4/auth";
import type { Kp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4StatusChange } from "@/lib/kp4/db";
import { resolveKp4SignerFromDb } from "@/lib/kp4/signer";
import {
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
  validateKp4SubmissionPayload,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const { id } = await ctx.params;
    if (!isValidUuid(id)) {
      return kp4Json({ success: false, message: "ID pengajuan tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const { data: record, error } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error || !record) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    if (!canReadKp4Pengajuan(user, record)) {
      return kp4Json(
        { success: false, message: "Anda tidak memiliki izin mengakses pengajuan KP4 ini." },
        403
      );
    }

    const [sigsRes, logsRes] = await Promise.all([
      db
        .from("kp4_signatures")
        .select(
          "id, signer_role, signer_nip, signer_nama, signer_jabatan, signature_data_url, ink_color, stroke_width, signature_hash, is_active, signed_at"
        )
        .eq("pengajuan_id", id)
        .eq("is_active", true)
        .order("signed_at", { ascending: true }),
      db
        .from("kp4_status_logs")
        .select("id, from_status, to_status, actor_nip, actor_nama, actor_role, catatan, created_at")
        .eq("pengajuan_id", id)
        .order("created_at", { ascending: false }),
    ]);

    return kp4Json({
      success: true,
      pengajuan: record,
      signatures: sigsRes.data || [],
      statusLogs: logsRes.data || [],
    });
  } catch (err) {
    console.error("[GET /api/kp4/pengajuan/[id]] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat detail pengajuan KP4." }, 500);
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const { id } = await ctx.params;
    if (!isValidUuid(id)) {
      return kp4Json({ success: false, message: "ID pengajuan tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat) {
      return kp4Json({ success: false, message: "Akses Buat KP4 tidak aktif untuk akun Anda." }, 403);
    }

    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    if (!canEditKp4Pengajuan(user, existing)) {
      return kp4Json(
        {
          success: false,
          message:
            "Pengajuan ini tidak dapat diubah (hanya pengusul pemilik yang dapat mengedit saat status Draft, Menunggu TTD Pengusul, atau Dikembalikan untuk Perbaikan).",
        },
        403
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json({ success: false, message: "Data Utama pegawai tidak ditemukan." }, 404);
    }

    const mode = String(body.mode || "ready_to_sign").toLowerCase();
    const isDraft = mode === "draft";

    const validated = validateKp4SubmissionPayload(body, employee, {
      allowIncompleteDraft: isDraft,
    });
    if (!validated.ok) {
      return kp4Json({ success: false, message: validated.error }, 400);
    }

    const signerRes = await resolveKp4SignerFromDb(db, employee, {
      logFailure: !isDraft,
      actorRole: user.roleNormalized,
    });
    if (!isDraft && (!signerRes.ok || !signerRes.signer)) {
      return kp4Json(
        {
          success: false,
          code: signerRes.code,
          message: signerRes.message,
          signerResolution: signerRes,
        },
        422
      );
    }

    const nextStatus: Kp4Status = isDraft ? "draft" : "menunggu_ttd_pengusul";
    const nowIso = new Date().toISOString();

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update({
        tahun: validated.data.tahun,
        link_kp4_lama: validated.data.link_kp4_lama,
        perempuan_tanggung_suami_ortu: validated.data.perempuan_tanggung_suami_ortu,
        link_cortex_pajak: validated.data.link_cortex_pajak,
        ada_perubahan_data: validated.data.ada_perubahan_data,
        dokumen_pendukung: validated.data.dokumen_pendukung,
        data_tambahan: validated.data.data_tambahan,
        atasan_nip: signerRes.signer?.nip || existing.atasan_nip,
        atasan_nama: signerRes.signer?.nama_lengkap || existing.atasan_nama,
        atasan_jabatan: signerRes.signer?.jabatan || existing.atasan_jabatan,
        atasan_unit: signerRes.signer?.unit_kerja || existing.atasan_unit,
        atasan_level: signerRes.signer?.level || existing.atasan_level,
        atasan_source: signerRes.signer?.source || existing.atasan_source,
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    if (existing.status !== nextStatus) {
      await logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: existing.status,
        to_status: nextStatus,
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        catatan:
          existing.status === "dikembalikan_perbaikan"
            ? "Pengusul memperbarui data berdasarkan catatan perbaikan."
            : "Pembaruan pengajuan KP4.",
      });
    }

    return kp4Json({
      success: true,
      message: "Data pengajuan KP4 berhasil diperbarui.",
      pengajuan: updated,
      signerResolution: signerRes,
    });
  } catch (err) {
    console.error("[PATCH /api/kp4/pengajuan/[id]] error:", err);
    return kp4Json({ success: false, message: "Gagal memperbarui pengajuan KP4." }, 500);
  }
}
