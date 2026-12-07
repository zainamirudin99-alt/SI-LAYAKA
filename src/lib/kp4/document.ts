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

export interface Kp4EmployeeExtraProfile {
  tmp_lhr?: string | null;
  tgl_lhr?: string | null;
  agama?: string | null;
  status_menikah?: string | null;
  alamat?: string | null;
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
  atasan_unit?: string | null;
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

export function buildKp4DocumentModel(
  record: Kp4PengajuanDocRecord,
  signatures: {
    pengusulDataUrl?: string | null;
    atasanDataUrl?: string | null;
  },
  extraProfile?: Kp4EmployeeExtraProfile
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
  const agama = String(extraProfile?.agama ?? record.agama ?? "-").trim() || "-";
  const statusMenikah =
    String(extra.status_perkawinan || extraProfile?.status_menikah || record.status_menikah || "-")
      .trim() || "-";
  const alamat =
    String(extra.alamat || extraProfile?.alamat || record.alamat || "-").trim() || "-";
  const pangkatGol =
    [record.pangkat, record.golongan].filter((x) => String(x || "").trim()).join(" / ") || "-";
  const unitKerja =
    [record.unit_es_iv, record.unit_es_iii, record.unit_es_ii]
      .filter((x) => String(x || "").trim())
      .join(" — ") || "-";
  const rawPasangan =
    extra.pasangan && String(extra.pasangan.nama || "").trim() ? extra.pasangan : null;
  const pasangan: Kp4PasanganData | null = rawPasangan
    ? {
        ...rawPasangan,
        tgl_lhr: formatOptionalDateId(rawPasangan.tgl_lhr),
        tgl_menikah: formatOptionalDateId(rawPasangan.tgl_menikah),
        penghasilan: rawPasangan.penghasilan
          ? formatOptionalMixedIncome(rawPasangan.penghasilan)
          : "",
      }
    : null;
  const anak: Kp4AnakItem[] = Array.isArray(extra.anak)
    ? extra.anak
        .filter((a) => a && String(a.nama || "").trim())
        .map((a) => ({
          ...a,
          tgl_lhr: formatOptionalDateId(a.tgl_lhr),
        }))
    : [];
  const kotaTtd = String(extra.kota_ttd || "Semarang").trim() || "Semarang";
  const tanggalSurat = formatDateId(extra.tanggal_surat || record.created_at);
  const instansi = String(extra.instansi || "Universitas Diponegoro").trim();
  const gajiPokok = formatRupiahForDocument(extra.gaji_pokok, "-");
  const penghasilanSampingan = formatRupiahForDocument(extra.penghasilan_sampingan, "-");
  const gajiPensiun = formatRupiahForDocument(extra.gaji_pensiun, "-");
  const nik = String(extra.nik || "-").trim() || "-";
  const tmtPengangkatan = formatOptionalDateId(extraProfile?.tmt_pengangkatan) || "-";
  const tmtGol = formatOptionalDateId(extraProfile?.tmt_gol) || "-";
  const tmtUndip = formatOptionalDateId(extraProfile?.tmt_awal_bekerja_di_undip) || "-";
  const noHp = String(extraProfile?.no_hp || extraProfile?.nomor_telepon || "-").trim() || "-";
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
    jenisKelamin: String(record.jns_kel || "-"),
    agama,
    statusKepegawaian: String(record.status_kepegawaian || record.kategori_template),
    pangkatGolongan: pangkatGol,
    jabatan: String(record.jabatan || "-"),
    unitKerja,
    instansi,
    statusMenikah,
    alamat,
    gajiPokok,
    penghasilanSampingan,
    gajiPensiun,
    pasangan,
    anak,
    kotaTtd,
    tanggalSurat,
    atasanNama: String(record.atasan_nama || "-"),
    atasanNip: String(record.atasan_nip || "-"),
    atasanJabatan: String(record.atasan_jabatan || "Atasan Langsung"),
    atasanUnit: String(record.atasan_unit || record.unit_es_ii || "-"),
    ttdPengusulDataUrl: signatures.pengusulDataUrl || null,
    ttdAtasanDataUrl: signatures.atasanDataUrl || null,
    verificationHash: record.dokumen_sha256 || null,
  };

  const anakLoop = anak.map((c, idx) => ({
    no: String(idx + 1),
    nama: c.nama,
    tmp_lhr: c.tmp_lhr || "-",
    tgl_lhr: c.tgl_lhr || "-",
    ttl: [c.tmp_lhr, c.tgl_lhr].filter(Boolean).join(", ") || "-",
    status_anak: c.status_anak || "Anak Kandung",
    pendidikan_atau_pekerjaan: c.pendidikan_atau_pekerjaan || "-",
    ditanggung: c.ditanggung ? "Ya" : "Tidak",
  }));

  const indexedAnakAliases: Record<string, string> = {};
  for (let i = 0; i < 3; i += 1) {
    const slot = anakLoop[i];
    const n = i + 1;
    indexedAnakAliases[`anak_${n}_nama`] = slot?.nama || "";
    indexedAnakAliases[`anak_${n}_tmp_lhr`] = slot?.tmp_lhr || "";
    indexedAnakAliases[`anak_${n}_tgl_lhr`] = slot?.tgl_lhr || "";
    indexedAnakAliases[`anak_${n}_ttl`] = slot?.ttl || "";
    indexedAnakAliases[`anak_${n}_status`] = slot?.status_anak || "";
    indexedAnakAliases[`anak_${n}_pekerjaan`] = slot?.pendidikan_atau_pekerjaan || "";
    indexedAnakAliases[`anak_${n}_ditanggung`] = slot?.ditanggung || "";
  }

  const pasanganTtl = pasangan ? [pasangan.tmp_lhr, pasangan.tgl_lhr].filter(Boolean).join(", ") || "-" : "-";
  const penghasilanPasanganText = pasangan?.penghasilan || "-";

  const placeholders: Record<string, unknown> = {
    tahun: String(record.tahun),
    kategori_template: record.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN",
    nama_lengkap: record.nama_lengkap,
    nama: record.nama_lengkap,
    nama_pegawai: record.nama_lengkap,
    nip: record.nip,
    nppu: record.nip,
    nupk: record.nip,
    nip_nppu: record.nip,
    nip_pegawai: record.nip,
    nik,
    tmp_lhr: tmpLhr || "-",
    tempat_lahir: tmpLhr || "-",
    tgl_lhr: tglLhr || "-",
    tanggal_lahir: tglLhr || "-",
    tempat_tanggal_lahir: ttl,
    ttl,
    jns_kel: String(record.jns_kel || "-"),
    jenis_kelamin: String(record.jns_kel || "-"),
    agama,
    jenis_peg: String(record.jenis_peg || "-"),
    jenis_pegawai: String(record.jenis_peg || "-"),
    status_kepegawaian: String(record.status_kepegawaian || "-"),
    tmt_pengangkatan: tmtPengangkatan,
    tmt_cpns: tmtPengangkatan,
    tmt_gol: tmtGol,
    tmt_awal_bekerja_di_undip: tmtUndip,
    pendidikan: String(extraProfile?.pendidikan || "-").trim() || "-",
    jurusan: String(extraProfile?.jurusan || "-").trim() || "-",
    no_hp: noHp,
    nomor_telepon: noHp,
    pangkat: String(record.pangkat || "-"),
    golongan: String(record.golongan || "-"),
    gol: String(record.golongan || "-"),
    pangkat_golongan: pangkatGol,
    pangkat_gol: pangkatGol,
    jabatan: String(record.jabatan || "-"),
    jenis_jab: String(extraProfile?.jenis_jab || "-").trim() || "-",
    unit_es_ii: String(record.unit_es_ii || "-"),
    unit_es_iii: String(record.unit_es_iii || "-"),
    unit_es_iv: String(record.unit_es_iv || "-"),
    unit_kerja: unitKerja,
    unit: String(record.unit_es_ii || unitKerja || "-"),
    fakultas: String(record.unit_es_ii || "-"),
    instansi,
    status_menikah: statusMenikah,
    status_perkawinan: statusMenikah,
    alamat,
    alamat_lengkap: alamat,
    gaji_pokok: gajiPokok,
    gaji: gajiPokok,
    gaji_pokok_terakhir: gajiPokok,
    penghasilan_sampingan: penghasilanSampingan,
    penghasilan_tambahan: penghasilanSampingan,
    gaji_pensiun: gajiPensiun,
    penghasilan_pensiun: gajiPensiun,
    nama_pasangan: pasangan?.nama || "-",
    nama_suami_istri: pasangan?.nama || "-",
    tmp_lhr_pasangan: pasangan?.tmp_lhr || "-",
    tempat_lahir_pasangan: pasangan?.tmp_lhr || "-",
    tgl_lhr_pasangan: pasangan?.tgl_lhr || "-",
    tanggal_lahir_pasangan: pasangan?.tgl_lhr || "-",
    ttl_pasangan: pasanganTtl,
    pekerjaan_pasangan: pasangan?.pekerjaan || "-",
    penghasilan_pasangan: penghasilanPasanganText,
    tgl_menikah: pasangan?.tgl_menikah || "-",
    tanggal_menikah: pasangan?.tgl_menikah || "-",
    nip_pasangan: pasangan?.nip_pasangan || "-",
    instansi_pasangan: pasangan?.instansi_pasangan || "-",
    jumlah_anak: String(anak.length),
    anak: anakLoop,
    ...indexedAnakAliases,
    kota_ttd: kotaTtd,
    tanggal_surat: tanggalSurat,
    tgl_surat: tanggalSurat,
    atasan_nama: String(record.atasan_nama || "-"),
    nama_atasan: String(record.atasan_nama || "-"),
    atasan_nip: String(record.atasan_nip || "-"),
    nip_atasan: String(record.atasan_nip || "-"),
    atasan_jabatan: String(record.atasan_jabatan || "Atasan Langsung"),
    jabatan_atasan: String(record.atasan_jabatan || "Atasan Langsung"),
    atasan_unit: String(record.atasan_unit || record.unit_es_ii || "-"),
    unit_atasan: String(record.atasan_unit || record.unit_es_ii || "-"),
    ttd_pengusul: "",
    ttd_pegawai: "",
    ttd_atasan: "",
    ttd_atasan_langsung: "",
  };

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
 * agar Docxtemplater dan injeksi gambar TTD selalu akurat.
 */
function cleanKp4WordXmlBraces(zip: PizZip): void {
  const xmlFiles = Object.keys(zip.files).filter((name) =>
    /^word\/(document|header\d*|footer\d*)\.xml$/i.test(name)
  );
  for (const name of xmlFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const rawXml = file.asText();
    if (!rawXml.includes("{") || !rawXml.includes("}")) continue;

    const cleaned = rawXml.replace(/(<w:p\b[^>]*>)([\s\S]*?)(<\/w:p>)/gi, (pMatch, pOpen, pBody, pClose) => {
      if (!pBody.includes("{") || !pBody.includes("}")) return pMatch;
      let body = pBody.replace(/<w:proofErr[^>]*\/>|<w:noProof[^>]*\/>|<w:lang[^>]*\/>/gi, "");
      let prev = "";
      let guard = 0;
      do {
        prev = body;
        guard += 1;
        body = body.replace(
          /<w:r\b([^>]*)>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?(<w:t\b[^>]*>\{+[^{}]*?)<\/w:t>\s*<\/w:r><w:r\b[^>]*>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?\s*<w:t\b[^>]*>([^{}]*?\}+)/gi,
          (_m: string, rAttrs: string, rPr1: string | undefined, t1: string, rPr2: string | undefined, t2: string) => {
            let rPr = rPr1 || "";
            if (rPr2 && (rPr2.includes("<w:b/>") || rPr2.includes("<w:b ") || rPr2.includes("<w:bCs/>"))) {
              if (!rPr.includes("<w:b/>") && !rPr.includes("<w:b ") && !rPr.includes("<w:bCs/>")) {
                rPr = "<w:b/>" + rPr;
              }
            }
            const rPrStr = rPr ? `<w:rPr>${rPr}</w:rPr>` : "";
            return `<w:r${rAttrs}>${rPrStr}${t1}${t2}`;
          }
        );
      } while (body !== prev && guard < 12);

      body = body.replace(/\{\{([^{}]+)\}\}/g, (_m: string, inner: string) => {
        const cleanInner = inner.replace(/<[^>]+>/g, "").trim();
        return `{{${cleanInner}}}`;
      });
      return `${pOpen}${body}${pClose}`;
    });

    zip.file(name, cleaned);
  }
}

function injectKp4SignaturesIntoZip(
  zip: PizZip,
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null }
): void {
  const embedOne = (
    dataUrl: string | null | undefined,
    relId: string,
    fileName: string,
    docPrId: number,
    tokens: string[]
  ) => {
    const validated = validateSignatureDataUrl(dataUrl);
    if (!validated.valid || !validated.buffer) return;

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
      const drawingXml = createDocxInlinePngXml(relId, docPrId, 145, 58, fileName);
      for (const token of tokens) {
        if (xml.includes(token)) {
          xml = xml.split(token).join(`</w:t>${drawingXml}<w:t>`);
        }
      }
      zip.file("word/document.xml", xml);
    }
  };

  embedOne(signatures.pengusulDataUrl, "rIdKp4TtdPengusul", "kp4_ttd_pengusul.png", 901, [
    "{{ttd_pengusul}}",
    "{ttd_pengusul}",
    "{{ttd_pegawai}}",
    "{ttd_pegawai}",
  ]);
  embedOne(signatures.atasanDataUrl, "rIdKp4TtdAtasan", "kp4_ttd_atasan.png", 902, [
    "{{ttd_atasan}}",
    "{ttd_atasan}",
    "{{ttd_atasan_langsung}}",
    "{ttd_atasan_langsung}",
  ]);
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
    ["9. Unit Kerja / Instansi", `${pdfInput.unitKerja} — ${pdfInput.instansi}`],
    ["10. Status Perkawinan", pdfInput.statusMenikah],
    ["11. Gaji Pokok Terakhir", pdfInput.gajiPokok],
    ["12. Penghasilan Sampingan", pdfInput.penghasilanSampingan],
    ["13. Gaji Pensiun", pdfInput.gajiPensiun],
    ["14. Alamat Lengkap", pdfInput.alamat],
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
    ? `<w:p><w:r>${createDocxInlinePngXml("rIdKp4Atasan", 910, 140, 56, "Tanda Tangan Atasan")}</w:r></w:p>`
    : p("[Menunggu Tanda Tangan Atasan]", { sizeHalfPt: 17, spaceAfter: 240 });
  const pengusulSigRun = pengusulSigValid.valid
    ? `<w:p><w:r>${createDocxInlinePngXml("rIdKp4Pengusul", 911, 140, 56, "Tanda Tangan Pengusul")}</w:r></w:p>`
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
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="20"/>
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
  format: "pdf" | "docx"
): Promise<Buffer | null> {
  const cleanId = extractCleanGoogleFileId(rawFileId);
  if (!cleanId) return null;

  const url = `https://docs.google.com/document/d/${encodeURIComponent(cleanId)}/export?format=${format}`;
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 15000);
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
}): Promise<{ buffer: Buffer; filename: string; usedCustomTemplate: boolean }> {
  const { pdfInput, placeholders, filenameBase } = buildKp4DocumentModel(
    params.record,
    params.signatures,
    params.extraProfile
  );
  const filename = `${filenameBase}.docx`;

  const customBuf = await fetchCustomTemplateBuffer(params.db || null, params.template);
  if (customBuf) {
    try {
      const zip = new PizZip(customBuf);
      cleanKp4WordXmlBraces(zip);
      injectKp4SignaturesIntoZip(zip, params.signatures);
      const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        delimiters: { start: "{{", end: "}}" },
        nullGetter: () => "",
      });
      doc.render(placeholders);
      const rendered = doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
      return { buffer: rendered, filename, usedCustomTemplate: true };
    } catch (err) {
      console.warn("[kp4/document] Custom template render fallback to built-in:", err);
    }
  }

  const builtin = buildBuiltinKp4DocxBuffer(pdfInput, params.signatures);
  return { buffer: builtin, filename, usedCustomTemplate: false };
}

export function generateKp4PdfDocument(params: {
  record: Kp4PengajuanDocRecord;
  signatures: { pengusulDataUrl?: string | null; atasanDataUrl?: string | null };
  extraProfile?: Kp4EmployeeExtraProfile;
}): { buffer: Buffer; filename: string } {
  const { pdfInput, filenameBase } = buildKp4DocumentModel(
    params.record,
    params.signatures,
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
}): Promise<{
  docxPath: string | null;
  pdfPath: string | null;
  sha256: string;
  filenameBase: string;
  usedCustomTemplate: boolean;
  gdocsUrl: string | null;
  gdocsId: string | null;
}> {
  const { placeholders, filenameBase } = buildKp4DocumentModel(
    params.record,
    params.signatures,
    params.extraProfile
  );

  // 1. Jika template aktif berupa Google Docs (dari Menu Template), generate salinan Google Docs asli via GAS
  //    lalu ekspor PDF & DOCX langsung dari Google Docs hasil generate agar layout 100% sesuai template.
  let gdocsUrl: string | null = null;
  let gdocsId: string | null = null;
  const shouldUseGdocs =
    params.template?.tipe === "gdocs" &&
    Boolean(params.template.file_id) &&
    params.createGdocsCopy !== false;

  if (shouldUseGdocs) {
    const gdocsRes = await tryCreateGoogleDocsCopy({
      template: params.template,
      placeholders: {
        ...placeholders,
        ttd_pengusul: params.signatures.pengusulDataUrl || "",
        ttd_pegawai: params.signatures.pengusulDataUrl || "",
        ttd_atasan: params.signatures.atasanDataUrl || "",
        ttd_atasan_langsung: params.signatures.atasanDataUrl || "",
      },
      filenameBase,
      actor: params.actor || {
        nip: params.record.nip,
        nama: params.record.nama_lengkap,
      },
    });
    gdocsUrl = gdocsRes.gdocsUrl;
    gdocsId = gdocsRes.gdocsId;
  }

  let docxBuffer: Buffer | null = null;
  let pdfBuffer: Buffer | null = null;
  let usedCustomTemplate = false;

  if (gdocsId) {
    const [gdocsDocx, gdocsPdf] = await Promise.all([
      exportGoogleDocBinary(gdocsId, "docx"),
      exportGoogleDocBinary(gdocsId, "pdf"),
    ]);
    if (gdocsDocx) {
      docxBuffer = gdocsDocx;
      usedCustomTemplate = true;
    }
    if (gdocsPdf) {
      pdfBuffer = gdocsPdf;
      usedCustomTemplate = true;
    }
  }

  if (!docxBuffer) {
    const docxResult = await generateKp4DocxBuffer({
      record: params.record,
      signatures: params.signatures,
      template: params.template,
      db: params.db,
      extraProfile: params.extraProfile,
    });
    docxBuffer = docxResult.buffer;
    usedCustomTemplate = usedCustomTemplate || docxResult.usedCustomTemplate;
  }

  if (!pdfBuffer) {
    const pdfResult = generateKp4PdfDocument({
      record: params.record,
      signatures: params.signatures,
      extraProfile: params.extraProfile,
    });
    pdfBuffer = pdfResult.buffer;
  }

  const sha256 = computeDocumentHash(docxBuffer);
  const docxStoragePath = `pengajuan/${params.record.tahun}/${params.record.nip}/${params.record.id}/${filenameBase}.docx`;
  const pdfStoragePath = `pengajuan/${params.record.tahun}/${params.record.nip}/${params.record.id}/${filenameBase}.pdf`;

  let docxPath: string | null = null;
  let pdfPath: string | null = null;
  try {
    const [upDocx, upPdf] = await Promise.all([
      params.db.storage.from("kp4-dokumen").upload(docxStoragePath, docxBuffer, {
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        upsert: true,
      }),
      params.db.storage.from("kp4-dokumen").upload(pdfStoragePath, pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      }),
    ]);
    if (!upDocx.error) docxPath = docxStoragePath;
    if (!upPdf.error) pdfPath = pdfStoragePath;
  } catch (storageErr) {
    console.warn("[kp4/document] storage upload warning:", storageErr);
  }

  return {
    docxPath,
    pdfPath,
    sha256,
    filenameBase,
    usedCustomTemplate,
    gdocsUrl,
    gdocsId,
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
  const { pdfInput } = buildKp4DocumentModel(
    params.record,
    params.signatures,
    params.extraProfile
  );
  const validPengusul = validateSignatureDataUrl(signaturesSafe(params.signatures.pengusulDataUrl));
  const validAtasan = validateSignatureDataUrl(signaturesSafe(params.signatures.atasanDataUrl));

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
      <tr><td>11. Gaji Pokok Terakhir</td><td>:</td><td><strong>${escapeHtml(pdfInput.gajiPokok)}</strong></td></tr>
      <tr><td>12. Penghasilan Sampingan</td><td>:</td><td>${escapeHtml(pdfInput.penghasilanSampingan)}</td></tr>
      <tr><td>13. Gaji Pensiun</td><td>:</td><td>${escapeHtml(pdfInput.gajiPensiun)}</td></tr>
      <tr><td>14. Alamat Lengkap</td><td>:</td><td>${escapeHtml(pdfInput.alamat)}</td></tr>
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
 * Integrasi GAS bridge (`generateDocument`) untuk menghasilkan salinan Google Docs asli
 * dari template yang diunggah admin di Menu Template SI-LAYAKA (layanan KP4: PNS / PTU),
 * lengkap dengan penggantian seluruh placeholder dan penyematan gambar tanda tangan PNG.
 */
export async function tryCreateGoogleDocsCopy(params: {
  template: Kp4TemplateRecord | null | undefined;
  placeholders: Record<string, unknown>;
  filenameBase: string;
  actor: { nip: string; nama: string };
}): Promise<{ gdocsUrl: string | null; gdocsId: string | null; previewUrl: string | null }> {
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  const cleanTemplateId = extractCleanGoogleFileId(params.template?.file_id);
  if (!gasUrl || !params.template || params.template.tipe !== "gdocs" || !cleanTemplateId) {
    return { gdocsUrl: null, gdocsId: null, previewUrl: null };
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 28000);
  try {
    const shortId = crypto.randomUUID();
    const empNama = String(params.placeholders.nama_lengkap || params.actor.nama || "pegawai").trim();
    const empNip = String(params.placeholders.nip || params.actor.nip || "").trim();
    const subLayanan =
      params.template.kategori === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN";

    const dataCtx: Record<string, unknown> = {
      ...params.placeholders,
      fileName: params.filenameBase,
    };

    const employeeObj: Record<string, unknown> = {
      ...dataCtx,
      nama_lengkap: empNama,
      nama: empNama,
      nip: empNip,
    };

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
                employee: employeeObj,
                formData: dataCtx,
                dataCtx,
              },
            ],
            formData: dataCtx,
            dataCtx,
            targetNip: empNip,
            employee: employeeObj,
            layanan: "KP4",
            subLayanan,
            tipeTemplate: "gdocs",
            outputType: "gdocs",
            fileName: params.filenameBase,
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
    if (!res.ok) {
      console.warn(`[kp4/document] GAS generateDocument HTTP ${res.status}`);
      return { gdocsUrl: null, gdocsId: null, previewUrl: null };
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
      return { gdocsUrl: null, gdocsId: null, previewUrl: null };
    }
    if (!json?.success) {
      console.warn("[kp4/document] GAS generateDocument failed:", json?.message || "unknown error");
      return { gdocsUrl: null, gdocsId: null, previewUrl: null };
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
    return { gdocsUrl, gdocsId: fileId, previewUrl };
  } catch (err) {
    clearTimeout(timeout);
    console.warn("[kp4/document] GAS generateDocument error:", err instanceof Error ? err.message : err);
    return { gdocsUrl: null, gdocsId: null, previewUrl: null };
  }
}
