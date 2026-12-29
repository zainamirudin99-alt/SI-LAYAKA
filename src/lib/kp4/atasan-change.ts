import type { Kp4SignerInfo, Kp4SignerResolution } from "./signer";

export type Kp4AtasanChangeStatus =
  | "pending_edit_permission"
  | "edit_permitted"
  | "pending_change_approval"
  | "approved"
  | "rejected";

export interface Kp4AtasanChangeRequest {
  id: string;
  status: Kp4AtasanChangeStatus;
  alasan: string;
  atasan_awal_nip: string;
  atasan_awal_nama: string;
  atasan_awal_jabatan: string;
  atasan_awal_unit: string;
  atasan_baru_nip: string;
  atasan_baru_nama: string;
  atasan_baru_jabatan: string;
  atasan_baru_tutam: string;
  atasan_baru_unit: string;
  atasan_baru_level: string;
  atasan_baru_source: string;
  catatan_admin: string;
  requested_at: string;
  permission_decided_at: string | null;
  permission_decided_by_nip: string | null;
  permission_decided_by_nama: string | null;
  candidate_submitted_at: string | null;
  final_decided_at: string | null;
  final_decided_by_nip: string | null;
  final_decided_by_nama: string | null;
  updated_at: string;
}

export interface Kp4AtasanChangeAdminListItem {
  pengajuan_id: string;
  tahun: number;
  pengajuan_status: string;
  nip: string;
  nama_lengkap: string;
  jenis_peg: string | null;
  unit_es_ii: string | null;
  request: Kp4AtasanChangeRequest;
}

const VALID_STATUSES = new Set<Kp4AtasanChangeStatus>([
  "pending_edit_permission",
  "edit_permitted",
  "pending_change_approval",
  "approved",
  "rejected",
]);

export const KP4_ATASAN_CHANGE_EDITABLE_STATUSES = [
  "draft",
  "menunggu_ttd_pengusul",
  "dikembalikan_perbaikan",
] as const;

export function canRequestKp4AtasanChange(pengajuanStatus: unknown): boolean {
  const s = String(pengajuanStatus || "").trim().toLowerCase();
  return (KP4_ATASAN_CHANGE_EDITABLE_STATUSES as readonly string[]).includes(s);
}

export function extractKp4AtasanChangeRequest(
  resolutionMeta: unknown
): Kp4AtasanChangeRequest | null {
  if (!resolutionMeta || typeof resolutionMeta !== "object") return null;
  const meta = resolutionMeta as Record<string, unknown>;
  const raw = meta.ubah_atasan;
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const status = String(obj.status || "").trim() as Kp4AtasanChangeStatus;
  if (!VALID_STATUSES.has(status)) return null;

  return {
    id: String(obj.id || "").trim(),
    status,
    alasan: String(obj.alasan || "").trim(),
    atasan_awal_nip: String(obj.atasan_awal_nip || "").trim(),
    atasan_awal_nama: String(obj.atasan_awal_nama || "").trim(),
    atasan_awal_jabatan: String(obj.atasan_awal_jabatan || "").trim(),
    atasan_awal_unit: String(obj.atasan_awal_unit || "").trim(),
    atasan_baru_nip: String(obj.atasan_baru_nip || "").trim(),
    atasan_baru_nama: String(obj.atasan_baru_nama || "").trim(),
    atasan_baru_jabatan: String(obj.atasan_baru_jabatan || "").trim(),
    atasan_baru_tutam: String(obj.atasan_baru_tutam || obj.atasan_baru_jabatan || "").trim(),
    atasan_baru_unit: String(obj.atasan_baru_unit || "").trim(),
    atasan_baru_level: String(obj.atasan_baru_level || "MANUAL_OVERRIDE").trim(),
    atasan_baru_source: String(obj.atasan_baru_source || "atasan_langsung").trim(),
    catatan_admin: String(obj.catatan_admin || "").trim(),
    requested_at: String(obj.requested_at || obj.updated_at || "").trim(),
    permission_decided_at: obj.permission_decided_at ? String(obj.permission_decided_at) : null,
    permission_decided_by_nip: obj.permission_decided_by_nip
      ? String(obj.permission_decided_by_nip)
      : null,
    permission_decided_by_nama: obj.permission_decided_by_nama
      ? String(obj.permission_decided_by_nama)
      : null,
    candidate_submitted_at: obj.candidate_submitted_at ? String(obj.candidate_submitted_at) : null,
    final_decided_at: obj.final_decided_at ? String(obj.final_decided_at) : null,
    final_decided_by_nip: obj.final_decided_by_nip ? String(obj.final_decided_by_nip) : null,
    final_decided_by_nama: obj.final_decided_by_nama ? String(obj.final_decided_by_nama) : null,
    updated_at: String(obj.updated_at || obj.requested_at || "").trim(),
  };
}

export function isKp4AtasanChangeInProgress(
  req: Kp4AtasanChangeRequest | null | undefined
): boolean {
  if (!req) return false;
  return (
    req.status === "pending_edit_permission" ||
    req.status === "edit_permitted" ||
    req.status === "pending_change_approval"
  );
}

export function isKp4AtasanChangeAwaitingAdmin(
  req: Kp4AtasanChangeRequest | null | undefined
): boolean {
  if (!req) return false;
  return req.status === "pending_edit_permission" || req.status === "pending_change_approval";
}

export function getApprovedKp4AtasanOverride(resolutionMeta: unknown): Kp4SignerInfo | null {
  const req = extractKp4AtasanChangeRequest(resolutionMeta);
  if (!req || req.status !== "approved") return null;
  if (!req.atasan_baru_nip || !req.atasan_baru_nama) return null;
  const srcRaw = req.atasan_baru_source;
  const source: Kp4SignerInfo["source"] =
    srcRaw === "atasan_langsung_tendik" ||
    srcRaw === "atasan_langsung_dosen" ||
    srcRaw === "pimpinan"
      ? srcRaw
      : "atasan_langsung";
  const tutam = req.atasan_baru_tutam || req.atasan_baru_jabatan || "Atasan Langsung";
  return {
    nip: req.atasan_baru_nip,
    nama_lengkap: req.atasan_baru_nama,
    jabatan: tutam,
    tutam,
    unit_kerja: req.atasan_baru_unit || "-",
    unit_es_ii: req.atasan_baru_unit || "-",
    level: req.atasan_baru_level || "MANUAL_OVERRIDE",
    source,
  };
}

export function resolveEffectiveKp4Signer(
  autoSignerRes: Kp4SignerResolution,
  resolutionMeta: unknown
): Kp4SignerResolution {
  const override = getApprovedKp4AtasanOverride(resolutionMeta);
  if (!override) return autoSignerRes;
  return {
    ...autoSignerRes,
    ok: true,
    code: "OK",
    message: `Atasan Langsung baru disetujui Admin: ${override.nama_lengkap} (${override.tutam}).`,
    targetRoleLabel: "Atasan Baru (Disetujui Admin)",
    signer: override,
    candidates: [override],
  };
}

export function buildNextResolutionMetaWithAtasanChange(
  existingMeta: unknown,
  nextRequest: Kp4AtasanChangeRequest | null
): Record<string, unknown> {
  const base =
    existingMeta && typeof existingMeta === "object"
      ? { ...(existingMeta as Record<string, unknown>) }
      : {};
  if (nextRequest === null) {
    delete base.ubah_atasan;
    return base;
  }
  base.ubah_atasan = nextRequest;
  if (nextRequest.status === "approved" && nextRequest.atasan_baru_tutam) {
    base.atasanTutam = nextRequest.atasan_baru_tutam;
  }
  return base;
}
