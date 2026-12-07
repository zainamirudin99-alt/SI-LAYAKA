const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");
const PizZip = require("pizzip");
const XLSX = require("xlsx");

const SRC_ROOT = path.resolve(__dirname, "..", "src");

// Node 24 native TS ESM resolver untuk import relatif & path alias "@/"
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const candidateTs = path.resolve(SRC_ROOT, `${specifier.slice(2)}.ts`);
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidateTs = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const routes = require("../src/lib/routes.ts");
const kp4Doc = require("../src/lib/kp4/document.ts");
const kp4Signer = require("../src/lib/kp4/signer.ts");
const kp4Perms = require("../src/lib/kp4/permissions.ts");
const kp4SigImg = require("../src/lib/kp4/signature-image.ts");
const logLib = require("../src/lib/logs/activity-log.ts");
const zlib = require("node:zlib");

describe("KP4 — Step 2 Template Placeholder Sync, Font Preservation, Auto-Dash & Admin Delete", () => {
  it("extractPlaceholdersFromTemplateText mendeteksi placeholder custom, loop keluarga, dan kurung siku [pimpinan_unit_kerja]", () => {
    const sample = [
      "9. Masa Kerja Golongan : {{masa_kerja_tahun}} tahun {{masa_kerja_bulan}} bulan",
      "10. Digaji Menurut : {{dasar_gaji}} dengan gaji pokok {{gaji_pokok}} mulai {{tmt_gaji}}",
      "12.c. {{#keluarga}}{{no}} {{nama}} {{kelahiran_umur}} {{tgl_perkawinan}} {{pekerjaan_sekolah}} {{status}} {{ket}}{{/keluarga}}",
      "Nomor Khusus: {{nomor_sk_terakhir}}",
      "Mengetahui : [pimpinan_unit_kerja],",
      "{{kota}}, {{tanggal_surat}}",
    ].join("\n");

    const scanned = kp4Doc.extractPlaceholdersFromTemplateText(sample, "gdocs_txt");
    assert.ok(scanned.allKeys.includes("masa_kerja_tahun"));
    assert.ok(scanned.allKeys.includes("tmt_gaji"));
    assert.ok(scanned.allKeys.includes("nomor_sk_terakhir"));
    assert.ok(scanned.loopNames.includes("keluarga"));
    assert.ok(scanned.bracketWarnings.includes("pimpinan_unit_kerja"));
    assert.strictEqual(scanned.extraInputFields.length, 1);
    assert.strictEqual(scanned.extraInputFields[0].key, "nomor_sk_terakhir");
  });

  it("buildKp4DocumentModel mengisi keluarga, MKG, TMT gaji, kota, pimpinan_unit_kerja, dan otomatis '-' untuk kolom kosong", () => {
    const rec = {
      id: "22222222-2222-4222-8222-222222222222",
      tahun: 2026,
      nip: "H.7.199505032024052001",
      nama_lengkap: "Hikmia Rahadini Pradipta, S.I.P.",
      jns_kel: "P",
      jenis_peg: "Tenaga Kependidikan",
      status_kepegawaian: "Pegawai Undip Non ASN",
      kategori_template: "PTU",
      pangkat: "Setara Penata Muda",
      golongan: "Set. III/a",
      jabatan: "Pengadministrasi Data dan Informasi",
      unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
      atasan_nip: "197912142008101002",
      atasan_nama: "Muhammad Khamim, S.E.",
      atasan_jabatan: "Supervisor Pengembangan Kompetensi",
      atasan_unit: "Pengembangan Kompetensi",
      status: "menunggu_ttd_pengusul",
      data_tambahan: {
        nik: "3374074305950001",
        alamat: "jalan jalin",
        gaji_pokok: "Rp 10.000.000",
        masa_kerja_tahun: "2",
        masa_kerja_bulan: "5",
        tmt_gaji_pokok: "2026-01-01",
        kota_ttd: "Semarang",
        pasangan: {
          nama: "muhamad",
          tmp_lhr: "semarang",
          tgl_lhr: "1994-01-01",
          pekerjaan: "wiraswasta",
          penghasilan: "",
          tgl_menikah: "2026-12-07",
          ditanggung: true,
        },
        anak: [],
      },
    };

    const { placeholders } = kp4Doc.buildKp4DocumentModel(
      rec,
      { pengusulDataUrl: null, atasanDataUrl: null },
      undefined,
      { templatePlaceholderKeys: ["nomor_sk_terakhir", "pekerjaan_sampingan", "ttd_pengusul"] }
    );

    assert.strictEqual(placeholders.masa_kerja_tahun, "2");
    assert.strictEqual(placeholders.masa_kerja_bulan, "5");
    assert.strictEqual(placeholders.gaji_pokok, "Rp 10.000.000");
    assert.match(String(placeholders.tmt_gaji), /1 Januari 2026/);
    assert.strictEqual(placeholders.kota, "Semarang");
    assert.strictEqual(placeholders.pimpinan_unit_kerja, "Supervisor Pengembangan Kompetensi");
    assert.strictEqual(placeholders.nama_atasan, "Muhammad Khamim, S.E.");
    assert.strictEqual(placeholders.nip_atasan, "197912142008101002");

    // Kolom tidak terisi -> otomatis "-" (kecuali ttd_* yang harus tetap kosong saat belum ditandatangani)
    assert.strictEqual(placeholders.pekerjaan_sampingan, "-");
    assert.strictEqual(placeholders.penghasilan_sampingan, "-");
    assert.strictEqual(placeholders.gaji_pensiun, "-");
    assert.strictEqual(placeholders.nomor_sk_terakhir, "-");
    assert.strictEqual(placeholders.ttd_pengusul, "");

    // Loop susunan keluarga (baik {{#keluarga}} PNS maupun {{#keluarga_loop}} PTU) terisi lengkap
    assert.ok(Array.isArray(placeholders.keluarga) && placeholders.keluarga.length === 1);
    assert.ok(Array.isArray(placeholders.keluarga_loop) && placeholders.keluarga_loop.length === 1);
    assert.strictEqual(placeholders.keluarga_loop[0].nama, "muhamad");
    assert.strictEqual(placeholders.keluarga_loop[0].status, "Suami");
    assert.strictEqual(placeholders.keluarga_loop[0].status_anak, "Suami");
    assert.strictEqual(placeholders.keluarga_loop[0].keterangan, "Tanggungan");
    assert.strictEqual(placeholders.keluarga_loop[0].pekerjaan_sekolah, "wiraswasta");
    assert.match(placeholders.keluarga_loop[0].tgl_lahir, /1 Januari 1994 \/ \d+ th/);
    assert.ok(
      Number.isNaN(new Date(placeholders.keluarga_loop[0].tgl_lahir).getTime()),
      "tgl_lahir dengan umur tidak boleh ter-parse V8 Date agar GAS formatTanggalIndonesia_ tidak menghapus umur"
    );
  });

  it("normalizeSignaturePngDataUrl memangkas margin kosong TTD kecil dan menskalakan proporsional ke 465x216 (rasio 155:72)", () => {
    // Buat PNG 320x160 transparan dengan goresan kecil 36x28 di tengah (meniru TTD kecil di kanvas lebar)
    const w = 320;
    const h = 160;
    const raw = Buffer.alloc(h * (1 + w * 4));
    for (let y = 66; y < 94; y += 1) {
      for (let x = 142; x < 178; x += 1) {
        const idx = y * (1 + w * 4) + 1 + x * 4;
        raw[idx] = 17;
        raw[idx + 1] = 24;
        raw[idx + 2] = 39;
        raw[idx + 3] = 255;
      }
    }
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
    const crc32 = (b) => {
      let c = 0xffffffff;
      for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, "ascii");
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const srcPng = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const srcDataUrl = `data:image/png;base64,${srcPng.toString("base64")}`;

    const outDataUrl = kp4SigImg.normalizeSignaturePngDataUrl(srcDataUrl);
    assert.ok(outDataUrl && outDataUrl.startsWith("data:image/png;base64,"));
    const outBuf = Buffer.from(outDataUrl.split(",")[1], "base64");
    assert.strictEqual(outBuf.readUInt32BE(16), 465);
    assert.strictEqual(outBuf.readUInt32BE(20), 216);

    // Pastikan validSignature menerima hasil normalisasi
    const valid = kp4Doc.validateSignatureDataUrl(outDataUrl);
    assert.strictEqual(valid.valid, true);
  });

  it("DELETE /api/kp4/pengajuan/[id] tersedia, terbatas Admin/Super Admin, dan tombol Hapus Ajuan ada di Dashboard dan Pengaturan KP4", () => {
    const idRouteSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "kp4", "pengajuan", "[id]", "route.ts"),
      "utf8"
    );
    const dashPanelSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4DashboardPanel.tsx"),
      "utf8"
    );

    assert.match(idRouteSrc, /export async function DELETE\(/);
    assert.match(idRouteSrc, /if \(!user\.isAdmin\)/);
    assert.match(idRouteSrc, /event_type:\s*"pengajuan_deleted"/);
    assert.match(dashPanelSrc, /Hapus Ajuan/);
    assert.match(dashPanelSrc, /Konfirmasi Hapus Ajuan KP4/);
    assert.match(dashPanelSrc, /method:\s*"DELETE"/);
  });

  it("render custom DOCX mempertahankan font asli template (Times New Roman), mengganti [pimpinan_unit_kerja], dan otomatis '-' untuk tag kosong", async () => {
    const tplZip = new PizZip();
    tplZip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    tplZip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    tplZip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    tplZip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>{{gaji_</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr><w:t>pokok}}</w:t></w:r></w:p>' +
        '<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr><w:t>Sampingan: {{penghasilan_sampingan}} | Custom: {{kolom_kosong_lain}}</w:t></w:r></w:p>' +
        '<w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr><w:t>Mengetahui: [pimpinan_unit_kerja]</w:t></w:r></w:p>' +
        "</w:body></w:document>"
    );
    const tplBuf = tplZip.generate({ type: "nodebuffer" });
    const mockDb = {
      storage: {
        from() {
          return {
            async download() {
              return { data: new Blob([tplBuf]), error: null };
            },
          };
        },
      },
    };
    const out = await kp4Doc.generateKp4DocxBuffer({
      db: mockDb,
      template: {
        id: "tpl-custom",
        kategori: "PTU",
        nama: "Template Custom Font",
        tipe: "docx",
        storage_path: "templates/custom.docx",
        source: "kp4_templates",
      },
      record: {
        id: "33333333-3333-4333-8333-333333333333",
        tahun: 2026,
        nip: "H.7.199505032024052001",
        nama_lengkap: "Hikmia Rahadini",
        kategori_template: "PTU",
        atasan_jabatan: "Supervisor Pengembangan Kompetensi",
        status: "menunggu_ttd_pengusul",
        data_tambahan: { gaji_pokok: "Rp 10.000.000" },
      },
      signatures: { pengusulDataUrl: null, atasanDataUrl: null },
    });
    assert.strictEqual(out.usedCustomTemplate, true);
    const outXml = new PizZip(out.buffer).file("word/document.xml").asText();
    assert.ok(outXml.includes('w:ascii="Times New Roman"'), "Font asli template harus dipertahankan");
    assert.ok(outXml.includes("Rp 10.000.000"));
    assert.ok(outXml.includes("Sampingan: - | Custom: -"), "Kolom kosong harus otomatis menjadi '-'");
    assert.ok(outXml.includes("Mengetahui: Supervisor Pengembangan Kompetensi"));
  });
});

describe("Menu LOG (Khusus Super Admin) — RBAC, Posisi Sidebar & 4 Format Ekspor Rapi", () => {
  it("rute /log terdaftar strictly SUPER_ADMIN_ONLY (admin, user, normal ditolak)", () => {
    const logRoute = routes.resolveRouteByPath("/log");
    assert.ok(logRoute, "Rute /log harus terdaftar");
    assert.strictEqual(logRoute.view, "activity-log");
    assert.strictEqual(logRoute.title, "LOG");
    assert.strictEqual(logRoute.navId, "navActivityLog");

    assert.strictEqual(routes.canAccessRoute(logRoute, { role: "super_admin" }), true);
    assert.strictEqual(routes.canAccessRoute(logRoute, { role: "admin" }), false);
    assert.strictEqual(routes.canAccessRoute(logRoute, { role: "user" }), false);
    assert.strictEqual(routes.canAccessRoute(logRoute, { role: "normal" }), false);
  });

  it("SidebarNav menempatkan menu LOG paling bawah di bawah JAS dan dibatasi ketat Super Admin di client & API", () => {
    const sidebarSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "layout", "SidebarNav.tsx"),
      "utf8"
    );
    const clientSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "JavaScriptClient v2.txt"),
      "utf8"
    );
    const logsApiSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "logs", "route.ts"),
      "utf8"
    );
    const exportApiSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "logs", "export", "route.ts"),
      "utf8"
    );

    const idxJas = sidebarSrc.indexOf('id="navGroupJas"');
    const idxLog = sidebarSrc.indexOf('id="navActivityLog"');
    assert.ok(idxJas > 0 && idxLog > idxJas, "Menu LOG harus berada di bawah menu JAS");
    assert.match(clientSrc, /role === 'super_admin' && navActivityLog/);
    assert.match(clientSrc, /view === 'activity-log' && \(!SESSION\.user \|\| SESSION\.user\.role !== 'super_admin'\)/);
    assert.match(logsApiSrc, /user\.roleNormalized !== "super_admin"/);
    assert.match(exportApiSrc, /user\.roleNormalized !== "super_admin"/);
  });

  it("ekspor Excel (.xlsx), Spreadsheet (.csv), DOCX (.docx), dan HTML GDocs valid, rapi, dan aman formula/XSS", () => {
    const sampleRows = [
      {
        id: "sys-1",
        created_at: "2026-12-07T06:00:00.000Z",
        actor_nip: "198001012005011001",
        actor_nama: "=CMD('calc') Budi <script>",
        actor_role: "admin",
        actor_unit: "Direktorat SDM",
        action_type: "create",
        menu_key: "kp4",
        menu_label: "KP4 · Buat KP4",
        route_path: "/kp4/buat",
        resource_type: "Pengajuan KP4",
        resource_id: "id-1",
        summary: "Membuat pengajuan KP4 tahun 2026",
        source: "system",
      },
      {
        id: "sys-2",
        created_at: "2026-12-07T05:30:00.000Z",
        actor_nip: "199505032024052001",
        actor_nama: "Hikmia Rahadini",
        actor_role: "normal",
        actor_unit: "Direktorat SDM",
        action_type: "menu_access",
        menu_key: "profil-saya",
        menu_label: "Profil Saya",
        route_path: "/profil",
        resource_type: "Halaman Menu",
        resource_id: "-",
        summary: "Mengakses menu Profil Saya",
        source: "system",
      },
    ];
    const meta = {
      filterSummary: "Semua Aktivitas",
      exportedBy: "Super Admin (197001011995011001)",
      exportedAtWib: "07 Des 2026 14.00.00 WIB",
    };

    // 1. Excel (.xlsx)
    const xlsxBuf = logLib.buildActivityLogExcelBuffer(sampleRows, meta);
    assert.strictEqual(xlsxBuf[0], 0x50);
    assert.strictEqual(xlsxBuf[1], 0x4b);
    const wb = XLSX.read(xlsxBuf, { type: "buffer" });
    assert.deepStrictEqual(wb.SheetNames, ["Log Aktivitas", "Ringkasan"]);
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets["Log Aktivitas"], { header: 1 });
    assert.strictEqual(aoa[7][2], "'=CMD('calc') Budi <script>");

    // 2. Spreadsheet (.csv UTF-8 BOM)
    const csvBuf = logLib.buildActivityLogSpreadsheetCsvBuffer(sampleRows, meta);
    const csvText = csvBuf.toString("utf8");
    assert.ok(csvText.startsWith("\uFEFF"), "CSV harus diawali UTF-8 BOM");
    assert.ok(csvText.includes("'=CMD('calc') Budi <script>"));
    assert.ok(csvText.includes("Mengakses menu Profil Saya"));

    // 3. DOCX (.docx Landscape A4 rapi)
    const docxBuf = logLib.buildActivityLogDocxBuffer(sampleRows, meta);
    assert.strictEqual(docxBuf[0], 0x50);
    assert.strictEqual(docxBuf[1], 0x4b);
    const zip = new PizZip(docxBuf);
    const xml = zip.file("word/document.xml").asText();
    assert.ok(xml.includes('w:orient="landscape"'));
    assert.ok(xml.includes("<w:tblHeader/>"));
    assert.ok(xml.includes("<w:cantSplit/>"));
    assert.ok(xml.includes("&lt;script&gt;"));

    // 4. HTML GDocs anti-XSS
    const html = logLib.buildActivityLogHtmlDocument(sampleRows, meta);
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(html.includes("LAPORAN LOG AKTIVITAS SISTEM"));
  });
});

describe("KP4 — Nama Tutam {{pimpinan_unit_kerja}}, Sinkron Kolom Step 2 (PNS vs PTU) & Buat Ulang In-Place", () => {
  it("resolveKp4SignerFromData mengisi signer.tutam dari detail_tutam / gabungan tutam+unit dan memetakan ke {{pimpinan_unit_kerja}}", () => {
    const resTendik = kp4Signer.resolveKp4SignerFromData(
      {
        nip: "H.7.199505032024052001",
        nama_lengkap: "Hikmia Rahadini",
        jenis_peg: "Tendik",
        status_kepegawaian: "Pegawai Undip Non ASN",
        unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
        unit_es_iii: "Evaluasi dan Pengembangan Karier",
        unit_es_iv: "Pengembangan Kompetensi",
      },
      {
        tendikRows: [
          {
            nip: "197912142008101002",
            nama_lengkap: "Muhammad Khamim, S.E.",
            jabatan: "Supervisor",
            jabatan_level: "supervisor",
            detail_tutam: "Supervisor Pengembangan Kompetensi",
            unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
            unit_kerja: "Pengembangan Kompetensi",
            aktif: true,
          },
        ],
        dosenRows: [],
        atasanRows: [],
        pimpinanRows: [],
      }
    );

    assert.strictEqual(resTendik.ok, true);
    assert.strictEqual(resTendik.signer.tutam, "Supervisor Pengembangan Kompetensi");

    const resGenericFallback = kp4Signer.resolveKp4SignerFromData(
      {
        nip: "199001012020011001",
        nama_lengkap: "Dosen Contoh",
        jenis_peg: "Dosen",
        status_kepegawaian: "PNS",
        unit_es_ii: "Fakultas Teknik",
        unit_es_iii: "Departemen Informatika",
        unit_es_iv: "Prodi S1 Informatika",
      },
      {
        tendikRows: [],
        dosenRows: [
          {
            nip: "197505052000031001",
            nama_lengkap: "Dr. Kaprodi Contoh",
            jabatan: "Ketua Program Studi",
            jabatan_level: "kaprodi",
            detail_tutam: "",
            unit_es_ii: "Fakultas Teknik",
            prodi: "Prodi S1 Informatika",
            aktif: true,
          },
        ],
        atasanRows: [],
        pimpinanRows: [],
      }
    );

    assert.strictEqual(resGenericFallback.ok, true);
    assert.strictEqual(
      resGenericFallback.signer.tutam,
      "Ketua Program Studi Prodi S1 Informatika"
    );

    const { placeholders } = kp4Doc.buildKp4DocumentModel(
      {
        id: "44444444-4444-4444-8444-444444444444",
        tahun: 2026,
        nip: "H.7.199505032024052001",
        nama_lengkap: "Hikmia Rahadini",
        kategori_template: "PTU",
        atasan_nama: "Muhammad Khamim, S.E.",
        atasan_nip: "197912142008101002",
        atasan_jabatan: "Supervisor",
        atasan_resolution_meta: {
          atasanTutam: "Supervisor Pengembangan Kompetensi",
        },
        status: "menunggu_ttd_pengusul",
        data_tambahan: { gaji_pokok: "Rp 10.000.000" },
      },
      { pengusulDataUrl: null, atasanDataUrl: null }
    );

    assert.strictEqual(placeholders.pimpinan_unit_kerja, "Supervisor Pengembangan Kompetensi");
    assert.strictEqual(placeholders.PIMPINAN_UNIT_KERJA, "Supervisor Pengembangan Kompetensi");
    assert.strictEqual(placeholders.tutam_atasan_langsung, "Supervisor Pengembangan Kompetensi");
  });

  it("extractPlaceholdersFromTemplateText memetakan matchedFieldTags PNS vs PTU Non ASN secara akurat", () => {
    const pnsText = [
      "NIK: {{nik}}",
      "Status: {{status_perkawinan}}",
      "MKG: {{masa_kerja_tahun}} tahun {{masa_kerja_bulan}} bulan",
      "Digaji Menurut: {{dasar_gaji}} gaji pokok {{gaji_pokok}} mulai {{tmt_gaji}}",
      "{{#keluarga}}{{no}} {{nama}} {{tgl_lahir}} {{tgl_perkawinan}} {{pekerjaan_sekolah}} {{status}} {{keterangan}}{{/keluarga}}",
      "{{kota}}, {{tanggal_surat}}",
      "{{pimpinan_unit_kerja}}",
    ].join("\n");

    const pnsScanned = kp4Doc.extractPlaceholdersFromTemplateText(pnsText, "gdocs_txt");
    assert.deepStrictEqual(pnsScanned.matchedFieldTags.dasar_gaji, ["dasar_gaji"]);
    assert.ok(pnsScanned.matchedFieldTags.mkg_tahun.includes("masa_kerja_tahun"));
    assert.ok(pnsScanned.matchedFieldTags.mkg_bulan.includes("masa_kerja_bulan"));
    assert.ok(pnsScanned.matchedFieldTags.tmt_gaji.includes("tmt_gaji"));
    assert.ok(pnsScanned.matchedFieldTags.pimpinan_unit_kerja.includes("pimpinan_unit_kerja"));
    assert.deepStrictEqual(pnsScanned.loopNames, ["keluarga"]);
    assert.strictEqual(pnsScanned.matchedFieldTags.pekerjaan_sampingan, undefined);

    const ptuText = [
      "NPPU: {{nip}}",
      "Gaji: {{gaji_pokok}}",
      "Sampingan: {{pekerjaan_sampingan}} / {{penghasilan_sampingan}}",
      "{{#keluarga_loop}}{{no}} {{nama}} {{tgl_lahir}} {{tgl_perkawinan}} {{pekerjaan_sekolah}} {{status_anak}} {{keterangan}}{{/keluarga_loop}}",
    ].join("\n");

    const ptuScanned = kp4Doc.extractPlaceholdersFromTemplateText(ptuText, "gdocs_txt");
    assert.deepStrictEqual(ptuScanned.matchedFieldTags.pekerjaan_sampingan, ["pekerjaan_sampingan"]);
    assert.strictEqual(ptuScanned.matchedFieldTags.dasar_gaji, undefined);
    assert.deepStrictEqual(ptuScanned.loopNames, ["keluarga_loop"]);
  });

  it("canRemakeKp4Pengajuan hanya mengizinkan pemilik pengajuan pada semua status (anti-IDOR) dan PATCH mendukung remake in-place", () => {
    const owner = { nip: "H.7.199505032024052001", isAdmin: false };
    const otherUser = { nip: "198001012005011001", isAdmin: false };
    const adminUser = { nip: "197001011995011001", isAdmin: true };

    for (const status of [
      "draft",
      "menunggu_ttd_pengusul",
      "menunggu_ttd_atasan",
      "dikembalikan_perbaikan",
      "disetujui",
      "selesai",
    ]) {
      const rec = { nip: "H.7.199505032024052001", status };
      assert.strictEqual(
        kp4Perms.canRemakeKp4Pengajuan(owner, rec),
        true,
        `Pemilik harus boleh buat ulang pada status ${status}`
      );
      assert.strictEqual(kp4Perms.canRemakeKp4Pengajuan(otherUser, rec), false);
      assert.strictEqual(kp4Perms.canRemakeKp4Pengajuan(adminUser, rec), false);
    }

    // canEditKp4Pengajuan reguler tetap ketat
    assert.strictEqual(
      kp4Perms.canEditKp4Pengajuan(owner, { nip: "H.7.199505032024052001", status: "selesai" }),
      false
    );

    const patchRouteSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "app", "api", "kp4", "pengajuan", "[id]", "route.ts"),
      "utf8"
    );
    const wizardSrc = fs.readFileSync(
      path.resolve(__dirname, "..", "src", "components", "kp4", "Kp4BuatWizard.tsx"),
      "utf8"
    );

    assert.match(patchRouteSrc, /canRemakeKp4Pengajuan\(user, existing\)/);
    assert.match(patchRouteSrc, /event_type:\s*"pengajuan_remade"/);
    assert.match(patchRouteSrc, /updatePayload\.completed_at\s*=\s*null/);
    assert.match(wizardSrc, /handleRemakeSubmission\(row\)/);
    assert.match(wizardSrc, /<span>Buat Ulang<\/span>/);
    assert.match(wizardSrc, /Pimpinan Unit Kerja \(\$\{formatTemplateTags\("pimpinan_unit_kerja"/);
    assert.match(wizardSrc, /hasTemplateField\("mkg_tahun"\)/);
    assert.match(wizardSrc, /hasTemplateField\("tmt_gaji"\)/);
    assert.match(wizardSrc, /id="kp4DasarGaji"/);
  });
});
