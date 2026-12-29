"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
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
  Search,
  Send,
  UserCheck,
  UserCog,
  XCircle,
} from "lucide-react";
import {
  KP4_DRIVE_HELPER_TEXT,
  type Kp4ExtraFormData,
  type Kp4SupportingLinks,
} from "@/lib/kp4/constants";
import {
  canRequestKp4AtasanChange,
  extractKp4AtasanChangeRequest,
  getApprovedKp4AtasanOverride,
  isKp4AtasanChangeInProgress,
  resolveEffectiveKp4Signer,
  type Kp4AtasanChangeRequest,
} from "@/lib/kp4/atasan-change";
import type { Kp4SignerInfo, Kp4SignerResolution } from "@/lib/kp4/signer";
import { Kp4SignaturePad, type Kp4SignatureResult } from "./Kp4SignaturePad";
import { Kp4GdocsLinkDialog, type Kp4GdocsLinkInfo } from "./Kp4GdocsLinkDialog";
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
  atasan_resolution_meta?: Record<string, unknown> | null;
  catatan_perbaikan: string | null;
  dokumen_filename_base: string | null;
  dokumen_docx_path?: string | null;
  dokumen_pdf_path?: string | null;
  dokumen_gdocs_url?: string | null;
  dokumen_gdocs_id?: string | null;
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
  onPengajuanUpdated?: (updated: Kp4SubmissionRow) => void;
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
  onPengajuanUpdated,
}: Kp4Step3PostGenerateProps) {
  const [downloading, setDownloading] = useState<"pdf" | "docx" | "gdocs" | null>(null);
  const [gdocsLinkInfo, setGdocsLinkInfo] = useState<Kp4GdocsLinkInfo | null>(null);
  const [editingSig, setEditingSig] = useState(false);

  // State alur Ubah Atasan Langsung (2 tahap validasi Admin di Dashboard & Pengaturan KP4)
  const [toggleManualOpen, setToggleManualOpen] = useState(false);
  const [alasanInput, setAlasanInput] = useState("");
  const [busyAtasanAction, setBusyAtasanAction] = useState<
    null | "request_permission" | "select_candidate" | "cancel" | "refresh"
  >(null);
  const [candidates, setCandidates] = useState<Kp4SignerInfo[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidateSearch, setCandidateSearch] = useState("");
  const [selectedCandidateNip, setSelectedCandidateNip] = useState("");

  const ubahAtasan = useMemo(
    () => extractKp4AtasanChangeRequest(pengajuan.atasan_resolution_meta),
    [pengajuan.atasan_resolution_meta]
  );
  const approvedOverride = useMemo(
    () => getApprovedKp4AtasanOverride(pengajuan.atasan_resolution_meta),
    [pengajuan.atasan_resolution_meta]
  );
  const effectiveSignerRes = useMemo(
    () =>
      signerRes
        ? resolveEffectiveKp4Signer(signerRes, pengajuan.atasan_resolution_meta)
        : undefined,
    [signerRes, pengajuan.atasan_resolution_meta]
  );
  const atasanChangeInProgress = isKp4AtasanChangeInProgress(ubahAtasan);
  const canRequestChange =
    canRequestKp4AtasanChange(pengajuan.status) && !Boolean(migrationPending);
  const isToggleOn = atasanChangeInProgress || toggleManualOpen;

  useEffect(() => {
    if (ubahAtasan?.status !== "edit_permitted") return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingCandidates(true);
      const res = await kp4FetchJson<{
        candidates?: Kp4SignerInfo[];
        ubahAtasan?: Kp4AtasanChangeRequest | null;
      }>(
        `/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/atasan-change?includeCandidates=1`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setLoadingCandidates(false);
      if (res.ok && Array.isArray(res.data.candidates)) {
        setCandidates(res.data.candidates);
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pengajuan.id, ubahAtasan?.status]);

  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => {
      return (
        c.nama_lengkap.toLowerCase().includes(q) ||
        c.nip.toLowerCase().includes(q) ||
        (c.tutam || c.jabatan || "").toLowerCase().includes(q) ||
        (c.unit_kerja || "").toLowerCase().includes(q)
      );
    });
  }, [candidates, candidateSearch]);

  const handleRequestPermission = async () => {
    setBusyAtasanAction("request_permission");
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      ubahAtasan?: Kp4AtasanChangeRequest | null;
    }>(`/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/atasan-change`, {
      method: "POST",
      body: JSON.stringify({
        action: "request_permission",
        alasan: alasanInput.trim(),
      }),
    });
    setBusyAtasanAction(null);
    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal mengajukan izin ubah Atasan Langsung.");
      return;
    }
    setAlasanInput("");
    setToggleManualOpen(false);
    onPengajuanUpdated?.(res.data.pengajuan);
    kp4Notify(
      "success",
      res.data.message || "Permohonan izin ubah Atasan Langsung berhasil dikirim ke Admin."
    );
  };

  const handleSubmitCandidate = async () => {
    if (!selectedCandidateNip) {
      kp4Notify("warning", "Pilih salah satu nama Atasan Langsung baru terlebih dahulu.");
      return;
    }
    setBusyAtasanAction("select_candidate");
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      ubahAtasan?: Kp4AtasanChangeRequest | null;
    }>(`/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/atasan-change`, {
      method: "POST",
      body: JSON.stringify({
        action: "select_candidate",
        atasan_baru_nip: selectedCandidateNip,
      }),
    });
    setBusyAtasanAction(null);
    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal mengajukan nama Atasan Langsung baru.");
      return;
    }
    setSelectedCandidateNip("");
    setCandidateSearch("");
    onPengajuanUpdated?.(res.data.pengajuan);
    kp4Notify(
      "success",
      res.data.message || "Usulan Atasan Langsung baru telah dikirim ke Admin untuk divalidasi."
    );
  };

  const handleCancelAtasanChange = async () => {
    setBusyAtasanAction("cancel");
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      ubahAtasan?: Kp4AtasanChangeRequest | null;
    }>(`/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/atasan-change`, {
      method: "POST",
      body: JSON.stringify({ action: "cancel" }),
    });
    setBusyAtasanAction(null);
    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal membatalkan permohonan ubah atasan.");
      return;
    }
    setToggleManualOpen(false);
    setSelectedCandidateNip("");
    setCandidateSearch("");
    onPengajuanUpdated?.(res.data.pengajuan);
    kp4Notify("info", res.data.message || "Permohonan ubah Atasan Langsung dibatalkan.");
  };

  const handleRefreshAtasanStatus = async () => {
    setBusyAtasanAction("refresh");
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      ubahAtasan?: Kp4AtasanChangeRequest | null;
      candidates?: Kp4SignerInfo[];
    }>(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/atasan-change?includeCandidates=1`
    );
    setBusyAtasanAction(null);
    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal memeriksa status perubahan atasan.");
      return;
    }
    if (Array.isArray(res.data.candidates)) {
      setCandidates(res.data.candidates);
    }
    onPengajuanUpdated?.(res.data.pengajuan);
    const nextStatus = res.data.ubahAtasan?.status;
    if (nextStatus === "edit_permitted") {
      kp4Notify(
        "success",
        "Izin disetujui Admin! Silakan pilih nama Atasan Langsung baru di bawah ini."
      );
    } else if (nextStatus === "approved") {
      kp4Notify(
        "success",
        `Atasan Langsung baru (${res.data.ubahAtasan?.atasan_baru_nama || "-"}) telah disetujui Admin. Anda dapat langsung mengirim berkas KP4.`
      );
    } else if (nextStatus === "rejected") {
      kp4Notify(
        "warning",
        res.data.ubahAtasan?.catatan_admin
          ? `Permohonan ditolak Admin: ${res.data.ubahAtasan.catatan_admin}`
          : "Permohonan perubahan Atasan Langsung ditolak oleh Admin."
      );
    } else {
      kp4Notify("info", "Permohonan masih menunggu validasi Admin / Super Admin.");
    }
  };

  const filenameBase = pengajuan.dokumen_filename_base || `KP4-${employeeNip}-${pengajuan.tahun}`;
  const docVersionTs = pengajuan.dokumen_generated_at || pengajuan.updated_at || pengajuan.created_at;
  const hasGeneratedDoc = Boolean(
    pengajuan.dokumen_generated_at ||
      pengajuan.dokumen_docx_path ||
      pengajuan.dokumen_pdf_path ||
      pengajuan.dokumen_gdocs_url ||
      pengajuan.dokumen_gdocs_id ||
      pengajuan.dokumen_sha256
  );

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
    const res = await kp4FetchJson<{ url?: string; filename?: string; message?: string }>(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuan.id)}/document?format=gdocs&v=${cacheBust}`
    );
    setDownloading(null);
    if (!res.ok || !res.data.url) {
      kp4Notify("error", res.data.message || "Gagal menyiapkan tautan Google Docs.");
      return;
    }
    setGdocsLinkInfo({
      url: res.data.url,
      filename: res.data.filename || filenameBase,
      message: res.data.message || "Salin tautan di bawah atau klik Buka Tautan Google Docs.",
    });
  };

  const showPad = !pengusulSigned || editingSig;
  const resolvedAtasanNama =
    approvedOverride?.nama_lengkap ||
    effectiveSignerRes?.signer?.nama_lengkap ||
    pengajuan.atasan_nama;
  const resolvedAtasanNip =
    approvedOverride?.nip || effectiveSignerRes?.signer?.nip || pengajuan.atasan_nip;
  const resolvedAtasanJabatan =
    approvedOverride?.tutam ||
    effectiveSignerRes?.signer?.tutam ||
    effectiveSignerRes?.signer?.jabatan ||
    pengajuan.atasan_jabatan;
  const resolvedAtasanUnit =
    approvedOverride?.unit_kerja ||
    effectiveSignerRes?.signer?.unit_kerja ||
    pengajuan.atasan_unit;
  const hasResolvedAtasan = Boolean(
    approvedOverride || (effectiveSignerRes?.ok && effectiveSignerRes.signer)
  );
  const canForwardAtasan = hasResolvedAtasan && !atasanChangeInProgress;
  const jenisLabel =
    effectiveSignerRes?.employeeCategory === "DOSEN"
      ? "Dosen"
      : effectiveSignerRes?.employeeCategory === "TENDIK"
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
              disabled={!hasGeneratedDoc || submitting}
              title={
                hasGeneratedDoc
                  ? "Buka preview dokumen KP4 hasil generate"
                  : "Klik Generate / Simpan KP4 terlebih dahulu untuk membuka Preview"
              }
              onClick={() => onOpenPreview(pengajuan.id)}
            >
              <Eye size={15} />
              <span>Buka / Preview Dokumen</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={!hasGeneratedDoc || downloading !== null}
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
              disabled={!hasGeneratedDoc || downloading !== null}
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
              disabled={!hasGeneratedDoc || downloading !== null}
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
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="kp4-path-tag is-digital">Jalur A · Digital</span>
                    {approvedOverride ? (
                      <span className="kp4-badge-done">Atasan Baru Disetujui Admin ✓</span>
                    ) : null}
                  </div>
                  <h4 className="kp4-path-title">Tanda Tangan Atasan Langsung</h4>
                  <p className="kp4-helper">
                    Teruskan dokumen KP4 yang sudah ditandatangani pengusul kepada atasan langsung
                    untuk ditandatangani secara digital di sistem.
                  </p>
                </div>

                {hasResolvedAtasan && resolvedAtasanNama ? (
                  <div className="kp4-atasan-mini-grid">
                    <div className="kp4-kv-box">
                      <div className="kp4-kv-label">
                        Atasan Langsung ({effectiveSignerRes?.targetRoleLabel || "Penandatangan"})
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
                      {effectiveSignerRes?.message ||
                        "Hubungi Admin Kepegawaian atau ajukan perubahan atasan langsung di bawah ini."}
                    </div>
                  </div>
                )}

                {/* Toggle & Alur Ubah Atasan Langsung */}
                {canRequestChange ? (
                  <div className="kp4-ubah-atasan-box">
                    <div className="kp4-ubah-atasan-toggle-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="kp4-ubah-atasan-title">
                          <UserCog size={14} aria-hidden="true" />
                          <span>Ubah Atasan Langsung</span>
                        </div>
                        <p className="kp4-helper" style={{ marginTop: 2 }}>
                          Aktifkan jika atasan langsung yang tampil berbeda dengan atasan langsung
                          Anda sebenarnya.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isToggleOn}
                        aria-label="Aktifkan pengajuan ubah Atasan Langsung KP4"
                        disabled={submitting || busyAtasanAction !== null || atasanChangeInProgress}
                        className={`kp4-switch${isToggleOn ? " is-on" : ""}`}
                        onClick={() => {
                          if (!atasanChangeInProgress) {
                            setToggleManualOpen((prev) => !prev);
                          }
                        }}
                      >
                        <span className="kp4-switch-knob" />
                      </button>
                    </div>

                    {/* Ringkasan jika baru saja disetujui dan tidak sedang membuka permintaan baru */}
                    {ubahAtasan?.status === "approved" && !toggleManualOpen ? (
                      <div className="kp4-ubah-atasan-note is-success">
                        <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          <strong>Atasan Langsung baru telah disetujui Admin.</strong> Dokumen KP4
                          sudah disesuaikan — Anda dapat langsung menekan{" "}
                          <strong>Lanjut TTD Atasan Langsung</strong> di bawah ini.
                          {ubahAtasan.catatan_admin ? (
                            <div style={{ marginTop: 4 }}>
                              Catatan Admin: <em>{ubahAtasan.catatan_admin}</em>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* Pemberitahuan jika permohonan sebelumnya ditolak */}
                    {ubahAtasan?.status === "rejected" && !toggleManualOpen ? (
                      <div className="kp4-ubah-atasan-note is-danger">
                        <XCircle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          <strong>Permohonan ubah Atasan Langsung sebelumnya ditolak Admin.</strong>
                          {ubahAtasan.catatan_admin ? (
                            <span> Catatan: {ubahAtasan.catatan_admin}</span>
                          ) : null}{" "}
                          Anda dapat melanjutkan ke atasan semula atau aktifkan kembali toggle di
                          atas untuk mengajukan ulang.
                        </div>
                      </div>
                    ) : null}

                    {/* Form Ajukan Izin (Tahap 1) */}
                    {!atasanChangeInProgress && toggleManualOpen ? (
                      <div className="kp4-ubah-atasan-body">
                        <div className="kp4-ubah-atasan-step-pill">
                          Tahap 1 dari 2 · Ajukan Izin Perubahan ke Admin / Super Admin
                        </div>
                        <p className="kp4-helper">
                          Alur: ajukan izin &rarr; validasi Admin di Dashboard &amp; Pengaturan KP4
                          &rarr; pilih nama atasan baru &rarr; validasi Admin &rarr; langsung kirim
                          berkas KP4 ke atasan baru.
                        </p>
                        <div className="kp4-field">
                          <label className="kp4-label" htmlFor="kp4AlasanUbahAtasan">
                            Alasan Perubahan Atasan Langsung (Opsional)
                          </label>
                          <input
                            id="kp4AlasanUbahAtasan"
                            type="text"
                            maxLength={400}
                            className="kp4-input"
                            placeholder="Contoh: Mutasi bagian / atasan langsung saat ini adalah Kepala Bagian X"
                            value={alasanInput}
                            onChange={(e) => setAlasanInput(e.target.value)}
                            disabled={busyAtasanAction !== null}
                          />
                        </div>
                        <div className="kp4-ubah-atasan-actions">
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleRequestPermission()}
                          >
                            {busyAtasanAction === "request_permission" ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Send size={13} />
                            )}
                            <span>Ajukan Izin Ubah Atasan Langsung</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm"
                            disabled={busyAtasanAction !== null}
                            onClick={() => setToggleManualOpen(false)}
                          >
                            Tutup
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Menunggu Validasi Izin Admin (Tahap 1 Pending) */}
                    {ubahAtasan?.status === "pending_edit_permission" ? (
                      <div className="kp4-ubah-atasan-body is-warning">
                        <div className="kp4-ubah-atasan-step-pill is-warning">
                          <Clock size={13} />
                          <span>Tahap 1 · Menunggu Validasi Izin Admin / Super Admin</span>
                        </div>
                        <p className="kp4-helper">
                          Permohonan izin ubah Atasan Langsung Anda telah dikirim ke Admin / Super
                          Admin pada sub-menu <strong>Dashboard &amp; Pengaturan KP4</strong>.
                          Setelah izin disetujui, daftar nama atasan langsung akan terbuka di sini.
                        </p>
                        {ubahAtasan.alasan ? (
                          <div className="kp4-helper">
                            Alasan Anda: <strong>{ubahAtasan.alasan}</strong>
                          </div>
                        ) : null}
                        <div className="kp4-ubah-atasan-actions">
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleRefreshAtasanStatus()}
                          >
                            <RefreshCw
                              size={13}
                              className={busyAtasanAction === "refresh" ? "animate-spin" : ""}
                            />
                            <span>Cek Status Validasi</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleCancelAtasanChange()}
                          >
                            {busyAtasanAction === "cancel" ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : null}
                            <span>Batalkan Permohonan</span>
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Izin Disetujui -> Pengusul Memilih Nama Atasan Baru */}
                    {ubahAtasan?.status === "edit_permitted" ? (
                      <div className="kp4-ubah-atasan-body is-permitted">
                        <div className="kp4-ubah-atasan-step-pill is-success">
                          <CheckCircle2 size={13} />
                          <span>Izin Disetujui Admin · Pilih Nama Atasan Langsung Baru</span>
                        </div>
                        <p className="kp4-helper">
                          Pilih Atasan Langsung aktif pada Unit Kerja Es. II Anda, lalu kirim untuk
                          divalidasi oleh Admin / Super Admin.
                        </p>
                        {ubahAtasan.catatan_admin ? (
                          <div className="kp4-helper">
                            Catatan Admin: <strong>{ubahAtasan.catatan_admin}</strong>
                          </div>
                        ) : null}

                        <div style={{ position: "relative" }}>
                          <Search
                            size={14}
                            aria-hidden="true"
                            style={{
                              position: "absolute",
                              left: 11,
                              top: "50%",
                              transform: "translateY(-50%)",
                              color: "var(--text-muted)",
                              pointerEvents: "none",
                            }}
                          />
                          <input
                            type="search"
                            className="kp4-input"
                            style={{ paddingLeft: 32 }}
                            placeholder="Cari nama, NIP, atau jabatan atasan di unit kerja Anda..."
                            value={candidateSearch}
                            onChange={(e) => setCandidateSearch(e.target.value)}
                            disabled={loadingCandidates || busyAtasanAction !== null}
                            aria-label="Cari nama Atasan Langsung baru"
                          />
                        </div>

                        {loadingCandidates ? (
                          <div
                            className="kp4-helper"
                            style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 0" }}
                          >
                            <Loader2 size={14} className="animate-spin" />
                            <span>Memuat daftar Atasan Langsung di Unit Kerja Es. II Anda...</span>
                          </div>
                        ) : filteredCandidates.length === 0 ? (
                          <div className="kp4-helper" style={{ padding: "8px 0" }}>
                            {candidates.length === 0
                              ? "Belum ada daftar Atasan Langsung aktif yang ditemukan di Unit Kerja Es. II Anda. Hubungi Admin Kepegawaian."
                              : "Tidak ada atasan yang cocok dengan kata kunci pencarian."}
                          </div>
                        ) : (
                          <>
                            <div
                              className="kp4-candidate-list"
                              role="radiogroup"
                              aria-label="Daftar kandidat Atasan Langsung baru"
                            >
                              {filteredCandidates.map((cand) => {
                                const isSel = selectedCandidateNip === cand.nip;
                                return (
                                  <button
                                    key={cand.nip}
                                    type="button"
                                    role="radio"
                                    aria-checked={isSel}
                                    className={`kp4-candidate-item${isSel ? " is-selected" : ""}`}
                                    onClick={() => setSelectedCandidateNip(cand.nip)}
                                    disabled={busyAtasanAction !== null}
                                  >
                                    <span className="kp4-candidate-check" aria-hidden="true">
                                      {isSel ? <Check size={12} /> : null}
                                    </span>
                                    <span className="kp4-candidate-meta">
                                      <span className="kp4-candidate-name">{cand.nama_lengkap}</span>
                                      <span className="kp4-candidate-sub">
                                        {cand.tutam || cand.jabatan} &bull; NIP: {cand.nip}
                                      </span>
                                      <span className="kp4-candidate-unit">
                                        {cand.unit_kerja || cand.unit_es_ii}
                                      </span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            <div className="kp4-helper">
                              Menampilkan {filteredCandidates.length} dari {candidates.length}{" "}
                              atasan aktif pada Unit Kerja Es. II Anda.
                            </div>
                          </>
                        )}

                        <div className="kp4-ubah-atasan-actions">
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            disabled={!selectedCandidateNip || busyAtasanAction !== null}
                            onClick={() => void handleSubmitCandidate()}
                          >
                            {busyAtasanAction === "select_candidate" ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Send size={13} />
                            )}
                            <span>Ajukan Atasan Langsung Baru</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleCancelAtasanChange()}
                          >
                            Batalkan
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Menunggu Validasi Nama Atasan Baru oleh Admin (Tahap 2 Pending) */}
                    {ubahAtasan?.status === "pending_change_approval" ? (
                      <div className="kp4-ubah-atasan-body is-warning">
                        <div className="kp4-ubah-atasan-step-pill is-warning">
                          <Clock size={13} />
                          <span>Tahap 2 · Menunggu Validasi Atasan Langsung Baru</span>
                        </div>
                        <p className="kp4-helper">
                          Usulan Atasan Langsung baru Anda sedang menunggu validasi Admin / Super
                          Admin di sub-menu <strong>Dashboard &amp; Pengaturan KP4</strong>.
                        </p>
                        <div className="kp4-ubah-atasan-proposed">
                          <div className="kp4-kv-label">Usulan Atasan Langsung Baru</div>
                          <div className="kp4-kv-value">{ubahAtasan.atasan_baru_nama}</div>
                          <div className="kp4-helper" style={{ marginTop: 2 }}>
                            {ubahAtasan.atasan_baru_tutam || ubahAtasan.atasan_baru_jabatan} &bull;
                            NIP: {ubahAtasan.atasan_baru_nip}
                          </div>
                          <div className="kp4-helper">{ubahAtasan.atasan_baru_unit}</div>
                        </div>
                        <div className="kp4-ubah-atasan-actions">
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleRefreshAtasanStatus()}
                          >
                            <RefreshCw
                              size={13}
                              className={busyAtasanAction === "refresh" ? "animate-spin" : ""}
                            />
                            <span>Cek Status Validasi</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm"
                            disabled={busyAtasanAction !== null}
                            onClick={() => void handleCancelAtasanChange()}
                          >
                            {busyAtasanAction === "cancel" ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : null}
                            <span>Batalkan Permohonan</span>
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="kp4-path-foot">
                  {atasanChangeInProgress ? (
                    <p className="kp4-helper" style={{ marginBottom: 8 }}>
                      Tombol kirim berkas ke atasan dikunci sementara hingga perubahan Atasan
                      Langsung selesai divalidasi Admin atau dibatalkan.
                    </p>
                  ) : null}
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
      <Kp4GdocsLinkDialog info={gdocsLinkInfo} onClose={() => setGdocsLinkInfo(null)} />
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
  const hasGeneratedDoc = Boolean(
    pengajuan.dokumen_generated_at ||
      pengajuan.dokumen_docx_path ||
      pengajuan.dokumen_pdf_path ||
      pengajuan.dokumen_gdocs_url ||
      pengajuan.dokumen_gdocs_id ||
      pengajuan.dokumen_sha256
  );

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
            disabled={!hasGeneratedDoc}
            title={
              hasGeneratedDoc
                ? "Buka preview dan unduh dokumen KP4 hasil generate"
                : "Dokumen KP4 belum digenerate"
            }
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
              <span>Refresh Status</span>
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
