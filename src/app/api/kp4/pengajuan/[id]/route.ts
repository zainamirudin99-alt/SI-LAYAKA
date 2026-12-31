import type { NextRequest } from "next/server";
import {
  canEditKp4Pengajuan,
  canReadKp4Pengajuan,
  canRemakeKp4Pengajuan,
  getKp4AuthenticatedUser,
  resolveUserKp4Access,
} from "@/lib/kp4/auth";
import { classifyKp4TemplateCategory, type Kp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity, logKp4StatusChange } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  buildKp4StagedStoragePath,
  generateAndStoreKp4Document,
  type Kp4PengajuanDocRecord,
} from "@/lib/kp4/document";
import { resolveEffectiveKp4Signer } from "@/lib/kp4/atasan-change";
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

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const isRemake = body.remake === true || body.remake === "true";
    const canModify = isRemake
      ? canRemakeKp4Pengajuan(user, existing)
      : canEditKp4Pengajuan(user, existing);

    if (!canModify) {
      return kp4Json(
        {
          success: false,
          message: isRemake
            ? "Hanya pengusul pemilik pengajuan yang dapat membuat ulang baris pengajuan KP4 ini."
            : "Pengajuan ini tidak dapat diubah (hanya pengusul pemilik yang dapat mengedit saat status Draft, Menunggu TTD Pengusul, atau Dikembalikan untuk Perbaikan).",
        },
        403
      );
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

    const autoSignerRes = await resolveKp4SignerFromDb(db, employee, {
      logFailure: false,
      actorRole: user.roleNormalized,
    });
    const signerRes = isRemake
      ? autoSignerRes
      : resolveEffectiveKp4Signer(autoSignerRes, existing.atasan_resolution_meta);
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
    const effectiveCategory =
      classifyKp4TemplateCategory(employee.status_kepegawaian) || existing.kategori_template;
    const activeTemplate = await fetchActiveKp4Template(db, effectiveCategory);
    const resolvedAtasanTutam =
      signerRes.signer?.tutam || signerRes.signer?.jabatan || existing.atasan_jabatan || null;
    const existingResolutionMeta =
      existing.atasan_resolution_meta && typeof existing.atasan_resolution_meta === "object"
        ? (existing.atasan_resolution_meta as Record<string, unknown>)
        : {};
    const nextResolutionMeta: Record<string, unknown> = {
      ...existingResolutionMeta,
      employeeCategory: signerRes.employeeCategory,
      employeeTier: signerRes.employeeTier,
      targetRoleLabel: signerRes.targetRoleLabel,
      resolvedCode: signerRes.code,
      atasanTutam: resolvedAtasanTutam,
    };
    if (isRemake) {
      delete nextResolutionMeta.ubah_atasan;
    }
    if (isRemake || !isDraft) {
      delete nextResolutionMeta.gdocs_has_pengusul_sig;
      delete nextResolutionMeta.gdocs_pengusul_sig_hash;
      delete nextResolutionMeta.gdocs_has_atasan_sig;
      delete nextResolutionMeta.gdocs_atasan_sig_hash;
      delete nextResolutionMeta.pdf_from_template;
    }

    const updatePayload: Record<string, unknown> = {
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
      atasan_jabatan: resolvedAtasanTutam,
      atasan_unit: signerRes.signer?.unit_kerja || existing.atasan_unit,
      atasan_level: signerRes.signer?.level || existing.atasan_level,
      atasan_source: signerRes.signer?.source || existing.atasan_source,
      atasan_resolution_meta: nextResolutionMeta,
      unit_es_ii: employee.unit_es_ii || existing.unit_es_ii || null,
      unit_es_iii: employee.unit_es_iii || existing.unit_es_iii || null,
      unit_es_iv: employee.unit_es_iv || existing.unit_es_iv || null,
      status: nextStatus,
      updated_at: nowIso,
    };

    if (isRemake) {
      updatePayload.nama_lengkap = String(
        employee.nama_lengkap || employee.nama || existing.nama_lengkap || user.nip
      ).trim();
      updatePayload.jns_kel = employee.jns_kel || existing.jns_kel || null;
      updatePayload.jenis_peg = employee.jenis_peg || existing.jenis_peg || null;
      updatePayload.status_kepegawaian =
        employee.status_kepegawaian || existing.status_kepegawaian || null;
      updatePayload.kategori_template = effectiveCategory;
      updatePayload.pangkat = employee.pangkat || null;
      updatePayload.golongan = employee.golongan || null;
      updatePayload.jabatan = employee.jabatan || null;
      updatePayload.unit_es_ii = employee.unit_es_ii || null;
      updatePayload.unit_es_iii = employee.unit_es_iii || null;
      updatePayload.unit_es_iv = employee.unit_es_iv || null;
      updatePayload.prodi = employee.unit_es_iv || employee.unit_es_iii || null;
      updatePayload.catatan_perbaikan = null;
      updatePayload.submitted_at = null;
      updatePayload.approved_at = null;
      updatePayload.completed_at = null;
      updatePayload.dokumen_docx_path = null;
      updatePayload.dokumen_pdf_path = null;
      updatePayload.dokumen_gdocs_url = null;
      updatePayload.dokumen_gdocs_id = null;
      updatePayload.dokumen_sha256 = null;
      updatePayload.dokumen_generated_at = null;
    }

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update(updatePayload)
      .eq("id", id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    if (isRemake) {
      // Buat ulang pada baris yang sama -> nonaktifkan seluruh TTD lama (pengusul & atasan)
      await db
        .from("kp4_signatures")
        .update({ is_active: false })
        .eq("pengajuan_id", id)
        .eq("is_active", true);
    }

    let finalRow = updated;
    if (!isDraft) {
      if (!isRemake) {
        // Data pengajuan diperbarui -> nonaktifkan TTD pengusul lama agar dokumen yang ditandatangani selalu versi terbaru
        await db
          .from("kp4_signatures")
          .update({ is_active: false })
          .eq("pengajuan_id", id)
          .eq("signer_role", "pengusul")
          .eq("is_active", true);
      }

      try {
        const gen = await generateAndStoreKp4Document({
          db,
          record: updated as Kp4PengajuanDocRecord,
          signatures: { pengusulDataUrl: null, atasanDataUrl: null },
          template: activeTemplate,
          extraProfile: buildKp4ExtraProfile(employee),
          createGdocsCopy: true,
          preserveSignatureAnchors: true,
          reuseExistingDocument: false,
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
            atasan_resolution_meta: {
              ...nextResolutionMeta,
              docx_used_custom_template: Boolean(gen.usedCustomTemplate),
              pdf_from_template: Boolean(gen.pdfFromTemplate && gen.pdfPath),
              gdocs_has_pengusul_sig: false,
              gdocs_has_atasan_sig: false,
            },
            updated_at: genAt,
          })
          .eq("id", id)
          .select("*")
          .maybeSingle();
        if (syncedRow) finalRow = syncedRow;
      } catch (genErr) {
        console.warn("[PATCH /api/kp4/pengajuan/[id]] document regenerate warning:", genErr);
      }
    }

    if (isRemake || existing.status !== nextStatus) {
      await logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: existing.status,
        to_status: nextStatus,
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        catatan: isRemake
          ? isDraft
            ? "Pengusul membuat ulang KP4 pada baris yang sama (disimpan sebagai draft, menggantikan data lama)."
            : "Pengusul membuat ulang KP4 pada baris yang sama (data lama diganti dan dokumen terbaru digenerate)."
          : existing.status === "dikembalikan_perbaikan"
            ? "Pengusul memperbarui data berdasarkan catatan perbaikan dan menghasilkan dokumen terbaru."
            : "Pembaruan pengajuan dan generate ulang dokumen KP4.",
      });
    }

    if (isRemake) {
      await logKp4Activity(db, {
        event_type: "pengajuan_remade",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap || user.nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Pengusul membuat ulang KP4 tahun ${validated.data.tahun} pada baris yang sama`,
        details: {
          previous_status: existing.status,
          next_status: nextStatus,
          tahun: validated.data.tahun,
          kategori_template: effectiveCategory,
        },
      });
    }

    return kp4Json({
      success: true,
      remade: isRemake,
      message: isRemake
        ? isDraft
          ? "Draft KP4 buat ulang berhasil disimpan dan menggantikan data lama pada baris yang sama."
          : "Pengajuan KP4 berhasil dibuat ulang pada baris yang sama dan dokumen terbaru telah digenerate."
        : isDraft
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

    // Hapus berkas biner DOCX/staged/PDF di storage bucket kp4-dokumen secara best-effort
    const storagePaths = [
      existing.dokumen_docx_path,
      existing.dokumen_docx_path ? buildKp4StagedStoragePath(existing.dokumen_docx_path) : null,
      existing.dokumen_pdf_path,
    ].filter((p): p is string => typeof p === "string" && p.trim().length > 0);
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
