"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const bulkMod = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "kontrak-review-bulk.js"));
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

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
    hasAllRequiredFinalBerkasApproved: (row) =>
      Boolean(
        row.pas_foto_approved &&
        row.ktp_approved &&
        row.kk_approved &&
        row.ijazah_transkrip_approved &&
        row.keterangan_sehat_approved &&
        row.surat_pengantar_approved
      ),
    getRejectedInitialAttachments: (row) => {
      const bData = parseJsonObjectSafe(row && row.berkas_kelengkapan_data);
      const notes = bData.lampiran_awal_catatan || {};
      return Object.entries(notes)
        .filter(([k, r]) => String(r || "").trim() && !row[k + "_approved"])
        .map(([key, reason]) => ({ key, reason }));
    },
  };
}

function makeFullFinalUrls(extra = {}) {
  return Object.assign(
    {
      pas_foto_url: "https://drive.google.com/file/d/pf/view",
      ktp_url: "https://drive.google.com/file/d/ktp/view",
      kk_url: "https://drive.google.com/file/d/kk/view",
      ijazah_transkrip_url: "https://drive.google.com/file/d/ijz/view",
      keterangan_sehat_url: "https://drive.google.com/file/d/ks/view",
      surat_pengantar_url: "https://drive.google.com/file/d/sp/view",
    },
    extra
  );
}

function createMockDb(initialState = {}) {
  const state = {
    usulan_kontrak: (initialState.usulan_kontrak || []).map((r) => ({ ...r })),
    updates: [],
  };
  function makeBuilder(table) {
    const filters = [];
    let pendingUpdate = null;
    const matchRows = () =>
      (state[table] || []).filter((row) =>
        filters.every(([op, col, val]) => (op === "eq" ? String(row[col] ?? "") === String(val ?? "") : true))
      );
    const exec = async (singleMode) => {
      if (pendingUpdate) {
        const matched = matchRows();
        matched.forEach((r) => Object.assign(r, pendingUpdate));
        state.updates.push({ table, patch: { ...pendingUpdate }, count: matched.length });
        return { data: singleMode ? matched[0] || null : matched, error: null };
      }
      const rows = matchRows();
      return { data: singleMode ? rows[0] || null : rows, error: null };
    };
    const builder = {
      select() { return builder; },
      eq(col, val) { filters.push(["eq", col, val]); return builder; },
      update(patch) { pendingUpdate = patch; return builder; },
      maybeSingle() { return exec(true); },
      single() { return exec(true); },
      then(resolve, reject) { return exec(false).then(resolve, reject); },
    };
    return builder;
  }
  return { state, db: { from: (t) => makeBuilder(t) } };
}

describe("Kontrak Bulk UX (Pending Popup, Stage 4 Gelombang, Toggle Panel) & Konfirmasi Generate Pengusul", () => {
  const helpers = makeHelpers();

  it("1) Tahap 1 & Tahap 4 mengembalikan daftar pendingItems (nama, nip, unit, pendingLabels) untuk pop-up validasi cepat", () => {
    const rows = [
      {
        id: "s1-pending",
        nip: "199001012020011001",
        nama: "Andi Pratama",
        unit: "Fakultas Teknik",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        status: "validated_by_admin",
        surat_lamaran_url: "https://drive.google.com/file/d/sl/view",
        hasil_kerja_url: "https://drive.google.com/file/d/hk/view",
        ...makeFullFinalUrls(),
      },
      {
        id: "s1-done",
        nip: "199001012020011002",
        nama: "Budi Santoso",
        unit: "Fakultas Hukum",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        status: "validated_by_admin",
        surat_lamaran_url: "https://drive.google.com/file/d/sl2/view",
        surat_lamaran_approved: true,
        hasil_kerja_url: "https://drive.google.com/file/d/hk2/view",
        hasil_kerja_approved: true,
      },
    ];

    const st = bulkMod.computeBulkStageStatus(rows, { tahun: "2026" }, true, helpers);
    assert.ok(Array.isArray(st.stage1.pendingItems), "stage1.pendingItems harus berupa array");
    assert.equal(st.stage1.pendingItems.length, 1);
    assert.equal(st.stage1.pendingItems[0].id, "s1-pending");
    assert.equal(st.stage1.pendingItems[0].nama, "Andi Pratama");
    assert.equal(st.stage1.pendingItems[0].unit, "Fakultas Teknik");
    assert.deepEqual(st.stage1.pendingItems[0].pendingKeys, ["surat_lamaran", "hasil_kerja"]);

    assert.ok(Array.isArray(st.stage4.pendingItems), "stage4.pendingItems harus berupa array");
    assert.equal(st.stage4.pendingItems.length, 1);
    assert.equal(st.stage4.pendingItems[0].id, "s1-pending");
    assert.equal(st.stage4.pendingItems[0].pendingFileCount, 6);
  });

  it("2) Tahap 4 aktif per gelombang tanpa menunggu semua pengusul mengisi, namun tetap menolak/melewati pengusul yang berkas wajibnya belum lengkap", () => {
    const rowComplete = {
      id: "wave-ok",
      nip: "1001",
      nama: "Lengkap Satu",
      unit: "DOSDM",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      ...makeFullFinalUrls(),
    };
    const rowPartial = {
      id: "wave-partial",
      nip: "1002",
      nama: "Baru Separuh",
      unit: "DOSDM",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      pas_foto_url: "https://drive.google.com/file/d/pf/view",
      ktp_url: "https://drive.google.com/file/d/ktp/view",
    };
    const rowEmpty = {
      id: "wave-empty",
      nip: "1003",
      nama: "Belum Upload",
      unit: "DOSDM",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
    };
    const rowRejectedInit = {
      id: "wave-rej-init",
      nip: "1004",
      nama: "Lampiran Awal Ditolak",
      unit: "DOSDM",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      surat_lamaran_url: "https://drive.google.com/file/d/sl/view",
      berkas_kelengkapan_data: { lampiran_awal_catatan: { surat_lamaran: "Buram" } },
      ...makeFullFinalUrls(),
    };

    const st = bulkMod.computeBulkStageStatus(
      [rowComplete, rowPartial, rowEmpty, rowRejectedInit],
      { tahun: "2026" },
      true,
      helpers
    );

    // Meski 2 pengusul belum lengkap, gelombang 1 yang lengkap (wave-ok) langsung bisa divalidasi!
    assert.equal(st.stage4.canExecute, true);
    assert.equal(st.stage4.belumMengisiCount, 2);
    assert.equal(st.stage4.eligibleApproveCount, 1);
    assert.equal(st.stage4.pendingItems.length, 1);
    assert.equal(st.stage4.pendingItems[0].id, "wave-ok");

    // Yang baru upload sebagian & yang lampiran awalnya ditolak WAJIB dilewati buildStage4RowPatch
    assert.ok(bulkMod.buildStage4RowPatch(rowComplete, true, "ADMIN1", helpers));
    assert.equal(bulkMod.buildStage4RowPatch(rowPartial, true, "ADMIN1", helpers), null);
    assert.equal(bulkMod.buildStage4RowPatch(rowEmpty, true, "ADMIN1", helpers), null);
    assert.equal(bulkMod.buildStage4RowPatch(rowRejectedInit, true, "ADMIN1", helpers), null);
  });

  it("3) RPC setKonfirmasiGenerateKontrakUser menegakkan anti-IDOR, wajib sudah generate, menyimpan di form_data, dan tidak mengunci generate ulang", async () => {
    const internals = rpcHandler._internals;
    assert.equal(typeof internals.hasPengusulKonfirmasiGenerate, "function");
    assert.equal(typeof internals.applySetKonfirmasiGenerateKontrakUser, "function");

    const rowNotGenerated = {
      id: "u-nogen",
      nip: "H.7.199501012022011001",
      status: "validated_by_admin",
      perjanjian_dibuat: false,
      form_data: { alamat: "Semarang" },
    };
    const rowGenerated = {
      id: "u-gen",
      nip: "H.7.199501012022011001",
      status: "Selesai",
      perjanjian_dibuat: true,
      form_data: { alamat: "Semarang", periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027" },
    };

    const mock = createMockDb({ usulan_kontrak: [rowNotGenerated, rowGenerated] });

    // Anti-IDOR: pengusul lain tidak boleh mencentang milik orang lain
    const otherUser = { nip: "H.7.199901012023011099", nama: "Orang Lain", role: "normal" };
    const idorRes = await internals.applySetKonfirmasiGenerateKontrakUser(mock.db, otherUser, "u-gen", true);
    assert.equal(idorRes.success, false);
    assert.match(idorRes.message, /izin|milik|akses/i);

    // Pemilik mencoba centang sebelum dokumen pernah digenerate -> ditolak
    const owner = { nip: "H.7.199501012022011001", nama: "Slamet", role: "normal" };
    const preGenRes = await internals.applySetKonfirmasiGenerateKontrakUser(mock.db, owner, "u-nogen", true);
    assert.equal(preGenRes.success, false);
    assert.match(preGenRes.message, /generate/i);

    // Pemilik mencentang setelah generate -> sukses, tersimpan di form_data tanpa menghapus periode/alamat
    const okRes = await internals.applySetKonfirmasiGenerateKontrakUser(mock.db, owner, "u-gen", true);
    assert.equal(okRes.success, true);
    assert.equal(okRes.pengusul_konfirmasi_generate, true);
    assert.ok(okRes.pengusul_konfirmasi_generate_at);
    assert.equal(internals.hasPengusulKonfirmasiGenerate(mock.state.usulan_kontrak[1]), true);
    assert.equal(mock.state.usulan_kontrak[1].form_data.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");
    assert.equal(mock.state.usulan_kontrak[1].form_data.alamat, "Semarang");
  });

  it("4) UI, CSS, generated files, dan Activity Log memuat toggle Aksi Massal, pop-up daftar pending + validasi, toggle Sudah Generate Dokumen, dan status Opsi 1A", () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");
    const viewKontrak = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const modals = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    const genJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const genCss = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    const activityLog = fs.readFileSync(path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"), "utf8");

    // Toggle Panel Aksi Massal (Lampiran 3)
    assert.match(html, /id="btnToggleKontrakBulkPanel"[^>]*aria-expanded="false"[^>]*aria-controls="kontrakReviewBulkBody"/);
    assert.match(html, /id="kontrakReviewBulkBody"/);
    assert.match(viewKontrak, /id="btnToggleKontrakBulkPanel"/);
    assert.match(js, /function toggleKontrakReviewBulkPanel\s*\(/);

    // Pop-up Daftar Pending + Validasi per baris (Lampiran 1 & Opsi 2A)
    assert.match(html, /id="kontrakBulkPendingListWrap"/);
    assert.match(html, /id="kontrakBulkPendingSearch"/);
    assert.match(html, /id="kontrakBulkPendingList"/);
    assert.match(modals, /id="kontrakBulkPendingListWrap"/);
    assert.match(js, /function renderKontrakBulkPendingList_\s*\(/);
    assert.match(js, /async function quickValidateKontrakBulkRow\s*\(/);

    // Toggle Sudah Generate Dokumen di Pengusul & Status Opsi 1A di Admin Review (Lampiran 4)
    assert.match(js, /usulan_konfirmasiGenToggle_/);
    assert.match(js, /Sudah Generate Dokumen/);
    assert.match(js, /Direktorat Sumber Daya Manusia/i);
    assert.match(js, /Menunggu Konfirmasi Generate Pengusul/);
    assert.match(js, /async function toggleKonfirmasiGenerateKontrakUser\s*\(/);
    assert.match(genJs, /toggleKonfirmasiGenerateKontrakUser/);

    // CSS Light & Dark Mode
    assert.match(css, /\.kontrak-bulk-toggle-btn\s*\{/);
    assert.match(css, /\.kontrak-bulk-pending-wrap\s*\{/);
    assert.match(css, /\.kontrak-gen-confirm-card\s*\{/);
    assert.match(css, /body\.theme-dark\s+\.kontrak-gen-confirm-card/);
    assert.match(genCss, /\.kontrak-gen-confirm-card\s*\{/);

    // Activity Log
    assert.match(activityLog, /\bsetKonfirmasiGenerateKontrakUser\s*:/);
  });
});
