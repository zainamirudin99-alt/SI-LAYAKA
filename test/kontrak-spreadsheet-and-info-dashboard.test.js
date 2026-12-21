"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; }
  };
}

describe("Kontrak Review Native Google Spreadsheet & Info Dashboard Popup", () => {
  it("normalizeNativeGoogleSpreadsheetUrl hanya menerima tautan Google Spreadsheet asli dan menolak Google Viewer .xlsx", () => {
    const { normalizeNativeGoogleSpreadsheetUrl } = rpcHandler._internals;

    assert.equal(
      normalizeNativeGoogleSpreadsheetUrl("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=sharing"),
      "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit"
    );
    assert.equal(
      normalizeNativeGoogleSpreadsheetUrl("https://docs.google.com/viewer?url=https%3A%2F%2Fexample.supabase.co%2Fstorage%2Fkontrak.xlsx"),
      ""
    );
    assert.equal(
      normalizeNativeGoogleSpreadsheetUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view"),
      ""
    );
    assert.equal(
      normalizeNativeGoogleSpreadsheetUrl("https://docs.google.com/spreadsheets/create"),
      ""
    );
  });

  it("createNativeGoogleSpreadsheetViaApi membuat native Google Spreadsheet via Sheets API v4 dengan RAW NIP & sharing link", async () => {
    const { createNativeGoogleSpreadsheetViaApi, KONTRAK_REVIEW_EXPORT_HEADERS } = rpcHandler._internals;
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (url === "https://sheets.googleapis.com/v4/spreadsheets") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ spreadsheetId: "1NativeSheetIdExample12345" })
        };
      }
      if (url.includes("/values:batchUpdate")) {
        return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 18 }) };
      }
      if (url.includes(":batchUpdate")) {
        return { ok: true, status: 200, json: async () => ({ replies: [] }) };
      }
      if (url.includes("/drive/v3/files/") && url.includes("/permissions")) {
        return { ok: true, status: 200, json: async () => ({ id: "anyoneWithLink" }) };
      }
      return { ok: false, status: 404, json: async () => ({ error: { message: "Unexpected URL" } }) };
    };

    const res = await createNativeGoogleSpreadsheetViaApi("fake-access-token", {
      fileName: "kontrak_review_usulan_unit_2026-12-18",
      headers: KONTRAK_REVIEW_EXPORT_HEADERS,
      rows: [
        [1, "Budi Santoso", "199508100225011002", "Fakultas Teknik", "Tenaga Kependidikan", "Kontrak Penuh Waktu", "31 tahun, 4 bulan, 8 hari", "Dr. Dekan", "Sudah Dinilai", "Direkomendasikan", "https://docs.google.com/document/d/1EvalBudi123/edit", "https://drive.google.com/file/d/1SkpBudi123/view"]
      ],
      summaryRows: [["Metrik", "Jumlah"], ["Total Usulan", 1]]
    }, mockFetch);

    assert.equal(res.success, true);
    assert.equal(res.provider, "google_sheets_api");
    assert.equal(res.url, "https://docs.google.com/spreadsheets/d/1NativeSheetIdExample12345/edit");

    const createCall = calls.find(c => c.url === "https://sheets.googleapis.com/v4/spreadsheets");
    assert.ok(createCall);
    const createPayload = JSON.parse(createCall.body);
    assert.equal(createPayload.sheets[0].properties.gridProperties.columnCount, 12);

    const valCall = calls.find(c => c.url.includes("/values:batchUpdate"));
    assert.ok(valCall);
    const valPayload = JSON.parse(valCall.body);
    assert.equal(valPayload.valueInputOption, "RAW");
    assert.equal(valPayload.data[0].values[0].length, 12);
    assert.equal(valPayload.data[0].values[1][2], "199508100225011002");
    assert.equal(valPayload.data[0].values[1][9], "Direkomendasikan");
    assert.equal(valPayload.data[0].values[1][10], "https://docs.google.com/document/d/1EvalBudi123/edit");
    assert.equal(valPayload.data[0].values[1][11], "https://drive.google.com/file/d/1SkpBudi123/view");

    const permCall = calls.find(c => c.url.includes("/permissions"));
    assert.ok(permCall);
    assert.deepEqual(JSON.parse(permCall.body), { type: "anyone", role: "reader" });
  });

  it("createNativeGoogleSpreadsheetViaApi fallback ke Drive v3 multipart konversi ke application/vnd.google-apps.spreadsheet dan menolak file .xlsx mentah", async () => {
    const { createNativeGoogleSpreadsheetViaApi } = rpcHandler._internals;
    const dummyXlsx = Buffer.from("PK\x03\x04dummy-xlsx");

    let capturedDriveBody = "";
    const mockFetchConvertOk = async (url, init) => {
      if (url.startsWith("https://sheets.googleapis.com")) {
        return { ok: false, status: 403, json: async () => ({ error: { message: "Sheets API not enabled" } }) };
      }
      if (url.includes("/upload/drive/v3/files")) {
        capturedDriveBody = Buffer.isBuffer(init.body) ? init.body.toString("utf8") : String(init.body || "");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: "1ConvertedNativeSheet98765",
            mimeType: "application/vnd.google-apps.spreadsheet"
          })
        };
      }
      if (url.includes("/permissions")) {
        return { ok: true, status: 200, json: async () => ({ id: "anyone" }) };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };

    const okRes = await createNativeGoogleSpreadsheetViaApi("tok", {
      fileName: "kontrak_review_usulan_unit_2026-12-18",
      rows: [],
      xlsxBuffer: dummyXlsx
    }, mockFetchConvertOk);

    assert.equal(okRes.success, true);
    assert.equal(okRes.provider, "google_drive_convert");
    assert.equal(okRes.url, "https://docs.google.com/spreadsheets/d/1ConvertedNativeSheet98765/edit");
    assert.match(capturedDriveBody, /application\/vnd\.google-apps\.spreadsheet/);

    // Jika Drive mengembalikan mimeType Excel mentah (bukan native Google Sheets), wajib ditolak!
    const mockFetchRawExcel = async (url) => {
      if (url.startsWith("https://sheets.googleapis.com")) {
        return { ok: false, status: 403, json: async () => ({ error: { message: "Sheets disabled" } }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "1RawExcelFileNotConverted",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        })
      };
    };

    const rejectedRes = await createNativeGoogleSpreadsheetViaApi("tok", {
      fileName: "kontrak_review_usulan_unit_2026-12-18",
      rows: [],
      xlsxBuffer: dummyXlsx
    }, mockFetchRawExcel);
    assert.equal(rejectedRes.success, false);
  });

  it("exportReviewUsulanKontrak tidak lagi memakai Google Viewer .xlsx dan Kontrakgenerator.txt menyediakan exportKontrakReviewToGoogleSpreadsheet_GAS", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const exportStart = rpcSrc.indexOf("async exportReviewUsulanKontrak(");
    const exportEnd = rpcSrc.indexOf("async getKontrakReviewInfoDashboard(", exportStart);
    assert.ok(exportStart > 0 && exportEnd > exportStart);
    const exportSlice = rpcSrc.slice(exportStart, exportEnd);
    assert.doesNotMatch(exportSlice, /docs\.google\.com\/viewer/i);

    const gasKontrak = fs.readFileSync(path.join(REPO_ROOT, "Kontrakgenerator.txt"), "utf8");
    assert.match(gasKontrak, /function exportKontrakReviewToGoogleSpreadsheet_GAS\(/);
    assert.match(gasKontrak, /SpreadsheetApp\.create\(/);
    assert.match(gasKontrak, /setNumberFormat\('@'\)/);
    assert.match(gasKontrak, /DriveApp\.Access\.ANYONE_WITH_LINK/);
    assert.match(gasKontrak, /Hasil Penilaian/);
    assert.match(gasKontrak, /Evaluasi Atasan Langsung/);
    assert.match(gasKontrak, /Sasaran Kinerja Pegawai \(SKP\)/);
  });

  it("buildKontrakReviewInfoDashboardData & computeKontrakReviewInfoMetrics menghitung 4 metrik akurat tanpa hitung ganda dan merespons 3 filter", () => {
    const { buildKontrakReviewInfoDashboardData, computeKontrakReviewInfoMetrics } = rpcHandler._internals;

    const sampleEmployees = [
      // Duplikat NIP yang sama wajib hanya dihitung 1x
      { nip: "200101012024011001", nama_lengkap: "Tendik Penuh 1", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "200101012024011001", nama_lengkap: "Tendik Penuh 1 Dup", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "200101012024011002", nama_lengkap: "Tendik Paruh 1", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Paruh Waktu" },
      { nip: "200101012024011003", nama_lengkap: "Tendik Penghargaan 1", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Tenaga Kontrak Penghargaan" },
      { nip: "198501012024011004", nama_lengkap: "Dosen Prof 1", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional" },
      { nip: "198501012024011005", nama_lengkap: "Dosen Penghargaan 1", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Kontrak Penghargaan" },
      // PNS tidak boleh masuk hitungan pegawai kontrak
      { nip: "197501012000011006", nama_lengkap: "PNS Bukan Kontrak", jenis_peg: "Dosen", status_kepegawaian: "PNS" }
    ];

    const sampleUsulan = [
      // 2026 - Tendik Penuh Waktu - Sudah dinilai (via arrow projection eval_total_skor)
      {
        id: "u1",
        nip: "200101012024011001",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Kontrak Penuh Waktu",
        status: "validated_by_atasan",
        eval_total_skor: "18"
      },
      // 2026 - Tendik Paruh Waktu - Belum dinilai
      {
        id: "u2",
        nip: "200101012024011002",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Kontrak Paruh Waktu",
        status: "submitted_to_atasan",
        eval_total_skor: null
      },
      // 2026 - Dosen Tenaga Profesional - Sudah dinilai
      {
        id: "u3",
        nip: "198501012024011004",
        tahun: "2026",
        layanan: "Kontrak Dosen",
        sub_menu: "Tenaga Profesional",
        status: "evaluated_extend",
        eval_kriteria: [3, 2, 3, 2, 3, 2, 3]
      },
      // 2025 - Dosen Tenaga Kontrak Penghargaan - Belum dinilai
      {
        id: "u4",
        nip: "198501012024011005",
        fd_tahun: "2025",
        layanan: "Kontrak Dosen",
        sub_menu: "Tenaga Kontrak Penghargaan",
        status: "Diajukan"
      },
      // Ditolak -> wajib dikeluarkan
      {
        id: "u5",
        nip: "200101012024011003",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Tenaga Kontrak Penghargaan",
        status: "Ditolak"
      },
      // Direct Buat Kontrak Admin -> wajib dikeluarkan (identik dengan Review Usulan Unit)
      {
        id: "u6",
        nip: "200101012024011003",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Tenaga Kontrak Penghargaan",
        status: "Selesai",
        perjanjian_dibuat: true,
        nama_pengaju: "Admin Langsung",
        diproses_oleh_nip: "19800101",
        diajukan_oleh_nip: "19800101"
      }
    ];

    const payload = buildKontrakReviewInfoDashboardData(sampleEmployees, sampleUsulan, new Date("2026-12-18T03:00:00Z"));
    assert.equal(payload.success, true);
    assert.deepEqual(payload.filters.tahunUsulan, ["Semua", "2026", "2025"]);

    // 1. Semua filter
    const allM = computeKontrakReviewInfoMetrics(payload, { jenisPegawai: "Semua", statusKepegawaian: "Semua", tahun: "Semua" });
    assert.equal(allM.jumlahSemuaPegawaiKontrak, 5);
    assert.equal(allM.jumlahUsulanMasuk, 4);
    assert.equal(allM.usulanSudahDinilai, 2);
    assert.equal(allM.usulanBelumDinilai, 2);
    assert.equal(allM.usulanSudahDinilai + allM.usulanBelumDinilai, allM.jumlahUsulanMasuk);

    // 2. Filter Jenis Pegawai = Dosen
    const dosenM = computeKontrakReviewInfoMetrics(payload, { jenisPegawai: "Dosen", statusKepegawaian: "Semua", tahun: "Semua" });
    assert.equal(dosenM.jumlahSemuaPegawaiKontrak, 2);
    assert.equal(dosenM.jumlahUsulanMasuk, 2);
    assert.equal(dosenM.usulanSudahDinilai, 1);
    assert.equal(dosenM.usulanBelumDinilai, 1);

    // 3. Filter Tahun Usulan = 2026 (pegawai kontrak tetap pool aktif Data Utama = 5, usulan khusus 2026 = 3)
    const y2026M = computeKontrakReviewInfoMetrics(payload, { jenisPegawai: "Semua", statusKepegawaian: "Semua", tahun: "2026" });
    assert.equal(y2026M.jumlahSemuaPegawaiKontrak, 5);
    assert.equal(y2026M.jumlahUsulanMasuk, 3);
    assert.equal(y2026M.usulanSudahDinilai, 2);
    assert.equal(y2026M.usulanBelumDinilai, 1);

    // 4. Filter kombinasi 3 dimensi: Dosen + Tenaga Profesional + 2026
    const comboM = computeKontrakReviewInfoMetrics(payload, {
      jenisPegawai: "Dosen",
      statusKepegawaian: "Tenaga Profesional",
      tahun: "2026"
    });
    assert.equal(comboM.jumlahSemuaPegawaiKontrak, 1);
    assert.equal(comboM.jumlahUsulanMasuk, 1);
    assert.equal(comboM.usulanSudahDinilai, 1);
    assert.equal(comboM.usulanBelumDinilai, 0);
    assert.equal(comboM.persenDinilai, 100);
  });

  it("getKontrakReviewInfoDashboard tidak memilih kolom created_at pada usulan_kontrak dan memiliki fallback select('*')", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const infoStart = rpcSrc.indexOf("async getKontrakReviewInfoDashboard(");
    const infoEnd = rpcSrc.indexOf("async adminSetKunciPenilaianAtasan(", infoStart);
    assert.ok(infoStart > 0 && infoEnd > infoStart);
    const infoSlice = rpcSrc.slice(infoStart, infoEnd);
    assert.doesNotMatch(infoSlice, /\bcreated_at\b/);
    assert.match(infoSlice, /paginateQuery\('\*'\)/);
  });

  it("RPC getKontrakReviewInfoDashboard menolak akun normal dan user (khusus admin & super_admin)", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199501012020011001", nama: "Pegawai" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator" }, "user", null);

    for (const tok of [normalToken, userToken]) {
      const res = createMockRes();
      await rpcHandler({ method: "POST", body: { method: "getKontrakReviewInfoDashboard", params: [tok] } }, res);
      assert.equal(res.body.success, false);
      assert.match(String(res.body.message || ""), /tidak memiliki hak akses/i);
    }
  });

  it("UI tombol Info berada di samping tombol Spreadsheet, modal Info ter-generate, dan kalkulasi client sinkron", () => {
    const viewKontrakHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const legacyModalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");

    // Tombol Info berada tepat sesudah tombol Spreadsheet
    const sheetBtnIdx = viewKontrakHtml.indexOf('id="btnEksporSpreadsheetReviewKontrak"');
    const infoBtnIdx = viewKontrakHtml.indexOf('id="btnInfoDashboardReviewKontrak"');
    const bulkBtnIdx = viewKontrakHtml.indexOf('id="btnBulkGenerateEvaluasiKontrak"');
    assert.ok(sheetBtnIdx > 0 && infoBtnIdx > sheetBtnIdx && bulkBtnIdx > infoBtnIdx);

    // Modal Info Dashboard & 3 dropdown filter ada di legacy-modals.html
    assert.match(legacyModalsHtml, /id="kontrakReviewInfoModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.match(legacyModalsHtml, /id="kontrakInfoFilterJenisPegawai"/);
    assert.match(legacyModalsHtml, /id="kontrakInfoFilterStatusKepegawaian"/);
    assert.match(legacyModalsHtml, /id="kontrakInfoFilterTahun"/);

    // Evaluasi fungsi client computeKontrakReviewInfoMetricsClient_ & isNativeGoogleSpreadsheetUrlClient_
    const urlFnStart = clientJs.indexOf("function isNativeGoogleSpreadsheetUrlClient_(");
    const urlFnEnd = clientJs.indexOf("function openKontrakReviewSpreadsheetModal_(", urlFnStart);
    const metricsFnStart = clientJs.indexOf("function computeKontrakReviewInfoMetricsClient_(");
    const metricsFnEnd = clientJs.indexOf("function onKontrakInfoModalKeydown_(", metricsFnStart);
    assert.ok(urlFnStart > 0 && urlFnEnd > urlFnStart);
    assert.ok(metricsFnStart > 0 && metricsFnEnd > metricsFnStart);

    const ctx = {};
    vm.runInNewContext(
      `${clientJs.slice(urlFnStart, urlFnEnd)}\n${clientJs.slice(metricsFnStart, metricsFnEnd)}\nthis.isNative = isNativeGoogleSpreadsheetUrlClient_; this.calc = computeKontrakReviewInfoMetricsClient_;`,
      ctx
    );

    assert.equal(ctx.isNative("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit"), true);
    assert.equal(ctx.isNative("https://docs.google.com/viewer?url=https%3A%2F%2Ffoo.supabase.co%2Fbar.xlsx"), false);

    const clientResult = ctx.calc(
      {
        pegawaiKontrakBuckets: [
          { jenis_pegawai: "Dosen", status_kepegawaian: "Tenaga Profesional", count: 10 },
          { jenis_pegawai: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", count: 25 }
        ],
        usulanBuckets: [
          { tahun: "2026", jenis_pegawai: "Dosen", status_kepegawaian: "Tenaga Profesional", total: 8, sudah_dinilai: 5, belum_dinilai: 3 },
          { tahun: "2025", jenis_pegawai: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", total: 20, sudah_dinilai: 20, belum_dinilai: 0 }
        ]
      },
      { jenisPegawai: "Dosen", statusKepegawaian: "Tenaga Profesional", tahun: "2026" }
    );
    assert.equal(clientResult.jumlahSemuaPegawaiKontrak, 10);
    assert.equal(clientResult.jumlahUsulanMasuk, 8);
    assert.equal(clientResult.usulanSudahDinilai, 5);
    assert.equal(clientResult.usulanBelumDinilai, 3);
    assert.equal(clientResult.persenDinilai, 63);
    assert.equal(clientResult.persenPengusulan, 80);
  });
});
