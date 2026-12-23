"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const XLSX = require("xlsx");
const PizZip = require("pizzip");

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

describe("Kontrak Review Export (Excel & Spreadsheet), Filter Review Bawahan Admin & Nota Dinas {{unit_es_ii}}", () => {
  it("buildKontrakReviewExportFilename membentuk nama kontrak_review_usulan_unit_<tgl_ekspor>", () => {
    const { buildKontrakReviewExportFilename } = rpcHandler._internals;
    const sampleDate = new Date("2026-12-17T03:00:00.000Z"); // 10:00 WIB -> 2026-12-17
    assert.equal(buildKontrakReviewExportFilename("xlsx", sampleDate), "kontrak_review_usulan_unit_2026-12-17.xlsx");
    assert.equal(buildKontrakReviewExportFilename("", sampleDate), "kontrak_review_usulan_unit_2026-12-17");
  });

  it("buildKontrakReviewExportRows & buildKontrakReviewExcelBuffer menyusun 11 kolom utama + No. (termasuk Hasil Penilaian & link Evaluasi/SKP), status Sudah/Belum Dinilai, dan NIP bertipe teks", () => {
    const {
      buildKontrakReviewExportRows,
      buildKontrakReviewExcelBuffer,
      buildKontrakReviewTsvText,
      KONTRAK_REVIEW_EXPORT_HEADERS
    } = rpcHandler._internals;

    assert.deepEqual(KONTRAK_REVIEW_EXPORT_HEADERS, [
      "No.",
      "Nama Lengkap",
      "NIP/NPPU/NUPK",
      "Unit Kerja Es. II",
      "Jenis Pegawai",
      "Status Kepegawaian",
      "Umur",
      "Nama Atasan Langsung",
      "Status Penilaian",
      "Hasil Penilaian",
      "Evaluasi Atasan Langsung",
      "Sasaran Kinerja Pegawai (SKP)"
    ]);

    const evalLinkBudi = "https://docs.google.com/document/d/1EvalBudi123456789/edit";
    const skpLinkBudi = "https://drive.google.com/file/d/1SkpBudi987654321/view";
    const rows = [
      {
        id: "u1",
        nip: "199508100225011002",
        nama: "Budi Santoso",
        unit: "Fakultas Teknik",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        status: "validated_by_atasan",
        evaluasi_doc_url: evalLinkBudi,
        evaluasi_data: { kriteria: [2, 3, 2, 2, 2, 2, 3], total_skor: 16 },
        skp_data: { skp_file_url: skpLinkBudi },
        atasan_nama: "Dr. Ir. Dekan FT"
      },
      {
        id: "u2",
        nip: "198801010225011009",
        nama: "Andi Pratama",
        unit: "Direktorat Akademik",
        tahun: "2026",
        layanan: "Kontrak Dosen",
        status: "submitted_to_atasan",
        evaluasi_data: { evaluasi_doc_url: "javascript:alert(1)" },
        skp_data: { skp_file_url: "javascript:alert(2)" },
        atasan_nama: "Prof. Direktur Akademik"
      },
      {
        id: "u3",
        nip: "199205120225011007",
        nama: "Citra Tidak Lolos",
        unit: "Sekolah Vokasi",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        status: "evaluated_not_renewed",
        evaluasi_data: { kriteria: [1, 2, 2, 2, 2, 2, 2], total_skor: 13, rekomendasi: "Tidak Direkomendasikan" },
        atasan_nama: "Dr. Dekan SV"
      }
    ];

    const empMetaMap = new Map([
      ["199508100225011002", { nama_lengkap: "Budi Santoso", unit_es_ii: "Fakultas Teknik", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", tgl_lhr: "1995-08-10" }],
      ["198801010225011009", { nama_lengkap: "Andi Pratama", unit_es_ii: "Direktorat Akademik", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional", tgl_lhr: "1988-01-01" }],
      ["199205120225011007", { nama_lengkap: "Citra Tidak Lolos", unit_es_ii: "Sekolah Vokasi", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Paruh Waktu", tgl_lhr: "1992-05-12" }]
    ]);

    const atasanMap = new Map([
      [0, { nama: "Dr. Ir. Dekan FT", nip: "197001011995011001" }],
      [1, { nama: "Prof. Direktur Akademik", nip: "196801011994011001" }],
      [2, { nama: "Dr. Dekan SV", nip: "197101011996011001" }]
    ]);

    const exported = buildKontrakReviewExportRows(rows, empMetaMap, atasanMap, { tahun: "2026" });
    assert.equal(exported.length, 3);

    // Urut berdasarkan Unit Kerja Es. II (Direktorat Akademik -> Fakultas Teknik -> Sekolah Vokasi)
    assert.equal(exported[0].nama_lengkap, "Andi Pratama");
    assert.equal(exported[0].unit_es_ii, "Direktorat Akademik");
    assert.equal(exported[0].jenis_pegawai, "Dosen");
    assert.equal(exported[0].status_kepegawaian, "Tenaga Profesional");
    assert.match(exported[0].umur, /\d+ tahun, \d+ bulan, \d+ hari/);
    assert.equal(exported[0].nama_atasan_langsung, "Prof. Direktur Akademik");
    assert.equal(exported[0].status_penilaian, "Belum Dinilai");
    assert.equal(exported[0].hasil_penilaian, "-");
    assert.equal(exported[0].link_evaluasi_atasan, "-");
    assert.equal(exported[0].link_skp, "-");

    assert.equal(exported[1].nama_lengkap, "Budi Santoso");
    assert.equal(exported[1].unit_es_ii, "Fakultas Teknik");
    assert.equal(exported[1].status_penilaian, "Sudah Dinilai");
    assert.equal(exported[1].hasil_penilaian, "Direkomendasikan");
    assert.equal(exported[1].link_evaluasi_atasan, evalLinkBudi);
    assert.equal(exported[1].link_skp, skpLinkBudi);

    assert.equal(exported[2].nama_lengkap, "Citra Tidak Lolos");
    assert.equal(exported[2].status_penilaian, "Sudah Dinilai");
    assert.equal(exported[2].hasil_penilaian, "Tidak Direkomendasikan");

    // Verifikasi workbook .xlsx valid, NIP bertipe string, kolom J Hasil Penilaian, dan kolom K/L link klik langsung
    const buf = buildKontrakReviewExcelBuffer(exported, { baseName: "kontrak_review_usulan_unit_2026-12-17" });
    assert.ok(Buffer.isBuffer(buf) && buf.length > 500);
    const wb = XLSX.read(buf, { type: "buffer" });
    assert.deepEqual(wb.SheetNames, ["Review Usulan Unit", "Ringkasan"]);
    const ws = wb.Sheets["Review Usulan Unit"];
    assert.equal(ws.C2.t, "s");
    assert.equal(ws.C2.v, "198801010225011009");
    assert.equal(ws.I2.v, "Belum Dinilai");
    assert.equal(ws.J2.v, "-");
    assert.equal(ws.K2.v, "-");
    assert.equal(ws.K2.l, undefined);
    assert.equal(ws.L2.v, "-");
    assert.equal(ws.I3.v, "Sudah Dinilai");
    assert.equal(ws.J3.v, "Direkomendasikan");
    assert.equal(ws.K3.v, evalLinkBudi);
    assert.equal(ws.K3.l.Target, evalLinkBudi);
    assert.equal(ws.L3.v, skpLinkBudi);
    assert.equal(ws.L3.l.Target, skpLinkBudi);
    assert.equal(ws.I4.v, "Sudah Dinilai");
    assert.equal(ws.J4.v, "Tidak Direkomendasikan");
    assert.equal(ws["!autofilter"].ref, "A1:L4");

    const tsv = buildKontrakReviewTsvText(exported);
    assert.match(tsv, /Status Penilaian\tHasil Penilaian\tEvaluasi Atasan Langsung\tSasaran Kinerja Pegawai \(SKP\)/);
    assert.match(tsv, /Direkomendasikan/);
    assert.match(tsv, /Tidak Direkomendasikan/);
    assert.ok(tsv.includes(evalLinkBudi));
    assert.ok(tsv.includes(skpLinkBudi));
  });

  it("RPC exportReviewUsulanKontrak menolak akun normal dan user (hanya admin & super_admin)", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199501012020011001", nama: "Pegawai" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator" }, "user", null);

    for (const [token, fmt] of [[normalToken, "excel"], [normalToken, "spreadsheet"], [userToken, "excel"], [userToken, "spreadsheet"]]) {
      const res = createMockRes();
      await rpcHandler({ method: "POST", body: { method: "exportReviewUsulanKontrak", params: [token, fmt, {}] } }, res);
      assert.equal(res.body.success, false);
      assert.match(String(res.body.message || ""), /tidak memiliki hak akses/i);
    }
  });

  it("buildNotaDinasReviewDataContext mengisi {{unit_es_ii}}, mengambil nama_lengkap dari data_utama, mengurutkan Unit Kerja Es. II lalu Dosen dulu, dan polishNotaDinasDocxBuffer mendukung tabel 7 kolom", () => {
    const { buildNotaDinasReviewDataContext, polishNotaDinasDocxBuffer } = rpcHandler._internals;
    const metaMap = new Map([
      ["199001", { nama_lengkap: "Dr. Rina, S.H., M.H.", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional", unit_es_ii: "Fakultas Hukum" }],
      ["199002", { nama_lengkap: "Agus Staf, S.E.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "DOSDM" }],
      ["199003", { nama_lengkap: "Bambang Tendik, S.H.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "Fakultas Hukum" }]
    ]);
    const ctx = buildNotaDinasReviewDataContext([
      { nip: "199003", nama: "Bambang", unit: "Fakultas Hukum", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 2, 2, 2, 2, 2, 2], total_skor: 14 } },
      { nip: "199001", nama: "Rina", unit: "Fakultas Hukum", layanan: "Kontrak Dosen", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 3, 2, 3, 2, 2, 3], total_skor: 17 } },
      { nip: "199002", nama: "Agus", unit: "", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 2, 2, 2, 2, 2, 2], total_skor: 14 } }
    ], "2026", metaMap);

    // Urutan: DOSDM dahulu, lalu Fakultas Hukum (Dosen Dr. Rina sebelum Tendik Bambang); nama_lengkap dari data_utama
    assert.deepEqual(
      ctx.daftar_kontrak.map(r => [r.unit_es_ii, r.jenis_peg, r.nama_lengkap]),
      [
        ["DOSDM", "Tenaga Kependidikan", "Agus Staf, S.E."],
        ["Fakultas Hukum", "Dosen", "Dr. Rina, S.H., M.H."],
        ["Fakultas Hukum", "Tenaga Kependidikan", "Bambang Tendik, S.H."]
      ]
    );

    // Uji 7 kolom dengan Unit Kerja pada polishNotaDinasDocxBuffer
    const zip = new PizZip();
    const cells7 = ["No.", "Nama", "NUPK", "Jenis Pegawai", "Status Kepegawaian", "Unit Kerja", "Rekomendasi"]
      .map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
    const data7 = ["1", "Dr. Rina", "199001", "Dosen", "Tenaga Profesional", "Fakultas Hukum", "Direkomendasikan"]
      .map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
    const grid7 = Array(7).fill('<w:gridCol w:w="1337.14"/>').join("");
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/></w:tblPr><w:tblGrid>${grid7}</w:tblGrid><w:tr>${cells7}</w:tr><w:tr>${data7}</w:tr></w:tbl></w:body></w:document>`);

    const outBuf = polishNotaDinasDocxBuffer(zip.generate({ type: "nodebuffer" }));
    const outXml = new PizZip(outBuf).file("word/document.xml").asText();
    assert.ok(outXml.includes('<w:gridCol w:w="460"/><w:gridCol w:w="1780"/><w:gridCol w:w="1520"/><w:gridCol w:w="1080"/><w:gridCol w:w="1300"/><w:gridCol w:w="1580"/><w:gridCol w:w="1640"/>'));
    assert.ok(outXml.includes("<w:tblHeader/>"));
  });

  it("Client filterAndSortKontrakAtasanList_ menyortir per Unit Es. II dan memfilter nama/NIP, sementara UI Review Bawahan membatasi filter bar hanya untuk Admin/Super Admin", () => {
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const viewKontrakHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");

    const fnStart = clientJs.indexOf("function filterAndSortKontrakAtasanList_(");
    const fnEnd = clientJs.indexOf("function populateKontrakAtasanUnitFilterOptions_(");
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const ctx = {};
    vm.runInNewContext(`${clientJs.slice(fnStart, fnEnd)}\nthis.fn = filterAndSortKontrakAtasanList_;`, ctx);

    const sample = [
      { nama: "Zaki", nip: "1003", unit: "Sekolah Pascasarjana" },
      { nama: "Budi", nip: "1001", unit: "Fakultas Teknik" },
      { nama: "Andi", nip: "1002", unit: "Fakultas Kedokteran" },
      { nama: "Citra", nip: "1004", unit: "Fakultas Kedokteran" }
    ];

    const sortedUnitAsc = Array.from(ctx.fn(sample, { sortMode: "unit_asc" })).map(x => `${x.unit}:${x.nama}`);
    assert.deepEqual(sortedUnitAsc, [
      "Fakultas Kedokteran:Andi",
      "Fakultas Kedokteran:Citra",
      "Fakultas Teknik:Budi",
      "Sekolah Pascasarjana:Zaki"
    ]);

    const filteredUnitAndName = Array.from(ctx.fn(sample, { unit: "Fakultas Kedokteran", query: "cit", sortMode: "unit_asc" }));
    assert.equal(filteredUnitAndName.length, 1);
    assert.equal(filteredUnitAndName[0].nama, "Citra");

    // Pastikan tombol ekspor ada di Review Usulan Unit dan filter bar Review Bawahan tersembunyi default (khusus admin/super_admin)
    assert.match(viewKontrakHtml, /id="btnEksporExcelReviewKontrak"/);
    assert.match(viewKontrakHtml, /id="btnEksporSpreadsheetReviewKontrak"/);
    assert.match(viewKontrakHtml, /id="kontrakAtasanAdminFilterBar"[^>]*style="display:none;"/);
    assert.match(viewKontrakHtml, /id="kontrakAtasanSearchNama"/);
    assert.match(viewKontrakHtml, /id="kontrakAtasanFilterUnit"/);
    assert.match(viewKontrakHtml, /id="kontrakAtasanSortMode"/);
    assert.match(clientJs, /const isAdmin = \(SESSION\.user\?\.role === 'admin' \|\| SESSION\.user\?\.role === 'super_admin'\);[\s\S]{0,400}if \(isAdmin\) \{[\s\S]{0,250}filterBar\.style\.display = 'flex';[\s\S]{0,120}\} else \{[\s\S]{0,120}filterBar\.style\.display = 'none';/);
  });

  it("parseBirthDateStrict & fetchEmployeeReviewMetaMapByNips menangani format tanggal lahir beragam, NIP berspasi/duplikat, dan fallback nama (drg. Devi Farida Utami, Sp.BM(K))", async () => {
    const {
      parseBirthDateStrict,
      extractCoreEmployeeNameForLookup,
      buildEmployeeNameHintsMap,
      fetchEmployeeReviewMetaMapByNips,
      resolveEmployeeReviewMetaFromMap
    } = rpcHandler._internals;

    // 1. Format tanggal lahir beragam (11 Desember 1970)
    const expectedDec11 = { year: 1970, month: 12, day: 11 };
    for (const rawDate of [
      "1970-12-11",
      "1970/12/11",
      "19701211",
      "11-12-1970",
      "11/12/1970 00:00:00",
      "11/12/70",
      "11-Des-1970",
      "11-Desember-1970",
      "11-Dec-70",
      "Semarang, 11 Desember 1970",
      "'1970-12-11",
      "Desember 11, 1970",
      "25913" // Excel serial untuk 1970-12-11
    ]) {
      assert.deepEqual(parseBirthDateStrict(rawDate), expectedDec11, `Gagal parse format tgl_lhr: ${rawDate}`);
    }
    assert.deepEqual(parseBirthDateStrict("12/25/1970"), { year: 1970, month: 12, day: 25 });

    // 2. Ekstraksi nama inti tanpa gelar depan/belakang
    assert.equal(extractCoreEmployeeNameForLookup("drg. Devi Farida Utami, Sp.BM(K)"), "Devi Farida Utami");
    assert.equal(extractCoreEmployeeNameForLookup("Prof. Dr. dr. Bambang Satoto, Sp.Rad(K)"), "Bambang Satoto");

    // 3. Mock DB: duplikat NIP (baris 2 tgl_lhr kosong tidak menimpa baris 1), NIP berspasi trailing, dan fallback nama inti
    const mockDbRows = [
      // Duplikat NIP: baris 1 punya tgl_lhr, baris 2 kosong
      { nip: "199508100225011002", nama_lengkap: "Budi Santoso", tgl_lhr: "1995-08-10", unit_es_ii: "FT" },
      { nip: "199508100225011002", nama_lengkap: "Budi Santoso", tgl_lhr: "", unit_es_ii: "FT" },
      // NIP dengan spasi trailing (tidak cocok exact .in)
      { nip: "198911150119112001 ", nama_lengkap: "Brigitta Natania", tgl_lhr: "15-Nov-1989", unit_es_ii: "Fakultas Kedokteran" },
      // NIP berbeda di data_utama (mis. format NUPK / NIP lama), namun nama_lengkap & unit cocok
      { nip: "H.7.19701211999900", nama_lengkap: "drg. Devi Farida Utami, Sp.BM(K)", tgl_lhr: "11 Desember 1970", unit_es_ii: "Fakultas Kedokteran" }
    ];

    const makeMockDb = () => ({
      from() {
        return {
          select() {
            return {
              async in(col, vals) {
                const set = new Set(vals);
                return { data: mockDbRows.filter(r => set.has(r[col])), error: null };
              },
              or(expr) {
                const clauses = String(expr || "").split(",").map(s => s.trim());
                const matched = mockDbRows.filter(row => clauses.some(cl => {
                  const m = cl.match(/^([a-z0-9_]+)\.ilike\.%(.*)%$/i);
                  if (!m) return false;
                  return String(row[m[1]] || "").toLowerCase().includes(m[2].toLowerCase());
                }));
                const promise = Promise.resolve({ data: matched, error: null });
                promise.limit = async (n) => ({ data: matched.slice(0, n), error: null });
                return promise;
              }
            };
          }
        };
      }
    });

    const hints = buildEmployeeNameHintsMap([
      { nip: "199508100225011002", nama: "Budi Santoso", unit: "FT" },
      { nip: "198911150119112001", nama: "Brigitta Natania", unit: "Fakultas Kedokteran" },
      { nip: "197012111999032001", nama: "drg. Devi Farida Utami, Sp.BM(K)", unit: "Fakultas Kedokteran" }
    ]);

    const metaMap = await fetchEmployeeReviewMetaMapByNips(
      makeMockDb(),
      ["199508100225011002", "198911150119112001", "197012111999032001"],
      { nameHintsByNip: hints }
    );

    assert.equal(resolveEmployeeReviewMetaFromMap(metaMap, "199508100225011002").tgl_lhr, "1995-08-10");
    assert.equal(resolveEmployeeReviewMetaFromMap(metaMap, "198911150119112001").tgl_lhr, "15-Nov-1989");
    assert.equal(resolveEmployeeReviewMetaFromMap(metaMap, "197012111999032001").tgl_lhr, "11 Desember 1970");
  });

  it("resolveKontrakExportDocLinks memprioritaskan tautan Google Drive/Docs, membaca fallback evaluasi_data.skp_file_url, dan syncDocxBufferToGoogleDriveViaGas menyinkronkan .docx ke GDrive", async () => {
    const {
      isGoogleDriveOrDocsUrl,
      resolveKontrakExportDocLinks,
      syncDocxBufferToGoogleDriveViaGas
    } = rpcHandler._internals;

    assert.equal(isGoogleDriveOrDocsUrl("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr/edit"), true);
    assert.equal(isGoogleDriveOrDocsUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view"), true);
    assert.equal(isGoogleDriveOrDocsUrl("https://docs.google.com/viewer?url=https%3A%2F%2Ffoo.supabase.co%2Fskp.docx"), false);
    assert.equal(isGoogleDriveOrDocsUrl("https://example.supabase.co/storage/v1/object/public/lampiran-usulan/skp.docx"), false);

    // Prioritaskan Google Docs/Drive dibanding Supabase .docx dan baca ed.skp_file_url bila kolom top-level kosong
    const links = resolveKontrakExportDocLinks(
      {
        evaluasi_doc_url: "https://example.supabase.co/storage/v1/object/public/lampiran-usulan/eval.docx",
        skp_file_url: ""
      },
      {
        gdocsUrl: "https://docs.google.com/document/d/1EvalGDocPriority12345/edit",
        skp_file_url: "https://docs.google.com/document/d/1SkpFromEvalData67890/edit"
      },
      {},
      {}
    );
    assert.equal(links.link_evaluasi_atasan, "https://docs.google.com/document/d/1EvalGDocPriority12345/edit");
    assert.equal(links.link_skp, "https://docs.google.com/document/d/1SkpFromEvalData67890/edit");

    // Uji syncDocxBufferToGoogleDriveViaGas (menggunakan GAS convertDocxBase64ToGoogleDoc)
    const prevGasUrl = process.env.GOOGLE_SCRIPT_URL;
    process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbMockSync/exec";
    try {
      let sentBody = null;
      const syncedUrl = await syncDocxBufferToGoogleDriveViaGas(
        Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.alloc(120, 65)]),
        "SKP_Brigitta_2027.docx",
        { nip: "19800101", nama: "Admin" },
        "kontrak",
        async (_url, init) => {
          sentBody = JSON.parse(init.body);
          return {
            status: 200,
            text: async () => JSON.stringify({
              success: true,
              viewUrl: "https://docs.google.com/document/d/1SyncedSkpGDoc123456/edit"
            })
          };
        }
      );
      assert.equal(sentBody.method, "convertDocxBase64ToGoogleDoc");
      assert.equal(sentBody.params[0], "SKP_Brigitta_2027");
      assert.equal(syncedUrl, "https://docs.google.com/document/d/1SyncedSkpGDoc123456/edit");
    } finally {
      if (prevGasUrl === undefined) delete process.env.GOOGLE_SCRIPT_URL;
      else process.env.GOOGLE_SCRIPT_URL = prevGasUrl;
    }

    // Pastikan jalur .docx pada simpanDanGenerateEvaluasiTkk, generateSkpTendik, dan exportReviewUsulanKontrak terhubung ke syncDocxBufferToGoogleDriveViaGas
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const matches = rpcSrc.match(/syncDocxBufferToGoogleDriveViaGas\(/g) || [];
    assert.ok(matches.length >= 4, `syncDocxBufferToGoogleDriveViaGas harus terhubung di evaluasi, SKP docx/fallback, dan ekspor (ditemukan ${matches.length})`);
  });
});
