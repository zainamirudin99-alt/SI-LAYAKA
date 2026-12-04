import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataUtamaEmployee, Kp4TemplateCategory } from "./constants";
import type { Kp4TemplateRecord } from "./document";
import { isMissingTableError } from "./db";
import {
  isValidUuid,
  validateKp4SubmissionPayload,
  type ValidatedKp4FormPayload,
} from "./validation";

export { isValidUuid, validateKp4SubmissionPayload, type ValidatedKp4FormPayload };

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

export async function fetchActiveKp4Template(
  db: SupabaseClient,
  kategori: Kp4TemplateCategory
): Promise<Kp4TemplateRecord | null> {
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
    if (data) return data as Kp4TemplateRecord;

    const { data: fallback } = await db
      .from("kp4_templates")
      .select("id, kategori, nama, tipe, file_id, storage_path")
      .eq("kategori", kategori)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    return (fallback as Kp4TemplateRecord | null) || null;
  } catch {
    return null;
  }
}
