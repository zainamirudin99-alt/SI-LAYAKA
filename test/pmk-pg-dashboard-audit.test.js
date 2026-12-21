const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require("../src/server/legacy-api/rpc.js");
const routes = require("../src/lib/routes.ts");

describe("Usul PMK & PG — Audit Fixes & Dashboard Usulan (4-Role RBAC)", () => {
  it("routing kanonis /pmk, /pmk/pengajuan, /pmk/dashboard menegakkan RBAC 4 peran dengan tepat", () => {
    const rRoot = routes.resolveRouteByPath("/pmk");
    const rPengajuan = routes.resolveRouteByPath("/pmk/pengajuan");
    const rDashboard = routes.resolveRouteByPath("/pmk/dashboard");

    assert.ok(rRoot && rPengajuan && rDashboard, "Semua 3 rute PMK wajib terdaftar");
    assert.strictEqual(rRoot.subType, "pmk");
    assert.strictEqual(rPengajuan.subKey, "pengajuan");
    assert.strictEqual(rDashboard.subKey, "dashboard");

    // Role normal: boleh /pmk dan /pmk/dashboard, DITOLAK di /pmk/pengajuan
    assert.strictEqual(routes.canAccessRoute(rRoot, { role: "normal" }), true);
    assert.strictEqual(routes.canAccessRoute(rDashboard, { role: "normal" }), true);
    assert.strictEqual(routes.canAccessRoute(rPengajuan, { role: "normal" }), false);

    // Role user, admin, super_admin: boleh semua submenu PMK & PG
    for (const role of ["user", "admin", "super_admin"]) {
      assert.strictEqual(routes.canAccessRoute(rPengajuan, { role }), true);
      assert.strictEqual(routes.canAccessRoute(rDashboard, { role }), true);
    }

    assert.strictEqual(
      routes.resolveRouteByViewAndSub("pmk", "dashboard").path,
      "/pmk/dashboard"
    );
    assert.strictEqual(
      routes.resolveRouteByViewAndSub("pmk", "pengajuan").path,
      "/pmk/pengajuan"
    );
  });

  it("Audit Fixes #1-#5: tabel data_utama (bukan pegawai), kolom file_melamar_cpns_approved, validasi status_kepegawaian, IDOR user, dan sanitasi folder", () => {
    const {
      evaluatePmkEligibilityByEmployee,
      sanitizePmkUploadFolder,
    } = rpcHandler._internals;

    // 1. Validasi status_kepegawaian akurat walau jenis_peg berisi 'Dosen' atau 'Tenaga Kependidikan'
    const kontrakDosen = evaluatePmkEligibilityByEmployee(
      { jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu" },
      "PG"
    );
    assert.strictEqual(kontrakDosen.allowed, false);
    assert.strictEqual(kontrakDosen.reason, "kontrak");

    const penghargaanTendik = evaluatePmkEligibilityByEmployee(
      { jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Tenaga Kontrak Penghargaan" },
      "PMK"
    );
    assert.strictEqual(penghargaanTendik.allowed, false);

    const ptuNonAsnPmk = evaluatePmkEligibilityByEmployee(
      { jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Pegawai Tetap Undip NON ASN" },
      "PMK"
    );
    assert.strictEqual(ptuNonAsnPmk.allowed, false);
    assert.strictEqual(ptuNonAsnPmk.reason, "non_asn_pmk");

    const ptuNonAsnPg = evaluatePmkEligibilityByEmployee(
      { jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Pegawai Tetap Undip NON ASN" },
      "PG"
    );
    assert.strictEqual(ptuNonAsnPg.allowed, true);

    const pnsPmk = evaluatePmkEligibilityByEmployee(
      { jenis_peg: "Dosen", status_kepegawaian: "PNS" },
      "PMK"
    );
    assert.strictEqual(pnsPmk.allowed, true);

    // 2. Sanitasi folder upload anti path-traversal
    assert.strictEqual(sanitizePmkUploadFolder("pmk"), "pmk");
    assert.strictEqual(sanitizePmkUploadFolder("pg"), "pg");
    assert.strictEqual(sanitizePmkUploadFolder("../../etc/passwd"), "pmk");
    assert.strictEqual(sanitizePmkUploadFolder("random-folder"), "pmk");

    // 3. Static audit check pada rpc.js: tidak ada lagi db.from('pegawai') di modul PMK & IDOR guard terpasang
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const pmkSectionStart = rpcSrc.indexOf("// ---- USULAN PMK & PG");
    const pmkSectionEnd = rpcSrc.indexOf("function kontrakGenTierUpah(", pmkSectionStart);
    assert.ok(pmkSectionStart > 0 && pmkSectionEnd > pmkSectionStart);
    const pmkSrc = rpcSrc.slice(pmkSectionStart, pmkSectionEnd);
    assert.ok(!pmkSrc.includes("from('pegawai')"), "Tidak boleh ada query ke tabel non-eksisten 'pegawai'");
    assert.match(pmkSrc, /from\('data_utama'\)\.select\('nip, status_kepegawaian/);
    assert.match(pmkSrc, /getUsulanPmkById[\s\S]*decoded\.role === 'user'[\s\S]*callerUnit/);
    assert.match(pmkSrc, /getPmkUploadUrl[\s\S]*requireRole\(token,\s*\['user',\s*'admin',\s*'super_admin'\]\)/);

    // 4. Migrasi SQL additive & non-destruktif mencakup file_melamar_cpns_approved & kolom dashboard
    const migPath = path.join(
      REPO_ROOT,
      "supabase",
      "migrations",
      "20261221000001_pmk_pg_dashboard_and_audit_fixes.sql"
    );
    const migSql = fs.readFileSync(migPath, "utf8");
    assert.match(migSql, /ADD COLUMN IF NOT EXISTS file_melamar_cpns_approved BOOLEAN DEFAULT FALSE/i);
    assert.match(migSql, /ADD COLUMN IF NOT EXISTS status_dashboard TEXT DEFAULT 'Diterima DOSDM'/i);
    assert.match(migSql, /ADD COLUMN IF NOT EXISTS bulan_usul INTEGER/i);
    assert.match(migSql, /ADD COLUMN IF NOT EXISTS tahun_usul INTEGER/i);
    assert.match(migSql, /ADD COLUMN IF NOT EXISTS sumber_input TEXT DEFAULT 'pengajuan'/i);
    assert.match(migSql, /ENABLE ROW LEVEL SECURITY/i);
    assert.ok(!/DROP TABLE|TRUNCATE|DELETE FROM/i.test(migSql), "Migrasi wajib non-destruktif");
  });

  it("Dashboard Usulan: validasi 5 status resmi, normalisasi bulan/tahun, ringkasan KPI, dan filter + sort lengkap", () => {
    const {
      PMK_DASHBOARD_STATUSES,
      normalizePmkDashboardStatus,
      normalizePmkJenisUsulan,
      normalizePmkBulanUsul,
      normalizePmkTahunUsul,
      normalizePmkDashboardRow,
      computePmkDashboardSummary,
      filterAndSortPmkDashboardItems,
    } = rpcHandler._internals;

    assert.deepStrictEqual(PMK_DASHBOARD_STATUSES, [
      "Diterima DOSDM",
      "Diajukan SIASN",
      "Pertek",
      "Perbaikan",
      "Berhasil",
    ]);

    assert.strictEqual(normalizePmkDashboardStatus("diterima dosdm"), "Diterima DOSDM");
    assert.strictEqual(normalizePmkDashboardStatus("Diajukan SIASN"), "Diajukan SIASN");
    assert.strictEqual(normalizePmkDashboardStatus("Pertek"), "Pertek");
    assert.strictEqual(normalizePmkDashboardStatus("Perbaikan"), "Perbaikan");
    assert.strictEqual(normalizePmkDashboardStatus("Berhasil"), "Berhasil");
    assert.strictEqual(normalizePmkDashboardStatus("Status Sembarang"), "");

    assert.strictEqual(normalizePmkJenisUsulan("pg"), "PG");
    assert.strictEqual(normalizePmkJenisUsulan("PMK"), "PMK");
    assert.strictEqual(normalizePmkJenisUsulan("LAIN"), "");
    assert.strictEqual(normalizePmkBulanUsul("Desember"), 12);
    assert.strictEqual(normalizePmkBulanUsul(5), 5);
    assert.strictEqual(normalizePmkBulanUsul(13), null);
    assert.strictEqual(normalizePmkTahunUsul(2026), 2026);
    assert.strictEqual(normalizePmkTahunUsul(1990), null);

    const rows = [
      normalizePmkDashboardRow({
        id: "1",
        nip: "198501012010011001",
        nama: "Budi Santoso",
        unit: "Fakultas Teknik",
        jenis_usulan: "PMK",
        bulan_usul: 3,
        tahun_usul: 2026,
        status_dashboard: "Berhasil",
        sumber_input: "pengajuan",
        tanggal_diajukan: "2026-03-10T08:00:00Z",
        status_dashboard_updated_at: "2026-05-01T08:00:00Z",
      }),
      normalizePmkDashboardRow({
        id: "2",
        nip: "199002022015022002",
        nama: "Andini Putri",
        unit: "Fakultas Hukum",
        jenis_usulan: "PG",
        bulan_usul: 11,
        tahun_usul: 2026,
        status_dashboard: "Perbaikan",
        sumber_input: "manual_dashboard",
        catatan_dashboard: "Lampirkan scan legalisir ijazah",
        tanggal_diajukan: "2026-11-05T08:00:00Z",
        status_dashboard_updated_at: "2026-11-15T08:00:00Z",
      }),
      normalizePmkDashboardRow({
        id: "3",
        nip: "198803032012031003",
        nama: "Citra Dewi",
        unit: "Fakultas Teknik",
        jenis_usulan: "PG",
        bulan_usul: 1,
        tahun_usul: 2025,
        status_dashboard: "Diajukan SIASN",
        sumber_input: "pengajuan",
        tanggal_diajukan: "2025-01-12T08:00:00Z",
        status_dashboard_updated_at: "2025-02-01T08:00:00Z",
      }),
    ];

    const sum = computePmkDashboardSummary(rows);
    assert.strictEqual(sum.total, 3);
    assert.strictEqual(sum.pmk, 1);
    assert.strictEqual(sum.pg, 2);
    assert.strictEqual(sum.byStatus["Berhasil"], 1);
    assert.strictEqual(sum.byStatus["Perbaikan"], 1);
    assert.strictEqual(sum.byStatus["Diajukan SIASN"], 1);
    assert.strictEqual(sum.byStatus["Diterima DOSDM"], 0);
    assert.strictEqual(sum.byStatus["Pertek"], 0);

    // Sort nama_asc
    const byName = filterAndSortPmkDashboardItems(rows, { sortBy: "nama_asc" });
    assert.deepStrictEqual(byName.map((r) => r.nama), ["Andini Putri", "Budi Santoso", "Citra Dewi"]);

    // Sort periode_desc
    const byPeriode = filterAndSortPmkDashboardItems(rows, { sortBy: "periode_desc" });
    assert.deepStrictEqual(byPeriode.map((r) => r.id), ["2", "1", "3"]);

    // Sort status_asc (Diterima DOSDM -> Diajukan SIASN -> Pertek -> Perbaikan -> Berhasil)
    const byStatus = filterAndSortPmkDashboardItems(rows, { sortBy: "status_asc" });
    assert.deepStrictEqual(byStatus.map((r) => r.status_dashboard), ["Diajukan SIASN", "Perbaikan", "Berhasil"]);

    // Filter kombinasi jenis + unit + tahun
    const filtered = filterAndSortPmkDashboardItems(rows, {
      jenis_usulan: "PG",
      unit: "Fakultas Hukum",
      tahun_usul: 2026,
      bulan_usul: 11,
    });
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0].id, "2");
  });

  it("RPC mutasi Dashboard Usulan (createPmkDashboardManual, updatePmkDashboardStatus, deletePmkDashboardManual) dan getPmkUploadUrl menegakkan RBAC di sisi server", async () => {
    const { signToken } = rpcHandler._internals;
    const callRpc = async (method, params) => {
      const res = {
        statusCode: 200,
        body: null,
        setHeader() {},
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        end() { return this; },
      };
      await rpcHandler({ method: "POST", body: { method, params } }, res);
      return res.body || {};
    };

    const tokenNormal = signToken({ nip: "199001012020011001", nama: "Pegawai Biasa" }, "normal", null);
    const tokenUser = signToken({ nip: "198501012015011002", nama: "Operator Unit" }, "user", null);

    // Role normal ditolak pada getPmkUploadUrl (Audit Fix #5)
    const rUploadNormal = await callRpc("getPmkUploadUrl", [tokenNormal, "file.pdf", "pmk"]);
    assert.strictEqual(rUploadNormal.success, false);
    assert.match(String(rUploadNormal.message || rUploadNormal.error || ""), /hak akses/i);

    for (const badToken of [tokenNormal, tokenUser]) {
      const rCreate = await callRpc("createPmkDashboardManual", [
        badToken,
        { nip: "199001012020011001", jenis_usulan: "PG", bulan_usul: 5, tahun_usul: 2026 },
      ]);
      assert.strictEqual(rCreate.success, false);
      assert.match(String(rCreate.message || rCreate.error || ""), /hak akses/i);

      const rUpdate = await callRpc("updatePmkDashboardStatus", [
        badToken,
        "00000000-0000-0000-0000-000000000001",
        "Pertek",
      ]);
      assert.strictEqual(rUpdate.success, false);
      assert.match(String(rUpdate.message || rUpdate.error || ""), /hak akses/i);

      const rDelete = await callRpc("deletePmkDashboardManual", [
        badToken,
        "00000000-0000-0000-0000-000000000001",
      ]);
      assert.strictEqual(rDelete.success, false);
      assert.match(String(rDelete.message || rDelete.error || ""), /hak akses/i);
    }

    // Validasi status tidak valid ditolak bahkan untuk admin
    const tokenAdmin = signToken({ nip: "198001012010011001", nama: "Admin DOSDM" }, "admin", null);
    const rBadStatus = await callRpc("updatePmkDashboardStatus", [
      tokenAdmin,
      "00000000-0000-0000-0000-000000000001",
      "Status Palsu",
    ]);
    assert.strictEqual(rBadStatus.success, false);
    assert.match(String(rBadStatus.message || rBadStatus.error || ""), /tidak valid/i);
  });

  it("UI ter-sinkron (SidebarNav, view-pmk.html, si-layaka-client.js, activity-log.ts) menyertakan accordion PMK, Dashboard Usulan, ID radio, dan tanpa prompt()/confirm() native di modul PMK", () => {
    const sidebarSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "layout", "SidebarNav.tsx"),
      "utf8"
    );
    assert.match(sidebarSrc, /id="navGroupPmk"/);
    assert.match(sidebarSrc, /id="navSubPmkPengajuan"/);
    assert.match(sidebarSrc, /id="navSubPmkDashboard"/);
    assert.match(sidebarSrc, /href="\/pmk\/dashboard"/);

    const viewPmk = fs.readFileSync(
      path.join(REPO_ROOT, "src", "generated", "views", "view-pmk.html"),
      "utf8"
    );
    assert.match(viewPmk, /id="pmkPanelPengajuan"/);
    assert.match(viewPmk, /id="pmkPanelDashboard"/);
    assert.match(viewPmk, /id="pmkDashKpiGrid"/);
    assert.match(viewPmk, /id="pmkDashSortBy"/);
    assert.match(viewPmk, /id="btnPmkDashTambah"/);
    assert.match(viewPmk, /loadPmkUsulanList\(\)/);

    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    assert.match(clientJs, /id="radio_usulan_pmk"/);
    assert.match(clientJs, /id="radio_usulan_pg"/);
    assert.match(clientJs, /function switchPmkTab\(/);
    assert.match(clientJs, /function loadPmkDashboard\(/);
    assert.match(clientJs, /function bukaModalTambahPmkDashboard\(/);
    assert.match(clientJs, /function renderPmkDashboardPersonalTracker_\(/);

    const pmkClientStart = clientJs.indexOf("function bukaModalSyaratPmk()");
    const pmkClientEnd = clientJs.indexOf("function loadUploadSkPensiunList()", pmkClientStart);
    assert.ok(pmkClientStart > 0 && pmkClientEnd > pmkClientStart);
    const pmkClientSlice = clientJs.slice(pmkClientStart, pmkClientEnd);
    assert.ok(!/\bprompt\(|\bconfirm\(/.test(pmkClientSlice), "Modul PMK tidak boleh memakai prompt()/confirm() native");

    const logSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"),
      "utf8"
    );
    assert.match(logSrc, /createPmkDashboardManual:/);
    assert.match(logSrc, /updatePmkDashboardStatus:/);
    assert.match(logSrc, /deletePmkDashboardManual:/);
  });
});
