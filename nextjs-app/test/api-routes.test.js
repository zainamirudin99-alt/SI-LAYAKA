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
