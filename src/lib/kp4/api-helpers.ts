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

export async function fetchEmployeeFromDataUtama(
  db: SupabaseClient,
  nip: string
): Promise<DataUtamaEmployee | null> {
  const { data, error } = await db
    .from("data_utama")
    .select(
      "nip, nama_lengkap, nama, tmp_lhr, tgl_lhr, jns_kel, agama, status_menikah, tmt_pengangkatan, golongan, pangkat, tmt_gol, jabatan, jenis_jab, pendidikan, jurusan, jenis_peg, status_kepegawaian, unit_es_ii, unit_es_iii, unit_es_iv, tmt_awal_bekerja_di_undip, alamat, nomor_telepon, no_hp"
    )
    .eq("nip", nip)
    .maybeSingle();

  if (error || !data) return null;
  return data as DataUtamaEmployee;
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
