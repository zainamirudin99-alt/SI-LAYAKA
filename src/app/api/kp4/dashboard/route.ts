import type { NextRequest } from "next/server";
import { getKp4AuthenticatedUser, loadKp4AccessSettings } from "@/lib/kp4/auth";
import {
  KP4_FINAL_DOC_STATUSES,
  isKp4Status,
  type Kp4Status,
  type Kp4SupportingLinks,
} from "@/lib/kp4/constants";
import { computeKp4DashboardAnalytics, type Kp4DashboardRow } from "@/lib/kp4/dashboard";
import { getKp4Supabase, isMissingTableError } from "@/lib/kp4/db";
import { kp4Json } from "@/lib/kp4/api-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MASTER_UNIT_CACHE_TTL_MS = 5 * 60 * 1000;
let _masterUnitCache: { ts: number; units: string[] } | null = null;

async function fetchMasterUnitEs2List(db: ReturnType<typeof getKp4Supabase>): Promise<string[]> {
  if (_masterUnitCache && Date.now() - _masterUnitCache.ts < MASTER_UNIT_CACHE_TTL_MS) {
    return _masterUnitCache.units;
  }
  try {
    const unitSet = new Set<string>();
    const { data: pimpinanRows } = await db.from("pimpinan").select("unit_es_ii").limit(500);
    for (const r of pimpinanRows || []) {
      const u = String(r.unit_es_ii || "").trim();
      if (u) unitSet.add(u);
    }

    // Paginate data_utama agar tidak terpotong batas default 1.000 baris PostgREST
    const pageSize = 1000;
    for (let from = 0; from < 10000; from += pageSize) {
      const { data: batch, error } = await db
        .from("data_utama")
        .select("unit_es_ii")
        .not("unit_es_ii", "is", null)
        .range(from, from + pageSize - 1);
      if (error || !Array.isArray(batch) || batch.length === 0) break;
      for (const r of batch) {
        const u = String(r.unit_es_ii || "").trim();
        if (u) unitSet.add(u);
      }
      if (batch.length < pageSize) break;
    }

    const units = Array.from(unitSet);
    if (units.length > 0) {
      _masterUnitCache = { ts: Date.now(), units };
    }
    return units;
  } catch {
    return [];
  }
}

async function fetchAllPengajuanForDashboard(
  db: ReturnType<typeof getKp4Supabase>,
  scopedUnit: string | null
): Promise<{ rows: Record<string, unknown>[]; error: unknown }> {
  const out: Record<string, unknown>[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 10000; from += pageSize) {
    let query = db
      .from("kp4_pengajuan")
      .select(
        "id, tahun, nip, nama_lengkap, unit_es_ii, jabatan, kategori_template, link_kp4_lama, ada_perubahan_data, link_cortex_pajak, dokumen_pendukung, data_tambahan, status, atasan_nama, atasan_nip, submitted_at, approved_at, completed_at, created_at, dokumen_filename_base"
      )
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);

    if (scopedUnit) {
      query = query.eq("unit_es_ii", scopedUnit);
    }

    const { data, error } = await query;
    if (error) return { rows: out, error };
    const batch = (data || []) as Record<string, unknown>[];
    out.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { rows: out, error: null };
}

export async function GET(req: NextRequest) {
  try {
    const user = await getKp4AuthenticatedUser(req);
    if (!user) return kp4Json({ success: false, message: "Sesi tidak valid." }, 401);

    const sp = req.nextUrl.searchParams;
    const scope = (sp.get("scope") || "kp4").trim().toLowerCase();

    if (scope === "main") {
      if (!user.isAdmin && user.roleNormalized !== "user") {
        return kp4Json(
          { success: false, message: "Statistik KP4 tidak tersedia untuk kategori akun ini." },
          403
        );
      }
    } else if (!user.isAdmin) {
      return kp4Json(
        {
          success: false,
          message: "Dashboard KP4 hanya dapat diakses oleh Admin dan Super Admin.",
        },
        403
      );
    }

    const tahunParam = sp.get("tahun");
    const tahun = tahunParam && /^\d{4}$/.test(tahunParam) ? Number(tahunParam) : null;
    const requestedUnit = (sp.get("unit") || "").trim() || null;
    const requestedStatus = (sp.get("status") || "").trim() || null;

    const scopedUserUnit =
      !user.isAdmin && user.roleNormalized === "user"
        ? String(user.unitEsIi || "").trim() || "__NO_UNIT__"
        : null;
    const effectiveUnit = scopedUserUnit ?? requestedUnit;

    const db = getKp4Supabase();

    const [pengajuanRes, masterUnits, accessSettings] = await Promise.all([
      fetchAllPengajuanForDashboard(db, scopedUserUnit),
      user.isAdmin
        ? fetchMasterUnitEs2List(db)
        : Promise.resolve(scopedUserUnit && scopedUserUnit !== "__NO_UNIT__" ? [scopedUserUnit] : []),
      user.isAdmin && scope === "kp4"
        ? loadKp4AccessSettings(db)
        : Promise.resolve(null),
    ]);

    if (pengajuanRes.error) {
      if (isMissingTableError(pengajuanRes.error)) {
        const emptyAnalytics = computeKp4DashboardAnalytics({
          allRows: [],
          allMasterUnits: masterUnits,
          tahun,
          unit: effectiveUnit === "__NO_UNIT__" ? null : effectiveUnit,
          status: requestedStatus,
        });
        return kp4Json({
          success: true,
          migrationPending: true,
          role: user.roleNormalized,
          scopedUnit: user.isAdmin ? null : user.unitEsIi || null,
          toggles: accessSettings?.toggles || null,
          analytics: emptyAnalytics,
        });
      }
      throw pengajuanRes.error;
    }

    const rows: Kp4DashboardRow[] = pengajuanRes.rows.map((r) => {
      const st: Kp4Status = isKp4Status(r.status) ? r.status : "draft";
      const extra =
        r.data_tambahan && typeof r.data_tambahan === "object"
          ? (r.data_tambahan as Record<string, unknown>)
          : null;
      return {
        id: String(r.id),
        tahun: Number(r.tahun) || new Date().getFullYear(),
        nip: String(r.nip || ""),
        nama_lengkap: String(r.nama_lengkap || ""),
        unit_es_ii: String(r.unit_es_ii || ""),
        jabatan: String(r.jabatan || ""),
        kategori_template: String(r.kategori_template || "PNS"),
        link_kp4_lama: String(r.link_kp4_lama || ""),
        ada_perubahan_data: Boolean(r.ada_perubahan_data),
        nik_identitas: extra?.nik ? String(extra.nik) : null,
        link_cortex_pajak: (r.link_cortex_pajak as string | null) || null,
        dokumen_pendukung:
          r.dokumen_pendukung && typeof r.dokumen_pendukung === "object"
            ? (r.dokumen_pendukung as Partial<Kp4SupportingLinks>)
            : null,
        status: st,
        atasan_nama: String(r.atasan_nama || ""),
        atasan_nip: String(r.atasan_nip || ""),
        submitted_at: (r.submitted_at as string | null) || null,
        approved_at: (r.approved_at as string | null) || null,
        completed_at: (r.completed_at as string | null) || null,
        created_at: String(r.created_at || new Date().toISOString()),
        dokumen_filename_base: (r.dokumen_filename_base as string | null) || null,
        dokumen_ready: KP4_FINAL_DOC_STATUSES.has(st),
      };
    });

    const analytics = computeKp4DashboardAnalytics({
      allRows: rows,
      allMasterUnits: masterUnits,
      tahun,
      unit: effectiveUnit === "__NO_UNIT__" ? null : effectiveUnit,
      status: requestedStatus,
    });

    return kp4Json({
      success: true,
      migrationPending: false,
      role: user.roleNormalized,
      scopedUnit: user.isAdmin ? null : user.unitEsIi || null,
      toggles: accessSettings?.toggles || null,
      analytics,
    });
  } catch (err) {
    console.error("[GET /api/kp4/dashboard] error:", err);
    return kp4Json({ success: false, message: "Gagal memuat analitik Dashboard KP4." }, 500);
  }
}
