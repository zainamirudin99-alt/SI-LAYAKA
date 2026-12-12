"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };
}

describe("Review Usulan Unit Kontrak — Keterangan Umur (data_utama.tgl_lhr), Filter Umur (Semua/<57/>=57) & Filter Status Kepegawaian", () => {
  it("hitungUmurDetail menghitung umur tepat format 'x tahun, y bulan, z hari' untuk berbagai format tanggal lahir & edge case kalender", () => {
    const { hitungUmurDetail } = rpcHandler._internals;
    const ref = new Date(2026, 11, 10); // 10 Desember 2026

    // ISO YYYY-MM-DD (tepat hari ulang bulan)
    const u1 = hitungUmurDetail("1995-08-10", ref);
    assert.ok(u1);
    assert.strictEqual(u1.years, 31);
    assert.strictEqual(u1.months, 4);
    assert.strictEqual(u1.days, 0);
    assert.strictEqual(u1.label, "31 tahun, 4 bulan, 0 hari");
    assert.strictEqual(u1.kategori, "dibawah_57");

    // ISO timestamp (bebas bug geser zona waktu)
    const uIsoTs = hitungUmurDetail("1995-08-15T00:00:00.000Z", ref);
    assert.strictEqual(uIsoTs.label, "31 tahun, 3 bulan, 25 hari");
    assert.strictEqual(uIsoTs.kategori, "dibawah_57");

    // DD-MM-YYYY, DD/MM/YYYY & teks Indonesia
    assert.strictEqual(hitungUmurDetail("10-08-1995", ref).label, "31 tahun, 4 bulan, 0 hari");
    assert.strictEqual(hitungUmurDetail("10/08/1995", ref).label, "31 tahun, 4 bulan, 0 hari");
    assert.strictEqual(hitungUmurDetail("10 Agustus 1995", ref).label, "31 tahun, 4 bulan, 0 hari");

    // Batas 57 tahun tepat vs 1 hari sebelum 57 tahun
    const exact57 = hitungUmurDetail("1969-12-10", ref);
    assert.strictEqual(exact57.label, "57 tahun, 0 bulan, 0 hari");
    assert.strictEqual(exact57.kategori, "diatas_57");

    const oneDayBefore57 = hitungUmurDetail("1969-12-11", ref);
    assert.strictEqual(oneDayBefore57.label, "56 tahun, 11 bulan, 29 hari");
    assert.strictEqual(oneDayBefore57.kategori, "dibawah_57");

    // Edge case bulan pendek (lahir 31 Jan, referensi 1 Mar 2026 -> hari tidak negatif)
    const jan31ToMar1 = hitungUmurDetail("1968-01-31", new Date(2026, 2, 1));
    assert.ok(jan31ToMar1);
    assert.strictEqual(jan31ToMar1.years, 58);
    assert.strictEqual(jan31ToMar1.months, 1);
    assert.strictEqual(jan31ToMar1.days, 1);
    assert.strictEqual(jan31ToMar1.label, "58 tahun, 1 bulan, 1 hari");
    assert.strictEqual(jan31ToMar1.kategori, "diatas_57");

    // Tanggal kosong / tidak valid / masa depan -> null
    assert.strictEqual(hitungUmurDetail("", ref), null);
    assert.strictEqual(hitungUmurDetail(null, ref), null);
    assert.strictEqual(hitungUmurDetail("-", ref), null);
    assert.strictEqual(hitungUmurDetail("2030-01-01", ref), null);
  });

  it("normalizeFilterUmurKontrak, normalizeFilterStatusKepegawaianKontrak, resolveUsulanStatusKepegawaian & fetchEmployeeReviewMetaMapByNips akurat termasuk H.7.", async () => {
    const {
      normalizeFilterUmurKontrak,
      normalizeFilterStatusKepegawaianKontrak,
      resolveUsulanStatusKepegawaian,
      fetchEmployeeReviewMetaMapByNips,
      resolveEmployeeReviewMetaFromMap,
      hitungUmurDetail,
    } = rpcHandler._internals;

    assert.strictEqual(normalizeFilterUmurKontrak("dibawah_57"), "dibawah_57");
    assert.strictEqual(normalizeFilterUmurKontrak("diatas_57"), "diatas_57");
    assert.strictEqual(normalizeFilterUmurKontrak("Semua"), "Semua");
    assert.strictEqual(normalizeFilterUmurKontrak(""), "Semua");
    assert.strictEqual(normalizeFilterUmurKontrak(undefined), "Semua");

    assert.strictEqual(normalizeFilterStatusKepegawaianKontrak("Semua"), "Semua");
    assert.strictEqual(normalizeFilterStatusKepegawaianKontrak(""), "Semua");
    assert.strictEqual(
      normalizeFilterStatusKepegawaianKontrak("Tenaga Kontrak Penghargaan"),
      "Tenaga Kontrak Penghargaan"
    );
    assert.strictEqual(
      normalizeFilterStatusKepegawaianKontrak("kontrak penuh waktu"),
      "Kontrak Penuh Waktu"
    );
    assert.strictEqual(
      normalizeFilterStatusKepegawaianKontrak("kontrak paruh waktu"),
      "Kontrak Paruh Waktu"
    );
    assert.strictEqual(
      normalizeFilterStatusKepegawaianKontrak("Tenaga Profesional"),
      "Tenaga Profesional"
    );

    const dataUtamaRows = [
      { nip: "199508100225011002", tgl_lhr: "1995-08-10", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "196705012010011001", tgl_lhr: "01-05-1967", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "H.7.196501152008011009", tgl_lhr: "15 Januari 1965", status_kepegawaian: "Tenaga Kontrak Penghargaan" },
    ];
    let queriedTable = "";
    let queriedCols = "";
    const fakeDb = {
      from(table) {
        queriedTable = table;
        return {
          select(cols) {
            queriedCols = cols;
            return {
              async in(col, vals) {
                return {
                  data: dataUtamaRows.filter((r) => vals.includes(r[col])),
                  error: null,
                };
              },
            };
          },
        };
      },
    };

    const metaMap = await fetchEmployeeReviewMetaMapByNips(fakeDb, [
      "199508100225011002",
      "H.7.196705012010011001",
      "196501152008011009",
    ]);

    assert.strictEqual(queriedTable, "data_utama");
    assert.match(queriedCols, /tgl_lhr/);
    assert.match(queriedCols, /status_kepegawaian/);

    const ref = new Date(2026, 11, 10);
    const m1 = resolveEmployeeReviewMetaFromMap(metaMap, "199508100225011002");
    const m2 = resolveEmployeeReviewMetaFromMap(metaMap, "H.7.196705012010011001");
    const m3 = resolveEmployeeReviewMetaFromMap(metaMap, "196501152008011009");

    assert.strictEqual(hitungUmurDetail(m1.tgl_lhr, ref).label, "31 tahun, 4 bulan, 0 hari");
    assert.strictEqual(hitungUmurDetail(m1.tgl_lhr, ref).kategori, "dibawah_57");
    assert.strictEqual(resolveUsulanStatusKepegawaian({ sub_menu: "" }, m1), "Kontrak Penuh Waktu");

    assert.strictEqual(hitungUmurDetail(m2.tgl_lhr, ref).kategori, "diatas_57");
    assert.strictEqual(resolveUsulanStatusKepegawaian({ sub_menu: "Kontrak Paruh Waktu" }, m2), "Kontrak Paruh Waktu");

    assert.strictEqual(hitungUmurDetail(m3.tgl_lhr, ref).kategori, "diatas_57");
    assert.strictEqual(resolveUsulanStatusKepegawaian({ layanan: "Kontrak Dosen" }, m3), "Tenaga Kontrak Penghargaan");
  });

  it("endpoint Review Usulan Unit menolak role non-admin (normal & user) dan mendukung filterUmur + filterStatusKep pada backend", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199508100225011002", nama: "Pegawai Biasa" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator Unit" }, "user", null);

    for (const [method, params] of [
      ["getUsulanKontrakNotifikasiSummary", [normalToken]],
      ["getUsulanKontrakNotifikasiSummary", [userToken]],
      ["getUsulanKontrakListByUnit", [normalToken, "DOSDM", "2026", "Semua", "dibawah_57", "Kontrak Penuh Waktu"]],
      ["getUsulanKontrakListByUnit", [userToken, "DOSDM", "2026", "Semua", "diatas_57", "Tenaga Kontrak Penghargaan"]],
    ]) {
      const res = createMockRes();
      await rpcHandler({ method: "POST", body: { method, params } }, res);
      assert.strictEqual(res.body?.success, false);
      assert.match(String(res.body?.message || res.body?.error || ""), /tidak memiliki hak akses/i);
    }

    const rpcSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"),
      "utf8"
    );
    assert.match(rpcSrc, /async getUsulanKontrakNotifikasiSummary\(args\)[\s\S]{0,3000}fetchEmployeeReviewMetaMapByNips/);
    assert.match(rpcSrc, /daftarStatusKepegawaian/);
    assert.match(rpcSrc, /statusKep === 'Tenaga Kontrak Penghargaan' \? 'diatas_57'/);
    assert.match(rpcSrc, /async getUsulanKontrakListByUnit\(args\)[\s\S]{0,2800}filterStatusKep/);
  });

  it("UI Review Usulan Unit menampilkan dropdown Umur (Semua, dibawah_57, diatas_57), dropdown Status Kepegawaian, dan keterangan umur setelah Tahun di bawah nama", () => {
    const viewKontrakHtml = fs.readFileSync(
      path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"),
      "utf8"
    );
    const clientJs = fs.readFileSync(
      path.join(REPO_ROOT, "public", "si-layaka-client.js"),
      "utf8"
    );

    // Filter Umur memiliki opsi Semua, Di bawah 57, Di atas 57
    assert.match(viewKontrakHtml, /id="kontrakReviewFilterUmur"[^>]*onchange="filterKontrakReviewUnits\(\)"/);
    assert.match(viewKontrakHtml, /<option value="Semua">Semua Umur<\/option>/);
    assert.match(viewKontrakHtml, /<option value="dibawah_57">Di bawah 57 Tahun<\/option>/);
    assert.match(viewKontrakHtml, /<option value="diatas_57">Di atas 57 Tahun<\/option>/);

    // Filter Status Kepegawaian tersedia dengan opsi utama kontrak
    assert.match(viewKontrakHtml, /id="kontrakReviewFilterStatusKepegawaian"[^>]*onchange="filterKontrakReviewUnits\(\)"/);
    assert.match(viewKontrakHtml, /<option value="Semua">Semua Status Kepegawaian<\/option>/);
    assert.match(viewKontrakHtml, /<option value="Kontrak Penuh Waktu">Kontrak Penuh Waktu<\/option>/);
    assert.match(viewKontrakHtml, /<option value="Kontrak Paruh Waktu">Kontrak Paruh Waktu<\/option>/);
    assert.match(viewKontrakHtml, /<option value="Tenaga Profesional">Tenaga Profesional<\/option>/);
    assert.match(viewKontrakHtml, /<option value="Tenaga Kontrak Penghargaan">Tenaga Kontrak Penghargaan<\/option>/);

    // Render keterangan umur setelah Tahun & penerusan kedua filter ke RPC
    assert.match(
      clientJs,
      /Tahun:\s*<strong>\$\{escapeHtml\(u\.tahun \|\| '-'\)\}<\/strong>\s*&bull;\s*Umur:\s*<strong class="\$\{umurCls\}">\$\{umurText\}<\/strong>/
    );
    assert.match(
      clientJs,
      /rpc\('getUsulanKontrakListByUnit',\s*\[SESSION\.token,\s*unit,\s*tahun,\s*filterJenis,\s*filterUmur,\s*filterStatusKep\]\)/
    );
  });

  it("Review Usulan Unit menampilkan nama Atasan Langsung tepat di samping Umur (ekstraksi row, fallback NIP/data_utama & sistem)", () => {
    const { extractUsulanAtasanFromRow } = rpcHandler._internals;

    // 1. Prioritas: kolom langsung -> evaluasi_data -> form_data -> skp_data, dan abaikan '-'
    assert.deepEqual(
      extractUsulanAtasanFromRow({
        atasan_nama: "Mona Martinasari, S.T., M.M.",
        atasan_nip: "H.7.198705102021042001",
      }),
      { nama: "Mona Martinasari, S.T., M.M.", nip: "H.7.198705102021042001" }
    );
    assert.deepEqual(
      extractUsulanAtasanFromRow({
        atasan_nama: "-",
        evaluasi_data: JSON.stringify({ nama_atasan: "Dr. Budi Santoso", nip_atasan: "197501012000031001" }),
      }),
      { nama: "Dr. Budi Santoso", nip: "197501012000031001" }
    );
    assert.deepEqual(
      extractUsulanAtasanFromRow({
        form_data: { atasan_nama: "Ir. Siti Aminah, M.T.", atasan_nip: "198002022005012002" },
      }),
      { nama: "Ir. Siti Aminah, M.T.", nip: "198002022005012002" }
    );
    assert.deepEqual(
      extractUsulanAtasanFromRow({
        skp_data: { nama_lengkap_atasan_langsung: "Prof. Dr. Ahmad", nip_atasan_langsung: "196803031995011001" },
      }),
      { nama: "Prof. Dr. Ahmad", nip: "196803031995011001" }
    );
    assert.deepEqual(extractUsulanAtasanFromRow({}), { nama: "", nip: "" });

    // 2. Backend mengembalikan atasan_nama & atasan_nip + client merender tepat di samping Umur
    const rpcSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"),
      "utf8"
    );
    const clientJs = fs.readFileSync(
      path.join(REPO_ROOT, "public", "si-layaka-client.js"),
      "utf8"
    );
    const css = fs.readFileSync(
      path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"),
      "utf8"
    );

    const fnStart = rpcSrc.indexOf("async getUsulanKontrakListByUnit(args)");
    const fnEnd = rpcSrc.indexOf("async approveUsulanKontrakAttachment(args)", fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart);
    const fnSrc = rpcSrc.slice(fnStart, fnEnd);
    assert.match(fnSrc, /atasan_nama:\s*atasanNama/);
    assert.match(fnSrc, /atasan_nip:\s*atasanNip/);
    assert.match(fnSrc, /resolveAtasanLangsungByUnitEsIv/);
    assert.match(fnSrc, /resolveAtasanDosen/);
    assert.match(
      clientJs,
      /Umur:\s*<strong class="\$\{umurCls\}">\$\{umurText\}<\/strong>\s*&bull;\s*Atasan Langsung:\s*<strong class="\$\{atasanCls\}">\$\{atasanText\}<\/strong>/
    );
    assert.match(css, /\.kontrak-atasan-val\s*\{/);
  });
});
