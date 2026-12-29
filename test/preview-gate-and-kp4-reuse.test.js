const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");
const PizZip = require("pizzip");

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const docLib = require("../src/lib/kp4/document.ts");

function readRepoFile(relPath) {
  return fs.readFileSync(path.resolve(__dirname, "..", relPath), "utf8");
}

function makePngDataUrl(seed = 1) {
  const w = 16;
  const h = 16;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (stride + 1) + 1 + x * 4;
      raw[i] = (17 + seed * 13) & 0xff;
      raw[i + 1] = 24;
      raw[i + 2] = 39;
      raw[i + 3] = x === y ? 255 : 0;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

function buildMockKp4TemplateDocx() {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    "word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      `<w:p><w:r><w:t>${"SURAT KETERANGAN TUNJANGAN KELUARGA KP4 UNIVERSITAS DIPONEGORO ".repeat(6)}</w:t></w:r></w:p>` +
      "<w:p><w:r><w:t>Nama: {{nama_lengkap}} | NIP: {{nip}}</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>Mengetahui: {{atasan_nama}}</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>{{ttd_atasan_langsung}}</w:t></w:r></w:p>" +
      "<w:p><w:r><w:t>{{ttd_pengusul}}</w:t></w:r></w:p>" +
      "</w:body></w:document>"
  );
  return zip.generate({ type: "nodebuffer" });
}

describe("KP4 In-Place Document Reuse (Staged DOCX & Google Docs NamedRange)", () => {
  it("staged DOCX menyimpan anchor TTD tanpa tampil di file bersih, lalu TTD pengusul & atasan disuntik in-place", async () => {
    const tplBuf = buildMockKp4TemplateDocx();
    let templateDownloads = 0;
    const fakeDb = {
      storage: {
        from() {
          return {
            async download() {
              templateDownloads += 1;
              return {
                data: {
                  async arrayBuffer() {
                    return tplBuf.buffer.slice(
                      tplBuf.byteOffset,
                      tplBuf.byteOffset + tplBuf.byteLength
                    );
                  },
                },
                error: null,
              };
            },
          };
        },
      },
    };
    const record = {
      id: "00000000-0000-0000-0000-000000000201",
      tahun: 2026,
      nip: "H.7.199803202024051001",
      nama_lengkap: "Rifki Rokhanudin, S.Si.",
      kategori_template: "PTU",
      status: "menunggu_ttd_pengusul",
      atasan_nama: "Srianto, S.H., M.Si.",
      atasan_nip: "197610251999031004",
      atasan_jabatan: "Manajer",
    };

    // Tahap 2: Generate awal (belum ada TTD)
    const step2 = await docLib.generateKp4DocxBuffer({
      record,
      signatures: { pengusulDataUrl: null, atasanDataUrl: null },
      template: {
        id: "tpl-kp4",
        kategori: "PTU",
        nama: "KP4 PTU NON ASN",
        tipe: "docx",
        storage_path: "templates/kp4-ptu.docx",
      },
      db: fakeDb,
      keepStagedBuffer: true,
    });
    assert.strictEqual(templateDownloads, 1);
    assert.strictEqual(step2.usedCustomTemplate, true);
    assert.ok(Buffer.isBuffer(step2.stagedBuffer));
    assert.strictEqual(docLib.countDocxMediaImages(step2.buffer), 0);

    const step2CleanXml = new PizZip(step2.buffer).file("word/document.xml").asText();
    assert.ok(step2CleanXml.includes("Rifki Rokhanudin, S.Si."));
    assert.ok(!step2CleanXml.includes(docLib.KP4_SIG_ANCHOR_PENGUSUL));
    assert.ok(!step2CleanXml.includes(docLib.KP4_SIG_ANCHOR_ATASAN));

    const step2StagedXml = new PizZip(step2.stagedBuffer).file("word/document.xml").asText();
    assert.ok(step2StagedXml.includes(docLib.KP4_SIG_ANCHOR_PENGUSUL));
    assert.ok(step2StagedXml.includes(docLib.KP4_SIG_ANCHOR_ATASAN));

    // Tahap 3: Pengusul TTD langsung ke stagedBuffer (tanpa download ulang template!)
    const sigPengusul1 = makePngDataUrl(1);
    const step3 = docLib.patchKp4StagedDocxWithSignatures(step2.stagedBuffer, {
      pengusulDataUrl: sigPengusul1,
      atasanDataUrl: null,
    });
    assert.strictEqual(step3.injectedPengusul, true);
    assert.strictEqual(step3.injectedAtasan, false);
    assert.strictEqual(docLib.countDocxMediaImages(step3.publishedBuffer), 1);
    const step3CleanXml = new PizZip(step3.publishedBuffer).file("word/document.xml").asText();
    assert.ok(!step3CleanXml.includes(docLib.KP4_SIG_ANCHOR_ATASAN));

    // Ubah TTD Pengusul in-place
    const sigPengusul2 = makePngDataUrl(2);
    const step3Resign = docLib.patchKp4StagedDocxWithSignatures(step3.nextStagedBuffer, {
      pengusulDataUrl: sigPengusul2,
      atasanDataUrl: null,
    });
    assert.strictEqual(step3Resign.injectedPengusul, true);
    assert.strictEqual(docLib.countDocxMediaImages(step3Resign.publishedBuffer), 1);

    // Tahap Review: Atasan TTD langsung ke nextStagedBuffer (tetap 0 download template!)
    const sigAtasan = makePngDataUrl(3);
    const stepFinal = docLib.patchKp4StagedDocxWithSignatures(step3Resign.nextStagedBuffer, {
      pengusulDataUrl: null,
      atasanDataUrl: sigAtasan,
    });
    assert.strictEqual(stepFinal.injectedAtasan, true);
    assert.strictEqual(docLib.countDocxMediaImages(stepFinal.publishedBuffer), 2);
    assert.strictEqual(
      docLib.docxContainsAtasanSignatureImage(stepFinal.publishedBuffer, record.atasan_nama),
      true
    );
    const finalXml = new PizZip(stepFinal.publishedBuffer).file("word/document.xml").asText();
    assert.ok(finalXml.includes("Rifki Rokhanudin, S.Si."));
    assert.ok(!finalXml.includes(docLib.KP4_SIG_ANCHOR_PENGUSUL));
    assert.ok(!finalXml.includes(docLib.KP4_SIG_ANCHOR_ATASAN));
    assert.strictEqual(templateDownloads, 1);
  });

  it("GAS mendukung NamedRange anchor (SILAYAKA_SIG_PENGUSUL / SILAYAKA_SIG_ATASAN) dan RPC updateDocumentSignatures", () => {
    const engineGs = readRepoFile("TemplateEngine.gs v2.txt");
    assert.match(engineGs, /SILAYAKA_SIG_PENGUSUL/);
    assert.match(engineGs, /SILAYAKA_SIG_ATASAN/);
    assert.match(engineGs, /function updateSignaturesInDoc_\(doc,\s*payload\)/);
    assert.match(engineGs, /attachSignatureNamedRange_/);

    const docGenGs = readRepoFile("DocumentGenerator.gs v2.txt");
    assert.match(docGenGs, /function updateDocumentSignatures\(sessionToken,\s*payload\)/);
    assert.match(docGenGs, /preserveSignatureAnchors === true/);
  });

  it("KP4 UI menonaktifkan tombol Preview jika dokumen belum ter-generate dan API Preview murni read-only", () => {
    const docRoute = readRepoFile("src/app/api/kp4/pengajuan/[id]/document/route.ts");
    assert.ok(!docRoute.includes("generateAndStoreKp4Document"));
    assert.match(docRoute, /DOCUMENT_NOT_GENERATED/);

    const postGen = readRepoFile("src/components/kp4/Kp4PostGenerateSteps.tsx");
    assert.match(postGen, /disabled=\{!hasGeneratedDoc \|\| submitting\}/);
    assert.match(postGen, /disabled=\{!hasGeneratedDoc\}/);

    const signRoute = readRepoFile("src/app/api/kp4/pengajuan/[id]/sign/route.ts");
    assert.match(signRoute, /reuseExistingDocument:\s*canReuseExistingDoc/);
    assert.match(signRoute, /existingGdocsId:\s*existing\.dokumen_gdocs_id/);
  });
});

describe("Gate Tombol Preview Mati Dulu di Semua Menu Lain (Kontrak Hanya Perjanjian Kerja)", () => {
  it("semua tombol Preview dokumen hasil generate dimulai dalam kondisi disabled + btn-preview-locked", () => {
    const indexHtml = readRepoFile("Index v2.txt");
    const gatedButtons = [
      "optA_previewBtn",
      "optB_previewBtn",
      "skKp_previewBtn",
      "pensiun_previewDpcpBtn",
      "pensiun_previewSuperBtn",
      "skNonAsn_previewBtn",
      "kontrak_previewBtn",
      "buatSk_btnPreview",
    ];

    for (const id of gatedButtons) {
      const re = new RegExp(`<button[^>]*id="${id}"[^>]*>`, "i");
      const m = indexHtml.match(re);
      assert.ok(m, `Tombol #${id} harus ditemukan di Index v2.txt`);
      assert.match(m[0], /\bdisabled\b/, `Tombol #${id} harus disabled secara default`);
      assert.match(m[0], /btn-preview-locked/, `Tombol #${id} harus memakai class btn-preview-locked`);
    }
  });

  it("menu lain & Kontrak Perjanjian Kerja membuka file hasil generate dari cache tanpa memanggil RPC preview ulang", () => {
    const clientJs = readRepoFile("public/si-layaka-client.js");

    assert.match(clientJs, /function setGeneratedPreviewReady_/);
    assert.match(clientJs, /function resetGeneratedPreview_/);
    assert.match(clientJs, /function openGeneratedPreviewFromCache_/);

    // Pastikan setiap handler preview memakai openGeneratedPreviewFromCache_
    assert.match(clientJs, /function pensiunRunPreviewDpcp\(\)\s*\{\s*openGeneratedPreviewFromCache_\('pensiun_dpcp'/);
    assert.match(clientJs, /function pensiunRunPreviewSuper\(\)\s*\{\s*openGeneratedPreviewFromCache_\('pensiun_super'/);
    assert.match(clientJs, /function submitPreviewSkKpNonAsn\(\)\s*\{\s*openGeneratedPreviewFromCache_\('skKp'/);
    assert.match(clientJs, /function submitPreviewSkPensiunNonAsn\(\)\s*\{\s*openGeneratedPreviewFromCache_\('skPensiunNonAsn'/);
    assert.match(clientJs, /async function previewKontrakUserSelf\(usulanId\)\s*\{\s*openGeneratedPreviewFromCache_\('kontrak_self_' \+ usulanId/);
    assert.match(clientJs, /async function buatSkPreview\(\)\s*\{\s*openGeneratedPreviewFromCache_\('buat_sk'/);

    // Self-service Kontrak Perjanjian Kerja menyimpan cache per usulanId dan meng-gate tombol
    assert.match(clientJs, /id="usulan_previewBtn_\$\{u\.id\}"/);
    assert.match(clientJs, /setGeneratedPreviewReady_\('kontrak_self_' \+ usulanId/);
  });

  it("sub-menu Kontrak selain Perjanjian Kerja dan preview template tetap utuh tidak dinonaktifkan", () => {
    const indexHtml = readRepoFile("Index v2.txt");

    // Evaluasi TKK, SKP Tendik, Contoh Hasil Kerja, Preview Template Buat SK harus tetap bebas disabled
    const evalBtn = indexHtml.match(/<button[^>]*onclick="previewDocxEvaluasiTkk\(\)"[^>]*>/i);
    assert.ok(evalBtn && !/\bdisabled\b/i.test(evalBtn[0]), "Preview Evaluasi TKK tidak boleh diubah/disabled");

    const skpBtn = indexHtml.match(/<button[^>]*onclick="previewSkpTendikModal\(\)"[^>]*>/i);
    assert.ok(skpBtn && !/\bdisabled\b/i.test(skpBtn[0]), "Preview SKP Tendik tidak boleh diubah/disabled");

    const contohBtn = indexHtml.match(/<button[^>]*id="btnPreviewContohHasilKerja"[^>]*>/i);
    assert.ok(contohBtn && !/\bdisabled\b/i.test(contohBtn[0]), "Preview Contoh Hasil Kerja tidak boleh diubah/disabled");

    const tplBtn = indexHtml.match(/<button[^>]*id="buatSk_btnPreviewTemplate"[^>]*>/i);
    assert.ok(tplBtn && !/\bdisabled\b/i.test(tplBtn[0]), "Preview Template Buat SK tidak boleh diubah/disabled");
  });
});
