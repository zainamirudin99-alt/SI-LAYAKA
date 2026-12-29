"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");

function readRel(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("KP4 & LOG tombol Refresh + Alur & Panduan KP4 aktual", () => {
  it("semua tombol Segarkan di komponen KP4 dan LOG diganti menjadi Refresh", () => {
    const kp4Files = [
      "src/components/kp4/Kp4BuatWizard.tsx",
      "src/components/kp4/Kp4ReviewPanel.tsx",
      "src/components/kp4/Kp4DashboardPanel.tsx",
      "src/components/kp4/Kp4PostGenerateSteps.tsx",
    ];
    const logFiles = [
      "src/components/logs/ActivityLogPanel.tsx",
      "src/components/logs/PasswordMonitorPanel.tsx",
    ];

    for (const rel of [...kp4Files, ...logFiles]) {
      const src = readRel(rel);
      assert.ok(!/\bSegarkan\b/i.test(src), `${rel} tidak boleh lagi memakai kata "Segarkan"`);
    }

    assert.match(readRel("src/components/kp4/Kp4BuatWizard.tsx"), /<span>Refresh<\/span>/);
    assert.match(readRel("src/components/kp4/Kp4ReviewPanel.tsx"), /<span>Refresh<\/span>/);
    assert.match(readRel("src/components/kp4/Kp4DashboardPanel.tsx"), /<span>Refresh<\/span>/);
    assert.match(readRel("src/components/kp4/Kp4PostGenerateSteps.tsx"), /<span>Refresh Status<\/span>/);
    assert.match(readRel("src/components/logs/ActivityLogPanel.tsx"), /<span>Refresh<\/span>/);
    assert.match(readRel("src/components/logs/PasswordMonitorPanel.tsx"), /<span>Refresh<\/span>/);
  });

  it("GUIDE_REGISTRY dan deteksi konteks Alur & Panduan memuat modul KP4 lengkap (Buat, Review, Dashboard & Pengaturan)", () => {
    const clientJs = readRel("public/si-layaka-client.js");

    // 1. Terdaftar di GUIDE_REGISTRY dengan 3 sub-menu aktual KP4
    assert.match(clientJs, /"kp4":\s*\{[\s\S]*?"kp4-buat":\s*\{[\s\S]*?title:\s*"Buat KP4"/);
    assert.match(clientJs, /"kp4-review":\s*\{[\s\S]*?title:\s*"Review KP4"/);
    assert.match(clientJs, /"kp4-dashboard":\s*\{[\s\S]*?title:\s*"Dashboard dan Pengaturan KP4"/);

    // 2. Memuat alur aktual KP4: prasyarat perempuan/Cortex Pajak, PNS vs PTU, jalur Digital vs Hardfile, Buat Ulang in-place, toggle akses & ekspor
    const kp4GuideStart = clientJs.indexOf('"kp4": {');
    const kp4GuideEnd = clientJs.indexOf("window.currentGuideState", kp4GuideStart);
    assert.ok(kp4GuideStart > 0 && kp4GuideEnd > kp4GuideStart);
    const kp4GuideSlice = clientJs.slice(kp4GuideStart, kp4GuideEnd);

    for (const keyword of [
      "Cortex Pajak",
      "PNS",
      "Pegawai Tetap Undip",
      "{{pimpinan_unit_kerja}}",
      "Tanda Tangan Pengusul",
      "Jalur A: TTD Digital Atasan",
      "Jalur B: Upload Hardfile TTD Basah",
      "Buat Ulang",
      "Kembalikan untuk Perbaikan",
      "Kontrol Akses Menu KP4",
      "Ekspor Excel (.xlsx)",
      "Ubah Atasan Langsung",
      "Permohonan Izin & Persetujuan Ubah Atasan Langsung KP4",
      "Setujui Izin",
      "Setujui Atasan Baru",
      "Hapus Ajuan",
      "NIK (16 digit angka)",
    ]) {
      assert.ok(kp4GuideSlice.includes(keyword), `Panduan KP4 harus mencakup alur aktual: ${keyword}`);
    }

    // 3. Terdeteksi oleh detectCurrentActiveGuideContext() & memfilter sub-menu KP4 non-admin secara aman
    assert.match(clientJs, /\{\s*id:\s*"view-kp4",\s*key:\s*"kp4"\s*\}/);
    assert.match(clientJs, /function getVisibleKp4GuideSubKeys_\(/);
    assert.match(clientJs, /activeMenuKey === "kp4"/);
    assert.match(clientJs, /data-kp4-tab/);
  });
});
