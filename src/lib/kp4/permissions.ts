export type Kp4NormalizedRole = "normal" | "user" | "admin" | "super_admin";

export interface Kp4RecordOwnership {
  nip: string;
  atasan_nip?: string | null;
  status: string;
}

export function normalizeKp4Role(roleRaw: unknown): Kp4NormalizedRole {
  const s = String(roleRaw || "normal").trim().toLowerCase();
  if (s === "super_admin" || s === "admin" || s === "user") return s;
  return "normal";
}

export function isAdminRole(roleRaw: unknown): boolean {
  const r = normalizeKp4Role(roleRaw);
  return r === "admin" || r === "super_admin";
}

export function cleanNip(raw: unknown): string {
  return String(raw || "").trim().replace(/\s+/g, "");
}

/**
 * Pure permission evaluator (unit-testable tanpa DB & Next.js runtime).
 * Admin & Super Admin selalu memiliki akses penuh dan tidak terpengaruh toggle.
 */
export function evaluateKp4Access(params: {
  role: string;
  userToggleEnabled: boolean;
  normalToggleEnabled: boolean;
  incomingReviewCount: number;
  pendingReviewCount: number;
}): {
  canSeeMenu: boolean;
  canBuat: boolean;
  canReview: boolean;
  canDashboard: boolean;
  canPengaturan: boolean;
  canSeeMainDashboardKp4: boolean;
} {
  const role = normalizeKp4Role(params.role);
  const admin = role === "admin" || role === "super_admin";

  const canBuat =
    admin ||
    (role === "user" && Boolean(params.userToggleEnabled)) ||
    (role === "normal" && Boolean(params.normalToggleEnabled));

  const canReview = admin || params.incomingReviewCount > 0;
  const canDashboard = admin;
  const canPengaturan = admin;
  const canSeeMainDashboardKp4 = admin || role === "user";
  const canSeeMenu = canBuat || canReview || canDashboard || canPengaturan;

  return {
    canSeeMenu,
    canBuat,
    canReview,
    canDashboard,
    canPengaturan,
    canSeeMainDashboardKp4,
  };
}

/**
 * Guard anti-IDOR untuk baca / unduh / edit / TTD / review pengajuan KP4.
 */
export function canReadKp4Pengajuan(
  user: { nip: string; role?: string | null },
  record: Kp4RecordOwnership
): boolean {
  if (isAdminRole(user.role)) return true;
  const uNip = cleanNip(user.nip);
  if (!uNip) return false;
  if (uNip === cleanNip(record.nip)) return true;
  if (record.atasan_nip && uNip === cleanNip(record.atasan_nip) && record.status !== "draft") {
    return true;
  }
  return false;
}

export function canEditKp4Pengajuan(
  user: { nip: string; role?: string | null },
  record: Kp4RecordOwnership
): boolean {
  const uNip = cleanNip(user.nip);
  if (!uNip || uNip !== cleanNip(record.nip)) return false;
  return (
    record.status === "draft" ||
    record.status === "menunggu_ttd_pengusul" ||
    record.status === "dikembalikan_perbaikan"
  );
}

/**
 * Pemilik pengajuan (pengusul) diizinkan melakukan "Buat Ulang" pada baris riwayat
 * miliknya sendiri untuk menggantikan data lama di baris yang sama tanpa membuat duplikat.
 * Ketat anti-IDOR: hanya pemilik NIP yang sama.
 */
export function canRemakeKp4Pengajuan(
  user: { nip: string; role?: string | null },
  record: Kp4RecordOwnership
): boolean {
  const uNip = cleanNip(user.nip);
  return Boolean(uNip && uNip === cleanNip(record.nip));
}

export function canReviewKp4Pengajuan(
  user: { nip: string; role?: string | null },
  record: Kp4RecordOwnership
): boolean {
  const uNip = cleanNip(user.nip);
  if (!uNip || !record.atasan_nip) return false;
  if (uNip !== cleanNip(record.atasan_nip)) return false;
  if (uNip === cleanNip(record.nip)) return false;
  return (
    record.status === "menunggu_review_atasan" ||
    record.status === "menunggu_ttd_atasan"
  );
}
