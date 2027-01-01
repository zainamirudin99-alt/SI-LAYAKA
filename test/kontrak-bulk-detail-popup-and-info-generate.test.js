"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));
const kontrakBulk = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "kontrak-review-bulk.js"));

describe("Bagian A (Mini Pop-up Detail Pending) & Bagian B (Info Generate & Konfirmasi)", () => {
  const {
    buildKontrakReviewInfoDashboardData,
    computeKontrakReviewInfoMetrics,
    getLampiranUrl,
    getRejectedInitialAttachments
  } = rpcHandler._internals;

  it("Bagian A: buildKontrakBulkStageStatus menyertakan pendingFiles (key, label, url) pada Tahap 1 dan Tahap 4", () => {
    const helpers = {
      parseJsonObjectSafe: (v) => (v && typeof v === "object" ? v : {}),
      getLampiranUrl,
      getRejectedInitialAttachments,
      isUsulanKontrakAlurBertahap: () => true,
      hasUsulanEvaluasiSelesai: () => true,
      hasUsulanSkpData: () => true,
      isAdminDirectBuatKontrakRow: () => false,
      resolveUsulanStatusKepegawaian: (u) => u.sub_menu || "Kontrak Penuh Waktu"
    };

    const rowStage1 = {
      id: "u-s1-1",
      nip: "199106010225081031",
      nama: "Albiyadika Musa",
      unit: "Fakultas Kedokteran",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Penuh Waktu",
      status: "submitted_to_atasan",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran1/view",
      surat_lamaran_approved: false,
      hasil_kerja_url: "https://drive.google.com/file/d/hasil1/view",
      hasil_kerja_approved: false
    };

    const rowStage4 = {
      id: "u-s4-1",
      nip: "199508100225011002",
      nama: "Hamy Dwi Kurniawan",
      unit: "Direktorat OSDM",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Penuh Waktu",
      status: "validated_by_admin",
      evaluasi_skor: 20,
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2/view",
      surat_lamaran_approved: true,
      hasil_kerja_url: "https://drive.google.com/file/d/hasil2/view",
      hasil_kerja_approved: true,
      pas_foto_url: "https://drive.google.com/file/d/foto2/view",
      pas_foto_approved: true,
      ktp_url: "https://drive.google.com/file/d/ktp2/view",
      ktp_approved: false,
      kk_url: "https://drive.google.com/file/d/kk2/view",
      kk_approved: false,
      ijazah_transkrip_url: "https://drive.google.com/file/d/ijazah2/view",
      ijazah_transkrip_approved: false,
      keterangan_sehat_url: "https://drive.google.com/file/d/sehat2/view",
      keterangan_sehat_approved: false,
      surat_pengantar_url: "https://drive.google.com/file/d/pengantar2/view",
      surat_pengantar_approved: false
    };

    const status = kontrakBulk.computeBulkStageStatus(
      [rowStage1, rowStage4],
      { tahun: "2026", jenisPegawai: "Semua", statusKepegawaian: "Semua", umur: "Semua" },
      true,
      helpers
    );

    assert.equal(status.stage1.pendingItems.length, 1);
    const s1Item = status.stage1.pendingItems[0];
    assert.ok(Array.isArray(s1Item.pendingFiles), "stage1 pendingFiles harus array");
    assert.equal(s1Item.pendingFiles.length, 2);
    assert.deepEqual(s1Item.pendingFiles[0], {
      key: "surat_lamaran",
      label: "Surat Lamaran",
      url: "https://drive.google.com/file/d/lamaran1/view"
    });
    assert.deepEqual(s1Item.pendingFiles[1], {
      key: "hasil_kerja",
      label: "Hasil Kerja",
      url: "https://drive.google.com/file/d/hasil1/view"
    });

    assert.equal(status.stage4.pendingItems.length, 1);
    const s4Item = status.stage4.pendingItems[0];
    assert.ok(Array.isArray(s4Item.pendingFiles), "stage4 pendingFiles harus array");
    assert.equal(s4Item.pendingFiles.length, 5); // pas_foto sudah approved, 5 sisanya pending
    assert.equal(s4Item.pendingFiles.find(f => f.key === "pas_foto"), undefined);
    assert.equal(s4Item.pendingFiles.find(f => f.key === "ktp")?.url, "https://drive.google.com/file/d/ktp2/view");
    assert.equal(s4Item.pendingFiles.find(f => f.key === "surat_pengantar")?.label, "Surat Pengantar Unit");
  });

  it("Bagian B: buildKontrakReviewInfoDashboardData & computeKontrakReviewInfoMetrics menghitung Sudah Generate, Menunggu Konfirmasi, Sudah Konfirmasi, dan Belum Generate secara akurat", () => {
    const emps = [
      { nip: "1001", nama_lengkap: "Tendik A", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "1002", nama_lengkap: "Tendik B", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "1003", nama_lengkap: "Tendik C", jenis_peg: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu" },
      { nip: "2001", nama_lengkap: "Dosen A", jenis_peg: "Tenaga Dosen", status_kepegawaian: "Kontrak Paruh Waktu" }
    ];

    const usulanRows = [
      // 1. Belum generate (validated_by_admin)
      {
        id: "u1",
        nip: "1001",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Kontrak Penuh Waktu",
        status: "validated_by_admin",
        perjanjian_dibuat: false,
        evaluasi_skor: 20,
        diajukan_oleh_nip: "1001"
      },
      // 2. Sudah generate, menunggu konfirmasi pengusul
      {
        id: "u2",
        nip: "1002",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Kontrak Penuh Waktu",
        status: "contract_generated",
        perjanjian_dibuat: true,
        evaluasi_skor: 19,
        diajukan_oleh_nip: "1002",
        fd_pengusul_konfirmasi_generate: "false"
      },
      // 3. Sudah generate DAN sudah konfirmasi pengusul (via lightSelect flat field)
      {
        id: "u3",
        nip: "1003",
        tahun: "2026",
        layanan: "Kontrak Tendik",
        sub_menu: "Kontrak Penuh Waktu",
        status: "Selesai",
        perjanjian_dibuat: true,
        evaluasi_skor: 21,
        diajukan_oleh_nip: "1003",
        fd_pengusul_konfirmasi_generate: "true"
      },
      // 4. Dosen sudah generate & sudah konfirmasi via form_data
      {
        id: "u4",
        nip: "2001",
        tahun: "2026",
        layanan: "Kontrak Dosen",
        sub_menu: "Kontrak Paruh Waktu",
        status: "Selesai",
        perjanjian_dibuat: true,
        evaluasi_skor: 20,
        diajukan_oleh_nip: "2001",
        form_data: { pengusul_konfirmasi_generate: true }
      }
    ];

    const payload = buildKontrakReviewInfoDashboardData(emps, usulanRows, new Date("2027-01-01T00:00:00Z"));
    const allM = computeKontrakReviewInfoMetrics(payload, { jenisPegawai: "Semua", statusKepegawaian: "Semua", tahun: "2026" });

    assert.equal(allM.jumlahUsulanMasuk, 4);
    assert.equal(allM.usulanSudahGenerate, 3);
    assert.equal(allM.usulanMenungguKonfirmasiGenerate, 1);
    assert.equal(allM.usulanSudahKonfirmasiGenerate, 2);
    assert.equal(allM.usulanBelumGenerate, 1);
    assert.equal(allM.persenSudahGenerate, 75);
    assert.equal(allM.persenSudahKonfirmasi, 50);
    assert.equal(allM.persenMenungguKonfirmasi, 25);

    const tendikM = computeKontrakReviewInfoMetrics(payload, { jenisPegawai: "Tenaga Kependidikan", statusKepegawaian: "Semua", tahun: "2026" });
    assert.equal(tendikM.usulanSudahGenerate, 2);
    assert.equal(tendikM.usulanMenungguKonfirmasiGenerate, 1);
    assert.equal(tendikM.usulanSudahKonfirmasiGenerate, 1);
    assert.equal(tendikM.usulanBelumGenerate, 1);

    const tendikRow = tendikM.breakdownRows.find(r => r.jenis_pegawai === "Tenaga Kependidikan" && r.status_kepegawaian === "Kontrak Penuh Waktu");
    assert.ok(tendikRow);
    assert.equal(tendikRow.sudah_generate, 2);
    assert.equal(tendikRow.menunggu_konfirmasi_generate, 1);
    assert.equal(tendikRow.sudah_konfirmasi_generate, 1);
  });

  it("Bagian B Client VM & Wiring penuh (Mini Pop-up Detail + Desktop/Mobile CSS + Modal Info Generate)", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const modalsHtml = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    const cssSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");

    // Backend lightSelect membawa flag konfirmasi generate
    assert.match(rpcSrc, /fd_pengusul_konfirmasi_generate:form_data->>pengusul_konfirmasi_generate/);

    // Mini pop-up Detail berlapis di atas modal Aksi Massal
    assert.match(modalsHtml, /id="kontrakBulkPendingDetailModal"[^>]*role="dialog"[^>]*aria-modal="true"/);

    // Client functions untuk mini pop-up & preview berlapis
    assert.match(clientJs, /function closeKontrakBulkPendingDetailModal\(/);
    assert.match(clientJs, /function previewKontrakBulkPendingFile\(/);
    assert.match(clientJs, /function openFullDetailFromBulkPendingModal\(/);

    // Modal Info memuat KPI Generate & Konfirmasi
    assert.match(clientJs, /id="kontrakInfoKpiSudahGenerate"/);
    assert.match(clientJs, /id="kontrakInfoKpiMenungguKonfirmasi"/);
    assert.match(clientJs, /id="kontrakInfoKpiSudahKonfirmasi"/);
    assert.match(clientJs, /id="kontrakInfoKpiBelumGenerate"/);

    // CSS Desktop & Mobile untuk Mini Pop-up, Daftar Pending, dan Modal Info
    assert.match(cssSrc, /\.kontrak-bulk-modal-box\.is-pending-wide\b/);
    assert.match(cssSrc, /\.kontrak-bulk-mini-modal-box\b/);
    assert.match(cssSrc, /\.kontrak-info-kpi-group-title\b/);
    assert.match(cssSrc, /\.kontrak-info-progress-segmented\b/);

    // Evaluasi VM client computeKontrakReviewInfoMetricsClient_
    const metricsFnStart = clientJs.indexOf("function computeKontrakReviewInfoMetricsClient_(");
    const metricsFnEnd = clientJs.indexOf("function onKontrakInfoModalKeydown_(", metricsFnStart);
    assert.ok(metricsFnStart > 0 && metricsFnEnd > metricsFnStart);

    const ctx = {};
    vm.runInNewContext(`${clientJs.slice(metricsFnStart, metricsFnEnd)}\nthis.calc = computeKontrakReviewInfoMetricsClient_;`, ctx);
    const res = ctx.calc(
      {
        pegawaiKontrakBuckets: [{ jenis_pegawai: "Tenaga Kependidikan", status_kepegawaian: "Kontrak Penuh Waktu", count: 10 }],
        usulanBuckets: [
          {
            tahun: "2026",
            jenis_pegawai: "Tenaga Kependidikan",
            status_kepegawaian: "Kontrak Penuh Waktu",
            total: 10,
            sudah_dinilai: 10,
            belum_dinilai: 0,
            sudah_generate: 7,
            menunggu_konfirmasi_generate: 3,
            sudah_konfirmasi_generate: 4,
            belum_generate: 3
          }
        ]
      },
      { jenisPegawai: "Semua", statusKepegawaian: "Semua", tahun: "2026" }
    );
    assert.equal(res.usulanSudahGenerate, 7);
    assert.equal(res.usulanMenungguKonfirmasiGenerate, 3);
    assert.equal(res.usulanSudahKonfirmasiGenerate, 4);
    assert.equal(res.usulanBelumGenerate, 3);
    assert.equal(res.persenSudahGenerate, 70);
    assert.equal(res.persenSudahKonfirmasi, 40);
    assert.equal(res.persenMenungguKonfirmasi, 30);
  });
});
