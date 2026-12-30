import { NextResponse, type NextRequest } from "next/server";
import { canReadKp4Pengajuan, getKp4AuthenticatedUser } from "@/lib/kp4/auth";
import { KP4_FINAL_DOC_STATUSES, isKp4Status } from "@/lib/kp4/constants";
import { getKp4Supabase, logKp4Activity } from "@/lib/kp4/db";
import {
  buildKp4ExtraProfile,
  convertKp4DocxBufferToGoogleDoc,
  convertKp4DocxBufferToPdf,
  exportGoogleDocBinary,
  extractCleanGoogleFileId,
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
    const pdfStoragePath = `pengajuan/${record.tahun}/${record.nip}/${record.id}/${filenameBase}.pdf`;

    // Endpoint Preview bersifat READ-ONLY terhadap file yang sudah digenerate
    // (pada Tahap 2 Generate, Tahap 3 TTD Pengusul, atau Review Setujui Atasan).
    // Preview TIDAK PERNAH memicu render ulang dokumen / panggilan GAS baru.
    let activeGdocsId = extractCleanGoogleFileId(
      record.dokumen_gdocs_id || record.dokumen_gdocs_url
    );
    const activeGdocsUrl: string | null =
      record.dokumen_gdocs_url ||
      (activeGdocsId ? `https://docs.google.com/document/d/${activeGdocsId}/edit` : null);
    const activeDocxPath: string | null = record.dokumen_docx_path || null;
    const activePdfPath: string | null = record.dokumen_pdf_path || null;
    const activeSha256: string | null = record.dokumen_sha256 || null;
    let gdocsMissingAtasanWarning = false;

    const existingMeta =
      record.atasan_resolution_meta && typeof record.atasan_resolution_meta === "object"
        ? (record.atasan_resolution_meta as Record<string, unknown>)
        : {};
    const docxUsedCustomTemplate = existingMeta.docx_used_custom_template === true;
    const storedPdfIsFromTemplate = existingMeta.pdf_from_template === true;
    const hasPengusulSig = Boolean(signatures.pengusulDataUrl);
    const hasAtasanSig = Boolean(signatures.atasanDataUrl);
    const pengusulSignedAfterDocGen = Boolean(
      hasPengusulSig &&
        pengusulSig?.signed_at &&
        (!record.dokumen_generated_at ||
          new Date(pengusulSig.signed_at).getTime() >
            new Date(record.dokumen_generated_at).getTime() + 5000)
    );
    const atasanSignedAfterDocGen = Boolean(
      hasAtasanSig &&
        atasanSig?.signed_at &&
        (!record.dokumen_generated_at ||
          new Date(atasanSig.signed_at).getTime() >
            new Date(record.dokumen_generated_at).getTime() + 5000)
    );
    const hasGeneratedDocument = Boolean(
      activeGdocsId || activeDocxPath || activePdfPath || record.dokumen_generated_at
    );

    // Jangan tampilkan salinan Google Docs lama yang tercatat belum memuat TTD pengusul/atasan
    if (
      hasAtasanSig &&
      activeGdocsId &&
      (atasanSignedAfterDocGen || existingMeta.gdocs_has_atasan_sig === false)
    ) {
      gdocsMissingAtasanWarning = true;
      activeGdocsId = null;
    } else if (
      hasPengusulSig &&
      activeGdocsId &&
      (pengusulSignedAfterDocGen || existingMeta.gdocs_has_pengusul_sig === false)
    ) {
      activeGdocsId = null;
    }

    const gdocsPreviewUrl = activeGdocsId
      ? `https://docs.google.com/document/d/${encodeURIComponent(activeGdocsId)}/preview`
      : null;

    const downloadStoredDocxBuffer = async (): Promise<Buffer | null> => {
      if (!activeDocxPath) return null;
      try {
        const { data: storedDocx, error: dlErr } = await db.storage
          .from("kp4-dokumen")
          .download(activeDocxPath);
        if (!dlErr && storedDocx) {
          const buf = Buffer.from(await storedDocx.arrayBuffer());
          if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
            return buf;
          }
        }
      } catch {
        // Non-fatal
      }
      return null;
    };

    const persistCachedDocumentArtifacts = async (opts: {
      pdfBuffer?: Buffer | null;
      gdocsId?: string | null;
      gdocsUrl?: string | null;
    }): Promise<void> => {
      try {
        const updateCols: Record<string, unknown> = {};
        const nextMeta: Record<string, unknown> = { ...existingMeta };
        const syncedAt = new Date().toISOString();

        if (opts.pdfBuffer) {
          const { error: upErr } = await db.storage
            .from("kp4-dokumen")
            .upload(pdfStoragePath, opts.pdfBuffer, {
              contentType: "application/pdf",
              upsert: true,
            });
          if (!upErr) {
            updateCols.dokumen_pdf_path = pdfStoragePath;
            nextMeta.pdf_from_template = true;
          }
        }

        if (opts.gdocsId && opts.gdocsUrl) {
          updateCols.dokumen_gdocs_id = opts.gdocsId;
          updateCols.dokumen_gdocs_url = opts.gdocsUrl;
          nextMeta.gdocs_has_pengusul_sig = hasPengusulSig;
          nextMeta.gdocs_has_atasan_sig = hasAtasanSig;
          nextMeta.gdocs_synced_at = syncedAt;
        }

        if (Object.keys(updateCols).length > 0) {
          updateCols.atasan_resolution_meta = nextMeta;
          await db.from("kp4_pengajuan").update(updateCols).eq("id", id);
        }
      } catch (cacheErr) {
        console.warn("[GET /api/kp4/pengajuan/[id]/document] cache persist warning:", cacheErr);
      }
    };

    if (format === "preview") {
      if (!hasGeneratedDocument) {
        return kp4Json(
          {
            success: false,
            code: "DOCUMENT_NOT_GENERATED",
            message:
              "Dokumen KP4 belum digenerate. Klik Generate / Simpan terlebih dahulu sebelum membuka Preview.",
          },
          409
        );
      }

      const html = renderKp4PreviewHtml({
        record: docRecord,
        signatures,
        extraProfile,
      });

      let officePreviewUrl: string | null = null;
      // Lapis 2 Template Asli (100% read-only): bila GDocs iframe tidak tersedia, langsung
      // tampilkan berkas DOCX hasil generate yang sudah tersimpan di Storage lewat Office Viewer.
      if (
        !gdocsPreviewUrl &&
        activeDocxPath &&
        template &&
        template.tipe !== "builtin" &&
        (template.tipe === "docx" || docxUsedCustomTemplate || Boolean(record.dokumen_generated_at))
      ) {
        const { data: signed } = await db.storage
          .from("kp4-dokumen")
          .createSignedUrl(activeDocxPath, 600);
        if (signed?.signedUrl) {
          officePreviewUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signed.signedUrl)}`;
        }
      }

      const previewMode: "gdocs_iframe" | "office_iframe" | "html" = gdocsPreviewUrl
        ? "gdocs_iframe"
        : officePreviewUrl
          ? "office_iframe"
          : "html";

      const effectiveTemplateTipe = template?.tipe || record.template_tipe || "builtin";
      const hasTemplateDocument = Boolean(
        gdocsPreviewUrl ||
          officePreviewUrl ||
          (activeDocxPath && (effectiveTemplateTipe !== "builtin" || docxUsedCustomTemplate))
      );
      const displayFilename =
        previewMode === "gdocs_iframe" || effectiveTemplateTipe === "gdocs"
          ? `${filenameBase} (Google Docs)`
          : `${filenameBase}.docx`;

      return kp4Json({
        success: true,
        html,
        meta: {
          id: record.id,
          status: record.status,
          isFinal,
          hasPengusulSignature: hasPengusulSig,
          hasAtasanSignature: hasAtasanSig,
          jalurTtd,
          hardfileSignedUrl,
          generatedAt: record.dokumen_generated_at || record.updated_at || null,
          filenameBase: record.dokumen_filename_base,
          displayFilename,
          docxFilename: `${filenameBase}.docx`,
          pdfFilename: `${filenameBase}.pdf`,
          gdocsUrl: activeGdocsId ? activeGdocsUrl : null,
          gdocsPreviewUrl,
          officePreviewUrl,
          previewMode,
          hasTemplateDocument,
          pdfFromTemplate: Boolean(storedPdfIsFromTemplate && activePdfPath),
          usedCustomTemplate: hasTemplateDocument,
          gdocsMissingAtasanWarning,
          templateTipe: effectiveTemplateTipe,
          sha256: activeSha256,
          templateNama: template?.nama || record.template_nama || null,
          kategoriTemplate: record.kategori_template,
        },
      });
    }

    if (format === "gdocs") {
      if (activeGdocsId && activeGdocsUrl && !gdocsMissingAtasanWarning) {
        return kp4Json({
          success: true,
          mode: "direct_gdocs",
          url: activeGdocsUrl,
          previewUrl: `https://docs.google.com/document/d/${encodeURIComponent(activeGdocsId)}/preview`,
          filename: filenameBase,
          message: "Tautan Google Docs siap disalin atau dibuka.",
        });
      }

      // Konversi langsung berkas DOCX Template Asli yang sudah tersimpan (lengkap dengan TTD)
      // menjadi Google Docs asli via GAS convertDocxBase64ToGoogleDoc (~1-2 detik).
      const storedDocxBuf = await downloadStoredDocxBuffer();
      if (storedDocxBuf) {
        const converted = await convertKp4DocxBufferToGoogleDoc({
          docxBuffer: storedDocxBuf,
          filenameBase,
          timeoutMs: 20000,
        });
        if (converted.gdocsId && converted.gdocsUrl) {
          await persistCachedDocumentArtifacts({
            gdocsId: converted.gdocsId,
            gdocsUrl: converted.gdocsUrl,
          });
          await logKp4Activity(db, {
            event_type: "document_generated",
            actor_nip: user.nip,
            actor_nama: user.nama || user.nip,
            actor_role: user.roleNormalized,
            target_id: id,
            summary: `Siapkan tautan Google Docs ${filenameBase}`,
            details: { format: "gdocs", source: "gas_convert_docx", gdocs_id: converted.gdocsId, status: record.status },
          });
          return kp4Json({
            success: true,
            mode: "direct_gdocs",
            url: converted.gdocsUrl,
            previewUrl: converted.previewUrl,
            filename: filenameBase,
            message: "Dokumen Google Docs berhasil disiapkan dari template asli.",
          });
        }
        return kp4Json(
          {
            success: false,
            message:
              converted.error ||
              "Tautan Google Docs belum berhasil dibuat dari template asli. Pastikan layanan GOOGLE_SCRIPT_URL aktif dan Advanced Drive Service tersedia.",
          },
          422
        );
      }

      return kp4Json(
        {
          success: false,
          message:
            "Dokumen dari template asli belum tersedia untuk dibuka di Google Docs. Klik Generate / Simpan KP4 terlebih dahulu.",
        },
        422
      );
    }

    if (format === "pdf") {
      // Download PDF WAJIB berasal dari Template Asli (TIDAK PERNAH fallback ke Ringkasan bawaan)
      // Anggaran waktu terpadu <=44s agar selalu tuntas sebelum Vercel 60s maxDuration.
      const pdfStartMs = Date.now();
      const PDF_TOTAL_BUDGET_MS = 44000;
      const pdfRemainingMs = () => Math.max(0, PDF_TOTAL_BUDGET_MS - (Date.now() - pdfStartMs));
      let pdfBuffer: Buffer | null = null;
      let pdfSource = "none";

      // Prioritas 1: Pakai PDF dari Storage HANYA jika dipastikan berasal dari Template Asli
      if (!gdocsMissingAtasanWarning && activePdfPath && storedPdfIsFromTemplate) {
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
          // Fall through
        }
      }

      // Prioritas 2: Ekspor PDF langsung dari Google Docs hasil generate
      if (!pdfBuffer && activeGdocsId && pdfRemainingMs() >= 6000) {
        const exported = await exportGoogleDocBinary(activeGdocsId, "pdf", Math.min(10000, pdfRemainingMs()));
        if (exported) {
          pdfBuffer = exported;
          pdfSource = "gdocs_template";
          await persistCachedDocumentArtifacts({ pdfBuffer: exported });
        }
      }

      // Prioritas 3: Konversi berkas DOCX Template Asli yang sudah tersimpan (lengkap dengan TTD) ke PDF asli via GAS
      if (!pdfBuffer && pdfRemainingMs() >= 10000) {
        const storedDocxBuf = await downloadStoredDocxBuffer();
        if (storedDocxBuf) {
          const converted = await convertKp4DocxBufferToPdf({
            docxBuffer: storedDocxBuf,
            filenameBase,
            actor: { nip: user.nip, nama: user.nama || user.nip },
            timeoutMs: Math.min(30000, pdfRemainingMs()),
          });
          if (converted.pdfBuffer) {
            pdfBuffer = converted.pdfBuffer;
            pdfSource = converted.source;
            await persistCachedDocumentArtifacts({
              pdfBuffer: converted.pdfBuffer,
              gdocsId: !activeGdocsId ? converted.gdocsId : null,
              gdocsUrl: !activeGdocsId ? converted.gdocsUrl : null,
            });
          } else {
            return kp4Json(
              {
                success: false,
                message:
                  converted.error ||
                  "PDF dari template asli belum berhasil dikonversi. Pastikan layanan GOOGLE_SCRIPT_URL aktif atau gunakan Download DOCX.",
              },
              422
            );
          }
        }
      }

      if (!pdfBuffer) {
        return kp4Json(
          {
            success: false,
            message:
              "PDF dari template asli belum tersedia. Ringkasan data hanya untuk pratinjau dan tidak dapat diunduh sebagai PDF.",
          },
          422
        );
      }

      const pdfFilename = `${filenameBase}.pdf`;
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

    // format === "docx" — WAJIB berasal dari berkas Template Asli hasil generate (bukan Ringkasan bawaan)
    let docxBuffer: Buffer | null = null;
    let docxSource = "none";
    const docxFilename = `${filenameBase}.docx`;

    const storedDocx = await downloadStoredDocxBuffer();
    if (storedDocx) {
      docxBuffer = storedDocx;
      docxSource = "stored_docx";
    }

    // Prioritas 2: Ekspor DOCX langsung dari Google Docs hasil generate bila belum ada di Storage
    if (!docxBuffer && activeGdocsId) {
      const exported = await exportGoogleDocBinary(activeGdocsId, "docx");
      if (exported) {
        docxBuffer = exported;
        docxSource = "gdocs_template";
      }
    }

    if (!docxBuffer) {
      return kp4Json(
        {
          success: false,
          message:
            "Dokumen DOCX dari template asli belum tersedia. Klik Generate / Simpan KP4 terlebih dahulu.",
        },
        422
      );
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
