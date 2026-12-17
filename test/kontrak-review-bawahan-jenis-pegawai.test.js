"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

describe("Review Usulan Bawahan — Jenis Pegawai Akurat (Dosen vs Tenaga Kependidikan)", () => {
  const { classifyKontrakJenisPegawai, formatKontrakAtasanReviewItem } = rpcHandler._internals;

  it("formatKontrakAtasanReviewItem mengembalikan jenis_pegawai Dosen & layanan/sub_menu untuk usulan Dosen", () => {
    const widyaRow = {
      id: "u-widya-1",
      nip: "199606230126072009",
      nama: "Widya Nandini",
      unit: "Fakultas Ekonomika dan Bisnis",
      tahun: "2026",
      status: "validated_by_atasan",
      layanan: "Kontrak Dosen",
      sub_menu: "Kontrak Penuh Waktu",
      tanggal_diajukan: "2026-12-17T02:00:00.000Z",
      form_data: { jenis_pegawai: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu" }
    };

    const item = formatKontrakAtasanReviewItem(widyaRow, { jenis_peg: "Dosen", status_kepegawaian: "Kontrak Penuh Waktu" }, "18 Desember 2026");
    assert.equal(item.jenis_pegawai, "Dosen");
    assert.equal(item.layanan, "Kontrak Dosen");
    assert.equal(item.sub_menu, "Kontrak Penuh Waktu");
    assert.equal(item.status_kepegawaian, "Kontrak Penuh Waktu");

    // Fallback ke data_utama.jenis_peg bila layanan/form_data belum mencantumkan Dosen
    const fromEmpMetaOnly = formatKontrakAtasanReviewItem(
      {
        id: "u-dosen-meta",
        nip: "199606230126072009",
        nama: "Widya Nandini",
        unit: "Fakultas Ekonomika dan Bisnis",
        status: "submitted_to_atasan",
        form_data: {}
      },
      { jenis_peg: "Tenaga Dosen", status_kepegawaian: "Tenaga Profesional" },
      "18 Desember 2026"
    );
    assert.equal(fromEmpMetaOnly.jenis_pegawai, "Dosen");
    assert.equal(fromEmpMetaOnly.layanan, "Kontrak Dosen");
    assert.equal(fromEmpMetaOnly.sub_menu, "Tenaga Profesional");
  });

  it("formatKontrakAtasanReviewItem & classifyKontrakJenisPegawai akurat untuk Tenaga Kependidikan dan tidak salah deteksi 'non-dosen'", () => {
    const tendikRow = {
      id: "u-tendik-1",
      nip: "199508100225011002",
      nama: "Hamy Dwi Kurniawan",
      unit: "Fakultas Teknik",
      status: "submitted_to_atasan",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Paruh Waktu",
      form_data: { jenis_pegawai: "Tenaga Kependidikan" }
    };

    const item = formatKontrakAtasanReviewItem(tendikRow, { jenis_peg: "Tenaga Kependidikan" }, "18 Desember 2026");
    assert.equal(item.jenis_pegawai, "Tenaga Kependidikan");
    assert.equal(item.layanan, "Kontrak Tendik");
    assert.equal(item.sub_menu, "Kontrak Paruh Waktu");

    // Pastikan kata 'non-dosen' tidak pernah diklasifikasikan sebagai Dosen
    assert.equal(
      classifyKontrakJenisPegawai({ layanan: "Pegawai non-dosen (Tendik)", form_data: {} }, { jenis_peg: "Non-Dosen" }),
      "Tenaga Kependidikan"
    );
  });

  it("UI Review Bawahan (client JS, HTML & CSS generated) menampilkan pill Jenis Pegawai Dosen/Tendik tanpa fallback keras 'Tendik'", () => {
    const clientSrc = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const kontrakViewSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    const stylesSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // Pastikan backend memanggil fetchEmployeeReviewMetaMapByNips & formatKontrakAtasanReviewItem di getUsulanKontrakAtasanLangsung
    assert.match(rpcSrc, /async getUsulanKontrakAtasanLangsung[\s\S]{0,1200}fetchEmployeeReviewMetaMapByNips[\s\S]{0,400}formatKontrakAtasanReviewItem/);

    // Pastikan tidak ada fallback keras Kategori: ... || 'Tendik' di renderKontrakAtasanReviewList
    assert.doesNotMatch(clientSrc, /Kategori:\s*\$\{escapeHtml\(u\.sub_menu \|\| u\.layanan \|\| 'Tendik'\)\}/);
    assert.match(clientSrc, /Jenis Pegawai:\s*<span class="\$\{jenisPegawaiCls\}">\$\{escapeHtml\(jenisPegawaiLabel\)\}<\/span>/);

    // Uji runtime helper resolveKontrakAtasanJenisPegawai_ dari public/si-layaka-client.js
    const fnMatch = clientSrc.match(/function resolveKontrakAtasanJenisPegawai_\(u\) \{[\s\S]*?\n\}/);
    assert.ok(fnMatch, "resolveKontrakAtasanJenisPegawai_ harus ada di public/si-layaka-client.js");
    const sandbox = {};
    vm.runInNewContext(fnMatch[0], sandbox);

    assert.equal(sandbox.resolveKontrakAtasanJenisPegawai_({ jenis_pegawai: "Dosen", layanan: "Kontrak Dosen" }), "Dosen");
    assert.equal(sandbox.resolveKontrakAtasanJenisPegawai_({ layanan: "Kontrak Dosen" }), "Dosen");
    assert.equal(sandbox.resolveKontrakAtasanJenisPegawai_({ form_data: { jenis_pegawai: "Tenaga Dosen" } }), "Dosen");
    assert.equal(sandbox.resolveKontrakAtasanJenisPegawai_({ jenis_pegawai: "Tenaga Kependidikan", layanan: "Kontrak Tendik" }), "Tenaga Kependidikan");
    assert.equal(sandbox.resolveKontrakAtasanJenisPegawai_({ layanan: "pegawai non-dosen" }), "Tenaga Kependidikan");

    // Pastikan helper text header tidak lagi menyebut 'non-dosen (Tendik)' saja
    assert.doesNotMatch(kontrakViewSrc, /pegawai non-dosen \(Tendik\)/);
    assert.match(kontrakViewSrc, /pegawai \(Dosen &amp; Tenaga Kependidikan\)/);

    // Pastikan styling badge light & dark mode ada di generated styles
    assert.match(stylesSrc, /\.kontrak-atasan-jenis-pill\.is-dosen/);
    assert.match(stylesSrc, /\.kontrak-atasan-jenis-pill\.is-tendik/);
    assert.match(stylesSrc, /body\.theme-dark \.kontrak-atasan-jenis-pill\.is-dosen/);
  });
});
