"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));
const kontrakEmail = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "kontrak-email.js"));

describe("Email Notifikasi Kontrak Pengusul, Approval/Reupload Lampiran Awal & Periode Weekday Lintas Tahun", () => {
  it("renderKontrakNotificationEmail menghasilkan HTML & plain-text bergaya notifikasi SI-LAYAKA untuk validasi admin, siap generate perjanjian, dan penolakan berkas", () => {
    // 1. Validasi Admin + Atasan (matching Screenshot 2)
    const validated = kontrakEmail.renderKontrakNotificationEmail("validated_by_admin", {
      nama: "Hamy Dwi Kurniawan",
      nip: "199508100225011002",
      unit: "DOSDM",
      layanan: "Kontrak Tendik",
      sub_menu: "Kontrak Paruh Waktu",
      tahun: "2026",
      appBaseUrl: "https://si-layaka.vercel.app",
    });
    assert.match(validated.subject, /Disetujui/i);
    assert.match(validated.html, /Memenuhi Syarat Pembaruan Kontrak/);
    assert.match(validated.html, /Selamat! Usulan Pembaruan Kontrak Anda Disetujui/);
    assert.match(validated.html, /Lengkapi Berkas Sekarang/);
    assert.match(validated.html, /https:\/\/si-layaka\.vercel\.app\/kontrak\/usulan-saya/);
    assert.match(validated.text, /Selamat! Usulan Pembaruan Kontrak Anda Disetujui/);

    // 2. Siap Generate Perjanjian Kerja
    const ready = kontrakEmail.renderKontrakNotificationEmail("ready_to_generate", {
      nama: "Hamy Dwi Kurniawan",
      nip: "199508100225011002",
      periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027",
      appBaseUrl: "https://si-layaka.vercel.app",
    });
    assert.match(ready.subject, /Perjanjian Kontrak Kerja/i);
    assert.match(ready.html, /Buat Perjanjian Kerja Sekarang/);
    assert.match(ready.html, /4 Januari 2027 s\.d 31 Desember 2027/);
    assert.match(ready.text, /4 Januari 2027 s\.d 31 Desember 2027/);

    // 3. Ketidakcocokan / Penolakan Lampiran Awal & Berkas Final (termasuk anti-XSS escape)
    const rejected = kontrakEmail.renderKontrakNotificationEmail("file_rejected", {
      nama: "Hamy <script>alert(1)</script>",
      docKey: "surat_lamaran",
      isLampiranAwal: true,
      catatan: "Scan surat lamaran terpotong & <buram>",
      appBaseUrl: "https://si-layaka.vercel.app",
    });
    assert.match(rejected.subject, /Surat Lamaran/);
    assert.match(rejected.html, /Lampiran Usulan Awal/);
    assert.match(rejected.html, /Unggah Ulang Berkas Sekarang/);
    assert.ok(!rejected.html.includes("<script>"), "Input nama/catatan pada HTML email harus di-escape aman dari XSS");
    assert.ok(rejected.html.includes("&lt;buram&gt;"));

    const rejectedFinal = kontrakEmail.renderKontrakNotificationEmail("file_rejected", {
      nama: "Hamy Dwi Kurniawan",
      docKey: "ktp",
      isLampiranAwal: false,
      catatan: "NIK pada KTP tidak terbaca",
    });
    assert.match(rejectedFinal.subject, /KTP/);
    assert.match(rejectedFinal.html, /Berkas Kelengkapan Final/);
    assert.match(rejectedFinal.text, /NIK pada KTP tidak terbaca/);
  });

  it("sendKontrakNotificationEmail mengirim via Resend/GAS, menolak email invalid, dan mencegah duplikasi kirim dalam jendela dedupe", async () => {
    kontrakEmail.clearEmailDedupeCache();

    // Email invalid dilewati aman
    const skipped = await kontrakEmail.sendKontrakNotificationEmail({
      toEmail: "bukan-email",
      recipientName: "Test",
      eventType: "ready_to_generate",
    });
    assert.strictEqual(skipped.sent, false);
    assert.strictEqual(skipped.reason, "invalid_email");

    // Uji jalur Resend + dedupe
    const prevResend = process.env.RESEND_API_KEY;
    const prevGas = process.env.GOOGLE_SCRIPT_URL;
    process.env.RESEND_API_KEY = "re_test_key";
    delete process.env.GOOGLE_SCRIPT_URL;

    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => "{}" };
    };

    try {
      const r1 = await kontrakEmail.sendKontrakNotificationEmail({
        toEmail: "hamy@undip.ac.id",
        recipientName: "Hamy",
        eventType: "ready_to_generate",
        payload: { usulanId: "u-1" },
        idempotencyKey: "ready:u-1",
        fetchImpl: mockFetch,
      });
      assert.strictEqual(r1.sent, true);
      assert.strictEqual(r1.provider, "resend");
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].url, "https://api.resend.com/emails");
      assert.deepStrictEqual(calls[0].body.to, ["hamy@undip.ac.id"]);
      assert.ok(calls[0].body.html && calls[0].body.text);

      // Panggilan ulang dengan key sama langsung ter-dedupe
      const r2 = await kontrakEmail.sendKontrakNotificationEmail({
        toEmail: "hamy@undip.ac.id",
        recipientName: "Hamy",
        eventType: "ready_to_generate",
        payload: { usulanId: "u-1" },
        idempotencyKey: "ready:u-1",
        fetchImpl: mockFetch,
      });
      assert.strictEqual(r2.sent, false);
      assert.strictEqual(r2.reason, "deduplicated");
      assert.strictEqual(calls.length, 1);

      // Uji jalur GAS fallback membawa htmlBody pada params[4]
      delete process.env.RESEND_API_KEY;
      process.env.GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/test/exec";
      const rGas = await kontrakEmail.sendKontrakNotificationEmail({
        toEmail: "hamy@undip.ac.id",
        recipientName: "Hamy",
        eventType: "file_rejected",
        payload: { usulanId: "u-2", docKey: "surat_lamaran", isLampiranAwal: true, catatan: "Kurang jelas" },
        idempotencyKey: "rej:u-2:surat_lamaran",
        fetchImpl: mockFetch,
      });
      assert.strictEqual(rGas.sent, true);
      assert.strictEqual(rGas.provider, "gas");
      assert.strictEqual(calls[1].body.method, "sendEmailNotification");
      assert.strictEqual(calls[1].body.params.length, 5);
      assert.match(calls[1].body.params[4], /Lampiran Usulan Awal/);
    } finally {
      if (prevResend === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResend;
      if (prevGas === undefined) delete process.env.GOOGLE_SCRIPT_URL;
      else process.env.GOOGLE_SCRIPT_URL = prevGas;
      kontrakEmail.clearEmailDedupeCache();
    }
  });

  it("kalkulasi tanggal pertama weekday periode kontrak lintas tahun (2026->2 Jan, 2027->4 Jan, 2028->3 Jan, 2029..2038) akurat di server & dokumen kontrak", () => {
    const {
      getFirstWeekdayStartDayOfMonth,
      formatTmtKontrakIndonesia,
      formatTstKontrakIndonesia,
      formatPeriodeKontrakRange,
      buildKontrakDataContext,
    } = rpcHandler._internals;

    // 2026: 1 Jan Kamis (libur Tahun Baru), 2 Jan Jumat (weekday) -> 2 Januari 2026
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2026), 2);
    assert.strictEqual(formatPeriodeKontrakRange(1, 2026, 12, 2026), "2 Januari 2026 s.d 31 Desember 2026");

    // 2027: 1 Jan Jumat (libur), 2 Jan Sabtu, 3 Jan Minggu, 4 Jan Senin (weekday) -> 4 Januari 2027
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2027), 4);
    assert.strictEqual(formatPeriodeKontrakRange(1, 2027, 12, 2027), "4 Januari 2027 s.d 31 Desember 2027");

    // 2028: 1 Jan Sabtu (libur), 2 Jan Minggu, 3 Jan Senin (weekday) -> 3 Januari 2028 (+ kabisat Feb 29)
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2028), 3);
    assert.strictEqual(formatPeriodeKontrakRange(1, 2028, 12, 2028), "3 Januari 2028 s.d 31 Desember 2028");
    assert.strictEqual(formatTstKontrakIndonesia(2, 2028), "29 Februari 2028");

    // Tahun-tahun berikutnya: 2029..2038
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2029), 2); // Selasa
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2030), 2); // Rabu
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2031), 2); // Kamis
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2032), 2); // Jumat
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2033), 3); // 2 Jan Minggu -> 3 Jan Senin
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2034), 2); // Senin
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(1, 2038), 4); // 1 Jan Jumat -> 2 Sab, 3 Min, 4 Sen

    // Bulan non-Januari: 1 Feb 2026 Minggu -> 2 Feb Senin; 1 Apr 2026 Rabu -> 1 Apr
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(2, 2026), 2);
    assert.strictEqual(getFirstWeekdayStartDayOfMonth(4, 2026), 1);
    assert.strictEqual(formatPeriodeKontrakRange(4, 2026, 6, 2026), "1 April 2026 s.d 30 Juni 2026");

    // Verifikasi buildKontrakDataContext untuk 2027 menghasilkan 04 Januari 2027 & periode_kontrak selaras
    const ctx2027 = buildKontrakDataContext(
      { nip: "199508100225011002", layanan: "Kontrak Tendik", sub_menu: "Kontrak Penuh Waktu", tahun: "2027" },
      { nama_lengkap: "Hamy Dwi Kurniawan", tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" },
      {}
    );
    assert.strictEqual(ctx2027.tmt_kontrak, "04 Januari 2027");
    assert.strictEqual(ctx2027.tst_kontrak, "31 Desember 2027");
    assert.strictEqual(ctx2027.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");
    assert.strictEqual(formatTmtKontrakIndonesia(1, 2027, { padDay: true }), "04 Januari 2027");
  });

  it("model approval Lampiran Awal (Setujui + Tolak Reupload), UI reupload pengusul, email mismatch, dan periode weekday tersinkron di client & RPC", () => {
    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    // Admin UI Lampiran Awal memakai model Setujui & Tolak (Reupload) seperti Berkas Kelengkapan Final
    assert.match(clientJs, /function approveLampiranAwalAdmin\(usulanId,\s*lampKey,\s*isApprove/);
    assert.match(clientJs, /onclick="approveLampiranAwalAdmin\('\$\{u\.id\}',\s*'\$\{l\.key\}',\s*true\)"/);
    assert.match(clientJs, /onclick="approveLampiranAwalAdmin\('\$\{u\.id\}',\s*'\$\{l\.key\}',\s*false\)"/);

    // Pengusul mendapat UI reupload Lampiran Awal saat ditolak
    assert.match(clientJs, /async function submitReuploadLampiranAwal\(usulanId,\s*lampKey,\s*inputId/);
    assert.match(clientJs, /rpc\('reuploadLampiranAwalKontrak'/);
    assert.match(clientJs, /Perlu Unggah Ulang Lampiran Awal/);

    // Client memakai kalkulator weekday periode kontrak
    assert.match(clientJs, /function getKontrakFirstWeekdayStartDay_\(bulan,\s*tahun\)/);
    assert.match(clientJs, /function formatKontrakPeriodeRange_\(tmtB,\s*tmtY,\s*tstB,\s*tstY\)/);

    // Backend RPC punya reuploadLampiranAwalKontrak + email trigger di 4 titik lifecycle
    assert.match(rpcSrc, /async reuploadLampiranAwalKontrak\(args\)/);
    assert.match(rpcSrc, /sendUsulanKontrakEmailSafe\(usulan,\s*'validated_by_admin'\)/);
    assert.match(rpcSrc, /sendUsulanKontrakEmailSafe\(state,\s*'file_rejected'/);
    assert.match(rpcSrc, /sendUsulanKontrakEmailSafe\(row,\s*'file_rejected'/);
    assert.match(rpcSrc, /sendUsulanKontrakEmailSafe\((?:state|row|mergedRow),\s*'ready_to_generate'\)/);
  });

  it("default Tahun Penilaian Formulir SKP adalah tahun berikutnya (misal 2026 -> 2027) dengan tetap menghormati nilai tersimpan", () => {
    const { getDefaultSkpTahunPenilaian } = rpcHandler._internals;

    assert.strictEqual(getDefaultSkpTahunPenilaian("", new Date(2026, 11, 14)), 2027);
    assert.strictEqual(getDefaultSkpTahunPenilaian(null, new Date(2026, 0, 1)), 2027);
    assert.strictEqual(getDefaultSkpTahunPenilaian(undefined, new Date(2027, 5, 10)), 2028);
    assert.strictEqual(getDefaultSkpTahunPenilaian("abc", new Date(2028, 11, 31)), 2029);
    // Nilai eksplisit / tersimpan tetap dipertahankan
    assert.strictEqual(getDefaultSkpTahunPenilaian("2026", new Date(2026, 11, 14)), 2026);
    assert.strictEqual(getDefaultSkpTahunPenilaian(2028, new Date(2026, 11, 14)), 2028);

    const clientJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    const rpcSrc = fs.readFileSync(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"), "utf8");

    assert.match(clientJs, /function getDefaultSkpTahunPenilaian_\(refDate\)[\s\S]{0,160}return d\.getFullYear\(\) \+ 1;/);
    assert.match(clientJs, /const savedThn = parseInt\(saved\.tahun_penilaian, 10\);\s*const thnSekarang = \(Number\.isFinite\(savedThn\) && savedThn > 0\) \? savedThn : getDefaultSkpTahunPenilaian_\(\);/);
    assert.match(rpcSrc, /const thnPenilaian = getDefaultSkpTahunPenilaian\(payloadData\.tahun_penilaian\);/);
  });
});
