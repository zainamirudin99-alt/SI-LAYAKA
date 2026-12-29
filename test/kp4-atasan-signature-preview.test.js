const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");
const zlib = require("node:zlib");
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

function makePngDataUrl() {
  const w = 16;
  const h = 16;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (stride + 1) + 1 + x * 4;
      raw[i] = 17;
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

describe("KP4 Preview — Keutuhan Tanda Tangan Atasan Langsung", () => {
  it("countDocxMediaImages & docxContainsAtasanSignatureImage membedakan dokumen dengan vs tanpa TTD atasan", async () => {
    const sigPng = makePngDataUrl();
    const record = {
      id: "00000000-0000-0000-0000-000000000099",
      tahun: 2026,
      nip: "H.7.199803202024051001",
      nama_lengkap: "Rifki Rokhanudin, S.Si.",
      kategori_template: "PTU",
      status: "disetujui",
      atasan_nama: "Mona Martinasari, S.T., M.M.",
      atasan_nip: "H.7.198705102021042001",
      atasan_jabatan: "Supervisor Perencanaan",
    };

    const onlyPengusul = await docLib.generateKp4DocxBuffer({
      record,
      signatures: { pengusulDataUrl: sigPng, atasanDataUrl: null },
    });
    assert.strictEqual(docLib.countDocxMediaImages(onlyPengusul.buffer), 1);
    assert.strictEqual(
      docLib.docxContainsAtasanSignatureImage(onlyPengusul.buffer, record.atasan_nama),
      false
    );

    const withBoth = await docLib.generateKp4DocxBuffer({
      record,
      signatures: { pengusulDataUrl: sigPng, atasanDataUrl: sigPng },
    });
    assert.strictEqual(docLib.countDocxMediaImages(withBoth.buffer), 2);
    assert.strictEqual(
      docLib.docxContainsAtasanSignatureImage(withBoth.buffer, record.atasan_nama),
      true
    );
  });

  it("injectKp4SignaturesIntoZip menyuntikkan TTD atasan untuk variasi spasi/huruf besar/alias", async () => {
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
        '<w:p><w:r><w:t>{{ TTD_ATASAN_LANGSUNG }}</w:t></w:r></w:p><w:p><w:r><w:t>{{ttd_pengusul}}</w:t></w:r></w:p>' +
        `<w:p><w:r><w:t>${"Nama Pejabat Penandatangan dan Pengusul KP4 Pegawai Tetap Undip ".repeat(6)}</w:t></w:r></w:p>` +
        '</w:body></w:document>'
    );
    const tplBuf = zip.generate({ type: "nodebuffer" });

    // Uji helper regex lewat generateKp4DocxBuffer dengan fake db storage download
    const fakeDb = {
      storage: {
        from() {
          return {
            async download() {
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
    const sigPng = makePngDataUrl();
    const res = await docLib.generateKp4DocxBuffer({
      record: {
        id: "00000000-0000-0000-0000-000000000100",
        tahun: 2026,
        nip: "199001012020011001",
        nama_lengkap: "Test Pegawai",
        kategori_template: "PTU",
        status: "disetujui",
        atasan_nama: "Pejabat Uji",
      },
      signatures: { pengusulDataUrl: sigPng, atasanDataUrl: sigPng },
      template: {
        id: "tpl-1",
        kategori: "PTU",
        nama: "Template Custom",
        tipe: "docx",
        storage_path: "templates/custom.docx",
      },
      db: fakeDb,
    });
    assert.strictEqual(res.usedCustomTemplate, true);
    assert.strictEqual(docLib.countDocxMediaImages(res.buffer), 2);
    assert.strictEqual(
      docLib.docxContainsAtasanSignatureImage(res.buffer, "Pejabat Uji"),
      true
    );
  });

  it("review/route.ts tidak fallback ke GDocs lama tanpa TTD atasan, dan document/route.ts read-only tanpa generate ulang saat preview", () => {
    const reviewSrc = readRepoFile("src/app/api/kp4/pengajuan/[id]/review/route.ts");
    assert.match(reviewSrc, /gdocs_has_atasan_sig/);
    assert.match(reviewSrc, /gdocs_atasan_sig_hash/);
    assert.match(reviewSrc, /isGdocsTemplate \? null : existing\.dokumen_gdocs_id/);
    assert.match(reviewSrc, /reuseExistingDocument:\s*true/);

    const docRouteSrc = readRepoFile("src/app/api/kp4/pengajuan/[id]/document/route.ts");
    assert.ok(
      !docRouteSrc.includes("generateAndStoreKp4Document"),
      "Preview route tidak boleh memicu generateAndStoreKp4Document (harus read-only)"
    );
    assert.match(docRouteSrc, /DOCUMENT_NOT_GENERATED/);
    assert.match(docRouteSrc, /gdocsMissingAtasanWarning/);

    const docLibSrc = readRepoFile("src/lib/kp4/document.ts");
    assert.match(docLibSrc, /KP4_ATASAN_SIG_PLACEHOLDER_KEYS/);
    assert.match(docLibSrc, /tanda_tangan_atasan/);
    assert.match(docLibSrc, /lightContext/);
    assert.match(docLibSrc, /tryUpdateGoogleDocsSignaturesInPlace/);
    assert.match(docLibSrc, /patchKp4StagedDocxWithSignatures/);

    const modalSrc = readRepoFile("src/components/kp4/Kp4DocumentPreviewModal.tsx");
    assert.match(modalSrc, /gdocsMissingAtasanWarning/);

    const reviewPanelSrc = readRepoFile("src/components/kp4/Kp4ReviewPanel.tsx");
    assert.match(reviewPanelSrc, /cacheKey=\{previewCacheKey\}/);
  });
});
