"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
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
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import {
  KP4_CHANGE_QUESTION,
  KP4_DRIVE_HELPER_TEXT,
  KP4_FEMALE_QUESTION,
  type DataUtamaEmployee,
  type Kp4AnakItem,
} from "@/lib/kp4/constants";
import {
  formatOptionalMixedIncome,
  formatRupiahDisplay,
  hasPositiveRupiahAmount,
  parseRupiahDigits,
} from "@/lib/kp4/currency";
import {
  extractKp4AtasanChangeRequest,
  isKp4AtasanChangeInProgress,
  resolveEffectiveKp4Signer,
} from "@/lib/kp4/atasan-change";
import { extractKp4CollectedDriveLinks } from "@/lib/kp4/dashboard";
import type { ScannedKp4TemplateInfo } from "@/lib/kp4/document";
import type { Kp4SignerResolution } from "@/lib/kp4/signer";
import { type Kp4SignatureResult } from "./Kp4SignaturePad";
import {
  Kp4Step3PostGenerate,
  Kp4Step4StatusSummary,
  type Kp4SubmissionRow,
} from "./Kp4PostGenerateSteps";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import { formatIdDateTime, getStatusBadgeStyle, kp4FetchJson, kp4Notify } from "./kp4-client";

function formatDisplayDateId(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  if (Number.isNaN(d.getTime())) return s;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(d);
}

function formatBirthDateWithAgePreview(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (!s) return "-";
  const formatted = formatDisplayDateId(s) || "-";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return formatted;
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  const monthDiff = now.getMonth() + 1 - Number(m[2]);
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < Number(m[3]))) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? `${formatted} / ${age} th` : formatted;
}

function getChildStatusCodeLabel(statusAnak?: string): string {
  if (statusAnak === "Anak Tiri") return "AT";
  if (statusAnak === "Anak Angkat") return "AA";
  return "AK";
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
  templatePlaceholders?: ScannedKp4TemplateInfo | null;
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
  const wizardTopRef = useRef<HTMLDivElement | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isRemaking, setIsRemaking] = useState(false);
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
  const [suratCeraiUrl, setSuratCeraiUrl] = useState("");
  const [aktaKelahiranUrl, setAktaKelahiranUrl] = useState("");
  const [aktaKematianUrl, setAktaKematianUrl] = useState("");

  // Drive check feedback per field key
  const [driveChecks, setDriveChecks] = useState<
    Record<string, { checking: boolean; ok?: boolean; message?: string }>
  >({});

  // Step 2 fields (placeholder template yang belum tersedia di data_utama)
  const [nik, setNik] = useState("");
  const [alamat, setAlamat] = useState("");
  const [statusPerkawinan, setStatusPerkawinan] = useState("");
  const [masaKerjaTahun, setMasaKerjaTahun] = useState("");
  const [masaKerjaBulan, setMasaKerjaBulan] = useState("");
  const [gajiPokok, setGajiPokok] = useState("");
  const [tmtGajiPokok, setTmtGajiPokok] = useState("");
  const [dasarGaji, setDasarGaji] = useState("");
  const [pekerjaanSampingan, setPekerjaanSampingan] = useState("");
  const [penghasilanSampingan, setPenghasilanSampingan] = useState("");
  const [gajiPensiun, setGajiPensiun] = useState("");
  const [kotaTtd, setKotaTtd] = useState("Semarang");
  const [catatanPerubahan, setCatatanPerubahan] = useState("");
  const [customPlaceholders, setCustomPlaceholders] = useState<Record<string, string>>({});
  const [punyaPasangan, setPunyaPasangan] = useState(false);
  const [pasanganNama, setPasanganNama] = useState("");
  const [pasanganTmpLhr, setPasanganTmpLhr] = useState("");
  const [pasanganTglLhr, setPasanganTglLhr] = useState("");
  const [pasanganPekerjaan, setPasanganPekerjaan] = useState("");
  const [pasanganPenghasilan, setPasanganPenghasilan] = useState("");
  const [pasanganTglMenikah, setPasanganTglMenikah] = useState("");
  const [pasanganDitanggung, setPasanganDitanggung] = useState(true);
  const [anakList, setAnakList] = useState<Kp4AnakItem[]>([]);

  // Step 3 & 4 state (signature + jalur hardfile / atasan)
  const [signature, setSignature] = useState<Kp4SignatureResult | null>(null);
  const [pengusulSigned, setPengusulSigned] = useState(false);
  const [hardfileUrl, setHardfileUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewCacheKey, setPreviewCacheKey] = useState<string>("");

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
    const refreshedSubs = res.data.submissions || [];
    setActivePengajuan((prev) => {
      if (!prev?.id) return prev;
      const fresh = refreshedSubs.find((s) => s.id === prev.id);
      if (!fresh) return prev;
      return {
        ...prev,
        ...fresh,
        has_pengusul_signature: fresh.has_pengusul_signature ?? prev.has_pengusul_signature,
      };
    });
    if (res.data.employee) {
      setAlamat((prev) => prev || String(res.data.employee?.alamat || ""));
      setStatusPerkawinan((prev) => prev || String(res.data.employee?.status_menikah || ""));
      const rawTmtGol = String(res.data.employee?.tmt_gol || "").trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawTmtGol)) {
        setTmtGajiPokok((prev) => prev || rawTmtGol);
      }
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

  const hydrateFormFromSubmission = (row: Kp4SubmissionRow) => {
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
    setSuratCeraiUrl(row.dokumen_pendukung?.surat_cerai_url || "");
    setAktaKelahiranUrl(row.dokumen_pendukung?.akta_kelahiran_url || "");
    setAktaKematianUrl(row.dokumen_pendukung?.akta_kematian_url || "");

    const ex = row.data_tambahan || {};
    setNik(ex.nik || "");
    setAlamat(ex.alamat || String(boot?.employee?.alamat || ""));
    setStatusPerkawinan(ex.status_perkawinan || String(boot?.employee?.status_menikah || ""));
    setMasaKerjaTahun(ex.masa_kerja_tahun || "");
    setMasaKerjaBulan(ex.masa_kerja_bulan || "");
    setGajiPokok(formatRupiahDisplay(ex.gaji_pokok || ""));
    setTmtGajiPokok(ex.tmt_gaji_pokok || "");
    setDasarGaji(ex.dasar_gaji || "");
    setPekerjaanSampingan(ex.pekerjaan_sampingan || "");
    setPenghasilanSampingan(formatRupiahDisplay(ex.penghasilan_sampingan || ""));
    setGajiPensiun(formatRupiahDisplay(ex.gaji_pensiun || ""));
    setKotaTtd(ex.kota_ttd || "Semarang");
    setCatatanPerubahan(ex.catatan_perubahan || "");
    setCustomPlaceholders(
      ex.custom_placeholders && typeof ex.custom_placeholders === "object"
        ? { ...ex.custom_placeholders }
        : {}
    );
    if (ex.pasangan && ex.pasangan.nama) {
      setPunyaPasangan(true);
      setPasanganNama(ex.pasangan.nama || "");
      setPasanganTmpLhr(ex.pasangan.tmp_lhr || "");
      setPasanganTglLhr(ex.pasangan.tgl_lhr || "");
      setPasanganPekerjaan(ex.pasangan.pekerjaan || "");
      setPasanganPenghasilan(formatOptionalMixedIncome(ex.pasangan.penghasilan || ""));
      setPasanganTglMenikah(ex.pasangan.tgl_menikah || "");
      setPasanganDitanggung(ex.pasangan.ditanggung !== false);
    } else {
      setPunyaPasangan(false);
      setPasanganNama("");
      setPasanganTmpLhr("");
      setPasanganTglLhr("");
      setPasanganPekerjaan("");
      setPasanganPenghasilan("");
      setPasanganTglMenikah("");
      setPasanganDitanggung(true);
    }
    setAnakList(Array.isArray(ex.anak) ? ex.anak.map((item) => ({ ...item })) : []);
  };

  const loadSubmissionIntoForm = (row: Kp4SubmissionRow) => {
    setEditingId(row.id);
    setIsRemaking(false);
    setActivePengajuan(row);
    hydrateFormFromSubmission(row);
    setSignature(null);
    setPengusulSigned(Boolean(row.has_pengusul_signature));
    setHardfileUrl(
      row.dokumen_pendukung?.hardfile_signed_url || row.data_tambahan?.link_hardfile_ttd || ""
    );

    if (row.status === "menunggu_ttd_pengusul" && row.dokumen_generated_at) {
      setStep(3);
      kp4Notify("info", "Melanjutkan tahap pemeriksaan dokumen & tanda tangan pengusul.");
    } else {
      setStep(1);
      kp4Notify("info", "Data pengajuan dimuat ke formulir untuk diperbarui.");
    }
    wizardTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleRemakeSubmission = (row: Kp4SubmissionRow) => {
    setEditingId(row.id);
    setIsRemaking(true);
    setActivePengajuan(row);
    hydrateFormFromSubmission(row);
    setSignature(null);
    setPengusulSigned(false);
    setHardfileUrl("");
    setDriveChecks({});

    const hasStep1Complete =
      Boolean(row.link_kp4_lama && row.link_kp4_lama.trim()) &&
      /^\d{16}$/.test(String(row.data_tambahan?.nik || "").trim()) &&
      Boolean(row.dokumen_pendukung?.ktp_url && row.dokumen_pendukung.ktp_url.trim()) &&
      (!boot?.isFemale ||
        (row.perempuan_tanggung_suami_ortu !== null &&
          (row.perempuan_tanggung_suami_ortu !== true ||
            Boolean(row.link_cortex_pajak && row.link_cortex_pajak.trim()))));

    setStep(hasStep1Complete ? 2 : 1);
    kp4Notify(
      "info",
      "Mode Buat Ulang aktif: data lama dimuat otomatis. Saat disimpan/digenerate, data baru akan menggantikan data lama pada baris yang sama."
    );
    wizardTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const resetFormNew = () => {
    setEditingId(null);
    setIsRemaking(false);
    setActivePengajuan(null);
    setLinkKp4Lama("");
    setPerempuanTanggung("");
    setLinkCortexPajak("");
    setAdaPerubahan("");
    setKtpUrl("");
    setKkUrl("");
    setBukuNikahUrl("");
    setSuratCeraiUrl("");
    setAktaKelahiranUrl("");
    setAktaKematianUrl("");
    setNik("");
    setMasaKerjaTahun("");
    setMasaKerjaBulan("");
    setGajiPokok("");
    setTmtGajiPokok("");
    setDasarGaji("");
    setPekerjaanSampingan("");
    setPenghasilanSampingan("");
    setGajiPensiun("");
    setCatatanPerubahan("");
    setCustomPlaceholders({});
    setPunyaPasangan(false);
    setPasanganNama("");
    setPasanganTmpLhr("");
    setPasanganTglLhr("");
    setPasanganPekerjaan("");
    setPasanganPenghasilan("");
    setPasanganTglMenikah("");
    setPasanganDitanggung(true);
    setAnakList([]);
    setSignature(null);
    setPengusulSigned(false);
    setHardfileUrl("");
    setDriveChecks({});
    setStep(1);
  };

  const buildPayload = (mode: "draft" | "ready_to_sign") => ({
    mode,
    remake: Boolean(editingId && isRemaking),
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
      surat_cerai_url: adaPerubahan === "ya" ? suratCeraiUrl.trim() : "",
      akta_kelahiran_url: adaPerubahan === "ya" ? aktaKelahiranUrl.trim() : "",
      akta_kematian_url: adaPerubahan === "ya" ? aktaKematianUrl.trim() : "",
    },
    data_tambahan: {
      nik: nik.trim(),
      alamat: alamat.trim(),
      status_perkawinan: statusPerkawinan.trim(),
      masa_kerja_tahun: masaKerjaTahun.trim(),
      masa_kerja_bulan: masaKerjaBulan.trim(),
      gaji_pokok: formatRupiahDisplay(gajiPokok),
      tmt_gaji_pokok: tmtGajiPokok.trim(),
      dasar_gaji: dasarGaji.trim(),
      pekerjaan_sampingan: pekerjaanSampingan.trim(),
      penghasilan_sampingan: formatRupiahDisplay(penghasilanSampingan),
      gaji_pensiun: formatRupiahDisplay(gajiPensiun),
      kota_ttd: kotaTtd.trim() || "Semarang",
      catatan_perubahan: catatanPerubahan.trim(),
      custom_placeholders: customPlaceholders,
      pasangan: punyaPasangan && pasanganNama.trim()
        ? {
            nama: pasanganNama.trim(),
            tmp_lhr: pasanganTmpLhr.trim(),
            tgl_lhr: pasanganTglLhr.trim(),
            pekerjaan: pasanganPekerjaan.trim(),
            penghasilan: formatOptionalMixedIncome(pasanganPenghasilan),
            tgl_menikah: pasanganTglMenikah.trim(),
            ditanggung: pasanganDitanggung,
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
    if (!hasPositiveRupiahAmount(gajiPokok)) {
      return "Gaji pokok wajib diisi berupa nominal angka Rupiah yang valid.";
    }
    if (penghasilanSampingan.trim() && !parseRupiahDigits(penghasilanSampingan)) {
      return "Penghasilan sampingan harus berupa angka nominal Rupiah yang valid.";
    }
    if (gajiPensiun.trim() && !parseRupiahDigits(gajiPensiun)) {
      return "Gaji pensiun harus berupa angka nominal Rupiah yang valid.";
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
    setIsRemaking(false);
    setActivePengajuan(res.data.pengajuan);
    kp4Notify("success", res.data.message || "Draft KP4 berhasil disimpan.");
    void loadBootstrap();
  };

  const handleGenerateDocument = async () => {
    const err1 = validateStep1Client();
    if (err1) {
      kp4Notify("error", err1);
      setStep(1);
      return;
    }
    const err2 = validateStep2Client();
    if (err2) {
      kp4Notify("error", err2);
      return;
    }

    setSubmitting(true);
    const saveUrl = editingId ? `/api/kp4/pengajuan/${editingId}` : "/api/kp4/pengajuan";
    const saveMethod = editingId ? "PATCH" : "POST";
    const saveRes = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(saveUrl, {
      method: saveMethod,
      body: JSON.stringify(buildPayload("ready_to_sign")),
    });
    setSubmitting(false);

    if (!saveRes.ok || !saveRes.data.pengajuan) {
      kp4Notify("error", saveRes.data.message || "Gagal memvalidasi atau menggenerate dokumen KP4.");
      return;
    }

    const row = saveRes.data.pengajuan;
    setEditingId(row.id);
    setIsRemaking(false);
    setActivePengajuan(row);
    setSignature(null);
    setPengusulSigned(false);
    setPreviewCacheKey(row.dokumen_generated_at || row.updated_at || String(Date.now()));
    kp4Notify(
      "success",
      saveRes.data.message ||
        "Dokumen KP4 terbaru berhasil digenerate. Periksa/unduh dokumen sebelum menandatangani."
    );
    setStep(3);
    void loadBootstrap();
  };

  const handleSavePengusulSignature = async () => {
    if (!activePengajuan?.id) {
      kp4Notify("error", "Generate dokumen KP4 pada Tahap 2 terlebih dahulu.");
      setStep(2);
      return;
    }
    if (!signature?.dataUrl) {
      kp4Notify("error", "Bubuhkan tanda tangan digital pengusul terlebih dahulu.");
      return;
    }

    setSubmitting(true);
    const signRes = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(
      `/api/kp4/pengajuan/${encodeURIComponent(activePengajuan.id)}/sign`,
      {
        method: "POST",
        body: JSON.stringify({
          action: "sign_only",
          signature_data_url: signature.dataUrl,
          ink_color: signature.inkColor,
          stroke_width: signature.strokeWidth,
        }),
      }
    );
    setSubmitting(false);

    if (!signRes.ok || !signRes.data.pengajuan) {
      kp4Notify("error", signRes.data.message || "Gagal menyimpan tanda tangan pengusul.");
      return;
    }

    const updated = signRes.data.pengajuan;
    setActivePengajuan(updated);
    setPengusulSigned(true);
    setPreviewCacheKey(updated.dokumen_generated_at || updated.updated_at || String(Date.now()));
    kp4Notify(
      "success",
      signRes.data.message ||
        "Tanda tangan pengusul tersimpan. Pilih Lanjut TTD Atasan Langsung atau jalur Hardfile."
    );
    void loadBootstrap();
  };

  const handleForwardToAtasan = async () => {
    if (!activePengajuan?.id) return;
    if (!pengusulSigned) {
      kp4Notify("error", "Simpan tanda tangan pengusul terlebih dahulu.");
      return;
    }
    const activeChangeReq = extractKp4AtasanChangeRequest(
      activePengajuan.atasan_resolution_meta
    );
    if (isKp4AtasanChangeInProgress(activeChangeReq)) {
      kp4Notify(
        "warning",
        "Permohonan ubah Atasan Langsung masih menunggu validasi Admin. Tunggu hingga disetujui atau batalkan permohonan terlebih dahulu."
      );
      return;
    }
    const effectiveSigner = boot?.signerResolution
      ? resolveEffectiveKp4Signer(boot.signerResolution, activePengajuan.atasan_resolution_meta)
      : null;
    if (!effectiveSigner?.ok || !effectiveSigner.signer) {
      kp4Notify(
        "error",
        effectiveSigner?.message ||
          boot?.signerResolution?.message ||
          "Atasan langsung penandatangan belum dapat ditentukan secara otomatis."
      );
      return;
    }

    setSubmitting(true);
    const res = await kp4FetchJson<{ pengajuan?: Kp4SubmissionRow }>(
      `/api/kp4/pengajuan/${encodeURIComponent(activePengajuan.id)}/sign`,
      {
        method: "POST",
        body: JSON.stringify({
          action: "submit_atasan",
        }),
      }
    );
    setSubmitting(false);

    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal meneruskan dokumen ke atasan langsung.");
      return;
    }

    const updated = res.data.pengajuan;
    setActivePengajuan(updated);
    setPreviewCacheKey(updated.dokumen_generated_at || updated.updated_at || String(Date.now()));
    kp4Notify(
      "success",
      res.data.message ||
        `Dokumen KP4 diteruskan ke ${updated.atasan_nama}. Status: Menunggu Tanda Tangan Atasan.`
    );
    setStep(4);
    void loadBootstrap();
    onSubmitted?.();
  };

  const handleSubmitHardfile = async () => {
    if (!activePengajuan?.id) return;
    if (!pengusulSigned) {
      kp4Notify("error", "Simpan tanda tangan pengusul terlebih dahulu.");
      return;
    }
    if (!hardfileUrl.trim()) {
      kp4Notify("error", "Masukkan link Google Drive dokumen KP4 hardfile yang sudah ditandatangani.");
      return;
    }

    setSubmitting(true);
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      driveCheck?: { validFormat: boolean; accessible: boolean; status: string; message: string };
    }>(`/api/kp4/pengajuan/${encodeURIComponent(activePengajuan.id)}/sign`, {
      method: "POST",
      body: JSON.stringify({
        action: "submit_hardfile",
        hardfile_url: hardfileUrl.trim(),
      }),
    });
    setSubmitting(false);

    if (res.data.driveCheck) {
      setDriveChecks((prev) => ({
        ...prev,
        hardfile_url: {
          checking: false,
          ok: res.data.driveCheck?.accessible || res.data.driveCheck?.status === "unverified",
          message: res.data.driveCheck?.message,
        },
      }));
    }

    if (!res.ok || !res.data.pengajuan || res.data.pengajuan.status !== "selesai") {
      kp4Notify(
        "error",
        res.data.message || "Gagal memvalidasi atau menyimpan link dokumen KP4 hardfile."
      );
      return;
    }

    const updated = res.data.pengajuan;
    setActivePengajuan(updated);
    setPreviewCacheKey(updated.updated_at || String(Date.now()));
    kp4Notify(
      "success",
      res.data.message || "Link dokumen KP4 hardfile berhasil disimpan. Proses KP4 selesai."
    );
    setStep(4);
    void loadBootstrap();
    onSubmitted?.();
  };

  const handleRefreshActiveStatus = async () => {
    if (!activePengajuan?.id) return;
    setRefreshingStatus(true);
    const res = await kp4FetchJson<{
      pengajuan?: Kp4SubmissionRow;
      signatures?: Array<{ signer_role: string }>;
    }>(`/api/kp4/pengajuan/${encodeURIComponent(activePengajuan.id)}`);
    setRefreshingStatus(false);

    if (!res.ok || !res.data.pengajuan) {
      kp4Notify("error", res.data.message || "Gagal memuat pembaruan status KP4.");
      return;
    }
    const latest = res.data.pengajuan;
    const hasPengusul = Array.isArray(res.data.signatures)
      ? res.data.signatures.some((s) => s.signer_role === "pengusul")
      : pengusulSigned;
    setActivePengajuan({ ...latest, has_pengusul_signature: hasPengusul });
    setPengusulSigned(hasPengusul);
    setPreviewCacheKey(latest.dokumen_generated_at || latest.updated_at || String(Date.now()));
    kp4Notify("info", `Status terkini: ${getStatusBadgeStyle(latest.status).label}`);
    void loadBootstrap();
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
  const isPnsTemplate = boot.templateCategory === "PNS";
  const templatePlaceholders = boot.templatePlaceholders;
  const templateScanned = Boolean(
    templatePlaceholders && templatePlaceholders.allKeys.length > 0
  );
  const matchedFieldTags = templatePlaceholders?.matchedFieldTags || {};
  const hasTemplateField = (groupKey: string) =>
    !templateScanned ||
    (Array.isArray(matchedFieldTags[groupKey]) && matchedFieldTags[groupKey].length > 0);
  const formatTemplateTags = (groupKey: string, fallback: string[]) => {
    const tags =
      Array.isArray(matchedFieldTags[groupKey]) && matchedFieldTags[groupKey].length > 0
        ? matchedFieldTags[groupKey]
        : fallback;
    return tags.map((t) => `{{${t}}}`).join(" / ");
  };
  const activeLoopTag =
    templatePlaceholders?.loopNames?.[0] ||
    (isPnsTemplate ? "keluarga" : "keluarga_loop");
  const resolvedAtasanTutam =
    signerRes?.signer?.tutam || signerRes?.signer?.jabatan || "-";

  return (
    <div ref={wizardTopRef} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {boot.migrationPending ? (
        <div className="kp4-alert kp4-alert-warning">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Perhatian:</strong> Tabel KP4 di Supabase belum dimigrasi. Hubungi Admin untuk
            menjalankan <code>supabase/migrations/20261204000001_kp4_module.sql</code>.
          </div>
        </div>
      ) : null}

      {isRemaking && editingId ? (
        <div
          className="kp4-alert kp4-alert-warning"
          style={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: 1, minWidth: 240 }}>
            <RotateCcw size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Mode Buat Ulang Aktif (Tahun {tahun}):</strong> Formulir telah diisi otomatis
              menggunakan data sebelumnya. Saat Anda menekan <strong>Generate Dokumen</strong> atau{" "}
              <strong>Simpan Draft</strong>, data baru akan{" "}
              <strong>menggantikan data lama pada baris riwayat yang sama</strong> (tidak membuat
              baris baru).
            </div>
          </div>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            onClick={resetFormNew}
          >
            Batal Buat Ulang
          </button>
        </div>
      ) : null}

      {editingId && !isRemaking && activePengajuan?.catatan_perbaikan ? (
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
          { num: 2 as const, title: "Data Otomatis & Form", sub: "Validasi & Generate Dokumen" },
          { num: 3 as const, title: "Dokumen & TTD Pengusul", sub: "Preview, Unduh & Pilih Jalur" },
          { num: 4 as const, title: "Status & Penyelesaian", sub: "TTD Atasan / Hardfile Selesai" },
        ].map((s) => {
          const isSubmittedOrFinal = Boolean(
            !isRemaking &&
              activePengajuan &&
              ["menunggu_ttd_atasan", "menunggu_review_atasan", "disetujui", "selesai"].includes(
                activePengajuan.status
              )
          );
          const canJump =
            (s.num <= 2 && !isSubmittedOrFinal) ||
            (s.num === 3 && Boolean(activePengajuan) && !isSubmittedOrFinal && !isRemaking) ||
            (s.num === 4 && isSubmittedOrFinal);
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
                        id: "kp4SuratCeraiUrl",
                        fieldKey: "surat_cerai_url",
                        label: "Link Google Drive Surat Cerai",
                        value: suratCeraiUrl,
                        onChange: setSuratCeraiUrl,
                        required: false,
                        tooltip: "Opsional. Isi jika perubahan status perkawinan terkait perceraian.",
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
                <code>status_kepegawaian</code> Anda (<strong>{emp.status_kepegawaian}</strong>) &amp;{" "}
                <code>jenis_peg</code> (
                <strong>
                  {signerRes?.employeeCategory === "DOSEN"
                    ? "Dosen"
                    : signerRes?.employeeCategory === "TENDIK"
                      ? "Tenaga Kependidikan (Tendik)"
                      : emp.jenis_peg || "-"}
                </strong>
                {signerRes?.ok && signerRes.signer
                  ? ` · Atasan: ${signerRes.signer.nama_lengkap} (${resolvedAtasanTutam})`
                  : ""}
                ).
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
              [isPnsTemplate ? "NIP" : "NIP / NPPU / NUPK", emp.nip],
              [
                "Tempat, Tanggal Lahir",
                [emp.tmp_lhr, formatDisplayDateId(emp.tgl_lhr)].filter(Boolean).join(", ") || "-",
              ],
              ["Jenis Kelamin / Agama", `${emp.jns_kel || "-"} / ${emp.agama || "-"}`],
              ["Jenis / Status Pegawai", `${emp.jenis_peg || "-"} · ${emp.status_kepegawaian || "-"}`],
              [
                isPnsTemplate ? "Pangkat / Golongan (PNS)" : "Pangkat / Golongan Setara (PTU)",
                [emp.pangkat, emp.golongan].filter(Boolean).join(" / ") || "-",
              ],
              ["Jabatan", emp.jabatan || "-"],
              ["Unit Kerja II", emp.unit_es_ii || "-"],
              ["Unit Kerja III / IV", [emp.unit_es_iii, emp.unit_es_iv].filter(Boolean).join(" — ") || "-"],
              [
                `Pimpinan Unit Kerja (${formatTemplateTags("pimpinan_unit_kerja", ["pimpinan_unit_kerja"])})`,
                signerRes?.ok && signerRes.signer
                  ? `${resolvedAtasanTutam} — ${signerRes.signer.nama_lengkap}`
                  : "-",
              ],
            ].map(([lbl, val]) => (
              <div key={lbl} className="kp4-kv-box">
                <div className="kp4-kv-label">{lbl}</div>
                <div className="kp4-kv-value">{val}</div>
              </div>
            ))}
          </div>

          {/* Input Kekurangan Placeholder Sesuai Template */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, margin: "0 0 12px" }}>
            <h4 style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>
              Isian Kolom Sesuai Placeholder Template{" "}
              {isPnsTemplate ? "KP4 PNS" : "KP4 Pegawai Tetap Undip Non ASN"} (Kosong = &ldquo;-&rdquo;)
            </h4>
            {templatePlaceholders && templatePlaceholders.allKeys.length > 0 ? (
              <span className="kp4-badge-opt">
                {templatePlaceholders.allKeys.length} placeholder tersinkron dengan template aktif
              </span>
            ) : null}
          </div>

          {templatePlaceholders && templatePlaceholders.bracketWarnings.length > 0 ? (
            <div className="kp4-alert kp4-alert-warning" style={{ marginBottom: 14 }}>
              <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ fontSize: 12.5 }}>
                <strong>Catatan Format Template Google Docs:</strong> Ditemukan penulisan kurung
                siku{" "}
                {templatePlaceholders.bracketWarnings.map((k, idx) => (
                  <React.Fragment key={k}>
                    {idx > 0 ? ", " : ""}
                    <code>{`[${k}]`}</code>
                  </React.Fragment>
                ))}
                . Untuk hasil optimal di Google Docs, pastikan template menggunakan kurung kurawal
                ganda (contoh: <code>{"{{pimpinan_unit_kerja}}"}</code>). Unduhan DOCX tetap
                mengisi tag ini secara otomatis.
              </div>
            </div>
          ) : null}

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
                <span className="kp4-helper">
                  Tersinkron Tahap 1 · Placeholder: <code>{formatTemplateTags("nik", ["nik"])}</code>
                </span>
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
              <span className="kp4-helper">
                Placeholder: <code>{formatTemplateTags("status_perkawinan", ["status_perkawinan"])}</code>
              </span>
            </div>

            {hasTemplateField("mkg_tahun") ||
            hasTemplateField("mkg_bulan") ||
            Boolean(masaKerjaTahun || masaKerjaBulan) ? (
              <div className="kp4-field">
                <div className="kp4-label-row">
                  <label className="kp4-label" htmlFor="kp4MkgTahun">
                    Masa Kerja Golongan (MKG)
                  </label>
                  <span className="kp4-badge-opt">Opsional</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      id="kp4MkgTahun"
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      className="kp4-input"
                      placeholder="0"
                      aria-label="Masa Kerja Golongan (Tahun)"
                      value={masaKerjaTahun}
                      onChange={(e) => setMasaKerjaTahun(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                    />
                    <span style={{ fontSize: 12.5, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      tahun
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      id="kp4MkgBulan"
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      className="kp4-input"
                      placeholder="0"
                      aria-label="Masa Kerja Golongan (Bulan)"
                      value={masaKerjaBulan}
                      onChange={(e) => {
                        const d = e.target.value.replace(/[^0-9]/g, "").slice(0, 2);
                        if (!d || Number(d) <= 11) setMasaKerjaBulan(d);
                      }}
                    />
                    <span style={{ fontSize: 12.5, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                      bulan
                    </span>
                  </div>
                </div>
                <span className="kp4-helper">
                  Berdasarkan SK KGB atau SK KP terakhir · Placeholder:{" "}
                  <code>
                    {Array.from(
                      new Set([
                        ...(matchedFieldTags.mkg_tahun || ["masa_kerja_tahun"]),
                        ...(matchedFieldTags.mkg_bulan || ["masa_kerja_bulan"]),
                      ])
                    )
                      .map((t) => `{{${t}}}`)
                      .join(" & ")}
                  </code>{" "}
                  (kosong = <code>-</code>).
                </span>
              </div>
            ) : null}

            {hasTemplateField("kota_ttd") ? (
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
                  placeholder="Semarang"
                  value={kotaTtd}
                  onChange={(e) => setKotaTtd(e.target.value)}
                />
                <span className="kp4-helper">
                  Placeholder:{" "}
                  <code>{formatTemplateTags("kota_ttd", ["kota", "kota_ttd"])}</code> sebelum tanggal
                  surat.
                </span>
              </div>
            ) : null}

            <div className="kp4-field kp4-field-full">
              <div className="kp4-subpanel">
                <div className="kp4-subpanel-title">
                  <span>Data Gaji Pokok &amp; Penghasilan (Format Rupiah Otomatis)</span>
                  <span className="kp4-badge-req">Gaji Pokok Wajib</span>
                </div>
                <div className="kp4-form-grid">
                  {hasTemplateField("dasar_gaji") || Boolean(dasarGaji) ? (
                    <div className="kp4-field">
                      <div className="kp4-label-row">
                        <label className="kp4-label" htmlFor="kp4DasarGaji">
                          Digaji Menurut (Dasar Peraturan Gaji)
                        </label>
                        <span className="kp4-badge-opt">Opsional</span>
                      </div>
                      <input
                        id="kp4DasarGaji"
                        type="text"
                        autoComplete="off"
                        className="kp4-input"
                        placeholder={
                          isPnsTemplate
                            ? "Contoh: PP Nomor 5 Tahun 2024"
                            : "Contoh: Perek Nomor 1 Tahun 2026"
                        }
                        value={dasarGaji}
                        onChange={(e) => setDasarGaji(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Placeholder:{" "}
                        <code>
                          {formatTemplateTags("dasar_gaji", ["dasar_gaji", "digaji_menurut"])}
                        </code>
                        .
                      </span>
                    </div>
                  ) : null}

                  <div className="kp4-field">
                    <div className="kp4-label-row">
                      <label className="kp4-label" htmlFor="kp4Gaji">
                        Gaji Pokok Terakhir
                      </label>
                      <span className="kp4-badge-req">Wajib</span>
                    </div>
                    <input
                      id="kp4Gaji"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      className="kp4-input kp4-currency-input"
                      placeholder="Contoh: Rp 4.150.000"
                      value={gajiPokok}
                      onChange={(e) => setGajiPokok(formatRupiahDisplay(e.target.value))}
                      required
                    />
                    <span className="kp4-helper">
                      Berdasarkan SK KGB atau SK KP terakhir · Format Rupiah (<code>Rp</code>){" "}
                      otomatis · Placeholder:{" "}
                      <code>{formatTemplateTags("gaji_pokok", ["gaji_pokok"])}</code>.
                    </span>
                  </div>

                  {hasTemplateField("tmt_gaji") || Boolean(tmtGajiPokok) ? (
                    <div className="kp4-field">
                      <div className="kp4-label-row">
                        <label className="kp4-label" htmlFor="kp4TmtGaji">
                          Mulai / TMT Gaji Pokok
                        </label>
                        <span className="kp4-badge-opt">Opsional</span>
                      </div>
                      <input
                        id="kp4TmtGaji"
                        type="date"
                        className="kp4-input"
                        value={tmtGajiPokok}
                        onChange={(e) => setTmtGajiPokok(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Placeholder:{" "}
                        <code>
                          {formatTemplateTags("tmt_gaji", ["tmt_gaji", "mulai_gaji"])}
                        </code>
                        .
                      </span>
                    </div>
                  ) : null}

                  {hasTemplateField("pekerjaan_sampingan") || Boolean(pekerjaanSampingan) ? (
                    <div className="kp4-field">
                      <div className="kp4-label-row">
                        <label className="kp4-label" htmlFor="kp4PekerjaanSampingan">
                          Bekerja Pula Sebagai (Jabatan Sampingan)
                        </label>
                        <span className="kp4-badge-opt">Opsional</span>
                      </div>
                      <input
                        id="kp4PekerjaanSampingan"
                        type="text"
                        autoComplete="off"
                        className="kp4-input"
                        placeholder="Kosongkan jika tidak ada (otomatis '-')"
                        value={pekerjaanSampingan}
                        onChange={(e) => setPekerjaanSampingan(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Placeholder:{" "}
                        <code>
                          {formatTemplateTags("pekerjaan_sampingan", ["pekerjaan_sampingan"])}
                        </code>
                        .
                      </span>
                    </div>
                  ) : null}

                  <div className="kp4-field">
                    <div className="kp4-label-row">
                      <label className="kp4-label" htmlFor="kp4PenghasilanSampingan">
                        Penghasilan Sampingan
                      </label>
                      <span className="kp4-badge-opt">Opsional</span>
                    </div>
                    <input
                      id="kp4PenghasilanSampingan"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      className="kp4-input kp4-currency-input"
                      placeholder="Kosongkan jika tidak ada (otomatis '-')"
                      value={penghasilanSampingan}
                      onChange={(e) => setPenghasilanSampingan(formatRupiahDisplay(e.target.value))}
                    />
                    <span className="kp4-helper">
                      Terformat Rupiah otomatis · Placeholder:{" "}
                      <code>
                        {formatTemplateTags("penghasilan_sampingan", ["penghasilan_sampingan"])}
                      </code>
                      .
                    </span>
                  </div>

                  <div className="kp4-field">
                    <div className="kp4-label-row">
                      <label className="kp4-label" htmlFor="kp4GajiPensiun">
                        Gaji Pensiun / Pensiun Janda
                      </label>
                      <span className="kp4-badge-opt">Opsional</span>
                    </div>
                    <input
                      id="kp4GajiPensiun"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      className="kp4-input kp4-currency-input"
                      placeholder="Kosongkan jika tidak ada (otomatis '-')"
                      value={gajiPensiun}
                      onChange={(e) => setGajiPensiun(formatRupiahDisplay(e.target.value))}
                    />
                    <span className="kp4-helper">
                      Terformat Rupiah otomatis · Placeholder:{" "}
                      <code>{formatTemplateTags("gaji_pensiun", ["gaji_pensiun"])}</code>.
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {boot.templatePlaceholders && boot.templatePlaceholders.extraInputFields.length > 0 ? (
              <div className="kp4-field kp4-field-full">
                <div className="kp4-subpanel">
                  <div className="kp4-subpanel-title">
                    <span>Kolom Tambahan Sesuai Placeholder Template Aktif</span>
                    <span className="kp4-badge-opt">
                      {boot.templatePlaceholders.extraInputFields.length} Kolom · Kosong = &ldquo;-&rdquo;
                    </span>
                  </div>
                  <div className="kp4-form-grid">
                    {boot.templatePlaceholders.extraInputFields.map((field) => (
                      <div key={field.key} className="kp4-field">
                        <div className="kp4-label-row">
                          <label className="kp4-label" htmlFor={`kp4Extra_${field.key}`}>
                            {field.label}
                          </label>
                          <span className="kp4-badge-opt">Opsional</span>
                        </div>
                        <input
                          id={`kp4Extra_${field.key}`}
                          type={field.inputType === "date" ? "date" : "text"}
                          inputMode={field.inputType === "currency" ? "numeric" : undefined}
                          className={`kp4-input${field.inputType === "currency" ? " kp4-currency-input" : ""}`}
                          placeholder={
                            field.inputType === "currency"
                              ? "Contoh: Rp 1.000.000 (kosong = '-')"
                              : "Kosongkan jika tidak perlu (otomatis '-')"
                          }
                          value={customPlaceholders[field.key] || ""}
                          onChange={(e) => {
                            const nextVal =
                              field.inputType === "currency"
                                ? formatRupiahDisplay(e.target.value)
                                : e.target.value;
                            setCustomPlaceholders((prev) => ({
                              ...prev,
                              [field.key]: nextVal,
                            }));
                          }}
                        />
                        <span className="kp4-helper">
                          Placeholder template: <code>{`{{${field.key}}}`}</code>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="kp4-field kp4-field-full">
              <div className="kp4-label-row">
                <label className="kp4-label" htmlFor="kp4Alamat">
                  Alamat Tempat Tinggal Lengkap (Domisili)
                </label>
                <span className={adaPerubahan === "ya" ? "kp4-badge-req" : "kp4-badge-opt"}>
                  {emp.alamat ? "Terisi dari Data Utama" : "Wajib"}
                </span>
              </div>
              <textarea
                id="kp4Alamat"
                rows={2}
                className="kp4-textarea"
                placeholder="Jalan, RT/RW, Kelurahan, Kecamatan, Kota/Kabupaten (sesuai domisili saat ini)"
                value={alamat}
                onChange={(e) => setAlamat(e.target.value)}
              />
              <span className="kp4-helper">
                Isi sesuai alamat domisili saat ini · Placeholder:{" "}
                <code>{formatTemplateTags("alamat", ["alamat"])}</code>.
              </span>
            </div>

            {/* Susunan Keluarga (Sinkron Tabel 12.c Template KP4 PNS & PTU Non ASN) */}
            <div className="kp4-field kp4-field-full">
              <div className="kp4-subpanel">
                <div className="kp4-subpanel-title">
                  <span>Susunan Keluarga (Tabel 12.c — Suami/Istri &amp; Anak)</span>
                  <span className="kp4-badge-opt">
                    Loop: <code>{`{{#${activeLoopTag}}}`}</code>
                  </span>
                </div>

                <label className="kp4-check-toggle" style={{ alignSelf: "flex-start" }}>
                  <input
                    type="checkbox"
                    checked={punyaPasangan}
                    onChange={(e) => setPunyaPasangan(e.target.checked)}
                  />
                  <span>Sertakan Data Suami / Istri pada Tabel Susunan Keluarga KP4</span>
                </label>

                {punyaPasangan ? (
                  <div
                    className="kp4-form-grid"
                    style={{ paddingTop: 10, borderTop: "1px solid var(--kp4-border)" }}
                  >
                    <div className="kp4-field">
                      <label className="kp4-label">Nama Istri / Suami</label>
                      <input
                        type="text"
                        className="kp4-input"
                        placeholder="Nama lengkap pasangan"
                        value={pasanganNama}
                        onChange={(e) => setPasanganNama(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tanggal Kelahiran Pasangan</label>
                      <input
                        type="date"
                        className="kp4-input"
                        value={pasanganTglLhr}
                        onChange={(e) => setPasanganTglLhr(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Umur dihitung otomatis ke <code>{"{{tgl_lahir}}"}</code>.
                      </span>
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tanggal Perkawinan</label>
                      <input
                        type="date"
                        className="kp4-input"
                        value={pasanganTglMenikah}
                        onChange={(e) => setPasanganTglMenikah(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Mengisi kolom <code>{"{{tgl_perkawinan}}"}</code>.
                      </span>
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Pekerjaan / Sekolah Pasangan</label>
                      <input
                        type="text"
                        className="kp4-input"
                        placeholder="Contoh: Ibu Rumah Tangga / Wiraswasta / PNS"
                        value={pasanganPekerjaan}
                        onChange={(e) => setPasanganPekerjaan(e.target.value)}
                      />
                      <span className="kp4-helper">
                        Mengisi kolom <code>{"{{pekerjaan_sekolah}}"}</code>.
                      </span>
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label" htmlFor="kp4PasanganKet">
                        Keterangan (Tanggungan / Bukan T.)
                      </label>
                      <select
                        id="kp4PasanganKet"
                        className="kp4-select"
                        value={pasanganDitanggung ? "tanggungan" : "bukan"}
                        onChange={(e) => setPasanganDitanggung(e.target.value === "tanggungan")}
                      >
                        <option value="tanggungan">Tanggungan</option>
                        <option value="bukan">Bukan Tanggungan</option>
                      </select>
                      <span className="kp4-helper">
                        Mengisi kolom <code>{"{{keterangan}}"}</code>.
                      </span>
                    </div>
                    <div className="kp4-field">
                      <label className="kp4-label">Tempat Lahir Pasangan (Opsional)</label>
                      <input
                        type="text"
                        className="kp4-input"
                        placeholder="Kota/Kabupaten lahir"
                        value={pasanganTmpLhr}
                        onChange={(e) => setPasanganTmpLhr(e.target.value)}
                      />
                    </div>
                    <div className="kp4-field kp4-field-full">
                      <div className="kp4-label-row">
                        <label className="kp4-label" htmlFor="kp4PasanganPenghasilan">
                          Penghasilan Pasangan
                        </label>
                        <span className="kp4-badge-opt">Opsional</span>
                      </div>
                      <input
                        id="kp4PasanganPenghasilan"
                        type="text"
                        autoComplete="off"
                        className="kp4-input kp4-currency-input"
                        placeholder="Ketik angka (otomatis Rp) atau Tidak Berpenghasilan"
                        value={pasanganPenghasilan}
                        onChange={(e) =>
                          setPasanganPenghasilan(formatOptionalMixedIncome(e.target.value))
                        }
                      />
                    </div>
                  </div>
                ) : null}

                {/* Daftar Anak / Tanggungan */}
                <div
                  style={{
                    marginTop: 6,
                    paddingTop: 12,
                    borderTop: "1px solid var(--kp4-border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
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
                            tgl_perkawinan: "",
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
                    <div
                      key={idx}
                      style={{
                        padding: 14,
                        borderRadius: 12,
                        border: "1px solid var(--kp4-border)",
                        background: "var(--kp4-card-bg)",
                      }}
                    >
                      <div className="kp4-form-grid">
                        <div className="kp4-field">
                          <label className="kp4-label">Nama Anak #{idx + 1}</label>
                          <input
                            type="text"
                            className="kp4-input"
                            placeholder="Nama lengkap anak"
                            value={child.nama}
                            onChange={(e) =>
                              setAnakList((prev) =>
                                prev.map((a, i) => (i === idx ? { ...a, nama: e.target.value } : a))
                              )
                            }
                          />
                        </div>
                        <div className="kp4-field">
                          <label className="kp4-label">Status (AK, AT, AA)</label>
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
                            <option value="Anak Kandung">Anak Kandung (AK)</option>
                            <option value="Anak Tiri">Anak Tiri (AT)</option>
                            <option value="Anak Angkat">Anak Angkat (AA)</option>
                          </select>
                        </div>
                        <div className="kp4-field">
                          <label className="kp4-label">Tanggal Kelahiran</label>
                          <input
                            type="date"
                            className="kp4-input"
                            value={child.tgl_lhr}
                            onChange={(e) =>
                              setAnakList((prev) =>
                                prev.map((a, i) =>
                                  i === idx ? { ...a, tgl_lhr: e.target.value } : a
                                )
                              )
                            }
                          />
                        </div>
                        <div className="kp4-field">
                          <label className="kp4-label">Tanggal Perkawinan (Opsional)</label>
                          <input
                            type="date"
                            className="kp4-input"
                            value={child.tgl_perkawinan || ""}
                            onChange={(e) =>
                              setAnakList((prev) =>
                                prev.map((a, i) =>
                                  i === idx ? { ...a, tgl_perkawinan: e.target.value } : a
                                )
                              )
                            }
                          />
                        </div>
                        <div className="kp4-field">
                          <label className="kp4-label">Pekerjaan / Sekolah</label>
                          <input
                            type="text"
                            className="kp4-input"
                            placeholder="Contoh: Pelajar SD / Mahasiswa / Belum Sekolah"
                            value={child.pendidikan_atau_pekerjaan}
                            onChange={(e) =>
                              setAnakList((prev) =>
                                prev.map((a, i) =>
                                  i === idx
                                    ? { ...a, pendidikan_atau_pekerjaan: e.target.value }
                                    : a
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
                          <div style={{ flex: 1 }}>
                            <label className="kp4-label">Ket (Tanggungan / Bukan T.)</label>
                            <select
                              className="kp4-select"
                              value={child.ditanggung ? "tanggungan" : "bukan"}
                              onChange={(e) =>
                                setAnakList((prev) =>
                                  prev.map((a, i) =>
                                    i === idx
                                      ? { ...a, ditanggung: e.target.value === "tanggungan" }
                                      : a
                                  )
                                )
                              }
                            >
                              <option value="tanggungan">Tanggungan</option>
                              <option value="bukan">Bukan Tanggungan</option>
                            </select>
                          </div>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-danger"
                            style={{ minHeight: 42 }}
                            onClick={() => setAnakList((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 size={13} /> Hapus
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Live Pratinjau Tabel 7 Kolom Sesuai Template KP4 */}
                <div
                  style={{
                    marginTop: 6,
                    paddingTop: 12,
                    borderTop: "1px solid var(--kp4-border)",
                  }}
                >
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "var(--text-muted)",
                      marginBottom: 8,
                    }}
                  >
                    Pratinjau Isi Tabel 12.c yang Akan Digenerate ke Template KP4:
                  </div>
                  <div className="kp4-table-wrap">
                    <table className="kp4-table" style={{ fontSize: 12 }}>
                      <thead>
                        <tr>
                          <th>No</th>
                          <th>Nama Istri/Suami/Anak</th>
                          <th>Kelahiran (Umur)</th>
                          <th>Perkawinan</th>
                          <th>Pekerjaan/Sekolah</th>
                          <th>Status (AK, AT, AA)</th>
                          <th>Ket (Tanggungan/Bukan T.)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const previewRows: Array<{
                            no: string;
                            nama: string;
                            tglLahir: string;
                            tglKawin: string;
                            pekerjaan: string;
                            status: string;
                            ket: string;
                          }> = [];
                          const empGender = String(emp.jns_kel || "").trim().toUpperCase();
                          const spouseRel = empGender.startsWith("P")
                            ? "Suami"
                            : empGender.startsWith("L")
                              ? "Istri"
                              : "Suami/Istri";
                          if (punyaPasangan && pasanganNama.trim()) {
                            previewRows.push({
                              no: "1",
                              nama: pasanganNama.trim(),
                              tglLahir: formatBirthDateWithAgePreview(pasanganTglLhr),
                              tglKawin: formatDisplayDateId(pasanganTglMenikah) || "-",
                              pekerjaan: pasanganPekerjaan.trim() || "-",
                              status: spouseRel,
                              ket: pasanganDitanggung ? "Tanggungan" : "Bukan Tanggungan",
                            });
                          }
                          for (const c of anakList) {
                            if (!c.nama.trim()) continue;
                            previewRows.push({
                              no: String(previewRows.length + 1),
                              nama: c.nama.trim(),
                              tglLahir: formatBirthDateWithAgePreview(c.tgl_lhr),
                              tglKawin: formatDisplayDateId(c.tgl_perkawinan) || "-",
                              pekerjaan: c.pendidikan_atau_pekerjaan.trim() || "-",
                              status: getChildStatusCodeLabel(c.status_anak),
                              ket: c.ditanggung ? "Tanggungan" : "Bukan Tanggungan",
                            });
                          }
                          if (previewRows.length === 0) {
                            return (
                              <tr>
                                <td>-</td>
                                <td>-</td>
                                <td>-</td>
                                <td>-</td>
                                <td>-</td>
                                <td>-</td>
                                <td>-</td>
                              </tr>
                            );
                          }
                          return previewRows.map((r) => (
                            <tr key={`${r.no}-${r.nama}`}>
                              <td>{r.no}</td>
                              <td style={{ fontWeight: 600 }}>{r.nama}</td>
                              <td>{r.tglLahir}</td>
                              <td>{r.tglKawin}</td>
                              <td>{r.pekerjaan}</td>
                              <td>{r.status}</td>
                              <td>{r.ket}</td>
                            </tr>
                          ));
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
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
                <span>{isRemaking ? "Simpan Draft (Ganti Data Lama)" : "Simpan Draft"}</span>
              </button>
              <button
                type="button"
                className="kp4-btn kp4-btn-primary"
                disabled={submitting || Boolean(boot.migrationPending)}
                onClick={() => void handleGenerateDocument()}
              >
                {submitting ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <FileCheck2 size={15} />
                )}
                <span>
                  {isRemaking
                    ? "Buat Ulang & Generate Dokumen"
                    : "Generate Dokumen & Lanjut TTD"}
                </span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* STEP 3: Pemeriksaan Dokumen Hasil Generate + TTD Pengusul + Pilihan Jalur */}
      {step === 3 && activePengajuan ? (
        <Kp4Step3PostGenerate
          pengajuan={activePengajuan}
          employeeName={emp.nama_lengkap || emp.nama || emp.nip}
          employeeNip={emp.nip}
          employeeJenisPeg={emp.jenis_peg}
          employeeStatusKepegawaian={emp.status_kepegawaian}
          signerRes={signerRes}
          migrationPending={boot.migrationPending}
          pengusulSigned={pengusulSigned}
          signature={signature}
          onSignatureChange={setSignature}
          submitting={submitting}
          hardfileUrl={hardfileUrl}
          onHardfileUrlChange={setHardfileUrl}
          hardfileCheck={driveChecks.hardfile_url}
          onVerifyHardfile={() => verifyDriveLink("hardfile_url", hardfileUrl)}
          onSavePengusulSignature={handleSavePengusulSignature}
          onForwardToAtasan={handleForwardToAtasan}
          onSubmitHardfile={handleSubmitHardfile}
          onOpenPreview={(docId) => {
            setPreviewCacheKey(
              activePengajuan.dokumen_generated_at ||
                activePengajuan.updated_at ||
                String(Date.now())
            );
            setPreviewDocId(docId);
          }}
          onBackToStep2={() => setStep(2)}
          onPengajuanUpdated={(updated) => {
            setActivePengajuan((prev) =>
              prev
                ? {
                    ...prev,
                    ...updated,
                    has_pengusul_signature:
                      updated.has_pengusul_signature ?? prev.has_pengusul_signature,
                  }
                : updated
            );
            setPreviewCacheKey(
              updated.dokumen_generated_at || updated.updated_at || String(Date.now())
            );
            void loadBootstrap(false);
          }}
        />
      ) : null}

      {/* STEP 4: Status Menunggu TTD Atasan / Selesai Hardfile / Final */}
      {step === 4 && activePengajuan ? (
        <Kp4Step4StatusSummary
          pengajuan={activePengajuan}
          refreshing={refreshingStatus}
          onRefreshStatus={handleRefreshActiveStatus}
          onOpenPreview={(docId) => {
            setPreviewCacheKey(
              activePengajuan.dokumen_generated_at ||
                activePengajuan.updated_at ||
                String(Date.now())
            );
            setPreviewDocId(docId);
          }}
          onResetNew={resetFormNew}
        />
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
            <span>Refresh</span>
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
                        {formatIdDateTime(
                          row.submitted_at || row.dokumen_generated_at || row.updated_at || row.created_at
                        )}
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
                          ) : (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm"
                              onClick={() => {
                                setEditingId(row.id);
                                setIsRemaking(false);
                                setActivePengajuan(row);
                                setPengusulSigned(Boolean(row.has_pengusul_signature));
                                setStep(4);
                              }}
                            >
                              <Clock size={13} />
                              <span>Pantau</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm"
                            onClick={() => handleRemakeSubmission(row)}
                            title="Buat ulang KP4 dengan data yang sama dan menggantikan data lama pada baris ini"
                          >
                            <RotateCcw size={13} />
                            <span>Buat Ulang</span>
                          </button>
                          {row.status !== "draft" ? (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm kp4-btn-primary"
                              disabled={
                                !Boolean(
                                  row.dokumen_generated_at ||
                                    row.dokumen_docx_path ||
                                    row.dokumen_gdocs_url ||
                                    row.dokumen_sha256
                                )
                              }
                              title={
                                row.dokumen_generated_at ||
                                row.dokumen_docx_path ||
                                row.dokumen_gdocs_url ||
                                row.dokumen_sha256
                                  ? "Buka preview dokumen KP4 hasil generate"
                                  : "Dokumen KP4 belum digenerate"
                              }
                              onClick={() => {
                                setPreviewCacheKey(
                                  row.dokumen_generated_at || row.updated_at || String(Date.now())
                                );
                                setPreviewDocId(row.id);
                              }}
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

      <Kp4DocumentPreviewModal
        pengajuanId={previewDocId}
        cacheKey={previewCacheKey}
        onClose={() => setPreviewDocId(null)}
      />
    </div>
  );
}
