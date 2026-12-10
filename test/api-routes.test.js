const { describe, it } = require("node:test");
const assert = require("node:assert");

const rpcHandler = require("../src/server/legacy-api/rpc.js");
const healthHandler = require("../src/server/legacy-api/health.js");
const jasAuthHandler = require("../src/server/legacy-api/jas-google-auth.js");
const jasCallbackHandler = require("../src/server/legacy-api/jas-google-callback.js");
const { sealOAuthState, openOAuthState } = require("../src/server/legacy-api/jas-oauth-state.js");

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
    const homePageSrc = fs.readFileSync(path.join(root, "src", "app", "(workspace)", "page.tsx"), "utf8");
    const pageSrc = fs.readFileSync(path.join(root, "src", "app", "(workspace)", "[...slug]", "page.tsx"), "utf8");
    const notFoundTriggerSrc = fs.readFileSync(path.join(root, "src", "app", "404", "page.tsx"), "utf8");
    const proxySrc = fs.readFileSync(path.join(root, "src", "proxy.ts"), "utf8");
    const workspacePageSrc = fs.readFileSync(path.join(root, "src", "server", "workspace-page.tsx"), "utf8");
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
    assert.match(homePageSrc, /export const dynamic = "force-dynamic"/);
    assert.match(pageSrc, /export const dynamic = "force-dynamic"/);
    assert.match(notFoundTriggerSrc, /notFound\(\)/);
    assert.match(proxySrc, /export function proxy/);
    assert.match(workspacePageSrc, /getServerSilayakaSession/);
    assert.match(rpcRouteSrc, /getServerSilayakaSession/);
    assert.match(rpcRouteSrc, /maxDuration = 60/);
    assert.match(bridgeRouteSrc, /no-store/);
  });
});

describe("Canonical Next.js App Router Menu & Submenu Routes", () => {
  const routes = require("../src/lib/routes.ts");

  it("semua 33 definisi rute memiliki path unik, view valid, dan dapat di-resolve", () => {
    const seen = new Set();
    assert.ok(routes.SILAYAKA_ROUTES.length >= 30);
    for (const r of routes.SILAYAKA_ROUTES) {
      assert.ok(r.path.startsWith("/"), `Path harus diawali /: ${r.path}`);
      assert.ok(!seen.has(r.path), `Duplikat path terdeteksi: ${r.path}`);
      seen.add(r.path);
      assert.strictEqual(routes.resolveRouteByPath(r.path)?.path, r.path);
    }
  });

  it("mendukung alias legacy, trailing slash, dan mengembalikan null untuk rute tak dikenal", () => {
    assert.strictEqual(routes.resolveRouteByPath("/")?.path, "/profil");
    assert.strictEqual(routes.resolveRouteByPath("/profil-saya/")?.path, "/profil");
    assert.strictEqual(routes.resolveRouteByPath("/dashboard-utama")?.path, "/dashboard");
    assert.strictEqual(routes.resolveRouteByPath("/kontrak/atasan")?.path, "/kontrak/review-bawahan");
    assert.strictEqual(routes.resolveRouteByPath("/jas/rename")?.path, "/jas/ubah-nama");
    assert.strictEqual(routes.resolveRouteByPath("/halaman-tidak-ada"), null);
  });

  it("menegakkan RBAC per role dan sub_role pada setiap rute", () => {
    const rPeran = routes.resolveRouteByPath("/peran-akun");
    const rApproval = routes.resolveRouteByPath("/kenaikan-pangkat/approval-sk");
    const rStatusUser = routes.resolveRouteByPath("/kenaikan-pangkat/status-usulan");
    const rKontrakUser = routes.resolveRouteByPath("/kontrak/usulan-saya");
    const rKontrakBuat = routes.resolveRouteByPath("/kontrak/buat");

    assert.strictEqual(routes.canAccessRoute(rPeran, { role: "admin" }), false);
    assert.strictEqual(routes.canAccessRoute(rPeran, { role: "super_admin" }), true);
    assert.strictEqual(routes.canAccessRoute(rApproval, { role: "admin", sub_role: null }), false);
    assert.strictEqual(routes.canAccessRoute(rApproval, { role: "admin", sub_role: "ketua_tim" }), true);
    assert.strictEqual(routes.canAccessRoute(rStatusUser, { role: "user" }), true);
    assert.strictEqual(routes.canAccessRoute(rStatusUser, { role: "admin" }), false);
    assert.strictEqual(routes.canAccessRoute(rKontrakUser, { role: "normal" }), true);
    assert.strictEqual(routes.canAccessRoute(rKontrakBuat, { role: "normal" }), false);

    const fallback = routes.resolveAuthorizedRoute("/peran-akun", { role: "user" });
    assert.strictEqual(fallback.authorized, false);
    assert.strictEqual(fallback.route.path, "/profil");
  });

  it("buildBreadcrumbs membangun hierarki 2 level (menu tunggal) dan 3 level (submenu)", () => {
    const single = routes.buildBreadcrumbs(routes.resolveRouteByPath("/dashboard"));
    assert.deepStrictEqual(single, [
      { label: "SI-LAYAKA", href: "/profil", current: false },
      { label: "Dashboard", href: "/dashboard", current: true },
    ]);

    const nested = routes.buildBreadcrumbs(routes.resolveRouteByPath("/kenaikan-pangkat/usulan-masuk"));
    assert.deepStrictEqual(nested, [
      { label: "SI-LAYAKA", href: "/profil", current: false },
      { label: "Kenaikan Pangkat", href: "/kenaikan-pangkat", current: false },
      { label: "Usulan Masuk", href: "/kenaikan-pangkat/usulan-masuk", current: true },
    ]);
  });

  it("resolveRouteByViewAndSub memetakan pasangan view + tab ke path kanonis", () => {
    assert.strictEqual(
      routes.resolveRouteByViewAndSub("kenaikan-pangkat", "tab-usulanMasuk").path,
      "/kenaikan-pangkat/usulan-masuk"
    );
    assert.strictEqual(
      routes.resolveRouteByViewAndSub("kontrak", "review").path,
      "/kontrak/review"
    );
    assert.strictEqual(
      routes.resolveRouteByViewAndSub("buat-sk", "usulan-masuk").path,
      "/buat-sk/usulan-masuk"
    );
    assert.strictEqual(
      routes.resolveRouteByViewAndSub("jas", "download").path,
      "/jas/unduh-berkas"
    );
  });
});

describe("Security Hardening & Hydration Parity Regression Tests", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { verifyToken, sanitizePostgrestValue } = rpcHandler._internals;

  it("verifyToken menolak token simpeg.<nip>.<ts> tanpa tanda tangan JWT", () => {
    assert.throws(() => verifyToken("simpeg.199508100225011002.123456"));
  });

  it("GET /api/jas-google-auth menolak JWT palsu tanpa signature valid (401)", async () => {
    const fakePayload = Buffer.from(JSON.stringify({ nip: "123", role: "super_admin" })).toString("base64url");
    const forged = `eyJhbGciOiJIUzI1NiJ9.${fakePayload}.invalid_sig`;
    const c = createMockReqRes({ method: "GET", query: { token: forged } });
    await jasAuthHandler(c.req, c.res);
    assert.strictEqual(c.result().statusCode, 401);
  });

  it("GET /api/jas-google-callback menangkis Reflected XSS dan menolak state palsu (400)", async () => {
    const xss = createMockReqRes({ method: "GET", query: { error: "<script>alert(1)</script>" } });
    await jasCallbackHandler(xss.req, xss.res);
    assert.strictEqual(xss.result().statusCode, 400);
    assert.ok(!String(xss.result().payload).includes("<script>alert(1)</script>"));
    assert.ok(String(xss.result().payload).includes("&lt;script&gt;"));

    const fakeState = Buffer.from(JSON.stringify({ nip: "123", ts: Date.now() })).toString("base64url");
    const forged = createMockReqRes({ method: "GET", query: { code: "abc", state: fakeState } });
    await jasCallbackHandler(forged.req, forged.res);
    assert.strictEqual(forged.result().statusCode, 400);
    assert.match(String(forged.result().payload), /tidak valid|kedaluwarsa/i);
  });

  it("sealOAuthState & openOAuthState mengenkripsi payload dan menolak modifikasi atau kedaluwarsa", () => {
    const secret = "test-secret-key-32-chars-minimum";
    const sealed = sealOAuthState({ nip: "1995", clientSecret: "top-secret-value" }, secret);
    assert.ok(!sealed.includes("top-secret-value"));
    assert.ok(!Buffer.from(sealed, "base64url").toString("utf8").includes("top-secret-value"));

    const opened = openOAuthState(sealed, secret);
    assert.strictEqual(opened.nip, "1995");
    assert.strictEqual(opened.clientSecret, "top-secret-value");
    assert.strictEqual(openOAuthState(sealed + "A", secret), null);
    assert.strictEqual(openOAuthState(sealed, "wrong-secret"), null);
    assert.strictEqual(openOAuthState(sealed, secret, -1), null);
  });

  it("sanitizePostgrestValue menghapus karakter kontrol injeksi PostgREST", () => {
    assert.strictEqual(sanitizePostgrestValue('admin%,role.eq.super_admin()'), "admin role.eq.super_admin");
    assert.strictEqual(sanitizePostgrestValue('Hamy "Test" *'), "Hamy Test");
  });

  it("semua potongan HTML generated (logos, legacy-modals, 11 views) memiliki tag <div> seimbang", () => {
    const root = path.resolve(__dirname, "..");
    const files = [
      path.join(root, "src", "generated", "logos.html"),
      path.join(root, "src", "generated", "legacy-modals.html"),
      ...fs.readdirSync(path.join(root, "src", "generated", "views")).map((f) =>
        path.join(root, "src", "generated", "views", f)
      ),
    ];
    for (const f of files) {
      const html = fs.readFileSync(f, "utf8");
      const open = (html.match(/<div\b/gi) || []).length;
      const close = (html.match(/<\/div>/gi) || []).length;
      assert.strictEqual(open, close, `Tag <div> tidak seimbang pada ${path.basename(f)}: open=${open}, close=${close}`);
    }
  });
});

describe("Global Loading & Error State Coverage (Pages, Features & Actions)", () => {
  const fs = require("fs");
  const path = require("path");

  it("semua boundary loading & error Next.js App Router tersedia dan aksesibel", () => {
    const root = path.resolve(__dirname, "..");
    const globalErr = fs.readFileSync(path.join(root, "src", "app", "global-error.tsx"), "utf8");
    const rootErr = fs.readFileSync(path.join(root, "src", "app", "error.tsx"), "utf8");
    const wsErr = fs.readFileSync(path.join(root, "src", "app", "(workspace)", "error.tsx"), "utf8");
    const wsLoad = fs.readFileSync(path.join(root, "src", "app", "(workspace)", "loading.tsx"), "utf8");
    const feedback = fs.readFileSync(path.join(root, "src", "components", "ui", "StateFeedback.tsx"), "utf8");
    const workspace = fs.readFileSync(path.join(root, "src", "components", "SiLayakaWorkspace.tsx"), "utf8");
    const roDialog = fs.readFileSync(path.join(root, "src", "components", "modals", "ReadOnlyDocDialog.tsx"), "utf8");

    assert.match(globalErr, /role="alert"/);
    assert.match(rootErr, /RouteErrorFallback/);
    assert.match(wsErr, /RouteErrorFallback/);
    assert.match(wsLoad, /WorkspaceSkeleton/);
    assert.match(feedback, /silayakaTopProgressBar/);
    assert.match(feedback, /silayakaNetworkBanner/);
    assert.match(feedback, /silayakaRuntimeErrorBanner/);
    assert.match(workspace, /GlobalFeedbackShell/);
    assert.match(roDialog, /roDocViewerError/);
    assert.match(roDialog, /retryPreview/);
  });

  it("runtime klien memiliki progress tracker, offline/timeout guard, dan skeleton/retry state di seluruh modul", () => {
    const root = path.resolve(__dirname, "..");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(root, "src", "generated", "legacy-modals.html"), "utf8");

    assert.match(clientJs, /function renderLoadingStateHtml/);
    assert.match(clientJs, /function renderErrorStateHtml/);
    assert.match(clientJs, /__SILAYAKA_PROGRESS__/);
    assert.match(clientJs, /unhandledrejection/);
    assert.match(clientJs, /aria-busy/);
    assert.match(clientJs, /Tidak ada koneksi internet/);
    assert.match(modalsHtml, /sl-loading-overlay-card/);
    assert.match(modalsHtml, /id="toastContainer"[^>]*aria-live="polite"/);

    // Pastikan seluruh modul domain utama memakai renderErrorStateHtml dengan aksi retry
    for (const retryFn of [
      "loadProfilSaya()",
      "loadDashboardUtamaData(true)",
      "loadCheckKgbData(true)",
      "loadTemplateList()",
      "loadPensiunDashboard()",
      "loadStatusUsulanSaya()",
      "loadUsulanMasukDashboard()",
      "loadUsulanMasukTmtDashboard(true)",
      "loadSiapSkList()",
      "loadApprovalSkQueue()",
      "loadUploadSkList()",
      "loadUsulanKontrakSaya()",
      "loadKontrakAtasanReviewList()",
      "loadKontrakReviewUnits()",
      "loadPmkUsulanList()",
      "loadUsulanSkSaya()",
      "loadUsulanSkMasuk()",
    ]) {
      assert.ok(clientJs.includes(retryFn), `Retry handler tidak ditemukan untuk ${retryFn}`);
    }
  });
});

describe("Placeholder {{pimpinan}} Resolution & PDDIKTI Contrast Regression", () => {
  const fs = require("fs");
  const path = require("path");
  const PizZip = require("pizzip");

  function createMockSupabase(tables) {
    return {
      from(tableName) {
        const rows = Array.isArray(tables[tableName]) ? tables[tableName] : [];
        let filtered = rows.slice();
        const builder = {
          select() {
            return builder;
          },
          eq(col, val) {
            filtered = filtered.filter((r) => String(r[col] ?? "") === String(val ?? ""));
            return builder;
          },
          async maybeSingle() {
            return { data: filtered[0] || null, error: null };
          },
          then(resolve, reject) {
            return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
          },
        };
        return builder;
      },
    };
  }

  function createMinimalDocx(paragraphText) {
    const zip = new PizZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        "</Types>"
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>"
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body><w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p></w:body>` +
        "</w:document>"
    );
    return zip.generate({ type: "nodebuffer" });
  }

  it("Surat Tugas Prof. Faisal (FEB) me-resolve {{pimpinan}} ke Dekan Fakultas Ekonomika dan Bisnis walau form tanpa unit_es_ii", async () => {
    const { resolvePimpinanForContext, docxRenderTemplate } = rpcHandler._internals;
    const mockDb = createMockSupabase({
      data_utama: [
        {
          nip: "197109042001121001",
          nama_lengkap: "Prof. Faisal, S.E., M.Si., Ph.D.",
          unit_es_ii: "Fakultas Ekonomika dan Bisnis",
        },
      ],
      pimpinan: [
        {
          unit_es_ii: "Fakultas Ekonomika dan Bisnis",
          nama_pimpinan: "Dekan Fakultas Ekonomika dan Bisnis",
          kategori_pimpinan: "Dekan",
        },
      ],
    });

    // Kasus 1: form_data Surat Tugas tidak memiliki field unit_es_ii (hanya nip & nama)
    const rawCtx = {
      nip: "197109042001121001",
      nama_lengkap: "Prof. Faisal, S.E., M.Si., Ph.D.",
    };
    const res = await resolvePimpinanForContext(mockDb, rawCtx, {
      jenisSk: "Surat Tugas",
      forceResolve: true,
    });

    assert.ok(res);
    assert.strictEqual(rawCtx.unit_es_ii, "Fakultas Ekonomika dan Bisnis");
    assert.strictEqual(rawCtx.pimpinan, "Dekan Fakultas Ekonomika dan Bisnis");
    assert.strictEqual(rawCtx.nama_pimpinan, "Dekan Fakultas Ekonomika dan Bisnis");

    // Verifikasi hasil render DOCX aktual untuk placeholder Tembusan {{pimpinan}}
    const tmplBuf = createMinimalDocx("Tembusan: 1. {{pimpinan}};");
    const renderedBuf = docxRenderTemplate(tmplBuf, rawCtx);
    const renderedXml = new PizZip(renderedBuf).file("word/document.xml").asText();
    assert.ok(
      renderedXml.includes("1. Dekan Fakultas Ekonomika dan Bisnis;"),
      `Output DOCX tidak memuat pimpinan yang diharapkan: ${renderedXml}`
    );
  });

  it("lookup pimpinan toleran terhadap perbedaan huruf besar/kecil dan spasi ganda pada unit_es_ii", async () => {
    const { resolvePimpinanForContext } = rpcHandler._internals;
    const mockDb = createMockSupabase({
      pimpinan: [
        {
          unit_es_ii: "Fakultas Ekonomika dan Bisnis",
          nama_pimpinan: "Dekan Fakultas Ekonomika dan Bisnis",
          kategori_pimpinan: "Dekan",
        },
      ],
    });

    const rawCtx = { unit_es_ii: "  FAKULTAS  EKONOMIKA DAN BISNIS  " };
    await resolvePimpinanForContext(mockDb, rawCtx, {
      jenisSk: "Surat PLT",
      forceResolve: true,
    });
    assert.strictEqual(rawCtx.pimpinan, "Dekan Fakultas Ekonomika dan Bisnis");
  });

  it("SK Tutam tetap mempertahankan mapping PIMPINAN_KATEGORI_RESOLVE (tidak merusak alur SK Tutam)", async () => {
    const { resolvePimpinanForContext, isSkTutamJenis } = rpcHandler._internals;
    assert.strictEqual(isSkTutamJenis("SK Tutam Dekan Wadek"), true);
    assert.strictEqual(isSkTutamJenis("SK Tutam Sekprodi"), true);
    assert.strictEqual(isSkTutamJenis("Surat Tugas"), false);
    assert.strictEqual(isSkTutamJenis("SK CPTU"), false);

    const mockDb = createMockSupabase({
      pimpinan: [
        {
          unit_es_ii: "Fakultas Ekonomika dan Bisnis",
          nama_pimpinan: "Dekan Fakultas Ekonomika dan Bisnis",
          kategori_pimpinan: "Dekan",
        },
      ],
    });

    const rawCtx = { unit_es_ii: "Fakultas Ekonomika dan Bisnis" };
    await resolvePimpinanForContext(mockDb, rawCtx, {
      jenisSk: "SK Tutam Dekan Wadek",
      forceResolve: true,
    });
    assert.strictEqual(rawCtx.pimpinan, "Pertimbangan Senat Akademik");
    assert.strictEqual(rawCtx.nama_pimpinan, "Dekan Fakultas Ekonomika dan Bisnis");
  });

  it("template non-Tutam lain (KP/Pensiun/Kontrak) mengisi {{pimpinan}} otomatis tanpa menimpa override manual", async () => {
    const { resolvePimpinanForContext } = rpcHandler._internals;
    const mockDb = createMockSupabase({
      pimpinan: [
        {
          unit_es_ii: "Sekolah Vokasi",
          nama_pimpinan: "",
          kategori_pimpinan: "Dekan",
        },
      ],
    });

    // Fallback kombinasi kategori + unit jika nama_pimpinan kosong
    const ctxAuto = { unit_es_ii: "Sekolah Vokasi" };
    await resolvePimpinanForContext(mockDb, ctxAuto, {
      jenisSk: "SK KP Non-ASN",
      forceResolve: false,
    });
    assert.strictEqual(ctxAuto.pimpinan, "Dekan Sekolah Vokasi");

    // Override manual tidak tertimpa bila forceResolve: false
    const ctxManual = { unit_es_ii: "Sekolah Vokasi", pimpinan: "Wakil Rektor Sumber Daya" };
    await resolvePimpinanForContext(mockDb, ctxManual, {
      jenisSk: "SK Pensiun BUP",
      forceResolve: false,
    });
    assert.strictEqual(ctxManual.pimpinan, "Wakil Rektor Sumber Daya");
  });

  it("kolom Jumlah Mahasiswa Aktif PDDIKTI menggunakan kelas kontras tinggi Light/Dark tanpa inline conflict", () => {
    const root = path.resolve(__dirname, "..");
    const viewHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-buat-sk.html"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");

    assert.match(viewHtml, /id="usulSk_jumlahMahasiswaDisplay"[^>]*class="field-input pddikti-readonly-input"/);
    assert.ok(
      !/id="usulSk_jumlahMahasiswaDisplay"[^>]*background:var\(--surface\)/.test(viewHtml),
      "Inline background:var(--surface) tidak boleh ada pada #usulSk_jumlahMahasiswaDisplay"
    );
    assert.match(legacyCss, /--pddikti-ro-bg-light:\s*#e8eef7/);
    assert.match(legacyCss, /--pddikti-ro-text-light:\s*#0f172a/);
    assert.match(legacyCss, /--pddikti-ro-bg-dark:\s*#0f1d36/);
    assert.match(legacyCss, /--pddikti-ro-text-dark:\s*#f8fafc/);
    assert.match(legacyCss, /@media\s*\(forced-colors:\s*active\)/);
    assert.match(legacyCss, /\.pddikti-alert-pass/);
    assert.match(legacyCss, /\.pddikti-alert-fail/);
    assert.match(clientJs, /BUAT_SK\.selectedEmpUnit\s*=/);
    assert.match(clientJs, /pddikti-alert-pass/);
  });
});

describe("Kelola Akses Mandiri Jenis Usulan Kontrak & Evaluasi/SKP UI Polish", () => {
  const fs = require("fs");
  const path = require("path");

  function createSettingsMockDb(rows) {
    return {
      from(tableName) {
        assert.strictEqual(tableName, "system_settings");
        let list = Array.isArray(rows) ? rows.slice() : [];
        const builder = {
          select() {
            return builder;
          },
          in(col, vals) {
            list = list.filter((r) => vals.includes(r[col]));
            return builder;
          },
          then(resolve, reject) {
            return Promise.resolve({ data: list, error: null }).then(resolve, reject);
          },
        };
        return builder;
      },
    };
  }

  it("default pengaturan jenis usulan kontrak mengaktifkan Pembaruan Kontrak dan Usulan Baru, serta membaca nilai DB dengan akurat", async () => {
    const {
      getKontrakJenisUsulanSettings,
      isJenisUsulanKontrakDiizinkan,
      normalizeKontrakJenisUsulanKey,
    } = rpcHandler._internals;

    assert.strictEqual(normalizeKontrakJenisUsulanKey("Baru"), "baru");
    assert.strictEqual(normalizeKontrakJenisUsulanKey("Usulan Baru"), "baru");
    assert.strictEqual(normalizeKontrakJenisUsulanKey("Pembaruan Kontrak"), "pembaruan");
    assert.strictEqual(normalizeKontrakJenisUsulanKey("Perpanjangan"), "pembaruan");

    // Default saat belum pernah diubah di DB: keduanya aktif
    const defCfg = await getKontrakJenisUsulanSettings(createSettingsMockDb([]));
    assert.strictEqual(defCfg.pembaruan_aktif, true);
    assert.strictEqual(defCfg.usulan_baru_aktif, true);

    // Saat Admin menonaktifkan Usulan Baru di DB
    const onlyPembaruan = await getKontrakJenisUsulanSettings(
      createSettingsMockDb([
        { key: "KONTRAK_JENIS_PEMBARUAN_AKTIF", value: "true" },
        { key: "KONTRAK_JENIS_BARU_AKTIF", value: "false" },
      ])
    );
    assert.strictEqual(onlyPembaruan.pembaruan_aktif, true);
    assert.strictEqual(onlyPembaruan.usulan_baru_aktif, false);
    assert.strictEqual(isJenisUsulanKontrakDiizinkan("Pembaruan Kontrak", onlyPembaruan).allowed, true);
    assert.strictEqual(isJenisUsulanKontrakDiizinkan("Baru", onlyPembaruan).allowed, false);

    // Saat Admin menonaktifkan Pembaruan Kontrak dan hanya membuka Usulan Baru
    const onlyBaru = await getKontrakJenisUsulanSettings(
      createSettingsMockDb([
        { key: "KONTRAK_JENIS_PEMBARUAN_AKTIF", value: "false" },
        { key: "KONTRAK_JENIS_BARU_AKTIF", value: "true" },
      ])
    );
    assert.strictEqual(isJenisUsulanKontrakDiizinkan("Pembaruan Kontrak", onlyBaru).allowed, false);
    assert.strictEqual(isJenisUsulanKontrakDiizinkan("Baru", onlyBaru).allowed, true);
  });

  it("RPC setPengaturanJenisUsulanKontrak menolak akun non-admin (RBAC admin/super_admin)", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199508100225011002", nama: "Pegawai Biasa", role: "normal" });
    const ctx = createMockReqRes({
      method: "POST",
      body: { method: "setPengaturanJenisUsulanKontrak", params: [normalToken, "baru", false] },
    });
    await rpcHandler(ctx.req, ctx.res);
    const out = ctx.result().payload;
    assert.strictEqual(out.success, false);
    assert.match(String(out.message || ""), /hak akses|akses ditolak|admin|izin|role/i);
  });

  it("UI Kelola Akses Mandiri, dropdown Jenis Usulan, dan modal Evaluasi/SKP sinkron tanpa menghapus konten atau ID", () => {
    const root = path.resolve(__dirname, "..");
    const kontrakHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(root, "src", "generated", "legacy-modals.html"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");

    // Kelola Akses Mandiri & Form Pengajuan Kontrak
    assert.match(kontrakHtml, /id="kontrakJenisUsulanSettingsSection"/);
    assert.match(kontrakHtml, /type="checkbox"\s+switch\s+id="toggleJenisUsulanPembaruan"/);
    assert.match(kontrakHtml, /type="checkbox"\s+switch\s+id="toggleJenisUsulanBaru"/);
    assert.match(kontrakHtml, /id="kontrakUser_jenisUsulan"/);
    assert.match(kontrakHtml, /id="kontrakUser_jenisUsulanNotice"/);
    assert.match(clientJs, /getPengaturanJenisUsulanKontrak/);
    assert.match(clientJs, /setPengaturanJenisUsulanKontrak/);
    assert.match(clientJs, /applyJenisUsulanKontrakConfig_/);

    // Modal Evaluasi Kinerja & SKP (Atasan Langsung)
    assert.match(modalsHtml, /id="modalEvaluasiTkk"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.match(modalsHtml, /<button[^>]*id="evalTkk_stepBadge1"/);
    assert.match(modalsHtml, /<button[^>]*id="evalTkk_stepBadge2"/);
    for (let i = 1; i <= 7; i++) {
      assert.ok(modalsHtml.includes(`name="eval_p${i}"`), `Kriteria eval_p${i} harus tetap ada`);
    }
    assert.match(modalsHtml, /id="evalTkkSignaturePad"/);
    assert.match(modalsHtml, /id="evalTkk_totalSkorDisplay"/);
    assert.match(modalsHtml, /id="evalTkk_rekomendasiDisplay"/);
    assert.match(modalsHtml, /id="evalTkk_skpSection"/);
    assert.match(modalsHtml, /id="btnGenerateLanjutSkp"/);
    assert.match(modalsHtml, /id="btnValidasiEvaluasiTkk"/);

    // Design system CSS tokens & interactive :has() highlighting
    assert.match(legacyCss, /\.eval-skp-modal\s+\.eval-skp-dialog/);
    assert.match(legacyCss, /\.eval-radio-card:has\(input\[value="1"\]:checked\)/);
    assert.match(legacyCss, /\.skp-form-shell\s+\.skp-editable-field/);
    assert.match(legacyCss, /\.skp-form-shell\s+\.skp-readonly-field/);
    assert.match(legacyCss, /\.kontrak-native-switch/);
  });
});

describe("Alur 2-Tahap Perizinan Ubah Atasan Langsung (Tendik Kontrak)", () => {
  const fs = require("fs");
  const path = require("path");

  it("state machine 2-tahap transitionAtasanChangeRequest menangani approve/reject tahap 1 dan tahap 2 dengan akurat", () => {
    const { transitionAtasanChangeRequest } = rpcHandler._internals;
    assert.strictEqual(typeof transitionAtasanChangeRequest, "function");

    const baseStage1 = {
      id: "UA-199508100225011002-1",
      nip: "199508100225011002",
      nama: "Hamy Dwi Kurniawan",
      atasan_awal_nip: "H.7.198705102021042001",
      atasan_awal_nama: "Mona Martinasari, S.T.",
      status: "pending_edit_permission",
      edit_notified: false,
      final_notified: false,
    };

    // Tahap 1: Admin izinkan ubah atasan -> edit_permitted, edit_notified=false agar pop-up muncul di pengusul
    const t1Ok = transitionAtasanChangeRequest(baseStage1, "approve_edit", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Admin SDM",
    });
    assert.strictEqual(t1Ok.ok, true);
    assert.strictEqual(t1Ok.record.status, "edit_permitted");
    assert.strictEqual(t1Ok.record.edit_notified, false);

    // Tahap 1 ditolak -> edit_rejected dengan catatan
    const t1Rej = transitionAtasanChangeRequest(baseStage1, "reject_edit", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Admin SDM",
      catatan: "Atasan otomatis sudah sesuai struktur unit.",
    });
    assert.strictEqual(t1Rej.ok, true);
    assert.strictEqual(t1Rej.record.status, "edit_rejected");
    assert.strictEqual(t1Rej.record.catatan_admin, "Atasan otomatis sudah sesuai struktur unit.");

    // Tidak boleh approve_change langsung dari Tahap 1
    const invalidJump = transitionAtasanChangeRequest(baseStage1, "approve_change", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Admin SDM",
    });
    assert.strictEqual(invalidJump.ok, false);

    // Tahap 2: Pengusul sudah memilih atasan baru -> pending_change_approval
    const baseStage2 = Object.assign({}, t1Ok.record, {
      status: "pending_change_approval",
      atasan_baru_nip: "197901012005011002",
      atasan_baru_nama: "Dr. Budi Santoso",
      atasan_baru_unit: "Direktorat OSDM",
      atasan_baru_jabatan: "Manajer Layanan Kepegawaian",
    });

    // Tahap 2 disetujui -> change_approved, final_notified=false agar pop-up lanjut pengusulan muncul
    const t2Ok = transitionAtasanChangeRequest(baseStage2, "approve_change", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Super Admin",
    });
    assert.strictEqual(t2Ok.ok, true);
    assert.strictEqual(t2Ok.record.status, "change_approved");
    assert.strictEqual(t2Ok.record.final_notified, false);

    // Tahap 2 ditolak -> kembali ke edit_permitted agar pengusul dapat memilih ulang
    const t2Rej = transitionAtasanChangeRequest(baseStage2, "reject_change", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Admin SDM",
      catatan: "Mohon pilih Kepala Bagian terkait.",
    });
    assert.strictEqual(t2Rej.ok, true);
    assert.strictEqual(t2Rej.record.status, "edit_permitted");
    assert.strictEqual(t2Rej.record.catatan_admin, "Mohon pilih Kepala Bagian terkait.");

    // Aksi tidak dikenal ditolak
    const unknownAct = transitionAtasanChangeRequest(baseStage1, "unknown_action", {});
    assert.strictEqual(unknownAct.ok, false);
  });

  it("validateAtasanChangeBeforeSubmit memblokir pengajuan saat izin belum tuntas dan menerapkan atasan baru saat disetujui", () => {
    const { validateAtasanChangeBeforeSubmit } = rpcHandler._internals;
    assert.strictEqual(typeof validateAtasanChangeBeforeSubmit, "function");

    // Default (belum pernah mengajukan ubah atasan) -> boleh lanjut pakai atasan otomatis
    assert.deepStrictEqual(validateAtasanChangeBeforeSubmit(null), { allowed: true, overrideAtasan: null });
    assert.deepStrictEqual(validateAtasanChangeBeforeSubmit({ status: "edit_rejected" }), { allowed: true, overrideAtasan: null });
    assert.deepStrictEqual(validateAtasanChangeBeforeSubmit({ status: "consumed" }), { allowed: true, overrideAtasan: null });

    // Status menunggu / belum tuntas -> wajib diblokir
    for (const blockedStatus of ["pending_edit_permission", "edit_permitted", "pending_change_approval"]) {
      const res = validateAtasanChangeBeforeSubmit({ status: blockedStatus });
      assert.strictEqual(res.allowed, false, `Status ${blockedStatus} wajib memblokir submit`);
      assert.ok(String(res.message || "").length > 10);
    }

    // Tahap 2 disetujui -> diizinkan lanjut + override atasan baru dari DB
    const okRes = validateAtasanChangeBeforeSubmit({
      status: "change_approved",
      atasan_baru_nip: "197901012005011002",
      atasan_baru_nama: "Dr. Budi Santoso",
      atasan_baru_unit: "Direktorat OSDM",
      atasan_baru_jabatan: "Manajer OSDM",
    });
    assert.strictEqual(okRes.allowed, true);
    assert.deepStrictEqual(okRes.overrideAtasan, {
      nip: "197901012005011002",
      nama: "Dr. Budi Santoso",
      unit: "Direktorat OSDM",
      jabatan: "Manajer OSDM",
    });
  });

  it("RBAC menolak akun normal mengakses RPC daftar/keputusan permohonan ubah atasan admin", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199508100225011002", nama: "Pegawai Tendik", role: "normal" });

    for (const call of [
      { method: "getDaftarPermohonanUbahAtasanKontrak", params: [normalToken] },
      { method: "putuskanIzinUbahAtasanKontrak", params: [normalToken, "199508100225011002", "approve_edit", ""] },
    ]) {
      const ctx = createMockReqRes({ method: "POST", body: call });
      await rpcHandler(ctx.req, ctx.res);
      const out = ctx.result().payload;
      assert.strictEqual(out.success, false, `${call.method} wajib menolak role normal`);
      assert.match(String(out.message || ""), /hak akses|akses ditolak|admin|izin|role/i);
    }
  });

  it("UI sinkron: toggle Tendik, panel Admin di Review Usulan Unit, native <dialog>, CSS, dan client RPC lengkap", () => {
    const root = path.resolve(__dirname, "..");
    const kontrakHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(root, "src", "generated", "legacy-modals.html"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");

    // Tendik toggle & search UI
    assert.match(kontrakHtml, /type="checkbox"\s+switch\s+id="kontrakUser_toggleUbahAtasan"/);
    assert.match(kontrakHtml, /id="kontrakUser_atasanModeBadge"/);
    assert.match(kontrakHtml, /id="kontrakUser_atasanChangeStatusBox"/);
    assert.match(kontrakHtml, /id="kontrakUser_tendikAtasanSearchWrap"/);
    assert.match(kontrakHtml, /id="kontrakUser_btnAjukanPerubahanAtasan"/);

    // Admin panel di Review Usulan (Unit)
    assert.match(kontrakHtml, /id="adminAtasanChangePanel"/);
    assert.match(kontrakHtml, /id="adminAtasanChangeCountBadge"/);
    assert.match(kontrakHtml, /id="adminAtasanChangeList"/);

    // Keseimbangan tag <div> pada view-kontrak.html
    const openDivs = (kontrakHtml.match(/<div[\s>]/g) || []).length;
    const closeDivs = (kontrakHtml.match(/<\/div>/g) || []).length;
    assert.strictEqual(openDivs, closeDivs, `Tag <div> tidak seimbang di view-kontrak.html (${openDivs} vs ${closeDivs})`);

    // Native <dialog> modals tanpa redundant role="dialog"/aria-modal
    for (const dlgId of ["modalRequestUbahAtasan", "modalNotifAtasanKontrak", "modalAdminTolakAtasan"]) {
      const m = modalsHtml.match(new RegExp(`<dialog[^>]*id="${dlgId}"[^>]*>`));
      assert.ok(m, `Native <dialog id="${dlgId}"> wajib ada di legacy-modals.html`);
      assert.doesNotMatch(m[0], /role="dialog"|aria-modal/, `Native <dialog id="${dlgId}"> tidak boleh memakai role="dialog" atau aria-modal`);
    }

    // CSS native dialog scroll containment & :has() toggle state
    assert.match(legacyCss, /dialog\.atasan-native-dialog:modal[\s\S]*?overscroll-behavior:\s*contain/);
    assert.match(legacyCss, /dialog\.atasan-native-dialog\[open\]/);
    assert.match(legacyCss, /dialog\.atasan-native-dialog::backdrop[\s\S]*?overscroll-behavior:\s*contain/);
    assert.match(legacyCss, /\.atasan-ubah-toggle-wrap:has\(input:checked\)/);

    // Client JS RPC hooks
    for (const fn of [
      "getStatusUbahAtasanKontrakSaya",
      "ajukanIzinUbahAtasanKontrak",
      "ajukanPerubahanAtasanKontrak",
      "batalkanUbahAtasanKontrak",
      "tandaiNotifUbahAtasanDibaca",
      "getDaftarPermohonanUbahAtasanKontrak",
      "putuskanIzinUbahAtasanKontrak",
      "applyTendikAtasanChangeState_",
      "loadAdminAtasanChangeRequests",
    ]) {
      assert.ok(clientJs.includes(fn), `public/si-layaka-client.js wajib memuat ${fn}`);
    }
  });

  it("loadUsulanKontrakSaya tidak menimpa kontainer induk #kontrakUserStatusState dan menyembunyikan loading saat !res.usulan", () => {
    const root = path.resolve(__dirname, "..");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const rpcJs = fs.readFileSync(path.join(root, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // Tidak boleh menimpa statusState.innerHTML langsung (menghapus #kontrakUserStatusCard)
    assert.doesNotMatch(clientJs, /statusState\.innerHTML\s*=\s*renderLoadingStateHtml/);
    assert.doesNotMatch(clientJs, /statusState\.innerHTML\s*=\s*renderErrorStateHtml/);

    // Wajib menargetkan #kontrakUserStatusCard + request sequence anti-race
    assert.match(clientJs, /function ensureKontrakUserStatusCard_\(statusState\)/);
    assert.match(clientJs, /window\._usulanKontrakSayaReqSeq/);
    assert.match(clientJs, /statusCard\.innerHTML\s*=\s*renderLoadingStateHtml\('Memuat status usulan kontrak Anda\.\.\.'/);

    // Wajib menyembunyikan statusState saat !res.usulan dan menyembunyikan formState saat res.usulan ada
    const handlerMatch = clientJs.match(/function handleUsulanKontrakSayaResult\(res\)[\s\S]*?populateKontrakUserFormProfile\(boot\);\s*\}\s*else\s*\{[\s\S]*?const u = res\.usulan;/);
    assert.ok(handlerMatch, "handleUsulanKontrakSayaResult wajib ditemukan di si-layaka-client.js");
    assert.match(handlerMatch[0], /if\s*\(!res\.usulan\)[\s\S]*?statusState\.style\.display\s*=\s*'none'/);
    assert.match(handlerMatch[0], /else\s*\{[\s\S]*?formState\.style\.display\s*=\s*'none'/);

    // Backend getUsulanKontrakSaya wajib early-return saat !data sebelum membangun builtUsulan
    const rpcMatch = rpcJs.match(/async getUsulanKontrakSaya\(args\)[\s\S]*?const builtUsulan =/);
    assert.ok(rpcMatch, "getUsulanKontrakSaya wajib ada di rpc.js");
    assert.match(rpcMatch[0], /if\s*\(!data\)\s*\{[\s\S]*?return\s*\{\s*success:\s*true,\s*usulan:\s*null,\s*bootstrap:/);
  });

  it("alur persetujuan Atasan Langsung Dosen mewajibkan approval Admin/Super Admin sebelum lanjut dan sinkron di UI/RPC", () => {
    const { transitionAtasanChangeRequest, validateAtasanChangeBeforeSubmit } = rpcHandler._internals;
    const root = path.resolve(__dirname, "..");
    const kontrakHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");

    // 1. Dosen belum memilih / belum disetujui -> wajib diblokir
    const blockedEmpty = validateAtasanChangeBeforeSubmit(null, { isDosen: true });
    assert.strictEqual(blockedEmpty.allowed, false);
    assert.match(String(blockedEmpty.message || ""), /Dosen.*persetujuan Admin/i);

    // 2. Dosen sudah mengajukan pilihan -> pending_change_approval -> masih diblokir
    const dosenReq = {
      id: "UA-DOSEN-199108040126091014-1",
      kategori: "Dosen",
      nip: "199108040126091014",
      nama: "Dr. Dino Budi Prakoso",
      atasan_baru_nip: "197501012000031001",
      atasan_baru_nama: "Prof. Dr. Ketua Departemen",
      atasan_baru_unit: "Fakultas Teknik",
      atasan_baru_jabatan: "Ketua Departemen",
      status: "pending_change_approval",
      edit_notified: true,
      final_notified: false,
    };
    assert.strictEqual(validateAtasanChangeBeforeSubmit(dosenReq, { isDosen: true }).allowed, false);

    // 3. Admin/Super Admin menolak -> status change_rejected (bukan edit_permitted Tendik), tetap diblokir
    const rej = transitionAtasanChangeRequest(dosenReq, "reject_change", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Admin SDM",
      catatan: "Mohon pilih Ketua Prodi S1.",
    });
    assert.strictEqual(rej.ok, true);
    assert.strictEqual(rej.record.status, "change_rejected");
    assert.strictEqual(validateAtasanChangeBeforeSubmit(rej.record, { isDosen: true }).allowed, false);

    // 4. Admin/Super Admin menyetujui -> status change_approved -> diizinkan submit + override atasan dari DB
    const appr = transitionAtasanChangeRequest(dosenReq, "approve_change", {
      reviewerNip: "198001012005011001",
      reviewerNama: "Super Admin",
    });
    assert.strictEqual(appr.ok, true);
    assert.strictEqual(appr.record.status, "change_approved");
    assert.strictEqual(appr.record.final_notified, false);

    const allowedDosen = validateAtasanChangeBeforeSubmit(appr.record, { isDosen: true });
    assert.strictEqual(allowedDosen.allowed, true);
    assert.deepStrictEqual(allowedDosen.overrideAtasan, {
      nip: "197501012000031001",
      nama: "Prof. Dr. Ketua Departemen",
      unit: "Fakultas Teknik",
      jabatan: "Ketua Departemen",
    });

    // 5. Sinkronisasi UI & RPC Dosen
    assert.match(kontrakHtml, /id="kontrakUser_dosenAtasanModeBadge"/);
    assert.match(kontrakHtml, /id="kontrakUser_dosenAtasanCandidateCard"/);
    assert.match(kontrakHtml, /id="kontrakUser_btnAjukanAtasanDosen"/);
    assert.match(kontrakHtml, /id="kontrakUser_dosenAtasanApprovedCard"/);
    assert.match(kontrakHtml, /id="kontrakUser_dosenAtasanStatusBox"/);
    assert.match(clientJs, /ajukanPersetujuanAtasanDosenKontrak/);
    assert.match(clientJs, /applyDosenAtasanChangeState_/);
    assert.match(clientJs, /submitPilihanAtasanDosen/);
    assert.match(legacyCss, /\.atasan-dosen-card/);
    assert.match(legacyCss, /\.atasan-kat-pill\[data-kat="dosen"\]/);

    // Keseimbangan tag <div> pada view-kontrak.html tetap utuh
    const openDivs = (kontrakHtml.match(/<div[\s>]/g) || []).length;
    const closeDivs = (kontrakHtml.match(/<\/div>/g) || []).length;
    assert.strictEqual(openDivs, closeDivs, `Tag <div> tidak seimbang (${openDivs} vs ${closeDivs})`);
  });
});

describe("Ganti Password Profil & Login Password Baru (Semua Role)", () => {
  const fs = require("fs");
  const path = require("path");

  function createPasswordMockDb({ failSystemSettings = false, failUserRoles = true } = {}) {
    const settingsStore = new Map();
    return {
      settingsStore,
      from(tableName) {
        if (tableName === "system_settings") {
          let filterKey = null;
          let filterKeys = null;
          return {
            select() {
              const b = {
                eq(col, val) {
                  if (col === "key") filterKey = val;
                  return b;
                },
                in(col, vals) {
                  if (col === "key") filterKeys = vals;
                  return b;
                },
                async maybeSingle() {
                  if (failSystemSettings) return { data: null, error: { message: "system_settings offline" } };
                  const v = settingsStore.get(filterKey);
                  return { data: v ? { key: filterKey, value: v } : null, error: null };
                },
                then(resolve, reject) {
                  if (failSystemSettings) {
                    return Promise.resolve({ data: null, error: { message: "system_settings offline" } }).then(resolve, reject);
                  }
                  const out = [];
                  for (const k of filterKeys || []) {
                    if (settingsStore.has(k)) out.push({ key: k, value: settingsStore.get(k) });
                  }
                  return Promise.resolve({ data: out, error: null }).then(resolve, reject);
                },
              };
              return b;
            },
            async upsert(row) {
              if (failSystemSettings) return { data: null, error: { message: "system_settings write denied" } };
              settingsStore.set(row.key, row.value);
              return { data: [row], error: null };
            },
            update(patch) {
              return {
                async eq(col, val) {
                  if (failSystemSettings) return { data: null, error: { message: "system_settings update denied" } };
                  if (col === "key") settingsStore.set(val, patch.value);
                  return { data: [patch], error: null };
                },
              };
            },
            async insert(row) {
              if (failSystemSettings) return { data: null, error: { message: "system_settings insert denied" } };
              settingsStore.set(row.key, row.value);
              return { data: [row], error: null };
            },
          };
        }
        if (tableName === "user_roles") {
          return {
            update() {
              return {
                async eq() {
                  if (failUserRoles) {
                    return {
                      data: null,
                      error: { code: "PGRST204", message: "Could not find the 'custom_password' column of 'user_roles'" },
                    };
                  }
                  return { data: [], error: null };
                },
              };
            },
          };
        }
        throw new Error(`Unexpected table ${tableName}`);
      },
    };
  }

  it("hashPasswordSecret menghasilkan scrypt hash ber-salt dan verifyPasswordSecret memvalidasi hash serta legacy plaintext", () => {
    const { hashPasswordSecret, verifyPasswordSecret } = rpcHandler._internals;
    const h1 = hashPasswordSecret("RahasiaBaru#2026");
    const h2 = hashPasswordSecret("RahasiaBaru#2026");

    assert.match(h1, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    assert.notStrictEqual(h1, h2, "Salt acak harus menghasilkan hash berbeda untuk password identik");
    assert.strictEqual(verifyPasswordSecret("RahasiaBaru#2026", h1), true);
    assert.strictEqual(verifyPasswordSecret("19950810", h1), false);
    assert.strictEqual(verifyPasswordSecret("", h1), false);

    // Kompatibilitas mundur plaintext lama
    assert.strictEqual(verifyPasswordSecret("LegacyPass99", "LegacyPass99"), true);
    assert.strictEqual(verifyPasswordSecret("WrongPass", "LegacyPass99"), false);
  });

  it("saveUserPasswordHash + getStoredUserPassword menyimpan permanen ke system_settings walau user_roles tanpa kolom custom_password", async () => {
    const { saveUserPasswordHash, getStoredUserPassword, verifyPasswordSecret } = rpcHandler._internals;
    const mockDb = createPasswordMockDb({ failSystemSettings: false, failUserRoles: true });

    const saved = await saveUserPasswordHash(mockDb, "H.7.198705102021042001", "UndipBaru2026!", "H.7.198705102021042001");
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(saved.storage, "system_settings");

    // Verifikasi baca ulang dengan NIP asli maupun tanpa prefix H.7.
    const readExact = await getStoredUserPassword(mockDb, "H.7.198705102021042001", null);
    assert.strictEqual(readExact.hasCustomPassword, true);
    assert.strictEqual(verifyPasswordSecret("UndipBaru2026!", readExact.secret), true);
    assert.strictEqual(verifyPasswordSecret("19870510", readExact.secret), false);

    const readBare = await getStoredUserPassword(mockDb, "198705102021042001", null);
    assert.strictEqual(readBare.hasCustomPassword, true);
    assert.strictEqual(verifyPasswordSecret("UndipBaru2026!", readBare.secret), true);

    // Jika semua target DB gagal, WAJIB mengembalikan ok: false (tidak pernah false positive)
    const brokenDb = createPasswordMockDb({ failSystemSettings: true, failUserRoles: true });
    const failed = await saveUserPasswordHash(brokenDb, "199508100225011002", "PasswordBaru99", "199508100225011002");
    assert.strictEqual(failed.ok, false);
    assert.match(String(failed.message || ""), /Gagal menyimpan password baru ke database/i);
  });

  it("modal Ganti Password profil sinkron dengan form, toggle visibility, indikator keamanan, dan RPC loading state", () => {
    const root = path.resolve(__dirname, "..");
    const modalsHtml = fs.readFileSync(path.join(root, "src", "generated", "legacy-modals.html"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");

    assert.match(modalsHtml, /id="modalGantiPasswordProfil"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.match(modalsHtml, /<form[^>]*id="formGantiPasswordProfil"/);
    assert.match(modalsHtml, /id="inputPassLama"/);
    assert.match(modalsHtml, /id="inputPassBaru"/);
    assert.match(modalsHtml, /id="inputPassKonfirmasi"/);
    assert.match(modalsHtml, /id="btnSimpanPasswordProfil"/);
    assert.match(modalsHtml, /id="pwdModalErrorBox"/);
    assert.match(modalsHtml, /id="pwdStrengthFill"/);
    assert.match(modalsHtml, /toggleProfilPwdVisibility\('inputPassBaru'/);

    assert.match(legacyCss, /\.pwd-strength-box/);
    assert.match(legacyCss, /\.pwd-eye-btn/);
    assert.match(clientJs, /function toggleProfilPwdVisibility/);
    assert.match(clientJs, /function updateProfilPasswordChecklist_/);
    assert.match(clientJs, /rpc\('gantiPasswordProfil'/);
    assert.match(clientJs, /'has_custom_password'/);
  });
});

describe("Optimasi Performa Menu Kontrak & Usulan Kontrak Saya (Semua Role)", () => {
  const fs = require("fs");
  const path = require("path");

  it("backend getMenuAksesKontrak, getUsulanKontrakSaya, dan getUsulanKontrakNotifikasiSummary paralel & tanpa blob base64 berlebih", () => {
    const root = path.resolve(__dirname, "..");
    const rpcJs = fs.readFileSync(path.join(root, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // 1. getMenuAksesKontrak menjalankan lookup independen paralel + mengembalikan jenisUsulanCfg
    const menuAksesMatch = rpcJs.match(/async getMenuAksesKontrak\(args\)[\s\S]*?async getAtasanLangsungTendik\(args\)/);
    assert.ok(menuAksesMatch, "getMenuAksesKontrak wajib ditemukan di rpc.js");
    assert.match(menuAksesMatch[0], /await Promise\.all\(\[/);
    assert.match(menuAksesMatch[0], /select\('id',\s*\{\s*count:\s*'exact',\s*head:\s*true\s*\}\)/);
    assert.match(menuAksesMatch[0], /jenisUsulanCfg/);

    // 2. getUsulanKontrakNotifikasiSummary tidak lagi select('*') seluruh tabel usulan_kontrak dan paralel batas_waktu
    const summaryMatch = rpcJs.match(/async getUsulanKontrakNotifikasiSummary\(args\)[\s\S]*?async getUsulanKontrakListByUnit\(args\)/);
    assert.ok(summaryMatch, "getUsulanKontrakNotifikasiSummary wajib ditemukan di rpc.js");
    assert.doesNotMatch(summaryMatch[0], /from\('usulan_kontrak'\)\.select\('\*'\)/);
    assert.match(summaryMatch[0], /fd_tahun:form_data->>tahun/);
    assert.match(summaryMatch[0], /await Promise\.all\(\[/);

    // 3. getUsulanKontrakSaya paralel findEmployeeByNip + bootstrap 1 round-trip saat !data + strip data:image/ signature blob
    const sayaMatch = rpcJs.match(/async getUsulanKontrakSaya\(args\)[\s\S]*?async getUsulanKontrakNotifikasiSummary\(args\)/);
    assert.ok(sayaMatch, "getUsulanKontrakSaya wajib ditemukan di rpc.js");
    assert.match(sayaMatch[0], /await Promise\.all\(\[[\s\S]*?findEmployeeByNip\(cleanNip\)/);
    assert.match(sayaMatch[0], /stripBase64ImageFields/);
    assert.match(sayaMatch[0], /resolveAtasanLangsungByUnitEsIv/);
    assert.match(sayaMatch[0], /has_ttd_pegawai/);

    // 4. getEmployeeFullData berbagi cache emp:<nip> & aturAksesKontrakKategori menginvalidasi cache akses_kategori
    const empFullMatch = rpcJs.match(/async getEmployeeFullData\(args\)[\s\S]*?async getProfilSaya\(args\)/);
    assert.ok(empFullMatch, "getEmployeeFullData wajib ditemukan di rpc.js");
    assert.match(empFullMatch[0], /getCachedRef\(`emp:\$\{cleanNip\}`\)/);
    assert.match(rpcJs, /MEMORY_AKSES_KONTRAK_MANDIRI\[kat\]\s*=\s*isAllowed;\s*invalidateCachedRef\('akses_kategori:'\)/);
  });

  it("client menghilangkan double loadUsulanKontrakSaya, waterfall klik Kontrak, dan double onKontrakUserLayananChange", () => {
    const root = path.resolve(__dirname, "..");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");

    // 1. Tidak ada lagi pola anti-pattern initKontrakViewForUser().then(() => ...tabBtnKontrakUserStatus?.click())
    assert.doesNotMatch(clientJs, /initKontrakViewForUser\(\)\.then\(\(\)\s*=>\s*\{[\s\S]{0,400}tabBtnKontrakUserStatus\?\.click\(\)/);

    // 2. Cache + in-flight dedupe untuk getMenuAksesKontrak & in-flight dedupe loadUsulanKontrakSaya
    assert.match(clientJs, /function fetchKontrakMenuAkses_\(options = \{\}\)/);
    assert.match(clientJs, /window\._kontrakMenuAksesCache/);
    assert.match(clientJs, /window\._kontrakMenuAksesInflight/);
    assert.match(clientJs, /window\._usulanKontrakSayaInflight/);
    assert.match(clientJs, /async function initKontrakViewForUser\(requestedAction = null, options = \{\}\)/);
    assert.match(clientJs, /initKontrakViewForUser\(null,\s*\{\s*preloadOnly:\s*true\s*\}\)/);

    // 3. Single-pass bootstrap pada !res.usulan (tanpa pemanggilan ganda onKontrakUserLayananChange)
    const handleEmptyBranch = clientJs.match(/if\s*\(!res\.usulan\)\s*\{[\s\S]*?\}\s*else\s*\{/);
    assert.ok(handleEmptyBranch, "Cabang !res.usulan wajib ada");
    assert.doesNotMatch(handleEmptyBranch[0], /onKontrakUserLayananChange\(/);
    assert.match(handleEmptyBranch[0], /populateKontrakUserFormProfile\(boot\)/);

    const openNewFormMatch = clientJs.match(/async function openKontrakUserNewForm\(\)\s*\{[\s\S]*?function backToKontrakUserStatus/);
    assert.ok(openNewFormMatch, "openKontrakUserNewForm wajib ada");
    assert.doesNotMatch(openNewFormMatch[0], /onKontrakUserLayananChange\(/);

    // 4. Template selector & review badge punya proteksi cache/throttle dan logout membersihkan cache
    assert.match(clientJs, /usulan_tpl_\$\{layanan \|\| ''\}_\$\{subMenu \|\| ''\}/);
    assert.match(clientJs, /window\._kontrakReviewBadgeLastFetch/);
    const resetAuthMatch = clientJs.match(/function resetLocalAuthState_\(\)\s*\{[\s\S]*?\n\}/);
    assert.ok(resetAuthMatch, "resetLocalAuthState_ wajib ada");
    assert.match(resetAuthMatch[0], /window\._kontrakMenuAksesCache\s*=\s*null/);
    assert.match(resetAuthMatch[0], /window\._empFullDataCache\s*=\s*\{\}/);
  });
});

describe("Label UI NIP/NPPU/NUPK & Keterangan Password PTU NON ASN", () => {
  const fs = require("fs");
  const path = require("path");

  it("halaman login React & legacy menampilkan label NIP/NPPU/NUPK dan catatan kecil PTU NON ASN tanpa mengubah id/logika", () => {
    const root = path.resolve(__dirname, "..");
    const loginTsx = fs.readFileSync(path.join(root, "src", "components", "auth", "LoginScreen.tsx"), "utf8");
    const indexHtml = fs.readFileSync(path.join(root, "Index v2.txt"), "utf8");
    const legacyCss = fs.readFileSync(path.join(root, "src", "styles", "silayaka-legacy.css"), "utf8");

    for (const [name, src] of [["LoginScreen.tsx", loginTsx], ["Index v2.txt", indexHtml]]) {
      assert.match(src, /Silakan masuk menggunakan NIP\/NPPU\/NUPK dan password Anda/, `${name} subtitle`);
      assert.match(src, /<label[^>]*loginNip[^>]*>NIP\/NPPU\/NUPK<\/label>/, `${name} label loginNip`);
      assert.match(src, /id="loginNip"/, `${name} tetap mempertahankan id="loginNip"`);
      assert.match(src, /id="loginPassword"/, `${name} tetap mempertahankan id="loginPassword"`);
      assert.match(src, /aria-describedby="loginPasswordNote loginPasswordDefaultInfo"/, `${name} aria-describedby`);
      assert.match(src, /id="loginPasswordNote"[^>]*class(?:Name)?="login-password-note"/, `${name} catatan kecil password`);
      assert.match(src, /Untuk PTU NON ASN, password login tidak perlu menginputkan[\s\S]{0,40}H\.7\./, `${name} teks catatan H.7.`);
      assert.match(src, /Password default = 8 digit angka pertama dari NIP\/NPPU\/NUPK Anda\./, `${name} banner default password`);
      assert.match(src, /NIP\/NPPU\/NUPK \(akan menjadi username\)/, `${name} label register`);
    }

    assert.match(legacyCss, /\.login-password-note\s*\{/);
  });

  it("label NIP di dalam modul aplikasi disinkronkan ke NIP/NPPU/NUPK tanpa mengubah kolom nip DB atau tag template", () => {
    const root = path.resolve(__dirname, "..");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const profilHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-profil-saya.html"), "utf8");
    const kontrakHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const pensiunHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-pensiun.html"), "utf8");
    const peranHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-peran-akun.html"), "utf8");
    const buatSkHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-buat-sk.html"), "utf8");
    const jasHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-jas.html"), "utf8");

    assert.match(profilHtml, /id="prof_side_nip">NIP\/NPPU\/NUPK: -/);
    assert.match(kontrakHtml, /<label>NIP\/NPPU\/NUPK <span style="color:red;">\*<\/span><\/label>/);
    assert.match(kontrakHtml, /id="kontrakUser_nip"/);
    assert.match(pensiunHtml, /<label>NIP\/NPPU\/NUPK<\/label><input type="text" id="pensiun_nip"/);
    assert.match(peranHtml, /Cari Nama \/ NIP\/NPPU\/NUPK/);
    assert.match(buatSkHtml, /Nama \/ NIP\/NPPU\/NUPK Pegawai yang Diusulkan/);

    // Pastikan tag merge template & token JAS {NIP} tetap utuh 100%
    assert.match(buatSkHtml, /<code>\{\{nip\}\}<\/code>/);
    assert.match(jasHtml, /value="BA_\{NIP\}_\{NAMA\}"/);
    assert.match(clientJs, /nip:\s*'NIP\/NPPU\/NUPK'/);
    assert.match(clientJs, /sideNip\.textContent = 'NIP\/NPPU\/NUPK: ' \+ nip/);
    assert.match(clientJs, /\{\{nip\}\}/);
  });
});

describe("Pemisahan Sistem Atasan Langsung Tendik & Dosen (Kontrak -> Usulan Kontrak Saya)", () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { execFileSync } = require("child_process");

  function createSplitAtasanMockDb({
    tendikRows = [],
    dosenRows = [],
    legacyRows = [],
    settings = {},
    missingTables = [],
  } = {}) {
    const missingSet = new Set(missingTables);
    const tableMap = {
      atasan_langsung_tendik: tendikRows,
      atasan_langsung_dosen: dosenRows,
      atasan_langsung: legacyRows,
    };

    return {
      from(tableName) {
        if (tableName === "system_settings") {
          let filterKey = null;
          return {
            select() {
              const b = {
                eq(col, val) {
                  if (col === "key") filterKey = val;
                  return b;
                },
                async maybeSingle() {
                  if (Object.prototype.hasOwnProperty.call(settings, filterKey)) {
                    return { data: { key: filterKey, value: settings[filterKey] }, error: null };
                  }
                  return { data: null, error: null };
                },
              };
              return b;
            },
          };
        }

        const filters = [];
        let maxRows = null;
        const execQuery = () => {
          if (missingSet.has(tableName)) {
            return {
              data: null,
              error: { code: "42P01", message: `relation "public.${tableName}" does not exist` },
            };
          }
          let rows = (tableMap[tableName] || []).slice();
          for (const [col, val] of filters) {
            rows = rows.filter((r) => r[col] === val);
          }
          if (typeof maxRows === "number") rows = rows.slice(0, maxRows);
          return { data: rows, error: null };
        };

        const chain = {
          select() {
            return chain;
          },
          eq(col, val) {
            filters.push([col, val]);
            return chain;
          },
          limit(n) {
            maxRows = n;
            return chain;
          },
          async maybeSingle() {
            const res = execQuery();
            if (res.error) return res;
            return { data: res.data[0] || null, error: null };
          },
          then(resolve, reject) {
            return Promise.resolve(execQuery()).then(resolve, reject);
          },
        };
        return chain;
      },
    };
  }

  // ---- A. PENGUJIAN TENDIK (8 SKENARIO WAJIB + ISOLASI FAKULTAS/KODE) ----

  it("A1-A4 Tendik: 1 Supervisor -> Supervisor, Supervisor+Manager -> Supervisor, Manager saja -> Manager, tanpa keduanya -> tidak ditemukan", () => {
    const { resolveAtasanTendikFromRows } = rpcHandler._internals;
    const empUnitA = { nip: "H.7.199501012020011001", unit_es_iv: "Subbagian Akademik", unit_es_ii: "Fakultas Teknik" };
    const supA = {
      id: 1,
      nip: "198001012005011001",
      nama_lengkap: "Supervisor Unit A",
      jabatan: "Supervisor Akademik",
      jabatan_level: "SUPERVISOR",
      unit_es_ii: "Fakultas Teknik",
      unit_kerja: "Subbagian Akademik",
      unit_norm: "subbagian akademik",
      aktif: true,
    };
    const manA = {
      id: 2,
      nip: "197801012003121002",
      nama_lengkap: "Manajer Unit A",
      jabatan: "Manajer Bagian Tata Usaha",
      jabatan_level: "MANAJER",
      unit_es_ii: "Fakultas Teknik",
      unit_kerja: "Subbagian Akademik",
      unit_norm: "subbagian akademik",
      aktif: true,
    };

    // A1: hanya 1 Supervisor
    const r1 = resolveAtasanTendikFromRows([supA], empUnitA);
    assert.strictEqual(r1.success, true);
    assert.strictEqual(r1.jabatan_level, "SUPERVISOR");
    assert.strictEqual(r1.atasan.nip, supA.nip);

    // A2: Supervisor + Manager pada unit sama -> WAJIB prioritas Supervisor
    const r2 = resolveAtasanTendikFromRows([manA, supA], empUnitA);
    assert.strictEqual(r2.success, true);
    assert.strictEqual(r2.jabatan_level, "SUPERVISOR");
    assert.strictEqual(r2.atasan.nip, supA.nip);

    // A3: hanya Manager pada unit sama -> pilih Manager
    const r3 = resolveAtasanTendikFromRows([manA], empUnitA);
    assert.strictEqual(r3.success, true);
    assert.strictEqual(r3.jabatan_level, "MANAJER");
    assert.strictEqual(r3.atasan.nip, manA.nip);

    // A4: tidak ada Supervisor maupun Manager (atau jabatan lain seperti Staf/Koordinator) -> tidak ditemukan
    const nonAtasan = {
      id: 3,
      nip: "199001012015011003",
      nama_lengkap: "Koordinator Unit A",
      jabatan: "Staf Administrasi",
      unit_es_ii: "Fakultas Teknik",
      unit_kerja: "Subbagian Akademik",
      unit_norm: "subbagian akademik",
      aktif: true,
    };
    const r4 = resolveAtasanTendikFromRows([nonAtasan], empUnitA);
    assert.strictEqual(r4.success, false);
    assert.strictEqual(r4.not_found, true);
    assert.strictEqual(r4.ambiguous, false);
  });

  it("A5-A6 Tendik: Supervisor Unit B TIDAK boleh dipilih untuk Unit A, dan saat ada Supervisor Unit B + Manager Unit A wajib memilih Manager Unit A", () => {
    const { resolveAtasanTendikFromRows } = rpcHandler._internals;
    const empUnitA = { nip: "H.7.199501012020011001", unit_es_iv: "Unit A", unit_es_ii: "Direktorat SDM" };
    const supUnitB = {
      id: 10,
      nip: "198101012006011010",
      nama_lengkap: "Supervisor Unit B",
      jabatan: "Supervisor",
      jabatan_level: "SUPERVISOR",
      unit_es_ii: "Direktorat SDM",
      unit_kerja: "Unit B",
      unit_norm: "unit b",
      aktif: true,
    };
    const manUnitA = {
      id: 11,
      nip: "197701012002121011",
      nama_lengkap: "Manager Unit A",
      jabatan: "Manager",
      jabatan_level: "MANAJER",
      unit_es_ii: "Direktorat SDM",
      unit_kerja: "Unit A",
      unit_norm: "unit a",
      aktif: true,
    };
    const supUnitAPartial = {
      id: 12,
      nip: "198201012007011012",
      nama_lengkap: "Supervisor Unit A Barat",
      jabatan: "Supervisor",
      jabatan_level: "SUPERVISOR",
      unit_es_ii: "Direktorat SDM",
      unit_kerja: "Unit A Barat",
      unit_norm: "unit a barat",
      aktif: true,
    };

    // A5: Hanya Supervisor Unit B (+ nama parsial Unit A Barat) -> DILARANG dipilih
    const r5 = resolveAtasanTendikFromRows([supUnitB, supUnitAPartial], empUnitA);
    assert.strictEqual(r5.success, false);
    assert.strictEqual(r5.not_found, true);

    // A6: Supervisor Unit B + Manager Unit A -> WAJIB memilih Manager Unit A
    const r6 = resolveAtasanTendikFromRows([supUnitB, supUnitAPartial, manUnitA], empUnitA);
    assert.strictEqual(r6.success, true);
    assert.strictEqual(r6.jabatan_level, "MANAJER");
    assert.strictEqual(r6.atasan.nip, manUnitA.nip);
  });

  it("A7 Tendik: beberapa kandidat setara (2 Supervisor atau 2 Manajer di unit sama) ditandai ambigu dan hentikan auto-assign", () => {
    const { resolveAtasanTendikFromRows } = rpcHandler._internals;
    const emp = { nip: "H.7.1995", unit_es_iv: "Subbagian Keuangan", unit_es_ii: "Fakultas Ekonomika dan Bisnis" };

    const ambSup = resolveAtasanTendikFromRows(
      [
        { id: 1, nip: "198001", nama_lengkap: "Sup 1", jabatan: "Supervisor", unit_es_ii: "Fakultas Ekonomika dan Bisnis", unit_kerja: "Subbagian Keuangan", unit_norm: "subbagian keuangan", aktif: true },
        { id: 2, nip: "198002", nama_lengkap: "Sup 2", jabatan: "Supervisor", unit_es_ii: "Fakultas Ekonomika dan Bisnis", unit_kerja: "Subbagian Keuangan", unit_norm: "subbagian keuangan", aktif: true },
      ],
      emp
    );
    assert.strictEqual(ambSup.success, false);
    assert.strictEqual(ambSup.ambiguous, true);
    assert.strictEqual(ambSup.multiple, true);
    assert.strictEqual(ambSup.reason, "AMBIGUOUS_SUPERVISOR");
    assert.strictEqual(ambSup.candidates.length, 2);

    const ambMan = resolveAtasanTendikFromRows(
      [
        { id: 3, nip: "197901", nama_lengkap: "Man 1", jabatan: "Manajer", unit_es_ii: "Fakultas Ekonomika dan Bisnis", unit_kerja: "Subbagian Keuangan", unit_norm: "subbagian keuangan", aktif: true },
        { id: 4, nip: "197902", nama_lengkap: "Man 2", jabatan: "Manager", unit_es_ii: "Fakultas Ekonomika dan Bisnis", unit_kerja: "Subbagian Keuangan", unit_norm: "subbagian keuangan", aktif: true },
      ],
      emp
    );
    assert.strictEqual(ambMan.success, false);
    assert.strictEqual(ambMan.ambiguous, true);
    assert.strictEqual(ambMan.reason, "AMBIGUOUS_MANAJER");
  });

  it("A8-A9 Tendik: mutasi pindah unit kerja otomatis mengikuti unit terbaru + isolasi lintas fakultas (unit_es_ii) + unit_kode & aktif=false", async () => {
    const { resolveAtasanTendik, clearAtasanSplitCaches } = rpcHandler._internals;
    clearAtasanSplitCaches();

    const mockDb = createSplitAtasanMockDb({
      tendikRows: [
        { id: 1, nip: "19810001", nama_lengkap: "Sup TU FT", jabatan: "Supervisor TU", jabatan_level: "SUPERVISOR", unit_kode: "FT-TU", unit_es_ii: "Fakultas Teknik", unit_kerja: "Subbagian Tata Usaha", unit_norm: "subbagian tata usaha", aktif: true },
        { id: 2, nip: "19810002", nama_lengkap: "Sup TU FH", jabatan: "Supervisor TU", jabatan_level: "SUPERVISOR", unit_kode: "FH-TU", unit_es_ii: "Fakultas Hukum", unit_kerja: "Subbagian Tata Usaha", unit_norm: "subbagian tata usaha", aktif: true },
        { id: 3, nip: "19810003", nama_lengkap: "Sup Nonaktif", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_es_ii: "Fakultas Teknik", unit_kerja: "Subbagian Tata Usaha", unit_norm: "subbagian tata usaha", aktif: false },
        { id: 4, nip: "19810004", nama_lengkap: "Manajer Unit B", jabatan: "Manajer", jabatan_level: "MANAJER", unit_es_ii: "Fakultas Teknik", unit_kerja: "Subbagian Sumber Daya", unit_norm: "subbagian sumber daya", aktif: true },
      ],
    });

    // Sebelum pindah: Subbagian Tata Usaha di Fakultas Teknik -> pilih Sup TU FT (bukan Sup TU FH, bukan Sup Nonaktif)
    const beforeMove = await resolveAtasanTendik(mockDb, {
      nip: "H.7.1999",
      unit_es_ii: "Fakultas Teknik",
      unit_es_iv: "Subbagian Tata Usaha",
    });
    assert.strictEqual(beforeMove.success, true);
    assert.strictEqual(beforeMove.atasan.nip, "19810001");

    // Sesudah pindah ke Subbagian Sumber Daya (Fakultas Teknik) -> otomatis berubah ke Manajer Unit B
    const afterMove = await resolveAtasanTendik(mockDb, {
      nip: "H.7.1999",
      unit_es_ii: "Fakultas Teknik",
      unit_es_iv: "Subbagian Sumber Daya",
    });
    assert.strictEqual(afterMove.success, true);
    assert.strictEqual(afterMove.jabatan_level, "MANAJER");
    assert.strictEqual(afterMove.atasan.nip, "19810004");

    // Cocok berdasar unit_kode meski ejaan nama berbeda
    const byKode = await resolveAtasanTendik(mockDb, {
      nip: "H.7.1998",
      unit_kode: "FH-TU",
      unit_es_ii: "Fakultas Hukum",
      unit_es_iv: "Subbag TU FH",
    });
    assert.strictEqual(byKode.success, true);
    assert.strictEqual(byKode.atasan.nip, "19810002");
  });

  // ---- B. PENGUJIAN DOSEN (5 SKENARIO WAJIB) ----

  it("B1-B5 Dosen: Ketua Prodi sama dipilih, prodi lain/kosong/tidak valid ditolak, duplikat ambigu, Supervisor/Manager ditolak", () => {
    const { resolveAtasanDosenFromRows } = rpcHandler._internals;
    const dosenProdiA = {
      nip: "H.7.199108042022011001",
      jenis_peg: "Dosen",
      unit_es_ii: "Fakultas Teknik",
      unit_es_iv: "S1 Teknik Sipil",
      jurusan: "S3 Teknik Elektro", // pendidikan pegawai -> TIDAK boleh dipakai sebagai prodi kerja!
    };
    const kaprodiA = {
      id: 1,
      nip: "197501012000031001",
      nama_lengkap: "Dr. Kaprodi Sipil",
      jabatan: "Ketua Program Studi S1 Teknik Sipil",
      jabatan_level: "KETUA_PRODI",
      unit_es_ii: "Fakultas Teknik",
      prodi: "S1 Teknik Sipil",
      prodi_norm: "s1 teknik sipil",
      aktif: true,
    };
    const kaprodiB = {
      id: 2,
      nip: "197601012001031002",
      nama_lengkap: "Dr. Kaprodi Elektro",
      jabatan: "Ketua Prodi S1 Teknik Elektro",
      jabatan_level: "KETUA_PRODI",
      unit_es_ii: "Fakultas Teknik",
      prodi: "S1 Teknik Elektro",
      prodi_norm: "s1 teknik elektro",
      aktif: true,
    };
    const supProdiA = {
      id: 3,
      nip: "198001012005011003",
      nama_lengkap: "Supervisor Sipil",
      jabatan: "Supervisor Akademik",
      jabatan_level: "KETUA_PRODI", // simulasi data kotor
      unit_es_ii: "Fakultas Teknik",
      prodi: "S1 Teknik Sipil",
      prodi_norm: "s1 teknik sipil",
      aktif: true,
    };
    const manProdiA = {
      id: 4,
      nip: "197801012002011004",
      nama_lengkap: "Manajer Sipil",
      jabatan: "Manajer Bagian",
      unit_es_ii: "Fakultas Teknik",
      prodi: "S1 Teknik Sipil",
      prodi_norm: "s1 teknik sipil",
      aktif: true,
    };

    // B1: Ketua Prodi prodi sama -> terpilih
    const b1 = resolveAtasanDosenFromRows([kaprodiB, kaprodiA], dosenProdiA);
    assert.strictEqual(b1.success, true);
    assert.strictEqual(b1.jabatan_level, "KETUA_PRODI");
    assert.strictEqual(b1.atasan.nip, kaprodiA.nip);

    // B2: Prodi A tidak punya Ketua Prodi, hanya Prodi B punya -> tidak ditemukan
    const b2 = resolveAtasanDosenFromRows([kaprodiB], dosenProdiA);
    assert.strictEqual(b2.success, false);
    assert.strictEqual(b2.not_found, true);

    // B3: Prodi kosong atau placeholder tidak valid ("-", "N/A") -> hentikan auto-assign (jangan fallback ke jurusan pendidikan!)
    for (const invalidVal of ["", "   ", "-", "N/A", "belum diisi"]) {
      const b3 = resolveAtasanDosenFromRows([kaprodiA, kaprodiB], {
        nip: "H.7.1992",
        jenis_peg: "Dosen",
        unit_es_ii: "Fakultas Teknik",
        unit_es_iv: invalidVal,
        jurusan: "S1 Teknik Sipil",
      });
      assert.strictEqual(b3.success, false, `prodi="${invalidVal}" wajib ditolak`);
      assert.strictEqual(b3.reason, "MISSING_PRODI");
    }

    // B4: Beberapa kandidat Ketua Prodi pada prodi sama -> ambigu
    const kaprodiA2 = Object.assign({}, kaprodiA, { id: 5, nip: "197401011999031005", nama_lengkap: "Dr. Kaprodi Sipil 2" });
    const b4 = resolveAtasanDosenFromRows([kaprodiA, kaprodiA2], dosenProdiA);
    assert.strictEqual(b4.success, false);
    assert.strictEqual(b4.ambiguous, true);
    assert.strictEqual(b4.multiple, true);
    assert.strictEqual(b4.reason, "AMBIGUOUS_KETUA_PRODI");

    // B5: Supervisor & Manager pada prodi sama TIDAK BOLEH dipilih sebagai alternatif Ketua Prodi
    const b5 = resolveAtasanDosenFromRows([supProdiA, manProdiA], dosenProdiA);
    assert.strictEqual(b5.success, false);
    assert.strictEqual(b5.not_found, true);
  });

  // ---- C. PENGUJIAN INTEGRASI, KEAMANAN, AKSES REVIEW ATASAN & ROLLBACK ----

  it("C1-C5 Integrasi & Keamanan: validasi kandidat lintas unit/prodi, role salah, alur persetujuan Dosen/Tendik, dan proteksi bypass payload", async () => {
    const {
      validateMasterAtasanCandidate,
      validateAtasanChangeBeforeSubmit,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    const mockDb = createSplitAtasanMockDb({
      tendikRows: [
        { id: 1, nip: "19800101", nama_lengkap: "Sup Unit A", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_es_ii: "FT", unit_kerja: "Unit A", unit_norm: "unit a", aktif: true },
        { id: 2, nip: "19800202", nama_lengkap: "Sup Unit B", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_es_ii: "FT", unit_kerja: "Unit B", unit_norm: "unit b", aktif: true },
      ],
      dosenRows: [
        { id: 1, nip: "19750101", nama_lengkap: "Kaprodi A", jabatan: "Ketua Prodi A", jabatan_level: "KETUA_PRODI", unit_es_ii: "FT", prodi: "Prodi A", prodi_norm: "prodi a", aktif: true },
        { id: 2, nip: "19750202", nama_lengkap: "Kaprodi B", jabatan: "Ketua Prodi B", jabatan_level: "KETUA_PRODI", unit_es_ii: "FT", prodi: "Prodi B", prodi_norm: "prodi b", aktif: true },
        { id: 3, nip: "19750303", nama_lengkap: "Supervisor Prodi A", jabatan: "Supervisor", jabatan_level: "KETUA_PRODI", unit_es_ii: "FT", prodi: "Prodi A", prodi_norm: "prodi a", aktif: true },
      ],
    });

    const tendikA = { nip: "H.7.1", unit_es_ii: "FT", unit_es_iv: "Unit A" };
    const dosenA = { nip: "H.7.2", unit_es_ii: "FT", unit_es_iv: "Prodi A" };

    // Tendik memilih Supervisor Unit A -> valid
    const vTendikOk = await validateMasterAtasanCandidate(mockDb, "19800101", tendikA, { isDosen: false, skipCache: true });
    assert.strictEqual(vTendikOk.valid, true);
    assert.strictEqual(vTendikOk.jabatan_level, "SUPERVISOR");

    // Tendik mencoba memilih Supervisor Unit B -> DITOLAK (UNIT_MISMATCH)
    const vTendikCross = await validateMasterAtasanCandidate(mockDb, "19800202", tendikA, { isDosen: false, skipCache: true });
    assert.strictEqual(vTendikCross.valid, false);
    assert.strictEqual(vTendikCross.reason, "UNIT_MISMATCH");

    // Dosen memilih Ketua Prodi A -> valid
    const vDosenOk = await validateMasterAtasanCandidate(mockDb, "19750101", dosenA, { isDosen: true, skipCache: true });
    assert.strictEqual(vDosenOk.valid, true);
    assert.strictEqual(vDosenOk.jabatan_level, "KETUA_PRODI");

    // Dosen mencoba memilih Ketua Prodi B -> DITOLAK (PRODI_MISMATCH)
    const vDosenCross = await validateMasterAtasanCandidate(mockDb, "19750202", dosenA, { isDosen: true, skipCache: true });
    assert.strictEqual(vDosenCross.valid, false);
    assert.strictEqual(vDosenCross.reason, "PRODI_MISMATCH");

    // Dosen mencoba memilih Supervisor pada Prodi A -> DITOLAK (INVALID_ROLE)
    const vDosenSup = await validateMasterAtasanCandidate(mockDb, "19750303", dosenA, { isDosen: true, skipCache: true });
    assert.strictEqual(vDosenSup.valid, false);
    assert.strictEqual(vDosenSup.reason, "INVALID_ROLE");

    // Dosen dengan Ketua Prodi terverifikasi otomatis & tanpa request pending -> diizinkan submit
    const autoDosenAllowed = validateAtasanChangeBeforeSubmit(null, {
      isDosen: true,
      autoResolvedDosenAtasan: { nip: "19750101", nama_lengkap: "Kaprodi A" },
    });
    assert.strictEqual(autoDosenAllowed.allowed, true);
    assert.strictEqual(autoDosenAllowed.autoAtasan.nip, "19750101");

    // Dosen yang sedang menunggu persetujuan ganti atasan tetap diblokir walau ada auto-resolve
    const pendingDosenBlocked = validateAtasanChangeBeforeSubmit(
      { status: "pending_change_approval", atasan_baru_nip: "19750101" },
      { isDosen: true, autoResolvedDosenAtasan: { nip: "19750101", nama_lengkap: "Kaprodi A" } }
    );
    assert.strictEqual(pendingDosenBlocked.allowed, false);
  });

  it("C6-C7 Akses Review Atasan, Evaluasi/SKP multi-tabel, rollback mode legacy, dan anti-silent-fallback saat tabel baru kosong", async () => {
    const {
      hasValidAtasanAssignment,
      findAtasanMasterProfileByNip,
      resolveAtasanTendik,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    const dbSplit = createSplitAtasanMockDb({
      tendikRows: [
        { id: 1, nip: "19800001", nama_lengkap: "Sup Valid", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_kerja: "Unit X", unit_norm: "unit x", detail_tutam: "Supervisor Akademik", aktif: true },
        { id: 2, nip: "19800002", nama_lengkap: "Sup Nonaktif", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_kerja: "Unit X", unit_norm: "unit x", aktif: false },
        { id: 3, nip: "19800003", nama_lengkap: "Unit Kosong", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_kerja: "-", unit_norm: "", aktif: true },
      ],
      dosenRows: [
        { id: 1, nip: "19750001", nama_lengkap: "Kaprodi Valid", jabatan: "Ketua Prodi", jabatan_level: "KETUA_PRODI", prodi: "S1 Fisika", prodi_norm: "s1 fisika", detail_tutam: "Ketua Prodi S1 Fisika", aktif: true },
      ],
      legacyRows: [
        { id: 9, nip: "19700009", nama_lengkap: "Atasan Historis", jabatan: "Kepala Bagian", prodi: "Unit Lama", detail_tutam: "Tutam Historis" },
      ],
    });

    // Review Atasan: Supervisor aktif ber-unit valid -> TRUE
    const a1 = await hasValidAtasanAssignment(dbSplit, "19800001", { skipCache: true });
    assert.strictEqual(a1.isAssigned, true);
    assert.strictEqual(a1.isAtasanTendik, true);

    // Review Atasan: Ketua Prodi aktif ber-prodi valid -> TRUE
    const a2 = await hasValidAtasanAssignment(dbSplit, "19750001", { skipCache: true });
    assert.strictEqual(a2.isAssigned, true);
    assert.strictEqual(a2.isAtasanDosen, true);

    // Review Atasan: baris nonaktif atau unit kosong -> FALSE
    assert.strictEqual((await hasValidAtasanAssignment(dbSplit, "19800002", { skipCache: true })).isAssigned, false);
    assert.strictEqual((await hasValidAtasanAssignment(dbSplit, "19800003", { skipCache: true })).isAssigned, false);

    // Evaluasi/SKP lookup lintas tabel baru + fallback historis ke tabel lama
    const pDosen = await findAtasanMasterProfileByNip(dbSplit, "19750001", { isDosen: true, skipCache: true });
    assert.strictEqual(pDosen.detail_tutam, "Ketua Prodi S1 Fisika");
    const pLegacy = await findAtasanMasterProfileByNip(dbSplit, "19700009", { isDosen: false, skipCache: true });
    assert.strictEqual(pLegacy.detail_tutam, "Tutam Historis");

    // Saat tidak ada di atasan_langsung_tendik -> otomatis fallback ke atasan_langsung sesuai unit_es_iv / prodi!
    const fallbackFound = await resolveAtasanTendik(dbSplit, { unit_es_iv: "Unit Lama" }, { skipCache: true });
    assert.strictEqual(fallbackFound.success, true);
    assert.strictEqual(fallbackFound.source, "atasan_langsung");
    assert.strictEqual(fallbackFound.matched_by, "unit_es_iv");
    assert.strictEqual(fallbackFound.atasan.nip, "19700009");

    // Jika tidak ada di atasan_langsung_tendik MAUPUN atasan_langsung -> tetap not_found
    const trulyMissing = await resolveAtasanTendik(dbSplit, { unit_es_iv: "Unit Tidak Ada Sama Sekali" }, { skipCache: true });
    assert.strictEqual(trulyMissing.success, false);
    assert.strictEqual(trulyMissing.not_found, true);

    // Saat feature flag rollback ATASAN_SPLIT_SOURCE_MODE = 'legacy' -> membaca tabel lama `atasan_langsung`
    const dbLegacyMode = createSplitAtasanMockDb({
      legacyRows: [{ id: 9, nip: "19700009", nama_lengkap: "Atasan Historis", prodi: "Unit Lama" }],
      settings: { ATASAN_SPLIT_SOURCE_MODE: "legacy" },
    });
    const rollbackRes = await resolveAtasanTendik(dbLegacyMode, { unit_es_iv: "Unit Lama" }, { skipCache: true });
    assert.strictEqual(rollbackRes.success, true);
    assert.strictEqual(rollbackRes.source, "atasan_langsung_legacy");
    assert.strictEqual(rollbackRes.atasan.nip, "19700009");

    // Saat tabel baru belum dimigrasikan (42P01) -> fallback sementara aman agar zero-downtime
    const dbPreMigrate = createSplitAtasanMockDb({
      legacyRows: [{ id: 9, nip: "19700009", nama_lengkap: "Atasan Historis", prodi: "Unit Lama" }],
      missingTables: ["atasan_langsung_tendik", "atasan_langsung_dosen"],
    });
    const preMigRes = await resolveAtasanTendik(dbPreMigrate, { unit_es_iv: "Unit Lama" }, { skipCache: true });
    assert.strictEqual(preMigRes.success, true);
    assert.strictEqual(preMigRes.fallback_legacy, true);
  });

  it("C8-C10 Skema SQL, sinkronisasi RPC/UI/client, keamanan GAS, dan dry-run scripts/audit-migrate-atasan.mjs", () => {
    const root = path.resolve(__dirname, "..");
    const migSql = fs.readFileSync(path.join(root, "supabase", "migrations", "20261203000001_split_atasan_langsung_tendik_dosen.sql"), "utf8");
    const schemaSql = fs.readFileSync(path.join(root, "supabase_schema.sql"), "utf8");
    const rpcJs = fs.readFileSync(path.join(root, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const kontrakHtml = fs.readFileSync(path.join(root, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const clientJs = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const gasScript = fs.readFileSync(path.join(root, "migrate_to_supabase.gs"), "utf8");

    // 1. SQL migrasi: 2 tabel baru, NIP TEXT, CHECK jabatan_level, RLS aktif, tabel lama tidak dihapus
    assert.match(migSql, /CREATE TABLE IF NOT EXISTS atasan_langsung_tendik/);
    assert.match(migSql, /CREATE TABLE IF NOT EXISTS atasan_langsung_dosen/);
    assert.match(migSql, /nip\s+TEXT NOT NULL/);
    assert.match(migSql, /CHECK \(jabatan_level IN \('SUPERVISOR', 'MANAJER'\)\)/);
    assert.match(migSql, /CHECK \(jabatan_level IN \('KETUA_PRODI'\)\)/);
    assert.match(migSql, /ALTER TABLE atasan_langsung_tendik ENABLE ROW LEVEL SECURITY/);
    assert.match(migSql, /ALTER TABLE atasan_langsung_dosen ENABLE ROW LEVEL SECURITY/);
    assert.doesNotMatch(migSql, /DROP TABLE[\s\S]*atasan_langsung\b/i);
    assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS atasan_langsung_tendik/);
    assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS atasan_langsung_dosen/);
    assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS atasan_langsung\b/);

    // 2. Tidak ada definisi duplikat searchAtasanLangsung di rpc.js; bypass payload.atasan_nip telah ditutup
    const searchDefs = rpcJs.match(/async searchAtasanLangsung\(args\)/g) || [];
    assert.strictEqual(searchDefs.length, 1, "searchAtasanLangsung tidak boleh terduplikasi di rpc.js");
    assert.match(rpcJs, /async getAtasanLangsungDosen\(args\)/);
    assert.match(rpcJs, /atasan_dosen:\s*atasanDosen/);
    assert.match(rpcJs, /payloadAtasanNip && payloadAtasanNip !== serverAtasan\.nip/);
    assert.match(rpcJs, /ALUR_DOSEN_SEPERTI_TENDIK/);

    // 3. Sinkronisasi UI/client: scope kategori Tendik & Dosen, auto-resolve Ketua Prodi, dan keseimbangan <div>
    assert.match(kontrakHtml, /id="kontrakUser_atasanErrorTitle"/);
    assert.match(clientJs, /searchAtasanLangsung',\s*\[SESSION\.token,\s*q,\s*\{\s*kategori:\s*'Tendik'/);
    assert.match(clientJs, /searchAtasanLangsung',\s*\[SESSION\.token,\s*q,\s*\{\s*kategori:\s*'Dosen'/);
    assert.match(clientJs, /getAtasanLangsungDosen/);
    assert.match(clientJs, /bootstrapData\.atasan_dosen/);
    const openDivs = (kontrakHtml.match(/<div[\s>]/g) || []).length;
    const closeDivs = (kontrakHtml.match(/<\/div>/g) || []).length;
    assert.strictEqual(openDivs, closeDivs, `Tag <div> tidak seimbang (${openDivs} vs ${closeDivs})`);

    // 4. Keamanan GAS: tidak ada service_role JWT plaintext hardcoded
    assert.doesNotMatch(gasScript, /SUPABASE_SERVICE_KEY\s*=\s*'eyJ/);
    assert.match(gasScript, /function migrasiAtasanLangsungTendik\(/);
    assert.match(gasScript, /function migrasiAtasanLangsungDosen\(/);
    assert.match(gasScript, /function auditMigrasiAtasanSplit\(/);

    // 5. Dry-run CLI scripts/audit-migrate-atasan.mjs pada fixture CSV sementara
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "atasan-audit-"));
    try {
      const tendikCsv = path.join(tmpDir, "Atasan_Langsung_Tendik.csv");
      const dosenCsv = path.join(tmpDir, "Atasan_Langsung_Dosen.csv");
      fs.writeFileSync(
        tendikCsv,
        [
          "NIP,Nama Lengkap,Jabatan,Unit Es II,Unit Kerja,Detail Tutam",
          "H.7.198001012005011001,Budi Sup,Supervisor Akademik,Fakultas Teknik,Subbagian Akademik,Supervisor Akademik FT",
          "197801012002121002,Siti Man,Manajer TU,Fakultas Teknik,Subbagian Akademik,Manajer TU FT",
          "199001012015011003,Andi Staf,Staf Administrasi,Fakultas Teknik,Subbagian Akademik,",
        ].join("\n"),
        "utf8"
      );
      fs.writeFileSync(
        dosenCsv,
        [
          "NIP,Nama Lengkap,Jabatan,Unit Es II,Prodi,Detail Tutam",
          "197501012000031001,Dr. Kaprodi Sipil,Ketua Prodi S1 Teknik Sipil,Fakultas Teknik,S1 Teknik Sipil,Ketua Prodi S1 Teknik Sipil",
          "198001012005011009,Salah Jabatan,Supervisor Prodi,Fakultas Teknik,S1 Teknik Sipil,Supervisor",
        ].join("\n"),
        "utf8"
      );

      const out = execFileSync(
        process.execPath,
        [path.join(root, "scripts", "audit-migrate-atasan.mjs"), `--tendik=${tendikCsv}`, `--dosen=${dosenCsv}`],
        { encoding: "utf8" }
      );
      const parsed = JSON.parse(out);
      assert.strictEqual(parsed.mode, "DRY_RUN");
      assert.strictEqual(parsed.summary.tendik.totalSheet, 3);
      assert.strictEqual(parsed.summary.tendik.validCount, 2);
      assert.strictEqual(parsed.summary.tendik.jabatanTidakDikenali, 1);
      assert.strictEqual(parsed.summary.dosen.totalSheet, 2);
      assert.strictEqual(parsed.summary.dosen.validCount, 1);
      assert.strictEqual(parsed.summary.dosen.jabatanTidakDikenali, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Fallback sheet Atasan Langsung (semua pejabat tugas tambahan): migrasi penuh tanpa buang prodi kosong/ganda + fallback search & validasi ketat", async () => {
    const {
      validateMasterAtasanCandidate,
      searchPejabatTutamFallback,
      extractEmployeeOrgContext,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    const mockDb = createSplitAtasanMockDb({
      tendikRows: [
        { id: 1, nip: "19800202", nama_lengkap: "Supervisor Unit B", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_es_ii: "Fakultas Teknik", unit_kerja: "Unit B", unit_norm: "unit b", aktif: true },
      ],
      dosenRows: [
        { id: 1, nip: "19750202", nama_lengkap: "Kaprodi B", jabatan: "Ketua Prodi B", jabatan_level: "KETUA_PRODI", unit_es_ii: "Fakultas Teknik", prodi: "Prodi B", prodi_norm: "prodi b", aktif: true },
      ],
      legacyRows: [
        // Dekan (prodi kosong)
        { id: 101, nip: "19680101", nama_lengkap: "Prof. Dekan FT", jabatan: "Guru Besar", unit_es_ii: "Fakultas Teknik", unit_es_ii_norm: "fakultas teknik", prodi: null, prodi_norm: "", detail_tutam: "Dekan Fakultas Teknik", tutam_key: "dekan fakultas teknik", aktif: true },
        // Wakil Dekan (prodi kosong, fakultas sama -> tidak bentrok!)
        { id: 102, nip: "19700101", nama_lengkap: "Dr. Wadek I FT", jabatan: "Lektor Kepala", unit_es_ii: "Fakultas Teknik", unit_es_ii_norm: "fakultas teknik", prodi: null, prodi_norm: "", detail_tutam: "Wakil Dekan Akademik Fakultas Teknik", tutam_key: "wakil dekan akademik fakultas teknik", aktif: true },
        // Ketua Departemen pada prodi sama
        { id: 103, nip: "19710101", nama_lengkap: "Dr. Kadep Sipil", jabatan: "Lektor Kepala", unit_es_ii: "Fakultas Teknik", unit_es_ii_norm: "fakultas teknik", prodi: "Prodi A", prodi_norm: "prodi a", detail_tutam: "Ketua Departemen Teknik Sipil", tutam_key: "ketua departemen teknik sipil", aktif: true },
        // Supervisor Unit B juga ada di atasan_langsung -> tetap WAJIB diblokir untuk Unit A & Dosen!
        { id: 104, nip: "19800202", nama_lengkap: "Supervisor Unit B", jabatan: "Supervisor", unit_es_ii: "Fakultas Teknik", unit_es_ii_norm: "fakultas teknik", prodi: "Unit B", prodi_norm: "unit b", detail_tutam: "Supervisor Unit B", tutam_key: "supervisor unit b", aktif: true },
        // Supervisor Prodi A di atasan_langsung -> tetap WAJIB ditolak untuk Dosen!
        { id: 105, nip: "19800999", nama_lengkap: "Supervisor Prodi A", jabatan: "Supervisor Akademik", unit_es_ii: "Fakultas Teknik", unit_es_ii_norm: "fakultas teknik", prodi: "Prodi A", prodi_norm: "prodi a", detail_tutam: "Supervisor Akademik", tutam_key: "supervisor akademik", aktif: true },
        // Pejabat nonaktif -> diabaikan
        { id: 106, nip: "19650000", nama_lengkap: "Mantan Dekan", jabatan: "Lektor", unit_es_ii: "Fakultas Teknik", prodi: null, detail_tutam: "Dekan Fakultas Teknik", aktif: false },
      ],
    });

    const tendikA = { nip: "H.7.100", unit_es_ii: "Fakultas Teknik", unit_es_iv: "Unit A" };
    const dosenA = { nip: "H.7.200", unit_es_ii: "Fakultas Teknik", unit_es_iv: "Prodi A" };

    // 1. Tendik Unit A (tidak ada di atasan_langsung_tendik) memilih Dekan FT dari atasan_langsung -> VALID
    const vTendikDekan = await validateMasterAtasanCandidate(mockDb, "19680101", tendikA, { isDosen: false, skipCache: true });
    assert.strictEqual(vTendikDekan.valid, true);
    assert.strictEqual(vTendikDekan.source, "atasan_langsung");
    assert.strictEqual(vTendikDekan.candidate.detail_tutam, "Dekan Fakultas Teknik");

    // 2. Tendik Unit A memilih Supervisor Unit B -> TETAP DITOLAK walau ada di atasan_langsung!
    const vTendikSupB = await validateMasterAtasanCandidate(mockDb, "19800202", tendikA, { isDosen: false, skipCache: true });
    assert.strictEqual(vTendikSupB.valid, false);
    assert.strictEqual(vTendikSupB.reason, "UNIT_MISMATCH");

    // 3. Dosen Prodi A (tidak ada di atasan_langsung_dosen) memilih Ketua Departemen / Dekan dari atasan_langsung -> VALID
    const vDosenKadep = await validateMasterAtasanCandidate(mockDb, "19710101", dosenA, { isDosen: true, skipCache: true });
    assert.strictEqual(vDosenKadep.valid, true);
    assert.strictEqual(vDosenKadep.source, "atasan_langsung");

    // 4. Dosen Prodi A memilih Supervisor di atasan_langsung -> TETAP DITOLAK (INVALID_ROLE)
    const vDosenSup = await validateMasterAtasanCandidate(mockDb, "19800999", dosenA, { isDosen: true, skipCache: true });
    assert.strictEqual(vDosenSup.valid, false);
    assert.strictEqual(vDosenSup.reason, "INVALID_ROLE");

    // 5. Pejabat nonaktif atau tidak ada di semua tabel -> DITOLAK (NOT_IN_MASTER)
    const vNonaktif = await validateMasterAtasanCandidate(mockDb, "19650000", tendikA, { isDosen: false, skipCache: true });
    assert.strictEqual(vNonaktif.valid, false);

    // 6. searchPejabatTutamFallback menemukan Dekan/Wadek/Kadep, mengurutkan prodi sama dulu, menyaring Supervisor untuk Dosen & nonaktif
    const dosenCtx = extractEmployeeOrgContext(dosenA, { isDosen: true });
    const searchDosen = await searchPejabatTutamFallback(mockDb, "Fakultas Teknik", dosenCtx, { isDosen: true, targetNip: dosenA.nip });
    const nipsFound = searchDosen.map((x) => x.nip);
    assert.ok(nipsFound.includes("19710101"), "Kadep Prodi A wajib ditemukan");
    assert.ok(nipsFound.includes("19680101"), "Dekan FT wajib ditemukan");
    assert.ok(nipsFound.includes("19700101"), "Wadek FT wajib ditemukan");
    assert.ok(!nipsFound.includes("19800999"), "Supervisor wajib disaring untuk Dosen");
    assert.ok(!nipsFound.includes("19650000"), "Pejabat nonaktif wajib disaring");
    assert.strictEqual(searchDosen[0].nip, "19710101", "Pejabat pada prodi sama harus muncul paling atas");

    // 7. Migrasi SQL 20261203000002 & CLI --all memigrasikan SEMUA pejabat (prodi kosong & prodi sama) tanpa drop
    const root = path.resolve(__dirname, "..");
    const mig2Sql = fs.readFileSync(path.join(root, "supabase", "migrations", "20261203000002_atasan_langsung_all_pejabat_tutam.sql"), "utf8");
    assert.match(mig2Sql, /DROP CONSTRAINT IF EXISTS atasan_langsung_prodi_key/);
    assert.match(mig2Sql, /ALTER COLUMN prodi DROP NOT NULL/);
    assert.match(mig2Sql, /UNIQUE \(nip, prodi_norm, tutam_key\)/);
    const mig2NoComments = mig2Sql.replace(/--.*$/gm, "");
    assert.doesNotMatch(mig2NoComments, /DROP\s+TABLE/i);

    const mig3Sql = fs.readFileSync(path.join(root, "supabase", "migrations", "20261203000003_atasan_langsung_unit_es_iii.sql"), "utf8");
    assert.match(mig3Sql, /ADD COLUMN IF NOT EXISTS unit_es_iii\b/);
    assert.match(mig3Sql, /ADD COLUMN IF NOT EXISTS unit_es_iii_norm\b/);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "atasan-all-"));
    try {
      const allCsv = path.join(tmpDir, "Atasan_Langsung.csv");
      fs.writeFileSync(
        allCsv,
        [
          "NIP,Nama Lengkap,Pangkat,Golongan,Jabatan,Unit Es II,Bagian,Prodi,Detail Tutam",
          "196801012000031001,Prof. Dekan FT,Pembina Utama,IV/e,Guru Besar,Fakultas Teknik,,,Dekan Fakultas Teknik",
          "197001012001031002,Dr. Kabag Kemahasiswaan,Pembina,IV/a,Kepala Bagian,Direktorat Kemahasiswaan dan Alumni,Bagian Kemahasiswaan,,Kepala Bagian Kemahasiswaan",
          "197101012002031003,Dr. Kaprodi Sipil,Pembina,IV/a,Lektor Kepala,Fakultas Teknik,Departemen Teknik Sipil,S1 Teknik Sipil,Ketua Prodi S1 Teknik Sipil",
          "197201012003031004,Dr. Sekprodi Sipil,Penata,III/d,Lektor,Fakultas Teknik,Departemen Teknik Sipil,S1 Teknik Sipil,Sekretaris Prodi S1 Teknik Sipil",
        ].join("\n"),
        "utf8"
      );
      const out = execFileSync(
        process.execPath,
        [path.join(root, "scripts", "audit-migrate-atasan.mjs"), `--all=${allCsv}`],
        { encoding: "utf8" }
      );
      const parsed = JSON.parse(out);
      assert.strictEqual(parsed.summary.allPejabatTutam.totalSheet, 4);
      assert.strictEqual(parsed.summary.allPejabatTutam.validCount, 4, "Semua 4 pejabat (2 prodi kosong + 2 prodi sama) wajib termigrasi!");
      assert.strictEqual(parsed.summary.allPejabatTutam.tanpaProdi, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Auto-fallback atasan_langsung berjenjang (unit_es_iv/prodi/subbagian -> unit_es_iii/bagian/departemen) menangani kasus Layanan Pertunjukan Seni dan Budaya tanpa bocor antar subbagian", async () => {
    const {
      resolveAtasanTendik,
      resolveAtasanDosen,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    // Skenario 1: Tendik unit_es_iv="Layanan Pertunjukan Seni dan Budaya" ada di tabel `atasan_langsung` (kolom prodi)
    const dbEs4Match = createSplitAtasanMockDb({
      tendikRows: [],
      legacyRows: [
        {
          id: 1,
          nip: "198205012008011001",
          nama_lengkap: "Kepala Layanan Seni",
          jabatan: "Koordinator Layanan",
          unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
          unit_es_ii_norm: "direktorat kemahasiswaan dan alumni",
          prodi: "Layanan Pertunjukan Seni dan Budaya",
          prodi_norm: "layanan pertunjukan seni dan budaya",
          detail_tutam: "Kepala Layanan Pertunjukan Seni dan Budaya",
          aktif: true,
        },
      ],
    });
    const rEs4 = await resolveAtasanTendik(
      dbEs4Match,
      {
        nip: "200201080225091039",
        unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
        unit_es_iii: "Bagian Kemahasiswaan",
        unit_es_iv: "Layanan Pertunjukan Seni dan Budaya",
      },
      { skipCache: true }
    );
    assert.strictEqual(rEs4.success, true);
    assert.strictEqual(rEs4.source, "atasan_langsung");
    assert.strictEqual(rEs4.matched_by, "unit_es_iv");
    assert.strictEqual(rEs4.atasan.nip, "198205012008011001");

    // Skenario 2: unit_es_iv tidak ada di tendik maupun atasan_langsung.prodi -> jatuh ke unit_es_iii (Bagian/Departemen)
    // Pastikan subbagian lain di Bagian sama TIDAK bocor!
    const dbEs3Match = createSplitAtasanMockDb({
      tendikRows: [],
      dosenRows: [],
      legacyRows: [
        {
          id: 10,
          nip: "198301012009011010",
          nama_lengkap: "Kepala Subbagian Beasiswa",
          jabatan: "Kepala Subbagian",
          unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
          unit_es_iii: "Bagian Kemahasiswaan",
          unit_es_iii_norm: "bagian kemahasiswaan",
          prodi: "Subbagian Beasiswa",
          prodi_norm: "subbagian beasiswa",
          detail_tutam: "Kepala Subbagian Beasiswa",
          aktif: true,
        },
        {
          id: 11,
          nip: "197401012000031011",
          nama_lengkap: "Kepala Bagian Kemahasiswaan",
          jabatan: "Kepala Bagian",
          unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
          unit_es_iii: "Bagian Kemahasiswaan",
          unit_es_iii_norm: "bagian kemahasiswaan",
          prodi: null,
          prodi_norm: "",
          detail_tutam: "Kepala Bagian Kemahasiswaan",
          aktif: true,
        },
        // Contoh sheet lama menyimpan nama Departemen di kolom `prodi`
        {
          id: 12,
          nip: "197201011998031012",
          nama_lengkap: "Dr. Ketua Departemen Sipil",
          jabatan: "Lektor Kepala",
          unit_es_ii: "Fakultas Teknik",
          prodi: "Departemen Teknik Sipil",
          prodi_norm: "departemen teknik sipil",
          detail_tutam: "Ketua Departemen Teknik Sipil",
          aktif: true,
        },
        // Supervisor pada Departemen Teknik Sipil -> WAJIB ditolak untuk Dosen!
        {
          id: 13,
          nip: "198501012010011013",
          nama_lengkap: "Supervisor Sipil",
          jabatan: "Supervisor",
          unit_es_ii: "Fakultas Teknik",
          prodi: "Departemen Teknik Sipil",
          prodi_norm: "departemen teknik sipil",
          detail_tutam: "Supervisor Akademik",
          aktif: true,
        },
      ],
    });

    const rEs3Tendik = await resolveAtasanTendik(
      dbEs3Match,
      {
        nip: "200201080225091039",
        unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
        unit_es_iii: "Bagian Kemahasiswaan",
        unit_es_iv: "Layanan Pertunjukan Seni dan Budaya",
      },
      { skipCache: true }
    );
    assert.strictEqual(rEs3Tendik.success, true);
    assert.strictEqual(rEs3Tendik.source, "atasan_langsung");
    assert.strictEqual(rEs3Tendik.matched_by, "unit_es_iii");
    assert.strictEqual(rEs3Tendik.atasan.nip, "197401012000031011", "Harus memilih Kepala Bagian, bukan Kepala Subbagian lain");

    // Skenario 3: Dosen tidak punya Kaprodi di atasan_langsung_dosen -> fallback ke Ketua Departemen di atasan_langsung (Supervisor tetap ditolak)
    const rEs3Dosen = await resolveAtasanDosen(
      dbEs3Match,
      {
        nip: "H.7.199401012023011001",
        jenis_peg: "Dosen",
        unit_es_ii: "Fakultas Teknik",
        unit_es_iii: "Departemen Teknik Sipil",
        unit_es_iv: "S2 Teknik Sipil",
      },
      { skipCache: true }
    );
    assert.strictEqual(rEs3Dosen.success, true);
    assert.strictEqual(rEs3Dosen.source, "atasan_langsung");
    assert.strictEqual(rEs3Dosen.matched_by, "unit_es_iii");
    assert.strictEqual(rEs3Dosen.atasan.nip, "197201011998031012");

    // Skenario 4: Primary ambigu di atasan_langsung_tendik TIDAK BOLEH ditutup oleh fallback atasan_langsung
    const dbPrimaryAmbig = createSplitAtasanMockDb({
      tendikRows: [
        { id: 1, nip: "198001", nama_lengkap: "Sup 1", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_kerja: "Unit Z", unit_norm: "unit z", aktif: true },
        { id: 2, nip: "198002", nama_lengkap: "Sup 2", jabatan: "Supervisor", jabatan_level: "SUPERVISOR", unit_kerja: "Unit Z", unit_norm: "unit z", aktif: true },
      ],
      legacyRows: [
        { id: 9, nip: "197001", nama_lengkap: "Kabag Z", jabatan: "Kepala Bagian", prodi: "Unit Z", prodi_norm: "unit z", aktif: true },
      ],
    });
    const rAmbigStay = await resolveAtasanTendik(dbPrimaryAmbig, { unit_es_iv: "Unit Z" }, { skipCache: true });
    assert.strictEqual(rAmbigStay.success, false);
    assert.strictEqual(rAmbigStay.ambiguous, true);
    assert.strictEqual(rAmbigStay.reason, "AMBIGUOUS_SUPERVISOR");
  });

  it("Dosen sebagai Supervisor di atasan_langsung (prodi kosong / home fakultas beda, unit ada di detail_tutam) + paginasi >1000 baris + kunci migrasi penuh 20261203000004", async () => {
    const {
      resolveAtasanTendik,
      resolveAtasanDosen,
      doesTutamMatchTargetUnit,
      canFallbackAcrossHomeEs2,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    // 1. Uji exact matching detail_tutam + anti-partial-match
    assert.strictEqual(doesTutamMatchTargetUnit("Supervisor Layanan Pertunjukan Seni dan Budaya", "layanan pertunjukan seni dan budaya", "direktorat kemahasiswaan dan alumni"), true);
    assert.strictEqual(doesTutamMatchTargetUnit("Supervisor Subbagian Layanan Pertunjukan Seni dan Budaya Direktorat Kemahasiswaan dan Alumni", "layanan pertunjukan seni dan budaya", "direktorat kemahasiswaan dan alumni"), true);
    assert.strictEqual(doesTutamMatchTargetUnit("Supervisor Sumber Daya", "subbagian sumber daya", "fakultas teknik"), true);
    assert.strictEqual(doesTutamMatchTargetUnit("Supervisor Unit A Barat", "unit a", "direktorat sdm"), false);
    assert.strictEqual(doesTutamMatchTargetUnit("Kepala Subbagian Sumber Daya", "subbagian sumber daya manusia", "fakultas teknik"), false);

    // 2. Uji proteksi lintas unit sejenis vs Dosen home-fakultas menjabat di Direktorat
    assert.strictEqual(canFallbackAcrossHomeEs2("fakultas teknik", "fakultas hukum"), false);
    assert.strictEqual(canFallbackAcrossHomeEs2("direktorat kemahasiswaan dan alumni", "direktorat keuangan"), false);
    assert.strictEqual(canFallbackAcrossHomeEs2("direktorat kemahasiswaan dan alumni", "fakultas ilmu budaya"), true);

    // 3. Kasus persis screenshot Dimas Bagus Riantoko: Dosen dari Fakultas Ilmu Budaya menjabat Supervisor Layanan Pertunjukan Seni dan Budaya (prodi kosong di atasan_langsung)
    const dbDosenAsSupervisor = createSplitAtasanMockDb({
      tendikRows: [],
      legacyRows: [
        {
          id: 501,
          nip: "197905052005011005",
          nama_lengkap: "Dr. Dosen FIB Supervisor Seni",
          jenis_peg: "Dosen",
          jabatan: "Lektor",
          unit_es_ii: "Fakultas Ilmu Budaya",
          unit_es_ii_norm: "fakultas ilmu budaya",
          prodi: null,
          prodi_norm: "",
          detail_tutam: "Supervisor Layanan Pertunjukan Seni dan Budaya",
          aktif: true,
        },
        {
          id: 502,
          nip: "198101012006011009",
          nama_lengkap: "Supervisor Subbagian TU FH",
          jenis_peg: "Tendik",
          jabatan: "Supervisor",
          unit_es_ii: "Fakultas Hukum",
          unit_es_ii_norm: "fakultas hukum",
          prodi: null,
          prodi_norm: "",
          detail_tutam: "Supervisor Subbagian Tata Usaha",
          aktif: true,
        },
      ],
    });

    const rDimas = await resolveAtasanTendik(
      dbDosenAsSupervisor,
      {
        nip: "200201080225091039",
        unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
        unit_es_iv: "Layanan Pertunjukan Seni dan Budaya",
      },
      { skipCache: true }
    );
    assert.strictEqual(rDimas.success, true);
    assert.strictEqual(rDimas.source, "atasan_langsung");
    assert.strictEqual(rDimas.matched_by, "detail_tutam_es4");
    assert.strictEqual(rDimas.jabatan_level, "SUPERVISOR");
    assert.strictEqual(rDimas.atasan.nip, "197905052005011005");

    // 4. Lintas fakultas (Tendik FT vs Supervisor TU FH) TETAP DITOLAK meski detail_tutam cocok!
    const rCrossFac = await resolveAtasanTendik(
      dbDosenAsSupervisor,
      {
        nip: "H.7.9999",
        unit_es_ii: "Fakultas Teknik",
        unit_es_iv: "Subbagian Tata Usaha",
      },
      { skipCache: true }
    );
    assert.strictEqual(rCrossFac.success, false);
    assert.strictEqual(rCrossFac.not_found, true);

    // 5. Dosen TIDAK boleh mendapat Supervisor dari detail_tutam
    const rDosenRejectSup = await resolveAtasanDosen(
      dbDosenAsSupervisor,
      {
        nip: "H.7.8888",
        jenis_peg: "Dosen",
        unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
        unit_es_iv: "Layanan Pertunjukan Seni dan Budaya",
      },
      { skipCache: true }
    );
    assert.strictEqual(rDosenRejectSup.success, false);

    // 6. Paginasi >1000 baris pada fetchAllAtasanLangsungRows tidak memotong baris ke-1005
    const bigRows = Array.from({ length: 1005 }, (_, idx) => ({
      id: idx + 1,
      nip: `199000${String(idx + 1).padStart(4, "0")}`,
      nama_lengkap: `Pejabat ${idx + 1}`,
      jabatan: "Supervisor",
      unit_es_ii: "Direktorat SDM",
      prodi: null,
      detail_tutam: idx === 1004 ? "Supervisor Layanan Khusus Arsip" : `Supervisor Unit Dummy ${idx + 1}`,
      aktif: true,
    }));
    const pagedDb = {
      from(tbl) {
        if (tbl === "system_settings") {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
        }
        if (tbl === "atasan_langsung_tendik") {
          return { select: () => ({ eq: () => ({ eq: async () => ({ data: [], error: null }) }) }) };
        }
        if (tbl === "atasan_langsung") {
          return {
            select() {
              return {
                async range(from, to) {
                  return { data: bigRows.slice(from, to + 1), error: null };
                },
              };
            },
          };
        }
        throw new Error("Unexpected table " + tbl);
      },
    };
    const rPaged = await resolveAtasanTendik(
      pagedDb,
      { unit_es_ii: "Direktorat SDM", unit_es_iv: "Layanan Khusus Arsip" },
      { skipCache: true }
    );
    assert.strictEqual(rPaged.success, true);
    assert.strictEqual(rPaged.atasan.nip, "1990001005");

    // 7. Migrasi SQL 20261203000004 & CLI --all menyimpan NIP sama di unit_es_ii/es_iii berbeda tanpa dibuang
    const root = path.resolve(__dirname, "..");
    const mig4Sql = fs.readFileSync(path.join(root, "supabase", "migrations", "20261203000004_atasan_langsung_full_rows_tracking.sql"), "utf8");
    assert.match(mig4Sql, /ADD COLUMN IF NOT EXISTS jenis_peg TEXT/);
    assert.match(mig4Sql, /UNIQUE \(nip, unit_es_ii_norm, unit_es_iii_norm, prodi_norm, tutam_key\)/);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "atasan-full-"));
    try {
      const allCsv = path.join(tmpDir, "Atasan_Langsung.csv");
      fs.writeFileSync(
        allCsv,
        [
          "NIP,Nama Lengkap,Jenis Pegawai,Jabatan,Unit Es II,Unit Es III,Prodi,Detail Tutam",
          "197905052005011005,Dr. Pejabat Dual,Dosen,Lektor,Direktorat Kemahasiswaan dan Alumni,Bagian A,,Supervisor Layanan",
          "197905052005011005,Dr. Pejabat Dual,Dosen,Lektor,Direktorat Kemahasiswaan dan Alumni,Bagian B,,Supervisor Layanan",
        ].join("\n"),
        "utf8"
      );
      const out = execFileSync(
        process.execPath,
        [path.join(root, "scripts", "audit-migrate-atasan.mjs"), `--all=${allCsv}`],
        { encoding: "utf8" }
      );
      const parsed = JSON.parse(out);
      assert.strictEqual(parsed.summary.allPejabatTutam.totalSheet, 2);
      assert.strictEqual(parsed.summary.allPejabatTutam.validCount, 2, "NIP & tutam sama di unit_es_iii berbeda tidak boleh dianggap duplikat");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Sheet 8 kolom (TUTAM + DETAIL TUTAM terpisah): Drs.Mulyo Hadi Purnomo (Supervisor + bare detail_tutam) termigrasi, cocok otomatis, dan ditemukan saat cari 'Drs. Mulyo'", async () => {
    const {
      resolveAtasanTendik,
      searchPejabatTutamFallback,
      extractEmployeeOrgContext,
      clearAtasanSplitCaches,
    } = rpcHandler._internals;
    clearAtasanSplitCaches();

    const root = path.resolve(__dirname, "..");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "atasan-8col-"));
    try {
      const sheetCsv = path.join(tmpDir, "Atasan_Langsung.csv");
      fs.writeFileSync(
        sheetCsv,
        [
          "NO,NAMA LENGKAP,NIP,TUTAM,DETAIL TUTAM,FAKULTAS,DEPARTEMEN,PRODI",
          "1,Drs.Mulyo Hadi Purnomo M.Hum.,196401011990031001,Supervisor,Layanan Pertunjukan Seni dan Budaya,Fakultas Ilmu Budaya,,",
          "2,Prof. Heru Susanto,197505291998021001,Anggota Senat Akademik,Anggota Senat Akademik Komisi I,Fakultas Teknik,,",
          "3,Prof. Heru Susanto,197505291998021001,Anggota Senat Akademik,Anggota Senat Akademik Komisi II,Fakultas Teknik,,",
        ].join("\n"),
        "utf8"
      );

      // 1. Mode --all: semua 3 baris termigrasi tanpa konflik Anggota Senat Akademik yang beda DETAIL TUTAM
      const outAll = execFileSync(
        process.execPath,
        [path.join(root, "scripts", "audit-migrate-atasan.mjs"), `--all=${sheetCsv}`],
        { encoding: "utf8" }
      );
      const parsedAll = JSON.parse(outAll);
      assert.strictEqual(parsedAll.summary.allPejabatTutam.totalSheet, 3);
      assert.strictEqual(parsedAll.summary.allPejabatTutam.validCount, 3, "TUTAM tidak boleh menimpa DETAIL TUTAM; 3 baris unik wajib termigrasi semua");

      // 2. Mode --tendik: Drs.Mulyo (TUTAM=Supervisor, PRODI kosong, DETAIL TUTAM=Layanan Pertunjukan Seni dan Budaya) wajib lolos migrasi Tendik!
      const outTendik = execFileSync(
        process.execPath,
        [path.join(root, "scripts", "audit-migrate-atasan.mjs"), `--tendik=${sheetCsv}`],
        { encoding: "utf8" }
      );
      const parsedTendik = JSON.parse(outTendik);
      assert.strictEqual(parsedTendik.summary.tendik.validCount, 1);
      assert.strictEqual(parsedTendik.summary.tendik.unitAtauProdiKosong, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. Auto-resolve Format 2 (jabatan="Supervisor", detail_tutam="Layanan Pertunjukan Seni dan Budaya", prodi=null)
    const dbFormat2 = createSplitAtasanMockDb({
      tendikRows: [],
      legacyRows: [
        {
          id: 701,
          nip: "196401011990031001",
          nama_lengkap: "Drs.Mulyo Hadi Purnomo, M.Hum.",
          jenis_peg: "Dosen",
          jabatan: "Supervisor",
          unit_es_ii: "Fakultas Ilmu Budaya",
          unit_es_ii_norm: "fakultas ilmu budaya",
          prodi: null,
          prodi_norm: "",
          detail_tutam: "Layanan Pertunjukan Seni dan Budaya",
          aktif: true,
        },
        {
          id: 702,
          nip: "197505291998021001",
          nama_lengkap: "Prof. Heru Susanto",
          jabatan: "Sekretaris",
          unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
          prodi: null,
          detail_tutam: "Layanan Pertunjukan Seni dan Budaya",
          aktif: true,
        },
      ],
    });

    const empDimas = {
      nip: "200201080225091039",
      unit_es_ii: "Direktorat Kemahasiswaan dan Alumni",
      unit_es_iv: "Layanan Pertunjukan Seni dan Budaya",
    };
    const rAuto = await resolveAtasanTendik(dbFormat2, empDimas, { skipCache: true });
    assert.strictEqual(rAuto.success, true);
    assert.strictEqual(rAuto.jabatan_level, "SUPERVISOR");
    assert.strictEqual(rAuto.atasan.nip, "196401011990031001", "Sekretaris tidak boleh mengalahkan/membuat ambigu Supervisor");

    // 4. Pencarian 'Drs. Mulyo' (dengan spasi) menemukan 'Drs.Mulyo Hadi Purnomo, M.Hum.' (tanpa spasi setelah Drs.)
    const ctx = extractEmployeeOrgContext(empDimas, { isDosen: false });
    const searchHit = await searchPejabatTutamFallback(dbFormat2, "Drs. Mulyo", ctx, { isDosen: false, targetNip: empDimas.nip, skipCache: true });
    assert.strictEqual(searchHit.length, 1);
    assert.strictEqual(searchHit[0].nip, "196401011990031001");
  });
});

describe("Kontrak Dosen Alur Tendik (Validasi Admin) & Stabilitas Tata Letak Halaman Semua Jenis Kontrak", () => {
  const fs = require("fs");
  const path = require("path");
  const PizZip = require("pizzip");

  function buildSyntheticContractDocx(bodyInnerXml) {
    const zip = new PizZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyInnerXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417"/></w:sectPr></w:body></w:document>`
    );
    return zip.generate({ type: "nodebuffer" });
  }

  it("isUsulanKontrakAlurBertahap & hasUsulanAtasanEvaluasiOrSkp mendeteksi Kontrak Dosen alur bertahap (termasuk saat status Diajukan dengan evaluasi/SKP)", () => {
    const { isUsulanKontrakAlurBertahap, hasUsulanAtasanEvaluasiOrSkp } = rpcHandler._internals;

    // 1. Kontrak Tendik selalu alur bertahap
    assert.strictEqual(isUsulanKontrakAlurBertahap({ layanan: "Kontrak Tendik", status: "Diajukan" }, false), true);

    // 2. Kontrak Dosen non-bertahap (toggle OFF dan tanpa jejak evaluasi/atasan) -> false
    assert.strictEqual(
      isUsulanKontrakAlurBertahap({ layanan: "Kontrak Dosen", status: "Diajukan", ktp_url: "https://drive.google.com/file/d/abc/view" }, false),
      false
    );

    // 3. Kontrak Dosen dengan toggle alur bertahap ON -> true
    assert.strictEqual(
      isUsulanKontrakAlurBertahap({ layanan: "Kontrak Dosen", status: "Diajukan" }, true),
      true
    );

    // 4. Kontrak Dosen (kasus Fonny Josh) sudah dinilai evaluasi & SKP oleh atasan langsung walau status 'Diajukan' dan toggle dibaca false -> tetap true
    const fonnyRow = {
      id: "u-fonny",
      layanan: "Kontrak Dosen",
      status: "Diajukan",
      atasan_nip: "197001011995011001",
      evaluasi_skor: 18,
      evaluasi_rekomendasi: "Direkomendasikan Pembaruan Kontrak",
      skp_dibuat: true,
      skp_data: { nama_lengkap: "Fonny Josh", tahun_penilaian: "2026" },
    };
    assert.strictEqual(isUsulanKontrakAlurBertahap(fonnyRow, false), true);
    assert.strictEqual(hasUsulanAtasanEvaluasiOrSkp(fonnyRow), true);

    // 5. Usulan tanpa evaluasi & tanpa SKP -> hasUsulanAtasanEvaluasiOrSkp = false
    assert.strictEqual(hasUsulanAtasanEvaluasiOrSkp({ layanan: "Kontrak Dosen", status: "submitted_to_atasan" }), false);
  });

  it("client Detail Usulan Kontrak & Status Usulan Saya merender tombol Validasi Admin untuk Kontrak Dosen alur bertahap serta RPC mendukung SKP & validasi", () => {
    const root = path.resolve(__dirname, "..");
    const clientSrc = fs.readFileSync(path.join(root, "public", "si-layaka-client.js"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(root, "src", "server", "legacy-api", "rpc.js"), "utf8");

    assert.match(clientSrc, /function isUsulanKontrakAlurBertahap_\(u\)/);
    assert.match(clientSrc, /const isTendik = isUsulanKontrakAlurBertahap_\(u\);/);
    assert.match(clientSrc, /const canAdminValidateNow = !isAlreadyPostAdmin && !isEvalNotRenewed && \(isEvalReadyStatus \|\| \(isTendik && hasEvalOrSkp\)\);/);
    assert.match(clientSrc, /Alur Bertahap Dosen \(Seperti Tendik\)/);
    assert.match(rpcSrc, /is_alur_bertahap:\s*isUsulanKontrakAlurBertahap\(/);
    assert.match(rpcSrc, /if \(!isUsulanKontrakAlurBertahap\(usulan,\s*valAlurDosenSkp/);
  });

  it("buildKontrakDataContext menormalkan newline liar dan menandai _preservePageLayout untuk semua jenis kontrak", () => {
    const { buildKontrakDataContext, sanitizeKontrakSingleLine } = rpcHandler._internals;

    assert.strictEqual(sanitizeKontrakSingleLine("Jl. Prof. Soedarto\r\nTembalang,\n  Semarang\t50275"), "Jl. Prof. Soedarto Tembalang, Semarang 50275");

    const ctx = buildKontrakDataContext(
      { nip: "197005120126082012", layanan: "Kontrak Dosen", sub_menu: "Kontrak Penuh Waktu", tahun: "2026" },
      {
        nama_lengkap: "Fonny Josh\n",
        alamat: "Jl. Tembalang Baru No. 10\nRT 01 RW 02\r\nSemarang",
        unit_es_ii: "Fakultas Kedokteran\nUniversitas Diponegoro",
        tmt_bulan: "1",
        tmt_tahun: "2026",
        tst_bulan: "12",
        tst_tahun: "2026",
        pendidikan: "S3",
      },
      {}
    );

    assert.strictEqual(ctx._preservePageLayout, true);
    assert.strictEqual(ctx.alamat, "Jl. Tembalang Baru No. 10 RT 01 RW 02 Semarang");
    assert.strictEqual(ctx.unit_es_ii, "Fakultas Kedokteran Universitas Diponegoro");
    assert.strictEqual(ctx.tmt_kontrak, "02 Januari 2026");
    assert.strictEqual(ctx.tst_kontrak, "31 Desember 2026");
    assert.strictEqual(ctx.jangka_waktu_kontrak, "1 (satu) tahun");
  });

  it("docxRenderTemplate menjaga letak halaman template kontrak (merge 3-run split, kunci tblLayout fixed, tidak duplikasi Semarang, kunci pageBreakBefore aman & kompensasi ekspansi)", () => {
    const { docxRenderTemplate, buildKontrakDataContext } = rpcHandler._internals;

    // Template kontrak 2 halaman: Page 1 memiliki kop "Tembalang, Semarang, 50275",
    // tabel identitas Pihak Kedua dengan placeholder terpecah 3 run, 2 spacer kosong,
    // dan Page 2 dimulai oleh paragraf PASAL 2 yang memiliki <w:lastRenderedPageBreak/>.
    const templateBody = [
      '<w:p><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:t xml:space="preserve">Jl. Prof. Soedarto, Tembalang, Semarang, </w:t></w:r><w:r><w:t>50275</w:t></w:r></w:p>',
      '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2800"/><w:gridCol w:w="400"/><w:gridCol w:w="5800"/></w:tblGrid>',
      '<w:tr><w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Nama</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="5800" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>{{</w:t></w:r><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>nama_lengkap</w:t></w:r><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>}}</w:t></w:r></w:p></w:tc></w:tr>',
      '<w:tr><w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Alamat</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="5800" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>{{alamat}}</w:t></w:r></w:p></w:tc></w:tr>',
      '<w:tr><w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Periode</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="400" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>:</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="5800" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>{{tmt_kontrak}} s.d. {{tst_kontrak}}</w:t></w:r></w:p></w:tc></w:tr>',
      "</w:tbl>",
      '<w:p><w:pPr><w:spacing w:before="120" w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:t>PASAL 1 — Jangka waktu perjanjian adalah {{jangka_waktu_kontrak}} pada {{unit_es_ii}}.</w:t></w:r></w:p>',
      "<w:p/>",
      "<w:p/>",
      '<w:p><w:pPr><w:spacing w:after="100"/></w:pPr><w:r><w:lastRenderedPageBreak/><w:t>PASAL 2 — Hak dan Kewajiban Pihak Kedua</w:t></w:r></w:p>',
    ].join("");

    const tmplBuf = buildSyntheticContractDocx(templateBody);

    // Skenario A: Data realistis dengan alamat lebih panjang (+1-2 baris wrap) -> kompensasi menjaga Page 1 muat & PASAL 2 terkunci di awal Halaman 2
    const ctxRealistic = buildKontrakDataContext(
      { nip: "197005120126082012", layanan: "Kontrak Dosen", sub_menu: "Kontrak Penuh Waktu" },
      {
        nama_lengkap: "Dr. dr. Fonny Josh, Sp.B.P.R.E.",
        alamat: "Jl. Prof. Soedarto S.H. No. 123\nKel. Tembalang, Kec. Tembalang, Kota Semarang 50275",
        unit_es_ii: "Fakultas Kedokteran Universitas Diponegoro",
        tmt_bulan: "1",
        tmt_tahun: "2026",
        tst_bulan: "12",
        tst_tahun: "2026",
      },
      {}
    );

    const outBufA = docxRenderTemplate(tmplBuf, ctxRealistic);
    const outXmlA = new PizZip(outBufA).file("word/document.xml").asText();

    assert.ok(outXmlA.includes("Dr. dr. Fonny Josh, Sp.B.P.R.E."), "Placeholder 3-run harus terisi penuh");
    assert.ok(outXmlA.includes("Jl. Prof. Soedarto S.H. No. 123 Kel. Tembalang, Kec. Tembalang, Kota Semarang 50275"), "Newline alamat harus dirapikan satu baris");
    assert.ok(outXmlA.includes("02 Januari 2026 s.d. 31 Desember 2026"));
    assert.ok(outXmlA.includes("Tembalang, Semarang, </w:t></w:r><w:r><w:t>50275"), "Kop 'Semarang, 50275' tidak boleh disisipi tanggal ganda");
    assert.ok(outXmlA.includes('<w:tblLayout w:type="fixed"/>'), "Tabel kontrak harus mengunci lebar kolom");
    assert.ok(outXmlA.includes("<w:cantSplit/>"), "Baris tabel kontrak harus memiliki cantSplit");
    assert.ok(outXmlA.includes("<w:pageBreakBefore/>"), "Batas halaman PASAL 2 harus dikunci agar tidak naik ke halaman 1");
    assert.ok(!outXmlA.includes("<w:p/><w:pPr>"), "Paragraf spacer self-closing harus dikonversi ke <w:p><w:pPr>...</w:pPr></w:p> valid");
    assert.ok(!outXmlA.includes("_preservePageLayout"), "Flag internal tidak boleh bocor ke XML dokumen");

    // Skenario B: Data ekstrem (+9 baris overflow tak muat dikompensasi, <=500 char agar tidak disaring filter base64) -> JANGAN suntik pageBreakBefore sintetis agar tidak ciptakan halaman yatim
    const extremeAlamat = "Jl. Sangat Panjang Sekali ".repeat(18).trim();
    const ctxExtreme = buildKontrakDataContext(
      { nip: "197005120126082012", layanan: "Kontrak Tendik", sub_menu: "Tenaga Profesional" },
      {
        nama_lengkap: "Pegawai Uji Ekstrem",
        alamat: extremeAlamat,
        unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
        tmt_bulan: "1",
        tmt_tahun: "2026",
        tst_bulan: "12",
        tst_tahun: "2026",
      },
      {}
    );
    const outBufB = docxRenderTemplate(tmplBuf, ctxExtreme);
    const outXmlB = new PizZip(outBufB).file("word/document.xml").asText();
    assert.ok(outXmlB.includes(extremeAlamat), "Alamat ekstrem harus tetap tergenerate penuh");
    assert.ok(!outXmlB.includes("<w:pageBreakBefore/>"), "Overflow ekstrem tidak boleh diberi pageBreakBefore sintetis (cegah halaman yatim)");
  });

  it("TemplateEngine.gs v2.txt & DocumentGenerator.gs v2.txt menjaga struktur halaman template kontrak Google Docs (tidak menghapus spacer atau reset minimumHeight)", () => {
    const root = path.resolve(__dirname, "..");
    const teSrc = fs.readFileSync(path.join(root, "TemplateEngine.gs v2.txt"), "utf8");
    const dgSrc = fs.readFileSync(path.join(root, "DocumentGenerator.gs v2.txt"), "utf8");

    assert.match(teSrc, /const isKontrakLayoutLocked = Boolean\(/);
    assert.match(teSrc, /if \(!isKontrakLayoutLocked\)\s*\{\s*cleanExcessiveEmptyParagraphsInBody_\(body\);/);
    assert.match(teSrc, /if \(!isKontrakLayoutLocked && rowNeedsAutoFit\)/);
    assert.match(dgSrc, /_preservePageLayout:\s*true/);
    assert.match(dgSrc, /function sanitizeKontrakSingleLine_/);
  });
});
