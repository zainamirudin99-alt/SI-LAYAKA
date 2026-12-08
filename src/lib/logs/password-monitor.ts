import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingTableError } from "@/lib/kp4/db";

export type PasswordMonitorStatus =
  | "sudah_diganti"
  | "belum_diganti"
  | "direset_ke_default";

export interface PasswordMonitorRow {
  nip: string;
  nama: string;
  unit_kerja: string;
  status_kepegawaian: string;
  role: "super_admin" | "admin" | "user" | "normal";
  has_changed_password: boolean;
  must_change_password: boolean;
  status_password: PasswordMonitorStatus;
  status_label: string;
  password_changed_at: string | null;
  reset_at: string | null;
  reset_by: string | null;
}

export interface PasswordMonitorFilters {
  q?: string;
  unit?: string;
  status?: string;
  sortBy?: string;
  sortDir?: string;
  page?: number;
  pageSize?: number;
}

export interface PasswordMonitorQueryResult {
  rows: PasswordMonitorRow[];
  total: number;
  page: number;
  pageSize: number;
  migrationPending: boolean;
  availableUnits: string[];
  summary: {
    totalUsers: number;
    changedCount: number;
    defaultCount: number;
    resetPendingCount: number;
    complianceRate: number;
  };
}

export interface RawEmployeePasswordSource {
  nip?: string | null;
  nama_lengkap?: string | null;
  nama?: string | null;
  unit_es_ii?: string | null;
  status_kepegawaian?: string | null;
}

export interface RawPasswordStatusSource {
  nip?: string | null;
  password_hash?: string | null;
  must_change_password?: boolean | null;
  password_changed_at?: string | null;
  reset_at?: string | null;
  reset_by?: string | null;
  updated_at?: string | null;
}

export interface RawSystemSettingPasswordSource {
  key?: string | null;
  value?: string | null;
  tanggal_diubah?: string | null;
  diubah_oleh?: string | null;
}

export interface RawUserRolePasswordSource {
  nip?: string | null;
  role?: string | null;
  custom_password?: string | null;
  tanggal_diubah?: string | null;
}

const USER_PASSWORD_PREFIX = "USER_PASSWORD_HASH:";
const USER_PASSWORD_RESET_PREFIX = "USER_PASSWORD_RESET_META:";

export function normalizeNipPasswordKey(nip: string | null | undefined): string {
  const clean = String(nip || "").trim();
  if (!clean) return "";
  return clean.replace(/^H\s*\.\s*7\s*\.\s*/i, "").trim().toLowerCase();
}

function normalizeRole(raw: unknown): "super_admin" | "admin" | "user" | "normal" {
  const r = String(raw || "normal").trim().toLowerCase();
  if (r === "super_admin" || r === "admin" || r === "user") return r;
  return "normal";
}

function parseSettingJson(rawVal: unknown): Record<string, unknown> | null {
  if (!rawVal) return null;
  if (typeof rawVal === "object") return rawVal as Record<string, unknown>;
  const s = String(rawVal).trim();
  if (!s.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

/**
 * Menggabungkan daftar pegawai aktual dengan metadata status perubahan password.
 * TIDAK PERNAH menyertakan plaintext password maupun password_hash ke output.
 */
export function buildPasswordMonitorRows(params: {
  employees: RawEmployeePasswordSource[];
  passwordStatusRows: RawPasswordStatusSource[];
  systemSettingRows: RawSystemSettingPasswordSource[];
  userRoleRows: RawUserRolePasswordSource[];
}): PasswordMonitorRow[] {
  const statusMap = new Map<string, RawPasswordStatusSource>();
  for (const row of params.passwordStatusRows || []) {
    const k = normalizeNipPasswordKey(row?.nip);
    if (!k) continue;
    statusMap.set(k, row);
  }

  const settingHashMap = new Map<
    string,
    { hasHash: boolean; mustChange: boolean; changedAt: string | null }
  >();
  const settingResetMap = new Map<
    string,
    { resetAt: string | null; resetBy: string | null }
  >();

  for (const row of params.systemSettingRows || []) {
    const key = String(row?.key || "").trim();
    if (key.startsWith(USER_PASSWORD_PREFIX)) {
      const nipPart = key.slice(USER_PASSWORD_PREFIX.length).trim();
      const k = normalizeNipPasswordKey(nipPart);
      if (!k) continue;
      const val = String(row?.value || "").trim();
      if (!val) continue;
      const parsed = parseSettingJson(val);
      const hasHash = parsed
        ? Boolean(String(parsed.hash || parsed.password_hash || "").trim())
        : Boolean(val);
      if (!hasHash) continue;
      const changedAt = toIsoOrNull(
        parsed?.password_changed_at || parsed?.updated_at || row?.tanggal_diubah
      );
      const mustChange = parsed?.must_change_password === true;
      settingHashMap.set(k, { hasHash: true, mustChange, changedAt });
    } else if (key.startsWith(USER_PASSWORD_RESET_PREFIX)) {
      const nipPart = key.slice(USER_PASSWORD_RESET_PREFIX.length).trim();
      const k = normalizeNipPasswordKey(nipPart);
      if (!k) continue;
      const parsed = parseSettingJson(row?.value);
      settingResetMap.set(k, {
        resetAt: toIsoOrNull(parsed?.reset_at || row?.tanggal_diubah),
        resetBy: parsed?.reset_by ? String(parsed.reset_by) : row?.diubah_oleh || null,
      });
    }
  }

  const roleMap = new Map<
    string,
    { role: "super_admin" | "admin" | "user" | "normal"; hasLegacyCustom: boolean; updatedAt: string | null }
  >();
  for (const ur of params.userRoleRows || []) {
    const k = normalizeNipPasswordKey(ur?.nip);
    if (!k) continue;
    roleMap.set(k, {
      role: normalizeRole(ur?.role),
      hasLegacyCustom: Boolean(String(ur?.custom_password || "").trim()),
      updatedAt: toIsoOrNull(ur?.tanggal_diubah),
    });
  }

  const seenKeys = new Set<string>();
  const rows: PasswordMonitorRow[] = [];

  for (const emp of params.employees || []) {
    const nip = String(emp?.nip || "").trim();
    if (!nip) continue;
    const key = normalizeNipPasswordKey(nip);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const nama = String(emp?.nama_lengkap || emp?.nama || nip).trim();
    const unitKerja = String(emp?.unit_es_ii || "-").trim() || "-";
    const statusKepegawaian = String(emp?.status_kepegawaian || "-").trim() || "-";
    const roleInfo = roleMap.get(key);
    const statusRow = statusMap.get(key);
    const settingHash = settingHashMap.get(key);
    const settingReset = settingResetMap.get(key);

    let hasChanged = false;
    let mustChange = true;
    let passwordChangedAt: string | null = null;
    let resetAt: string | null = null;
    let resetBy: string | null = null;

    if (statusRow) {
      const hasHash = Boolean(String(statusRow.password_hash || "").trim());
      if (hasHash && statusRow.must_change_password === false) {
        hasChanged = true;
        mustChange = false;
        passwordChangedAt = toIsoOrNull(statusRow.password_changed_at || statusRow.updated_at);
      } else {
        hasChanged = false;
        mustChange = true;
        passwordChangedAt = null;
        resetAt = toIsoOrNull(statusRow.reset_at);
        resetBy = statusRow.reset_by ? String(statusRow.reset_by) : null;
      }
    } else if (settingHash && settingHash.hasHash && !settingHash.mustChange) {
      hasChanged = true;
      mustChange = false;
      passwordChangedAt = settingHash.changedAt;
    } else if (roleInfo?.hasLegacyCustom && !settingReset) {
      hasChanged = true;
      mustChange = false;
      passwordChangedAt = roleInfo.updatedAt;
    } else if (settingReset) {
      hasChanged = false;
      mustChange = true;
      resetAt = settingReset.resetAt;
      resetBy = settingReset.resetBy;
    }

    let statusPassword: PasswordMonitorStatus = "belum_diganti";
    let statusLabel = "Belum Mengganti (Password Default)";
    if (hasChanged && !mustChange) {
      statusPassword = "sudah_diganti";
      statusLabel = "Sudah Mengganti Password";
    } else if (resetAt) {
      statusPassword = "direset_ke_default";
      statusLabel = "Direset ke Default (Wajib Ganti)";
    }

    rows.push({
      nip,
      nama,
      unit_kerja: unitKerja,
      status_kepegawaian: statusKepegawaian,
      role: roleInfo?.role || "normal",
      has_changed_password: hasChanged,
      must_change_password: mustChange,
      status_password: statusPassword,
      status_label: statusLabel,
      password_changed_at: passwordChangedAt,
      reset_at: resetAt,
      reset_by: resetBy,
    });
  }

  return rows;
}

export function filterAndSortPasswordMonitorRows(
  allRows: PasswordMonitorRow[],
  filters: PasswordMonitorFilters
): Omit<PasswordMonitorQueryResult, "migrationPending"> {
  const qLower = String(filters.q || "").trim().toLowerCase();
  const unitFilter = String(filters.unit || "").trim();
  const statusFilter = String(filters.status || "all").trim().toLowerCase();
  const sortBy = String(filters.sortBy || "password_changed_at").trim().toLowerCase();
  const sortDir = String(filters.sortDir || "desc").trim().toLowerCase() === "asc" ? "asc" : "desc";
  const page = Math.max(1, Number(filters.page) || 1);
  const pageSize = Math.min(200, Math.max(10, Number(filters.pageSize) || 25));

  const unitSet = new Set<string>();
  let changedCount = 0;
  let defaultCount = 0;
  let resetPendingCount = 0;

  for (const r of allRows) {
    if (r.unit_kerja && r.unit_kerja !== "-") unitSet.add(r.unit_kerja);
    if (r.has_changed_password) changedCount += 1;
    else {
      defaultCount += 1;
      if (r.status_password === "direset_ke_default") resetPendingCount += 1;
    }
  }

  const filtered = allRows.filter((row) => {
    if (unitFilter && row.unit_kerja !== unitFilter) return false;
    if (statusFilter === "changed" && !row.has_changed_password) return false;
    if (statusFilter === "default" && row.has_changed_password) return false;
    if (statusFilter === "reset" && row.status_password !== "direset_ke_default") return false;
    if (qLower) {
      const hay = `${row.nama} ${row.nip} ${row.unit_kerja}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === "nama") {
      const cmp = a.nama.localeCompare(b.nama, "id");
      return sortDir === "asc" ? cmp : -cmp;
    }
    if (sortBy === "nip") {
      const cmp = a.nip.localeCompare(b.nip, "id");
      return sortDir === "asc" ? cmp : -cmp;
    }
    if (sortBy === "unit_kerja") {
      const cmp = a.unit_kerja.localeCompare(b.unit_kerja, "id");
      return sortDir === "asc" ? cmp : -cmp;
    }

    // Default sort: password_changed_at (entri yang sudah punya timestamp selalu di atas saat desc)
    const ta = a.password_changed_at ? new Date(a.password_changed_at).getTime() : null;
    const tb = b.password_changed_at ? new Date(b.password_changed_at).getTime() : null;
    if (ta === null && tb === null) return a.nama.localeCompare(b.nama, "id");
    if (ta === null) return 1;
    if (tb === null) return -1;
    return sortDir === "asc" ? ta - tb : tb - ta;
  });

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const pagedRows = filtered.slice(start, start + pageSize);
  const totalUsers = allRows.length;
  const complianceRate = totalUsers > 0 ? Math.round((changedCount / totalUsers) * 1000) / 10 : 0;

  return {
    rows: pagedRows,
    total,
    page,
    pageSize,
    availableUnits: Array.from(unitSet).sort((a, b) => a.localeCompare(b, "id")),
    summary: {
      totalUsers,
      changedCount,
      defaultCount,
      resetPendingCount,
      complianceRate,
    },
  };
}

export async function queryPasswordMonitor(
  db: SupabaseClient,
  filters: PasswordMonitorFilters
): Promise<PasswordMonitorQueryResult> {
  // 1. Ambil seluruh pegawai aktual dari `data_utama` (paginasi 1000 baris)
  const employees: RawEmployeePasswordSource[] = [];
  let empPage = 0;
  while (empPage < 30) {
    const { data, error } = await db
      .from("data_utama")
      .select("nip,nama_lengkap,nama,unit_es_ii,status_kepegawaian")
      .range(empPage * 1000, (empPage + 1) * 1000 - 1);
    if (error || !data || data.length === 0) break;
    employees.push(...(data as RawEmployeePasswordSource[]));
    if (data.length < 1000) break;
    empPage += 1;
  }

  // 2. Ambil metadata status password dari `user_password_status`, `system_settings`, dan `user_roles` secara paralel
  let migrationPending = false;
  let passwordStatusRows: RawPasswordStatusSource[] = [];
  let systemSettingRows: RawSystemSettingPasswordSource[] = [];
  let userRoleRows: RawUserRolePasswordSource[] = [];

  await Promise.all([
    (async () => {
      try {
        const { data, error } = await db
          .from("user_password_status")
          .select("nip,password_hash,must_change_password,password_changed_at,reset_at,reset_by,updated_at");
        if (error) {
          if (isMissingTableError(error)) migrationPending = true;
        } else if (Array.isArray(data)) {
          passwordStatusRows = data as RawPasswordStatusSource[];
        }
      } catch {
        migrationPending = true;
      }
    })(),
    (async () => {
      try {
        const { data, error } = await db
          .from("system_settings")
          .select("key,value,tanggal_diubah,diubah_oleh")
          .or("key.like.USER_PASSWORD_HASH:%,key.like.USER_PASSWORD_RESET_META:%");
        if (!error && Array.isArray(data)) {
          systemSettingRows = data as RawSystemSettingPasswordSource[];
        }
      } catch {
        // Non-fatal
      }
    })(),
    (async () => {
      try {
        const { data, error } = await db
          .from("user_roles")
          .select("nip,role,custom_password,tanggal_diubah");
        if (!error && Array.isArray(data)) {
          userRoleRows = data as RawUserRolePasswordSource[];
        } else if (error) {
          // Fallback bila kolom custom_password belum ada di user_roles
          const { data: roleOnly } = await db.from("user_roles").select("nip,role,tanggal_diubah");
          if (Array.isArray(roleOnly)) {
            userRoleRows = roleOnly as RawUserRolePasswordSource[];
          }
        }
      } catch {
        // Non-fatal
      }
    })(),
  ]);

  const merged = buildPasswordMonitorRows({
    employees,
    passwordStatusRows,
    systemSettingRows,
    userRoleRows,
  });

  const result = filterAndSortPasswordMonitorRows(merged, filters);
  return {
    ...result,
    migrationPending,
  };
}
