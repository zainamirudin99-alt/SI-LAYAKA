import PizZip from "pizzip";
import * as XLSX from "xlsx";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingTableError } from "@/lib/kp4/db";
import { sanitizeSpreadsheetCell } from "@/lib/kp4/dashboard";

export type ActivityLogActionType =
  | "menu_access"
  | "create"
  | "update"
  | "delete"
  | "generate"
  | "sign"
  | "review"
  | "export"
  | "auth"
  | "other";

export interface SystemActivityLogRow {
  id: string;
  created_at: string;
  actor_nip: string;
  actor_nama: string;
  actor_role: "super_admin" | "admin" | "user" | "normal";
  actor_unit: string;
  action_type: ActivityLogActionType;
  menu_key: string;
  menu_label: string;
  route_path: string;
  resource_type: string;
  resource_id: string;
  summary: string;
  source: "system" | "kp4_activity" | "kp4_status";
}

export interface RecordSystemActivityInput {
  actor_nip: string;
  actor_nama?: string | null;
  actor_role?: string | null;
  actor_unit?: string | null;
  action_type: ActivityLogActionType;
  menu_key: string;
  menu_label: string;
  route_path?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  summary: string;
  details?: Record<string, unknown>;
}

export interface ActivityLogQueryFilters {
  q?: string;
  role?: string;
  menu?: string;
  action?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface ActivityLogQueryResult {
  rows: SystemActivityLogRow[];
  total: number;
  page: number;
  pageSize: number;
  migrationPending: boolean;
  availableMenus: Array<{ key: string; label: string }>;
  summary: {
    totalEvents: number;
    menuAccessCount: number;
    creationAndDocCount: number;
    uniqueActors: number;
    byRole: Record<"super_admin" | "admin" | "user" | "normal", number>;
  };
}

export interface TrackedRpcDescriptor {
  actionType: ActivityLogActionType;
  menuKey: string;
  menuLabel: string;
  resourceType: string;
  summary: string;
}

/**
 * Pemetaan otomatis metode RPC SI-LAYAKA yang merekam aktivitas pembuatan,
 * perubahan, generate dokumen, persetujuan, dan ekspor lintas semua role.
 */
export const TRACKED_RPC_METHODS: Readonly<Record<string, TrackedRpcDescriptor>> = {
  login: {
    actionType: "auth",
    menuKey: "autentikasi",
    menuLabel: "Autentikasi",
    resourceType: "Sesi Login",
    summary: "Login ke aplikasi SI-LAYAKA",
  },
  register: {
    actionType: "auth",
    menuKey: "autentikasi",
    menuLabel: "Autentikasi",
    resourceType: "Registrasi Akun",
    summary: "Mendaftarkan akun baru SI-LAYAKA",
  },
  logout: {
    actionType: "auth",
    menuKey: "autentikasi",
    menuLabel: "Autentikasi",
    resourceType: "Sesi Logout",
    summary: "Keluar (logout) dari SI-LAYAKA",
  },
  updateFotoProfil: {
    actionType: "update",
    menuKey: "profil-saya",
    menuLabel: "Profil Saya",
    resourceType: "Foto Profil",
    summary: "Memperbarui foto profil akun",
  },
  gantiPasswordProfil: {
    actionType: "update",
    menuKey: "profil-saya",
    menuLabel: "Profil Saya",
    resourceType: "Kata Sandi",
    summary: "Mengubah kata sandi akun",
  },
  ajukanPerubahanDataProfil: {
    actionType: "create",
    menuKey: "profil-saya",
    menuLabel: "Profil Saya",
    resourceType: "Pengajuan Perubahan Profil",
    summary: "Mengajukan perubahan data profil kepegawaian",
  },
  prosesValidasiPerubahanProfil: {
    actionType: "review",
    menuKey: "profil-saya",
    menuLabel: "Profil Saya",
    resourceType: "Validasi Profil",
    summary: "Memproses validasi pengajuan perubahan profil",
  },
  ubahPeranAkun: {
    actionType: "update",
    menuKey: "peran-akun",
    menuLabel: "Perubahan Status Akun",
    resourceType: "Peran Akun",
    summary: "Mengubah role/peran akun pengguna",
  },
  setUserSubRole: {
    actionType: "update",
    menuKey: "peran-akun",
    menuLabel: "Perubahan Status Akun",
    resourceType: "Sub-Role Akun",
    summary: "Mengatur sub-role persetujuan akun",
  },
  setUserStatusKepegawaian: {
    actionType: "update",
    menuKey: "peran-akun",
    menuLabel: "Perubahan Status Akun",
    resourceType: "Status Kepegawaian",
    summary: "Mengubah status kepegawaian akun",
  },
  addTemplate: {
    actionType: "create",
    menuKey: "template",
    menuLabel: "Manajemen Template",
    resourceType: "Template Dokumen",
    summary: "Menambahkan template dokumen baru",
  },
  updateTemplate: {
    actionType: "update",
    menuKey: "template",
    menuLabel: "Manajemen Template",
    resourceType: "Template Dokumen",
    summary: "Memperbarui template dokumen",
  },
  deleteTemplate: {
    actionType: "delete",
    menuKey: "template",
    menuLabel: "Manajemen Template",
    resourceType: "Template Dokumen",
    summary: "Menghapus template dokumen",
  },
  ajukanUsulanKP: {
    actionType: "create",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat",
    resourceType: "Usulan Kenaikan Pangkat",
    summary: "Membuat pengajuan usulan Kenaikan Pangkat",
  },
  addUsulanMasukDirect: {
    actionType: "create",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Usulan Masuk KP",
    summary: "Menambahkan data Usulan Masuk KP secara langsung",
  },
  bulkInsertUsulanMasuk: {
    actionType: "create",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Impor Usulan Masuk KP",
    summary: "Mengimpor data Usulan Masuk KP secara massal",
  },
  insertUsulanMasukSingle: {
    actionType: "create",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Usulan Masuk KP",
    summary: "Menambahkan satu baris Usulan Masuk KP",
  },
  updateUsulanMasukStatus: {
    actionType: "update",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Status Usulan KP",
    summary: "Memperbarui status Usulan Masuk KP",
  },
  updateUsulanMasukSingle: {
    actionType: "update",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Usulan Masuk KP",
    summary: "Mengubah data Usulan Masuk KP",
  },
  deleteUsulanMasukSingle: {
    actionType: "delete",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Usulan Masuk KP",
    summary: "Menghapus data Usulan Masuk KP",
  },
  deleteAllUsulanMasuk: {
    actionType: "delete",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Usulan Masuk KP",
    summary: "Menghapus seluruh daftar Usulan Masuk KP",
  },
  buatSkKp: {
    actionType: "generate",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Siap SK",
    resourceType: "SK Kenaikan Pangkat",
    summary: "Membuat dokumen SK Kenaikan Pangkat",
  },
  approveSkKp: {
    actionType: "review",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Persetujuan SK",
    resourceType: "Persetujuan SK KP",
    summary: "Memproses persetujuan SK Kenaikan Pangkat",
  },
  uploadSkFinalPdf: {
    actionType: "update",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Upload SK",
    resourceType: "SK Final PDF",
    summary: "Mengunggah berkas SK Kenaikan Pangkat final",
  },
  generateSkKpNonAsn: {
    actionType: "generate",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat",
    resourceType: "SK KP Non-ASN",
    summary: "Menggenerate dokumen SK Kenaikan Pangkat Non-ASN",
  },
  generateSkDraftVercel: {
    actionType: "generate",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat",
    resourceType: "Draft SK KP",
    summary: "Menggenerate draft SK Kenaikan Pangkat",
  },
  exportUsulanMasukToGoogleDocs: {
    actionType: "export",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Ekspor Google Docs",
    summary: "Mengekspor daftar Usulan Masuk KP ke Google Docs",
  },
  exportUsulanMasukToGoogleSpreadsheet: {
    actionType: "export",
    menuKey: "kenaikan-pangkat",
    menuLabel: "Kenaikan Pangkat · Usulan Masuk",
    resourceType: "Ekspor Spreadsheet",
    summary: "Mengekspor daftar Usulan Masuk KP ke Google Spreadsheet",
  },
  ajukanUsulanPensiun: {
    actionType: "create",
    menuKey: "pensiun",
    menuLabel: "Pensiun",
    resourceType: "Usulan Pensiun",
    summary: "Membuat pengajuan usulan Pensiun",
  },
  generateDpcpDocument: {
    actionType: "generate",
    menuKey: "pensiun",
    menuLabel: "Pensiun · DPCP",
    resourceType: "Dokumen DPCP",
    summary: "Menggenerate dokumen DPCP Pensiun",
  },
  generateSuperDocument: {
    actionType: "generate",
    menuKey: "pensiun",
    menuLabel: "Pensiun",
    resourceType: "Surat Pernyataan Pensiun",
    summary: "Menggenerate dokumen Surat Pernyataan Pensiun",
  },
  generateSkPensiunNonAsn: {
    actionType: "generate",
    menuKey: "pensiun",
    menuLabel: "Pensiun · SK Pensiun Non-ASN",
    resourceType: "SK Pensiun Non-ASN",
    summary: "Menggenerate dokumen SK Pensiun Non-ASN",
  },
  uploadFinalSkPensiun: {
    actionType: "update",
    menuKey: "pensiun",
    menuLabel: "Pensiun · Upload SK",
    resourceType: "SK Final Pensiun",
    summary: "Mengunggah berkas SK Pensiun final",
  },
  ajukanUsulanKontrak: {
    actionType: "create",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Usulan Kontrak",
    summary: "Membuat pengajuan usulan Pembaruan Kontrak",
  },
  ajukanUsulanKontrakTendik: {
    actionType: "create",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Usulan Kontrak Tendik",
    summary: "Membuat pengajuan usulan Pembaruan Kontrak Tendik",
  },
  simpanDanGenerateEvaluasiTkk: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Dokumen Evaluasi TKK",
    summary: "Menyimpan dan menggenerate dokumen Evaluasi Kinerja Kontrak",
  },
  generateKontrakDocument: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Dokumen Kontrak",
    summary: "Menggenerate dokumen Perjanjian Kontrak",
  },
  generateKontrakFromUsulanVercel: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Dokumen Kontrak",
    summary: "Menggenerate dokumen Perjanjian Kontrak dari usulan",
  },
  generatePerjanjianMandiriTendik: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Perjanjian Kerja Tendik",
    summary: "Menggenerate dokumen Perjanjian Kerja Mandiri Tendik",
  },
  generateSkpTendik: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Dokumen SKP Tendik",
    summary: "Menggenerate dokumen SKP Tendik",
  },
  generateEvaluasiKolektif: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Evaluasi Kolektif",
    summary: "Menggenerate dokumen Evaluasi Kinerja Kolektif",
  },
  generateNotaDinasReviewKontrak: {
    actionType: "generate",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Nota Dinas Kontrak",
    summary: "Menggenerate Nota Dinas Review Kontrak",
  },
  approveUsulanKontrakAttachment: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Berkas Usulan Kontrak",
    summary: "Memvalidasi lampiran usulan Pembaruan Kontrak",
  },
  approveAllUsulanKontrakAttachments: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Berkas Usulan Kontrak",
    summary: "Menyetujui seluruh lampiran usulan Pembaruan Kontrak",
  },
  bulkApproveLampiranAwalKontrak: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Lampiran Awal Kontrak (Massal)",
    summary: "Menyetujui lampiran awal usulan Pembaruan Kontrak secara massal",
  },
  bulkValidasiDanSetPeriodeKontrak: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Validasi & Periode Kontrak (Massal)",
    summary: "Memvalidasi usulan Pembaruan Kontrak dan mengatur periode kontrak secara massal",
  },
  bulkSetPeriodeKontrak: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Periode Kontrak (Massal)",
    summary: "Mengatur dan menyimpan periode kontrak secara massal terpisah dari Tahap 3",
  },
  bulkApproveLampiranLanjutanKontrak: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Lampiran Lanjutan Kontrak (Massal)",
    summary: "Menyetujui lampiran lanjutan usulan Pembaruan Kontrak secara massal",
  },
  rejectUsulanKontrak: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Usulan Kontrak",
    summary: "Menolak/mengembalikan usulan Pembaruan Kontrak",
  },
  deleteUsulanKontrakSingle: {
    actionType: "delete",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Usulan Kontrak",
    summary: "Menghapus data usulan Pembaruan Kontrak",
  },
  aturAksesKontrakKategori: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Kelola Akses Mandiri",
    resourceType: "Akses Kategori Kontrak",
    summary: "Mengubah pengaturan akses mandiri kategori kontrak",
  },
  aturAksesKontrakIndividual: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Kelola Akses Mandiri",
    resourceType: "Pengecualian Akses Individual Kontrak",
    summary: "Mengatur pengecualian akses mandiri kontrak per individu",
  },
  ajukanUsulanPmk: {
    actionType: "create",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG",
    resourceType: "Usulan PMK & PG",
    summary: "Membuat pengajuan usulan PMK / PG",
  },
  approveUsulanPmkAttachment: {
    actionType: "review",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG",
    resourceType: "Berkas PMK & PG",
    summary: "Memvalidasi lampiran usulan PMK & PG",
  },
  rejectUsulanPmk: {
    actionType: "review",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG",
    resourceType: "Usulan PMK & PG",
    summary: "Menolak/mengembalikan usulan PMK & PG",
  },
  deleteUsulanPmk: {
    actionType: "delete",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG",
    resourceType: "Usulan PMK & PG",
    summary: "Menghapus data usulan PMK & PG",
  },
  createPmkDashboardManual: {
    actionType: "create",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG · Dashboard Usulan",
    resourceType: "Dashboard Usulan PMK & PG",
    summary: "Menambahkan usulan PMK / PG manual di Dashboard Usulan",
  },
  updatePmkDashboardStatus: {
    actionType: "update",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG · Dashboard Usulan",
    resourceType: "Status Usulan PMK & PG",
    summary: "Memperbarui status progres usulan PMK / PG di Dashboard Usulan",
  },
  deletePmkDashboardManual: {
    actionType: "delete",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG · Dashboard Usulan",
    resourceType: "Dashboard Usulan PMK & PG",
    summary: "Menghapus entri usulan PMK / PG dari Dashboard Usulan",
  },
  setPmkMenuVisibility: {
    actionType: "update",
    menuKey: "pmk",
    menuLabel: "Usul PMK & PG · Dashboard Usulan",
    resourceType: "Pengaturan Visibilitas Menu PMK & PG",
    summary: "Mengubah pengaturan tampilan menu Usul PMK & PG untuk role User dan Normal",
  },
  ajukanUsulanSk: {
    actionType: "create",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat · Usul SK",
    resourceType: "Usulan SK / Surat",
    summary: "Membuat pengajuan Usulan SK dan Surat",
  },
  updateStatusUsulanSk: {
    actionType: "review",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat · Usulan Masuk",
    resourceType: "Status Usulan SK",
    summary: "Memperbarui status Usulan SK dan Surat",
  },
  generateSkBaru: {
    actionType: "generate",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "SK / Surat Baru",
    summary: "Menggenerate dokumen SK / Surat baru",
  },
  saveSkGenerated: {
    actionType: "create",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Arsip SK / Surat",
    summary: "Menyimpan riwayat dokumen SK / Surat hasil generate",
  },
  generateDocument: {
    actionType: "generate",
    menuKey: "dokumen",
    menuLabel: "Generate Dokumen",
    resourceType: "Dokumen Google Docs",
    summary: "Menggenerate dokumen dari template Google Docs",
  },
  generateDocumentVercel: {
    actionType: "generate",
    menuKey: "dokumen",
    menuLabel: "Generate Dokumen",
    resourceType: "Dokumen DOCX",
    summary: "Menggenerate dokumen DOCX dari template",
  },
  generateDocxFromTemplate: {
    actionType: "generate",
    menuKey: "dokumen",
    menuLabel: "Generate Dokumen",
    resourceType: "Dokumen DOCX",
    summary: "Menggenerate dokumen DOCX dari Manajemen Template",
  },
  startJasRenameJob: {
    actionType: "create",
    menuKey: "jas",
    menuLabel: "JAS · Ubah Nama Berkas",
    resourceType: "Job Rename JAS",
    summary: "Menjalankan job ubah nama berkas (JAS)",
  },
  startJasDownloadJob: {
    actionType: "create",
    menuKey: "jas",
    menuLabel: "JAS · Unduh Berkas",
    resourceType: "Job Unduh JAS",
    summary: "Menjalankan job unduh berkas massal (JAS)",
  },
  tambahJenisSurat: {
    actionType: "create",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Jenis Surat",
    summary: "Menambahkan jenis surat baru",
  },
  addJenisSurat: {
    actionType: "create",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Jenis Surat",
    summary: "Menambahkan jenis surat baru",
  },
  deleteJenisSurat: {
    actionType: "delete",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Jenis Surat",
    summary: "Menghapus jenis surat",
  },
  updateJenisSuratToggle: {
    actionType: "update",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Pengaturan Jenis Surat",
    summary: "Mengubah status aktif jenis surat",
  },
  saveNipBaruDraft: {
    actionType: "create",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Draft NIP Baru",
    summary: "Menyimpan draft NIP baru",
  },
  updateDraftNip: {
    actionType: "update",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Draft NIP Baru",
    summary: "Memperbarui draft NIP baru",
  },
  deleteDraftNip: {
    actionType: "delete",
    menuKey: "buat-sk",
    menuLabel: "Buat SK dan Surat",
    resourceType: "Draft NIP Baru",
    summary: "Menghapus draft NIP baru",
  },
  exportReviewUsulanKontrak: {
    actionType: "export",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Ekspor Review Kontrak",
    summary: "Mengekspor daftar Review Usulan Unit Kontrak",
  },
  updateUsulanKontrakPeriode: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Periode Usulan Kontrak",
    summary: "Memperbarui periode usulan kontrak",
  },
  updateUsulanKontrakPerjanjianFields: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Data Perjanjian Kerja",
    summary: "Menyimpan pengaturan isian terkunci formulir perjanjian kerja",
  },
  setKonfirmasiGenerateKontrakUser: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Konfirmasi Generate Perjanjian Kerja",
    summary: "Memperbarui konfirmasi Sudah Generate Dokumen Perjanjian Kerja",
  },
  simpanBatasWaktuEvaluasiAtasan: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Batas Waktu Evaluasi",
    summary: "Menyimpan batas waktu penilaian kinerja atasan langsung",
  },
  ajukanIzinUbahAtasanKontrak: {
    actionType: "create",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Izin Ubah Atasan Kontrak",
    summary: "Mengajukan izin perubahan atasan langsung kontrak",
  },
  putuskanIzinUbahAtasanKontrak: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Izin Ubah Atasan Kontrak",
    summary: "Memutuskan permohonan izin perubahan atasan kontrak",
  },
  ajukanPersetujuanAtasanDosenKontrak: {
    actionType: "create",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Persetujuan Atasan Dosen",
    summary: "Mengajukan persetujuan pilihan atasan langsung dosen kontrak",
  },
  ajukanPerubahanAtasanKontrak: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Atasan Langsung Kontrak",
    summary: "Memperbarui atasan langsung pada usulan kontrak",
  },
  submitBerkasKelengkapanTendik: {
    actionType: "create",
    menuKey: "kontrak",
    menuLabel: "Pembaruan Kontrak",
    resourceType: "Berkas Kelengkapan Tendik",
    summary: "Mengunggah berkas kelengkapan perpanjangan kontrak tendik",
  },
  approveBerkasKelengkapanItem: {
    actionType: "review",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Review Usulan Unit",
    resourceType: "Berkas Kelengkapan Kontrak",
    summary: "Memvalidasi item berkas kelengkapan usulan kontrak",
  },
  setPengaturanJenisUsulanKontrak: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Kelola Akses Mandiri",
    resourceType: "Pengaturan Jenis Usulan Kontrak",
    summary: "Mengubah pengaturan jenis usulan kontrak aktif",
  },
  setPengaturanContohHasilKerja: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Kelola Akses Mandiri",
    resourceType: "Contoh Hasil Kerja Kontrak",
    summary: "Memperbarui tautan contoh Hasil Kerja kontrak",
  },
  setAlurPengusulanDosen: {
    actionType: "update",
    menuKey: "kontrak",
    menuLabel: "Kontrak · Kelola Akses Mandiri",
    resourceType: "Pengaturan Alur Dosen",
    summary: "Mengubah pengaturan alur pengusulan kontrak dosen",
  },
  saveJasGoogleCredentials: {
    actionType: "update",
    menuKey: "jas",
    menuLabel: "JAS · Pengaturan Google",
    resourceType: "Kredensial Google JAS",
    summary: "Menyimpan kredensial Google OAuth JAS",
  },
  disconnectJasGoogle: {
    actionType: "delete",
    menuKey: "jas",
    menuLabel: "JAS · Pengaturan Google",
    resourceType: "Koneksi Google JAS",
    summary: "Memutus koneksi akun Google JAS",
  },
};

export const ACTION_TYPE_LABELS: Record<ActivityLogActionType, string> = {
  menu_access: "Akses Menu",
  create: "Buat / Pengajuan",
  update: "Ubah Data",
  delete: "Hapus Data",
  generate: "Generate Dokumen",
  sign: "Tanda Tangan",
  review: "Review / Validasi",
  export: "Ekspor Data",
  auth: "Autentikasi",
  other: "Lainnya",
};

export const ROLE_LABELS: Record<"super_admin" | "admin" | "user" | "normal", string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  user: "User",
  normal: "Normal",
};

export function normalizeLogRole(raw: unknown): "super_admin" | "admin" | "user" | "normal" {
  const r = String(raw || "normal").trim().toLowerCase();
  if (r === "super_admin" || r === "superadmin") return "super_admin";
  if (r === "admin") return "admin";
  if (r === "user") return "user";
  return "normal";
}

function normalizeActionType(raw: unknown): ActivityLogActionType {
  const s = String(raw || "other").trim().toLowerCase();
  const valid: readonly ActivityLogActionType[] = [
    "menu_access",
    "create",
    "update",
    "delete",
    "generate",
    "sign",
    "review",
    "export",
    "auth",
    "other",
  ];
  return (valid as readonly string[]).includes(s) ? (s as ActivityLogActionType) : "other";
}

function mapKp4EventToActionType(eventType: string): {
  actionType: ActivityLogActionType;
  resourceType: string;
} {
  const e = String(eventType || "").toLowerCase();
  if (e.startsWith("sys:")) {
    return {
      actionType: normalizeActionType(e.slice(4)),
      resourceType: "Aktivitas Sistem",
    };
  }
  if (e.includes("deleted")) return { actionType: "delete", resourceType: "Pengajuan KP4" };
  if (e.includes("created") || e.includes("draft"))
    return { actionType: "create", resourceType: "Pengajuan KP4" };
  if (e.includes("signed") || e.includes("hardfile"))
    return { actionType: "sign", resourceType: "Tanda Tangan KP4" };
  if (e.includes("reviewed") || e.includes("approved") || e.includes("returned"))
    return { actionType: "review", resourceType: "Review KP4" };
  if (e.includes("exported") || e.includes("downloaded"))
    return { actionType: "export", resourceType: e.includes("downloaded") ? "Dokumen KP4" : "Ekspor KP4" };
  if (e.includes("remade") || e.includes("atasan_change"))
    return { actionType: "update", resourceType: "Pengajuan KP4" };
  if (e.includes("setting") || e.includes("access") || e.includes("template"))
    return { actionType: "update", resourceType: "Pengaturan KP4" };
  if (e.includes("generated")) return { actionType: "generate", resourceType: "Dokumen KP4" };
  return { actionType: "other", resourceType: "Modul KP4" };
}

/**
 * Merekam aktivitas akun (semua role) ke si_layaka_activity_logs.
 * Jika tabel si_layaka_activity_logs belum dimigrasi, otomatis fallback ke kp4_activity_logs
 * agar perekaman tetap berjalan tanpa error (non-blocking).
 */
export async function recordSystemActivity(
  db: SupabaseClient,
  input: RecordSystemActivityInput
): Promise<void> {
  const actorNip = String(input.actor_nip || "").trim();
  if (!actorNip) return;

  const payload = {
    actor_nip: actorNip.slice(0, 64),
    actor_nama: String(input.actor_nama || actorNip).trim().slice(0, 140),
    actor_role: normalizeLogRole(input.actor_role),
    actor_unit: String(input.actor_unit || "").trim().slice(0, 160) || null,
    action_type: normalizeActionType(input.action_type),
    menu_key: String(input.menu_key || "sistem").trim().slice(0, 64),
    menu_label: String(input.menu_label || "Sistem").trim().slice(0, 120),
    route_path: input.route_path ? String(input.route_path).trim().slice(0, 160) : null,
    resource_type: input.resource_type ? String(input.resource_type).trim().slice(0, 100) : null,
    resource_id: input.resource_id ? String(input.resource_id).trim().slice(0, 100) : null,
    summary: String(input.summary || "Aktivitas sistem").trim().slice(0, 400),
    details: input.details || {},
  };

  try {
    const { error } = await db.from("si_layaka_activity_logs").insert(payload);
    if (!error) return;
    if (!isMissingTableError(error)) {
      console.warn("[activity-log] insert warning:", error.message);
      return;
    }

    // Fallback non-destruktif ke kp4_activity_logs bila migrasi tabel baru belum dijalankan
    await db.from("kp4_activity_logs").insert({
      event_type: `sys:${payload.action_type}`,
      actor_nip: payload.actor_nip,
      actor_nama: payload.actor_nama,
      actor_role: payload.actor_role,
      target_id: payload.resource_id || payload.route_path || null,
      summary: payload.summary,
      details: {
        menu_key: payload.menu_key,
        menu_label: payload.menu_label,
        route_path: payload.route_path,
        resource_type: payload.resource_type,
        actor_unit: payload.actor_unit,
        ...(payload.details || {}),
      },
    });
  } catch (err) {
    console.warn("[activity-log] fallback write skipped:", err instanceof Error ? err.message : err);
  }
}

export function formatLogTimestampWib(iso: string): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta",
    }).format(d) + " WIB"
  );
}

/**
 * Mengambil gabungan seluruh log aktivitas lintas semua akun & role
 * (si_layaka_activity_logs + kp4_activity_logs + kp4_status_logs), difilter & dipaginasi.
 */
export async function querySystemActivityLogs(
  db: SupabaseClient,
  filters: ActivityLogQueryFilters = {}
): Promise<ActivityLogQueryResult> {
  const page = Math.max(1, Number(filters.page) || 1);
  const pageSize = Math.min(2000, Math.max(10, Number(filters.pageSize) || 50));

  let migrationPending = false;
  const combined: SystemActivityLogRow[] = [];

  // 1. Sumber utama: si_layaka_activity_logs
  try {
    const { data, error } = await db
      .from("si_layaka_activity_logs")
      .select(
        "id, created_at, actor_nip, actor_nama, actor_role, actor_unit, action_type, menu_key, menu_label, route_path, resource_type, resource_id, summary"
      )
      .order("created_at", { ascending: false })
      .limit(1500);

    if (error) {
      if (isMissingTableError(error)) {
        migrationPending = true;
      } else {
        throw error;
      }
    } else if (Array.isArray(data)) {
      for (const r of data) {
        combined.push({
          id: `sys-${r.id}`,
          created_at: String(r.created_at || ""),
          actor_nip: String(r.actor_nip || "-"),
          actor_nama: String(r.actor_nama || r.actor_nip || "-"),
          actor_role: normalizeLogRole(r.actor_role),
          actor_unit: String(r.actor_unit || "-"),
          action_type: normalizeActionType(r.action_type),
          menu_key: String(r.menu_key || "sistem"),
          menu_label: String(r.menu_label || "Sistem"),
          route_path: String(r.route_path || "-"),
          resource_type: String(r.resource_type || "-"),
          resource_id: String(r.resource_id || "-"),
          summary: String(r.summary || "-"),
          source: "system",
        });
      }
    }
  } catch (err) {
    console.warn("[activity-log] query si_layaka_activity_logs error:", err);
  }

  // 2. Gabungkan kp4_activity_logs (termasuk event KP4 & fallback sebelum migrasi)
  try {
    const { data: kp4Acts, error: kp4Err } = await db
      .from("kp4_activity_logs")
      .select("id, event_type, actor_nip, actor_nama, actor_role, target_id, summary, details, created_at")
      .order("created_at", { ascending: false })
      .limit(800);

    if (!kp4Err && Array.isArray(kp4Acts)) {
      for (const r of kp4Acts) {
        const det =
          r.details && typeof r.details === "object"
            ? (r.details as Record<string, unknown>)
            : {};
        const mapped = mapKp4EventToActionType(String(r.event_type || ""));
        const isSysFallback = String(r.event_type || "").startsWith("sys:");
        combined.push({
          id: `kp4a-${r.id}`,
          created_at: String(r.created_at || ""),
          actor_nip: String(r.actor_nip || "-"),
          actor_nama: String(r.actor_nama || r.actor_nip || "-"),
          actor_role: normalizeLogRole(r.actor_role),
          actor_unit: String(det.actor_unit || det.unit_es_ii || "-"),
          action_type: mapped.actionType,
          menu_key: String(det.menu_key || "kp4"),
          menu_label: String(
            det.menu_label || (isSysFallback ? "Sistem" : "KP4")
          ),
          route_path: String(det.route_path || (isSysFallback ? "-" : "/kp4")),
          resource_type: String(det.resource_type || mapped.resourceType),
          resource_id: String(r.target_id || "-"),
          summary: String(r.summary || r.event_type || "-"),
          source: "kp4_activity",
        });
      }
    }
  } catch (err) {
    console.warn("[activity-log] query kp4_activity_logs warning:", err);
  }

  // 3. Gabungkan kp4_status_logs (jejak perubahan status & pengajuan KP4)
  try {
    const { data: kp4Stats, error: stErr } = await db
      .from("kp4_status_logs")
      .select("id, pengajuan_id, from_status, to_status, actor_nip, actor_nama, actor_role, catatan, created_at")
      .order("created_at", { ascending: false })
      .limit(500);

    if (!stErr && Array.isArray(kp4Stats)) {
      for (const r of kp4Stats) {
        const toStatus = String(r.to_status || "");
        const fromStatus = r.from_status ? String(r.from_status) : null;
        let actionType: ActivityLogActionType = "update";
        if (!fromStatus || toStatus === "draft" || toStatus === "menunggu_ttd_pengusul") {
          actionType = "create";
        } else if (toStatus === "menunggu_ttd_atasan" || toStatus === "menunggu_review_atasan") {
          actionType = "sign";
        } else if (
          toStatus === "disetujui" ||
          toStatus === "selesai" ||
          toStatus === "dikembalikan_perbaikan"
        ) {
          actionType = "review";
        }
        const statusSummary = r.catatan
          ? String(r.catatan)
          : fromStatus
            ? `Status KP4 berubah: ${fromStatus} -> ${toStatus}`
            : `Membuat pengajuan KP4 (${toStatus})`;

        combined.push({
          id: `kp4s-${r.id}`,
          created_at: String(r.created_at || ""),
          actor_nip: String(r.actor_nip || "-"),
          actor_nama: String(r.actor_nama || r.actor_nip || "-"),
          actor_role: normalizeLogRole(r.actor_role),
          actor_unit: "-",
          action_type: actionType,
          menu_key: "kp4",
          menu_label: "KP4",
          route_path: "/kp4/buat",
          resource_type: "Pengajuan KP4",
          resource_id: String(r.pengajuan_id || "-"),
          summary: statusSummary,
          source: "kp4_status",
        });
      }
    }
  } catch (err) {
    console.warn("[activity-log] query kp4_status_logs warning:", err);
  }

  // Sort terbaru di atas
  combined.sort((a, b) => {
    const ta = new Date(a.created_at).getTime() || 0;
    const tb = new Date(b.created_at).getTime() || 0;
    return tb - ta;
  });

  // Kumpulkan daftar menu unik sebelum filter menu diterapkan
  const menuMap = new Map<string, string>();
  for (const row of combined) {
    if (row.menu_key && !menuMap.has(row.menu_key)) {
      menuMap.set(row.menu_key, row.menu_label || row.menu_key);
    }
  }
  const availableMenus = Array.from(menuMap.entries())
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));

  // Terapkan filter
  const qNorm = String(filters.q || "").trim().toLowerCase();
  const roleFilter = String(filters.role || "").trim().toLowerCase();
  const menuFilter = String(filters.menu || "").trim().toLowerCase();
  const actionFilter = String(filters.action || "").trim().toLowerCase();
  const dateFromMs = filters.dateFrom
    ? new Date(`${filters.dateFrom}T00:00:00+07:00`).getTime()
    : null;
  const dateToMs = filters.dateTo
    ? new Date(`${filters.dateTo}T23:59:59.999+07:00`).getTime()
    : null;

  const filtered = combined.filter((row) => {
    if (roleFilter && row.actor_role !== roleFilter) return false;
    if (menuFilter && row.menu_key.toLowerCase() !== menuFilter) return false;
    if (actionFilter && row.action_type !== actionFilter) return false;
    if (dateFromMs !== null && !Number.isNaN(dateFromMs)) {
      const t = new Date(row.created_at).getTime();
      if (!Number.isNaN(t) && t < dateFromMs) return false;
    }
    if (dateToMs !== null && !Number.isNaN(dateToMs)) {
      const t = new Date(row.created_at).getTime();
      if (!Number.isNaN(t) && t > dateToMs) return false;
    }
    if (qNorm) {
      const haystack = [
        row.actor_nama,
        row.actor_nip,
        row.actor_role,
        row.menu_label,
        row.route_path,
        row.resource_type,
        row.summary,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(qNorm)) return false;
    }
    return true;
  });

  // Hitung ringkasan dari hasil terfilter
  const byRole: Record<"super_admin" | "admin" | "user" | "normal", number> = {
    super_admin: 0,
    admin: 0,
    user: 0,
    normal: 0,
  };
  const uniqueActorSet = new Set<string>();
  let menuAccessCount = 0;
  let creationAndDocCount = 0;

  for (const row of filtered) {
    byRole[row.actor_role] += 1;
    if (row.actor_nip && row.actor_nip !== "-") uniqueActorSet.add(row.actor_nip);
    if (row.action_type === "menu_access") menuAccessCount += 1;
    if (
      row.action_type === "create" ||
      row.action_type === "generate" ||
      row.action_type === "sign"
    ) {
      creationAndDocCount += 1;
    }
  }

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const pagedRows = filtered.slice(start, start + pageSize);

  return {
    rows: pagedRows,
    total,
    page,
    pageSize,
    migrationPending,
    availableMenus,
    summary: {
      totalEvents: total,
      menuAccessCount,
      creationAndDocCount,
      uniqueActors: uniqueActorSet.size,
      byRole,
    },
  };
}

export interface ActivityLogExportMeta {
  filterSummary: string;
  exportedBy: string;
  exportedAtWib?: string;
}

function buildExportRecords(rows: SystemActivityLogRow[]): Array<Record<string, string | number>> {
  return rows.map((row, idx) => ({
    No: idx + 1,
    "Waktu (WIB)": sanitizeSpreadsheetCell(formatLogTimestampWib(row.created_at)),
    "Nama Akun": sanitizeSpreadsheetCell(row.actor_nama || "-"),
    NIP: sanitizeSpreadsheetCell(row.actor_nip || "-"),
    Role: sanitizeSpreadsheetCell(ROLE_LABELS[row.actor_role] || row.actor_role),
    "Menu Diakses": sanitizeSpreadsheetCell(row.menu_label || "-"),
    "Jenis Aktivitas": sanitizeSpreadsheetCell(
      ACTION_TYPE_LABELS[row.action_type] || row.action_type
    ),
    "Objek / Yang Dibuat": sanitizeSpreadsheetCell(row.resource_type || "-"),
    "Ringkasan Kegiatan": sanitizeSpreadsheetCell(row.summary || "-"),
    "Rute / Path": sanitizeSpreadsheetCell(row.route_path || "-"),
  }));
}

const LOG_EXPORT_HEADERS = [
  "No",
  "Waktu (WIB)",
  "Nama Akun",
  "NIP",
  "Role",
  "Menu Diakses",
  "Jenis Aktivitas",
  "Objek / Yang Dibuat",
  "Ringkasan Kegiatan",
  "Rute / Path",
] as const;

/**
 * Ekspor Excel (.xlsx) rapi dengan 2 sheet:
 * 1) Log Aktivitas (header laporan, auto-width, autofilter)
 * 2) Ringkasan (distribusi role & menu teratas)
 */
export function buildActivityLogExcelBuffer(
  rows: SystemActivityLogRow[],
  meta: ActivityLogExportMeta
): Buffer {
  const wb = XLSX.utils.book_new();
  const exportData = buildExportRecords(rows);
  const exportedAt =
    meta.exportedAtWib || formatLogTimestampWib(new Date().toISOString());

  const headerMeta: Array<Array<string | number>> = [
    ["LAPORAN LOG AKTIVITAS SISTEM — SI-LAYAKA UNIVERSITAS DIPONEGORO"],
    ["Filter Aktif", meta.filterSummary || "Semua Aktivitas (Semua Role & Menu)"],
    ["Diekspor Oleh", meta.exportedBy || "Super Admin"],
    ["Tanggal Ekspor", exportedAt],
    ["Total Rekaman", exportData.length],
    [],
  ];

  const dataMatrix = exportData.map((item) =>
    LOG_EXPORT_HEADERS.map((h) => item[h] ?? "-")
  );
  const sheet = XLSX.utils.aoa_to_sheet([
    ...headerMeta,
    [...LOG_EXPORT_HEADERS],
    ...dataMatrix,
  ]);

  sheet["!cols"] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 28 },
    { wch: 24 },
    { wch: 14 },
    { wch: 28 },
    { wch: 20 },
    { wch: 24 },
    { wch: 52 },
    { wch: 24 },
  ];

  // AutoFilter pada baris header tabel (baris ke-7 = index 6)
  const lastRowNum = headerMeta.length + 1 + Math.max(1, dataMatrix.length);
  sheet["!autofilter"] = { ref: `A7:J${lastRowNum}` };

  XLSX.utils.book_append_sheet(wb, sheet, "Log Aktivitas");

  // Sheet 2: Ringkasan per Role & per Menu
  const roleCounts: Record<string, number> = {
    "Super Admin": 0,
    Admin: 0,
    User: 0,
    Normal: 0,
  };
  const menuCounts = new Map<string, number>();
  for (const r of rows) {
    const rLabel = ROLE_LABELS[r.actor_role] || r.actor_role;
    roleCounts[rLabel] = (roleCounts[rLabel] || 0) + 1;
    const mLabel = r.menu_label || r.menu_key || "Sistem";
    menuCounts.set(mLabel, (menuCounts.get(mLabel) || 0) + 1);
  }

  const summaryRows: Array<Array<string | number>> = [
    ["RINGKASAN LOG AKTIVITAS SI-LAYAKA"],
    ["Tanggal Ekspor", exportedAt],
    ["Total Aktivitas", rows.length],
    [],
    ["DISTRIBUSI BERDASARKAN ROLE", "JUMLAH"],
    ...Object.entries(roleCounts).map(([k, v]) => [k, v]),
    [],
    ["DISTRIBUSI BERDASARKAN MENU", "JUMLAH"],
    ...Array.from(menuCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => [k, v]),
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet["!cols"] = [{ wch: 40 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, summarySheet, "Ringkasan");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

/**
 * Ekspor Spreadsheet (.csv UTF-8 BOM) rapi, langsung kompatibel Google Sheets & Excel.
 */
export function buildActivityLogSpreadsheetCsvBuffer(
  rows: SystemActivityLogRow[],
  meta: ActivityLogExportMeta
): Buffer {
  const exportData = buildExportRecords(rows);
  const exportedAt =
    meta.exportedAtWib || formatLogTimestampWib(new Date().toISOString());

  const csvCell = (val: unknown) => {
    const safe = sanitizeSpreadsheetCell(val).replace(/"/g, '""');
    return `"${safe}"`;
  };

  const lines: string[] = [
    csvCell("LAPORAN LOG AKTIVITAS SISTEM — SI-LAYAKA UNIVERSITAS DIPONEGORO"),
    `${csvCell("Filter Aktif")},${csvCell(meta.filterSummary || "Semua Aktivitas")}`,
    `${csvCell("Diekspor Oleh")},${csvCell(meta.exportedBy || "Super Admin")}`,
    `${csvCell("Tanggal Ekspor")},${csvCell(exportedAt)}`,
    `${csvCell("Total Rekaman")},${csvCell(exportData.length)}`,
    "",
    LOG_EXPORT_HEADERS.map(csvCell).join(","),
    ...exportData.map((row) =>
      LOG_EXPORT_HEADERS.map((h) => csvCell(row[h] ?? "-")).join(",")
    ),
  ];

  return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
}

function escapeXmlText(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtmlText(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Ekspor DOCX (.docx) rapi berformat Landscape A4 dengan kop resmi, tabel metadata,
 * header tabel berulang tiap halaman (<w:tblHeader/>), baris anti-terpotong (<w:cantSplit/>),
 * dan zebra shading lembut — ideal untuk dicetak maupun dibuka di Google Docs.
 */
export function buildActivityLogDocxBuffer(
  rows: SystemActivityLogRow[],
  meta: ActivityLogExportMeta
): Buffer {
  const zip = new PizZip();
  const exportedAt =
    meta.exportedAtWib || formatLogTimestampWib(new Date().toISOString());

  const p = (
    text: string,
    opts?: {
      bold?: boolean;
      center?: boolean;
      sizeHalfPt?: number;
      color?: string;
      spaceAfter?: number;
      spaceBefore?: number;
    }
  ) => {
    const jc = opts?.center ? `<w:jc w:val="center"/>` : "";
    const sa = opts?.spaceAfter ?? 40;
    const sb = opts?.spaceBefore ?? 0;
    const b = opts?.bold ? "<w:b/>" : "";
    const sz = opts?.sizeHalfPt ?? 18;
    const clr = opts?.color ? `<w:color w:val="${opts.color}"/>` : "";
    return (
      `<w:p><w:pPr>${jc}<w:spacing w:before="${sb}" w:after="${sa}"/></w:pPr>` +
      `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${b}${clr}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>` +
      `<w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`
    );
  };

  const cellMargins =
    `<w:tcMar><w:top w:w="70" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar>`;
  const borders =
    `<w:tcBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/></w:tcBorders>`;

  // Landscape A4 usable width: 16838 - 1440 (left+right margin 720 each) = 15398 dxa
  const cols: Array<{ label: string; width: number }> = [
    { label: "No", width: 550 },
    { label: "Waktu (WIB)", width: 1850 },
    { label: "Akun (Nama & NIP)", width: 2550 },
    { label: "Role", width: 1150 },
    { label: "Menu Diakses", width: 2250 },
    { label: "Aktivitas", width: 1550 },
    { label: "Objek / Yang Dibuat & Ringkasan", width: 5498 },
  ];

  const headerRowXml =
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
    cols
      .map(
        (c) =>
          `<w:tc><w:tcPr><w:tcW w:w="${c.width}" w:type="dxa"/>${borders}${cellMargins}<w:shd w:val="clear" w:fill="1E3A8A"/></w:tcPr>` +
          p(c.label, { bold: true, sizeHalfPt: 17, color: "FFFFFF", spaceAfter: 20 }) +
          `</w:tc>`
      )
      .join("") +
    `</w:tr>`;

  const bodyRowsXml =
    rows.length === 0
      ? `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:gridSpan w:val="7"/><w:tcW w:w="15398" w:type="dxa"/>${borders}${cellMargins}</w:tcPr>${p(
          "Tidak ada data aktivitas yang sesuai filter.",
          { center: true, sizeHalfPt: 18, color: "64748B", spaceAfter: 40, spaceBefore: 40 }
        )}</w:tc></w:tr>`
      : rows
          .map((row, idx) => {
            const fill = idx % 2 === 1 ? `<w:shd w:val="clear" w:fill="F8FAFC"/>` : "";
            const actorCell =
              p(row.actor_nama || "-", { bold: true, sizeHalfPt: 16, spaceAfter: 10 }) +
              p(`NIP: ${row.actor_nip || "-"}`, { sizeHalfPt: 15, color: "475569", spaceAfter: 10 });
            const summaryCell =
              p(row.summary || "-", { sizeHalfPt: 16, spaceAfter: 10 }) +
              p(
                `Objek: ${row.resource_type || "-"} · Rute: ${row.route_path || "-"}`,
                { sizeHalfPt: 14, color: "64748B", spaceAfter: 10 }
              );
            const cells = [
              p(String(idx + 1), { center: true, sizeHalfPt: 16, spaceAfter: 10 }),
              p(formatLogTimestampWib(row.created_at), { sizeHalfPt: 15, spaceAfter: 10 }),
              actorCell,
              p(ROLE_LABELS[row.actor_role] || row.actor_role, {
                bold: true,
                sizeHalfPt: 15,
                spaceAfter: 10,
              }),
              p(row.menu_label || "-", { sizeHalfPt: 16, spaceAfter: 10 }),
              p(ACTION_TYPE_LABELS[row.action_type] || row.action_type, {
                sizeHalfPt: 15,
                spaceAfter: 10,
              }),
              summaryCell,
            ];
            return (
              `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
              cells
                .map(
                  (inner, i) =>
                    `<w:tc><w:tcPr><w:tcW w:w="${cols[i].width}" w:type="dxa"/>${borders}${cellMargins}${fill}</w:tcPr>${inner}</w:tc>`
                )
                .join("") +
              `</w:tr>`
            );
          })
          .join("");

  const mainTblGridXml = `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c.width}"/>`).join("")}</w:tblGrid>`;
  const metaTableXml =
    `<w:tbl><w:tblPr><w:tblW w:w="15398" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="12998"/></w:tblGrid>` +
    [
      ["Filter Aktif", meta.filterSummary || "Semua Aktivitas (Semua Role & Menu)"],
      ["Diekspor Oleh", meta.exportedBy || "Super Admin"],
      ["Waktu Ekspor", exportedAt],
      ["Total Rekaman", `${rows.length} aktivitas`],
    ]
      .map(
        ([k, v]) =>
          `<w:tr>` +
          `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/>${cellMargins}<w:shd w:val="clear" w:fill="F1F5F9"/></w:tcPr>${p(
            k,
            { bold: true, sizeHalfPt: 17, spaceAfter: 10 }
          )}</w:tc>` +
          `<w:tc><w:tcPr><w:tcW w:w="12998" w:type="dxa"/>${cellMargins}<w:shd w:val="clear" w:fill="F8FAFC"/></w:tcPr>${p(
            v,
            { sizeHalfPt: 17, spaceAfter: 10 }
          )}</w:tc>` +
          `</w:tr>`
      )
      .join("") +
    `</w:tbl>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${p("UNIVERSITAS DIPONEGORO — DIREKTORAT ORGANISASI DAN SUMBER DAYA MANUSIA", {
      bold: true,
      center: true,
      sizeHalfPt: 20,
      color: "1E3A8A",
      spaceAfter: 30,
    })}
    ${p("LAPORAN LOG AKTIVITAS PENGGUNA SI-LAYAKA (KHUSUS SUPER ADMIN)", {
      bold: true,
      center: true,
      sizeHalfPt: 24,
      color: "0F172A",
      spaceAfter: 140,
    })}
    ${metaTableXml}
    ${p("", { spaceAfter: 100 })}
    <w:tbl>
      <w:tblPr><w:tblW w:w="15398" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>
      ${mainTblGridXml}
      ${headerRowXml}
      ${bodyRowsXml}
    </w:tbl>
    ${p(
      `Dokumen laporan audit sistem SI-LAYAKA UNDIP · Digenerate otomatis pada ${exportedAt}.`,
      { sizeHalfPt: 15, color: "64748B", spaceBefore: 140, spaceAfter: 20 }
    )}
    <w:sectPr>
      <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
      <w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="18"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/_rels/document.xml.rels", docRelsXml);
  zip.file("word/styles.xml", stylesXml);
  zip.file("word/document.xml", documentXml);

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

/**
 * Membangun tabel HTML terformat rapi (anti-XSS) untuk ditempel langsung ke Google Docs
 * maupun Google Sheets tanpa merusak tata letak kolom.
 */
export function buildActivityLogHtmlDocument(
  rows: SystemActivityLogRow[],
  meta: ActivityLogExportMeta
): string {
  const exportedAt =
    meta.exportedAtWib || formatLogTimestampWib(new Date().toISOString());
  const bodyRows =
    rows.length === 0
      ? `<tr><td colspan="8" style="border:1px solid #cbd5e1;padding:12px 8px;text-align:center;color:#64748b;">Tidak ada data aktivitas yang sesuai filter.</td></tr>`
      : rows
          .map(
            (r, idx) =>
              `<tr style="background:${idx % 2 === 1 ? "#f8fafc" : "#ffffff"};">` +
              `<td style="border:1px solid #cbd5e1;padding:5px 4px;text-align:center;vertical-align:top;">${idx + 1}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(formatLogTimestampWib(r.created_at))}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;"><strong>${escapeHtmlText(r.actor_nama)}</strong><br/><span style="color:#475569;font-size:10px;">NIP: ${escapeHtmlText(r.actor_nip)}</span></td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(ROLE_LABELS[r.actor_role] || r.actor_role)}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(r.menu_label)}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(ACTION_TYPE_LABELS[r.action_type] || r.action_type)}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(r.resource_type)}</td>` +
              `<td style="border:1px solid #cbd5e1;padding:5px 6px;vertical-align:top;word-break:break-word;">${escapeHtmlText(r.summary)}</td>` +
              `</tr>`
          )
          .join("");

  return `
<div style="font-family:Calibri,Arial,sans-serif;color:#0f172a;">
  <h2 style="margin:0 0 4px;color:#1e3a8a;font-size:14pt;">LAPORAN LOG AKTIVITAS SISTEM — SI-LAYAKA UNDIP</h2>
  <p style="margin:0 0 10px;font-size:9.5pt;color:#475569;">
    Filter: ${escapeHtmlText(meta.filterSummary || "Semua Aktivitas")} |
    Diekspor oleh: ${escapeHtmlText(meta.exportedBy || "Super Admin")} |
    Tanggal: ${escapeHtmlText(exportedAt)} |
    Total: ${rows.length} rekaman
  </p>
  <table style="border-collapse:collapse;width:100%;table-layout:fixed;font-size:9pt;">
    <colgroup>
      <col style="width:4%;"/>
      <col style="width:13%;"/>
      <col style="width:16%;"/>
      <col style="width:8%;"/>
      <col style="width:14%;"/>
      <col style="width:10%;"/>
      <col style="width:10%;"/>
      <col style="width:25%;"/>
    </colgroup>
    <thead>
      <tr style="background:#1e3a8a;color:#ffffff;">
        <th style="border:1px solid #1e3a8a;padding:6px 4px;text-align:center;">No</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Waktu (WIB)</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Akun</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Role</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Menu Diakses</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Aktivitas</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Objek</th>
        <th style="border:1px solid #1e3a8a;padding:6px 6px;text-align:left;">Ringkasan Kegiatan</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
</div>`.trim();
}
