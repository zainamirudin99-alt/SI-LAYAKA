// ============================================================
// SCRIPT MIGRASI DATA: Google Spreadsheet → Supabase
// SIMPEG (Sistem Layanan Administrasi Kepegawaian)
// ============================================================
// CARA PAKAI:
// 1. Buka Google Spreadsheet SIMPEG Anda
//    (ID: 1fn9Nugfola-a6RPF3jyAM0L3SHQjThSC7cBX--dXtuA)
// 2. Klik menu Extensions → Apps Script
// 3. Hapus kode yang ada, paste seluruh kode ini
// 4. Isi SUPABASE_URL dan SUPABASE_SERVICE_KEY di bawah
// 5. Save (Ctrl+S), lalu reload Spreadsheet
// 6. Gunakan menu "🛠️ Migrasi Supabase" yang muncul di Spreadsheet
// ============================================================

// ⚙️ KONFIGURASI — Simpan SUPABASE_URL & SUPABASE_SERVICE_KEY di Project Settings -> Script Properties
// (Jangan pernah menyimpan service_role key plaintext di kode sumber!)
const _SCRIPT_PROPS        = (typeof PropertiesService !== 'undefined') ? PropertiesService.getScriptProperties() : null;
const SUPABASE_URL         = (_SCRIPT_PROPS && _SCRIPT_PROPS.getProperty('SUPABASE_URL')) || "https://YOUR_PROJECT_ID.supabase.co";
const SUPABASE_SERVICE_KEY = (_SCRIPT_PROPS && _SCRIPT_PROPS.getProperty('SUPABASE_SERVICE_KEY')) || "YOUR_SERVICE_ROLE_KEY";

// Nama sheet di spreadsheet
const SHEET_DATA_UTAMA         = 'Data Utama';
const SHEET_USER_ROLES         = 'User Roles';
const SHEET_TEMPLATES          = 'Templates';
const SHEET_USULAN_KP          = 'Usulan KP';
const SHEET_USULAN_PENSIUN     = 'Usulan Pensiun';
const SHEET_USULAN_KONTRAK     = 'Usulan Kontrak';
const SHEET_PIMPINAN           = 'Pimpinan';
const SHEET_JENIS_TUTAM        = 'Jenis tutam';
const SHEET_ATASAN_LANGSUNG    = 'Atasan Langsung';
const SHEET_ATASAN_TENDIK      = 'Atasan_Langsung_Tendik';
const SHEET_ATASAN_DOSEN       = 'Atasan_Langsung_Dosen';
const SHEET_AKSES_KONTRAK      = 'Akses Kontrak Mandiri';
const SHEET_DATA_PDDIKTI       = 'Data PDDIKTI';

// ============================================================
// MENU KUSTOM
// ============================================================
function onOpen() {
  const ui = getUiSafe_();
  if (!ui) return;
  ui.createMenu("🛠️ Migrasi Supabase")
    .addItem("1. Cek Koneksi Supabase",             "cekKoneksi")
    .addSeparator()
    .addItem("2. Migrasi SEMUA data",               "migrasiSemuaData")
    .addSeparator()
    .addItem("3. Migrasi Data Utama saja",          "migrasiDataUtama")
    .addItem("4. Migrasi User Roles saja",          "migrasiUserRoles")
    .addItem("5. Migrasi Templates saja",           "migrasiTemplates")
    .addItem("6. Migrasi Usulan KP saja",           "migrasiUsulanKp")
    .addItem("7. Migrasi Usulan Pensiun saja",      "migrasiUsulanPensiun")
    .addItem("8. Migrasi Usulan Kontrak saja",      "migrasiUsulanKontrak")
    .addItem("9. Migrasi Pimpinan saja",            "migrasiPimpinan")
    .addItem("10. Migrasi Jenis Tutam saja",        "migrasiJenisTutam")
    .addItem("11. Migrasi Atasan Langsung (Legacy)",   "migrasiAtasanLangsung")
    .addItem("12. Migrasi Akses Kontrak saja",         "migrasiAksesKontrakMandiri")
    .addItem("13. Migrasi Data PDDIKTI saja",          "migrasiDataPddikti")
    .addSeparator()
    .addItem("14. Audit Atasan Tendik & Dosen",        "auditMigrasiAtasanSplit")
    .addItem("15. Migrasi Atasan Langsung Tendik",     "migrasiAtasanLangsungTendik")
    .addItem("16. Migrasi Atasan Langsung Dosen",      "migrasiAtasanLangsungDosen")
    .addToUi();
}

// ============================================================
// CEK KONEKSI
// ============================================================
function cekKoneksi() {
  if (cekKonfigurasi_()) return;
  try {
    const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/data_utama?limit=1", {
      headers: buildHeaders_(),
      muteHttpExceptions: true
    });
    const code = r.getResponseCode();
    if (code === 200) {
      alertSafe_("✅ Koneksi berhasil ke Supabase!\nURL: " + SUPABASE_URL);
    } else {
      let extraInfo = "";
      try {
        const listRes = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/", {
          headers: buildHeaders_(),
          muteHttpExceptions: true
        });
        if (listRes.getResponseCode() === 200) {
          const spec = JSON.parse(listRes.getContentText());
          const paths = Object.keys(spec.paths || {})
            .map(p => p.replace(/^\/|\?.*$/g, ''))
            .filter(p => p !== "");
          extraInfo = "\n\nTabel terdeteksi di Supabase: " + JSON.stringify(paths);
        } else {
          extraInfo = "\n\n(Gagal mengambil list tabel, status: " + listRes.getResponseCode() + ")";
        }
      } catch (listErr) {
        extraInfo = "\n\n(Error saat mengambil list tabel: " + listErr.message + ")";
      }
      alertSafe_(
        "❌ Koneksi gagal. Status: " + code + "\n" + r.getContentText() + extraInfo
      );
    }
  } catch(e) {
    alertSafe_("❌ Error: " + e.message);
  }
}

// ============================================================
// MIGRASI SEMUA
// ============================================================
function migrasiSemuaData() {
  if (cekKonfigurasi_()) return;
  if (!confirmSafe_("Migrasi data (Data Utama, User Roles, Templates, Pimpinan, Jenis Tutam, Atasan Langsung, Akses Kontrak, & Data PDDIKTI) ke Supabase?\n(Data Utama lama di Supabase akan terhapus total dan diganti dengan data dari Spreadsheet)", "Konfirmasi")) return;

  const r1 = migrasiDataUtama();
  const r2 = migrasiUserRoles();
  const r3 = migrasiTemplates();
  const r4 = migrasiUsulanKp();
  const r5 = migrasiUsulanPensiun();
  const r6 = migrasiUsulanKontrak();
  const r7 = migrasiPimpinan();
  const r8 = migrasiJenisTutam();
  const r9 = migrasiAtasanLangsung();
  const r10 = migrasiAksesKontrakMandiri();
  const r11 = migrasiDataPddikti();

  alertSafe_(
    "Data Utama: "       + r1.berhasil + " OK, " + r1.gagal + " gagal\n" +
    "User Roles: "       + r2.berhasil + " OK, " + r2.gagal + " gagal\n" +
    "Templates: "        + r3.berhasil + " OK, " + r3.gagal + " gagal\n" +
    "Pimpinan: "         + r7.berhasil + " OK, " + r7.gagal + " gagal\n" +
    "Jenis Tutam: "      + r8.berhasil + " OK, " + r8.gagal + " gagal\n" +
    "Atasan Langsung: "  + r9.berhasil + " OK, " + r9.gagal + " gagal\n" +
    "Akses Kontrak: "    + r10.berhasil + " OK, " + r10.gagal + " gagal\n" +
    "Data PDDIKTI: "     + r11.berhasil + " OK, " + r11.gagal + " gagal\n\n" +
    "Catatan: Sheet Usulan KP, Usulan Pensiun, & Usulan Kontrak dilewati (dikelola langsung di web).",
    "Selesai!"
  );
}

// ============================================================
// MIGRASI SHEET: Data Utama
// ============================================================
function migrasiDataUtama() {
  const ss    = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0,gagal:0}; }
  const sheet = ss.getSheetByName(SHEET_DATA_UTAMA);
  if (!sheet) { Logger.log("Sheet Data Utama tidak ditemukan"); return {berhasil:0,gagal:0}; }

  const values  = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0,gagal:0};

  const headers  = values[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
  let berhasil = 0, gagal = 0;
  const BATCH = 50;
  let batch  = [];

  // Daftar kolom resmi di database tabel data_utama
  const COLUMNS_DATA_UTAMA = [
    'no', 'nip', 'karpeg', 'nidn', 'nuptk', 'nama_lengkap', 'nama', 'nama_pada_upacara', 
    'tmp_lhr', 'tgl_lhr', 'jns_kel', 'agama', 'status_menikah', 'tmt_pengangkatan', 
    'golongan', 'pangkat', 'tmt_gol', 'jabatan', 'jenis_jab', 'tmt_jab', 'kum', 
    'tmt_kum', 'pendidikan', 'jurusan', 'thn_lulus', 'kepakaran', 'status_bekerja', 
    'tmt_status_bekerja', 'akhir_tmt_status_bekerja', 'jenis_peg', 'status_kepegawaian', 
    'tmt_pensiun_bup', 'unit_es_ii', 'unit_es_iii', 'unit_es_iv', 'tmt_awal_bekerja_di_undip', 
    'jalur_masuk', 'keterangan'
  ];

  const nipIdx = headers.indexOf('nip');
  if (nipIdx === -1) {
    Logger.log("Kolom 'NIP' tidak ditemukan di sheet Data Utama!");
    return {berhasil: 0, gagal: values.length - 1};
  }

  // Hapus seluruh data lama di tabel data_utama Supabase sebelum memasukkan data baru
  try {
    const delRes = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/data_utama?nip=not.is.null", {
      method:  "DELETE",
      headers: buildHeaders_(),
      muteHttpExceptions: true
    });
    const delCode = delRes.getResponseCode();
    if (delCode === 200 || delCode === 204) {
      Logger.log("Berhasil menghapus seluruh data lama di tabel data_utama Supabase.");
    } else {
      Logger.log("Peringatan saat menghapus data lama data_utama: " + delCode + " " + delRes.getContentText());
    }
  } catch(delErr) {
    Logger.log("Error saat menghapus data lama data_utama: " + delErr.message);
  }

  function flushBatch() {
    if (!batch.length) return;
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/data_utama?on_conflict=nip", {
        method:  "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) { berhasil += batch.length; }
      else { Logger.log("GAGAL data_utama batch: " + code + " " + r.getContentText()); gagal += batch.length; }
    } catch(e) { Logger.log("ERROR data_utama: " + e.message); gagal += batch.length; }
    batch = [];
    Utilities.sleep(200);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;
    const nip = String(row[nipIdx] || '').trim();
    if (!nip) continue;

    const obj = {};
    COLUMNS_DATA_UTAMA.forEach(col => obj[col] = null);
    headers.forEach((key, idx) => {
      if (key && COLUMNS_DATA_UTAMA.indexOf(key) !== -1) {
        const val = safeCellValue_(row[idx]);
        if (val !== null && val !== '') obj[key] = val;
      }
    });
    batch.push(obj);
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("data_utama: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: User Roles
// ============================================================
function migrasiUserRoles() {
  const ss    = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0,gagal:0}; }
  const sheet = ss.getSheetByName(SHEET_USER_ROLES);
  if (!sheet) { Logger.log("Sheet User Roles tidak ditemukan"); return {berhasil:0,gagal:0}; }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0,gagal:0};

  let berhasil = 0, gagal = 0;

  for (let i = 1; i < values.length; i++) {
    const nip = String(values[i][0] || '').trim();
    if (!nip) continue;

    const payload = {
      nip:            nip,
      nama:           String(values[i][1] || '').trim(),
      role:           String(values[i][2] || 'normal').trim(),
      diubah_oleh:    String(values[i][3] || '').trim(),
      tanggal_diubah: values[i][4] ? new Date(values[i][4]).toISOString() : new Date().toISOString()
    };

    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/user_roles", {
        method:  "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) berhasil++;
      else { Logger.log("GAGAL role NIP " + nip + ": " + code); gagal++; }
    } catch(e) { Logger.log("ERROR role " + nip + ": " + e.message); gagal++; }
    Utilities.sleep(50);
  }

  Logger.log("user_roles: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: Templates
// ============================================================
function migrasiTemplates() {
  const ss    = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0,gagal:0}; }
  const sheet = ss.getSheetByName(SHEET_TEMPLATES);
  if (!sheet) { Logger.log("Sheet Templates tidak ditemukan (wajar jika belum ada template)"); return {berhasil:0,gagal:0}; }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0,gagal:0};

  let berhasil = 0, gagal = 0;

  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    if (!id) continue;

    const payload = {
      id:          id,
      judul:       String(values[i][1] || '').trim(),
      file_id:     String(values[i][2] || '').trim(),
      layanan:     String(values[i][3] || '').trim(),
      sub_menu:    String(values[i][4] || '').trim(),
      dibuat_pada: values[i][5] ? new Date(values[i][5]).toISOString() : new Date().toISOString()
    };

    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/templates?on_conflict=id", {
        method:  "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) berhasil++;
      else { Logger.log("GAGAL template " + id + ": " + code + " " + r.getContentText()); gagal++; }
    } catch(e) { Logger.log("ERROR template " + id + ": " + e.message); gagal++; }
    Utilities.sleep(50);
  }

  Logger.log("templates: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: Usulan KP
// ============================================================
function migrasiUsulanKp() {
  Logger.log("usulan_kp: dilewati (isinya tidak dimigrasi atas permintaan user)");
  return {berhasil: 0, gagal: 0};
}

// ============================================================
// MIGRASI SHEET: Usulan Pensiun
// ============================================================
function migrasiUsulanPensiun() {
  Logger.log("usulan_pensiun: dilewati (isinya tidak dimigrasi atas permintaan user)");
  return {berhasil: 0, gagal: 0};
}

// ============================================================
// MIGRASI SHEET: Usulan Kontrak
// ============================================================
function migrasiUsulanKontrak() {
  Logger.log("usulan_kontrak: dilewati (isinya dikelola langsung di sistem web Supabase)");
  return {berhasil: 0, gagal: 0};
}

// ============================================================
// MIGRASI SHEET: Pimpinan
// ============================================================
function migrasiPimpinan() {
  const ss    = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0,gagal:0}; }
  const sheet = ss.getSheetByName(SHEET_PIMPINAN);
  if (!sheet) { Logger.log("Sheet Pimpinan tidak ditemukan"); return {berhasil:0,gagal:0}; }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0,gagal:0};

  let berhasil = 0, gagal = 0;
  const BATCH = 50;
  let batch  = [];

  function flushBatch() {
    if (!batch.length) return;
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/pimpinan", {
        method:  "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) { berhasil += batch.length; }
      else { Logger.log("GAGAL pimpinan batch: " + code + " " + r.getContentText()); gagal += batch.length; }
    } catch(e) { Logger.log("ERROR pimpinan: " + e.message); gagal += batch.length; }
    batch = [];
    Utilities.sleep(200);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;
    const namaPimpinan = String(row[0] || '').trim();
    const unitEsIi     = String(row[1] || '').trim();
    if (!namaPimpinan && !unitEsIi) continue;

    const payload = {
      nama_pimpinan: namaPimpinan,
      unit_es_ii:    unitEsIi
    };
    batch.push(payload);
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("pimpinan: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: Jenis tutam
// ============================================================
function migrasiJenisTutam() {
  const ss    = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0,gagal:0}; }
  const sheet = ss.getSheetByName(SHEET_JENIS_TUTAM) || ss.getSheetByName('Jenis Tutam');
  if (!sheet) { Logger.log("Sheet Jenis tutam tidak ditemukan"); return {berhasil:0,gagal:0}; }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0,gagal:0};

  const rawHeaders = values[0];
  const headers = rawHeaders.map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
  
  let berhasil = 0, gagal = 0;
  const BATCH = 50;
  let batch  = [];
  const seenKeys = new Set();

  // Peta alias nama kolom header sheet ke kolom database Supabase
  function mapHeaderToColumn(hKey) {
    if (!hKey) return null;
    if (['no', 'nomor', 'id'].indexOf(hKey) !== -1) return 'no';
    if (['jenis_tutam', 'jenis_tugas_tambahan', 'tugas_tambahan', 'nama_jenis_tutam', 'nama_tutam', 'nama_tugas_tambahan', 'jabatan', 'nama', 'jenis', 'sub_unit'].indexOf(hKey) !== -1) return 'jenis_tutam';
    if (['departemen', 'dept', 'bagian'].indexOf(hKey) !== -1) return 'departemen';
    if (['unit_es_ii', 'unit', 'unit_kerja', 'fakultas'].indexOf(hKey) !== -1) return 'unit_es_ii';
    if (['keterangan', 'ket', 'deskripsi'].indexOf(hKey) !== -1) return 'keterangan';
    return null;
  }

  function flushBatch() {
    if (!batch.length) return;
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/jenis_tutam?on_conflict=jenis_tutam", {
        method:  "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) { berhasil += batch.length; }
      else { Logger.log("GAGAL jenis_tutam batch: " + code + " " + r.getContentText()); gagal += batch.length; }
    } catch(e) { Logger.log("ERROR jenis_tutam: " + e.message); gagal += batch.length; }
    batch = [];
    Utilities.sleep(200);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;

    // Pastikan seluruh object batch memiliki struktur KUNCI YANG SAMA KANONIKAL (menghindari error PGRST102)
    const obj = {
      no: null,
      jenis_tutam: null,
      departemen: null,
      unit_es_ii: null,
      keterangan: null
    };

    headers.forEach((hKey, idx) => {
      const targetCol = mapHeaderToColumn(hKey);
      if (targetCol) {
        const cellVal = safeCellValue_(row[idx]);
        if (cellVal !== null && cellVal !== '') {
          obj[targetCol] = cellVal;
        }
      }
    });

    // Fallback: Jika 'jenis_tutam' tidak terisi dari alias header, gunakan sel ber-isi pertama yang bukan 'no'
    if (!obj.jenis_tutam) {
      for (let idx = 0; idx < row.length; idx++) {
        const hKey = headers[idx];
        const targetCol = mapHeaderToColumn(hKey);
        if (targetCol !== 'no') {
          const val = safeCellValue_(row[idx]);
          if (val) {
            obj.jenis_tutam = val;
            break;
          }
        }
      }
    }

    // Wajib ada nilai 'jenis_tutam' agar tidak melanggar not-null constraint di database
    if (!obj.jenis_tutam) continue;

    // Deduplikasi key 'jenis_tutam' agar tidak gagal karena duplicate key dalam 1 batch
    const keyLower = String(obj.jenis_tutam).trim().toLowerCase();
    if (seenKeys.has(keyLower)) continue;
    seenKeys.add(keyLower);

    batch.push(obj);
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("jenis_tutam: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: Atasan Langsung (Semua Pejabat Tugas Tambahan)
// Migrasi penuh setiap pejabat tanpa membuang baris ber-prodi kosong/sama.
// ============================================================
function migrasiAtasanLangsung(dryRun) {
  if (!dryRun && cekKonfigurasi_()) return { berhasil: 0, gagal: 0 };
  const ss = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return { berhasil: 0, gagal: 0 }; }

  const sheet = ss.getSheetByName(SHEET_ATASAN_LANGSUNG)
             || ss.getSheetByName('Atasan_Langsung')
             || ss.getSheetByName('atasan_langsung')
             || ss.getSheetByName('Atasan langsung')
             || ss.getSheetByName('Atasan')
             || ss.getSheetByName('Data Atasan')
             || ss.getSheetByName('Daftar Atasan');

  if (!sheet) {
    Logger.log("Sheet Atasan Langsung tidak ditemukan");
    return { berhasil: 0, gagal: 0, missingSheet: true };
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return { berhasil: 0, gagal: 0, totalSheet: 0 };

  const headers = values[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
  const dataUtamaMap = buildDataUtamaLookupForAtasan_(ss);

  const hasExplicitEs2 = headers.some(h => ['unit_es_ii', 'fakultas', 'direktorat', 'biro', 'sekolah', 'lembaga', 'upt', 'unit_eselon_ii', 'unit_es_2'].indexOf(h) !== -1 || h.indexOf('es_ii') !== -1 || h.indexOf('es_2') !== -1);

  function mapHeaderToAtasanCol(hKey) {
    if (!hKey) return null;
    if (['nip', 'nip_atasan', 'nip_atasan_langsung', 'nppu', 'nupk', 'nip_nppu_nupk', 'nik', 'nip_penilai', 'nip_pejabat_penilai', 'nip_pejabat'].indexOf(hKey) !== -1) return 'nip';
    if (['nama_lengkap', 'nama', 'nama_atasan', 'nama_atasan_langsung', 'nama_pejabat', 'nama_penilai', 'pejabat_penilai', 'atasan_langsung', 'nama_pejabat_penilai', 'pejabat'].indexOf(hKey) !== -1) return 'nama_lengkap';
    if (['jenis_peg', 'jenis_pegawai', 'kategori_pegawai', 'kategori', 'status_pegawai'].indexOf(hKey) !== -1 || hKey.indexOf('jenis_peg') !== -1) return 'jenis_peg';
    if (['pangkat', 'pangkat_gol', 'pangkat_atasan'].indexOf(hKey) !== -1) return 'pangkat';
    if (['golongan', 'gol', 'gol_ruang', 'golongan_atasan'].indexOf(hKey) !== -1) return 'golongan';
    if (['jabatan', 'jab', 'jabatan_struktural', 'jabatan_atasan', 'jabatan_penilai', 'jabatan_fungsional'].indexOf(hKey) !== -1) return 'jabatan';
    if (['detail_tutam', 'detail_tugas_tambahan', 'detail_tutam_atasan', 'tutam_atasan_langsung'].indexOf(hKey) !== -1 || hKey.indexOf('detail_tutam') !== -1 || hKey.indexOf('detail_tugas') !== -1) return 'detail_tutam';
    if (['tutam', 'tugas_tambahan', 'jabatan_tambahan', 'tutam_atasan', 'jenis_tutam', 'nama_tutam'].indexOf(hKey) !== -1 || hKey.indexOf('tutam') !== -1) return 'tutam';
    if (['unit_es_iv', 'unit_esiv', 'unit_es_4', 'unit_eselon_iv', 'unit_kerja_es_iv', 'prodi', 'program_studi', 'nama_prodi', 'jurusan', 'subbagian', 'sub_bagian', 'sub_unit', 'layanan', 'seksi', 'laboratorium', 'lab'].indexOf(hKey) !== -1 || hKey.indexOf('es_iv') !== -1 || hKey.indexOf('esiv') !== -1 || hKey.indexOf('es_4') !== -1 || hKey.indexOf('subbag') !== -1 || hKey.indexOf('sub_bag') !== -1 || hKey.indexOf('prodi') !== -1) return 'prodi';
    if (['unit_es_iii', 'unit_esiii', 'unit_es_3', 'unit_eselon_iii', 'bagian', 'departemen', 'bidang', 'subdirektorat'].indexOf(hKey) !== -1 || hKey.indexOf('es_iii') !== -1 || hKey.indexOf('esiii') !== -1 || hKey.indexOf('es_3') !== -1 || hKey.indexOf('bagian') !== -1 || hKey.indexOf('departemen') !== -1 || hKey.indexOf('bidang') !== -1 || hKey.indexOf('subdirektorat') !== -1) return 'unit_es_iii';
    if (['unit_es_ii', 'fakultas', 'direktorat', 'biro', 'sekolah', 'lembaga', 'upt', 'unit_eselon_ii', 'unit_es_2'].indexOf(hKey) !== -1 || hKey.indexOf('es_ii') !== -1 || hKey.indexOf('esii') !== -1 || hKey.indexOf('es_2') !== -1 || hKey.indexOf('fakultas') !== -1 || hKey.indexOf('direktorat') !== -1) return 'unit_es_ii';
    if (['unit', 'unit_kerja'].indexOf(hKey) !== -1) return hasExplicitEs2 ? 'prodi' : 'unit_es_ii';
    return null;
  }

  const mappedColumns = {};
  const unmappedHeaders = [];
  headers.forEach((hKey, idx) => {
    const col = mapHeaderToAtasanCol(hKey);
    if (col) mappedColumns[hKey || ('col_' + idx)] = col;
    else if (hKey) unmappedHeaders.push(hKey);
  });

  const stats = {
    totalSheet: 0, validRows: 0, berhasil: 0, gagal: 0,
    nipKosong: 0, duplikatExactKey: 0, tanpaProdi: 0, tanpaUnitEs3: 0, tanpaDetailTutam: 0,
    unmappedHeaders: unmappedHeaders,
    duplikatSample: []
  };
  const BATCH = 50;
  let batch = [];
  const seenKey = new Set();

  function flushBatch() {
    if (!batch.length || dryRun) { batch = []; return; }
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/atasan_langsung?on_conflict=nip,unit_es_ii_norm,unit_es_iii_norm,prodi_norm,tutam_key", {
        method: "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) { stats.berhasil += batch.length; }
      else { Logger.log("GAGAL atasan_langsung batch: " + code + " " + r.getContentText()); stats.gagal += batch.length; }
    } catch(e) { Logger.log("ERROR atasan_langsung: " + e.message); stats.gagal += batch.length; }
    batch = [];
    Utilities.sleep(150);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;
    stats.totalSheet++;

    const obj = {
      nip: '',
      nama_lengkap: '',
      jenis_peg: null,
      pangkat: null,
      golongan: null,
      jabatan: null,
      tutam: null,
      unit_es_ii: null,
      unit_es_iii: null,
      prodi: null,
      detail_tutam: null
    };

    headers.forEach((hKey, idx) => {
      const targetCol = mapHeaderToAtasanCol(hKey);
      if (!targetCol) return;
      if (targetCol === 'nip') {
        const cleaned = cleanNipText_(row[idx]);
        if (cleaned) obj.nip = cleaned;
      } else {
        const cellVal = safeCellValue_(row[idx]);
        if (cellVal !== null && cellVal !== '' && !obj[targetCol]) {
          obj[targetCol] = cellVal;
        }
      }
    });

    if (!obj.nip) { stats.nipKosong++; continue; }

    // Auto-fill kolom profil kosong dari Data Utama agar tracking konsisten
    const ref = dataUtamaMap[obj.nip];
    if (ref) {
      if (!obj.nama_lengkap && ref.nama) obj.nama_lengkap = ref.nama;
      if (!obj.jenis_peg && ref.jenis_peg) obj.jenis_peg = ref.jenis_peg;
      if (!obj.pangkat && ref.pangkat) obj.pangkat = ref.pangkat;
      if (!obj.golongan && ref.golongan) obj.golongan = ref.golongan;
      if (!obj.jabatan && !obj.tutam && ref.jabatan) obj.jabatan = ref.jabatan;
      if (!obj.unit_es_ii && ref.unit_es_ii) obj.unit_es_ii = ref.unit_es_ii;
    }

    if (!obj.nama_lengkap) obj.nama_lengkap = obj.nip;
    const effectiveJabatan = obj.tutam || obj.jabatan || null;
    const effectiveDetailTutam = obj.detail_tutam || obj.tutam || null;
    const prodiNorm = normalizeOrgKey_(obj.prodi);
    const unitEs3Norm = normalizeOrgKey_(obj.unit_es_iii);
    const unitEs2Norm = normalizeOrgKey_(obj.unit_es_ii);
    const tutamKey = normalizeOrgKey_(((obj.tutam || obj.jabatan || '') + ' ' + (obj.detail_tutam || '')).trim());
    if (!prodiNorm) stats.tanpaProdi++;
    if (!unitEs3Norm) stats.tanpaUnitEs3++;
    if (!effectiveDetailTutam) stats.tanpaDetailTutam++;

    // Deduplikasi hanya untuk kombinasi identik penuh (nip, unit_es_ii_norm, unit_es_iii_norm, prodi_norm, tutam_key)
    const dedupeKey = [obj.nip, unitEs2Norm, unitEs3Norm, prodiNorm, tutamKey].join('|');
    if (seenKey.has(dedupeKey)) {
      stats.duplikatExactKey++;
      if (stats.duplikatSample.length < 10) {
        stats.duplikatSample.push('Baris ' + (i + 1) + ': ' + obj.nip + ' | ' + obj.nama_lengkap + ' | ' + (effectiveJabatan || '-') + ' | ' + (effectiveDetailTutam || '-'));
      }
      continue;
    }
    seenKey.add(dedupeKey);

    stats.validRows++;
    batch.push({
      nip: obj.nip,
      nama_lengkap: obj.nama_lengkap,
      jenis_peg: obj.jenis_peg,
      pangkat: obj.pangkat,
      golongan: obj.golongan,
      jabatan: effectiveJabatan,
      unit_es_ii: obj.unit_es_ii,
      unit_es_ii_norm: unitEs2Norm,
      unit_es_iii: unitEs3Norm ? obj.unit_es_iii : null,
      unit_es_iii_norm: unitEs3Norm,
      prodi: prodiNorm ? obj.prodi : null,
      prodi_norm: prodiNorm,
      detail_tutam: effectiveDetailTutam,
      tutam_key: tutamKey,
      aktif: true,
      updated_at: new Date().toISOString()
    });
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("atasan_langsung mappedColumns: " + JSON.stringify(mappedColumns));
  Logger.log("atasan_langsung (semua pejabat tutam): " + JSON.stringify(stats));
  if (!dryRun) {
    alertSafe_("Migrasi Sheet Atasan Langsung selesai.\n" + JSON.stringify(stats, null, 2), "Migrasi Atasan Langsung");
  }
  return stats;
}

// ============================================================
// HELPER NORMALISASI & KLASIFIKASI ATASAN SPLIT (TENDIK & DOSEN)
// ============================================================
function normalizeOrgKey_(raw) {
  const pre = String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, '')
    .trim()
    .toLowerCase();
  const invalid = { '-': 1, '--': 1, '---': 1, 'n/a': 1, 'n a': 1, 'na': 1, 'null': 1, 'undefined': 1, 'tidak ada': 1, 'belum diisi': 1, 'kosong': 1 };
  if (!pre || invalid[pre]) return '';
  const cleaned = pre
    .replace(/[–—]/g, '-')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (!cleaned || invalid[cleaned]) ? '' : cleaned;
}

function cleanNipText_(val) {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s.replace(/\s+/g, '');
}

function classifyTendikJabatanLevel_(jabatan, detailTutam) {
  const combined = (String(jabatan || '') + ' ' + String(detailTutam || '')).toLowerCase();
  if (/\bsupervisor\b/.test(combined)) return 'SUPERVISOR';
  if (/\bmanajer\b|\bmanager\b/.test(combined)) return 'MANAJER';
  return null;
}

function classifyDosenJabatanLevel_(jabatan, detailTutam) {
  const combined = (String(jabatan || '') + ' ' + String(detailTutam || '')).toLowerCase();
  if (/\bsupervisor\b|\bmanajer\b|\bmanager\b/.test(combined)) return null;
  if (/\bketua\s+program\s+studi\b|\bketua\s+prodi\b|\bkaprodi\b|\bkps\b/.test(combined)) return 'KETUA_PRODI';
  return null;
}

function buildDataUtamaLookupForAtasan_(ss) {
  const map = {};
  try {
    const duSheet = ss.getSheetByName(SHEET_DATA_UTAMA);
    if (!duSheet) return map;
    const duValues = duSheet.getDataRange().getValues();
    if (duValues.length < 2) return map;
    const duHeaders = duValues[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
    const nCol = duHeaders.indexOf('nip');
    const nlCol = duHeaders.indexOf('nama_lengkap') !== -1 ? duHeaders.indexOf('nama_lengkap') : duHeaders.indexOf('nama');
    const jpCol = duHeaders.indexOf('jenis_peg') !== -1 ? duHeaders.indexOf('jenis_peg') : duHeaders.indexOf('jenis_pegawai');
    const pCol = duHeaders.indexOf('pangkat');
    const gCol = duHeaders.indexOf('golongan');
    const jCol = duHeaders.indexOf('jabatan');
    const u2Col = duHeaders.indexOf('unit_es_ii');
    for (let j = 1; j < duValues.length; j++) {
      const r = duValues[j];
      const duNip = cleanNipText_(r[nCol]);
      if (duNip) {
        map[duNip] = {
          nama: nlCol !== -1 ? String(r[nlCol] || '').trim() : '',
          jenis_peg: jpCol !== -1 ? String(r[jpCol] || '').trim() : '',
          pangkat: pCol !== -1 ? String(r[pCol] || '').trim() : '',
          golongan: gCol !== -1 ? String(r[gCol] || '').trim() : '',
          jabatan: jCol !== -1 ? String(r[jCol] || '').trim() : '',
          unit_es_ii: u2Col !== -1 ? String(r[u2Col] || '').trim() : ''
        };
      }
    }
  } catch (e) {
    Logger.log("Peringatan membaca Data Utama: " + e.message);
  }
  return map;
}

function extractUnitFromDetailTutam_(detailTutam) {
  const raw = String(detailTutam || '').trim();
  if (!raw) return '';
  const stripped = raw
    .replace(/^(?:(?:plt|pjs|plh)\.?\s+)?(?:supervisor|manajer|manager|ketua\s+program\s+studi|ketua\s+prodi|kaprodi|kepala|koordinator)\s+/i, '')
    .replace(/^(?:pada|di|urusan)\s+/i, '')
    .trim();
  return stripped || raw;
}

// ============================================================
// MIGRASI SHEET: Atasan_Langsung_Tendik -> atasan_langsung_tendik
// ============================================================
function migrasiAtasanLangsungTendik(dryRun) {
  if (!dryRun && cekKonfigurasi_()) return { berhasil: 0, gagal: 0 };
  const ss = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return { berhasil: 0, gagal: 0 }; }

  const sheet = ss.getSheetByName(SHEET_ATASAN_TENDIK)
             || ss.getSheetByName('Atasan Langsung Tendik')
             || ss.getSheetByName('atasan_langsung_tendik');
  if (!sheet) {
    alertSafe_("Sheet 'Atasan_Langsung_Tendik' tidak ditemukan di Spreadsheet.");
    return { berhasil: 0, gagal: 0, missingSheet: true };
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return { berhasil: 0, gagal: 0, totalSheet: 0 };

  const headers = values[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
  const dataUtamaMap = buildDataUtamaLookupForAtasan_(ss);

  function mapHeaderTendik(hKey) {
    if (!hKey) return null;
    if (['nip', 'nip_atasan', 'nip_atasan_langsung', 'nppu', 'nupk', 'nip_nppu_nupk'].indexOf(hKey) !== -1) return 'nip';
    if (['nama_lengkap', 'nama', 'nama_atasan', 'nama_atasan_langsung', 'atasan_langsung'].indexOf(hKey) !== -1) return 'nama_lengkap';
    if (['pangkat', 'pangkat_gol', 'pangkat_atasan'].indexOf(hKey) !== -1) return 'pangkat';
    if (['golongan', 'gol', 'gol_ruang', 'golongan_atasan'].indexOf(hKey) !== -1) return 'golongan';
    if (['jabatan', 'jab', 'jabatan_struktural', 'jabatan_atasan', 'peran_atasan', 'jabatan_level'].indexOf(hKey) !== -1) return 'jabatan';
    if (['detail_tutam', 'detail_tugas_tambahan', 'detail_tutam_atasan', 'tutam_atasan_langsung'].indexOf(hKey) !== -1 || hKey.indexOf('detail_tutam') !== -1) return 'detail_tutam';
    if (['tutam', 'tugas_tambahan', 'jenis_tutam', 'nama_tutam'].indexOf(hKey) !== -1 || hKey.indexOf('tutam') !== -1) return 'tutam';
    if (['unit_kode', 'kode_unit', 'id_unit'].indexOf(hKey) !== -1) return 'unit_kode';
    if (['unit_es_ii', 'fakultas', 'direktorat', 'biro', 'sekolah', 'lembaga', 'upt', 'unit_eselon_ii', 'unit_es_2'].indexOf(hKey) !== -1) return 'unit_es_ii';
    if (['unit_es_iii', 'unit_esiii', 'unit_es_3', 'bagian', 'departemen', 'bidang', 'subdirektorat'].indexOf(hKey) !== -1) return 'departemen';
    if (['unit_kerja', 'unit_es_iv', 'unit_esiv', 'unit_es_4', 'unit_eselon_iv', 'sub_unit', 'subbagian', 'sub_bagian', 'prodi', 'unit', 'layanan'].indexOf(hKey) !== -1) return 'unit_kerja';
    return null;
  }

  const stats = {
    totalSheet: 0, validRows: 0, berhasil: 0, gagal: 0,
    nipKosong: 0, duplikatNip: 0, jabatanTidakDikenali: 0, unitKosong: 0
  };
  const seenNip = new Set();
  const seenKey = new Set();
  const batch = [];
  const BATCH = 50;

  function flushBatch() {
    if (!batch.length || dryRun) { batch.length = 0; return; }
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/atasan_langsung_tendik?on_conflict=nip,unit_norm,jabatan_level", {
        method: "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) stats.berhasil += batch.length;
      else { Logger.log("GAGAL atasan_langsung_tendik: " + code + " " + r.getContentText()); stats.gagal += batch.length; }
    } catch (e) {
      Logger.log("ERROR atasan_langsung_tendik: " + e.message);
      stats.gagal += batch.length;
    }
    batch.length = 0;
    Utilities.sleep(150);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;
    stats.totalSheet++;

    const obj = { nip: '', nama_lengkap: '', pangkat: null, golongan: null, jabatan: '', tutam: '', unit_kode: null, unit_es_ii: null, departemen: '', unit_kerja: '', detail_tutam: null };
    headers.forEach((hKey, idx) => {
      const col = mapHeaderTendik(hKey);
      if (!col) return;
      if (col === 'nip') obj.nip = cleanNipText_(row[idx]);
      else {
        const v = safeCellValue_(row[idx]);
        if (v !== null && v !== '' && !obj[col]) obj[col] = v;
      }
    });

    if (!obj.nip) { stats.nipKosong++; continue; }
    if (seenNip.has(obj.nip)) stats.duplikatNip++;
    seenNip.add(obj.nip);

    const ref = dataUtamaMap[obj.nip];
    if (ref) {
      if (!obj.nama_lengkap && ref.nama) obj.nama_lengkap = ref.nama;
      if (!obj.pangkat && ref.pangkat) obj.pangkat = ref.pangkat;
      if (!obj.golongan && ref.golongan) obj.golongan = ref.golongan;
      if (!obj.jabatan && !obj.tutam && ref.jabatan) obj.jabatan = ref.jabatan;
      if (!obj.unit_es_ii && ref.unit_es_ii) obj.unit_es_ii = ref.unit_es_ii;
    }

    const effectiveJabatan = obj.tutam || obj.jabatan || '';
    const effectiveDetailTutam = obj.detail_tutam || obj.tutam || null;
    const level = classifyTendikJabatanLevel_(effectiveJabatan, effectiveDetailTutam);
    if (!level) { stats.jabatanTidakDikenali++; continue; }

    const effectiveUnit = obj.unit_kerja || obj.departemen || extractUnitFromDetailTutam_(obj.detail_tutam);
    const unitNorm = normalizeOrgKey_(effectiveUnit);
    if (!unitNorm) { stats.unitKosong++; continue; }

    const dedupeKey = obj.nip + '|' + unitNorm + '|' + level;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    stats.validRows++;
    batch.push({
      nip: obj.nip,
      nama_lengkap: obj.nama_lengkap || obj.nip,
      jabatan: effectiveJabatan || level,
      jabatan_level: level,
      pangkat: obj.pangkat,
      golongan: obj.golongan,
      unit_kode: obj.unit_kode,
      unit_es_ii: obj.unit_es_ii,
      unit_kerja: effectiveUnit,
      unit_norm: unitNorm,
      detail_tutam: effectiveDetailTutam,
      aktif: true,
      updated_at: new Date().toISOString()
    });
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("atasan_langsung_tendik: " + JSON.stringify(stats));
  if (!dryRun) {
    alertSafe_("Migrasi Atasan Langsung Tendik selesai.\n" + JSON.stringify(stats, null, 2), "Migrasi Tendik");
  }
  return stats;
}

// ============================================================
// MIGRASI SHEET: Atasan_Langsung_Dosen -> atasan_langsung_dosen
// ============================================================
function migrasiAtasanLangsungDosen(dryRun) {
  if (!dryRun && cekKonfigurasi_()) return { berhasil: 0, gagal: 0 };
  const ss = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return { berhasil: 0, gagal: 0 }; }

  const sheet = ss.getSheetByName(SHEET_ATASAN_DOSEN)
             || ss.getSheetByName('Atasan Langsung Dosen')
             || ss.getSheetByName('atasan_langsung_dosen');
  if (!sheet) {
    alertSafe_("Sheet 'Atasan_Langsung_Dosen' tidak ditemukan di Spreadsheet.");
    return { berhasil: 0, gagal: 0, missingSheet: true };
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return { berhasil: 0, gagal: 0, totalSheet: 0 };

  const headers = values[0].map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));
  const dataUtamaMap = buildDataUtamaLookupForAtasan_(ss);

  function mapHeaderDosen(hKey) {
    if (!hKey) return null;
    if (['nip', 'nip_atasan', 'nip_atasan_langsung', 'nppu', 'nupk', 'nip_nppu_nupk'].indexOf(hKey) !== -1) return 'nip';
    if (['nama_lengkap', 'nama', 'nama_atasan', 'nama_atasan_langsung', 'atasan_langsung'].indexOf(hKey) !== -1) return 'nama_lengkap';
    if (['pangkat', 'pangkat_gol', 'pangkat_atasan'].indexOf(hKey) !== -1) return 'pangkat';
    if (['golongan', 'gol', 'gol_ruang', 'golongan_atasan'].indexOf(hKey) !== -1) return 'golongan';
    if (['jabatan', 'jab', 'jabatan_struktural', 'jabatan_atasan', 'peran_atasan', 'jabatan_level'].indexOf(hKey) !== -1) return 'jabatan';
    if (['detail_tutam', 'detail_tugas_tambahan', 'detail_tutam_atasan', 'tutam_atasan_langsung'].indexOf(hKey) !== -1 || hKey.indexOf('detail_tutam') !== -1) return 'detail_tutam';
    if (['tutam', 'tugas_tambahan', 'jenis_tutam', 'nama_tutam'].indexOf(hKey) !== -1 || hKey.indexOf('tutam') !== -1) return 'tutam';
    if (['prodi_kode', 'kode_prodi', 'id_prodi'].indexOf(hKey) !== -1) return 'prodi_kode';
    if (['unit_es_ii', 'fakultas', 'sekolah', 'unit_eselon_ii', 'unit_es_2'].indexOf(hKey) !== -1) return 'unit_es_ii';
    if (['prodi', 'program_studi', 'nama_prodi', 'unit_es_iv', 'unit_es_4', 'jurusan'].indexOf(hKey) !== -1) return 'prodi';
    return null;
  }

  const stats = {
    totalSheet: 0, validRows: 0, berhasil: 0, gagal: 0,
    nipKosong: 0, duplikatNip: 0, jabatanTidakDikenali: 0, prodiKosong: 0
  };
  const seenNip = new Set();
  const seenKey = new Set();
  const batch = [];
  const BATCH = 50;

  function flushBatch() {
    if (!batch.length || dryRun) { batch.length = 0; return; }
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/atasan_langsung_dosen?on_conflict=nip,prodi_norm", {
        method: "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) stats.berhasil += batch.length;
      else { Logger.log("GAGAL atasan_langsung_dosen: " + code + " " + r.getContentText()); stats.gagal += batch.length; }
    } catch (e) {
      Logger.log("ERROR atasan_langsung_dosen: " + e.message);
      stats.gagal += batch.length;
    }
    batch.length = 0;
    Utilities.sleep(150);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;
    stats.totalSheet++;

    const obj = { nip: '', nama_lengkap: '', pangkat: null, golongan: null, jabatan: '', tutam: '', prodi_kode: null, unit_es_ii: null, prodi: '', detail_tutam: null };
    headers.forEach((hKey, idx) => {
      const col = mapHeaderDosen(hKey);
      if (!col) return;
      if (col === 'nip') obj.nip = cleanNipText_(row[idx]);
      else {
        const v = safeCellValue_(row[idx]);
        if (v !== null && v !== '' && !obj[col]) obj[col] = v;
      }
    });

    if (!obj.nip) { stats.nipKosong++; continue; }
    if (seenNip.has(obj.nip)) stats.duplikatNip++;
    seenNip.add(obj.nip);

    const ref = dataUtamaMap[obj.nip];
    if (ref) {
      if (!obj.nama_lengkap && ref.nama) obj.nama_lengkap = ref.nama;
      if (!obj.pangkat && ref.pangkat) obj.pangkat = ref.pangkat;
      if (!obj.golongan && ref.golongan) obj.golongan = ref.golongan;
      if (!obj.jabatan && !obj.tutam && ref.jabatan) obj.jabatan = ref.jabatan;
      if (!obj.unit_es_ii && ref.unit_es_ii) obj.unit_es_ii = ref.unit_es_ii;
    }

    const effectiveJabatan = obj.tutam || obj.jabatan || '';
    const effectiveDetailTutam = obj.detail_tutam || obj.tutam || null;
    const level = classifyDosenJabatanLevel_(effectiveJabatan, effectiveDetailTutam);
    if (!level) { stats.jabatanTidakDikenali++; continue; }

    const effectiveProdi = obj.prodi || extractUnitFromDetailTutam_(obj.detail_tutam);
    const prodiNorm = normalizeOrgKey_(effectiveProdi);
    if (!prodiNorm) { stats.prodiKosong++; continue; }

    const dedupeKey = obj.nip + '|' + prodiNorm;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    stats.validRows++;
    batch.push({
      nip: obj.nip,
      nama_lengkap: obj.nama_lengkap || obj.nip,
      jabatan: effectiveJabatan || 'Ketua Prodi',
      jabatan_level: 'KETUA_PRODI',
      pangkat: obj.pangkat,
      golongan: obj.golongan,
      prodi_kode: obj.prodi_kode,
      unit_es_ii: obj.unit_es_ii,
      prodi: effectiveProdi,
      prodi_norm: prodiNorm,
      detail_tutam: effectiveDetailTutam,
      aktif: true,
      updated_at: new Date().toISOString()
    });
    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("atasan_langsung_dosen: " + JSON.stringify(stats));
  if (!dryRun) {
    alertSafe_("Migrasi Atasan Langsung Dosen selesai.\n" + JSON.stringify(stats, null, 2), "Migrasi Dosen");
  }
  return stats;
}

function auditMigrasiAtasanSplit() {
  const tStats = migrasiAtasanLangsungTendik(true);
  const dStats = migrasiAtasanLangsungDosen(true);
  const aStats = migrasiAtasanLangsung(true);
  const report = [
    "=== LAPORAN AUDIT PRA-MIGRASI ATASAN LANGSUNG (3 SHEET) ===",
    "TENDIK        : " + JSON.stringify(tStats),
    "DOSEN         : " + JSON.stringify(dStats),
    "PEJABAT TUTAM : " + JSON.stringify(aStats)
  ].join("\n");
  Logger.log(report);
  alertSafe_(report, "Audit Atasan Tendik, Dosen & Pejabat Tutam");
  return { tendik: tStats, dosen: dStats, allPejabatTutam: aStats };
}

// ============================================================
// MIGRASI SHEET: Akses Kontrak Mandiri
// ============================================================
function migrasiAksesKontrakMandiri() {
  const ss = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0, gagal:0}; }

  const sheet = ss.getSheetByName(SHEET_AKSES_KONTRAK)
             || ss.getSheetByName('akses_kontrak_mandiri')
             || ss.getSheetByName('Akses Kontrak')
             || ss.getSheetByName('Kontrak Mandiri');

  if (!sheet) {
    Logger.log("Sheet Akses Kontrak Mandiri tidak ditemukan (wajar jika belum diatur)");
    return {berhasil:0, gagal:0};
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0, gagal:0};

  let berhasil = 0, gagal = 0;
  // Ambil baris terakhir untuk tiap kategori status kepegawaian (baris terakhir = status aktif)
  const peta = {};
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const kat = String(row[0] || '').trim();
    if (!kat) continue;
    const isAllowed = row[1] === true || String(row[1]).toUpperCase() === 'TRUE';
    peta[kat] = {
      kategori: kat,
      diizinkan: isAllowed,
      diubah_oleh: String(row[2] || '').trim() || null,
      tanggal_diubah: row[3] ? (row[3] instanceof Date ? row[3].toISOString() : new Date(row[3]).toISOString()) : new Date().toISOString()
    };
  }

  const payloadList = Object.values(peta);
  for (const item of payloadList) {
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/akses_kontrak_mandiri?on_conflict=kategori", {
        method: "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(item),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) berhasil++;
      else { Logger.log("GAGAL akses_kontrak " + item.kategori + ": " + code + " " + r.getContentText()); gagal++; }
    } catch(e) { Logger.log("ERROR akses_kontrak " + item.kategori + ": " + e.message); gagal++; }
    Utilities.sleep(50);
  }

  Logger.log("akses_kontrak_mandiri: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// MIGRASI SHEET: Data PDDIKTI (Program Studi, Jenjang, Jumlah Mahasiswa)
// ============================================================
function migrasiDataPddikti() {
  const ss = getActiveSpreadsheet_();
  if (!ss) { Logger.log("Spreadsheet tidak ditemukan"); return {berhasil:0, gagal:0}; }

  const sheet = ss.getSheetByName(SHEET_DATA_PDDIKTI)
             || ss.getSheetByName('data_pddikti')
             || ss.getSheetByName('PDDIKTI')
             || ss.getSheetByName('Data Pddikti')
             || ss.getSheetByName('Pddikti');

  if (!sheet) {
    Logger.log("Sheet Data PDDIKTI tidak ditemukan");
    return {berhasil:0, gagal:0};
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {berhasil:0, gagal:0};

  const rawHeaders = values[0];
  const headers = rawHeaders.map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''));

  function mapHeaderToPddiktiCol(hKey) {
    if (!hKey) return null;
    if (['program_studi', 'prodi', 'nama_prodi', 'nama_program_studi', 'jurusan', 'program_study'].indexOf(hKey) !== -1) return 'program_studi';
    if (['jenjang', 'jenjang_pendidikan', 'strata', 'tingkat', 'degree'].indexOf(hKey) !== -1) return 'jenjang';
    if (['jumlah_mahasiswa', 'jumlah_mhs', 'total_mahasiswa', 'jml_mahasiswa', 'jml_mhs', 'mahasiswa', 'mhs_aktif', 'jumlah_mahasiswa_aktif'].indexOf(hKey) !== -1) return 'jumlah_mahasiswa';
    return null;
  }

  let berhasil = 0, gagal = 0;
  const BATCH = 50;
  let batch = [];
  const seen = new Set();

  function flushBatch() {
    if (!batch.length) return;
    try {
      const r = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/pddikti_prodi?on_conflict=program_studi,jenjang", {
        method: "POST",
        headers: Object.assign({}, buildHeaders_(), { "Prefer": "resolution=merge-duplicates" }),
        payload: JSON.stringify(batch),
        muteHttpExceptions: true
      });
      const code = r.getResponseCode();
      if (code === 200 || code === 201) { berhasil += batch.length; }
      else {
        Logger.log("GAGAL pddikti_prodi batch: " + code + " " + r.getContentText());
        gagal += batch.length;
      }
    } catch(e) {
      Logger.log("ERROR pddikti_prodi: " + e.message);
      gagal += batch.length;
    }
    batch = [];
    Utilities.sleep(150);
  }

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null)) continue;

    let prodi = null;
    let jenjang = null;
    let jmlMhs = 0;

    headers.forEach((hKey, idx) => {
      const col = mapHeaderToPddiktiCol(hKey);
      const val = row[idx];
      if (col === 'program_studi') {
        prodi = String(val || '').trim() || null;
      } else if (col === 'jenjang') {
        jenjang = String(val || '').trim().toUpperCase() || null;
      } else if (col === 'jumlah_mahasiswa') {
        if (typeof val === 'number') {
          jmlMhs = Math.round(val);
        } else {
          const clean = String(val || '').replace(/[^0-9]/g, '');
          jmlMhs = parseInt(clean, 10) || 0;
        }
      }
    });

    if (!prodi) continue;
    if (!jenjang) jenjang = 'S1'; // default jika tidak tercantum

    const key = (prodi + '_' + jenjang).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    batch.push({
      program_studi: prodi,
      jenjang: jenjang,
      jumlah_mahasiswa: jmlMhs,
      updated_at: new Date().toISOString()
    });

    if (batch.length >= BATCH) flushBatch();
  }
  flushBatch();

  Logger.log("Data PDDIKTI: " + berhasil + " OK, " + gagal + " gagal");
  return {berhasil, gagal};
}

// ============================================================
// HELPERS
// ============================================================
function buildHeaders_() {
  return {
    "Content-Type":  "application/json",
    "apikey":        SUPABASE_SERVICE_KEY,
    "Authorization": "Bearer " + SUPABASE_SERVICE_KEY
  };
}

function cekKonfigurasi_() {
  if (SUPABASE_URL.includes("YOUR_PROJECT_ID") || SUPABASE_SERVICE_KEY.includes("YOUR_SERVICE_ROLE_KEY")) {
    alertSafe_("Harap isi SUPABASE_URL dan SUPABASE_SERVICE_KEY di bagian atas skrip.");
    return true;
  }
  return false;
}

function safeCellValue_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s === '' ? null : s;
}

function getUiSafe_() {
  try {
    return SpreadsheetApp.getUi();
  } catch (e) {
    return null;
  }
}

function alertSafe_(message, title) {
  const ui = getUiSafe_();
  if (ui) {
    if (title) {
      ui.alert(title, message, ui.ButtonSet.OK);
    } else {
      ui.alert(message);
    }
  } else {
    Logger.log((title ? title + ": " : "") + message);
  }
}

function confirmSafe_(message, title) {
  const ui = getUiSafe_();
  if (ui) {
    const response = ui.alert(title || "Konfirmasi", message, ui.ButtonSet.YES_NO);
    return response === ui.Button.YES;
  } else {
    Logger.log("Konfirmasi otomatis YES (UI tidak tersedia): " + message);
    return true;
  }
}

function getActiveSpreadsheet_() {
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    try {
      ss = SpreadsheetApp.openById("1fn9Nugfola-a6RPF3jyAM0L3SHQjThSC7cBX--dXtuA");
    } catch(e) {
      Logger.log("Gagal membuka spreadsheet dengan ID: " + e.message);
    }
  }
  return ss;
}
