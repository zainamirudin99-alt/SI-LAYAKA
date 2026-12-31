"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const bulkMod = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "kontrak-review-bulk.js"));
const rpcHandler = require(path.join(REPO_ROOT, "src", "server", "legacy-api", "rpc.js"));

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; }
  };
}

async function invokeRpc(method, params) {
  const req = { method: "POST", body: { method, params } };
  const res = createMockRes();
  await rpcHandler(req, res);
  return res;
}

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
  const getLampiranUrl = (data, k) => {
    if (!data) return "";
    const fd = parseJsonObjectSafe(data.form_data);
    let url = data[k + "_url"] || fd[k + "_url"] || fd[k] || data[k] || "";
    if (!url && k === "ijazah_transkrip") {
      url = data.ijazah_transkrip_url || data.ijazah_url || fd.ijazah_transkrip_url || fd.ijazah_url || fd.ijazah || data.ijazah || "";
    }
    if (!url && k === "keterangan_sehat") {
      url = data.keterangan_sehat_url || data.ket_sehat_url || fd.keterangan_sehat_url || fd.ket_sehat_url || fd.ket_sehat || fd.keterangan_sehat || "";
    }
    if (!url && k === "pas_foto") {
      url = data.pas_foto_url || data.pasfoto_url || fd.pas_foto_url || fd.pasfoto_url || fd.pasfoto || "";
    }
    if (!url && k === "hasil_kerja") {
      url = data.hasil_kerja_url || fd.hasil_kerja_url || fd.hasil_kerja || data.hasil_kerja || "";
    }
    return String(url || "").trim();
  };
  const hasUsulanAtasanEvaluasiOrSkp = (u) => {
    if (!u) return false;
    const evalData = parseJsonObjectSafe(u.evaluasi_data);
    const skpData = parseJsonObjectSafe(u.skp_data);
    const hasScore = u.evaluasi_skor !== undefined && u.evaluasi_skor !== null && String(u.evaluasi_skor).trim() !== "" && Number.isFinite(Number(u.evaluasi_skor));
    return Boolean(hasScore || u.evaluasi_doc_url || u.evaluasi_rekomendasi || evalData.total_skor || evalData.rekomendasi || u.skp_dibuat || u.skp_file_url || skpData.nama_lengkap);
  };
  const isUsulanKontrakAlurBertahap = (u, alurDosenAktif = false) => {
    if (!u) return false;
    if (u.layanan === "Kontrak Tendik") return true;
    if (u.layanan !== "Kontrak Dosen") return false;
    if (alurDosenAktif) return true;
    const fd = parseJsonObjectSafe(u.form_data);
    return Boolean(u.atasan_nip || fd.atasan_nip || hasUsulanAtasanEvaluasiOrSkp(u) || u.hasil_kerja_url);
  };
  const hasAllRequiredFinalBerkasApproved = (u) => {
    if (!u) return false;
    const fd = parseJsonObjectSafe(u.form_data);
    const jab = String(fd.jabatan || u.jabatan || "");
    const isDriver = /pengemudi|sopir|driver/i.test(jab);
    const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(jab);
    const checks = [
      u.pas_foto_approved,
      u.ktp_approved,
      u.kk_approved,
      u.ijazah_transkrip_approved,
      u.keterangan_sehat_approved,
      u.surat_pengantar_approved
    ];
    if (isDriver) checks.push(u.sim_ab_approved);
    if (isMedis) checks.push(u.str_aktif_approved);
    return checks.every(Boolean);
  };
  const getRejectedInitialAttachments = (u) => {
    const bData = parseJsonObjectSafe(u.berkas_kelengkapan_data);
    const initNotes = (bData.lampiran_awal_catatan && typeof bData.lampiran_awal_catatan === "object")
      ? bData.lampiran_awal_catatan
      : {};
    return Object.entries(initNotes)
      .filter(([key, reason]) => String(reason || "").trim() && !u[key + "_approved"])
      .map(([key, reason]) => ({ key, reason: String(reason).trim() }));
  };
  const formatPeriodeKontrakRange = (tmtB, tmtY, tstB, tstY) => {
    const names = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const tb = Number(tmtB), ty = Number(tmtY), sb = Number(tstB), sy = Number(tstY);
    if (!tb || !ty || !sb || !sy) return "";
    let startDay = tb === 1 ? 2 : 1;
    while ([0, 6].includes(new Date(ty, tb - 1, startDay).getDay())) startDay++;
    const endDay = new Date(sy, sb, 0).getDate();
    return `${startDay} ${names[tb - 1]} ${ty} s.d ${endDay} ${names[sb - 1]} ${sy}`;
  };
  return {
    parseJsonObjectSafe,
    getLampiranUrl,
    hasUsulanAtasanEvaluasiOrSkp,
    isUsulanKontrakAlurBertahap,
    hasAllRequiredFinalBerkasApproved,
    getRejectedInitialAttachments,
    formatPeriodeKontrakRange,
    isAdminDirectBuatKontrakRow: (u) => Boolean(u && u._isDirectAdmin),
    resolveUsulanStatusKepegawaian: (u) => u.status_kepegawaian || "Kontrak Penuh Waktu",
    hitungUmurDetail: (tgl) => {
      if (!tgl) return null;
      return String(tgl).startsWith("196") ? { kategori: "diatas_57" } : { kategori: "dibawah_57" };
    }
  };
}

function makeFullFinalUrls(extra = {}) {
  return Object.assign({
    pas_foto_url: "https://drive.google.com/file/d/foto/view",
    ktp_url: "https://drive.google.com/file/d/ktp/view",
    kk_url: "https://drive.google.com/file/d/kk/view",
    ijazah_transkrip_url: "https://drive.google.com/file/d/ijazah/view",
    keterangan_sehat_url: "https://drive.google.com/file/d/sehat/view",
    surat_pengantar_url: "https://drive.google.com/file/d/pengantar/view",
    berkas_kelengkapan_submitted: true,
    berkas_kelengkapan_status: "submitted"
  }, extra);
}

describe("Kontrak Review Bulk Stages — Pure Engine (Task 1)", () => {
  const helpers = makeHelpers();

  it("normalizeBulkFilters menolak tahun 'Semua' atau kosong dan menerima tahun spesifik + filter opsional", () => {
    const resSemua = bulkMod.normalizeBulkFilters({ tahun: "Semua" });
    assert.equal(resSemua.ok, false);
    assert.match(resSemua.message, /tahun/i);

    const resEmpty = bulkMod.normalizeBulkFilters({});
    assert.equal(resEmpty.ok, false);

    const resOk = bulkMod.normalizeBulkFilters({
      tahun: "2026",
      jenisPegawai: "Dosen",
      statusKepegawaian: "Kontrak Paruh Waktu",
      umur: "diatas_57"
    });
    assert.equal(resOk.ok, true);
    assert.deepEqual(resOk.filters, {
      tahun: "2026",
      jenisPegawai: "Dosen",
      statusKepegawaian: "Kontrak Paruh Waktu",
      umur: "diatas_57"
    });
  });

  it("filterRowsByBulkScope menerapkan Opsi B (tahun wajib + jenis, status, umur) dan mengecualikan Ditolak & Direct Admin", () => {
    const rows = [
      { id: "1", nip: "101", tahun: "2026", layanan: "Kontrak Dosen", status: "submitted_to_atasan", status_kepegawaian: "Kontrak Paruh Waktu", tgl_lhr: "1965-01-01" },
      { id: "2", nip: "102", tahun: "2025", layanan: "Kontrak Dosen", status: "submitted_to_atasan", status_kepegawaian: "Kontrak Paruh Waktu", tgl_lhr: "1965-01-01" },
      { id: "3", nip: "103", tahun: "2026", layanan: "Kontrak Tendik", status: "submitted_to_atasan", status_kepegawaian: "Kontrak Penuh Waktu", tgl_lhr: "1995-01-01" },
      { id: "4", nip: "104", tahun: "2026", layanan: "Kontrak Dosen", status: "Ditolak", status_kepegawaian: "Kontrak Paruh Waktu", tgl_lhr: "1965-01-01" },
      { id: "5", nip: "105", tahun: "2026", layanan: "Kontrak Dosen", status: "Selesai", status_kepegawaian: "Kontrak Paruh Waktu", tgl_lhr: "1965-01-01", _isDirectAdmin: true }
    ];

    const filtered = bulkMod.filterRowsByBulkScope(
      rows,
      { tahun: "2026", jenisPegawai: "Dosen", statusKepegawaian: "Kontrak Paruh Waktu", umur: "diatas_57" },
      { helpers, resolveEmpMeta: () => ({}) }
    );
    assert.deepEqual(filtered.map((r) => r.id), ["1"]);
  });

  it("Stage 1 menyetujui hanya lampiran awal pending, melewati file disetujui & ditolak individual, dan tidak mengubah status alur bertahap", () => {
    const rowPendingAndApproved = {
      id: "u1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "submitted_to_atasan",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran1/view",
      surat_lamaran_approved: true,
      hasil_kerja_url: "https://drive.google.com/file/d/hasil1/view",
      hasil_kerja_approved: false
    };
    const rowRejectedOne = {
      id: "u2",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "submitted_to_atasan",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran2/view",
      surat_lamaran_approved: false,
      hasil_kerja_url: "https://drive.google.com/file/d/hasil2/view",
      hasil_kerja_approved: false,
      berkas_kelengkapan_data: {
        lampiran_awal_catatan: { surat_lamaran: "Scan buram, unggah ulang" }
      }
    };
    const rowAlreadyDone = {
      id: "u3",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "submitted_to_atasan",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran3/view",
      surat_lamaran_approved: true,
      hasil_kerja_url: "https://drive.google.com/file/d/hasil3/view",
      hasil_kerja_approved: true
    };

    const status = bulkMod.computeBulkStageStatus(
      [rowPendingAndApproved, rowRejectedOne, rowAlreadyDone],
      { tahun: "2026", jenisPegawai: "Semua", statusKepegawaian: "Semua", umur: "Semua" },
      true,
      helpers
    );
    assert.equal(status.stage1.canExecute, true);
    assert.equal(status.stage1.eligibleUsulanCount, 2);
    assert.equal(status.stage1.alreadyApprovedUsulanCount, 1);
    assert.equal(status.stage1.rejectedFileCount, 1);

    const p1 = bulkMod.buildStage1RowPatch(rowPendingAndApproved, true, "ADMIN1", helpers);
    assert.ok(p1);
    assert.deepEqual(p1.approvedKeys, ["hasil_kerja"]);
    assert.equal(p1.updateFields.hasil_kerja_approved, true);
    assert.equal(Object.prototype.hasOwnProperty.call(p1.updateFields, "surat_lamaran_approved"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(p1.updateFields, "status"), false);

    const p2 = bulkMod.buildStage1RowPatch(rowRejectedOne, true, "ADMIN1", helpers);
    assert.ok(p2);
    assert.deepEqual(p2.approvedKeys, ["hasil_kerja"]);
    assert.equal(p2.updateFields.hasil_kerja_approved, true);
    assert.equal(Object.prototype.hasOwnProperty.call(p2.updateFields, "surat_lamaran_approved"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(p2.updateFields, "berkas_kelengkapan_data"), false);

    const p3 = bulkMod.buildStage1RowPatch(rowAlreadyDone, true, "ADMIN1", helpers);
    assert.equal(p3, null);
  });

  it("Stage 3 terkunci jika masih ada usulan belum dinilai atasan, dan terbuka saat 100% selesai dinilai termasuk Tidak Direkomendasikan yang dilewati", () => {
    const rowBelum = { id: "b1", tahun: "2026", layanan: "Kontrak Tendik", status: "submitted_to_atasan" };
    const rowRek = { id: "r1", tahun: "2026", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_skor: 18 };
    const rowNotRek = { id: "n1", tahun: "2026", layanan: "Kontrak Tendik", status: "evaluated_not_renewed", evaluasi_skor: 8 };

    const stLocked = bulkMod.computeBulkStageStatus([rowBelum, rowRek, rowNotRek], { tahun: "2026" }, true, helpers);
    assert.equal(stLocked.stage3.canExecute, false);
    assert.equal(stLocked.stage3.belumDinilaiAtasanCount, 1);
    assert.equal(stLocked.stage3.eligibleValidateCount, 1);
    assert.equal(stLocked.stage3.tidakDirekomendasikanCount, 1);

    const stOpen = bulkMod.computeBulkStageStatus([rowRek, rowNotRek], { tahun: "2026" }, true, helpers);
    assert.equal(stOpen.stage3.canExecute, true);
    assert.equal(stOpen.stage3.belumDinilaiAtasanCount, 0);
    assert.equal(stOpen.stage3.eligibleValidateCount, 1);
    assert.equal(stOpen.stage3.tidakDirekomendasikanCount, 1);

    const patchNotRek = bulkMod.buildStage3RowPatch(
      rowNotRek,
      true,
      "ADMIN1",
      { tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" },
      helpers
    );
    assert.equal(patchNotRek, null);
  });

  it("Stage 3 mempertahankan periode kontrak manual (termasuk yang hanya ada di form_data.periode_kontrak) dan mengisi yang kosong", () => {
    const rowManualInFormData = {
      id: "m1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_atasan",
      evaluasi_skor: 19,
      periode_kontrak: "",
      form_data: { periode_kontrak: "4 Januari 2027 s.d 30 Juni 2027", tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "6", tst_tahun: "2027" }
    };
    const rowEmptyPeriode = {
      id: "e1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_atasan",
      evaluasi_skor: 17,
      periode_kontrak: "",
      form_data: {}
    };
    const rowAlreadyValidated = {
      id: "v1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 18,
      periode_kontrak: "4 Januari 2027 s.d 31 Desember 2027"
    };

    const periodeSpec = { tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" };
    const pManual = bulkMod.buildStage3RowPatch(rowManualInFormData, true, "ADMIN1", periodeSpec, helpers);
    assert.ok(pManual);
    assert.equal(pManual.preservedExistingPeriode, true);
    assert.equal(pManual.updateFields.status, "validated_by_admin");
    assert.equal(pManual.updateFields.notifikasi_kelayakan_dilihat, false);
    assert.equal(pManual.updateFields.berkas_kelengkapan_status, "pending");
    assert.equal(Object.prototype.hasOwnProperty.call(pManual.updateFields, "periode_kontrak"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(pManual.updateFields, "form_data"), false);

    const pEmpty = bulkMod.buildStage3RowPatch(rowEmptyPeriode, true, "ADMIN1", periodeSpec, helpers);
    assert.ok(pEmpty);
    assert.equal(pEmpty.preservedExistingPeriode, false);
    assert.equal(pEmpty.updateFields.status, "validated_by_admin");
    assert.equal(pEmpty.updateFields.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");
    assert.equal(pEmpty.updateFields.form_data.tmt_tahun, "2027");
    assert.equal(pEmpty.updateFields.form_data.tst_bulan, "12");

    const pDone = bulkMod.buildStage3RowPatch(rowAlreadyValidated, true, "ADMIN1", periodeSpec, helpers);
    assert.equal(pDone, null);
  });

  it("Stage 4 terkunci jika ada yang belum dinilai atasan, belum divalidasi admin, atau driver/medis belum upload sim_ab/str_aktif", () => {
    const rowValidatedComplete = Object.assign({
      id: "vc1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 18
    }, makeFullFinalUrls());

    // Review Focus #5: masih ada 1 yang belum dinilai atasan -> Stage 4 terkunci
    const rowPendingAtasan = { id: "pa1", tahun: "2026", layanan: "Kontrak Tendik", status: "submitted_to_atasan" };
    const st1 = bulkMod.computeBulkStageStatus([rowValidatedComplete, rowPendingAtasan], { tahun: "2026" }, true, helpers);
    assert.equal(st1.stage4.canExecute, false);
    assert.match(st1.stage4.lockReason, /atasan/i);

    // Review Focus #5: masih ada 1 yang belum divalidasi admin -> Stage 4 terkunci
    const rowPendingAdmin = { id: "pad1", tahun: "2026", layanan: "Kontrak Tendik", status: "validated_by_atasan", evaluasi_skor: 18 };
    const st2 = bulkMod.computeBulkStageStatus([rowValidatedComplete, rowPendingAdmin], { tahun: "2026" }, true, helpers);
    assert.equal(st2.stage4.canExecute, false);
    assert.match(st2.stage4.lockReason, /validasi admin/i);

    // Review Focus #3 (Mode Gelombang): Pengemudi tanpa sim_ab -> dihitung belumMengisi & TIDAK ikut dipatch, sementara yang lengkap tetap bisa disetujui
    const rowDriverMissingSim = Object.assign({
      id: "drv1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 18,
      form_data: { jabatan: "Pengemudi Operasional" }
    }, makeFullFinalUrls());
    const st3 = bulkMod.computeBulkStageStatus([rowValidatedComplete, rowDriverMissingSim], { tahun: "2026" }, true, helpers);
    assert.equal(st3.stage4.canExecute, true);
    assert.equal(st3.stage4.belumMengisiCount, 1);
    assert.equal(st3.stage4.eligibleApproveCount, 1);
    assert.equal(bulkMod.buildStage4RowPatch(rowDriverMissingSim, true, "ADMIN1", helpers), null);

    // Review Focus #3 (Mode Gelombang): Tenaga Medis tanpa str_aktif -> dihitung belumMengisi & TIDAK ikut dipatch
    const rowMedisMissingStr = Object.assign({
      id: "med1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 18,
      form_data: { jabatan: "Perawat Klinik" }
    }, makeFullFinalUrls());
    const st4 = bulkMod.computeBulkStageStatus([rowValidatedComplete, rowMedisMissingStr], { tahun: "2026" }, true, helpers);
    assert.equal(st4.stage4.canExecute, true);
    assert.equal(st4.stage4.belumMengisiCount, 1);
    assert.equal(st4.stage4.eligibleApproveCount, 1);
    assert.equal(bulkMod.buildStage4RowPatch(rowMedisMissingStr, true, "ADMIN1", helpers), null);
  });

  it("Stage 4 aktif saat 100% terisi (mengecualikan Tidak Direkomendasikan), melewati file approved/rejected, dan menjaga status revision_needed", () => {
    const rowNotRek = { id: "nr1", tahun: "2026", layanan: "Kontrak Tendik", status: "evaluated_not_renewed", evaluasi_skor: 7 };
    const rowCleanPending = Object.assign({
      id: "ok1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 19,
      pas_foto_approved: true
    }, makeFullFinalUrls());
    const rowWithRejectedKtp = Object.assign({
      id: "rej1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 19,
      berkas_kelengkapan_data: { catatan: { ktp: "KTP terpotong" } }
    }, makeFullFinalUrls({ berkas_kelengkapan_status: "revision_needed" }));
    const rowAlreadyAllApproved = Object.assign({
      id: "done1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 19,
      pas_foto_approved: true,
      ktp_approved: true,
      kk_approved: true,
      ijazah_transkrip_approved: true,
      keterangan_sehat_approved: true,
      surat_pengantar_approved: true,
      berkas_kelengkapan_status: "all_approved"
    }, makeFullFinalUrls({ berkas_kelengkapan_status: "all_approved" }));

    const st = bulkMod.computeBulkStageStatus(
      [rowNotRek, rowCleanPending, rowWithRejectedKtp, rowAlreadyAllApproved],
      { tahun: "2026" },
      true,
      helpers
    );
    assert.equal(st.stage4.canExecute, true);
    assert.equal(st.stage4.totalPopulasi, 3);
    assert.equal(st.stage4.belumMengisiCount, 0);
    assert.equal(st.stage4.eligibleApproveCount, 2);
    assert.equal(st.stage4.alreadyApprovedUsulanCount, 1);
    assert.equal(st.stage4.rejectedFileCount, 1);

    const pClean = bulkMod.buildStage4RowPatch(rowCleanPending, true, "ADMIN1", helpers);
    assert.ok(pClean);
    assert.equal(Object.prototype.hasOwnProperty.call(pClean.updateFields, "pas_foto_approved"), false);
    assert.equal(pClean.updateFields.ktp_approved, true);
    assert.equal(pClean.updateFields.berkas_kelengkapan_status, "all_approved");
    assert.equal(pClean.becameReadyToGenerate, true);

    const pRej = bulkMod.buildStage4RowPatch(rowWithRejectedKtp, true, "ADMIN1", helpers);
    assert.ok(pRej);
    assert.equal(Object.prototype.hasOwnProperty.call(pRej.updateFields, "ktp_approved"), false);
    assert.equal(pRej.updateFields.kk_approved, true);
    assert.equal(pRej.updateFields.berkas_kelengkapan_status, "revision_needed");
    assert.equal(pRej.becameReadyToGenerate, false);

    const pDone = bulkMod.buildStage4RowPatch(rowAlreadyAllApproved, true, "ADMIN1", helpers);
    assert.equal(pDone, null);
  });

  it("runBoundedEmailDispatch mengirim dengan concurrency terbatas dan berhenti aman jika time budget habis", async () => {
    const items = [1, 2, 3, 4, 5];
    let calls = 0;
    const res = await bulkMod.runBoundedEmailDispatch(
      items,
      async (n) => {
        calls++;
        if (n === 2) throw new Error("smtp glitch");
        return { sent: true };
      },
      { concurrency: 2, budgetMs: 5000 }
    );
    assert.equal(calls, 5);
    assert.equal(res.sent, 4);
    assert.equal(res.failed, 1);
    assert.equal(res.skippedBudget, 0);

    const resZeroBudget = await bulkMod.runBoundedEmailDispatch(
      items,
      async () => ({ sent: true }),
      { concurrency: 2, budgetMs: 0 }
    );
    assert.equal(resZeroBudget.skippedBudget, 5);
  });
});

describe("Kontrak Review Bulk Stages — Server RPC & Activity Log (Task 2)", () => {
  it("rpc._internals mengekspor modul kontrakReviewBulk dan 4 RPC menolak role non-admin", async () => {
    assert.ok(rpcHandler._internals.kontrakReviewBulk, "kontrakReviewBulk harus diekspor di _internals");
    const normalToken = rpcHandler._internals.signToken(
      {
        nip: "199001012020011001",
        nama: "Pegawai Biasa",
        unit_es_ii: "Fakultas Teknik"
      },
      "normal"
    );

    for (const methodName of [
      "getKontrakReviewBulkStageStatus",
      "bulkApproveLampiranAwalKontrak",
      "bulkValidasiDanSetPeriodeKontrak",
      "bulkApproveLampiranLanjutanKontrak"
    ]) {
      const res = await invokeRpc(methodName, [normalToken, { tahun: "2026" }]);
      assert.equal(res.body?.success, false, `${methodName} harus gagal untuk role normal`);
      assert.doesNotMatch(String(res.body?.message || ""), /tidak dikenal|unknown/i, `${methodName} harus terdaftar di rpc.js`);
    }
  });

  it("RPC mutasi massal menolak tahun 'Semua' dan periode kosong sebelum menyentuh database", async () => {
    const adminToken = rpcHandler._internals.signToken(
      {
        nip: "198501012010011001",
        nama: "Admin SDM",
        unit_es_ii: "DOSDM"
      },
      "admin"
    );

    for (const methodName of [
      "bulkApproveLampiranAwalKontrak",
      "bulkValidasiDanSetPeriodeKontrak",
      "bulkApproveLampiranLanjutanKontrak"
    ]) {
      const res = await invokeRpc(methodName, [adminToken, { tahun: "Semua" }, { tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" }]);
      assert.equal(res.body?.success, false, `${methodName} harus menolak tahun Semua`);
      assert.match(String(res.body?.message || ""), /tahun/i);
    }

    const resNoPeriode = await invokeRpc("bulkValidasiDanSetPeriodeKontrak", [
      adminToken,
      { tahun: "2026" },
      { tmt_bulan: "", tmt_tahun: "", tst_bulan: "", tst_tahun: "" }
    ]);
    assert.equal(resNoPeriode.body?.success, false);
    assert.match(String(resNoPeriode.body?.message || ""), /periode|TMT|TST/i);
  });

  it("TRACKED_RPC_METHODS di activity-log.ts mendaftarkan 3 RPC mutasi massal kontrak", () => {
    const activityLogSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "lib", "logs", "activity-log.ts"),
      "utf8"
    );
    assert.match(activityLogSrc, /\bbulkApproveLampiranAwalKontrak\s*:/);
    assert.match(activityLogSrc, /\bbulkValidasiDanSetPeriodeKontrak\s*:/);
    assert.match(activityLogSrc, /\bbulkApproveLampiranLanjutanKontrak\s*:/);
  });
});

describe("Kontrak Review Bulk Stages — Initial-Screen UI & Wiring (Task 3)", () => {
  it("Index v2.txt menempatkan panel aksi massal 3 tahap di tampilan awal Review Usulan Unit beserta modal konfirmasi", () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");
    const listStateStart = html.indexOf('id="kontrakReviewUnitListState"');
    const unitListIdx = html.indexOf('id="kontrakReviewUnitList"');
    const bulkPanelIdx = html.indexOf('id="kontrakReviewBulkStagePanel"');
    assert.ok(listStateStart > 0 && bulkPanelIdx > listStateStart && bulkPanelIdx < unitListIdx, "Panel aksi massal harus berada di tampilan awal Review Usulan Unit");
    assert.match(html, /id="kontrakBulkTargetTahun"/);
    assert.match(html, /id="btnBulkStage1LampiranAwal"/);
    assert.match(html, /id="btnBulkStage3ValidasiPeriode"/);
    assert.match(html, /id="btnBulkStage4LampiranLanjutan"/);
    assert.match(html, /id="kontrakReviewBulkModal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  });

  it("Stylesheet v1.txt memiliki gaya responsif light dan dark mode untuk panel serta modal aksi massal", () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    assert.match(css, /\.kontrak-bulk-panel\s*\{/);
    assert.match(css, /\.kontrak-bulk-grid\s*\{/);
    assert.match(css, /\.kontrak-bulk-card\s*\{/);
    assert.match(css, /body\.theme-dark\s+\.kontrak-bulk-panel\s*\{/);
  });

  it("JavaScriptClient v2.txt dan public/si-layaka-client.js menghubungkan filter Review Usulan Unit ke 4 RPC aksi massal", () => {
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    assert.match(js, /async function loadKontrakReviewBulkStageStatus\s*\(/);
    assert.match(js, /function renderKontrakReviewBulkStagePanel\s*\(/);
    assert.match(js, /function onKontrakBulkTargetYearChange\s*\(/);
    assert.match(js, /function openKontrakReviewBulkModal\s*\(/);
    assert.match(js, /function closeKontrakReviewBulkModal\s*\(/);
    assert.match(js, /function updateKontrakBulkPeriodePreview\s*\(/);
    assert.match(js, /async function submitKontrakReviewBulkAction\s*\(/);
    assert.match(js, /rpc\('getKontrakReviewBulkStageStatus'/);
    assert.match(js, /'bulkApproveLampiranAwalKontrak'/);
    assert.match(js, /'bulkValidasiDanSetPeriodeKontrak'/);
    assert.match(js, /'bulkApproveLampiranLanjutanKontrak'/);
    assert.match(js, /await rpc\(methodName, params\)/);

    const generatedJs = fs.readFileSync(path.join(REPO_ROOT, "public", "si-layaka-client.js"), "utf8");
    assert.match(generatedJs, /submitKontrakReviewBulkAction/);

    const generatedView = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "views", "view-kontrak.html"), "utf8");
    assert.match(generatedView, /id="kontrakReviewBulkStagePanel"/);

    const generatedModals = fs.readFileSync(path.join(REPO_ROOT, "src", "generated", "legacy-modals.html"), "utf8");
    assert.match(generatedModals, /id="kontrakReviewBulkModal"/);
  });
});

describe("Kontrak Review Bulk Stages — Review Fixes & Hardening", () => {
  const helpers = makeHelpers();

  it("perlu_perbaikan dan koreksi_atasan dengan sisa evaluasi_data/skor tetap diklasifikasikan pending_atasan dan mengunci Stage 3 & Stage 4", () => {
    const rowKoreksiHigh = {
      id: "kh1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "perlu_perbaikan",
      evaluasi_skor: 19,
      evaluasi_data: { total_skor: 19, rekomendasi: "Diperbarui" }
    };
    const rowKoreksiLow = {
      id: "kl1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "koreksi_atasan",
      evaluasi_skor: 7,
      evaluasi_data: { total_skor: 7 }
    };
    const rowReady = {
      id: "rd1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_atasan",
      evaluasi_skor: 18
    };
    const rowValidated = Object.assign({
      id: "vl1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "validated_by_admin",
      evaluasi_skor: 18
    }, makeFullFinalUrls());

    assert.equal(bulkMod.classifyStage3Row(rowKoreksiHigh, true, helpers), "pending_atasan");
    assert.equal(bulkMod.classifyStage3Row(rowKoreksiLow, true, helpers), "pending_atasan");

    const st3 = bulkMod.computeBulkStageStatus([rowKoreksiHigh, rowKoreksiLow, rowReady], { tahun: "2026" }, true, helpers);
    assert.equal(st3.stage3.belumDinilaiAtasanCount, 2);
    assert.equal(st3.stage3.canExecute, false);

    const st4 = bulkMod.computeBulkStageStatus([rowKoreksiHigh, rowValidated], { tahun: "2026" }, true, helpers);
    assert.equal(st4.stage4.canExecute, false);
    assert.match(st4.stage4.lockReason, /atasan/i);
  });

  it("validatePeriodeKontrakRangeInput menolak TMT > TST, tahun tidak wajar, atau input non-angka; RPC Stage 3 juga menolaknya", async () => {
    assert.equal(typeof bulkMod.validatePeriodeKontrakRangeInput, "function");

    const inv = bulkMod.validatePeriodeKontrakRangeInput(
      { tmt_bulan: "12", tmt_tahun: "2027", tst_bulan: "1", tst_tahun: "2027" },
      helpers
    );
    assert.equal(inv.ok, false);
    assert.match(inv.message, /TMT|TST|mendahului|lebih awal/i);

    const badYear = bulkMod.validatePeriodeKontrakRangeInput(
      { tmt_bulan: "1", tmt_tahun: "50", tst_bulan: "12", tst_tahun: "99999" },
      helpers
    );
    assert.equal(badYear.ok, false);

    const dirtyYear = bulkMod.validatePeriodeKontrakRangeInput(
      { tmt_bulan: "1", tmt_tahun: "2027abc", tst_bulan: "12", tst_tahun: "2027" },
      helpers
    );
    assert.equal(dirtyYear.ok, false);

    const ok = bulkMod.validatePeriodeKontrakRangeInput(
      { tmt_bulan: "1", tmt_tahun: "2027", tst_bulan: "12", tst_tahun: "2027" },
      helpers
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.periode_kontrak, "4 Januari 2027 s.d 31 Desember 2027");

    const adminToken = rpcHandler._internals.signToken({ nip: "198501012010011001", nama: "Admin SDM", unit_es_ii: "DOSDM" }, "admin");
    const rpcRes = await invokeRpc("bulkValidasiDanSetPeriodeKontrak", [
      adminToken,
      { tahun: "2026" },
      { tmt_bulan: "12", tmt_tahun: "2027", tst_bulan: "1", tst_tahun: "2027" }
    ]);
    assert.equal(rpcRes.body?.success, false);
    assert.match(String(rpcRes.body?.message || ""), /TMT|TST|mendahului|lebih awal/i);
  });

  it("Stage 1 tidak menyentuh usulan Selesai/contract_generated/evaluated_not_renewed dan Stage 4 tidak memutasi usulan Selesai/contract_generated", () => {
    const rowSelesai = Object.assign({
      id: "sel1",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "Selesai",
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran/view",
      surat_lamaran_approved: false,
      sim_ab_url: "https://drive.google.com/file/d/sim/view",
      sim_ab_approved: false
    }, makeFullFinalUrls({
      pas_foto_approved: true,
      ktp_approved: true,
      kk_approved: true,
      ijazah_transkrip_approved: true,
      keterangan_sehat_approved: true,
      surat_pengantar_approved: true
    }));
    const rowNotRek = {
      id: "nr2",
      tahun: "2026",
      layanan: "Kontrak Tendik",
      status: "evaluated_not_renewed",
      evaluasi_skor: 8,
      surat_lamaran_url: "https://drive.google.com/file/d/lamaran/view",
      surat_lamaran_approved: false
    };

    assert.equal(bulkMod.buildStage1RowPatch(rowSelesai, true, "ADMIN1", helpers), null);
    assert.equal(bulkMod.buildStage1RowPatch(rowNotRek, true, "ADMIN1", helpers), null);
    assert.equal(bulkMod.buildStage4RowPatch(rowSelesai, true, "ADMIN1", helpers), null);

    const st = bulkMod.computeBulkStageStatus([rowSelesai, rowNotRek], { tahun: "2026" }, true, helpers);
    assert.equal(st.stage1.eligibleUsulanCount, 0);
    assert.equal(st.stage4.eligibleApproveCount, 0);
  });

  it("runBoundedDbUpdates menangkap error yang dilempar maupun returned error serta menghitung skippedBudget secara jujur", async () => {
    assert.equal(typeof bulkMod.runBoundedDbUpdates, "function");
    const items = [1, 2, 3, 4];
    const res = await bulkMod.runBoundedDbUpdates(
      items,
      async (n) => {
        if (n === 2) throw new Error("network crash");
        if (n === 3) return { ok: false, error: new Error("constraint error") };
        return { ok: true };
      },
      { concurrency: 2, budgetMs: 5000 }
    );
    assert.equal(res.succeeded, 2);
    assert.equal(res.failed, 2);
    assert.equal(res.skippedBudget, 0);

    const resBudget = await bulkMod.runBoundedDbUpdates(
      items,
      async () => ({ ok: true }),
      { concurrency: 2, budgetMs: 0 }
    );
    assert.equal(resBudget.succeeded, 0);
    assert.equal(resBudget.skippedBudget, 4);
  });

  it("UI dan CSS memenuhi WCAG AA dark/light mode, focus management modal, dan sinkronisasi dropdown Tahun Target", () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, "Stylesheet v1.txt"), "utf8");
    const js = fs.readFileSync(path.join(REPO_ROOT, "JavaScriptClient v2.txt"), "utf8");
    const html = fs.readFileSync(path.join(REPO_ROOT, "Index v2.txt"), "utf8");

    assert.match(css, /\.kontrak-bulk-error-text\s*\{/);
    assert.match(css, /body\.theme-dark\s+\.kontrak-bulk-error-text\s*\{/);
    assert.match(css, /\.kontrak-bulk-btn-stage1\s*\{[^}]*#047857/i);
    assert.doesNotMatch(js, /style="color:#b91c1c; font-weight:600;"/);
    assert.match(js, /_kontrakBulkLastTriggerEl/);
    assert.match(js, /skipNextSummaryBulkReload/);
    assert.match(html, /id="kontrakBulk_periodePreview"[^>]*aria-live="polite"/);
  });
});

