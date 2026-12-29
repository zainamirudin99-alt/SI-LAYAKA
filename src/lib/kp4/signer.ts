import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataUtamaEmployee } from "./constants";
import { logKp4Activity } from "./db";

export type Kp4EmployeeCategory = "TENDIK" | "DOSEN";
export type Kp4EmployeeTier =
  | "TENDIK_STAFF"
  | "TENDIK_SUPERVISOR"
  | "TENDIK_MANAJER"
  | "DOSEN_BIASA"
  | "DOSEN_KAPRODI"
  | "DOSEN_DEKAN";

export interface Kp4SignerInfo {
  nip: string;
  nama_lengkap: string;
  jabatan: string;
  tutam: string;
  unit_kerja: string;
  unit_es_ii: string;
  level: string;
  source:
    | "atasan_langsung_tendik"
    | "atasan_langsung_dosen"
    | "atasan_langsung"
    | "pimpinan";
}

export interface Kp4SignerResolution {
  ok: boolean;
  code: "OK" | "NOT_FOUND" | "AMBIGUOUS" | "MISSING_ORG_UNIT";
  message: string;
  employeeCategory: Kp4EmployeeCategory;
  employeeTier: Kp4EmployeeTier;
  targetRoleLabel: string;
  signer: Kp4SignerInfo | null;
  candidates: Kp4SignerInfo[];
}

export interface AtasanTendikRow {
  nip: string;
  nama_lengkap: string;
  jabatan?: string | null;
  jabatan_level?: string | null;
  unit_es_ii?: string | null;
  unit_kerja?: string | null;
  unit_norm?: string | null;
  detail_tutam?: string | null;
  aktif?: boolean | null;
}

export interface AtasanDosenRow {
  nip: string;
  nama_lengkap: string;
  jabatan?: string | null;
  jabatan_level?: string | null;
  unit_es_ii?: string | null;
  prodi?: string | null;
  prodi_norm?: string | null;
  detail_tutam?: string | null;
  aktif?: boolean | null;
}

export interface AtasanLangsungRow {
  nip: string;
  nama_lengkap: string;
  jenis_peg?: string | null;
  jabatan?: string | null;
  unit_es_ii?: string | null;
  unit_es_ii_norm?: string | null;
  unit_es_iii?: string | null;
  unit_es_iii_norm?: string | null;
  prodi?: string | null;
  prodi_norm?: string | null;
  detail_tutam?: string | null;
  aktif?: boolean | null;
}

export interface PimpinanRow {
  nama_pimpinan?: string | null;
  kategori_pimpinan?: string | null;
  unit_es_ii?: string | null;
}

export interface SignerMasterDatasets {
  tendikRows: AtasanTendikRow[];
  dosenRows: AtasanDosenRow[];
  atasanRows: AtasanLangsungRow[];
  pimpinanRows: PimpinanRow[];
  dataUtamaLookup?: Array<{
    nip: string;
    nama_lengkap?: string | null;
    nama?: string | null;
    jabatan?: string | null;
    unit_es_ii?: string | null;
  }>;
}

function cleanNipKey(raw: unknown): string {
  return String(raw || "").trim().replace(/\s+/g, "");
}

export function normalizeKp4OrgKey(raw: unknown): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\b(sub\s*bagian|subbagian|subbag|bagian|bidang|seksi|departemen|program\s*studi|prodi|jurusan|unit\s*kerja)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeExactText(raw: unknown): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeNameForMatch(raw: unknown): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\b(prof|dr|drs|dra|ir|h|hj|s\.?[a-z]+|m\.?[a-z]+|ph\.?d|sp\.?[a-z]+|a\.?md|sh|se|st|ssi|skm|skep|spsi|ns|apt|mm|mt|ms|msi|mhum|mkes|mpd|mh|kom|eng|nat|rer|tech)\b\.?/gi, " ")
    .replace(/[^a-z]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSupervisorRoleText(text: string): boolean {
  const s = normalizeExactText(text);
  return /\bsupervisor\b/.test(s);
}

function isManajerRoleText(text: string): boolean {
  const s = normalizeExactText(text);
  return /\bmanajer\b/.test(s) && !/\bwakil\s+manajer\b/.test(s);
}

function isKaprodiRoleText(text: string): boolean {
  const s = normalizeExactText(text);
  return (
    /\bketua\s+program\s+studi\b/.test(s) ||
    /\bketua\s+prodi\b/.test(s) ||
    /\bkaprodi\b/.test(s) ||
    /\bkps\b/.test(s)
  );
}

function isDekanRoleText(text: string): boolean {
  const s = normalizeExactText(text);
  return /\bdekan\b/.test(s) && !/\bwakil\s+dekan\b/.test(s) && !/\bplh\b/.test(s);
}

function isRektorRoleText(text: string): boolean {
  const s = normalizeExactText(text);
  return /\brektor\b/.test(s) && !/\bwakil\s+rektor\b/.test(s) && !/\bsekretaris\s+rektor\b/.test(s);
}

function classifyManajerLeaderRole(text: string): "WAKIL_DIREKTUR" | "DIREKTUR" | "KEPALA" | "DEKAN" | null {
  const s = normalizeExactText(text);
  if (!s) return null;
  if (/\bwakil\s+direktur\b/.test(s)) return "WAKIL_DIREKTUR";
  if (/\bdirektur\b/.test(s) && !/\bwakil\s+direktur\b/.test(s)) return "DIREKTUR";
  if (/\bdekan\b/.test(s) && !/\bwakil\s+dekan\b/.test(s)) return "DEKAN";
  if (
    /\bkepala\b/.test(s) &&
    !/\bwakil\s+kepala\b/.test(s) &&
    !/\bkepala\s+sub\b/.test(s) &&
    !/\bkepala\s+seksi\b/.test(s) &&
    !/\bkepala\s+lab/.test(s) &&
    !/\bkepala\s+laboratorium\b/.test(s)
  ) {
    return "KEPALA";
  }
  return null;
}

export function detectEmployeeCategory(emp: DataUtamaEmployee): Kp4EmployeeCategory {
  const jenis = normalizeExactText(emp.jenis_peg || "");
  // Cek Tendik / Tenaga Kependidikan LEBIH DULU agar kata "kependidikan" tidak pernah
  // salah cocok sebagai substring "pendidik" (Dosen).
  if (/\b(tendik|kependidikan|tenaga\s+kependidikan)\b/.test(jenis) || jenis === "02") {
    return "TENDIK";
  }
  if (/\b(dosen|pendidik|tenaga\s+pendidik|tenaga\s+pengajar)\b/.test(jenis) || jenis === "01") {
    return "DOSEN";
  }

  const statusKep = normalizeExactText(emp.status_kepegawaian || "");
  if (/\b(tendik|kependidikan)\b/.test(statusKep)) {
    return "TENDIK";
  }
  if (/\b(dosen)\b/.test(statusKep)) {
    return "DOSEN";
  }

  const jab = normalizeExactText(emp.jabatan || "");
  if (
    /\b(dosen|lektor|asisten ahli|guru besar|profesor|tenaga pengajar)\b/.test(jab)
  ) {
    return "DOSEN";
  }
  return "TENDIK";
}

function getTopLevelOrgType(unitEs2Raw: string): string {
  const s = normalizeExactText(unitEs2Raw);
  if (!s) return "";
  if (/^(fakultas|sekolah)\b/.test(s)) return "fakultas";
  if (/^direktorat\b/.test(s)) return "direktorat";
  if (/^biro\b/.test(s)) return "biro";
  if (/^lembaga\b/.test(s)) return "lembaga";
  if (/^upt\b/.test(s)) return "upt";
  return "";
}

function isValidOrgValue(raw: string): boolean {
  const s = normalizeExactText(raw);
  return Boolean(s && s !== "tidak ada" && s !== "belum diisi" && s !== "kosong");
}

export function isGenericAtasanRoleLabel(raw: unknown): boolean {
  const s = normalizeExactText(raw);
  if (!s) return true;
  return (
    s === "supervisor" ||
    s === "manajer" ||
    s === "ketua program studi" ||
    s === "ketua prodi" ||
    s === "kaprodi" ||
    s === "dekan" ||
    s === "wakil dekan" ||
    s === "direktur" ||
    s === "wakil direktur" ||
    s === "kepala" ||
    s === "atasan langsung" ||
    s === "atasan dosen" ||
    s === "pimpinan" ||
    s === "tendik" ||
    s === "dosen"
  );
}

function pickMoreSpecificDetailTutam(current: string, incoming: string): string {
  const cur = String(current || "").trim();
  const inc = String(incoming || "").trim();
  if (!inc || !isValidOrgValue(inc)) return cur;
  if (!cur || !isValidOrgValue(cur)) return inc;
  const curGeneric = isGenericAtasanRoleLabel(cur);
  const incGeneric = isGenericAtasanRoleLabel(inc);
  if (curGeneric && !incGeneric) return inc;
  if (!curGeneric && incGeneric) return cur;
  return inc.length > cur.length ? inc : cur;
}

function buildBestDetailTutamByNipMap(
  datasets: Pick<SignerMasterDatasets, "tendikRows" | "dosenRows" | "atasanRows">,
  preferredUnitEs2?: string | null
): Map<string, string> {
  const sameUnitMap = new Map<string, string>();
  const globalMap = new Map<string, string>();

  const register = (
    rawNip: unknown,
    rawDetail: unknown,
    rowUnitEs2: unknown,
    aktif?: boolean | null
  ) => {
    if (aktif === false) return;
    const nip = cleanNipKey(rawNip);
    const detail = String(rawDetail || "").trim();
    if (!nip || !detail || !isValidOrgValue(detail)) return;

    globalMap.set(nip, pickMoreSpecificDetailTutam(globalMap.get(nip) || "", detail));
    if (preferredUnitEs2 && unitEs2MatchesStrict(String(rowUnitEs2 || ""), preferredUnitEs2)) {
      sameUnitMap.set(nip, pickMoreSpecificDetailTutam(sameUnitMap.get(nip) || "", detail));
    }
  };

  // Prioritaskan kolom detail_tutam dari tabel master atasan_langsung, lalu tendik & dosen
  for (const r of datasets.atasanRows || []) {
    register(r.nip, r.detail_tutam, r.unit_es_ii_norm || r.unit_es_ii, r.aktif);
  }
  for (const r of datasets.tendikRows || []) {
    register(r.nip, r.detail_tutam, r.unit_es_ii, r.aktif);
  }
  for (const r of datasets.dosenRows || []) {
    register(r.nip, r.detail_tutam, r.unit_es_ii, r.aktif);
  }

  const merged = new Map<string, string>(globalMap);
  for (const [nip, sameUnitDetail] of sameUnitMap.entries()) {
    const existing = merged.get(nip) || "";
    if (!isGenericAtasanRoleLabel(sameUnitDetail) || isGenericAtasanRoleLabel(existing)) {
      merged.set(nip, sameUnitDetail);
    }
  }
  return merged;
}

/**
 * Menentukan Nama Tugas Tambahan (Tutam) resmi atasan langsung untuk mengisi
 * placeholder {{pimpinan_unit_kerja}} pada dokumen KP4.
 * Prioritas: detail_tutam spesifik (nama tutam lengkap) -> detail_tutam/jabatan generik
 * digabung unit kerja -> fallback.
 */
function resolveAtasanTutamLabel(params: {
  detailTutam?: string | null;
  jabatan?: string | null;
  unitContext?: string | null;
  fallback: string;
}): string {
  const detail = String(params.detailTutam || "").trim();
  const unit = String(params.unitContext || "").trim();
  if (detail && isValidOrgValue(detail)) {
    if (isGenericAtasanRoleLabel(detail) && unit && isValidOrgValue(unit)) {
      return `${detail} ${unit}`.trim();
    }
    return detail;
  }
  const jab = String(params.jabatan || "").trim();
  if (jab && isValidOrgValue(jab)) {
    if (isGenericAtasanRoleLabel(jab) && unit && isValidOrgValue(unit)) {
      return `${jab} ${unit}`.trim();
    }
    return jab;
  }
  if (unit && isValidOrgValue(unit) && params.fallback !== "Rektor") {
    return `${params.fallback} ${unit}`.trim();
  }
  return params.fallback;
}

function isTendikRowLevel(
  row: Pick<AtasanTendikRow, "jabatan_level" | "jabatan" | "detail_tutam">,
  expected: "SUPERVISOR" | "MANAJER"
): boolean {
  const lvl = String(row.jabatan_level || "").trim().toUpperCase();
  if (lvl === expected) return true;
  if (lvl && lvl !== expected) return false;
  const combined = `${row.jabatan || ""} ${row.detail_tutam || ""}`;
  return expected === "SUPERVISOR" ? isSupervisorRoleText(combined) : isManajerRoleText(combined);
}

function unitMatchesStrict(candidateUnit: string, targetUnit: string): boolean {
  const a = normalizeKp4OrgKey(candidateUnit);
  const b = normalizeKp4OrgKey(targetUnit);
  if (!a || !b) return false;
  return a === b;
}

function unitEs2MatchesStrict(candidateEs2: string, empEs2: string): boolean {
  const a = normalizeKp4OrgKey(candidateEs2);
  const b = normalizeKp4OrgKey(empEs2);
  if (!a || !b) return false;
  return a === b;
}

function dedupeCandidates(list: Kp4SignerInfo[]): Kp4SignerInfo[] {
  const map = new Map<string, Kp4SignerInfo>();
  for (const item of list) {
    const key = cleanNipKey(item.nip);
    if (!key) continue;
    const normalizedItem: Kp4SignerInfo = { ...item, nip: key };
    const existing = map.get(key);
    if (!existing) {
      map.set(key, normalizedItem);
      continue;
    }
    const existingTutam = String(existing.tutam || existing.jabatan || "").trim();
    const incomingTutam = String(normalizedItem.tutam || normalizedItem.jabatan || "").trim();
    const bestTutam = pickMoreSpecificDetailTutam(existingTutam, incomingTutam);
    if (bestTutam !== existingTutam) {
      map.set(key, {
        ...existing,
        jabatan: bestTutam,
        tutam: bestTutam,
        unit_kerja:
          normalizedItem.unit_kerja && normalizedItem.unit_kerja !== "-"
            ? normalizedItem.unit_kerja
            : existing.unit_kerja,
      });
    }
  }
  return Array.from(map.values());
}

function finalizeCandidates(params: {
  candidates: Kp4SignerInfo[];
  employeeCategory: Kp4EmployeeCategory;
  employeeTier: Kp4EmployeeTier;
  targetRoleLabel: string;
  unitContextLabel: string;
}): Kp4SignerResolution {
  const unique = dedupeCandidates(params.candidates);
  if (unique.length === 1) {
    return {
      ok: true,
      code: "OK",
      message: `Penandatangan KP4 berhasil ditentukan: ${unique[0].nama_lengkap} (${unique[0].jabatan}).`,
      employeeCategory: params.employeeCategory,
      employeeTier: params.employeeTier,
      targetRoleLabel: params.targetRoleLabel,
      signer: unique[0],
      candidates: unique,
    };
  }
  if (unique.length > 1) {
    return {
      ok: false,
      code: "AMBIGUOUS",
      message: `Ditemukan lebih dari satu kandidat ${params.targetRoleLabel} pada unit kerja "${params.unitContextLabel}" (${unique
        .map((c) => c.nama_lengkap)
        .join(", ")}). Pengajuan diblokir agar tidak salah penandatangan — hubungi Admin Kepegawaian untuk memperjelas data Atasan Langsung.`,
      employeeCategory: params.employeeCategory,
      employeeTier: params.employeeTier,
      targetRoleLabel: params.targetRoleLabel,
      signer: null,
      candidates: unique,
    };
  }
  return {
    ok: false,
    code: "NOT_FOUND",
    message: `Data ${params.targetRoleLabel} untuk unit kerja "${params.unitContextLabel}" tidak ditemukan pada tabel Atasan Langsung. Pengajuan KP4 tidak dapat dikirim sebelum data atasan pada unit kerja yang sesuai dilengkapi oleh Admin.`,
    employeeCategory: params.employeeCategory,
    employeeTier: params.employeeTier,
    targetRoleLabel: params.targetRoleLabel,
    signer: null,
    candidates: [],
  };
}

function detectEmployeeTier(
  emp: DataUtamaEmployee,
  category: Kp4EmployeeCategory,
  datasets: SignerMasterDatasets
): Kp4EmployeeTier {
  const selfNip = cleanNipKey(emp.nip);
  const selfJab = String(emp.jabatan || "");

  const selfTendik = datasets.tendikRows.filter(
    (r) => r.aktif !== false && cleanNipKey(r.nip) === selfNip
  );
  const selfDosen = datasets.dosenRows.filter(
    (r) => r.aktif !== false && cleanNipKey(r.nip) === selfNip
  );
  const selfAtasan = datasets.atasanRows.filter(
    (r) => r.aktif !== false && cleanNipKey(r.nip) === selfNip
  );

  const combinedTitles = [
    selfJab,
    ...selfTendik.map((r) => `${r.jabatan_level || ""} ${r.jabatan || ""} ${r.detail_tutam || ""}`),
    ...selfDosen.map((r) => `${r.jabatan_level || ""} ${r.jabatan || ""} ${r.detail_tutam || ""}`),
    ...selfAtasan.map((r) => `${r.detail_tutam || ""} ${r.jabatan || ""}`),
  ];

  if (category === "DOSEN") {
    const isDekanByMaster =
      combinedTitles.some((t) => isDekanRoleText(t)) ||
      datasets.pimpinanRows.some(
        (p) =>
          isDekanRoleText(String(p.kategori_pimpinan || "")) &&
          normalizeNameForMatch(p.nama_pimpinan || "") ===
            normalizeNameForMatch(emp.nama_lengkap || emp.nama || "") &&
          unitEs2MatchesStrict(String(p.unit_es_ii || ""), String(emp.unit_es_ii || ""))
      );
    if (isDekanByMaster) return "DOSEN_DEKAN";

    const isKaprodi =
      selfDosen.some((r) => String(r.jabatan_level || "").toUpperCase() === "KETUA_PRODI") ||
      combinedTitles.some((t) => isKaprodiRoleText(t));
    if (isKaprodi) return "DOSEN_KAPRODI";

    return "DOSEN_BIASA";
  }

  // TENDIK
  const isManajer =
    selfTendik.some((r) => String(r.jabatan_level || "").toUpperCase() === "MANAJER") ||
    combinedTitles.some((t) => isManajerRoleText(t));
  if (isManajer) return "TENDIK_MANAJER";

  const isSupervisor =
    selfTendik.some((r) => String(r.jabatan_level || "").toUpperCase() === "SUPERVISOR") ||
    combinedTitles.some((t) => isSupervisorRoleText(t));
  if (isSupervisor) return "TENDIK_SUPERVISOR";

  return "TENDIK_STAFF";
}

function resolvePimpinanCandidateWithNip(
  pimpinanRow: PimpinanRow,
  datasets: SignerMasterDatasets,
  expectedUnitEs2: string | null,
  levelLabel: string
): Kp4SignerInfo | null {
  const targetName = normalizeNameForMatch(pimpinanRow.nama_pimpinan || "");
  if (!targetName) return null;

  // 1. Cari di atasan_langsung terlebih dahulu
  const matchedAtasan = datasets.atasanRows.find((r) => {
    if (r.aktif === false) return false;
    if (normalizeNameForMatch(r.nama_lengkap) !== targetName) return false;
    if (expectedUnitEs2 && r.unit_es_ii && !unitEs2MatchesStrict(r.unit_es_ii, expectedUnitEs2)) {
      return false;
    }
    return Boolean(cleanNipKey(r.nip));
  });
  if (matchedAtasan) {
    const unitCtx = String(pimpinanRow.unit_es_ii || matchedAtasan.unit_es_ii || "").trim();
    const tutamLabel = resolveAtasanTutamLabel({
      detailTutam: matchedAtasan.detail_tutam,
      jabatan: pimpinanRow.kategori_pimpinan || matchedAtasan.jabatan,
      unitContext: unitCtx,
      fallback: levelLabel,
    });
    return {
      nip: cleanNipKey(matchedAtasan.nip),
      nama_lengkap: String(matchedAtasan.nama_lengkap || pimpinanRow.nama_pimpinan || "").trim(),
      jabatan: tutamLabel,
      tutam: tutamLabel,
      unit_kerja: unitCtx,
      unit_es_ii: unitCtx,
      level: levelLabel,
      source: "pimpinan",
    };
  }

  // 2. Cari di data_utama
  const lookupList = datasets.dataUtamaLookup || [];
  const matchedEmp = lookupList.find((e) => {
    const n1 = normalizeNameForMatch(e.nama_lengkap || "");
    const n2 = normalizeNameForMatch(e.nama || "");
    if (n1 !== targetName && n2 !== targetName) return false;
    if (expectedUnitEs2 && e.unit_es_ii && !unitEs2MatchesStrict(e.unit_es_ii, expectedUnitEs2)) {
      return false;
    }
    return Boolean(cleanNipKey(e.nip));
  });
  if (matchedEmp) {
    const unitCtx = String(pimpinanRow.unit_es_ii || matchedEmp.unit_es_ii || "").trim();
    const tutamLabel = resolveAtasanTutamLabel({
      detailTutam: null,
      jabatan: pimpinanRow.kategori_pimpinan || matchedEmp.jabatan,
      unitContext: unitCtx,
      fallback: levelLabel,
    });
    return {
      nip: cleanNipKey(matchedEmp.nip),
      nama_lengkap: String(matchedEmp.nama_lengkap || pimpinanRow.nama_pimpinan || "").trim(),
      jabatan: tutamLabel,
      tutam: tutamLabel,
      unit_kerja: unitCtx,
      unit_es_ii: unitCtx,
      level: levelLabel,
      source: "pimpinan",
    };
  }

  return null;
}

/**
 * Pure deterministic resolver untuk seluruh 6 skenario penentuan atasan KP4
 * (Tendik Staff, Supervisor, Manajer; Dosen, Kaprodi, Dekan).
 * Ketat berdasarkan kesesuaian unit kerja / prodi / fakultas — tidak pernah lintas unit.
 */
export function resolveKp4SignerFromData(
  emp: DataUtamaEmployee,
  datasets: SignerMasterDatasets
): Kp4SignerResolution {
  const selfNip = cleanNipKey(emp.nip);
  const category = detectEmployeeCategory(emp);
  const tier = detectEmployeeTier(emp, category, datasets);

  const empEs2 = String(emp.unit_es_ii || "").trim();
  const empEs3 = String(emp.unit_es_iii || "").trim();
  const empEs4 = String(emp.unit_es_iv || "").trim();

  // =========================================================================
  // 1. TENDIK — STAFF (non-pejabat) -> SUPERVISOR (match unit_es_ii + unit_es_iv),
  //    fallback MANAJER unit kerja yang sama jika unit tidak memiliki Supervisor.
  // =========================================================================
  if (tier === "TENDIK_STAFF") {
    const targetRoleLabel = "Supervisor";
    const hasEs4 = isValidOrgValue(empEs4);
    const hasEs3 = isValidOrgValue(empEs3);
    if (!empEs2 || (!hasEs4 && !hasEs3)) {
      return {
        ok: false,
        code: "MISSING_ORG_UNIT",
        message:
          "Data Unit Kerja II dan/atau Unit Kerja IV Anda pada Data Utama belum lengkap sehingga Supervisor tidak dapat ditentukan secara akurat. Hubungi Admin Kepegawaian.",
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        signer: null,
        candidates: [],
      };
    }

    const empOrgType = getTopLevelOrgType(empEs2);
    const matchesEs2ForTendik = (rowEs2Raw: string | null | undefined, allowFacultyTutamHomebase: boolean): boolean => {
      const rowEs2 = String(rowEs2Raw || "").trim();
      if (!rowEs2) return allowFacultyTutamHomebase;
      if (unitEs2MatchesStrict(rowEs2, empEs2)) return true;
      // Izinkan khusus pejabat tugas tambahan ber-homebase Fakultas yang memimpin subbagian di Direktorat/Biro/UPT/Lembaga
      if (allowFacultyTutamHomebase && empOrgType && empOrgType !== "fakultas") {
        return getTopLevelOrgType(rowEs2) === "fakultas";
      }
      return false;
    };

    const findSupervisorFromTendik = (allowFacultyTutamHomebase: boolean): Kp4SignerInfo[] =>
      !hasEs4
        ? []
        : datasets.tendikRows
            .filter((r) => {
              if (r.aktif === false) return false;
              if (cleanNipKey(r.nip) === selfNip) return false;
              if (!isTendikRowLevel(r, "SUPERVISOR")) return false;
              const unitMatch = unitMatchesStrict(r.unit_norm || r.unit_kerja || "", empEs4);
              return unitMatch && matchesEs2ForTendik(r.unit_es_ii, allowFacultyTutamHomebase);
            })
            .map((r) => {
              const unitKerja = String(r.unit_kerja || empEs4).trim();
              const tutamLabel = resolveAtasanTutamLabel({
                detailTutam: r.detail_tutam,
                jabatan: r.jabatan,
                unitContext: unitKerja,
                fallback: "Supervisor",
              });
              return {
                nip: cleanNipKey(r.nip),
                nama_lengkap: String(r.nama_lengkap || "").trim(),
                jabatan: tutamLabel,
                tutam: tutamLabel,
                unit_kerja: unitKerja,
                unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
                level: "SUPERVISOR",
                source: "atasan_langsung_tendik" as const,
              };
            });

    let fromTendik = findSupervisorFromTendik(false);
    if (fromTendik.length === 0) {
      fromTendik = findSupervisorFromTendik(true);
    }

    if (fromTendik.length > 0) {
      return finalizeCandidates({
        candidates: fromTendik,
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        unitContextLabel: `${empEs4} (${empEs2})`,
      });
    }

    // Fallback 1: tabel atasan_langsung (Supervisor pada unit_es_ii + unit_es_iv yang sama)
    const fromAtasan: Kp4SignerInfo[] = !hasEs4
      ? []
      : datasets.atasanRows
          .filter((r) => {
            if (r.aktif === false) return false;
            if (cleanNipKey(r.nip) === selfNip) return false;
            const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
            if (!isSupervisorRoleText(roleText)) return false;
            const es2Match = unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2);
            if (!es2Match) return false;
            const subMatch =
              unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs4) ||
              unitMatchesStrict(r.unit_es_iii_norm || r.unit_es_iii || "", empEs4) ||
              normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs4));
            return subMatch;
          })
          .map((r) => {
            const unitKerja = String(r.prodi || r.unit_es_iii || empEs4).trim();
            const tutamLabel = resolveAtasanTutamLabel({
              detailTutam: r.detail_tutam,
              jabatan: r.jabatan,
              unitContext: unitKerja,
              fallback: "Supervisor",
            });
            return {
              nip: cleanNipKey(r.nip),
              nama_lengkap: String(r.nama_lengkap || "").trim(),
              jabatan: tutamLabel,
              tutam: tutamLabel,
              unit_kerja: unitKerja,
              unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
              level: "SUPERVISOR",
              source: "atasan_langsung" as const,
            };
          });

    if (fromAtasan.length > 0) {
      return finalizeCandidates({
        candidates: fromAtasan,
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        unitContextLabel: `${empEs4} (${empEs2})`,
      });
    }

    // Fallback 2: jika unit tidak memiliki Supervisor, cari Manajer pada unit_es_ii + (unit_es_iv / unit_es_iii) yang SAMA
    const findSameUnitManajer = (): Kp4SignerInfo[] => {
      const fromTendikMgr: Kp4SignerInfo[] = datasets.tendikRows
        .filter((r) => {
          if (r.aktif === false) return false;
          if (cleanNipKey(r.nip) === selfNip) return false;
          if (!isTendikRowLevel(r, "MANAJER")) return false;
          if (!r.unit_es_ii || !unitEs2MatchesStrict(r.unit_es_ii, empEs2)) return false;
          const rUnit = r.unit_norm || r.unit_kerja || "";
          return (
            (hasEs4 && unitMatchesStrict(rUnit, empEs4)) ||
            (hasEs3 && unitMatchesStrict(rUnit, empEs3))
          );
        })
        .map((r) => {
          const unitKerja = String(r.unit_kerja || empEs3 || empEs4).trim();
          const tutamLabel = resolveAtasanTutamLabel({
            detailTutam: r.detail_tutam,
            jabatan: r.jabatan,
            unitContext: unitKerja,
            fallback: "Manajer",
          });
          return {
            nip: cleanNipKey(r.nip),
            nama_lengkap: String(r.nama_lengkap || "").trim(),
            jabatan: tutamLabel,
            tutam: tutamLabel,
            unit_kerja: unitKerja,
            unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
            level: "MANAJER",
            source: "atasan_langsung_tendik" as const,
          };
        });

      if (fromTendikMgr.length > 0) return fromTendikMgr;

      return datasets.atasanRows
        .filter((r) => {
          if (r.aktif === false) return false;
          if (cleanNipKey(r.nip) === selfNip) return false;
          const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
          if (!isManajerRoleText(roleText)) return false;
          if (!unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2)) return false;
          return (
            (hasEs4 &&
              (unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs4) ||
                normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs4)))) ||
            (hasEs3 &&
              (unitMatchesStrict(r.unit_es_iii_norm || r.unit_es_iii || "", empEs3) ||
                unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs3) ||
                normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs3))))
          );
        })
        .map((r) => {
          const unitKerja = String(r.unit_es_iii || r.prodi || empEs3 || empEs4).trim();
          const tutamLabel = resolveAtasanTutamLabel({
            detailTutam: r.detail_tutam,
            jabatan: r.jabatan,
            unitContext: unitKerja,
            fallback: "Manajer",
          });
          return {
            nip: cleanNipKey(r.nip),
            nama_lengkap: String(r.nama_lengkap || "").trim(),
            jabatan: tutamLabel,
            tutam: tutamLabel,
            unit_kerja: unitKerja,
            unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
            level: "MANAJER",
            source: "atasan_langsung" as const,
          };
        });
    };

    const manajerFallback = findSameUnitManajer();
    if (manajerFallback.length > 0) {
      return finalizeCandidates({
        candidates: manajerFallback,
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel: "Manajer",
        unitContextLabel: `${hasEs4 ? empEs4 : empEs3} (${empEs2})`,
      });
    }

    return finalizeCandidates({
      candidates: [],
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: `${hasEs4 ? empEs4 : empEs3} (${empEs2})`,
    });
  }

  // =========================================================================
  // 2. TENDIK — SUPERVISOR -> MANAJER (match unit kerja yang sama)
  // =========================================================================
  if (tier === "TENDIK_SUPERVISOR") {
    const targetRoleLabel = "Manajer";
    if (!empEs2) {
      return {
        ok: false,
        code: "MISSING_ORG_UNIT",
        message: "Unit Kerja II Supervisor pada Data Utama kosong. Hubungi Admin Kepegawaian.",
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        signer: null,
        candidates: [],
      };
    }

    const matchManajerTendik = (requireSubUnit: boolean): Kp4SignerInfo[] =>
      datasets.tendikRows
        .filter((r) => {
          if (r.aktif === false) return false;
          if (cleanNipKey(r.nip) === selfNip) return false;
          if (String(r.jabatan_level || "").toUpperCase() !== "MANAJER") return false;
          if (!r.unit_es_ii || !unitEs2MatchesStrict(r.unit_es_ii, empEs2)) return false;
          if (!requireSubUnit) return true;
          const rUnit = r.unit_norm || r.unit_kerja || "";
          return (
            (empEs3 && unitMatchesStrict(rUnit, empEs3)) ||
            (empEs4 && unitMatchesStrict(rUnit, empEs4))
          );
        })
        .map((r) => {
          const unitKerja = String(r.unit_kerja || empEs3 || empEs2).trim();
          const tutamLabel = resolveAtasanTutamLabel({
            detailTutam: r.detail_tutam,
            jabatan: r.jabatan,
            unitContext: unitKerja,
            fallback: "Manajer",
          });
          return {
            nip: cleanNipKey(r.nip),
            nama_lengkap: String(r.nama_lengkap || "").trim(),
            jabatan: tutamLabel,
            tutam: tutamLabel,
            unit_kerja: unitKerja,
            unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
            level: "MANAJER",
            source: "atasan_langsung_tendik" as const,
          };
        });

    let candidates = matchManajerTendik(true);
    if (candidates.length === 0) {
      candidates = matchManajerTendik(false);
    }

    if (candidates.length === 0) {
      const matchManajerAtasan = (requireSubUnit: boolean): Kp4SignerInfo[] =>
        datasets.atasanRows
          .filter((r) => {
            if (r.aktif === false) return false;
            if (cleanNipKey(r.nip) === selfNip) return false;
            const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
            if (!isManajerRoleText(roleText)) return false;
            if (!unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2)) {
              return false;
            }
            if (!requireSubUnit) return true;
            return (
              (empEs3 &&
                (unitMatchesStrict(r.unit_es_iii_norm || r.unit_es_iii || "", empEs3) ||
                  unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs3) ||
                  normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs3)))) ||
              (empEs4 &&
                (unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs4) ||
                  normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs4))))
            );
          })
          .map((r) => {
            const unitKerja = String(r.unit_es_iii || r.prodi || r.unit_es_ii || empEs2).trim();
            const tutamLabel = resolveAtasanTutamLabel({
              detailTutam: r.detail_tutam,
              jabatan: r.jabatan,
              unitContext: unitKerja,
              fallback: "Manajer",
            });
            return {
              nip: cleanNipKey(r.nip),
              nama_lengkap: String(r.nama_lengkap || "").trim(),
              jabatan: tutamLabel,
              tutam: tutamLabel,
              unit_kerja: unitKerja,
              unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
              level: "MANAJER",
              source: "atasan_langsung" as const,
            };
          });

      candidates = matchManajerAtasan(true);
      if (candidates.length === 0) {
        candidates = matchManajerAtasan(false);
      }
    }

    return finalizeCandidates({
      candidates,
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: empEs3 ? `${empEs3} (${empEs2})` : empEs2,
    });
  }

  // =========================================================================
  // 3. TENDIK — MANAJER -> Wakil Direktur / Direktur / Kepala / Dekan (same unit_es_ii)
  // =========================================================================
  if (tier === "TENDIK_MANAJER") {
    const targetRoleLabel = "Pimpinan Unit (Wakil Direktur / Direktur / Kepala / Dekan)";
    if (!empEs2) {
      return {
        ok: false,
        code: "MISSING_ORG_UNIT",
        message: "Unit Kerja II Manajer pada Data Utama kosong. Hubungi Admin Kepegawaian.",
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        signer: null,
        candidates: [],
      };
    }

    // Kumpulkan pejabat pimpinan dari unit_es_ii yang SAMA
    const sameUnitLeaders: Array<{
      info: Kp4SignerInfo;
      roleKind: "WAKIL_DIREKTUR" | "DIREKTUR" | "KEPALA" | "DEKAN";
      subUnitMatched: boolean;
    }> = [];

    for (const r of datasets.atasanRows) {
      if (r.aktif === false) continue;
      if (cleanNipKey(r.nip) === selfNip) continue;
      if (!unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2)) continue;
      const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
      const roleKind = classifyManajerLeaderRole(roleText);
      if (!roleKind) continue;
      const subUnitMatched = Boolean(
        (empEs3 &&
          (unitMatchesStrict(r.unit_es_iii_norm || r.unit_es_iii || "", empEs3) ||
            normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs3)))) ||
          (empEs4 && normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs4)))
      );
      const unitKerja = String(r.unit_es_ii || empEs2).trim();
      const tutamLabel = resolveAtasanTutamLabel({
        detailTutam: r.detail_tutam,
        jabatan: r.jabatan,
        unitContext: unitKerja,
        fallback: roleKind,
      });
      sameUnitLeaders.push({
        roleKind,
        subUnitMatched,
        info: {
          nip: cleanNipKey(r.nip),
          nama_lengkap: String(r.nama_lengkap || "").trim(),
          jabatan: tutamLabel,
          tutam: tutamLabel,
          unit_kerja: unitKerja,
          unit_es_ii: unitKerja,
          level: roleKind,
          source: "atasan_langsung",
        },
      });
    }

    // Prioritas struktur organisasi unit yang sama:
    // 1. Jika ada Wakil Direktur yang cocok langsung dengan sub-unit/bidang Manajer -> pilih tersebut
    // 2. Jika tidak, pilih pimpinan puncak unit yang sama (Dekan untuk Fakultas, Direktur untuk Direktorat, Kepala untuk Biro/UPT/Lembaga, atau Wakil Direktur jika hanya ada 1)
    let chosen: Kp4SignerInfo[] = [];
    const matchedWadir = sameUnitLeaders.filter(
      (l) => l.roleKind === "WAKIL_DIREKTUR" && l.subUnitMatched
    );
    if (matchedWadir.length > 0) {
      chosen = matchedWadir.map((l) => l.info);
    } else {
      const topLeaders = sameUnitLeaders.filter(
        (l) => l.roleKind === "DEKAN" || l.roleKind === "DIREKTUR" || l.roleKind === "KEPALA"
      );
      if (topLeaders.length > 0) {
        chosen = topLeaders.map((l) => l.info);
      } else {
        chosen = sameUnitLeaders.map((l) => l.info);
      }
    }

    // Fallback tabel pimpinan untuk unit_es_ii yang sama
    if (chosen.length === 0) {
      for (const p of datasets.pimpinanRows) {
        if (!unitEs2MatchesStrict(String(p.unit_es_ii || ""), empEs2)) continue;
        const roleKind = classifyManajerLeaderRole(String(p.kategori_pimpinan || ""));
        if (!roleKind) continue;
        const resolved = resolvePimpinanCandidateWithNip(p, datasets, empEs2, roleKind);
        if (resolved && cleanNipKey(resolved.nip) !== selfNip) {
          chosen.push(resolved);
        }
      }
    }

    return finalizeCandidates({
      candidates: chosen,
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: empEs2,
    });
  }

  // =========================================================================
  // 4. DOSEN BIASA -> KETUA PROGRAM STUDI (match prodi + unit_es_ii)
  // =========================================================================
  if (tier === "DOSEN_BIASA") {
    const targetRoleLabel = "Ketua Program Studi (Kaprodi)";
    const targetProdi = empEs4 || empEs3;
    if (!empEs2 || !targetProdi) {
      return {
        ok: false,
        code: "MISSING_ORG_UNIT",
        message:
          "Data Fakultas (Unit Kerja II) dan Program Studi (Unit Kerja IV / III) Anda pada Data Utama belum lengkap sehingga Kaprodi tidak dapat ditentukan.",
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        signer: null,
        candidates: [],
      };
    }

    const fromDosen: Kp4SignerInfo[] = datasets.dosenRows
      .filter((r) => {
        if (r.aktif === false) return false;
        if (cleanNipKey(r.nip) === selfNip) return false;
        const prodiMatch =
          (empEs4 && unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs4)) ||
          (empEs3 && unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs3));
        const es2Match = r.unit_es_ii ? unitEs2MatchesStrict(r.unit_es_ii, empEs2) : false;
        return Boolean(prodiMatch && es2Match);
      })
      .map((r) => {
        const unitKerja = String(r.prodi || targetProdi).trim();
        const tutamLabel = resolveAtasanTutamLabel({
          detailTutam: r.detail_tutam,
          jabatan: r.jabatan,
          unitContext: unitKerja,
          fallback: "Ketua Program Studi",
        });
        return {
          nip: cleanNipKey(r.nip),
          nama_lengkap: String(r.nama_lengkap || "").trim(),
          jabatan: tutamLabel,
          tutam: tutamLabel,
          unit_kerja: unitKerja,
          unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
          level: "KETUA_PRODI",
          source: "atasan_langsung_dosen" as const,
        };
      });

    if (fromDosen.length > 0) {
      return finalizeCandidates({
        candidates: fromDosen,
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        unitContextLabel: `${targetProdi} (${empEs2})`,
      });
    }

    const fromAtasan: Kp4SignerInfo[] = datasets.atasanRows
      .filter((r) => {
        if (r.aktif === false) return false;
        if (cleanNipKey(r.nip) === selfNip) return false;
        const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
        if (!isKaprodiRoleText(roleText)) return false;
        if (!unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2)) return false;
        const prodiMatch =
          (empEs4 &&
            (unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs4) ||
              normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs4)))) ||
          (empEs3 &&
            (unitMatchesStrict(r.prodi_norm || r.prodi || "", empEs3) ||
              normalizeKp4OrgKey(roleText).includes(normalizeKp4OrgKey(empEs3))));
        return Boolean(prodiMatch);
      })
      .map((r) => {
        const unitKerja = String(r.prodi || targetProdi).trim();
        const tutamLabel = resolveAtasanTutamLabel({
          detailTutam: r.detail_tutam,
          jabatan: r.jabatan,
          unitContext: unitKerja,
          fallback: "Ketua Program Studi",
        });
        return {
          nip: cleanNipKey(r.nip),
          nama_lengkap: String(r.nama_lengkap || "").trim(),
          jabatan: tutamLabel,
          tutam: tutamLabel,
          unit_kerja: unitKerja,
          unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
          level: "KETUA_PRODI",
          source: "atasan_langsung" as const,
        };
      });

    return finalizeCandidates({
      candidates: fromAtasan,
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: `${targetProdi} (${empEs2})`,
    });
  }

  // =========================================================================
  // 5. KETUA PROGRAM STUDI -> DEKAN (match Fakultas / unit_es_ii)
  // =========================================================================
  if (tier === "DOSEN_KAPRODI") {
    const targetRoleLabel = "Dekan";
    if (!empEs2) {
      return {
        ok: false,
        code: "MISSING_ORG_UNIT",
        message: "Data Fakultas (Unit Kerja II) Ketua Program Studi kosong pada Data Utama.",
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        signer: null,
        candidates: [],
      };
    }

    const fromAtasan: Kp4SignerInfo[] = datasets.atasanRows
      .filter((r) => {
        if (r.aktif === false) return false;
        if (cleanNipKey(r.nip) === selfNip) return false;
        const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
        if (!isDekanRoleText(roleText)) return false;
        return unitEs2MatchesStrict(r.unit_es_ii_norm || r.unit_es_ii || "", empEs2);
      })
      .map((r) => {
        const unitKerja = String(r.unit_es_ii || empEs2).trim();
        const tutamLabel = resolveAtasanTutamLabel({
          detailTutam: r.detail_tutam,
          jabatan: r.jabatan,
          unitContext: unitKerja,
          fallback: "Dekan",
        });
        return {
          nip: cleanNipKey(r.nip),
          nama_lengkap: String(r.nama_lengkap || "").trim(),
          jabatan: tutamLabel,
          tutam: tutamLabel,
          unit_kerja: unitKerja,
          unit_es_ii: unitKerja,
          level: "DEKAN",
          source: "atasan_langsung" as const,
        };
      });

    if (fromAtasan.length > 0) {
      return finalizeCandidates({
        candidates: fromAtasan,
        employeeCategory: category,
        employeeTier: tier,
        targetRoleLabel,
        unitContextLabel: empEs2,
      });
    }

    const fromPimpinan: Kp4SignerInfo[] = [];
    for (const p of datasets.pimpinanRows) {
      if (!unitEs2MatchesStrict(String(p.unit_es_ii || ""), empEs2)) continue;
      if (!isDekanRoleText(String(p.kategori_pimpinan || ""))) continue;
      const resolved = resolvePimpinanCandidateWithNip(p, datasets, empEs2, "DEKAN");
      if (resolved && cleanNipKey(resolved.nip) !== selfNip) {
        fromPimpinan.push(resolved);
      }
    }

    return finalizeCandidates({
      candidates: fromPimpinan,
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: empEs2,
    });
  }

  // =========================================================================
  // 6. DEKAN -> REKTOR
  // =========================================================================
  const targetRoleLabel = "Rektor";
  const fromAtasanRektor: Kp4SignerInfo[] = datasets.atasanRows
    .filter((r) => {
      if (r.aktif === false) return false;
      if (cleanNipKey(r.nip) === selfNip) return false;
      const roleText = `${r.detail_tutam || ""} ${r.jabatan || ""}`;
      return isRektorRoleText(roleText);
    })
    .map((r) => {
      const tutamLabel = resolveAtasanTutamLabel({
        detailTutam: r.detail_tutam,
        jabatan: r.jabatan,
        unitContext: "",
        fallback: "Rektor",
      });
      return {
        nip: cleanNipKey(r.nip),
        nama_lengkap: String(r.nama_lengkap || "").trim(),
        jabatan: tutamLabel,
        tutam: tutamLabel,
        unit_kerja: String(r.unit_es_ii || "Universitas Diponegoro").trim(),
        unit_es_ii: String(r.unit_es_ii || "Universitas Diponegoro").trim(),
        level: "REKTOR",
        source: "atasan_langsung" as const,
      };
    });

  if (fromAtasanRektor.length > 0) {
    return finalizeCandidates({
      candidates: fromAtasanRektor,
      employeeCategory: category,
      employeeTier: tier,
      targetRoleLabel,
      unitContextLabel: "Universitas Diponegoro",
    });
  }

  const fromPimpinanRektor: Kp4SignerInfo[] = [];
  for (const p of datasets.pimpinanRows) {
    if (!isRektorRoleText(String(p.kategori_pimpinan || ""))) continue;
    const resolved = resolvePimpinanCandidateWithNip(p, datasets, null, "REKTOR");
    if (resolved && cleanNipKey(resolved.nip) !== selfNip) {
      fromPimpinanRektor.push(resolved);
    }
  }

  return finalizeCandidates({
    candidates: fromPimpinanRektor,
    employeeCategory: category,
    employeeTier: tier,
    targetRoleLabel,
    unitContextLabel: "Universitas Diponegoro",
  });
}

async function fetchAllTableRows<T>(
  db: SupabaseClient,
  table: string,
  selectCols: string
): Promise<T[]> {
  try {
    const out: T[] = [];
    const pageSize = 1000;
    let from = 0;
    while (from < 5000) {
      const { data, error } = await db
        .from(table)
        .select(selectCols)
        .range(from, from + pageSize - 1);
      if (error) break;
      const batch = (data || []) as T[];
      out.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
    return out;
  } catch {
    return [];
  }
}

const SIGNER_MASTER_CACHE_TTL_MS = 5 * 60 * 1000;
let _signerMasterCache: {
  ts: number;
  tendikRows: AtasanTendikRow[];
  dosenRows: AtasanDosenRow[];
  atasanRows: AtasanLangsungRow[];
  pimpinanRows: PimpinanRow[];
} | null = null;

export async function resolveKp4SignerFromDb(
  db: SupabaseClient,
  emp: DataUtamaEmployee,
  opts?: { logFailure?: boolean; actorRole?: string }
): Promise<Kp4SignerResolution> {
  let tendikRows: AtasanTendikRow[];
  let dosenRows: AtasanDosenRow[];
  let atasanRows: AtasanLangsungRow[];
  let pimpinanRows: PimpinanRow[];

  if (_signerMasterCache && Date.now() - _signerMasterCache.ts < SIGNER_MASTER_CACHE_TTL_MS) {
    ({ tendikRows, dosenRows, atasanRows, pimpinanRows } = _signerMasterCache);
  } else {
    [tendikRows, dosenRows, atasanRows, pimpinanRows] = await Promise.all([
      fetchAllTableRows<AtasanTendikRow>(
        db,
        "atasan_langsung_tendik",
        "nip, nama_lengkap, jabatan, jabatan_level, unit_es_ii, unit_kerja, unit_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<AtasanDosenRow>(
        db,
        "atasan_langsung_dosen",
        "nip, nama_lengkap, jabatan, jabatan_level, unit_es_ii, prodi, prodi_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<AtasanLangsungRow>(
        db,
        "atasan_langsung",
        "nip, nama_lengkap, jenis_peg, jabatan, unit_es_ii, unit_es_ii_norm, unit_es_iii, unit_es_iii_norm, prodi, prodi_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<PimpinanRow>(
        db,
        "pimpinan",
        "nama_pimpinan, kategori_pimpinan, unit_es_ii"
      ),
    ]);
    _signerMasterCache = {
      ts: Date.now(),
      tendikRows,
      dosenRows,
      atasanRows,
      pimpinanRows,
    };
  }

  // Hanya query data_utama jika resolver awal tanpa lookup gagal dan tabel pimpinan ada
  let result = resolveKp4SignerFromData(emp, {
    tendikRows,
    dosenRows,
    atasanRows,
    pimpinanRows,
    dataUtamaLookup: [],
  });

  if (!result.ok && pimpinanRows.length > 0 && emp.unit_es_ii) {
    const { data: duRows } = await db
      .from("data_utama")
      .select("nip, nama_lengkap, nama, jabatan, unit_es_ii")
      .eq("unit_es_ii", emp.unit_es_ii)
      .limit(500);
    result = resolveKp4SignerFromData(emp, {
      tendikRows,
      dosenRows,
      atasanRows,
      pimpinanRows,
      dataUtamaLookup: Array.isArray(duRows) ? duRows : [],
    });
  }

  if (!result.ok && opts?.logFailure) {
    await logKp4Activity(db, {
      event_type: "signer_resolution_failed",
      actor_nip: emp.nip,
      actor_nama: emp.nama_lengkap || emp.nama || emp.nip,
      actor_role: opts.actorRole || null,
      summary: result.message,
      details: {
        code: result.code,
        employeeCategory: result.employeeCategory,
        employeeTier: result.employeeTier,
        targetRoleLabel: result.targetRoleLabel,
        unit_es_ii: emp.unit_es_ii,
        unit_es_iii: emp.unit_es_iii,
        unit_es_iv: emp.unit_es_iv,
        candidateNips: result.candidates.map((c) => c.nip),
      },
    });
  }

  return result;
}

/**
 * Mengambil seluruh daftar kandidat Atasan Langsung aktif (Tendik, Dosen, & Pimpinan)
 * di dalam Unit Kerja Es. II pengusul (mengecualikan NIP pengusul sendiri).
 * Dipakai pada fitur "Ubah Atasan Langsung" di Menu KP4 setelah izin disetujui Admin.
 */
export function listKp4AtasanCandidatesInUnitEs2FromData(
  emp: DataUtamaEmployee,
  datasets: SignerMasterDatasets
): Kp4SignerInfo[] {
  const selfNip = cleanNipKey(emp.nip);
  const empEs2 = String(emp.unit_es_ii || "").trim();
  if (!empEs2) return [];

  const collected: Kp4SignerInfo[] = [];
  const bestDetailTutamByNip = buildBestDetailTutamByNipMap(datasets, empEs2);

  for (const r of datasets.tendikRows || []) {
    if (r.aktif === false) continue;
    const nip = cleanNipKey(r.nip);
    if (!nip || nip === selfNip) continue;
    if (!unitEs2MatchesStrict(String(r.unit_es_ii || ""), empEs2)) continue;
    const unitKerja = String(r.unit_kerja || r.unit_es_ii || empEs2).trim();
    const preferredDetail = pickMoreSpecificDetailTutam(
      String(r.detail_tutam || "").trim(),
      bestDetailTutamByNip.get(nip) || ""
    );
    const tutamLabel = resolveAtasanTutamLabel({
      detailTutam: preferredDetail,
      jabatan: r.jabatan,
      unitContext: unitKerja,
      fallback: String(r.jabatan_level || "Atasan Langsung").trim() || "Atasan Langsung",
    });
    collected.push({
      nip,
      nama_lengkap: String(r.nama_lengkap || "").trim() || nip,
      jabatan: tutamLabel,
      tutam: tutamLabel,
      unit_kerja: unitKerja,
      unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
      level: String(r.jabatan_level || "TENDIK").trim().toUpperCase() || "TENDIK",
      source: "atasan_langsung_tendik",
    });
  }

  for (const r of datasets.dosenRows || []) {
    if (r.aktif === false) continue;
    const nip = cleanNipKey(r.nip);
    if (!nip || nip === selfNip) continue;
    if (!unitEs2MatchesStrict(String(r.unit_es_ii || ""), empEs2)) continue;
    const unitKerja = String(r.prodi || r.unit_es_ii || empEs2).trim();
    const preferredDetail = pickMoreSpecificDetailTutam(
      String(r.detail_tutam || "").trim(),
      bestDetailTutamByNip.get(nip) || ""
    );
    const tutamLabel = resolveAtasanTutamLabel({
      detailTutam: preferredDetail,
      jabatan: r.jabatan,
      unitContext: unitKerja,
      fallback: String(r.jabatan_level || "Atasan Dosen").trim() || "Atasan Dosen",
    });
    collected.push({
      nip,
      nama_lengkap: String(r.nama_lengkap || "").trim() || nip,
      jabatan: tutamLabel,
      tutam: tutamLabel,
      unit_kerja: unitKerja,
      unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
      level: String(r.jabatan_level || "DOSEN").trim().toUpperCase() || "DOSEN",
      source: "atasan_langsung_dosen",
    });
  }

  for (const r of datasets.atasanRows || []) {
    if (r.aktif === false) continue;
    const nip = cleanNipKey(r.nip);
    if (!nip || nip === selfNip) continue;
    if (!unitEs2MatchesStrict(String(r.unit_es_ii_norm || r.unit_es_ii || ""), empEs2)) continue;
    const unitKerja = String(r.prodi || r.unit_es_iii || r.unit_es_ii || empEs2).trim();
    const preferredDetail = pickMoreSpecificDetailTutam(
      String(r.detail_tutam || "").trim(),
      bestDetailTutamByNip.get(nip) || ""
    );
    const tutamLabel = resolveAtasanTutamLabel({
      detailTutam: preferredDetail,
      jabatan: r.jabatan,
      unitContext: unitKerja,
      fallback: "Atasan Langsung",
    });
    collected.push({
      nip,
      nama_lengkap: String(r.nama_lengkap || "").trim() || nip,
      jabatan: tutamLabel,
      tutam: tutamLabel,
      unit_kerja: unitKerja,
      unit_es_ii: String(r.unit_es_ii || empEs2).trim(),
      level: "ATASAN_UNIT",
      source: "atasan_langsung",
    });
  }

  for (const p of datasets.pimpinanRows || []) {
    if (!unitEs2MatchesStrict(String(p.unit_es_ii || ""), empEs2)) continue;
    const resolved = resolvePimpinanCandidateWithNip(
      p,
      datasets,
      empEs2,
      String(p.kategori_pimpinan || "PIMPINAN").trim().toUpperCase() || "PIMPINAN"
    );
    if (resolved && cleanNipKey(resolved.nip) !== selfNip) {
      const pNip = cleanNipKey(resolved.nip);
      const preferredDetail = pickMoreSpecificDetailTutam(
        resolved.tutam || resolved.jabatan,
        bestDetailTutamByNip.get(pNip) || ""
      );
      collected.push({
        ...resolved,
        jabatan: preferredDetail || resolved.jabatan,
        tutam: preferredDetail || resolved.tutam,
      });
    }
  }

  return dedupeCandidates(collected).sort((a, b) =>
    a.nama_lengkap.localeCompare(b.nama_lengkap, "id", { sensitivity: "base" })
  );
}

export async function listKp4AtasanCandidatesInUnitEs2FromDb(
  db: SupabaseClient,
  emp: DataUtamaEmployee
): Promise<Kp4SignerInfo[]> {
  let tendikRows: AtasanTendikRow[];
  let dosenRows: AtasanDosenRow[];
  let atasanRows: AtasanLangsungRow[];
  let pimpinanRows: PimpinanRow[];

  if (_signerMasterCache && Date.now() - _signerMasterCache.ts < SIGNER_MASTER_CACHE_TTL_MS) {
    ({ tendikRows, dosenRows, atasanRows, pimpinanRows } = _signerMasterCache);
  } else {
    [tendikRows, dosenRows, atasanRows, pimpinanRows] = await Promise.all([
      fetchAllTableRows<AtasanTendikRow>(
        db,
        "atasan_langsung_tendik",
        "nip, nama_lengkap, jabatan, jabatan_level, unit_es_ii, unit_kerja, unit_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<AtasanDosenRow>(
        db,
        "atasan_langsung_dosen",
        "nip, nama_lengkap, jabatan, jabatan_level, unit_es_ii, prodi, prodi_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<AtasanLangsungRow>(
        db,
        "atasan_langsung",
        "nip, nama_lengkap, jenis_peg, jabatan, unit_es_ii, unit_es_ii_norm, unit_es_iii, unit_es_iii_norm, prodi, prodi_norm, detail_tutam, aktif"
      ),
      fetchAllTableRows<PimpinanRow>(
        db,
        "pimpinan",
        "nama_pimpinan, kategori_pimpinan, unit_es_ii"
      ),
    ]);
    _signerMasterCache = {
      ts: Date.now(),
      tendikRows,
      dosenRows,
      atasanRows,
      pimpinanRows,
    };
  }

  let dataUtamaLookup: SignerMasterDatasets["dataUtamaLookup"] = [];
  if (pimpinanRows.length > 0 && emp.unit_es_ii) {
    try {
      const { data: duRows } = await db
        .from("data_utama")
        .select("nip, nama_lengkap, nama, jabatan, unit_es_ii")
        .eq("unit_es_ii", emp.unit_es_ii)
        .limit(500);
      if (Array.isArray(duRows)) dataUtamaLookup = duRows;
    } catch {
      // Non-fatal
    }
  }

  return listKp4AtasanCandidatesInUnitEs2FromData(emp, {
    tendikRows,
    dosenRows,
    atasanRows,
    pimpinanRows,
    dataUtamaLookup,
  });
}

/**
 * Mengambil nilai kolom `detail_tutam` paling spesifik berdasarkan daftar NIP
 * dari tabel master `atasan_langsung`, `atasan_langsung_tendik`, dan `atasan_langsung_dosen`.
 * Dipakai untuk memperkaya tampilan/penyimpanan ubah atasan yang sempat menyimpan teks generik.
 */
export async function lookupBestDetailTutamByNipsFromDb(
  db: SupabaseClient,
  nips: string[],
  preferredUnitEs2?: string | null
): Promise<Map<string, string>> {
  const uniqueNips = Array.from(new Set(nips.map((n) => cleanNipKey(n)).filter(Boolean)));
  if (uniqueNips.length === 0) return new Map<string, string>();

  if (_signerMasterCache && Date.now() - _signerMasterCache.ts < SIGNER_MASTER_CACHE_TTL_MS) {
    const fullMap = buildBestDetailTutamByNipMap(_signerMasterCache, preferredUnitEs2);
    const out = new Map<string, string>();
    for (const nip of uniqueNips) {
      const val = fullMap.get(nip);
      if (val) out.set(nip, val);
    }
    return out;
  }

  try {
    const [atasanRes, tendikRes, dosenRes] = await Promise.all([
      db
        .from("atasan_langsung")
        .select("nip, detail_tutam, unit_es_ii, unit_es_ii_norm, aktif")
        .in("nip", uniqueNips),
      db
        .from("atasan_langsung_tendik")
        .select("nip, detail_tutam, unit_es_ii, aktif")
        .in("nip", uniqueNips),
      db
        .from("atasan_langsung_dosen")
        .select("nip, detail_tutam, unit_es_ii, aktif")
        .in("nip", uniqueNips),
    ]);

    return buildBestDetailTutamByNipMap(
      {
        atasanRows: ((atasanRes.data || []) as AtasanLangsungRow[]),
        tendikRows: ((tendikRes.data || []) as AtasanTendikRow[]),
        dosenRows: ((dosenRes.data || []) as AtasanDosenRow[]),
      },
      preferredUnitEs2
    );
  } catch {
    return new Map<string, string>();
  }
}
