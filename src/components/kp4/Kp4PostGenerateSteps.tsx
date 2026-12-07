"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  HardDriveUpload,
  Link2,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
} from "lucide-react";
import {
  KP4_DRIVE_HELPER_TEXT,
  type Kp4ExtraFormData,
  type Kp4SupportingLinks,
} from "@/lib/kp4/constants";
import type { Kp4SignerResolution } from "@/lib/kp4/signer";
import { Kp4SignaturePad, type Kp4SignatureResult } from "./Kp4SignaturePad";
import {
  downloadKp4BinaryFile,
  formatIdDateTime,
  getStatusBadgeStyle,
  kp4FetchJson,
  kp4Notify,
} from "./kp4-client";

export interface Kp4SubmissionRow {
  id: string;
  tahun: number;
  status: string;
  kategori_template: "PNS" | "PTU";
  ada_perubahan_data: boolean;
  link_kp4_lama: string;
  perempuan_tanggung_suami_ortu: boolean | null;
  link_cortex_pajak: string | null;
  dokumen_pendukung: Partial<Kp4SupportingLinks>;
  data_tambahan: Kp4ExtraFormData;
  template_nama: string | null;
  atasan_nip: string | null;
  atasan_nama: string | null;
  atasan_jabatan: string | null;
  atasan_unit: string | null;
  catatan_perbaikan: string | null;
  dokumen_filename_base: string | null;
  dokumen_gdocs_url?: string | null;
  dokumen_sha256?: string | null;
  dokumen_generated_at?: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  has_pengusul_signature?: boolean;
}

interface DriveCheckState {
  checking: boolean;
  ok?: boolean;
  message?: string;
}

interface Kp4Step3PostGenerateProps {
  pengajuan: Kp4SubmissionRow;
  employeeName: string;
  employeeNip: string;
  employeeJenisPeg?: string | null;
  employeeStatusKepegawaian?: string | null;
  signerRes?: Kp4SignerResolution;
  migrationPending?: boolean;
  pengusulSigned: boolean;
  signature: Kp4SignatureResult | null;
  onSignatureChange: (sig: Kp4SignatureResult | null) => void;
  submitting: boolean;
  hardfileUrl: string;
  onHardfileUrlChange: (url: string) => void;
  hardfileCheck?: DriveCheckState;
  onVerifyHardfile: () => Promise<void>;
  onSavePengusulSignature: () => Promise<void>;
  onForwardToAtasan: () => Promise<void>;
  onSubmitHardfile: () => Promise<void>;
  onOpenPreview: (id: string) => void;
  onBackToStep2: () => void;
}

export function Kp4Step3PostGenerate({
  pengajuan,
  employeeName,
  employeeNip,
  employeeJenisPeg,
  employeeStatusKepegawaian,
  signerRes,
  migrationPending,
  pengusulSigned,
  signature,
  onSignatureChange,
  submitting,
  hardfileUrl,
  onHardfileUrlChange,
  hardfileCheck,
  onVerifyHardfile,
  onSavePengusulSignature,
  onForwardToAtasan,
  onSubmitHardfile,
  onOpenPreview,
  onBackToStep2,
}: Kp4Step3PostGenerateProps) {
  const [downloading, setDownloading] = useState<"pdf" | "docx" | "gdocs" | null>(null);
  const [editingSig, setEditingSig] = useState(false);

  const filenameBase = pengajuan.dokumen_filename_base || `KP4-${employeeNip}-${pengajuan.tahun}`;
  const docVersionTs = pengajuan.dokumen_generated_at || pengajuan.updated_at || pengajuan.created_at;

  const handleDirectDownload = async (format: "pdf" | "docx") => {
    setDownloading(format);
    const filename = `${filenameBase}.${format}`;
    const cacheBust = encodeURIComponent(docVersionTs || String(Date.now()));
    const res = await downloadKp4BinaryFile(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/document?format=${format}&v=${cacheBust}`,
      filename
    );
    setDownloading(null);
    if (!res.ok) {
      kp4Notify("error", res.message || `Gagal mengunduh dokumen ${format.toUpperCase()}.`);
    } else {
      kp4Notify("success", `Dokumen terbaru ${filename} berhasil diunduh.`);
    }
  };

  const handleOpenGdocs = async () => {
    setDownloading("gdocs");
    const cacheBust = encodeURIComponent(docVersionTs || String(Date.now()));
    const res = await kp4FetchJson<{ url?: string; message?: string }>(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/document?format=gdocs&v=${cacheBust}`
    );
    setDownloading(null);
    if (!res.ok || !res.data.url) {
      kp4Notify("error", res.data.message || "Gagal membuka dokumen di Google Docs.");
      return;
    }
    if (res.data.message) kp4Notify("info", res.data.message);
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  };

  const showPad = !pengusulSigned || editingSig;
  const resolvedAtasanNama = signerRes?.signer?.nama_lengkap || pengajuan.atasan_nama;
  const resolvedAtasanNip = signerRes?.signer?.nip || pengajuan.atasan_nip;
  const resolvedAtasanJabatan =
    signerRes?.signer?.tutam || signerRes?.signer?.jabatan || pengajuan.atasan_jabatan;
  const resolvedAtasanUnit = signerRes?.signer?.unit_kerja || pengajuan.atasan_unit;
  const canForwardAtasan = Boolean(signerRes?.ok && signerRes.signer);
  const jenisLabel =
    signerRes?.employeeCategory === "DOSEN"
      ? "Dosen"
      : signerRes?.employeeCategory === "TENDIK"
        ? "Tenaga Kependidikan (Tendik)"
        : employeeJenisPeg || "-";
  const statusKepLabel =
    employeeStatusKepegawaian ||
    (pengajuan.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN");
  const templateCatLabel =
    pengajuan.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN";

  return (
    <section className="kp4-card">
      <div className="kp4-card-head kp4-card-head-divider">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <span className="kp4-section-icon" aria-hidden="true">
            <FileCheck2 size={17} />
          </span>
          <div>
            <h3 className="kp4-card-title">
              Tahap 3: Periksa Dokumen Hasil Generate &amp; Tanda Tangan Pengusul
            </h3>
            <p className="kp4-card-desc">
              Buka dan unduh dokumen KP4 terbaru terlebih dahulu untuk memastikan seluruh isian
              sesuai, lalu bubuhkan tanda tangan pengusul dan pilih jalur penyelesaian.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="kp4-btn kp4-btn-sm"
          disabled={submitting}
          onClick={onBackToStep2}
        >
          <ArrowLeft size={14} />
          <span>Edit Data Tahap 2</span>
        </button>
      </div>

      <div className="kp4-section-stack">
        {/* BAGIAN A: Pemeriksaan & Akses Dokumen Hasil Generate Terbaru */}
        <div className="kp4-subpanel">
          <div className="kp4-subpanel-title">
            <span>A. Dokumen KP4 Hasil Generate Terbaru</span>
            <span className={pengusulSigned ? "kp4-badge-done" : "kp4-badge-opt"}>
              {pengusulSigned ? "Memuat TTD Pengusul ✓" : "Siap Diperiksa Sebelum TTD"}
            </span>
          </div>

          <div className="kp4-doc-ready-meta">
            <div>
              <div className="kp4-doc-ready-name">{filenameBase}</div>
              <div className="kp4-helper">
                Template:{" "}
                <strong>
                  {pengajuan.template_nama ||
                    (pengajuan.kategori_template === "PNS"
                      ? "KP4 PNS"
                      : "KP4 Pegawai Tetap Undip Non ASN")}
                </strong>{" "}
                &bull; Diperbarui: <strong>{formatIdDateTime(docVersionTs)}</strong>
              </div>
              <div className="kp4-class-pills">
                <span className="kp4-class-pill">
                  Jenis Pegawai: <strong>{jenisLabel}</strong>
                </span>
                <span className="kp4-class-pill">
                  Status Data Utama: <strong>{statusKepLabel}</strong>
                </span>
                <span className="kp4-class-pill">
                  Kategori Template: <strong>{templateCatLabel}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="kp4-doc-action-bar">
            <button
              type="button"
              className="kp4-btn kp4-btn-primary"
              onClick={() => onOpenPreview(pengajuan.id)}
            >
              <Eye size={15} />
              <span>Buka / Preview Dokumen</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={downloading !== null}
              onClick={() => void handleDirectDownload("pdf")}
            >
              {downloading === "pdf" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              <span>Unduh PDF</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={downloading !== null}
              onClick={() => void handleDirectDownload("docx")}
            >
              {downloading === "docx" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileText size={14} />
              )}
              <span>Unduh DOCX</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={downloading !== null}
              onClick={() => void handleOpenGdocs()}
            >
              {downloading === "gdocs" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <ExternalLink size={14} />
              )}
              <span>Buka Google Docs</span>
            </button>
          </div>
        </div>

        {/* BAGIAN B: Tanda Tangan Digital Pengusul */}
        <div className="kp4-subpanel">
          <div className="kp4-subpanel-title">
            <span>B. Tanda Tangan Pengusul</span>
            <span className={pengusulSigned ? "kp4-badge-done" : "kp4-badge-req"}>
              {pengusulSigned ? "Sudah Ditandatangani ✓" : "Wajib"}
            </span>
          </div>

          {showPad ? (
            <>
              <Kp4SignaturePad
                signerLabel="Pengusul"
                signerName={employeeName}
                signerNip={employeeNip}
                onChange={onSignatureChange}
                disabled={submitting || Boolean(migrationPending)}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" }}>
                {editingSig ? (
                  <button
                    type="button"
                    className="kp4-btn"
                    disabled={submitting}
                    onClick={() => {
                      setEditingSig(false);
                      onSignatureChange(null);
                    }}
                  >
                    Batal Ubah
                  </button>
                ) : null}
                <button
                  type="button"
                  className="kp4-btn kp4-btn-primary"
                  disabled={submitting || !signature?.dataUrl || Boolean(migrationPending)}
                  onClick={async () => {
                    await onSavePengusulSignature();
                    setEditingSig(false);
                  }}
                >
                  {submitting ? <Loader2 size={15} className="animate-spin" /> : <PenTool size={15} />}
                  <span>Simpan Tanda Tangan Pengusul</span>
                </button>
              </div>
            </>
          ) : (
            <div className="kp4-alert kp4-alert-success" style={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Tanda tangan pengusul tersimpan pada dokumen terbaru.</strong> Anda dapat
                  meninjau/mengunduh ulang dokumen bertanda tangan pengusul di Bagian A, lalu pilih
                  jalur proses lanjutan di bawah ini.
                </div>
              </div>
              <button
                type="button"
                className="kp4-btn kp4-btn-sm"
                disabled={submitting}
                onClick={() => {
                  onSignatureChange(null);
                  setEditingSig(true);
                }}
              >
                <PenTool size={13} />
                <span>Ubah TTD Pengusul</span>
              </button>
            </div>
          )}
        </div>

        {/* BAGIAN C: Pilihan Jalur Setelah Tanda Tangan Pengusul */}
        {pengusulSigned && !editingSig ? (
          <div className="kp4-subpanel">
            <div className="kp4-subpanel-title">
              <span>C. Pilih Jalur Proses Selanjutnya</span>
              <span className="kp4-badge-req">Pilih Salah Satu</span>
            </div>

            <div className="kp4-path-grid">
              {/* PILIHAN 1: Lanjut TTD Atasan Langsung */}
              <div className="kp4-path-card">
                <div className="kp4-path-head">
                  <span className="kp4-path-tag is-digital">Jalur A · Digital</span>
                  <h4 className="kp4-path-title">Tanda Tangan Atasan Langsung</h4>
                  <p className="kp4-helper">
                    Teruskan dokumen KP4 yang sudah ditandatangani pengusul kepada atasan langsung
                    untuk ditandatangani secara digital di sistem.
                  </p>
                </div>

                {canForwardAtasan && resolvedAtasanNama ? (
                  <div className="kp4-atasan-mini-grid">
                    <div className="kp4-kv-box">
                      <div className="kp4-kv-label">
                        Atasan Langsung ({signerRes?.targetRoleLabel || "Penandatangan"})
                      </div>
                      <div className="kp4-kv-value">{resolvedAtasanNama}</div>
                    </div>
                    <div className="kp4-kv-box">
                      <div className="kp4-kv-label">NIP Atasan</div>
                      <div className="kp4-kv-value">{resolvedAtasanNip || "-"}</div>
                    </div>
                    <div className="kp4-kv-box">
                      <div className="kp4-kv-label">Jabatan</div>
                      <div className="kp4-kv-value">{resolvedAtasanJabatan || "-"}</div>
                    </div>
                    <div className="kp4-kv-box">
                      <div className="kp4-kv-label">Unit Kerja</div>
                      <div className="kp4-kv-value">{resolvedAtasanUnit || "-"}</div>
                    </div>
                  </div>
                ) : (
                  <div className="kp4-alert kp4-alert-danger">
                    <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>Atasan Langsung Belum Terdeteksi:</strong>{" "}
                      {signerRes?.message || "Hubungi Admin Kepegawaian untuk pemetaan atasan."}
                    </div>
                  </div>
                )}

                <div className="kp4-path-foot">
                  <button
                    type="button"
                    className="kp4-btn kp4-btn-success"
                    style={{ width: "100%" }}
                    disabled={submitting || !canForwardAtasan || Boolean(migrationPending)}
                    onClick={() => void onForwardToAtasan()}
                  >
                    {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                    <span>Lanjut TTD Atasan Langsung</span>
                  </button>
                </div>
              </div>

              {/* PILIHAN 2: Tanda Tangan Hardfile (Link Google Drive) */}
              <div className="kp4-path-card">
                <div className="kp4-path-head">
                  <span className="kp4-path-tag is-hardfile">Jalur B · Hardfile</span>
                  <h4 className="kp4-path-title">Tanda Tangan Hardfile (Dokumen Fisik)</h4>
                  <p className="kp4-helper">
                    Sudah memperoleh tanda tangan basah langsung pada dokumen fisik? Unggah file
                    dokumen KP4 bertanda tangan lengkap ke Google Drive lalu masukkan link file di
                    bawah ini.
                  </p>
                </div>

                <div className="kp4-field">
                  <div className="kp4-label-row">
                    <label className="kp4-label" htmlFor="kp4HardfileUrl">
                      Link Google Drive Dokumen KP4 Hardfile
                    </label>
                    <span className="kp4-badge-req">Link File Langsung</span>
                  </div>
                  <div className="kp4-input-row">
                    <div className="kp4-url-input-wrap">
                      <span className="kp4-url-icon" aria-hidden="true">
                        <Link2 size={15} />
                      </span>
                      <input
                        id="kp4HardfileUrl"
                        type="url"
                        autoComplete="off"
                        spellCheck={false}
                        className="kp4-input"
                        placeholder="https://drive.google.com/file/d/.../view"
                        value={hardfileUrl}
                        onChange={(e) => onHardfileUrlChange(e.target.value)}
                        disabled={submitting}
                      />
                    </div>
                    <button
                      type="button"
                      className="kp4-btn kp4-btn-sm kp4-btn-verify"
                      disabled={hardfileCheck?.checking || !hardfileUrl.trim() || submitting}
                      onClick={() => void onVerifyHardfile()}
                      title="Periksa format dan keterbukaan akses file Google Drive"
                    >
                      {hardfileCheck?.checking ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <ExternalLink size={13} />
                      )}
                      <span>Cek</span>
                    </button>
                  </div>
                  <p className="kp4-helper kp4-drive-helper">{KP4_DRIVE_HELPER_TEXT}</p>
                  {hardfileCheck && !hardfileCheck.checking && hardfileCheck.message ? (
                    <div className={`kp4-verify-pill ${hardfileCheck.ok ? "is-ok" : "is-warn"}`}>
                      <span>{hardfileCheck.ok ? "✓" : "⚠"}</span>
                      <span>{hardfileCheck.message}</span>
                    </div>
                  ) : null}
                </div>

                <div className="kp4-path-foot">
                  <button
                    type="button"
                    className="kp4-btn kp4-btn-primary"
                    style={{ width: "100%" }}
                    disabled={submitting || !hardfileUrl.trim() || Boolean(migrationPending)}
                    onClick={() => void onSubmitHardfile()}
                  >
                    {submitting ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <HardDriveUpload size={15} />
                    )}
                    <span>Simpan</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

interface Kp4Step4StatusSummaryProps {
  pengajuan: Kp4SubmissionRow;
  refreshing: boolean;
  onRefreshStatus: () => Promise<void>;
  onOpenPreview: (id: string) => void;
  onResetNew: () => void;
}

export function Kp4Step4StatusSummary({
  pengajuan,
  refreshing,
  onRefreshStatus,
  onOpenPreview,
  onResetNew,
}: Kp4Step4StatusSummaryProps) {
  const statusMeta = getStatusBadgeStyle(pengajuan.status);
  const hardfileLink =
    pengajuan.dokumen_pendukung?.hardfile_signed_url ||
    pengajuan.data_tambahan?.link_hardfile_ttd ||
    null;
  const isHardfileCompleted =
    pengajuan.status === "selesai" &&
    (pengajuan.data_tambahan?.jalur_ttd === "hardfile" || Boolean(hardfileLink));
  const isWaitingAtasan =
    pengajuan.status === "menunggu_ttd_atasan" || pengajuan.status === "menunggu_review_atasan";
  const isDigitalFinal =
    !isHardfileCompleted && (pengajuan.status === "disetujui" || pengajuan.status === "selesai");

  const stages = isHardfileCompleted
    ? [
        { label: "Dokumen Digenerate", state: "done" as const },
        { label: "TTD Pengusul", state: "done" as const },
        { label: "Hardfile Tervalidasi", state: "done" as const },
        { label: "KP4 Selesai", state: "done" as const },
      ]
    : [
        { label: "Dokumen Digenerate", state: "done" as const },
        { label: "TTD Pengusul", state: "done" as const },
        {
          label: "TTD Atasan Langsung",
          state: isWaitingAtasan ? ("active" as const) : isDigitalFinal ? ("done" as const) : ("pending" as const),
        },
        {
          label: "Disetujui / Selesai",
          state: isDigitalFinal ? ("done" as const) : ("pending" as const),
        },
      ];

  return (
    <section className="kp4-card">
      <div className="kp4-card-head kp4-card-head-divider">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <span className="kp4-section-icon" aria-hidden="true">
            {isWaitingAtasan ? <Clock size={17} /> : <CheckCircle2 size={17} />}
          </span>
          <div>
            <h3 className="kp4-card-title">
              {isHardfileCompleted
                ? "Tahap 4: KP4 Selesai (Jalur Tanda Tangan Hardfile)"
                : isWaitingAtasan
                  ? "Tahap 4: Menunggu Tanda Tangan Atasan Langsung"
                  : "Tahap 4: Status Akhir & Dokumen KP4"}
            </h3>
            <p className="kp4-card-desc">
              Pantau perkembangan proses tanda tangan dan akses dokumen KP4 terbaru Anda.
            </p>
          </div>
        </div>
        <span className={statusMeta.className}>{statusMeta.label}</span>
      </div>

      {/* Progress Tracker */}
      <div className="kp4-progress-track" aria-label="Progres penyelesaian KP4">
        {stages.map((st, idx) => (
          <div key={st.label} className={`kp4-progress-node is-${st.state}`}>
            <span className="kp4-progress-dot">
              {st.state === "done" ? <CheckCircle2 size={13} /> : idx + 1}
            </span>
            <span className="kp4-progress-text">{st.label}</span>
          </div>
        ))}
      </div>

      {isHardfileCompleted ? (
        <div className="kp4-alert kp4-alert-success" style={{ marginTop: 16, flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
            <CheckCircle2 size={20} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Proses KP4 Selesai melalui Jalur Tanda Tangan Hardfile.</strong> Link Google
              Drive dokumen KP4 bertanda tangan fisik telah divalidasi dan tersimpan pada sistem
              ({formatIdDateTime(pengajuan.completed_at || pengajuan.updated_at)}).
            </div>
          </div>
          {hardfileLink ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <a
                href={hardfileLink}
                target="_blank"
                rel="noopener noreferrer"
                className="kp4-btn kp4-btn-sm kp4-btn-primary"
              >
                <ExternalLink size={14} />
                <span>Buka Dokumen KP4 Hardfile di Google Drive</span>
              </a>
            </div>
          ) : null}
        </div>
      ) : isWaitingAtasan ? (
        <div className="kp4-section-stack" style={{ marginTop: 16 }}>
          <div className="kp4-alert kp4-alert-info">
            <Clock size={20} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Menunggu Tanda Tangan Atasan Langsung.</strong> Dokumen KP4 yang sudah
              ditandatangani pengusul telah diteruskan ke atasan langsung di bawah ini. Status akan
              otomatis diperbarui setelah atasan menyelesaikan tanda tangan di menu Review KP4.
            </div>
          </div>

          <div className="kp4-subpanel">
            <div className="kp4-subpanel-title">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <UserCheck size={15} />
                Identitas Atasan Langsung Penandatangan
              </span>
              <span className="kp4-badge-opt">Menunggu TTD</span>
            </div>
            <div className="kp4-profile-grid">
              <div className="kp4-kv-box">
                <div className="kp4-kv-label">Nama Atasan Langsung</div>
                <div className="kp4-kv-value">{pengajuan.atasan_nama || "-"}</div>
              </div>
              <div className="kp4-kv-box">
                <div className="kp4-kv-label">NIP</div>
                <div className="kp4-kv-value">{pengajuan.atasan_nip || "-"}</div>
              </div>
              <div className="kp4-kv-box">
                <div className="kp4-kv-label">Jabatan</div>
                <div className="kp4-kv-value">{pengajuan.atasan_jabatan || "-"}</div>
              </div>
              <div className="kp4-kv-box">
                <div className="kp4-kv-label">Unit Kerja</div>
                <div className="kp4-kv-value">{pengajuan.atasan_unit || "-"}</div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="kp4-alert kp4-alert-success" style={{ marginTop: 16 }}>
          <CheckCircle2 size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Dokumen KP4 Final Siap!</strong> Pengajuan KP4 Anda telah ditandatangani oleh
            pengusul dan atasan langsung (<strong>{pengajuan.atasan_nama || "-"}</strong>). Status
            saat ini: <strong>{statusMeta.label}</strong>.
          </div>
        </div>
      )}

      <div className="kp4-form-actions">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button
            type="button"
            className="kp4-btn kp4-btn-primary"
            onClick={() => onOpenPreview(pengajuan.id)}
          >
            <Eye size={15} />
            <span>Preview &amp; Unduh Dokumen (PDF / DOCX / Google Docs)</span>
          </button>
          {isWaitingAtasan ? (
            <button
              type="button"
              className="kp4-btn"
              disabled={refreshing}
              onClick={() => void onRefreshStatus()}
            >
              {refreshing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              <span>Segarkan Status</span>
            </button>
          ) : null}
        </div>
        <button type="button" className="kp4-btn" onClick={onResetNew}>
          <Plus size={15} />
          <span>Buat Pengajuan KP4 Baru</span>
        </button>
      </div>
    </section>
  );
}
