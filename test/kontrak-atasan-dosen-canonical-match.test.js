"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createMockAtasanDb({ dosenRows = [], legacyRows = [] } = {}) {
  const tableMap = {
    atasan_langsung_dosen: dosenRows,
    atasan_langsung: legacyRows
  };
  return {
    from(tableName) {
      if (tableName === "system_settings") {
        const b = {
          select() { return b; },
          eq() { return b; },
          async maybeSingle() { return { data: null, error: null }; }
        };
        return b;
      }
      const filters = [];
      let maxRows = null;
      const exec = () => {
        let rows = (tableMap[tableName] || []).slice();
        for (const [col, val] of filters) {
          rows = rows.filter(r => r[col] === val);
        }
        if (typeof maxRows === "number") rows = rows.slice(0, maxRows);
        return { data: rows, error: null };
      };
      const chain = {
        select() { return chain; },
        eq(col, val) { filters.push([col, val]); return chain; },
        limit(n) { maxRows = n; return chain; },
        async maybeSingle() {
          const r = exec();
          return { data: r.data[0] || null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve(exec()).then(resolve, reject);
        }
      };
      return chain;
    }
  };
}

describe("Auto-Detect Ketua Prodi Dosen — Pencocokan Kanonik Prodi & Bebas Konflik Autocomplete", () => {
  const {
    parseCanonicalProdiInfo,
    matchProdiCanonicalTier,
    classifyDosenAtasanRole,
    resolveAtasanDosen,
    clearAtasanSplitCaches
  } = rpcHandler._internals;

  it("parseCanonicalProdiInfo & matchProdiCanonicalTier mencocokkan variasi penulisan Prodi yang setara tanpa bocor lintas jenjang atau prodi lain", () => {
    const infoS1Hukum = parseCanonicalProdiInfo("S1 - Hukum", "Fakultas Hukum");
    assert.equal(infoS1Hukum.degree, "s1");
    assert.equal(infoS1Hukum.canonical, "s1 hukum");

    // Tier 1: derajat sama + inti nama sama persis
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Program Studi S1 Hukum", "Fakultas Hukum"), 1);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Prodi S1 - Hukum", "Fakultas Hukum"), 1);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Program Studi Hukum Program Sarjana", "Fakultas Hukum"), 1);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Hukum (S1)", "Fakultas Hukum"), 1);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Sarjana Hukum Fakultas Hukum", "Fakultas Hukum"), 1);
    assert.equal(matchProdiCanonicalTier("D4 - Akuntansi Perpajakan", "Sarjana Terapan Akuntansi Perpajakan"), 1);

    // Tier 2: derajat sama + alias nomenklatur "Ilmu ..."
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "S1 Ilmu Hukum", "Fakultas Hukum"), 2);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Program Studi Ilmu Hukum Program Sarjana", "Fakultas Hukum"), 2);
    assert.equal(matchProdiCanonicalTier("S1 - Gizi", "Program Studi Ilmu Gizi S1"), 2);

    // Tier 3: salah satu sisi tanpa jenjang cocok hanya untuk S1
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Program Studi Hukum", "Fakultas Hukum"), 3);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Ilmu Hukum", "Fakultas Hukum"), 3);

    // Proteksi ketat: lintas jenjang (S1 vs S2/S3) dan prodi berbeda HARUS 0
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "S2 - Hukum", "Fakultas Hukum"), 0);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "S2 - Ilmu Hukum", "Fakultas Hukum"), 0);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "Program Studi Magister Ilmu Hukum", "Fakultas Hukum"), 0);
    assert.equal(matchProdiCanonicalTier("S1 - Hukum", "S3 - Hukum", "Fakultas Hukum"), 0);
    assert.equal(matchProdiCanonicalTier("S2 - Teknik Sipil", "Teknik Sipil", "Fakultas Teknik"), 0);
    assert.equal(matchProdiCanonicalTier("S1 - Ekonomi", "S1 - Ekonomi Islam"), 0);
    assert.equal(matchProdiCanonicalTier("S1 Teknik Sipil", "S1 Teknik Elektro"), 0);
    assert.equal(matchProdiCanonicalTier("Prodi A", "Prodi B"), 0);
  });

  it("classifyDosenAtasanRole mengenali variasi Ketua/Koordinator/Ka. Prodi & jabatan akademik KETUA_PRODI, tetapi menolak Supervisor/Manajer/Sekretaris/Wakil", () => {
    assert.equal(classifyDosenAtasanRole("Ketua Program Studi S1 Ilmu Hukum"), "KETUA_PRODI");
    assert.equal(classifyDosenAtasanRole("Ka. Prodi S1 Hukum"), "KETUA_PRODI");
    assert.equal(classifyDosenAtasanRole("Koordinator Program Studi S1 Hukum"), "KETUA_PRODI");
    assert.equal(classifyDosenAtasanRole("Plt. Koprodi S1 Hukum"), "KETUA_PRODI");
    assert.equal(classifyDosenAtasanRole("Lektor Kepala", "S1 - Hukum", "KETUA_PRODI"), "KETUA_PRODI");

    // Tetap ditolak ketat
    assert.equal(classifyDosenAtasanRole("Supervisor", "S1 - Hukum", "KETUA_PRODI"), null);
    assert.equal(classifyDosenAtasanRole("Manajer Tata Usaha", "", "KETUA_PRODI"), null);
    assert.equal(classifyDosenAtasanRole("Sekretaris Program Studi S1 Hukum", "", "KETUA_PRODI"), null);
    assert.equal(classifyDosenAtasanRole("Wakil Ketua Program Studi S1 Hukum", "", "KETUA_PRODI"), null);
    assert.equal(classifyDosenAtasanRole("Dekan Fakultas Hukum", "", "KETUA_PRODI"), null);
  });

  it("resolveAtasanDosen otomatis mendeteksi Ketua Prodi S1 - Hukum meski format di atasan_langsung_dosen / atasan_langsung berbeda", async () => {
    clearAtasanSplitCaches();

    const dosenHukum = {
      nip: "H.7.199601012024011001",
      jenis_peg: "Dosen",
      unit_es_ii: "Fakultas Hukum",
      unit_es_iv: "S1 - Hukum"
    };

    // Skenario 1: Terdaftar di atasan_langsung_dosen sebagai "Program Studi S1 Ilmu Hukum" + jabatan akademik "Lektor Kepala"
    const db1 = createMockAtasanDb({
      dosenRows: [
        {
          id: 101,
          nip: "198310312009122003",
          nama_lengkap: "Dr. Irma Cahyaningtyas, S.H., M.H.",
          jabatan: "Lektor Kepala",
          jabatan_level: "KETUA_PRODI",
          unit_es_ii: "Fakultas Hukum",
          prodi: "Program Studi S1 Ilmu Hukum",
          prodi_norm: "program studi s1 ilmu hukum",
          detail_tutam: "Ketua Program Studi S1 Ilmu Hukum",
          aktif: true
        },
        {
          id: 102,
          nip: "197501012000031001",
          nama_lengkap: "Prof. Kaprodi S2 Hukum",
          jabatan: "Ketua Program Studi",
          jabatan_level: "KETUA_PRODI",
          unit_es_ii: "Fakultas Hukum",
          prodi: "S2 - Ilmu Hukum",
          prodi_norm: "s2 ilmu hukum",
          detail_tutam: "Ketua Program Studi Magister Ilmu Hukum",
          aktif: true
        }
      ]
    });

    const res1 = await resolveAtasanDosen(db1, dosenHukum, { skipCache: true });
    assert.equal(res1.success, true);
    assert.equal(res1.source, "atasan_langsung_dosen");
    assert.equal(res1.atasan.nip, "198310312009122003");

    // Skenario 2: Hanya ada di tabel atasan_langsung (prodi kosong, unit ada di detail_tutam sebagai "Program Studi Hukum Program Sarjana")
    // serta berdampingan dengan Sekretaris Prodi (Ketua Prodi harus otomatis menang)
    const db2 = createMockAtasanDb({
      dosenRows: [],
      legacyRows: [
        {
          id: 201,
          nip: "198310312009122003",
          nama_lengkap: "Dr. Irma Cahyaningtyas, S.H., M.H.",
          jabatan: "Ketua Program Studi",
          unit_es_ii: "Fakultas Hukum",
          unit_es_ii_norm: "fakultas hukum",
          prodi: null,
          prodi_norm: "",
          detail_tutam: "Program Studi Hukum Program Sarjana",
          aktif: true
        },
        {
          id: 202,
          nip: "198501012010121002",
          nama_lengkap: "Sekretaris Prodi S1 Hukum",
          jabatan: "Sekretaris Program Studi",
          unit_es_ii: "Fakultas Hukum",
          unit_es_ii_norm: "fakultas hukum",
          prodi: "Program Studi Hukum Program Sarjana",
          prodi_norm: "program studi hukum program sarjana",
          detail_tutam: "Sekretaris Program Studi Hukum Program Sarjana",
          aktif: true
        }
      ]
    });

    const res2 = await resolveAtasanDosen(db2, dosenHukum, { skipCache: true });
    assert.equal(res2.success, true);
    assert.equal(res2.source, "atasan_langsung");
    assert.equal(res2.jabatan_level, "KETUA_PRODI");
    assert.equal(res2.atasan.nip, "198310312009122003");
  });

  it("public/si-layaka-client.js tidak lagi memiliki listener searchEmployees ganda yang menimpa autocomplete #kontrakUser_atasanSearch", () => {
    const clientSrc = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");

    // Pastikan blok init kontrakUser_atasanSearch memanggil bindAtasanLangsungSearch(), bukan searchEmployees
    const initBlockMatch = clientSrc.match(/const atasanSearchInput = document\.getElementById\('kontrakUser_atasanSearch'\);[\s\S]{0,600}document\.addEventListener\('click'/);
    assert.ok(initBlockMatch, "Blok inisialisasi kontrakUser_atasanSearch harus ditemukan");
    assert.match(initBlockMatch[0], /bindAtasanLangsungSearch\(\)/);
    assert.doesNotMatch(initBlockMatch[0], /rpc\(['"]searchEmployees['"]/);
    assert.doesNotMatch(initBlockMatch[0], /renderUserAtasanSearchResults_/);

    // Pastikan pilihAtasanLangsung menyembunyikan elemen legacy kontrakUser_atasanSelected
    assert.match(clientSrc, /function pilihAtasanLangsung[\s\S]{0,700}kontrakUser_atasanSelected[\s\S]{0,250}selDiv\.style\.display = 'none'/);
  });
});
