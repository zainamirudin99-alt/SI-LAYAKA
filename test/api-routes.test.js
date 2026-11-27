const { describe, it } = require("node:test");
const assert = require("node:assert");

const rpcHandler = require("../src/server/legacy-api/rpc.js");
const healthHandler = require("../src/server/legacy-api/health.js");
const jasAuthHandler = require("../src/server/legacy-api/jas-google-auth.js");

function createMockReqRes({ method = "GET", headers = {}, query = {}, body = undefined } = {}) {
  let statusCode = 200;
  const resHeaders = new Map();
  let payload = null;

  const req = { method, headers, query, body };
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    setHeader(k, v) {
      resHeaders.set(String(k).toLowerCase(), String(v));
      return res;
    },
    json(data) {
      if (!resHeaders.has("content-type")) {
        resHeaders.set("content-type", "application/json");
      }
      payload = data;
      return res;
    },
    send(data) {
      payload = data;
      return res;
    },
    end(data) {
      if (data !== undefined) payload = data;
      return res;
    },
    redirect(statusOrUrl, maybeUrl) {
      if (typeof statusOrUrl === "number") {
        statusCode = statusOrUrl;
        resHeaders.set("location", maybeUrl);
      } else {
        statusCode = 302;
        resHeaders.set("location", statusOrUrl);
      }
      return res;
    },
  };

  return {
    req,
    res,
    result: () => ({ statusCode, headers: resHeaders, payload }),
  };
}

describe("Next.js Legacy API Handlers Parity", () => {
  it("GET /api/health memverifikasi modul inti OK", async () => {
    const { req, res, result } = createMockReqRes({ method: "GET" });
    await healthHandler(req, res);
    const out = result();
    assert.strictEqual(out.statusCode, 200);
    assert.strictEqual(out.payload.status, "OK");
    assert.strictEqual(out.payload.checks.supabase_module, "OK");
    assert.strictEqual(out.payload.checks.jwt_module, "OK");
    assert.strictEqual(out.payload.checks.pizzip_module, "OK");
    assert.strictEqual(out.payload.checks.docxtemplater_module, "OK");
    assert.strictEqual(out.payload.checks.xlsx_module, "OK");
  });

  it("POST /api/rpc getEligibilityFormOptions & getDocGenFormOptions mengembalikan opsi form identik", async () => {
    const c1 = createMockReqRes({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: { method: "getEligibilityFormOptions", params: [] },
    });
    await rpcHandler(c1.req, c1.res);
    const r1 = c1.result();
    assert.strictEqual(r1.statusCode, 200);
    assert.ok(Array.isArray(r1.payload.golongan) && r1.payload.golongan.length > 0);
    assert.ok(Array.isArray(r1.payload.jabatan) && r1.payload.jabatan.length > 0);

    const c2 = createMockReqRes({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: { method: "getDocGenFormOptions", params: [] },
    });
    await rpcHandler(c2.req, c2.res);
    const r2 = c2.result();
    assert.strictEqual(r2.statusCode, 200);
    assert.ok(Array.isArray(r2.payload.predikat) && r2.payload.predikat.length > 0);
  });

  it("POST /api/rpc menangani JSON rusak, method kosong, dan GET 405 tanpa crash", async () => {
    const badJson = createMockReqRes({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{broken-json",
    });
    await rpcHandler(badJson.req, badJson.res);
    assert.strictEqual(badJson.result().statusCode, 200);
    assert.strictEqual(badJson.result().payload.success, false);
    assert.match(badJson.result().payload.message, /Invalid JSON body/);

    const emptyMethod = createMockReqRes({
      method: "POST",
      body: {},
    });
    await rpcHandler(emptyMethod.req, emptyMethod.res);
    assert.strictEqual(emptyMethod.result().payload.success, false);

    const wrongVerb = createMockReqRes({ method: "GET" });
    await rpcHandler(wrongVerb.req, wrongVerb.res);
    assert.strictEqual(wrongVerb.result().statusCode, 405);
  });

  it("GET /api/jas-google-auth menolak akses tanpa token sesi (401)", async () => {
    const noToken = createMockReqRes({ method: "GET" });
    await jasAuthHandler(noToken.req, noToken.res);
    assert.strictEqual(noToken.result().statusCode, 401);
  });
});

describe("Read-Only Guard Dokumen Evaluasi & SKP (Akun Normal)", () => {
  const {
    resolveKontrakDocAccess,
    buildReadOnlyDocumentLinks,
    sanitizeUsulanForNormalUser,
  } = rpcHandler._internals;

  const sampleUsulan = {
    id: "u-1",
    nip: "199508100225011002",
    atasan_nip: "198001012005012001",
    evaluasi_skor: 14,
    evaluasi_doc_url: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=sharing",
    skp_file_url: "https://docs.google.com/document/d/9ZyXwVuTsRqPoNmLkJiHgFeDcBa/edit",
    evaluasi_data: {
      evaluasi_doc_url: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit",
    },
    skp_data: {
      skp_file_url: "https://docs.google.com/document/d/9ZyXwVuTsRqPoNmLkJiHgFeDcBa/edit",
    },
  };

  it("akun normal pemilik usulan hanya mendapat akses readOnly", () => {
    const res = resolveKontrakDocAccess(
      { nip: "199508100225011002", role: "normal" },
      sampleUsulan
    );
    assert.deepStrictEqual(res, { allowed: true, readOnly: true });
  });

  it("akun normal milik pegawai lain ditolak aksesnya", () => {
    const res = resolveKontrakDocAccess(
      { nip: "199999999999999999", role: "normal" },
      sampleUsulan
    );
    assert.deepStrictEqual(res, { allowed: false, readOnly: true });
  });

  it("atasan langsung ber-role normal dan admin tetap mendapat akses penuh", () => {
    const atasanRes = resolveKontrakDocAccess(
      { nip: "198001012005012001", role: "normal" },
      sampleUsulan
    );
    assert.deepStrictEqual(atasanRes, { allowed: true, readOnly: false });

    const adminRes = resolveKontrakDocAccess(
      { nip: "197701012000011001", role: "admin" },
      sampleUsulan
    );
    assert.deepStrictEqual(adminRes, { allowed: true, readOnly: false });
  });

  it("buildReadOnlyDocumentLinks mengubah URL /edit Google Docs menjadi /preview dan /export?format=pdf", () => {
    const links = buildReadOnlyDocumentLinks(sampleUsulan.evaluasi_doc_url, "");
    assert.strictEqual(links.tipe, "gdocs_preview");
    assert.strictEqual(
      links.previewUrl,
      "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview"
    );
    assert.strictEqual(
      links.pdfUrl,
      "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=pdf"
    );
    assert.ok(!links.previewUrl.includes("/edit"));
  });

  it("buildReadOnlyDocumentLinks memprioritaskan PDF snapshot Google Drive dan fallback DOCX viewer", () => {
    const fromPdf = buildReadOnlyDocumentLinks(
      sampleUsulan.evaluasi_doc_url,
      "https://drive.google.com/file/d/1PdfFileId1234567890abcd/view?usp=sharing"
    );
    assert.strictEqual(fromPdf.tipe, "pdf");
    assert.strictEqual(
      fromPdf.previewUrl,
      "https://drive.google.com/file/d/1PdfFileId1234567890abcd/preview"
    );

    const fromDocx = buildReadOnlyDocumentLinks(
      "https://example.supabase.co/storage/v1/object/public/lampiran/SKP_2026.docx",
      ""
    );
    assert.strictEqual(fromDocx.tipe, "docx_preview");
    assert.ok(fromDocx.previewUrl.startsWith("https://docs.google.com/viewer?embedded=true&url="));
  });

  it("sanitizeUsulanForNormalUser menghapus raw /edit URL tetapi mempertahankan flag tombol", () => {
    const clean = sanitizeUsulanForNormalUser(sampleUsulan);
    assert.strictEqual(clean.evaluasi_doc_url, "");
    assert.strictEqual(clean.skp_file_url, "");
    assert.strictEqual(clean.evaluasi_data.evaluasi_doc_url, undefined);
    assert.strictEqual(clean.skp_data.skp_file_url, undefined);
    assert.strictEqual(clean.has_evaluasi_doc, true);
    assert.strictEqual(clean.has_skp_doc, true);
    assert.strictEqual(clean.dokumen_evaluasi_readonly, true);
  });
});

describe("NextAuth v5 + Supabase Cross-Tab Auth Integration", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { signToken, verifyToken, authenticate } = rpcHandler._internals;

  it("signToken dan verifyToken roundtrip mempertahankan nip, role, dan sub_role", () => {
    const token = signToken(
      {
        nip: "199508100225011002",
        nama_lengkap: "Hamy Dwi Kurniawan, A.Md.",
        jabatan: "Pengadministrasi Umum",
        status_kepegawaian: "Pegawai Undip Non ASN",
        unit_es_ii: "Direktorat Organisasi dan SDM",
      },
      "admin",
      "kontrak"
    );
    assert.ok(typeof token === "string" && token.split(".").length === 3);

    const decoded = verifyToken(token);
    assert.strictEqual(decoded.nip, "199508100225011002");
    assert.strictEqual(decoded.role, "admin");
    assert.strictEqual(decoded.sub_role, "kontrak");
    assert.ok(decoded.exp > Math.floor(Date.now() / 1000));
  });

  it("verifyToken menolak token rusak atau signature tidak valid", () => {
    assert.throws(() => verifyToken("invalid.jwt.token"));
  });

  it("authenticate menolak kredensial kosong dengan pesan validasi jelas", async () => {
    const res = await authenticate("", "");
    assert.strictEqual(res.success, false);
    assert.match(res.message, /wajib diisi/i);
  });

  it("konfigurasi NextAuth v5 menggunakan HttpOnly SameSite=Lax JWT cookie, trustHost, dan SSR hydration", () => {
    const root = path.resolve(__dirname, "..");
    const authSrc = fs.readFileSync(path.join(root, "src", "auth.ts"), "utf8");
    const pageSrc = fs.readFileSync(path.join(root, "src", "app", "page.tsx"), "utf8");
    const rpcRouteSrc = fs.readFileSync(path.join(root, "src", "app", "api", "rpc", "route.ts"), "utf8");
    const bridgeRouteSrc = fs.readFileSync(
      path.join(root, "src", "app", "api", "auth", "session-bridge", "route.ts"),
      "utf8"
    );

    assert.match(authSrc, /trustHost:\s*true/);
    assert.match(authSrc, /strategy:\s*"jwt"/);
    assert.match(authSrc, /httpOnly:\s*true/);
    assert.match(authSrc, /sameSite:\s*"lax"/);
    assert.match(authSrc, /id:\s*"silayaka-credentials"/);
    assert.match(pageSrc, /export const dynamic = "force-dynamic"/);
    assert.match(pageSrc, /getServerSilayakaSession/);
    assert.match(rpcRouteSrc, /getServerSilayakaSession/);
    assert.match(bridgeRouteSrc, /no-store/);
  });
});
