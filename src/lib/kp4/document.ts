import crypto from "node:crypto";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildKp4FilenameBase,
  type DataUtamaEmployee,
  type Kp4AnakItem,
  type Kp4ExtraFormData,
  type Kp4PasanganData,
  type Kp4TemplateCategory,
} from "./constants";
import { formatOptionalMixedIncome, formatRupiahForDocument } from "./currency";
import { generateKp4PdfBuffer, type Kp4PdfDocumentInput } from "./pdf";
import { normalizeSignaturePngDataUrl } from "./signature-image";

export interface Kp4EmployeeExtraProfile {
  tmp_lhr?: string | null;
  tgl_lhr?: string | null;
  agama?: string | null;
  status_menikah?: string | null;
  alamat?: string | null;
  unit_es_ii?: string | null;
  unit_es_iii?: string | null;
  unit_es_iv?: string | null;
  tmt_pengangkatan?: string | null;
  tmt_gol?: string | null;
  tmt_awal_bekerja_di_undip?: string | null;
  pendidikan?: string | null;
  jurusan?: string | null;
  jenis_jab?: string | null;
  nomor_telepon?: string | null;
  no_hp?: string | null;
}

export function buildKp4ExtraProfile(
  employee: DataUtamaEmployee | null | undefined
): Kp4EmployeeExtraProfile | undefined {
  if (!employee) return undefined;
  return {
    tmp_lhr: employee.tmp_lhr,
    tgl_lhr: employee.tgl_lhr,
    agama: employee.agama,
    status_menikah: employee.status_menikah,
    alamat: employee.alamat,
    unit_es_ii: employee.unit_es_ii,
    unit_es_iii: employee.unit_es_iii,
    unit_es_iv: employee.unit_es_iv,
    tmt_pengangkatan: employee.tmt_pengangkatan,
    tmt_gol: employee.tmt_gol,
    tmt_awal_bekerja_di_undip: employee.tmt_awal_bekerja_di_undip,
    pendidikan: employee.pendidikan,
    jurusan: employee.jurusan,
    jenis_jab: employee.jenis_jab,
    nomor_telepon: employee.nomor_telepon,
    no_hp: employee.no_hp,
  };
}

export interface Kp4PengajuanDocRecord {
  id: string;
  tahun: number;
  nip: string;
  nama_lengkap: string;
  jns_kel?: string | null;
  jenis_peg?: string | null;
  status_kepegawaian?: string | null;
  kategori_template: Kp4TemplateCategory;
  pangkat?: string | null;
  golongan?: string | null;
  jabatan?: string | null;
  unit_es_ii?: string | null;
  unit_es_iii?: string | null;
  unit_es_iv?: string | null;
  agama?: string | null;
  tmp_lhr?: string | null;
  tgl_lhr?: string | null;
  status_menikah?: string | null;
  alamat?: string | null;
  data_tambahan?: Kp4ExtraFormData | null;
  atasan_nip?: string | null;
  atasan_nama?: string | null;
  atasan_jabatan?: string | null;
  atasan_tutam?: string | null;
  atasan_unit?: string | null;
  atasan_resolution_meta?: Record<string, unknown> | null;
  status: string;
  dokumen_filename_base?: string | null;
  dokumen_sha256?: string | null;
  dokumen_gdocs_url?: string | null;
  created_at?: string | null;
}

export interface Kp4TemplateRecord {
  id: string;
  kategori: Kp4TemplateCategory;
  nama: string;
  tipe: "builtin" | "docx" | "gdocs";
  file_id?: string | null;
  storage_path?: string | null;
  source?: "templates" | "kp4_templates" | "builtin";
}

export interface ScannedKp4TemplatePlaceholderField {
  key: string;
  label: string;
  inputType: "text" | "date" | "currency";
}

export interface ScannedKp4TemplateInfo {
  allKeys: string[];
  loopNames: string[];
  bracketWarnings: string[];
  extraInputFields: ScannedKp4TemplatePlaceholderField[];
  matchedFieldTags: Record<string, string[]>;
  source: "gdocs_txt" | "docx_xml" | "gas_scan" | "builtin" | "none";
}

const STEP2_STANDARD_FIELD_TAG_GROUPS: Readonly<Record<string, readonly string[]>> = {
  nik: ["nik"],
  status_perkawinan: ["status_perkawinan", "status_menikah"],
  mkg_tahun: ["masa_kerja_tahun", "mkg_tahun", "mk_tahun", "tahun_mkg", "tahun_masa_kerja", "mkg_th", "mkg_thn", "masa_kerja_golongan", "mkg", "masa_kerja"],
  mkg_bulan: ["masa_kerja_bulan", "mkg_bulan", "mk_bulan", "bulan_mkg", "bulan_masa_kerja", "mkg_bln", "masa_kerja_golongan", "mkg", "masa_kerja"],
  dasar_gaji: ["dasar_gaji", "peraturan_gaji", "digaji_menurut"],
  gaji_pokok: ["gaji_pokok", "gaji", "gaji_pokok_terakhir"],
  tmt_gaji: ["tmt_gaji", "tmt_gaji_pokok", "mulai_gaji", "mulai_gaji_pokok", "tmt_mulai_gaji", "tanggal_mulai_gaji", "tgl_mulai_gaji", "mulai", "berlaku_mulai"],
  pekerjaan_sampingan: ["pekerjaan_sampingan", "jabatan_sampingan", "kerja_sampingan", "pekerjaan_lain", "bekerja_pula_sebagai", "sebagai"],
  penghasilan_sampingan: ["penghasilan_sampingan", "penghasilan_tambahan", "besar_penghasilan_sampingan"],
  gaji_pensiun: ["gaji_pensiun", "penghasilan_pensiun", "pensiun", "pensiun_janda"],
  kota_ttd: ["kota", "kota_ttd", "kota_surat", "tempat", "tempat_ttd", "tempat_surat", "lokasi"],
  alamat: ["alamat", "alamat_lengkap", "alamat_tempat_tinggal", "tempat_tinggal"],
  pimpinan_unit_kerja: ["pimpinan_unit_kerja", "detail_tutam", "atasan_tutam", "tutam_atasan", "tutam_atasan_langsung", "nama_tutam_atasan", "detail_tutam_atasan", "jabatan_pimpinan", "jabatan_pimpinan_unit_kerja", "atasan_jabatan", "jabatan_atasan", "jabatan_atasan_langsung"],
};

const KP4_SIGNATURE_OR_MEDIA_KEY_RE =
  /(^|_)(ttd|tanda_tangan|signature|foto|pas_foto|photo|pasfoto|qr)($|_)/i;

const KNOWN_KP4_AUTO_OR_STANDARD_KEYS: ReadonlySet<string> = new Set([
  // Identitas & kepegawaian (auto dari data_utama)
  "tahun",
  "kategori_template",
  "nama_lengkap",
  "nama",
  "nama_pegawai",
  "nip",
  "nppu",
  "nupk",
  "nip_nppu",
  "nip_pegawai",
  "nik",
  "tmp_lhr",
  "tempat_lahir",
  "tgl_lhr",
  "tanggal_lahir",
  "tempat_tanggal_lahir",
  "ttl",
  "jns_kel",
  "jenis_kelamin",
  "agama",
  "jenis_peg",
  "jenis_pegawai",
  "status_kepegawaian",
  "status_pegawai",
  "tmt_pengangkatan",
  "tmt_cpns",
  "tmt_gol",
  "tmt_golongan",
  "tmt_awal_bekerja_di_undip",
  "pendidikan",
  "jurusan",
  "no_hp",
  "nomor_telepon",
  "pangkat",
  "golongan",
  "gol",
  "pangkat_golongan",
  "pangkat_gol",
  "jabatan",
  "jenis_jab",
  "unit_es_ii",
  "unit_es_2",
  "unit_es2",
  "unit_esii",
  "unit_eselon_ii",
  "unit_eselon_2",
  "unit_kerja_es_ii",
  "unit_kerja_ii",
  "unit_kerja_2",
  "unit_kerja_pegawai",
  "nama_unit_kerja",
  "nama_unit",
  "satuan_kerja",
  "satker",
  "unit_es_iii",
  "unit_es_iv",
  "unit_kerja",
  "unit",
  "fakultas",
  "instansi",
  "status_menikah",
  "status_perkawinan",
  "alamat",
  "alamat_lengkap",
  "alamat_tempat_tinggal",
  "tempat_tinggal",
  // Form standar Tahap 2 (MKG, gaji, sampingan, pensiun, kota/tanggal)
  "masa_kerja_tahun",
  "mkg_tahun",
  "mk_tahun",
  "tahun_mkg",
  "tahun_masa_kerja",
  "mkg_th",
  "mkg_thn",
  "masa_kerja_bulan",
  "mkg_bulan",
  "mk_bulan",
  "bulan_mkg",
  "bulan_masa_kerja",
  "mkg_bln",
  "masa_kerja_golongan",
  "mkg",
  "masa_kerja",
  "gaji_pokok",
  "gaji",
  "gaji_pokok_terakhir",
  "tmt_gaji",
  "tmt_gaji_pokok",
  "mulai_gaji",
  "mulai_gaji_pokok",
  "tmt_mulai_gaji",
  "tanggal_mulai_gaji",
  "tgl_mulai_gaji",
  "mulai",
  "berlaku_mulai",
  "dasar_gaji",
  "peraturan_gaji",
  "digaji_menurut",
  "pekerjaan_sampingan",
  "jabatan_sampingan",
  "kerja_sampingan",
  "pekerjaan_lain",
  "bekerja_pula_sebagai",
  "sebagai",
  "penghasilan_sampingan",
  "penghasilan_tambahan",
  "besar_penghasilan_sampingan",
  "gaji_pensiun",
  "penghasilan_pensiun",
  "pensiun",
  "pensiun_janda",
  // Keluarga & loop item fields
  "nama_pasangan",
  "nama_suami_istri",
  "tmp_lhr_pasangan",
  "tempat_lahir_pasangan",
  "tgl_lhr_pasangan",
  "tanggal_lahir_pasangan",
  "ttl_pasangan",
  "pekerjaan_pasangan",
  "penghasilan_pasangan",
  "tgl_menikah",
  "tanggal_menikah",
  "tgl_kawin",
  "tanggal_perkawinan",
  "tgl_perkawinan",
  "nip_pasangan",
  "instansi_pasangan",
  "jumlah_anak",
  "anak",
  "anak_loop",
  "daftar_anak",
  "keluarga",
  "keluarga_loop",
  "susunan_keluarga",
  "susunan_keluarga_loop",
  "daftar_keluarga",
  "anggota_keluarga",
  "tanggungan",
  "data_keluarga",
  "no",
  "nama_keluarga",
  "nama_anggota",
  "nama_istri_suami_anak",
  "hubungan",
  "relasi",
  "tgl_lahir",
  "kelahiran",
  "umur",
  "usia",
  "kelahiran_umur",
  "tgl_lahir_umur",
  "tanggal_lahir_umur",
  "perkawinan",
  "pekerjaan",
  "pekerjaan_sekolah",
  "sekolah",
  "pendidikan_atau_pekerjaan",
  "status",
  "status_kode",
  "status_anak",
  "status_keluarga",
  "ket",
  "keterangan",
  "ditanggung",
  // Tanggal, kota & atasan langsung
  "kota",
  "kota_ttd",
  "kota_surat",
  "tempat",
  "tempat_ttd",
  "tempat_surat",
  "lokasi",
  "tanggal_surat",
  "tgl_surat",
  "tanggal",
  "tanggal_ttd",
  "tgl_ttd",
  "tgl_buat",
  "tanggal_buat",
  "today",
  "pimpinan_unit_kerja",
  "detail_tutam",
  "atasan_tutam",
  "tutam_atasan",
  "tutam_atasan_langsung",
  "nama_tutam_atasan",
  "detail_tutam_atasan",
  "jabatan_pimpinan",
  "jabatan_pimpinan_unit_kerja",
  "atasan_jabatan",
  "jabatan_atasan",
  "jabatan_atasan_langsung",
  "jabatan_pejabat",
  "nama_pimpinan",
  "nama_pimpinan_unit_kerja",
  "pimpinan_nama",
  "atasan_nama",
  "nama_atasan",
  "nama_atasan_langsung",
  "nama_pejabat",
  "pejabat_nama",
  "nip_pimpinan",
  "nppu_pimpinan",
  "nip_nppu_pimpinan",
  "nip_nppu_atasan",
  "atasan_nip",
  "nip_atasan",
  "nip_atasan_langsung",
  "nppu_atasan",
  "nip_pejabat",
  "atasan_unit",
  "unit_atasan",
  "unit_pimpinan",
  "ttd_pengusul",
  "ttd_pegawai",
  "tanda_tangan_pegawai",
  "ttd_atasan",
  "ttd_atasan_langsung",
  "ttd",
  "signature",
  "foto",
  "pas_foto",
]);

function formatPlaceholderLabel(key: string): string {
  return String(key || "")
    .replace(/[_.-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function inferPlaceholderInputType(key: string): "text" | "date" | "currency" {
  const lower = key.toLowerCase();
  if (/^(tgl|tmt|tanggal|mulai)_|_(tgl|tmt|tanggal)$/.test(lower)) return "date";
  if (/(gaji|penghasilan|tunjangan|nominal|honor|upah)/.test(lower)) return "currency";
  return "text";
}

function isIndexedFamilyKey(key: string): boolean {
  return /^(anak|keluarga|susunan_keluarga|anggota)_\d+_/i.test(key);
}

/**
 * Mengekstrak daftar placeholder {{...}}, loop tabel {{#...}}, serta peringatan
 * penulisan kurung siku [...] (seperti [pimpinan_unit_kerja]) dari teks template KP4.
 */
export function extractPlaceholdersFromTemplateText(
  rawText: string,
  source: ScannedKp4TemplateInfo["source"] = "gdocs_txt"
): ScannedKp4TemplateInfo {
  const text = String(rawText || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/\u00A0/g, " ");
  const allKeysSet = new Set<string>();
  const loopNamesSet = new Set<string>();
  const bracketWarningsSet = new Set<string>();

  // 1. Loop markers {{#name}} atau {#name}
  const loopRe = /\{\{?\s*#\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}?\}/g;
  let lm: RegExpExecArray | null;
  while ((lm = loopRe.exec(text)) !== null) {
    if (lm[1]) loopNamesSet.add(lm[1].trim());
  }

  // 2. Placeholder {{ key }} (termasuk variasi dengan filter "| ..." atau dropdown "[...]")
  const tagRe = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(text)) !== null) {
    const rawExpr = String(tm[1] || "").trim();
    if (!rawExpr) continue;
    if (rawExpr.startsWith("#") || rawExpr.startsWith("/") || rawExpr.startsWith("^")) continue;
    if (/^set\s+/i.test(rawExpr)) continue;

    // Ambil identifier utama sebelum filter "|" atau dropdown "[...]"
    const baseSegment = rawExpr.split("|")[0].trim().replace(/\s*\[[^\]]*\]$/, "").trim();
    if (/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(baseSegment)) {
      allKeysSet.add(baseSegment);
    }
  }

  // 3. Deteksi potensi placeholder kurung siku tunggal seperti [pimpinan_unit_kerja]
  //    (hanya snake_case dengan underscore agar tidak menangkap teks biasa seperti [1] / [OPSIONAL])
  const bracketRe = /\[([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\]/g;
  let bm: RegExpExecArray | null;
  while ((bm = bracketRe.exec(text)) !== null) {
    if (bm[1] && bm[1].length <= 48) {
      bracketWarningsSet.add(bm[1]);
    }
  }

  const allKeys = Array.from(allKeysSet);
  const extraInputFields: ScannedKp4TemplatePlaceholderField[] = [];
  const seenExtraLower = new Set<string>();

  for (const key of allKeys) {
    const lower = key.toLowerCase();
    if (
      KNOWN_KP4_AUTO_OR_STANDARD_KEYS.has(lower) ||
      KP4_SIGNATURE_OR_MEDIA_KEY_RE.test(lower) ||
      loopNamesSet.has(key) ||
      loopNamesSet.has(lower) ||
      isIndexedFamilyKey(lower) ||
      seenExtraLower.has(lower)
    ) {
      continue;
    }
    seenExtraLower.add(lower);
    extraInputFields.push({
      key,
      label: formatPlaceholderLabel(key),
      inputType: inferPlaceholderInputType(key),
    });
  }

  const matchedFieldTags: Record<string, string[]> = {};
  const keyLowerToRaw = new Map<string, string>();
  for (const key of allKeys) {
    const low = key.toLowerCase();
    if (!keyLowerToRaw.has(low)) keyLowerToRaw.set(low, key);
  }
  for (const [groupKey, aliases] of Object.entries(STEP2_STANDARD_FIELD_TAG_GROUPS)) {
    const matched: string[] = [];
    for (const alias of aliases) {
      const original = keyLowerToRaw.get(alias);
      if (original && !matched.includes(original)) {
        matched.push(original);
      }
    }
    if (matched.length > 0) {
      matchedFieldTags[groupKey] = matched;
    }
  }

  return {
    allKeys,
    loopNames: Array.from(loopNamesSet),
    bracketWarnings: Array.from(bracketWarningsSet),
    extraInputFields,
    matchedFieldTags,
    source,
  };
}

const TEMPLATE_SCAN_CACHE = new Map<string, { expiresAt: number; info: ScannedKp4TemplateInfo }>();
const TEMPLATE_SCAN_TTL_MS = 2 * 60 * 1000;

export async function scanKp4TemplatePlaceholders(
  db: SupabaseClient | null,
  template: Kp4TemplateRecord | null | undefined
): Promise<ScannedKp4TemplateInfo> {
  const empty: ScannedKp4TemplateInfo = {
    allKeys: [],
    loopNames: [],
    bracketWarnings: [],
    extraInputFields: [],
    matchedFieldTags: {},
    source: template?.tipe === "builtin" ? "builtin" : "none",
  };
  if (!template || template.tipe === "builtin") return empty;

  const cacheKey = `${template.id || ""}|${template.tipe}|${template.file_id || template.storage_path || ""}`;
  const cached = TEMPLATE_SCAN_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.info;
  }

  let result: ScannedKp4TemplateInfo = empty;

  if (template.tipe === "docx") {
    try {
      const buf = await fetchCustomTemplateBuffer(db, template);
      if (buf) {
        const zip = new PizZip(buf);
        cleanKp4WordXmlBraces(zip);
        const xmlFiles = Object.keys(zip.files).filter((name) =>
          /^word\/(document|header\d*|footer\d*)\.xml$/i.test(name)
        );
        const combinedText = xmlFiles
          .map((name) => {
            const raw = zip.file(name)?.asText() || "";
            return raw.replace(/<[^>]+>/g, " ");
          })
          .join("\n");
        result = extractPlaceholdersFromTemplateText(combinedText, "docx_xml");
      }
    } catch {
      // Non-fatal fallback
    }
  } else if (template.tipe === "gdocs" && template.file_id) {
    const cleanId = extractCleanGoogleFileId(template.file_id);
    if (cleanId) {
      // 1. Fast direct export?format=txt
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 4500);
      try {
        const res = await fetch(
          `https://docs.google.com/document/d/${encodeURIComponent(cleanId)}/export?format=txt`,
          {
            redirect: "follow",
            signal: ctrl.signal,
            headers: { "User-Agent": BROWSER_USER_AGENT },
          }
        );
        clearTimeout(timeout);
        if (res.ok) {
          const txt = await res.text();
          if (txt && !/^<!DOCTYPE html/i.test(txt.trim())) {
            result = extractPlaceholdersFromTemplateText(txt, "gdocs_txt");
          }
        }
      } catch {
        clearTimeout(timeout);
      }

      // 2. Fallback GAS scanTemplateFormulas bila dokumen private
      if (result.allKeys.length === 0 && process.env.GOOGLE_SCRIPT_URL) {
        const gasCtrl = new AbortController();
        const gasTimeout = setTimeout(() => gasCtrl.abort(), 5500);
        try {
          const gasRes = await fetch(process.env.GOOGLE_SCRIPT_URL, {
            method: "POST",
            redirect: "follow",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              method: "scanTemplateFormulas",
              params: [
                crypto.randomUUID(),
                { sourceType: "gdrive", driveUrl: cleanId },
              ],
              remoteSession: {
                id: crypto.randomUUID(),
                data: { nip: "system", nama_lengkap: "System", role: "admin" },
              },
            }),
            signal: gasCtrl.signal,
          });
          clearTimeout(gasTimeout);
          if (gasRes.ok) {
            const json = (await gasRes.json().catch(() => null)) as {
              success?: boolean;
              tagNilai?: string[];
              variables?: string[];
              tags?: string[];
            } | null;
            const rawVars = Array.isArray(json?.tagNilai)
              ? json.tagNilai
              : Array.isArray(json?.variables)
                ? json.variables
                : Array.isArray(json?.tags)
                  ? json.tags
                  : [];
            if (rawVars.length > 0) {
              const synthetic = rawVars.map((v) => `{{${String(v || "").trim()}}}`).join(" ");
              result = extractPlaceholdersFromTemplateText(synthetic, "gas_scan");
            }
          }
        } catch {
          clearTimeout(gasTimeout);
        }
      }
    }
  }

  TEMPLATE_SCAN_CACHE.set(cacheKey, {
    expiresAt: Date.now() + TEMPLATE_SCAN_TTL_MS,
    info: result,
  });
  return result;
}

const MAX_SIGNATURE_BYTES = 260 * 1024;
const PNG_SIGNATURE_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function validateSignatureDataUrl(raw: unknown): {
  valid: boolean;
  dataUrl?: string;
  buffer?: Buffer;
  error?: string;
} {
  if (typeof raw !== "string" || !raw.trim()) {
    return { valid: false, error: "Gambar tanda tangan tidak boleh kosong." };
  }
  const clean = raw.trim();
  const match = clean.match(/^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    return { valid: false, error: "Format tanda tangan harus berupa gambar PNG yang valid." };
  }
  const buf = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
  if (buf.length < 120) {
    return { valid: false, error: "Tanda tangan terlalu kosong. Gambar tanda tangan terlebih dahulu." };
  }
  if (buf.length > MAX_SIGNATURE_BYTES) {
    return { valid: false, error: "Ukuran gambar tanda tangan melebihi batas maksimum (250 KB)." };
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE_MAGIC)) {
    return { valid: false, error: "Header berkas PNG tanda tangan tidak valid." };
  }
  if (buf.length < 24 || buf.subarray(12, 16).toString("ascii") !== "IHDR") {
    return { valid: false, error: "Struktur IHDR berkas PNG tanda tangan tidak valid." };
  }
  const pngWidth = buf.readUInt32BE(16);
  const pngHeight = buf.readUInt32BE(20);
  if (pngWidth < 16 || pngHeight < 16 || pngWidth > 2000 || pngHeight > 2000) {
    return {
      valid: false,
      error: "Dimensi gambar tanda tangan tidak valid (harus antara 16x16 hingga 2000x2000 px).",
    };
  }
  return { valid: true, dataUrl: clean, buffer: buf };
}

export function computeSignatureHash(params: {
  pengajuanId: string;
  signerRole: "pengusul" | "atasan";
  signerNip: string;
  signedAt: string;
  signatureDataUrl: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      `${params.pengajuanId}|${params.signerRole}|${params.signerNip}|${params.signedAt}|${params.signatureDataUrl}`
    )
    .digest("hex");
}

export function computeDocumentHash(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function escapeHtml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateId(dateInput?: string | null): string {
  if (!dateInput) {
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }).format(new Date());
  }
  const trimmed = String(dateInput).trim();
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = isoDateOnly
    ? new Date(Date.UTC(Number(isoDateOnly[1]), Number(isoDateOnly[2]) - 1, Number(isoDateOnly[3]), 12))
    : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(d);
}

function formatOptionalDateId(dateInput?: string | null): string {
  const trimmed = String(dateInput || "").trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return formatDateId(trimmed);
  }
  return trimmed;
}

function nonEmptyOrDash(val: unknown): string {
  const s = String(val ?? "").trim();
  if (!s || s.toLowerCase() === "undefined" || s.toLowerCase() === "null") {
    return "-";
  }
  return s;
}

function formatKp4JenisKelamin(val: unknown): string {
  const s = nonEmptyOrDash(val);
  if (s === "-") return "-";
  const up = s.toUpperCase();
  if (up === "L" || up.includes("LAKI") || up.includes("PRIA")) return "Laki-laki";
  if (up === "P" || up.includes("PEREMPUAN") || up.includes("WANITA")) return "Perempuan";
  return s;
}

function computeAgeYears(dateInput?: string | null): number | null {
  const trimmed = String(dateInput || "").trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let year: number;
  let month: number;
  let day: number;
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    year = parsed.getUTCFullYear();
    month = parsed.getUTCMonth() + 1;
    day = parsed.getUTCDate();
  }
  if (!year || year < 1900 || year > 2100) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - year;
  const mDiff = now.getUTCMonth() + 1 - month;
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < day)) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? age : null;
}

function getChildStatusCode(statusAnak?: string | null): string {
  const s = String(statusAnak || "").trim().toLowerCase();
  if (s.includes("tiri") || s === "at") return "AT";
  if (s.includes("angkat") || s === "aa") return "AA";
  return "AK";
}

export function buildKp4DocumentModel(
  record: Kp4PengajuanDocRecord,
  signatures: {
    pengusulDataUrl?: string | null;
    atasanDataUrl?: string | null;
  },
  extraProfile?: Kp4EmployeeExtraProfile,
  opts?: {
    templatePlaceholderKeys?: string[];
    templateLoopNames?: string[];
  }
): {
  pdfInput: Kp4PdfDocumentInput;
  placeholders: Record<string, unknown>;
  filenameBase: string;
} {
  const extra: Kp4ExtraFormData = record.data_tambahan || {};
  const tmpLhr = String(extraProfile?.tmp_lhr ?? record.tmp_lhr ?? "").trim();
  const tglLhrRaw = String(extraProfile?.tgl_lhr ?? record.tgl_lhr ?? "").trim();
  const tglLhr = formatOptionalDateId(tglLhrRaw);
  const ttl = [tmpLhr, tglLhr].filter(Boolean).join(", ") || "-";
  const agama = nonEmptyOrDash(extraProfile?.agama ?? record.agama);
  const statusMenikah = nonEmptyOrDash(
    extra.status_perkawinan || extraProfile?.status_menikah || record.status_menikah
  );
  const alamat = nonEmptyOrDash(extra.alamat || extraProfile?.alamat || record.alamat);
  const pangkatGol =
    [record.pangkat, record.golongan].filter((x) => String(x || "").trim()).join(" / ") || "-";
  const resolvedUnitEsIiRaw = String(record.unit_es_ii || extraProfile?.unit_es_ii || "").trim();
  const resolvedUnitEsIiiRaw = String(record.unit_es_iii || extraProfile?.unit_es_iii || "").trim();
  const resolvedUnitEsIvRaw = String(record.unit_es_iv || extraProfile?.unit_es_iv || "").trim();
  const resolvedUnitEsIi = nonEmptyOrDash(resolvedUnitEsIiRaw);
  const resolvedUnitEsIii = nonEmptyOrDash(resolvedUnitEsIiiRaw);
  const resolvedUnitEsIv = nonEmptyOrDash(resolvedUnitEsIvRaw);
  const unitKerja =
    [resolvedUnitEsIvRaw, resolvedUnitEsIiiRaw, resolvedUnitEsIiRaw]
      .filter((x) => String(x || "").trim())
      .join(" — ") || "-";

  const rawPasangan =
    extra.pasangan && String(extra.pasangan.nama || "").trim() ? extra.pasangan : null;
  const pasanganRawTglLhr = rawPasangan ? String(rawPasangan.tgl_lhr || "").trim() : "";
  const pasangan: Kp4PasanganData | null = rawPasangan
    ? {
        ...rawPasangan,
        tgl_lhr: formatOptionalDateId(rawPasangan.tgl_lhr),
        tgl_menikah: formatOptionalDateId(rawPasangan.tgl_menikah),
        penghasilan: rawPasangan.penghasilan
          ? formatOptionalMixedIncome(rawPasangan.penghasilan)
          : "",
        ditanggung: rawPasangan.ditanggung !== false,
      }
    : null;

  const rawAnakList = Array.isArray(extra.anak)
    ? extra.anak.filter((a) => a && String(a.nama || "").trim())
    : [];
  const anak: Kp4AnakItem[] = rawAnakList.map((a) => ({
    ...a,
    tgl_lhr: formatOptionalDateId(a.tgl_lhr),
  }));

  const kotaTtd = nonEmptyOrDash(extra.kota_ttd || "Semarang");
  const tanggalSurat = formatDateId(extra.tanggal_surat || record.created_at);
  const instansi = nonEmptyOrDash(extra.instansi || "Universitas Diponegoro");
  const mkgTahun = nonEmptyOrDash(extra.masa_kerja_tahun);
  const mkgBulan = nonEmptyOrDash(extra.masa_kerja_bulan);
  const masaKerjaGolongan =
    mkgTahun !== "-" || mkgBulan !== "-"
      ? `${mkgTahun === "-" ? "0" : mkgTahun} tahun ${mkgBulan === "-" ? "0" : mkgBulan} bulan`
      : "-";
  const gajiPokok = formatRupiahForDocument(extra.gaji_pokok, "-");
  const tmtGajiPokok = nonEmptyOrDash(
    formatOptionalDateId(extra.tmt_gaji_pokok) || formatOptionalDateId(extraProfile?.tmt_gol)
  );
  const dasarGaji = nonEmptyOrDash(extra.dasar_gaji);
  const pekerjaanSampingan = nonEmptyOrDash(extra.pekerjaan_sampingan);
  const penghasilanSampingan = formatRupiahForDocument(extra.penghasilan_sampingan, "-");
  const gajiPensiun = formatRupiahForDocument(extra.gaji_pensiun, "-");
  const nik = nonEmptyOrDash(extra.nik);
  const tmtPengangkatan = formatOptionalDateId(extraProfile?.tmt_pengangkatan) || "-";
  const tmtGol = formatOptionalDateId(extraProfile?.tmt_gol) || "-";
  const tmtUndip = formatOptionalDateId(extraProfile?.tmt_awal_bekerja_di_undip) || "-";
  const noHp = nonEmptyOrDash(extraProfile?.no_hp || extraProfile?.nomor_telepon);
  const atasanNama = nonEmptyOrDash(record.atasan_nama);
  const atasanNip = nonEmptyOrDash(record.atasan_nip);
  const metaAtasanTutam =
    record.atasan_resolution_meta && typeof record.atasan_resolution_meta === "object"
      ? String(record.atasan_resolution_meta.atasanTutam || "").trim()
      : "";
  const atasanTutam = nonEmptyOrDash(
    record.atasan_tutam || metaAtasanTutam || record.atasan_jabatan || "Atasan Langsung"
  );
  const atasanJabatan = atasanTutam;
  const atasanUnit = nonEmptyOrDash(record.atasan_unit || resolvedUnitEsIiRaw);
  const filenameBase =
    record.dokumen_filename_base ||
    buildKp4FilenameBase(record.nama_lengkap, record.nip, record.tahun);

  const pdfInput: Kp4PdfDocumentInput = {
    kategoriTemplate: record.kategori_template,
    tahun: record.tahun,
    namaLengkap: record.nama_lengkap,
    nip: record.nip,
    nik,
    tempatTanggalLahir: ttl,
    jenisKelamin: nonEmptyOrDash(record.jns_kel),
    agama,
    statusKepegawaian: nonEmptyOrDash(record.status_kepegawaian || record.kategori_template),
    pangkatGolongan: pangkatGol,
    jabatan: nonEmptyOrDash(record.jabatan),
    unitKerja,
    instansi,
    statusMenikah,
    alamat,
    masaKerjaGolongan,
    gajiPokok,
    tmtGajiPokok,
    pekerjaanSampingan,
    penghasilanSampingan,
    gajiPensiun,
    pasangan,
    anak,
    kotaTtd,
    tanggalSurat,
    atasanNama,
    atasanNip,
    atasanJabatan,
    atasanUnit,
    ttdPengusulDataUrl: signatures.pengusulDataUrl || null,
    ttdAtasanDataUrl: signatures.atasanDataUrl || null,
    verificationHash: record.dokumen_sha256 || null,
  };

  const anakLoop = rawAnakList.map((rawChild, idx) => {
    const formattedBirth = formatOptionalDateId(rawChild.tgl_lhr) || "-";
    const age = computeAgeYears(rawChild.tgl_lhr);
    const ageLabel = age !== null ? `${age} th` : "-";
    // Format "1 Januari 2020 / 6 th" (bukan tanda kurung) agar V8/GAS toDate_() tidak
    // menafsirkan "(6 th)" sebagai komentar RFC-2822 lalu menghapus umur atau menggeser hari.
    const kelahiranUmur =
      formattedBirth !== "-" && age !== null
        ? `${formattedBirth} / ${age} th`
        : formattedBirth;
    const childMarriage = nonEmptyOrDash(formatOptionalDateId(rawChild.tgl_perkawinan));
    const statusFull = rawChild.status_anak || "Anak Kandung";
    const statusKode = getChildStatusCode(statusFull);
    const pekerjaan = nonEmptyOrDash(rawChild.pendidikan_atau_pekerjaan);
    const ketTanggungan = rawChild.ditanggung ? "Tanggungan" : "Bukan Tanggungan";
    return {
      no: String(idx + 1),
      nama: nonEmptyOrDash(rawChild.nama),
      nama_keluarga: nonEmptyOrDash(rawChild.nama),
      nama_anggota: nonEmptyOrDash(rawChild.nama),
      nama_istri_suami_anak: nonEmptyOrDash(rawChild.nama),
      hubungan: statusFull,
      relasi: statusFull,
      tmp_lhr: nonEmptyOrDash(rawChild.tmp_lhr),
      tempat_lahir: nonEmptyOrDash(rawChild.tmp_lhr),
      tgl_lhr: formattedBirth,
      tgl_lahir: kelahiranUmur,
      tanggal_lahir: kelahiranUmur,
      kelahiran: kelahiranUmur,
      umur: ageLabel,
      usia: ageLabel,
      kelahiran_umur: kelahiranUmur,
      tgl_lahir_umur: kelahiranUmur,
      tanggal_lahir_umur: kelahiranUmur,
      ttl: [rawChild.tmp_lhr, formattedBirth !== "-" ? formattedBirth : ""].filter(Boolean).join(", ") || "-",
      tgl_perkawinan: childMarriage,
      tanggal_perkawinan: childMarriage,
      tgl_kawin: childMarriage,
      tgl_menikah: childMarriage,
      tanggal_menikah: childMarriage,
      perkawinan: childMarriage,
      pekerjaan,
      pekerjaan_sekolah: pekerjaan,
      sekolah: pekerjaan,
      pendidikan_atau_pekerjaan: pekerjaan,
      status: statusKode,
      status_kode: statusKode,
      status_anak: statusFull,
      status_keluarga: statusKode,
      ket: ketTanggungan,
      keterangan: ketTanggungan,
      tanggungan: ketTanggungan,
      ditanggung: rawChild.ditanggung ? "Ya" : "Tidak",
    };
  });

  // Loop terpadu Susunan Keluarga (Suami/Istri + Anak) sesuai tabel 12.c KP4 resmi
  // Mendukung baik template KP4 PNS ({{#keluarga}} + {{status}}) maupun
  // template KP4 PTU Non ASN ({{#keluarga_loop}} + {{status_anak}}).
  const keluargaRows: Array<Record<string, string>> = [];
  if (pasangan && pasangan.nama) {
    const pBirth = pasangan.tgl_lhr || "-";
    const pAge = computeAgeYears(pasanganRawTglLhr);
    const pAgeLabel = pAge !== null ? `${pAge} th` : "-";
    const pKelahiranUmur = pBirth !== "-" && pAge !== null ? `${pBirth} / ${pAge} th` : pBirth;
    const pNikah = nonEmptyOrDash(pasangan.tgl_menikah);
    const pKerja = nonEmptyOrDash(pasangan.pekerjaan);
    const pKet = pasangan.ditanggung !== false ? "Tanggungan" : "Bukan Tanggungan";
    const empGender = String(record.jns_kel || "").trim().toUpperCase();
    const spouseRelation = empGender.startsWith("P") ? "Suami" : empGender.startsWith("L") ? "Istri" : "Suami/Istri";
    keluargaRows.push({
      no: "1",
      nama: nonEmptyOrDash(pasangan.nama),
      nama_keluarga: nonEmptyOrDash(pasangan.nama),
      nama_anggota: nonEmptyOrDash(pasangan.nama),
      nama_istri_suami_anak: nonEmptyOrDash(pasangan.nama),
      hubungan: spouseRelation,
      relasi: spouseRelation,
      tmp_lhr: nonEmptyOrDash(pasangan.tmp_lhr),
      tempat_lahir: nonEmptyOrDash(pasangan.tmp_lhr),
      tgl_lhr: pBirth,
      tgl_lahir: pKelahiranUmur,
      tanggal_lahir: pKelahiranUmur,
      kelahiran: pKelahiranUmur,
      umur: pAgeLabel,
      usia: pAgeLabel,
      kelahiran_umur: pKelahiranUmur,
      tgl_lahir_umur: pKelahiranUmur,
      tanggal_lahir_umur: pKelahiranUmur,
      ttl: [pasangan.tmp_lhr, pBirth !== "-" ? pBirth : ""].filter(Boolean).join(", ") || "-",
      tgl_perkawinan: pNikah,
      tanggal_perkawinan: pNikah,
      tgl_kawin: pNikah,
      tgl_menikah: pNikah,
      tanggal_menikah: pNikah,
      perkawinan: pNikah,
      pekerjaan: pKerja,
      pekerjaan_sekolah: pKerja,
      sekolah: pKerja,
      pendidikan_atau_pekerjaan: pKerja,
      status: spouseRelation,
      status_kode: spouseRelation,
      status_anak: spouseRelation,
      status_keluarga: spouseRelation,
      ket: pKet,
      keterangan: pKet,
      tanggungan: pKet,
      ditanggung: pasangan.ditanggung !== false ? "Ya" : "Tidak",
    });
  }
  for (const childRow of anakLoop) {
    keluargaRows.push({
      ...childRow,
      no: String(keluargaRows.length + 1),
      // Pada tabel 12.c KP4 (baik PNS {{status}} maupun PTU {{status_anak}}),
      // gunakan kode singkat AK / AT / AA sesuai judul kolom "Status (AK, AT, AA)".
      status_anak: childRow.status_kode,
    });
  }
  if (keluargaRows.length === 0) {
    keluargaRows.push({
      no: "-",
      nama: "-",
      nama_keluarga: "-",
      nama_anggota: "-",
      nama_istri_suami_anak: "-",
      hubungan: "-",
      relasi: "-",
      tmp_lhr: "-",
      tempat_lahir: "-",
      tgl_lhr: "-",
      tgl_lahir: "-",
      tanggal_lahir: "-",
      kelahiran: "-",
      umur: "-",
      usia: "-",
      kelahiran_umur: "-",
      tgl_lahir_umur: "-",
      tanggal_lahir_umur: "-",
      ttl: "-",
      tgl_perkawinan: "-",
      tanggal_perkawinan: "-",
      tgl_kawin: "-",
      tgl_menikah: "-",
      tanggal_menikah: "-",
      perkawinan: "-",
      pekerjaan: "-",
      pekerjaan_sekolah: "-",
      sekolah: "-",
      pendidikan_atau_pekerjaan: "-",
      status: "-",
      status_kode: "-",
      status_anak: "-",
      status_keluarga: "-",
      ket: "-",
      keterangan: "-",
      tanggungan: "-",
      ditanggung: "-",
    });
  }

  const indexedFamilyAliases: Record<string, string> = {};
  for (let i = 0; i < 6; i += 1) {
    const slot = keluargaRows[i];
    const n = i + 1;
    indexedFamilyAliases[`keluarga_${n}_no`] = slot?.no || "-";
    indexedFamilyAliases[`keluarga_${n}_nama`] = slot?.nama || "-";
    indexedFamilyAliases[`keluarga_${n}_tgl_lahir`] = slot?.kelahiran_umur || "-";
    indexedFamilyAliases[`keluarga_${n}_tgl_perkawinan`] = slot?.tgl_perkawinan || "-";
    indexedFamilyAliases[`keluarga_${n}_pekerjaan`] = slot?.pekerjaan_sekolah || "-";
    indexedFamilyAliases[`keluarga_${n}_status`] = slot?.status || "-";
    indexedFamilyAliases[`keluarga_${n}_ket`] = slot?.ket || "-";
  }

  const indexedAnakAliases: Record<string, string> = {};
  for (let i = 0; i < 3; i += 1) {
    const slot = anakLoop[i];
    const n = i + 1;
    indexedAnakAliases[`anak_${n}_nama`] = slot?.nama || "-";
    indexedAnakAliases[`anak_${n}_tmp_lhr`] = slot?.tmp_lhr || "-";
    indexedAnakAliases[`anak_${n}_tgl_lhr`] = slot?.tgl_lhr || "-";
    indexedAnakAliases[`anak_${n}_ttl`] = slot?.ttl || "-";
    indexedAnakAliases[`anak_${n}_status`] = slot?.status_anak || "-";
    indexedAnakAliases[`anak_${n}_pekerjaan`] = slot?.pendidikan_atau_pekerjaan || "-";
    indexedAnakAliases[`anak_${n}_ditanggung`] = slot?.ditanggung || "-";
  }

  const pasanganTtl = pasangan ? [pasangan.tmp_lhr, pasangan.tgl_lhr].filter(Boolean).join(", ") || "-" : "-";
  const penghasilanPasanganText = nonEmptyOrDash(pasangan?.penghasilan);

  const placeholders: Record<string, unknown> = {
    tahun: String(record.tahun),
    kategori_template: record.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN",
    nama_lengkap: nonEmptyOrDash(record.nama_lengkap),
    nama: nonEmptyOrDash(record.nama_lengkap),
    nama_pegawai: nonEmptyOrDash(record.nama_lengkap),
    nip: nonEmptyOrDash(record.nip),
    nppu: nonEmptyOrDash(record.nip),
    nupk: nonEmptyOrDash(record.nip),
    nip_nppu: nonEmptyOrDash(record.nip),
    nip_pegawai: nonEmptyOrDash(record.nip),
    nik,
    tmp_lhr: tmpLhr || "-",
    tempat_lahir: tmpLhr || "-",
    tgl_lhr: tglLhr || "-",
    tanggal_lahir: tglLhr || "-",
    tempat_tanggal_lahir: ttl,
    ttl,
    jns_kel: formatKp4JenisKelamin(record.jns_kel),
    jenis_kelamin: formatKp4JenisKelamin(record.jns_kel),
    agama,
    jenis_peg: nonEmptyOrDash(record.jenis_peg),
    jenis_pegawai: nonEmptyOrDash(record.jenis_peg),
    status_kepegawaian: nonEmptyOrDash(record.status_kepegawaian),
    status_pegawai: nonEmptyOrDash(record.status_kepegawaian),
    tmt_pengangkatan: tmtPengangkatan,
    tmt_cpns: tmtPengangkatan,
    tmt_gol: tmtGol,
    tmt_golongan: tmtGol,
    tmt_awal_bekerja_di_undip: tmtUndip,
    pendidikan: nonEmptyOrDash(extraProfile?.pendidikan),
    jurusan: nonEmptyOrDash(extraProfile?.jurusan),
    no_hp: noHp,
    nomor_telepon: noHp,
    pangkat: nonEmptyOrDash(record.pangkat),
    golongan: nonEmptyOrDash(record.golongan),
    gol: nonEmptyOrDash(record.golongan),
    pangkat_golongan: pangkatGol,
    pangkat_gol: pangkatGol,
    jabatan: nonEmptyOrDash(record.jabatan),
    jenis_jab: nonEmptyOrDash(extraProfile?.jenis_jab),
    unit_es_ii: resolvedUnitEsIi,
    UNIT_ES_II: resolvedUnitEsIi,
    Unit_Es_II: resolvedUnitEsIi,
    Unit_Es_ii: resolvedUnitEsIi,
    unit_es_2: resolvedUnitEsIi,
    unit_es2: resolvedUnitEsIi,
    unit_esii: resolvedUnitEsIi,
    unit_eselon_ii: resolvedUnitEsIi,
    unit_eselon_2: resolvedUnitEsIi,
    unit_kerja_es_ii: resolvedUnitEsIi,
    unit_kerja_ii: resolvedUnitEsIi,
    unit_kerja_2: resolvedUnitEsIi,
    unit_kerja_pegawai: resolvedUnitEsIi,
    nama_unit_kerja: resolvedUnitEsIi,
    nama_unit: resolvedUnitEsIi,
    satuan_kerja: resolvedUnitEsIi,
    satker: resolvedUnitEsIi,
    unit_es_iii: resolvedUnitEsIii,
    unit_es_iv: resolvedUnitEsIv,
    unit_kerja: unitKerja,
    unit: nonEmptyOrDash(resolvedUnitEsIiRaw || unitKerja),
    fakultas: resolvedUnitEsIi,
    instansi,
    status_menikah: statusMenikah,
    status_perkawinan: statusMenikah,
    alamat,
    alamat_lengkap: alamat,
    alamat_tempat_tinggal: alamat,
    tempat_tinggal: alamat,
    // Masa Kerja Golongan (Poin 9 KP4)
    masa_kerja_tahun: mkgTahun,
    mkg_tahun: mkgTahun,
    mk_tahun: mkgTahun,
    tahun_mkg: mkgTahun,
    tahun_masa_kerja: mkgTahun,
    mkg_th: mkgTahun,
    mkg_thn: mkgTahun,
    masa_kerja_bulan: mkgBulan,
    mkg_bulan: mkgBulan,
    mk_bulan: mkgBulan,
    bulan_mkg: mkgBulan,
    bulan_masa_kerja: mkgBulan,
    mkg_bln: mkgBulan,
    masa_kerja_golongan: masaKerjaGolongan,
    mkg: masaKerjaGolongan,
    masa_kerja: masaKerjaGolongan,
    // Penghasilan & Gaji Pokok (Poin 10 & 12 KP4)
    gaji_pokok: gajiPokok,
    gaji: gajiPokok,
    gaji_pokok_terakhir: gajiPokok,
    tmt_gaji: tmtGajiPokok,
    tmt_gaji_pokok: tmtGajiPokok,
    mulai_gaji: tmtGajiPokok,
    mulai_gaji_pokok: tmtGajiPokok,
    tmt_mulai_gaji: tmtGajiPokok,
    tanggal_mulai_gaji: tmtGajiPokok,
    tgl_mulai_gaji: tmtGajiPokok,
    mulai: tmtGajiPokok,
    berlaku_mulai: tmtGajiPokok,
    dasar_gaji: dasarGaji,
    peraturan_gaji: dasarGaji,
    digaji_menurut: dasarGaji,
    pekerjaan_sampingan: pekerjaanSampingan,
    jabatan_sampingan: pekerjaanSampingan,
    kerja_sampingan: pekerjaanSampingan,
    pekerjaan_lain: pekerjaanSampingan,
    bekerja_pula_sebagai: pekerjaanSampingan,
    sebagai: pekerjaanSampingan,
    penghasilan_sampingan: penghasilanSampingan,
    penghasilan_tambahan: penghasilanSampingan,
    besar_penghasilan_sampingan: penghasilanSampingan,
    gaji_pensiun: gajiPensiun,
    penghasilan_pensiun: gajiPensiun,
    pensiun: gajiPensiun,
    pensiun_janda: gajiPensiun,
    // Susunan Keluarga (Pasangan + Anak)
    nama_pasangan: nonEmptyOrDash(pasangan?.nama),
    nama_suami_istri: nonEmptyOrDash(pasangan?.nama),
    tmp_lhr_pasangan: nonEmptyOrDash(pasangan?.tmp_lhr),
    tempat_lahir_pasangan: nonEmptyOrDash(pasangan?.tmp_lhr),
    tgl_lhr_pasangan: nonEmptyOrDash(pasangan?.tgl_lhr),
    tanggal_lahir_pasangan: nonEmptyOrDash(pasangan?.tgl_lhr),
    ttl_pasangan: pasanganTtl,
    pekerjaan_pasangan: nonEmptyOrDash(pasangan?.pekerjaan),
    penghasilan_pasangan: penghasilanPasanganText,
    tgl_menikah: nonEmptyOrDash(pasangan?.tgl_menikah),
    tanggal_menikah: nonEmptyOrDash(pasangan?.tgl_menikah),
    tgl_kawin: nonEmptyOrDash(pasangan?.tgl_menikah),
    tanggal_perkawinan: nonEmptyOrDash(pasangan?.tgl_menikah),
    tgl_perkawinan: nonEmptyOrDash(pasangan?.tgl_menikah),
    nip_pasangan: nonEmptyOrDash(pasangan?.nip_pasangan),
    instansi_pasangan: nonEmptyOrDash(pasangan?.instansi_pasangan),
    jumlah_anak: String(anak.length),
    anak: anakLoop,
    anak_loop: anakLoop,
    daftar_anak: anakLoop,
    ANAK: anakLoop,
    ANAK_LOOP: anakLoop,
    keluarga: keluargaRows,
    keluarga_loop: keluargaRows,
    susunan_keluarga: keluargaRows,
    susunan_keluarga_loop: keluargaRows,
    daftar_keluarga: keluargaRows,
    anggota_keluarga: keluargaRows,
    tanggungan: keluargaRows,
    data_keluarga: keluargaRows,
    KELUARGA: keluargaRows,
    KELUARGA_LOOP: keluargaRows,
    SUSUNAN_KELUARGA: keluargaRows,
    ...indexedFamilyAliases,
    ...indexedAnakAliases,
    // Kota, Tanggal & Penandatangan (Atasan Langsung)
    kota: kotaTtd,
    kota_ttd: kotaTtd,
    kota_surat: kotaTtd,
    tempat: kotaTtd,
    tempat_ttd: kotaTtd,
    tempat_surat: kotaTtd,
    lokasi: kotaTtd,
    tanggal_surat: tanggalSurat,
    tgl_surat: tanggalSurat,
    tanggal: tanggalSurat,
    tanggal_ttd: tanggalSurat,
    tgl_ttd: tanggalSurat,
    tgl_buat: tanggalSurat,
    tanggal_buat: tanggalSurat,
    today: tanggalSurat,
    pimpinan_unit_kerja: atasanTutam,
    PIMPINAN_UNIT_KERJA: atasanTutam,
    detail_tutam: atasanTutam,
    atasan_tutam: atasanTutam,
    tutam_atasan: atasanTutam,
    tutam_atasan_langsung: atasanTutam,
    nama_tutam_atasan: atasanTutam,
    detail_tutam_atasan: atasanTutam,
    jabatan_pimpinan: atasanTutam,
    jabatan_pimpinan_unit_kerja: atasanTutam,
    atasan_jabatan: atasanTutam,
    jabatan_atasan: atasanTutam,
    jabatan_atasan_langsung: atasanTutam,
    jabatan_pejabat: atasanTutam,
    nama_pimpinan: atasanNama,
    nama_pimpinan_unit_kerja: atasanNama,
    pimpinan_nama: atasanNama,
    atasan_nama: atasanNama,
    nama_atasan: atasanNama,
    nama_atasan_langsung: atasanNama,
    nama_pejabat: atasanNama,
    pejabat_nama: atasanNama,
    nip_pimpinan: atasanNip,
    nppu_pimpinan: atasanNip,
    nip_nppu_pimpinan: atasanNip,
    nip_nppu_atasan: atasanNip,
    atasan_nip: atasanNip,
    nip_atasan: atasanNip,
    nip_atasan_langsung: atasanNip,
    nppu_atasan: atasanNip,
    nip_pejabat: atasanNip,
    atasan_unit: atasanUnit,
    unit_atasan: atasanUnit,
    unit_pimpinan: atasanUnit,
    ttd_pengusul: "",
    ttd_pegawai: "",
    ttd_atasan: "",
    ttd_atasan_langsung: "",
  };

  // Gabungkan input custom_placeholders dari Tahap 2 (selalu otomatis "-" jika kosong)
  // JANGAN izinkan custom_placeholders menimpa field otomatis Data Utama (seperti unit_es_ii)
  const customMap = extra.custom_placeholders || {};
  for (const [k, v] of Object.entries(customMap)) {
    const cleanKey = String(k || "").trim();
    const lowerKey = cleanKey.toLowerCase();
    if (!cleanKey || KP4_SIGNATURE_OR_MEDIA_KEY_RE.test(cleanKey)) continue;
    if (KNOWN_KP4_AUTO_OR_STANDARD_KEYS.has(lowerKey) && placeholders[lowerKey] !== undefined) {
      continue;
    }
    const formatted =
      inferPlaceholderInputType(cleanKey) === "date" ? formatOptionalDateId(v) : String(v ?? "").trim();
    const resolvedVal = nonEmptyOrDash(formatted);
    placeholders[cleanKey] = resolvedVal;
    placeholders[lowerKey] = resolvedVal;
  }

  // Ikat otomatis setiap nama loop tabel yang dipindai dari template aktif (mis. keluarga_loop / keluarga)
  if (Array.isArray(opts?.templateLoopNames)) {
    for (const loopName of opts.templateLoopNames) {
      const cleanLoop = String(loopName || "").trim();
      if (!cleanLoop) continue;
      if (!Array.isArray(placeholders[cleanLoop])) {
        const isAnakOnly =
          cleanLoop.toLowerCase().includes("anak") &&
          !cleanLoop.toLowerCase().includes("keluarga");
        const targetArr = isAnakOnly ? anakLoop : keluargaRows;
        placeholders[cleanLoop] = targetArr;
        placeholders[cleanLoop.toLowerCase()] = targetArr;
      }
    }
  }

  // Pastikan setiap placeholder yang dipindai dari template aktif memiliki nilai (otomatis "-" jika belum terisi)
  if (Array.isArray(opts?.templatePlaceholderKeys)) {
    for (const key of opts.templatePlaceholderKeys) {
      const cleanKey = String(key || "").trim();
      if (!cleanKey || KP4_SIGNATURE_OR_MEDIA_KEY_RE.test(cleanKey)) continue;
      const lower = cleanKey.toLowerCase();
      const existing = placeholders[cleanKey] ?? placeholders[lower];
      if (existing === undefined || existing === null || existing === "") {
        placeholders[cleanKey] = "-";
        placeholders[lower] = "-";
      } else if (placeholders[cleanKey] === undefined) {
        placeholders[cleanKey] = existing;
      }
    }
  }

  return { pdfInput, placeholders, filenameBase };
}

function createDocxInlinePngXml(relId: string, docPrId: number, widthPx: number, heightPx: number, name: string): string {
  const cx = Math.round(widthPx * 9525);
  const cy = Math.round(heightPx * 9525);
  return (
    `<w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${docPrId}" name="${escapeXml(name)}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId + 10}" name="${escapeXml(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  );
}

/**
 * Menyatukan tag run Word/Google Docs yang terpecah di dalam {{placeholder}}
 * sambil mempertahankan properti font (<w:rFonts>, <w:sz>, <w:b/>, dll.) asli template
 * agar Docxtemplater dan injeksi gambar TTD selalu akurat dan rapi.
 */
function mergeRunPropertiesPreservingFont(rPr1?: string, rPr2?: string): string {
  let base = rPr1 || "";
  if (!base && rPr2) {
    return rPr2;
  }
  if (!rPr2) return base;

  // Pertahankan font & ukuran dari rPr2 jika rPr1 belum memilikinya
  if (!base.includes("<w:rFonts")) {
    const fontsMatch = rPr2.match(/<w:rFonts\b[^>]*\/>/);
    if (fontsMatch) base = fontsMatch[0] + base;
  }
  if (!base.includes("<w:sz ")) {
    const szMatch = rPr2.match(/<w:sz\b[^>]*\/>/);
    if (szMatch) base += szMatch[0];
  }
  if (!base.includes("<w:szCs ")) {
    const szCsMatch = rPr2.match(/<w:szCs\b[^>]*\/>/);
    if (szCsMatch) base += szCsMatch[0];
  }
  if (
    (rPr2.includes("<w:b/>") || rPr2.includes("<w:b ") || rPr2.includes("<w:bCs/>")) &&
    !base.includes("<w:b/>") &&
    !base.includes("<w:b ") &&
    !base.includes("<w:bCs/>")
  ) {
    base = "<w:b/>" + base;
  }
  return base;
}

function cleanKp4WordXmlBraces(zip: PizZip): void {
  const xmlFiles = Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*)\.xml$/i.test(name)
  );
  for (const name of xmlFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const rawXml = file.asText();
    if (!rawXml.includes("{") && !rawXml.includes("[")) continue;

    const cleaned = rawXml.replace(/(<w:p\b[^>]*>)([\s\S]*?)(<\/w:p>)/gi, (pMatch, pOpen, pBody, pClose) => {
      if (!pBody.includes("{") && !pBody.includes("[")) return pMatch;
      let body = pBody
        .replace(/<w:proofErr[^>]*\/>|<w:noProof[^>]*\/>|<w:lang[^>]*\/>/gi, "")
        .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "");

      // Satukan run XML yang terpecah (termasuk 3+ run dari ekspor Google Docs & teks sebelum tag)
      // sambil mempertahankan seluruh properti font (<w:rPr>) tanpa memotong tag bookmark/hyperlink.
      if (body.includes("{") && body.includes("}")) {
        let prev = "";
        let guard = 0;
        do {
          prev = body;
          guard += 1;
          body = body.replace(
            /<w:r\b([^>]*)>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?<w:t\b([^>]*)>([^<]*\{[^{}<]*)<\/w:t>\s*<\/w:r>\s*<w:r\b[^>]*>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?\s*<w:t\b[^>]*>([^<]*)<\/w:t>\s*<\/w:r>/gi,
            (
              _m: string,
              rAttrs: string,
              rPr1: string | undefined,
              tAttrs1: string,
              t1: string,
              rPr2: string | undefined,
              t2: string
            ) => {
              const rPr = mergeRunPropertiesPreservingFont(rPr1, rPr2);
              const rPrStr = rPr ? `<w:rPr>${rPr}</w:rPr>` : "";
              const hasPreserve = /xml:space\s*=\s*"preserve"/i.test(tAttrs1);
              const finalTAttrs = hasPreserve ? tAttrs1 : `${tAttrs1} xml:space="preserve"`;
              return `<w:r${rAttrs}>${rPrStr}<w:t${finalTAttrs}>${t1}${t2}</w:t></w:r>`;
            }
          );
        } while (body !== prev && guard < 18);
      }

      if (body.includes("[") && body.includes("]")) {
        let prevB = "";
        let guardB = 0;
        do {
          prevB = body;
          guardB += 1;
          body = body.replace(
            /<w:r\b([^>]*)>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?<w:t\b([^>]*)>([^<]*\[[^\[\]<]*)<\/w:t>\s*<\/w:r>\s*<w:r\b[^>]*>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?\s*<w:t\b[^>]*>([^<]*)<\/w:t>\s*<\/w:r>/gi,
            (
              _m: string,
              rAttrs: string,
              rPr1: string | undefined,
              tAttrs1: string,
              t1: string,
              rPr2: string | undefined,
              t2: string
            ) => {
              const rPr = mergeRunPropertiesPreservingFont(rPr1, rPr2);
              const rPrStr = rPr ? `<w:rPr>${rPr}</w:rPr>` : "";
              const hasPreserve = /xml:space\s*=\s*"preserve"/i.test(tAttrs1);
              const finalTAttrs = hasPreserve ? tAttrs1 : `${tAttrs1} xml:space="preserve"`;
              return `<w:r${rAttrs}>${rPrStr}<w:t${finalTAttrs}>${t1}${t2}</w:t></w:r>`;
            }
          );
        } while (body !== prevB && guardB < 16);
      }

      return `${pOpen}${body}${pClose}`;
    });

    zip.file(name, cleaned);
  }
}

/**
 * Mengganti placeholder kurung siku seperti [pimpinan_unit_kerja] pada dokumen DOCX
 * secara aman sambil mempertahankan seluruh properti font (<w:rPr>) bawaan template.
 */
function replaceKnownBracketTagsInZip(
  zip: PizZip,
  placeholders: Record<string, unknown>
): boolean {
  let modified = false;
  const xmlFiles = Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*)\.xml$/i.test(name)
  );
  for (const name of xmlFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const rawXml = file.asText();
    if (!rawXml.includes("[") || !rawXml.includes("]")) continue;

    const updated = rawXml.replace(/\[([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\]/g, (full, key: string) => {
      if (KP4_SIGNATURE_OR_MEDIA_KEY_RE.test(key)) return full;
      const val = placeholders[key] ?? placeholders[key.toLowerCase()];
      if (typeof val === "string" || typeof val === "number") {
        modified = true;
        return escapeXml(nonEmptyOrDash(val));
      }
      return full;
    });

    if (updated !== rawXml) {
      zip.file(name, updated);
    }
  }
  return modified;
}

const KP4_PENGUSUL_SIG_PLACEHOLDER_KEYS = [
  "ttd_pengusul",
  "ttd_pegawai",
  "tanda_tangan_pegawai",
  "tanda_tangan_pengusul",
] as const;

const KP4_ATASAN_SIG_PLACEHOLDER_KEYS = [
  "ttd_atasan",
  "ttd_atasan_langsung",
  "ttd_penilai",
  "ttd_pimpinan",
  "tanda_tangan_atasan",
  "tanda_tangan_atasan_langsung",
  "tanda_tangan_pimpinan",
] as const;

export const KP4_SIG_ANCHOR_PENGUSUL = "[[KP4_SIG_ANCHOR_PENGUSUL]]";
export const KP4_SIG_ANCHOR_ATASAN = "[[KP4_SIG_ANCHOR_ATASAN]]";

function buildSignatureTokenRegex(keys: readonly string[], anchorToken?: string): RegExp {
  const escapedKeys = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const anchorPart = anchorToken
    ? `|${anchorToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`
    : "";
  return new RegExp(
    `(?:\\{\\{\\s*(?:${escapedKeys})\\s*\\}\\}|\\{\\s*(?:${escapedKeys})\\s*\\}|\\[\\s*(?:${escapedKeys})\\s*\\]${anchorPart})`,
    "gi"
  );
}

/**
 * Mengganti placeholder tanda tangan yang BELUM terisi dengan token anchor aman
 * ([[KP4_SIG_ANCHOR_*]]) sebelum Docxtemplater dijalankan, sehingga berkas staged DOCX
 * tetap menyimpan posisi TTD untuk disuntikkan langsung saat tahap TTD Pengusul / Atasan.
 */
function preserveUnfilledSignatureAnchorsInZip(
  zip: PizZip,
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null }
): void {
  const docFile = zip.file("word/document.xml");
  if (!docFile) return;
  let xml = docFile.asText();
  const hasPengusul = validateSignatureDataUrl(signatures.pengusulDataUrl).valid;
  const hasAtasan = validateSignatureDataUrl(signatures.atasanDataUrl).valid;

  if (!hasPengusul) {
    const rePengusul = buildSignatureTokenRegex(KP4_PENGUSUL_SIG_PLACEHOLDER_KEYS);
    xml = xml.replace(rePengusul, KP4_SIG_ANCHOR_PENGUSUL);
  }
  if (!hasAtasan) {
    const reAtasan = buildSignatureTokenRegex(KP4_ATASAN_SIG_PLACEHOLDER_KEYS);
    xml = xml.replace(reAtasan, KP4_SIG_ANCHOR_ATASAN);
  }
  zip.file("word/document.xml", xml);
}

function stripSignatureAnchorsFromZip(zip: PizZip): void {
  const docFile = zip.file("word/document.xml");
  if (!docFile) return;
  let xml = docFile.asText();
  const reAny = new RegExp(
    `(?:${KP4_SIG_ANCHOR_PENGUSUL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|${KP4_SIG_ANCHOR_ATASAN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`,
    "g"
  );
  if (reAny.test(xml)) {
    reAny.lastIndex = 0;
    xml = xml.replace(reAny, "");
    zip.file("word/document.xml", xml);
  }
}

export function buildKp4StagedStoragePath(docxPath: string): string {
  if (/\.staged\.docx$/i.test(docxPath)) return docxPath;
  if (/\.docx$/i.test(docxPath)) return docxPath.replace(/\.docx$/i, ".staged.docx");
  return `${docxPath}.staged.docx`;
}

/**
 * Menghitung jumlah berkas gambar di dalam folder `word/media/` sebuah buffer DOCX.
 * Digunakan untuk memverifikasi apakah file Google Docs hasil generate benar-benar
 * sudah menyematkan gambar tanda tangan (bukan salinan lama sebelum TTD atasan).
 */
export function countDocxMediaImages(docxBuffer: Buffer | null | undefined): number {
  if (!docxBuffer || docxBuffer.length < 100 || docxBuffer[0] !== 0x50 || docxBuffer[1] !== 0x4b) {
    return 0;
  }
  try {
    const zip = new PizZip(docxBuffer);
    return Object.keys(zip.files).filter(
      (name) =>
        /^word\/media\/.+\.(png|jpe?g|gif|webp|bmp)$/i.test(name) && !zip.files[name].dir
    ).length;
  } catch {
    return 0;
  }
}

/**
 * Mengecek apakah di dalam DOCX terdapat gambar tanda tangan (di dalam <w:drawing> /
 * <w:pict> / <v:imagedata>) pada bagian blok tanda tangan atasan (atau minimal >= expectedMin).
 */
export function docxContainsAtasanSignatureImage(
  docxBuffer: Buffer | null | undefined,
  atasanNameHint?: string | null
): boolean {
  if (!docxBuffer || docxBuffer.length < 100 || docxBuffer[0] !== 0x50 || docxBuffer[1] !== 0x4b) {
    return false;
  }
  try {
    const zip = new PizZip(docxBuffer);
    const mediaFiles = Object.keys(zip.files).filter(
      (name) =>
        /^word\/media\/.+\.(png|jpe?g|gif|webp|bmp)$/i.test(name) && !zip.files[name].dir
    );
    if (mediaFiles.length === 0) return false;
    // Minimal 2 gambar tanda tangan biasanya berarti pengusul + atasan;
    // jika hanya 1 gambar, cek apakah gambar tersebut berada pada kolom/blok atasan.
    if (mediaFiles.some((m) => /atasan/i.test(m))) return true;
    const docXml = zip.file("word/document.xml")?.asText() || "";
    if (!docXml) return mediaFiles.length >= 2;
    const hasDrawing = (s: string) => /<w:drawing\b|<w:pict\b|<v:imagedata\b/i.test(s);
    const rows = docXml.match(/<w:tr\b[\s\S]*?<\/w:tr>/gi) || [];
    const hint = String(atasanNameHint || "")
      .trim()
      .toLowerCase()
      .split(/[,\s]+/)
      .filter((t) => t.length >= 4)[0];
    for (const row of rows) {
      const textOnly = row.replace(/<[^>]+>/g, " ").toLowerCase();
      const cells = row.match(/<w:tc\b[\s\S]*?<\/w:tc>/gi) || [];
      if (cells.length >= 2) {
        for (const cell of cells) {
          const cellText = cell.replace(/<[^>]+>/g, " ").toLowerCase();
          if (
            (hint && cellText.includes(hint)) ||
            cellText.includes("mengetahui") ||
            cellText.includes("atasan langsung")
          ) {
            if (hasDrawing(cell)) return true;
          }
        }
      } else if ((hint && textOnly.includes(hint)) || textOnly.includes("mengetahui")) {
        if (hasDrawing(row)) return true;
      }
    }
    // Cek total <w:drawing> di bagian akhir dokumen (blok tanda tangan)
    const tailXml = docXml.slice(Math.floor(docXml.length * 0.55));
    const tailDrawings = (tailXml.match(/<w:drawing\b|<v:imagedata\b/gi) || []).length;
    return tailDrawings >= 2;
  } catch {
    return false;
  }
}

function injectKp4SignaturesIntoZip(
  zip: PizZip,
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null }
): { injectedPengusul: boolean; injectedAtasan: boolean } {
  const embedOne = (
    dataUrl: string | null | undefined,
    relId: string,
    fileName: string,
    docPrId: number,
    keys: readonly string[],
    anchorToken: string
  ): boolean => {
    const validated = validateSignatureDataUrl(dataUrl);
    if (!validated.valid || !validated.buffer) return false;

    zip.file(`word/media/${fileName}`, validated.buffer);

    const ctFile = zip.file("[Content_Types].xml");
    if (ctFile) {
      let ct = ctFile.asText();
      if (!ct.includes('Extension="png"')) {
        ct = ct.replace("</Types>", '<Default Extension="png" ContentType="image/png"/></Types>');
        zip.file("[Content_Types].xml", ct);
      }
    }

    const relsFile = zip.file("word/_rels/document.xml.rels");
    if (relsFile) {
      let rels = relsFile.asText();
      if (!rels.includes(`Id="${relId}"`)) {
        rels = rels.replace(
          "</Relationships>",
          `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${fileName}"/></Relationships>`
        );
        zip.file("word/_rels/document.xml.rels", rels);
      }
    }

    const docFile = zip.file("word/document.xml");
    if (docFile) {
      let xml = docFile.asText();
      // Jika gambar dengan relId ini sudah pernah disematkan (mis. Ubah TTD),
      // pembaruan biner word/media/${fileName} di atas otomatis mengganti gambarnya in-place.
      const alreadyEmbedded = xml.includes(`r:embed="${relId}"`);
      // 155x72 px = rasio tepat 465:216 dan SAMA persis dengan dimensi Lapis 1 Google Docs (TemplateEngine.gs)
      const drawingXml = createDocxInlinePngXml(relId, docPrId, 155, 72, fileName);
      const tokenRe = buildSignatureTokenRegex(keys, anchorToken);
      if (tokenRe.test(xml)) {
        tokenRe.lastIndex = 0;
        xml = xml.replace(tokenRe, `</w:t>${drawingXml}<w:t xml:space="preserve">`);
        zip.file("word/document.xml", xml);
        return true;
      }
      return alreadyEmbedded;
    }
    return false;
  };

  const injectedPengusul = embedOne(
    signatures.pengusulDataUrl,
    "rIdKp4TtdPengusul",
    "kp4_ttd_pengusul.png",
    901,
    KP4_PENGUSUL_SIG_PLACEHOLDER_KEYS,
    KP4_SIG_ANCHOR_PENGUSUL
  );
  const injectedAtasan = embedOne(
    signatures.atasanDataUrl,
    "rIdKp4TtdAtasan",
    "kp4_ttd_atasan.png",
    902,
    KP4_ATASAN_SIG_PLACEHOLDER_KEYS,
    KP4_SIG_ANCHOR_ATASAN
  );
  return { injectedPengusul, injectedAtasan };
}

/**
 * Menyuntikkan TTD Pengusul dan/atau Atasan Langsung secara IN-PLACE ke berkas
 * staged DOCX yang sudah digenerate sebelumnya, tanpa mengunduh atau merender ulang template.
 */
export function patchKp4StagedDocxWithSignatures(
  stagedBuffer: Buffer,
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null }
): {
  publishedBuffer: Buffer;
  nextStagedBuffer: Buffer;
  injectedPengusul: boolean;
  injectedAtasan: boolean;
} {
  const normalizedSignatures = {
    pengusulDataUrl: normalizeSignaturePngDataUrl(signatures.pengusulDataUrl),
    atasanDataUrl: normalizeSignaturePngDataUrl(signatures.atasanDataUrl),
  };
  const stagedZip = new PizZip(stagedBuffer);
  cleanKp4WordXmlBraces(stagedZip);
  const { injectedPengusul, injectedAtasan } = injectKp4SignaturesIntoZip(
    stagedZip,
    normalizedSignatures
  );
  const nextStagedBuffer = stagedZip.generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });

  const pubZip = new PizZip(nextStagedBuffer);
  stripSignatureAnchorsFromZip(pubZip);
  const publishedBuffer = pubZip.generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });

  return {
    publishedBuffer,
    nextStagedBuffer,
    injectedPengusul,
    injectedAtasan,
  };
}

function buildBuiltinKp4DocxBuffer(
  pdfInput: Kp4PdfDocumentInput,
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null }
): Buffer {
  const zip = new PizZip();

  const pengusulSigValid = validateSignatureDataUrl(signatures.pengusulDataUrl);
  const atasanSigValid = validateSignatureDataUrl(signatures.atasanDataUrl);

  const relEntries: string[] = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ];

  if (pengusulSigValid.valid && pengusulSigValid.buffer) {
    zip.file("word/media/kp4_ttd_pengusul.png", pengusulSigValid.buffer);
    relEntries.push(
      `<Relationship Id="rIdKp4Pengusul" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/kp4_ttd_pengusul.png"/>`
    );
  }
  if (atasanSigValid.valid && atasanSigValid.buffer) {
    zip.file("word/media/kp4_ttd_atasan.png", atasanSigValid.buffer);
    relEntries.push(
      `<Relationship Id="rIdKp4Atasan" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/kp4_ttd_atasan.png"/>`
    );
  }

  const p = (text: string, opts?: { bold?: boolean; center?: boolean; sizeHalfPt?: number; spaceAfter?: number }) => {
    const jc = opts?.center ? `<w:jc w:val="center"/>` : "";
    const sa = opts?.spaceAfter !== undefined ? opts.spaceAfter : 80;
    const b = opts?.bold ? "<w:b/>" : "";
    const sz = opts?.sizeHalfPt || 20;
    return `<w:p><w:pPr>${jc}<w:spacing w:after="${sa}"/></w:pPr><w:r><w:rPr>${b}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  const isPns = pdfInput.kategoriTemplate === "PNS";
  const identityRows: Array<[string, string]> = [
    ["1. Nama Lengkap", pdfInput.namaLengkap],
    [isPns ? "2. NIP" : "2. NIP / NPPU / NUPK", pdfInput.nip],
    ["3. NIK", pdfInput.nik],
    ["4. Tempat, Tanggal Lahir", pdfInput.tempatTanggalLahir],
    ["5. Jenis Kelamin / Agama", `${pdfInput.jenisKelamin} / ${pdfInput.agama}`],
    ["6. Status Kepegawaian", pdfInput.statusKepegawaian],
    [isPns ? "7. Pangkat / Golongan (PNS)" : "7. Pangkat / Golongan Setara (PTU)", pdfInput.pangkatGolongan],
    ["8. Jabatan", pdfInput.jabatan],
    ["9. Masa Kerja Golongan", pdfInput.masaKerjaGolongan || "-"],
    ["10. Unit Kerja / Instansi", `${pdfInput.unitKerja} — ${pdfInput.instansi}`],
    ["11. Status Perkawinan", pdfInput.statusMenikah],
    [
      "12. Gaji Pokok Terakhir",
      pdfInput.tmtGajiPokok && pdfInput.tmtGajiPokok !== "-"
        ? `${pdfInput.gajiPokok} (mulai ${pdfInput.tmtGajiPokok})`
        : pdfInput.gajiPokok,
    ],
    [
      "13. Pekerjaan / Penghasilan Sampingan",
      pdfInput.pekerjaanSampingan && pdfInput.pekerjaanSampingan !== "-"
        ? `${pdfInput.pekerjaanSampingan} (${pdfInput.penghasilanSampingan})`
        : pdfInput.penghasilanSampingan,
    ],
    ["14. Gaji Pensiun", pdfInput.gajiPensiun],
    ["15. Alamat Lengkap", pdfInput.alamat],
  ];

  const idTableRows = identityRows
    .map(
      ([lbl, val]) =>
        `<w:tr>` +
        `<w:tc><w:tcPr><w:tcW w:w="3200" w:type="dxa"/></w:tcPr>${p(lbl, { sizeHalfPt: 19, spaceAfter: 40 })}</w:tc>` +
        `<w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr>${p(":", { sizeHalfPt: 19, spaceAfter: 40 })}</w:tc>` +
        `<w:tc><w:tcPr><w:tcW w:w="5800" w:type="dxa"/></w:tcPr>${p(val, { bold: true, sizeHalfPt: 19, spaceAfter: 40 })}</w:tc>` +
        `</w:tr>`
    )
    .join("");

  const familyData: Array<[string, string, string, string, string, string]> = [];
  if (pdfInput.pasangan?.nama) {
    const ketParts: string[] = [];
    if (pdfInput.pasangan.tgl_menikah) ketParts.push(`Nikah ${pdfInput.pasangan.tgl_menikah}`);
    if (pdfInput.pasangan.penghasilan && pdfInput.pasangan.penghasilan !== "-") {
      ketParts.push(pdfInput.pasangan.penghasilan);
    }
    familyData.push([
      "1",
      pdfInput.pasangan.nama,
      "Suami/Istri",
      `${pdfInput.pasangan.tmp_lhr || "-"}, ${pdfInput.pasangan.tgl_lhr || "-"}`,
      pdfInput.pasangan.pekerjaan || "-",
      ketParts.join(" · ") || "Ya",
    ]);
  }
  for (const child of pdfInput.anak || []) {
    if (!child?.nama) continue;
    familyData.push([
      String(familyData.length + 1),
      child.nama,
      child.status_anak || "Anak Kandung",
      `${child.tmp_lhr || "-"}, ${child.tgl_lhr || "-"}`,
      child.pendidikan_atau_pekerjaan || "-",
      child.ditanggung ? "Ditanggung" : "Tidak",
    ]);
  }
  if (familyData.length === 0) {
    familyData.push(["-", "Tidak ada tanggungan pasangan / anak yang didaftarkan", "-", "-", "-", "-"]);
  }

  const cellBorder = `<w:tcBorders><w:top w:val="single" w:sz="4" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:color="94A3B8"/></w:tcBorders>`;
  const famHeaders = ["No", "Nama Lengkap", "Hubungan", "Tempat, Tgl Lahir", "Pekerjaan/Sekolah", "Keterangan"];
  const famWidths = [550, 2400, 1450, 1850, 1750, 1300];
  const famHeaderRow =
    `<w:tr>` +
    famHeaders
      .map(
        (h, i) =>
          `<w:tc><w:tcPr><w:tcW w:w="${famWidths[i]}" w:type="dxa"/>${cellBorder}<w:shd w:val="clear" w:fill="E2E8F0"/></w:tcPr>${p(h, { bold: true, sizeHalfPt: 17, spaceAfter: 30 })}</w:tc>`
      )
      .join("") +
    `</w:tr>`;
  const famBodyRows = familyData
    .map(
      (row) =>
        `<w:tr>` +
        row
          .map(
            (cell, i) =>
              `<w:tc><w:tcPr><w:tcW w:w="${famWidths[i]}" w:type="dxa"/>${cellBorder}</w:tcPr>${p(cell, { sizeHalfPt: 17, spaceAfter: 30 })}</w:tc>`
          )
          .join("") +
        `</w:tr>`
    )
    .join("");

  const atasanSigRun = atasanSigValid.valid
    ? `<w:p><w:r>${createDocxInlinePngXml("rIdKp4Atasan", 910, 186, 86, "Tanda Tangan Atasan")}</w:r></w:p>`
    : p("[Menunggu Tanda Tangan Atasan]", { sizeHalfPt: 17, spaceAfter: 240 });
  const pengusulSigRun = pengusulSigValid.valid
    ? `<w:p><w:r>${createDocxInlinePngXml("rIdKp4Pengusul", 911, 186, 86, "Tanda Tangan Pengusul")}</w:r></w:p>`
    : p("[Menunggu Tanda Tangan Pengusul]", { sizeHalfPt: 17, spaceAfter: 240 });

  const kop1 =
    pdfInput.kategoriTemplate === "PNS"
      ? "KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI"
      : "UNIVERSITAS DIPONEGORO";
  const kop2 =
    pdfInput.kategoriTemplate === "PNS"
      ? "UNIVERSITAS DIPONEGORO"
      : "DIREKTORAT ORGANISASI DAN SUMBER DAYA MANUSIA";
  const subtitle =
    pdfInput.kategoriTemplate === "PNS"
      ? `FORMULIR KP4 PEGAWAI NEGERI SIPIL (PNS) — TAHUN ${pdfInput.tahun}`
      : `FORMULIR KP4 PEGAWAI TETAP UNIVERSITAS DIPONEGORO — TAHUN ${pdfInput.tahun}`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${p(kop1, { bold: true, center: true, sizeHalfPt: 22, spaceAfter: 40 })}
    ${p(kop2, { bold: true, center: true, sizeHalfPt: 26, spaceAfter: 40 })}
    ${p("Jalan Prof. Soedarto, S.H. Tembalang Semarang Kode Pos 50275 | Laman: undip.ac.id", { center: true, sizeHalfPt: 17, spaceAfter: 160 })}
    ${p("SURAT KETERANGAN UNTUK MENDAPATKAN PEMBAYARAN TUNJANGAN KELUARGA (KP4)", { bold: true, center: true, sizeHalfPt: 22, spaceAfter: 40 })}
    ${p(subtitle, { bold: true, center: true, sizeHalfPt: 18, spaceAfter: 160 })}
    ${p("Saya yang bertanda tangan di bawah ini:", { sizeHalfPt: 19, spaceAfter: 80 })}
    <w:tbl>
      <w:tblPr><w:tblW w:w="9300" w:type="dxa"/></w:tblPr>
      ${idTableRows}
    </w:tbl>
    ${p("", { spaceAfter: 60 })}
    ${p("Susunan Keluarga / Tanggungan (Suami / Istri dan Anak):", { bold: true, sizeHalfPt: 19, spaceAfter: 80 })}
    <w:tbl>
      <w:tblPr><w:tblW w:w="9300" w:type="dxa"/></w:tblPr>
      ${famHeaderRow}
      ${famBodyRows}
    </w:tbl>
    ${p("", { spaceAfter: 80 })}
    ${p(
      "Keterangan ini saya buat dengan sesungguhnya dan apabila keterangan ini ternyata tidak benar (palsu), saya bersedia dituntut di muka pengadilan berdasarkan peraturan perundang-undangan yang berlaku dan bersedia mengembalikan semua uang tunjangan keluarga yang telah saya terima yang seharusnya bukan menjadi hak saya.",
      { sizeHalfPt: 18, spaceAfter: 180 }
    )}
    <w:tbl>
      <w:tblPr><w:tblW w:w="9300" w:type="dxa"/></w:tblPr>
      <w:tr>
        <w:tc>
          <w:tcPr><w:tcW w:w="4650" w:type="dxa"/></w:tcPr>
          ${p("Mengetahui,", { sizeHalfPt: 19, spaceAfter: 30 })}
          ${p(pdfInput.atasanJabatan, { bold: true, sizeHalfPt: 19, spaceAfter: 80 })}
          ${atasanSigRun}
          ${p(pdfInput.atasanNama, { bold: true, sizeHalfPt: 19, spaceAfter: 20 })}
          ${p(`NIP. ${pdfInput.atasanNip}`, { sizeHalfPt: 18, spaceAfter: 40 })}
        </w:tc>
        <w:tc>
          <w:tcPr><w:tcW w:w="4650" w:type="dxa"/></w:tcPr>
          ${p(`${pdfInput.kotaTtd}, ${pdfInput.tanggalSurat}`, { sizeHalfPt: 19, spaceAfter: 30 })}
          ${p("Yang Menerangkan,", { bold: true, sizeHalfPt: 19, spaceAfter: 80 })}
          ${pengusulSigRun}
          ${p(pdfInput.namaLengkap, { bold: true, sizeHalfPt: 19, spaceAfter: 20 })}
          ${p(`NIP. ${pdfInput.nip}`, { sizeHalfPt: 18, spaceAfter: 40 })}
        </w:tc>
      </w:tr>
    </w:tbl>
    ${p("Dokumen dihasilkan melalui SI-LAYAKA UNDIP (tanda tangan elektronik internal non-tersertifikasi).", { sizeHalfPt: 15, spaceAfter: 20 })}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000"/></w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relEntries.join("\n  ")}
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/_rels/document.xml.rels", docRelsXml);
  zip.file("word/styles.xml", stylesXml);
  zip.file("word/document.xml", documentXml);

  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export function extractCleanGoogleFileId(raw: string | null | undefined): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const idMatch =
    s.match(/\/d\/([a-zA-Z0-9_-]{15,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  const candidate = idMatch?.[1] || s;
  return /^[a-zA-Z0-9_-]{15,}$/.test(candidate) ? candidate : null;
}

/**
 * Mengekspor dokumen Google Docs yang sudah digenerate menjadi biner PDF atau DOCX asli
 * agar tampilan unduhan 100% identik dengan template Google Docs yang diunggah admin.
 */
export async function exportGoogleDocBinary(
  rawFileId: string | null | undefined,
  format: "pdf" | "docx",
  timeoutMs = 12000
): Promise<Buffer | null> {
  const cleanId = extractCleanGoogleFileId(rawFileId);
  if (!cleanId) return null;

  const url = `https://docs.google.com/document/d/${encodeURIComponent(cleanId)}/export?format=${format}`;
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), Math.max(3000, timeoutMs));
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "User-Agent": BROWSER_USER_AGENT },
    });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    if (format === "pdf") {
      if (buf.length > 500 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
        return buf;
      }
      return null;
    }
    if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
      return buf;
    }
    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

async function fetchCustomTemplateBuffer(
  db: SupabaseClient | null,
  template: Kp4TemplateRecord | null | undefined
): Promise<Buffer | null> {
  if (!template || template.tipe === "builtin") return null;

  if (template.tipe === "docx") {
    const rawPath = String(template.storage_path || template.file_id || "").trim();
    if (!rawPath) return null;

    // 1. Download dari bucket kp4-dokumen atau lampiran-usulan (alur Menu Template SI-LAYAKA)
    if (db) {
      let bucket = "kp4-dokumen";
      let objectPath = rawPath;

      if (rawPath.includes("/storage/v1/object/public/lampiran-usulan/")) {
        bucket = "lampiran-usulan";
        objectPath = decodeURIComponent(
          rawPath.split("/storage/v1/object/public/lampiran-usulan/")[1].split("?")[0]
        );
      } else if (rawPath.includes("/storage/v1/object/sign/lampiran-usulan/")) {
        bucket = "lampiran-usulan";
        objectPath = decodeURIComponent(
          rawPath.split("/storage/v1/object/sign/lampiran-usulan/")[1].split("?")[0]
        );
      } else if (template.source === "templates" && !rawPath.startsWith("http")) {
        bucket = "lampiran-usulan";
      }

      if (!objectPath.startsWith("http://") && !objectPath.startsWith("https://")) {
        const bucketsToTry =
          bucket === "lampiran-usulan"
            ? ["lampiran-usulan", "kp4-dokumen"]
            : ["kp4-dokumen", "lampiran-usulan"];
        for (const b of bucketsToTry) {
          try {
            const { data, error } = await db.storage.from(b).download(objectPath);
            if (!error && data) {
              const buf = Buffer.from(await data.arrayBuffer());
              if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
                return buf;
              }
            }
          } catch {
            // Try next bucket
          }
        }
      }
    }

    // 2. Fallback: direct HTTPS download untuk publicUrl Supabase Storage
    if (rawPath.startsWith("https://") && rawPath.includes("/storage/v1/")) {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(rawPath, { redirect: "follow", signal: ctrl.signal });
        clearTimeout(timeout);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
            return buf;
          }
        }
      } catch {
        clearTimeout(timeout);
      }
    }
  }

  if (template.tipe === "gdocs" && template.file_id) {
    const cleanId = extractCleanGoogleFileId(template.file_id);
    if (cleanId) {
      const exportUrls = [
        `https://docs.google.com/document/d/${encodeURIComponent(cleanId)}/export?format=docx`,
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(cleanId)}`,
      ];
      for (const url of exportUrls) {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 10000);
        try {
          const res = await fetch(url, {
            redirect: "follow",
            signal: ctrl.signal,
            headers: { "User-Agent": BROWSER_USER_AGENT },
          });
          clearTimeout(timeout);
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
              return buf;
            }
          }
        } catch {
          clearTimeout(timeout);
        }
      }
    }
  }

  return null;
}

export async function generateKp4DocxBuffer(params: {
  record: Kp4PengajuanDocRecord;
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null };
  template?: Kp4TemplateRecord | null;
  db?: SupabaseClient | null;
  extraProfile?: Kp4EmployeeExtraProfile;
  templatePlaceholderKeys?: string[];
  templateLoopNames?: string[];
  keepStagedBuffer?: boolean;
}): Promise<{
  buffer: Buffer;
  stagedBuffer: Buffer | null;
  filename: string;
  usedCustomTemplate: boolean;
}> {
  const normalizedSignatures = {
    pengusulDataUrl: normalizeSignaturePngDataUrl(params.signatures.pengusulDataUrl),
    atasanDataUrl: normalizeSignaturePngDataUrl(params.signatures.atasanDataUrl),
  };
  const { pdfInput, placeholders, filenameBase } = buildKp4DocumentModel(
    params.record,
    normalizedSignatures,
    params.extraProfile,
    {
      templatePlaceholderKeys: params.templatePlaceholderKeys,
      templateLoopNames: params.templateLoopNames,
    }
  );
  const filename = `${filenameBase}.docx`;

  const customBuf = await fetchCustomTemplateBuffer(params.db || null, params.template);
  if (customBuf) {
    try {
      const zip = new PizZip(customBuf);
      cleanKp4WordXmlBraces(zip);
      if (params.keepStagedBuffer) {
        preserveUnfilledSignatureAnchorsInZip(zip, normalizedSignatures);
      }
      injectKp4SignaturesIntoZip(zip, normalizedSignatures);
      replaceKnownBracketTagsInZip(zip, placeholders);
      const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        delimiters: { start: "{{", end: "}}" },
        nullGetter: (part: { value?: string }) => {
          const val = String(part?.value || "");
          return KP4_SIGNATURE_OR_MEDIA_KEY_RE.test(val) ? "" : "-";
        },
      });
      doc.render(placeholders);
      const renderedWithAnchors = doc.getZip().generate({
        type: "nodebuffer",
        compression: "DEFLATE",
      });
      if (params.keepStagedBuffer) {
        const cleanZip = new PizZip(renderedWithAnchors);
        stripSignatureAnchorsFromZip(cleanZip);
        const cleanBuf = cleanZip.generate({ type: "nodebuffer", compression: "DEFLATE" });
        return {
          buffer: cleanBuf,
          stagedBuffer: renderedWithAnchors,
          filename,
          usedCustomTemplate: true,
        };
      }
      return {
        buffer: renderedWithAnchors,
        stagedBuffer: null,
        filename,
        usedCustomTemplate: true,
      };
    } catch (err) {
      console.warn("[kp4/document] Custom template render fallback to built-in:", err);
    }
  }

  const builtin = buildBuiltinKp4DocxBuffer(pdfInput, normalizedSignatures);
  return { buffer: builtin, stagedBuffer: null, filename, usedCustomTemplate: false };
}

export function generateKp4PdfDocument(params: {
  record: Kp4PengajuanDocRecord;
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null };
  extraProfile?: Kp4EmployeeExtraProfile;
}): { buffer: Buffer; filename: string } {
  const normalizedSignatures = {
    pengusulDataUrl: normalizeSignaturePngDataUrl(params.signatures.pengusulDataUrl),
    atasanDataUrl: normalizeSignaturePngDataUrl(params.signatures.atasanDataUrl),
  };
  const { pdfInput, filenameBase } = buildKp4DocumentModel(
    params.record,
    normalizedSignatures,
    params.extraProfile
  );
  const buffer = generateKp4PdfBuffer(pdfInput);
  return { buffer, filename: `${filenameBase}.pdf` };
}

/**
 * Helper terpusat untuk menghasilkan DOCX + PDF terbaru, menghitung SHA-256,
 * dan mengunggah ke bucket private kp4-dokumen (non-fatal jika bucket belum tersedia).
 */
export async function generateAndStoreKp4Document(params: {
  db: SupabaseClient;
  record: Kp4PengajuanDocRecord;
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null };
  template?: Kp4TemplateRecord | null;
  extraProfile?: Kp4EmployeeExtraProfile;
  createGdocsCopy?: boolean;
  actor?: { nip: string; nama: string };
  gdocsTimeoutMs?: number;
  totalBudgetMs?: number;
  allowGdocsRetry?: boolean;
  skipTemplateScan?: boolean;
  skipRemoteTemplateFallback?: boolean;
  existingGdocsId?: string | null;
  existingDocxPath?: string | null;
  reuseExistingDocument?: boolean;
  preserveSignatureAnchors?: boolean;
}): Promise<{
  docxPath: string | null;
  pdfPath: string | null;
  sha256: string;
  filenameBase: string;
  usedCustomTemplate: boolean;
  pdfFromTemplate: boolean;
  gdocsUrl: string | null;
  gdocsId: string | null;
  reusedInPlace?: boolean;
}> {
  const budgetStartMs = Date.now();
  const totalBudgetMs = Math.min(50000, Math.max(18000, params.totalBudgetMs ?? 44000));
  const remainingBudgetMs = () => Math.max(0, totalBudgetMs - (Date.now() - budgetStartMs));

  const normalizedSignatures = {
    pengusulDataUrl: normalizeSignaturePngDataUrl(params.signatures.pengusulDataUrl),
    atasanDataUrl: normalizeSignaturePngDataUrl(params.signatures.atasanDataUrl),
  };
  const scanned = params.skipTemplateScan
    ? {
        allKeys: [],
        loopNames: [],
        bracketWarnings: [],
        extraInputFields: [],
        matchedFieldTags: {},
        source: "none" as const,
      }
    : await scanKp4TemplatePlaceholders(params.db, params.template);
  const { placeholders, filenameBase } = buildKp4DocumentModel(
    params.record,
    normalizedSignatures,
    params.extraProfile,
    {
      templatePlaceholderKeys: scanned.allKeys,
      templateLoopNames: scanned.loopNames,
    }
  );

  // 1. Jika template aktif berupa Google Docs (dari Menu Template):
  //    - Jika reuseExistingDocument=true dan sudah ada file Google Docs awal (existingGdocsId),
  //      sisipkan TTD secara IN-PLACE ke file Google Docs yang SAMA lewat GAS `updateDocumentSignatures`.
  //    - Bila belum ada file awal (Tahap 2) atau file lama belum memiliki NamedRange anchor,
  //      buat salinan Google Docs baru dengan `preserveSignatureAnchors: true` agar tahap TTD berikutnya in-place.
  let gdocsUrl: string | null = null;
  let gdocsId: string | null = null;
  let reusedInPlace = false;
  const shouldUseGdocs =
    params.template?.tipe === "gdocs" &&
    Boolean(params.template.file_id) &&
    params.createGdocsCopy !== false;

  const pengusulSig = normalizedSignatures.pengusulDataUrl || "";
  const atasanSig = normalizedSignatures.atasanDataUrl || "";
  const keepAnchors = params.preserveSignatureAnchors !== false;
  const cleanExistingGdocsId = extractCleanGoogleFileId(params.existingGdocsId);

  if (shouldUseGdocs) {
    let needCreateNewGdocs = true;
    if (params.reuseExistingDocument && cleanExistingGdocsId && (pengusulSig || atasanSig) && remainingBudgetMs() >= 7000) {
      const inPlaceTimeout = Math.min(params.gdocsTimeoutMs ?? 18000, Math.max(7000, remainingBudgetMs() - 6000));
      const inPlaceRes = await tryUpdateGoogleDocsSignaturesInPlace({
        fileId: cleanExistingGdocsId,
        ttdPengusul: pengusulSig || undefined,
        ttdAtasan: atasanSig || undefined,
        actor: params.actor || {
          nip: params.record.nip,
          nama: params.record.nama_lengkap,
        },
        timeoutMs: inPlaceTimeout,
      });
      if (inPlaceRes.updatedInPlace && inPlaceRes.gdocsId) {
        gdocsId = inPlaceRes.gdocsId;
        gdocsUrl = inPlaceRes.gdocsUrl;
        reusedInPlace = true;
        needCreateNewGdocs = false;
      } else if (!inPlaceRes.needsRegenerate) {
        needCreateNewGdocs = false;
      }
    }

    if (needCreateNewGdocs && remainingBudgetMs() >= 8000) {
      // Kirim HANYA 2 key base64 (ttd_pengusul & ttd_atasan_langsung) agar payload ke GAS tetap ringan;
      // TemplateEngine.gs otomatis memetakan kedua key tersebut ke seluruh alias tag TTD di template.
      const createTimeout = Math.min(params.gdocsTimeoutMs ?? 18000, Math.max(8000, remainingBudgetMs() - 6000));
      const gdocsRes = await tryCreateGoogleDocsCopy({
        template: params.template,
        placeholders: {
          ...placeholders,
          ttd_pengusul: pengusulSig,
          ttd_atasan_langsung: atasanSig,
        },
        filenameBase,
        actor: params.actor || {
          nip: params.record.nip,
          nama: params.record.nama_lengkap,
        },
        timeoutMs: createTimeout,
        allowRetry: params.allowGdocsRetry && remainingBudgetMs() >= 22000,
        preserveSignatureAnchors: keepAnchors,
      });
      gdocsUrl = gdocsRes.gdocsUrl;
      gdocsId = gdocsRes.gdocsId;
    }
  }

  let docxBuffer: Buffer | null = null;
  let stagedDocxBuffer: Buffer | null = null;
  let pdfBuffer: Buffer | null = null;
  let usedCustomTemplate = false;
  let pdfFromTemplate = false;

  const docxStoragePath = `pengajuan/${params.record.tahun}/${params.record.nip}/${params.record.id}/${filenameBase}.docx`;
  const stagedStoragePath = buildKp4StagedStoragePath(params.existingDocxPath || docxStoragePath);
  const pdfStoragePath = `pengajuan/${params.record.tahun}/${params.record.nip}/${params.record.id}/${filenameBase}.pdf`;

  if (gdocsId) {
    const [gdocsDocx, gdocsPdf] = await Promise.all([
      exportGoogleDocBinary(gdocsId, "docx", 8000),
      exportGoogleDocBinary(gdocsId, "pdf", 8000),
    ]);
    if (gdocsDocx) {
      // Bila template Google Docs masih menyisakan tag kurung siku seperti [pimpinan_unit_kerja],
      // ganti secara non-destruktif sambil mempertahankan font asli template pada ekspor DOCX.
      try {
        const exportedZip = new PizZip(gdocsDocx);
        cleanKp4WordXmlBraces(exportedZip);
        if (replaceKnownBracketTagsInZip(exportedZip, placeholders)) {
          docxBuffer = exportedZip.generate({ type: "nodebuffer", compression: "DEFLATE" });
        } else {
          docxBuffer = gdocsDocx;
        }
      } catch {
        docxBuffer = gdocsDocx;
      }
      usedCustomTemplate = true;
    }
    if (gdocsPdf) {
      pdfBuffer = gdocsPdf;
      pdfFromTemplate = true;
      usedCustomTemplate = true;
    }
  }

  // 2. Reuse berkas staged DOCX yang sudah digenerate sebelumnya (suntik TTD langsung ~20ms
  //    tanpa mengunduh / merender ulang master template) bila belum memakai ekspor GDocs.
  if (!docxBuffer && params.reuseExistingDocument) {
    try {
      const { data: stagedBlob, error: dlErr } = await params.db.storage
        .from("kp4-dokumen")
        .download(stagedStoragePath);
      if (!dlErr && stagedBlob) {
        const existingStagedBuf = Buffer.from(await stagedBlob.arrayBuffer());
        if (
          existingStagedBuf.length > 500 &&
          existingStagedBuf[0] === 0x50 &&
          existingStagedBuf[1] === 0x4b
        ) {
          const patched = patchKp4StagedDocxWithSignatures(existingStagedBuf, normalizedSignatures);
          const wantPengusul = Boolean(pengusulSig);
          const wantAtasan = Boolean(atasanSig);
          const pengusulOk = !wantPengusul || patched.injectedPengusul;
          const atasanOk = !wantAtasan || patched.injectedAtasan;
          if (pengusulOk && atasanOk) {
            docxBuffer = patched.publishedBuffer;
            stagedDocxBuffer = patched.nextStagedBuffer;
            usedCustomTemplate = true;
            reusedInPlace = true;
          }
        }
      }
    } catch {
      // Fall through to fresh template render
    }
  }

  if (!docxBuffer) {
    const templateForFallback =
      params.skipRemoteTemplateFallback && params.template?.tipe === "gdocs"
        ? null
        : params.template;
    const docxResult = await generateKp4DocxBuffer({
      record: params.record,
      signatures: normalizedSignatures,
      template: templateForFallback,
      db: params.db,
      extraProfile: params.extraProfile,
      templatePlaceholderKeys: scanned.allKeys,
      templateLoopNames: scanned.loopNames,
      keepStagedBuffer: keepAnchors,
    });
    docxBuffer = docxResult.buffer;
    stagedDocxBuffer = docxResult.stagedBuffer;
    usedCustomTemplate = usedCustomTemplate || docxResult.usedCustomTemplate;
  }

  // 3. Lapis 2 (Khusus Template Google Docs): bila GAS generateDocument gagal/timeout
  //    namun berkas DOCX Template Asli (lengkap dengan TTD) sudah ter-render, konversi
  //    langsung DOCX tersebut menjadi Google Docs asli (~1-2 detik via Drive API di GAS)
  //    lalu ekspor PDF asli dari Google Docs tersebut.
  if (shouldUseGdocs && !gdocsId && docxBuffer && usedCustomTemplate && remainingBudgetMs() >= 7000) {
    const convertBudget = Math.min(16000, params.gdocsTimeoutMs ?? 16000, Math.max(7000, remainingBudgetMs() - 4000));
    const convertedGdoc = await convertKp4DocxBufferToGoogleDoc({
      docxBuffer,
      filenameBase,
      timeoutMs: convertBudget,
    });
    if (convertedGdoc.gdocsId && convertedGdoc.gdocsUrl) {
      gdocsId = convertedGdoc.gdocsId;
      gdocsUrl = convertedGdoc.gdocsUrl;
      if (remainingBudgetMs() >= 4500) {
        const exportedPdf = await exportGoogleDocBinary(gdocsId, "pdf", Math.min(8000, remainingBudgetMs()));
        if (exportedPdf) {
          pdfBuffer = exportedPdf;
          pdfFromTemplate = true;
        }
      }
    }
  }

  // Jangan pernah menyimpan PDF Ringkasan bawaan (generateKp4PdfDocument) sebagai
  // dokumen_pdf_path saat template asli dipakai; unduh PDF wajib berasal dari template asli.
  const sha256 = computeDocumentHash(docxBuffer);

  let docxPath: string | null = null;
  let pdfPath: string | null = null;
  try {
    const uploadDocxPromise = params.db.storage
      .from("kp4-dokumen")
      .upload(docxStoragePath, docxBuffer, {
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        upsert: true,
      });
    const uploadPdfPromise =
      pdfBuffer && pdfFromTemplate
        ? params.db.storage.from("kp4-dokumen").upload(pdfStoragePath, pdfBuffer, {
            contentType: "application/pdf",
            upsert: true,
          })
        : Promise.resolve({ error: new Error("skip_non_template_pdf") as unknown });
    const uploadStagedPromise = stagedDocxBuffer
      ? params.db.storage
          .from("kp4-dokumen")
          .upload(buildKp4StagedStoragePath(docxStoragePath), stagedDocxBuffer, {
            contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            upsert: true,
          })
      : Promise.resolve({ error: null as unknown });

    const [upDocx, upPdf] = await Promise.all([
      uploadDocxPromise,
      uploadPdfPromise,
      uploadStagedPromise,
    ]);
    if (!upDocx.error) docxPath = docxStoragePath;
    if (pdfBuffer && pdfFromTemplate && !upPdf.error) pdfPath = pdfStoragePath;
  } catch (storageErr) {
    console.warn("[kp4/document] storage upload warning:", storageErr);
  }

  return {
    docxPath,
    pdfPath,
    sha256,
    filenameBase,
    usedCustomTemplate,
    pdfFromTemplate: Boolean(pdfFromTemplate && pdfPath),
    gdocsUrl,
    gdocsId,
    reusedInPlace,
  };
}

/**
 * Render preview HTML resmi KP4 yang aman (seluruh variabel ter-escape anti-XSS)
 * untuk ditampilkan sebelum pengguna mengunduh DOCX/PDF.
 */
export function renderKp4PreviewHtml(params: {
  record: Kp4PengajuanDocRecord;
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null };
  extraProfile?: Kp4EmployeeExtraProfile;
}): string {
  const normalizedSignatures = {
    pengusulDataUrl: normalizeSignaturePngDataUrl(params.signatures.pengusulDataUrl),
    atasanDataUrl: normalizeSignaturePngDataUrl(params.signatures.atasanDataUrl),
  };
  const { pdfInput } = buildKp4DocumentModel(
    params.record,
    normalizedSignatures,
    params.extraProfile
  );
  const validPengusul = validateSignatureDataUrl(
    signaturesSafe(normalizedSignatures.pengusulDataUrl)
  );
  const validAtasan = validateSignatureDataUrl(signaturesSafe(normalizedSignatures.atasanDataUrl));

  const kop1 =
    pdfInput.kategoriTemplate === "PNS"
      ? "KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI"
      : "UNIVERSITAS DIPONEGORO";
  const kop2 =
    pdfInput.kategoriTemplate === "PNS"
      ? "UNIVERSITAS DIPONEGORO"
      : "DIREKTORAT ORGANISASI DAN SUMBER DAYA MANUSIA";

  const familyRows: string[] = [];
  let rowNo = 0;
  if (pdfInput.pasangan?.nama) {
    rowNo += 1;
    const ketParts: string[] = [];
    if (pdfInput.pasangan.tgl_menikah) ketParts.push(`Menikah ${pdfInput.pasangan.tgl_menikah}`);
    if (pdfInput.pasangan.penghasilan && pdfInput.pasangan.penghasilan !== "-") {
      ketParts.push(pdfInput.pasangan.penghasilan);
    }
    familyRows.push(
      `<tr><td>${rowNo}</td><td>${escapeHtml(pdfInput.pasangan.nama)}</td><td>Suami / Istri</td><td>${escapeHtml(
        `${pdfInput.pasangan.tmp_lhr || "-"}, ${pdfInput.pasangan.tgl_lhr || "-"}`
      )}</td><td>${escapeHtml(pdfInput.pasangan.pekerjaan || "-")}</td><td>${escapeHtml(
        ketParts.join(" · ") || "Ya"
      )}</td></tr>`
    );
  }
  for (const child of pdfInput.anak || []) {
    if (!child?.nama) continue;
    rowNo += 1;
    familyRows.push(
      `<tr><td>${rowNo}</td><td>${escapeHtml(child.nama)}</td><td>${escapeHtml(
        child.status_anak || "Anak Kandung"
      )}</td><td>${escapeHtml(`${child.tmp_lhr || "-"}, ${child.tgl_lhr || "-"}`)}</td><td>${escapeHtml(
        child.pendidikan_atau_pekerjaan || "-"
      )}</td><td>${child.ditanggung ? "Ditanggung" : "Tidak"}</td></tr>`
    );
  }
  if (familyRows.length === 0) {
    familyRows.push(
      `<tr><td colspan="6" style="text-align:center;color:#64748b;">Tidak ada tanggungan pasangan / anak yang didaftarkan</td></tr>`
    );
  }

  return `
<div class="kp4-doc-sheet">
  <div class="kp4-doc-kop">
    <div class="kp4-doc-kop-sub">${escapeHtml(kop1)}</div>
    <div class="kp4-doc-kop-main">${escapeHtml(kop2)}</div>
    <div class="kp4-doc-kop-addr">Jalan Prof. Soedarto, S.H. Tembalang Semarang Kode Pos 50275 &bull; Laman: undip.ac.id</div>
  </div>
  <div class="kp4-doc-title">
    <h4>SURAT KETERANGAN UNTUK MENDAPATKAN PEMBAYARAN TUNJANGAN KELUARGA (KP4)</h4>
    <p>${escapeHtml(
      pdfInput.kategoriTemplate === "PNS"
        ? `Kategori: Pegawai Negeri Sipil (PNS) — Tahun ${pdfInput.tahun}`
        : `Kategori: Pegawai Tetap Universitas Diponegoro (Non-ASN) — Tahun ${pdfInput.tahun}`
    )}</p>
  </div>
  <p class="kp4-doc-intro">Saya yang bertanda tangan di bawah ini:</p>
  <table class="kp4-doc-kv">
    <tbody>
      <tr><td>1. Nama Lengkap</td><td>:</td><td><strong>${escapeHtml(pdfInput.namaLengkap)}</strong></td></tr>
      <tr><td>${pdfInput.kategoriTemplate === "PNS" ? "2. NIP" : "2. NIP / NPPU / NUPK"}</td><td>:</td><td>${escapeHtml(pdfInput.nip)}</td></tr>
      <tr><td>3. NIK</td><td>:</td><td>${escapeHtml(pdfInput.nik)}</td></tr>
      <tr><td>4. Tempat, Tanggal Lahir</td><td>:</td><td>${escapeHtml(pdfInput.tempatTanggalLahir)}</td></tr>
      <tr><td>5. Jenis Kelamin / Agama</td><td>:</td><td>${escapeHtml(`${pdfInput.jenisKelamin} / ${pdfInput.agama}`)}</td></tr>
      <tr><td>6. Status Kepegawaian</td><td>:</td><td>${escapeHtml(pdfInput.statusKepegawaian)}</td></tr>
      <tr><td>${pdfInput.kategoriTemplate === "PNS" ? "7. Pangkat / Golongan (PNS)" : "7. Pangkat / Golongan Setara (PTU)"}</td><td>:</td><td>${escapeHtml(pdfInput.pangkatGolongan)}</td></tr>
      <tr><td>8. Jabatan</td><td>:</td><td>${escapeHtml(pdfInput.jabatan)}</td></tr>
      <tr><td>9. Unit Kerja / Instansi</td><td>:</td><td>${escapeHtml(`${pdfInput.unitKerja} — ${pdfInput.instansi}`)}</td></tr>
      <tr><td>10. Status Perkawinan</td><td>:</td><td>${escapeHtml(pdfInput.statusMenikah)}</td></tr>
      <tr><td>11. Gaji Pokok Terakhir</td><td>:</td><td><strong>${escapeHtml(
        pdfInput.tmtGajiPokok && pdfInput.tmtGajiPokok !== "-"
          ? `${pdfInput.gajiPokok} (mulai ${pdfInput.tmtGajiPokok})`
          : pdfInput.gajiPokok
      )}</strong></td></tr>
      <tr><td>12. Penghasilan Sampingan</td><td>:</td><td>${escapeHtml(
        pdfInput.pekerjaanSampingan && pdfInput.pekerjaanSampingan !== "-"
          ? `${pdfInput.pekerjaanSampingan} (${pdfInput.penghasilanSampingan})`
          : pdfInput.penghasilanSampingan
      )}</td></tr>
      <tr><td>13. Gaji Pensiun</td><td>:</td><td>${escapeHtml(pdfInput.gajiPensiun)}</td></tr>
      <tr><td>14. Alamat Lengkap</td><td>:</td><td>${escapeHtml(pdfInput.alamat)}</td></tr>
      <tr><td>15. Masa Kerja Golongan</td><td>:</td><td>${escapeHtml(pdfInput.masaKerjaGolongan || "-")}</td></tr>
    </tbody>
  </table>
  <div class="kp4-doc-section-title">Susunan Keluarga / Tanggungan (Suami / Istri dan Anak)</div>
  <table class="kp4-doc-family">
    <thead>
      <tr><th>No</th><th>Nama Lengkap</th><th>Hubungan</th><th>Tempat, Tgl Lahir</th><th>Pekerjaan / Sekolah</th><th>Keterangan</th></tr>
    </thead>
    <tbody>${familyRows.join("")}</tbody>
  </table>
  <p class="kp4-doc-statement">Keterangan ini saya buat dengan sesungguhnya dan apabila keterangan ini ternyata tidak benar (palsu), saya bersedia dituntut di muka pengadilan berdasarkan peraturan perundang-undangan yang berlaku dan bersedia mengembalikan semua uang tunjangan keluarga yang telah saya terima yang seharusnya bukan menjadi hak saya.</p>
  <div class="kp4-doc-signatures">
    <div class="kp4-doc-sig-col">
      <div>Mengetahui,</div>
      <div class="kp4-doc-sig-role">${escapeHtml(pdfInput.atasanJabatan)}</div>
      <div class="kp4-doc-sig-box">
        ${
          validAtasan.valid && validAtasan.dataUrl
            ? `<img src="${validAtasan.dataUrl}" alt="Tanda Tangan Atasan" />`
            : `<span class="kp4-doc-sig-placeholder">Menunggu Tanda Tangan Atasan</span>`
        }
      </div>
      <div class="kp4-doc-sig-name">${escapeHtml(pdfInput.atasanNama)}</div>
      <div class="kp4-doc-sig-nip">NIP. ${escapeHtml(pdfInput.atasanNip)}</div>
    </div>
    <div class="kp4-doc-sig-col">
      <div>${escapeHtml(pdfInput.kotaTtd)}, ${escapeHtml(pdfInput.tanggalSurat)}</div>
      <div class="kp4-doc-sig-role">Yang Menerangkan,</div>
      <div class="kp4-doc-sig-box">
        ${
          validPengusul.valid && validPengusul.dataUrl
            ? `<img src="${validPengusul.dataUrl}" alt="Tanda Tangan Pengusul" />`
            : `<span class="kp4-doc-sig-placeholder">Menunggu Tanda Tangan Pengusul</span>`
        }
      </div>
      <div class="kp4-doc-sig-name">${escapeHtml(pdfInput.namaLengkap)}</div>
      <div class="kp4-doc-sig-nip">NIP. ${escapeHtml(pdfInput.nip)}</div>
    </div>
  </div>
  <div class="kp4-doc-footer">
    Dokumen dihasilkan melalui SI-LAYAKA UNDIP (tanda tangan elektronik internal non-tersertifikasi)${
      pdfInput.verificationHash
        ? ` &bull; SHA-256: ${escapeHtml(pdfInput.verificationHash.slice(0, 16))}`
        : ""
    }
  </div>
</div>`.trim();
}

function signaturesSafe(url: string | null | undefined): string {
  return typeof url === "string" ? url : "";
}

/**
 * Memperbarui tanda tangan secara IN-PLACE pada file Google Docs yang sudah ada
 * via GAS `updateDocumentSignatures` (memakai NamedRange SILAYAKA_SIG_PENGUSUL / SILAYAKA_SIG_ATASAN).
 * Jika GAS belum memiliki fungsi tersebut atau dokumen lama belum punya NamedRange,
 * mengembalikan `needsRegenerate: true` agar caller otomatis fallback dengan aman.
 */
export async function tryUpdateGoogleDocsSignaturesInPlace(params: {
  fileId: string;
  ttdPengusul?: string;
  ttdAtasan?: string;
  actor: { nip: string; nama: string };
  timeoutMs?: number;
}): Promise<{
  updatedInPlace: boolean;
  gdocsId: string | null;
  gdocsUrl: string | null;
  needsRegenerate: boolean;
}> {
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  const cleanFileId = extractCleanGoogleFileId(params.fileId);
  if (!gasUrl || !cleanFileId || (!params.ttdPengusul && !params.ttdAtasan)) {
    return { updatedInPlace: false, gdocsId: null, gdocsUrl: null, needsRegenerate: true };
  }

  const timeoutMs = Math.min(24000, Math.max(5000, params.timeoutMs ?? 20000));
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const shortId = crypto.randomUUID();
    const res = await fetch(gasUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method: "updateDocumentSignatures",
        params: [
          shortId,
          {
            fileId: cleanFileId,
            ttd_pengusul: params.ttdPengusul || "",
            ttd_atasan_langsung: params.ttdAtasan || "",
          },
        ],
        remoteSession: {
          id: shortId,
          data: {
            nip: params.actor.nip || "admin",
            nama_lengkap: params.actor.nama || "Admin",
            nama: params.actor.nama || "Admin",
            role: "admin",
          },
        },
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      return { updatedInPlace: false, gdocsId: null, gdocsUrl: null, needsRegenerate: true };
    }
    const rawText = await res.text();
    let json: {
      success?: boolean;
      updatedInPlace?: boolean;
      needsRegenerate?: boolean;
      fileId?: string;
      gdocsUrl?: string;
      viewUrl?: string;
      message?: string;
    };
    try {
      json = JSON.parse(rawText);
    } catch {
      return { updatedInPlace: false, gdocsId: null, gdocsUrl: null, needsRegenerate: true };
    }
    if (json?.success && json.updatedInPlace) {
      const resolvedId = extractCleanGoogleFileId(json.fileId || cleanFileId) || cleanFileId;
      const gdocsUrl =
        json.gdocsUrl ||
        json.viewUrl ||
        `https://docs.google.com/document/d/${resolvedId}/edit`;
      return {
        updatedInPlace: true,
        gdocsId: resolvedId,
        gdocsUrl,
        needsRegenerate: false,
      };
    }
    return {
      updatedInPlace: false,
      gdocsId: null,
      gdocsUrl: null,
      needsRegenerate: json?.needsRegenerate !== false,
    };
  } catch (err) {
    clearTimeout(timeout);
    const isAbort = err instanceof Error && err.name === "AbortError";
    console.warn(
      "[kp4/document] GAS updateDocumentSignatures error:",
      err instanceof Error ? err.message : err
    );
    // Bila request in-place sudah timeout (AbortError), jangan tambah 22 detik lagi untuk generate ulang
    return {
      updatedInPlace: false,
      gdocsId: null,
      gdocsUrl: null,
      needsRegenerate: !isAbort,
    };
  }
}

/**
 * Integrasi GAS bridge (`generateDocument`) untuk menghasilkan salinan Google Docs asli
 * dari template yang diunggah admin di Menu Template SI-LAYAKA (layanan KP4: PNS / PTU),
 * lengkap dengan penggantian seluruh placeholder dan penyematan gambar tanda tangan PNG.
 */
export async function tryCreateGoogleDocsCopy(params: {
  template: Kp4TemplateRecord | null | undefined;
  placeholders: Record<string, unknown>;
  filenameBase: string;
  actor: { nip: string; nama: string };
  timeoutMs?: number;
  allowRetry?: boolean;
  preserveSignatureAnchors?: boolean;
}): Promise<{ gdocsUrl: string | null; gdocsId: string | null; previewUrl: string | null }> {
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  const cleanTemplateId = extractCleanGoogleFileId(params.template?.file_id);
  if (!gasUrl || !params.template || params.template.tipe !== "gdocs" || !cleanTemplateId) {
    return { gdocsUrl: null, gdocsId: null, previewUrl: null };
  }

  const attemptTimeoutMs = Math.min(26000, Math.max(5000, params.timeoutMs ?? 22000));
  const allowRetry = params.allowRetry === true;

  const empNama = String(params.placeholders.nama_lengkap || params.actor.nama || "pegawai").trim();
  const empNip = String(params.placeholders.nip || params.actor.nip || "").trim();
  const subLayanan =
    params.template.kategori === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN";

  const dataCtx: Record<string, unknown> = {
    ...params.placeholders,
    fileName: params.filenameBase,
    ...(params.preserveSignatureAnchors ? { _preserveSignatureAnchors: true } : {}),
  };

  // Ringankan payload: jangan menduplikasi string base64 tanda tangan ke employeeObj / formData top-level
  const lightContext: Record<string, unknown> = {
    nama_lengkap: empNama,
    nama: empNama,
    nip: empNip,
  };
  for (const [k, v] of Object.entries(dataCtx)) {
    if (typeof v === "string" && v.startsWith("data:image/")) continue;
    lightContext[k] = v;
  }

  const sendAttempt = async (ms: number): Promise<{
    gdocsUrl: string | null;
    gdocsId: string | null;
    previewUrl: string | null;
    retryable: boolean;
    elapsedMs: number;
  }> => {
    const startedAt = Date.now();
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), ms);
    try {
      const shortId = crypto.randomUUID();
      const res = await fetch(gasUrl, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "generateDocument",
          params: [
            shortId,
            {
              templateFileId: cleanTemplateId,
              entries: [
                {
                  targetNip: empNip,
                  employee: lightContext,
                  formData: dataCtx,
                },
              ],
              formData: dataCtx,
              targetNip: empNip,
              employee: lightContext,
              layanan: "KP4",
              subLayanan,
              tipeTemplate: "gdocs",
              outputType: "gdocs",
              fileName: params.filenameBase,
              preserveSignatureAnchors: params.preserveSignatureAnchors === true,
            },
          ],
          remoteSession: {
            id: shortId,
            data: {
              nip: params.actor.nip || empNip || "admin",
              nama_lengkap: params.actor.nama || empNama || "Admin",
              nama: params.actor.nama || empNama || "Admin",
              role: "admin",
            },
          },
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timeout);
      const elapsedMs = Date.now() - startedAt;
      if (!res.ok) {
        console.warn(`[kp4/document] GAS generateDocument HTTP ${res.status}`);
        return {
          gdocsUrl: null,
          gdocsId: null,
          previewUrl: null,
          retryable: res.status >= 500 || res.status === 429,
          elapsedMs,
        };
      }
      const rawText = await res.text();
      let json: {
        success?: boolean;
        message?: string;
        fileId?: string;
        docFileId?: string;
        viewUrl?: string;
        docViewUrl?: string;
        docUrl?: string;
        gdocsUrl?: string;
      };
      try {
        json = JSON.parse(rawText);
      } catch {
        console.warn("[kp4/document] GAS generateDocument returned non-JSON response");
        return { gdocsUrl: null, gdocsId: null, previewUrl: null, retryable: true, elapsedMs };
      }
      if (!json?.success) {
        console.warn("[kp4/document] GAS generateDocument failed:", json?.message || "unknown error");
        return { gdocsUrl: null, gdocsId: null, previewUrl: null, retryable: false, elapsedMs };
      }
      const fileId =
        extractCleanGoogleFileId(json.docFileId || json.fileId || json.gdocsUrl || json.viewUrl) ||
        null;
      const gdocsUrl =
        json.gdocsUrl ||
        json.docUrl ||
        json.docViewUrl ||
        json.viewUrl ||
        (fileId ? `https://docs.google.com/document/d/${fileId}/edit` : null);
      const previewUrl = fileId ? `https://docs.google.com/document/d/${fileId}/preview` : null;
      return { gdocsUrl, gdocsId: fileId, previewUrl, retryable: false, elapsedMs };
    } catch (err) {
      clearTimeout(timeout);
      const elapsedMs = Date.now() - startedAt;
      const isAbort = err instanceof Error && err.name === "AbortError";
      console.warn(
        "[kp4/document] GAS generateDocument error:",
        err instanceof Error ? err.message : err
      );
      // Jangan retry jika percobaan pertama sudah melebihi timeout (cegah Vercel 504)
      return {
        gdocsUrl: null,
        gdocsId: null,
        previewUrl: null,
        retryable: !isAbort,
        elapsedMs,
      };
    }
  };

  const first = await sendAttempt(attemptTimeoutMs);
  if (first.gdocsId || !allowRetry || !first.retryable || first.elapsedMs > 5000) {
    return { gdocsUrl: first.gdocsUrl, gdocsId: first.gdocsId, previewUrl: first.previewUrl };
  }
  const second = await sendAttempt(Math.min(10000, attemptTimeoutMs));
  return { gdocsUrl: second.gdocsUrl, gdocsId: second.gdocsId, previewUrl: second.previewUrl };
}

/**
 * Mengonversi berkas DOCX Template Asli (yang sudah selesai dirender & memuat TTD)
 * menjadi Google Docs asli melalui GAS `convertDocxBase64ToGoogleDoc` (~1-2 detik,
 * tanpa me-render ulang master template).
 */
export async function convertKp4DocxBufferToGoogleDoc(params: {
  docxBuffer: Buffer;
  filenameBase: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  gdocsId: string | null;
  gdocsUrl: string | null;
  previewUrl: string | null;
  error?: string;
}> {
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  if (!gasUrl) {
    return {
      gdocsId: null,
      gdocsUrl: null,
      previewUrl: null,
      error: "GOOGLE_SCRIPT_URL belum dikonfigurasi.",
    };
  }
  if (
    !params.docxBuffer ||
    params.docxBuffer.length < 100 ||
    params.docxBuffer[0] !== 0x50 ||
    params.docxBuffer[1] !== 0x4b
  ) {
    return {
      gdocsId: null,
      gdocsUrl: null,
      previewUrl: null,
      error: "Berkas DOCX template asli tidak valid.",
    };
  }

  const fetchFn = params.fetchImpl || fetch;
  const timeoutMs = Math.min(25000, Math.max(5000, params.timeoutMs ?? 18000));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const cleanName = String(params.filenameBase || "KP4_Dokumen").replace(/\.docx$/i, "").trim();
    const res = await fetchFn(gasUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method: "convertDocxBase64ToGoogleDoc",
        params: [cleanName, params.docxBuffer.toString("base64"), "kp"],
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        gdocsId: null,
        gdocsUrl: null,
        previewUrl: null,
        error: `Google Apps Script HTTP ${res.status}`,
      };
    }
    const rawText = await res.text();
    let json: {
      success?: boolean;
      message?: string;
      fileId?: string;
      gdocsUrl?: string;
      viewUrl?: string;
      url?: string;
    };
    try {
      json = JSON.parse(rawText);
    } catch {
      return {
        gdocsId: null,
        gdocsUrl: null,
        previewUrl: null,
        error: "Respons Google Apps Script tidak valid.",
      };
    }
    if (!json?.success) {
      return {
        gdocsId: null,
        gdocsUrl: null,
        previewUrl: null,
        error: json?.message || "Gagal mengonversi dokumen ke Google Docs.",
      };
    }
    const fileId = extractCleanGoogleFileId(
      json.fileId || json.gdocsUrl || json.viewUrl || json.url
    );
    if (!fileId) {
      return {
        gdocsId: null,
        gdocsUrl: null,
        previewUrl: null,
        error: "ID file Google Docs tidak ditemukan dalam respons GAS.",
      };
    }
    return {
      gdocsId: fileId,
      gdocsUrl: `https://docs.google.com/document/d/${fileId}/edit`,
      previewUrl: `https://docs.google.com/document/d/${fileId}/preview`,
    };
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      gdocsId: null,
      gdocsUrl: null,
      previewUrl: null,
      error: isAbort
        ? "Konversi Google Docs melebihi batas waktu."
        : err instanceof Error
          ? err.message
          : String(err),
    };
  }
}

/**
 * Mengonversi berkas DOCX Template Asli (sudah memuat TTD) menjadi biner PDF asli
 * tanpa pernah jatuh ke generator PDF Ringkasan bawaan.
 * Jalur 1: konversi ke Google Docs asli via `convertDocxBase64ToGoogleDoc` lalu ekspor PDF.
 * Jalur 2 (fallback): konversi langsung via GAS `convertDocxToPdf` (tanpa Advanced Drive Service).
 */
export async function convertKp4DocxBufferToPdf(params: {
  docxBuffer: Buffer;
  filenameBase: string;
  actor?: { nip: string; nama: string };
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  pdfBuffer: Buffer | null;
  gdocsId: string | null;
  gdocsUrl: string | null;
  source: "gas_gdocs_export" | "gas_convert_pdf" | "none";
  error?: string;
}> {
  const fetchFn = params.fetchImpl || fetch;
  const pdfBudgetStart = Date.now();
  const totalBudgetMs = Math.min(44000, Math.max(12000, params.timeoutMs ?? 24000));
  const remMs = () => Math.max(0, totalBudgetMs - (Date.now() - pdfBudgetStart));

  // Jalur 1: konversi DOCX -> Google Docs asli, lalu ekspor PDF (sekaligus menghasilkan link GDocs asli)
  const gdocRes = await convertKp4DocxBufferToGoogleDoc({
    docxBuffer: params.docxBuffer,
    filenameBase: params.filenameBase,
    timeoutMs: Math.min(16000, Math.max(6000, Math.floor(totalBudgetMs * 0.55))),
    fetchImpl: fetchFn,
  });
  if (gdocRes.gdocsId && remMs() >= 5000) {
    const exportedPdf = await exportGoogleDocBinary(gdocRes.gdocsId, "pdf", Math.min(10000, remMs()));
    if (exportedPdf) {
      return {
        pdfBuffer: exportedPdf,
        gdocsId: gdocRes.gdocsId,
        gdocsUrl: gdocRes.gdocsUrl,
        source: "gas_gdocs_export",
      };
    }
  }

  // Jalur 2: fallback langsung ke GAS `convertDocxToPdf` (DriveApp murni) dalam sisa budget
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  if (!gasUrl || remMs() < 6000) {
    return {
      pdfBuffer: null,
      gdocsId: gdocRes.gdocsId,
      gdocsUrl: gdocRes.gdocsUrl,
      source: "none",
      error: !gasUrl
        ? (gdocRes.error || "GOOGLE_SCRIPT_URL belum dikonfigurasi.")
        : (gdocRes.error || "Konversi PDF template asli melebihi batas waktu. Coba lagi sebentar."),
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(18000, Math.max(6000, remMs() - 4000)));
  try {
    const shortId = crypto.randomUUID();
    const cleanName = `${String(params.filenameBase || "KP4_Dokumen").replace(/\.docx$/i, "").trim()}.docx`;
    const res = await fetchFn(gasUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method: "convertDocxToPdf",
        params: [shortId, params.docxBuffer.toString("base64"), cleanName],
        remoteSession: {
          id: shortId,
          data: {
            nip: params.actor?.nip || "admin",
            nama_lengkap: params.actor?.nama || "Admin",
            nama: params.actor?.nama || "Admin",
            role: "admin",
          },
        },
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        pdfBuffer: null,
        gdocsId: gdocRes.gdocsId,
        gdocsUrl: gdocRes.gdocsUrl,
        source: "none",
        error: `Konversi PDF GAS gagal (HTTP ${res.status}).`,
      };
    }
    const rawText = await res.text();
    let json: { success?: boolean; message?: string; fileId?: string; pdfUrl?: string };
    try {
      json = JSON.parse(rawText);
    } catch {
      return {
        pdfBuffer: null,
        gdocsId: gdocRes.gdocsId,
        gdocsUrl: gdocRes.gdocsUrl,
        source: "none",
        error: "Respons konversi PDF GAS tidak valid.",
      };
    }
    const pdfFileId = extractCleanGoogleFileId(json?.fileId || json?.pdfUrl);
    if (!json?.success || !pdfFileId) {
      return {
        pdfBuffer: null,
        gdocsId: gdocRes.gdocsId,
        gdocsUrl: gdocRes.gdocsUrl,
        source: "none",
        error: json?.message || gdocRes.error || "Gagal mengonversi DOCX template asli ke PDF.",
      };
    }

    const dlCtrl = new AbortController();
    const dlTimer = setTimeout(() => dlCtrl.abort(), 12000);
    try {
      const dlRes = await fetchFn(
        `https://drive.google.com/uc?export=download&id=${encodeURIComponent(pdfFileId)}`,
        {
          redirect: "follow",
          signal: dlCtrl.signal,
          headers: { "User-Agent": BROWSER_USER_AGENT },
        }
      );
      clearTimeout(dlTimer);
      if (dlRes.ok) {
        const buf = Buffer.from(await dlRes.arrayBuffer());
        if (buf.length > 500 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
          return {
            pdfBuffer: buf,
            gdocsId: gdocRes.gdocsId,
            gdocsUrl: gdocRes.gdocsUrl,
            source: "gas_convert_pdf",
          };
        }
      }
    } catch {
      clearTimeout(dlTimer);
    }

    return {
      pdfBuffer: null,
      gdocsId: gdocRes.gdocsId,
      gdocsUrl: gdocRes.gdocsUrl,
      source: "none",
      error: "File PDF hasil konversi tidak dapat diunduh dari Google Drive.",
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      pdfBuffer: null,
      gdocsId: gdocRes.gdocsId,
      gdocsUrl: gdocRes.gdocsUrl,
      source: "none",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
