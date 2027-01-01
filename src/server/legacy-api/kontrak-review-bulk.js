"use strict";

/**
 * Pure domain logic for staged bulk actions in Menu Kontrak -> Review Usulan Unit.
 *
 * Stages:
 * - Stage 1: Bulk approve pending initial attachments (preserving individually approved & rejected items).
 * - Stage 2: Supervisor evaluation & SKP (read-only indicator; untouched).
 * - Stage 3: Bulk admin validation + renewal contract period assignment (100% supervisor-evaluated gate;
 *            skips non-recommended rows; preserves existing manual contract periods).
 * - Stage 4: Bulk approve pending follow-up final attachments (100% supervisor-evaluated, admin-validated,
 *            and applicant-uploaded gate; preserves individually approved & rejected items).
 */

const STAGED_INITIAL_LAMP_KEYS = ["surat_lamaran", "hasil_kerja"];
const ALL_INITIAL_LAMP_KEYS = [
  "ktp",
  "kk",
  "pas_foto",
  "ijazah_transkrip",
  "surat_pengantar",
  "surat_lamaran",
  "sim_ab",
  "str_aktif",
  "keterangan_sehat",
  "hasil_kerja"
];

const BASE_FINAL_BERKAS_KEYS = [
  "pas_foto",
  "ktp",
  "kk",
  "ijazah_transkrip",
  "keterangan_sehat",
  "surat_pengantar"
];

const ALL_FINAL_BERKAS_KEYS = [
  ...BASE_FINAL_BERKAS_KEYS,
  "sim_ab",
  "str_aktif"
];

const KONTRAK_BULK_DOC_LABELS = Object.freeze({
  surat_lamaran: "Surat Lamaran",
  hasil_kerja: "Hasil Kerja",
  pas_foto: "Pas Foto",
  ktp: "KTP",
  kk: "Kartu Keluarga",
  ijazah_transkrip: "Ijazah & Transkrip",
  keterangan_sehat: "Surat Ket. Sehat",
  surat_pengantar: "Surat Pengantar Unit",
  sim_ab: "SIM A & B",
  str_aktif: "STR Aktif"
});

function formatBulkDocLabels(keys) {
  return (Array.isArray(keys) ? keys : []).map((k) => KONTRAK_BULK_DOC_LABELS[k] || k);
}

function buildBulkPendingFiles(keys, resolveUrlFn) {
  return (Array.isArray(keys) ? keys : []).map((k) => ({
    key: k,
    label: KONTRAK_BULK_DOC_LABELS[k] || k,
    url: typeof resolveUrlFn === "function" ? String(resolveUrlFn(k) || "").trim() : ""
  }));
}

function sortPendingItems(items) {
  return items.sort(
    (a, b) =>
      String(a.unit || "").localeCompare(String(b.unit || ""), "id") ||
      String(a.nama || "").localeCompare(String(b.nama || ""), "id")
  );
}

const VALIDATED_OR_FINAL_STATUSES = new Set([
  "validated_by_admin",
  "contract_generated",
  "Selesai",
  "Disetujui"
]);

const STAGE4_POPULATION_STATUSES = new Set([
  "validated_by_admin",
  "contract_generated",
  "Selesai"
]);

const NOT_RENEWED_STATUSES = new Set([
  "evaluated_not_renewed",
  "evaluated_not_extend",
  "closed_not_renewed",
  "closed_not_extended"
]);

const PENDING_CORRECTION_STATUSES = new Set([
  "perlu_perbaikan",
  "koreksi_atasan"
]);

const STAGE1_CLOSED_STATUSES = new Set([
  "Selesai",
  "contract_generated",
  "evaluated_not_renewed",
  "evaluated_not_extend",
  "closed_not_renewed",
  "closed_not_extended"
]);

const RECOMMENDED_STATUSES = new Set([
  "validated_by_atasan",
  "evaluated_renewed",
  "evaluated_extend"
]);

function defaultParseJsonObjectSafe(val) {
  if (!val) return {};
  if (typeof val === "object" && !Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(String(val));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function getParser(helpers) {
  return helpers && typeof helpers.parseJsonObjectSafe === "function"
    ? helpers.parseJsonObjectSafe
    : defaultParseJsonObjectSafe;
}

function normalizeBulkFilters(rawFilters) {
  const src = rawFilters && typeof rawFilters === "object" ? rawFilters : {};
  const tahun = String(src.tahun || "").trim();
  if (!tahun || tahun.toLowerCase() === "semua") {
    return {
      ok: false,
      message: "Tahun usulan spesifik wajib dipilih (tidak boleh 'Semua Tahun') sebelum menjalankan aksi massal."
    };
  }
  const jenisRaw = String(src.jenisPegawai || src.jenis_pegawai || "Semua").trim();
  const jenisPegawai =
    jenisRaw === "Dosen" || jenisRaw === "Tenaga Kependidikan" ? jenisRaw : "Semua";

  const statusRaw = String(src.statusKepegawaian || src.status_kepegawaian || "Semua").trim();
  const statusKepegawaian = statusRaw && statusRaw !== "Semua" ? statusRaw : "Semua";

  const umurRaw = String(src.umur || "Semua").trim();
  const umur = umurRaw === "dibawah_57" || umurRaw === "diatas_57" ? umurRaw : "Semua";

  return {
    ok: true,
    filters: {
      tahun,
      jenisPegawai,
      statusKepegawaian,
      umur
    }
  };
}

function extractUsulanTahun(row, helpers) {
  if (!row) return "";
  const parseObj = getParser(helpers);
  const fd = parseObj(row.form_data);
  const raw =
    row.tahun ||
    row.tahun_evaluasi ||
    row.fd_tahun ||
    row.fd_tahun_evaluasi ||
    fd.tahun ||
    fd.tahun_evaluasi ||
    (row.tanggal_diajukan ? new Date(row.tanggal_diajukan).getFullYear() : "");
  return String(raw || "").trim();
}

function isRowDosen(row, helpers) {
  if (!row) return false;
  const parseObj = getParser(helpers);
  const fd = parseObj(row.form_data);
  return (
    /dosen/i.test(String(row.layanan || "")) ||
    /dosen/i.test(String(row.fd_jenis_pegawai || fd.jenis_pegawai || "")) ||
    /dosen/i.test(String(row.fd_status_kepegawaian || fd.status_kepegawaian || row.status_kepegawaian || ""))
  );
}

function filterRowsByBulkScope(rows, filters, ctx = {}) {
  const helpers = ctx.helpers || {};
  const resolveEmpMeta =
    typeof ctx.resolveEmpMeta === "function" ? ctx.resolveEmpMeta : () => ({});
  const isDirectAdmin =
    typeof helpers.isAdminDirectBuatKontrakRow === "function"
      ? helpers.isAdminDirectBuatKontrakRow
      : () => false;
  const resolveStatusKep =
    typeof helpers.resolveUsulanStatusKepegawaian === "function"
      ? helpers.resolveUsulanStatusKepegawaian
      : (u) => String(u.status_kepegawaian || "");
  const hitungUmur =
    typeof helpers.hitungUmurDetail === "function" ? helpers.hitungUmurDetail : () => null;
  const parseObj = getParser(helpers);

  const targetTahun = String((filters && filters.tahun) || "").trim();
  const targetJenis = String((filters && filters.jenisPegawai) || "Semua").trim();
  const targetStatus = String((filters && filters.statusKepegawaian) || "Semua").trim();
  const targetStatusLower = targetStatus.toLowerCase();
  const targetUmur = String((filters && filters.umur) || "Semua").trim();

  return (Array.isArray(rows) ? rows : []).filter((u) => {
    if (!u || typeof u !== "object") return false;
    if (String(u.status || "").trim() === "Ditolak") return false;
    if (isDirectAdmin(u)) return false;

    if (targetTahun && targetTahun !== "Semua") {
      if (extractUsulanTahun(u, helpers) !== targetTahun) return false;
    }

    if (targetJenis && targetJenis !== "Semua") {
      const jp = isRowDosen(u, helpers) ? "Dosen" : "Tenaga Kependidikan";
      if (jp !== targetJenis) return false;
    }

    if (
      (targetStatus && targetStatus !== "Semua") ||
      (targetUmur && targetUmur !== "Semua")
    ) {
      const empMeta = resolveEmpMeta(u) || {};
      const statusKep = String(resolveStatusKep(u, empMeta) || "").trim();
      if (targetStatus && targetStatus !== "Semua") {
        if (statusKep.toLowerCase() !== targetStatusLower) return false;
      }
      if (targetUmur && targetUmur !== "Semua") {
        const fd = parseObj(u.form_data);
        const umurInfo = hitungUmur(
          empMeta.tgl_lhr || fd.tgl_lhr || fd.tanggal_lahir || u.tgl_lhr
        );
        const umurKategori = umurInfo
          ? umurInfo.kategori
          : statusKep === "Tenaga Kontrak Penghargaan"
            ? "diatas_57"
            : "unknown";
        if (umurKategori !== targetUmur) return false;
      }
    }

    return true;
  });
}

function getInitialAttachmentKeysForRow(row, alurDosenAktif, helpers) {
  const isStaged =
    helpers && typeof helpers.isUsulanKontrakAlurBertahap === "function"
      ? helpers.isUsulanKontrakAlurBertahap(row, alurDosenAktif)
      : false;
  return isStaged ? STAGED_INITIAL_LAMP_KEYS : ALL_INITIAL_LAMP_KEYS;
}

function getRequiredFinalAttachmentKeysForRow(row, helpers) {
  const parseObj = getParser(helpers);
  const fd = parseObj(row && row.form_data);
  const jab = String(fd.jabatan || (row && row.jabatan) || "");
  const isDriver = /pengemudi|sopir|driver/i.test(jab);
  const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(jab);
  const keys = BASE_FINAL_BERKAS_KEYS.slice();
  if (isDriver) keys.push("sim_ab");
  if (isMedis) keys.push("str_aktif");
  return keys;
}

function getInitialAttachmentUrl(row, key, helpers) {
  if (helpers && typeof helpers.getLampiranUrl === "function") {
    return String(helpers.getLampiranUrl(row, key) || "").trim();
  }
  const parseObj = getParser(helpers);
  const fd = parseObj(row && row.form_data);
  return String((row && row[key + "_url"]) || fd[key + "_url"] || fd[key] || "").trim();
}

function getFinalBerkasUrl(row, key, helpers) {
  if (!row) return "";
  const parseObj = getParser(helpers);
  const bData = parseObj(row.berkas_kelengkapan_data);
  const direct = String(
    row[key + "_url"] || bData[key + "_url"] || bData[key] || ""
  ).trim();
  if (direct) return direct;
  return getInitialAttachmentUrl(row, key, helpers);
}

function getLampiranAwalNotes(row, helpers) {
  const parseObj = getParser(helpers);
  const bData = parseObj(row && row.berkas_kelengkapan_data);
  return bData.lampiran_awal_catatan && typeof bData.lampiran_awal_catatan === "object"
    ? bData.lampiran_awal_catatan
    : {};
}

function getFinalBerkasNotes(row, helpers) {
  const parseObj = getParser(helpers);
  const bData = parseObj(row && row.berkas_kelengkapan_data);
  return bData.catatan && typeof bData.catatan === "object" ? bData.catatan : {};
}

function isNotRenewedRow(row) {
  if (!row) return false;
  const st = String(row.status || "").trim();
  if (PENDING_CORRECTION_STATUSES.has(st)) return false;
  if (NOT_RENEWED_STATUSES.has(st)) return true;
  if (
    row.evaluasi_skor !== undefined &&
    row.evaluasi_skor !== null &&
    String(row.evaluasi_skor).trim() !== ""
  ) {
    const score = Number(row.evaluasi_skor);
    if (Number.isFinite(score) && score < 11) return true;
  }
  return false;
}

function isValidatedOrFinalRow(row) {
  if (!row) return false;
  return VALIDATED_OR_FINAL_STATUSES.has(String(row.status || "").trim());
}

function hasManualPeriodeKontrak(row, helpers) {
  if (!row) return false;
  const parseObj = getParser(helpers);
  const fd = parseObj(row.form_data);
  const topVal = String(row.periode_kontrak || "").trim();
  const fdVal = String(fd.periode_kontrak || "").trim();
  return Boolean(topVal || fdVal);
}

function validatePeriodeKontrakRangeInput(periodeInput, helpers) {
  const p = periodeInput && typeof periodeInput === "object" ? periodeInput : {};
  const rawTmtB = String(p.tmt_bulan ?? p.tmtBulan ?? "").trim();
  const rawTmtY = String(p.tmt_tahun ?? p.tmtTahun ?? "").trim();
  const rawTstB = String(p.tst_bulan ?? p.tstBulan ?? "").trim();
  const rawTstY = String(p.tst_tahun ?? p.tstTahun ?? "").trim();

  if (!rawTmtB || !rawTmtY || !rawTstB || !rawTstY) {
    return {
      ok: false,
      message: "Harap lengkapi Bulan & Tahun TMT Mulai serta TST Selesai untuk periode kontrak perpanjangan."
    };
  }
  if (!/^\d{1,2}$/.test(rawTmtB) || !/^\d{1,2}$/.test(rawTstB)) {
    return { ok: false, message: "Bulan TMT dan TST harus berupa angka bulan yang valid (1–12)." };
  }
  if (!/^\d{4}$/.test(rawTmtY) || !/^\d{4}$/.test(rawTstY)) {
    return { ok: false, message: "Tahun TMT dan TST harus berupa 4 digit angka yang valid (2000–2100)." };
  }

  const tmtB = Number(rawTmtB);
  const tmtY = Number(rawTmtY);
  const tstB = Number(rawTstB);
  const tstY = Number(rawTstY);
  if (tmtB < 1 || tmtB > 12 || tstB < 1 || tstB > 12) {
    return { ok: false, message: "Bulan TMT dan TST harus berada di antara 1 sampai 12." };
  }
  if (tmtY < 2000 || tmtY > 2100 || tstY < 2000 || tstY > 2100) {
    return { ok: false, message: "Tahun TMT dan TST harus berada dalam rentang 2000–2100." };
  }
  if (tmtY * 12 + tmtB > tstY * 12 + tstB) {
    return {
      ok: false,
      message: "Periode kontrak tidak valid: TMT Mulai tidak boleh lebih akhir daripada TST Selesai."
    };
  }

  const formatter =
    helpers && typeof helpers.formatPeriodeKontrakRange === "function"
      ? helpers.formatPeriodeKontrakRange
      : () => "";
  const formatted = String(formatter(tmtB, tmtY, tstB, tstY) || "").trim();
  if (!formatted) {
    return { ok: false, message: "Gagal memformat rentang periode kontrak TMT/TST." };
  }

  return {
    ok: true,
    tmt_bulan: String(tmtB),
    tmt_tahun: String(tmtY),
    tst_bulan: String(tstB),
    tst_tahun: String(tstY),
    periode_kontrak: formatted
  };
}

function classifyPeriodeKontrakRow(row, helpers) {
  if (!row || typeof row !== "object") return "excluded";
  const st = String(row.status || "").trim();
  if (st === "Ditolak" || isNotRenewedRow(row)) return "excluded";
  return hasManualPeriodeKontrak(row, helpers) ? "has_periode" : "empty_periode";
}

function buildBulkPeriodeRowPatch(row, periodeSpec, opts = {}, helpers) {
  const cls = classifyPeriodeKontrakRow(row, helpers);
  if (cls === "excluded") return null;

  const overwriteExisting = Boolean(opts && opts.overwriteExisting);
  if (cls === "has_periode" && !overwriteExisting) return null;

  const spec = periodeSpec && typeof periodeSpec === "object" ? periodeSpec : {};
  const tmtBulan = String(spec.tmt_bulan || spec.tmtBulan || "").trim();
  const tmtTahun = String(spec.tmt_tahun || spec.tmtTahun || "").trim();
  const tstBulan = String(spec.tst_bulan || spec.tstBulan || "").trim();
  const tstTahun = String(spec.tst_tahun || spec.tstTahun || "").trim();
  const formatter =
    helpers && typeof helpers.formatPeriodeKontrakRange === "function"
      ? helpers.formatPeriodeKontrakRange
      : () => "";
  const formattedPeriode =
    tmtBulan && tmtTahun && tstBulan && tstTahun
      ? String(formatter(tmtBulan, tmtTahun, tstBulan, tstTahun) || "").trim()
      : String(spec.periode_kontrak || "").trim();
  if (!formattedPeriode) return null;

  const parseObj = getParser(helpers);
  const currentFd = parseObj(row.form_data);
  const updateFields = {
    periode_kontrak: formattedPeriode,
    form_data: Object.assign({}, currentFd, {
      periode_kontrak: formattedPeriode,
      tmt_bulan: tmtBulan,
      tmt_tahun: tmtTahun,
      tst_bulan: tstBulan,
      tst_tahun: tstTahun
    })
  };

  return {
    updateFields,
    overwroteExisting: cls === "has_periode",
    appliedPeriode: formattedPeriode
  };
}

function selectPeriodeBatchSlice(plannedItems, opts = {}) {
  const list = Array.isArray(plannedItems) ? plannedItems : [];
  const batchSize = Math.max(1, Math.min(100, Number(opts.batchSize) || 40));
  const rawTargetIds = Array.isArray(opts.targetIds)
    ? opts.targetIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];

  if (rawTargetIds.length > 0) {
    const idSet = new Set(rawTargetIds);
    const matched = list.filter((entry) => entry && entry.row && idSet.has(String(entry.row.id)));
    return {
      batch: matched.slice(0, batchSize),
      remainingIds: matched.slice(batchSize).map((entry) => String(entry.row.id))
    };
  }

  return {
    batch: list.slice(0, batchSize),
    remainingIds: list.slice(batchSize).map((entry) => String(entry.row.id))
  };
}

function classifyStage3Row(row, alurDosenAktif, helpers) {
  const isStaged =
    helpers && typeof helpers.isUsulanKontrakAlurBertahap === "function"
      ? helpers.isUsulanKontrakAlurBertahap(row, alurDosenAktif)
      : false;
  if (!isStaged) return "non_staged";
  const st = String(row.status || "").trim();
  if (PENDING_CORRECTION_STATUSES.has(st)) return "pending_atasan";
  if (isValidatedOrFinalRow(row)) return "already_validated";
  if (isNotRenewedRow(row)) return "not_recommended";

  const score =
    row.evaluasi_skor !== undefined &&
    row.evaluasi_skor !== null &&
    String(row.evaluasi_skor).trim() !== ""
      ? Number(row.evaluasi_skor)
      : NaN;
  const parseObj = getParser(helpers);
  const evalData = parseObj(row.evaluasi_data);
  const hasFinalizedEvalOrSkp = Boolean(
    (Number.isFinite(score) && score > 10.5) ||
    row.evaluasi_doc_url ||
    row.evaluasi_rekomendasi ||
    evalData.divalidasi_atasan ||
    evalData.rekomendasi ||
    row.skp_dibuat ||
    row.skp_file_url
  );

  if (RECOMMENDED_STATUSES.has(st) || hasFinalizedEvalOrSkp) {
    return "eligible_validate";
  }
  return "pending_atasan";
}

function inspectStage1Row(row, alurDosenAktif, helpers) {
  const keys = getInitialAttachmentKeysForRow(row, alurDosenAktif, helpers);
  const notes = getLampiranAwalNotes(row, helpers);
  const st = String((row && row.status) || "").trim();
  const isClosed = STAGE1_CLOSED_STATUSES.has(st) || isNotRenewedRow(row);
  const uploadedKeys = [];
  const pendingKeys = [];
  const approvedKeys = [];
  const rejectedKeys = [];

  for (const key of keys) {
    const url = getInitialAttachmentUrl(row, key, helpers);
    if (!url) continue;
    uploadedKeys.push(key);
    const isAppr = Boolean(row[key + "_approved"]);
    const rejReason = String(notes[key] || "").trim();
    if (isAppr) {
      approvedKeys.push(key);
    } else if (rejReason) {
      rejectedKeys.push(key);
    } else if (!isClosed) {
      pendingKeys.push(key);
    }
  }

  return {
    isClosed,
    uploadedKeys,
    pendingKeys,
    approvedKeys,
    rejectedKeys,
    allUploadedApproved: uploadedKeys.length > 0 && approvedKeys.length === uploadedKeys.length
  };
}

function inspectStage4Row(row, helpers) {
  const requiredKeys = getRequiredFinalAttachmentKeysForRow(row, helpers);
  const notes = getFinalBerkasNotes(row, helpers);
  const missingRequiredKeys = [];
  for (const reqKey of requiredKeys) {
    if (!getFinalBerkasUrl(row, reqKey, helpers)) {
      missingRequiredKeys.push(reqKey);
    }
  }

  const uploadedKeys = [];
  const pendingKeys = [];
  const approvedKeys = [];
  const rejectedKeys = [];

  for (const key of ALL_FINAL_BERKAS_KEYS) {
    const url = getFinalBerkasUrl(row, key, helpers);
    if (!url) continue;
    uploadedKeys.push(key);
    const isAppr = Boolean(row[key + "_approved"]);
    const rejReason = String(notes[key] || "").trim();
    if (isAppr) {
      approvedKeys.push(key);
    } else if (rejReason) {
      rejectedKeys.push(key);
    } else {
      pendingKeys.push(key);
    }
  }

  const hasAllRequiredApproved =
    helpers && typeof helpers.hasAllRequiredFinalBerkasApproved === "function"
      ? helpers.hasAllRequiredFinalBerkasApproved(row)
      : requiredKeys.every((k) => Boolean(row[k + "_approved"]));

  return {
    requiredKeys,
    missingRequiredKeys,
    hasUploadedAllRequired: missingRequiredKeys.length === 0,
    uploadedKeys,
    pendingKeys,
    approvedKeys,
    rejectedKeys,
    hasAllRequiredApproved
  };
}

function computeBulkStageStatus(scopedRows, rawFilters, alurDosenAktif, helpers) {
  const rows = Array.isArray(scopedRows) ? scopedRows : [];
  const totalUsulan = rows.length;
  const norm = normalizeBulkFilters(rawFilters);
  const scope = norm.ok
    ? norm.filters
    : {
        tahun: String((rawFilters && rawFilters.tahun) || "").trim(),
        jenisPegawai: String((rawFilters && rawFilters.jenisPegawai) || "Semua").trim() || "Semua",
        statusKepegawaian:
          String((rawFilters && rawFilters.statusKepegawaian) || "Semua").trim() || "Semua",
        umur: String((rawFilters && rawFilters.umur) || "Semua").trim() || "Semua"
      };

  // Stage 1 counters
  let s1EligibleUsulan = 0;
  let s1PendingFiles = 0;
  let s1AlreadyApprovedUsulan = 0;
  let s1RejectedUsulan = 0;
  let s1RejectedFiles = 0;
  let s1NoUploadUsulan = 0;
  const s1PendingItems = [];

  // Stage 3 counters
  let s3TotalStaged = 0;
  let s3BelumDinilaiAtasan = 0;
  let s3EligibleValidate = 0;
  let s3EligibleEmptyPeriode = 0;
  let s3EligibleExistingPeriode = 0;
  let s3AlreadyValidated = 0;
  let s3TidakDirekomendasikan = 0;

  // Stage 4 counters
  let s4TotalPopulasi = 0;
  let s4SudahMengisi = 0;
  let s4BelumMengisi = 0;
  let s4EligibleApproveUsulan = 0;
  let s4PendingFiles = 0;
  let s4AlreadyApprovedUsulan = 0;
  let s4RejectedUsulan = 0;
  let s4RejectedFiles = 0;
  const s4PendingItems = [];

  // Periode Kontrak Massal (terpisah dari Tahap 3)
  let pTotalEligible = 0;
  let pEmptyCount = 0;
  let pExistingCount = 0;
  let pExcludedCount = 0;

  for (const row of rows) {
    // Periode Kontrak inspection
    const clsP = classifyPeriodeKontrakRow(row, helpers);
    if (clsP === "excluded") {
      pExcludedCount++;
    } else {
      pTotalEligible++;
      if (clsP === "has_periode") {
        pExistingCount++;
      } else {
        pEmptyCount++;
      }
    }

    // Stage 1 inspection
    const i1 = inspectStage1Row(row, alurDosenAktif, helpers);
    if (i1.uploadedKeys.length === 0) {
      s1NoUploadUsulan++;
    } else if (i1.pendingKeys.length > 0) {
      s1EligibleUsulan++;
      s1PendingFiles += i1.pendingKeys.length;
      s1PendingItems.push({
        id: String(row.id || ""),
        nip: String(row.nip || ""),
        nama: String(row.nama || row.nip || "-"),
        unit: String(row.unit || "-"),
        pendingKeys: i1.pendingKeys.slice(),
        pendingLabels: formatBulkDocLabels(i1.pendingKeys),
        pendingFiles: buildBulkPendingFiles(i1.pendingKeys, (k) => getInitialAttachmentUrl(row, k, helpers)),
        pendingFileCount: i1.pendingKeys.length
      });
    } else if (i1.allUploadedApproved) {
      s1AlreadyApprovedUsulan++;
    }
    if (i1.rejectedKeys.length > 0) {
      s1RejectedUsulan++;
      s1RejectedFiles += i1.rejectedKeys.length;
    }

    // Stage 3 inspection
    const cls3 = classifyStage3Row(row, alurDosenAktif, helpers);
    if (cls3 !== "non_staged") {
      s3TotalStaged++;
      if (cls3 === "pending_atasan") {
        s3BelumDinilaiAtasan++;
      } else if (cls3 === "eligible_validate") {
        s3EligibleValidate++;
        if (hasManualPeriodeKontrak(row, helpers)) {
          s3EligibleExistingPeriode++;
        } else {
          s3EligibleEmptyPeriode++;
        }
      } else if (cls3 === "already_validated") {
        s3AlreadyValidated++;
      } else if (cls3 === "not_recommended") {
        s3TidakDirekomendasikan++;
      }
    }

    // Stage 4 inspection (per gelombang: hanya usulan lengkap syarat yang masuk eligible)
    const rowStatus = String(row.status || "").trim();
    if (cls3 === "already_validated" && STAGE4_POPULATION_STATUSES.has(rowStatus)) {
      s4TotalPopulasi++;
      const i4 = inspectStage4Row(row, helpers);
      const isAlreadyContractDone = rowStatus === "contract_generated" || rowStatus === "Selesai";
      const rejectedInit =
        helpers && typeof helpers.getRejectedInitialAttachments === "function"
          ? helpers.getRejectedInitialAttachments(row)
          : [];
      if (isAlreadyContractDone || i4.hasUploadedAllRequired) {
        s4SudahMengisi++;
      } else {
        s4BelumMengisi++;
      }
      if (!isAlreadyContractDone && i4.hasUploadedAllRequired && rejectedInit.length === 0 && i4.pendingKeys.length > 0) {
        s4EligibleApproveUsulan++;
        s4PendingFiles += i4.pendingKeys.length;
        s4PendingItems.push({
          id: String(row.id || ""),
          nip: String(row.nip || ""),
          nama: String(row.nama || row.nip || "-"),
          unit: String(row.unit || "-"),
          pendingKeys: i4.pendingKeys.slice(),
          pendingLabels: formatBulkDocLabels(i4.pendingKeys),
          pendingFiles: buildBulkPendingFiles(i4.pendingKeys, (k) => getFinalBerkasUrl(row, k, helpers)),
          pendingFileCount: i4.pendingKeys.length
        });
      } else if (isAlreadyContractDone || (i4.hasAllRequiredApproved && i4.rejectedKeys.length === 0)) {
        s4AlreadyApprovedUsulan++;
      }
      if (!isAlreadyContractDone && i4.rejectedKeys.length > 0) {
        s4RejectedUsulan++;
        s4RejectedFiles += i4.rejectedKeys.length;
      }
    }
  }

  sortPendingItems(s1PendingItems);
  sortPendingItems(s4PendingItems);

  // Stage 1 gate
  const s1CanExecute = totalUsulan > 0 && s1EligibleUsulan > 0;
  let s1LockReason = "";
  if (totalUsulan === 0) {
    s1LockReason = "Belum ada usulan pada cakupan filter ini.";
  } else if (s1EligibleUsulan === 0) {
    s1LockReason =
      s1RejectedFiles > 0
        ? `Tidak ada lampiran awal pending (${s1RejectedFiles} berkas berstatus ditolak individual dan dilewati).`
        : "Semua lampiran awal pada cakupan ini sudah disetujui.";
  }

  // Stage 3 gate (100% evaluated by supervisor)
  const s3SelesaiDinilai = s3TotalStaged - s3BelumDinilaiAtasan;
  const s3CanExecute =
    totalUsulan > 0 &&
    s3TotalStaged > 0 &&
    s3BelumDinilaiAtasan === 0 &&
    s3EligibleValidate > 0;
  let s3LockReason = "";
  if (totalUsulan === 0 || s3TotalStaged === 0) {
    s3LockReason = "Belum ada usulan alur bertahap pada cakupan filter ini.";
  } else if (s3BelumDinilaiAtasan > 0) {
    s3LockReason = `Terkunci: masih ada ${s3BelumDinilaiAtasan} usulan yang belum selesai dinilai Atasan Langsung.`;
  } else if (s3EligibleValidate === 0) {
    s3LockReason =
      s3AlreadyValidated > 0
        ? "Semua usulan yang direkomendasikan sudah divalidasi Admin."
        : "Tidak ada usulan berstatus Direkomendasikan untuk divalidasi.";
  }

  // Stage 4 gate (per gelombang: langsung aktif begitu ada usulan yang sudah melengkapi semua berkas wajib & punya berkas pending, tetap mensyaratkan Tahap 2 & 3 selesai)
  const s4CanExecute =
    totalUsulan > 0 &&
    s3BelumDinilaiAtasan === 0 &&
    s3EligibleValidate === 0 &&
    s4TotalPopulasi > 0 &&
    s4EligibleApproveUsulan > 0;
  let s4LockReason = "";
  if (totalUsulan === 0) {
    s4LockReason = "Belum ada usulan pada cakupan filter ini.";
  } else if (s3BelumDinilaiAtasan > 0) {
    s4LockReason = `Terkunci: masih ada ${s3BelumDinilaiAtasan} usulan yang belum dinilai Atasan Langsung.`;
  } else if (s3EligibleValidate > 0) {
    s4LockReason = `Terkunci: masih ada ${s3EligibleValidate} usulan menunggu Validasi Admin (Tahap 3).`;
  } else if (s4TotalPopulasi === 0) {
    s4LockReason = "Belum ada usulan yang lolos ke tahap berkas kelengkapan lanjutan.";
  } else if (s4EligibleApproveUsulan === 0) {
    if (s4BelumMengisi > 0) {
      s4LockReason = `Belum ada berkas lanjutan lengkap yang menunggu verifikasi (masih ada ${s4BelumMengisi} dari ${s4TotalPopulasi} pengusul yang belum melengkapi berkas wajib).`;
    } else if (s4RejectedFiles > 0) {
      s4LockReason = `Tidak ada berkas lanjutan pending (${s4RejectedFiles} berkas berstatus ditolak individual dan dilewati).`;
    } else {
      s4LockReason = "Seluruh berkas lanjutan pada cakupan ini sudah disetujui.";
    }
  }

  // Periode Kontrak Massal gate (independen, aktif selama ada usulan aktif non-Ditolak/non-Tidak Direkomendasikan)
  const pCanExecute = totalUsulan > 0 && pTotalEligible > 0;
  let pLockReason = "";
  if (totalUsulan === 0) {
    pLockReason = "Belum ada usulan pada cakupan filter ini.";
  } else if (pTotalEligible === 0) {
    pLockReason = "Tidak ada usulan aktif (non-Ditolak / non-Tidak Direkomendasikan) untuk diatur periodenya.";
  }

  return {
    scope,
    totalUsulan,
    periode: {
      canExecute: pCanExecute,
      canExecuteEmptyOnly: pEmptyCount > 0,
      lockReason: pLockReason,
      totalEligibleCount: pTotalEligible,
      emptyPeriodeCount: pEmptyCount,
      existingPeriodeCount: pExistingCount,
      excludedNotRenewedCount: pExcludedCount
    },
    stage1: {
      canExecute: s1CanExecute,
      lockReason: s1LockReason,
      eligibleUsulanCount: s1EligibleUsulan,
      pendingFileCount: s1PendingFiles,
      alreadyApprovedUsulanCount: s1AlreadyApprovedUsulan,
      rejectedUsulanCount: s1RejectedUsulan,
      rejectedFileCount: s1RejectedFiles,
      noUploadUsulanCount: s1NoUploadUsulan,
      pendingItems: s1PendingItems
    },
    stage2: {
      totalStaged: s3TotalStaged,
      selesaiDinilaiCount: s3SelesaiDinilai,
      belumDinilaiAtasanCount: s3BelumDinilaiAtasan,
      tidakDirekomendasikanCount: s3TidakDirekomendasikan
    },
    stage3: {
      canExecute: s3CanExecute,
      lockReason: s3LockReason,
      totalStaged: s3TotalStaged,
      selesaiDinilaiCount: s3SelesaiDinilai,
      belumDinilaiAtasanCount: s3BelumDinilaiAtasan,
      eligibleValidateCount: s3EligibleValidate,
      eligibleEmptyPeriodeCount: s3EligibleEmptyPeriode,
      eligibleExistingPeriodeCount: s3EligibleExistingPeriode,
      alreadyValidatedCount: s3AlreadyValidated,
      tidakDirekomendasikanCount: s3TidakDirekomendasikan
    },
    stage4: {
      canExecute: s4CanExecute,
      lockReason: s4LockReason,
      totalPopulasi: s4TotalPopulasi,
      sudahMengisiCount: s4SudahMengisi,
      belumMengisiCount: s4BelumMengisi,
      eligibleApproveCount: s4EligibleApproveUsulan,
      pendingFileCount: s4PendingFiles,
      alreadyApprovedUsulanCount: s4AlreadyApprovedUsulan,
      rejectedUsulanCount: s4RejectedUsulan,
      rejectedFileCount: s4RejectedFiles,
      pendingItems: s4PendingItems
    }
  };
}

function buildStage1RowPatch(row, alurDosenAktif, actorNip, helpers) {
  const i1 = inspectStage1Row(row, alurDosenAktif, helpers);
  if (i1.isClosed || i1.pendingKeys.length === 0) return null;

  const isStaged =
    helpers && typeof helpers.isUsulanKontrakAlurBertahap === "function"
      ? helpers.isUsulanKontrakAlurBertahap(row, alurDosenAktif)
      : false;

  const updateFields = {
    diproses_oleh_nip: actorNip
  };
  for (const key of i1.pendingKeys) {
    updateFields[key + "_approved"] = true;
  }

  let becameReadyToGenerate = false;
  if (!isStaged) {
    const allUploadedNowApproved =
      i1.uploadedKeys.length > 0 &&
      i1.rejectedKeys.length === 0 &&
      i1.approvedKeys.length + i1.pendingKeys.length === i1.uploadedKeys.length;
    if (allUploadedNowApproved && String(row.status || "").trim() === "Diajukan") {
      updateFields.status = "Disetujui";
      becameReadyToGenerate = true;
    }
  }

  return {
    updateFields,
    approvedKeys: i1.pendingKeys.slice(),
    skippedRejectedKeys: i1.rejectedKeys.slice(),
    becameReadyToGenerate
  };
}

function buildStage3RowPatch(row, alurDosenAktif, actorNip, periodeSpec, helpers) {
  const cls3 = classifyStage3Row(row, alurDosenAktif, helpers);
  if (cls3 !== "eligible_validate") return null;

  const spec = periodeSpec && typeof periodeSpec === "object" ? periodeSpec : {};
  const tmtBulan = String(spec.tmt_bulan || spec.tmtBulan || "").trim();
  const tmtTahun = String(spec.tmt_tahun || spec.tmtTahun || "").trim();
  const tstBulan = String(spec.tst_bulan || spec.tstBulan || "").trim();
  const tstTahun = String(spec.tst_tahun || spec.tstTahun || "").trim();
  const formatter =
    helpers && typeof helpers.formatPeriodeKontrakRange === "function"
      ? helpers.formatPeriodeKontrakRange
      : () => "";
  const formattedPeriode =
    tmtBulan && tmtTahun && tstBulan && tstTahun
      ? String(formatter(tmtBulan, tmtTahun, tstBulan, tstTahun) || "").trim()
      : String(spec.periode_kontrak || "").trim();

  const updateFields = {
    status: "validated_by_admin",
    diproses_oleh_nip: actorNip,
    notifikasi_kelayakan_dilihat: false
  };
  if (!row.berkas_kelengkapan_status || row.berkas_kelengkapan_status === "pending") {
    updateFields.berkas_kelengkapan_status = "pending";
  }

  const existingManualPeriode = hasManualPeriodeKontrak(row, helpers);
  let appliedPeriode = "";
  if (!existingManualPeriode && formattedPeriode) {
    const parseObj = getParser(helpers);
    const currentFd = parseObj(row.form_data);
    updateFields.periode_kontrak = formattedPeriode;
    updateFields.form_data = Object.assign({}, currentFd, {
      periode_kontrak: formattedPeriode,
      tmt_bulan: tmtBulan,
      tmt_tahun: tmtTahun,
      tst_bulan: tstBulan,
      tst_tahun: tstTahun
    });
    appliedPeriode = formattedPeriode;
  }

  return {
    updateFields,
    preservedExistingPeriode: existingManualPeriode,
    appliedPeriode
  };
}

function buildStage4RowPatch(row, alurDosenAktif, actorNip, helpers) {
  const cls3 = classifyStage3Row(row, alurDosenAktif, helpers);
  if (cls3 !== "already_validated" || String((row && row.status) || "").trim() !== "validated_by_admin") {
    return null;
  }

  const i4 = inspectStage4Row(row, helpers);
  if (!i4.hasUploadedAllRequired || i4.pendingKeys.length === 0) return null;

  const rejectedInitBefore =
    helpers && typeof helpers.getRejectedInitialAttachments === "function"
      ? helpers.getRejectedInitialAttachments(row)
      : [];
  if (rejectedInitBefore.length > 0) return null;

  const updateFields = {
    diproses_oleh_nip: actorNip
  };
  for (const key of i4.pendingKeys) {
    updateFields[key + "_approved"] = true;
  }

  const wasAllApprovedBefore =
    helpers && typeof helpers.hasAllRequiredFinalBerkasApproved === "function"
      ? helpers.hasAllRequiredFinalBerkasApproved(row)
      : i4.hasAllRequiredApproved;

  const mergedState = Object.assign({}, row, updateFields);
  const allApprovedAfter =
    helpers && typeof helpers.hasAllRequiredFinalBerkasApproved === "function"
      ? helpers.hasAllRequiredFinalBerkasApproved(mergedState)
      : i4.requiredKeys.every((k) => Boolean(mergedState[k + "_approved"]));

  let newBerkasStatus = "in_review";
  if (allApprovedAfter && i4.rejectedKeys.length === 0) {
    newBerkasStatus = "all_approved";
  } else if (i4.rejectedKeys.length > 0) {
    newBerkasStatus = "revision_needed";
  }
  updateFields.berkas_kelengkapan_status = newBerkasStatus;

  const rejectedInitial =
    helpers && typeof helpers.getRejectedInitialAttachments === "function"
      ? helpers.getRejectedInitialAttachments(mergedState)
      : [];
  const becameReadyToGenerate =
    newBerkasStatus === "all_approved" &&
    !wasAllApprovedBefore &&
    rejectedInitial.length === 0;

  return {
    updateFields,
    approvedKeys: i4.pendingKeys.slice(),
    skippedRejectedKeys: i4.rejectedKeys.slice(),
    newBerkasStatus,
    becameReadyToGenerate
  };
}

async function runBoundedDbUpdates(items, updateFn, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  const concurrency = Math.max(1, Math.min(16, Number(opts.concurrency) || 8));
  const budgetMs = opts.budgetMs === undefined ? 28000 : Number(opts.budgetMs);
  const startTs = Date.now();

  let succeeded = 0;
  let failed = 0;

  if (budgetMs <= 0) {
    return { succeeded: 0, failed: 0, skippedBudget: list.length };
  }

  let cursor = 0;
  async function worker() {
    while (cursor < list.length) {
      if (Date.now() - startTs >= budgetMs) {
        return;
      }
      const idx = cursor++;
      const item = list[idx];
      try {
        const res = await updateFn(item);
        if (res && res.ok === false) {
          failed++;
        } else {
          succeeded++;
        }
      } catch (_) {
        failed++;
      }
    }
  }

  const workers = [];
  const workerCount = Math.min(concurrency, list.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const processed = succeeded + failed;
  const skippedBudget = Math.max(0, list.length - processed);
  return { succeeded, failed, skippedBudget };
}

async function runBoundedEmailDispatch(items, sendFn, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  const concurrency = Math.max(1, Math.min(16, Number(opts.concurrency) || 8));
  const budgetMs = opts.budgetMs === undefined ? 18000 : Number(opts.budgetMs);
  const startTs = Date.now();

  let sent = 0;
  let failed = 0;
  let skippedBudget = 0;

  if (budgetMs <= 0) {
    return { sent: 0, failed: 0, skippedBudget: list.length };
  }

  let cursor = 0;
  async function worker() {
    while (cursor < list.length) {
      if (Date.now() - startTs >= budgetMs) {
        return;
      }
      const idx = cursor++;
      const item = list[idx];
      try {
        await sendFn(item);
        sent++;
      } catch (_) {
        failed++;
      }
    }
  }

  const workers = [];
  const workerCount = Math.min(concurrency, list.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const processed = sent + failed;
  skippedBudget = Math.max(0, list.length - processed);
  return { sent, failed, skippedBudget };
}

module.exports = {
  STAGED_INITIAL_LAMP_KEYS,
  ALL_INITIAL_LAMP_KEYS,
  BASE_FINAL_BERKAS_KEYS,
  ALL_FINAL_BERKAS_KEYS,
  normalizeBulkFilters,
  extractUsulanTahun,
  isRowDosen,
  filterRowsByBulkScope,
  getInitialAttachmentKeysForRow,
  getRequiredFinalAttachmentKeysForRow,
  getInitialAttachmentUrl,
  getFinalBerkasUrl,
  isNotRenewedRow,
  isValidatedOrFinalRow,
  hasManualPeriodeKontrak,
  validatePeriodeKontrakRangeInput,
  classifyPeriodeKontrakRow,
  buildBulkPeriodeRowPatch,
  selectPeriodeBatchSlice,
  classifyStage3Row,
  inspectStage1Row,
  inspectStage4Row,
  computeBulkStageStatus,
  buildStage1RowPatch,
  buildStage3RowPatch,
  buildStage4RowPatch,
  runBoundedDbUpdates,
  runBoundedEmailDispatch
};
