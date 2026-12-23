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

function assertXmlWellFormed(xml, label) {
  const stripped = String(xml || "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  const stack = [];
  const tagRe = /<(\/)?([a-zA-Z0-9:_-]+)(?:\s[^>]*?)?(\/)?>/g;
  let m;
  while ((m = tagRe.exec(stripped)) !== null) {
    const [, isClose, tagName, isSelfClose] = m;
    if (isSelfClose) continue;
    if (isClose) {
      const top = stack.pop();
      assert.strictEqual(top, tagName, `${label}: XML tag mismatch </${tagName}> (expected </${top || "EOF"}>)`);
    } else {
      stack.push(tagName);
    }
  }
  assert.strictEqual(stack.length, 0, `${label}: Unclosed XML tags: ${stack.join(", ")}`);
}

describe("Nota Dinas & Generate Evaluasi Kinerja Kolektif (Dosen + Tenaga Kependidikan + Lampiran SKP)", () => {
  it("generateEvaluasiKolektifDocxBuffer menyertakan Halaman 1 Rekapitulasi + 2 lampiran per pegawai (Evaluasi Kinerja & SKP), urutan Dosen dahulu, XML well-formed tanpa &bull;", () => {
    const { generateEvaluasiKolektifDocxBuffer } = rpcHandler._internals;

    const buf = generateEvaluasiKolektifDocxBuffer(
      [
        {
          nama: "Dr. Ani & Budi <Dosen>\u0007",
          nip: "198001012020011001",
          jenis_peg: "Dosen",
          unit: "Fakultas Teknik",
          jabatan: "Dosen",
          status_kepegawaian: "Tenaga Profesional",
          tahun_evaluasi: "2026",
          nomor_surat: "001/EVAL/2026",
          tgl_buat: "14 Desember 2026",
          atasan_langsung: "Prof. Dekan FT",
          nip_atasan_langsung: "196801011995011001",
          orientasi_pelayanan: 3,
          inisiatif_kerja: 3,
          komitmen: 3,
          kerjasama: 3,
          kehadiran: 3,
          disiplin: 3,
          hasil_kerja: 3,
          has_score_data: true,
          total_skor: 21,
          is_lolos: true,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
          has_skp: true,
          skp: {
            has_skp: true,
            bulan_awal_penilaian: "JANUARI",
            hari_akhir_penilaian: "31",
            bulan_akhir_penilaian: "DESEMBER",
            tahun_penilaian: "2027",
            tgl_buat: "14 Desember 2026",
            nama_lengkap: "Dr. Ani & Budi <Dosen>",
            nip: "198001012020011001",
            pangkat: "Penata",
            golongan: "III/c",
            jabatan: "Dosen",
            unit_es_ii: "Fakultas Teknik",
            nama_lengkap_atasan_langsung: "Prof. Dekan FT",
            nip_atasan_langsung: "196801011995011001",
            hasil_kerja_utama: [
              {
                nama_hasil_kerja_utama: "Publikasi Internasional Q1",
                ukuran_keberhasilan_hasil_kerja_utama: "2 artikel terindeks Scopus",
              },
            ],
            hasil_kerja_tambahan: [
              {
                nama_hasil_kerja_tambahan: "Pengabdian Masyarakat",
                ukuran_keberhasilan_hasil_kerja_tambahan: "1 kegiatan tersertifikasi",
              },
            ],
            ekspektasi_berorientasi_pelayanan: "Responsif membimbing mahasiswa",
            ekspektasi_akuntabel: "Transparan & disiplin",
          },
        },
        {
          nama: "Candra Tendik",
          nip: "199601012020011002",
          jenis_peg: "Tenaga Kependidikan",
          unit: "DOSDM",
          jabatan: "Teknisi",
          status_kepegawaian: "Kontrak Paruh Waktu",
          tahun_evaluasi: "2026",
          has_score_data: true,
          total_skor: 15,
          is_lolos: false,
          rekomendasi: "Tidak Direkomendasikan",
          has_skp: false,
          skp: { has_skp: false },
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
    assertXmlWellFormed(docXml, "EvaluasiKolektif:word/document.xml");

    assert.ok(!docXml.includes("&bull;"), "DOCX XML tidak boleh mengandung entitas HTML &bull;");
    assert.ok(docXml.includes("&#8226;"), "Bullet harus memakai numeric character reference &#8226;");
    assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(docXml), "Control char ilegal harus dibersihkan");
    assert.ok(docXml.includes("Dr. Ani &amp; Budi &lt;Dosen&gt;"), "Karakter khusus XML harus di-escape");
    assert.ok(docXml.includes("JENIS PEGAWAI"), "Halaman 1 Rekapitulasi harus mencantumkan kolom JENIS PEGAWAI");
    assert.ok(docXml.includes("Dosen: 1 &#8226; Tenaga Kependidikan: 1"), "Ringkasan Halaman 1 harus memisahkan jumlah Dosen & Tendik");
    assert.ok(docXml.includes("LAMPIRAN 1.1"), "Lampiran 1.1 Evaluasi Kinerja pegawai pertama harus ada");
    assert.ok(docXml.includes("LAMPIRAN 1.2"), "Lampiran 1.2 SKP pegawai pertama harus ada");
    assert.ok(docXml.includes("LAMPIRAN 2.1"), "Lampiran 2.1 Evaluasi Kinerja pegawai kedua harus ada");
    assert.ok(docXml.includes("LAMPIRAN 2.2"), "Lampiran 2.2 SKP pegawai kedua harus ada");
    assert.ok(docXml.includes("Publikasi Internasional Q1"), "Rencana Hasil Kerja Utama SKP harus ikut tergenerate");
    assert.ok(docXml.includes("PERILAKU KERJA (BerAKHLAK)"), "Tabel Perilaku Kerja BerAKHLAK SKP harus ikut tergenerate");
    assert.ok(docXml.includes("Formulir SKP untuk pegawai ini belum diisi"), "Pegawai tanpa SKP menampilkan catatan fallback rapi");
    assert.ok(docXml.indexOf("Dr. Ani &amp; Budi") < docXml.indexOf("Candra Tendik"), "Urutan Dosen harus sebelum Tendik");
    assert.ok(docXml.includes('w:val="15803D"'), "Item lolos berwarna hijau");
    assert.ok(docXml.includes('w:val="B91C1C"'), "Item tidak lolos berwarna merah");
  });

  it("isKontrakReviewUsulanForTahun mencakup Dosen & Tendik (mengecualikan admin-direct), sementara isTendikReviewUsulanForTahun tetap kompatibel", () => {
    const {
      isKontrakReviewUsulanForTahun,
      isTendikReviewUsulanForTahun,
      classifyKontrakJenisPegawai,
      hasUsulanEvaluasiSelesai,
      hasUsulanSkpData,
    } = rpcHandler._internals;

    const tendikValid = {
      nip: "199501012020011001",
      diajukan_oleh_nip: "199501012020011001",
      nama_pengaju: "Pegawai A",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_atasan",
      evaluasi_data: JSON.stringify({ total_skor: 18 }),
      skp_data: JSON.stringify({ tahun_penilaian: "2027", hasil_kerja_utama: [{ nama_hasil_kerja_utama: "A" }] }),
    };
    assert.strictEqual(isKontrakReviewUsulanForTahun(tendikValid, "2026"), true);
    assert.strictEqual(isKontrakReviewUsulanForTahun(tendikValid, "2027"), false);
    assert.strictEqual(isTendikReviewUsulanForTahun(tendikValid, "2026"), true);
    assert.strictEqual(classifyKontrakJenisPegawai(tendikValid, null), "Tenaga Kependidikan");
    assert.strictEqual(hasUsulanEvaluasiSelesai(tendikValid), true);
    assert.strictEqual(hasUsulanSkpData(tendikValid), true);

    const dosenRow = Object.assign({}, tendikValid, { layanan: "Kontrak Dosen", skp_data: "{}" });
    assert.strictEqual(isKontrakReviewUsulanForTahun(dosenRow, "2026"), true);
    assert.strictEqual(isTendikReviewUsulanForTahun(dosenRow, "2026"), false);
    assert.strictEqual(classifyKontrakJenisPegawai(dosenRow, null), "Dosen");
    assert.strictEqual(hasUsulanSkpData(dosenRow), false);

    const adminDirectRow = {
      nip: "199501012020011001",
      diajukan_oleh_nip: "198001012005011001",
      diproses_oleh_nip: "198001012005011001",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "Selesai",
    };
    assert.strictEqual(isKontrakReviewUsulanForTahun(adminDirectRow, "2026"), false);
    assert.strictEqual(isTendikReviewUsulanForTahun(adminDirectRow, "2026"), false);

    const belumEval = {
      nip: "199901012024011001",
      layanan: "Kontrak Dosen",
      tanggal_diajukan: "2026-11-10T02:00:00.000Z",
      status: "submitted_to_atasan",
      evaluasi_data: {},
    };
    assert.strictEqual(isKontrakReviewUsulanForTahun(belumEval, "2026"), true);
    assert.strictEqual(hasUsulanEvaluasiSelesai(belumEval), false);
  });

  it("buildNotaDinasReviewDataContext memisahkan hitungan Dosen & Tendik, mengambil nama_lengkap dari data_utama, dan mengurutkan Unit Kerja Es. II lalu Dosen terlebih dahulu", () => {
    const { buildNotaDinasReviewDataContext } = rpcHandler._internals;

    const metaMap = new Map([
      ["1001", { nama_lengkap: "Budi Tendik, S.Kom.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "DOSDM", jabatan: "Staf" }],
      ["1002", { nama_lengkap: "Prof. Siti Dosen, S.H., M.H.", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Kontrak Penghargaan", unit_es_ii: "FH", jabatan: "Dosen" }],
      ["1003", { nama_lengkap: "Citra Tendik, S.T.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Tenaga Profesional", unit_es_ii: "FT", jabatan: "Analis" }],
      ["1004", { nama_lengkap: "Dr. Ahmad Dosen, M.Si.", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Paruh Waktu", unit_es_ii: "FT", jabatan: "Dosen" }],
      ["1005", { nama_lengkap: "Dr. Zainal Dosen, M.M.", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "FEB", jabatan: "Dosen" }],
    ]);

    const rows = [
      {
        nip: "1001",
        nama: "Budi Tendik",
        unit: "DOSDM",
        layanan: "Kontrak Tendik",
        status: "validated_by_admin",
        evaluasi_data: {
          orientasi_pelayanan: 3, inisiatif_kerja: 2, komitmen: 3, kerjasama: 2, kehadiran: 3, disiplin: 2, hasil_kerja: 3,
          total_skor: 18,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        },
      },
      {
        nip: "1002",
        nama: "Siti Dosen",
        unit: "FH",
        layanan: "Kontrak Dosen",
        status: "validated_by_atasan",
        evaluasi_data: {
          orientasi_pelayanan: 2, inisiatif_kerja: 2, komitmen: 2, kerjasama: 2, kehadiran: 2, disiplin: 2, hasil_kerja: 2,
          total_skor: 14,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        },
      },
      {
        nip: "1003",
        nama: "Citra Tendik",
        unit: "FT",
        layanan: "Kontrak Tendik",
        status: "evaluated_not_renewed",
        evaluasi_data: {
          orientasi_pelayanan: 1, inisiatif_kerja: 2, komitmen: 2, kerjasama: 2, kehadiran: 2, disiplin: 2, hasil_kerja: 2,
          total_skor: 13,
          rekomendasi: "Tidak Direkomendasikan",
        },
      },
      {
        // Dosen jalur standar (disetujui tanpa skor 7 kriteria) -> tetap dihitung Direkomendasikan & di unit FT tampil sebelum Tendik FT
        nip: "1004",
        nama: "Ahmad Dosen",
        unit: "FT",
        layanan: "Kontrak Dosen",
        status: "Disetujui",
        evaluasi_kinerja: "Baik",
        evaluasi_data: {},
      },
      {
        nip: "1005",
        nama: "Zainal Dosen",
        unit: "FEB",
        layanan: "Kontrak Dosen",
        status: "evaluated_not_renewed",
        evaluasi_data: {
          orientasi_pelayanan: 1, inisiatif_kerja: 1, komitmen: 2, kerjasama: 2, kehadiran: 2, disiplin: 1, hasil_kerja: 2,
          total_skor: 11,
          rekomendasi: "Tidak Direkomendasikan",
        },
      },
    ];

    const ctx = buildNotaDinasReviewDataContext(rows, "2026", metaMap);
    assert.strictEqual(ctx.jumlah_rekomendasi, 3);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi, 2);
    assert.strictEqual(ctx.jumlah_rekomendasi_dosen, 2);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi_dosen, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_tendik, 1);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi_tendik, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_kontrak_penuh_waktu, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_kontrak_paruh_waktu, 1);
    assert.strictEqual(ctx.jumlah_rekomendasi_tenaga_kontrak_penghargaan, 1);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi_kontrak_penuh_waktu, 1);
    assert.strictEqual(ctx.jumlah_tidak_rekomendasi_tenaga_profesional, 1);

    // Urutan wajib: Unit Kerja Es. II (DOSDM -> FEB -> FH -> FT), lalu di dalam unit sama Dosen dulu baru Tenaga Kependidikan;
    // nama_lengkap wajib diambil dari data_utama (beserta gelar)
    assert.strictEqual(ctx.daftar_kontrak.length, 5);
    assert.deepStrictEqual(
      ctx.daftar_kontrak.map((r) => [r.no, r.unit_es_ii, r.jenis_peg, r.nama_lengkap]),
      [
        [1, "DOSDM", "Tenaga Kependidikan", "Budi Tendik, S.Kom."],
        [2, "FEB", "Dosen", "Dr. Zainal Dosen, M.M."],
        [3, "FH", "Dosen", "Prof. Siti Dosen, S.H., M.H."],
        [4, "FT", "Dosen", "Dr. Ahmad Dosen, M.Si."],
        [5, "FT", "Tenaga Kependidikan", "Citra Tendik, S.T."],
      ]
    );
  });

  it("polishNotaDinasDocxBuffer merapikan float twips, tblGridChange Google Docs, split-run header, tblHeader, cantSplit, dan keepNext tanpa merusak XML", () => {
    const { polishNotaDinasDocxBuffer } = rpcHandler._internals;
    const zip = new PizZip();
    const rawDocXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:tbl>
    <w:tblPr><w:tblW w:w="9360.5" w:type="dxa"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="1200"/><w:gridCol w:w="400"/><w:gridCol w:w="7760"/><w:tblGridChange w:id="0"><w:tblGrid><w:gridCol w:w="1200"/><w:gridCol w:w="400"/><w:gridCol w:w="7760"/></w:tblGrid></w:tblGridChange></w:tblGrid>
    <w:tr><w:trPr><w:cantSplit w:val="0"/><w:tblHeader w:val="0"/></w:trPr><w:tc><w:p><w:r><w:t>Yth.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Dari</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Hal</w:t></w:r></w:p></w:tc></w:tr>
  </w:tbl>
  <w:tbl>
    <w:tblPr><w:tblW w:w="9360.2" w:type="dxa"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="1712.5"/><w:gridCol w:w="1412.5"/><w:gridCol w:w="1562.5"/><w:gridCol w:w="1562.5"/><w:gridCol w:w="1562.5"/><w:gridCol w:w="1562.5"/><w:tblGridChange w:id="0"><w:tblGrid><w:gridCol w:w="1712.5"/></w:tblGrid></w:tblGridChange></w:tblGrid>
    <w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr>
      <w:tc><w:p><w:pPr><w:spacing w:before="120.5" w:after="120.5"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>No.</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Kontrak Penuh Waktu</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Kontrak Paruh Waktu</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Kontrak Tenaga Profesional</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Tenaga Kontrak Penghargaa</w:t></w:r><w:r><w:t>n</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Jumlah</w:t></w:r></w:p></w:tc>
    </w:tr>
    <w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr>
      <w:tc><w:p><w:r><w:t>Direkomendasikan</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>0</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>3</w:t></w:r></w:p></w:tc>
    </w:tr>
  </w:tbl>
  <w:tbl>
    <w:tblPr><w:tblW w:w="9359.999" w:type="dxa"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="1559.9999999999998"/><w:gridCol w:w="1559.9999999999998"/><w:gridCol w:w="1559.9999999999998"/><w:gridCol w:w="1559.9999999999998"/><w:gridCol w:w="1559.9999999999998"/><w:gridCol w:w="1559.9999999999998"/><w:tblGridChange w:id="0"><w:tblGrid><w:gridCol w:w="1559.9999999999998"/></w:tblGrid></w:tblGridChange></w:tblGrid>
    <w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr>
      <w:tc><w:tcPr><w:shd w:fill="EFEFEF" w:val="clear"/></w:tcPr><w:p><w:r><w:t>No.</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Nama</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>NUPK</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Jenis Pegawai</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Status Kepegawaian</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>Rekomendasi</w:t></w:r></w:p></w:tc>
    </w:tr>
    <w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr>
      <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Dr. Ahmad</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>198001</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Dosen</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Tenaga Profesional</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Direkomendasikan</w:t></w:r></w:p></w:tc>
    </w:tr>
  </w:tbl>
  <w:p><w:r><w:t>Demikian nota dinas ini disampaikan, mohon arahan dan persetujuan lebih lanjut.</w:t></w:r></w:p>
  <w:tbl>
    <w:tblPr><w:tblW w:w="9360" w:type="dxa"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>
    <w:tr><w:trPr><w:cantSplit w:val="0"/></w:trPr><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>Semarang, 14 Desember 2026 Direktur Organisasi dan SDM</w:t></w:r></w:p></w:tc></w:tr>
  </w:tbl>
</w:body></w:document>`;
    zip.file("word/document.xml", rawDocXml);
    const inputBuf = zip.generate({ type: "nodebuffer" });

    const outBuf = polishNotaDinasDocxBuffer(inputBuf);
    const outZip = new PizZip(outBuf);
    const outXml = outZip.file("word/document.xml").asText();

    assertXmlWellFormed(outXml, "PolishedNotaDinas:word/document.xml");
    assert.strictEqual((outXml.match(/\bw:(?:w|before|after|line|left|right|top|bottom)="\d+\.\d+"/g) || []).length, 0, "Tidak boleh ada float twips tersisa");
    assert.strictEqual((outXml.match(/<w:cantSplit\s+w:val="0"\s*\/>/g) || []).length, 0, "Semua cantSplit w:val=0 harus diganti cantSplit aktif");
    assert.strictEqual((outXml.match(/<w:tblHeader\s*\/>/g) || []).length, 2, "Tabel Rekapitulasi dan Daftar Nama harus memakai tblHeader");
    assert.ok(outXml.includes('<w:gridCol w:w="1900"/><w:gridCol w:w="1520"/><w:gridCol w:w="1520"/><w:gridCol w:w="1560"/><w:gridCol w:w="1680"/><w:gridCol w:w="1180"/>'), "Lebar kolom Tabel Rekapitulasi harus proporsional");
    assert.ok(outXml.includes('<w:gridCol w:w="540"/><w:gridCol w:w="2160"/><w:gridCol w:w="1860"/><w:gridCol w:w="1320"/><w:gridCol w:w="1500"/><w:gridCol w:w="1980"/>'), "Lebar kolom Tabel Daftar Nama harus proporsional");
    assert.ok(/Demikian nota dinas[\s\S]*?<\/w:p>/i.test(outXml) && outXml.includes("<w:keepNext/>"), "Paragraf penutup harus memiliki keepNext");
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

  it("Backend bebas N+1/response.json() mentah, UI/Client/CSS mendukung Dosen & Tendik tanpa blokir Tendik-only", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const viewKontrakHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");

    // 1. Backend generateEvaluasiKolektif: pakai batch fetchEmployeeReviewMetaMapByNips (tanpa N+1), mencakup Dosen + Tendik + SKP
    const evalStart = rpcSrc.indexOf("async generateEvaluasiKolektif(args)");
    const notaStart = rpcSrc.indexOf("async generateNotaDinasReviewKontrak(args)", evalStart);
    const exportStart = rpcSrc.indexOf("async exportUsulanMasukToGoogleDocs(args)", notaStart);
    assert.ok(evalStart > 0 && notaStart > evalStart && exportStart > notaStart);

    const evalSrc = rpcSrc.slice(evalStart, notaStart);
    assert.match(evalSrc, /fetchEmployeeReviewMetaMapByNips/);
    assert.match(evalSrc, /isKontrakReviewUsulanForTahun/);
    assert.match(evalSrc, /hasUsulanSkpData/);
    assert.ok(!evalSrc.includes("findEmployeeByNip("), "generateEvaluasiKolektif tidak boleh query N+1 findEmployeeByNip per pegawai");
    assert.match(evalSrc, /42000/);

    // 2. Backend generateNotaDinasReviewKontrak: parseGasResponse + AbortController + docxRenderTemplate + polishNotaDinasDocxBuffer
    const notaSrc = rpcSrc.slice(notaStart, exportStart);
    assert.match(notaSrc, /parseGasResponse\(/);
    assert.match(notaSrc, /AbortController/);
    assert.match(notaSrc, /docxRenderTemplate\(/);
    assert.match(notaSrc, /polishNotaDinasDocxBuffer\(/);
    assert.match(notaSrc, /isKontrakReviewUsulanForTahun/);
    assert.ok(!notaSrc.includes("await response.json()"), "Tidak boleh memakai response.json() mentah pada respon GAS");

    // 3. UI toolbar & modals: mendukung Dosen + Tendik, punya rincian split & tombol Unduh .DOCX Rapi
    assert.match(viewKontrakHtml, /class="kontrak-review-action-group"/);
    assert.match(viewKontrakHtml, /id="btnBuatNotaDinasKontrak"/);
    assert.match(viewKontrakHtml, /id="btnBulkGenerateEvaluasiKontrak"/);
    assert.match(viewKontrakHtml, /id="btnBuatNotaDinasKontrak"[^>]*title="[^"]*Dosen &amp; Tenaga Kependidikan[^"]*"/);
    assert.match(viewKontrakHtml, /id="btnBulkGenerateEvaluasiKontrak"[^>]*title="[^"]*Dosen &amp; Tenaga Kependidikan[^"]*"/);
    assert.match(modalsHtml, /id="bulkEval_breakdownText"/);
    assert.match(modalsHtml, /id="modalNotaDinasSplitInfo"/);
    assert.match(modalsHtml, /id="modalNotaDinasDownloadBtn"/);
    assert.match(modalsHtml, /id="modalNotaDinasFallbackNote"/);

    // 4. Tag <div> seimbang pada view-kontrak.html & modals.html
    for (const [name, content] of [["view-kontrak.html", viewKontrakHtml], ["modals.html", modalsHtml]]) {
      const opens = (content.match(/<div\b/gi) || []).length;
      const closes = (content.match(/<\/div>/gi) || []).length;
      assert.strictEqual(opens, closes, `Tag <div> pada ${name} harus seimbang`);
    }

    // 5. Client JS: tidak lagi memblokir tombol hanya untuk Tenaga Kependidikan, anti double-click & fallback DOCX tetap utuh
    const openBulkIdx = clientJs.indexOf("function openModalBulkGenerateEvaluasi()");
    const closeBulkIdx = clientJs.indexOf("function tutupModalBulkGenerateEvaluasi()", openBulkIdx);
    const notaFnIdx = clientJs.indexOf("async function buatNotaDinasReviewUsulan()");
    const bukaNotaIdx = clientJs.indexOf("function bukaModalNotaDinas(res)", notaFnIdx);
    assert.ok(openBulkIdx > 0 && closeBulkIdx > openBulkIdx && notaFnIdx > 0 && bukaNotaIdx > notaFnIdx);
    assert.ok(!clientJs.slice(openBulkIdx, closeBulkIdx).includes("jenisPeg !== 'Tenaga Kependidikan'"), "openModalBulkGenerateEvaluasi tidak boleh memblokir Dosen / Semua");
    assert.ok(!clientJs.slice(notaFnIdx, bukaNotaIdx).includes("jenisPeg !== 'Tenaga Kependidikan'"), "buatNotaDinasReviewUsulan tidak boleh memblokir Dosen / Semua");
    assert.match(clientJs, /function downloadBase64Docx_\(/);
    assert.match(clientJs, /let _bulkEvalInFlight = false;/);
    assert.match(clientJs, /let _notaDinasInFlight = false;/);
    assert.match(clientJs, /function unduhNotaDinasDocx\(\)/);
    assert.match(clientJs, /navigator\.clipboard && typeof navigator\.clipboard\.writeText === 'function'/);

    // 6. CSS: .btn-primary di toolbar & modal width: auto + .kontrak-modal-split-strip
    assert.match(css, /\.kontrak-review-action-group \.btn[\s\S]{0,120}width:\s*auto\s*!important/);
    assert.match(css, /\.btn-nota-dinas\s*\{/);
    assert.match(css, /\.btn-eval-kolektif\s*\{/);
    assert.match(css, /\.kontrak-modal-split-strip\s*\{/);
  });

  it("resolveNotaDinasTemplateKind mendeteksi URL/ID Google Docs sebagai gdocs (tidak salah jadi docx) dan normalizeNativeGoogleDocUrl menolak viewer", async () => {
    const {
      resolveNotaDinasTemplateKind,
      normalizeNativeGoogleDocUrl,
      createNativeGoogleDocFromDocxBuffer,
      polishNotaDinasDocxBuffer
    } = rpcHandler._internals;

    // Google Docs URL yang memuat '/' tidak boleh dianggap DOCX
    const gdocUrlKind = resolveNotaDinasTemplateKind({
      tipe: "gdocs",
      file_id: "https://docs.google.com/document/d/1F-8wXh3H_FxT33nq_X74_-YMzft4JJboKpT7ploFCZM/edit?tab=t.0"
    });
    assert.strictEqual(gdocUrlKind.isDocxTemplate, false);
    assert.strictEqual(gdocUrlKind.outputType, "gdocs");
    assert.strictEqual(gdocUrlKind.driveTemplateId, "1F-8wXh3H_FxT33nq_X74_-YMzft4JJboKpT7ploFCZM");

    // URL Google Docs meski kolom tipe kosong tetap gdocs
    const gdocEmptyTipe = resolveNotaDinasTemplateKind({
      tipe: "",
      file_id: "https://docs.google.com/document/d/1F-8wXh3H_FxT33nq_X74_-YMzft4JJboKpT7ploFCZM/edit"
    });
    assert.strictEqual(gdocEmptyTipe.isDocxTemplate, false);
    assert.strictEqual(gdocEmptyTipe.outputType, "gdocs");

    // File DOCX Supabase tetap docx
    const docxKind = resolveNotaDinasTemplateKind({
      tipe: "docx",
      file_id: "https://example.supabase.co/storage/v1/object/public/lampiran-usulan/templates/nota.docx"
    });
    assert.strictEqual(docxKind.isDocxTemplate, true);
    assert.strictEqual(docxKind.outputType, "docx");

    // Normalisasi URL Google Docs asli
    assert.strictEqual(
      normalizeNativeGoogleDocUrl("https://docs.google.com/document/d/1F-8wXh3H_FxT33nq_X74_-YMzft4JJboKpT7ploFCZM/edit?usp=sharing"),
      "https://docs.google.com/document/d/1F-8wXh3H_FxT33nq_X74_-YMzft4JJboKpT7ploFCZM/edit"
    );
    assert.strictEqual(normalizeNativeGoogleDocUrl("https://docs.google.com/viewer?url=https%3A%2F%2Ffoo.supabase.co%2Fnota.docx"), "");

    // Konversi native Google Docs via Drive API v3 multipart
    let capturedBody = "";
    const okRes = await createNativeGoogleDocFromDocxBuffer("tok", {
      fileName: "Nota_Dinas_Review_Usulan_Kontrak_2026",
      docxBuffer: Buffer.from("PK\x03\x04dummy-docx")
    }, async (url, init) => {
      if (url.includes("/upload/drive/v3/files")) {
        capturedBody = Buffer.isBuffer(init.body) ? init.body.toString("utf8") : "";
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: "1ConvertedNotaDinasDoc12345", mimeType: "application/vnd.google-apps.document" })
        };
      }
      if (url.includes("/permissions")) {
        return { ok: true, status: 200, json: async () => ({ id: "anyone" }) };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    });
    assert.strictEqual(okRes.success, true);
    assert.strictEqual(okRes.url, "https://docs.google.com/document/d/1ConvertedNotaDinasDoc12345/edit");
    assert.match(capturedBody, /application\/vnd\.google-apps\.document/);

    // Tolak jika Drive mengembalikan file .docx mentah
    const badRes = await createNativeGoogleDocFromDocxBuffer("tok", {
      fileName: "Nota_Dinas_Review_Usulan_Kontrak_2026",
      docxBuffer: Buffer.from("PK\x03\x04dummy-docx")
    }, async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "1RawDocxNotConverted", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })
    }));
    assert.strictEqual(badRes.success, false);

    // Uji polishNotaDinasDocxBuffer pada halaman A4 (9026 dxa) dengan sel tanpa <w:pPr>/<w:rPr>
    const zip = new PizZip();
    const hdr = ["No.", "Nama", "NUPK", "Jenis Pegawai", "Status Kepegawaian", "Unit Kerja", "Rekomendasi"]
      .map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
    const row = ["1", "Dr. Rina", "199001", "Dosen", "Tenaga Profesional", "FH", "Direkomendasikan"]
      .map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
    const kop = `<w:tbl><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>Yth.</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Rektor</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Dari</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Direktur</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Hal</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Usulan</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${kop}<w:p><w:r><w:t>Daftar Nama Pegawai Kontrak:</w:t></w:r></w:p><w:tbl><w:tblGrid>${Array(7).fill('<w:gridCol w:w="1289"/>').join("")}</w:tblGrid><w:tr>${hdr}</w:tr><w:tr>${row}</w:tr></w:tbl><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);

    const polished = polishNotaDinasDocxBuffer(zip.generate({ type: "nodebuffer" }));
    const polishedXml = new PizZip(polished).file("word/document.xml").asText();
    assertXmlWellFormed(polishedXml, "PolishedA4NotaDinas:word/document.xml");
    assert.ok(polishedXml.includes('<w:tblW w:w="9026" w:type="dxa"/>'), "Lebar tabel harus mengikuti area cetak A4 (9026 dxa)");
    assert.ok(polishedXml.includes('<w:tblBorders>'), "Tabel tanpa border harus diberi border tipis rapi");
    assert.ok(polishedXml.includes('w:fill="F1F5F9"'), "Baris header harus diberi shading lembut #F1F5F9");
    assert.ok(polishedXml.includes('<w:b/><w:bCs/>'), "Teks header tanpa rPr harus tetap diberi bold");
    assert.ok(polishedXml.includes('<w:jc w:val="center"/>'), "Tabel & header harus diberi perataan rapi");
    assert.ok(polishedXml.includes('<w:keepNext/>'), "Judul Daftar Nama Pegawai Kontrak harus diberi keepNext");

    // Pastikan GAS DocumentGenerator.gs v2.txt menyertakan polishNotaDinasGoogleDoc_ & tombol connect Google ada di modal
    const gasDocGen = fs.readFileSync(path.join(REPO_ROOT, "DocumentGenerator.gs v2.txt"), "utf8");
    assert.match(gasDocGen, /function polishNotaDinasGoogleDoc_\(/);
    assert.match(gasDocGen, /polishNotaDinasGoogleDoc_\(ndDoc\)/);
    const modalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    assert.match(modalsHtml, /id="modalNotaDinasConnectGoogleBtn"/);
    assert.match(clientJs, /function connectGoogleForNotaDinas\(/);
  });

  it("generateEvaluasiKolektifDocxBuffer menyertakan hyperlink Evaluasi Kinerja & SKP di kolom Rekomendasi, menolak URL tidak aman, dan mendukung native GDocs", () => {
    const { generateEvaluasiKolektifDocxBuffer } = rpcHandler._internals;

    const evalUrl1 = "https://docs.google.com/document/d/1EvalDocExampleId12345/edit";
    const skpUrl1 = "https://docs.google.com/document/d/1SkpDocExampleId67890/edit";
    const buf = generateEvaluasiKolektifDocxBuffer(
      [
        {
          nama: "Dr. Widya Nandini",
          nip: "199606230126072009",
          jenis_peg: "Dosen",
          unit: "Fakultas Ekonomika dan Bisnis",
          total_skor: 21,
          is_lolos: true,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
          evaluasi_doc_url: evalUrl1,
          skp_file_url: skpUrl1,
          has_skp: true,
          skp: { has_skp: true, skp_file_url: skpUrl1 }
        },
        {
          nama: "Budi Tanpa Link",
          nip: "199501012024011001",
          jenis_peg: "Tenaga Kependidikan",
          unit: "DOSDM",
          total_skor: 15,
          is_lolos: true,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
          evaluasi_doc_url: "javascript:alert(1)",
          skp_file_url: "",
          has_skp: false,
          skp: { has_skp: false }
        }
      ],
      "2026",
      "Semua Unit Kerja"
    );

    const zip = new PizZip(buf);
    const docXml = zip.file("word/document.xml").asText();
    const relsXml = zip.file("word/_rels/document.xml.rels").asText();
    assertXmlWellFormed(docXml, "EvaluasiKolektifHyperlinks:word/document.xml");
    assertXmlWellFormed(relsXml, "EvaluasiKolektifHyperlinks:word/_rels/document.xml.rels");

    assert.ok(docXml.includes('xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'));
    assert.ok(docXml.includes('<w:hyperlink r:id="rId1001"'), "Link file Evaluasi harus memakai elemen w:hyperlink");
    assert.ok(docXml.includes('<w:hyperlink r:id="rId1002"'), "Link file SKP harus memakai elemen w:hyperlink");
    assert.ok(docXml.includes("Buka File Evaluasi"));
    assert.ok(docXml.includes("Buka File SKP"));
    assert.ok(relsXml.includes(`Target="${evalUrl1}" TargetMode="External"`));
    assert.ok(relsXml.includes(`Target="${skpUrl1}" TargetMode="External"`));
    assert.ok(!relsXml.includes("javascript:"), "URL non-http(s) wajib ditolak dari relasi hyperlink");
    assert.ok(docXml.includes("Evaluasi: Lampiran 2.1"), "Fallback teks rapi saat link evaluasi belum tersedia");
    assert.ok(docXml.includes("SKP: Belum ada file"), "Fallback teks rapi saat link SKP belum tersedia");

    // Verifikasi jalur native Google Docs di rpc.js, GAS DocumentGenerator.gs v2.txt, dan client JS
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const evalStart = rpcSrc.indexOf("async generateEvaluasiKolektif(args)");
    const notaStart = rpcSrc.indexOf("async generateNotaDinasReviewKontrak(args)", evalStart);
    const evalSrc = rpcSrc.slice(evalStart, notaStart);
    assert.match(evalSrc, /createNativeGoogleDocFromDocxBuffer\(/);
    assert.match(evalSrc, /normalizeNativeGoogleDocUrl\(/);
    assert.match(evalSrc, /needsGoogleConnection:\s*reqFormat === 'gdocs' && !isNativeGoogleDoc/);

    const gasDocGen = fs.readFileSync(path.join(REPO_ROOT, "DocumentGenerator.gs v2.txt"), "utf8");
    const bulkFnStart = gasDocGen.indexOf("function mergeEvaluasiKolektifGDocs(");
    assert.ok(bulkFnStart !== -1, "mergeEvaluasiKolektifGDocs wajib ada di DocumentGenerator.gs v2.txt");
    const bulkFnSrc = gasDocGen.slice(bulkFnStart);
    assert.match(bulkFnSrc, /Drive\.Files\.create\(/);
    assert.match(bulkFnSrc, /Drive\.Files\.insert\(/);
    assert.match(bulkFnSrc, /body\.appendTable\(matrix\)/);
    assert.match(bulkFnSrc, /setLinkUrl\(/);
    assert.match(bulkFnSrc, /application\/vnd\.google-apps\.document/);
    assert.ok(!/UrlFetchApp/.test(bulkFnSrc), "mergeEvaluasiKolektifGDocs tidak boleh menambah scope UrlFetchApp");
    assert.ok(!/ScriptApp\.getOAuthToken/.test(bulkFnSrc), "mergeEvaluasiKolektifGDocs tidak boleh bergantung pada ScriptApp.getOAuthToken");

    // Eksekusi nyata mergeEvaluasiKolektifGDocs di sandbox VM dengan mock Drive v3 untuk 210 pegawai
    const vm = require("vm");
    let capturedResource = null;
    let capturedHtml = "";
    const sandbox = {
      CONFIG: { FOLDER_KONTRAK_ROOT: "" },
      MimeType: { GOOGLE_DOCS: "application/vnd.google-apps.document" },
      sanitizeFileName_: (s) => String(s).replace(/[^\w\s-]/g, "_"),
      pindahFileKeFolder_: () => {},
      Logger: { log: () => {} },
      Utilities: {
        newBlob: (data, contentType, name) => ({ data, contentType, name }),
        formatDate: () => "2026"
      },
      Drive: {
        Files: {
          create: (resource, blob) => {
            capturedResource = resource;
            capturedHtml = String(blob && blob.data || "");
            return { id: "1MockBulkEvalGdocId123456" };
          }
        }
      },
      DriveApp: {
        Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK" },
        Permission: { VIEW: "VIEW" },
        getFileById: () => ({ setSharing: () => {} })
      }
    };
    vm.runInNewContext(bulkFnSrc, sandbox);
    const sample210 = Array.from({ length: 210 }, (_, idx) => ({
      nama: `Pegawai Uji ${idx + 1}`,
      nip: `19900101202601${String(idx + 1).padStart(4, "0")}`,
      jenis_peg: idx < 42 ? "Dosen" : "Tenaga Kependidikan",
      unit: idx < 42 ? "Fakultas Kedokteran" : "DOSDM",
      total_skor: 20,
      has_score_data: true,
      is_lolos: true,
      rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
      doc_url: `https://docs.google.com/document/d/eval${idx}/edit`,
      skp_url: `https://drive.google.com/file/d/skp${idx}/view`,
      has_skp: true
    }));
    const gasOut = sandbox.mergeEvaluasiKolektifGDocs("Evaluasi Kinerja & SKP Kolektif Tahun 2026 - Semua Unit Kerja", sample210);
    assert.strictEqual(gasOut.success, true);
    assert.strictEqual(gasOut.gdocsUrl, "https://docs.google.com/document/d/1MockBulkEvalGdocId123456/edit");
    assert.strictEqual(capturedResource.mimeType, "application/vnd.google-apps.document");
    assert.ok(capturedHtml.includes("Buka File Evaluasi"));
    assert.ok(capturedHtml.includes("Buka File SKP"));
    assert.ok(capturedHtml.includes("https://docs.google.com/document/d/eval0/edit"));
    assert.ok(capturedHtml.includes("https://drive.google.com/file/d/skp209/view"));
    assert.ok(capturedHtml.includes("Total: 210 Orang (Dosen: 42"));

    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    assert.match(clientJs, /function salinLinkBulkEvalGDocs\(/);
    assert.match(clientJs, /function connectGoogleForBulkEvaluasi\(/);
  });

  it("normalizeGasWebAppUrl & parseGasResponse menangani spasi/kutip URL dan memberi panduan jelas saat GAS mengembalikan HTML HTTP 404/403", async () => {
    const { normalizeGasWebAppUrl, parseGasResponse } = rpcHandler._internals;
    assert.strictEqual(
      normalizeGasWebAppUrl('  "https://script.google.com/macros/s/AKfycbTest/exec" \n'),
      "https://script.google.com/macros/s/AKfycbTest/exec"
    );

    const mock404 = {
      status: 404,
      text: async () => "<!DOCTYPE html><html><body>Page Not Found</body></html>"
    };
    const res404 = await parseGasResponse(mock404, "generateEvaluasiKolektif-GAS");
    assert.strictEqual(res404.success, false);
    assert.strictEqual(res404.statusCode, 404);
    assert.match(res404.message, /HTTP 404/);
    assert.match(res404.message, /GOOGLE_SCRIPT_URL/);
    assert.match(res404.message, /Manage deployments/);

    const mock403 = {
      status: 403,
      text: async () => "<html><body>Forbidden</body></html>"
    };
    const res403 = await parseGasResponse(mock403, "generateEvaluasiKolektif-GAS");
    assert.strictEqual(res403.success, false);
    assert.strictEqual(res403.statusCode, 403);
    assert.match(res403.message, /HTTP 403/);
    assert.match(res403.message, /Anyone/);
  });

  it("sortEvaluasiKolektifItems mengurutkan Unit Kerja Es. II (A-Z, kosong/'-' di akhir), lalu Dosen sebelum Tendik, dan generateEvaluasiKolektif memprioritaskan nama_lengkap dari data_utama", () => {
    const { sortEvaluasiKolektifItems } = rpcHandler._internals;
    const sample = [
      { nama: "Bambang Tendik, S.H.", jenis_peg: "Tenaga Kependidikan", unit: "Fakultas Hukum" },
      { nama: "Tanpa Unit Dosen", jenis_peg: "Dosen", unit: "-" },
      { nama: "Dr. Rina, S.H., M.H.", jenis_peg: "Dosen", unit: "Fakultas Hukum" },
      { nama: "Agus Staf, S.E.", jenis_peg: "Tenaga Kependidikan", unit: "DOSDM" },
      { nama: "Dr. Ahmad, M.T.", jenis_peg: "Dosen", unit: "Fakultas Teknik" },
      { nama: "Citra Tendik, S.T.", jenis_peg: "Tenaga Kependidikan", unit: "Fakultas Teknik" },
      { nama: "Tanpa Unit Tendik", jenis_peg: "Tenaga Kependidikan", unit: "" }
    ];

    sortEvaluasiKolektifItems(sample);
    assert.deepStrictEqual(
      sample.map(it => [it.unit || "", it.jenis_peg, it.nama]),
      [
        ["DOSDM", "Tenaga Kependidikan", "Agus Staf, S.E."],
        ["Fakultas Hukum", "Dosen", "Dr. Rina, S.H., M.H."],
        ["Fakultas Hukum", "Tenaga Kependidikan", "Bambang Tendik, S.H."],
        ["Fakultas Teknik", "Dosen", "Dr. Ahmad, M.T."],
        ["Fakultas Teknik", "Tenaga Kependidikan", "Citra Tendik, S.T."],
        ["-", "Dosen", "Tanpa Unit Dosen"],
        ["", "Tenaga Kependidikan", "Tanpa Unit Tendik"]
      ]
    );

    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const evalStart = rpcSrc.indexOf("async generateEvaluasiKolektif(args)");
    const notaStart = rpcSrc.indexOf("async generateNotaDinasReviewKontrak(args)", evalStart);
    const evalSrc = rpcSrc.slice(evalStart, notaStart);
    assert.match(evalSrc, /const pegNama = empData\.nama_lengkap \|\|/);
    assert.match(evalSrc, /const pegUnit = empData\.unit_es_ii \|\|/);
    assert.match(evalSrc, /sortEvaluasiKolektifItems\(items\)/);
  });

  it("Evaluasi Kolektif menyambungkan filter Review Unit (Jenis Pegawai, Status Kepegawaian, Umur) dan menambahkan kolom terakhir USIA format x tahun y bulan z hari di DOCX & GDocs", () => {
    const {
      hitungUmurDetail,
      formatUmurEvaluasiKolektif,
      normalizeEvaluasiKolektifFilters,
      matchesEvaluasiKolektifFilters,
      buildEvaluasiKolektifFilterSummary,
      generateEvaluasiKolektifDocxBuffer
    } = rpcHandler._internals;

    const refDate = new Date("2026-12-21T07:00:00Z");

    // 1. Format USIA tepat "x tahun y bulan z hari" tanpa koma, tidak mengubah hitungUmurDetail().label
    assert.strictEqual(formatUmurEvaluasiKolektif("1991-03-07", refDate), "35 tahun 9 bulan 14 hari");
    assert.strictEqual(hitungUmurDetail("1991-03-07", refDate).label, "35 tahun, 9 bulan, 14 hari");
    assert.strictEqual(formatUmurEvaluasiKolektif("", refDate), "-");
    assert.strictEqual(formatUmurEvaluasiKolektif("bukan-tanggal", refDate), "-");

    // 2. Normalisasi & matching filter (Jenis Pegawai, Status Kepegawaian, Umur)
    const normalized = normalizeEvaluasiKolektifFilters({
      jenisPegawai: "Dosen",
      statusKepegawaian: "Kontrak Penuh Waktu",
      umur: "dibawah_57"
    });
    assert.deepStrictEqual(normalized, {
      jenisPegawai: "Dosen",
      statusKepegawaian: "Kontrak Penuh Waktu",
      umur: "dibawah_57"
    });
    assert.strictEqual(
      buildEvaluasiKolektifFilterSummary(normalized),
      "Jenis: Dosen • Status: Kontrak Penuh Waktu • Umur: Di bawah 57 Tahun"
    );
    assert.strictEqual(buildEvaluasiKolektifFilterSummary({}), "");

    const uDosenMuda = { layanan: "Kontrak Dosen", sub_menu: "Kontrak Penuh Waktu" };
    const metaDosenMuda = { jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu", tgl_lhr: "1991-03-07" };
    const uTendikSenior = { layanan: "Kontrak Tendik", sub_menu: "Tenaga Kontrak Penghargaan" };
    const metaTendikSenior = { jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Tenaga Kontrak Penghargaan", tgl_lhr: "" };
    const uDosenSenior = { layanan: "Kontrak Dosen", sub_menu: "Kontrak Penuh Waktu" };
    const metaDosenSenior = { jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu", tgl_lhr: "1960-01-10" };

    assert.strictEqual(matchesEvaluasiKolektifFilters(uDosenMuda, metaDosenMuda, normalized, refDate), true);
    assert.strictEqual(matchesEvaluasiKolektifFilters(uDosenSenior, metaDosenSenior, normalized, refDate), false);
    assert.strictEqual(matchesEvaluasiKolektifFilters(uTendikSenior, metaTendikSenior, { umur: "diatas_57" }, refDate), true);
    assert.strictEqual(matchesEvaluasiKolektifFilters(uTendikSenior, metaTendikSenior, { umur: "dibawah_57" }, refDate), false);
    assert.strictEqual(matchesEvaluasiKolektifFilters(uDosenSenior, metaDosenSenior, {}, refDate), true);

    // 3. Verifikasi DOCX menyertakan 8 kolom termasuk STATUS KEPEGAWAIAN & kolom terakhir USIA serta ringkasan filter
    const buf = generateEvaluasiKolektifDocxBuffer(
      [
        {
          nama: "Rukma Kawentar, S.Hum.",
          nip: "199101310225030019",
          jenis_peg: "Tenaga Kependidikan",
          status_kepegawaian: "Kontrak Penuh Waktu",
          unit: "Badan Pengelola Kampus di Luar Kampus Utama",
          usia: "35 tahun 10 bulan 20 hari",
          total_skor: 19,
          is_lolos: true,
          rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
          evaluasi_doc_url: "https://docs.google.com/document/d/1EvalRukma123456/edit",
          skp_file_url: "https://drive.google.com/file/d/1SkpRukma123456/view",
          has_skp: true,
          skp: { has_skp: true }
        }
      ],
      "2026",
      "Semua Unit Kerja",
      "Umur: Di bawah 57 Tahun"
    );
    const docXml = new PizZip(buf).file("word/document.xml").asText();
    assertXmlWellFormed(docXml, "EvaluasiKolektif8Kolom:word/document.xml");
    assert.ok(docXml.includes("<w:t>STATUS KEPEGAWAIAN</w:t>"), "Header kolom STATUS KEPEGAWAIAN wajib ada di DOCX");
    assert.ok(docXml.includes("Kontrak Penuh Waktu"), "Nilai status kepegawaian wajib tampil di DOCX");
    assert.ok(docXml.includes("<w:t>USIA</w:t>"), "Header kolom terakhir USIA wajib ada di DOCX");
    assert.ok(docXml.indexOf("<w:t>JENIS PEGAWAI</w:t>") < docXml.indexOf("<w:t>STATUS KEPEGAWAIAN</w:t>"), "STATUS KEPEGAWAIAN berada setelah JENIS PEGAWAI");
    assert.ok(docXml.indexOf("REKOMENDASI &amp; SKP") < docXml.indexOf("<w:t>USIA</w:t>"), "Kolom USIA wajib berada di posisi paling terakhir");
    assert.ok(docXml.includes("35 tahun 10 bulan 20 hari"), "Nilai usia format x tahun y bulan z hari wajib tampil di DOCX");
    assert.ok(docXml.includes("Filter: Umur: Di bawah 57 Tahun"), "Subjudul DOCX wajib memuat filter aktif");

    // 4. Verifikasi GAS mergeEvaluasiKolektifGDocs (Jalur 1 HTML Drive v3 & Jalur 2 fallback tabel) memuat 8 kolom (STATUS KEPEGAWAIAN + berakhir USIA)
    const vm = require("vm");
    const gasDocGen = fs.readFileSync(path.join(REPO_ROOT, "DocumentGenerator.gs v2.txt"), "utf8");
    const bulkFnSrc = gasDocGen.slice(gasDocGen.indexOf("function mergeEvaluasiKolektifGDocs("));

    let capturedHtml = "";
    const sandboxV3 = {
      CONFIG: { FOLDER_KONTRAK_ROOT: "" },
      MimeType: { GOOGLE_DOCS: "application/vnd.google-apps.document" },
      sanitizeFileName_: (s) => String(s),
      pindahFileKeFolder_: () => {},
      Logger: { log: () => {} },
      Utilities: {
        newBlob: (data, contentType, name) => ({ data, contentType, name }),
        formatDate: () => "2026"
      },
      Drive: {
        Files: {
          create: (_res, blob) => {
            capturedHtml = String(blob && blob.data || "");
            return { id: "1MockBulkUsiaGdoc12345" };
          }
        }
      },
      DriveApp: {
        Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK" },
        Permission: { VIEW: "VIEW" },
        getFileById: () => ({ setSharing: () => {} })
      }
    };
    vm.runInNewContext(bulkFnSrc, sandboxV3);
    const outV3 = sandboxV3.mergeEvaluasiKolektifGDocs("Evaluasi Kinerja & SKP Kolektif Tahun 2026 - Semua Unit Kerja (Umur: Di bawah 57 Tahun)", [
      {
        nama: "Rukma Kawentar, S.Hum.",
        nip: "199101310225030019",
        jenis_peg: "Tenaga Kependidikan",
        status_kepegawaian: "Kontrak Penuh Waktu",
        unit: "Badan Pengelola Kampus di Luar Kampus Utama",
        usia: "35 tahun 10 bulan 20 hari",
        total_skor: 19,
        has_score_data: true,
        is_lolos: true,
        rekomendasi: "Direkomendasikan Pembaruan Kontrak s.d 31 Desember 2027",
        doc_url: "https://docs.google.com/document/d/1EvalRukma123456/edit",
        skp_url: "https://drive.google.com/file/d/1SkpRukma123456/view",
        has_skp: true
      }
    ]);
    assert.strictEqual(outV3.success, true);
    const thMatches = capturedHtml.match(/<th\b[^>]*>[\s\S]*?<\/th>/gi) || [];
    assert.strictEqual(thMatches.length, 8, "Tabel GDocs wajib memiliki 8 kolom header");
    assert.match(thMatches[3], />STATUS KEPEGAWAIAN<\/th>/, "Kolom ke-4 tabel GDocs wajib STATUS KEPEGAWAIAN");
    assert.match(thMatches[7], />USIA<\/th>/, "Kolom terakhir tabel GDocs wajib USIA");
    assert.ok(capturedHtml.includes("Kontrak Penuh Waktu"), "Nilai status kepegawaian wajib dirender pada HTML GDocs");
    assert.ok(capturedHtml.includes("35 tahun 10 bulan 20 hari"), "Nilai usia wajib dirender pada HTML GDocs");

    // Jalur 2 fallback (tanpa Drive service)
    let fallbackMatrix = null;
    let styledLinkCellIndex = -1;
    const fakeText = () => ({
      _t: "Direkomendasikan\nEvaluasi: Buka File Evaluasi\nSKP: Buka File SKP",
      getText() { return this._t; },
      setFontFamily() { return this; },
      setFontSize() { return this; },
      setBold() { return this; },
      setForegroundColor() { return this; },
      setUnderline() { return this; },
      setLinkUrl() { return this; }
    });
    const fakeParagraph = () => ({
      setAlignment() { return this; },
      setSpacingAfter() { return this; },
      editAsText() { return fakeText(); }
    });
    const fakeCell = () => ({
      setBackgroundColor() {},
      setVerticalAlignment() {},
      getChild() { return { asParagraph: () => fakeParagraph() }; }
    });
    const sandboxFallback = {
      CONFIG: { FOLDER_KONTRAK_ROOT: "" },
      sanitizeFileName_: (s) => String(s),
      pindahFileKeFolder_: () => {},
      Logger: { log: () => {} },
      Utilities: { formatDate: () => "2026" },
      DriveApp: {
        Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK" },
        Permission: { VIEW: "VIEW" },
        getFileById: () => ({ setSharing: () => {} })
      },
      DocumentApp: {
        HorizontalAlignment: { CENTER: "CENTER" },
        VerticalAlignment: { CENTER: "CENTER" },
        Attribute: { FONT_FAMILY: "FF", FONT_SIZE: "FS", FOREGROUND_COLOR: "FC", BOLD: "B" },
        create: () => ({
          getId: () => "1MockFallbackUsiaGdoc99",
          saveAndClose: () => {},
          getBody: () => ({
            setMarginTop() {}, setMarginBottom() {}, setMarginLeft() {}, setMarginRight() {},
            appendParagraph: () => fakeParagraph(),
            appendTable: (m) => {
              fallbackMatrix = m;
              return {
                setBorderColor() {}, setBorderWidth() {}, setAttributes() {}, setColumnWidth() {},
                getRow: (rIdx) => ({
                  getCell: (cIdx) => {
                    if (rIdx > 0) styledLinkCellIndex = cIdx;
                    return fakeCell();
                  }
                })
              };
            }
          })
        })
      }
    };
    vm.runInNewContext(bulkFnSrc, sandboxFallback);
    const outFb = sandboxFallback.mergeEvaluasiKolektifGDocs("Judul Uji", [
      { nama: "A", nip: "123", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional", unit: "FT", usia: "40 tahun 2 bulan 5 hari", total_skor: 20, rekomendasi: "Direkomendasikan" }
    ]);
    assert.strictEqual(outFb.success, true);
    assert.ok(Array.isArray(fallbackMatrix) && fallbackMatrix.length === 2);
    assert.strictEqual(fallbackMatrix[0].length, 8);
    assert.strictEqual(fallbackMatrix[0][3], "STATUS KEPEGAWAIAN");
    assert.strictEqual(fallbackMatrix[0][7], "USIA");
    assert.strictEqual(fallbackMatrix[1][3], "Tenaga Profesional");
    assert.strictEqual(fallbackMatrix[1][7], "40 tahun 2 bulan 5 hari");
    assert.strictEqual(styledLinkCellIndex, 6, "Styling tautan kolom Rekomendasi pada Jalur 2 wajib menarget sel indeks 6");

    // 5. Verifikasi wiring frontend + modal + CSS + payload status_kepegawaian ke GAS
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    assert.match(rpcSrc, /status_kepegawaian:\s*it\.status_kepegawaian \|\| '-'/);
    assert.match(modalsHtml, /id="bulkEval_activeFiltersStrip"/);
    assert.match(clientJs, /function readKontrakReviewToolbarFiltersForBulk_\(/);
    assert.match(clientJs, /rpc\('getRingkasanEvaluasiByTahun', \[SESSION\.token, bulkEvalSelectedTahun, unit, bulkEvalSelectedFilters\]\)/);
    assert.match(clientJs, /rpc\('generateEvaluasiKolektif', \[SESSION\.token, bulkEvalSelectedTahun, unit, format, bulkEvalSelectedFilters\]\)/);
    assert.match(css, /\.bulk-eval-filter-strip\s*\{/);
    assert.match(css, /\.bulk-eval-filter-pill\.is-active\s*\{/);
  });

  it("Nota Dinas Review Unit: convertDocxBase64ToGoogleDoc mengonversi .DOCX rapi ke Google Docs asli via Drive v3/v2, polishNotaDinasGoogleDoc_ bebas timeout 210 baris, dan rpc.js memprioritaskan jalur cepat", () => {
    const vm = require("vm");
    const gasDocGen = fs.readFileSync(path.join(REPO_ROOT, "DocumentGenerator.gs v2.txt"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // 1. Verifikasi rpc.js memanggil convertDocxBase64ToGoogleDoc lebih dulu di generateNotaDinasReviewKontrak
    const ndStart = rpcSrc.indexOf("async generateNotaDinasReviewKontrak(");
    const ndEnd = rpcSrc.indexOf("async exportUsulanMasukToGoogleDocs(", ndStart);
    assert.ok(ndStart > 0 && ndEnd > ndStart);
    const ndSrc = rpcSrc.slice(ndStart, ndEnd);
    const fastIdx = ndSrc.indexOf("method: 'convertDocxBase64ToGoogleDoc'");
    const fallbackIdx = ndSrc.indexOf("method: 'generateDocument'");
    assert.ok(fastIdx > 0 && fallbackIdx > fastIdx, "Jalur cepat convertDocxBase64ToGoogleDoc wajib dijalankan sebelum fallback generateDocument");
    assert.match(ndSrc, /provider:\s*'google_apps_script_convert'/);
    assert.match(ndSrc, /skipGasFallbackGenerateDoc/);

    // 2. Uji nyata convertDocxBase64ToGoogleDoc di sandbox VM (Drive v3 & Drive v2)
    const convStart = gasDocGen.indexOf("function convertDocxBase64ToGoogleDoc(");
    const bulkStart = gasDocGen.indexOf("function mergeEvaluasiKolektifGDocs(", convStart);
    assert.ok(convStart > 0 && bulkStart > convStart);
    const convSrc = gasDocGen.slice(convStart, bulkStart);

    let capturedResource = null;
    let capturedBlob = null;
    let shareCalled = false;
    const sandboxV3 = {
      CONFIG: { FOLDER_KONTRAK_ROOT: "" },
      MimeType: { GOOGLE_DOCS: "application/vnd.google-apps.document" },
      sanitizeFileName_: (s) => String(s).replace(/[^\w\s-]/g, "_"),
      pindahFileKeFolder_: () => {},
      Utilities: {
        base64Decode: (b64) => Buffer.from(b64, "base64"),
        newBlob: (bytes, contentType, name) => ({ bytes, contentType, name }),
        formatDate: () => "2026"
      },
      Drive: {
        Files: {
          create: (resource, blob) => {
            capturedResource = resource;
            capturedBlob = blob;
            return { id: "1MockNotaDinasGDocId12345" };
          }
        }
      },
      DriveApp: {
        Access: { ANYONE_WITH_LINK: "ANYONE_WITH_LINK" },
        Permission: { VIEW: "VIEW" },
        getFileById: () => ({ setSharing: () => { shareCalled = true; } })
      }
    };
    vm.runInNewContext(convSrc, sandboxV3);

    const emptyOut = sandboxV3.convertDocxBase64ToGoogleDoc("Nota_Dinas", "", "kontrak");
    assert.strictEqual(emptyOut.success, false);

    const sampleB64 = Buffer.from("PK\x03\x04dummy-nota-dinas").toString("base64");
    const okV3 = sandboxV3.convertDocxBase64ToGoogleDoc("Nota_Dinas_Review_Usulan_Kontrak_2026", sampleB64, "kontrak");
    assert.strictEqual(okV3.success, true);
    assert.strictEqual(okV3.outputType, "gdocs");
    assert.strictEqual(okV3.viewUrl, "https://docs.google.com/document/d/1MockNotaDinasGDocId12345/edit");
    assert.strictEqual(okV3.gdocsUrl, "https://docs.google.com/document/d/1MockNotaDinasGDocId12345/edit");
    assert.strictEqual(capturedResource.mimeType, "application/vnd.google-apps.document");
    assert.strictEqual(capturedBlob.contentType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    assert.strictEqual(shareCalled, true);

    // 3. Uji polishNotaDinasGoogleDoc_ pada tabel 210 baris: tidak boleh menyentuh sel baris body (> 1 baris) agar bebas timeout
    const polishStart = gasDocGen.indexOf("function polishNotaDinasGoogleDoc_(");
    assert.ok(polishStart > 0 && convStart > polishStart);
    const polishSrc = gasDocGen.slice(polishStart, convStart);
    let getRowCalls = 0;
    let tableSetAttrsCalled = false;
    const mockCell = {
      setVerticalAlignment() {}, setPaddingTop() {}, setPaddingBottom() {}, setPaddingLeft() {}, setPaddingRight() {},
      setBackgroundColor() {},
      getNumChildren: () => 1,
      getChild: () => ({
        getType: () => "PARAGRAPH",
        asParagraph: () => ({
          setAlignment() {}, setSpacingBefore() {}, setSpacingAfter() {}, setLineSpacing() {},
          editAsText: () => ({ getText: () => "Header", setFontSize() {}, setBold() {} })
        })
      })
    };
    const mockBigTable = {
      getNumRows: () => 210,
      getText: () => "No. Nama NUPK Jenis Pegawai Status Kepegawaian Unit Kerja Rekomendasi",
      setColumnWidth() {}, setBorderColor() {}, setBorderWidth() {},
      setAttributes: () => { tableSetAttrsCalled = true; },
      getRow: () => {
        getRowCalls++;
        return { getNumCells: () => 7, getCell: () => mockCell };
      }
    };
    const polishSandbox = {
      DocumentApp: {
        VerticalAlignment: { CENTER: "C", TOP: "T" },
        HorizontalAlignment: { CENTER: "C", LEFT: "L" },
        ElementType: { PARAGRAPH: "PARAGRAPH" },
        Attribute: { FONT_SIZE: "FONT_SIZE" }
      }
    };
    vm.runInNewContext(polishSrc, polishSandbox);
    polishSandbox.polishNotaDinasGoogleDoc_({
      getBody: () => ({
        getPageWidth: () => 595.28,
        getMarginLeft: () => 72,
        getMarginRight: () => 72,
        getTables: () => [mockBigTable],
        getParagraphs: () => []
      })
    });
    assert.strictEqual(tableSetAttrsCalled, true, "Tabel besar harus memakai setAttributes level tabel (1 RPC)");
    assert.ok(getRowCalls <= 3, `polishNotaDinasGoogleDoc_ tidak boleh loop 210 baris (getRowCalls=${getRowCalls})`);
  });

  it("buildNotaDinasReviewDataContext mengisi daftar_kontrak_dosen & daftar_kontrak_tendik terpisah yang masing-masing disort Unit Kerja Es. II, dan docxRenderTemplate + polishNotaDinasDocxBuffer merender kedua tabel rapi", () => {
    const {
      buildNotaDinasReviewDataContext,
      docxRenderTemplate,
      polishNotaDinasDocxBuffer
    } = rpcHandler._internals;

    const metaMap = new Map([
      ["1001", { nama_lengkap: "Budi Tendik, S.Kom.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "Sekolah Vokasi" }],
      ["1002", { nama_lengkap: "Prof. Siti Dosen, M.H.", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Kontrak Penghargaan", unit_es_ii: "Fakultas Teknik" }],
      ["1003", { nama_lengkap: "Citra Tendik, S.T.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Tenaga Profesional", unit_es_ii: "DOSDM" }],
      ["1004", { nama_lengkap: "Dr. Ahmad Dosen, M.Si.", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Paruh Waktu", unit_es_ii: "Fakultas Hukum" }],
      ["1005", { nama_lengkap: "Dr. Zainal Dosen, M.M.", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "Fakultas Ekonomika dan Bisnis" }],
      ["1006", { nama_lengkap: "Agus Tendik, S.E.", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", unit_es_ii: "Fakultas Hukum" }],
      ["1007", { nama_lengkap: "Dr. Tanpa Unit, M.T.", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional", unit_es_ii: "" }]
    ]);

    const rows = [
      { nip: "1001", nama: "Budi", unit: "Sekolah Vokasi", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 2, 2, 2, 2, 2, 2], total_skor: 14 } },
      { nip: "1002", nama: "Siti", unit: "Fakultas Teknik", layanan: "Kontrak Dosen", status: "validated_by_atasan", evaluasi_data: { kriteria: [3, 3, 3, 3, 3, 3, 3], total_skor: 21 } },
      { nip: "1003", nama: "Citra", unit: "DOSDM", layanan: "Kontrak Tendik", status: "evaluated_not_renewed", evaluasi_data: { kriteria: [1, 2, 2, 2, 2, 2, 2], total_skor: 13, rekomendasi: "Tidak Direkomendasikan" } },
      { nip: "1004", nama: "Ahmad", unit: "Fakultas Hukum", layanan: "Kontrak Dosen", status: "evaluated_not_renewed", evaluasi_data: { kriteria: [1, 2, 2, 2, 2, 2, 2], total_skor: 13, rekomendasi: "Tidak Direkomendasikan" } },
      { nip: "1005", nama: "Zainal", unit: "Fakultas Ekonomika dan Bisnis", layanan: "Kontrak Dosen", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 3, 2, 3, 2, 2, 3], total_skor: 17 } },
      { nip: "1006", nama: "Agus", unit: "Fakultas Hukum", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 2, 2, 2, 2, 2, 3], total_skor: 15 } },
      { nip: "1007", nama: "Tanpa Unit", unit: "", layanan: "Kontrak Dosen", status: "validated_by_atasan", evaluasi_data: { kriteria: [2, 2, 2, 2, 2, 2, 2], total_skor: 14 } }
    ];

    const ctx = buildNotaDinasReviewDataContext(rows, "2026", metaMap);

    // 1. Tabel Dosen: khusus Dosen, nomor urut 1..4, diurutkan berdasarkan Unit Kerja Es. II (kosong/'-' di akhir)
    assert.deepStrictEqual(
      ctx.daftar_kontrak_dosen.map(r => [r.no, r.unit_es_ii, r.jenis_peg, r.nama_lengkap]),
      [
        [1, "Fakultas Ekonomika dan Bisnis", "Dosen", "Dr. Zainal Dosen, M.M."],
        [2, "Fakultas Hukum", "Dosen", "Dr. Ahmad Dosen, M.Si."],
        [3, "Fakultas Teknik", "Dosen", "Prof. Siti Dosen, M.H."],
        [4, "-", "Dosen", "Dr. Tanpa Unit, M.T."]
      ]
    );

    // 2. Tabel Tenaga Kependidikan: khusus Tendik, nomor urut mulai 1..3, diurutkan berdasarkan Unit Kerja Es. II
    assert.deepStrictEqual(
      ctx.daftar_kontrak_tendik.map(r => [r.no, r.unit_es_ii, r.jenis_peg, r.nama_lengkap]),
      [
        [1, "DOSDM", "Tenaga Kependidikan", "Citra Tendik, S.T."],
        [2, "Fakultas Hukum", "Tenaga Kependidikan", "Agus Tendik, S.E."],
        [3, "Sekolah Vokasi", "Tenaga Kependidikan", "Budi Tendik, S.Kom."]
      ]
    );

    // 3. Legacy daftar_kontrak tetap dipertahankan
    assert.strictEqual(ctx.daftar_kontrak.length, 7);

    // 4. Uji render nyata template DOCX 2 tabel ({{#daftar_kontrak_dosen}} & {{#daftar_kontrak_tendik}}) + polishNotaDinasDocxBuffer
    const makeTableXml = (loopKey) => {
      const hdr = ["No.", "Nama", "NUPK", "Jenis Pegawai", "Status Kepegawaian", "Unit Kerja", "Rekomendasi"]
        .map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
      const loopCells = [
        `{{#${loopKey}}}{{no}}`,
        "{{nama_lengkap}}",
        "{{nip}}",
        "{{jenis_peg}}",
        "{{status_kepegawaian}}",
        "{{unit_es_ii}}",
        `{{rekomendasi}}{{/${loopKey}}}`
      ].map(t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join("");
      const grid = Array(7).fill('<w:gridCol w:w="1337"/>').join("");
      return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid><w:tr>${hdr}</w:tr><w:tr>${loopCells}</w:tr></w:tbl>`;
    };

    const tplZip = new PizZip();
    tplZip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    tplZip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    tplZip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Daftar Nama Pegawai Kontrak Dosen:</w:t></w:r></w:p>${makeTableXml("daftar_kontrak_dosen")}<w:p><w:r><w:t>Daftar Nama Pegawai Kontrak Tenaga Kependidikan:</w:t></w:r></w:p>${makeTableXml("daftar_kontrak_tendik")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1273" w:bottom="1440" w:left="1273"/></w:sectPr></w:body></w:document>`);

    const rendered = docxRenderTemplate(tplZip.generate({ type: "nodebuffer" }), ctx);
    const polished = polishNotaDinasDocxBuffer(rendered);
    const outXml = new PizZip(polished).file("word/document.xml").asText();
    assertXmlWellFormed(outXml, "NotaDinas2Tabel:word/document.xml");

    assert.ok(!outXml.includes("daftar_kontrak_dosen"), "Tag loop daftar_kontrak_dosen wajib ter-render penuh");
    assert.ok(!outXml.includes("daftar_kontrak_tendik"), "Tag loop daftar_kontrak_tendik wajib ter-render penuh");
    assert.strictEqual((outXml.match(/<w:tblHeader\/>/g) || []).length, 2, "Kedua tabel Dosen dan Tendik wajib memiliki tblHeader");

    // Pastikan urutan di dalam tabel Dosen (FEB -> FH -> FT -> '-') dan tabel Tendik (DOSDM -> FH -> SV)
    const tbls = outXml.match(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/gi) || [];
    assert.strictEqual(tbls.length, 2);
    assert.ok(tbls[0].includes("Dr. Zainal Dosen, M.M.") && !tbls[0].includes("Citra Tendik, S.T."));
    assert.ok(tbls[0].indexOf("Fakultas Ekonomika dan Bisnis") < tbls[0].indexOf("Fakultas Hukum"));
    assert.ok(tbls[0].indexOf("Fakultas Hukum") < tbls[0].indexOf("Fakultas Teknik"));
    assert.ok(tbls[1].includes("Citra Tendik, S.T.") && !tbls[1].includes("Dr. Zainal Dosen, M.M."));
    assert.ok(tbls[1].indexOf("DOSDM") < tbls[1].indexOf("Fakultas Hukum"));
    assert.ok(tbls[1].indexOf("Fakultas Hukum") < tbls[1].indexOf("Sekolah Vokasi"));

    // Pastikan generateNotaDinasReviewKontrak melewati cache template (bypassCache: true) agar edit template GDocs langsung terbaca
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    assert.match(rpcSrc, /downloadTemplateBuffer\(templateFileId,\s*\{\s*bypassCache:\s*true\s*\}\)/);
  });
});
