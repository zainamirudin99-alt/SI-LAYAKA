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
  const opts = { tendik: "", dosen: "", apply: false };
  for (const arg of argv) {
    if (arg === "--apply") opts.apply = true;
    else if (arg.startsWith("--tendik=")) opts.tendik = arg.slice("--tendik=".length);
    else if (arg.startsWith("--dosen=")) opts.dosen = arg.slice("--dosen=".length);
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

function normalizeOrgKey(raw) {
  return String(raw || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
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

function mapCol(hKey, mode) {
  if (["nip", "nip_atasan", "nip_atasan_langsung", "nppu", "nupk", "nip_nppu_nupk"].includes(hKey)) return "nip";
  if (["nama_lengkap", "nama", "nama_atasan", "nama_atasan_langsung", "atasan_langsung"].includes(hKey)) return "nama_lengkap";
  if (["pangkat", "pangkat_gol", "pangkat_atasan"].includes(hKey)) return "pangkat";
  if (["golongan", "gol", "gol_ruang", "golongan_atasan"].includes(hKey)) return "golongan";
  if (["jabatan", "jab", "jabatan_struktural", "jabatan_atasan", "peran_atasan", "jabatan_level"].includes(hKey)) return "jabatan";
  if (["unit_es_ii", "fakultas", "direktorat", "biro", "sekolah", "unit_eselon_ii"].includes(hKey)) return "unit_es_ii";
  if (["detail_tutam", "tutam", "tugas_tambahan", "detail_tugas_tambahan"].includes(hKey)) return "detail_tutam";
  if (mode === "tendik") {
    if (["unit_kode", "kode_unit", "id_unit"].includes(hKey)) return "unit_kode";
    if (["unit_kerja", "unit_es_iv", "unit_es_4", "sub_unit", "bagian", "subbagian", "prodi", "unit", "unit_es_iii"].includes(hKey)) return "unit_kerja";
  } else {
    if (["prodi_kode", "kode_prodi", "id_prodi"].includes(hKey)) return "prodi_kode";
    if (["prodi", "program_studi", "nama_prodi", "unit_es_iv", "jurusan", "departemen"].includes(hKey)) return "prodi";
  }
  return null;
}

function auditDataset(filePath, mode) {
  const { headers, rows } = readCsvFile(filePath);
  const report = {
    mode,
    headers,
    totalSheet: rows.length,
    validCount: 0,
    nipKosong: 0,
    duplikatNip: 0,
    jabatanTidakDikenali: 0,
    unitAtauProdiKosong: 0,
    records: [],
    anomalies: []
  };
  const seenNip = new Set();
  const seenUnique = new Set();

  rows.forEach((cols, idx) => {
    const rowNum = idx + 2;
    const obj = {};
    headers.forEach((h, i) => {
      const target = mapCol(h, mode);
      if (target && cols[i] !== undefined && cols[i] !== "") obj[target] = cols[i];
    });
    const nip = cleanNip(obj.nip);
    if (!nip) {
      report.nipKosong++;
      report.anomalies.push(`Baris ${rowNum}: NIP kosong`);
      return;
    }
    if (seenNip.has(nip)) report.duplikatNip++;
    seenNip.add(nip);

    const level = mode === "tendik"
      ? classifyTendik(obj.jabatan, obj.detail_tutam)
      : classifyDosen(obj.jabatan, obj.detail_tutam);
    if (!level) {
      report.jabatanTidakDikenali++;
      report.anomalies.push(`Baris ${rowNum} (${nip}): Jabatan tidak dikenali ("${obj.jabatan || obj.detail_tutam || ""}")`);
      return;
    }

    const orgRaw = mode === "tendik" ? obj.unit_kerja : obj.prodi;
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
        jabatan: obj.jabatan || level,
        jabatan_level: level,
        pangkat: obj.pangkat || null,
        golongan: obj.golongan || null,
        unit_kode: obj.unit_kode || null,
        unit_es_ii: obj.unit_es_ii || null,
        unit_kerja: orgRaw,
        unit_norm: orgNorm,
        detail_tutam: obj.detail_tutam || null,
        aktif: true
      });
    } else {
      report.records.push({
        nip,
        nama_lengkap: obj.nama_lengkap || nip,
        jabatan: obj.jabatan || "Ketua Prodi",
        jabatan_level: "KETUA_PRODI",
        pangkat: obj.pangkat || null,
        golongan: obj.golongan || null,
        prodi_kode: obj.prodi_kode || null,
        unit_es_ii: obj.unit_es_ii || null,
        prodi: orgRaw,
        prodi_norm: orgNorm,
        detail_tutam: obj.detail_tutam || null,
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
  if (!opts.tendik && !opts.dosen) {
    console.log("Pemakaian: node scripts/audit-migrate-atasan.mjs --tendik=<csv> --dosen=<csv> [--apply]");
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
  console.log(JSON.stringify({ mode: opts.apply ? "APPLY" : "DRY_RUN", summary }, null, 2));
}

main().catch((err) => {
  console.error("[audit-migrate-atasan] ERROR:", err.message);
  process.exit(1);
});
