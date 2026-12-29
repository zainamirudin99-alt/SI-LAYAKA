"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require("../src/server/legacy-api/rpc.js");

function createMockReqRes({ method = "POST", headers = {}, body = {} } = {}) {
  let statusCode = 200;
  const resHeaders = new Map();
  let payload = null;
  const req = { method, headers, query: {}, body };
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
  };
  return { req, res, result: () => ({ statusCode, headers: resHeaders, payload }) };
}

describe("Audit Bagian A — P0 UI Fixes, Static onclick Guard, Security, Reliability & Logging", () => {
  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");
  const clientJs = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
  const legacyCss = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
  const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
  const rpcRouteSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "app", "api", "rpc", "route.ts"), "utf8");
  const nextConfigSrc = fs.readFileSync(path.join(REPO_ROOT, "next.config.ts"), "utf8");
  const activityLogSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"), "utf8");

  it("P0: tidak ada teks korup '... [truncated for diff preview]' dan tidak ada duplikasi CDN jszip/docx-preview di Index v2.txt", () => {
    assert.ok(!indexHtml.includes("[truncated for diff preview]"), "Markup korup masih ditemukan di Index v2.txt");

    const jszipMatches = indexHtml.match(/jszip\.min\.js/g) || [];
    assert.strictEqual(jszipMatches.length, 1, `jszip.min.js harus dimuat tepat 1x (ditemukan ${jszipMatches.length}x)`);

    const docxPreviewMatches = indexHtml.match(/docx-preview@[\d.]+/g) || [];
    assert.deepStrictEqual(docxPreviewMatches, ["docx-preview@0.3.3"]);
  });

  it("P0: seluruh fungsi onclick di Index v2.txt dan handler kritis di JavaScriptClient v2.txt terdefinisi (0 ReferenceError)", () => {
    const definedFns = new Set();
    for (const m of clientJs.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
      definedFns.add(m[1]);
    }
    for (const m of clientJs.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) {
      definedFns.add(m[1]);
    }
    for (const m of clientJs.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:\([^)]*\)\s*=>|function\b)/g)) {
      definedFns.add(m[1]);
    }

    const BUILTINS = new Set([
      "alert",
      "confirm",
      "prompt",
      "console",
      "document",
      "window",
      "history",
      "location",
      "event",
      "this",
      "Boolean",
      "Number",
      "String",
      "parseInt",
      "parseFloat",
      "if",
      "else",
      "return",
      "void",
      "typeof",
      "setTimeout",
      "clearTimeout",
    ]);

    const missing = [];
    for (const m of indexHtml.matchAll(/\bonclick="([^"]+)"/g)) {
      const exprWithoutStrings = m[1].replace(/'(?:\\'|[^'])*'/g, "''");
      for (const call of exprWithoutStrings.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
        const fnName = call[1];
        if (BUILTINS.has(fnName)) continue;
        if (!definedFns.has(fnName)) {
          missing.push(fnName);
        }
      }
    }

    assert.deepStrictEqual([...new Set(missing)], [], `Handler onclick tidak terdefinisi: ${missing.join(", ")}`);
    assert.ok(!indexHtml.includes("loadSkKpUsulanList("), "loadSkKpUsulanList harus sudah diganti ke loadSkKpSiapList");
    assert.ok(!clientJs.includes("onSelectUsulanMasukEmployee("), "onSelectUsulanMasukEmployee tidak boleh dipanggil");
    assert.ok(definedFns.has("loadSkKpSiapList"));
    assert.ok(definedFns.has("buatSkOpenSearchLoopModal"));
  });

  it("P1 Security: /api/rpc tidak mengirim Access-Control-Allow-Origin wildcard '*' untuk origin tak dikenal", async () => {
    const cross = createMockReqRes({
      method: "POST",
      headers: { origin: "https://evil.example.com", host: "si-layaka.undip.ac.id" },
      body: { method: "getEligibilityFormOptions", params: [] },
    });
    await rpcHandler(cross.req, cross.res);
    assert.strictEqual(cross.result().headers.get("access-control-allow-origin"), undefined);

    const sameOrigin = createMockReqRes({
      method: "POST",
      headers: { origin: "https://si-layaka.undip.ac.id", host: "si-layaka.undip.ac.id" },
      body: { method: "getEligibilityFormOptions", params: [] },
    });
    await rpcHandler(sameOrigin.req, sameOrigin.res);
    assert.strictEqual(
      sameOrigin.result().headers.get("access-control-allow-origin"),
      "https://si-layaka.undip.ac.id"
    );
  });

  it("P1 Security: security headers HSTS & nosniff aktif di next.config.ts, dan semua fetch() di rpc.js terjaga timeout/signal", () => {
    assert.match(nextConfigSrc, /Strict-Transport-Security/);
    assert.match(nextConfigSrc, /source:\s*"\/api\/:path\*"[\s\S]*?X-Content-Type-Options[\s\S]*?nosniff/);

    const lines = rpcSrc.split(/\r?\n/);
    const unguardedFetchLines = [];
    for (let i = 0; i < lines.length; i++) {
      if (!/\bfetch\(/.test(lines[i])) continue;
      // Abaikan definisi helper fetchWithTimeout itu sendiri
      const nearbyDef = lines.slice(Math.max(0, i - 10), i + 1).join("\n");
      if (/async function fetchWithTimeout/.test(nearbyDef)) continue;
      const ctx = lines.slice(Math.max(0, i - 4), Math.min(lines.length, i + 40)).join(" ");
      if (!/signal\s*:/.test(ctx)) {
        unguardedFetchLines.push(i + 1);
      }
    }
    assert.deepStrictEqual(
      unguardedFetchLines,
      [],
      `Masih ada fetch() tanpa timeout/signal di rpc.js baris: ${unguardedFetchLines.join(", ")}`
    );
  });

  it("P1 Reliability: fetchAllPaginated menggabungkan multi-halaman penuh tanpa terpotong di 1.000 baris", async () => {
    const { fetchAllPaginated } = rpcHandler._internals;
    assert.strictEqual(typeof fetchAllPaginated, "function");

    const dataset = Array.from({ length: 2350 }, (_, idx) => ({ id: idx + 1 }));
    let pagesCalled = 0;
    const res = await fetchAllPaginated(
      () => ({
        range(from, to) {
          pagesCalled += 1;
          return Promise.resolve({ data: dataset.slice(from, to + 1), error: null });
        },
      }),
      1000
    );

    assert.strictEqual(res.error, null);
    assert.strictEqual(res.data.length, 2350);
    assert.strictEqual(pagesCalled, 3);
  });

  it("P1/P2 Logging & Mobile UI: /api/rpc memakai next/server after(), 18 RPC mutasi baru tercatat & seluruh TRACKED_RPC_METHODS valid, dan tabel/modal mobile aman", () => {
    assert.match(rpcRouteSrc, /import\s*\{\s*after\b[^}]*\}\s*from\s*"next\/server"/);
    assert.match(rpcRouteSrc, /after\(persistActivity\)/);

    const trackedBlockMatch = activityLogSrc.match(/export const TRACKED_RPC_METHODS[\s\S]*?=\s*\{([\s\S]*?)\n\};/);
    assert.ok(trackedBlockMatch, "Blok TRACKED_RPC_METHODS harus ditemukan");
    const tracked = [...trackedBlockMatch[1].matchAll(/^\s{2}([a-zA-Z0-9_]+):\s*\{/gm)].map((m) => m[1]);
    assert.ok(tracked.length >= 84, `Jumlah TRACKED_RPC_METHODS harus >= 84 (aktual ${tracked.length})`);

    const missingInRpc = tracked.filter((m) => !new RegExp(`async\\s+${m}\\s*\\(`).test(rpcSrc));
    assert.deepStrictEqual(missingInRpc, [], `TRACKED_RPC_METHODS memuat method tidak ada di rpc.js: ${missingInRpc.join(", ")}`);

    // Mobile table overflow-x & modal preview height
    assert.match(legacyCss, /\.jas-table-container\s*\{[\s\S]*?overflow-x:\s*auto;/);
    assert.match(indexHtml, /<div class="table-scroll-wrap" style="overflow-x:auto;">\s*<table class="table-list">[\s\S]*?id="templateListBody"/);
    assert.match(indexHtml, /<div class="table-scroll-wrap" style="overflow-x:auto;">\s*<table class="table-list">[\s\S]*?id="glosariumFormulaList"/);
    assert.match(clientJs, /id="docxPreviewContainer"[^>]*height:min\(70vh,\s*550px\)/);
  });
});
