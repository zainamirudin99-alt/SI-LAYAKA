import { NextResponse, type NextRequest } from "next/server";
import { canReadKp4Pengajuan, getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { KP4_FINAL_DOC_STATUSES, isKp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  docxContainsAtasanSignatureImage,
  exportGoogleDocBinary,
  extractCleanGoogleFileId,
  generateAndStoreKp4Document,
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

    const [sigsRes, employee, activeMenuTemplate] = await Promise.all([
      db
        .from("kp4_signatures")
        .select("signer_role, signature_data_url, signed_at, signature_hash")
        .eq("pengajuan_id", id)
        .eq("is_active", true),
      fetchEmployeeFromDataUtama(db, record.nip),
      fetchActiveKp4Template(db, record.kategori_template),
    ]);

    let template: Kp4TemplateRecord | null = activeMenuTemplate;
    if (!template && record.template_id) {
      const { data: tRow } = await db
        .from("kp4_templates")
        .select("id, kategori, nama, tipe, file_id, storage_path")
        .eq("id", record.template_id)
        .maybeSingle();
      template = (tRow as Kp4TemplateRecord | null) || null;
    }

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
    const filenameBase = record.dokumen_filename_base || `KP4-${record.nip}-${record.tahun}`;

    // Jika template aktif adalah Google Docs (Menu Template) namun record lama belum memiliki salinan GDocs,
    // generate on-demand via GAS dan simpan agar Preview, PDF, DOCX, dan GDocs memakai template asli.
    let activeGdocsId = extractCleanGoogleFileId(
      record.dokumen_gdocs_id || record.dokumen_gdocs_url
    );
    let activeGdocsUrl: string | null =
      record.dokumen_gdocs_url ||
      (activeGdocsId ? `https://docs.google.com/document/d/${activeGdocsId}/edit` : null);
    let activeDocxPath: string | null = record.dokumen_docx_path || null;
    let activePdfPath: string | null = record.dokumen_pdf_path || null;
    let activeSha256: string | null = record.dokumen_sha256 || null;
    let gdocsMissingAtasanWarning = false;
    let docxUsedCustomTemplate = false;

    const existingMeta =
      record.atasan_resolution_meta && typeof record.atasan_resolution_meta === "object"
        ? (record.atasan_resolution_meta as Record<string, unknown>)
        : {};
    if (existingMeta.docx_used_custom_template === true) {
      docxUsedCustomTemplate = true;
    }
    const hasPengusulSig = Boolean(signatures.pengusulDataUrl);
    const hasAtasanSig = Boolean(signatures.atasanDataUrl);
    const metaSyncedWithCurrentAtasanSig = Boolean(
      hasAtasanSig &&
        existingMeta.gdocs_has_atasan_sig === true &&
        (!atasanSig?.signature_hash ||
          existingMeta.gdocs_atasan_sig_hash === atasanSig.signature_hash)
    );
    const atasanSignedAfterDocGen = Boolean(
      hasAtasanSig &&
        atasanSig?.signed_at &&
        (!record.dokumen_generated_at ||
          new Date(atasanSig.signed_at).getTime() >
            new Date(record.dokumen_generated_at).getTime() + 5000)
    );
    const pengusulSignedAfterDocGen = Boolean(
      hasPengusulSig &&
        pengusulSig?.signed_at &&
        (!record.dokumen_generated_at ||
          new Date(pengusulSig.signed_at).getTime() >
            new Date(record.dokumen_generated_at).getTime() + 5000)
    );

    const persistMetaUpdate = async (patch: Record<string, unknown>) => {
      try {
        await db
          .from("kp4_pengajuan")
          .update(patch)
          .eq("id", id);
      } catch {
        // Non-fatal
      }
    };

    if (template?.tipe === "gdocs" && template.file_id) {
      let shouldRegenerateGdocs = !activeGdocsId || pengusulSignedAfterDocGen;

      // Pastikan dokumen Google Docs sudah benar-benar menyertakan TTD Atasan Langsung
      // (menangani kasus GAS timeout saat approve sebelumnya atau record lama sebelum fix).
      if (hasAtasanSig && activeGdocsId && !metaSyncedWithCurrentAtasanSig) {
        if (atasanSignedAfterDocGen) {
          shouldRegenerateGdocs = true;
        } else {
          const currentExportedDocx = await exportGoogleDocBinary(activeGdocsId, "docx");
          if (
            currentExportedDocx &&
            docxContainsAtasanSignatureImage(currentExportedDocx, record.atasan_nama)
          ) {
            await persistMetaUpdate({
              atasan_resolution_meta: {
                ...existingMeta,
                gdocs_has_atasan_sig: true,
                gdocs_atasan_sig_hash: atasanSig?.signature_hash || null,
                gdocs_synced_at: new Date().toISOString(),
              },
            });
          } else {
            shouldRegenerateGdocs = true;
          }
        }
      }

      if (shouldRegenerateGdocs) {
        const prevGdocsId = activeGdocsId;
        const synced = await generateAndStoreKp4Document({
          db,
          record: docRecord,
          signatures,
          template,
          extraProfile,
          createGdocsCopy: true,
          actor: { nip: user.nip, nama: user.nama || record.nama_lengkap || user.nip },
          gdocsTimeoutMs: 22000,
          allowGdocsRetry: false,
          skipTemplateScan: true,
          skipRemoteTemplateFallback: false,
        });

        // Selalu simpan hasil DOCX/PDF template asli dari synced walau GAS GDocs sedang gagal/timeout
        if (synced.docxPath) activeDocxPath = synced.docxPath;
        if (synced.pdfPath) activePdfPath = synced.pdfPath;
        if (synced.sha256) activeSha256 = synced.sha256;
        if (synced.usedCustomTemplate) docxUsedCustomTemplate = true;

        if (synced.gdocsId) {
          let newDocHasAtasan = true;
          if (hasAtasanSig) {
            const exportedNew = await exportGoogleDocBinary(synced.gdocsId, "docx", 8000);
            if (exportedNew) {
              newDocHasAtasan = docxContainsAtasanSignatureImage(
                exportedNew,
                record.atasan_nama
              );
            }
          }

          activeGdocsId = synced.gdocsId;
          activeGdocsUrl =
            synced.gdocsUrl || `https://docs.google.com/document/d/${synced.gdocsId}/edit`;

          const nowIso = new Date().toISOString();
          await persistMetaUpdate({
            dokumen_gdocs_id: activeGdocsId,
            dokumen_gdocs_url: activeGdocsUrl,
            dokumen_docx_path: activeDocxPath,
            dokumen_pdf_path: activePdfPath,
            dokumen_sha256: activeSha256,
            dokumen_generated_at: nowIso,
            atasan_resolution_meta: {
              ...existingMeta,
              gdocs_has_pengusul_sig: hasPengusulSig,
              gdocs_pengusul_sig_hash: hasPengusulSig ? pengusulSig?.signature_hash || null : null,
              gdocs_has_atasan_sig: hasAtasanSig ? newDocHasAtasan : false,
              gdocs_atasan_sig_hash:
                hasAtasanSig && newDocHasAtasan ? atasanSig?.signature_hash || null : null,
              gdocs_synced_at: nowIso,
              docx_used_custom_template: docxUsedCustomTemplate,
            },
          });

          if (hasAtasanSig && !newDocHasAtasan) {
            // Template GDocs hasil GAS belum memuat TTD atasan -> render ulang DOCX langsung
            // dari template Menu Template dengan injeksi TTD lengkap di server untuk Office iframe.
            gdocsMissingAtasanWarning = true;
            activeGdocsId = null;
            try {
              const directDocx = await generateKp4DocxBuffer({
                record: docRecord,
                signatures,
                template,
                db,
                extraProfile,
              });
              if (directDocx.usedCustomTemplate) {
                const storagePath = `pengajuan/${record.tahun}/${record.nip}/${record.id}/${filenameBase}.docx`;
                const { error: upErr } = await db.storage
                  .from("kp4-dokumen")
                  .upload(storagePath, directDocx.buffer, {
                    contentType:
                      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    upsert: true,
                  });
                if (!upErr) {
                  activeDocxPath = storagePath;
                  docxUsedCustomTemplate = true;
                }
              }
            } catch {
              // Non-fatal fallback
            }
          }
        } else {
          // GAS gagal/timeout: tetap simpan dokumen DOCX template asli yang baru dirender ke DB
          const nowIso = new Date().toISOString();
          if (synced.docxPath) {
            await persistMetaUpdate({
              dokumen_docx_path: activeDocxPath,
              dokumen_pdf_path: activePdfPath,
              dokumen_sha256: activeSha256,
              dokumen_generated_at: nowIso,
              atasan_resolution_meta: {
                ...existingMeta,
                docx_used_custom_template: docxUsedCustomTemplate,
              },
            });
          }
          if (hasAtasanSig && prevGdocsId) {
            // Jangan tampilkan iframe GDocs lama yang belum memuat TTD atasan
            gdocsMissingAtasanWarning = true;
            activeGdocsId = null;
          }
        }
      }
    }

    const gdocsPreviewUrl = activeGdocsId
      ? `https://docs.google.com/document/d/${encodeURIComponent(activeGdocsId)}/preview`
      : null;

    if (format === "preview") {
      const html = renderKp4PreviewHtml({
        record: docRecord,
        signatures,
        extraProfile,
      });

      let officePreviewUrl: string | null = null;
      // Lapis 2 Template Asli: bila GDocs iframe tidak tersedia, gunakan Office Online Viewer
      // untuk berkas DOCX hasil render template resmi dari Menu Template (baik template .docx maupun .gdocs).
      if (!gdocsPreviewUrl && template && template.tipe !== "builtin") {
        // Jika belum punya salinan DOCX dari template asli, render cepat di server (1-2 detik, tanpa GAS)
        if (!activeDocxPath || !docxUsedCustomTemplate) {
          try {
            const directDocx = await generateKp4DocxBuffer({
              record: docRecord,
              signatures,
              template,
              db,
              extraProfile,
            });
            if (directDocx.usedCustomTemplate) {
              const storagePath = `pengajuan/${record.tahun}/${record.nip}/${record.id}/${filenameBase}.docx`;
              const { error: upErr } = await db.storage
                .from("kp4-dokumen")
                .upload(storagePath, directDocx.buffer, {
                  contentType:
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                  upsert: true,
                });
              if (!upErr) {
                activeDocxPath = storagePath;
                docxUsedCustomTemplate = true;
                await persistMetaUpdate({
                  dokumen_docx_path: storagePath,
                  atasan_resolution_meta: {
                    ...existingMeta,
                    docx_used_custom_template: true,
                  },
                });
              }
            }
          } catch {
            // Fall through to HTML summary fallback
          }
        }

        if (activeDocxPath && (template.tipe === "docx" || docxUsedCustomTemplate)) {
          const { data: signed } = await db.storage
            .from("kp4-dokumen")
            .createSignedUrl(activeDocxPath, 600);
          if (signed?.signedUrl) {
            officePreviewUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signed.signedUrl)}`;
          }
        }
      }

      const previewMode: "gdocs_iframe" | "office_iframe" | "html" = gdocsPreviewUrl
        ? "gdocs_iframe"
        : officePreviewUrl
          ? "office_iframe"
          : "html";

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
          docxFilename: `${filenameBase}.docx`,
          pdfFilename: `${filenameBase}.pdf`,
          gdocsUrl: activeGdocsUrl,
          gdocsPreviewUrl,
          officePreviewUrl,
          previewMode,
          usedCustomTemplate: Boolean(
            gdocsPreviewUrl || officePreviewUrl || (template?.tipe === "docx" && activeDocxPath)
          ),
          gdocsMissingAtasanWarning,
          templateTipe: template?.tipe || record.template_tipe || "builtin",
          sha256: activeSha256,
          templateNama: template?.nama || record.template_nama || null,
          kategoriTemplate: record.kategori_template,
        },
      });
    }

    if (format === "gdocs") {
      if (activeGdocsUrl) {
        return kp4Json({
          success: true,
          mode: "direct_gdocs",
          url: activeGdocsUrl,
          message: "Membuka dokumen hasil generate dari template Google Docs Anda.",
        });
      }

      if (activeDocxPath) {
        const { data: signed } = await db.storage
          .from("kp4-dokumen")
          .createSignedUrl(activeDocxPath, 300);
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
          "Salinan Google Docs belum terbentuk. Pastikan GOOGLE_SCRIPT_URL aktif dan akses template Google Docs terbuka untuk akun GAS, atau unduh DOCX terlebih dahulu.",
      });
    }

    if (format === "pdf") {
      // Prioritas 1: Ekspor PDF langsung dari Google Docs hasil generate (100% sesuai template yang diunggah)
      let pdfBuffer: Buffer | null = null;
      let pdfSource = "builtin";
      if (activeGdocsId) {
        pdfBuffer = await exportGoogleDocBinary(activeGdocsId, "pdf");
        if (pdfBuffer) pdfSource = "gdocs_template";
      }

      // Prioritas 2: Gunakan PDF hasil generate template yang tersimpan di bucket private
      // (kecuali saat terdeteksi GDocs belum memuat TTD atasan)
      if (!pdfBuffer && !gdocsMissingAtasanWarning && activePdfPath && template?.tipe === "gdocs") {
        try {
          const { data: storedPdf, error: dlErr } = await db.storage
            .from("kp4-dokumen")
            .download(activePdfPath);
          if (!dlErr && storedPdf) {
            const buf = Buffer.from(await storedPdf.arrayBuffer());
            if (buf.length > 500 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
              pdfBuffer = buf;
              pdfSource = "stored_template_pdf";
            }
          }
        } catch {
          // Fall through to builtin PDF fallback
        }
      }

      // Prioritas 3 (Fallback): Generator PDF bawaan
      const pdfFilename = `${filenameBase}.pdf`;
      if (!pdfBuffer) {
        const fallbackPdf = generateKp4PdfDocument({
          record: docRecord,
          signatures,
          extraProfile,
        });
        pdfBuffer = fallbackPdf.buffer;
      }

      await logKp4Activity(db, {
        event_type: "document_downloaded",
        actor_nip: user.nip,
        actor_nama: user.nama || user.nip,
        actor_role: user.roleNormalized,
        target_id: id,
        summary: `Unduh PDF ${pdfFilename}`,
        details: { format: "pdf", source: pdfSource, status: record.status },
      });

      const safePdfName = pdfFilename.replace(/["\r\n\\]/g, "");
      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          ...KP4_NO_STORE_HEADERS,
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safePdfName}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // format === "docx"
    // Prioritas 1: Ekspor DOCX langsung dari Google Docs hasil generate (100% sesuai template yang diunggah)
    let docxBuffer: Buffer | null = null;
    let docxSource = "builtin";
    const docxFilename = `${filenameBase}.docx`;

    if (activeGdocsId) {
      docxBuffer = await exportGoogleDocBinary(activeGdocsId, "docx");
      if (docxBuffer) docxSource = "gdocs_template";
    }

    // Prioritas 2: Render template DOCX / public GDocs export via Docxtemplater, lalu fallback built-in
    if (!docxBuffer) {
      const docxDoc = await generateKp4DocxBuffer({
        record: docRecord,
        signatures,
        template,
        db,
        extraProfile,
      });
      docxBuffer = docxDoc.buffer;
      docxSource = docxDoc.usedCustomTemplate ? "docx_template" : "builtin";
    }

    await logKp4Activity(db, {
      event_type: "document_downloaded",
      actor_nip: user.nip,
      actor_nama: user.nama || user.nip,
      actor_role: user.roleNormalized,
      target_id: id,
      summary: `Unduh DOCX ${docxFilename}`,
      details: { format: "docx", source: docxSource, status: record.status },
    });

    const safeDocxName = docxFilename.replace(/["\r\n\\]/g, "");
    return new NextResponse(new Uint8Array(docxBuffer), {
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
