import type { NextRequest } from "next/server";
import {
  canEditKp4Pengajuan,
  canReadKp4Pengajuan,
  getKp4AuthenticatedUser,
  resolveUserKp4Access,
} from "@/lib/kp4/auth";
import type { Kp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity, logKp4StatusChange } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  generateAndStoreKp4Document,
  type Kp4PengajuanDocRecord,
} from "@/lib/kp4/document";
import { resolveKp4SignerFromDb } from "@/lib/kp4/signer";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
  validateKp4SubmissionPayload,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
    const activeTemplate = await fetchActiveKp4Template(db, existing.kategori_template);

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
        template_id: activeTemplate?.source === "kp4_templates" ? activeTemplate.id : existing.template_id,
        template_nama: activeTemplate?.nama || existing.template_nama,
        template_tipe: activeTemplate?.tipe || existing.template_tipe,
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

    let finalRow = updated;
    if (!isDraft) {
      // Data pengajuan diperbarui -> nonaktifkan TTD pengusul lama agar dokumen yang ditandatangani selalu versi terbaru
      await db
        .from("kp4_signatures")
        .update({ is_active: false })
        .eq("pengajuan_id", id)
        .eq("signer_role", "pengusul")
        .eq("is_active", true);

      const gen = await generateAndStoreKp4Document({
        db,
        record: updated as Kp4PengajuanDocRecord,
        signatures: { pengusulDataUrl: null, atasanDataUrl: null },
        template: activeTemplate,
        extraProfile: buildKp4ExtraProfile(employee),
        createGdocsCopy: true,
        actor: { nip: user.nip, nama: updated.nama_lengkap || user.nama || user.nip },
      });
      const genAt = new Date().toISOString();
      const { data: syncedRow } = await db
        .from("kp4_pengajuan")
        .update({
          dokumen_docx_path: gen.docxPath,
          dokumen_pdf_path: gen.pdfPath,
          dokumen_gdocs_url: gen.gdocsUrl,
          dokumen_gdocs_id: gen.gdocsId,
          dokumen_sha256: gen.sha256,
          dokumen_generated_at: genAt,
          updated_at: genAt,
        })
        .eq("id", id)
        .select("*")
        .maybeSingle();
      if (syncedRow) finalRow = syncedRow;
    }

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
            ? "Pengusul memperbarui data berdasarkan catatan perbaikan dan menghasilkan dokumen terbaru."
            : "Pembaruan pengajuan dan generate ulang dokumen KP4.",
      });
    }

    return kp4Json({
      success: true,
      message: isDraft
        ? "Draft pengajuan KP4 berhasil diperbarui."
        : "Data diperbarui dan dokumen KP4 terbaru berhasil digenerate.",
      pengajuan: { ...finalRow, has_pengusul_signature: false },
      signerResolution: signerRes,
    });
  } catch (err) {
    console.error("[PATCH /api/kp4/pengajuan/[id]] error:", err);
    return kp4Json({ success: false, message: "Gagal memperbarui pengajuan KP4." }, 500);
  }
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    // Penghapusan ajuan KP4 hanya diizinkan untuk Admin dan Super Admin
    if (!user.isAdmin) {
      return kp4Json(
        {
          success: false,
          message: "Penghapusan ajuan KP4 hanya diizinkan untuk role Admin dan Super Admin.",
        },
        403
      );
    }

    const { id } = await ctx.params;
    if (!isValidUuid(id)) {
      return kp4Json({ success: false, message: "ID pengajuan tidak valid." }, 400);
    }

    const db = getKp4Supabase();
    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select(
        "id, tahun, nip, nama_lengkap, unit_es_ii, status, dokumen_docx_path, dokumen_pdf_path"
      )
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    // Hapus berkas biner DOCX/PDF di storage bucket kp4-dokumen secara best-effort
    const storagePaths = [existing.dokumen_docx_path, existing.dokumen_pdf_path].filter(
      (p): p is string => typeof p === "string" && p.trim().length > 0
    );
    if (storagePaths.length > 0) {
      try {
        await db.storage.from("kp4-dokumen").remove(storagePaths);
      } catch (storageErr) {
        console.warn("[DELETE /api/kp4/pengajuan/[id]] storage cleanup warning:", storageErr);
      }
    }

    const { error: delErr } = await db.from("kp4_pengajuan").delete().eq("id", id);
    if (delErr) throw delErr;

    await logKp4Activity(db, {
      event_type: "pengajuan_deleted",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: id,
      summary: `Menghapus ajuan KP4 ${existing.nama_lengkap} (${existing.nip}) tahun ${existing.tahun}`,
      details: {
        deleted_nip: existing.nip,
        deleted_nama: existing.nama_lengkap,
        tahun: existing.tahun,
        unit_es_ii: existing.unit_es_ii,
        previous_status: existing.status,
      },
    });

    return kp4Json({
      success: true,
      deletedId: id,
      message: `Ajuan KP4 atas nama ${existing.nama_lengkap} (${existing.tahun}) berhasil dihapus.`,
    });
  } catch (err) {
    console.error("[DELETE /api/kp4/pengajuan/[id]] error:", err);
    return kp4Json({ success: false, message: "Gagal menghapus ajuan KP4." }, 500);
  }
}
