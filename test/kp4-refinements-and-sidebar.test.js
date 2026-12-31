"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL, fileURLToPath } = require("node:url");
const { registerHooks } = require("node:module");

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const REPO_ROOT = path.resolve(__dirname, "..");

const kp4Constants = require(path.join(REPO_ROOT, "src", "lib", "kp4", "constants.ts"));
const kp4Validation = require(path.join(REPO_ROOT, "src", "lib", "kp4", "validation.ts"));
const kp4Dashboard = require(path.join(REPO_ROOT, "src", "lib", "kp4", "dashboard.ts"));
const kp4Document = require(path.join(REPO_ROOT, "src", "lib", "kp4", "document.ts"));

describe("KP4 Refinements — Surat Cerai, Copy, Tinta Hitam & {{unit_es_ii}}", () => {
  const sampleEmployee = {
    nip: "199001012020012001",
    nama_lengkap: "Siti Aminah, S.Si.",
    jns_kel: "P",
    agama: "Islam",
    status_kepegawaian: "PNS",
    jenis_peg: "Tenaga Kependidikan",
    pangkat: "Penata Muda",
    golongan: "III/a",
    jabatan: "Analis Kepegawaian",
    unit_es_ii: "Direktorat Organisasi dan Sumber Daya Manusia",
    unit_es_iii: "Organisasi, Perencanaan dan Layanan SDM",
    unit_es_iv: "Perencanaan dan Layanan Informasi Kepegawaian",
  };

  it("1) KP4_FEMALE_QUESTION menggunakan teks terbaru untuk pengusul perempuan", () => {
    assert.equal(
      kp4Constants.KP4_FEMALE_QUESTION,
      "Apakah Anda sudah menikah dan menanggung suami/anak/orangtua?"
    );
  });

  it("2) Surat Cerai (opsional) divalidasi saat Ada Perubahan dan tampil di Dashboard, Wizard, & Review Atasan", () => {
    const validRes = kp4Validation.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStU/view",
        perempuan_tanggung_suami_ortu: false,
        ada_perubahan_data: true,
        dokumen_pendukung: {
          ktp_url: "https://drive.google.com/file/d/2AbCdEfGhIjKlMnOpQrStU/view",
          surat_cerai_url: "https://drive.google.com/file/d/3AbCdEfGhIjKlMnOpQrStU/view",
        },
        data_tambahan: {
          nik: "3374010101900001",
          alamat: "Jl. Prof. Soedarto No. 1 Semarang",
          status_perkawinan: "Cerai Hidup",
          gaji_pokok: "4500000",
        },
      },
      sampleEmployee
    );
    assert.equal(validRes.ok, true);
    if (validRes.ok) {
      assert.equal(
        validRes.data.dokumen_pendukung.surat_cerai_url,
        "https://drive.google.com/file/d/3AbCdEfGhIjKlMnOpQrStU/view"
      );
    }

    // Tanpa surat cerai tetap valid (opsional)
    const withoutCerai = kp4Validation.validateKp4SubmissionPayload(
      {
        tahun: 2026,
        link_kp4_lama: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStU/view",
        perempuan_tanggung_suami_ortu: false,
        ada_perubahan_data: true,
        dokumen_pendukung: {
          ktp_url: "https://drive.google.com/file/d/2AbCdEfGhIjKlMnOpQrStU/view",
        },
        data_tambahan: {
          nik: "3374010101900001",
          alamat: "Jl. Prof. Soedarto No. 1 Semarang",
          status_perkawinan: "Kawin",
          gaji_pokok: "4500000",
        },
      },
      sampleEmployee
    );
    assert.equal(withoutCerai.ok, true);

    // Link surat cerai terbaca oleh extractKp4CollectedDriveLinks
    const links = kp4Dashboard.extractKp4CollectedDriveLinks({
      ada_perubahan_data: true,
      dokumen_pendukung: {
        ktp_url: "https://drive.google.com/file/d/2AbCdEfGhIjKlMnOpQrStU/view",
        surat_cerai_url: "https://drive.google.com/file/d/3AbCdEfGhIjKlMnOpQrStU/view",
      },
    });
    assert.ok(
      links.some((l) => l.key === "surat_cerai_url" && /surat cerai/i.test(l.label)),
      "surat_cerai_url harus muncul di daftar dokumen terkumpul dashboard/ekspor"
    );

    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "kp4", "Kp4BuatWizard.tsx"),
      "utf8"
    );
    const reviewSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "kp4", "Kp4ReviewPanel.tsx"),
      "utf8"
    );
    assert.match(wizardSrc, /kp4SuratCeraiUrl/);
    assert.match(wizardSrc, /surat_cerai_url/);
    assert.match(reviewSrc, /surat_cerai_url/);
  });

  it("3) Step 2 menampilkan keterangan SK KGB/KP terakhir pada MKG & Gaji Pokok serta domisili pada Alamat", () => {
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "kp4", "Kp4BuatWizard.tsx"),
      "utf8"
    );
    assert.match(wizardSrc, /Berdasarkan SK KGB atau (?:SK )?KP terakhir/i);
    assert.match(wizardSrc, /Alamat Tempat Tinggal[^<]*Domisili/i);
    assert.match(wizardSrc, /domisili saat ini/i);
  });

  it("4) Setiap tanda tangan (KP4 pengusul & atasan + Kontrak) hanya memakai tinta hitam", () => {
    assert.equal(kp4Constants.KP4_ALLOWED_INK_COLORS.length, 1);
    assert.equal(kp4Constants.KP4_ALLOWED_INK_COLORS[0].value, "#111827");
    assert.equal(kp4Constants.KP4_ALLOWED_INK_COLORS[0].label, "Hitam");

    const sigPadSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "components", "kp4", "Kp4SignaturePad.tsx"),
      "utf8"
    );
    assert.doesNotMatch(sigPadSrc, /#1d4ed8|#dc2626/i);
    assert.doesNotMatch(sigPadSrc, /Pilih tinta/);
    assert.match(sigPadSrc, /Tinta:\s*Hitam/i);
  });

  it("5) {{unit_es_ii}} dan variasinya otomatis terisi dari Data Utama dan tidak muncul sebagai kolom input Step 2", () => {
    // Scanner template tidak boleh memasukkan unit_es_ii (termasuk zero-width space / case / alias) ke extraInputFields
    const scanned = kp4Document.extractPlaceholdersFromTemplateText(
      "Unit Kerja: {{unit_es_ii}} / {{UNIT_ES_II}} / {{\u200Bunit_es_ii}} / {{unit_es_2}} / {{unit_kerja_es_ii}}",
      "gdocs_txt"
    );
    assert.equal(
      scanned.extraInputFields.length,
      0,
      `Unit kerja tidak boleh muncul di extraInputFields, ditemukan: ${JSON.stringify(scanned.extraInputFields)}`
    );

    // buildKp4ExtraProfile membawa unit_es_ii dari data_utama; buildKp4DocumentModel fallback ke extraProfile
    // dan menolak penimpaan oleh custom_placeholders kosong/stale
    const extraProfile = kp4Document.buildKp4ExtraProfile(sampleEmployee);
    assert.equal(extraProfile.unit_es_ii, "Direktorat Organisasi dan Sumber Daya Manusia");

    const model = kp4Document.buildKp4DocumentModel(
      {
        id: "11111111-1111-4111-8111-111111111111",
        tahun: 2026,
        nip: sampleEmployee.nip,
        nama_lengkap: sampleEmployee.nama_lengkap,
        kategori_template: "PNS",
        unit_es_ii: null,
        status: "menunggu_ttd_pengusul",
        data_tambahan: {
          nik: "3374010101900001",
          gaji_pokok: "Rp 4.500.000",
          custom_placeholders: {
            unit_es_ii: "-",
            UNIT_ES_II: "",
          },
        },
      },
      {},
      extraProfile,
      { templatePlaceholderKeys: ["unit_es_ii", "UNIT_ES_II", "unit_es_2", "unit_kerja_es_ii"] }
    );

    assert.equal(model.placeholders.unit_es_ii, "Direktorat Organisasi dan Sumber Daya Manusia");
    assert.equal(model.placeholders.UNIT_ES_II, "Direktorat Organisasi dan Sumber Daya Manusia");
    assert.equal(model.placeholders.unit_es_2, "Direktorat Organisasi dan Sumber Daya Manusia");
    assert.equal(model.placeholders.unit_kerja_es_ii, "Direktorat Organisasi dan Sumber Daya Manusia");
  });
});

describe("Sidebar Desktop Default Terbuka & Bisa Ditutup (Opsi A)", () => {
  it("Stylesheet v1.txt & silayaka-legacy.css mendefinisikan desktop docked default open dan state sidebar-desktop-collapsed", () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const generatedCss = fs.readFileSync(
      path.join(REPO_ROOT, "src", "styles", "silayaka-legacy.css"),
      "utf8"
    );

    assert.match(css, /@media\s*\(min-width:\s*769px\)[\s\S]*?\.sidebar\s*\{[\s\S]*?left:\s*0/);
    assert.match(css, /body\.sidebar-desktop-collapsed\s+\.sidebar/);
    assert.match(css, /body\.sidebar-desktop-collapsed\s+\.main-content/);
    assert.match(generatedCss, /body\.sidebar-desktop-collapsed\s+\.sidebar/);
  });

  it("JavaScriptClient v2.txt & public/si-layaka-client.js menjaga sidebar terbuka di desktop dan menutup otomatis hanya di mobile saat klik menu", () => {
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    const generatedJs = fs.readFileSync(
      path.join(REPO_ROOT, "public", "si-layaka-client.js"),
      "utf8"
    );

    assert.match(js, /function isDesktopSidebarViewport_\s*\(/);
    assert.match(js, /function closeSidebarOnMobileOnly_\s*\(/);
    assert.match(js, /sidebar-desktop-collapsed/);
    assert.match(js, /aria-expanded/);
    assert.match(generatedJs, /sidebar-desktop-collapsed/);
  });
});
