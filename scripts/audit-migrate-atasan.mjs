#!/usr/bin/env node
/**
 * Audit & Migrasi CSV UTF-8 -> Supabase untuk:
 *   1. Atasan_Langsung_Tendik -> tabel `atasan_langsung_tendik`
 *   2. Atasan_Langsung_Dosen  -> tabel `atasan_langsung_dosen`
 *
 * Pemakaian:
 *   node scripts/audit-migrate-atasan.mjs --tendik=./Atasan_Langsung_Tendik.csv --dosen=./Atasan_Langsung_Dosen.csv
 *   node scripts/audit-migrate-atasan.mjs --tendik=./Atasan_Langsung_Tendik.csv --dosen=./Atasan_Langsung_Dosen.csv --apply
 *
 * Default: DRY-RUN (hanya audit Tahap 1 tanpa menulis ke database).
 * Tidak pernah menghapus tabel lama `atasan_langsung`.
 */

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const opts = { tendik: "", dosen: "", all: "", apply: false };
  for (const arg of argv) {
    if (arg === "--apply") opts.apply = true;
    else if (arg.startsWith("--tendik=")) opts.tendik = arg.slice("--tendik=".length);
    else if (arg.startsWith("--dosen=")) opts.dosen = arg.slice("--dosen=".length);
    else if (arg.startsWith("--all=")) opts.all = arg.slice("--all=".length);
  }
  return opts;
}

function parseCsvLine(line, delimiter = ",") {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function readCsvFile(filePath) {
  const raw = fs.readFileSync(path.resolve(filePath), "utf8").replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { headers: [], rows: [] };
  const delimiter = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const headers = parseCsvLine(lines[0], delimiter).map((h) =>
    h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
  );
  const rows = lines.slice(1).map((line) => parseCsvLine(line, delimiter));
  return { headers, rows };
}

const INVALID_PLACEHOLDERS = new Set(["-", "--", "---", "n/a", "n a", "na", "null", "undefined", "tidak ada", "belum diisi", "kosong"]);

function normalizeOrgKey(raw) {
  const pre = String(raw || "")
    .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, "")
    .trim()
    .toLowerCase();
  if (!pre || INVALID_PLACEHOLDERS.has(pre)) return "";
  const cleaned = pre
    .replace(/[–—]/g, "-")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (!cleaned || INVALID_PLACEHOLDERS.has(cleaned)) ? "" : cleaned;
}

function cleanNip(raw) {
  let s = String(raw || "").trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, "");
  return s.replace(/\s+/g, "");
}

function classifyTendik(jabatan, tutam) {
  const combined = `${jabatan || ""} ${tutam || ""}`.toLowerCase();
  if (/\bsupervisor\b/.test(combined)) return "SUPERVISOR";
  if (/\bmanajer\b|\bmanager\b/.test(combined)) return "MANAJER";
  return null;
}

function classifyDosen(jabatan, tutam) {
  const combined = `${jabatan || ""} ${tutam || ""}`.toLowerCase();
  if (/\bsupervisor\b|\bmanajer\b|\bmanager\b/.test(combined)) return null;
  if (/\bketua\s+program\s+studi\b|\bketua\s+prodi\b|\bkaprodi\b|\bkps\b/.test(combined)) return "KETUA_PRODI";
  return null;
}

function extractUnitFromDetailTutam(detailTutam) {
  const raw = String(detailTutam || "").trim();
  if (!raw) return "";
  const stripped = raw
    .replace(/^(?:(?:plt|pjs|plh)\.?\s+)?(?:supervisor|manajer|manager|ketua\s+program\s+studi|ketua\s+prodi|kaprodi|kepala|koordinator)\s+/i, "")
    .replace(/^(?:pada|di|urusan)\s+/i, "")
    .trim();
  return stripped || raw;
}

function mapCol(hKey, mode, hasExplicitEs2 = false) {
  if (["nip", "nip_atasan", "nip_atasan_langsung", "nppu", "nupk", "nip_nppu_nupk", "nip_pejabat", "nip_penilai"].includes(hKey)) return "nip";
  if (["nama_lengkap", "nama", "nama_atasan", "nama_atasan_langsung", "atasan_langsung", "nama_pejabat", "pejabat"].includes(hKey)) return "nama_lengkap";
  if (["jenis_peg", "jenis_pegawai", "kategori_pegawai"].includes(hKey) || hKey.includes("jenis_peg")) return "jenis_peg";
  if (["pangkat", "pangkat_gol", "pangkat_atasan"].includes(hKey)) return "pangkat";
  if (["golongan", "gol", "gol_ruang", "golongan_atasan"].includes(hKey)) return "golongan";
  if (["jabatan", "jab", "jabatan_struktural", "jabatan_atasan", "peran_atasan", "jabatan_level"].includes(hKey)) return "jabatan";
  if (["detail_tutam", "detail_tugas_tambahan", "detail_tutam_atasan", "tutam_atasan_langsung"].includes(hKey) || hKey.includes("detail_tutam") || hKey.includes("detail_tugas")) return "detail_tutam";
  if (["tutam", "tugas_tambahan", "jabatan_tambahan", "tutam_atasan", "jenis_tutam", "nama_tutam"].includes(hKey) || hKey.includes("tutam")) return "tutam";
  if (mode === "tendik") {
    if (["unit_kode", "kode_unit", "id_unit"].includes(hKey)) return "unit_kode";
    if (["unit_es_ii", "fakultas", "direktorat", "biro", "sekolah", "lembaga", "upt", "unit_eselon_ii"].includes(hKey)) return "unit_es_ii";
    if (["unit_es_iii", "unit_esiii", "unit_es_3", "bagian", "departemen", "bidang", "subdirektorat"].includes(hKey)) return "departemen";
    if (["unit_kerja", "unit_es_iv", "unit_esiv", "unit_es_4", "sub_unit", "subbagian", "sub_bagian", "prodi", "unit", "layanan"].includes(hKey)) return "unit_kerja";
  } else if (mode === "dosen") {
    if (["prodi_kode", "kode_prodi", "id_prodi"].includes(hKey)) return "prodi_kode";
    if (["unit_es_ii", "fakultas", "direktorat", "biro", "sekolah", "unit_eselon_ii"].includes(hKey)) return "unit_es_ii";
    if (["prodi", "program_studi", "nama_prodi", "unit_es_iv", "jurusan"].includes(hKey)) return "prodi";
  } else {
    if (["unit_es_iv", "unit_esiv", "unit_es_4", "unit_eselon_iv", "prodi", "program_studi", "nama_prodi", "jurusan", "subbagian", "sub_bagian", "sub_unit", "layanan", "seksi", "laboratorium", "lab"].includes(hKey) || hKey.includes("es_iv") || hKey.includes("esiv") || hKey.includes("es_4") || hKey.includes("subbag") || hKey.includes("sub_bag") || hKey.includes("prodi")) return "prodi";
    if (["unit_es_iii", "unit_esiii", "unit_es_3", "unit_eselon_iii", "bagian", "departemen", "bidang", "subdirektorat"].includes(hKey) || hKey.includes("es_iii") || hKey.includes("esiii") || hKey.includes("es_3") || hKey.includes("bagian") || hKey.includes("departemen") || hKey.includes("bidang") || hKey.includes("subdirektorat")) return "unit_es_iii";
    if (["unit_es_ii", "fakultas", "direktorat", "biro", "sekolah", "lembaga", "upt", "unit_eselon_ii", "unit_es_2"].includes(hKey) || hKey.includes("es_ii") || hKey.includes("esii") || hKey.includes("es_2") || hKey.includes("fakultas") || hKey.includes("direktorat")) return "unit_es_ii";
    if (["unit", "unit_kerja"].includes(hKey)) return hasExplicitEs2 ? "prodi" : "unit_es_ii";
  }
  return null;
}

function auditDataset(filePath, mode) {
  const { headers, rows } = readCsvFile(filePath);
  const hasExplicitEs2 = headers.some((h) => ["unit_es_ii", "fakultas", "direktorat", "biro", "sekolah", "lembaga", "upt", "unit_eselon_ii", "unit_es_2"].includes(h));
  const report = {
    mode,
    headers,
    totalSheet: rows.length,
    validCount: 0,
    nipKosong: 0,
    duplikatNip: 0,
    jabatanTidakDikenali: 0,
    unitAtauProdiKosong: 0,
    tanpaProdi: 0,
    records: [],
    anomalies: []
  };
  const seenNip = new Set();
  const seenUnique = new Set();

  rows.forEach((cols, idx) => {
    const rowNum = idx + 2;
    const obj = {};
    headers.forEach((h, i) => {
      const target = mapCol(h, mode, hasExplicitEs2);
      if (target && cols[i] !== undefined && cols[i] !== "" && !obj[target]) obj[target] = cols[i];
    });
    const nip = cleanNip(obj.nip);
    if (!nip) {
      report.nipKosong++;
      report.anomalies.push(`Baris ${rowNum}: NIP kosong`);
      return;
    }
    if (seenNip.has(nip)) report.duplikatNip++;
    seenNip.add(nip);

    if (mode === "all") {
      const effectiveJabatan = obj.tutam || obj.jabatan || null;
      const effectiveDetailTutam = obj.detail_tutam || obj.tutam || null;
      const prodiNorm = normalizeOrgKey(obj.prodi);
      const unitEs3Norm = normalizeOrgKey(obj.unit_es_iii);
      const unitEs2Norm = normalizeOrgKey(obj.unit_es_ii);
      const tutamKey = normalizeOrgKey(`${obj.tutam || obj.jabatan || ""} ${obj.detail_tutam || ""}`);
      if (!prodiNorm) report.tanpaProdi++;
      const uKey = `${nip}|${unitEs2Norm}|${unitEs3Norm}|${prodiNorm}|${tutamKey}`;
      if (seenUnique.has(uKey)) return;
      seenUnique.add(uKey);
      report.validCount++;
      report.records.push({
        nip,
        nama_lengkap: obj.nama_lengkap || nip,
        jenis_peg: obj.jenis_peg || null,
        pangkat: obj.pangkat || null,
        golongan: obj.golongan || null,
        jabatan: effectiveJabatan,
        unit_es_ii: obj.unit_es_ii || null,
        unit_es_ii_norm: unitEs2Norm,
        unit_es_iii: unitEs3Norm ? obj.unit_es_iii : null,
        unit_es_iii_norm: unitEs3Norm,
        prodi: prodiNorm ? obj.prodi : null,
        prodi_norm: prodiNorm,
        detail_tutam: effectiveDetailTutam,
        tutam_key: tutamKey,
        aktif: true
      });
      return;
    }

    const effectiveJabatan = obj.tutam || obj.jabatan || "";
    const effectiveDetailTutam = obj.detail_tutam || obj.tutam || null;
    const level = mode === "tendik"
      ? classifyTendik(effectiveJabatan, effectiveDetailTutam)
      : classifyDosen(effectiveJabatan, effectiveDetailTutam);
    if (!level) {
      report.jabatanTidakDikenali++;
      report.anomalies.push(`Baris ${rowNum} (${nip}): Jabatan tidak dikenali ("${effectiveJabatan || effectiveDetailTutam || ""}")`);
      return;
    }

    const orgRaw = mode === "tendik"
      ? (obj.unit_kerja || obj.departemen || extractUnitFromDetailTutam(obj.detail_tutam))
      : (obj.prodi || extractUnitFromDetailTutam(obj.detail_tutam));
    const orgNorm = normalizeOrgKey(orgRaw);
    if (!orgNorm) {
      report.unitAtauProdiKosong++;
      report.anomalies.push(`Baris ${rowNum} (${nip}): ${mode === "tendik" ? "unit_kerja" : "prodi"} kosong`);
      return;
    }

    const uKey = mode === "tendik" ? `${nip}|${orgNorm}|${level}` : `${nip}|${orgNorm}`;
    if (seenUnique.has(uKey)) return;
    seenUnique.add(uKey);

    report.validCount++;
    if (mode === "tendik") {
      report.records.push({
        nip,
        nama_lengkap: obj.nama_lengkap || nip,
        jabatan: effectiveJabatan || level,
        jabatan_level: level,
        pangkat: obj.pangkat || null,
        golongan: obj.golongan || null,
        unit_kode: obj.unit_kode || null,
        unit_es_ii: obj.unit_es_ii || null,
        unit_kerja: orgRaw,
        unit_norm: orgNorm,
        detail_tutam: effectiveDetailTutam,
        aktif: true
      });
    } else {
      report.records.push({
        nip,
        nama_lengkap: obj.nama_lengkap || nip,
        jabatan: effectiveJabatan || "Ketua Prodi",
        jabatan_level: "KETUA_PRODI",
        pangkat: obj.pangkat || null,
        golongan: obj.golongan || null,
        prodi_kode: obj.prodi_kode || null,
        unit_es_ii: obj.unit_es_ii || null,
        prodi: orgRaw,
        prodi_norm: orgNorm,
        detail_tutam: effectiveDetailTutam,
        aktif: true
      });
    }
  });

  return report;
}

async function upsertSupabase(table, conflictCols, records) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib tersedia di environment saat --apply.");
  }
  let ok = 0;
  for (let i = 0; i < records.length; i += 50) {
    const chunk = records.slice(i, i + 50);
    const res = await fetch(`${url}/rest/v1/${table}?on_conflict=${conflictCols}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: "resolution=merge-duplicates"
      },
      body: JSON.stringify(chunk)
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Gagal upsert ${table} batch ${i}: HTTP ${res.status} ${txt}`);
    }
    ok += chunk.length;
  }
  return ok;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.tendik && !opts.dosen && !opts.all) {
    console.log("Pemakaian: node scripts/audit-migrate-atasan.mjs --tendik=<csv> --dosen=<csv> --all=<csv> [--apply]");
    process.exit(0);
  }
  const summary = {};
  if (opts.tendik) {
    const r = auditDataset(opts.tendik, "tendik");
    summary.tendik = { ...r, records: undefined, anomaliesSample: r.anomalies.slice(0, 15) };
    if (opts.apply && r.records.length > 0) {
      summary.tendik.migratedSupabase = await upsertSupabase("atasan_langsung_tendik", "nip,unit_norm,jabatan_level", r.records);
    }
  }
  if (opts.dosen) {
    const r = auditDataset(opts.dosen, "dosen");
    summary.dosen = { ...r, records: undefined, anomaliesSample: r.anomalies.slice(0, 15) };
    if (opts.apply && r.records.length > 0) {
      summary.dosen.migratedSupabase = await upsertSupabase("atasan_langsung_dosen", "nip,prodi_norm", r.records);
    }
  }
  if (opts.all) {
    const r = auditDataset(opts.all, "all");
    summary.allPejabatTutam = { ...r, records: undefined, anomaliesSample: r.anomalies.slice(0, 15) };
    if (opts.apply && r.records.length > 0) {
      summary.allPejabatTutam.migratedSupabase = await upsertSupabase("atasan_langsung", "nip,unit_es_ii_norm,unit_es_iii_norm,prodi_norm,tutam_key", r.records);
    }
  }
  console.log(JSON.stringify({ mode: opts.apply ? "APPLY" : "DRY_RUN", summary }, null, 2));
}

main().catch((err) => {
  console.error("[audit-migrate-atasan] ERROR:", err.message);
  process.exit(1);
});
