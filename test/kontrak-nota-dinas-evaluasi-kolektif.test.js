"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PizZip = require("pizzip");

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

describe("Optimasi Tombol Buat Surat Nota Dinas & Generate Evaluasi Kinerja Kolektif (Review Usulan Unit)", () => {
  it("generateEvaluasiKolektifDocxBuffer menghasilkan ZIP/DOCX valid tanpa entitas HTML &bull;, aman XML control chars, dan warna rekomendasi akurat", () => {
    const { generateEvaluasiKolektifDocxBuffer } = rpcHandler._internals;

    const buf = generateEvaluasiKolektifDocxBuffer(
      [
        {
          nama: "Ani & Budi <Test>\u0007",
          nip: "199501012020011001",
          unit: "DOSDM",
          jabatan: "Pengadministrasi Umum",
          status_kepegawaian: "Kontrak Penuh Waktu",
          tahun_evaluasi: "2026",
          nomor_surat: "001/EVAL/2026",
          tgl_buat: "12 Desember 2026",
          atasan_langsung: "Mona Martinasari, S.T., M.M.",
          nip_atasan_langsung: "H.7.198705102021042001",
          orientasi_pelayanan: 3,
          inisiatif_kerja: 3,
          komitmen: 3,
          kerjasama: 3,
          kehadiran: 3,
          disiplin: 3,
          hasil_kerja: 3,
          total_skor: 21,
          is_lolos: true,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        },
        {
          nama: "Candra Gagal",
          nip: "199601012020011002",
          unit: "DOSDM",
          jabatan: "Teknisi",
          status_kepegawaian: "Kontrak Paruh Waktu",
          tahun_evaluasi: "2026",
          total_skor: 15,
          is_lolos: false,
          rekomendasi: "Tidak Direkomendasikan",
        },
      ],
      "2026",
      "DOSDM & Umum"
    );

    assert.ok(Buffer.isBuffer(buf) && buf.length > 500);
    assert.strictEqual(buf[0], 0x50); // 'P'
    assert.strictEqual(buf[1], 0x4b); // 'K'

    const zip = new PizZip(buf);
    const docXml = zip.file("word/document.xml").asText();
    assert.ok(!docXml.includes("&bull;"), "DOCX XML tidak boleh mengandung entitas HTML &bull; (korup di Word)");
    assert.ok(docXml.includes("&#8226;"), "Bullet harus memakai numeric character reference valid &#8226;");
    assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(docXml), "Control char ilegal harus dibersihkan dari XML");
    assert.ok(docXml.includes("Ani &amp; Budi &lt;Test&gt;"), "Karakter khusus XML harus di-escape");
    assert.ok(docXml.includes('w:val="15803D"'), "Item lolos harus berwarna hijau");
    assert.ok(docXml.includes('w:val="B91C1C"'), "Item tidak lolos (meski skor >= 11 tapi ada nilai 1) harus berwarna merah");
  });

  it("isTendikReviewUsulanForTahun & hasUsulanEvaluasiSelesai menyaring konsisten untuk ringkasan, evaluasi kolektif, dan nota dinas", () => {
    const { isTendikReviewUsulanForTahun, hasUsulanEvaluasiSelesai } = rpcHandler._internals;

    // Tendik valid via tahun langsung
    const tendikValid = {
      nip: "199501012020011001",
      diajukan_oleh_nip: "199501012020011001",
      nama_pengaju: "Pegawai A",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_atasan",
      evaluasi_data: JSON.stringify({ total_skor: 18 }),
    };
    assert.strictEqual(isTendikReviewUsulanForTahun(tendikValid, "2026"), true);
    assert.strictEqual(isTendikReviewUsulanForTahun(tendikValid, "2027"), false);
    assert.strictEqual(hasUsulanEvaluasiSelesai(tendikValid), true);

    // Dosen harus dikecualikan
    const dosenRow = Object.assign({}, tendikValid, { layanan: "Kontrak Dosen" });
    assert.strictEqual(isTendikReviewUsulanForTahun(dosenRow, "2026"), false);

    // Entri buatan manual admin (bukan pengajuan mandiri) harus dikecualikan
    const adminDirectRow = {
      nip: "199501012020011001",
      diajukan_oleh_nip: "198001012005011001",
      diproses_oleh_nip: "198001012005011001",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "Selesai",
    };
    assert.strictEqual(isTendikReviewUsulanForTahun(adminDirectRow, "2026"), false);

    // Fallback tahun dari tanggal_diajukan + belum dievaluasi
    const belumEval = {
      nip: "199901012024011001",
      layanan: "Kontrak Tendik",
      tanggal_diajukan: "2026-11-10T02:00:00.000Z",
      status: "submitted_to_atasan",
      evaluasi_data: {},
    };
    assert.strictEqual(isTendikReviewUsulanForTahun(belumEval, "2026"), true);
    assert.strictEqual(hasUsulanEvaluasiSelesai(belumEval), false);
  });

  it("buildNotaDinasReviewDataContext mengelompokkan 4 kategori status kepegawaian akurat dari data_utama & usulan", () => {
    const { buildNotaDinasReviewDataContext } = rpcHandler._internals;

    const metaMap = new Map([
      ["1001", { nama_lengkap: "Pegawai Penuh", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "DOSDM", jabatan: "Staf" }],
      ["1002", { nama_lengkap: "Pegawai Penghargaan", status_kepegawaian: "Tenaga Kontrak Penghargaan", unit_es_ii: "FH", jabatan: "Arsiparis" }],
      ["1003", { nama_lengkap: "Pegawai Profesional", status_kepegawaian: "Tenaga Profesional", unit_es_ii: "FT", jabatan: "Analis" }],
    ]);

    const rows = [
      {
        nip: "1001",
        nama: "Pegawai Penuh",
        unit: "DOSDM",
        evaluasi_data: {
          orientasi_pelayanan: 3, inisiatif_kerja: 2, komitmen: 3, kerjasama: 2, kehadiran: 3, disiplin: 2, hasil_kerja: 3,
          total_skor: 18,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        },
      },
      {
        nip: "1002",
        nama: "Pegawai Penghargaan",
        unit: "FH",
        evaluasi_data: {
          orientasi_pelayanan: 2, inisiatif_kerja: 2, komitmen: 2, kerjasama: 2, kehadiran: 2, disiplin: 2, hasil_kerja: 2,
          total_skor: 14,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        },
      },
      {
        nip: "1003",
        nama: "Pegawai Profesional",
        unit: "FT",
        evaluasi_data: {
          orientasi_pelayanan: 1, inisiatif_kerja: 2, komitmen: 2, kerjasama: 2, kehadiran: 2, disiplin: 2, hasil_kerja: 2,
          total_skor: 13,
          rekomendasi: "Tidak Direkomendasikan",
        },
      },
    ];

    const ctx = buildNotaDinasReviewDataContext(rows, "2026", metaMap);
    assert.strictEqual(ctx.jumlah_rekomendasi, 2);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_kontrak_penuh_waktu, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_tenaga_kontrak_penghargaan, 1);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi_tenaga_profesional, 1);
    assert.strictEqual(ctx.daftar_kontrak.length, 3);
    assert.strictEqual(ctx.daftar_kontrak[1].status_kepegawaian, "Tenaga Kontrak Penghargaan");
    assert.strictEqual(ctx.daftar_kontrak[0].total_skor, 18);
  });

  it("RPC getRingkasanEvaluasiByTahun, generateEvaluasiKolektif & generateNotaDinasReviewKontrak menegakkan RBAC & validasi tahun", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199501012020011001", nama: "Pegawai" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator" }, "user", null);
    const adminToken = signToken({ nip: "198001012005011001", nama: "Admin SDM" }, "admin", null);

    for (const [method, params] of [
      ["getRingkasanEvaluasiByTahun", [normalToken, "2026", "ALL"]],
      ["getRingkasanEvaluasiByTahun", [userToken, "2026", "ALL"]],
      ["generateEvaluasiKolektif", [normalToken, "2026", "ALL", "docx"]],
      ["generateEvaluasiKolektif", [userToken, "2026", "ALL", "gdocs"]],
      ["generateNotaDinasReviewKontrak", [normalToken, "2026"]],
      ["generateNotaDinasReviewKontrak", [userToken, "2026"]],
    ]) {
      const res = createMockRes();
      await rpcHandler({ method: "POST", body: { method, params } }, res);
      assert.strictEqual(res.body?.success, false);
      assert.match(String(res.body?.message || res.body?.error || ""), /tidak memiliki hak akses/i);
    }

    for (const [method, params] of [
      ["getRingkasanEvaluasiByTahun", [adminToken, "Semua", "ALL"]],
      ["generateEvaluasiKolektif", [adminToken, "", "ALL", "docx"]],
      ["generateNotaDinasReviewKontrak", [adminToken, "Semua"]],
    ]) {
      const res = createMockRes();
      await rpcHandler({ method: "POST", body: { method, params } }, res);
      assert.strictEqual(res.body?.success, false);
      assert.match(String(res.body?.message || ""), /Tahun/i);
    }
  });

  it("Backend bebas N+1/response.json() mentah, dan UI/Client/CSS tersinkron rapi tanpa tombol melebar 100%", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const viewKontrakHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");

    // 1. Backend generateEvaluasiKolektif: pakai batch fetchEmployeeReviewMetaMapByNips (tanpa findEmployeeByNip per baris) & timeout <= 42s
    const evalStart = rpcSrc.indexOf("async generateEvaluasiKolektif(args)");
    const notaStart = rpcSrc.indexOf("async generateNotaDinasReviewKontrak(args)", evalStart);
    const exportStart = rpcSrc.indexOf("async exportUsulanMasukToGoogleDocs(args)", notaStart);
    assert.ok(evalStart > 0 && notaStart > evalStart && exportStart > notaStart);

    const evalSrc = rpcSrc.slice(evalStart, notaStart);
    assert.match(evalSrc, /fetchEmployeeReviewMetaMapByNips/);
    assert.ok(!evalSrc.includes("findEmployeeByNip("), "generateEvaluasiKolektif tidak boleh query N+1 findEmployeeByNip per pegawai");
    assert.match(evalSrc, /42000/);

    // 2. Backend generateNotaDinasReviewKontrak: pakai parseGasResponse + AbortController + dukungan .docx lokal
    const notaSrc = rpcSrc.slice(notaStart, exportStart);
    assert.match(notaSrc, /parseGasResponse\(/);
    assert.match(notaSrc, /AbortController/);
    assert.match(notaSrc, /docxRenderTemplate\(/);
    assert.ok(!notaSrc.includes("await response.json()"), "Tidak boleh memakai response.json() mentah pada respon GAS");

    // 3. UI toolbar: kedua tombol sejajar di .kontrak-review-action-group + modal punya tombol unduh .DOCX
    assert.match(viewKontrakHtml, /class="kontrak-review-action-group"/);
    assert.match(viewKontrakHtml, /id="btnBuatNotaDinasKontrak"/);
    assert.match(viewKontrakHtml, /id="btnBulkGenerateEvaluasiKontrak"/);
    assert.match(modalsHtml, /id="modalNotaDinasDownloadBtn"/);
    assert.match(modalsHtml, /id="modalNotaDinasFallbackNote"/);

    // 4. Tag <div> seimbang pada view-kontrak.html & modals.html
    for (const [name, content] of [["view-kontrak.html", viewKontrakHtml], ["modals.html", modalsHtml]]) {
      const opens = (content.match(/<div\b/gi) || []).length;
      const closes = (content.match(/<\/div>/gi) || []).length;
      assert.strictEqual(opens, closes, `Tag <div> pada ${name} harus seimbang`);
    }

    // 5. Client JS: anti double-click, dedupe unit, fallback base64 DOCX, clipboard guard
    assert.match(clientJs, /function downloadBase64Docx_\(/);
    assert.match(clientJs, /let _bulkEvalInFlight = false;/);
    assert.match(clientJs, /let _notaDinasInFlight = false;/);
    assert.match(clientJs, /function unduhNotaDinasDocx\(\)/);
    assert.match(clientJs, /navigator\.clipboard && typeof navigator\.clipboard\.writeText === 'function'/);

    // 6. CSS: .btn-primary di toolbar & modal memakai width: auto !important
    assert.match(css, /\.kontrak-review-action-group \.btn[\s\S]{0,120}width:\s*auto\s*!important/);
    assert.match(css, /\.btn-nota-dinas\s*\{/);
    assert.match(css, /\.btn-eval-kolektif\s*\{/);
  });
});
