"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

async function invokeRpc(method, params) {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; },
  };
  await rpcHandler({ method: "POST", body: { method, params } }, res);
  return res.body || {};
}

function createMockDb(initialState = {}) {
  const state = {
    usulan_kontrak: (initialState.usulan_kontrak || []).map((r) => ({ ...r })),
    data_utama: (initialState.data_utama || []).map((r) => ({ ...r })),
    updates: [],
  };

  function makeBuilder(table) {
    const filters = [];
    let pendingUpdate = null;

    const matchRows = () =>
      (state[table] || []).filter((row) =>
        filters.every(([op, col, val]) => {
          if (op === "eq") return String(row[col] ?? "") === String(val ?? "");
          return true;
        })
      );

    const exec = async (singleMode) => {
      if (pendingUpdate) {
        const matched = matchRows();
        matched.forEach((row) => Object.assign(row, pendingUpdate));
        state.updates.push({ table, patch: { ...pendingUpdate }, count: matched.length });
        return { data: singleMode ? matched[0] || null : matched, error: null };
      }
      const rows = matchRows();
      return { data: singleMode ? rows[0] || null : rows, error: null };
    };

    const builder = {
      select() { return builder; },
      eq(col, val) { filters.push(["eq", col, val]); return builder; },
      update(patch) { pendingUpdate = patch; return builder; },
      maybeSingle() { return exec(true); },
      single() { return exec(true); },
      then(resolve, reject) { return exec(false).then(resolve, reject); },
    };
    return builder;
  }

  return {
    state,
    db: {
      from(table) {
        return makeBuilder(table);
      },
    },
  };
}

describe("Kontrak Perjanjian Kerja — Admin Override Isian Terkunci", () => {
  const sampleEmp = {
    nip: "H.7.199504102022011001",
    nama: "Budi Santoso",
    nama_lengkap: "Budi Santoso, S.Kom.",
    gelar_depan: "",
    gelar_belakang: "S.Kom.",
    tmp_lhr: "Semarang",
    tgl_lhr: "1995-04-10",
    pendidikan: "S1",
    jurusan: "Ilmu Komputer",
    unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
    jabatan: "Pengolah Data",
    alamat: "Jl. Tembalang No. 10",
    no_hp: "081234567890",
    email: "budi@undip.ac.id",
  };

  const sampleUsulan = {
    id: "usulan-override-001",
    nip: sampleEmp.nip,
    nama: "Budi Santoso",
    unit: "Direktorat Organisasi dan Sumber Daya Manusia",
    jabatan: "Pengolah Data",
    email: "budi@undip.ac.id",
    tahun: "2026",
    jenis_usulan: "Pembaruan Kontrak",
    layanan: "Kontrak Tendik",
    sub_menu: "Kontrak Penuh Waktu",
    status: "validated_by_admin",
    periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027",
    tanggal_diajukan: "2026-12-01T08:00:00.000Z",
    form_data: {
      tmt_bulan: "1",
      tmt_tahun: "2027",
      tst_bulan: "12",
      tst_tahun: "2027",
      periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027",
    },
  };

  it("1) Mengekspor 7 field kanonis (tanpa upah & tanpa NIP) dan fallback ke Data Utama saat belum diubah Admin", () => {
    const internals = rpcHandler._internals;
    assert.ok(Array.isArray(internals.KONTRAK_PERJANJIAN_ADMIN_FIELDS), "KONTRAK_PERJANJIAN_ADMIN_FIELDS harus diekspor");
    assert.deepEqual(internals.KONTRAK_PERJANJIAN_ADMIN_FIELDS, [
      "nama_lengkap",
      "tmp_lhr",
      "tgl_lhr",
      "pendidikan",
      "jurusan",
      "unit_es_ii",
      "jabatan",
    ]);
    assert.equal(typeof internals.resolveKontrakPerjanjianFields, "function");

    const resolved = internals.resolveKontrakPerjanjianFields(sampleUsulan, sampleEmp);
    assert.deepEqual(resolved.overrides, {});
    assert.deepEqual(resolved.customizedKeys, []);
    assert.equal(resolved.effective.nama_lengkap, "Budi Santoso, S.Kom.");
    assert.equal(resolved.effective.tmp_lhr, "Semarang");
    assert.equal(resolved.effective.tgl_lhr, "10 April 1995");
    assert.equal(resolved.effective.pendidikan, "S1");
    assert.equal(resolved.effective.jurusan, "Ilmu Komputer");
    assert.equal(resolved.effective.unit_es_ii, "Direktorat Organisasi dan Sumber Daya Manusia");
    assert.equal(resolved.effective.jabatan, "Pengolah Data");
  });

  it("2) RPC updateUsulanKontrakPerjanjianFields menegakkan RBAC admin/super_admin, menyimpan override di form_data tanpa mengubah data_utama, dan mendukung reset ke Data Utama", async () => {
    const internals = rpcHandler._internals;
    const { signToken } = internals;

    // RBAC via real rpcHandler: role normal dan user wajib ditolak
    const normalToken = signToken({ nip: sampleEmp.nip, nama: sampleEmp.nama }, "normal", null);
    const userToken = signToken({ nip: "198501012015011002", nama: "Operator Unit" }, "user", null);
    for (const badToken of [normalToken, userToken]) {
      const blocked = await invokeRpc("updateUsulanKontrakPerjanjianFields", [
        badToken,
        sampleUsulan.id,
        { jabatan: "Hack Jabatan" },
      ]);
      assert.equal(blocked.success, false);
      assert.match(String(blocked.message || blocked.error || ""), /hak akses/i);
    }

    // Simpan override dengan mock DB (tanpa menyentuh data_utama / nip / unit / periode_kontrak)
    assert.equal(typeof internals.applyUpdateUsulanKontrakPerjanjianFields, "function");
    const mock = createMockDb({
      usulan_kontrak: [sampleUsulan],
      data_utama: [sampleEmp],
    });
    const decodedAdmin = { nip: "199001012020011001", nama: "Admin DOSDM", role: "admin" };

    const saveRes = await internals.applyUpdateUsulanKontrakPerjanjianFields(
      mock.db,
      decodedAdmin,
      sampleUsulan.id,
      {
        nama_lengkap: "Dr. Budi Santoso, M.Kom.",
        tmp_lhr: "Semarang", // sama dengan Data Utama -> tidak disimpan sebagai override
        tgl_lhr: "10 April 1995",
        pendidikan: "S2",
        jurusan: "Magister Sistem Informasi",
        unit_es_ii: "Direktorat Sistem dan Teknologi Informasi",
        jabatan: "Analis Sistem Informasi",
        nip: "9999999999",
        besaran_upah: "Rp 99.000.000",
      },
      async () => sampleEmp
    );

    assert.equal(saveRes.success, true);
    assert.deepEqual(
      saveRes.perjanjian_fields.customizedKeys.slice().sort(),
      ["jabatan", "jurusan", "nama_lengkap", "pendidikan", "unit_es_ii"]
    );
    assert.equal(saveRes.perjanjian_fields.overrides.nip, undefined);
    assert.equal(saveRes.perjanjian_fields.overrides.besaran_upah, undefined);
    assert.equal(saveRes.perjanjian_fields.overrides.tmp_lhr, undefined);
    assert.ok(saveRes.perjanjian_fields.updatedAt);
    assert.equal(saveRes.perjanjian_fields.updatedBy, "Admin DOSDM");

    // data_utama & usulan_kontrak.unit / nip / periode_kontrak TIDAK boleh berubah
    assert.equal(mock.state.updates.some((u) => u.table === "data_utama"), false);
    assert.equal(mock.state.usulan_kontrak[0].nip, sampleEmp.nip);
    assert.equal(mock.state.usulan_kontrak[0].unit, "Direktorat Organisasi dan Sumber Daya Manusia");
    assert.equal(mock.state.usulan_kontrak[0].form_data.tmt_tahun, "2027");

    // Resolver pada usulan terbaru mengembalikan nilai override di sisi pengusul
    const resolvedAfterSave = internals.resolveKontrakPerjanjianFields(mock.state.usulan_kontrak[0], sampleEmp);
    assert.equal(resolvedAfterSave.effective.nama_lengkap, "Dr. Budi Santoso, M.Kom.");
    assert.equal(resolvedAfterSave.effective.pendidikan, "S2");
    assert.equal(resolvedAfterSave.effective.jurusan, "Magister Sistem Informasi");
    assert.equal(resolvedAfterSave.effective.unit_es_ii, "Direktorat Sistem dan Teknologi Informasi");
    assert.equal(resolvedAfterSave.effective.jabatan, "Analis Sistem Informasi");
    assert.equal(resolvedAfterSave.effective.tmp_lhr, "Semarang");

    // Reset semua kembali ke nilai Data Utama -> overrides bersih
    const resetRes = await internals.applyUpdateUsulanKontrakPerjanjianFields(
      mock.db,
      decodedAdmin,
      sampleUsulan.id,
      {
        nama_lengkap: sampleEmp.nama_lengkap,
        tmp_lhr: "Semarang",
        tgl_lhr: "10 April 1995",
        pendidikan: "S1",
        jurusan: "Ilmu Komputer",
        unit_es_ii: sampleEmp.unit_es_ii,
        jabatan: "Pengolah Data",
      },
      async () => sampleEmp
    );
    assert.equal(resetRes.success, true);
    assert.deepEqual(resetRes.perjanjian_fields.overrides, {});
    assert.deepEqual(resetRes.perjanjian_fields.customizedKeys, []);
    assert.equal(resetRes.perjanjian_fields.effective.jabatan, "Pengolah Data");
  });

  it("3) buildKontrakDataContext memprioritaskan override Admin (termasuk nama_lengkap verbatim tanpa duplikasi gelar) & sanitizeKontrakUserCustomFormData mencegah pengusul mengubah kolom terkunci", () => {
    const internals = rpcHandler._internals;
    assert.equal(typeof internals.buildKontrakDataContext, "function");
    assert.equal(typeof internals.sanitizeKontrakUserCustomFormData, "function");

    const usulanWithOverride = {
      ...sampleUsulan,
      form_data: {
        ...sampleUsulan.form_data,
        admin_perjanjian_overrides: {
          nama_lengkap: "Dr. Budi Santoso, M.Kom.",
          tmp_lhr: "Surakarta",
          tgl_lhr: "11 April 1995",
          pendidikan: "S2",
          jurusan: "Magister Sistem Informasi",
          unit_es_ii: "Direktorat Sistem dan Teknologi Informasi",
          jabatan: "Analis Sistem Informasi",
        },
      },
    };

    const ctx = internals.buildKontrakDataContext(usulanWithOverride, usulanWithOverride.form_data, sampleEmp);
    assert.equal(ctx.nama_lengkap, "Dr. Budi Santoso, M.Kom.");
    assert.equal(ctx.nama, "Dr. Budi Santoso, M.Kom.");
    assert.equal(ctx.pihak_kedua, "Dr. Budi Santoso, M.Kom.");
    assert.equal(ctx.tmp_lhr, "Surakarta");
    assert.equal(ctx.tgl_lhr, "11 April 1995");
    assert.equal(ctx.pendidikan, "S2");
    assert.equal(ctx.jurusan, "Magister Sistem Informasi");
    assert.equal(ctx.unit_es_ii, "Direktorat Sistem dan Teknologi Informasi");
    assert.equal(ctx.unit_kerja, "Direktorat Sistem dan Teknologi Informasi");
    assert.equal(ctx.jabatan, "Analis Sistem Informasi");

    // Tanpa override -> tetap menggunakan Data Utama
    const ctxDefault = internals.buildKontrakDataContext(sampleUsulan, sampleUsulan.form_data, sampleEmp);
    assert.equal(ctxDefault.nama_lengkap, "Budi Santoso, S.Kom.");
    assert.equal(ctxDefault.tmp_lhr, "Semarang");
    assert.equal(ctxDefault.jabatan, "Pengolah Data");

    // Role normal hanya boleh mengirim 4 field editable pengusul (tidak boleh inject override Admin)
    const cleaned = internals.sanitizeKontrakUserCustomFormData(
      {
        alamat: "Jl. Baru No. 9",
        nomor_telepon: "081299998888",
        email: "budi.baru@undip.ac.id",
        nomor_surat_perjanjian: "123/UN7/PK/2027",
        nama_lengkap: "Nama Palsu",
        jabatan: "Direktur Palsu",
        admin_perjanjian_overrides: { jabatan: "Direktur Palsu" },
      },
      "normal"
    );
    assert.deepEqual(cleaned, {
      alamat: "Jl. Baru No. 9",
      nomor_telepon: "081299998888",
      email: "budi.baru@undip.ac.id",
      nomor_surat_perjanjian: "123/UN7/PK/2027",
    });
  });

  it("4) UI Review Usulan Unit, Formulir Pengusul, CSS, dan Activity Log terhubung rapi tanpa kolom Upah di pengaturan Admin", () => {
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    const generatedJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const generatedCss = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    const activityLog = fs.readFileSync(path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"), "utf8");

    // Admin panel & save/reset handlers (7 field dinamis tanpa kolom Upah)
    assert.match(js, /function saveKontrakPerjanjianFieldsAdmin\s*\(/);
    assert.match(js, /function resetKontrakPerjanjianFieldsAdmin\s*\(/);
    assert.match(js, /updateUsulanKontrakPerjanjianFields/);
    assert.match(js, /kontrakReview_pf_\$\{def\.key\}_/);
    assert.match(js, /pfFieldDefs\s*=\s*\[[\s\S]*?'nama_lengkap'[\s\S]*?'tmp_lhr'[\s\S]*?'tgl_lhr'[\s\S]*?'pendidikan'[\s\S]*?'jurusan'[\s\S]*?'unit_es_ii'[\s\S]*?'jabatan'/);
    // Pastikan upah TIDAK ditampilkan di form pengaturan Admin
    assert.doesNotMatch(js, /pfFieldDefs\s*=\s*\[[^\]]*besaran_upah/i);
    assert.doesNotMatch(js, /kontrakReview_pf_besaran_upah_/);

    // Formulir Perjanjian Kerja pengusul membaca perjanjian_fields.effective
    assert.match(js, /u\.perjanjian_fields\?\.effective/);

    // Synced generated artifacts
    assert.match(generatedJs, /saveKontrakPerjanjianFieldsAdmin/);
    assert.match(css, /\.kontrak-perjanjian-admin-card\s*\{/);
    assert.match(css, /body\.theme-dark\s+\.kontrak-perjanjian-admin-card/);
    assert.match(generatedCss, /\.kontrak-perjanjian-admin-card\s*\{/);

    // Activity Log
    assert.match(activityLog, /updateUsulanKontrakPerjanjianFields:/);
  });
});
