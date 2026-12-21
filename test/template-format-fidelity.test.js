const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require("../src/server/legacy-api/rpc.js");

describe("Kesesuaian Format Output Template (GDocs -> GDocs, Word -> DOCX) di Menu Non-Kontrak", () => {
  it("isTemplateDocxStrict membedakan template GDocs vs MS Word (.docx) secara ketat", () => {
    const { isTemplateDocxStrict } = rpcHandler._internals;

    // Template eksplisit Google Docs TIDAK PERNAH dianggap DOCX
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: "gdocs", file_id: "1AbCdEfGhIjKlMnOpQrStUvWxYz12345" }),
      false
    );
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: "gdrive", file_id: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz12345/edit" }),
      false
    );
    // Template eksplisit MS Word (.docx) selalu true
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: "docx", file_id: "https://xyz.supabase.co/storage/v1/object/public/lampiran-usulan/templates/sk.docx" }),
      true
    );
    // Legacy row tanpa kolom tipe: Drive ID -> GDocs (false), storage/docx -> DOCX (true)
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: null, file_id: "1AbCdEfGhIjKlMnOpQrStUvWxYz12345" }),
      false
    );
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: null, file_id: "templates/1700000-sk.docx" }),
      true
    );
    assert.strictEqual(
      isTemplateDocxStrict({ tipe: null, file_id: "https://xyz.supabase.co/storage/v1/object/public/lampiran-usulan/templates/sk.docx" }),
      true
    );
  });

  it("generateSkKpNonAsn & generateSkPensiunNonAsn memeriksa isTemplateDocxStrict sehingga template GDocs tidak pernah bocor menjadi .docx", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    const kpStart = rpcSrc.indexOf("async generateSkKpNonAsn(args)");
    const kpEnd = rpcSrc.indexOf("async getNonAsnEmployeesList(args)", kpStart);
    assert.ok(kpStart > 0 && kpEnd > kpStart);
    const kpSrc = rpcSrc.slice(kpStart, kpEnd);
    assert.match(kpSrc, /const isDocxTemplate = isTemplateDocxStrict\(tmpl\);/);
    assert.match(kpSrc, /if \(isDocxTemplate\)/);
    assert.match(kpSrc, /tipeTemplate:\s*'gdocs'/);
    assert.match(kpSrc, /outputType:\s*'gdocs'/);
    assert.match(kpSrc, /parseGasResponse\(response,\s*'generateSkKpNonAsn-GAS'\)/);
    assert.ok(!kpSrc.includes("let isDocxProcessed = false"), "Tidak boleh mencoba downloadTemplateBuffer sebelum cek tipe template");

    const penStart = rpcSrc.indexOf("async generateSkPensiunNonAsn(args)");
    const penEnd = rpcSrc.indexOf("async previewSkKpNonAsn(args)", penStart);
    assert.ok(penStart > 0 && penEnd > penStart);
    const penSrc = rpcSrc.slice(penStart, penEnd);
    assert.match(penSrc, /const isDocxTemplate = isTemplateDocxStrict\(tmpl\);/);
    assert.match(penSrc, /if \(isDocxTemplate\)/);
    assert.match(penSrc, /tipeTemplate:\s*'gdocs'/);
    assert.match(penSrc, /outputType:\s*'gdocs'/);
    assert.match(penSrc, /parseGasResponse\(response,\s*'generateSkPensiunNonAsn-GAS'\)/);
    assert.ok(!penSrc.includes("let isDocxProcessed = false"), "Tidak boleh mencoba downloadTemplateBuffer sebelum cek tipe template");
  });

  it("generateSkBaru & previewSkBaru tidak pernah mengembalikan URL master template GDocs saat GAS gagal dan mendukung preview GDocs", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    const skStart = rpcSrc.indexOf("async generateSkBaru(args)");
    const skEnd = rpcSrc.indexOf("async previewSkBaru(args)", skStart);
    assert.ok(skStart > 0 && skEnd > skStart);
    const skSrc = rpcSrc.slice(skStart, skEnd);

    assert.match(skSrc, /isTemplateDocxStrict\(tmpl\)/);
    assert.match(skSrc, /parseGasResponse\(gasResponse,\s*'generateSkBaru-GAS'\)/);
    assert.match(skSrc, /ID hasil sama dengan template master/);
    assert.ok(
      !skSrc.includes("viewUrl = `https://docs.google.com/document/d/${cleanDriveId}/edit`"),
      "Dilarang fallback mengembalikan URL /edit milik master template GDocs!"
    );

    const prevStart = skEnd;
    const prevEnd = rpcSrc.indexOf("async parseDataForSkTutam(args)", prevStart);
    assert.ok(prevEnd > prevStart);
    const prevSrc = rpcSrc.slice(prevStart, prevEnd);
    assert.match(prevSrc, /isGdocsPreview/);
    assert.match(prevSrc, /method:\s*'previewDocument'/);
    assert.match(prevSrc, /parseGasResponse\(gasResponse,\s*'previewSkBaru-GAS'\)/);
  });

  it("generateDocument (KP Opsi A/B, Pensiun DPCP/SUPER), generateSkDraftVercel, client JS, dan GAS menjaga konsistensi GDocs untuk menu non-Kontrak", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const genStart = rpcSrc.indexOf("async generateDocument(args)");
    const genEnd = rpcSrc.indexOf("async getDraftNipBelumDigunakan(args)", genStart);
    assert.ok(genStart > 0 && genEnd > genStart);
    const genSrc = rpcSrc.slice(genStart, genEnd);

    assert.match(genSrc, /isDocx = isTemplateDocxStrict\(tmpl\);/);
    assert.match(genSrc, /if \(!isKontrakLayanan\)\s*\{\s*enrichedPayload\.tipeTemplate = 'gdocs';\s*enrichedPayload\.outputType = 'gdocs';\s*\}/);

    const draftStart = rpcSrc.indexOf("async generateSkDraftVercel(args)");
    const draftEnd = rpcSrc.indexOf("async ajukanUsulanPensiun(args)", draftStart);
    const draftSrc = rpcSrc.slice(draftStart, draftEnd);
    assert.match(draftSrc, /isTemplateDocxStrict\(tmplRow\)/);
    assert.match(draftSrc, /parseGasResponse\(response,\s*'generateSkDraftVercel-GAS'\)/);

    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    assert.match(clientJs, /subLayanan:\s*'DPCP',\s*tipeTemplate:\s*tipe/);
    assert.match(clientJs, /subLayanan:\s*'SUPER',\s*tipeTemplate:\s*tipe/);
    assert.match(clientJs, /res\.success && \(res\.previewUrl \|\| res\.pdfUrl\)/);

    const gasDoc = fs.readFileSync(path.join(REPO_ROOT, "DocumentGenerator.gs v2.txt"), "utf8");
    const skUsulanStart = gasDoc.indexOf("function generateSkFromUsulan(");
    const skUsulanEnd = gasDoc.indexOf("function sanitizeKontrakSingleLine_(", skUsulanStart);
    const skUsulanSrc = gasDoc.slice(skUsulanStart, skUsulanEnd);
    assert.match(skUsulanSrc, /outputType:\s*'gdocs'/);
    assert.match(skUsulanSrc, /gdocsUrl:\s*gdocsEditUrl/);
  });
});
