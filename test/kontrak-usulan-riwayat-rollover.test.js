"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

describe("Usulan Kontrak Saya: Opsi 1 (Siklus Berjalan) & Riwayat Usulan Anda", () => {
  const {
    isLegacySelfProposalExcludedRow,
    extractKontrakCycleYears,
    isSelfProposalVisibleInRiwayatRow,
    buildUsulanKontrakRiwayatList,
    resolveUsulanKontrakSayaSelection
  } = rpcHandler._internals;

  const pembaruanOnlyCfg = { pembaruan_aktif: true, usulan_baru_aktif: false };

  it("extractKontrakCycleYears membaca tahun usulan serta cakupan tahun TMT/TST dan string periode_kontrak", () => {
    assert.equal(typeof extractKontrakCycleYears, "function");

    const fromCols = extractKontrakCycleYears({
      tahun: "2026",
      tmt_tahun: "2027",
      tst_tahun: "2027"
    });
    assert.equal(fromCols.proposalYear, 2026);
    assert.equal(fromCols.tmtYear, 2027);
    assert.equal(fromCols.tstYear, 2027);
    assert.equal(fromCols.contractCoverageYear, 2027);

    const fromPeriodeStr = extractKontrakCycleYears({
      tahun: "2026",
      periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027"
    });
    assert.equal(fromPeriodeStr.proposalYear, 2026);
    assert.equal(fromPeriodeStr.tmtYear, 2027);
    assert.equal(fromPeriodeStr.tstYear, 2027);
    assert.equal(fromPeriodeStr.contractCoverageYear, 2027);

    const fromFormDataOnly = extractKontrakCycleYears({
      tahun: "2026",
      form_data: { tmt_tahun: "2027", tst_tahun: "2028" }
    });
    assert.equal(fromFormDataOnly.contractCoverageYear, 2028);
  });

  it("Opsi 1: usulan 2026 yang sudah generate dengan periode kontrak 2027 TETAP tampil sebagai default pada 1 Januari 2027", () => {
    const slamet2026Row = {
      id: "usulan-slamet-2026",
      nip: "196503160223041124",
      nama: "Slamet",
      tahun: "2026",
      jenis_usulan: "Pembaruan Kontrak",
      layanan: "Kontrak Tendik",
      sub_menu: "Tenaga Kontrak Penghargaan",
      status: "contract_generated",
      perjanjian_dibuat: true,
      diajukan_oleh_nip: "196503160223041124",
      surat_lamaran_url: "https://drive.google.com/file/d/slamet-lamaran/view",
      evaluasi_skor: 20,
      tmt_bulan: "1",
      tmt_tahun: "2027",
      tst_bulan: "12",
      tst_tahun: "2027",
      periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027"
    };

    // Pada 1 Jan 2027 (belum konfirmasi generate): WAJIB tetap tampil
    assert.equal(
      isLegacySelfProposalExcludedRow(slamet2026Row, pembaruanOnlyCfg, { nowYear: 2027, nowMonth: 1 }),
      false
    );

    // Meski pengusul sudah mencentang "Sudah Generate Dokumen", selama kontrak 2027 masih tahun berjalan tetap tampil
    const confirmedRow = Object.assign({}, slamet2026Row, {
      form_data: { pengusul_konfirmasi_generate: true }
    });
    assert.equal(
      isLegacySelfProposalExcludedRow(confirmedRow, pembaruanOnlyCfg, { nowYear: 2027, nowMonth: 1 }),
      false
    );

    // Saat masuk tahun 2028 (masa kontrak 2027 sudah lewat): tidak lagi menahan form default (pindah ke Riwayat)
    assert.equal(
      isLegacySelfProposalExcludedRow(confirmedRow, pembaruanOnlyCfg, { nowYear: 2028, nowMonth: 1 }),
      true
    );
  });

  it("Opsi 1: usulan tahun sebelumnya tanpa periode TMT/TST yang belum dikonfirmasi generate tetap tampil di masa transisi Q1 (Jan-Mar)", () => {
    const unconfirmedNoPeriod2026 = {
      id: "usulan-noperiod-2026",
      nip: "199508100225011002",
      tahun: "2026",
      jenis_usulan: "Pembaruan Kontrak",
      status: "Selesai",
      perjanjian_dibuat: true,
      diajukan_oleh_nip: "199508100225011002",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2026/view",
      evaluasi_skor: 19,
      form_data: { pengusul_konfirmasi_generate: false }
    };

    // Masa transisi awal tahun (Januari 2027) -> tetap tampil agar pengusul bisa centang toggle konfirmasi
    assert.equal(
      isLegacySelfProposalExcludedRow(unconfirmedNoPeriod2026, pembaruanOnlyCfg, { nowYear: 2027, nowMonth: 1 }),
      false
    );

    // Sudah lewat Q1 (Oktober 2027) dan tanpa periode kontrak 2027 -> tidak lagi menahan form baru
    assert.equal(
      isLegacySelfProposalExcludedRow(unconfirmedNoPeriod2026, pembaruanOnlyCfg, { nowYear: 2027, nowMonth: 10 }),
      true
    );

    // Jika sudah dikonfirmasi generate & tanpa periode 2027 -> tidak menahan form baru
    const confirmedNoPeriod = Object.assign({}, unconfirmedNoPeriod2026, {
      form_data: { pengusul_konfirmasi_generate: true }
    });
    assert.equal(
      isLegacySelfProposalExcludedRow(confirmedNoPeriod, pembaruanOnlyCfg, { nowYear: 2027, nowMonth: 1 }),
      true
    );
  });

  it("Opsi 1 tetap mengecualikan baris Admin Direct Buat Kontrak, _arsip_, dan legacy kosong meski memiliki tmt_tahun 2027", () => {
    assert.equal(
      isLegacySelfProposalExcludedRow(
        {
          id: "admin-direct-1",
          nip: "200301210226091029",
          tahun: "2026",
          tmt_tahun: "2027",
          tst_tahun: "2027",
          status: "Selesai",
          perjanjian_dibuat: true,
          diajukan_oleh_nip: "198001012005011001",
          diproses_oleh_nip: "198001012005011001"
        },
        pembaruanOnlyCfg,
        { nowYear: 2027, nowMonth: 1 }
      ),
      true
    );

    assert.equal(
      isLegacySelfProposalExcludedRow(
        {
          id: "hollow-legacy-1",
          nip: "200301210226091029",
          tahun: "2026",
          tmt_tahun: "2027",
          tst_tahun: "2027",
          jenis_usulan: "Baru",
          status: "Selesai",
          perjanjian_dibuat: true,
          diajukan_oleh_nip: "200301210226091029"
        },
        pembaruanOnlyCfg,
        { nowYear: 2027, nowMonth: 1 }
      ),
      true
    );
  });

  it("isSelfProposalVisibleInRiwayatRow & buildUsulanKontrakRiwayatList menampilkan seluruh usulan mandiri sah lintas tahun tanpa membocorkan base64 TTD", () => {
    assert.equal(typeof isSelfProposalVisibleInRiwayatRow, "function");
    assert.equal(typeof buildUsulanKontrakRiwayatList, "function");

    const rows = [
      {
        id: "u-2026",
        nip: "196503160223041124",
        tahun: "2026",
        jenis_usulan: "Pembaruan Kontrak",
        layanan: "Kontrak Tendik",
        sub_menu: "Tenaga Kontrak Penghargaan",
        status: "contract_generated",
        perjanjian_dibuat: true,
        periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027",
        tmt_tahun: "2027",
        tst_tahun: "2027",
        tanggal_diajukan: "2026-12-10T03:00:00.000Z",
        diajukan_oleh_nip: "196503160223041124",
        surat_lamaran_url: "https://drive.google.com/file/d/lamaran2026/view",
        ttd_pegawai: "data:image/png;base64,SECRET_SIG_2026",
        form_data: { pengusul_konfirmasi_generate: false }
      },
      {
        id: "u-2025",
        nip: "196503160223041124",
        tahun: "2025",
        jenis_usulan: "Pembaruan Kontrak",
        layanan: "Kontrak Tendik",
        sub_menu: "Tenaga Kontrak Penghargaan",
        status: "Selesai",
        perjanjian_dibuat: true,
        periode_kontrak: "2 Januari 2026 s.d 31 Desember 2026",
        tmt_tahun: "2026",
        tst_tahun: "2026",
        tanggal_diajukan: "2025-12-08T03:00:00.000Z",
        diajukan_oleh_nip: "196503160223041124",
        surat_lamaran_url: "https://drive.google.com/file/d/lamaran2025/view",
        form_data: { pengusul_konfirmasi_generate: true }
      },
      {
        id: "u-admin-direct",
        nip: "196503160223041124",
        tahun: "2024",
        status: "Selesai",
        perjanjian_dibuat: true,
        diajukan_oleh_nip: "198001012005011001",
        diproses_oleh_nip: "198001012005011001"
      },
      {
        id: "u-archived",
        nip: "196503160223041124",
        tahun: "2025_arsip_abcd1234",
        status: "Selesai",
        diajukan_oleh_nip: "196503160223041124"
      },
      {
        id: "u-hollow",
        nip: "196503160223041124",
        tahun: "2024",
        jenis_usulan: "Baru",
        status: "Selesai",
        perjanjian_dibuat: true,
        diajukan_oleh_nip: "196503160223041124"
      }
    ];

    const list = buildUsulanKontrakRiwayatList(rows, { selectedId: "u-2025", defaultActiveId: "u-2026" });
    assert.equal(list.length, 2);
    assert.deepEqual(list.map(x => x.id), ["u-2026", "u-2025"]);
    assert.equal(list[0].is_default_active, true);
    assert.equal(list[0].is_selected, false);
    assert.equal(list[0].pengusul_konfirmasi_generate, false);
    assert.equal(list[1].is_selected, true);
    assert.equal(list[1].pengusul_konfirmasi_generate, true);
    assert.equal(list[0].ttd_pegawai, undefined);
    assert.equal(list[0].evaluasi_data, undefined);
  });

  it("resolveUsulanKontrakSayaSelection memilih usulan aktif default, mendukung pilih riwayat, dan menolak ID asing", () => {
    assert.equal(typeof resolveUsulanKontrakSayaSelection, "function");

    const row2026 = {
      id: "u-2026",
      nip: "196503160223041124",
      tahun: "2026",
      jenis_usulan: "Pembaruan Kontrak",
      status: "contract_generated",
      perjanjian_dibuat: true,
      tmt_tahun: "2027",
      tst_tahun: "2027",
      diajukan_oleh_nip: "196503160223041124",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2026/view"
    };
    const row2025 = {
      id: "u-2025",
      nip: "196503160223041124",
      tahun: "2025",
      jenis_usulan: "Pembaruan Kontrak",
      status: "Selesai",
      perjanjian_dibuat: true,
      tmt_tahun: "2026",
      tst_tahun: "2026",
      diajukan_oleh_nip: "196503160223041124",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2025/view",
      form_data: { pengusul_konfirmasi_generate: true }
    };

    // Default pada Jan 2027 -> otomatis pilih u-2026 dan riwayat berisi 2 item
    const defRes = resolveUsulanKontrakSayaSelection([row2026, row2025], pembaruanOnlyCfg, {
      nowYear: 2027,
      nowMonth: 1
    });
    assert.equal(defRes.selectedRow?.id, "u-2026");
    assert.equal(defRes.defaultActiveRow?.id, "u-2026");
    assert.equal(defRes.riwayat.length, 2);

    // Pengusul klik riwayat u-2025 -> membuka u-2025
    const pickOld = resolveUsulanKontrakSayaSelection([row2026, row2025], pembaruanOnlyCfg, {
      selectedUsulanId: "u-2025",
      nowYear: 2027,
      nowMonth: 1
    });
    assert.equal(pickOld.selectedRow?.id, "u-2025");
    assert.equal(pickOld.riwayat.find(x => x.id === "u-2025")?.is_selected, true);

    // ID asing (bukan milik NIP ini) -> diabaikan, jatuh ke defaultActiveRow
    const foreignPick = resolveUsulanKontrakSayaSelection([row2026, row2025], pembaruanOnlyCfg, {
      selectedUsulanId: "id-pegawai-lain",
      nowYear: 2027,
      nowMonth: 1
    });
    assert.equal(foreignPick.selectedRow?.id, "u-2026");

    // Jika hanya ada u-2025 di tahun 2027 tanpa selectedUsulanId -> selectedRow null (buka form baru), tapi riwayat tetap berisi u-2025!
    const onlyOld = resolveUsulanKontrakSayaSelection([row2025], pembaruanOnlyCfg, {
      nowYear: 2027,
      nowMonth: 1
    });
    assert.equal(onlyOld.selectedRow, null);
    assert.equal(onlyOld.riwayat.length, 1);
    assert.equal(onlyOld.riwayat[0].id, "u-2025");

    // Klik riwayat u-2025 saat defaultActiveRow null -> tetap bisa dibuka!
    const onlyOldPicked = resolveUsulanKontrakSayaSelection([row2025], pembaruanOnlyCfg, {
      selectedUsulanId: "u-2025",
      nowYear: 2027,
      nowMonth: 1
    });
    assert.equal(onlyOldPicked.selectedRow?.id, "u-2025");
  });

  it("wiring backend, HTML, CSS, dan client bundle terpasang untuk panel Riwayat Usulan Anda", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");
    const cssSrc = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const clientSrc = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");

    assert.match(rpcSrc, /async getUsulanKontrakSaya\(args\)[\s\S]{0,400}selectedUsulanId/);
    assert.match(rpcSrc, /resolveUsulanKontrakSayaSelection/);
    assert.match(indexSrc, /id="kontrakUserRiwayatPanel"/);
    assert.match(cssSrc, /\.kontrak-riwayat-panel\b/);
    assert.match(cssSrc, /body\.theme-dark\s+\.kontrak-riwayat-panel\b/);
    assert.match(clientSrc, /function renderUsulanKontrakRiwayatPanel_/);
    assert.match(clientSrc, /function selectUsulanKontrakRiwayat\(/);
    assert.match(clientSrc, /generateKontrakUserSelf[\s\S]{0,2200}loadUsulanKontrakSaya\(\{\s*force:\s*true,\s*usulanId\s*\}\)/);
  });
});
