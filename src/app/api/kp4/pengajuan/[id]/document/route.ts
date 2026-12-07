import { NextResponse, type NextRequest } from "next/server";
import { canReadKp4Pengajuan, getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { KP4_FINAL_DOC_STATUSES, isKp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  generateKp4DocxBuffer,
  generateKp4PdfDocument,
  renderKp4PreviewHtml,
  type Kp4PengajuanDocRecord,
  type Kp4TemplateRecord,
} from "@/lib/kp4/document";
import {
  fetchActiveKp4Template,
  fetchEmployeeFromDataUtama,
  isValidUuid,
  KP4_NO_STORE_HEADERS,
  kp4Json,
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

    const format = (req.nextUrl.searchParams.get("format") || "preview").trim().toLowerCase();
    if (!["preview", "docx", "pdf", "gdocs"].includes(format)) {
      return kp4Json({ success: false, message: "Format dokumen tidak valid." }, 400);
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

    // Proteksi anti-IDOR: hanya pengusul pemilik, atasan penandatangan terkait, atau Admin/Super Admin
    if (!canReadKp4Pengajuan(user, record)) {
      return kp4Json(
        { success: false, message: "Anda tidak memiliki izin mengakses dokumen KP4 ini." },
        403
      );
    }

    const [sigsRes, employee] = await Promise.all([
      db
        .from("kp4_signatures")
        .select("signer_role, signature_data_url, signed_at, signature_hash")
        .eq("pengajuan_id", id)
        .eq("is_active", true),
      fetchEmployeeFromDataUtama(db, record.nip),
    ]);

    const sigs = sigsRes.data || [];
    const pengusulSig = sigs.find((s) => s.signer_role === "pengusul");
    const atasanSig = sigs.find((s) => s.signer_role === "atasan");

    const signatures = {
      pengusulDataUrl: pengusulSig?.signature_data_url || null,
      atasanDataUrl: atasanSig?.signature_data_url || null,
    };

    const extraProfile = buildKp4ExtraProfile(employee);

    const docRecord = record as Kp4PengajuanDocRecord;
    const isFinal = isKp4Status(record.status) && KP4_FINAL_DOC_STATUSES.has(record.status);
    const hardfileSignedUrl =
      record.dokumen_pendukung?.hardfile_signed_url ||
      record.data_tambahan?.link_hardfile_ttd ||
      null;
    const jalurTtd = record.data_tambahan?.jalur_ttd || null;

    if (format === "preview") {
      const html = renderKp4PreviewHtml({
        record: docRecord,
        signatures,
        extraProfile,
      });
      return kp4Json({
        success: true,
        html,
        meta: {
          id: record.id,
          status: record.status,
          isFinal,
          hasPengusulSignature: Boolean(signatures.pengusulDataUrl),
          hasAtasanSignature: Boolean(signatures.atasanDataUrl),
          jalurTtd,
          hardfileSignedUrl,
          generatedAt: record.dokumen_generated_at || record.updated_at || null,
          filenameBase: record.dokumen_filename_base,
          docxFilename: `${record.dokumen_filename_base || `KP4-${record.nip}-${record.tahun}`}.docx`,
          pdfFilename: `${record.dokumen_filename_base || `KP4-${record.nip}-${record.tahun}`}.pdf`,
          gdocsUrl: record.dokumen_gdocs_url || null,
          sha256: record.dokumen_sha256 || null,
          templateNama: record.template_nama || null,
          kategoriTemplate: record.kategori_template,
        },
      });
    }

    if (format === "gdocs") {
      if (record.dokumen_gdocs_url) {
        return kp4Json({
          success: true,
          mode: "direct_gdocs",
          url: record.dokumen_gdocs_url,
          message: "Membuka salinan dokumen pada Google Docs.",
        });
      }

      // Jika Google Docs belum dibuat via GAS, buat signed URL sementara (5 menit) untuk Google Docs Viewer
      if (record.dokumen_docx_path) {
        const { data: signed } = await db.storage
          .from("kp4-dokumen")
          .createSignedUrl(record.dokumen_docx_path, 300);
        if (signed?.signedUrl) {
          const viewerUrl = `https://docs.google.com/gview?url=${encodeURIComponent(signed.signedUrl)}&embedded=false`;
          return kp4Json({
            success: true,
            mode: "gdocs_viewer",
            url: viewerUrl,
            message:
              "Membuka dokumen melalui Google Docs Viewer (tautan sementara berlaku 5 menit).",
          });
        }
      }

      return kp4Json({
        success: true,
        mode: "upload_hint",
        url: "https://docs.google.com/document/create",
        message:
          "Template Google Docs otomatis belum terhubung ke GAS Bridge. Unduh berkas DOCX lalu unggah ke Google Docs, atau konfigurasi template Google Docs di Pengaturan Admin.",
      });
    }

    if (format === "pdf") {
      const pdfDoc = generateKp4PdfDocument({
        record: docRecord,
        signatures,
        extraProfile,
      });

      await logKp4Activity(db, {
        event_type: "document_downloaded",
        actor_nip: user.nip,
        actor_nama: user.nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Unduh PDF ${pdfDoc.filename}`,
        details: { format: "pdf", status: record.status },
      });

      const safePdfName = pdfDoc.filename.replace(/["\r\n\\]/g, "");
      return new NextResponse(new Uint8Array(pdfDoc.buffer), {
        status: 200,
        headers: {
          ...KP4_NO_STORE_HEADERS,
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safePdfName}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // format === "docx" — prioritaskan template aktif dari Menu Template (layanan KP4)
    let template: Kp4TemplateRecord | null = await fetchActiveKp4Template(
      db,
      record.kategori_template
    );
    if (!template && record.template_id) {
      const { data: tRow } = await db
        .from("kp4_templates")
        .select("id, kategori, nama, tipe, file_id, storage_path")
        .eq("id", record.template_id)
        .maybeSingle();
      template = (tRow as Kp4TemplateRecord | null) || null;
    }

    const docxDoc = await generateKp4DocxBuffer({
      record: docRecord,
      signatures,
      template,
      db,
      extraProfile,
    });

    await logKp4Activity(db, {
      event_type: "document_downloaded",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: id,
      summary: `Unduh DOCX ${docxDoc.filename}`,
      details: { format: "docx", status: record.status },
    });

    const safeDocxName = docxDoc.filename.replace(/["\r\n\\]/g, "");
    return new NextResponse(new Uint8Array(docxDoc.buffer), {
      status: 200,
      headers: {
        ...KP4_NO_STORE_HEADERS,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${safeDocxName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[GET /api/kp4/pengajuan/[id]/document] error:", err);
    return kp4Json({ success: false, message: "Gagal memproses dokumen KP4." }, 500);
  }
}
