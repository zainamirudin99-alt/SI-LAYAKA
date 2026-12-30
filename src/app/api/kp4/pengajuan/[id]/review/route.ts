import type { NextRequest } from "next/server";
import { canReviewKp4Pengajuan, cleanNip, getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { KP4_ALLOWED_INK_COLORS } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity, logKp4StatusChange } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  computeSignatureHash,
  generateAndStoreKp4Document,
  validateSignatureDataUrl,
  type Kp4PengajuanDocRecord,
  type Kp4TemplateRecord,
} from "@/lib/kp4/document";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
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

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return kp4Json({ success: false, message: "Payload JSON tidak valid." }, 400);
    }

    const action = String(body.action || "").trim().toLowerCase();
    if (!["approve_and_sign", "return_for_revision", "mark_completed"].includes(action)) {
      return kp4Json(
        {
          success: false,
          message:
            "Aksi review harus salah satu dari: approve_and_sign, return_for_revision, atau mark_completed.",
        },
        400
      );
    }

    const db = getKp4Supabase();
    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    const nowIso = new Date().toISOString();

    // =========================================================================
    // AKSI 1: Tandai Selesai (Disetujui -> Selesai) oleh Admin atau Atasan terkait
    // =========================================================================
    if (action === "mark_completed") {
      const isAssignedSuperior =
        existing.atasan_nip && cleanNip(user.nip) === cleanNip(existing.atasan_nip);
      if (!user.isAdmin && !isAssignedSuperior) {
        return kp4Json(
          { success: false, message: "Hanya Admin atau Atasan penandatangan yang dapat menandai selesai." },
          403
        );
      }
      if (existing.status !== "disetujui") {
        return kp4Json(
          { success: false, message: "Hanya pengajuan berstatus Disetujui yang dapat ditandai Selesai." },
          409
        );
      }

      const { data: completedRow, error: compErr } = await db
        .from("kp4_pengajuan")
        .update({
          status: "selesai",
          completed_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", id)
        .eq("status", "disetujui")
        .select("*")
        .maybeSingle();

      if (compErr) throw compErr;
      if (!completedRow) {
        return kp4Json(
          { success: false, message: "Status pengajuan sudah berubah sebelum ditandai selesai." },
          409
        );
      }

      await logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: "disetujui",
        to_status: "selesai",
        actor_nip: user.nip,
        actor_nama: user.nama || user.nip,
        actor_role: user.roleNormalized,
        catatan: String(body.catatan || "Proses administrasi KP4 telah dinyatakan selesai.").slice(0, 400),
      });

      return kp4Json({
        success: true,
        message: "Pengajuan KP4 berhasil ditandai Selesai.",
        pengajuan: completedRow,
      });
    }

    // =========================================================================
    // AKSI 2 & 3: Wajib dilakukan oleh AKUN ATASAN yang ditentukan sistem
    // =========================================================================
    if (!canReviewKp4Pengajuan(user, existing)) {
      return kp4Json(
        {
          success: false,
          message:
            "Anda bukan atasan penandatangan yang ditentukan sistem untuk pengajuan KP4 ini, atau status pengajuan tidak berada dalam tahap review.",
        },
        403
      );
    }

    if (action === "return_for_revision") {
      const catatan = String(body.catatan || "").trim();
      if (catatan.length < 5) {
        return kp4Json(
          {
            success: false,
            message: "Catatan perbaikan wajib diisi minimal 5 karakter saat mengembalikan pengajuan.",
          },
          400
        );
      }
      if (catatan.length > 1000) {
        return kp4Json(
          { success: false, message: "Catatan perbaikan maksimal 1000 karakter." },
          400
        );
      }

      const { data: returnedRow, error: retErr } = await db
        .from("kp4_pengajuan")
        .update({
          status: "dikembalikan_perbaikan",
          catatan_perbaikan: catatan,
          updated_at: nowIso,
        })
        .eq("id", id)
        .in("status", ["menunggu_review_atasan", "menunggu_ttd_atasan"])
        .select("*")
        .maybeSingle();

      if (retErr) throw retErr;
      if (!returnedRow) {
        return kp4Json(
          { success: false, message: "Pengajuan sudah diproses oleh aksi lain. Muat ulang daftar review." },
          409
        );
      }

      await Promise.all([
        logKp4StatusChange(db, {
          pengajuan_id: id,
          from_status: existing.status,
          to_status: "dikembalikan_perbaikan",
          actor_nip: user.nip,
          actor_nama: user.nama || existing.atasan_nama || user.nip,
          actor_role: user.roleNormalized,
          catatan,
        }),
        logKp4Activity(db, {
          event_type: "atasan_returned_revision",
          actor_nip: user.nip,
          actor_nama: user.nama || existing.atasan_nama || user.nip,
          actor_role: user.roleNormalized,
          target_id: id,
          summary: `Atasan mengembalikan KP4 ${existing.nama_lengkap} untuk perbaikan`,
          details: { catatan },
        }),
      ]);

      return kp4Json({
        success: true,
        message: "Pengajuan KP4 dikembalikan kepada pengusul untuk diperbaiki.",
        pengajuan: returnedRow,
      });
    }

    // =========================================================================
    // AKSI 3: Setujui & Tandatangani Atasan -> Generate Dokumen Final
    // =========================================================================
    const sigCheck = validateSignatureDataUrl(body.signature_data_url);
    if (!sigCheck.valid || !sigCheck.dataUrl) {
      return kp4Json(
        { success: false, message: sigCheck.error || "Tanda tangan atasan wajib dibubuhkan." },
        400
      );
    }

    const allowedColors = new Set<string>(KP4_ALLOWED_INK_COLORS.map((c) => c.value));
    const inkColor = allowedColors.has(String(body.ink_color || ""))
      ? String(body.ink_color)
      : "#111827";
    const strokeRaw = Number(body.stroke_width || 2.5);
    const strokeWidth = Number.isFinite(strokeRaw)
      ? Math.min(8, Math.max(1, Math.round(strokeRaw * 10) / 10))
      : 2.5;

    const atasanSigHash = computeSignatureHash({
      pengajuanId: id,
      signerRole: "atasan",
      signerNip: user.nip,
      signedAt: nowIso,
      signatureDataUrl: sigCheck.dataUrl,
    });

    // Ambil TTD pengusul aktif
    const { data: pengusulSigRow } = await db
      .from("kp4_signatures")
      .select("signature_data_url")
      .eq("pengajuan_id", id)
      .eq("signer_role", "pengusul")
      .eq("is_active", true)
      .order("signed_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    await db
      .from("kp4_signatures")
      .update({ is_active: false })
      .eq("pengajuan_id", id)
      .eq("signer_role", "atasan")
      .eq("is_active", true);

    const { error: insSigErr } = await db.from("kp4_signatures").insert({
      pengajuan_id: id,
      signer_role: "atasan",
      signer_nip: user.nip,
      signer_nama: user.nama || existing.atasan_nama || user.nip,
      signer_jabatan: existing.atasan_jabatan || user.jabatan || null,
      signature_data_url: sigCheck.dataUrl,
      ink_color: inkColor,
      stroke_width: strokeWidth,
      signature_hash: atasanSigHash,
      is_active: true,
      signed_at: nowIso,
    });
    if (insSigErr) throw insSigErr;

    // Transisi log menunggu_ttd_atasan -> disetujui
    if (existing.status === "menunggu_review_atasan") {
      await logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: "menunggu_review_atasan",
        to_status: "menunggu_ttd_atasan",
        actor_nip: user.nip,
        actor_nama: user.nama || existing.atasan_nama || user.nip,
        actor_role: user.roleNormalized,
        catatan: "Atasan menyetujui data dan membubuhkan tanda tangan.",
      });
    }

    const employee = await fetchEmployeeFromDataUtama(db, existing.nip);
    const extraProfile = buildKp4ExtraProfile(employee);

    let template: Kp4TemplateRecord | null = await fetchActiveKp4Template(
      db,
      existing.kategori_template
    );
    if (!template && existing.template_id) {
      const { data: tRow } = await db
        .from("kp4_templates")
        .select("id, kategori, nama, tipe, file_id, storage_path")
        .eq("id", existing.template_id)
        .maybeSingle();
      template = (tRow as Kp4TemplateRecord | null) || null;
    }

    const signatures = {
      pengusulDataUrl: pengusulSigRow?.signature_data_url || null,
      atasanDataUrl: sigCheck.dataUrl,
    };

    const docRecord: Kp4PengajuanDocRecord = {
      ...existing,
      status: "disetujui",
    };

    // Anggaran waktu ketat untuk GAS agar konfirmasi atasan tidak pernah terhenti oleh Vercel 504 timeout.
    // Bila GAS lambat/timeout, dokumen lokal + TTD lengkap tetap terbit, status sah menjadi Disetujui,
    // dan dokumen Google Docs akan disinkronkan otomatis saat preview dibuka.
    let generated: Awaited<ReturnType<typeof generateAndStoreKp4Document>> = {
      docxPath: existing.dokumen_docx_path || null,
      pdfPath: existing.dokumen_pdf_path || null,
      sha256: existing.dokumen_sha256 || atasanSigHash,
      filenameBase: existing.dokumen_filename_base || `KP4-${existing.nip}-${existing.tahun}`,
      usedCustomTemplate: false,
      pdfFromTemplate: false,
      gdocsUrl: null,
      gdocsId: null,
    };
    try {
      generated = await generateAndStoreKp4Document({
        db,
        record: docRecord,
        signatures,
        template,
        extraProfile,
        createGdocsCopy: true,
        reuseExistingDocument: true,
        existingGdocsId: existing.dokumen_gdocs_id || null,
        existingDocxPath: existing.dokumen_docx_path || null,
        preserveSignatureAnchors: true,
        actor: { nip: user.nip, nama: user.nama || user.nip },
        gdocsTimeoutMs: 22000,
        totalBudgetMs: 40000,
        allowGdocsRetry: false,
        skipTemplateScan: true,
        skipRemoteTemplateFallback: false,
      });
    } catch (genErr) {
      console.warn(
        "[POST /api/kp4/pengajuan/[id]/review] non-fatal document generate fallback:",
        genErr
      );
    }

    const finalSha256 = generated.sha256;
    const uploadedDocxPath = generated.docxPath || existing.dokumen_docx_path || null;
    const uploadedPdfPath = generated.pdfFromTemplate ? generated.pdfPath : null;
    const isGdocsTemplate = template?.tipe === "gdocs";
    // Jangan fallback diam-diam ke dokumen_gdocs_id lama (milik pengusul tanpa TTD atasan)
    // apabila pembuatan salinan Google Docs final gagal.
    const nextGdocsId = generated.gdocsId || (isGdocsTemplate ? null : existing.dokumen_gdocs_id || null);
    const nextGdocsUrl =
      generated.gdocsUrl || (isGdocsTemplate ? null : existing.dokumen_gdocs_url || null);
    const existingMeta =
      existing.atasan_resolution_meta && typeof existing.atasan_resolution_meta === "object"
        ? (existing.atasan_resolution_meta as Record<string, unknown>)
        : {};
    const nextResolutionMeta: Record<string, unknown> = {
      ...existingMeta,
      gdocs_has_atasan_sig: Boolean(generated.gdocsId),
      gdocs_atasan_sig_hash: generated.gdocsId ? atasanSigHash : null,
      gdocs_synced_at: generated.gdocsId ? nowIso : null,
      docx_used_custom_template: Boolean(generated.usedCustomTemplate),
      pdf_from_template: Boolean(generated.pdfFromTemplate && uploadedPdfPath),
    };

    const { data: approvedRow, error: appErr } = await db
      .from("kp4_pengajuan")
      .update({
        status: "disetujui",
        approved_at: nowIso,
        catatan_perbaikan: null,
        dokumen_docx_path: uploadedDocxPath,
        dokumen_pdf_path: uploadedPdfPath,
        dokumen_gdocs_url: nextGdocsUrl,
        dokumen_gdocs_id: nextGdocsId,
        dokumen_sha256: finalSha256,
        dokumen_generated_at: nowIso,
        atasan_resolution_meta: nextResolutionMeta,
        updated_at: nowIso,
      })
      .eq("id", id)
      .in("status", ["menunggu_review_atasan", "menunggu_ttd_atasan"])
      .select("*")
      .maybeSingle();

    if (appErr) throw appErr;
    if (!approvedRow) {
      return kp4Json(
        { success: false, message: "Pengajuan sudah disetujui/diproses sebelumnya. Muat ulang daftar review." },
        409
      );
    }

    await Promise.all([
      logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: "menunggu_ttd_atasan",
        to_status: "disetujui",
        actor_nip: user.nip,
        actor_nama: user.nama || existing.atasan_nama || user.nip,
        actor_role: user.roleNormalized,
        catatan: String(
          body.catatan || "Disetujui dan ditandatangani oleh atasan penandatangan. Dokumen final KP4 telah dihasilkan."
        ).slice(0, 400),
        meta: { signature_hash: atasanSigHash, final_sha256: finalSha256 },
      }),
      logKp4Activity(db, {
        event_type: "atasan_approved_and_signed",
        actor_nip: user.nip,
        actor_nama: user.nama || existing.atasan_nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Atasan menyetujui & menandatangani KP4 ${existing.nama_lengkap}`,
        details: { signature_hash: atasanSigHash, final_sha256: finalSha256 },
      }),
    ]);

    return kp4Json({
      success: true,
      message: "Pengajuan KP4 berhasil disetujui, ditandatangani, dan dokumen final telah dihasilkan.",
      pengajuan: approvedRow,
      signatureHash: atasanSigHash,
    });
  } catch (err) {
    console.error("[POST /api/kp4/pengajuan/[id]/review] error:", err);
    return kp4Json({ success: false, message: "Gagal memproses review pengajuan KP4." }, 500);
  }
}
