"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const bulkMod = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "kontrak-review-bulk.js"));
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

async function invokeRpc(method, params) {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; },
  };
  await rpcHandler({ method: "POST", body: { method, params } }, res);
  return res.body || {};
}

function makeHelpers() {
  const parseJsonObjectSafe = (val) => {
    if (!val) return {};
    if (typeof val === "object" && !Array.isArray(val)) return val;
    try {
      const parsed = JSON.parse(String(val));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  };
  return {
    parseJsonObjectSafe,
    isUsulanKontrakAlurBertahap: () => true,
    formatPeriodeKontrakRange: (tb, tt, sb, st) => `4 Januari ${tt} s.d 31 Desember ${st}`,
    hasAllRequiredFinalBerkasApproved: () => false,
    getRejectedInitialAttachments: () => [],
  };
}

describe("Item 1 — Pemisahan Simpan Periode Kontrak Massal (Opsi 1A & Optimal Batch)", () => {
  const helpers = makeHelpers();
  const periodeSpec = {
    tmt_bulan: "1",
    tmt_tahun: "2027",
    tst_bulan: "12",
    tst_tahun: "2027",
    periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027",
  };

  it("1) computeBulkStageStatus mengembalikan blok periode terpisah yang tetap canExecute=true meski Tahap 3 sudah Selesai", () => {
    assert.equal(typeof bulkMod.classifyPeriodeKontrakRow, "function");
    assert.equal(typeof bulkMod.buildBulkPeriodeRowPatch, "function");

    const rows = [
      { id: "u1", status: "validated_by_admin", tahun: "2026", periode_kontrak: "", form_data: {} },
      { id: "u2", status: "validated_by_admin", tahun: "2026", periode_kontrak: "1 Januari 2027 s.d 30 Juni 2027", form_data: { periode_kontrak: "1 Januari 2027 s.d 30 Juni 2027" } },
      { id: "u3", status: "Selesai", tahun: "2026", periode_kontrak: "", form_data: {} },
      { id: "u4", status: "evaluated_not_renewed", tahun: "2026", evaluasi_skor: 8, periode_kontrak: "", form_data: {} },
    ];

    const status = bulkMod.computeBulkStageStatus(rows, { tahun: "2026" }, true, helpers);
    // Tahap 3 terkunci (sudah selesai), namun aksi Periode Kontrak Massal tetap aktif!
    assert.equal(status.stage3.canExecute, false);
    assert.equal(status.stage3.alreadyValidatedCount, 3);
    assert.ok(status.periode, "status.periode harus tersedia");
    assert.equal(status.periode.canExecute, true);
    assert.equal(status.periode.totalEligibleCount, 3);
    assert.equal(status.periode.emptyPeriodeCount, 2);
    assert.equal(status.periode.existingPeriodeCount, 1);
    assert.equal(status.periode.excludedNotRenewedCount, 1);
  });

  it("2) buildBulkPeriodeRowPatch mendukung Opsi 1A (only_empty vs overwriteExisting) dan menjaga form_data lain tetap utuh", () => {
    const rowEmpty = {
      id: "u1",
      status: "validated_by_admin",
      periode_kontrak: "",
      form_data: { admin_perjanjian_overrides: { jabatan: "Analis" } },
    };
    const rowExisting = {
      id: "u2",
      status: "validated_by_admin",
      periode_kontrak: "1 Januari 2027 s.d 30 Juni 2027",
      form_data: { periode_kontrak: "1 Januari 2027 s.d 30 Juni 2027", alamat: "Jl. Tembalang" },
    };
    const rowNotRenewed = {
      id: "u3",
      status: "evaluated_not_renewed",
      evaluasi_skor: 7,
      periode_kontrak: "",
      form_data: {},
    };

    // Mode default (only_empty): hanya u1 yang dipatch, u2 & u3 null
    const pEmptyOnly1 = bulkMod.buildBulkPeriodeRowPatch(rowEmpty, periodeSpec, { overwriteExisting: false }, helpers);
    const pEmptyOnly2 = bulkMod.buildBulkPeriodeRowPatch(rowExisting, periodeSpec, { overwriteExisting: false }, helpers);
    const pEmptyOnly3 = bulkMod.buildBulkPeriodeRowPatch(rowNotRenewed, periodeSpec, { overwriteExisting: false }, helpers);
    assert.ok(pEmptyOnly1);
    assert.equal(pEmptyOnly1.updateFields.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");
    assert.deepEqual(pEmptyOnly1.updateFields.form_data.admin_perjanjian_overrides, { jabatan: "Analis" });
    assert.equal(pEmptyOnly2, null);
    assert.equal(pEmptyOnly3, null);

    // Mode overwriteExisting=true: u1 dan u2 sama-sama dipatch, u3 (Tidak Direkomendasikan) tetap dilewati
    const pOver2 = bulkMod.buildBulkPeriodeRowPatch(rowExisting, periodeSpec, { overwriteExisting: true }, helpers);
    const pOver3 = bulkMod.buildBulkPeriodeRowPatch(rowNotRenewed, periodeSpec, { overwriteExisting: true }, helpers);
    assert.ok(pOver2);
    assert.equal(pOver2.overwroteExisting, true);
    assert.equal(pOver2.updateFields.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");
    assert.equal(pOver2.updateFields.form_data.alamat, "Jl. Tembalang");
    assert.equal(pOver3, null);
  });

  it("3) RPC bulkSetPeriodeKontrak menegakkan RBAC admin/super_admin, memvalidasi rentang TMT/TST, dan mendukung batch chunking optimal", async () => {
    const { signToken } = rpcHandler._internals;
    const tokenNormal = signToken({ nip: "199001012020011001", nama: "Pegawai" }, "normal", null);
    const tokenUser = signToken({ nip: "198501012015011002", nama: "Operator" }, "user", null);
    const tokenAdmin = signToken({ nip: "198001012010011001", nama: "Admin" }, "admin", null);

    for (const badToken of [tokenNormal, tokenUser]) {
      const blocked = await invokeRpc("bulkSetPeriodeKontrak", [
        badToken,
        { tahun: "2026" },
        { tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" },
      ]);
      assert.equal(blocked.success, false);
      assert.match(String(blocked.message || blocked.error || ""), /hak akses/i);
    }

    // Rentang invalid (TMT > TST) ditolak bahkan untuk admin
    const badRange = await invokeRpc("bulkSetPeriodeKontrak", [
      tokenAdmin,
      { tahun: "2026" },
      { tmt_bulan: "12", tmt_tahun: "2027", tst_bulan: "1", tst_tahun: "2027" },
    ]);
    assert.equal(badRange.success, false);
    assert.match(String(badRange.message || ""), /tidak valid/i);

    // Uji helper slice batch untuk 95 baris dengan batchSize 40
    assert.equal(typeof bulkMod.selectPeriodeBatchSlice, "function");
    const planned95 = Array.from({ length: 95 }, (_, i) => ({ row: { id: `id-${i + 1}` } }));
    const b1 = bulkMod.selectPeriodeBatchSlice(planned95, { batchSize: 40 });
    assert.equal(b1.batch.length, 40);
    assert.equal(b1.remainingIds.length, 55);
    assert.equal(b1.remainingIds[0], "id-41");

    const b2 = bulkMod.selectPeriodeBatchSlice(planned95, { batchSize: 40, targetIds: b1.remainingIds.slice(0, 40) });
    assert.equal(b2.batch.length, 40);
    assert.equal(b2.batch[0].row.id, "id-41");
    assert.equal(b2.remainingIds.length, 0);
  });
});

describe("Item 2 — Pengaturan Visibilitas Menu Usul PMK & PG (Role User & Normal)", () => {
  it("4) Default visibilitas adalah User=Tampil (true) & Normal=Sembunyi (false), dan canRoleAccessPmkMenu menegakkan RBAC tiap peran", () => {
    const internals = rpcHandler._internals;
    assert.equal(internals.PMK_MENU_VISIBLE_USER_KEY, "PMK_MENU_VISIBLE_USER");
    assert.equal(internals.PMK_MENU_VISIBLE_NORMAL_KEY, "PMK_MENU_VISIBLE_NORMAL");
    assert.equal(typeof internals.parsePmkVisibilityFlag, "function");
    assert.equal(typeof internals.canRoleAccessPmkMenu, "function");

    const defaultCfg = {
      show_user: internals.parsePmkVisibilityFlag("", true),
      show_normal: internals.parsePmkVisibilityFlag("", false),
    };
    assert.equal(defaultCfg.show_user, true);
    assert.equal(defaultCfg.show_normal, false);

    assert.equal(internals.canRoleAccessPmkMenu("super_admin", { show_user: false, show_normal: false }), true);
    assert.equal(internals.canRoleAccessPmkMenu("admin", { show_user: false, show_normal: false }), true);
    assert.equal(internals.canRoleAccessPmkMenu("user", defaultCfg), true);
    assert.equal(internals.canRoleAccessPmkMenu("normal", defaultCfg), false);
    assert.equal(internals.canRoleAccessPmkMenu("user", { show_user: false, show_normal: true }), false);
    assert.equal(internals.canRoleAccessPmkMenu("normal", { show_user: false, show_normal: true }), true);
  });

  it("5) RPC setPmkMenuVisibility hanya bisa diakses Admin/Super Admin (normal & user ditolak)", async () => {
    const { signToken } = rpcHandler._internals;
    const tokenNormal = signToken({ nip: "199001012020011001", nama: "Pegawai" }, "normal", null);
    const tokenUser = signToken({ nip: "198501012015011002", nama: "Operator" }, "user", null);

    for (const badToken of [tokenNormal, tokenUser]) {
      const blocked = await invokeRpc("setPmkMenuVisibility", [
        badToken,
        { show_user: true, show_normal: true },
      ]);
      assert.equal(blocked.success, false);
      assert.match(String(blocked.message || blocked.error || ""), /hak akses/i);
    }
  });

  it("6) UI, CSS, generated files, dan Activity Log terhubung lengkap untuk Periode Kontrak Massal terpisah & Pengaturan Visibilitas PMK", () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");
    const viewKontrak = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const viewPmk = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-pmk.html"), "utf8");
    const modals = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    const genJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const genCss = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    const activityLog = fs.readFileSync(path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // Item 1 UI & wiring
    assert.match(html, /id="kontrakBulkCardPeriode"/);
    assert.match(html, /id="btnBulkSetPeriodeKontrak"/);
    assert.match(html, /id="kontrakBulkPeriodeModeWrap"/);
    assert.match(html, /id="kontrakBulkBatchProgress"/);
    assert.match(viewKontrak, /id="btnBulkSetPeriodeKontrak"/);
    assert.match(modals, /id="kontrakBulkPeriodeModeWrap"/);
    assert.match(js, /'bulkSetPeriodeKontrak'/);
    assert.match(genJs, /'bulkSetPeriodeKontrak'/);
    assert.match(css, /\.kontrak-bulk-periode-card\s*\{/);
    assert.match(genCss, /\.kontrak-bulk-periode-card\s*\{/);
    assert.match(activityLog, /\bbulkSetPeriodeKontrak\s*:/);

    // Item 2 UI, wiring, & fail-closed unit guard
    assert.match(html, /id="pmkAdminVisibilityBar"/);
    assert.match(html, /id="pmkToggleVisUser"/);
    assert.match(html, /id="pmkToggleVisNormal"/);
    assert.match(viewPmk, /id="pmkAdminVisibilityBar"/);
    assert.match(js, /function fetchPmkMenuVisibility_\s*\(/);
    assert.match(js, /function savePmkMenuVisibilityAdmin\s*\(/);
    assert.match(genJs, /savePmkMenuVisibilityAdmin/);
    assert.match(css, /\.pmk-admin-vis-card\s*\{/);
    assert.match(genCss, /\.pmk-admin-vis-card\s*\{/);
    assert.match(activityLog, /\bsetPmkMenuVisibility\s*:/);
    // Pastikan ajukanUsulanPmk fail-closed untuk role user tanpa unit_es_ii
    assert.match(rpcSrc, /if\s*\(\s*decoded\.role\s*===\s*'user'\s*\)\s*\{[\s\S]*?if\s*\(\s*!callerUnit\s*\)/);
  });
});
