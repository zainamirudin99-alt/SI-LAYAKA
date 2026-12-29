import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  matchMenuTemplateCategory,
  type DataUtamaEmployee,
  type Kp4TemplateCategory,
} from "./constants";
import type { Kp4TemplateRecord } from "./document";
import { isMissingTableError } from "./db";
import {
  isValidUuid,
  validateKp4SubmissionPayload,
  type ValidatedKp4FormPayload,
} from "./validation";

export {
  isValidUuid,
  matchMenuTemplateCategory,
  validateKp4SubmissionPayload,
  type ValidatedKp4FormPayload,
};

export const KP4_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

export function kp4Json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: KP4_NO_STORE_HEADERS });
}

import { cleanNip } from "./permissions";

function scoreEmployeeCompleteness(row: Record<string, unknown>): number {
  let score = 0;
  if (String(row.nama_lengkap || "").trim()) score += 3;
  if (String(row.unit_es_ii || "").trim()) score += 3;
  if (String(row.status_kepegawaian || "").trim()) score += 2;
  if (String(row.jenis_peg || "").trim()) score += 2;
  if (String(row.jabatan || "").trim()) score += 1;
  if (String(row.tgl_lhr || "").trim()) score += 1;
  return score;
}

export async function fetchEmployeeFromDataUtama(
  db: SupabaseClient,
  nip: string
): Promise<DataUtamaEmployee | null> {
  const selectCols =
    "nip, nama_lengkap, nama, tmp_lhr, tgl_lhr, jns_kel, agama, status_menikah, tmt_pengangkatan, golongan, pangkat, tmt_gol, jabatan, jenis_jab, pendidikan, jurusan, jenis_peg, status_kepegawaian, unit_es_ii, unit_es_iii, unit_es_iv, tmt_awal_bekerja_di_undip, alamat, nomor_telepon, no_hp";
  const targetClean = cleanNip(nip);
  if (!targetClean) return null;

  const pickBest = (rows: unknown[] | null | undefined): DataUtamaEmployee | null => {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const matched = rows
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
      .filter((r) => cleanNip(r.nip).toLowerCase() === targetClean.toLowerCase());
    const pool = matched.length > 0 ? matched : (rows as Record<string, unknown>[]);
    if (pool.length === 0) return null;
    const sorted = [...pool].sort(
      (a, b) => scoreEmployeeCompleteness(b) - scoreEmployeeCompleteness(a)
    );
    return sorted[0] as unknown as DataUtamaEmployee;
  };

  // Gunakan .limit(5) alih-alih .maybeSingle() agar duplikat NIP di data_utama tidak memicu PGRST116 (404 palsu)
  const { data, error } = await db
    .from("data_utama")
    .select(selectCols)
    .eq("nip", targetClean)
    .limit(5);

  if (!error) {
    const exact = pickBest(data);
    if (exact) return exact;
  }

  // Fallback case-insensitive / spasi pinggir untuk NIP seperti h.7. vs H.7.
  const escapedPattern = targetClean.replace(/[\\%_]/g, "\\$&");
  const { data: ilikeRows, error: ilikeErr } = await db
    .from("data_utama")
    .select(selectCols)
    .ilike("nip", escapedPattern)
    .limit(5);

  if (!ilikeErr) {
    const fuzzy = pickBest(ilikeRows);
    if (fuzzy) return fuzzy;
  }

  return null;
}

/**
 * Mengambil template aktif KP4 dengan prioritas:
 * 1) Tabel utama `templates` (Menu Manajemen Template SI-LAYAKA: Layanan = 'KP4',
 *    Sub-menu = 'PNS' atau 'Pegawai Tetap Undip Non ASN') — terbaru.
 * 2) Fallback tabel `kp4_templates` (template bawaan sistem).
 */
export async function fetchActiveKp4Template(
  db: SupabaseClient,
  kategori: Kp4TemplateCategory
): Promise<Kp4TemplateRecord | null> {
  // 1. Cek Menu Manajemen Template SI-LAYAKA (tabel `templates`)
  try {
    const { data: menuTemplates, error: menuErr } = await db
      .from("templates")
      .select("id, judul, file_id, layanan, sub_menu, tipe, dibuat_pada")
      .eq("layanan", "KP4")
      .order("dibuat_pada", { ascending: false })
      .limit(20);

    if (!menuErr && Array.isArray(menuTemplates)) {
      const matched = menuTemplates.find((row) =>
        matchMenuTemplateCategory(row.sub_menu, kategori)
      );
      if (matched) {
        const tipeNorm = String(matched.tipe || "gdocs").toLowerCase() === "docx" ? "docx" : "gdocs";
        return {
          id: String(matched.id),
          kategori,
          nama: String(matched.judul || `Template KP4 ${kategori}`),
          tipe: tipeNorm,
          file_id: matched.file_id || null,
          storage_path: tipeNorm === "docx" ? matched.file_id || null : null,
          source: "templates",
        };
      }
    }
  } catch {
    // Fall through to kp4_templates fallback
  }

  // 2. Fallback ke kp4_templates (bawaan sistem)
  try {
    const { data, error } = await db
      .from("kp4_templates")
      .select("id, kategori, nama, tipe, file_id, storage_path")
      .eq("kategori", kategori)
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) return null;
      throw error;
    }
    if (data) return { ...(data as Kp4TemplateRecord), source: "kp4_templates" };

    const { data: fallback } = await db
      .from("kp4_templates")
      .select("id, kategori, nama, tipe, file_id, storage_path")
      .eq("kategori", kategori)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    return fallback ? { ...(fallback as Kp4TemplateRecord), source: "kp4_templates" } : null;
  } catch {
    return null;
  }
}
