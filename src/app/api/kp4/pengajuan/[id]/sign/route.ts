import type { NextRequest } from "next/server";
import { canEditKp4Pengajuan, getKp4AuthenticatedUser, resolveUserKp4Access } from "@/lib/kp4/auth";
import { KP4_ALLOWED_INK_COLORS } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity, logKp4StatusChange } from "@/lib/kp4/db";
import {
  computeDocumentHash,
  computeSignatureHash,
  generateKp4DocxBuffer,
  generateKp4PdfDocument,
  validateSignatureDataUrl,
  type Kp4PengajuanDocRecord,
  type Kp4TemplateRecord,
} from "@/lib/kp4/document";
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

    // Pengusul HANYA boleh menandatangani miliknya sendiri (tidak pernah bisa mengganti TTD atasan)
    if (!canEditKp4Pengajuan(user, existing)) {
      return kp4Json(
        {
          success: false,
          message:
            "Tanda tangan pengusul hanya dapat dilakukan oleh pemilik pengajuan saat status Draft, Menunggu TTD Pengusul, atau Dikembalikan untuk Perbaikan.",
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

    const sigCheck = validateSignatureDataUrl(body.signature_data_url);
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

    const employee = await fetchEmployeeFromDataUtama(db, user.nip);
    if (!employee) {
      return kp4Json({ success: false, message: "Data Utama pegawai tidak ditemukan." }, 404);
    }

    // Re-verifikasi penandatangan sebelum diteruskan ke atasan
    const signerRes = await resolveKp4SignerFromDb(db, employee, {
      logFailure: true,
      actorRole: user.roleNormalized,
    });
    if (!signerRes.ok || !signerRes.signer) {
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

    const nowIso = new Date().toISOString();
    const sigHash = computeSignatureHash({
      pengajuanId: id,
      signerRole: "pengusul",
      signerNip: user.nip,
      signedAt: nowIso,
      signatureDataUrl: sigCheck.dataUrl,
    });

    // Nonaktifkan tanda tangan pengusul versi lama (jika revisi), tanpa menyentuh tanda tangan atasan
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

    // Generate dokumen sementara (sudah memuat TTD pengusul, menunggu TTD atasan)
    let template: Kp4TemplateRecord | null = null;
    if (existing.template_id) {
      const { data: tRow } = await db
        .from("kp4_templates")
        .select("id, kategori, nama, tipe, file_id, storage_path")
        .eq("id", existing.template_id)
        .maybeSingle();
      template = (tRow as Kp4TemplateRecord | null) || null;
    }
    if (!template) {
      template = await fetchActiveKp4Template(db, existing.kategori_template);
    }

    const docRecord: Kp4PengajuanDocRecord = {
      ...existing,
      atasan_nip: signerRes.signer.nip,
      atasan_nama: signerRes.signer.nama_lengkap,
      atasan_jabatan: signerRes.signer.jabatan,
      atasan_unit: signerRes.signer.unit_kerja,
    };

    const extraProfile = {
      tmp_lhr: employee.tmp_lhr,
      tgl_lhr: employee.tgl_lhr,
      agama: employee.agama,
      status_menikah: employee.status_menikah,
      alamat: employee.alamat,
    };

    const [docxResult, pdfResult] = await Promise.all([
      generateKp4DocxBuffer({
        record: docRecord,
        signatures: { pengusulDataUrl: sigCheck.dataUrl, atasanDataUrl: null },
        template,
        db,
        extraProfile,
      }),
      Promise.resolve(
        generateKp4PdfDocument({
          record: docRecord,
          signatures: { pengusulDataUrl: sigCheck.dataUrl, atasanDataUrl: null },
          extraProfile,
        })
      ),
    ]);

    const docHash = computeDocumentHash(docxResult.buffer);
    const docxStoragePath = `pengajuan/${existing.tahun}/${user.nip}/${id}/${docxResult.filename}`;
    const pdfStoragePath = `pengajuan/${existing.tahun}/${user.nip}/${id}/${pdfResult.filename}`;

    // Simpan ke Supabase Storage private bucket (non-fatal jika bucket belum disinkronkan; download route dapat regenerate)
    let uploadedDocxPath: string | null = null;
    let uploadedPdfPath: string | null = null;
    try {
      const upDocx = await db.storage.from("kp4-dokumen").upload(docxStoragePath, docxResult.buffer, {
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        upsert: true,
      });
      if (!upDocx.error) uploadedDocxPath = docxStoragePath;

      const upPdf = await db.storage.from("kp4-dokumen").upload(pdfStoragePath, pdfResult.buffer, {
        contentType: "application/pdf",
        upsert: true,
      });
      if (!upPdf.error) uploadedPdfPath = pdfStoragePath;
    } catch (storageErr) {
      console.warn("[POST /api/kp4/pengajuan/[id]/sign] storage upload warning:", storageErr);
    }

    const { data: updated, error: updErr } = await db
      .from("kp4_pengajuan")
      .update({
        atasan_nip: signerRes.signer.nip,
        atasan_nama: signerRes.signer.nama_lengkap,
        atasan_jabatan: signerRes.signer.jabatan,
        atasan_unit: signerRes.signer.unit_kerja,
        atasan_level: signerRes.signer.level,
        atasan_source: signerRes.signer.source,
        status: "menunggu_review_atasan",
        catatan_perbaikan: null,
        submitted_at: nowIso,
        dokumen_docx_path: uploadedDocxPath,
        dokumen_pdf_path: uploadedPdfPath,
        dokumen_sha256: docHash,
        dokumen_generated_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", id)
      .in("status", ["draft", "menunggu_ttd_pengusul", "dikembalikan_perbaikan"])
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
        to_status: "menunggu_review_atasan",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        catatan: `Ditandatangani pengusul dan diteruskan ke ${signerRes.signer.nama_lengkap} (${signerRes.signer.jabatan}).`,
        meta: { signature_hash: sigHash, doc_sha256: docHash },
      }),
      logKp4Activity(db, {
        event_type: "pengusul_signed",
        actor_nip: user.nip,
        actor_nama: existing.nama_lengkap,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Pengusul menandatangani KP4 dan meneruskan ke ${signerRes.signer.nama_lengkap}`,
        details: { atasan_nip: signerRes.signer.nip, signature_hash: sigHash },
      }),
    ]);

    return kp4Json({
      success: true,
      message: `Tanda tangan berhasil disimpan. Pengajuan KP4 telah diteruskan ke ${signerRes.signer.nama_lengkap} (${signerRes.signer.jabatan}).`,
      pengajuan: updated,
      signatureHash: sigHash,
    });
  } catch (err) {
    console.error("[POST /api/kp4/pengajuan/[id]/sign] error:", err);
    return kp4Json({ success: false, message: "Gagal menyimpan tanda tangan pengusul." }, 500);
  }
}
