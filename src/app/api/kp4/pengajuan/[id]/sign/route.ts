import type { NextRequest } from "next/server";
import { canEditKp4Pengajuan, getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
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
import { checkGoogleDriveAccessibility, validateGoogleDriveFileUrl } from "@/lib/kp4/drive";
import {
  extractKp4AtasanChangeRequest,
  isKp4AtasanChangeInProgress,
  resolveEffectiveKp4Signer,
} from "@/lib/kp4/atasan-change";
import { resolveKp4SignerFromDb } from "@/lib/kp4/signer";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  isValidUuid,
  kp4Json,
} from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type SignAction = "sign_only" | "submit_atasan" | "submit_hardfile" | "sign_and_submit";

const ALLOWED_EDITABLE_STATUSES = ["draft", "menunggu_ttd_pengusul", "dikembalikan_perbaikan"];

function parseSignAction(raw: unknown): SignAction | null {
  const s = String(raw || "sign_and_submit").trim().toLowerCase();
  if (
    s === "sign_only" ||
    s === "submit_atasan" ||
    s === "submit_hardfile" ||
    s === "sign_and_submit"
  ) {
    return s;
  }
  return null;
}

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

    const db = getKp4Supabase();
    const access = await resolveUserKp4Access(db, user);
    if (!access.canBuat) {
      return kp4Json({ success: false, message: "Akses KP4 belum diaktifkan untuk akun Anda." }, 403);
    }

    const { data: existing, error: findErr } = await db
      .from("kp4_pengajuan")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (findErr || !existing) {
      return kp4Json({ success: false, message: "Pengajuan KP4 tidak ditemukan." }, 404);
    }

    // Pengusul HANYA boleh menandatangani / menyelesaikan pengajuan miliknya sendiri
    if (!canEditKp4Pengajuan(user, existing)) {
      return kp4Json(
        {
          success: false,
          message:
            "Aksi tanda tangan/penyelesaian pengusul hanya dapat dilakukan oleh pemilik pengajuan saat status Draft, Menunggu TTD Pengusul, atau Dikembalikan untuk Perbaikan.",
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

    const action = parseSignAction(body.action);
    if (!action) {
      return kp4Json(
        {
          success: false,
          message:
            "Aksi tidak valid. Gunakan salah satu dari: sign_only, submit_atasan, submit_hardfile, atau sign_and_submit.",
        },
        400
      );
    }

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json({ success: false, message: "Data Utama pegawai tidak ditemukan." }, 404);
    }

    const nowIso = new Date().toISOString();
    const extraProfile = buildKp4ExtraProfile(employee);

    // Helper: simpan tanda tangan pengusul baru bila disertakan, atau ambil yang sudah aktif
    let activePengusulDataUrl: string | null = null;
    let activeSigHash: string | null = null;

    const rawSigInput = body.signature_data_url;
    if (typeof rawSigInput === "string" && rawSigInput.trim()) {
      const sigCheck = validateSignatureDataUrl(rawSigInput);
      if (!sigCheck.valid || !sigCheck.dataUrl) {
        return kp4Json(
          { success: false, message: sigCheck.error || "Tanda tangan tidak valid." },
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

      const sigHash = computeSignatureHash({
        pengajuanId: id,
        signerRole: "pengusul",
        signerNip: user.nip,
        signedAt: nowIso,
        signatureDataUrl: sigCheck.dataUrl,
      });

      // Nonaktifkan TTD pengusul versi lama (jika revisi), tanpa menyentuh TTD atasan
      await db
        .from("kp4_signatures")
        .update({ is_active: false })
        .eq("pengajuan_id", id)
        .eq("signer_role", "pengusul")
        .eq("is_active", true);

      const { error: sigInsErr } = await db.from("kp4_signatures").insert({
        pengajuan_id: id,
        signer_role: "pengusul",
        signer_nip: user.nip,
        signer_nama: existing.nama_lengkap,
        signer_jabatan: existing.jabatan || null,
        signature_data_url: sigCheck.dataUrl,
        ink_color: inkColor,
        stroke_width: strokeWidth,
        signature_hash: sigHash,
        is_active: true,
        signed_at: nowIso,
      });
      if (sigInsErr) throw sigInsErr;

      activePengusulDataUrl = sigCheck.dataUrl;
      activeSigHash = sigHash;
    } else if (action === "sign_only" || action === "sign_and_submit") {
      return kp4Json(
        { success: false, message: "Tanda tangan digital pengusul wajib dibubuhkan." },
        400
      );
    } else {
      const { data: existingSig } = await db
        .from("kp4_signatures")
        .select("signature_data_url, signature_hash")
        .eq("pengajuan_id", id)
        .eq("signer_role", "pengusul")
        .eq("is_active", true)
        .order("signed_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!existingSig?.signature_data_url) {
        return kp4Json(
          {
            success: false,
            message:
              "Tanda tangan pengusul wajib disimpan terlebih dahulu sebelum memilih jalur penyelesaian.",
          },
          400
        );
      }
      activePengusulDataUrl = existingSig.signature_data_url;
      activeSigHash = existingSig.signature_hash || null;
    }

    // =========================================================================
    // JALUR B: Tanda Tangan Hardfile (Link Google Drive Dokumen Fisik -> Selesai)
    // =========================================================================
    if (action === "submit_hardfile") {
      const urlCheck = validateGoogleDriveFileUrl(body.hardfile_url, {
        required: true,
        fieldLabel: "Link Google Drive Dokumen KP4 Hardfile",
      });
      if (!urlCheck.valid || !urlCheck.url) {
        return kp4Json(
          {
            success: false,
            message:
              urlCheck.error ||
              "Link Google Drive dokumen hardfile harus valid dan mengarah langsung ke file.",
          },
          400
        );
      }

      const driveCheck = await checkGoogleDriveAccessibility(urlCheck.url);
      if (
        !driveCheck.validFormat ||
        driveCheck.status === "invalid" ||
        driveCheck.status === "restricted" ||
        driveCheck.status === "not_found"
      ) {
        return kp4Json(
          {
            success: false,
            message:
              driveCheck.message ||
              "Link Google Drive dokumen hardfile tidak dapat diakses. Pastikan akses berbagi dibuka dan mengarah ke file.",
            driveCheck,
          },
          400
        );
      }

      const existingDocs =
        existing.dokumen_pendukung && typeof existing.dokumen_pendukung === "object"
          ? (existing.dokumen_pendukung as Record<string, unknown>)
          : {};
      const existingExtra =
        existing.data_tambahan && typeof existing.data_tambahan === "object"
          ? (existing.data_tambahan as Record<string, unknown>)
          : {};

      const updatedDocs = {
        ...existingDocs,
        hardfile_signed_url: urlCheck.url,
      };
      const updatedExtra = {
        ...existingExtra,
        jalur_ttd: "hardfile",
        link_hardfile_ttd: urlCheck.url,
        hardfile_saved_at: nowIso,
      };

      const { data: completedRow, error: updErr } = await db
        .from("kp4_pengajuan")
        .update({
          dokumen_pendukung: updatedDocs,
          data_tambahan: updatedExtra,
          status: "selesai",
          catatan_perbaikan: null,
          submitted_at: existing.submitted_at || nowIso,
          approved_at: nowIso,
          completed_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", id)
        .in("status", ALLOWED_EDITABLE_STATUSES)
        .select("*")
        .maybeSingle();

      if (updErr) throw updErr;
      if (
        !completedRow ||
        completedRow.status !== "selesai" ||
        completedRow.dokumen_pendukung?.hardfile_signed_url !== urlCheck.url
      ) {
        return kp4Json(
          {
            success: false,
            message:
              "Status pengajuan berubah saat menyimpan dokumen hardfile. Muat ulang halaman untuk memastikan status terbaru.",
          },
          409
        );
      }

      await Promise.all([
        logKp4StatusChange(db, {
          pengajuan_id: id,
          from_status: existing.status,
          to_status: "selesai",
          actor_nip: user.nip,
          actor_nama: existing.nama_lengkap,
          actor_role: user.roleNormalized,
          catatan:
            "Pengajuan KP4 diselesaikan melalui jalur tanda tangan hardfile (link Google Drive tervalidasi dan tersimpan).",
          meta: {
            jalur_ttd: "hardfile",
            hardfile_signed_url: urlCheck.url,
            drive_check_status: driveCheck.status,
            signature_hash: activeSigHash,
          },
        }),
        logKp4Activity(db, {
          event_type: "hardfile_completed",
          actor_nip: user.nip,
          actor_nama: existing.nama_lengkap,
          actor_role: user.roleNormalized,
          target_id: id,
          summary: `Pengusul menyelesaikan KP4 via dokumen hardfile (${urlCheck.fileId || "gdrive"})`,
          details: { hardfile_signed_url: urlCheck.url, drive_check_status: driveCheck.status },
        }),
      ]);

      return kp4Json({
        success: true,
        message:
          driveCheck.status === "accessible"
            ? "Link Google Drive dokumen hardfile terverifikasi dan tersimpan. Proses KP4 selesai."
            : "Link Google Drive dokumen hardfile berhasil divalidasi formatnya dan tersimpan. Proses KP4 selesai.",
        pengajuan: { ...completedRow, has_pengusul_signature: true },
        driveCheck,
      });
    }

    // Cegah pengiriman ke atasan jika permohonan ubah Atasan Langsung masih dalam proses validasi Admin
    const activeChangeReq = extractKp4AtasanChangeRequest(existing.atasan_resolution_meta);
    if (action !== "sign_only" && isKp4AtasanChangeInProgress(activeChangeReq)) {
      return kp4Json(
        {
          success: false,
          message:
            "Permohonan perubahan Atasan Langsung sedang diproses. Tunggu persetujuan Admin atau batalkan permohonan perubahan sebelum mengirim KP4 ke atasan.",
        },
        409
      );
    }

    // Re-verifikasi penandatangan menggunakan mekanisme existing sistem (hormati atasan baru yang sudah disetujui Admin)
    const autoSignerRes = await resolveKp4SignerFromDb(db, employee, {
      logFailure: false,
      actorRole: user.roleNormalized,
    });
    const signerRes = resolveEffectiveKp4Signer(autoSignerRes, existing.atasan_resolution_meta);
    if (action !== "sign_only" && (!signerRes.ok || !signerRes.signer)) {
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

    // Ambil template aktif dari Menu Template SI-LAYAKA (layanan KP4)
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

    const resolvedAtasanTutam =
      signerRes.signer?.tutam || signerRes.signer?.jabatan || existing.atasan_jabatan || null;
    const existingResolutionMeta =
      existing.atasan_resolution_meta && typeof existing.atasan_resolution_meta === "object"
        ? (existing.atasan_resolution_meta as Record<string, unknown>)
        : {};
    const nextResolutionMeta = {
      ...existingResolutionMeta,
      employeeCategory: signerRes.employeeCategory,
      employeeTier: signerRes.employeeTier,
      targetRoleLabel: signerRes.targetRoleLabel,
      resolvedCode: signerRes.code,
      atasanTutam: resolvedAtasanTutam,
    };

    const docRecord: Kp4PengajuanDocRecord = {
      ...existing,
      atasan_nip: signerRes.signer?.nip || existing.atasan_nip,
      atasan_nama: signerRes.signer?.nama_lengkap || existing.atasan_nama,
      atasan_jabatan: resolvedAtasanTutam,
      atasan_tutam: resolvedAtasanTutam,
      atasan_unit: signerRes.signer?.unit_kerja || existing.atasan_unit,
      atasan_resolution_meta: nextResolutionMeta,
    };

    const overrideDecidedAfterDoc = Boolean(
      activeChangeReq?.status === "approved" &&
        activeChangeReq.final_decided_at &&
        (!existing.dokumen_generated_at ||
          new Date(activeChangeReq.final_decided_at).getTime() >
            new Date(existing.dokumen_generated_at).getTime())
    );
    const atasanChanged = Boolean(
      signerRes.signer?.nip && existing.atasan_nip !== signerRes.signer.nip
    );
    const needsRegenerate =
      action !== "submit_atasan" ||
      Boolean(typeof rawSigInput === "string" && rawSigInput.trim()) ||
      !existing.dokumen_sha256 ||
      atasanChanged ||
      overrideDecidedAfterDoc ||
      (template?.tipe === "gdocs" && !existing.dokumen_gdocs_id);

    // Reuse dokumen awal (Google Docs in-place via NamedRange & staged DOCX) apabila identitas atasan tidak berubah
    const canReuseExistingDoc =
      !atasanChanged &&
      !overrideDecidedAfterDoc &&
      Boolean(existing.dokumen_gdocs_id || existing.dokumen_docx_path);

    const generated = needsRegenerate
      ? await generateAndStoreKp4Document({
          db,
          record: docRecord,
          signatures: { pengusulDataUrl: activePengusulDataUrl, atasanDataUrl: null },
          template,
          extraProfile,
          createGdocsCopy: true,
          reuseExistingDocument: canReuseExistingDoc,
          existingGdocsId: existing.dokumen_gdocs_id || null,
          existingDocxPath: existing.dokumen_docx_path || null,
          preserveSignatureAnchors: true,
          actor: { nip: user.nip, nama: existing.nama_lengkap || user.nama || user.nip },
        })
      : {
          docxPath: existing.dokumen_docx_path || null,
          pdfPath: existing.dokumen_pdf_path || null,
          sha256: existing.dokumen_sha256 || "",
          filenameBase: existing.dokumen_filename_base || "",
          usedCustomTemplate: Boolean(
            existing.dokumen_gdocs_id || existingResolutionMeta.docx_used_custom_template === true
          ),
          pdfFromTemplate: Boolean(existingResolutionMeta.pdf_from_template === true && existing.dokumen_pdf_path),
          gdocsUrl: existing.dokumen_gdocs_url || null,
          gdocsId: existing.dokumen_gdocs_id || null,
          reusedInPlace: true,
        };

    const isGdocsTemplate = template?.tipe === "gdocs";
    // Bila dokumen diregenerasi (mis. setelah TTD pengusul atau ganti atasan), jangan fallback diam-diam
    // ke dokumen_gdocs_id lama yang belum memuat TTD pengusul / nama atasan terbaru.
    const nextGdocsId = needsRegenerate
      ? generated.gdocsId || (isGdocsTemplate ? null : existing.dokumen_gdocs_id || null)
      : generated.gdocsId || existing.dokumen_gdocs_id || null;
    const nextGdocsUrl = needsRegenerate
      ? generated.gdocsUrl || (isGdocsTemplate ? null : existing.dokumen_gdocs_url || null)
      : generated.gdocsUrl || existing.dokumen_gdocs_url || null;
    const finalResolutionMeta: Record<string, unknown> = {
      ...nextResolutionMeta,
      gdocs_has_pengusul_sig: Boolean(nextGdocsId && activePengusulDataUrl),
      gdocs_pengusul_sig_hash:
        nextGdocsId && activePengusulDataUrl ? activeSigHash || null : null,
      docx_used_custom_template: Boolean(
        generated.usedCustomTemplate || existingResolutionMeta.docx_used_custom_template === true
      ),
      pdf_from_template: Boolean(generated.pdfFromTemplate && generated.pdfPath),
    };

    // =========================================================================
    // TAHAP TTD PENGUSUL SAJA (simpan TTD & regenerate dokumen, belum diteruskan)
    // =========================================================================
    if (action === "sign_only") {
      const { data: signedRow, error: updErr } = await db
        .from("kp4_pengajuan")
        .update({
          atasan_nip: signerRes.signer?.nip || existing.atasan_nip,
          atasan_nama: signerRes.signer?.nama_lengkap || existing.atasan_nama,
          atasan_jabatan: resolvedAtasanTutam,
          atasan_unit: signerRes.signer?.unit_kerja || existing.atasan_unit,
          atasan_level: signerRes.signer?.level || existing.atasan_level,
          atasan_source: signerRes.signer?.source || existing.atasan_source,
          atasan_resolution_meta: finalResolutionMeta,
          status: "menunggu_ttd_pengusul",
          dokumen_docx_path: generated.docxPath,
          dokumen_pdf_path: generated.pdfPath,
          dokumen_gdocs_url: nextGdocsUrl,
          dokumen_gdocs_id: nextGdocsId,
          dokumen_sha256: generated.sha256,
          dokumen_generated_at: nowIso,
          updated_at: nowIso,
        })
        .eq("id", id)
        .in("status", ALLOWED_EDITABLE_STATUSES)
        .select("*")
        .maybeSingle();

      if (updErr) throw updErr;
      if (!signedRow) {
        return kp4Json(
          {
            success: false,
            message:
              "Status pengajuan berubah saat menyimpan tanda tangan pengusul. Muat ulang halaman.",
          },
          409
        );
      }

      await logKp4Activity(db, {
        event_type: "pengusul_signed",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: "Pengusul membubuhkan tanda tangan pada dokumen KP4",
        details: { signature_hash: activeSigHash, doc_sha256: generated.sha256 },
      });

      return kp4Json({
        success: true,
        message:
          "Tanda tangan pengusul berhasil disimpan pada dokumen terbaru. Pilih Lanjut TTD Atasan Langsung atau simpan link dokumen Hardfile.",
        pengajuan: { ...signedRow, has_pengusul_signature: true },
        hasPengusulSignature: true,
        signatureHash: activeSigHash,
        signerResolution: signerRes,
      });
    }

    // =========================================================================
    // JALUR A: Lanjut TTD Atasan Langsung (atau legacy sign_and_submit)
    // =========================================================================
    const targetStatus = action === "submit_atasan" ? "menunggu_ttd_atasan" : "menunggu_review_atasan";
    const existingExtra =
      existing.data_tambahan && typeof existing.data_tambahan === "object"
        ? (existing.data_tambahan as Record<string, unknown>)
        : {};

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update({
        atasan_nip: signerRes.signer!.nip,
        atasan_nama: signerRes.signer!.nama_lengkap,
        atasan_jabatan: resolvedAtasanTutam || signerRes.signer!.jabatan,
        atasan_unit: signerRes.signer!.unit_kerja,
        atasan_level: signerRes.signer!.level,
        atasan_source: signerRes.signer!.source,
        atasan_resolution_meta: finalResolutionMeta,
        data_tambahan: {
          ...existingExtra,
          jalur_ttd: "atasan_digital",
        },
        status: targetStatus,
        catatan_perbaikan: null,
        submitted_at: nowIso,
        dokumen_docx_path: generated.docxPath,
        dokumen_pdf_path: generated.pdfPath,
        dokumen_gdocs_url: nextGdocsUrl,
        dokumen_gdocs_id: nextGdocsId,
        dokumen_sha256: generated.sha256,
        dokumen_generated_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", id)
      .in("status", ALLOWED_EDITABLE_STATUSES)
      .select("*")
      .maybeSingle();

    if (updErr) throw updErr;
    if (!updated) {
      return kp4Json(
        {
          success: false,
          message:
            "Status pengajuan telah berubah saat proses penandatanganan. Muat ulang halaman untuk melihat status terbaru.",
        },
        409
      );
    }

    await Promise.all([
      logKp4StatusChange(db, {
        pengajuan_id: id,
        from_status: existing.status,
        to_status: targetStatus,
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        catatan: `Dokumen KP4 bertanda tangan pengusul diteruskan ke atasan langsung: ${signerRes.signer!.nama_lengkap} (${resolvedAtasanTutam || signerRes.signer!.jabatan}).`,
        meta: {
          jalur_ttd: "atasan_digital",
          signature_hash: activeSigHash,
          doc_sha256: generated.sha256,
        },
      }),
      logKp4Activity(db, {
        event_type: "pengusul_signed",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Pengusul meneruskan KP4 bertanda tangan ke ${signerRes.signer!.nama_lengkap}`,
        details: {
          atasan_nip: signerRes.signer!.nip,
          signature_hash: activeSigHash,
          target_status: targetStatus,
        },
      }),
    ]);

    return kp4Json({
      success: true,
      message: `Dokumen bertanda tangan pengusul berhasil diteruskan ke atasan langsung: ${signerRes.signer!.nama_lengkap} (${resolvedAtasanTutam || signerRes.signer!.jabatan}). Status: Menunggu Tanda Tangan Atasan.`,
      pengajuan: { ...updated, has_pengusul_signature: true },
      hasPengusulSignature: true,
      signatureHash: activeSigHash,
      signerResolution: signerRes,
    });
  } catch (err) {
    console.error("[POST /api/kp4/pengajuan/[id]/sign] error:", err);
    return kp4Json({ success: false, message: "Gagal memproses tanda tangan pengusul." }, 500);
  }
}
