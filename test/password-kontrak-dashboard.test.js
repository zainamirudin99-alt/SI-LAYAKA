const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");

const SRC_ROOT = path.resolve(__dirname, "..", "src");
const REPO_ROOT = path.resolve(__dirname, "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const candidateTs = path.resolve(SRC_ROOT, `${specifier.slice(2)}.ts`);
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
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

const rpcHandler = require("../src/server/legacy-api/rpc.js");
const routes = require("../src/lib/routes.ts");
const passwordMonitor = require("../src/lib/logs/password-monitor.ts");

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };
}

function createPasswordStatusMockDb() {
  const settings = new Map();
  const pwdStatus = new Map();
  return {
    settings,
    pwdStatus,
    from(table) {
      if (table === "system_settings") {
        return {
          select() {
            const state = { keys: null, eqKey: null };
            const q = {
              in(col, vals) {
                if (col === "key") state.keys = vals;
                return q;
              },
              eq(col, val) {
                if (col === "key") state.eqKey = val;
                return q;
              },
              async maybeSingle() {
                const v = state.eqKey ? settings.get(state.eqKey) : null;
                return { data: v ? { key: state.eqKey, value: v.value, tanggal_diubah: v.tanggal_diubah } : null, error: null };
              },
              then(resolve, reject) {
                const out = [];
                for (const k of state.keys || []) {
                  if (settings.has(k)) {
                    const row = settings.get(k);
                    out.push({ key: k, value: row.value, tanggal_diubah: row.tanggal_diubah });
                  }
                }
                return Promise.resolve({ data: out, error: null }).then(resolve, reject);
              },
            };
            return q;
          },
          async upsert(row) {
            settings.set(row.key, { value: row.value, tanggal_diubah: row.tanggal_diubah });
            return { data: [row], error: null };
          },
          delete() {
            return {
              async in(col, vals) {
                if (col === "key") {
                  for (const v of vals) settings.delete(v);
                }
                return { data: null, error: null };
              },
            };
          },
        };
      }
      if (table === "user_password_status") {
        return {
          select() {
            const state = { nips: null };
            const q = {
              in(col, vals) {
                if (col === "nip") state.nips = vals;
                return q;
              },
              then(resolve, reject) {
                const out = [];
                for (const n of state.nips || []) {
                  if (pwdStatus.has(n)) out.push(pwdStatus.get(n));
                }
                return Promise.resolve({ data: out, error: null }).then(resolve, reject);
              },
            };
            return q;
          },
          async upsert(row) {
            pwdStatus.set(row.nip, { ...row });
            return { data: [row], error: null };
          },
          delete() {
            return {
              async in(col, vals) {
                if (col === "nip") {
                  for (const v of vals) pwdStatus.delete(v);
                }
                return { data: null, error: null };
              },
            };
          },
        };
      }
      if (table === "user_roles") {
        return {
          update() {
            return {
              async eq() {
                return { data: [], error: null };
              },
              async in() {
                return { data: [], error: null };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

describe("Pilar 1 — Password Default (Pengecualian PTU & Calon PTU NON ASN H.7.), Status & Notifikasi Wajib", () => {
  it("extractPassword mengambil 8 digit pertama dan mengecualikan H.7. khusus PTU NON ASN & Calon PTU NON ASN tanpa mengubah NIP DB", () => {
    const { extractPassword, isStatusPtuNonAsnPrefixExempt } = rpcHandler._internals;

    // 1. Pegawai PNS / PPPK / Kontrak standar (8 digit pertama, tahan karakter non-angka)
    assert.strictEqual(extractPassword("19850120 201012 1 001", "PNS"), "19850120");
    assert.strictEqual(extractPassword("1990-07-15/2020.01", "PPPK"), "19900715");
    assert.strictEqual(extractPassword("200103310225061024", "Kontrak Penuh Waktu"), "20010331");

    // 2. Pengecualian Pegawai Tetap Undip NON ASN (H.7. dibuang)
    assert.strictEqual(isStatusPtuNonAsnPrefixExempt("Pegawai Tetap Undip NON ASN"), true);
    assert.strictEqual(extractPassword("H.7.199505032024052001", "Pegawai Tetap Undip NON ASN"), "19950503");
    assert.strictEqual(extractPassword("h.7. 19950503.2024052001", "Pegawai Tetap Undip Non-ASN"), "19950503");

    // 3. Pengecualian Calon Pegawai Tetap Undip NON ASN (H.7. dibuang)
    assert.strictEqual(isStatusPtuNonAsnPrefixExempt("Calon Pegawai Tetap Undip NON ASN"), true);
    assert.strictEqual(extractPassword("H.7.199808172025011002", "Calon Pegawai Tetap Undip NON ASN"), "19980817");
    assert.strictEqual(extractPassword("H.7.199808172025011002", "Calon Pegawai Undip Non ASN"), "19980817");

    // 4. Kompatibilitas label legacy 'Pegawai Undip Non ASN' tetap berjalan
    assert.strictEqual(isStatusPtuNonAsnPrefixExempt("Pegawai Undip Non ASN"), true);
    assert.strictEqual(extractPassword("H.7.198705102021042001", "Pegawai Undip Non ASN"), "19870510");

    // 5. Status non-PTU tidak mengecualikan angka 7
    assert.strictEqual(isStatusPtuNonAsnPrefixExempt("PNS"), false);
    assert.strictEqual(isStatusPtuNonAsnPrefixExempt("Tenaga Kontrak Penghargaan"), false);
    assert.strictEqual(extractPassword("H.7.199505032024052001", "PNS"), "71995050");
  });

  it("siklus status password (default -> ganti password -> reset Super Admin) mencatat must_change_password & password_changed_at tanpa plaintext", async () => {
    const {
      getStoredUserPassword,
      saveUserPasswordHash,
      resetUserPasswordToDefault,
      verifyPasswordSecret,
    } = rpcHandler._internals;

    const db = createPasswordStatusMockDb();
    const nip = "H.7.199505032024052001";

    // Awal: pengguna belum pernah mengganti password -> mustChangePassword = true, passwordChangedAt = null
    const initial = await getStoredUserPassword(db, nip, null);
    assert.strictEqual(initial.hasCustomPassword, false);
    assert.strictEqual(initial.mustChangePassword, true);
    assert.strictEqual(initial.passwordChangedAt, null);

    // Ganti password -> hash scrypt tersimpan, must_change_password = false, password_changed_at terisi
    const saved = await saveUserPasswordHash(db, nip, "RahasiaAman#2026", nip);
    assert.strictEqual(saved.ok, true);
    assert.strictEqual(saved.must_change_password, false);
    assert.ok(saved.password_changed_at);
    assert.match(saved.hash, /^scrypt\$/);
    assert.ok(!JSON.stringify([...db.pwdStatus.values()]).includes("RahasiaAman#2026"));

    const afterChange = await getStoredUserPassword(db, nip, null);
    assert.strictEqual(afterChange.hasCustomPassword, true);
    assert.strictEqual(afterChange.mustChangePassword, false);
    assert.ok(afterChange.passwordChangedAt);
    assert.strictEqual(verifyPasswordSecret("RahasiaAman#2026", afterChange.secret), true);
    assert.strictEqual(verifyPasswordSecret("19950503", afterChange.secret), false);

    // Reset ke default oleh Super Admin -> kembali must_change_password = true & password_hash = null
    const resetRes = await resetUserPasswordToDefault(db, nip, "200103310225061024");
    assert.strictEqual(resetRes.ok, true);
    assert.strictEqual(resetRes.must_change_password, true);

    const afterReset = await getStoredUserPassword(db, nip, null);
    assert.strictEqual(afterReset.hasCustomPassword, false);
    assert.strictEqual(afterReset.mustChangePassword, true);
    assert.strictEqual(afterReset.passwordChangedAt, null);
    assert.ok(afterReset.resetAt);
    assert.strictEqual(afterReset.resetBy, "200103310225061024");
  });

  it("notifikasi wajib ganti password tampil saat must_change_password=true, Tutup hanya sementara, dan tombol Ganti Password membuka modal eksisting", () => {
    const modalsHtml = fs.readFileSync(
      path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"),
      "utf8"
    );
    const clientJs = fs.readFileSync(
      path.join(REPO_ROOT, "public", "si-layaka-client.js"),
      "utf8"
    );

    assert.match(modalsHtml, /id="modalWajibGantiPassword"[^>]*role="dialog"[^>]*aria-modal="true"/);
    assert.match(modalsHtml, /Keamanan Akun - Silakan Ganti Password/);
    assert.match(modalsHtml, /Anda masih menggunakan <strong>password default<\/strong>/);
    assert.match(modalsHtml, /id="btnTutupWajibGantiPwd"[^>]*onclick="tutupModalWajibGantiPassword\(\)"/);
    assert.match(modalsHtml, /id="btnLanjutGantiPassword"[^>]*onclick="lanjutKeGantiPasswordDariNotifikasi\(\)"/);

    // Pastikan tombol Tutup hanya menyembunyikan di memori sesi (bukan localStorage/DB) dan reset pada logout
    assert.match(clientJs, /_pwdNoticeDismissedForNip = null;/);
    assert.match(clientJs, /function lanjutKeGantiPasswordDariNotifikasi\(\)[\s\S]{0,400}bukaModalGantiPassword\(\)/);
    assert.match(clientJs, /SESSION\.user\.must_change_password = false;/);
  });
});

describe("Pilar 2 — Submenu Password pada Menu LOG (Strict Super Admin, Anti-Plaintext, Filter/Sort & Audit Reset)", () => {
  it("rute /log/password & /log/aktivitas strictly SUPER_ADMIN_ONLY (admin, user, normal ditolak)", () => {
    const pwdRoute = routes.resolveRouteByPath("/log/password");
    const aktRoute = routes.resolveRouteByPath("/log/aktivitas");
    const rootLogRoute = routes.resolveRouteByPath("/log");

    assert.ok(pwdRoute, "Rute /log/password harus terdaftar");
    assert.strictEqual(pwdRoute.view, "activity-log");
    assert.strictEqual(pwdRoute.subTitle, "Password");
    assert.strictEqual(pwdRoute.subKey, "password");
    assert.strictEqual(pwdRoute.navId, "navSubLogPassword");

    assert.ok(aktRoute, "Rute /log/aktivitas harus terdaftar");
    assert.strictEqual(rootLogRoute.navId, "navActivityLog");

    for (const r of [pwdRoute, aktRoute, rootLogRoute]) {
      assert.strictEqual(routes.canAccessRoute(r, { role: "super_admin" }), true);
      assert.strictEqual(routes.canAccessRoute(r, { role: "admin" }), false);
      assert.strictEqual(routes.canAccessRoute(r, { role: "user" }), false);
      assert.strictEqual(routes.canAccessRoute(r, { role: "normal" }), false);
    }
  });

  it("buildPasswordMonitorRows & filterAndSortPasswordMonitorRows akurat, tanpa duplikat, dan TIDAK PERNAH menyertakan plaintext/hash password", () => {
    const rows = passwordMonitor.buildPasswordMonitorRows({
      employees: [
        { nip: "198001012005011001", nama_lengkap: "Dr. Andi", unit_es_ii: "Fakultas Teknik", status_kepegawaian: "PNS" },
        { nip: "198001012005011001", nama_lengkap: "Dr. Andi Duplikat", unit_es_ii: "Fakultas Teknik", status_kepegawaian: "PNS" },
        { nip: "H.7.199505032024052001", nama_lengkap: "Hikmia", unit_es_ii: "DOSDM", status_kepegawaian: "Pegawai Tetap Undip NON ASN" },
        { nip: "199202022021011002", nama_lengkap: "Budi Santoso", unit_es_ii: "Fakultas Kedokteran", status_kepegawaian: "Kontrak Penuh Waktu" },
      ],
      passwordStatusRows: [
        {
          nip: "198001012005011001",
          password_hash: "scrypt$abc$def",
          must_change_password: false,
          password_changed_at: "2026-12-08T05:00:00.000Z",
        },
        {
          nip: "199202022021011002",
          password_hash: null,
          must_change_password: true,
          password_changed_at: null,
          reset_at: "2026-12-08T06:00:00.000Z",
          reset_by: "200103310225061024",
        },
      ],
      systemSettingRows: [
        {
          key: "USER_PASSWORD_HASH:199505032024052001",
          value: JSON.stringify({ hash: "scrypt$111$222", password_changed_at: "2026-12-08T07:00:00.000Z" }),
        },
      ],
      userRoleRows: [
        { nip: "198001012005011001", role: "admin", custom_password: "scrypt$secret_should_never_leak" },
      ],
    });

    // Deduplikasi 3 pegawai unik
    assert.strictEqual(rows.length, 3);

    // Pastikan TIDAK ada field password/hash yang bocor ke output
    const serialized = JSON.stringify(rows);
    assert.ok(!serialized.includes("scrypt$"), "Hash password tidak boleh ada di output monitoring");
    assert.ok(!serialized.includes("password_hash"), "Field password_hash tidak boleh ada di output");
    assert.ok(!serialized.includes("custom_password"), "Field custom_password tidak boleh ada di output");

    // Default sort: password_changed_at desc -> Hikmia (07:00) lalu Andi (05:00), lalu Budi (null/reset)
    const sorted = passwordMonitor.filterAndSortPasswordMonitorRows(rows, {
      sortBy: "password_changed_at",
      sortDir: "desc",
    });
    assert.strictEqual(sorted.rows[0].nama, "Hikmia");
    assert.strictEqual(sorted.rows[0].status_password, "sudah_diganti");
    assert.strictEqual(sorted.rows[1].nama, "Dr. Andi");
    assert.strictEqual(sorted.rows[2].nama, "Budi Santoso");
    assert.strictEqual(sorted.rows[2].status_password, "direset_ke_default");
    assert.strictEqual(sorted.summary.changedCount, 2);
    assert.strictEqual(sorted.summary.defaultCount, 1);

    // Filter unit kerja + status default
    const filtered = passwordMonitor.filterAndSortPasswordMonitorRows(rows, {
      unit: "Fakultas Kedokteran",
      status: "default",
    });
    assert.strictEqual(filtered.total, 1);
    assert.strictEqual(filtered.rows[0].nip, "199202022021011002");
  });

  it("API /api/logs/passwords & /api/logs/passwords/reset menegakkan RBAC Super Admin, mencatat log audit, dan UI tanpa tombol intip password", () => {
    const listApiSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "app", "api", "logs", "passwords", "route.ts"),
      "utf8"
    );
    const resetApiSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "app", "api", "logs", "passwords", "reset", "route.ts"),
      "utf8"
    );
    const panelSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "logs", "PasswordMonitorPanel.tsx"),
      "utf8"
    );
    const sidebarSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "layout", "SidebarNav.tsx"),
      "utf8"
    );

    assert.match(listApiSrc, /user\.roleNormalized !== "super_admin"/);
    assert.match(listApiSrc, /status: 403/);
    assert.match(resetApiSrc, /user\.roleNormalized !== "super_admin"/);
    assert.match(resetApiSrc, /recordSystemActivity\(db,/);
    assert.match(resetApiSrc, /resource_type:\s*"Reset Password Akun"/);

    // UI tabel memuat 6 kolom inti & tanpa ikon mata pengungkap password
    assert.match(panelSrc, /No\./);
    assert.match(panelSrc, /NIP\/NPPU\/NUPK/);
    assert.match(panelSrc, /Unit Kerja/);
    assert.match(panelSrc, /Status Password/);
    assert.match(panelSrc, /Waktu Perubahan/);
    assert.doesNotMatch(panelSrc, /<Eye\b|EyeOff|showPassword/);

    assert.match(sidebarSrc, /id="navGroupLog"/);
    assert.match(sidebarSrc, /id="navSubLogPassword"/);
    assert.match(sidebarSrc, /href="\/log\/password"/);
  });
});

describe("Pilar 3 — Akses Mandiri Kontrak: Tenaga Kontrak Penghargaan (Dosen & Tendik) & Pengecualian Individual", () => {
  it("Tenaga Kontrak Penghargaan mendukung izin terpisah untuk Dosen dan Tendik, dan override individual selalu memprioritaskan di atas kategori", () => {
    const {
      evaluateKontrakMandiriAccess,
      KONTRAK_PENGHARGAAN_KEY,
      KONTRAK_PENGHARGAAN_DOSEN_KEY,
      KONTRAK_PENGHARGAAN_TENDIK_KEY,
    } = rpcHandler._internals;

    // 1. Kategori Tenaga Kontrak Penghargaan aktif KHUSUS Dosen, nonaktif untuk Tendik
    const catMapDosenOnly = {
      [KONTRAK_PENGHARGAAN_KEY]: true,
      [KONTRAK_PENGHARGAAN_DOSEN_KEY]: true,
      [KONTRAK_PENGHARGAAN_TENDIK_KEY]: false,
      "Kontrak Penuh Waktu": true,
    };

    const dosenPenghargaan = evaluateKontrakMandiriAccess({
      kategori: KONTRAK_PENGHARGAAN_KEY,
      jenisPegawai: "Dosen",
      categoryMap: catMapDosenOnly,
      individualOverride: null,
    });
    assert.strictEqual(dosenPenghargaan.effectiveAllowed, true);
    assert.strictEqual(dosenPenghargaan.accessSource, "category");

    const tendikPenghargaan = evaluateKontrakMandiriAccess({
      kategori: KONTRAK_PENGHARGAAN_KEY,
      jenisPegawai: "Tendik",
      categoryMap: catMapDosenOnly,
      individualOverride: null,
    });
    assert.strictEqual(tendikPenghargaan.effectiveAllowed, false);
    assert.strictEqual(tendikPenghargaan.accessSource, "none");

    // 2. Prioritas Override Individual (Skenario Master Prompt 4.C):
    // Kategori AKTIF -> Pegawai A dicabut individual -> TIDAK punya akses; Pegawai lainnya tetap punya akses!
    const pegawaiARevoked = evaluateKontrakMandiriAccess({
      kategori: "Kontrak Penuh Waktu",
      jenisPegawai: "Tendik",
      categoryMap: catMapDosenOnly,
      individualOverride: "revoke",
    });
    assert.strictEqual(pegawaiARevoked.categoryAllowed, true);
    assert.strictEqual(pegawaiARevoked.effectiveAllowed, false);
    assert.strictEqual(pegawaiARevoked.accessSource, "individual_revoked");

    const pegawaiLainTetapAktif = evaluateKontrakMandiriAccess({
      kategori: "Kontrak Penuh Waktu",
      jenisPegawai: "Tendik",
      categoryMap: catMapDosenOnly,
      individualOverride: null,
    });
    assert.strictEqual(pegawaiLainTetapAktif.effectiveAllowed, true);
    assert.strictEqual(pegawaiLainTetapAktif.accessSource, "category");

    // 3. Kategori NONAKTIF -> Pegawai B diberikan individual -> MEMILIKI akses!
    const pegawaiBGranted = evaluateKontrakMandiriAccess({
      kategori: KONTRAK_PENGHARGAAN_KEY,
      jenisPegawai: "Tendik",
      categoryMap: catMapDosenOnly,
      individualOverride: "grant",
    });
    assert.strictEqual(pegawaiBGranted.categoryAllowed, false);
    assert.strictEqual(pegawaiBGranted.effectiveAllowed, true);
    assert.strictEqual(pegawaiBGranted.accessSource, "individual_granted");
  });

  it("endpoint kelola akses individual menolak role non-admin (normal & user) di sisi server", async () => {
    const { signToken } = rpcHandler._internals;
    const normalToken = signToken({ nip: "199501012020011001", nama: "Pegawai Biasa" }, "normal", null);
    const userToken = signToken({ nip: "198901012015011001", nama: "Operator Unit" }, "user", null);

    for (const method of [
      "getDaftarOverrideAksesKontrak",
      "cariPegawaiAksesKontrak",
      "aturAksesKontrakIndividual",
      "aturAksesKontrakKategori",
    ]) {
      for (const tok of [normalToken, userToken]) {
        const res = createMockRes();
        await rpcHandler(
          {
            method: "POST",
            body: { method, params: [tok, "199501012020011001", "revoke"] },
          },
          res
        );
        assert.strictEqual(res.body?.success, false);
        assert.match(String(res.body?.message || res.body?.error || ""), /tidak memiliki hak akses/i);
      }
    }

    // Pastikan juga endpoint pengajuan kontrak mandiri menegakkan assertKontrakMandiriSelfServiceAllowed di backend
    const rpcSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"),
      "utf8"
    );
    assert.match(rpcSrc, /async ajukanUsulanKontrak\(args\)[\s\S]{0,2000}assertKontrakMandiriSelfServiceAllowed/);
    assert.match(rpcSrc, /async ajukanUsulanKontrakTendik\(args\)[\s\S]{0,1200}assertKontrakMandiriSelfServiceAllowed/);
    assert.match(rpcSrc, /async submitBerkasKelengkapanTendik\(args\)[\s\S]{0,800}assertKontrakMandiriSelfServiceAllowed/);
    assert.match(rpcSrc, /async generatePerjanjianMandiriTendik\(args\)[\s\S]{0,800}assertKontrakMandiriSelfServiceAllowed/);
  });
});

describe("Pilar 4 — Dashboard Komposisi Status Kepegawaian Khusus Pegawai Kontrak (2 Dimensi, Tanpa Duplikasi)", () => {
  it("menghitung distribusi Dosen vs Tendik x 4 jenis kontrak secara akurat, tanpa double counting, dan mempertahankan status lain", () => {
    const { computeDashboardStatusAndKontrakStats } = rpcHandler._internals;

    const sampleEmployees = [
      // Non-kontrak (wajib tetap dipertahankan!)
      { nip: "197001011995011001", jenis_peg: "Dosen", status_kepegawaian: "PNS" },
      { nip: "197502022000032001", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "PPPK" },
      { nip: "H.7.199505032024052001", jenis_peg: "Tendik", status_kepegawaian: "Pegawai Tetap Undip NON ASN" },
      // Kontrak Dosen (4 jenis + 1 duplikat NIP yang harus diabaikan!)
      { nip: "200101010125011001", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "200101010125011001", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu" }, // DUPLIKAT NIP!
      { nip: "200101020125011002", jenis_peg: "Dosen", status_kepegawaian: "Kontrak Paruh Waktu" },
      { nip: "200101030125011003", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Profesional" },
      { nip: "200101040125011004", jenis_peg: "Dosen", status_kepegawaian: "Tenaga Kontrak Penghargaan" },
      // Kontrak Tendik (4 jenis, salah satunya fallback dari usulan_kontrak.sub_menu karena status generik "Kontrak")
      { nip: "200201010225011001", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "200201020225011002", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "200201030225011003", jenis_peg: "Tendik", status_kepegawaian: "Kontrak Paruh Waktu" },
      { nip: "200201040225011004", jenis_peg: "Tendik", status_kepegawaian: "Tenaga Profesional" },
      { nip: "200201050225011005", jenis_peg: "Tendik", status_kepegawaian: "Kontrak" }, // fallback ke Penghargaan via map
    ];

    const latestUsulanMap = {
      "200201050225011005": "Tenaga Kontrak Penghargaan",
    };

    const { jenisPegStats, statusKepStats } = computeDashboardStatusAndKontrakStats(
      sampleEmployees,
      latestUsulanMap
    );

    // Total pegawai unik = 12 (bukan 13 karena duplikat NIP 200101010125011001 dicegah)
    assert.strictEqual(statusKepStats.total, 12);
    assert.strictEqual(jenisPegStats.total, 12);

    // Status non-kontrak tetap utuh
    assert.strictEqual(statusKepStats.breakdown["PNS"], 1);
    assert.strictEqual(statusKepStats.breakdown["PPPK"], 1);
    assert.strictEqual(statusKepStats.breakdown["Pegawai Undip Non ASN"], 1);

    // Matriks 2D Kontrak: Dosen
    const kd = statusKepStats.kontrakDetail;
    assert.strictEqual(kd.matrix.Dosen["Kontrak Penuh Waktu"], 1);
    assert.strictEqual(kd.matrix.Dosen["Kontrak Paruh Waktu"], 1);
    assert.strictEqual(kd.matrix.Dosen["Tenaga Profesional"], 1);
    assert.strictEqual(kd.matrix.Dosen["Tenaga Kontrak Penghargaan"], 1);
    assert.strictEqual(kd.matrix.Dosen.total, 4);

    // Matriks 2D Kontrak: Tendik
    assert.strictEqual(kd.matrix.Tendik["Kontrak Penuh Waktu"], 2);
    assert.strictEqual(kd.matrix.Tendik["Kontrak Paruh Waktu"], 1);
    assert.strictEqual(kd.matrix.Tendik["Tenaga Profesional"], 1);
    assert.strictEqual(kd.matrix.Tendik["Tenaga Kontrak Penghargaan"], 1);
    assert.strictEqual(kd.matrix.Tendik.total, 5);

    // Rekonsiliasi total tanpa double counting
    assert.strictEqual(kd.total, 9);
    assert.strictEqual(kd.matrix.Dosen.total + kd.matrix.Tendik.total, kd.total);
    assert.strictEqual(
      kd.totalsByKontrak["Kontrak Penuh Waktu"] +
        kd.totalsByKontrak["Kontrak Paruh Waktu"] +
        kd.totalsByKontrak["Tenaga Profesional"] +
        kd.totalsByKontrak["Tenaga Kontrak Penghargaan"],
      kd.total
    );
    assert.strictEqual(kd.unclassifiedTotal, 0);
  });

  it("migration SQL bersifat additive, mengaktifkan RLS & deny_public pada kedua tabel baru tanpa perintah destruktif", () => {
    const sqlPath = path.join(
      REPO_ROOT,
      "supabase",
      "migrations",
      "20261208000001_password_status_and_kontrak_overrides.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");

    assert.match(sql, /CREATE TABLE IF NOT EXISTS user_password_status/i);
    assert.match(sql, /must_change_password\s+BOOLEAN/i);
    assert.match(sql, /password_changed_at\s+TIMESTAMPTZ/i);
    assert.match(sql, /ALTER TABLE user_password_status ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /deny_public_user_password_status/i);

    assert.match(sql, /CREATE TABLE IF NOT EXISTS akses_kontrak_mandiri_override/i);
    assert.match(sql, /CHECK \(override_mode IN \('grant', 'revoke'\)\)/i);
    assert.match(sql, /ALTER TABLE akses_kontrak_mandiri_override ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /deny_public_akses_kontrak_mandiri_override/i);

    assert.doesNotMatch(sql, /\bDROP\s+TABLE\b|\bDROP\s+COLUMN\b|\bTRUNCATE\b/i);
  });
});
