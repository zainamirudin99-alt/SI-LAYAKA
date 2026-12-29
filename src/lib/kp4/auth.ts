import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SilayakaSessionUser } from "@/types/next-auth";
import { auth } from "@/auth";
import { getServerSilayakaSession } from "@/server/auth-session";
import rpcHandler from "@/server/legacy-api/rpc.js";
import { isMissingTableError } from "./db";
import {
  cleanNip,
  evaluateKp4Access,
  isAdminRole,
  normalizeKp4Role,
  canEditKp4Pengajuan,
  canRemakeKp4Pengajuan,
  canReadKp4Pengajuan,
  canReviewKp4Pengajuan,
  type Kp4NormalizedRole,
  type Kp4RecordOwnership,
} from "./permissions";

export {
  cleanNip,
  evaluateKp4Access,
  isAdminRole,
  normalizeKp4Role,
  canEditKp4Pengajuan,
  canRemakeKp4Pengajuan,
  canReadKp4Pengajuan,
  canReviewKp4Pengajuan,
  type Kp4NormalizedRole,
  type Kp4RecordOwnership,
};

export interface Kp4AuthenticatedUser extends SilayakaSessionUser {
  roleNormalized: Kp4NormalizedRole;
  isAdmin: boolean;
}

export interface Kp4RoleToggleState {
  role_key: "user" | "normal";
  enabled: boolean;
  updated_by_nip: string | null;
  updated_by_nama: string | null;
  updated_at: string | null;
}

export interface Kp4AccessSummary {
  authenticated: boolean;
  userNip: string;
  role: Kp4NormalizedRole;
  isAdmin: boolean;
  canSeeMenu: boolean;
  canBuat: boolean;
  canReview: boolean;
  canDashboard: boolean;
  canPengaturan: boolean;
  canSeeMainDashboardKp4: boolean;
  incomingReviewCount: number;
  pendingReviewCount: number;
  toggles: {
    user: Kp4RoleToggleState;
    normal: Kp4RoleToggleState;
  };
  migrationPending?: boolean;
}

interface RpcValidateInternals {
  validateToken: (token: string) => Promise<{
    valid: boolean;
    user?: Partial<SilayakaSessionUser>;
  }>;
}

const KP4_SETTINGS_CACHE_TTL_MS = 20 * 1000;
let _kp4SettingsCache: {
  ts: number;
  toggles: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState };
  migrationPending: boolean;
} | null = null;

export function invalidateKp4SettingsCache(): void {
  _kp4SettingsCache = null;
}

const KP4_USER_CACHE_TTL_MS = 30 * 1000;
const _kp4UserCache = new Map<string, { ts: number; user: Kp4AuthenticatedUser }>();

export async function getKp4AuthenticatedUser(
  req?: NextRequest
): Promise<Kp4AuthenticatedUser | null> {
  try {
    // Fast path: baca JWT HttpOnly NextAuth terenkripsi tanpa roundtrip Supabase berulang
    const rawSession = await auth();
    if (rawSession?.user?.nip) {
      const nipKey = cleanNip(rawSession.user.nip);
      const cached = _kp4UserCache.get(nipKey);
      if (cached && Date.now() - cached.ts < KP4_USER_CACHE_TTL_MS) {
        return cached.user;
      }

      const session = await getServerSilayakaSession();
      if (session?.user?.nip) {
        const roleNormalized = normalizeKp4Role(session.user.role);
        const hydrated: Kp4AuthenticatedUser = {
          ...session.user,
          nip: cleanNip(session.user.nip),
          role: roleNormalized,
          roleNormalized,
          isAdmin: roleNormalized === "admin" || roleNormalized === "super_admin",
        };
        if (_kp4UserCache.size > 500) {
          const now = Date.now();
          for (const [k, v] of _kp4UserCache.entries()) {
            if (now - v.ts >= KP4_USER_CACHE_TTL_MS) _kp4UserCache.delete(k);
          }
          if (_kp4UserCache.size > 500) _kp4UserCache.clear();
        }
        _kp4UserCache.set(hydrated.nip, { ts: Date.now(), user: hydrated });
        return hydrated;
      }
    }
  } catch {
    // Fall through to Bearer token validation
  }

  const authHeader = req?.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      try {
        const internals = (rpcHandler as unknown as { _internals: RpcValidateInternals })
          ._internals;
        const check = await internals.validateToken(bearer);
        if (check?.valid && check.user?.nip) {
          const roleNormalized = normalizeKp4Role(check.user.role);
          return {
            nip: cleanNip(check.user.nip),
            nama: String(check.user.nama || ""),
            jabatan: String(check.user.jabatan || ""),
            status_kepegawaian: String(check.user.status_kepegawaian || ""),
            unitEsIi: String(check.user.unitEsIi || ""),
            role: roleNormalized,
            sub_role: check.user.sub_role ?? null,
            foto_url: check.user.foto_url ?? null,
            roleNormalized,
            isAdmin: roleNormalized === "admin" || roleNormalized === "super_admin",
          };
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function loadKp4AccessSettings(
  db: SupabaseClient,
  opts?: { bypassCache?: boolean }
): Promise<{
  toggles: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState };
  migrationPending: boolean;
}> {
  if (
    !opts?.bypassCache &&
    _kp4SettingsCache &&
    Date.now() - _kp4SettingsCache.ts < KP4_SETTINGS_CACHE_TTL_MS
  ) {
    return {
      toggles: _kp4SettingsCache.toggles,
      migrationPending: _kp4SettingsCache.migrationPending,
    };
  }

  const defaults: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState } = {
    user: {
      role_key: "user",
      enabled: false,
      updated_by_nip: null,
      updated_by_nama: null,
      updated_at: null,
    },
    normal: {
      role_key: "normal",
      enabled: false,
      updated_by_nip: null,
      updated_by_nama: null,
      updated_at: null,
    },
  };

  try {
    const { data, error } = await db
      .from("kp4_access_settings")
      .select("role_key, enabled, updated_by_nip, updated_by_nama, updated_at");
    if (error) {
      if (isMissingTableError(error)) {
        return { toggles: defaults, migrationPending: true };
      }
      throw error;
    }
    for (const row of data || []) {
      const k = row.role_key === "user" ? "user" : row.role_key === "normal" ? "normal" : null;
      if (k) {
        defaults[k] = {
          role_key: k,
          enabled: Boolean(row.enabled),
          updated_by_nip: row.updated_by_nip || null,
          updated_by_nama: row.updated_by_nama || null,
          updated_at: row.updated_at || null,
        };
      }
    }
    _kp4SettingsCache = { ts: Date.now(), toggles: defaults, migrationPending: false };
    return { toggles: defaults, migrationPending: false };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { toggles: defaults, migrationPending: true };
    }
    throw err;
  }
}

export async function resolveUserKp4Access(
  db: SupabaseClient,
  user: Kp4AuthenticatedUser
): Promise<Kp4AccessSummary> {
  const { toggles, migrationPending } = await loadKp4AccessSettings(db);

  let incomingReviewCount = 0;
  let pendingReviewCount = 0;

  if (!migrationPending) {
    try {
      const reviewStatuses = [
        "menunggu_review_atasan",
        "menunggu_ttd_atasan",
        "dikembalikan_perbaikan",
        "disetujui",
        "selesai",
      ];
      const [incomingRes, pendingRes] = await Promise.all([
        db
          .from("kp4_pengajuan")
          .select("id", { count: "exact", head: true })
          .eq("atasan_nip", user.nip)
          .in("status", reviewStatuses),
        db
          .from("kp4_pengajuan")
          .select("id", { count: "exact", head: true })
          .eq("atasan_nip", user.nip)
          .in("status", ["menunggu_review_atasan", "menunggu_ttd_atasan"]),
      ]);
      if (!incomingRes.error && typeof incomingRes.count === "number") {
        incomingReviewCount = incomingRes.count;
      }
      if (!pendingRes.error && typeof pendingRes.count === "number") {
        pendingReviewCount = pendingRes.count;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const perms = evaluateKp4Access({
    role: user.roleNormalized,
    userToggleEnabled: toggles.user.enabled,
    normalToggleEnabled: toggles.normal.enabled,
    incomingReviewCount,
    pendingReviewCount,
  });

  return {
    authenticated: true,
    userNip: cleanNip(user.nip),
    role: user.roleNormalized,
    isAdmin: user.isAdmin,
    ...perms,
    incomingReviewCount,
    pendingReviewCount,
    toggles,
    migrationPending,
  };
}
