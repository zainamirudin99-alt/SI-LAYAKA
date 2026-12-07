"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FolderOpen,
  Hash,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  UserCheck,
} from "lucide-react";
import {
  KP4_CHANGE_QUESTION,
  KP4_DRIVE_HELPER_TEXT,
  KP4_FEMALE_QUESTION,
  type DataUtamaEmployee,
  type Kp4AnakItem,
  type Kp4ExtraFormData,
  type Kp4SupportingLinks,
} from "@/lib/kp4/constants";
import { extractKp4CollectedDriveLinks } from "@/lib/kp4/dashboard";
import type { Kp4SignerResolution } from "@/lib/kp4/signer";
import { Kp4SignaturePad, type Kp4SignatureResult } from "./Kp4SignaturePad";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import { formatIdDateTime, getStatusBadgeStyle, kp4FetchJson, kp4Notify } from "./kp4-client";

interface Kp4SubmissionRow {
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
  submitted_at: string | null;
  approved_at: string | null;
  created_at: string;
}

interface BootstrapResponse {
  migrationPending?: boolean;
  employee?: DataUtamaEmployee;
  gender?: "L" | "P" | "UNKNOWN";
  isFemale?: boolean;
  templateCategory?: "PNS" | "PTU" | null;
  templateCategoryLabel?: string | null;
  activeTemplate?: {
    id: string | null;
    kategori: "PNS" | "PTU";
    nama: string;
    tipe: string;
  } | null;
  signerResolution?: Kp4SignerResolution;
  submissions?: Kp4SubmissionRow[];
}

export function Kp4BuatWizard({
  onSubmitted,
}: {
  onSubmitted?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [boot, setBoot] = useState<BootstrapResponse | null>(null);

  // Wizard state (1..4)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activePengajuan, setActivePengajuan] = useState<Kp4SubmissionRow | null>(null);

  // Step 1 fields
  const [tahun, setTahun] = useState<number>(new Date().getFullYear());
  const [linkKp4Lama, setLinkKp4Lama] = useState("");
  const [perempuanTanggung, setPerempuanTanggung] = useState<"" | "ya" | "tidak">("");
  const [linkCortexPajak, setLinkCortexPajak] = useState("");
  const [adaPerubahan, setAdaPerubahan] = useState<"" | "ya" | "tidak">("");
  const [ktpUrl, setKtpUrl] = useState("");
  const [kkUrl, setKkUrl] = useState("");
  const [bukuNikahUrl, setBukuNikahUrl] = useState("");
  const [aktaKelahiranUrl, setAktaKelahiranUrl] = useState("");
  const [aktaKematianUrl, setAktaKematianUrl] = useState("");

  // Drive check feedback per field key
  const [driveChecks, setDriveChecks] = useState<
    Record<string, { checking: boolean; ok?: boolean; message?: string }>
  >({});

  // Step 2 fields (only missing fields not in data_utama)
  const [nik, setNik] = useState("");
  const [alamat, setAlamat] = useState("");
  const [statusPerkawinan, setStatusPerkawinan] = useState("");
  const [gajiPokok, setGajiPokok] = useState("");
  const [kotaTtd, setKotaTtd] = useState("Semarang");
  const [catatanPerubahan, setCatatanPerubahan] = useState("");
  const [punyaPasangan, setPunyaPasangan] = useState(false);
  const [pasanganNama, setPasanganNama] = useState("");
  const [pasanganTmpLhr, setPasanganTmpLhr] = useState("");
  const [pasanganTglLhr, setPasanganTglLhr] = useState("");
  const [pasanganPekerjaan, setPasanganPekerjaan] = useState("");
  const [pasanganPenghasilan, setPasanganPenghasilan] = useState("");
  const [pasanganTglMenikah, setPasanganTglMenikah] = useState("");
  const [anakList, setAnakList] = useState<Kp4AnakItem[]>([]);

  // Step 3 signature
  const [signature, setSignature] = useState<Kp4SignatureResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const loadBootstrap = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    const res = await kp4FetchJson<BootstrapResponse>("/api/kp4/bootstrap");
    setLoading(false);
    if (!res.ok) {
      setError(res.data.message || "Gagal memuat data awal formulir KP4.");
      return;
    }
    setError(null);
    setBoot(res.data);
    if (res.data.employee) {
      setAlamat((prev) => prev || String(res.data.employee?.alamat || ""));
      setStatusPerkawinan((prev) => prev || String(res.data.employee?.status_menikah || ""));
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBootstrap(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadBootstrap]);

  const verifyDriveLink = async (fieldKey: string, url: string) => {
    if (!url.trim()) {
      kp4Notify("warning", "Masukkan link Google Drive terlebih dahulu.");
      return;
    }
    setDriveChecks((prev) => ({ ...prev, [fieldKey]: { checking: true } }));
    const res = await kp4FetchJson<{
      result?: { validFormat: boolean; accessible: boolean; message: string };
    }>("/api/kp4/verify-drive", {
      method: "POST",
      body: JSON.stringify({ url: url.trim() }),
    });
    const r = res.data.result;
    setDriveChecks((prev) => ({
      ...prev,
      [fieldKey]: {
        checking: false,
        ok: Boolean(r?.validFormat && r?.accessible),
        message: r?.message || res.data.message || "Gagal memeriksa tautan.",
      },
    }));
  };

  const loadSubmissionIntoForm = (row: Kp4SubmissionRow) => {
    setEditingId(row.id);
    setActivePengajuan(row);
    setTahun(row.tahun || new Date().getFullYear());
    setLinkKp4Lama(row.link_kp4_lama || "");
    setPerempuanTanggung(
      row.perempuan_tanggung_suami_ortu === true
        ? "ya"
        : row.perempuan_tanggung_suami_ortu === false
          ? "tidak"
          : ""
    );
    setLinkCortexPajak(row.link_cortex_pajak || "");
    setAdaPerubahan(row.ada_perubahan_data ? "ya" : "tidak");
    setKtpUrl(row.dokumen_pendukung?.ktp_url || "");
    setKkUrl(row.dokumen_pendukung?.kk_url || "");
    setBukuNikahUrl(row.dokumen_pendukung?.buku_nikah_url || "");
    setAktaKelahiranUrl(row.dokumen_pendukung?.akta_kelahiran_url || "");
    setAktaKematianUrl(row.dokumen_pendukung?.akta_kematian_url || "");

    const ex = row.data_tambahan || {};
    setNik(ex.nik || "");
    setAlamat(ex.alamat || String(boot?.employee?.alamat || ""));
    setStatusPerkawinan(ex.status_perkawinan || String(boot?.employee?.status_menikah || ""));
    setGajiPokok(ex.gaji_pokok || "");
    setKotaTtd(ex.kota_ttd || "Semarang");
    setCatatanPerubahan(ex.catatan_perubahan || "");
    if (ex.pasangan && ex.pasangan.nama) {
      setPunyaPasangan(true);
      setPasanganNama(ex.pasangan.nama || "");
      setPasanganTmpLhr(ex.pasangan.tmp_lhr || "");
      setPasanganTglLhr(ex.pasangan.tgl_lhr || "");
      setPasanganPekerjaan(ex.pasangan.pekerjaan || "");
      setPasanganPenghasilan(ex.pasangan.penghasilan || "");
      setPasanganTglMenikah(ex.pasangan.tgl_menikah || "");
    } else {
      setPunyaPasangan(false);
    }
    setAnakList(Array.isArray(ex.anak) ? ex.anak : []);
    setSignature(null);
    setStep(1);
    kp4Notify("info", "Data pengajuan dimuat ke formulir untuk diperbarui.");
  };

  const resetFormNew = () => {
    setEditingId(null);
    setActivePengajuan(null);
    setLinkKp4Lama("");
    setPerempuanTanggung("");
    setLinkCortexPajak("");
    setAdaPerubahan("");
    setKtpUrl("");
    setKkUrl("");
    setBukuNikahUrl("");
    setAktaKelahiranUrl("");
    setAktaKematianUrl("");
    setNik("");
    setCatatanPerubahan("");
    setSignature(null);
    setDriveChecks({});
    setStep(1);
  };

  const buildPayload = (mode: "draft" | "ready_to_sign") => ({
    mode,
    tahun,
    link_kp4_lama: linkKp4Lama.trim(),
    perempuan_tanggung_suami_ortu:
      boot?.isFemale
        ? perempuanTanggung === "ya"
          ? true
          : perempuanTanggung === "tidak"
            ? false
            : null
        : null,
    link_cortex_pajak: boot?.isFemale && perempuanTanggung === "ya" ? linkCortexPajak.trim() : null,
    ada_perubahan_data: adaPerubahan === "ya",
    dokumen_pendukung: {
      ktp_url: ktpUrl.trim(),
      kk_url: adaPerubahan === "ya" ? kkUrl.trim() : "",
      buku_nikah_url: adaPerubahan === "ya" ? bukuNikahUrl.trim() : "",
      akta_kelahiran_url: adaPerubahan === "ya" ? aktaKelahiranUrl.trim() : "",
      akta_kematian_url: adaPerubahan === "ya" ? aktaKematianUrl.trim() : "",
    },
    data_tambahan: {
      nik: nik.trim(),
      alamat: alamat.trim(),
      status_perkawinan: statusPerkawinan.trim(),
      gaji_pokok: gajiPokok.trim(),
      kota_ttd: kotaTtd.trim() || "Semarang",
      catatan_perubahan: catatanPerubahan.trim(),
      pasangan: punyaPasangan && pasanganNama.trim()
        ? {
            nama: pasanganNama.trim(),
            tmp_lhr: pasanganTmpLhr.trim(),
            tgl_lhr: pasanganTglLhr.trim(),
            pekerjaan: pasanganPekerjaan.trim(),
            penghasilan: pasanganPenghasilan.trim(),
            tgl_menikah: pasanganTglMenikah.trim(),
          }
        : null,
      anak: anakList.filter((a) => a.nama.trim()),
    },
  });

  const validateStep1Client = (): string | null => {
    if (!linkKp4Lama.trim()) return "Link Google Drive KP4 Lama wajib diisi.";
    if (boot?.isFemale) {
      if (!perempuanTanggung) {
        return "Pilih jawaban Ya atau Tidak pada pertanyaan khusus pengguna perempuan.";
      }
      if (perempuanTanggung === "ya" && !linkCortexPajak.trim()) {
        return "Link Google Drive Profil Cortex / surat keterangan pajak wajib diisi.";
      }
    }
    if (!adaPerubahan) {
      return "Pilih apakah terdapat perubahan data KP4 dibandingkan dokumen sebelumnya.";
    }
    if (!/^\d{16}$/.test(nik.trim())) {
      return "NIK wajib diisi 16 digit angka.";
    }
    if (!ktpUrl.trim()) return "Link Google Drive dokumen KTP wajib diisi.";
    return null;
  };

  const validateStep2Client = (): string | null => {
    if (!boot?.templateCategory) {
      return "Status kepegawaian belum terklasifikasi PNS / Pegawai Tetap Undip.";
    }
    if (!/^\d{16}$/.test(nik.trim())) {
      return "NIK wajib diisi 16 digit angka (lengkapi pada Tahap 1 atau kolom NIK).";
    }
    if (adaPerubahan === "ya") {
      if (!alamat.trim()) return "Alamat lengkap wajib diisi.";
      if (!statusPerkawinan.trim()) return "Status perkawinan wajib diisi.";
    }
    return null;
  };

  const handleSaveDraft = async () => {
    if (!linkKp4Lama.trim()) {
      kp4Notify("error", "Minimal isi Link Google Drive KP4 Lama untuk menyimpan draft.");
      return;
    }
    setSubmitting(true);
    const url = editingId ? `/api/kp4/pengajuan/${editingId}` : "/api/kp4/pengajuan";
    const method = editingId ? "PATCH" : "POST";
    const res = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(url, {
      method,
      body: JSON.stringify(buildPayload("draft")),
    });
    setSubmitting(false);

    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal menyimpan draft KP4.");
      return;
    }

    setEditingId(res.data.pengajuan.id);
    setActivePengajuan(res.data.pengajuan);
    kp4Notify("success", res.data.message || "Draft KP4 berhasil disimpan.");
    void loadBootstrap();
  };

  const handleSignAndSubmit = async () => {
    const err1 = validateStep1Client();
    if (err1) {
      kp4Notify("error", err1);
      setStep(1);
      return;
    }
    const err2 = validateStep2Client();
    if (err2) {
      kp4Notify("error", err2);
      setStep(2);
      return;
    }
    if (!boot?.signerResolution?.ok || !boot.signerResolution.signer) {
      kp4Notify(
        "error",
        boot?.signerResolution?.message ||
          "Penandatangan atasan belum dapat ditentukan secara pasti. Pengajuan diblokir."
      );
      return;
    }
    if (!signature?.dataUrl) {
      kp4Notify("error", "Bubuhkan tanda tangan digital Anda terlebih dahulu sebelum mengirim.");
      return;
    }

    setSubmitting(true);
    // 1. Simpan / perbarui pengajuan sebagai ready_to_sign
    const saveUrl = editingId ? `/api/kp4/pengajuan/${editingId}` : "/api/kp4/pengajuan";
    const saveMethod = editingId ? "PATCH" : "POST";
    const saveRes = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(saveUrl, {
      method: saveMethod,
      body: JSON.stringify(buildPayload("ready_to_sign")),
    });

    if (!saveRes.ok || !saveRes.data.pengajuan) {
      setSubmitting(false);
      kp4Notify("error", saveRes.data.message || "Validasi pengajuan KP4 gagal.");
      return;
    }

    const pengajuanId = saveRes.data.pengajuan.id;
    setEditingId(pengajuanId);

    // 2. Simpan tanda tangan pengusul & teruskan ke atasan (status -> menunggu_review_atasan)
    const signRes = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(
      `/api/kp4/pengajuan/${encodeURIComponent(pengajuanId)}/sign`,
      {
        method: "POST",
        body: JSON.stringify({
          signature_data_url: signature.dataUrl,
          ink_color: signature.inkColor,
          stroke_width: signature.strokeWidth,
        }),
      }
    );
    setSubmitting(false);

    if (!signRes.ok || !signRes.data.pengajuan) {
      kp4Notify("error", signRes.data.message || "Gagal membubuhkan tanda tangan pengusul.");
      return;
    }

    setActivePengajuan(signRes.data.pengajuan);
    kp4Notify(
      "success",
      signRes.data.message || "Pengajuan KP4 berhasil ditandatangani dan dikirim ke atasan."
    );
    setStep(4);
    void loadBootstrap();
    onSubmitted?.();
  };

  const renderDriveField = (params: {
    id: string;
    fieldKey: string;
    label: string;
    value: string;
    onChange: (v: string) => void;
    required: boolean;
    tooltip: string;
  }) => {
    const chk = driveChecks[params.fieldKey];
    return (
      <div className="kp4-field">
        <div className="kp4-label-row">
          <label className="kp4-label" htmlFor={params.id}>
            <span>{params.label}</span>
            <span className="kp4-tooltip-btn" title={params.tooltip} aria-label={params.tooltip}>
              ?
            </span>
          </label>
          <span className={params.required ? "kp4-badge-req" : "kp4-badge-opt"}>
            {params.required ? "Wajib" : "Opsional"}
          </span>
        </div>
        <div className="kp4-input-row">
          <div className="kp4-url-input-wrap">
            <span className="kp4-url-icon" aria-hidden="true">
              <Link2 size={15} />
            </span>
            <input
              id={params.id}
              type="url"
              autoComplete="off"
              spellCheck={false}
              className="kp4-input"
              placeholder="https://drive.google.com/file/d/.../view"
              value={params.value}
              onChange={(e) => params.onChange(e.target.value)}
              required={params.required}
            />
          </div>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm kp4-btn-verify"
            disabled={chk?.checking || !params.value.trim()}
            onClick={() => void verifyDriveLink(params.fieldKey, params.value)}
            title="Periksa format dan keterbukaan akses file Google Drive"
          >
            {chk?.checking ? <Loader2 size={14} className="animate-spin" /> : <ExternalLink size={13} />}
            <span>Cek</span>
          </button>
        </div>
        <p className="kp4-helper kp4-drive-helper">{KP4_DRIVE_HELPER_TEXT}</p>
        {chk && !chk.checking && chk.message ? (
          <div className={`kp4-verify-pill ${chk.ok ? "is-ok" : "is-warn"}`}>
            <span>{chk.ok ? "✓" : "⚠"}</span>
            <span>{chk.message}</span>
          </div>
        ) : null}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="kp4-card" style={{ textAlign: "center", padding: 36 }}>
        <Loader2 size={24} className="animate-spin" style={{ margin: "0 auto 8px" }} />
        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
          Mengambil data kepegawaian dari Data Utama &amp; menentukan atasan penandatangan...
        </div>
      </div>
    );
  }

  if (error || !boot?.employee) {
    return (
      <div className="kp4-alert kp4-alert-danger">
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Tidak Dapat Membuka Formulir KP4:</strong>{" "}
          {error || "Profil kepegawaian tidak ditemukan pada Data Utama."}
        </div>
      </div>
    );
  }

  const emp = boot.employee;
  const signerRes = boot.signerResolution;
  const submissions = boot.submissions || [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {boot.migrationPending ? (
        <div className="kp4-alert kp4-alert-warning">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Perhatian:</strong> Tabel KP4 di Supabase belum dimigrasi. Hubungi Admin untuk
            menjalankan <code>supabase/migrations/20261204000001_kp4_module.sql</code>.
          </div>
        </div>
      ) : null}

      {editingId && activePengajuan?.catatan_perbaikan ? (
        <div className="kp4-alert kp4-alert-danger">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Catatan Perbaikan dari Atasan:</strong> {activePengajuan.catatan_perbaikan}
          </div>
        </div>
      ) : null}

      {/* Stepper Indicator */}
      <div className="kp4-stepper" role="tablist" aria-label="Tahapan Pengisian KP4">
        {[
          { num: 1 as const, title: "Dokumen & Prasyarat", sub: "Link GDrive & Status Perubahan" },
          { num: 2 as const, title: "Data Otomatis & Form", sub: "Data Utama + Kekurangan" },
          { num: 3 as const, title: "Atasan & TTD Digital", sub: "Verifikasi & Tandatangani" },
          { num: 4 as const, title: "Hasil & Download", sub: "Preview, PDF, DOCX, GDocs" },
        ].map((s) => {
          const canJump = s.num <= step || (s.num === 4 && Boolean(activePengajuan));
          return (
            <button
              key={s.num}
              type="button"
              role="tab"
              aria-selected={step === s.num}
              className={`kp4-step-pill${
                step === s.num ? " is-active" : step > s.num ? " is-done" : ""
              }${!canJump ? " is-locked" : ""}`}
              onClick={() => {
                if (canJump) setStep(s.num);
              }}
            >
              <span className="kp4-step-num">
                {step > s.num ? <CheckCircle2 size={15} /> : s.num}
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="kp4-step-label">{s.title}</div>
                <div className="kp4-step-sub">{s.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* STEP 1 */}
      {step === 1 ? (
        <section className="kp4-card">
          <div className="kp4-card-head kp4-card-head-divider">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <span className="kp4-section-icon" aria-hidden="true">
                <FolderOpen size={17} />
              </span>
              <div>
                <h3 className="kp4-card-title">Tahap 1: Tautan Dokumen &amp; Prasyarat KP4</h3>
                <p className="kp4-card-desc">
                  Lengkapi link dokumen Google Drive KP4 lama dan jawab pertanyaan perubahan data.
                </p>
              </div>
            </div>
            <div className="kp4-year-pill">
              <label htmlFor="kp4TahunSelect">Tahun KP4</label>
              <select
                id="kp4TahunSelect"
                className="kp4-select"
                value={tahun}
                onChange={(e) => setTahun(Number(e.target.value))}
              >
                {[new Date().getFullYear() + 1, new Date().getFullYear(), new Date().getFullYear() - 1].map(
                  (y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>

          <div className="kp4-section-stack">
            {/* 3.1 Dokumen KP4 Lama */}
            <div className="kp4-subpanel">
              {renderDriveField({
                id: "kp4LinkLama",
                fieldKey: "kp4_lama",
                label: "Link Google Drive KP4 Lama",
                value: linkKp4Lama,
                onChange: setLinkKp4Lama,
                required: true,
                tooltip: "Masukkan link langsung ke file PDF/DOCX KP4 tahun sebelumnya di Google Drive.",
              })}
            </div>

            {/* 3.2 Pertanyaan Khusus Pengguna Perempuan (otomatis dari data_utama.jns_kel) */}
            {boot.isFemale ? (
              <div className="kp4-subpanel">
                <div className="kp4-label-row">
                  <span className="kp4-label">{KP4_FEMALE_QUESTION}</span>
                  <span className="kp4-badge-req">Wajib (Data Utama: Perempuan)</span>
                </div>
                <div className="kp4-choice-row" role="radiogroup" aria-label={KP4_FEMALE_QUESTION}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={perempuanTanggung === "ya"}
                    className={`kp4-choice-card${perempuanTanggung === "ya" ? " is-selected" : ""}`}
                    onClick={() => setPerempuanTanggung("ya")}
                  >
                    <span className="kp4-radio-dot" aria-hidden="true" />
                    <div className="kp4-choice-body">
                      <span className="kp4-choice-title">Ya</span>
                      <span className="kp4-helper">
                        Wajib melampirkan link Profil Cortex atau surat keterangan dari kantor pajak.
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={perempuanTanggung === "tidak"}
                    className={`kp4-choice-card${perempuanTanggung === "tidak" ? " is-selected" : ""}`}
                    onClick={() => {
                      setPerempuanTanggung("tidak");
                      setLinkCortexPajak("");
                    }}
                  >
                    <span className="kp4-radio-dot" aria-hidden="true" />
                    <div className="kp4-choice-body">
                      <span className="kp4-choice-title">Tidak</span>
                      <span className="kp4-helper">
                        Tidak memerlukan dokumen tambahan Profil Cortex / kantor pajak.
                      </span>
                    </div>
                  </button>
                </div>

                {perempuanTanggung === "ya" ? (
                  <div style={{ paddingTop: 4, borderTop: "1px solid var(--kp4-border)" }}>
                    {renderDriveField({
                      id: "kp4LinkCortex",
                      fieldKey: "cortex_pajak",
                      label: "Link Google Drive Profil Cortex / Surat Keterangan dari Kantor Pajak",
                      value: linkCortexPajak,
                      onChange: setLinkCortexPajak,
                      required: true,
                      tooltip:
                        "Unggah Profil Cortex atau surat keterangan dari kantor pajak ke Google Drive dan tempel tautan langsung ke file.",
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* 3.3 Pertanyaan Perubahan Data KP4 */}
            <div className="kp4-subpanel">
              <div className="kp4-label-row">
                <span className="kp4-label">{KP4_CHANGE_QUESTION}</span>
                <span className="kp4-badge-req">Wajib</span>
              </div>
              <div className="kp4-choice-row" role="radiogroup" aria-label={KP4_CHANGE_QUESTION}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={adaPerubahan === "ya"}
                  className={`kp4-choice-card${adaPerubahan === "ya" ? " is-selected" : ""}`}
                  onClick={() => setAdaPerubahan("ya")}
                >
                  <span className="kp4-radio-dot" aria-hidden="true" />
                  <div className="kp4-choice-body">
                    <span className="kp4-choice-title">Ada Perubahan</span>
                    <span className="kp4-helper">
                      Perubahan status menikah, anak/tanggungan, atau data lain. Sistem menyediakan
                      pembuatan dokumen KP4 otomatis.
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={adaPerubahan === "tidak"}
                  className={`kp4-choice-card${adaPerubahan === "tidak" ? " is-selected" : ""}`}
                  onClick={() => setAdaPerubahan("tidak")}
                >
                  <span className="kp4-radio-dot" aria-hidden="true" />
                  <div className="kp4-choice-body">
                    <span className="kp4-choice-title">Tidak Ada Perubahan</span>
                    <span className="kp4-helper">
                      Data keluarga sama dengan KP4 sebelumnya. Cukup isi angka NIK dan lampirkan link KTP.
                    </span>
                  </div>
                </button>
              </div>
            </div>

            {adaPerubahan ? (
              <div className="kp4-subpanel">
                <div className="kp4-subpanel-title">
                  <span>Data Identitas &amp; Lampiran KTP Wajib (NIK &amp; KTP)</span>
                  <span className="kp4-badge-req">Wajib Diisi</span>
                </div>
                <div className="kp4-form-grid">
                  <div className="kp4-field">
                    <div className="kp4-label-row">
                      <label className="kp4-label" htmlFor="kp4NikTextStep1">
                        <span>Nomor Induk Kependudukan (NIK)</span>
                        <span
                          className="kp4-tooltip-btn"
                          title="Ketik 16 digit angka NIK sesuai e-KTP (bukan link Google Drive)."
                          aria-label="Ketik 16 digit angka NIK sesuai e-KTP (bukan link Google Drive)."
                        >
                          ?
                        </span>
                      </label>
                      <span className="kp4-badge-req">Wajib (16 digit)</span>
                    </div>
                    <div className="kp4-url-input-wrap">
                      <span className="kp4-url-icon" aria-hidden="true">
                        <Hash size={15} />
                      </span>
                      <input
                        id="kp4NikTextStep1"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{16}"
                        maxLength={16}
                        autoComplete="off"
                        className="kp4-input kp4-nik-input"
                        placeholder="Masukkan 16 digit angka NIK (contoh: 3374xxxxxxxxxxxx)"
                        value={nik}
                        onChange={(e) => setNik(e.target.value.replace(/[^0-9]/g, "").slice(0, 16))}
                        required
                      />
                    </div>
                    <div className="kp4-nik-helper-row">
                      <span className="kp4-helper">
                        Isikan 16 digit angka sesuai e-KTP Anda (bukan tautan Google Drive).
                      </span>
                      <span
                        className={`kp4-nik-counter${nik.length === 16 ? " is-complete" : ""}`}
                      >
                        {nik.length}/16 digit
                      </span>
                    </div>
                  </div>

                  {renderDriveField({
                    id: "kp4KtpUrl",
                    fieldKey: "ktp_url",
                    label: "Link Google Drive KTP",
                    value: ktpUrl,
                    onChange: setKtpUrl,
                    required: true,
                    tooltip: "Link file scan/foto KTP yang jelas di Google Drive.",
                  })}
                </div>

                {adaPerubahan === "ya" ? (
                  <>
                    <div
                      className="kp4-subpanel-title"
                      style={{
                        marginTop: 6,
                        paddingTop: 14,
                        borderTop: "1px solid var(--kp4-border)",
                      }}
                    >
                      <span>Lampiran Pendukung Perubahan Data</span>
                      <span className="kp4-badge-opt">Isi Sesuai Perubahan</span>
                    </div>
                    <div className="kp4-form-grid">
                      {renderDriveField({
                        id: "kp4KkUrl",
                        fieldKey: "kk_url",
                        label: "Link Google Drive Kartu Keluarga Terbaru",
                        value: kkUrl,
                        onChange: setKkUrl,
                        required: false,
                        tooltip: "Isi jika perubahan melibatkan pembaruan Kartu Keluarga.",
                      })}
                      {renderDriveField({
                        id: "kp4BukuNikahUrl",
                        fieldKey: "buku_nikah_url",
                        label: "Link Google Drive Buku Nikah",
                        value: bukuNikahUrl,
                        onChange: setBukuNikahUrl,
                        required: false,
                        tooltip: "Isi jika perubahan terkait pernikahan / pasangan.",
                      })}
                      {renderDriveField({
                        id: "kp4AktaLahirUrl",
                        fieldKey: "akta_kelahiran_url",
                        label: "Link Google Drive Akta Kelahiran",
                        value: aktaKelahiranUrl,
                        onChange: setAktaKelahiranUrl,
                        required: false,
                        tooltip: "Isi jika terdapat penambahan tanggungan anak.",
                      })}
                      {renderDriveField({
                        id: "kp4AktaKematianUrl",
                        fieldKey: "akta_kematian_url",
                        label: "Link Google Drive Akta Kematian",
                        value: aktaKematianUrl,
                        onChange: setAktaKematianUrl,
                        required: false,
                        tooltip: "Isi jika terdapat pengurangan tanggungan karena meninggal dunia.",
                      })}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="kp4-form-actions">
            <button
              type="button"
              className="kp4-btn"
              disabled={submitting}
              onClick={() => void handleSaveDraft()}
            >
              <Save size={15} />
              <span>Simpan Draft</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-primary"
              onClick={() => {
                const errMsg = validateStep1Client();
                if (errMsg) {
                  kp4Notify("error", errMsg);
                  return;
                }
                setStep(2);
              }}
            >
              <span>Lanjut ke Data Otomatis</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ) : null}

      {/* STEP 2 */}
      {step === 2 ? (
        <section className="kp4-card">
          <div className="kp4-card-head kp4-card-head-divider">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <span className="kp4-section-icon" aria-hidden="true">
                <FileCheck2 size={17} />
              </span>
              <div>
                <h3 className="kp4-card-title">
                  Tahap 2: Data Otomatis (Data Utama) &amp; Kelengkapan Template KP4
                </h3>
                <p className="kp4-card-desc">
                  Data identitas &amp; kepegawaian di bawah diambil otomatis dari tabel{" "}
                  <code>data_utama</code> dan tidak perlu diketik ulang. Pengisian formulir KP4 tidak
                  mengubah master Data Utama.
                </p>
              </div>
            </div>
          </div>

          {/* Info Template Terpilih Otomatis */}
          {boot.templateCategory && boot.activeTemplate ? (
            <div className="kp4-alert kp4-alert-info" style={{ marginBottom: 16 }}>
              <FileCheck2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Template KP4 Terpilih Otomatis:</strong> {boot.activeTemplate.nama} &bull;{" "}
                Kategori: <strong>{boot.templateCategoryLabel}</strong> (Format:{" "}
                <code>{boot.activeTemplate.tipe.toUpperCase()}</code>) — disesuaikan ketat dengan{" "}
                <code>status_kepegawaian</code> Anda (<strong>{emp.status_kepegawaian}</strong>).
              </div>
            </div>
          ) : (
            <div className="kp4-alert kp4-alert-danger" style={{ marginBottom: 16 }}>
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                Status kepegawaian <strong>{emp.status_kepegawaian || "-"}</strong> belum
                terklasifikasi sebagai PNS atau Pegawai Tetap Undip. Hubungi Admin Kepegawaian.
              </div>
            </div>
          )}

          {/* Read-only Auto-populated Data Utama Cards */}
          <div className="kp4-profile-grid" style={{ marginBottom: 20 }}>
            {[
              ["Nama Lengkap", emp.nama_lengkap || emp.nama || "-"],
              ["NIP / NPPU / NUPK", emp.nip],
              ["Tempat, Tanggal Lahir", [emp.tmp_lhr, emp.tgl_lhr].filter(Boolean).join(", ") || "-"],
              ["Jenis Kelamin / Agama", `${emp.jns_kel || "-"} / ${emp.agama || "-"}`],
              ["Jenis / Status Pegawai", `${emp.jenis_peg || "-"} · ${emp.status_kepegawaian || "-"}`],
              ["Pangkat / Golongan", [emp.pangkat, emp.golongan].filter(Boolean).join(" / ") || "-"],
              ["Jabatan", emp.jabatan || "-"],
              ["Unit Kerja II", emp.unit_es_ii || "-"],
              ["Unit Kerja III / IV", [emp.unit_es_iii, emp.unit_es_iv].filter(Boolean).join(" — ") || "-"],
            ].map(([lbl, val]) => (
              <div key={lbl} className="kp4-kv-box">
                <div className="kp4-kv-label">{lbl}</div>
                <div className="kp4-kv-value">{val}</div>
              </div>
            ))}
          </div>

          {/* Input Kekurangan Placeholder Saja */}
          <h4 style={{ margin: "0 0 12px", fontSize: 14.5, fontWeight: 700 }}>
            Data Tambahan yang Belum Tersedia di Data Utama
          </h4>

          <div className="kp4-form-grid">
            <div className="kp4-field">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4NikText">
                  Nomor Induk Kependudukan (NIK)
                </label>
                <span className={/^\d{16}$/.test(nik) ? "kp4-badge-opt" : "kp4-badge-req"}>
                  {/^\d{16}$/.test(nik) ? "Terisi 16 digit (Tahap 1)" : "Wajib (16 digit)"}
                </span>
              </div>
              <input
                id="kp4NikText"
                type="text"
                inputMode="numeric"
                maxLength={16}
                className="kp4-input kp4-nik-input"
                placeholder="3374xxxxxxxxxxxx"
                value={nik}
                onChange={(e) => setNik(e.target.value.replace(/[^0-9]/g, "").slice(0, 16))}
              />
              <div className="kp4-nik-helper-row">
                <span className="kp4-helper">Tersinkron otomatis dengan input NIK Tahap 1.</span>
                <span className={`kp4-nik-counter${nik.length === 16 ? " is-complete" : ""}`}>
                  {nik.length}/16 digit
                </span>
              </div>
            </div>

            <div className="kp4-field">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4StatusKawin">
                  Status Perkawinan
                </label>
                <span className={adaPerubahan === "ya" ? "kp4-badge-req" : "kp4-badge-opt"}>
                  {emp.status_menikah ? "Terisi dari Data Utama" : "Wajib"}
                </span>
              </div>
              <select
                id="kp4StatusKawin"
                className="kp4-select"
                value={statusPerkawinan}
                onChange={(e) => setStatusPerkawinan(e.target.value)}
              >
                <option value="">-- Pilih Status Perkawinan --</option>
                <option value="Kawin">Kawin</option>
                <option value="Belum Kawin">Belum Kawin</option>
                <option value="Cerai Hidup">Cerai Hidup</option>
                <option value="Cerai Mati">Cerai Mati</option>
              </select>
            </div>

            <div className="kp4-field">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4Gaji">
                  Gaji Pokok Terakhir
                </label>
                <span className="kp4-badge-opt">Opsional</span>
              </div>
              <input
                id="kp4Gaji"
                type="text"
                className="kp4-input"
                placeholder="Contoh: Rp 4.150.000"
                value={gajiPokok}
                onChange={(e) => setGajiPokok(e.target.value)}
              />
            </div>

            <div className="kp4-field">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4Kota">
                  Kota Penandatanganan
                </label>
                <span className="kp4-badge-opt">Default Semarang</span>
              </div>
              <input
                id="kp4Kota"
                type="text"
                className="kp4-input"
                value={kotaTtd}
                onChange={(e) => setKotaTtd(e.target.value)}
              />
            </div>

            <div className="kp4-field kp4-field-full">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4Alamat">
                  Alamat Tempat Tinggal Lengkap
                </label>
                <span className={adaPerubahan === "ya" ? "kp4-badge-req" : "kp4-badge-opt"}>
                  {emp.alamat ? "Terisi dari Data Utama" : "Wajib"}
                </span>
              </div>
              <textarea
                id="kp4Alamat"
                rows={2}
                className="kp4-textarea"
                placeholder="Jalan, RT/RW, Kelurahan, Kecamatan, Kota/Kabupaten"
                value={alamat}
                onChange={(e) => setAlamat(e.target.value)}
              />
            </div>

            {/* Data Pasangan */}
            <div className="kp4-field kp4-field-full">
              <label className="kp4-check-toggle" style={{ alignSelf: "flex-start" }}>
                <input
                  type="checkbox"
                  checked={punyaPasangan}
                  onChange={(e) => setPunyaPasangan(e.target.checked)}
                />
                <span>Sertakan Data Suami / Istri pada Dokumen KP4</span>
              </label>

              {punyaPasangan ? (
                <div className="kp4-subpanel" style={{ marginTop: 4 }}>
                  <div className="kp4-form-grid">
                    <div className="kp4-field">
                      <label className="kp4-label">Nama Lengkap Suami / Istri</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={pasanganNama}
                        onChange={(e) => setPasanganNama(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tanggal Menikah</label>
                      <input
                        type="date"
                        className="kp4-input"
                        value={pasanganTglMenikah}
                        onChange={(e) => setPasanganTglMenikah(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tempat Lahir Pasangan</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={pasanganTmpLhr}
                        onChange={(e) => setPasanganTmpLhr(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tanggal Lahir Pasangan</label>
                      <input
                        type="date"
                        className="kp4-input"
                        value={pasanganTglLhr}
                        onChange={(e) => setPasanganTglLhr(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Pekerjaan Pasangan</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={pasanganPekerjaan}
                        onChange={(e) => setPasanganPekerjaan(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Penghasilan Pasangan (Opsional)</label>
                      <input
                        type="text"
                        className="kp4-input"
                        placeholder="Contoh: Tidak Berpenghasilan / Rp ..."
                        value={pasanganPenghasilan}
                        onChange={(e) => setPasanganPenghasilan(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Daftar Anak / Tanggungan */}
            <div className="kp4-field kp4-field-full">
              <div className="kp4-label-row">
                <span className="kp4-label">Daftar Anak / Tanggungan ({anakList.length})</span>
                <button
                  type="button"
                  className="kp4-btn kp4-btn-sm"
                  onClick={() =>
                    setAnakList((prev) => [
                      ...prev,
                      {
                        nama: "",
                        tmp_lhr: "",
                        tgl_lhr: "",
                        status_anak: "Anak Kandung",
                        pendidikan_atau_pekerjaan: "",
                        ditanggung: true,
                      },
                    ])
                  }
                >
                  <Plus size={14} />
                  <span>Tambah Anak</span>
                </button>
              </div>

              {anakList.map((child, idx) => (
                <div key={idx} className="kp4-subpanel">
                  <div className="kp4-form-grid">
                    <div className="kp4-field">
                      <label className="kp4-label">Nama Anak #{idx + 1}</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={child.nama}
                        onChange={(e) =>
                          setAnakList((prev) =>
                            prev.map((a, i) => (i === idx ? { ...a, nama: e.target.value } : a))
                          )
                        }
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Status Anak</label>
                      <select
                        className="kp4-select"
                        value={child.status_anak}
                        onChange={(e) =>
                          setAnakList((prev) =>
                            prev.map((a, i) =>
                              i === idx
                                ? {
                                    ...a,
                                    status_anak: e.target.value as Kp4AnakItem["status_anak"],
                                  }
                                : a
                            )
                          )
                        }
                      >
                        <option value="Anak Kandung">Anak Kandung</option>
                        <option value="Anak Tiri">Anak Tiri</option>
                        <option value="Anak Angkat">Anak Angkat</option>
                      </select>
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tempat Lahir</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={child.tmp_lhr}
                        onChange={(e) =>
                          setAnakList((prev) =>
                            prev.map((a, i) => (i === idx ? { ...a, tmp_lhr: e.target.value } : a))
                          )
                        }
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tanggal Lahir</label>
                      <input
                        type="date"
                        className="kp4-input"
                        value={child.tgl_lhr}
                        onChange={(e) =>
                          setAnakList((prev) =>
                            prev.map((a, i) => (i === idx ? { ...a, tgl_lhr: e.target.value } : a))
                          )
                        }
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Sekolah / Kuliah / Pekerjaan</label>
                      <input
                        type="text"
                        className="kp4-input"
                        value={child.pendidikan_atau_pekerjaan}
                        onChange={(e) =>
                          setAnakList((prev) =>
                            prev.map((a, i) =>
                              i === idx ? { ...a, pendidikan_atau_pekerjaan: e.target.value } : a
                            )
                          )
                        }
                      />
                    </div>
                    <div
                      className="kp4-field"
                      style={{
                        flexDirection: "row",
                        alignItems: "flex-end",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <label className="kp4-check-toggle">
                        <input
                          type="checkbox"
                          checked={child.ditanggung}
                          onChange={(e) =>
                            setAnakList((prev) =>
                              prev.map((a, i) =>
                                i === idx ? { ...a, ditanggung: e.target.checked } : a
                              )
                            )
                          }
                        />
                        <span>Masuk Tanggungan</span>
                      </label>
                      <button
                        type="button"
                        className="kp4-btn kp4-btn-sm kp4-btn-danger"
                        onClick={() => setAnakList((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={13} /> Hapus
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {adaPerubahan === "ya" ? (
              <div className="kp4-field kp4-field-full">
                <label className="kp4-label" htmlFor="kp4CatatanPerubahan">
                  Ringkasan Perubahan Data (Opsional)
                </label>
                <input
                  id="kp4CatatanPerubahan"
                  type="text"
                  className="kp4-input"
                  placeholder="Contoh: Penambahan anak kedua lahir tahun 2026"
                  value={catatanPerubahan}
                  onChange={(e) => setCatatanPerubahan(e.target.value)}
                />
              </div>
            ) : null}
          </div>

          <div className="kp4-form-actions">
            <button type="button" className="kp4-btn" onClick={() => setStep(1)}>
              <ArrowLeft size={15} />
              <span>Kembali</span>
            </button>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <button
                type="button"
                className="kp4-btn"
                disabled={submitting}
                onClick={() => void handleSaveDraft()}
              >
                <Save size={15} />
                <span>Simpan Draft</span>
              </button>
              <button
                type="button"
                className="kp4-btn kp4-btn-primary"
                onClick={() => {
                  const errMsg = validateStep2Client();
                  if (errMsg) {
                    kp4Notify("error", errMsg);
                    return;
                  }
                  setStep(3);
                }}
              >
                <span>Lanjut ke Penandatangan &amp; TTD</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* STEP 3 */}
      {step === 3 ? (
        <section className="kp4-card">
          <div className="kp4-card-head kp4-card-head-divider">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
              <span className="kp4-section-icon" aria-hidden="true">
                <UserCheck size={17} />
              </span>
              <div>
                <h3 className="kp4-card-title">
                  Tahap 3: Verifikasi Atasan Penandatangan &amp; Tanda Tangan Digital
                </h3>
                <p className="kp4-card-desc">
                  Periksa calon pejabat penandatangan yang ditentukan otomatis berdasarkan jenis
                  pegawai, jabatan, dan kesesuaian unit kerja Anda.
                </p>
              </div>
            </div>
          </div>

          {/* Kartu Informasi Calon Penandatangan */}
          {signerRes?.ok && signerRes.signer ? (
            <div
              className="kp4-alert kp4-alert-success"
              style={{ flexDirection: "column", gap: 10, marginBottom: 18 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <UserCheck size={18} />
                <strong>Calon Atasan Penandatangan KP4 ({signerRes.targetRoleLabel})</strong>
              </div>
              <div className="kp4-profile-grid" style={{ width: "100%" }}>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Nama Lengkap</div>
                  <div className="kp4-kv-value">{signerRes.signer.nama_lengkap}</div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">NIP</div>
                  <div className="kp4-kv-value">{signerRes.signer.nip}</div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Jabatan</div>
                  <div className="kp4-kv-value">{signerRes.signer.jabatan}</div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Unit Kerja</div>
                  <div className="kp4-kv-value">{signerRes.signer.unit_kerja}</div>
                </div>
              </div>
            </div>
          ) : (
            <div className="kp4-alert kp4-alert-danger" style={{ marginBottom: 18 }}>
              <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Pengajuan Diblokir — Atasan Penandatangan Belum Dapat Ditentukan:</strong>
                <div style={{ marginTop: 4 }}>{signerRes?.message}</div>
              </div>
            </div>
          )}

          {/* Area Tanda Tangan Digital Pengusul */}
          <Kp4SignaturePad
            signerLabel="Pengusul"
            signerName={emp.nama_lengkap || emp.nama || emp.nip}
            signerNip={emp.nip}
            onChange={setSignature}
            disabled={submitting || !signerRes?.ok}
          />

          <div className="kp4-form-actions">
            <button type="button" className="kp4-btn" onClick={() => setStep(2)}>
              <ArrowLeft size={15} />
              <span>Kembali</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-success"
              disabled={submitting || !signerRes?.ok || !signature?.dataUrl || Boolean(boot.migrationPending)}
              onClick={() => void handleSignAndSubmit()}
            >
              {submitting ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              <span>Simpan TTD &amp; Kirim ke Atasan</span>
            </button>
          </div>
        </section>
      ) : null}

      {/* STEP 4 */}
      {step === 4 && activePengajuan ? (
        <section className="kp4-card">
          <div className="kp4-alert kp4-alert-success" style={{ marginBottom: 16 }}>
            <CheckCircle2 size={20} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Pengajuan KP4 Berhasil Dikirim!</strong> Dokumen telah ditandatangani oleh
              pengusul dan diteruskan ke <strong>{activePengajuan.atasan_nama}</strong> (
              {activePengajuan.atasan_jabatan}). Status saat ini:{" "}
              <strong>{getStatusBadgeStyle(activePengajuan.status).label}</strong>.
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              className="kp4-btn kp4-btn-primary"
              onClick={() => setPreviewDocId(activePengajuan.id)}
            >
              <Eye size={15} />
              <span>Preview &amp; Unduh Dokumen (PDF / DOCX / Google Docs)</span>
            </button>
            <button type="button" className="kp4-btn" onClick={resetFormNew}>
              <Plus size={15} />
              <span>Buat Pengajuan KP4 Baru</span>
            </button>
          </div>
        </section>
      ) : null}

      {/* Riwayat Pengajuan KP4 Milik Sendiri */}
      <section className="kp4-card">
        <div className="kp4-card-head">
          <div>
            <h3 className="kp4-card-title">Riwayat Pengajuan KP4 Saya</h3>
            <p className="kp4-card-desc">
              Pantau status review atasan, catatan perbaikan, serta preview dan unduh dokumen KP4
              milik Anda sendiri.
            </p>
          </div>
          <button type="button" className="kp4-btn kp4-btn-sm" onClick={() => void loadBootstrap()}>
            <RefreshCw size={14} />
            <span>Segarkan</span>
          </button>
        </div>

        <div className="kp4-table-wrap">
          <table className="kp4-table">
            <thead>
              <tr>
                <th>Tahun</th>
                <th>Kategori / Perubahan</th>
                <th>Berkas GDrive</th>
                <th>Atasan Penandatangan</th>
                <th>Tanggal Pengajuan</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {submissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="kp4-empty-cell">
                    Belum ada pengajuan KP4. Lengkapi formulir di atas untuk membuat KP4 pertama Anda.
                  </td>
                </tr>
              ) : (
                submissions.map((row) => {
                  const st = getStatusBadgeStyle(row.status);
                  const canEdit = ["draft", "menunggu_ttd_pengusul", "dikembalikan_perbaikan"].includes(
                    row.status
                  );
                  const collected = extractKp4CollectedDriveLinks(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.tahun}</strong>
                      </td>
                      <td>
                        <div>
                          <strong>
                            {row.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN"}
                          </strong>
                        </div>
                        <div style={{ marginTop: 4 }}>
                          <span
                            className={`kp4-change-pill ${
                              row.ada_perubahan_data ? "is-changed" : "is-unchanged"
                            }`}
                          >
                            {row.ada_perubahan_data ? "Ada Perubahan" : "Tidak Ada Perubahan"}
                          </span>
                        </div>
                        {row.data_tambahan?.nik ? (
                          <div className="kp4-nik-meta">NIK: {row.data_tambahan.nik}</div>
                        ) : null}
                      </td>
                      <td>
                        <div className="kp4-doc-chips">
                          {row.link_kp4_lama ? (
                            <a
                              href={row.link_kp4_lama}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="kp4-doc-chip kp4-doc-chip-primary"
                            >
                              <ExternalLink size={11} />
                              <span>KP4 Lama</span>
                            </a>
                          ) : null}
                          {collected.map((doc) => (
                            <a
                              key={doc.key}
                              href={doc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="kp4-doc-chip"
                              title={`Buka ${doc.label} di Google Drive`}
                            >
                              <ExternalLink size={11} />
                              <span>{doc.shortLabel}</span>
                            </a>
                          ))}
                        </div>
                      </td>
                      <td>
                        <strong>{row.atasan_nama || "-"}</strong>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {row.atasan_jabatan || "-"}
                        </div>
                      </td>
                      <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                        {formatIdDateTime(row.submitted_at || row.created_at)}
                      </td>
                      <td>
                        <span className={st.className}>
                          {st.shortLabel}
                        </span>
                        {row.catatan_perbaikan ? (
                          <div style={{ fontSize: 11.5, color: "var(--danger)", marginTop: 4 }}>
                            Catatan: {row.catatan_perbaikan}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {canEdit ? (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm"
                              onClick={() => loadSubmissionIntoForm(row)}
                            >
                              <Edit3 size={13} />
                              <span>{row.status === "dikembalikan_perbaikan" ? "Perbaiki" : "Lanjutkan"}</span>
                            </button>
                          ) : null}
                          {row.status !== "draft" ? (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm kp4-btn-primary"
                              onClick={() => setPreviewDocId(row.id)}
                            >
                              <Eye size={13} />
                              <span>Dokumen</span>
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Kp4DocumentPreviewModal pengajuanId={previewDocId} onClose={() => setPreviewDocId(null)} />
    </div>
  );
}
