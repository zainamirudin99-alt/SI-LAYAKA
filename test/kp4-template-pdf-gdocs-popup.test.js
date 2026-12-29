"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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

function buildValidDocxBuffer() {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types/>');
  zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>KP4 TEMPLATE ASLI</w:t></w:r></w:p></w:body></w:document>");
  return zip.generate({ type: "nodebuffer" });
}

describe("KP4 — Template GDocs Fidelity, Template-Only PDF, Non-Downloadable Ringkasan & Mini Pop-up GDocs", () => {
  it("TemplateEngine.gs meng-escape tag regex sebelum container.findText() agar tag [ttd_*] tidak memicu loop huruf satuan / timeout GAS", () => {
    const engineGs = readRepoFile("TemplateEngine.gs v2.txt");
    assert.ok(
      !/container\.findText\(\s*tagText\s*\)/.test(engineGs),
      "container.findText(tagText) mentah tidak boleh ada lagi di TemplateEngine.gs v2.txt"
    );
    assert.match(engineGs, /escapeRegex_\(tagText\)/);
    assert.match(engineGs, /container\.findText\(safePattern\)/);
  });

  it("convertKp4DocxBufferToGoogleDoc mengonversi buffer DOCX Template Asli menjadi URL Google Docs asli via GAS", async () => {
    const prevGasUrl = process.env.GOOGLE_SCRIPT_URL;
    process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/MOCK_DEPLOY/exec";
    try {
      const docxBuf = buildValidDocxBuffer();
      let calledMethod = "";
      const mockFetch = async (_url, opts) => {
        const parsed = JSON.parse(opts.body);
        calledMethod = parsed.method;
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              success: true,
              fileId: "1AbCdEfGhIjKlMnOpQrStUvWxYz123456",
              gdocsUrl: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit",
            });
          },
        };
      };

      const res = await docLib.convertKp4DocxBufferToGoogleDoc({
        docxBuffer: docxBuf,
        filenameBase: "KP4-RIFKI-2026",
        fetchImpl: mockFetch,
      });

      assert.strictEqual(calledMethod, "convertDocxBase64ToGoogleDoc");
      assert.strictEqual(res.gdocsId, "1AbCdEfGhIjKlMnOpQrStUvWxYz123456");
      assert.strictEqual(
        res.gdocsUrl,
        "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit"
      );
      assert.strictEqual(
        res.previewUrl,
        "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview"
      );
    } finally {
      if (prevGasUrl === undefined) delete process.env.GOOGLE_SCRIPT_URL;
      else process.env.GOOGLE_SCRIPT_URL = prevGasUrl;
    }
  });

  it("convertKp4DocxBufferToPdf fallback ke GAS convertDocxToPdf dan mengembalikan biner PDF Template Asli (bukan Ringkasan)", async () => {
    const prevGasUrl = process.env.GOOGLE_SCRIPT_URL;
    process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/MOCK_DEPLOY/exec";
    try {
      const docxBuf = buildValidDocxBuffer();
      const fakePdfBytes = Buffer.from("%PDF-1.4\n" + "0".repeat(600));
      const seenMethods = [];

      const mockFetch = async (url, opts) => {
        if (String(url).includes("drive.google.com/uc?export=download")) {
          return {
            ok: true,
            status: 200,
            async arrayBuffer() {
              return fakePdfBytes.buffer.slice(
                fakePdfBytes.byteOffset,
                fakePdfBytes.byteOffset + fakePdfBytes.byteLength
              );
            },
          };
        }
        const parsed = JSON.parse(opts.body);
        seenMethods.push(parsed.method);
        if (parsed.method === "convertDocxBase64ToGoogleDoc") {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({ success: false, message: "Advanced Drive off" });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              success: true,
              fileId: "1PdfConvertedTemplateFileId123456",
              pdfUrl: "https://drive.google.com/file/d/1PdfConvertedTemplateFileId123456/view",
            });
          },
        };
      };

      const res = await docLib.convertKp4DocxBufferToPdf({
        docxBuffer: docxBuf,
        filenameBase: "KP4-RIFKI-2026",
        actor: { nip: "H.7.199803202024051001", nama: "Rifki" },
        fetchImpl: mockFetch,
      });

      assert.deepStrictEqual(seenMethods, ["convertDocxBase64ToGoogleDoc", "convertDocxToPdf"]);
      assert.strictEqual(res.source, "gas_convert_pdf");
      assert.ok(Buffer.isBuffer(res.pdfBuffer));
      assert.strictEqual(res.pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
    } finally {
      if (prevGasUrl === undefined) delete process.env.GOOGLE_SCRIPT_URL;
      else process.env.GOOGLE_SCRIPT_URL = prevGasUrl;
    }
  });

  it("document/route.ts tidak fallback ke PDF Ringkasan bawaan, tidak kirim docs.google.com/document/create kosong, dan memakai konversi Template Asli", () => {
    const docRoute = readRepoFile("src/app/api/kp4/pengajuan/[id]/document/route.ts");
    assert.ok(!docRoute.includes("generateKp4PdfDocument"), "document/route.ts tidak boleh fallback ke PDF Ringkasan");
    assert.ok(!docRoute.includes("generateAndStoreKp4Document"), "Preview route tetap read-only tanpa generateAndStoreKp4Document");
    assert.ok(!docRoute.includes("docs.google.com/document/create"), "format=gdocs tidak boleh membuka dokumen kosong");
    assert.ok(!docRoute.includes("docs.google.com/gview"), "format=gdocs tidak boleh mengembalikan viewer sementara gview");
    assert.match(docRoute, /storedPdfIsFromTemplate/);
    assert.match(docRoute, /convertKp4DocxBufferToPdf/);
    assert.match(docRoute, /convertKp4DocxBufferToGoogleDoc/);
    assert.match(docRoute, /displayFilename/);
    assert.match(docRoute, /hasTemplateDocument/);
  });

  it("Kp4DocumentPreviewModal menyembunyikan tombol download pada Ringkasan Data & membuka mini pop-up Google Docs (tanpa window.open async)", () => {
    const modalSrc = readRepoFile("src/components/kp4/Kp4DocumentPreviewModal.tsx");
    const postStepsSrc = readRepoFile("src/components/kp4/Kp4PostGenerateSteps.tsx");
    const dialogSrc = readRepoFile("src/components/kp4/Kp4GdocsLinkDialog.tsx");
    const kp4Css = readRepoFile("src/components/kp4/kp4.css");

    // Ringkasan tidak bisa diunduh
    assert.match(modalSrc, /Ringkasan Data hanya untuk pratinjau cepat dan tidak dapat diunduh/);
    assert.match(modalSrc, /!canDownloadTemplate/);
    assert.match(modalSrc, /Lihat Template Asli/);

    // Tidak ada window.open setelah await di handleOpenGdocs
    assert.ok(!modalSrc.includes("window.open("), "Kp4DocumentPreviewModal tidak boleh memakai window.open async");
    assert.ok(!postStepsSrc.includes("window.open("), "Kp4PostGenerateSteps tidak boleh memakai window.open async");

    // Mini pop-up Google Docs dengan input link, tombol Salin, dan link native target=_blank
    assert.match(modalSrc, /<Kp4GdocsLinkDialog/);
    assert.match(postStepsSrc, /<Kp4GdocsLinkDialog/);
    assert.match(dialogSrc, /id="kp4GdocsLinkField"/);
    assert.match(dialogSrc, /navigator\.clipboard\.writeText/);
    assert.match(dialogSrc, /Buka Tautan Google Docs/);
    assert.match(dialogSrc, /target="_blank"/);
    assert.match(kp4Css, /\.kp4-mini-modal-backdrop/);
    assert.match(kp4Css, /\.kp4-summary-foot-note/);
  });
});
