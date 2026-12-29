"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("KP4 Deep Audit — Server Resilience, Pagination, Stale GDocs & UI Integrity", () => {
  it("fetchEmployeeFromDataUtama menggunakan .limit(5) + fallback ilike (bebas crash PGRST116 pada duplikat NIP)", () => {
    const src = readRel("src/lib/kp4/api-helpers.ts");
    const fnStart = src.indexOf("export async function fetchEmployeeFromDataUtama");
    const fnEnd = src.indexOf("export async function fetchActiveKp4Template", fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const slice = src.slice(fnStart, fnEnd).replace(/\/\/.*$/gm, "");
    assert.ok(!slice.includes(".maybeSingle()"), "Tidak boleh memakai .maybeSingle() pada data_utama");
    assert.match(slice, /\.limit\(5\)/);
    assert.match(slice, /\.ilike\("nip"/);
    assert.match(slice, /scoreEmployeeCompleteness/);
  });

  it("logKp4StatusChange bersifat non-fatal (try/catch) dan _kp4UserCache memiliki batas prune memori", () => {
    const dbSrc = readRel("src/lib/kp4/db.ts");
    const logStart = dbSrc.indexOf("export async function logKp4StatusChange");
    assert.ok(logStart > 0);
    assert.match(dbSrc.slice(logStart), /try\s*\{[\s\S]*?catch\s*\(/);

    const authSrc = readRel("src/lib/kp4/auth.ts");
    assert.match(authSrc, /_kp4UserCache\.size\s*>\s*500/);
    assert.match(authSrc, /count:\s*"exact",\s*head:\s*true/);
  });

  it("seluruh route berat KP4 mendeklarasikan maxDuration = 60 dan paginasi .range() pada antrean besar", () => {
    const heavyRoutes = [
      "src/app/api/kp4/bootstrap/route.ts",
      "src/app/api/kp4/dashboard/route.ts",
      "src/app/api/kp4/export/route.ts",
      "src/app/api/kp4/review/route.ts",
      "src/app/api/kp4/atasan-requests/route.ts",
      "src/app/api/kp4/pengajuan/route.ts",
      "src/app/api/kp4/pengajuan/[id]/route.ts",
      "src/app/api/kp4/pengajuan/[id]/atasan-change/route.ts",
      "src/app/api/kp4/pengajuan/[id]/sign/route.ts",
      "src/app/api/kp4/pengajuan/[id]/review/route.ts",
      "src/app/api/kp4/pengajuan/[id]/document/route.ts",
    ];
    for (const rel of heavyRoutes) {
      assert.match(readRel(rel), /export const maxDuration = 60;/, `${rel} wajib set maxDuration = 60`);
    }

    assert.match(readRel("src/app/api/kp4/atasan-requests/route.ts"), /\.range\(/);
    const reviewSrc = readRel("src/app/api/kp4/review/route.ts");
    assert.match(reviewSrc, /\.range\(/);
    assert.match(reviewSrc, /cleanNip\(item\.atasan_nip\)\s*===\s*userCleanNip/);
  });

  it("route pengajuan/sign/atasan-requests/document melindungi dari partial 500 dan stale GDocs", () => {
    const postSrc = readRel("src/app/api/kp4/pengajuan/route.ts");
    assert.match(postSrc, /initial document generate warning/);

    const patchSrc = readRel("src/app/api/kp4/pengajuan/[id]/route.ts");
    assert.match(patchSrc, /delete nextResolutionMeta\.gdocs_has_atasan_sig/);
    assert.match(patchSrc, /document regenerate warning/);

    const signSrc = readRel("src/app/api/kp4/pengajuan/[id]/sign/route.ts");
    assert.match(signSrc, /gdocs_has_pengusul_sig/);
    assert.match(signSrc, /isGdocsTemplate \? null : existing\.dokumen_gdocs_id/);

    const docSrc = readRel("src/app/api/kp4/pengajuan/[id]/document/route.ts");
    assert.match(docSrc, /pengusulSignedAfterDocGen/);
  });

  it("UI Dashboard KP4 memakai class .kp4-modal-card yang valid, MainDashboard memakai AbortController, dan container query responsif lengkap", () => {
    const dashSrc = readRel("src/components/kp4/Kp4DashboardPanel.tsx");
    assert.ok(!dashSrc.includes('className="kp4-modal"'), "Modal hapus harus memakai className kp4-modal-card");
    assert.match(dashSrc, /className="kp4-modal-card"/);

    const mainDashSrc = readRel("src/components/kp4/Kp4MainDashboardSection.tsx");
    assert.match(mainDashSrc, /new AbortController\(\)/);
    assert.match(mainDashSrc, /void loadData\(true\)/);

    const cssSrc = readRel("src/components/kp4/kp4.css");
    assert.match(cssSrc, /@container workspace-main \(max-width: 820px\)/);
    assert.match(cssSrc, /\.toast-container\s*\{[\s\S]*?z-index:\s*10050/);
  });

  it("review approve membatasi budget timeout GDocs, punya fallback non-fatal, dan UI modal menampilkan inline error + client timeout", () => {
    const reviewRouteSrc = readRel("src/app/api/kp4/pengajuan/[id]/review/route.ts");
    assert.match(reviewRouteSrc, /gdocsTimeoutMs:\s*22000/);
    assert.match(reviewRouteSrc, /allowGdocsRetry:\s*false/);
    assert.match(reviewRouteSrc, /skipTemplateScan:\s*true/);
    assert.match(reviewRouteSrc, /skipRemoteTemplateFallback:\s*false/);
    assert.match(reviewRouteSrc, /non-fatal document generate fallback/);

    const docLibSrc = readRel("src/lib/kp4/document.ts");
    assert.match(docLibSrc, /timeoutMs\?:\s*number/);
    assert.match(docLibSrc, /allowRetry\?:\s*boolean/);
    assert.match(docLibSrc, /!allowRetry \|\| !first\.retryable/);
    assert.match(docLibSrc, /ttd_pengusul:\s*pengusulSig/);
    assert.match(docLibSrc, /ttd_atasan_langsung:\s*atasanSig/);

    const docRouteSrc = readRel("src/app/api/kp4/pengajuan/[id]/document/route.ts");
    assert.match(docRouteSrc, /docxUsedCustomTemplate/);
    assert.match(docRouteSrc, /template\.tipe === "docx" \|\| docxUsedCustomTemplate/);

    const clientSrc = readRel("src/components/kp4/kp4-client.ts");
    assert.match(clientSrc, /timeoutMs\?:\s*number/);
    assert.match(clientSrc, /res\.status === 504/);

    const reviewPanelSrc = readRel("src/components/kp4/Kp4ReviewPanel.tsx");
    assert.match(reviewPanelSrc, /actionError/);
    assert.match(reviewPanelSrc, /timeoutMs:\s*45000/);
    assert.match(reviewPanelSrc, /role="alert"/);
    assert.match(reviewPanelSrc, /finally\s*\{\s*setProcessing\(false\)/);
  });
});
