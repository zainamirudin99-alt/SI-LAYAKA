"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Download, ExternalLink, FileText, Info, Loader2, ShieldCheck, X } from "lucide-react";
import { downloadKp4BinaryFile, kp4FetchJson, kp4Notify } from "./kp4-client";
import { Kp4GdocsLinkDialog, type Kp4GdocsLinkInfo } from "./Kp4GdocsLinkDialog";

interface Kp4DocumentPreviewModalProps {
  pengajuanId: string | null;
  cacheKey?: string;
  onClose: () => void;
}

interface PreviewMeta {
  id: string;
  status: string;
  isFinal: boolean;
  hasPengusulSignature: boolean;
  hasAtasanSignature: boolean;
  jalurTtd?: string | null;
  hardfileSignedUrl?: string | null;
  generatedAt?: string | null;
  filenameBase: string | null;
  displayFilename?: string;
  docxFilename: string;
  pdfFilename: string;
  gdocsUrl: string | null;
  gdocsPreviewUrl?: string | null;
  officePreviewUrl?: string | null;
  previewMode?: "gdocs_iframe" | "office_iframe" | "html";
  hasTemplateDocument?: boolean;
  pdfFromTemplate?: boolean;
  usedCustomTemplate?: boolean;
  gdocsMissingAtasanWarning?: boolean;
  templateTipe?: string;
  sha256: string | null;
  templateNama: string | null;
  kategoriTemplate: string;
}

export function Kp4DocumentPreviewModal({
  pengajuanId,
  cacheKey,
  onClose,
}: Kp4DocumentPreviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [html, setHtml] = useState<string>("");
  const [meta, setMeta] = useState<PreviewMeta | null>(null);
  const [viewMode, setViewMode] = useState<"template" | "summary">("template");
  const [downloading, setDownloading] = useState<"pdf" | "docx" | "gdocs" | null>(null);
  const [gdocsLinkInfo, setGdocsLinkInfo] = useState<Kp4GdocsLinkInfo | null>(null);
  const [iframeLoadedUrl, setIframeLoadedUrl] = useState<string | null>(null);
  const [iframeSlowUrl, setIframeSlowUrl] = useState<string | null>(null);

  const embedUrl = meta?.gdocsPreviewUrl || meta?.officePreviewUrl || null;
  const showTemplateEmbed = Boolean(embedUrl && viewMode === "template");

  useEffect(() => {
    if (!pengajuanId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (gdocsLinkInfo) return;
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pengajuanId, onClose, gdocsLinkInfo]);

  useEffect(() => {
    if (!pengajuanId) return;
    let cancelled = false;

    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      setHtml("");
      setMeta(null);
      setViewMode("template");
      setGdocsLinkInfo(null);

      const vParam = cacheKey ? `&v=${encodeURIComponent(cacheKey)}` : "";
      void kp4FetchJson<{ html?: string; meta?: PreviewMeta }>(
        `/api/kp4/pengajuan/${encodeURIComponent(pengajuanId)}/document?format=preview${vParam}`
      ).then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (!res.ok || (!res.data.html && !res.data.meta?.gdocsPreviewUrl && !res.data.meta?.officePreviewUrl)) {
          setError(res.data.message || "Gagal memuat preview dokumen KP4.");
          return;
        }
        setHtml(res.data.html || "");
        setMeta(res.data.meta || null);
      });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pengajuanId, cacheKey]);

  useEffect(() => {
    if (!pengajuanId || !showTemplateEmbed || !embedUrl) return;
    const watchdog = window.setTimeout(() => {
      setIframeSlowUrl(embedUrl);
    }, 12000);
    return () => window.clearTimeout(watchdog);
  }, [pengajuanId, showTemplateEmbed, embedUrl]);

  if (!pengajuanId) return null;

  const vSuffix = cacheKey ? `&v=${encodeURIComponent(cacheKey)}` : "";

  const handleDownload = async (format: "pdf" | "docx") => {
    setDownloading(format);
    const fallback =
      format === "pdf" ? meta?.pdfFilename || "KP4.pdf" : meta?.docxFilename || "KP4.docx";
    const result = await downloadKp4BinaryFile(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuanId)}/document?format=${format}${vSuffix}`,
      fallback
    );
    setDownloading(null);
    if (!result.ok) {
      kp4Notify("error", result.message || `Gagal mengunduh ${format.toUpperCase()}.`);
    } else {
      kp4Notify("success", `Dokumen ${fallback} berhasil diunduh.`);
    }
  };

  const handleOpenGdocs = async () => {
    setDownloading("gdocs");
    const res = await kp4FetchJson<{
      url?: string;
      previewUrl?: string | null;
      filename?: string;
      mode?: string;
      message?: string;
    }>(`/api/kp4/pengajuan/${encodeURIComponent(pengajuanId)}/document?format=gdocs${vSuffix}`);
    setDownloading(null);
    if (!res.ok || !res.data.url) {
      kp4Notify("error", res.data.message || "Gagal menyiapkan tautan Google Docs.");
      return;
    }
    const gdocsUrl = res.data.url;
    const gdocsPreviewUrl = res.data.previewUrl || null;
    if (gdocsPreviewUrl) {
      setMeta((prev) =>
        prev
          ? {
              ...prev,
              gdocsUrl,
              gdocsPreviewUrl,
              previewMode: "gdocs_iframe",
              hasTemplateDocument: true,
              usedCustomTemplate: true,
              displayFilename: prev.filenameBase ? `${prev.filenameBase} (Google Docs)` : prev.displayFilename,
            }
          : prev
      );
    }
    setGdocsLinkInfo({
      url: gdocsUrl,
      filename: res.data.filename || meta?.filenameBase || meta?.templateNama || "Dokumen KP4",
      message: res.data.message || "Salin tautan di bawah atau klik Buka Tautan Google Docs.",
    });
  };

  const hasTemplateDocument = Boolean(meta?.hasTemplateDocument || embedUrl);
  const isSummaryView = !showTemplateEmbed;
  const canDownloadTemplate = Boolean(hasTemplateDocument && !isSummaryView);
  const isCustomFallbackNotice = Boolean(
    meta &&
      meta.templateTipe &&
      meta.templateTipe !== "builtin" &&
      !embedUrl
  );
  const iframeLoaded = Boolean(embedUrl && iframeLoadedUrl === embedUrl);
  const iframeSlowWarning = Boolean(embedUrl && iframeSlowUrl === embedUrl);

  return (
    <>
    <div
      className="kp4-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Preview Dokumen KP4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="kp4-modal-card kp4-modal-card-wide">
        <div className="kp4-modal-head">
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
              Preview Dokumen KP4
            </h3>
            {meta ? (
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                {meta.displayFilename || meta.docxFilename} &bull; Template:{" "}
                {meta.templateNama || meta.kategoriTemplate}
              </div>
            ) : null}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {embedUrl ? (
              <div className="kp4-preview-switch" role="tablist" aria-label="Mode tampilan preview">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "template"}
                  className={`kp4-preview-switch-btn${viewMode === "template" ? " is-active" : ""}`}
                  onClick={() => setViewMode("template")}
                >
                  Template Asli
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "summary"}
                  className={`kp4-preview-switch-btn${viewMode === "summary" ? " is-active" : ""}`}
                  onClick={() => setViewMode("summary")}
                >
                  Ringkasan Data
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              onClick={onClose}
              aria-label="Tutup Preview Dokumen"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="kp4-modal-body">
          {loading ? (
            <div role="status" aria-live="polite" style={{ padding: 48, textAlign: "center", color: "var(--text-muted)" }}>
              <Loader2 size={24} className="animate-spin" style={{ margin: "0 auto 8px" }} />
              <div>Membuka preview dokumen KP4 hasil generate...</div>
            </div>
          ) : error ? (
            <div role="alert" className="kp4-alert kp4-alert-danger">{error}</div>
          ) : (
            <>
              {meta ? (
                <div
                  className={`kp4-alert ${
                    meta.isFinal ? "kp4-alert-success" : "kp4-alert-warning"
                  }`}
                  style={{ marginBottom: 14 }}
                >
                  <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    {meta.jalurTtd === "hardfile" || meta.hardfileSignedUrl ? (
                      <>
                        <strong>Selesai (Jalur Hardfile):</strong> TTD Pengusul{" "}
                        {meta.hasPengusulSignature ? "✓" : "belum ada"} &bull; Dokumen fisik bertanda
                        tangan tersimpan di Google Drive.{" "}
                        {meta.hardfileSignedUrl ? (
                          <a
                            href={meta.hardfileSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontWeight: 700, textDecoration: "underline" }}
                          >
                            Buka File Hardfile
                          </a>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {meta.isFinal ? (
                          <strong>Dokumen Final Lengkap:</strong>
                        ) : (
                          <strong>Preview Dokumen Terbaru:</strong>
                        )}{" "}
                        {meta.hasPengusulSignature ? "TTD Pengusul ✓" : "TTD Pengusul belum ada"} &bull;{" "}
                        {meta.hasAtasanSignature
                          ? "TTD Atasan ✓"
                          : "Menunggu Tanda Tangan Atasan untuk dokumen final."}
                        {embedUrl ? " · Menggunakan template resmi yang diunggah di Menu Template." : ""}
                      </>
                    )}
                  </div>
                </div>
              ) : null}

              {isCustomFallbackNotice ? (
                <div className="kp4-alert kp4-alert-warning" style={{ marginBottom: 14 }}>
                  <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    {meta?.gdocsMissingAtasanWarning ? (
                      <>
                        <strong>Tanda Tangan Atasan Belum Tampil di Google Docs:</strong> Preview
                        dialihkan ke ringkasan data karena salinan Google Docs belum tersinkron.
                        Pastikan template <strong>{meta?.templateNama}</strong> menggunakan tag{" "}
                        <code>{"{{ttd_atasan}}"}</code> / <code>{"{{ttd_atasan_langsung}}"}</code>{" "}
                        dan layanan <code>GOOGLE_SCRIPT_URL</code> aktif.
                      </>
                    ) : (
                      <>
                        <strong>Preview Template Google Docs Belum Terjangkau:</strong> Menampilkan
                        ringkasan data sementara karena berkas template{" "}
                        <strong>{meta?.templateNama}</strong> belum terbentuk. Pastikan layanan{" "}
                        <code>GOOGLE_SCRIPT_URL</code> aktif dan akses file template Google Docs
                        terbuka bagi akun Google Apps Script.
                      </>
                    )}
                  </div>
                </div>
              ) : null}

              {showTemplateEmbed && embedUrl ? (
                <>
                  {!iframeLoaded && iframeSlowWarning ? (
                    <div role="status" className="kp4-alert kp4-alert-warning" style={{ marginBottom: 10 }}>
                      <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                      <div>
                        Pratinjau embed membutuhkan waktu lebih lama atau diblokir kebijakan browser. Anda tetap dapat mengklik{" "}
                        <strong>Buka di Google Docs</strong> atau <strong>Download PDF / DOCX</strong> di bawah.
                      </div>
                    </div>
                  ) : null}
                  <div className="kp4-doc-iframe-wrap">
                    <iframe
                      src={embedUrl}
                      title={`Preview ${meta?.templateNama || "Dokumen KP4"}`}
                      className="kp4-doc-iframe"
                      sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
                      referrerPolicy="no-referrer"
                      onLoad={() => {
                        setIframeLoadedUrl(embedUrl);
                        setIframeSlowUrl((prev) => (prev === embedUrl ? null : prev));
                      }}
                    />
                  </div>
                </>
              ) : (
                <div dangerouslySetInnerHTML={{ __html: html }} />
              )}
            </>
          )}
        </div>

        <div className="kp4-modal-foot">
          {!loading && !error && !canDownloadTemplate ? (
            <>
              <div className="kp4-summary-foot-note">
                <Info size={15} style={{ flexShrink: 0 }} />
                <span>
                  Ringkasan Data hanya untuk pratinjau cepat dan tidak dapat diunduh.
                </span>
              </div>
              {embedUrl ? (
                <button
                  type="button"
                  className="kp4-btn kp4-btn-primary"
                  onClick={() => setViewMode("template")}
                >
                  <FileText size={15} />
                  <span>Lihat Template Asli</span>
                </button>
              ) : null}
              <button type="button" className="kp4-btn" onClick={onClose}>
                Tutup
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="kp4-btn kp4-btn-primary"
                disabled={loading || Boolean(error) || downloading !== null}
                onClick={() => void handleDownload("pdf")}
              >
                {downloading === "pdf" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Download size={15} />
                )}
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                className="kp4-btn kp4-btn-success"
                disabled={loading || Boolean(error) || downloading !== null}
                onClick={() => void handleDownload("docx")}
              >
                {downloading === "docx" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <FileText size={15} />
                )}
                <span>Download DOCX</span>
              </button>
              <button
                type="button"
                className="kp4-btn"
                disabled={loading || Boolean(error) || downloading !== null}
                onClick={() => void handleOpenGdocs()}
              >
                {downloading === "gdocs" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <ExternalLink size={15} />
                )}
                <span>Buka di Google Docs</span>
              </button>
              <button type="button" className="kp4-btn" onClick={onClose}>
                Tutup
              </button>
            </>
          )}
        </div>
      </div>
    </div>

    <Kp4GdocsLinkDialog info={gdocsLinkInfo} onClose={() => setGdocsLinkInfo(null)} />
    </>
  );
}
