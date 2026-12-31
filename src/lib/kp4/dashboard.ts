import * as XLSX from "xlsx";
import {
  KP4_FINAL_DOC_STATUSES,
  KP4_STATUS_META,
  KP4_STATUSES,
  KP4_UNIT_SUBMITTED_STATUSES,
  isKp4Status,
  type Kp4Status,
  type Kp4SupportingLinks,
} from "./constants";

export interface Kp4CollectedDriveLink {
  key: string;
  label: string;
  shortLabel: string;
  url: string;
}

export interface Kp4DashboardRow {
  id: string;
  tahun: number;
  nip: string;
  nik_identitas?: string | null;
  nama_lengkap: string;
  unit_es_ii: string;
  jabatan: string;
  kategori_template: string;
  link_kp4_lama: string;
  ada_perubahan_data: boolean;
  link_cortex_pajak?: string | null;
  dokumen_pendukung?: Partial<Kp4SupportingLinks> | null;
  status: Kp4Status;
  atasan_nama: string;
  atasan_nip: string;
  submitted_at: string | null;
  approved_at: string | null;
  completed_at: string | null;
  created_at: string;
  dokumen_filename_base: string | null;
  dokumen_ready: boolean;
}

const SUPPORTING_DOC_DEFS: ReadonlyArray<{
  key: keyof Kp4SupportingLinks;
  label: string;
  shortLabel: string;
  onlyWhenChanged?: boolean;
}> = [
  { key: "ktp_url", label: "KTP", shortLabel: "KTP" },
  { key: "nik_url", label: "Dokumen NIK (Arsip Lama)", shortLabel: "NIK (File)" },
  { key: "kk_url", label: "Kartu Keluarga Terbaru", shortLabel: "KK", onlyWhenChanged: true },
  { key: "buku_nikah_url", label: "Buku Nikah", shortLabel: "Buku Nikah", onlyWhenChanged: true },
  { key: "surat_cerai_url", label: "Surat Cerai", shortLabel: "Surat Cerai", onlyWhenChanged: true },
  { key: "akta_kelahiran_url", label: "Akta Kelahiran", shortLabel: "Akta Lahir", onlyWhenChanged: true },
  { key: "akta_kematian_url", label: "Akta Kematian", shortLabel: "Akta Kematian", onlyWhenChanged: true },
  { key: "hardfile_signed_url", label: "KP4 Hardfile (TTD Basah)", shortLabel: "KP4 Hardfile" },
];

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  return trimmed.startsWith("https://") && trimmed.length > 12;
}

/**
 * Mengekstrak daftar tautan Google Drive berkas pendukung yang dikumpulkan
 * baik untuk status "Tidak Ada Perubahan" (NIK, KTP, + Cortex bila ada)
 * maupun "Ada Perubahan" (NIK, KTP, KK, Buku Nikah, Akta Lahir, Akta Kematian, + Cortex).
 */
export function extractKp4CollectedDriveLinks(row: {
  ada_perubahan_data?: boolean;
  link_cortex_pajak?: string | null;
  dokumen_pendukung?: Partial<Kp4SupportingLinks> | Record<string, unknown> | null;
}): Kp4CollectedDriveLink[] {
  const docs = (row.dokumen_pendukung || {}) as Record<string, unknown>;
  const list: Kp4CollectedDriveLink[] = [];

  for (const def of SUPPORTING_DOC_DEFS) {
    if (def.onlyWhenChanged && !row.ada_perubahan_data) continue;
    const rawUrl = docs[def.key];
    if (isSafeHttpsUrl(rawUrl)) {
      list.push({
        key: def.key,
        label: def.label,
        shortLabel: def.shortLabel,
        url: rawUrl.trim(),
      });
    }
  }

  if (isSafeHttpsUrl(row.link_cortex_pajak)) {
    list.push({
      key: "link_cortex_pajak",
      label: "Profil Cortex / Surat Pajak",
      shortLabel: "Cortex/Pajak",
      url: row.link_cortex_pajak.trim(),
    });
  }

  return list;
}

export interface Kp4DashboardAnalytics {
  filters: {
    tahun: number | null;
    unit: string | null;
    status: Kp4Status | null;
  };
  summary: {
    totalPengajuan: number;
    dalamProses: number;
    disetujui: number;
    selesai: number;
    dikembalikan: number;
    draft: number;
    menungguTtdPengusul: number;
    menungguReviewAtasan: number;
    menungguTtdAtasan: number;
    persentasePenyelesaian: number;
    totalUnitKerja: number;
    unitSudahKp4: number;
    unitBelumKp4: number;
    persentaseUnitKp4: number;
  };
  unitCompletionPie: Array<{
    key: "sudah_kp4" | "belum_kp4";
    label: string;
    count: number;
    percent: number;
    color: string;
  }>;
  statusDistribution: Array<{
    status: Kp4Status;
    label: string;
    shortLabel: string;
    count: number;
    percent: number;
    color: string;
  }>;
  perUnitCounts: Array<{
    unit: string;
    total: number;
    selesai: number;
    dalamProses: number;
    belumDiproses: number;
  }>;
  monthlyTrend: Array<{
    monthIndex: number;
    label: string;
    total: number;
    selesai: number;
  }>;
  completionBreakdown: Array<{
    key: "sudah_selesai" | "dalam_proses" | "belum_diproses";
    label: string;
    count: number;
    percent: number;
    color: string;
  }>;
  availableYears: number[];
  availableUnits: string[];
  monitoringRows: Kp4DashboardRow[];
  recentRows: Kp4DashboardRow[];
}

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

function roundPct(part: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

/**
 * Pure analytics engine untuk Dashboard KP4 dan integrasi Dashboard Utama SI-LAYAKA.
 * Menjamin kategori Diagram Penyelesaian saling lepas (mutually exclusive) tanpa hitung ganda.
 */
export function computeKp4DashboardAnalytics(params: {
  allRows: Kp4DashboardRow[];
  allMasterUnits: string[];
  tahun?: number | null;
  unit?: string | null;
  status?: string | null;
}): Kp4DashboardAnalytics {
  const filterYear =
    params.tahun && Number.isFinite(Number(params.tahun)) ? Number(params.tahun) : null;
  const filterUnit = String(params.unit || "").trim() || null;
  const filterStatus: Kp4Status | null =
    params.status && isKp4Status(params.status) ? params.status : null;

  const currentYear = new Date().getFullYear();
  const yearSet = new Set<number>([currentYear]);
  const unitSet = new Set<string>();
  for (const u of params.allMasterUnits) {
    const clean = String(u || "").trim();
    if (clean) unitSet.add(clean);
  }
  for (const r of params.allRows) {
    if (r.tahun) yearSet.add(Number(r.tahun));
    const u = String(r.unit_es_ii || "").trim();
    if (u) unitSet.add(u);
  }

  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const availableUnits = Array.from(unitSet).sort((a, b) => a.localeCompare(b, "id"));

  const filtered = params.allRows.filter((r) => {
    if (filterYear && Number(r.tahun) !== filterYear) return false;
    if (filterUnit && String(r.unit_es_ii || "").trim() !== filterUnit) return false;
    if (filterStatus && r.status !== filterStatus) return false;
    return true;
  });

  // Hitung distribusi 7 status
  const statusCounts: Record<Kp4Status, number> = {
    draft: 0,
    menunggu_ttd_pengusul: 0,
    menunggu_review_atasan: 0,
    dikembalikan_perbaikan: 0,
    menunggu_ttd_atasan: 0,
    disetujui: 0,
    selesai: 0,
  };

  let sudahSelesaiCount = 0;
  let dalamProsesCount = 0;
  let belumDiprosesCount = 0;

  const perUnitMap = new Map<
    string,
    { unit: string; total: number; selesai: number; dalamProses: number; belumDiproses: number }
  >();

  const monthly = MONTH_LABELS.map((label, idx) => ({
    monthIndex: idx,
    label,
    total: 0,
    selesai: 0,
  }));

  const unitsWithSubmittedKp4 = new Set<string>();

  for (const r of filtered) {
    const st: Kp4Status = isKp4Status(r.status) ? r.status : "draft";
    statusCounts[st] += 1;

    const grp = KP4_STATUS_META[st].completionGroup;
    if (grp === "sudah_selesai") sudahSelesaiCount += 1;
    else if (grp === "dalam_proses") dalamProsesCount += 1;
    else belumDiprosesCount += 1;

    const unitName = String(r.unit_es_ii || "Unit Tidak Diketahui").trim() || "Unit Tidak Diketahui";
    const entry = perUnitMap.get(unitName) || {
      unit: unitName,
      total: 0,
      selesai: 0,
      dalamProses: 0,
      belumDiproses: 0,
    };
    entry.total += 1;
    if (grp === "sudah_selesai") entry.selesai += 1;
    else if (grp === "dalam_proses") entry.dalamProses += 1;
    else entry.belumDiproses += 1;
    perUnitMap.set(unitName, entry);

    if (KP4_UNIT_SUBMITTED_STATUSES.has(st)) {
      unitsWithSubmittedKp4.add(unitName);
    }

    const refDate = new Date(r.submitted_at || r.created_at);
    if (!Number.isNaN(refDate.getTime())) {
      const mIdx = refDate.getUTCMonth();
      if (mIdx >= 0 && mIdx < 12) {
        monthly[mIdx].total += 1;
        if (grp === "sudah_selesai") monthly[mIdx].selesai += 1;
      }
    }
  }

  // Hitung Pie Chart Unit Kerja (jika filterUnit aktif -> populasi 1 unit tersebut; jika tidak -> seluruh master unit)
  const unitUniverse = filterUnit ? [filterUnit] : availableUnits;
  const totalUnitKerja = unitUniverse.length;
  const unitSudahKp4 = unitUniverse.filter((u) => unitsWithSubmittedKp4.has(u)).length;
  const unitBelumKp4 = Math.max(0, totalUnitKerja - unitSudahKp4);
  const persentaseUnitKp4 = roundPct(unitSudahKp4, totalUnitKerja);

  const totalPengajuan = filtered.length;
  const persentasePenyelesaian = roundPct(sudahSelesaiCount, totalPengajuan);

  const statusDistribution = KP4_STATUSES.map((st) => ({
    status: st,
    label: KP4_STATUS_META[st].label,
    shortLabel: KP4_STATUS_META[st].shortLabel,
    count: statusCounts[st],
    percent: roundPct(statusCounts[st], totalPengajuan),
    color: KP4_STATUS_META[st].color,
  }));

  const perUnitCounts = Array.from(perUnitMap.values()).sort(
    (a, b) => b.total - a.total || a.unit.localeCompare(b.unit, "id")
  );

  const sortedRows = [...filtered].sort((a, b) => {
    const da = new Date(a.submitted_at || a.created_at).getTime();
    const db = new Date(b.submitted_at || b.created_at).getTime();
    return db - da;
  });

  return {
    filters: {
      tahun: filterYear,
      unit: filterUnit,
      status: filterStatus,
    },
    summary: {
      totalPengajuan,
      dalamProses: dalamProsesCount,
      disetujui: statusCounts.disetujui,
      selesai: statusCounts.selesai,
      dikembalikan: statusCounts.dikembalikan_perbaikan,
      draft: statusCounts.draft,
      menungguTtdPengusul: statusCounts.menunggu_ttd_pengusul,
      menungguReviewAtasan: statusCounts.menunggu_review_atasan,
      menungguTtdAtasan: statusCounts.menunggu_ttd_atasan,
      persentasePenyelesaian,
      totalUnitKerja,
      unitSudahKp4,
      unitBelumKp4,
      persentaseUnitKp4,
    },
    unitCompletionPie: [
      {
        key: "sudah_kp4",
        label: "Unit Sudah Melakukan KP4",
        count: unitSudahKp4,
        percent: persentaseUnitKp4,
        color: "#10b981",
      },
      {
        key: "belum_kp4",
        label: "Unit Belum Melakukan KP4",
        count: unitBelumKp4,
        percent: roundPct(unitBelumKp4, totalUnitKerja),
        color: "#f59e0b",
      },
    ],
    statusDistribution,
    perUnitCounts,
    monthlyTrend: monthly,
    completionBreakdown: [
      {
        key: "sudah_selesai",
        label: "Sudah Selesai (Disetujui / Selesai)",
        count: sudahSelesaiCount,
        percent: roundPct(sudahSelesaiCount, totalPengajuan),
        color: "#10b981",
      },
      {
        key: "dalam_proses",
        label: "Masih Dalam Proses (Review / Perbaikan / TTD Atasan)",
        count: dalamProsesCount,
        percent: roundPct(dalamProsesCount, totalPengajuan),
        color: "#f59e0b",
      },
      {
        key: "belum_diproses",
        label: "Belum Diproses (Draft / Menunggu TTD Pengusul)",
        count: belumDiprosesCount,
        percent: roundPct(belumDiprosesCount, totalPengajuan),
        color: "#64748b",
      },
    ],
    availableYears,
    availableUnits,
    monitoringRows: sortedRows,
    recentRows: sortedRows.slice(0, 8),
  };
}

/**
 * Mencegah Excel / CSV Formula Injection (DDE / =cmd|...) pada seluruh sel ekspor.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const s = String(value ?? "").trim();
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export function buildKp4ExportRows(rows: Kp4DashboardRow[]): Array<Record<string, string | number>> {
  return rows.map((r, idx) => {
    const supporting = extractKp4CollectedDriveLinks(r);
    const supportingSummary =
      supporting.length > 0
        ? supporting.map((item) => `${item.shortLabel}: ${item.url}`).join(" | ")
        : "-";
    return {
      No: idx + 1,
      Nama: sanitizeSpreadsheetCell(r.nama_lengkap),
      NIP: sanitizeSpreadsheetCell(r.nip),
      NIK: sanitizeSpreadsheetCell(r.nik_identitas || "-"),
      "Unit Kerja": sanitizeSpreadsheetCell(r.unit_es_ii || "-"),
      Jabatan: sanitizeSpreadsheetCell(r.jabatan || "-"),
      Kategori: sanitizeSpreadsheetCell(r.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip"),
      Tahun: r.tahun,
      "Perubahan Data": r.ada_perubahan_data ? "Ada Perubahan" : "Tidak Ada Perubahan",
      "Link Google Drive KP4 Lama": sanitizeSpreadsheetCell(r.link_kp4_lama || "-"),
      "Link Berkas Pendukung (GDrive)": sanitizeSpreadsheetCell(supportingSummary),
      "Atasan Penandatangan": sanitizeSpreadsheetCell(
        r.atasan_nama ? `${r.atasan_nama} (${r.atasan_nip || "-"})` : "-"
      ),
      "Status Pengajuan": sanitizeSpreadsheetCell(KP4_STATUS_META[r.status]?.label || r.status),
      "Tanggal Pengajuan": sanitizeSpreadsheetCell(
        r.submitted_at || r.created_at
          ? new Date(r.submitted_at || r.created_at).toLocaleDateString("id-ID")
          : "-"
      ),
      "Status Dokumen Final": KP4_FINAL_DOC_STATUSES.has(r.status) ? "Tersedia" : "Belum Selesai",
    };
  });
}

export function buildKp4ExcelBuffer(params: {
  rows: Kp4DashboardRow[];
  tahun: number | null;
  unit: string | null;
}): Buffer {
  const wb = XLSX.utils.book_new();
  const exportData = buildKp4ExportRows(params.rows);

  const metaRows: Array<Array<string | number>> = [
    ["LAPORAN MONITORING PENGAJUAN KP4 — SI-LAYAKA UNIVERSITAS DIPONEGORO"],
    ["Tahun Filter", params.tahun ? String(params.tahun) : "Semua Tahun"],
    ["Unit Kerja Filter", params.unit || "Semua Unit Kerja"],
    ["Total Data", exportData.length],
    ["Tanggal Ekspor", new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })],
    [],
  ];

  const headers = [
    "No",
    "Nama",
    "NIP",
    "NIK",
    "Unit Kerja",
    "Jabatan",
    "Kategori",
    "Tahun",
    "Perubahan Data",
    "Link Google Drive KP4 Lama",
    "Link Berkas Pendukung (GDrive)",
    "Atasan Penandatangan",
    "Status Pengajuan",
    "Tanggal Pengajuan",
    "Status Dokumen Final",
  ];

  const dataMatrix = exportData.map((item) => headers.map((h) => item[h] ?? ""));
  const sheet = XLSX.utils.aoa_to_sheet([...metaRows, headers, ...dataMatrix]);

  sheet["!cols"] = [
    { wch: 5 },
    { wch: 30 },
    { wch: 24 },
    { wch: 20 },
    { wch: 32 },
    { wch: 26 },
    { wch: 20 },
    { wch: 8 },
    { wch: 20 },
    { wch: 46 },
    { wch: 56 },
    { wch: 34 },
    { wch: 28 },
    { wch: 18 },
    { wch: 18 },
  ];

  XLSX.utils.book_append_sheet(wb, sheet, "Monitoring KP4");
  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return out;
}

export function buildKp4CsvBuffer(params: {
  rows: Kp4DashboardRow[];
  tahun: number | null;
  unit: string | null;
}): Buffer {
  const exportData = buildKp4ExportRows(params.rows);
  const headers = [
    "No",
    "Nama",
    "NIP",
    "NIK",
    "Unit Kerja",
    "Jabatan",
    "Kategori",
    "Tahun",
    "Perubahan Data",
    "Link Google Drive KP4 Lama",
    "Link Berkas Pendukung (GDrive)",
    "Atasan Penandatangan",
    "Status Pengajuan",
    "Tanggal Pengajuan",
    "Status Dokumen Final",
  ];

  const csvCell = (val: unknown) => {
    const s = sanitizeSpreadsheetCell(val).replace(/"/g, '""');
    return `"${s}"`;
  };

  const lines: string[] = [
    csvCell("LAPORAN MONITORING PENGAJUAN KP4 — SI-LAYAKA UNDIP"),
    `${csvCell("Tahun")},${csvCell(params.tahun ? String(params.tahun) : "Semua Tahun")}`,
    `${csvCell("Unit Kerja")},${csvCell(params.unit || "Semua Unit Kerja")}`,
    "",
    headers.map(csvCell).join(","),
    ...exportData.map((row) => headers.map((h) => csvCell(row[h])).join(",")),
  ];

  return Buffer.from("\uFEFF" + lines.join("\r\n"), "utf8");
}
