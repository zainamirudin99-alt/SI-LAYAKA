"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createOverrideMockDb({ tendikRows = [], dosenRows = [], legacyRows = [], settings = {} } = {}) {
  const tableMap = {
    atasan_langsung_tendik: tendikRows,
    atasan_langsung_dosen: dosenRows,
    atasan_langsung: legacyRows
  };
  return {
    from(tableName) {
      if (tableName === "system_settings") {
        let keyFilter = null;
        const b = {
          select() { return b; },
          eq(col, val) { if (col === "key") keyFilter = val; return b; },
          async maybeSingle() {
            if (Object.prototype.hasOwnProperty.call(settings, keyFilter)) {
              return { data: { key: keyFilter, value: settings[keyFilter] }, error: null };
            }
            return { data: null, error: null };
          }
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

describe("Override Atasan Langsung Dosen Fakultas Kedokteran ke Wakil Dekan II FK (Terisolasi Ketat)", () => {
  const {
    parseAtasanDosenUnitOverrideRules,
    resolveAtasanDosen,
    resolveAtasanTendik,
    clearAtasanSplitCaches
  } = rpcHandler._internals;

  const fkOverrideSettingJson = JSON.stringify([
    {
      unit_es_ii: "Fakultas Kedokteran",
      jenis_pegawai: "Dosen",
      atasan_role_patterns: [
        "wakil dekan ii",
        "wakil dekan 2",
        "wadek ii",
        "wadek 2",
        "wd ii",
        "wd 2",
        "wakil dekan sumber daya",
        "wakil dekan sumberdaya",
        "wakil dekan bidang sumber daya",
        "wakil dekan bidang keuangan dan sumber daya"
      ],
      aktif: true
    }
  ]);

  const sharedDbConfig = {
    tendikRows: [
      {
        id: 1,
        nip: "198001012005011001",
        nama_lengkap: "Supervisor TU FK",
        jabatan: "Supervisor",
        jabatan_level: "SUPERVISOR",
        unit_es_ii: "Fakultas Kedokteran",
        unit_kerja: "Subbagian Tata Usaha",
        unit_norm: "subbagian tata usaha",
        aktif: true
      }
    ],
    dosenRows: [
      {
        id: 10,
        nip: "197201011999031010",
        nama_lengkap: "Dr. Kaprodi S1 Kedokteran",
        jabatan: "Ketua Program Studi",
        jabatan_level: "KETUA_PRODI",
        unit_es_ii: "Fakultas Kedokteran",
        prodi: "S1 - Kedokteran",
        prodi_norm: "s1 kedokteran",
        detail_tutam: "Ketua Program Studi S1 Kedokteran",
        aktif: true
      },
      {
        id: 11,
        nip: "198310312009122003",
        nama_lengkap: "Dr. Irma Cahyaningtyas, S.H., M.H.",
        jabatan: "Ketua Program Studi",
        jabatan_level: "KETUA_PRODI",
        unit_es_ii: "Fakultas Hukum",
        prodi: "S1 - Hukum",
        prodi_norm: "s1 hukum",
        detail_tutam: "Ketua Program Studi S1 Hukum",
        aktif: true
      }
    ],
    legacyRows: [
      {
        id: 201,
        nip: "196801011995011001",
        nama_lengkap: "dr. Dekan FK",
        jabatan: "Dekan",
        unit_es_ii: "Fakultas Kedokteran",
        unit_es_ii_norm: "fakultas kedokteran",
        detail_tutam: "Dekan Fakultas Kedokteran",
        tutam_key: "dekan fakultas kedokteran",
        aktif: true
      },
      {
        id: 202,
        nip: "197001011997011002",
        nama_lengkap: "dr. Wadek I FK",
        jabatan: "Wakil Dekan I",
        unit_es_ii: "Fakultas Kedokteran",
        unit_es_ii_norm: "fakultas kedokteran",
        detail_tutam: "Wakil Dekan Akademik dan Kemahasiswaan Fakultas Kedokteran",
        tutam_key: "wakil dekan akademik dan kemahasiswaan fakultas kedokteran",
        aktif: true
      },
      {
        id: 203,
        nip: "197101011998011003",
        nama_lengkap: "dr. Wadek II FK, Ph.D.",
        jabatan: "Lektor Kepala",
        unit_es_ii: "Fakultas Kedokteran",
        unit_es_ii_norm: "fakultas kedokteran",
        detail_tutam: "Wakil Dekan Sumber Daya Fakultas Kedokteran",
        tutam_key: "wakil dekan sumber daya fakultas kedokteran",
        aktif: true
      },
      {
        id: 204,
        nip: "197301011999011004",
        nama_lengkap: "dr. Wadek III FK",
        jabatan: "Wakil Dekan III",
        unit_es_ii: "Fakultas Kedokteran",
        unit_es_ii_norm: "fakultas kedokteran",
        detail_tutam: "Wakil Dekan III Fakultas Kedokteran",
        tutam_key: "wakil dekan iii fakultas kedokteran",
        aktif: true
      },
      {
        id: 205,
        nip: "197401012000011005",
        nama_lengkap: "Dr. Wadek II Fakultas Hukum",
        jabatan: "Wakil Dekan II",
        unit_es_ii: "Fakultas Hukum",
        unit_es_ii_norm: "fakultas hukum",
        detail_tutam: "Wakil Dekan II Fakultas Hukum",
        tutam_key: "wakil dekan ii fakultas hukum",
        aktif: true
      }
    ]
  };

  it("parseAtasanDosenUnitOverrideRules hanya menerima aturan aktif khusus jenis_pegawai=Dosen", () => {
    const parsed = parseAtasanDosenUnitOverrideRules(JSON.stringify([
      { unit_es_ii: "Fakultas Kedokteran", jenis_pegawai: "Dosen", atasan_role_patterns: ["Wakil Dekan II"], aktif: true },
      { unit_es_ii: "Fakultas Kedokteran", jenis_pegawai: "Tendik", atasan_role_patterns: ["Wakil Dekan II"], aktif: true },
      { unit_es_ii: "Fakultas Kedokteran", jenis_pegawai: "all", atasan_role_patterns: ["Wakil Dekan II"], aktif: true },
      { unit_es_ii: "Fakultas Teknik", jenis_pegawai: "Dosen", atasan_role_patterns: ["Wakil Dekan II"], aktif: false }
    ]));
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].unitEsIiNorm, "fakultas kedokteran");
  });

  it("Dosen FK (dengan Prodi maupun tanpa Prodi) otomatis diarahkan ke Wakil Dekan II FK, tanpa bocor ke Wadek III/fakultas lain", async () => {
    clearAtasanSplitCaches();
    const db = createOverrideMockDb(Object.assign({}, sharedDbConfig, {
      settings: { KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE: fkOverrideSettingJson }
    }));

    // 1. Dosen FK yang punya Prodi & Kaprodi di atasan_langsung_dosen -> tetap diarahkan ke Wadek II FK
    const resFkDosen = await resolveAtasanDosen(
      db,
      { nip: "H.7.199501012023011001", jenis_peg: "Dosen", unit_es_ii: "Fakultas Kedokteran", unit_es_iv: "S1 - Kedokteran" },
      { skipCache: true }
    );
    assert.equal(resFkDosen.success, true);
    assert.equal(resFkDosen.source, "atasan_langsung");
    assert.equal(resFkDosen.matched_by, "unit_es_ii_dosen_override");
    assert.equal(resFkDosen.atasan.nip, "197101011998011003");
    assert.equal(resFkDosen.atasan.nama_lengkap, "dr. Wadek II FK, Ph.D.");

    // 2. Dosen FK yang kolom prodi/unit_es_iv kosong -> tetap otomatis dapat Wadek II FK
    const resFkDosenNoProdi = await resolveAtasanDosen(
      db,
      { nip: "H.7.199501012023011002", jenis_peg: "Dosen", unit_es_ii: "Fakultas Kedokteran", unit_es_iv: "" },
      { skipCache: true }
    );
    assert.equal(resFkDosenNoProdi.success, true);
    assert.equal(resFkDosenNoProdi.atasan.nip, "197101011998011003");

    // 3. Anti-kolisi Wadek II vs Wadek III: jika hanya ada Wadek III FK, tidak boleh salah cocok dengan 'wakil dekan ii'
    const dbOnlyWadek3 = createOverrideMockDb({
      dosenRows: sharedDbConfig.dosenRows,
      legacyRows: [sharedDbConfig.legacyRows[3]], // hanya Wadek III FK
      settings: { KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE: fkOverrideSettingJson }
    });
    const resNoWadek2 = await resolveAtasanDosen(
      dbOnlyWadek3,
      { nip: "H.7.199501012023011003", jenis_peg: "Dosen", unit_es_ii: "Fakultas Kedokteran", unit_es_iv: "S1 - Kedokteran" },
      { skipCache: true }
    );
    // Tidak salah memilih Wadek III; fallback bersih ke Kaprodi S1 Kedokteran
    assert.equal(resNoWadek2.success, true);
    assert.equal(resNoWadek2.atasan.nip, "197201011999031010");
  });

  it("Tendik FK & Dosen Fakultas lain 100% TIDAK terdampak, dan rollback (setting kosong) mengembalikan FK ke Kaprodi", async () => {
    clearAtasanSplitCaches();
    const dbActive = createOverrideMockDb(Object.assign({}, sharedDbConfig, {
      settings: { KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE: fkOverrideSettingJson }
    }));

    // 1. Tendik FK tetap mendapatkan Supervisor TU FK
    const resFkTendik = await resolveAtasanTendik(
      dbActive,
      { nip: "200101010225011001", jenis_peg: "Tenaga Kependidikan", unit_es_ii: "Fakultas Kedokteran", unit_es_iv: "Subbagian Tata Usaha" },
      { skipCache: true }
    );
    assert.equal(resFkTendik.success, true);
    assert.equal(resFkTendik.source, "atasan_langsung_tendik");
    assert.equal(resFkTendik.atasan.nip, "198001012005011001");

    // 2. Dosen Fakultas Hukum tetap mendapatkan Kaprodi S1 Hukum (bukan Wadek II FH maupun Wadek II FK)
    const resFhDosen = await resolveAtasanDosen(
      dbActive,
      { nip: "H.7.199601012024011001", jenis_peg: "Dosen", unit_es_ii: "Fakultas Hukum", unit_es_iv: "S1 - Hukum" },
      { skipCache: true }
    );
    assert.equal(resFhDosen.success, true);
    assert.equal(resFhDosen.source, "atasan_langsung_dosen");
    assert.equal(resFhDosen.atasan.nip, "198310312009122003");

    // 3. Saat setting override dimatikan ('[]'), Dosen FK kembali normal ke Kaprodi S1 Kedokteran
    const dbRollback = createOverrideMockDb(Object.assign({}, sharedDbConfig, {
      settings: { KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE: "[]" }
    }));
    const resFkAfterRollback = await resolveAtasanDosen(
      dbRollback,
      { nip: "H.7.199501012023011001", jenis_peg: "Dosen", unit_es_ii: "Fakultas Kedokteran", unit_es_iv: "S1 - Kedokteran" },
      { skipCache: true }
    );
    assert.equal(resFkAfterRollback.success, true);
    assert.equal(resFkAfterRollback.source, "atasan_langsung_dosen");
    assert.equal(resFkAfterRollback.atasan.nip, "197201011999031010");
  });

  it("skrip migrasi SQL 20261217000001_fk_dosen_atasan_wadek2.sql mengunci unit FK, jenis Dosen, status non-koreksi/belum validasi & guard tepat 1 kandidat", () => {
    const sqlPath = path.join(REPO_ROOT, "supabase", "migrations", "20261217000001_fk_dosen_atasan_wadek2.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");

    assert.match(sql, /'KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE'/);
    assert.match(sql, /LOWER\(TRIM\(COALESCE\(u\.unit, ''\)\)\) = 'fakultas kedokteran'/);
    assert.match(sql, /COALESCE\(u\.layanan, ''\) <> 'Kontrak Tendik'/);
    assert.match(sql, /u\.status IN \('Diajukan', 'submitted_to_atasan', 'under_atasan_review'\)/);
    assert.match(sql, /u\.evaluasi_skor IS NULL/);
    assert.match(sql, /COALESCE\(u\.perjanjian_dibuat, FALSE\) = FALSE/);
    assert.match(sql, /COALESCE\(u\.tahun, ''\) NOT LIKE '%_arsip_%'/);
    assert.match(sql, /IF v_wadek_count <> 1/);
    assert.match(sql, /RAISE EXCEPTION/);
    const doBlock = sql.slice(sql.indexOf("DO $$"));
    assert.match(doBlock, /u\.status IN \('Diajukan', 'submitted_to_atasan', 'under_atasan_review'\)/);
    assert.doesNotMatch(doBlock, /koreksi_atasan|perlu_perbaikan|validated_by_atasan|validated_by_admin/);
  });
});
