export const KP4_STATUSES = [
  "draft",
  "menunggu_ttd_pengusul",
  "menunggu_review_atasan",
  "dikembalikan_perbaikan",
  "menunggu_ttd_atasan",
  "disetujui",
  "selesai",
] as const;

export type Kp4Status = (typeof KP4_STATUSES)[number];
export type Kp4TemplateCategory = "PNS" | "PTU";
export type Kp4TemplateType = "builtin" | "docx" | "gdocs";
export type Kp4Gender = "L" | "P" | "UNKNOWN";
export type Kp4InkColor = "#111827" | "#1d4ed8" | "#dc2626";

export const KP4_DRIVE_HELPER_TEXT =
  "Pastikan link Google Drive memiliki akses terbuka sesuai ketentuan akses dokumen dan langsung mengarah ke file.";

export const KP4_FEMALE_QUESTION =
  "Apakah Anda sudah menikah dan menanggung suami yang tidak bekerja atau menanggung orang tua?";

export const KP4_CHANGE_QUESTION =
  "Apakah terdapat perubahan data KP4 dibandingkan dengan dokumen sebelumnya?";

export const KP4_ALLOWED_INK_COLORS: readonly { value: Kp4InkColor; label: string }[] = [
  { value: "#111827", label: "Hitam" },
  { value: "#1d4ed8", label: "Biru" },
  { value: "#dc2626", label: "Merah" },
];

export const KP4_STATUS_META: Record<
  Kp4Status,
  {
    label: string;
    shortLabel: string;
    color: string;
    bgLight: string;
    bgDark: string;
    completionGroup: "belum_diproses" | "dalam_proses" | "sudah_selesai";
  }
> = {
  draft: {
    label: "Draft",
    shortLabel: "Draft",
    color: "#64748b",
    bgLight: "rgba(100, 116, 139, 0.14)",
    bgDark: "rgba(148, 163, 184, 0.2)",
    completionGroup: "belum_diproses",
  },
  menunggu_ttd_pengusul: {
    label: "Menunggu Tanda Tangan Pengusul",
    shortLabel: "Menunggu TTD Pengusul",
    color: "#0284c7",
    bgLight: "rgba(2, 132, 199, 0.14)",
    bgDark: "rgba(56, 189, 248, 0.2)",
    completionGroup: "belum_diproses",
  },
  menunggu_review_atasan: {
    label: "Menunggu Review Atasan",
    shortLabel: "Menunggu Review",
    color: "#d97706",
    bgLight: "rgba(217, 119, 6, 0.14)",
    bgDark: "rgba(251, 191, 36, 0.2)",
    completionGroup: "dalam_proses",
  },
  dikembalikan_perbaikan: {
    label: "Dikembalikan untuk Perbaikan",
    shortLabel: "Perlu Perbaikan",
    color: "#dc2626",
    bgLight: "rgba(220, 38, 38, 0.14)",
    bgDark: "rgba(248, 113, 113, 0.22)",
    completionGroup: "dalam_proses",
  },
  menunggu_ttd_atasan: {
    label: "Menunggu Tanda Tangan Atasan",
    shortLabel: "Menunggu TTD Atasan",
    color: "#7c3aed",
    bgLight: "rgba(124, 58, 237, 0.14)",
    bgDark: "rgba(167, 139, 250, 0.22)",
    completionGroup: "dalam_proses",
  },
  disetujui: {
    label: "Disetujui",
    shortLabel: "Disetujui",
    color: "#059669",
    bgLight: "rgba(5, 150, 105, 0.14)",
    bgDark: "rgba(52, 211, 153, 0.22)",
    completionGroup: "sudah_selesai",
  },
  selesai: {
    label: "Selesai",
    shortLabel: "Selesai",
    color: "#15803d",
    bgLight: "rgba(21, 128, 61, 0.16)",
    bgDark: "rgba(34, 197, 94, 0.24)",
    completionGroup: "sudah_selesai",
  },
};

/**
 * Definisi "Unit kerja sudah melakukan proses KP4" pada Dashboard KP4:
 * minimal memiliki 1 pengajuan yang benar-benar telah dikirim/disetujui/selesai
 * (bukan sekadar membuka formulir atau draft yang belum ditandatangani).
 */
export const KP4_UNIT_SUBMITTED_STATUSES: ReadonlySet<Kp4Status> = new Set([
  "menunggu_review_atasan",
  "menunggu_ttd_atasan",
  "disetujui",
  "selesai",
]);

export const KP4_FINAL_DOC_STATUSES: ReadonlySet<Kp4Status> = new Set([
  "disetujui",
  "selesai",
]);

export const KP4_ALLOWED_TRANSITIONS: Record<Kp4Status, readonly Kp4Status[]> = {
  draft: ["draft", "menunggu_ttd_pengusul", "menunggu_review_atasan", "menunggu_ttd_atasan"],
  menunggu_ttd_pengusul: [
    "draft",
    "menunggu_ttd_pengusul",
    "menunggu_review_atasan",
    "menunggu_ttd_atasan",
    "selesai",
  ],
  menunggu_review_atasan: ["dikembalikan_perbaikan", "menunggu_ttd_atasan", "disetujui"],
  dikembalikan_perbaikan: [
    "draft",
    "menunggu_ttd_pengusul",
    "menunggu_review_atasan",
    "menunggu_ttd_atasan",
    "selesai",
  ],
  menunggu_ttd_atasan: ["dikembalikan_perbaikan", "disetujui"],
  disetujui: ["selesai"],
  selesai: [],
};

export function isKp4Status(value: unknown): value is Kp4Status {
  return typeof value === "string" && (KP4_STATUSES as readonly string[]).includes(value);
}

export function isValidKp4Transition(from: Kp4Status | null, to: Kp4Status): boolean {
  if (!from) {
    return to === "draft" || to === "menunggu_ttd_pengusul";
  }
  return KP4_ALLOWED_TRANSITIONS[from].includes(to);
}

export function classifyGenderFromDataUtama(rawJnsKel: unknown): Kp4Gender {
  const s = String(rawJnsKel || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!s) return "UNKNOWN";
  if (
    s === "p" ||
    s === "f" ||
    s.includes("perempuan") ||
    s.includes("wanita") ||
    s === "female"
  ) {
    return "P";
  }
  if (
    s === "l" ||
    s === "m" ||
    s.includes("laki") ||
    s.includes("pria") ||
    s === "male"
  ) {
    return "L";
  }
  return "UNKNOWN";
}

/**
 * Klasifikasi kategori template KP4 berdasarkan data_utama.status_kepegawaian.
 * Ketat: PNS tidak pernah tertukar dengan Pegawai Tetap Undip dan sebaliknya.
 */
export function classifyKp4TemplateCategory(
  rawStatusKepegawaian: unknown
): Kp4TemplateCategory | null {
  const s = String(rawStatusKepegawaian || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!s) return null;

  const isNonAsnOrPtu =
    s.includes("NON ASN") ||
    s.includes("NON-ASN") ||
    s.includes("NONASN") ||
    s.includes("NON ANS") ||
    s.includes("NON-ANS") ||
    s.includes("TETAP UNDIP") ||
    s.includes("CALON PEGAWAI TETAP") ||
    s.includes("PEGAWAI TETAP NON") ||
    s.includes("PTU") ||
    s.includes("PEGAWAI UNDIP") ||
    s.includes("CPTU");

  if (isNonAsnOrPtu) {
    return "PTU";
  }

  if (/\b(C?PNS)\b/.test(s) || s.includes("PEGAWAI NEGERI SIPIL")) {
    return "PNS";
  }

  return null;
}

export function getTemplateCategoryLabel(kategori: Kp4TemplateCategory): string {
  return kategori === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN";
}

export function matchMenuTemplateCategory(
  subMenu: unknown,
  kategori: Kp4TemplateCategory
): boolean {
  const s = String(subMenu || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!s) return false;
  const isPtu =
    s.includes("NON ASN") ||
    s.includes("NON-ASN") ||
    s.includes("TETAP UNDIP") ||
    s.includes("PTU");
  if (kategori === "PTU") return isPtu;
  return !isPtu && (s === "PNS" || /\bPNS\b/.test(s));
}

/**
 * Format wajib nama file dokumen KP4:
 * KP4-NAMA-NIP-TAHUN.docx / KP4-NAMA-NIP-TAHUN.pdf
 */
export function sanitizeFilenameSegment(input: string, fallback: string, maxLen = 64): string {
  const cleaned = String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._\s-]+/g, " ")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function buildKp4FilenameBase(
  nama: string,
  nip: string,
  tahun: number | string
): string {
  const safeNama = sanitizeFilenameSegment(nama, "PEGAWAI", 60).toUpperCase();
  const safeNip = sanitizeFilenameSegment(nip, "NIP", 32);
  const safeYear = String(Number(tahun) || new Date().getFullYear()).replace(/[^0-9]/g, "");
  return `KP4-${safeNama}-${safeNip}-${safeYear}`;
}

export interface Kp4SupportingLinks {
  ktp_url: string;
  nik_url?: string;
  kk_url?: string;
  buku_nikah_url?: string;
  akta_kelahiran_url?: string;
  akta_kematian_url?: string;
  hardfile_signed_url?: string;
}

export interface Kp4PasanganData {
  nama: string;
  tmp_lhr: string;
  tgl_lhr: string;
  pekerjaan: string;
  penghasilan: string;
  tgl_menikah: string;
  ditanggung?: boolean;
  nip_pasangan?: string;
  instansi_pasangan?: string;
}

export interface Kp4AnakItem {
  nama: string;
  tmp_lhr: string;
  tgl_lhr: string;
  tgl_perkawinan?: string;
  status_anak: "Anak Kandung" | "Anak Tiri" | "Anak Angkat";
  pendidikan_atau_pekerjaan: string;
  ditanggung: boolean;
}

export interface Kp4ExtraFormData {
  nik?: string;
  alamat?: string;
  instansi?: string;
  masa_kerja_tahun?: string;
  masa_kerja_bulan?: string;
  gaji_pokok?: string;
  tmt_gaji_pokok?: string;
  dasar_gaji?: string;
  pekerjaan_sampingan?: string;
  penghasilan_sampingan?: string;
  gaji_pensiun?: string;
  status_perkawinan?: string;
  pasangan?: Kp4PasanganData | null;
  anak?: Kp4AnakItem[];
  catatan_perubahan?: string;
  kota_ttd?: string;
  tanggal_surat?: string;
  custom_placeholders?: Record<string, string>;
  jalur_ttd?: "atasan_digital" | "hardfile";
  link_hardfile_ttd?: string;
  hardfile_saved_at?: string;
}

export interface Kp4MissingFieldDescriptor {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  type: "text" | "textarea" | "select" | "date" | "pasangan" | "anak";
  helpText: string;
}

export interface DataUtamaEmployee {
  nip: string;
  nama_lengkap?: string | null;
  nama?: string | null;
  tmp_lhr?: string | null;
  tgl_lhr?: string | null;
  jns_kel?: string | null;
  agama?: string | null;
  status_menikah?: string | null;
  tmt_pengangkatan?: string | null;
  golongan?: string | null;
  pangkat?: string | null;
  tmt_gol?: string | null;
  jabatan?: string | null;
  jenis_jab?: string | null;
  pendidikan?: string | null;
  jurusan?: string | null;
  jenis_peg?: string | null;
  status_kepegawaian?: string | null;
  unit_es_ii?: string | null;
  unit_es_iii?: string | null;
  unit_es_iv?: string | null;
  tmt_awal_bekerja_di_undip?: string | null;
  alamat?: string | null;
  nomor_telepon?: string | null;
  no_hp?: string | null;
}

/**
 * Mengidentifikasi HANYA placeholder template KP4 yang belum tersedia
 * di tabel data_utama agar pengguna tidak diminta mengisi ulang data existing.
 */
export function detectMissingKp4Fields(emp: DataUtamaEmployee | null): Kp4MissingFieldDescriptor[] {
  const missing: Kp4MissingFieldDescriptor[] = [
    {
      key: "nik",
      label: "Nomor Induk Kependudukan (NIK)",
      placeholder: "{{nik}}",
      required: true,
      type: "text",
      helpText: "16 digit NIK sesuai KTP (belum tersimpan di Data Utama).",
    },
  ];

  if (!String(emp?.alamat || "").trim()) {
    missing.push({
      key: "alamat",
      label: "Alamat Tempat Tinggal Lengkap",
      placeholder: "{{alamat}}",
      required: true,
      type: "textarea",
      helpText: "Alamat domisili saat ini sesuai KTP/KK untuk tercantum pada formulir KP4.",
    });
  }

  if (!String(emp?.status_menikah || "").trim()) {
    missing.push({
      key: "status_perkawinan",
      label: "Status Perkawinan",
      placeholder: "{{status_menikah}}",
      required: true,
      type: "select",
      helpText: "Belum terisi di Data Utama; pilih status perkawinan terkini.",
    });
  }

  missing.push(
    {
      key: "gaji_pokok",
      label: "Gaji Pokok Terakhir",
      placeholder: "{{gaji_pokok}}",
      required: true,
      type: "text",
      helpText: "Wajib diisi berupa angka nominal (otomatis terformat Rupiah, contoh: Rp 4.150.000).",
    },
    {
      key: "penghasilan_sampingan",
      label: "Penghasilan Sampingan (Opsional)",
      placeholder: "{{penghasilan_sampingan}}",
      required: false,
      type: "text",
      helpText: "Opsional. Isi angka nominal jika memiliki penghasilan sampingan (otomatis terformat Rupiah).",
    },
    {
      key: "gaji_pensiun",
      label: "Gaji Pensiun (Opsional)",
      placeholder: "{{gaji_pensiun}}",
      required: false,
      type: "text",
      helpText: "Opsional. Isi angka nominal jika menerima gaji pensiun (otomatis terformat Rupiah).",
    },
    {
      key: "pasangan",
      label: "Data Suami / Istri (Jika Menikah)",
      placeholder: "{{nama_pasangan}}",
      required: false,
      type: "pasangan",
      helpText: "Data pasangan belum tersimpan di Data Utama. Isi bila berstatus kawin.",
    },
    {
      key: "anak",
      label: "Daftar Anak / Tanggungan Keluarga",
      placeholder: "{{#anak}}...{{/anak}}",
      required: false,
      type: "anak",
      helpText: "Tambahkan data anak yang ditanggung (maksimal sesuai ketentuan tunjangan keluarga).",
    }
  );

  return missing;
}
