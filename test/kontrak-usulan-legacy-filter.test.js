"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

describe("Filter Data Legacy Usulan Kontrak Saya & Reset Form Pengajuan Pembaruan", () => {
  const {
    isAdminDirectBuatKontrakRow,
    isLegacySelfProposalExcludedRow,
    isKontrakReviewUsulanForTahun,
    buildKontrakReviewExportRows
  } = rpcHandler._internals;

  it("isAdminDirectBuatKontrakRow menandai baris Buat Kontrak Admin & baris _arsip_, tetapi mempertahankan usulan mandiri / operator aktif", () => {
    // Admin direct Buat Kontrak
    assert.equal(
      isAdminDirectBuatKontrakRow({
        nip: "200301210226091029",
        tahun: "2026",
        status: "Selesai",
        diajukan_oleh_nip: "198001012005011001",
        diproses_oleh_nip: "198001012005011001"
      }),
      true
    );

    // Baris legacy yang diarsipkan secara non-destruktif
    assert.equal(
      isAdminDirectBuatKontrakRow({
        nip: "200301210226091029",
        tahun: "2026_arsip_ab12cd34",
        status: "Selesai",
        diajukan_oleh_nip: "200301210226091029"
      }),
      true
    );

    // Usulan mandiri aktif pegawai
    assert.equal(
      isAdminDirectBuatKontrakRow({
        nip: "200301210226091029",
        tahun: "2026",
        status: "submitted_to_atasan",
        diajukan_oleh_nip: "200301210226091029",
        nama_pengaju: "Ardian Purbo Pangestu, S.Tr.Ak."
      }),
      false
    );

    // Usulan aktif diajukan Operator Unit (belum Selesai, punya nama_pengaju, belum diproses oleh operator sendiri)
    assert.equal(
      isAdminDirectBuatKontrakRow({
        nip: "200301210226091029",
        tahun: "2026",
        status: "submitted_to_atasan",
        diajukan_oleh_nip: "199001012015011001",
        diproses_oleh_nip: null,
        nama_pengaju: "Operator Fakultas"
      }),
      false
    );
  });

  it("isLegacySelfProposalExcludedRow mengecualikan kasus Ardian (Baru + Selesai + tanpa lampiran/evaluasi) agar langsung tampil form bersih", () => {
    const ardianLegacyRow = {
      id: "legacy-ardian-1",
      nip: "200301210226091029",
      nama: "Ardian Purbo Pangestu, S.Tr.Ak.",
      tahun: "2026",
      jenis_usulan: "Baru",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Paruh Waktu",
      status: "Selesai",
      perjanjian_dibuat: true,
      tanggal_diajukan: "2026-09-04T02:00:00.000Z",
      diajukan_oleh_nip: "200301210226091029",
      nama_pengaju: "Ardian Purbo Pangestu, S.Tr.Ak."
    };

    assert.equal(
      isLegacySelfProposalExcludedRow(
        ardianLegacyRow,
        { pembaruan_aktif: true, usulan_baru_aktif: true },
        { nowYear: 2026 }
      ),
      true
    );

    // Juga mengecualikan baris historis Selesai tanpa lampiran/evaluasi meski jenis_usulan kosong/Pembaruan
    assert.equal(
      isLegacySelfProposalExcludedRow(
        Object.assign({}, ardianLegacyRow, { jenis_usulan: "Pembaruan Kontrak" }),
        { pembaruan_aktif: true, usulan_baru_aktif: true },
        { nowYear: 2026 }
      ),
      true
    );
  });

  it("isLegacySelfProposalExcludedRow mengecualikan baris Baru Selesai saat Admin hanya mengaktifkan Pembaruan Kontrak", () => {
    const completedBaruWithDocs = {
      id: "baru-with-docs",
      nip: "200301210226091029",
      tahun: "2026",
      jenis_usulan: "Baru",
      status: "Selesai",
      perjanjian_dibuat: true,
      diajukan_oleh_nip: "200301210226091029",
      surat_lamaran_url: "https://drive.google.com/file/d/abc123/view"
    };

    // Ketika hanya Pembaruan Kontrak aktif -> dikecualikan agar tidak memblokir form pembaruan
    assert.equal(
      isLegacySelfProposalExcludedRow(
        completedBaruWithDocs,
        { pembaruan_aktif: true, usulan_baru_aktif: false },
        { nowYear: 2026 }
      ),
      true
    );

    // Ketika Usulan Baru & Pembaruan keduanya aktif dan baris Baru tahun berjalan punya lampiran -> tetap tampil
    assert.equal(
      isLegacySelfProposalExcludedRow(
        completedBaruWithDocs,
        { pembaruan_aktif: true, usulan_baru_aktif: true },
        { nowYear: 2026 }
      ),
      false
    );
  });

  it("isLegacySelfProposalExcludedRow mengecualikan baris Selesai dari tahun sebelumnya (< tahun berjalan)", () => {
    const lastYearCompleted = {
      id: "pembaruan-2025",
      nip: "199508100225011002",
      tahun: "2025",
      jenis_usulan: "Pembaruan Kontrak",
      status: "contract_generated",
      perjanjian_dibuat: true,
      diajukan_oleh_nip: "199508100225011002",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2025/view",
      hasil_kerja_url: "https://drive.google.com/file/d/hasil2025/view",
      evaluasi_skor: 19
    };

    assert.equal(
      isLegacySelfProposalExcludedRow(
        lastYearCompleted,
        { pembaruan_aktif: true, usulan_baru_aktif: false },
        { nowYear: 2026 }
      ),
      true
    );
  });

  it("isLegacySelfProposalExcludedRow TETAP mempertahankan usulan aktif dan pembaruan tahun berjalan yang sah", () => {
    const cfg = { pembaruan_aktif: true, usulan_baru_aktif: false };

    // Usulan sedang berjalan (belum selesai)
    for (const status of ["Diajukan", "submitted_to_atasan", "koreksi_atasan", "validated_by_atasan", "validated_by_admin", "Disetujui"]) {
      assert.equal(
        isLegacySelfProposalExcludedRow(
          {
            id: `active-${status}`,
            nip: "199508100225011002",
            tahun: "2026",
            jenis_usulan: "Pembaruan Kontrak",
            status,
            diajukan_oleh_nip: "199508100225011002",
            surat_lamaran_url: "https://drive.google.com/file/d/abc/view"
          },
          cfg,
          { nowYear: 2026 }
        ),
        false,
        `Status aktif ${status} harus tetap tampil`
      );
    }

    // Pembaruan Kontrak tahun berjalan yang baru selesai dibuat mandiri (punya lampiran & evaluasi)
    assert.equal(
      isLegacySelfProposalExcludedRow(
        {
          id: "current-year-completed",
          nip: "199508100225011002",
          tahun: "2026",
          jenis_usulan: "Pembaruan Kontrak",
          status: "contract_generated",
          perjanjian_dibuat: true,
          diajukan_oleh_nip: "199508100225011002",
          surat_lamaran_url: "https://drive.google.com/file/d/abc/view",
          evaluasi_skor: 20
        },
        cfg,
        { nowYear: 2026 }
      ),
      false
    );
  });

  it("baris _arsip_ tidak muncul di Review Usulan Unit maupun hasil ekspor Excel/Spreadsheet", () => {
    const archivedRow = {
      id: "arch-1",
      nip: "200301210226091029",
      nama: "Ardian Purbo Pangestu, S.Tr.Ak.",
      unit: "Fakultas Ekonomika dan Bisnis",
      tahun: "2026_arsip_legacy01",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Paruh Waktu",
      status: "Selesai",
      diajukan_oleh_nip: "200301210226091029"
    };
    const activeRow = {
      id: "active-1",
      nip: "200301210226091029",
      nama: "Ardian Purbo Pangestu, S.Tr.Ak.",
      unit: "Fakultas Ekonomika dan Bisnis",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Paruh Waktu",
      status: "submitted_to_atasan",
      diajukan_oleh_nip: "200301210226091029",
      atasan_nama: "Atasan Uji"
    };

    assert.equal(isKontrakReviewUsulanForTahun(archivedRow, "2026"), false);
    assert.equal(isKontrakReviewUsulanForTahun(activeRow, "2026"), true);

    const exportRows = buildKontrakReviewExportRows([archivedRow, activeRow], new Map(), new Map(), { tahun: "2026" });
    assert.equal(exportRows.length, 1);
    assert.equal(exportRows[0].nip, "200301210226091029");
    assert.equal(exportRows[0].status_penilaian, "Belum Dinilai");
  });

  it("wiring rpc.js & public/si-layaka-client.js terpasang lengkap (filter legacy, arsip non-destruktif, reset form & reload paksa)", () => {
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");
    const clientSrc = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");

    // Backend wiring
    assert.match(rpcSrc, /async getUsulanKontrakSaya[\s\S]{0,900}\.limit\(20\)[\s\S]{0,600}isLegacySelfProposalExcludedRow/);
    assert.match(rpcSrc, /ajukanUsulanKontrak[\s\S]{0,4500}isLegacySelfProposalExcludedRow[\s\S]{0,300}_arsip_/);
    assert.match(rpcSrc, /ajukanUsulanKontrakTendik[\s\S]{0,4500}isLegacySelfProposalExcludedRow[\s\S]{0,300}_arsip_/);

    // Client wiring (hasil sync-ui)
    assert.match(clientSrc, /function resetKontrakUserFormInputs_\(\)/);
    assert.match(clientSrc, /async function openKontrakUserNewForm\(\)[\s\S]{0,350}resetKontrakUserFormInputs_\(\)/);
    assert.match(clientSrc, /if \(!res\.usulan\) \{[\s\S]{0,180}resetKontrakUserFormInputs_\(\)/);
    assert.match(clientSrc, /resetKontrakUserFormInputs_\(\);[\s\S]{0,320}loadUsulanKontrakSaya\(\{ force: true \}\)/);
  });
});
