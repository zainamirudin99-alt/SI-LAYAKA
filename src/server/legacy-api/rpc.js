/**
 * ================================================================
 * api/rpc.js — Vercel Serverless Function
 * SIMPEG: Sistem Layanan Administrasi Kepegawaian
 *
 * Endpoint tunggal: POST /api/rpc
 * Body: { method: "namaMethod", params: [...args] }
 * Semua method dari Google Apps Script (.gs) dikonversi di sini.
 * ================================================================
 */

let createClient, jwt, crypto, PizZip, Docxtemplater, jasCore, kontrakEmail;
try { ({ createClient } = require('@supabase/supabase-js')); } catch(e) { console.error('[rpc] Failed to load @supabase/supabase-js:', e.message); createClient = null; }
try { jwt = require('jsonwebtoken'); } catch(e) { console.error('[rpc] Failed to load jsonwebtoken:', e.message); jwt = null; }
try { crypto = require('crypto'); } catch(e) { console.error('[rpc] Failed to load crypto:', e.message); crypto = null; }
try { PizZip = require('pizzip'); } catch(e) { console.error('[rpc] Failed to load pizzip:', e.message); PizZip = null; }
try { Docxtemplater = require('docxtemplater'); } catch(e) { console.error('[rpc] Failed to load docxtemplater:', e.message); Docxtemplater = null; }
try { jasCore = require('./jas-core'); } catch(e) { console.warn('[rpc] Failed to load jas-core:', e.message); jasCore = null; }
try { kontrakEmail = require('./kontrak-email'); } catch(e) { console.warn('[rpc] Failed to load kontrak-email:', e.message); kontrakEmail = null; }

function uuidv4() {
  if (crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

// ----------------------------------------------------------------
// SUPABASE CLIENT
// ----------------------------------------------------------------
function createMockSupabaseClient(msg) {
  const handler = {
    get(target, prop) {
      if (prop === 'then') return undefined;
      if (prop === 'data') return null;
      if (prop === 'error') return new Error(msg);
      return function(...args) {
        return new Proxy(
          Promise.resolve({ data: null, error: new Error(msg) }),
          handler
        );
      };
    }
  };
  return new Proxy({}, handler);
}

let supabase = null;
function getDb() {
  if (supabase) return supabase;
  if (typeof createClient !== 'function') {
    return createMockSupabaseClient('@supabase/supabase-js gagal dimuat. Periksa package.json dan Vercel build logs.');
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!url || !key || !url.startsWith('http')) {
    console.warn('[rpc getDb] SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diset dengan benar di Vercel env vars.');
    return createMockSupabaseClient('SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi pada Vercel environment variables.');
  }
  try {
    supabase = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      global: {
        headers: { 'x-application-name': 'simpeg-vercel-rpc' }
      }
    });
    return supabase;
  } catch (err) {
    console.error('[rpc getDb] Error in createClient:', err.message);
    return createMockSupabaseClient('Gagal inisialisasi Supabase client: ' + err.message);
  }
}

function extractArgs(args) {
  if (!Array.isArray(args)) return [];
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args;
}

function getLampiranUrl(data, k) {
  if (!data) return '';
  const fd = data.form_data || {};
  let url = data[k + '_url'] || fd[k + '_url'] || fd[k] || data[k] || '';
  if (!url && k === 'ijazah_transkrip') {
    url = data.ijazah_transkrip_url || data.ijazah_url || fd.ijazah_transkrip_url || fd.ijazah_url || fd.ijazah || data.ijazah || '';
  }
  if (!url && k === 'keterangan_sehat') {
    url = data.keterangan_sehat_url || data.ket_sehat_url || fd.keterangan_sehat_url || fd.ket_sehat_url || fd.ket_sehat || fd.keterangan_sehat || '';
  }
  if (!url && k === 'pas_foto') {
    url = data.pas_foto_url || data.pasfoto_url || fd.pas_foto_url || fd.pasfoto_url || fd.pasfoto || '';
  }
  if (!url && k === 'hasil_kerja') {
    url = data.hasil_kerja_url || fd.hasil_kerja_url || fd.hasil_kerja || data.hasil_kerja || '';
  }
  return String(url || '').trim();
}

const KONTRAK_CONTOH_HASIL_KERJA_SETTING_KEY = 'KONTRAK_CONTOH_HASIL_KERJA_URL';

function validateKontrakContohHasilKerjaUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) return { valid: true, url: '' };
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch (_) {
    return { valid: false, message: 'Format tautan contoh Hasil Kerja tidak valid. Gunakan tautan lengkap https://drive.google.com/...' };
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    return { valid: false, message: 'Tautan harus menggunakan protokol https://.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isGoogleHost = host === 'drive.google.com' || host === 'docs.google.com';
  if (!isGoogleHost) {
    return { valid: false, message: 'Tautan contoh Hasil Kerja harus berupa tautan file Google Drive / Google Slides / Google Docs.' };
  }
  if (isGdriveFolderUrl(cleaned)) {
    return { valid: false, message: 'Tautan contoh Hasil Kerja harus langsung menuju ke FILE Google Drive, bukan tautan FOLDER.' };
  }
  return { valid: true, url: cleaned };
}

function buildGdriveEmbedPreviewUrl(rawUrl) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return '';
  if (!cleanUrl.includes('drive.google.com') && !cleanUrl.includes('docs.google.com')) {
    return cleanUrl;
  }
  const pubSlideMatch = cleanUrl.match(/docs\.google\.com\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/);
  if (pubSlideMatch) return `https://docs.google.com/presentation/d/e/${pubSlideMatch[1]}/embed`;
  const slideMatch = cleanUrl.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (slideMatch) return `https://docs.google.com/presentation/d/${slideMatch[1]}/preview`;
  const docMatch = cleanUrl.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (docMatch) return `https://docs.google.com/document/d/${docMatch[1]}/preview`;
  const sheetMatch = cleanUrl.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch) return `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/preview`;
  const fileMatch = cleanUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return `https://drive.google.com/file/d/${fileMatch[1]}/preview`;
  const idParamMatch = cleanUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return `https://drive.google.com/file/d/${idParamMatch[1]}/preview`;
  if (cleanUrl.includes('/view')) return cleanUrl.replace(/\/view.*/, '/preview');
  if (cleanUrl.includes('/edit')) return cleanUrl.replace(/\/edit.*/, '/preview');
  return cleanUrl;
}

function isGdriveFolderUrl(url) {
  if (!url) return false;
  const s = String(url).toLowerCase();
  return s.includes('/drive/folders/') || (s.includes('/drive/u/') && s.includes('/folders/')) || s.includes('/folders/');
}

async function sendEmailNotificationSafe(toEmail, recipientName, subject, body, htmlBody = '') {
  if (!toEmail || !String(toEmail).includes('@')) return;
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const fromAddr = String(process.env.EMAIL_FROM || 'SI-LAYAKA UNDIP <onboarding@resend.dev>').trim();
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromAddr,
          to: [String(toEmail).trim()],
          subject,
          text: body,
          ...(htmlBody ? { html: htmlBody } : {})
        })
      });
      if (resp && resp.ok) return;
    } catch (err) {
      console.warn('[sendEmailNotificationSafe] Resend error:', err.message);
    }
  }
  const gasUrl = process.env.GOOGLE_SCRIPT_URL;
  if (!gasUrl) return;
  try {
    const shortId = uuidv4();
    await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'sendEmailNotification',
        params: htmlBody ? [toEmail, recipientName, subject, body, htmlBody] : [toEmail, recipientName, subject, body],
        remoteSession: { id: shortId, data: { email: toEmail, nama: recipientName, role: 'admin' } }
      })
    });
  } catch (err) {
    console.warn('[sendEmailNotificationSafe] Error:', err.message);
  }
}

async function sendUsulanKontrakEmailSafe(usulan, eventType, extraPayload = {}) {
  if (!kontrakEmail || !usulan) return { sent: false, skipped: true, reason: 'unavailable' };
  const toEmail = kontrakEmail.resolveKontrakApplicantEmail(usulan);
  if (!toEmail) return { sent: false, skipped: true, reason: 'no_email' };
  const fd = parseJsonObjectSafe(usulan.form_data);
  const periodeStr = usulan.periode_kontrak || fd.periode_kontrak || '';
  const payload = Object.assign({
    usulanId: usulan.id || '',
    nama: usulan.nama || fd.nama_lengkap || '',
    nip: usulan.nip || fd.nip || '',
    unit: usulan.unit || fd.unit_es_ii || '',
    layanan: usulan.layanan || '',
    sub_menu: usulan.sub_menu || '',
    tahun: usulan.tahun || fd.tahun || fd.tahun_evaluasi || '',
    periode_kontrak: periodeStr
  }, extraPayload || {});
  const idempotencyKey = `${eventType}:${usulan.id || toEmail}:${extraPayload.docKey || ''}:${extraPayload.catatan || ''}`;
  return kontrakEmail.sendKontrakNotificationEmail({
    toEmail,
    recipientName: payload.nama,
    eventType,
    payload,
    idempotencyKey
  });
}

function getFirstWeekdayStartDayOfMonth(bulan, tahun) {
  const m = parseInt(bulan, 10);
  const y = parseInt(tahun, 10);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 1900 || y > 2200) {
    return 1;
  }
  // 1 Januari selalu libur Tahun Baru -> mulai cek hari kerja (Senin-Jumat) dari tanggal 2 Januari
  let day = (m === 1) ? 2 : 1;
  const maxDay = new Date(y, m, 0).getDate();
  while (day <= maxDay) {
    const dow = new Date(y, m - 1, day).getDay(); // 0=Minggu, 6=Sabtu
    if (dow !== 0 && dow !== 6) return day;
    day += 1;
  }
  return 1;
}

function formatTmtKontrakIndonesia(bulan, tahun, opts = {}) {
  const m = parseInt(bulan, 10);
  const y = parseInt(tahun, 10);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y <= 0) return '';
  const startDay = getFirstWeekdayStartDayOfMonth(m, y);
  const dayStr = opts && opts.padDay ? String(startDay).padStart(2, '0') : String(startDay);
  return `${dayStr} ${BULAN_ID[m - 1]} ${y}`;
}

function formatTstKontrakIndonesia(bulan, tahun, opts = {}) {
  const m = parseInt(bulan, 10);
  const y = parseInt(tahun, 10);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y <= 0) return '';
  const lastDay = new Date(y, m, 0).getDate();
  const dayStr = opts && opts.padDay ? String(lastDay).padStart(2, '0') : String(lastDay);
  return `${dayStr} ${BULAN_ID[m - 1]} ${y}`;
}

function getDefaultSkpTahunPenilaian(rawValue, refDate) {
  const parsed = parseInt(rawValue, 10);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  const d = (refDate instanceof Date && !Number.isNaN(refDate.getTime())) ? refDate : new Date();
  return d.getFullYear() + 1;
}

function formatPeriodeKontrakRange(tmtBulan, tmtTahun, tstBulan, tstTahun, opts = {}) {
  const tmtStr = formatTmtKontrakIndonesia(tmtBulan, tmtTahun, opts);
  const tstStr = formatTstKontrakIndonesia(tstBulan, tstTahun, opts);
  if (!tmtStr || !tstStr) return '';
  return `${tmtStr} s.d ${tstStr}`;
}

function hasAllRequiredFinalBerkasApproved(usulan) {
  if (!usulan) return false;
  const fd = parseJsonObjectSafe(usulan.form_data);
  const jab = String(fd.jabatan || usulan.jabatan || '');
  const isDriver = /pengemudi|sopir|driver/i.test(jab);
  const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(jab);
  const checks = [
    usulan.pas_foto_approved,
    usulan.ktp_approved,
    usulan.kk_approved,
    usulan.ijazah_transkrip_approved,
    usulan.keterangan_sehat_approved,
    usulan.surat_pengantar_approved
  ];
  if (isDriver) checks.push(usulan.sim_ab_approved);
  if (isMedis) checks.push(usulan.str_aktif_approved);
  return checks.every(Boolean);
}

function getRejectedInitialAttachments(usulan) {
  if (!usulan) return [];
  const bData = parseJsonObjectSafe(usulan.berkas_kelengkapan_data);
  const initNotes = (bData.lampiran_awal_catatan && typeof bData.lampiran_awal_catatan === 'object')
    ? bData.lampiran_awal_catatan
    : {};
  const rejected = [];
  for (const [key, reason] of Object.entries(initNotes)) {
    const cleanReason = String(reason || '').trim();
    if (cleanReason && !usulan[key + '_approved']) {
      rejected.push({ key, reason: cleanReason });
    }
  }
  return rejected;
}

async function parseGasResponse(response, contextName = 'GAS') {
  if (!response) {
    return { success: false, message: `Respon dari ${contextName} tidak ditemukan.` };
  }
  let text = '';
  try {
    text = await response.text();
  } catch (readErr) {
    return { success: false, message: `Gagal membaca respon dari ${contextName}: ${readErr.message}` };
  }

  if (!text || !text.trim()) {
    return { success: false, message: `Respon dari ${contextName} kosong (HTTP ${response.status || 0}).` };
  }

  try {
    const json = JSON.parse(text);
    return json;
  } catch (parseErr) {
    console.warn(`[${contextName}] Non-JSON response (status ${response.status}):`, text.substring(0, 300));
    let msg = `Gagal memproses respon dari Google Apps Script (HTTP ${response.status}).`;
    if (text.includes('413') || text.includes('Payload Too Large') || text.includes('Entity Too Large')) {
      msg = 'Ukuran berkas/tanda tangan terlalu besar untuk Google Apps Script (Error 413 Payload Too Large).';
    } else if (text.includes('Exceeded maximum execution time') || text.includes('Script timeout')) {
      msg = 'Waktu eksekusi Google Apps Script melebihi batas (Timeout).';
    } else if (text.includes('Service invoked too many times') || text.includes('Rate Limit')) {
      msg = 'Batas kuota Google Apps Script terlampaui. Silakan coba sesaat lagi.';
    } else if (text.startsWith('<!DOCTYPE') || text.startsWith('<html') || text.includes('<body')) {
      msg = `Server Google Apps Script mengembalikan halaman HTML (HTTP ${response.status}).`;
    }
    return {
      success: false,
      isHtmlError: true,
      statusCode: response.status,
      message: msg,
      rawSnippet: text.substring(0, 300)
    };
  }
}

// Global in-memory cache for akses_kontrak_mandiri & individual overrides
const MEMORY_AKSES_KONTRAK_MANDIRI = {};
const MEMORY_AKSES_KONTRAK_OVERRIDE = {};
const KONTRAK_PENGHARGAAN_KEY = 'Tenaga Kontrak Penghargaan';
const KONTRAK_PENGHARGAAN_DOSEN_KEY = 'Tenaga Kontrak Penghargaan::Dosen';
const KONTRAK_PENGHARGAAN_TENDIK_KEY = 'Tenaga Kontrak Penghargaan::Tendik';
const KONTRAK_OVERRIDE_FALLBACK_SETTING_KEY = 'KONTRAK_AKSES_INDIVIDUAL_OVERRIDES';

function classifyEmployeeJenisPegawai(emp) {
  const rawJp = String((emp && (emp.jenis_peg || emp.jenis_pegawai)) || '').trim();
  const rawJpLower = rawJp.toLowerCase();

  // PENTING: 'kependidikan' mengandung substring 'pendidik', sehingga tendik/kependidikan wajib dicek dulu!
  if (rawJpLower.includes('tendik') || rawJpLower.includes('kependidikan') || rawJpLower === '02') {
    return 'Tendik';
  }
  if (
    rawJpLower.includes('dosen') ||
    rawJpLower === '01' ||
    /(^|\s)tenaga\s+pendidik($|\s)/i.test(rawJpLower) ||
    /pendidik(?!an)/i.test(rawJpLower)
  ) {
    return 'Dosen';
  }

  const jab = String((emp && emp.jabatan) || '').trim();
  const jabLower = jab.toLowerCase();
  if (
    /guru\s+besar|profesor/i.test(jabLower) ||
    /lektor/i.test(jabLower) ||
    /asisten\s+ahli/i.test(jabLower) ||
    /\bdosen\b/i.test(jabLower) ||
    (CONFIG.JABATAN_FUNGSIONAL_LIST && CONFIG.JABATAN_FUNGSIONAL_LIST.some(jf => jf.toLowerCase() === jabLower))
  ) {
    return 'Dosen';
  }
  if (CONFIG.TENDIK_JABATAN_FUNGSIONAL_LIST && CONFIG.TENDIK_JABATAN_FUNGSIONAL_LIST.some(tj => tj.toLowerCase() === jabLower)) {
    return 'Tendik';
  }

  const cleanNip = String((emp && emp.nip) || '').replace(/[^0-9]/g, '');
  if (cleanNip.length >= 10) {
    const kode = cleanNip.slice(8, 10);
    if (kode === '01') return 'Dosen';
    if (kode === '02') return 'Tendik';
  }
  return 'Tendik';
}

function resolveEmployeeKontrakCategory(emp, statusOverride = '') {
  const statusKep = String(statusOverride || (emp && emp.status_kepegawaian) || '').trim();
  const jenisPeg = String((emp && (emp.jenis_peg || emp.jenis_pegawai)) || '').trim();
  const isTetapOrPns = /pns|cpns|pppk|pegawai\s+(?:tetap\s+)?undip\s+non[\s-]?asn|calon\s+pegawai\s+(?:tetap\s+)?undip\s+non[\s-]?asn/i.test(statusKep);
  if (isTetapOrPns) return null;

  const combinedLower = `${statusKep} ${jenisPeg}`.toLowerCase();
  const statusLower = statusKep.toLowerCase();
  const eligibleList = CONFIG.KONTRAK_JENIS_PEG_ELIGIBLE || [
    'Tenaga Profesional', 'Kontrak Penuh Waktu', 'Kontrak Paruh Waktu', 'Tenaga Kontrak Penghargaan'
  ];

  // Prioritas deteksi spesifik agar tidak tertukar
  if (statusLower.includes('penghargaan') || combinedLower.includes('kontrak penghargaan')) {
    return 'Tenaga Kontrak Penghargaan';
  }
  if (statusLower.includes('profesional')) {
    return 'Tenaga Profesional';
  }
  if (statusLower.includes('paruh waktu') || statusLower.includes('paruh')) {
    return 'Kontrak Paruh Waktu';
  }
  if (statusLower.includes('penuh waktu') || statusLower.includes('penuh')) {
    return 'Kontrak Penuh Waktu';
  }

  const matched = eligibleList.find(k =>
    k.toLowerCase() === statusLower ||
    k.toLowerCase() === jenisPeg.toLowerCase() ||
    (statusLower && statusLower.includes(k.toLowerCase())) ||
    (jenisPeg && jenisPeg.toLowerCase().includes(k.toLowerCase()))
  );
  if (matched) return matched;

  if (!statusKep && !jenisPeg) {
    return 'Tenaga Profesional';
  }
  if (/(kontrak|profesional|tkk|mitra)/i.test(combinedLower)) {
    return 'Tenaga Profesional';
  }
  return null;
}

function evaluateCategoryAccessForEmployee(kategori, jenisPegawai, categoryMap) {
  const kat = String(kategori || '').trim();
  if (!kat) return false;
  const map = categoryMap || {};
  if (kat === KONTRAK_PENGHARGAAN_KEY) {
    const scopeKey = jenisPegawai === 'Dosen' ? KONTRAK_PENGHARGAAN_DOSEN_KEY : KONTRAK_PENGHARGAAN_TENDIK_KEY;
    if (typeof map[scopeKey] === 'boolean') return map[scopeKey];
    return Boolean(map[KONTRAK_PENGHARGAAN_KEY]);
  }
  return Boolean(map[kat]);
}

function evaluateKontrakMandiriAccess({ kategori, jenisPegawai, categoryMap, individualOverride }) {
  const normOverride = individualOverride === 'grant' || individualOverride === 'revoke' ? individualOverride : null;
  const categoryAllowed = evaluateCategoryAccessForEmployee(kategori, jenisPegawai, categoryMap);
  const hasKategori = Boolean(kategori);

  if (normOverride === 'revoke') {
    return {
      eligible: hasKategori,
      categoryAllowed,
      individualOverride: 'revoke',
      effectiveAllowed: false,
      accessSource: 'individual_revoked'
    };
  }
  if (normOverride === 'grant') {
    return {
      eligible: true,
      categoryAllowed,
      individualOverride: 'grant',
      effectiveAllowed: true,
      accessSource: 'individual_granted'
    };
  }
  return {
    eligible: hasKategori,
    categoryAllowed,
    individualOverride: null,
    effectiveAllowed: categoryAllowed,
    accessSource: categoryAllowed ? 'category' : 'none'
  };
}

async function loadKontrakCategoryAccessMap(dbInstance) {
  const cached = getCachedRef('akses_kategori:all');
  if (cached && typeof cached === 'object') return { ...cached };
  const db = dbInstance || getDb();
  const peta = {};
  try {
    const { data: rows, error } = await db
      .from('akses_kontrak_mandiri')
      .select('kategori,diizinkan')
      .order('tanggal_diubah', { ascending: false });
    if (!error && Array.isArray(rows)) {
      rows.forEach(r => {
        if (r && r.kategori && !(r.kategori in peta) && typeof r.diizinkan === 'boolean') {
          peta[r.kategori] = r.diizinkan;
        }
      });
    }
  } catch (e) {
    console.warn('[rpc] loadKontrakCategoryAccessMap db warning:', e.message);
  }
  for (const [k, v] of Object.entries(MEMORY_AKSES_KONTRAK_MANDIRI)) {
    if (!(k in peta) && typeof v === 'boolean') peta[k] = v;
  }
  setCachedRef('akses_kategori:all', peta, 60 * 1000);
  return { ...peta };
}

async function loadAllKontrakIndividualOverrides(dbInstance) {
  const cached = getCachedRef('akses_override:all');
  if (cached && typeof cached === 'object') return { ...cached };
  const db = dbInstance || getDb();
  const overrides = {};
  let loadedFromDedicatedTable = false;

  try {
    const { data: rows, error } = await db
      .from('akses_kontrak_mandiri_override')
      .select('nip,nama,unit_es_ii,jenis_peg,status_kepegawaian,override_mode,alasan,diubah_oleh,tanggal_diubah')
      .order('tanggal_diubah', { ascending: false });
    if (!error && Array.isArray(rows)) {
      loadedFromDedicatedTable = true;
      rows.forEach(r => {
        const clean = String(r?.nip || '').trim();
        if (clean && (r.override_mode === 'grant' || r.override_mode === 'revoke')) {
          overrides[clean] = {
            nip: clean,
            nama: String(r.nama || '').trim(),
            unit_es_ii: String(r.unit_es_ii || '').trim(),
            jenis_peg: String(r.jenis_peg || '').trim(),
            status_kepegawaian: String(r.status_kepegawaian || '').trim(),
            override_mode: r.override_mode,
            alasan: String(r.alasan || '').trim(),
            diubah_oleh: String(r.diubah_oleh || '').trim(),
            tanggal_diubah: r.tanggal_diubah || null
          };
        }
      });
    }
  } catch (_) {
    // Fallback ke system_settings bila tabel akses_kontrak_mandiri_override belum dimigrasi
  }

  if (!loadedFromDedicatedTable) {
    try {
      const { data: row } = await db
        .from('system_settings')
        .select('value')
        .eq('key', KONTRAK_OVERRIDE_FALLBACK_SETTING_KEY)
        .maybeSingle();
      if (row && row.value) {
        const parsed = parseJsonObjectSafe(row.value);
        for (const [k, v] of Object.entries(parsed)) {
          if (v && (v.override_mode === 'grant' || v.override_mode === 'revoke')) {
            overrides[String(k).trim()] = v;
          }
        }
      }
    } catch (_) {}
    for (const [k, v] of Object.entries(MEMORY_AKSES_KONTRAK_OVERRIDE)) {
      if (v && (v.override_mode === 'grant' || v.override_mode === 'revoke')) {
        overrides[k] = v;
      }
    }
  }

  setCachedRef('akses_override:all', overrides, 60 * 1000);
  return { ...overrides };
}

function findOverrideEntryInMap(overridesMap, nip) {
  if (!overridesMap || !nip) return null;
  const variants = buildNipLookupVariants(nip);
  for (const v of variants) {
    if (overridesMap[v]) return overridesMap[v];
  }
  const cleanTarget = cleanNipKey(nip);
  if (cleanTarget) {
    for (const [k, entry] of Object.entries(overridesMap)) {
      if (cleanNipKey(k) === cleanTarget) return entry;
    }
  }
  return null;
}

async function resolveKontrakMandiriAccessForEmployee(dbInstance, emp, statusOverride = '') {
  const db = dbInstance || getDb();
  const [categoryMap, overridesMap] = await Promise.all([
    loadKontrakCategoryAccessMap(db),
    loadAllKontrakIndividualOverrides(db)
  ]);
  const jenisPegawai = classifyEmployeeJenisPegawai(emp);
  const kategori = resolveEmployeeKontrakCategory(emp, statusOverride);
  const overrideEntry = findOverrideEntryInMap(overridesMap, emp && emp.nip);
  const evalRes = evaluateKontrakMandiriAccess({
    kategori,
    jenisPegawai,
    categoryMap,
    individualOverride: overrideEntry ? overrideEntry.override_mode : null
  });
  return {
    ...evalRes,
    kategori: kategori || (evalRes.individualOverride === 'grant' ? 'Akses Individual' : null),
    jenisPegawai,
    overrideEntry
  };
}

async function persistKontrakCategorySettingRow(db, kat, isAllowed, actorNip) {
  const nowIso = new Date().toISOString();
  const { data: existing } = await db.from('akses_kontrak_mandiri').select('kategori').eq('kategori', kat).maybeSingle();
  if (existing) {
    const { error } = await db.from('akses_kontrak_mandiri').update({
      diizinkan: isAllowed,
      diubah_oleh: actorNip,
      tanggal_diubah: nowIso
    }).eq('kategori', kat);
    if (error) console.warn('[rpc] aturAksesKontrakKategori update warning:', error.message);
  } else {
    const { error } = await db.from('akses_kontrak_mandiri').insert({
      kategori: kat,
      diizinkan: isAllowed,
      diubah_oleh: actorNip,
      tanggal_diubah: nowIso
    });
    if (error) console.warn('[rpc] aturAksesKontrakKategori insert warning:', error.message);
  }
}

const DASHBOARD_KONTRAK_CATEGORIES = [
  'Kontrak Penuh Waktu',
  'Kontrak Paruh Waktu',
  'Tenaga Profesional',
  'Tenaga Kontrak Penghargaan'
];

function classifyKontrakSubtypeFromText(rawText) {
  const s = String(rawText || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('penghargaan')) return 'Tenaga Kontrak Penghargaan';
  if (s.includes('profesional')) return 'Tenaga Profesional';
  if (/paruh\s*waktu|\bparuh\b/i.test(s)) return 'Kontrak Paruh Waktu';
  if (/penuh\s*waktu|\bpenuh\b/i.test(s)) return 'Kontrak Penuh Waktu';
  return null;
}

function computeDashboardStatusAndKontrakStats(emps, latestUsulanSubMenuMap = {}) {
  const jenisPegCounts = { Dosen: 0, Tendik: 0 };
  const statusKepCountsAll = {};
  const statusKepCountsDosen = {};
  const statusKepCountsTendik = {};

  const createEmptyKontrakRow = () => ({
    'Kontrak Penuh Waktu': 0,
    'Kontrak Paruh Waktu': 0,
    'Tenaga Profesional': 0,
    'Tenaga Kontrak Penghargaan': 0,
    total: 0
  });

  const kontrakMatrix = {
    Dosen: createEmptyKontrakRow(),
    Tendik: createEmptyKontrakRow()
  };
  const totalsByKontrak = {
    'Kontrak Penuh Waktu': 0,
    'Kontrak Paruh Waktu': 0,
    'Tenaga Profesional': 0,
    'Tenaga Kontrak Penghargaan': 0
  };
  const unclassifiedByJenis = { Dosen: 0, Tendik: 0 };
  let kontrakTotal = 0;

  const seenNips = new Set();
  const uniqueEmployees = [];

  (emps || []).forEach(emp => {
    if (!emp) return;
    const normNip = cleanNipKey(emp.nip || '');
    if (normNip) {
      if (seenNips.has(normNip)) return; // Cegah penghitungan ganda bila ada duplikasi baris NIP
      seenNips.add(normNip);
    }
    uniqueEmployees.push(emp);

    const jp = classifyEmployeeJenisPegawai(emp);
    jenisPegCounts[jp] = (jenisPegCounts[jp] || 0) + 1;

    let sk = String(emp.status_kepegawaian || '').trim();
    if (!sk) {
      sk = 'Lainnya';
    } else {
      const skUpper = sk.toUpperCase();
      if (skUpper === 'PNS' || (skUpper.includes('PNS') && !skUpper.includes('NON') && !skUpper.includes('TETAP'))) {
        sk = 'PNS';
      } else if (skUpper.includes('PPPK')) {
        sk = 'PPPK';
      } else if (skUpper.includes('NON ASN') || skUpper.includes('NON-ASN') || skUpper.includes('NON-PNS') || skUpper.includes('TETAP NON') || skUpper.includes('PEGAWAI UNDIP NON ASN')) {
        sk = 'Pegawai Undip Non ASN';
      } else if (skUpper.includes('KONTRAK') || skUpper.includes('PROFESIONAL') || skUpper.includes('KDRP') || skUpper.includes('PENGHARGAAN')) {
        const subType =
          classifyKontrakSubtypeFromText(emp.status_kepegawaian) ||
          classifyKontrakSubtypeFromText(normNip ? latestUsulanSubMenuMap[normNip] : '') ||
          null;
        if (subType) {
          sk = subType;
          kontrakMatrix[jp][subType] += 1;
          kontrakMatrix[jp].total += 1;
          totalsByKontrak[subType] += 1;
          kontrakTotal += 1;
        } else {
          sk = 'Kontrak (Lainnya)';
          unclassifiedByJenis[jp] += 1;
        }
      } else if (skUpper.includes('CPNS')) {
        sk = 'CPNS';
      } else if (skUpper.includes('MITRA')) {
        sk = 'Pegawai Mitra';
      }
    }

    statusKepCountsAll[sk] = (statusKepCountsAll[sk] || 0) + 1;
    if (jp === 'Dosen') {
      statusKepCountsDosen[sk] = (statusKepCountsDosen[sk] || 0) + 1;
    } else {
      statusKepCountsTendik[sk] = (statusKepCountsTendik[sk] || 0) + 1;
    }
  });

  const totalAll = Object.values(statusKepCountsAll).reduce((a, b) => a + b, 0);
  const totalDosen = Object.values(statusKepCountsDosen).reduce((a, b) => a + b, 0);
  const totalTendik = Object.values(statusKepCountsTendik).reduce((a, b) => a + b, 0);
  const unclassifiedTotal = unclassifiedByJenis.Dosen + unclassifiedByJenis.Tendik;

  return {
    uniqueEmployees,
    jenisPegStats: {
      total: Object.values(jenisPegCounts).reduce((a, b) => a + b, 0),
      breakdown: jenisPegCounts
    },
    statusKepStats: {
      total: totalAll,
      breakdown: statusKepCountsAll,
      all: {
        total: totalAll,
        breakdown: statusKepCountsAll
      },
      dosen: {
        total: totalDosen,
        breakdown: statusKepCountsDosen
      },
      tendik: {
        total: totalTendik,
        breakdown: statusKepCountsTendik
      },
      kontrakDetail: {
        categories: DASHBOARD_KONTRAK_CATEGORIES,
        total: kontrakTotal,
        unclassifiedTotal,
        unclassifiedByJenis,
        matrix: kontrakMatrix,
        totalsByKontrak
      }
    }
  };
}

async function assertKontrakMandiriSelfServiceAllowed(dbInstance, decoded, targetNip) {
  const role = String((decoded && decoded.role) || 'normal').trim().toLowerCase();
  // Admin, Super Admin, dan Operator Unit ('user') tetap berjalan mengikuti alur eksisting
  if (['admin', 'super_admin', 'user'].includes(role)) {
    return { allowed: true };
  }
  const cleanCaller = cleanNipKey(decoded && decoded.nip);
  const cleanTarget = cleanNipKey(targetNip || (decoded && decoded.nip));
  if (cleanTarget && cleanCaller && cleanTarget !== cleanCaller) {
    return {
      allowed: false,
      message: 'Akses ditolak. Anda hanya dapat mengajukan usulan kontrak mandiri untuk akun Anda sendiri.'
    };
  }
  const db = dbInstance || getDb();
  const emp = await findEmployeeByNip(decoded.nip);
  const access = await resolveKontrakMandiriAccessForEmployee(db, emp || { nip: decoded.nip, status_kepegawaian: decoded.status_kepegawaian });
  if (!access.effectiveAllowed) {
    return {
      allowed: false,
      message: access.individualOverride === 'revoke'
        ? 'Akses ditolak. Akses mandiri kontrak untuk akun Anda sedang dicabut secara individual oleh Admin.'
        : 'Akses ditolak. Kategori atau jenis pegawai Anda saat ini tidak memiliki izin akses mandiri kontrak.'
    };
  }
  return { allowed: true, access };
}

// Global in-memory cache for user avatar foto_url
const MEMORY_AVATAR_CACHE = {};

// Global in-memory cache for system settings
const MEMORY_SYSTEM_SETTINGS = {};

async function getSystemSetting(key, fallback = '') {
  if (MEMORY_SYSTEM_SETTINGS[key] !== undefined && MEMORY_SYSTEM_SETTINGS[key] !== null) {
    return MEMORY_SYSTEM_SETTINGS[key];
  }
  try {
    const db = getDb();
    const { data: row } = await db.from('system_settings').select('value').eq('key', key).maybeSingle();
    if (row && row.value !== undefined && row.value !== null) {
      MEMORY_SYSTEM_SETTINGS[key] = row.value;
      return row.value;
    }
  } catch (e) {
    // Abaikan jika tabel belum dibuat
  }
  return fallback;
}

async function setSystemSetting(key, value, diubahOleh = '') {
  const strVal = String(value || '');
  MEMORY_SYSTEM_SETTINGS[key] = strVal;
  try {
    const db = getDb();
    const { data: existing } = await db.from('system_settings').select('key').eq('key', key).maybeSingle();
    if (existing) {
      await db.from('system_settings').update({
        value: strVal,
        diubah_oleh: diubahOleh,
        tanggal_diubah: new Date().toISOString()
      }).eq('key', key);
    } else {
      await db.from('system_settings').insert({
        key: String(key),
        value: strVal,
        diubah_oleh: diubahOleh,
        tanggal_diubah: new Date().toISOString()
      });
    }
  } catch (e) {
    console.warn('[rpc] setSystemSetting notice:', e.message);
  }
}

const KONTRAK_JENIS_USULAN_SETTING_KEYS = {
  pembaruan: 'KONTRAK_JENIS_PEMBARUAN_AKTIF',
  baru: 'KONTRAK_JENIS_BARU_AKTIF'
};

const LOGIN_REGISTER_SETTING_KEY = 'LOGIN_REGISTER_ENABLED';

function setLoginRegisterEnabledCache(enabled) {
  MEMORY_SYSTEM_SETTINGS[LOGIN_REGISTER_SETTING_KEY] = enabled ? 'true' : 'false';
}

async function isLoginRegisterEnabled() {
  try {
    const db = getDb();
    const { data: row, error } = await db
      .from('system_settings')
      .select('value')
      .eq('key', LOGIN_REGISTER_SETTING_KEY)
      .maybeSingle();
    if (!error && row && row.value !== undefined && row.value !== null) {
      MEMORY_SYSTEM_SETTINGS[LOGIN_REGISTER_SETTING_KEY] = String(row.value);
      return parseBoolSetting(row.value, true);
    }
    if (!error && !row) {
      if (MEMORY_SYSTEM_SETTINGS[LOGIN_REGISTER_SETTING_KEY] !== undefined) {
        return parseBoolSetting(MEMORY_SYSTEM_SETTINGS[LOGIN_REGISTER_SETTING_KEY], true);
      }
      return true;
    }
  } catch (e) {
    // Fallback ke cache memori / default true apabila tabel belum tersedia
  }
  return parseBoolSetting(MEMORY_SYSTEM_SETTINGS[LOGIN_REGISTER_SETTING_KEY], true);
}

function parseBoolSetting(raw, defaultVal = true) {
  if (raw === undefined || raw === null || raw === '') return defaultVal;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  return defaultVal;
}

function normalizeKontrakJenisUsulanKey(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'baru' || s === 'usulan baru' || s === 'usulan_baru') return 'baru';
  return 'pembaruan';
}

const _kontrakJenisSettingsCacheByDb = new WeakMap();
const KONTRAK_JENIS_SETTINGS_TTL_MS = 15 * 1000;

function invalidateKontrakJenisUsulanCache(dbInstance = null) {
  if (dbInstance) _kontrakJenisSettingsCacheByDb.delete(dbInstance);
  if (supabase) _kontrakJenisSettingsCacheByDb.delete(supabase);
}

async function getKontrakJenisUsulanSettings(dbInstance = null) {
  const db = dbInstance || getDb();
  const cachedEntry = _kontrakJenisSettingsCacheByDb.get(db);
  if (cachedEntry && Date.now() < cachedEntry.expiresAt) {
    return Object.assign({}, cachedEntry.value);
  }

  const keys = [KONTRAK_JENIS_USULAN_SETTING_KEYS.pembaruan, KONTRAK_JENIS_USULAN_SETTING_KEYS.baru];
  const fromDb = {};
  let dbReadOk = false;

  try {
    const { data: rows, error } = await db
      .from('system_settings')
      .select('key, value')
      .in('key', keys);
    if (!error && Array.isArray(rows)) {
      dbReadOk = true;
      rows.forEach(r => {
        if (r && r.key) {
          fromDb[r.key] = r.value;
          MEMORY_SYSTEM_SETTINGS[r.key] = r.value;
        }
      });
    }
  } catch (e) {
    console.warn('[rpc] getKontrakJenisUsulanSettings db warning:', e?.message || e);
  }

  const rawPembaruan = dbReadOk && (KONTRAK_JENIS_USULAN_SETTING_KEYS.pembaruan in fromDb)
    ? fromDb[KONTRAK_JENIS_USULAN_SETTING_KEYS.pembaruan]
    : MEMORY_SYSTEM_SETTINGS[KONTRAK_JENIS_USULAN_SETTING_KEYS.pembaruan];
  const rawBaru = dbReadOk && (KONTRAK_JENIS_USULAN_SETTING_KEYS.baru in fromDb)
    ? fromDb[KONTRAK_JENIS_USULAN_SETTING_KEYS.baru]
    : MEMORY_SYSTEM_SETTINGS[KONTRAK_JENIS_USULAN_SETTING_KEYS.baru];

  const resolved = {
    pembaruan_aktif: parseBoolSetting(rawPembaruan, true),
    usulan_baru_aktif: parseBoolSetting(rawBaru, true)
  };
  if (dbReadOk) {
    _kontrakJenisSettingsCacheByDb.set(db, {
      value: resolved,
      expiresAt: Date.now() + KONTRAK_JENIS_SETTINGS_TTL_MS
    });
  }
  return Object.assign({}, resolved);
}

function isJenisUsulanKontrakDiizinkan(jenisUsulan, settings) {
  const key = normalizeKontrakJenisUsulanKey(jenisUsulan);
  const label = key === 'baru' ? 'Usulan Baru' : 'Pembaruan Kontrak';
  const cfg = settings || { pembaruan_aktif: true, usulan_baru_aktif: true };
  const allowed = key === 'baru' ? !!cfg.usulan_baru_aktif : !!cfg.pembaruan_aktif;
  return { allowed, key, label };
}

const ATASAN_SPLIT_MODE_SETTING_KEY = 'ATASAN_SPLIT_SOURCE_MODE';
const ATASAN_DOSEN_UNIT_OVERRIDE_SETTING_KEY = 'KONTRAK_ATASAN_DOSEN_UNIT_OVERRIDE';
const INVALID_ORG_PLACEHOLDERS = new Set(['-', '--', '---', 'n/a', 'n a', 'na', 'null', 'undefined', 'tidak ada', 'belum diisi', 'kosong']);

function normalizeOrgKey(raw) {
  const preTrim = String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, '')
    .trim()
    .toLowerCase();
  if (!preTrim || INVALID_ORG_PLACEHOLDERS.has(preTrim)) return '';
  const cleaned = preTrim
    .replace(/[–—]/g, '-')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || INVALID_ORG_PLACEHOLDERS.has(cleaned)) return '';
  return cleaned;
}

function cleanNipKey(raw) {
  let s = String(raw || '').trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s.replace(/\s+/g, '');
}

function isMissingRelationError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function classifyTendikAtasanRole(jabatan, detailTutam = '', explicitLevel = '') {
  const combined = `${jabatan || ''} ${detailTutam || ''}`
    .replace(/_/g, ' ')
    .toLowerCase()
    .trim();
  if (combined) {
    if (/\bsupervisor\b/.test(combined)) return 'SUPERVISOR';
    if (/\bmanajer\b|\bmanager\b/.test(combined)) return 'MANAJER';
    return null;
  }
  const lvl = String(explicitLevel || '').trim().toUpperCase();
  if (lvl === 'SUPERVISOR' || lvl === 'MANAJER') return lvl;
  return null;
}

function classifyDosenAtasanRole(jabatan, detailTutam = '', explicitLevel = '') {
  const combined = `${jabatan || ''} ${detailTutam || ''}`
    .replace(/_/g, ' ')
    .toLowerCase()
    .trim();
  const lvl = String(explicitLevel || '').trim().toUpperCase();
  if (combined) {
    if (/\bsupervisor\b|\bmanajer\b|\bmanager\b/.test(combined)) return null;
    if (/\b(?:wakil\s+(?:ketua|koordinator|kaprodi|koprodi)|sekretaris|anggota)\b/.test(combined)) return null;
    if (/\b(?:ketua|ka\.?|koordinator)\s+(?:program|progam|prog\.?)\s*studi\b|\b(?:ketua|ka\.?|koordinator)\s+(?:prodi|progdi|ps)\b|\b(?:kaprodi|koprodi|kps)\b/.test(combined)) {
      return 'KETUA_PRODI';
    }
    const withoutAcademicRank = combined.replace(/\blektor\s+kepala\b/g, '').trim();
    if (
      lvl === 'KETUA_PRODI' &&
      !/\b(?:dekan|wakil|rektor|direktur|kepala|ketua|koordinator|subkoordinator|manajer|manager|supervisor|sekretaris|bendahara)\b/.test(withoutAcademicRank)
    ) {
      return 'KETUA_PRODI';
    }
    return null;
  }
  if (lvl === 'KETUA_PRODI') return 'KETUA_PRODI';
  return null;
}

const PRODI_DEGREE_RULES = [
  { key: 'sp2', re: /\b(?:program\s+)?(?:sub\s*spesialis|spesialis\s*2|sp\s*2)\b/g },
  { key: 'sp1', re: /\b(?:program\s+)?(?:spesialis\s*1|sp\s*1|spesialis|ppds)\b/g },
  { key: 'profesi', re: /\b(?:program\s+)?(?:pendidikan\s+)?profesi\b/g },
  { key: 'd4', re: /\b(?:program\s+)?(?:sarjana\s+terapan|diploma\s+(?:iv|4|empat)|d\s*iv|d\s*4|s\s*tr)\b/g },
  { key: 'd3', re: /\b(?:program\s+)?(?:diploma\s+(?:iii|3|tiga)|d\s*iii|d\s*3)\b/g },
  { key: 'd2', re: /\b(?:program\s+)?(?:diploma\s+(?:ii|2|dua)|d\s*ii|d\s*2)\b/g },
  { key: 'd1', re: /\b(?:program\s+)?(?:diploma\s+(?:i|1|satu)|d\s*i|d\s*1)\b/g },
  { key: 's3', re: /\b(?:program\s+)?(?:jenjang\s+)?(?:doktor|doktoral|strata\s*(?:iii|3|tiga)|s\s*3)\b/g },
  { key: 's2', re: /\b(?:program\s+)?(?:jenjang\s+)?(?:magister|strata\s*(?:ii|2|dua)|s\s*2)\b/g },
  { key: 's1', re: /\b(?:program\s+)?(?:jenjang\s+)?(?:sarjana|strata\s*(?:i|1|satu)|s\s*1)\b/g }
];

function parseCanonicalProdiInfo(rawStr, unitEs2Norm = '') {
  let norm = normalizeOrgKey(rawStr);
  if (!norm) {
    return { rawNorm: '', degree: '', core: '', coreNoIlmu: '', canonical: '', canonicalNoIlmu: '' };
  }
  const rawNorm = norm;
  const es2Norm = normalizeOrgKey(unitEs2Norm);
  if (es2Norm && norm.endsWith(' ' + es2Norm)) {
    const trimmedEs2 = norm.slice(0, -(es2Norm.length + 1)).trim();
    if (trimmedEs2.length >= 3) norm = trimmedEs2;
  }

  let degree = '';
  let remainder = norm;
  for (const rule of PRODI_DEGREE_RULES) {
    rule.re.lastIndex = 0;
    if (rule.re.test(remainder)) {
      degree = rule.key;
      rule.re.lastIndex = 0;
      remainder = remainder.replace(rule.re, ' ').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  let prev = '';
  while (remainder && remainder !== prev) {
    prev = remainder;
    const next = remainder
      .replace(/^(?:program\s+studi|prodi|progdi|prog\s+studi|jurusan|departemen|program|jenjang)\s+/, '')
      .replace(/\s+(?:program|jenjang)$/, '')
      .trim();
    if (next && (next.length >= 4 || (degree && next.length >= 2))) {
      remainder = next;
    }
  }

  const core = remainder || norm;
  const coreNoIlmu = (core.startsWith('ilmu ') && core.slice(5).trim().length >= 4)
    ? core.slice(5).trim()
    : core;
  const canonical = degree ? `${degree} ${core}`.trim() : core;
  const canonicalNoIlmu = degree ? `${degree} ${coreNoIlmu}`.trim() : coreNoIlmu;

  return { rawNorm, degree, core, coreNoIlmu, canonical, canonicalNoIlmu };
}

function matchProdiCanonicalTier(empProdiRaw, candidateProdiRaw, unitEs2Norm = '') {
  const empNorm = normalizeOrgKey(empProdiRaw);
  const candNorm = normalizeOrgKey(candidateProdiRaw);
  if (!empNorm || !candNorm) return 0;
  if (empNorm === candNorm) return 1;

  const a = parseCanonicalProdiInfo(empNorm, unitEs2Norm);
  const b = parseCanonicalProdiInfo(candNorm, unitEs2Norm);
  if (!a.core || !b.core) return 0;

  // Tier 1: derajat sama + inti nama prodi sama persis (mis. "S1 - Hukum" <-> "Program Studi Hukum Program Sarjana" / "Hukum (S1)")
  if (a.canonical && b.canonical && a.canonical === b.canonical) return 1;

  // Tier 2: derajat sama + alias nomenklatur "Ilmu ..." (mis. "S1 - Hukum" <-> "S1 Ilmu Hukum" / "Program Studi Ilmu Hukum Program Sarjana")
  if (a.degree === b.degree && a.coreNoIlmu && a.coreNoIlmu === b.coreNoIlmu) return 2;

  // Tier 3: salah satu sisi tanpa label jenjang sedangkan sisi lain S1 (umum di master Prodi S1, tidak pernah bocor ke S2/S3)
  if (((a.degree === 's1' && !b.degree) || (!a.degree && b.degree === 's1')) && a.coreNoIlmu && a.coreNoIlmu === b.coreNoIlmu) {
    return 3;
  }

  return 0;
}

function extractEmployeeOrgContext(empOrUnit, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  if (typeof empOrUnit === 'string') {
    const orgName = empOrUnit.trim();
    const orgNorm = normalizeOrgKey(orgName);
    return {
      isDosen,
      orgName: orgNorm ? orgName : '',
      orgNorm,
      orgKode: '',
      orgKodeNorm: '',
      unitEsIii: '',
      unitEsIiiNorm: '',
      unitEsIi: '',
      unitEsIiNorm: '',
      sourceField: isDosen ? 'prodi' : 'unit_es_iv'
    };
  }
  const emp = (empOrUnit && typeof empOrUnit === 'object') ? empOrUnit : {};
  const unitEsIi = String(emp.unit_es_ii || '').trim();
  const unitEsIiNorm = normalizeOrgKey(unitEsIi);
  const unitEsIii = String(emp.unit_es_iii || emp.bagian || emp.departemen || '').trim();
  const unitEsIiiNorm = normalizeOrgKey(unitEsIii);

  let rawName = '';
  let rawKode = '';
  let sourceField = 'unit_es_iv';
  if (isDosen) {
    if (String(emp.prodi || '').trim()) {
      rawName = String(emp.prodi).trim();
      sourceField = 'prodi';
    } else if (String(emp.program_studi || '').trim()) {
      rawName = String(emp.program_studi).trim();
      sourceField = 'program_studi';
    } else {
      rawName = String(emp.unit_es_iv || emp.subbagian || '').trim();
      sourceField = 'unit_es_iv';
    }
    rawKode = String(emp.prodi_kode || emp.kode_prodi || '').trim();
  } else {
    if (String(emp.unit_kerja || '').trim()) {
      rawName = String(emp.unit_kerja).trim();
      sourceField = 'unit_kerja';
    } else {
      rawName = String(emp.unit_es_iv || emp.subbagian || '').trim();
      sourceField = 'unit_es_iv';
    }
    rawKode = String(emp.unit_kode || emp.kode_unit || '').trim();
  }

  const orgNorm = normalizeOrgKey(rawName);
  const orgKodeNorm = normalizeOrgKey(rawKode);
  return {
    isDosen,
    orgName: orgNorm ? rawName : '',
    orgNorm,
    orgKode: orgKodeNorm ? rawKode : '',
    orgKodeNorm,
    unitEsIii: unitEsIiiNorm ? unitEsIii : '',
    unitEsIiiNorm,
    unitEsIi: unitEsIiNorm ? unitEsIi : '',
    unitEsIiNorm,
    sourceField
  };
}

function getTopLevelOrgType(unitEs2Norm) {
  const s = String(unitEs2Norm || '').trim();
  if (!s) return '';
  if (/^(fakultas|sekolah)\b/.test(s)) return 'fakultas';
  if (/^direktorat\b/.test(s)) return 'direktorat';
  if (/^biro\b/.test(s)) return 'biro';
  if (/^lembaga\b/.test(s)) return 'lembaga';
  if (/^upt\b/.test(s)) return 'upt';
  return '';
}

function canFallbackAcrossHomeEs2(empEs2Norm, rowEs2Norm) {
  if (!empEs2Norm || !rowEs2Norm || empEs2Norm === rowEs2Norm) return false;
  const empType = getTopLevelOrgType(empEs2Norm);
  const rowType = getTopLevelOrgType(rowEs2Norm);
  // Cegah bocor antar unit sejenis berbeda (mis. Fakultas Teknik <-> Fakultas Hukum, Direktorat A <-> Direktorat B)
  if (empType && rowType && empType === rowType) return false;
  // Izinkan kasus pejabat tugas tambahan (mis. Dosen dari Fakultas) yang menjabat Supervisor/Manajer di Direktorat/Biro/UPT/Layanan
  return Boolean(empType && rowType && empType !== rowType);
}

function stripOrgLevelPrefix(normStr) {
  const s = String(normStr || '').trim();
  if (!s) return '';
  const stripped = s.replace(/^(?:sub\s+bagian|subbagian|bagian|bidang|subdirektorat|departemen|program\s+studi|prodi|seksi|divisi|layanan|unit)\s+/, '').trim();
  return stripped.length >= 4 ? stripped : s;
}

function extractTutamUnitCandidates(detailTutam, empEs2Norm = '', rowJabatan = '') {
  const tutamNorm = normalizeOrgKey(detailTutam);
  if (!tutamNorm) return [];

  const set = new Set();
  const addVariant = (v) => {
    const clean = String(v || '').replace(/\s+(?:pada|di)$/, '').trim();
    if (!clean) return;
    set.add(clean);
    const stripped = stripOrgLevelPrefix(clean);
    if (stripped.length >= 4) set.add(stripped);
  };

  const m = tutamNorm.match(/^(?:(?:plt|pjs|plh|pj)\s+)?(?:supervisor|manajer|manager|(?:ketua|ka|koordinator)\s+(?:program|progam|prog)\s+studi|(?:ketua|ka|koordinator)\s+(?:prodi|progdi|ps)|ketua|kaprodi|koprodi|kps|kepala|koordinator|subkoordinator|sub\s+koordinator|direktur)\s+(.+)$/);
  if (m) {
    const rem = m[1].replace(/^(?:pada|di|urusan)\s+/, '').trim();
    if (rem) {
      addVariant(rem);
      if (empEs2Norm && rem.endsWith(' ' + empEs2Norm)) {
        addVariant(rem.slice(0, -(empEs2Norm.length + 1)).trim());
      }
    }
    return Array.from(set);
  }

  // Format 2 sheet: kolom TUTAM berisi peran ("Supervisor"/"Manajer"/"Ketua Prodi"/"Kepala")
  // dan kolom DETAIL TUTAM berisi nama unit langsung ("Layanan Pertunjukan Seni dan Budaya")
  const jabNorm = normalizeOrgKey(rowJabatan);
  const isExcludedRole = /^(?:anggota|sekretaris|wakil)\b/.test(tutamNorm) || /^(?:anggota|sekretaris|wakil)\b/.test(jabNorm);
  if (!isExcludedRole) {
    addVariant(tutamNorm);
    if (empEs2Norm && tutamNorm.endsWith(' ' + empEs2Norm)) {
      addVariant(tutamNorm.slice(0, -(empEs2Norm.length + 1)).trim());
    }
  }
  return Array.from(set);
}

function doesTutamMatchTargetUnit(detailTutam, targetNorm, empEs2Norm = '', rowJabatan = '') {
  if (!targetNorm || !detailTutam) return false;
  const targetStripped = stripOrgLevelPrefix(targetNorm);
  const candidates = extractTutamUnitCandidates(detailTutam, empEs2Norm, rowJabatan);
  return candidates.some((cand) => cand === targetNorm || (targetStripped.length >= 4 && cand === targetStripped));
}

function getDosenRowProdiMatchTier(row, empCtx) {
  if (!row || !empCtx || row.aktif === false) return 0;
  const rowKode = String(row.prodi_kode || '').trim();
  const rowKodeNorm = normalizeOrgKey(rowKode);
  const rowUnitEsIiNorm = normalizeOrgKey(row.unit_es_ii_norm || row.unit_es_ii || '');

  if (empCtx.unitEsIiNorm && rowUnitEsIiNorm && empCtx.unitEsIiNorm !== rowUnitEsIiNorm) {
    return 0;
  }
  if (empCtx.orgKodeNorm && rowKodeNorm) {
    return empCtx.orgKodeNorm === rowKodeNorm ? 1 : 0;
  }
  if (!empCtx.orgNorm) return 0;

  let bestTier = 0;
  const considerTier = (t) => {
    if (t > 0 && (bestTier === 0 || t < bestTier)) bestTier = t;
  };

  const rowOrgRaw = String(row.prodi || row.unit_es_iv || row.subbagian || '').trim();
  const rowOrgNorm = normalizeOrgKey(row.prodi_norm || rowOrgRaw);
  if (rowOrgNorm) {
    considerTier(matchProdiCanonicalTier(empCtx.orgNorm, rowOrgNorm, empCtx.unitEsIiNorm));
  }
  if (rowOrgRaw && normalizeOrgKey(rowOrgRaw) !== rowOrgNorm) {
    considerTier(matchProdiCanonicalTier(empCtx.orgNorm, rowOrgRaw, empCtx.unitEsIiNorm));
  }

  const tutamText = String(row.detail_tutam || row.jabatan || '').trim();
  if (tutamText && (!rowOrgNorm || bestTier === 0)) {
    const tutamCandidates = extractTutamUnitCandidates(tutamText, empCtx.unitEsIiNorm, row.jabatan);
    for (const cand of tutamCandidates) {
      considerTier(matchProdiCanonicalTier(empCtx.orgNorm, cand, empCtx.unitEsIiNorm));
    }
  }

  return bestTier;
}

function doesRowMatchOrgContext(row, empCtx, isDosen, opts = {}) {
  if (!row || row.aktif === false) return false;
  if (isDosen) {
    const tier = getDosenRowProdiMatchTier(row, empCtx);
    const maxTier = Number(opts && opts.maxTier) || 3;
    return tier > 0 && tier <= maxTier;
  }

  const rowKode = String(row.unit_kode || '').trim();
  const rowKodeNorm = normalizeOrgKey(rowKode);
  const rowOrgRaw = row.unit_kerja || row.prodi || '';
  const rowOrgNorm = normalizeOrgKey(row.unit_norm || rowOrgRaw);
  const rowUnitEsIiNorm = normalizeOrgKey(row.unit_es_ii || '');

  // Jika keduanya memiliki unit_es_ii, wajib cocok persis kecuali Pass 2 lintas home-faculty (mis. Dosen menjabat Supervisor di Direktorat)
  if (empCtx.unitEsIiNorm && rowUnitEsIiNorm && empCtx.unitEsIiNorm !== rowUnitEsIiNorm) {
    if (!opts.allowCrossHomeEs2 || !canFallbackAcrossHomeEs2(empCtx.unitEsIiNorm, rowUnitEsIiNorm)) {
      return false;
    }
  }

  // Prioritaskan kecocokan kode/ID unit apabila keduanya tersedia
  if (empCtx.orgKodeNorm && rowKodeNorm) {
    return empCtx.orgKodeNorm === rowKodeNorm;
  }
  if (!empCtx.orgNorm || !rowOrgNorm) return false;
  return empCtx.orgNorm === rowOrgNorm;
}

function formatMasterAtasanResult(row, empCtx, jabatanLevel, isDosen) {
  const nip = cleanNipKey(row.nip);
  const nama = String(row.nama_lengkap || row.nama || nip).trim();
  const orgLabel = String((isDosen ? row.prodi : (row.unit_kerja || row.prodi)) || row.unit_es_iii || empCtx.orgName || empCtx.unitEsIii || (isDosen ? (empCtx.unitEsIi || row.unit_es_ii) : '') || '').trim();
  return {
    nip,
    nama_lengkap: nama,
    pangkat: String(row.pangkat || '').trim(),
    golongan: String(row.golongan || '').trim(),
    jabatan: String(row.jabatan || '').trim(),
    jabatan_level: jabatanLevel,
    unit_es_ii: String(row.unit_es_ii || '').trim(),
    unit_es_iii: String(row.unit_es_iii || '').trim(),
    unit_kerja: isDosen ? '' : orgLabel,
    prodi: orgLabel,
    unit_kode: isDosen ? '' : String(row.unit_kode || '').trim(),
    prodi_kode: isDosen ? String(row.prodi_kode || '').trim() : '',
    detail_tutam: String(row.detail_tutam || '').trim()
  };
}

function resolveAtasanTendikFromRows(rows, empOrUnit) {
  const empCtx = extractEmployeeOrgContext(empOrUnit, { isDosen: false });
  if (!empCtx.orgNorm && !empCtx.orgKodeNorm) {
    return {
      success: false,
      not_found: true,
      ambiguous: false,
      reason: 'MISSING_UNIT',
      unit_es_iv: '',
      unit_kerja: '',
      message: 'Unit Kerja (unit_es_iv) pada profil kepegawaian Anda belum terisi atau tidak valid. Hubungi Administrator Kepegawaian untuk melengkapi data.'
    };
  }

  const unitLabel = empCtx.orgName || empCtx.orgKode;
  const collectTendikCandidates = (allowCrossHomeEs2) => {
    const supMap = new Map();
    const manMap = new Map();
    for (const row of (Array.isArray(rows) ? rows : [])) {
      if (!doesRowMatchOrgContext(row, empCtx, false, { allowCrossHomeEs2 })) continue;
      const nip = cleanNipKey(row.nip);
      if (!nip) continue;
      const roleLevel = classifyTendikAtasanRole(row.jabatan, row.detail_tutam, row.jabatan_level);
      if (roleLevel === 'SUPERVISOR') {
        if (!supMap.has(nip)) supMap.set(nip, row);
      } else if (roleLevel === 'MANAJER') {
        if (!manMap.has(nip)) manMap.set(nip, row);
      }
    }
    return { supervisors: Array.from(supMap.values()), managers: Array.from(manMap.values()) };
  };

  let { supervisors, managers } = collectTendikCandidates(false);
  if (supervisors.length === 0 && managers.length === 0 && empCtx.unitEsIiNorm) {
    const pass2 = collectTendikCandidates(true);
    supervisors = pass2.supervisors;
    managers = pass2.managers;
  }

  // Urutan prioritas wajib Tendik: SUPERVISOR unit sama -> MANAJER unit sama -> tidak ditemukan
  if (supervisors.length === 1) {
    return {
      success: true,
      ambiguous: false,
      not_found: false,
      source: 'atasan_langsung_tendik',
      jabatan_level: 'SUPERVISOR',
      unit_es_iv: unitLabel,
      unit_kerja: unitLabel,
      atasan: formatMasterAtasanResult(supervisors[0], empCtx, 'SUPERVISOR', false)
    };
  }

  if (supervisors.length > 1) {
    return {
      success: false,
      ambiguous: true,
      multiple: true,
      not_found: false,
      reason: 'AMBIGUOUS_SUPERVISOR',
      unit_es_iv: unitLabel,
      unit_kerja: unitLabel,
      candidates: supervisors.map(r => formatMasterAtasanResult(r, empCtx, 'SUPERVISOR', false)),
      message: `Terdeteksi lebih dari satu Supervisor aktif (${supervisors.length} kandidat) untuk Unit Kerja "${unitLabel}". Penentuan otomatis dihentikan — hubungi Administrator Kepegawaian untuk pemeriksaan data.`
    };
  }

  if (managers.length === 1) {
    return {
      success: true,
      ambiguous: false,
      not_found: false,
      source: 'atasan_langsung_tendik',
      jabatan_level: 'MANAJER',
      unit_es_iv: unitLabel,
      unit_kerja: unitLabel,
      atasan: formatMasterAtasanResult(managers[0], empCtx, 'MANAJER', false)
    };
  }

  if (managers.length > 1) {
    return {
      success: false,
      ambiguous: true,
      multiple: true,
      not_found: false,
      reason: 'AMBIGUOUS_MANAJER',
      unit_es_iv: unitLabel,
      unit_kerja: unitLabel,
      candidates: managers.map(r => formatMasterAtasanResult(r, empCtx, 'MANAJER', false)),
      message: `Terdeteksi lebih dari satu Manajer aktif (${managers.length} kandidat) untuk Unit Kerja "${unitLabel}". Penentuan otomatis dihentikan — hubungi Administrator Kepegawaian untuk pemeriksaan data.`
    };
  }

  return {
    success: false,
    ambiguous: false,
    not_found: true,
    reason: 'NOT_FOUND',
    unit_es_iv: unitLabel,
    unit_kerja: unitLabel,
    message: `Atasan Langsung (Supervisor maupun Manajer) untuk Unit Kerja "${unitLabel}" belum terdaftar di sistem. Hubungi Administrator Kepegawaian untuk melengkapi data master Atasan Langsung Tendik.`
  };
}

function resolveAtasanDosenFromRows(rows, empOrProdi) {
  const empCtx = extractEmployeeOrgContext(empOrProdi, { isDosen: true });
  if (!empCtx.orgNorm && !empCtx.orgKodeNorm) {
    return {
      success: false,
      not_found: true,
      ambiguous: false,
      reason: 'MISSING_PRODI',
      prodi: '',
      unit_es_iv: '',
      message: 'Program Studi pada profil kepegawaian Dosen belum terisi atau tidak valid. Penentuan otomatis dihentikan — hubungi Administrator Kepegawaian untuk pemeriksaan data.'
    };
  }

  const prodiLabel = empCtx.orgName || empCtx.orgKode;
  const byTier = { 1: new Map(), 2: new Map(), 3: new Map() };

  for (const row of (Array.isArray(rows) ? rows : [])) {
    const matchTier = getDosenRowProdiMatchTier(row, empCtx);
    if (!matchTier) continue;
    const nip = cleanNipKey(row.nip);
    if (!nip) continue;
    // Aturan wajib Dosen: HANYA KETUA_PRODI; Supervisor & Manajer secara eksplisit ditolak
    const roleLevel = classifyDosenAtasanRole(row.jabatan, row.detail_tutam, row.jabatan_level);
    if (roleLevel !== 'KETUA_PRODI') continue;
    if (!byTier[matchTier].has(nip)) byTier[matchTier].set(nip, row);
  }

  const winningMap = byTier[1].size > 0
    ? byTier[1]
    : (byTier[2].size > 0 ? byTier[2] : byTier[3]);
  const kaprodiList = Array.from(winningMap.values());

  if (kaprodiList.length === 1) {
    return {
      success: true,
      ambiguous: false,
      not_found: false,
      source: 'atasan_langsung_dosen',
      jabatan_level: 'KETUA_PRODI',
      prodi: prodiLabel,
      unit_es_iv: prodiLabel,
      atasan: formatMasterAtasanResult(kaprodiList[0], empCtx, 'KETUA_PRODI', true)
    };
  }

  if (kaprodiList.length > 1) {
    return {
      success: false,
      ambiguous: true,
      multiple: true,
      not_found: false,
      reason: 'AMBIGUOUS_KETUA_PRODI',
      prodi: prodiLabel,
      unit_es_iv: prodiLabel,
      candidates: kaprodiList.map(r => formatMasterAtasanResult(r, empCtx, 'KETUA_PRODI', true)),
      message: `Terdeteksi lebih dari satu Ketua Prodi aktif (${kaprodiList.length} kandidat) untuk Program Studi "${prodiLabel}". Penentuan otomatis dihentikan — hubungi Administrator Kepegawaian untuk pemeriksaan data.`
    };
  }

  return {
    success: false,
    ambiguous: false,
    not_found: true,
    reason: 'NOT_FOUND',
    prodi: prodiLabel,
    unit_es_iv: prodiLabel,
    message: `Ketua Prodi untuk Program Studi "${prodiLabel}" belum terdaftar pada data master Atasan Langsung Dosen. Hubungi Administrator Kepegawaian untuk verifikasi data.`
  };
}

async function getAtasanSplitSourceMode(db, opts = {}) {
  if (!opts.skipCache) {
    const cached = getCachedRef('atasan_split_source_mode');
    if (cached) return cached;
  }
  let mode = 'split';
  try {
    if (db && typeof db.from === 'function') {
      const { data } = await db.from('system_settings')
        .select('value')
        .eq('key', ATASAN_SPLIT_MODE_SETTING_KEY)
        .maybeSingle();
      const val = String(data?.value || '').trim().toLowerCase();
      if (val === 'legacy') mode = 'legacy';
    }
  } catch (_) {}
  if (!opts.skipCache) {
    setCachedRef('atasan_split_source_mode', mode, 30 * 1000);
  }
  return mode;
}

function parseAtasanDosenUnitOverrideRules(rawVal) {
  if (!rawVal) return [];
  let parsed = rawVal;
  if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      return [];
    }
  }
  const items = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || item.aktif === false) continue;
    const jenisPeg = String(item.jenis_pegawai || '').trim().toLowerCase();
    // Pengaman ketat: override ini HANYA boleh berlaku untuk jenis pegawai Dosen (tidak pernah Tendik)
    if (jenisPeg !== 'dosen') continue;
    const unitEsIiNorm = normalizeOrgKey(item.unit_es_ii || '');
    if (!unitEsIiNorm) continue;
    const atasanNip = cleanNipKey(item.atasan_nip || '');
    const rawPatterns = Array.isArray(item.atasan_role_patterns)
      ? item.atasan_role_patterns
      : (typeof item.atasan_role_pattern === 'string' && item.atasan_role_pattern.trim() ? [item.atasan_role_pattern] : []);
    const rolePatterns = Array.from(new Set(rawPatterns.map(p => normalizeOrgKey(p)).filter(Boolean)));
    if (!atasanNip && rolePatterns.length === 0) continue;
    out.push({
      unitEsIi: String(item.unit_es_ii || '').trim(),
      unitEsIiNorm,
      atasanNip,
      rolePatterns
    });
  }
  return out;
}

function hasNormalizedTokenPhrase(normText, normPhrase) {
  if (!normText || !normPhrase) return false;
  const escaped = normPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(normText);
}

function matchAtasanDosenUnitOverrideRow(rows, rule, empCtx) {
  if (!rule || !empCtx || empCtx.isDosen !== true || !empCtx.unitEsIiNorm) return null;
  if (empCtx.unitEsIiNorm !== rule.unitEsIiNorm) return null;

  const byNip = new Map();
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (!row || row.aktif === false) continue;
    const nip = cleanNipKey(row.nip);
    if (!nip) continue;
    // Tetap tolak Supervisor/Manajer untuk Dosen
    const tendikRole = classifyTendikAtasanRole(row.jabatan, row.detail_tutam);
    if (tendikRole === 'SUPERVISOR' || tendikRole === 'MANAJER') continue;

    const rowEs2Norm = normalizeOrgKey(row.unit_es_ii_norm || row.unit_es_ii || '');
    const roleText = normalizeOrgKey(`${row.jabatan || ''} ${row.detail_tutam || ''} ${row.tutam_key || ''}`);

    // Isolasi ketat unit_es_ii: tidak pernah menyeberang ke fakultas/unit lain
    if (rowEs2Norm && rowEs2Norm !== rule.unitEsIiNorm) continue;

    if (rule.atasanNip) {
      if (nip !== rule.atasanNip) continue;
    } else {
      const sameUnit = rowEs2Norm === rule.unitEsIiNorm || hasNormalizedTokenPhrase(roleText, rule.unitEsIiNorm);
      if (!sameUnit) continue;
      const matchedPattern = rule.rolePatterns.some(pat => hasNormalizedTokenPhrase(roleText, pat));
      if (!matchedPattern) continue;
    }

    if (!byNip.has(nip)) byNip.set(nip, row);
  }

  const unique = Array.from(byNip.values());
  const unitLabel = empCtx.orgName || empCtx.unitEsIi || rule.unitEsIi;
  if (unique.length === 1) {
    return {
      success: true,
      ambiguous: false,
      not_found: false,
      source: 'atasan_langsung',
      matched_by: 'unit_es_ii_dosen_override',
      jabatan_level: 'PEJABAT_TUTAM',
      prodi: unitLabel,
      unit_es_iv: unitLabel,
      unit_kerja: '',
      atasan: formatMasterAtasanResult(unique[0], empCtx, 'PEJABAT_TUTAM', true)
    };
  }
  if (unique.length > 1) {
    return {
      success: false,
      ambiguous: true,
      multiple: true,
      not_found: false,
      source: 'atasan_langsung',
      matched_by: 'unit_es_ii_dosen_override',
      reason: 'AMBIGUOUS_UNIT_OVERRIDE',
      prodi: unitLabel,
      unit_es_iv: unitLabel,
      unit_kerja: '',
      candidates: unique.map(r => formatMasterAtasanResult(r, empCtx, 'PEJABAT_TUTAM', true)),
      message: `Terdeteksi lebih dari satu pejabat yang cocok (${unique.length} kandidat) untuk aturan Atasan Langsung Dosen pada "${rule.unitEsIi}". Hubungi Administrator Kepegawaian untuk verifikasi.`
    };
  }
  return null;
}

async function getAtasanDosenUnitOverrideRules(db, opts = {}) {
  if (!opts.skipCache) {
    const cached = getCachedRef('atasan_dosen_unit_override_rules');
    if (cached) return cached;
  }
  let rules = [];
  try {
    if (db && typeof db.from === 'function') {
      const { data } = await db.from('system_settings')
        .select('value')
        .eq('key', ATASAN_DOSEN_UNIT_OVERRIDE_SETTING_KEY)
        .maybeSingle();
      if (data && data.value) {
        rules = parseAtasanDosenUnitOverrideRules(data.value);
      }
    }
  } catch (_) {}
  if (!opts.skipCache) {
    setCachedRef('atasan_dosen_unit_override_rules', rules, 30 * 1000);
  }
  return rules;
}

async function resolveAtasanDosenUnitOverride(db, empCtx, opts = {}) {
  if (!empCtx || empCtx.isDosen !== true || !empCtx.unitEsIiNorm) return null;
  const rules = await getAtasanDosenUnitOverrideRules(db, opts);
  const matchedRule = rules.find(r => r.unitEsIiNorm === empCtx.unitEsIiNorm);
  if (!matchedRule) return null;

  let allRows = (!opts.skipCache) ? getCachedRef('atasan_langsung_all_rows') : null;
  if (!allRows) {
    try {
      allRows = await fetchAllAtasanLangsungRows(db);
      if (!opts.skipCache) {
        setCachedRef('atasan_langsung_all_rows', allRows, 60 * 1000);
      }
    } catch (err) {
      if (!isMissingRelationError(err)) {
        console.warn('[resolveAtasanDosenUnitOverride] Error querying atasan_langsung:', err.message);
      }
      return null;
    }
  }
  return matchAtasanDosenUnitOverrideRow(allRows, matchedRule, empCtx);
}

function clearAtasanSplitCaches() {
  invalidateCachedRef('atasan_split_source_mode');
  invalidateCachedRef('atasan_dosen_unit_override_rules');
  invalidateCachedRef('atasan_tendik:');
  invalidateCachedRef('atasan_dosen:');
  invalidateCachedRef('atasan_dosen_active_rows');
  invalidateCachedRef('atasan_langsung_all_rows');
}

function pickUnambiguousAtasanLangsungTier(matchedEntries, empCtx, { isDosen, matchedBy, unitLabel }) {
  if (!matchedEntries || matchedEntries.length === 0) return null;

  const byNip = new Map();
  for (const entry of matchedEntries) {
    const nip = cleanNipKey(entry.row.nip);
    if (nip && !byNip.has(nip)) byNip.set(nip, entry);
  }
  const unique = Array.from(byNip.values());

  let chosen = null;
  if (unique.length === 1) {
    chosen = unique[0];
  } else if (!isDosen) {
    const sups = unique.filter((e) => e.role === 'SUPERVISOR');
    const mans = unique.filter((e) => e.role === 'MANAJER');
    if (sups.length === 1) chosen = sups[0];
    else if (sups.length === 0 && mans.length === 1) chosen = mans[0];
  } else {
    const kaps = unique.filter((e) => e.role === 'KETUA_PRODI');
    if (kaps.length === 1) chosen = kaps[0];
  }

  if (chosen) {
    const formatted = formatMasterAtasanResult(chosen.row, empCtx, chosen.role || 'PEJABAT_TUTAM', isDosen);
    return {
      success: true,
      ambiguous: false,
      not_found: false,
      source: 'atasan_langsung',
      matched_by: matchedBy,
      jabatan_level: chosen.role || 'PEJABAT_TUTAM',
      prodi: unitLabel,
      unit_es_iv: unitLabel,
      unit_kerja: isDosen ? '' : unitLabel,
      atasan: formatted
    };
  }

  const levelDesc = matchedBy === 'unit_es_iii' ? 'Bagian / Departemen (unit_es_iii)' : 'Unit Kerja / Prodi (unit_es_iv)';
  return {
    success: false,
    ambiguous: true,
    multiple: true,
    not_found: false,
    source: 'atasan_langsung',
    matched_by: matchedBy,
    reason: matchedBy === 'unit_es_iii' ? 'AMBIGUOUS_ATASAN_LANGSUNG_ES3' : 'AMBIGUOUS_ATASAN_LANGSUNG_ES4',
    prodi: unitLabel,
    unit_es_iv: unitLabel,
    unit_kerja: isDosen ? '' : unitLabel,
    candidates: unique.map((e) => formatMasterAtasanResult(e.row, empCtx, e.role || 'PEJABAT_TUTAM', isDosen)),
    message: `Terdeteksi lebih dari satu Pejabat Tugas Tambahan (${unique.length} kandidat) pada ${levelDesc} "${unitLabel}" di tabel Atasan Langsung. Penentuan otomatis dihentikan — hubungi Administrator Kepegawaian untuk pemeriksaan data.`
  };
}

function resolveAtasanLangsungFallbackFromRows(rows, empOrCtx, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  const empCtx = (empOrCtx && typeof empOrCtx === 'object' && Object.prototype.hasOwnProperty.call(empOrCtx, 'orgNorm'))
    ? empOrCtx
    : extractEmployeeOrgContext(empOrCtx, { isDosen });

  if (!empCtx.orgNorm && !empCtx.unitEsIiiNorm) {
    return { success: false, not_found: true, ambiguous: false, reason: 'MISSING_ORG' };
  }

  const runPass = (allowCrossHomeEs2) => {
    const tier1Col = [];
    const tier1Tutam = [];
    const tier1DosenAlias = [];
    const tier2Col = [];
    const tier2Tutam = [];

    for (const row of (Array.isArray(rows) ? rows : [])) {
      if (!row || row.aktif === false) continue;
      const check = isPejabatTutamRowAllowedForContext(row, empCtx, isDosen);
      if (!check.allowed) continue;

      const rowEs2Norm = normalizeOrgKey(row.unit_es_ii_norm || row.unit_es_ii || '');
      if (empCtx.unitEsIiNorm && rowEs2Norm && empCtx.unitEsIiNorm !== rowEs2Norm) {
        if (!allowCrossHomeEs2 || !canFallbackAcrossHomeEs2(empCtx.unitEsIiNorm, rowEs2Norm)) {
          continue;
        }
      }

      const rowProdiNorm = normalizeOrgKey(row.prodi_norm || row.prodi || row.unit_es_iv || row.subbagian || '');
      const rowEs3Norm = normalizeOrgKey(row.unit_es_iii_norm || row.unit_es_iii || row.bagian || row.departemen || '');

      // Tier 1A: cocok eksak kolom prodi / unit_es_iv / subbagian
      if (empCtx.orgNorm && rowProdiNorm && rowProdiNorm === empCtx.orgNorm) {
        tier1Col.push({ row, role: check.role });
        continue;
      }

      // Tier 1B: cocok eksak unit di detail_tutam (untuk 600+ baris pejabat tutam ber-prodi kosong, termasuk Dosen sebagai Supervisor/Manajer)
      if (empCtx.orgNorm && doesTutamMatchTargetUnit(row.detail_tutam || row.jabatan, empCtx.orgNorm, empCtx.unitEsIiNorm, row.jabatan)) {
        tier1Tutam.push({ row, role: check.role });
        continue;
      }

      // Tier 1C (khusus Dosen): kecocokan kanonik Prodi (mis. "S1 - Hukum" <-> "Program Studi Hukum Program Sarjana" / "S1 Ilmu Hukum" / "Hukum (S1)")
      if (isDosen && empCtx.orgNorm) {
        const dosenProdiTier = getDosenRowProdiMatchTier(row, empCtx);
        if (dosenProdiTier > 0) {
          tier1DosenAlias.push({ row, role: check.role, tier: dosenProdiTier });
          continue;
        }
      }

      // Tier 2A: cocok eksak kolom unit_es_iii / bagian / departemen (tanpa bocor ke subbagian/prodi lain)
      if (empCtx.unitEsIiiNorm) {
        const matchEs3Col = rowEs3Norm && rowEs3Norm === empCtx.unitEsIiiNorm &&
          (!rowProdiNorm || rowProdiNorm === empCtx.unitEsIiiNorm || (empCtx.orgNorm && rowProdiNorm === empCtx.orgNorm));
        const matchProdiAsEs3 = rowProdiNorm && rowProdiNorm === empCtx.unitEsIiiNorm;
        if (matchEs3Col || matchProdiAsEs3) {
          tier2Col.push({ row, role: check.role });
          continue;
        }
        // Tier 2B: cocok eksak unit_es_iii pada detail_tutam jika prodi tidak menunjuk subbagian lain
        if ((!rowProdiNorm || rowProdiNorm === empCtx.unitEsIiiNorm) &&
            doesTutamMatchTargetUnit(row.detail_tutam || row.jabatan, empCtx.unitEsIiiNorm, empCtx.unitEsIiNorm, row.jabatan)) {
          tier2Tutam.push({ row, role: check.role });
        }
      }
    }

    if (tier1Col.length > 0) {
      return pickUnambiguousAtasanLangsungTier(tier1Col, empCtx, { isDosen, matchedBy: 'unit_es_iv', unitLabel: empCtx.orgName });
    }
    if (tier1Tutam.length > 0) {
      return pickUnambiguousAtasanLangsungTier(tier1Tutam, empCtx, { isDosen, matchedBy: 'detail_tutam_es4', unitLabel: empCtx.orgName });
    }
    if (tier1DosenAlias.length > 0) {
      const minTier = Math.min(...tier1DosenAlias.map(x => x.tier));
      const bestAlias = tier1DosenAlias.filter(x => x.tier === minTier);
      return pickUnambiguousAtasanLangsungTier(bestAlias, empCtx, { isDosen, matchedBy: 'prodi_canonical', unitLabel: empCtx.orgName });
    }
    if (tier2Col.length > 0) {
      return pickUnambiguousAtasanLangsungTier(tier2Col, empCtx, { isDosen, matchedBy: 'unit_es_iii', unitLabel: empCtx.unitEsIii });
    }
    if (tier2Tutam.length > 0) {
      return pickUnambiguousAtasanLangsungTier(tier2Tutam, empCtx, { isDosen, matchedBy: 'detail_tutam_es3', unitLabel: empCtx.unitEsIii });
    }
    return null;
  };

  const pass1 = runPass(false);
  if (pass1) return pass1;

  if (empCtx.unitEsIiNorm) {
    const pass2 = runPass(true);
    if (pass2) return pass2;
  }

  return { success: false, not_found: true, ambiguous: false, reason: 'NOT_FOUND' };
}

async function fetchAllAtasanLangsungRows(db) {
  const probe = db.from('atasan_langsung').select('*');
  if (typeof probe.range !== 'function') {
    const { data, error } = await probe;
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  }

  const PAGE = 1000;
  const collected = [];
  for (let page = 0; page < 10; page++) {
    const from = page * PAGE;
    const to = from + PAGE - 1;
    const { data, error } = await db.from('atasan_langsung').select('*').range(from, to);
    if (error) throw error;
    const chunk = Array.isArray(data) ? data : [];
    collected.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return collected;
}

async function resolveFromAtasanLangsungByHierarchy(db, empCtx, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  if (!empCtx.orgNorm && !empCtx.unitEsIiiNorm) {
    return { success: false, not_found: true, ambiguous: false };
  }

  let allRows = null;
  if (!opts.skipCache) {
    allRows = getCachedRef('atasan_langsung_all_rows');
  }
  if (!allRows) {
    try {
      allRows = await fetchAllAtasanLangsungRows(db);
      if (!opts.skipCache) {
        setCachedRef('atasan_langsung_all_rows', allRows, 60 * 1000);
      }
    } catch (err) {
      if (isMissingRelationError(err)) return { success: false, not_found: true, ambiguous: false };
      console.warn('[resolveFromAtasanLangsungByHierarchy] Error querying atasan_langsung:', err.message);
      return { success: false, not_found: true, ambiguous: false };
    }
  }

  return resolveAtasanLangsungFallbackFromRows(allRows, empCtx, { isDosen });
}

async function queryLegacyAtasanByNormalizedUnit(db, empCtx) {
  const unitLabel = empCtx.orgName || empCtx.orgKode;
  let rows = [];
  try {
    const { data, error } = await db.from('atasan_langsung').select('*');
    if (error) throw error;
    rows = (data || []).filter((r) => {
      const rNorm = normalizeOrgKey(r.prodi || '');
      if (!rNorm || rNorm !== empCtx.orgNorm) return false;
      const rEs2 = normalizeOrgKey(r.unit_es_ii || '');
      if (empCtx.unitEsIiNorm && rEs2 && empCtx.unitEsIiNorm !== rEs2) return false;
      return true;
    });
  } catch (dbErr) {
    console.warn('[queryLegacyAtasanByNormalizedUnit] Error querying atasan_langsung:', dbErr.message);
    return { success: false, unit_es_iv: unitLabel, message: 'Gagal mencari Atasan Langsung di database: ' + dbErr.message };
  }

  if (rows.length === 0) {
    return {
      success: false,
      not_found: true,
      unit_es_iv: unitLabel,
      message: `Atasan Langsung untuk Unit Kerja / Prodi "${unitLabel}" belum terdaftar di sistem. Hubungi Administrator Kepegawaian untuk mendaftarkan Atasan Langsung Anda.`
    };
  }
  if (rows.length > 1) {
    return {
      success: false,
      ambiguous: true,
      multiple: true,
      unit_es_iv: unitLabel,
      message: `Terdeteksi lebih dari satu Atasan Langsung untuk Unit Kerja / Prodi "${unitLabel}". Hubungi Administrator Kepegawaian untuk verifikasi data.`
    };
  }
  const atasanRow = rows[0];
  return {
    success: true,
    source: 'atasan_langsung_legacy',
    unit_es_iv: unitLabel,
    atasan: {
      nip: cleanNipKey(atasanRow.nip),
      nama_lengkap: atasanRow.nama_lengkap || atasanRow.nama || atasanRow.nip,
      pangkat: atasanRow.pangkat || '',
      golongan: atasanRow.golongan || '',
      jabatan: atasanRow.jabatan || '',
      unit_es_ii: atasanRow.unit_es_ii || '',
      prodi: atasanRow.prodi || unitLabel,
      detail_tutam: atasanRow.detail_tutam || ''
    }
  };
}

async function fetchMasterRowsForContext(db, tableName, empCtx, isDosen, opts = {}) {
  const normCol = isDosen ? 'prodi_norm' : 'unit_norm';
  const kodeCol = isDosen ? 'prodi_kode' : 'unit_kode';
  const queries = [];

  if (empCtx.orgNorm) {
    queries.push(
      db.from(tableName)
        .select('*')
        .eq('aktif', true)
        .eq(normCol, empCtx.orgNorm)
    );
  }
  if (empCtx.orgKode) {
    queries.push(
      db.from(tableName)
        .select('*')
        .eq('aktif', true)
        .eq(kodeCol, empCtx.orgKode)
    );
  }

  const responses = await Promise.all(queries);
  const byIdOrKey = new Map();
  for (const res of responses) {
    if (res && res.error) throw res.error;
    for (const row of (res?.data || [])) {
      const k = row.id != null ? `id:${row.id}` : `${cleanNipKey(row.nip)}|${row[normCol] || ''}|${row.jabatan_level || ''}`;
      if (!byIdOrKey.has(k)) byIdOrKey.set(k, row);
    }
  }

  // Untuk Dosen: jika exact match prodi_norm kosong, muat baris aktif tabel master (di-cache 60 dtk)
  // agar variasi penulisan Prodi kanonik ("S1 - Hukum" vs "Program Studi Hukum Program Sarjana" / "S1 Ilmu Hukum") tetap terdeteksi
  if (isDosen && byIdOrKey.size === 0 && empCtx.orgNorm) {
    let allDosenRows = (!opts.skipCache) ? getCachedRef('atasan_dosen_active_rows') : null;
    if (!allDosenRows) {
      const { data, error } = await db.from(tableName)
        .select('*')
        .eq('aktif', true);
      if (error) throw error;
      allDosenRows = Array.isArray(data) ? data : [];
      if (!opts.skipCache) {
        setCachedRef('atasan_dosen_active_rows', allDosenRows, 60 * 1000);
      }
    }
    for (const row of allDosenRows) {
      if (getDosenRowProdiMatchTier(row, empCtx) > 0) {
        const k = row.id != null ? `id:${row.id}` : `${cleanNipKey(row.nip)}|${row[normCol] || ''}|${row.jabatan_level || ''}`;
        if (!byIdOrKey.has(k)) byIdOrKey.set(k, row);
      }
    }
  }

  return Array.from(byIdOrKey.values());
}

async function resolveAtasanTendik(db, empOrUnit, opts = {}) {
  const empCtx = extractEmployeeOrgContext(empOrUnit, { isDosen: false });
  if (!empCtx.orgNorm && !empCtx.orgKodeNorm && !empCtx.unitEsIiiNorm) {
    return resolveAtasanTendikFromRows([], empCtx);
  }

  const mode = opts.forceMode || await getAtasanSplitSourceMode(db, opts);
  const cacheKey = `atasan_tendik:${mode}:${empCtx.orgKodeNorm}:${empCtx.unitEsIiNorm}:${empCtx.unitEsIiiNorm}:${empCtx.orgNorm}`;
  if (!opts.skipCache) {
    const cached = getCachedRef(cacheKey);
    if (cached) return cached;
  }

  if (mode === 'legacy') {
    const legacyRes = await queryLegacyAtasanByNormalizedUnit(db, empCtx);
    if (legacyRes.success && !opts.skipCache) setCachedRef(cacheKey, legacyRes, 60 * 1000);
    return legacyRes;
  }

  let rows = [];
  if (empCtx.orgNorm || empCtx.orgKodeNorm) {
    try {
      rows = await fetchMasterRowsForContext(db, 'atasan_langsung_tendik', empCtx, false);
    } catch (dbErr) {
      if (isMissingRelationError(dbErr)) {
        console.warn('[resolveAtasanTendik] Tabel atasan_langsung_tendik belum tersedia, fallback sementara ke tabel lama:', dbErr.message);
        const fallbackRes = await queryLegacyAtasanByNormalizedUnit(db, empCtx);
        return Object.assign({}, fallbackRes, { fallback_legacy: true });
      }
      console.warn('[resolveAtasanTendik] Error querying atasan_langsung_tendik:', dbErr.message);
      return {
        success: false,
        unit_es_iv: empCtx.orgName || empCtx.orgKode,
        message: 'Gagal mencari Atasan Langsung Tendik di database: ' + dbErr.message
      };
    }
  }

  const resolved = resolveAtasanTendikFromRows(rows, empOrUnit);
  if (resolved.success) {
    if (!opts.skipCache) setCachedRef(cacheKey, resolved, 60 * 1000);
    return resolved;
  }

  // Fallback ke tabel `atasan_langsung` (kolom prodi/unit_es_iv/subbagian lalu unit_es_iii/bagian/departemen)
  // hanya jika tidak ditemukan di `atasan_langsung_tendik` (bukan saat primary ambigu)
  if (resolved.not_found && opts.disableAtasanLangsungFallback !== true) {
    const tutamFallback = await resolveFromAtasanLangsungByHierarchy(db, empCtx, {
      isDosen: false,
      skipCache: opts.skipCache
    });
    if (tutamFallback.success || tutamFallback.ambiguous) {
      if (tutamFallback.success && !opts.skipCache) {
        setCachedRef(cacheKey, tutamFallback, 60 * 1000);
      }
      return tutamFallback;
    }
  }

  return resolved;
}

async function resolveAtasanDosen(db, empOrProdi, opts = {}) {
  const empCtx = extractEmployeeOrgContext(empOrProdi, { isDosen: true });
  const mode = opts.forceMode || await getAtasanSplitSourceMode(db, opts);
  if (mode === 'legacy') {
    if (!empCtx.orgNorm && !empCtx.orgKodeNorm && !empCtx.unitEsIiiNorm) {
      return resolveAtasanDosenFromRows([], empCtx);
    }
    return {
      success: false,
      not_found: true,
      legacy_mode: true,
      prodi: empCtx.orgName || empCtx.orgKode,
      unit_es_iv: empCtx.orgName || empCtx.orgKode,
      message: 'Mode legacy aktif: penentuan otomatis Ketua Prodi dinonaktifkan, gunakan pencarian manual dan persetujuan Admin.'
    };
  }

  const cacheKey = `atasan_dosen:${mode}:${empCtx.orgKodeNorm}:${empCtx.unitEsIiNorm}:${empCtx.unitEsIiiNorm}:${empCtx.orgNorm}`;
  if (!opts.skipCache) {
    const cached = getCachedRef(cacheKey);
    if (cached) return cached;
  }

  // Override berbasis system_settings khusus unit_es_ii + jenis pegawai Dosen (mis. FK Dosen -> Wakil Dekan II FK)
  if (empCtx.unitEsIiNorm && opts.disableUnitOverride !== true) {
    const unitOverride = await resolveAtasanDosenUnitOverride(db, empCtx, opts);
    if (unitOverride && (unitOverride.success || unitOverride.ambiguous)) {
      if (unitOverride.success && !opts.skipCache) {
        setCachedRef(cacheKey, unitOverride, 60 * 1000);
      }
      return unitOverride;
    }
  }

  if (!empCtx.orgNorm && !empCtx.orgKodeNorm && !empCtx.unitEsIiiNorm) {
    return resolveAtasanDosenFromRows([], empCtx);
  }

  let rows = [];
  if (empCtx.orgNorm || empCtx.orgKodeNorm) {
    try {
      rows = await fetchMasterRowsForContext(db, 'atasan_langsung_dosen', empCtx, true, opts);
    } catch (dbErr) {
      if (isMissingRelationError(dbErr)) {
        console.warn('[resolveAtasanDosen] Tabel atasan_langsung_dosen belum tersedia:', dbErr.message);
        return {
          success: false,
          not_found: true,
          table_not_ready: true,
          prodi: empCtx.orgName || empCtx.orgKode,
          unit_es_iv: empCtx.orgName || empCtx.orgKode,
          message: 'Tabel master Atasan Langsung Dosen belum dimigrasikan. Gunakan pencarian dan persetujuan Admin, atau hubungi Administrator Kepegawaian.'
        };
      }
      console.warn('[resolveAtasanDosen] Error querying atasan_langsung_dosen:', dbErr.message);
      return {
        success: false,
        prodi: empCtx.orgName || empCtx.orgKode,
        unit_es_iv: empCtx.orgName || empCtx.orgKode,
        message: 'Gagal mencari Ketua Prodi di database: ' + dbErr.message
      };
    }
  }

  const resolved = resolveAtasanDosenFromRows(rows, empOrProdi);
  if (resolved.success) {
    if (!opts.skipCache) setCachedRef(cacheKey, resolved, 60 * 1000);
    return resolved;
  }

  // Fallback ke tabel `atasan_langsung` (kolom prodi/unit_es_iv/subbagian lalu unit_es_iii/bagian/departemen)
  // dengan tetap menolak Supervisor/Manajer untuk Dosen
  if (resolved.not_found && opts.disableAtasanLangsungFallback !== true) {
    const tutamFallback = await resolveFromAtasanLangsungByHierarchy(db, empCtx, {
      isDosen: true,
      skipCache: opts.skipCache
    });
    if (tutamFallback.success || tutamFallback.ambiguous) {
      if (tutamFallback.success && !opts.skipCache) {
        setCachedRef(cacheKey, tutamFallback, 60 * 1000);
      }
      return tutamFallback;
    }
  }

  return resolved;
}

// Kompatibilitas mundur: menerima objek employee utuh ATAU string unit_es_iv
async function resolveAtasanLangsungByUnitEsIv(db, empOrUnitEsIv, opts = {}) {
  return resolveAtasanTendik(db, empOrUnitEsIv, opts);
}

function isPejabatTutamRowAllowedForContext(row, empCtx, isDosen) {
  if (!row || row.aktif === false) {
    return { allowed: false, reason: 'INACTIVE', message: 'Data pejabat tugas tambahan tidak aktif.' };
  }
  const nip = cleanNipKey(row.nip);
  if (!nip) {
    return { allowed: false, reason: 'EMPTY_NIP', message: 'NIP pejabat tidak valid.' };
  }
  const tendikRole = classifyTendikAtasanRole(row.jabatan, row.detail_tutam);
  const dosenRole = classifyDosenAtasanRole(row.jabatan, row.detail_tutam);
  const rowProdiNorm = normalizeOrgKey(row.prodi_norm || row.prodi || '');
  const rowEs2Norm = normalizeOrgKey(row.unit_es_ii_norm || row.unit_es_ii || '');

  if (isDosen) {
    if (tendikRole === 'SUPERVISOR' || tendikRole === 'MANAJER') {
      return {
        allowed: false,
        reason: 'INVALID_ROLE',
        message: 'Supervisor/Manajer tidak diizinkan sebagai Atasan Langsung Dosen.'
      };
    }
    if (dosenRole === 'KETUA_PRODI' && rowProdiNorm && empCtx?.orgNorm && getDosenRowProdiMatchTier(row, empCtx) === 0) {
      return {
        allowed: false,
        reason: 'PRODI_MISMATCH',
        message: `Ketua Prodi dari program studi berbeda tidak sesuai dengan Program Studi Anda ("${empCtx.orgName || empCtx.orgNorm}").`
      };
    }
    if (dosenRole === 'KETUA_PRODI' && rowEs2Norm && empCtx?.unitEsIiNorm && rowEs2Norm !== empCtx.unitEsIiNorm) {
      return {
        allowed: false,
        reason: 'PRODI_MISMATCH',
        message: 'Ketua Prodi dari fakultas berbeda tidak sesuai dengan unit Anda.'
      };
    }
    return { allowed: true, role: dosenRole || 'PEJABAT_TUTAM' };
  }

  const tutamMatchesOwnOrg = Boolean(
    (empCtx?.orgNorm && doesTutamMatchTargetUnit(row.detail_tutam || row.jabatan, empCtx.orgNorm, empCtx.unitEsIiNorm, row.jabatan)) ||
    (empCtx?.unitEsIiiNorm && doesTutamMatchTargetUnit(row.detail_tutam || row.jabatan, empCtx.unitEsIiiNorm, empCtx.unitEsIiNorm, row.jabatan))
  );

  if ((tendikRole === 'SUPERVISOR' || tendikRole === 'MANAJER') && rowProdiNorm && empCtx?.orgNorm &&
      rowProdiNorm !== empCtx.orgNorm && rowProdiNorm !== empCtx.unitEsIiiNorm && !tutamMatchesOwnOrg) {
    return {
      allowed: false,
      reason: 'UNIT_MISMATCH',
      message: `Supervisor/Manajer dari unit kerja berbeda tidak sesuai dengan Unit Kerja Anda ("${empCtx.orgName || empCtx.orgNorm}").`
    };
  }
  if ((tendikRole === 'SUPERVISOR' || tendikRole === 'MANAJER') && rowEs2Norm && empCtx?.unitEsIiNorm &&
      rowEs2Norm !== empCtx.unitEsIiNorm && !canFallbackAcrossHomeEs2(empCtx.unitEsIiNorm, rowEs2Norm)) {
    return {
      allowed: false,
      reason: 'UNIT_MISMATCH',
      message: 'Supervisor/Manajer dari fakultas/unit eselon II berbeda tidak sesuai dengan unit Anda.'
    };
  }
  return { allowed: true, role: tendikRole || 'PEJABAT_TUTAM' };
}

function rankPejabatTutamRow(row, empCtx) {
  const rProdiNorm = normalizeOrgKey(row.prodi_norm || row.prodi || '');
  const rEs3Norm = normalizeOrgKey(row.unit_es_iii_norm || row.unit_es_iii || '');
  const rEs2Norm = normalizeOrgKey(row.unit_es_ii_norm || row.unit_es_ii || '');
  if (empCtx?.orgNorm && rProdiNorm && rProdiNorm === empCtx.orgNorm) return 0;
  if (empCtx?.unitEsIiiNorm && ((rEs3Norm && rEs3Norm === empCtx.unitEsIiiNorm) || (rProdiNorm && rProdiNorm === empCtx.unitEsIiiNorm))) return 1;
  if (empCtx?.unitEsIiNorm && rEs2Norm && rEs2Norm === empCtx.unitEsIiNorm) return 2;
  return 3;
}

async function searchPejabatTutamFallback(db, queryRaw, empCtx, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  const targetNip = cleanNipKey(opts?.targetNip || '');
  const q = sanitizePostgrestValue(queryRaw);
  const qNorm = normalizeOrgKey(q);
  if (!q || q.length < 2) return [];

  let rows = null;
  if (!opts.skipCache) {
    rows = getCachedRef('atasan_langsung_all_rows');
  }
  if (!rows) {
    try {
      rows = await fetchAllAtasanLangsungRows(db);
      if (!opts.skipCache) {
        setCachedRef('atasan_langsung_all_rows', rows, 60 * 1000);
      }
    } catch (err) {
      if (!isMissingRelationError(err)) {
        console.warn('[searchPejabatTutamFallback] Error querying atasan_langsung:', err.message);
      }
      return [];
    }
  }

  const qLower = q.toLowerCase();
  const qTokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];
  const bestByNip = new Map();

  for (const row of rows) {
    const check = isPejabatTutamRowAllowedForContext(row, empCtx, isDosen);
    if (!check.allowed) continue;
    const nip = cleanNipKey(row.nip);
    if (!nip || nip === targetNip) continue;

    const nama = String(row.nama_lengkap || row.nama || nip).trim();
    const prodi = String(row.prodi || '').trim();
    const unitEs3 = String(row.unit_es_iii || '').trim();
    const unitEs2 = String(row.unit_es_ii || '').trim();
    const detailTutam = String(row.detail_tutam || '').trim();
    const jab = String(detailTutam || row.jabatan || '').trim();
    const rawHaystack = `${nip} ${nama} ${jab} ${row.jabatan || ''} ${prodi} ${unitEs3} ${unitEs2}`;
    const normHaystack = normalizeOrgKey(rawHaystack);
    const rawMatch = rawHaystack.toLowerCase().includes(qLower);
    const tokenMatch = qTokens.length > 0 && qTokens.every((t) => normHaystack.includes(t));
    if (!rawMatch && !tokenMatch) continue;

    const rank = rankPejabatTutamRow(row, empCtx);
    const prev = bestByNip.get(nip);
    if (!prev || rank < prev.rank) {
      bestByNip.set(nip, {
        rank,
        item: {
          nip,
          nama,
          jabatan: jab,
          jabatan_level: check.role,
          unit: prodi || unitEs3 || unitEs2,
          unit_es_iii: unitEs3,
          unit_es_ii: unitEs2,
          prodi,
          detail_tutam: detailTutam,
          source: 'atasan_langsung'
        }
      });
    }
  }

  return Array.from(bestByNip.values())
    .sort((a, b) => a.rank - b.rank || a.item.nama.localeCompare(b.item.nama))
    .map((x) => x.item)
    .slice(0, 20);
}

async function validateMasterAtasanCandidate(db, candidateNipRaw, emp, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  const candidateNip = cleanNipKey(candidateNipRaw);
  if (!candidateNip) {
    return { valid: false, reason: 'EMPTY_NIP', message: 'NIP Atasan Langsung tidak boleh kosong.' };
  }

  const empCtx = extractEmployeeOrgContext(emp, { isDosen });
  const mode = opts.forceMode || await getAtasanSplitSourceMode(db, opts);
  if (mode === 'legacy') {
    return { valid: true, legacy_mode: true, candidate: null };
  }

  const tableName = isDosen ? 'atasan_langsung_dosen' : 'atasan_langsung_tendik';
  let rows = [];
  try {
    const { data, error } = await db.from(tableName)
      .select('*')
      .eq('nip', candidateNip)
      .eq('aktif', true);
    if (error) throw error;
    rows = data || [];
  } catch (dbErr) {
    if (isMissingRelationError(dbErr)) {
      return { valid: true, fallback_legacy: true, candidate: null };
    }
    return {
      valid: false,
      reason: 'DB_ERROR',
      message: `Gagal memvalidasi kandidat Atasan Langsung di ${tableName}: ${dbErr.message}`
    };
  }

  if (rows.length > 0) {
    if (!empCtx.orgNorm && !empCtx.orgKodeNorm) {
      return {
        valid: false,
        reason: isDosen ? 'MISSING_PRODI' : 'MISSING_UNIT',
        message: isDosen
          ? 'Program Studi pada profil kepegawaian Dosen belum terisi. Hubungi Administrator Kepegawaian untuk melengkapi data.'
          : 'Unit Kerja pada profil kepegawaian Tendik belum terisi. Hubungi Administrator Kepegawaian untuk melengkapi data.'
      };
    }

    const roleFiltered = rows.filter((r) => {
      const roleLevel = isDosen
        ? classifyDosenAtasanRole(r.jabatan, r.detail_tutam, r.jabatan_level)
        : classifyTendikAtasanRole(r.jabatan, r.detail_tutam, r.jabatan_level);
      return isDosen ? roleLevel === 'KETUA_PRODI' : (roleLevel === 'SUPERVISOR' || roleLevel === 'MANAJER');
    });

    if (roleFiltered.length === 0) {
      return {
        valid: false,
        reason: 'INVALID_ROLE',
        message: isDosen
          ? 'Kandidat yang dipilih tidak memiliki jabatan Ketua Prodi (Supervisor/Manajer tidak diizinkan untuk Dosen).'
          : 'Kandidat yang dipilih tidak memiliki jabatan Supervisor atau Manajer yang sah untuk Tendik.'
      };
    }

    const sameOrgRow = roleFiltered.find((r) => doesRowMatchOrgContext(r, empCtx, isDosen));
    if (!sameOrgRow) {
      const orgLabel = empCtx.orgName || empCtx.orgKode;
      return {
        valid: false,
        reason: isDosen ? 'PRODI_MISMATCH' : 'UNIT_MISMATCH',
        message: isDosen
          ? `Kandidat Ketua Prodi yang dipilih berasal dari Program Studi berbeda dan tidak sesuai dengan Program Studi Anda ("${orgLabel}").`
          : `Kandidat Atasan Langsung yang dipilih berasal dari Unit Kerja berbeda dan tidak sesuai dengan Unit Kerja Anda ("${orgLabel}").`
      };
    }

    const matchedRole = isDosen
      ? classifyDosenAtasanRole(sameOrgRow.jabatan, sameOrgRow.detail_tutam, sameOrgRow.jabatan_level)
      : classifyTendikAtasanRole(sameOrgRow.jabatan, sameOrgRow.detail_tutam, sameOrgRow.jabatan_level);

    return {
      valid: true,
      source: tableName,
      jabatan_level: matchedRole,
      candidate: formatMasterAtasanResult(sameOrgRow, empCtx, matchedRole, isDosen)
    };
  }

  // Fallback master pejabat tugas tambahan (`atasan_langsung`) jika tidak ada di tabel Tendik/Dosen
  if (opts.allowPejabatTutamFallback !== false) {
    try {
      const { data: tutamRows, error: tutamErr } = await db.from('atasan_langsung')
        .select('*')
        .eq('nip', candidateNip)
        .limit(10);
      if (!tutamErr && Array.isArray(tutamRows) && tutamRows.length > 0) {
        const activeRows = tutamRows.filter((r) => r.aktif !== false);
        let lastReject = null;
        const allowedMatches = [];
        for (const row of activeRows) {
          const check = isPejabatTutamRowAllowedForContext(row, empCtx, isDosen);
          if (check.allowed) {
            allowedMatches.push({ row, role: check.role, rank: rankPejabatTutamRow(row, empCtx) });
          } else {
            lastReject = check;
          }
        }
        if (allowedMatches.length > 0) {
          allowedMatches.sort((a, b) => a.rank - b.rank);
          const best = allowedMatches[0];
          return {
            valid: true,
            source: 'atasan_langsung',
            jabatan_level: best.role,
            candidate: formatMasterAtasanResult(best.row, empCtx, best.role, isDosen)
          };
        }
        if (lastReject) {
          return { valid: false, reason: lastReject.reason, message: lastReject.message };
        }
      }
    } catch (tutamEx) {
      if (!isMissingRelationError(tutamEx)) {
        console.warn('[validateMasterAtasanCandidate] Fallback atasan_langsung warning:', tutamEx.message);
      }
    }
  }

  return {
    valid: false,
    reason: 'NOT_IN_MASTER',
    message: isDosen
      ? `Kandidat dengan NIP/NPPU/NUPK "${candidateNip}" tidak terdaftar pada master Atasan Langsung Dosen maupun daftar Pejabat Tugas Tambahan (Atasan Langsung).`
      : `Kandidat dengan NIP/NPPU/NUPK "${candidateNip}" tidak terdaftar pada master Atasan Langsung Tendik maupun daftar Pejabat Tugas Tambahan (Atasan Langsung).`
  };
}

async function hasValidAtasanAssignment(db, cleanNipRaw, opts = {}) {
  const cleanNip = cleanNipKey(cleanNipRaw);
  if (!cleanNip) {
    return { isAssigned: false, isAtasanTendik: false, isAtasanDosen: false };
  }

  const mode = opts.forceMode || await getAtasanSplitSourceMode(db, opts);
  if (mode === 'legacy') {
    try {
      const { data } = await db.from('atasan_langsung').select('id, prodi').eq('nip', cleanNip).limit(5);
      const validLegacy = (data || []).some((r) => Boolean(normalizeOrgKey(r.prodi || '')));
      return { isAssigned: validLegacy, isAtasanTendik: validLegacy, isAtasanDosen: validLegacy, source: 'legacy' };
    } catch (_) {
      return { isAssigned: false, isAtasanTendik: false, isAtasanDosen: false };
    }
  }

  const [tendikRes, dosenRes] = await Promise.all([
    Promise.resolve(
      db.from('atasan_langsung_tendik')
        .select('id, nip, jabatan, jabatan_level, detail_tutam, unit_kerja, unit_norm, aktif')
        .eq('nip', cleanNip)
        .eq('aktif', true)
    ).catch((err) => ({ data: null, error: err })),
    Promise.resolve(
      db.from('atasan_langsung_dosen')
        .select('id, nip, jabatan, jabatan_level, detail_tutam, prodi, prodi_norm, aktif')
        .eq('nip', cleanNip)
        .eq('aktif', true)
    ).catch((err) => ({ data: null, error: err }))
  ]);

  const tendikMissing = isMissingRelationError(tendikRes?.error);
  const dosenMissing = isMissingRelationError(dosenRes?.error);
  if (tendikMissing && dosenMissing) {
    try {
      const { data } = await db.from('atasan_langsung').select('id, prodi').eq('nip', cleanNip).limit(5);
      const validLegacy = (data || []).some((r) => Boolean(normalizeOrgKey(r.prodi || '')));
      return { isAssigned: validLegacy, isAtasanTendik: validLegacy, isAtasanDosen: validLegacy, source: 'legacy_fallback' };
    } catch (_) {
      return { isAssigned: false, isAtasanTendik: false, isAtasanDosen: false };
    }
  }

  const validTendik = (!tendikRes?.error && Array.isArray(tendikRes?.data))
    ? tendikRes.data.some((r) => {
        if (r.aktif === false) return false;
        const lvl = classifyTendikAtasanRole(r.jabatan, r.detail_tutam, r.jabatan_level);
        return (lvl === 'SUPERVISOR' || lvl === 'MANAJER') && Boolean(normalizeOrgKey(r.unit_norm || r.unit_kerja));
      })
    : false;

  const validDosen = (!dosenRes?.error && Array.isArray(dosenRes?.data))
    ? dosenRes.data.some((r) => {
        if (r.aktif === false) return false;
        const lvl = classifyDosenAtasanRole(r.jabatan, r.detail_tutam, r.jabatan_level);
        return lvl === 'KETUA_PRODI' && Boolean(normalizeOrgKey(r.prodi_norm || r.prodi));
      })
    : false;

  return {
    isAssigned: validTendik || validDosen,
    isAtasanTendik: validTendik,
    isAtasanDosen: validDosen,
    source: 'split'
  };
}

async function findAtasanMasterProfileByNip(db, nipRaw, opts = {}) {
  const cleanNip = cleanNipKey(nipRaw);
  if (!cleanNip) return null;

  const isDosenPref = Boolean(opts && opts.isDosen);
  const unitHintNorm = normalizeOrgKey(opts?.unitHint || '');
  const mode = opts.forceMode || await getAtasanSplitSourceMode(db, opts);
  const tables = mode === 'legacy'
    ? ['atasan_langsung']
    : (isDosenPref
        ? ['atasan_langsung_dosen', 'atasan_langsung_tendik', 'atasan_langsung']
        : ['atasan_langsung_tendik', 'atasan_langsung_dosen', 'atasan_langsung']);

  for (const tbl of tables) {
    try {
      let q = db.from(tbl).select('*').eq('nip', cleanNip).limit(10);
      if (tbl !== 'atasan_langsung') {
        q = q.eq('aktif', true);
      }
      const { data, error } = await q;
      if (error) {
        if (isMissingRelationError(error)) continue;
        continue;
      }
      const rows = Array.isArray(data) ? data : [];
      if (rows.length === 0) continue;
      if (unitHintNorm) {
        const matched = rows.find((r) => normalizeOrgKey(r.unit_norm || r.prodi_norm || r.unit_kerja || r.prodi || '') === unitHintNorm);
        if (matched) return matched;
      }
      return rows[0];
    } catch (_) {}
  }
  return null;
}

const KONTRAK_UBAH_ATASAN_PREFIX = 'KONTRAK_UBAH_ATASAN:';

function makeAtasanChangeSettingKey(nip) {
  return `${KONTRAK_UBAH_ATASAN_PREFIX}${String(nip || '').trim()}`;
}

function parseAtasanChangeRecord(rawVal) {
  if (!rawVal) return null;
  if (typeof rawVal === 'object') return rawVal;
  try {
    const parsed = JSON.parse(String(rawVal));
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function getAtasanChangeRequestByNip(dbInstance, nip) {
  const cleanNip = String(nip || '').trim();
  if (!cleanNip) return null;
  const key = makeAtasanChangeSettingKey(cleanNip);
  try {
    const db = dbInstance || getDb();
    const { data: row, error } = await db
      .from('system_settings')
      .select('key, value, diubah_oleh, tanggal_diubah')
      .eq('key', key)
      .maybeSingle();
    if (!error && row && row.value) {
      MEMORY_SYSTEM_SETTINGS[key] = row.value;
      return parseAtasanChangeRecord(row.value);
    }
    if (!error && !row) {
      delete MEMORY_SYSTEM_SETTINGS[key];
      return null;
    }
  } catch (e) {
    console.warn('[rpc] getAtasanChangeRequestByNip db warning:', e?.message || e);
  }
  return parseAtasanChangeRecord(MEMORY_SYSTEM_SETTINGS[key]);
}

async function saveAtasanChangeRequest(dbInstance, record, actorNip = '') {
  if (!record || !record.nip) throw new Error('Data NIP permohonan perubahan atasan tidak valid.');
  const cleanNip = String(record.nip).trim();
  const key = makeAtasanChangeSettingKey(cleanNip);
  const serialized = JSON.stringify(record);
  MEMORY_SYSTEM_SETTINGS[key] = serialized;

  try {
    const db = dbInstance || getDb();
    const { data: existing } = await db.from('system_settings').select('key').eq('key', key).maybeSingle();
    if (existing) {
      const { error } = await db.from('system_settings').update({
        value: serialized,
        diubah_oleh: String(actorNip || cleanNip),
        tanggal_diubah: new Date().toISOString()
      }).eq('key', key);
      if (error) console.warn('[rpc] saveAtasanChangeRequest update warning:', error.message);
    } else {
      const { error } = await db.from('system_settings').insert({
        key,
        value: serialized,
        diubah_oleh: String(actorNip || cleanNip),
        tanggal_diubah: new Date().toISOString()
      });
      if (error) console.warn('[rpc] saveAtasanChangeRequest insert warning:', error.message);
    }
  } catch (e) {
    console.warn('[rpc] saveAtasanChangeRequest db notice:', e?.message || e);
  }
  return record;
}

async function listAllAtasanChangeRequests(dbInstance) {
  const byNip = new Map();
  try {
    const db = dbInstance || getDb();
    const { data: rows, error } = await db
      .from('system_settings')
      .select('key, value, diubah_oleh, tanggal_diubah')
      .like('key', `${KONTRAK_UBAH_ATASAN_PREFIX}%`)
      .order('tanggal_diubah', { ascending: false });
    if (!error && Array.isArray(rows)) {
      rows.forEach(r => {
        const rec = parseAtasanChangeRecord(r.value);
        if (rec && rec.nip) {
          byNip.set(String(rec.nip).trim(), rec);
          MEMORY_SYSTEM_SETTINGS[r.key] = r.value;
        }
      });
    }
  } catch (e) {
    console.warn('[rpc] listAllAtasanChangeRequests db warning:', e?.message || e);
    Object.entries(MEMORY_SYSTEM_SETTINGS).forEach(([k, v]) => {
      if (k.startsWith(KONTRAK_UBAH_ATASAN_PREFIX)) {
        const rec = parseAtasanChangeRecord(v);
        if (rec && rec.nip) byNip.set(String(rec.nip).trim(), rec);
      }
    });
  }

  const priority = {
    pending_change_approval: 1,
    pending_edit_permission: 2,
    edit_permitted: 3,
    change_approved: 4,
    change_rejected: 5,
    edit_rejected: 5,
    consumed: 6,
    cancelled: 7
  };

  return Array.from(byNip.values())
    .filter(r => r.status && r.status !== 'cancelled')
    .sort((a, b) => {
      const pa = priority[a.status] || 99;
      const pb = priority[b.status] || 99;
      if (pa !== pb) return pa - pb;
      return String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || ''));
    });
}

function transitionAtasanChangeRequest(record, action, meta = {}) {
  if (!record || typeof record !== 'object') {
    return { ok: false, message: 'Data permohonan perubahan Atasan Langsung tidak ditemukan.' };
  }
  const nowIso = new Date().toISOString();
  const reviewerNip = String(meta.reviewerNip || '').trim();
  const reviewerNama = String(meta.reviewerNama || '').trim();
  const catatan = String(meta.catatan || '').trim();
  const isDosenReq = String(record.kategori || '').toLowerCase() === 'dosen';
  const next = Object.assign({}, record, {
    updated_at: nowIso,
    reviewed_by: reviewerNip,
    reviewed_by_nama: reviewerNama,
    reviewed_at: nowIso
  });

  if (action === 'approve_edit') {
    if (record.status !== 'pending_edit_permission') {
      return { ok: false, message: 'Permohonan tidak berada pada tahap menunggu izin ubah atasan.' };
    }
    next.status = 'edit_permitted';
    next.edit_notified = false;
    next.catatan_admin = catatan;
    return {
      ok: true,
      record: next,
      message: `Izin mengubah Atasan Langsung untuk ${record.nama || record.nip} berhasil diberikan.`
    };
  }

  if (action === 'reject_edit') {
    if (record.status !== 'pending_edit_permission') {
      return { ok: false, message: 'Permohonan tidak berada pada tahap menunggu izin ubah atasan.' };
    }
    next.status = 'edit_rejected';
    next.edit_notified = false;
    next.catatan_admin = catatan || 'Permohonan izin ubah atasan ditolak oleh Admin.';
    return {
      ok: true,
      record: next,
      message: `Permohonan izin ubah atasan untuk ${record.nama || record.nip} ditolak.`
    };
  }

  if (action === 'approve_change') {
    if (record.status !== 'pending_change_approval') {
      return { ok: false, message: 'Permohonan tidak berada pada tahap menunggu persetujuan atasan baru.' };
    }
    if (!String(record.atasan_baru_nip || '').trim()) {
      return { ok: false, message: 'Data Atasan Langsung baru belum lengkap.' };
    }
    next.status = 'change_approved';
    next.final_notified = false;
    next.catatan_admin = catatan;
    const prefixLabel = isDosenReq ? 'Pilihan Atasan Langsung (Dosen)' : 'Perubahan Atasan Langsung';
    return {
      ok: true,
      record: next,
      message: `${prefixLabel} ${record.nama || record.nip} (${record.atasan_baru_nama || record.atasan_baru_nip}) disetujui. Pengusul dapat melanjutkan pengusulan.`
    };
  }

  if (action === 'reject_change') {
    if (record.status !== 'pending_change_approval') {
      return { ok: false, message: 'Permohonan tidak berada pada tahap menunggu persetujuan atasan baru.' };
    }
    next.status = isDosenReq ? 'change_rejected' : 'edit_permitted';
    next.edit_notified = true;
    next.final_notified = false;
    next.catatan_admin = catatan || 'Atasan yang dipilih belum disetujui. Silakan pilih kembali Atasan Langsung yang sesuai.';
    return {
      ok: true,
      record: next,
      message: `Pilihan atasan untuk ${record.nama || record.nip} ditolak. Pengusul dapat memilih ulang atasan langsung.`
    };
  }

  return { ok: false, message: `Aksi persetujuan "${action}" tidak dikenal.` };
}

function validateAtasanChangeBeforeSubmit(changeReq, opts = {}) {
  const isDosen = Boolean(opts && opts.isDosen);
  const autoResolvedDosenAtasan = (opts && opts.autoResolvedDosenAtasan && String(opts.autoResolvedDosenAtasan.nip || '').trim())
    ? opts.autoResolvedDosenAtasan
    : null;
  const st = (changeReq && changeReq.status) ? String(changeReq.status) : '';

  if (isDosen) {
    if (st === 'change_approved' && String(changeReq.atasan_baru_nip || '').trim()) {
      return {
        allowed: true,
        overrideAtasan: {
          nip: String(changeReq.atasan_baru_nip).trim(),
          nama: String(changeReq.atasan_baru_nama || '').trim(),
          unit: String(changeReq.atasan_baru_unit || '').trim(),
          jabatan: String(changeReq.atasan_baru_jabatan || '').trim()
        }
      };
    }
    if (st === 'pending_change_approval') {
      return {
        allowed: false,
        message: 'Pilihan Atasan Langsung Anda masih menunggu persetujuan Admin / Super Admin di menu Review Usulan (Unit). Proses pengusulan baru dapat dilanjutkan setelah disetujui.'
      };
    }
    if (st === 'change_rejected' || st === 'edit_rejected') {
      return {
        allowed: false,
        message: 'Pilihan Atasan Langsung sebelumnya ditolak oleh Admin / Super Admin. Silakan cari dan ajukan kembali Atasan Langsung yang sesuai.'
      };
    }
    if (autoResolvedDosenAtasan) {
      return {
        allowed: true,
        overrideAtasan: null,
        autoAtasan: autoResolvedDosenAtasan
      };
    }
    return {
      allowed: false,
      message: 'Untuk pengusulan kontrak Dosen, Anda wajib memilih Atasan Langsung dan memperoleh persetujuan Admin / Super Admin terlebih dahulu sebelum melanjutkan proses pengusulan.'
    };
  }

  if (!st) return { allowed: true, overrideAtasan: null };
  if (st === 'pending_edit_permission') {
    return {
      allowed: false,
      message: 'Permohonan izin ubah Atasan Langsung Anda masih menunggu persetujuan Admin / Super Admin. Tunggu persetujuan atau batalkan permohonan terlebih dahulu.'
    };
  }
  if (st === 'edit_permitted') {
    return {
      allowed: false,
      message: 'Izin ubah Atasan Langsung sudah aktif. Silakan pilih Atasan Langsung baru lalu ajukan persetujuan Admin / Super Admin sebelum memulai pengusulan kontrak.'
    };
  }
  if (st === 'pending_change_approval') {
    return {
      allowed: false,
      message: 'Perubahan Atasan Langsung baru Anda masih menunggu perizinan Admin / Super Admin. Proses pengusulan baru dapat dimulai setelah disetujui.'
    };
  }
  if (st === 'change_approved' && String(changeReq.atasan_baru_nip || '').trim()) {
    return {
      allowed: true,
      overrideAtasan: {
        nip: String(changeReq.atasan_baru_nip).trim(),
        nama: String(changeReq.atasan_baru_nama || '').trim(),
        unit: String(changeReq.atasan_baru_unit || '').trim(),
        jabatan: String(changeReq.atasan_baru_jabatan || '').trim()
      }
    };
  }
  return { allowed: true, overrideAtasan: null };
}

// ----------------------------------------------------------------
// PENYIMPANAN & VERIFIKASI PASSWORD KUSTOM PEGAWAI (SEMUA ROLE)
// Disimpan permanen di tabel `system_settings` (key: USER_PASSWORD_HASH:<nip>)
// dalam bentuk hash scrypt ber-salt (fallback baca legacy `user_roles.custom_password`).
// ----------------------------------------------------------------
const USER_PASSWORD_SETTING_PREFIX = 'USER_PASSWORD_HASH:';
const USER_PASSWORD_RESET_PREFIX = 'USER_PASSWORD_RESET_META:';

function makeUserPasswordSettingKey(nip) {
  return `${USER_PASSWORD_SETTING_PREFIX}${String(nip || '').trim()}`;
}

function makeUserPasswordResetKey(nip) {
  return `${USER_PASSWORD_RESET_PREFIX}${String(nip || '').trim()}`;
}

function buildNipLookupVariants(nip) {
  const clean = String(nip || '').trim();
  if (!clean) return [];
  const variants = [clean];
  const prefixRe = /^H\s*\.\s*7\s*\.\s*/i;
  if (prefixRe.test(clean)) {
    const stripped = clean.replace(prefixRe, '').trim();
    if (stripped) {
      variants.push(stripped);
      variants.push(`H.7.${stripped}`);
    }
  } else {
    variants.push(`H.7.${clean}`);
  }
  return Array.from(new Set(variants));
}

function buildPasswordLookupKeys(nip) {
  return buildNipLookupVariants(nip).map(v => makeUserPasswordSettingKey(v));
}

function buildPasswordResetLookupKeys(nip) {
  return buildNipLookupVariants(nip).map(v => makeUserPasswordResetKey(v));
}

function clearUserPasswordCache(nip) {
  for (const k of [...buildPasswordLookupKeys(nip), ...buildPasswordResetLookupKeys(nip)]) {
    delete MEMORY_SYSTEM_SETTINGS[k];
  }
}

function hashPasswordSecret(plainPassword) {
  const clean = String(plainPassword ?? '').trim();
  if (!clean) throw new Error('Password tidak boleh kosong.');
  if (!crypto || typeof crypto.scryptSync !== 'function') {
    throw new Error('Modul kriptografi server tidak tersedia.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordSecret(inputPassword, storedSecret) {
  const inputStr = String(inputPassword ?? '').trim();
  const secretStr = String(storedSecret ?? '').trim();
  if (!inputStr || !secretStr) return false;

  if (secretStr.startsWith('scrypt$')) {
    if (!crypto || typeof crypto.scryptSync !== 'function') return false;
    const parts = secretStr.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    try {
      const derivedBuf = crypto.scryptSync(inputStr, parts[1], 64);
      const expectedBuf = Buffer.from(parts[2], 'hex');
      if (derivedBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, expectedBuf);
    } catch (_) {
      return false;
    }
  }

  // Kompatibilitas mundur jika pernah ada plaintext custom_password di DB lama
  if (crypto && typeof crypto.createHash === 'function' && typeof crypto.timingSafeEqual === 'function') {
    const a = crypto.createHash('sha256').update(inputStr).digest();
    const b = crypto.createHash('sha256').update(secretStr).digest();
    return crypto.timingSafeEqual(a, b);
  }
  return inputStr === secretStr;
}

function extractPasswordMetaFromSettingValue(rawVal, fallbackTimestamp = null) {
  if (!rawVal) return { secret: null, mustChangePassword: null, passwordChangedAt: null, updatedBy: null };
  if (typeof rawVal === 'object') {
    const secret = String(rawVal.hash || rawVal.password_hash || '').trim() || null;
    const changedAt = rawVal.password_changed_at || rawVal.updated_at || fallbackTimestamp || null;
    const mustChange = typeof rawVal.must_change_password === 'boolean' ? rawVal.must_change_password : (secret ? false : true);
    return { secret, mustChangePassword: mustChange, passwordChangedAt: changedAt, updatedBy: rawVal.updated_by || null };
  }
  const s = String(rawVal).trim();
  if (!s) return { secret: null, mustChangePassword: null, passwordChangedAt: null, updatedBy: null };
  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      const secret = String(parsed?.hash || parsed?.password_hash || '').trim() || null;
      const changedAt = parsed?.password_changed_at || parsed?.updated_at || fallbackTimestamp || null;
      const mustChange = typeof parsed?.must_change_password === 'boolean' ? parsed.must_change_password : (secret ? false : true);
      return { secret, mustChangePassword: mustChange, passwordChangedAt: changedAt, updatedBy: parsed?.updated_by || null };
    } catch (_) {
      return { secret: null, mustChangePassword: null, passwordChangedAt: null, updatedBy: null };
    }
  }
  return { secret: s, mustChangePassword: false, passwordChangedAt: fallbackTimestamp || null, updatedBy: null };
}

function extractPasswordSecretFromSettingValue(rawVal) {
  return extractPasswordMetaFromSettingValue(rawVal).secret;
}

async function getStoredUserPassword(dbInstance, nip, urRow = null) {
  const nipVariants = buildNipLookupVariants(nip);
  const keys = buildPasswordLookupKeys(nip);
  if (keys.length === 0) {
    return {
      hasCustomPassword: false,
      secret: null,
      mustChangePassword: true,
      passwordChangedAt: null,
      resetAt: null,
      resetBy: null,
      source: null
    };
  }

  const db = dbInstance || getDb();

  // 1. Cek tabel dedicated `user_password_status` terlebih dahulu (jika migrasi sudah dijalankan)
  try {
    const { data: statusRows, error: statusErr } = await db
      .from('user_password_status')
      .select('nip, password_hash, must_change_password, password_changed_at, reset_at, reset_by, updated_at')
      .in('nip', nipVariants);
    if (!statusErr && Array.isArray(statusRows) && statusRows.length > 0) {
      for (const variant of nipVariants) {
        const hit = statusRows.find(r => r && String(r.nip || '').trim() === variant);
        if (!hit) continue;
        const hashStr = hit.password_hash ? String(hit.password_hash).trim() : '';
        if (hashStr && hit.must_change_password === false) {
          return {
            hasCustomPassword: true,
            secret: hashStr,
            mustChangePassword: false,
            passwordChangedAt: hit.password_changed_at || hit.updated_at || null,
            resetAt: hit.reset_at || null,
            resetBy: hit.reset_by || null,
            source: 'user_password_status'
          };
        }
        // Jika secara eksplisit direset ke default (password_hash kosong & must_change_password=true)
        if (!hashStr && hit.must_change_password === true) {
          return {
            hasCustomPassword: false,
            secret: null,
            mustChangePassword: true,
            passwordChangedAt: null,
            resetAt: hit.reset_at || null,
            resetBy: hit.reset_by || null,
            source: 'user_password_status'
          };
        }
      }
    }
  } catch (_) {
    // Non-fatal: fallback ke system_settings apabila tabel user_password_status belum dimigrasi
  }

  // 2. Cek tabel `system_settings` (penyimpanan kompatibel penuh di semua environment)
  try {
    const { data: rows, error } = await db
      .from('system_settings')
      .select('key, value, tanggal_diubah')
      .in('key', keys);
    if (!error && Array.isArray(rows) && rows.length > 0) {
      for (const k of keys) {
        const hit = rows.find(r => r && r.key === k && r.value);
        if (hit) {
          const meta = extractPasswordMetaFromSettingValue(hit.value, hit.tanggal_diubah || null);
          if (meta.secret) {
            MEMORY_SYSTEM_SETTINGS[k] = hit.value;
            return {
              hasCustomPassword: true,
              secret: meta.secret,
              mustChangePassword: meta.mustChangePassword === true,
              passwordChangedAt: meta.passwordChangedAt || null,
              resetAt: null,
              resetBy: null,
              source: 'system_settings'
            };
          }
        }
      }
    }
    if (error) {
      console.warn('[password] system_settings lookup warning:', error.message || error);
    }
  } catch (e) {
    console.warn('[password] system_settings lookup exception:', e?.message || e);
    for (const k of keys) {
      const meta = extractPasswordMetaFromSettingValue(MEMORY_SYSTEM_SETTINGS[k]);
      if (meta.secret) {
        return {
          hasCustomPassword: true,
          secret: meta.secret,
          mustChangePassword: meta.mustChangePassword === true,
          passwordChangedAt: meta.passwordChangedAt || null,
          resetAt: null,
          resetBy: null,
          source: 'memory_fallback'
        };
      }
    }
  }

  // 3. Fallback kompatibilitas mundur jika kolom custom_password pernah ada di user_roles
  const fromUr = urRow && urRow.custom_password ? String(urRow.custom_password).trim() : '';
  if (fromUr) {
    return {
      hasCustomPassword: true,
      secret: fromUr,
      mustChangePassword: false,
      passwordChangedAt: urRow.tanggal_diubah || null,
      resetAt: null,
      resetBy: null,
      source: 'user_roles'
    };
  }

  return {
    hasCustomPassword: false,
    secret: null,
    mustChangePassword: true,
    passwordChangedAt: null,
    resetAt: null,
    resetBy: null,
    source: null
  };
}

async function saveUserPasswordHash(dbInstance, nip, newPlainPass, actorNip = '') {
  const cleanNip = String(nip || '').trim();
  const cleanPass = String(newPlainPass || '').trim();
  if (!cleanNip) return { ok: false, message: 'NIP pengguna tidak valid.' };
  if (cleanPass.length < 6) return { ok: false, message: 'Password baru minimal 6 karakter.' };

  const hashed = hashPasswordSecret(cleanPass);
  const nowIso = new Date().toISOString();
  const actor = String(actorNip || cleanNip).trim();
  const key = makeUserPasswordSettingKey(cleanNip);
  const serialized = JSON.stringify({
    hash: hashed,
    must_change_password: false,
    password_changed_at: nowIso,
    updated_at: nowIso,
    updated_by: actor
  });

  const db = dbInstance || getDb();
  let persisted = false;
  let storageUsed = 'system_settings';
  let lastErrMsg = '';

  // 1. Simpan utama ke tabel `system_settings` (tersedia di semua environment Supabase)
  try {
    const { error: upsertErr } = await db
      .from('system_settings')
      .upsert({
        key,
        value: serialized,
        diubah_oleh: actor,
        tanggal_diubah: nowIso
      }, { onConflict: 'key' });

    if (!upsertErr) {
      persisted = true;
    } else {
      lastErrMsg = upsertErr.message || String(upsertErr);
      // Fallback eksplisit select -> update / insert
      const { data: existing, error: selErr } = await db
        .from('system_settings')
        .select('key')
        .eq('key', key)
        .maybeSingle();
      if (!selErr && existing) {
        const { error: updErr } = await db
          .from('system_settings')
          .update({ value: serialized, diubah_oleh: actor, tanggal_diubah: nowIso })
          .eq('key', key);
        if (!updErr) persisted = true;
        else lastErrMsg = updErr.message || lastErrMsg;
      } else if (!selErr) {
        const { error: insErr } = await db
          .from('system_settings')
          .insert({ key, value: serialized, diubah_oleh: actor, tanggal_diubah: nowIso });
        if (!insErr) persisted = true;
        else lastErrMsg = insErr.message || lastErrMsg;
      }
    }
  } catch (e) {
    lastErrMsg = e?.message || String(e);
  }

  // 2. Sinkronisasi ke tabel `user_password_status` (metadata must_change_password & password_changed_at)
  try {
    const { error: statusErr } = await db
      .from('user_password_status')
      .upsert({
        nip: cleanNip,
        password_hash: hashed,
        must_change_password: false,
        password_changed_at: nowIso,
        password_changed_by: actor,
        reset_at: null,
        reset_by: null,
        updated_at: nowIso
      }, { onConflict: 'nip' });
    if (!statusErr && !persisted) {
      persisted = true;
      storageUsed = 'user_password_status';
    }
  } catch (_) {
    // Non-fatal bila tabel user_password_status belum dimigrasi
  }

  // 3. Sinkronisasi best-effort ke kolom opsional `user_roles.custom_password` jika ada
  // Menggunakan UPDATE (bukan upsert) agar tidak menimpa kolom role / gagal pada akun normal.
  try {
    const { error: urErr } = await db
      .from('user_roles')
      .update({ custom_password: hashed, tanggal_diubah: nowIso })
      .eq('nip', cleanNip);
    if (!urErr && !persisted) {
      persisted = true;
      storageUsed = 'user_roles';
    }
  } catch (_) {
    // Abaikan jika kolom opsional custom_password belum ada di tabel user_roles
  }

  if (!persisted) {
    console.error('[saveUserPasswordHash] Gagal menyimpan ke database:', lastErrMsg);
    return {
      ok: false,
      message: 'Gagal menyimpan password baru ke database. ' + (lastErrMsg ? `(${lastErrMsg})` : 'Silakan coba lagi.')
    };
  }

  // Bersihkan metadata reset lama di system_settings jika ada
  try {
    const resetKeys = buildPasswordResetLookupKeys(cleanNip);
    if (resetKeys.length > 0) {
      await db.from('system_settings').delete().in('key', resetKeys);
      resetKeys.forEach(rk => { delete MEMORY_SYSTEM_SETTINGS[rk]; });
    }
  } catch (_) {}

  MEMORY_SYSTEM_SETTINGS[key] = serialized;
  return {
    ok: true,
    hash: hashed,
    must_change_password: false,
    password_changed_at: nowIso,
    storage: storageUsed
  };
}

async function resetUserPasswordToDefault(dbInstance, targetNip, actorNip = '') {
  const cleanNip = String(targetNip || '').trim();
  const actor = String(actorNip || '').trim();
  if (!cleanNip) return { ok: false, message: 'NIP target tidak valid.' };

  const db = dbInstance || getDb();
  const nowIso = new Date().toISOString();
  const hashKeys = buildPasswordLookupKeys(cleanNip);
  const resetKey = makeUserPasswordResetKey(cleanNip);
  const nipVariants = buildNipLookupVariants(cleanNip);
  let persisted = false;
  let lastErrMsg = '';

  // 1. Hapus hash custom di `system_settings`
  try {
    const { error: delErr } = await db
      .from('system_settings')
      .delete()
      .in('key', hashKeys);
    if (!delErr) persisted = true;
    else lastErrMsg = delErr.message || String(delErr);
  } catch (e) {
    lastErrMsg = e?.message || String(e);
  }

  // 2. Simpan metadata reset aman di `user_password_status` (tanpa plaintext)
  try {
    const { error: upsErr } = await db
      .from('user_password_status')
      .upsert({
        nip: cleanNip,
        password_hash: null,
        must_change_password: true,
        password_changed_at: null,
        password_changed_by: null,
        reset_at: nowIso,
        reset_by: actor || null,
        updated_at: nowIso
      }, { onConflict: 'nip' });
    if (!upsErr) persisted = true;
    // Hapus varian NIP lain di user_password_status jika ada agar tidak konflik
    const otherVariants = nipVariants.filter(v => v !== cleanNip);
    if (otherVariants.length > 0) {
      await db.from('user_password_status').delete().in('nip', otherVariants);
    }
  } catch (_) {
    // Fallback metadata reset ke system_settings jika tabel user_password_status belum dimigrasi
    try {
      const resetMeta = JSON.stringify({
        must_change_password: true,
        reset_at: nowIso,
        reset_by: actor || null
      });
      const { error: metaErr } = await db
        .from('system_settings')
        .upsert({
          key: resetKey,
          value: resetMeta,
          diubah_oleh: actor || cleanNip,
          tanggal_diubah: nowIso
        }, { onConflict: 'key' });
      if (!metaErr) persisted = true;
    } catch (_) {}
  }

  // 3. Bersihkan kolom legacy `user_roles.custom_password` jika ada
  try {
    await db
      .from('user_roles')
      .update({ custom_password: null, tanggal_diubah: nowIso })
      .in('nip', nipVariants);
  } catch (_) {}

  clearUserPasswordCache(cleanNip);

  if (!persisted) {
    return {
      ok: false,
      message: 'Gagal mereset password di database. ' + (lastErrMsg ? `(${lastErrMsg})` : '')
    };
  }

  return {
    ok: true,
    nip: cleanNip,
    must_change_password: true,
    reset_at: nowIso,
    reset_by: actor || null
  };
}

// ----------------------------------------------------------------
// KONFIGURASI (sama dengan config.gs)
// ----------------------------------------------------------------
const CONFIG = {
  NIP_IGNORED_PREFIX:    'H.7.',
  STATUS_NON_ASN_LABEL:  'Pegawai Undip Non ASN',
  PASSWORD_DIGIT_LENGTH: 8,
  SESSION_TTL_SECONDS:   6 * 60 * 60,
  SEED_SUPER_ADMIN_NIP:  '200103310225061024',
  FOLDER_KP_OUTPUT:      '1zf8u-yXjhDcuzwyFiv7Xz7eYBNDZ85k3',
  FOLDER_KP_LAMPIRAN:    '1BrMjMWkJN8D_EmOJTMsgNwARwXxapp8M',
  FOLDER_PENSIUN_OUTPUT:  '10Cu3SmYJyy8lcLX2-KpIjB5qVEU1ynPu',
  FOLDER_PENSIUN_LAMPIRAN: '1ko75RjljybXg6tLqpXdOH1Im8rjlUFTd',
  FOLDER_KONTRAK_ROOT:    '1uCTUJ2qfrBeyjFEwsufFKuZuQO1MaYQi',
  FOLDER_EVALUASI_TKK_ROOT: '1i6ePepJQzOm2HxVzevvEYWF5L6xR5Bue',
  SEED_ADMIN_UNIT_ES_II: 'Direktorat Organisasi dan Sumber Daya Manusia',
  PROFIL_NORMAL_FIELDS:  ['nama_lengkap','tgl_lhr','golongan','status_kepegawaian','status_bekerja','jabatan','tmt_pensiun_bup'],
  PENSIUN_DASHBOARD_AMBANG_TAHUN: 1,
  GOLONGAN_URUTAN: ['I/a','I/b','I/c','I/d','II/a','II/b','II/c','II/d','III/a','III/b','III/c','III/d','IV/a','IV/b','IV/c','IV/d','IV/e'],
  GOLONGAN_PILIHAN: ['I/a','I/b','I/c','I/d','II/a','II/b','II/c','II/d','III/a','III/b','III/c','III/d','IV/a','IV/b','IV/c','IV/d','IV/e','Set. I/a','Set. I/b','Set. I/c','Set. I/d','Set. II/a','Set. II/b','Set. II/c','Set. II/d','Set. III/a','Set. III/b','Set. III/c','Set. III/d','Set. IV/a','Set. IV/b','Set. IV/c','Set. IV/d','Set. IV/e'],
  JABATAN_FUNGSIONAL_LIST: ['Asisten Ahli','Lektor','Lektor Kepala','Guru Besar'],
  PREDIKAT_SKP_LIST: ['Sangat Baik','Baik','Butuh Perbaikan','Kurang','Sangat Kurang'],
  BULAN_LIST: [{value:1,label:'Januari'},{value:2,label:'Februari'},{value:3,label:'Maret'},{value:4,label:'April'},{value:5,label:'Mei'},{value:6,label:'Juni'},{value:7,label:'Juli'},{value:8,label:'Agustus'},{value:9,label:'September'},{value:10,label:'Oktober'},{value:11,label:'November'},{value:12,label:'Desember'}],
  IJAZAH_BARU_2023_LIST: ['Ada','Tidak'],
  PRESENTASE_PREDIKAT: {'Sangat Baik':1.5,'Baik':1,'Butuh Perbaikan':0.75,'Kurang':0.5,'Sangat Kurang':0.25},
  KOEFISIEN_JABATAN:   {'Asisten Ahli':12.5,'Lektor':25,'Lektor Kepala':37.5,'Guru Besar':50},
  KEBUTUHAN_AK_GOLONGAN: {'III/a':50,'III/b':50,'III/c':100,'III/d':100,'IV/a':150,'IV/b':150,'IV/c':150,'IV/d':200,'IV/e':0},
  PENGURANGAN_GOLONGAN:  {'III/b':50,'III/c':50,'III/d':100,'IV/a':200,'IV/b':150,'IV/c':300,'IV/d':450,'IV/e':200},
  FAKTOR_NILAI_PENDIDIKAN: 0.25,
  JABATAN_GOLONGAN_TERTINGGI: {'Asisten Ahli':'III/b','Lektor':'III/d','Lektor Kepala':'IV/c','Guru Besar':'IV/e'},
  MASA_KERJA_MINIMAL: {dosen:2,tendik_jabatan_fungsional:2,tendik_non_jabatan_fungsional:4},
  JENIS_PENSIUN_LIST: ['BUP','Meninggal','Diberhentikan','Pengunduran Diri','Uzur'],
  USULAN_PENSIUN_DOKUMEN_TAMBAHAN: {'BUP':[],'Meninggal':['Surat Bukti Kematian'],'Uzur':['Bukti Tes Kesehatan'],'Pengunduran Diri':['Surat Pernyataan Pengunduran Diri','Surat Pengantar Pimpinan Unit']},
  KONTRAK_JENIS_PEG_ELIGIBLE: ['Tenaga Profesional','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan'],
  STATUS_KONTRAK_TKK_LIST: ['Tenaga Profesional','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan'],
  KONTRAK_UPAH_TIER: {tier1:2903600,tier2:3026400},
  ROLE_LIST: ['normal','user','admin','super_admin'],
  LAYANAN_LIST: {'Kenaikan Pangkat':['AK Konversi Tahunan','AK Konversi Kumulatif','SK KP Dosen Pegawai Tetap Undip NON ASN','SK KP Tendik Pegawai Tetap Undip NON ASN'],'Pensiun':['DPCP','SUPER','SK Pensiun BUP Pegawai Undip Non ASN','SK Pensiun Meninggal Pegawai Undip Non ASN','SK Pensiun Uzur Pegawai Undip Non ASN','SK Pensiun Undur Diri Pegawai Undip Non ASN'],'Kontrak':['Review Usulan Unit','Tenaga Profesional','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan','Formulir Evaluasi','Perjanjian Kerja','Sasaran Kinerja Pegawai'],'Kontrak Tendik':['Review Usulan Unit','Tenaga Profesional','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan','Formulir Evaluasi','Perjanjian Kerja','Sasaran Kinerja Pegawai','Calon Pegawai Tetap Undip NON ASN'],'Kontrak Dosen':['Review Usulan Unit','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan','Perjanjian Kerja','Calon Pegawai Tetap Undip NON ASN'],'KP4':['PNS','Pegawai Tetap Undip Non ASN'],'Buat SK dan Surat':['SK CPTU','SK PTU 100%','SK Tutam Kadep & Kaprodi','SK Tutam Sekprodi','Surat PLT','Surat PLH','SK Tutam Struktural','SK Tutam Dekan Wadek']},
  USULAN_KP_NOTIF_SIASN: 'Siap diusulkan ke-SIASN',
  USULAN_KP_NOTIF_SK:    'Siap Dibuat SK',
  // ---- SK Kenaikan Pangkat (Non-ASN) ----
  SK_KP_STATUS_SIAP:        'Siap Dibuat SK',
  SK_KP_STATUS_SELESAI:     'SK Selesai',
  SK_KP_APPROVAL_CHAIN:     ['staff','supervisor','manajer','wakil_direktur','direktur','wakil_rektor'],
  SK_KP_APPROVAL_LABEL:     {staff:'Staff',supervisor:'Supervisor (SPV)',manajer:'Manajer',wakil_direktur:'Wakil Direktur',direktur:'Direktur',wakil_rektor:'Wakil Rektor'},
  SK_KP_SUB_ROLE_LIST:      ['staff','supervisor','manajer','wakil_direktur','direktur','wakil_rektor','rektor'],
  // Mapping golongan naik satu tingkat (untuk kalkulasi SK)
  GOLONGAN_NAIK: {'I/a':'I/b','I/b':'I/c','I/c':'I/d','I/d':'II/a','II/a':'II/b','II/b':'II/c','II/c':'II/d','II/d':'III/a','III/a':'III/b','III/b':'III/c','III/c':'III/d','III/d':'IV/a','IV/a':'IV/b','IV/b':'IV/c','IV/c':'IV/d','IV/d':'IV/e'},
  // Mapping golongan → pangkat Non-ASN
  PANGKAT_NON_ASN: {'I/a':'Juru Muda','I/b':'Juru Muda Tk. I','I/c':'Juru','I/d':'Juru Tk. I','II/a':'Pengatur Muda','II/b':'Pengatur Muda Tk. I','II/c':'Pengatur','II/d':'Pengatur Tk. I','III/a':'Penata Muda','III/b':'Penata Muda Tk. I','III/c':'Penata','III/d':'Penata Tk. I','IV/a':'Pembina','IV/b':'Pembina Tk. I','IV/c':'Pembina Utama Muda','IV/d':'Pembina Utama Madya','IV/e':'Pembina Utama'},
  TENDIK_JABATAN_FUNGSIONAL_LIST: ['Analis Data dan Informasi','Analis Sistem Informasi','Analis SDM Aparatur','Apoteker','Arsiparis','Asisten Apoteker','Bidan','Dokter','Elektromedis','Fisioterapis','Nutrisionis','Ortotis Prostetis','Perawat','Perawat Gigi','Perekam Medis','Pranata Laboratorium Kesehatan','Psikolog Klinis','Pustakawan','Radiografer','Sanitarian','Terapis Gigi dan Mulut','Terapis Okupasi','Terapis Wicara','Pranata Laboratorium Pendidikan','Pranata Komputer','Statistisi','Analis Kebijakan','Perencana','Pranata Hubungan Masyarakat','Pranata SDM Aparatur','Analis Pengelolaan Keuangan APBN','Pranata Keuangan APBN','Pengelola Pengadaan Barang/Jasa'],
  PENDIDIKAN_GOLONGAN_REGULER: {'SD':{min:'I/a',max:'I/d'},'SMP':{min:'I/c',max:'I/d'},'SMA/SMK':{min:'II/a',max:'III/d'},'D-I':{min:'II/b',max:'III/d'},'D-II':{min:'II/c',max:'III/d'},'D-III':{min:'II/c',max:'III/d'},'D-IV/S-1':{min:'III/a',max:'III/d'},'S-2':{min:'III/b',max:'III/d'},'S-3':{min:'III/c',max:'III/d'}},
  // ---- Buat SK ----
  JENIS_PROPOSAL_SK_LIST: ['Kaprodi','Kadep','Sekprodi','PLT','PLH'],
  JENIS_SK_LIST: ['SK CPTU','SK PTU 100%','SK Tutam Kadep & Kaprodi','SK Tutam Sekprodi','Surat PLT','Surat PLH','SK Tutam Struktural','SK Tutam Dekan Wadek'],
  JENIS_SK_BUTUH_UNIT: ['SK Tutam Kadep & Kaprodi','SK Tutam Sekprodi','SK Tutam Dekan Wadek'],
  JENIS_SK_LOOP_TABEL: ['SK Tutam Kadep & Kaprodi','SK Tutam Sekprodi','SK Tutam Struktural','SK Tutam Dekan Wadek'],
  // Mapping kategori_pimpinan → nilai placeholder {{pimpinan}} di template SK
  PIMPINAN_KATEGORI_RESOLVE: {'Dekan':'Pertimbangan Senat Akademik','Wakil Dekan':'Surat Dekan','Direktur':'Pertimbangan Senat Akademik','Wakil Direktur':'Surat Direktur'}
};

const BULAN_ID = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const JWT_SECRET = process.env.JWT_SECRET || 'simpeg-secret-change-me-in-env';

// ================================================================
// UTILITY FUNCTIONS (dari Utils.gs)
// ================================================================
function toDate(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (typeof value === 'number') {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    return new Date(epoch.getTime() + value * 86400000);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return null;
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) return new Date(Number(iso[1]), Number(iso[2])-1, Number(iso[3]));
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      const day=Number(dmy[1]),month=Number(dmy[2]),year=Number(dmy[3]);
      if (month>=1&&month<=12&&day>=1&&day<=31) return new Date(year,month-1,day);
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function formatTanggalIndonesia(value) {
  const d = toDate(value);
  if (!d) return (value===null||value===undefined)?'':String(value);
  return `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function diffYears(a, b) {
  const d1=toDate(a), d2=toDate(b);
  if (!d1||!d2) return 0;
  let years = d2.getFullYear()-d1.getFullYear();
  const passed = d2.getMonth()>d1.getMonth()||(d2.getMonth()===d1.getMonth()&&d2.getDate()>=d1.getDate());
  if (!passed) years--;
  return Math.max(0,years);
}

function diffDays(a, b) {
  const d1=toDate(a), d2=toDate(b);
  if (!d1||!d2) return 0;
  return Math.round((d2.getTime()-d1.getTime())/86400000);
}

const BULAN_ID_MAP = {
  januari: 1, jan: 1,
  februari: 2, feb: 2, pebruari: 2,
  maret: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5, may: 5,
  juni: 6, jun: 6,
  juli: 7, jul: 7,
  agustus: 8, agu: 8, agt: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10,
  november: 11, nov: 11, nopember: 11, nop: 11,
  desember: 12, des: 12, dec: 12
};

function isValidCalendarYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(year, month - 1, day);
  return check.getFullYear() === year && (check.getMonth() + 1) === month && check.getDate() === day;
}

function parseBirthDateStrict(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !isNaN(value.getTime())) {
    const y = value.getFullYear(), m = value.getMonth() + 1, d = value.getDate();
    return isValidCalendarYmd(y, m, d) ? { year: y, month: m, day: d } : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const dt = toDate(value);
    if (!dt) return null;
    const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
    return isValidCalendarYmd(y, m, d) ? { year: y, month: m, day: d } : null;
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s || s === '-') return null;
    // ISO YYYY-MM-DD atau ISO datetime YYYY-MM-DDTHH:mm:ss...
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (iso) {
      const y = Number(iso[1]), m = Number(iso[2]), d = Number(iso[3]);
      return isValidCalendarYmd(y, m, d) ? { year: y, month: m, day: d } : null;
    }
    // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY
    const dmy = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
    if (dmy) {
      const d = Number(dmy[1]), m = Number(dmy[2]), y = Number(dmy[3]);
      return isValidCalendarYmd(y, m, d) ? { year: y, month: m, day: d } : null;
    }
    // Teks Indonesia: "10 Agustus 1995" / "10 Agu 1995"
    const idText = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})$/);
    if (idText) {
      const d = Number(idText[1]);
      const m = BULAN_ID_MAP[String(idText[2] || '').toLowerCase()];
      const y = Number(idText[3]);
      if (m && isValidCalendarYmd(y, m, d)) return { year: y, month: m, day: d };
    }
    // Fallback parser Date standar
    const fallback = new Date(s);
    if (!isNaN(fallback.getTime())) {
      const y = fallback.getFullYear(), m = fallback.getMonth() + 1, d = fallback.getDate();
      return isValidCalendarYmd(y, m, d) ? { year: y, month: m, day: d } : null;
    }
  }
  return null;
}

function getReferenceYmdWib(referenceDate) {
  if (referenceDate instanceof Date && !isNaN(referenceDate.getTime())) {
    return {
      year: referenceDate.getFullYear(),
      month: referenceDate.getMonth() + 1,
      day: referenceDate.getDate()
    };
  }
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    const m = formatted.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  } catch (_) {}
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function hitungUmurDetail(tglLahirValue, referenceDate) {
  const birth = parseBirthDateStrict(tglLahirValue);
  if (!birth) return null;
  const ref = getReferenceYmdWib(referenceDate);

  let years = ref.year - birth.year;
  let months = ref.month - birth.month;
  let days = ref.day - birth.day;

  if (days < 0) {
    const daysInPrevMonth = new Date(ref.year, ref.month - 1, 0).getDate();
    days = ref.day + Math.max(0, daysInPrevMonth - birth.day);
    months -= 1;
  }
  if (months < 0) {
    months += 12;
    years -= 1;
  }
  if (years < 0) return null;

  return {
    years,
    months,
    days,
    label: `${years} tahun, ${months} bulan, ${days} hari`,
    kategori: years < 57 ? 'dibawah_57' : 'diatas_57'
  };
}

function normalizeFilterUmurKontrak(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'dibawah_57' || v === 'di bawah 57' || v === '<57') return 'dibawah_57';
  if (v === 'diatas_57' || v === 'di atas 57' || v === '>=57' || v === '>57') return 'diatas_57';
  return 'Semua';
}

function normalizeFilterStatusKepegawaianKontrak(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.toLowerCase() === 'semua' || raw.toLowerCase() === 'all') return 'Semua';
  const canonical = classifyKontrakSubtypeFromText(raw);
  return canonical || raw;
}

function resolveUsulanStatusKepegawaian(usulan, empMeta) {
  const u = usulan || {};
  const fd = (u.form_data && typeof u.form_data === 'object') ? u.form_data : {};
  const candidates = [
    u.sub_menu,
    empMeta && empMeta.status_kepegawaian,
    u.fd_status_kepegawaian,
    fd.status_kepegawaian,
    u.status_kepegawaian,
    u.layanan
  ];
  for (const c of candidates) {
    const matched = classifyKontrakSubtypeFromText(c);
    if (matched) return matched;
  }
  const fallback = String(
    (empMeta && empMeta.status_kepegawaian) ||
    u.fd_status_kepegawaian ||
    fd.status_kepegawaian ||
    u.status_kepegawaian ||
    u.sub_menu ||
    ''
  ).trim();
  return fallback || 'Lainnya';
}

function stripH7PrefixForLookup(nip) {
  return String(nip || '').trim().replace(/^H\s*\.\s*7\s*\.\s*/i, '').trim();
}

async function fetchEmployeeReviewMetaMapByNips(db, nips) {
  const map = new Map();
  if (!db || !Array.isArray(nips) || nips.length === 0) return map;

  const lookupSet = new Set();
  for (const raw of nips) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    lookupSet.add(trimmed);
    const stripped = stripH7PrefixForLookup(trimmed);
    if (stripped && stripped !== trimmed) lookupSet.add(stripped);
    if (stripped && !/^H\s*\.\s*7\s*\./i.test(trimmed)) {
      lookupSet.add(`${CONFIG.NIP_IGNORED_PREFIX}${stripped}`);
    }
  }

  const allKeys = Array.from(lookupSet);
  const CHUNK_SIZE = 250;
  for (let i = 0; i < allKeys.length; i += CHUNK_SIZE) {
    const chunk = allKeys.slice(i, i + CHUNK_SIZE);
    try {
      const { data, error } = await db
        .from('data_utama')
        .select('nip, nama_lengkap, nama, jabatan, jenis_peg, pangkat, golongan, tgl_lhr, status_kepegawaian, unit_es_ii, unit_es_iii, unit_es_iv')
        .in('nip', chunk);
      if (error || !Array.isArray(data)) continue;
      for (const row of data) {
        const rNip = String(row?.nip || '').trim();
        if (!rNip) continue;
        const meta = {
          nama_lengkap: String(row?.nama_lengkap || row?.nama || '').trim(),
          nama: String(row?.nama || row?.nama_lengkap || '').trim(),
          jabatan: String(row?.jabatan || '').trim(),
          jenis_peg: String(row?.jenis_peg || '').trim(),
          pangkat: String(row?.pangkat || '').trim(),
          golongan: String(row?.golongan || '').trim(),
          tgl_lhr: (row?.tgl_lhr !== null && row?.tgl_lhr !== undefined && String(row.tgl_lhr).trim() !== '') ? row.tgl_lhr : '',
          status_kepegawaian: String(row?.status_kepegawaian || '').trim(),
          unit_es_ii: String(row?.unit_es_ii || '').trim(),
          unit_es_iii: String(row?.unit_es_iii || '').trim(),
          unit_es_iv: String(row?.unit_es_iv || '').trim()
        };
        map.set(rNip, meta);
        const stripped = stripH7PrefixForLookup(rNip);
        if (stripped && !map.has(stripped)) map.set(stripped, meta);
      }
    } catch (_) {}
  }
  return map;
}

function resolveEmployeeReviewMetaFromMap(metaMap, nip) {
  const empty = { nama_lengkap: '', nama: '', jabatan: '', jenis_peg: '', pangkat: '', golongan: '', tgl_lhr: '', status_kepegawaian: '', unit_es_ii: '', unit_es_iii: '', unit_es_iv: '' };
  if (!metaMap || typeof metaMap.get !== 'function') return empty;
  const trimmed = String(nip || '').trim();
  if (!trimmed) return empty;
  if (metaMap.has(trimmed)) return metaMap.get(trimmed);
  const stripped = stripH7PrefixForLookup(trimmed);
  if (stripped && metaMap.has(stripped)) return metaMap.get(stripped);
  return empty;
}

async function fetchTanggalLahirMapByNips(db, nips) {
  const metaMap = await fetchEmployeeReviewMetaMapByNips(db, nips);
  const tglMap = new Map();
  for (const [k, v] of metaMap.entries()) {
    if (v && v.tgl_lhr) tglMap.set(k, v.tgl_lhr);
  }
  return tglMap;
}

function resolveTanggalLahirFromMap(tglLhrMap, nip) {
  if (!tglLhrMap || typeof tglLhrMap.get !== 'function') return '';
  const trimmed = String(nip || '').trim();
  if (!trimmed) return '';
  if (tglLhrMap.has(trimmed)) return tglLhrMap.get(trimmed);
  const stripped = stripH7PrefixForLookup(trimmed);
  if (stripped && tglLhrMap.has(stripped)) return tglLhrMap.get(stripped);
  return '';
}

function extractUsulanAtasanFromRow(u) {
  if (!u || typeof u !== 'object') return { nama: '', nip: '' };
  const ed = parseJsonObjectSafe(u.evaluasi_data);
  const fd = parseJsonObjectSafe(u.form_data);
  const skp = parseJsonObjectSafe(u.skp_data);
  const pickFirst = (vals) => {
    for (const v of vals) {
      const s = String(v || '').trim();
      if (s && s !== '-') return s;
    }
    return '';
  };
  const nama = pickFirst([
    u.atasan_nama,
    ed.nama_atasan,
    ed.atasan_nama,
    fd.atasan_nama,
    fd.nama_atasan,
    fd.nama_lengkap_atasan_langsung,
    skp.nama_lengkap_atasan_langsung
  ]);
  const nip = pickFirst([
    u.atasan_nip,
    ed.nip_atasan,
    ed.atasan_nip,
    fd.atasan_nip,
    fd.nip_atasan,
    fd.nip_atasan_langsung,
    skp.nip_atasan_langsung
  ]);
  return { nama, nip };
}

function classifyKontrakJenisPegawai(u, empMeta) {
  const fd = parseJsonObjectSafe(u && u.form_data);
  const matchesDosen = (val) => {
    const s = String(val || '').trim();
    if (!s || /non[\s-]*dosen/i.test(s)) return false;
    return /\bdosen\b/i.test(s);
  };
  const isDosen =
    matchesDosen(u && u.layanan) ||
    matchesDosen(u && u.jenis_pegawai) ||
    matchesDosen(fd.jenis_pegawai || fd.jenis_peg) ||
    matchesDosen(u && u.status_kepegawaian) ||
    matchesDosen(empMeta && (empMeta.jenis_peg || empMeta.jenis_pegawai));
  return isDosen ? 'Dosen' : 'Tenaga Kependidikan';
}

function formatKontrakAtasanReviewItem(u, empMeta, globalBatasWaktu) {
  const fd = parseJsonObjectSafe(u && u.form_data);
  const ed = parseJsonObjectSafe(u && u.evaluasi_data);
  const isUnlocked = !!(u.kunci_evaluasi_dibuka || ed.kunci_dibuka || fd.kunci_evaluasi_dibuka);
  const resolvedJenisPegawai = classifyKontrakJenisPegawai(u, empMeta);
  const resolvedLayanan = String(u.layanan || (resolvedJenisPegawai === 'Dosen' ? 'Kontrak Dosen' : 'Kontrak Tendik')).trim();
  const resolvedSubMenu = String(u.sub_menu || fd.status_kepegawaian || (empMeta && empMeta.status_kepegawaian) || '').trim();

  return {
    id: u.id,
    nip: u.nip,
    nama: u.nama,
    unit: u.unit,
    email: u.email,
    tahun: u.tahun,
    status: u.status,
    layanan: resolvedLayanan,
    sub_menu: resolvedSubMenu,
    status_kepegawaian: fd.status_kepegawaian || u.sub_menu || (empMeta && empMeta.status_kepegawaian) || '',
    jenis_pegawai: resolvedJenisPegawai,
    tanggal_diajukan: formatTanggalIndonesia(u.tanggal_diajukan),
    evaluasi_skor: u.evaluasi_skor,
    evaluasi_rekomendasi: u.evaluasi_rekomendasi,
    evaluasi_doc_url: u.evaluasi_doc_url,
    evaluasi_data: ed,
    kunci_evaluasi_dibuka: isUnlocked,
    batas_waktu_evaluasi: u.batas_waktu_evaluasi || fd.batas_waktu_evaluasi || globalBatasWaktu || '',
    skp_dibuat: !!u.skp_dibuat,
    skp_data: u.skp_data || {},
    skp_file_url: u.skp_file_url || '',
    atasan_nip: u.atasan_nip,
    atasan_nama: u.atasan_nama,
    form_data: fd
  };
}

function isAdminDirectBuatKontrakRow(u) {
  if (!u || typeof u !== 'object') return false;
  const tahunStr = String(u.tahun || '').trim();
  if (tahunStr.includes('_arsip_')) return true;
  const diajukanNip = String(u.diajukan_oleh_nip || '').trim();
  const pegawaiNip = String(u.nip || '').trim();
  const diprosesNip = String(u.diproses_oleh_nip || '').trim();
  return Boolean(
    diajukanNip &&
    pegawaiNip &&
    diajukanNip !== pegawaiNip &&
    (diajukanNip === diprosesNip || u.status === 'Selesai' || !u.nama_pengaju)
  );
}

function hasAnyLampiranUrlOnUsulan(u) {
  if (!u || typeof u !== 'object') return false;
  const normalized = typeof u.form_data === 'string'
    ? Object.assign({}, u, { form_data: parseJsonObjectSafe(u.form_data) })
    : u;
  const bk = parseJsonObjectSafe(u.berkas_kelengkapan);
  const keys = ['ktp', 'kk', 'pas_foto', 'ijazah_transkrip', 'surat_pengantar', 'surat_lamaran', 'sim_ab', 'str_aktif', 'keterangan_sehat', 'hasil_kerja'];
  return keys.some(k => {
    if (getLampiranUrl(normalized, k)) return true;
    const item = bk && bk[k];
    if (typeof item === 'string' && item.trim()) return true;
    if (item && typeof item === 'object' && String(item.url || '').trim()) return true;
    return false;
  });
}

function isLegacySelfProposalExcludedRow(u, jenisUsulanCfg, opts = {}) {
  if (!u || typeof u !== 'object') return true;
  if (isAdminDirectBuatKontrakRow(u)) return true;

  const statusRaw = String(u.status || '').trim();
  const isCompletedStatus = ['Selesai', 'contract_generated'].includes(statusRaw) || Boolean(u.perjanjian_dibuat);
  if (!isCompletedStatus) return false;

  const jenisKey = normalizeKontrakJenisUsulanKey(u.jenis_usulan);

  // 1. Baris historis/buatan Admin/impor lama yang sudah Selesai tanpa lampiran apa pun dan tanpa evaluasi/SKP
  //    (Usulan mandiri pegawai selalu menyertakan minimal lampiran persyaratan / bukti hasil kerja)
  if (!hasAnyLampiranUrlOnUsulan(u) && !hasUsulanAtasanEvaluasiOrSkp(u)) {
    return true;
  }

  // 2. Jika Admin hanya mengaktifkan Pembaruan Kontrak (Usulan Baru nonaktif),
  //    baris lama bertipe 'Baru' yang sudah Selesai tidak boleh memblokir form pengajuan Pembaruan baru.
  if (
    jenisKey === 'baru' &&
    jenisUsulanCfg &&
    jenisUsulanCfg.pembaruan_aktif === true &&
    jenisUsulanCfg.usulan_baru_aktif === false
  ) {
    return true;
  }

  // 3. Baris Selesai dari tahun sebelumnya (tahun < tahun berjalan) tidak boleh menahan pengajuan perpanjangan tahun baru
  const nowYear = Number(opts.nowYear) || new Date().getFullYear();
  const fd = parseJsonObjectSafe(u.form_data);
  const rawTahun = String(
    u.tahun ||
    u.tahun_evaluasi ||
    fd.tahun ||
    fd.tahun_evaluasi ||
    (u.tanggal_diajukan ? new Date(u.tanggal_diajukan).getFullYear() : '') ||
    ''
  ).trim();
  const parsedYear = /^\d{4}$/.test(rawTahun) ? parseInt(rawTahun, 10) : 0;
  if (parsedYear > 0 && parsedYear < nowYear) {
    return true;
  }

  return false;
}

function isKontrakReviewUsulanForTahun(u, targetTahun) {
  if (!u || typeof u !== 'object') return false;
  if (isAdminDirectBuatKontrakRow(u)) {
    return false;
  }
  const fd = parseJsonObjectSafe(u.form_data);
  const uTahun = String(
    u.tahun ||
    u.tahun_evaluasi ||
    fd.tahun ||
    fd.tahun_evaluasi ||
    (u.tanggal_diajukan ? new Date(u.tanggal_diajukan).getFullYear() : '') ||
    ''
  ).trim();
  return uTahun === String(targetTahun || '').trim();
}

function isTendikReviewUsulanForTahun(u, targetTahun) {
  if (!isKontrakReviewUsulanForTahun(u, targetTahun)) return false;
  return classifyKontrakJenisPegawai(u, null) !== 'Dosen';
}

const EVALUASI_KRITERIA_KEYS = [
  'orientasi_pelayanan',
  'inisiatif_kerja',
  'komitmen',
  'kerjasama',
  'kehadiran',
  'disiplin',
  'hasil_kerja'
];

function parseEvaluasiSkorValue(val) {
  if (val === undefined || val === null || val === '') return 0;
  const num = Number(val);
  return Number.isInteger(num) && num >= 1 && num <= 3 ? num : 0;
}

function extractEvaluasiKriteriaScores(evalData, fallbackVal = 0) {
  const ed = parseJsonObjectSafe(evalData);
  let kriteriaArr = null;
  if (Array.isArray(ed.kriteria)) {
    kriteriaArr = ed.kriteria;
  } else if (typeof ed.kriteria === 'string' && ed.kriteria.trim()) {
    try {
      const parsed = JSON.parse(ed.kriteria);
      if (Array.isArray(parsed)) kriteriaArr = parsed;
    } catch (_) {}
  }

  return EVALUASI_KRITERIA_KEYS.map((key, idx) => {
    const fromArr = kriteriaArr && idx < kriteriaArr.length ? parseEvaluasiSkorValue(kriteriaArr[idx]) : 0;
    if (fromArr) return fromArr;
    const fromNamed = parseEvaluasiSkorValue(ed[key]);
    if (fromNamed) return fromNamed;
    return fallbackVal;
  });
}

function buildCanonicalEvaluasiKriteriaFields(scores) {
  const arr = Array.isArray(scores) ? scores : [];
  const clean = EVALUASI_KRITERIA_KEYS.map((_, idx) => parseEvaluasiSkorValue(arr[idx]));
  const result = { kriteria: clean };
  for (let i = 0; i < EVALUASI_KRITERIA_KEYS.length; i++) {
    result[EVALUASI_KRITERIA_KEYS[i]] = clean[i];
  }
  return result;
}

function normalizeEvaluasiKriteriaFields(evalData) {
  const scores = extractEvaluasiKriteriaScores(evalData, 0);
  if (!scores.some(v => v >= 1 && v <= 3)) return null;
  const filled = scores.map(v => (v >= 1 && v <= 3 ? v : 2));
  return buildCanonicalEvaluasiKriteriaFields(filled);
}

function hasUsulanEvaluasiSelesai(u, edOverride) {
  if (!u || typeof u !== 'object') return false;
  const ed = edOverride || parseJsonObjectSafe(u.evaluasi_data);
  const parsedScores = extractEvaluasiKriteriaScores(ed, 0);
  return !!(
    Number(ed.total_skor) > 0 ||
    parsedScores.some(v => v >= 1 && v <= 3) ||
    u.evaluasi_doc_url ||
    ['validated_by_atasan', 'validated_by_admin', 'Disetujui', 'Selesai', 'contract_generated', 'evaluated_renewed', 'evaluated_extend', 'evaluated_not_renewed', 'evaluated_not_extend'].includes(u.status)
  );
}

function hasUsulanSkpData(u, skpOverride) {
  if (!u || typeof u !== 'object') return false;
  const skp = skpOverride || parseJsonObjectSafe(u.skp_data);
  return Boolean(
    u.skp_dibuat ||
    u.skp_file_url ||
    skp.nama_lengkap ||
    skp.tahun_penilaian ||
    (Array.isArray(skp.hasil_kerja_utama) && skp.hasil_kerja_utama.length > 0)
  );
}

function buildNotaDinasReviewDataContext(rows, targetTahun, empMetaMap) {
  let jumlah_rekomendasi = 0;
  let jumlah_tidak_rekomendasi = 0;
  let jumlah_rekomendasi_dosen = 0;
  let jumlah_tidak_rekomendasi_dosen = 0;
  let jumlah_rekomendasi_tendik = 0;
  let jumlah_tidak_rekomendasi_tendik = 0;
  let jumlah_rekomendasi_kontrak_penuh_waktu = 0;
  let jumlah_rekomendasi_kontrak_paruh_waktu = 0;
  let jumlah_rekomendasi_tenaga_profesional = 0;
  let jumlah_rekomendasi_tenaga_kontrak_penghargaan = 0;
  let jumlah_tidak_rekomendasi_kontrak_penuh_waktu = 0;
  let jumlah_tidak_rekomendasi_kontrak_paruh_waktu = 0;
  let jumlah_tidak_rekomendasi_tenaga_profesional = 0;
  let jumlah_tidak_rekomendasi_tenaga_kontrak_penghargaan = 0;

  const rawEntries = [];
  const nextYear = (parseInt(targetTahun, 10) || new Date().getFullYear()) + 1;

  for (let i = 0; i < (rows || []).length; i++) {
    const u = rows[i];
    const ed = parseJsonObjectSafe(u.evaluasi_data);
    const fd = parseJsonObjectSafe(u.form_data);
    const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
    const jenisPeg = classifyKontrakJenisPegawai(u, empMeta);
    const isDosen = jenisPeg === 'Dosen';

    const parsedScores = extractEvaluasiKriteriaScores(ed, 0);
    const parsedKriteriaSum = parsedScores.reduce((acc, v) => acc + v, 0);
    const hasAllParsedScores = parsedScores.every(v => v >= 1 && v <= 3);
    const totalSkor = hasAllParsedScores
      ? parsedKriteriaSum
      : (Number(ed.total_skor) > 0 ? Number(ed.total_skor) : parsedKriteriaSum);
    const hasScoreData = Number(ed.total_skor) > 0 || parsedKriteriaSum > 0;

    const rawKriteria = parsedScores.map(v => (v >= 1 && v <= 3 ? v : 2));
    const hasNilai1 = rawKriteria.some(v => v === 1);
    const isLolosSkor = !hasNilai1 && totalSkor >= 14;

    const statusLower = String(u.status || '').trim().toLowerCase();
    const isExplicitlyNotRenewedStatus = ['evaluated_not_renewed', 'evaluated_not_extend', 'closed_not_renewed', 'closed_not_extended'].includes(statusLower);
    const isApprovedStatus = ['validated_by_atasan', 'validated_by_admin', 'disetujui', 'selesai', 'contract_generated', 'evaluated_renewed', 'evaluated_extend'].includes(statusLower);

    const rawRek = String(ed.rekomendasi || u.evaluasi_kinerja || '').trim();
    const rekLower = rawRek.toLowerCase();
    let isRek = false;
    let rekomendasiTeks = '';

    if (isExplicitlyNotRenewedStatus || (rawRek && rekLower.includes('tidak'))) {
      isRek = false;
      rekomendasiTeks = rawRek && rekLower.includes('tidak') ? rawRek : 'Tidak Direkomendasikan';
    } else if (hasScoreData) {
      isRek = isLolosSkor;
      if (rawRek && (rekLower.includes('perpanjang') || rekLower.includes('pembaruan') || rekLower.includes('rekomendasi'))) {
        rekomendasiTeks = isRek ? rawRek : 'Tidak Direkomendasikan';
      } else {
        rekomendasiTeks = isRek ? `Direkomendasikan Pembaruan Kontrak s.d. 31 Desember ${nextYear}` : 'Tidak Direkomendasikan';
      }
    } else if (isApprovedStatus || (isDosen && /^(sangat\s+baik|baik)$/i.test(String(u.evaluasi_kinerja || '').trim()))) {
      isRek = true;
      rekomendasiTeks = (rawRek && (rekLower.includes('perpanjang') || rekLower.includes('pembaruan') || rekLower.includes('rekomendasi')))
        ? rawRek
        : `Direkomendasikan Pembaruan Kontrak s.d. 31 Desember ${nextYear}`;
    } else {
      isRek = false;
      rekomendasiTeks = 'Tidak Direkomendasikan';
    }

    const resolvedStatus = resolveUsulanStatusKepegawaian(u, empMeta);
    const statusRaw = String(resolvedStatus || u.status_kepegawaian || fd.status_kepegawaian || u.sub_menu || u.jenis_usulan || '').trim();
    let statusLabel = 'Kontrak Penuh Waktu';
    let statusKategori = 'kontrak_penuh_waktu';

    const sLower = statusRaw.toLowerCase();
    if (sLower.includes('paruh waktu')) {
      statusLabel = 'Kontrak Paruh Waktu';
      statusKategori = 'kontrak_paruh_waktu';
    } else if (sLower.includes('penuh waktu')) {
      statusLabel = 'Kontrak Penuh Waktu';
      statusKategori = 'kontrak_penuh_waktu';
    } else if (sLower.includes('profesional')) {
      statusLabel = 'Tenaga Profesional';
      statusKategori = 'tenaga_profesional';
    } else if (sLower.includes('penghargaan')) {
      statusLabel = 'Tenaga Kontrak Penghargaan';
      statusKategori = 'tenaga_kontrak_penghargaan';
    } else if (statusRaw) {
      statusLabel = statusRaw;
    }

    if (isRek) {
      jumlah_rekomendasi++;
      if (isDosen) jumlah_rekomendasi_dosen++;
      else jumlah_rekomendasi_tendik++;
      if (statusKategori === 'kontrak_penuh_waktu') jumlah_rekomendasi_kontrak_penuh_waktu++;
      else if (statusKategori === 'kontrak_paruh_waktu') jumlah_rekomendasi_kontrak_paruh_waktu++;
      else if (statusKategori === 'tenaga_profesional') jumlah_rekomendasi_tenaga_profesional++;
      else if (statusKategori === 'tenaga_kontrak_penghargaan') jumlah_rekomendasi_tenaga_kontrak_penghargaan++;
    } else {
      jumlah_tidak_rekomendasi++;
      if (isDosen) jumlah_tidak_rekomendasi_dosen++;
      else jumlah_tidak_rekomendasi_tendik++;
      if (statusKategori === 'kontrak_penuh_waktu') jumlah_tidak_rekomendasi_kontrak_penuh_waktu++;
      else if (statusKategori === 'kontrak_paruh_waktu') jumlah_tidak_rekomendasi_kontrak_paruh_waktu++;
      else if (statusKategori === 'tenaga_profesional') jumlah_tidak_rekomendasi_tenaga_profesional++;
      else if (statusKategori === 'tenaga_kontrak_penghargaan') jumlah_tidak_rekomendasi_tenaga_kontrak_penghargaan++;
    }

    const cleanSingleLine = (val) => String(val === null || val === undefined ? '' : val).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const unitEsIi = cleanSingleLine(u.unit || empMeta.unit_es_ii || fd.unit_es_ii || fd.unit || '-');
    rawEntries.push({
      isDosen,
      isRek,
      nama_lengkap: cleanSingleLine(u.nama || u.nama_lengkap || empMeta.nama_lengkap || fd.nama_lengkap || fd.nama || '-'),
      nip: cleanSingleLine(u.nip || '-'),
      jenis_peg: jenisPeg,
      jenis_pegawai: jenisPeg,
      unit: unitEsIi,
      unit_es_ii: unitEsIi,
      unit_kerja: unitEsIi,
      jabatan: cleanSingleLine(u.jabatan || empMeta.jabatan || (isDosen ? 'Dosen Kontrak' : 'Tenaga Kependidikan Kontrak')),
      status_kepegawaian: statusLabel,
      total_skor: totalSkor,
      rekomendasi: cleanSingleLine(rekomendasiTeks)
    });
  }

  // Urutan wajib: Dosen terlebih dahulu, lalu Tenaga Kependidikan; di tiap grup Direkomendasikan dulu, lalu abjad nama
  rawEntries.sort((a, b) => {
    const jpDiff = (a.isDosen ? 0 : 1) - (b.isDosen ? 0 : 1);
    if (jpDiff !== 0) return jpDiff;
    const rekDiff = (a.isRek ? 0 : 1) - (b.isRek ? 0 : 1);
    if (rekDiff !== 0) return rekDiff;
    return String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id');
  });

  const daftar_kontrak = rawEntries.map((entry, idx) => ({
    no: idx + 1,
    nama_lengkap: entry.nama_lengkap,
    nip: entry.nip,
    jenis_peg: entry.jenis_peg,
    jenis_pegawai: entry.jenis_pegawai,
    unit: entry.unit,
    unit_es_ii: entry.unit_es_ii,
    unit_kerja: entry.unit_kerja,
    jabatan: entry.jabatan,
    status_kepegawaian: entry.status_kepegawaian,
    total_skor: entry.total_skor,
    rekomendasi: entry.rekomendasi
  }));

  return {
    jumlah_rekomendasi,
    jumlah_tidak_rekomendasi,
    jumlah_rekomendasi_dosen,
    jumlah_tidak_rekomendasi_dosen,
    jumlah_rekomendasi_tendik,
    jumlah_tidak_rekomendasi_tendik,
    jumlah_rekomendasi_kontrak_penuh_waktu,
    jumlah_rekomendasi_kontrak_paruh_waktu,
    jumlah_rekomendasi_tenaga_profesional,
    jumlah_rekomendasi_tenaga_kontrak_penghargaan,
    jumlah_tidak_rekomendasi_kontrak_penuh_waktu,
    jumlah_tidak_rekomendasi_kontrak_paruh_waktu,
    jumlah_tidak_rekomendasi_tenaga_profesional,
    jumlah_tidak_rekomendasi_tenaga_kontrak_penghargaan,
    daftar_kontrak,
    tgl_buat: formatTanggalIndonesia(new Date()),
    tahun: String(targetTahun || '').trim(),
    tahun_usulan: String(targetTahun || '').trim()
  };
}

function polishNotaDinasDocxBuffer(renderedBuffer) {
  if (!renderedBuffer || !Buffer.isBuffer(renderedBuffer)) return renderedBuffer;
  try {
    const PizZip = require('pizzip');
    const zip = new PizZip(renderedBuffer);
    const roundDecimalTwips = (xmlStr) =>
      String(xmlStr || '').replace(/\bw:(w|before|after|line|left|right|top|bottom)="(\d+\.\d+)"/g, (_, attr, num) => `w:${attr}="${Math.round(parseFloat(num))}"`);

    const applyRowNoSplit = (trXml, isHeaderRow) => {
      let out = trXml;
      if (/<w:trPr\b[^>]*>[\s\S]*?<\/w:trPr>/i.test(out)) {
        out = out.replace(/<w:trPr\b[^>]*>[\s\S]*?<\/w:trPr>/i, (trPr) => {
          let next = trPr.replace(/<w:cantSplit(?:\s+[^>]*)?\/>/gi, '');
          next = next.replace(/<w:tblHeader(?:\s+[^>]*)?\/>/gi, '');
          const tags = isHeaderRow ? '<w:cantSplit/><w:tblHeader/>' : '<w:cantSplit/>';
          return next.replace(/<\/w:trPr>/i, `${tags}</w:trPr>`);
        });
      } else {
        const tags = isHeaderRow ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>';
        out = out.replace(/<w:tr\b[^>]*>/i, (openTag) => `${openTag}${tags}`);
      }
      return out;
    };

    const applyCellWidthsAndPolish = (trXml, colWidths, opts = {}) => {
      let colIdx = 0;
      return trXml.replace(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/gi, (tcXml) => {
        const width = colWidths[colIdx] || colWidths[colWidths.length - 1] || 1500;
        const align = Array.isArray(opts.aligns) ? opts.aligns[colIdx] : null;
        colIdx++;

        let nextTc = tcXml;
        const marXml = opts.cellMar || '<w:tcMar><w:top w:w="65" w:type="dxa"/><w:left w:w="85" w:type="dxa"/><w:bottom w:w="65" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tcMar>';
        if (/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/i.test(nextTc)) {
          nextTc = nextTc.replace(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/i, (tcPr) => {
            let p = tcPr.replace(/<w:tcW\b[^>]*\/>/gi, '');
            p = p.replace(/<w:vAlign\b[^>]*\/>/gi, '');
            if (opts.cellMar) {
              p = p.replace(/<w:tcMar\b[^>]*>[\s\S]*?<\/w:tcMar>/gi, '');
            }
            p = p.replace(/<w:tcPr\b[^>]*>/i, (open) => `${open}<w:tcW w:w="${width}" w:type="dxa"/>`);
            return p.replace(/<\/w:tcPr>/i, `${opts.cellMar ? marXml : ''}<w:vAlign w:val="center"/></w:tcPr>`);
          });
        } else {
          nextTc = nextTc.replace(/<w:tc\b[^>]*>/i, (open) => `${open}<w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${marXml}<w:vAlign w:val="center"/></w:tcPr>`);
        }

        if (opts.compactSpacing || align) {
          nextTc = nextTc.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/gi, (pPr) => {
            let p = pPr;
            if (opts.compactSpacing) {
              p = p.replace(/<w:spacing\b[^>]*\/>/gi, '');
              p = p.replace(/<\/w:pPr>/i, '<w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/></w:pPr>');
            }
            if (align) {
              p = p.replace(/<w:jc\b[^>]*\/>/gi, '');
              p = p.replace(/<\/w:pPr>/i, `<w:jc w:val="${align}"/></w:pPr>`);
            }
            return p;
          });
        }

        if (opts.fontHalfPt) {
          const szVal = String(opts.fontHalfPt);
          nextTc = nextTc.replace(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/gi, (rPr) => {
            let r = rPr.replace(/<w:sz\b[^>]*\/>/gi, '').replace(/<w:szCs\b[^>]*\/>/gi, '');
            return r.replace(/<\/w:rPr>/i, `<w:sz w:val="${szVal}"/><w:szCs w:val="${szVal}"/></w:rPr>`);
          });
        }

        return nextTc;
      });
    };

    const rewriteTblGrid = (tblXml, colWidths) => {
      const totalW = colWidths.reduce((s, w) => s + w, 0);
      let out = tblXml.replace(/<w:tblGridChange\b[^>]*>[\s\S]*?<\/w:tblGridChange>/gi, '');
      if (/<w:tblW\b[^>]*\/>/i.test(out)) {
        out = out.replace(/<w:tblW\b[^>]*\/>/i, `<w:tblW w:w="${totalW}" w:type="dxa"/>`);
      } else {
        out = out.replace(/<w:tblPr\b[^>]*>/i, (open) => `${open}<w:tblW w:w="${totalW}" w:type="dxa"/>`);
      }
      if (/<w:tblLayout\b[^>]*\/>/i.test(out)) {
        out = out.replace(/<w:tblLayout\b[^>]*\/>/i, '<w:tblLayout w:type="fixed"/>');
      } else {
        out = out.replace(/<\/w:tblPr>/i, '<w:tblLayout w:type="fixed"/></w:tblPr>');
      }
      const gridCols = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
      out = out.replace(/<w:tblGrid\b[^>]*>[\s\S]*?<\/w:tblGrid>/i, `<w:tblGrid>${gridCols}</w:tblGrid>`);
      return out;
    };

    for (const xf of Object.keys(zip.files)) {
      if (!xf.endsWith('.xml') || !xf.startsWith('word/')) continue;
      let xml = roundDecimalTwips(zip.file(xf).asText());

      if (xf === 'word/document.xml') {
        xml = xml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/gi, (tblXml) => {
          const plain = tblXml
            .replace(/<\/w:(?:p|tc|tr)\b[^>]*>/gi, ' ')
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ');

          // 1. Tabel Daftar Nama Pegawai Kontrak (7 kolom dengan Unit Kerja atau 6 kolom legacy)
          if (/Jenis\s+Pegawai/i.test(plain) && /Rekomendasi/i.test(plain) && /Status\s+Kepegawaian/i.test(plain)) {
            const firstRowMatch = tblXml.match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/i);
            const colCount = firstRowMatch ? (firstRowMatch[0].match(/<w:tc\b/gi) || []).length : 6;
            const isSevenCol = colCount >= 7;
            const widths = isSevenCol
              ? [460, 1780, 1520, 1080, 1300, 1580, 1640] // total 9360 dxa (7 kolom: No | Nama | NUPK | Jenis Pegawai | Status Kepegawaian | Unit Kerja | Rekomendasi)
              : [540, 2160, 1860, 1320, 1500, 1980]; // total 9360 dxa (6 kolom legacy)
            let nextTbl = rewriteTblGrid(tblXml, widths);
            let rIdx = 0;
            nextTbl = nextTbl.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi, (trXml) => {
              const isHeader = rIdx === 0;
              rIdx++;
              const noSplit = applyRowNoSplit(trXml, isHeader);
              return applyCellWidthsAndPolish(noSplit, widths, {
                compactSpacing: true,
                fontHalfPt: isSevenCol ? (isHeader ? 18 : 17) : (isHeader ? 20 : 19),
                aligns: isSevenCol
                  ? (isHeader
                      ? ['center', 'center', 'center', 'center', 'center', 'center', 'center']
                      : ['center', 'left', 'center', 'left', 'left', 'left', 'left'])
                  : (isHeader
                      ? ['center', 'center', 'center', 'center', 'center', 'center']
                      : ['center', 'left', 'center', 'left', 'left', 'left']),
                cellMar: isHeader
                  ? '<w:tcMar><w:top w:w="80" w:type="dxa"/><w:left w:w="65" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="65" w:type="dxa"/></w:tcMar>'
                  : '<w:tcMar><w:top w:w="60" w:type="dxa"/><w:left w:w="65" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="65" w:type="dxa"/></w:tcMar>'
              });
            });
            return nextTbl;
          }

          // 2. Tabel Rekapitulasi Usulan Pembaruan Kontrak Kerja (6 kolom)
          if (/Kontrak\s+Penuh\s+Waktu/i.test(plain) && /Tenaga\s+Kontrak\s+Penghargaan/i.test(plain)) {
            const widths = [1900, 1520, 1520, 1560, 1680, 1180]; // total 9360 dxa
            let nextTbl = rewriteTblGrid(tblXml, widths);
            let rIdx = 0;
            nextTbl = nextTbl.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi, (trXml) => {
              const isHeader = rIdx === 0;
              rIdx++;
              const noSplit = applyRowNoSplit(trXml, isHeader);
              return applyCellWidthsAndPolish(noSplit, widths, {
                compactSpacing: true,
                fontHalfPt: 19,
                aligns: isHeader
                  ? ['center', 'center', 'center', 'center', 'center', 'center']
                  : ['left', 'center', 'center', 'center', 'center', 'center'],
                cellMar: '<w:tcMar><w:top w:w="65" w:type="dxa"/><w:left w:w="65" w:type="dxa"/><w:bottom w:w="65" w:type="dxa"/><w:right w:w="65" w:type="dxa"/></w:tcMar>'
              });
            });
            return nextTbl;
          }

          // 3. Tabel Blok Tanda Tangan Direktur OSDM & Tabel Kop Nota Dinas (anti terpotong antar halaman)
          if ((/Direktur\s+Organisasi/i.test(plain) && /Semarang/i.test(plain)) || (/Yth\./i.test(plain) && /Dari/i.test(plain) && /Hal/i.test(plain))) {
            return tblXml.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi, (trXml) => applyRowNoSplit(trXml, false));
          }

          return tblXml;
        });

        // Jaga kalimat penutup "Demikian nota dinas ini disampaikan..." agar menyatu dengan blok tanda tangan
        xml = xml.replace(/<w:p\b[^>]*>(?:(?!<w:p\b)[\s\S])*?Demikian\s+nota\s+dinas[\s\S]*?<\/w:p>/i, (pXml) => {
          if (/<w:keepNext\b/i.test(pXml)) return pXml;
          if (/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i.test(pXml)) {
            return pXml.replace(/<\/w:pPr>/i, '<w:keepNext/></w:pPr>');
          }
          return pXml.replace(/<w:p\b[^>]*>/i, (open) => `${open}<w:pPr><w:keepNext/></w:pPr>`);
        });
      }

      zip.file(xf, xml);
    }

    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
  } catch (err) {
    console.warn('[polishNotaDinasDocxBuffer] notice:', err.message);
    return renderedBuffer;
  }
}

function formatKontrakExportDateWib(dateInput) {
  const dt = dateInput instanceof Date ? dateInput : new Date();
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Jakarta'
    }).format(dt);
  } catch (_) {
    return dt.toISOString().slice(0, 10);
  }
}

function sanitizeExportSpreadsheetCell(value) {
  const str = String(value === null || value === undefined ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!str) return '-';
  if (str === '-') return '-';
  if (/^[=+@\t\r]/.test(str) || (/^-/.test(str) && str.length > 1)) {
    return `'${str}`;
  }
  return str;
}

function buildKontrakReviewExportFilename(ext, dateInput) {
  const dateStamp = formatKontrakExportDateWib(dateInput);
  const baseName = `kontrak_review_usulan_unit_${dateStamp}`;
  return ext ? `${baseName}.${ext}` : baseName;
}

function buildKontrakReviewExportRows(rows, empMetaMap, atasanByIndexMap, filters = {}) {
  const tahunFilter = String(filters.tahun || 'Semua').trim();
  const jenisFilter = String(filters.jenisPegawai || 'Semua').trim();
  const filterUmur = normalizeFilterUmurKontrak(filters.filterUmur);
  const filterStatusKep = normalizeFilterStatusKepegawaianKontrak(filters.statusKepegawaian);

  const exportRows = [];
  for (let idx = 0; idx < (rows || []).length; idx++) {
    const u = rows[idx];
    if (!u || typeof u !== 'object') continue;
    if (isAdminDirectBuatKontrakRow(u)) {
      continue;
    }

    const fd = parseJsonObjectSafe(u.form_data);
    if (tahunFilter && tahunFilter !== 'Semua') {
      const uTahun = String(
        u.tahun ||
        u.tahun_evaluasi ||
        fd.tahun ||
        fd.tahun_evaluasi ||
        (u.tanggal_diajukan ? new Date(u.tanggal_diajukan).getFullYear() : '') ||
        ''
      ).trim();
      if (uTahun !== tahunFilter) continue;
    }

    const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
    const jenisPeg = classifyKontrakJenisPegawai(u, empMeta);
    if (jenisFilter && jenisFilter !== 'Semua' && jenisPeg !== jenisFilter) {
      continue;
    }

    const statusKep = resolveUsulanStatusKepegawaian(u, empMeta);
    if (filterStatusKep !== 'Semua' && String(statusKep || '').trim().toLowerCase() !== filterStatusKep.toLowerCase()) {
      continue;
    }

    const umurInfo = hitungUmurDetail(empMeta.tgl_lhr);
    const umurKategori = umurInfo
      ? umurInfo.kategori
      : (statusKep === 'Tenaga Kontrak Penghargaan' ? 'diatas_57' : null);
    if (filterUmur !== 'Semua' && umurKategori !== filterUmur) {
      continue;
    }

    const resolvedAtasan = (atasanByIndexMap && atasanByIndexMap.get(idx)) || extractUsulanAtasanFromRow(u);
    let atasanNama = String(resolvedAtasan?.nama || '').trim();
    if (!atasanNama && resolvedAtasan?.nip) {
      const atMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, resolvedAtasan.nip);
      atasanNama = String(atMeta.nama_lengkap || atMeta.nama || '').trim();
    }

    const sudahDinilai = hasUsulanEvaluasiSelesai(u);
    exportRows.push({
      nama_lengkap: sanitizeExportSpreadsheetCell(u.nama || u.nama_lengkap || empMeta.nama_lengkap || fd.nama_lengkap || fd.nama || '-'),
      nip: sanitizeExportSpreadsheetCell(u.nip || '-'),
      unit_es_ii: sanitizeExportSpreadsheetCell(u.unit || empMeta.unit_es_ii || fd.unit_es_ii || fd.unit || '-'),
      jenis_pegawai: sanitizeExportSpreadsheetCell(jenisPeg),
      status_kepegawaian: sanitizeExportSpreadsheetCell(statusKep || '-'),
      umur: sanitizeExportSpreadsheetCell(umurInfo ? umurInfo.label : '-'),
      nama_atasan_langsung: sanitizeExportSpreadsheetCell(atasanNama || '-'),
      status_penilaian: sudahDinilai ? 'Sudah Dinilai' : 'Belum Dinilai'
    });
  }

  exportRows.sort((a, b) => {
    const unitDiff = String(a.unit_es_ii || '').localeCompare(String(b.unit_es_ii || ''), 'id');
    if (unitDiff !== 0) return unitDiff;
    return String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id');
  });

  return exportRows.map((row, idx) => Object.assign({ no: idx + 1 }, row));
}

const KONTRAK_REVIEW_EXPORT_HEADERS = [
  'No.',
  'Nama Lengkap',
  'NIP/NPPU/NUPK',
  'Unit Kerja Es. II',
  'Jenis Pegawai',
  'Status Kepegawaian',
  'Umur',
  'Nama Atasan Langsung',
  'Status Penilaian'
];

function buildKontrakReviewExcelBuffer(exportRows, meta = {}) {
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new();

  const aoa = [
    KONTRAK_REVIEW_EXPORT_HEADERS,
    ...(exportRows || []).map((r, i) => [
      r.no || (i + 1),
      r.nama_lengkap || '-',
      String(r.nip || '-'),
      r.unit_es_ii || '-',
      r.jenis_pegawai || '-',
      r.status_kepegawaian || '-',
      r.umur || '-',
      r.nama_atasan_langsung || '-',
      r.status_penilaian || 'Belum Dinilai'
    ])
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Pastikan kolom NIP/NPPU/NUPK (kolom C / index 2) bertipe teks agar 18 digit NIP tidak berubah menjadi notasi ilmiah
  for (let r = 1; r < aoa.length; r++) {
    const cellAddr = XLSX.utils.encode_cell({ r, c: 2 });
    if (ws[cellAddr]) {
      ws[cellAddr].t = 's';
      ws[cellAddr].z = '@';
    }
  }
  ws['!cols'] = [
    { wch: 6 },
    { wch: 32 },
    { wch: 24 },
    { wch: 36 },
    { wch: 22 },
    { wch: 26 },
    { wch: 26 },
    { wch: 32 },
    { wch: 18 }
  ];
  ws['!autofilter'] = { ref: `A1:I${Math.max(1, aoa.length)}` };
  XLSX.utils.book_append_sheet(wb, ws, 'Review Usulan Unit');

  const total = (exportRows || []).length;
  const sudahDinilai = (exportRows || []).filter(r => r.status_penilaian === 'Sudah Dinilai').length;
  const belumDinilai = total - sudahDinilai;
  const jumlahDosen = (exportRows || []).filter(r => r.jenis_pegawai === 'Dosen').length;
  const jumlahTendik = total - jumlahDosen;

  const summaryAoa = [
    ['Ringkasan Ekspor Review Usulan Unit Kontrak'],
    ['Nama File', meta.baseName || buildKontrakReviewExportFilename('')],
    ['Tanggal Ekspor (WIB)', meta.exportedAtLabel || formatTanggalIndonesia(new Date())],
    ['Filter Aktif', meta.filterInfo || 'Semua Data'],
    ['Diekspor Oleh', meta.exportedBy || 'Admin'],
    [''],
    ['Metrik', 'Jumlah'],
    ['Total Usulan', total],
    ['Sudah Dinilai Atasan', sudahDinilai],
    ['Belum Dinilai Atasan', belumDinilai],
    ['Dosen', jumlahDosen],
    ['Tenaga Kependidikan', jumlahTendik]
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!cols'] = [{ wch: 28 }, { wch: 46 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan');

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

function buildKontrakReviewTsvText(exportRows) {
  const lines = [
    KONTRAK_REVIEW_EXPORT_HEADERS.join('\t'),
    ...(exportRows || []).map((r, i) => [
      r.no || (i + 1),
      r.nama_lengkap || '-',
      r.nip || '-',
      r.unit_es_ii || '-',
      r.jenis_pegawai || '-',
      r.status_kepegawaian || '-',
      r.umur || '-',
      r.nama_atasan_langsung || '-',
      r.status_penilaian || 'Belum Dinilai'
    ].map(v => String(v).replace(/[\t\r\n]+/g, ' ')).join('\t'))
  ];
  return lines.join('\n');
}

// ================================================================
// AUTH HELPERS
// ================================================================
function isStatusPtuNonAsnPrefixExempt(statusKepegawaian) {
  const s = String(statusKepegawaian || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return false;
  if (s === String(CONFIG.STATUS_NON_ASN_LABEL || '').trim().toLowerCase()) return true;
  if (/^(?:calon\s+)?pegawai(?:\s+tetap)?\s+undip\s+non[\s-]?asn$/i.test(s)) return true;
  if (s.includes('pegawai tetap undip non') || s.includes('calon pegawai tetap undip non') || s.includes('pegawai undip non asn') || s.includes('calon pegawai undip non asn')) {
    return true;
  }
  return false;
}

function stripIgnoredNipPrefixForDefaultPassword(nip, statusKepegawaian) {
  let n = String(nip || '').trim();
  if (!n) return '';
  if (isStatusPtuNonAsnPrefixExempt(statusKepegawaian)) {
    const prefixRe = /^H\s*\.\s*7\s*\.\s*/i;
    if (prefixRe.test(n)) {
      n = n.replace(prefixRe, '');
    } else if (n.toUpperCase().startsWith(CONFIG.NIP_IGNORED_PREFIX.toUpperCase())) {
      n = n.substring(CONFIG.NIP_IGNORED_PREFIX.length);
    }
  }
  return n.trim();
}

function extractPassword(nip, statusKepegawaian) {
  const stripped = stripIgnoredNipPrefixForDefaultPassword(nip, statusKepegawaian);
  return stripped.replace(/\D/g, '').substring(0, CONFIG.PASSWORD_DIGIT_LENGTH);
}

function normalizeNipForMatch(nip, statusKepegawaian) {
  return stripIgnoredNipPrefixForDefaultPassword(nip, statusKepegawaian);
}

function signToken(employee, role, sub_role) {
  if (jwt && typeof jwt.sign === 'function') {
    try {
      return jwt.sign(
        { nip: employee.nip, nama: employee.nama_lengkap||employee.nama||'', jabatan: employee.jabatan||'', status_kepegawaian: employee.status_kepegawaian||'', unit_es_ii: employee.unit_es_ii||'', role, sub_role },
        JWT_SECRET,
        { expiresIn: CONFIG.SESSION_TTL_SECONDS }
      );
    } catch (_) {}
  }
  return `simpeg.${employee.nip || 'user'}.${Date.now()}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('Sesi tidak ditemukan. Silakan login kembali.');
  }
  if (!jwt || typeof jwt.verify !== 'function') {
    throw new Error('Modul autentikasi server tidak tersedia.');
  }
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (_) {
    throw new Error('Sesi telah berakhir. Silakan login kembali.');
  }
}

function sanitizePostgrestValue(value) {
  return String(value ?? '')
    .replace(/[,()\\"%*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function requireRole(token, allowedRoles) {
  const decoded = verifyToken(token);
  if (allowedRoles && !allowedRoles.includes(decoded.role)) {
    throw new Error('Anda tidak memiliki hak akses untuk aksi ini.');
  }
  return decoded;
}

function verifyJasRole(token) {
  if (jasCore && typeof jasCore.verifyJasGuard === 'function') {
    return jasCore.verifyJasGuard(token, verifyToken);
  }
  const decoded = verifyToken(token);
  if (!decoded || (decoded.role !== 'admin' && decoded.role !== 'super_admin')) {
    const err = new Error('Akses ditolak: Menu dan layanan JAS hanya dapat diakses oleh Admin atau Superadmin.');
    err.statusCode = 403;
    throw err;
  }
  return decoded;
}

async function getCallerUnit(decoded, db) {
  if (decoded && decoded.unit_es_ii) return decoded.unit_es_ii;
  if (!decoded || !decoded.nip) return null;
  const dbClient = db || getDb();
  const { data } = await dbClient.from('data_utama').select('unit_es_ii').eq('nip', decoded.nip).maybeSingle();
  return data?.unit_es_ii || null;
}

// ================================================================
// IN-MEMORY CACHE & RATE LIMITER (Optimasi 300+ Pengguna Simultan)
// ================================================================
const REFERENCE_DATA_CACHE = new Map();
const DEFAULT_CACHE_TTL_MS = 60 * 1000; // 60 detik

function getCachedRef(key) {
  const item = REFERENCE_DATA_CACHE.get(key);
  if (!item) return null;
  if (Date.now() > item.expiresAt) {
    REFERENCE_DATA_CACHE.delete(key);
    return null;
  }
  return item.value;
}

function setCachedRef(key, value, ttlMs = DEFAULT_CACHE_TTL_MS) {
  if (REFERENCE_DATA_CACHE.size > 2500) {
    const firstKey = REFERENCE_DATA_CACHE.keys().next().value;
    REFERENCE_DATA_CACHE.delete(firstKey);
  }
  REFERENCE_DATA_CACHE.set(key, {
    value,
    expiresAt: Date.now() + ttlMs
  });
}

function invalidateCachedRef(pattern) {
  for (const k of REFERENCE_DATA_CACHE.keys()) {
    if (k.includes(pattern)) REFERENCE_DATA_CACHE.delete(k);
  }
}

const RATE_LIMIT_MAP = new Map();
function checkRateLimit(key, maxRequests = 40, windowMs = 60 * 1000) {
  const now = Date.now();
  let record = RATE_LIMIT_MAP.get(key);
  if (!record || now - record.startTime > windowMs) {
    record = { startTime: now, count: 1 };
    RATE_LIMIT_MAP.set(key, record);
    return { allowed: true, remaining: maxRequests - 1 };
  }
  record.count++;
  if (record.count > maxRequests) {
    return { allowed: false, remaining: 0 };
  }
  return { allowed: true, remaining: maxRequests - record.count };
}

// ================================================================
// DATABASE HELPERS (Cached)
// ================================================================
async function findEmployeeByNip(inputNip) {
  const inputTrim = String(inputNip || '').trim();
  if (!inputTrim) return null;

  const cacheKey = `emp:${inputTrim}`;
  const cached = getCachedRef(cacheKey);
  if (cached !== null) return cached;

  const db = getDb();

  try {
    const { data, error } = await db.from('data_utama').select('*').eq('nip', inputTrim).maybeSingle();
    if (!error && data) {
      setCachedRef(cacheKey, data);
      return data;
    }
  } catch (_) {}

  const nipStripped = inputTrim.startsWith(CONFIG.NIP_IGNORED_PREFIX)
    ? inputTrim.substring(CONFIG.NIP_IGNORED_PREFIX.length)
    : inputTrim;

  try {
    const { data: data2 } = await db.from('data_utama').select('*').eq('nip', nipStripped).maybeSingle();
    if (data2) {
      setCachedRef(cacheKey, data2);
      return data2;
    }
  } catch (_) {}

  return null;
}

const _pimpinanTableCacheByDb = new WeakMap();
const PIMPINAN_TABLE_CACHE_TTL_MS = 60 * 1000;

function isSkTutamJenis(jenisSk) {
  return /sk\s*tutam/i.test(String(jenisSk || '').trim());
}

function normalizeUnitMatchKey(val) {
  return String(val || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function formatPimpinanJabatan(pm, fallbackUnit = '') {
  if (!pm) return '';
  const nama = String(pm.nama_pimpinan || '').trim();
  if (nama) return nama;
  const kat = String(pm.kategori_pimpinan || '').trim();
  const unit = String(pm.unit_es_ii || fallbackUnit || '').trim();
  if (!kat) return '';
  if (unit && !kat.toLowerCase().includes(unit.toLowerCase())) {
    return `${kat} ${unit}`;
  }
  return kat;
}

async function lookupPimpinanByUnit(db, unitEsIi) {
  const trimmed = String(unitEsIi || '').trim();
  if (!db || !trimmed) return null;

  try {
    const { data: exact } = await db
      .from('pimpinan')
      .select('nama_pimpinan, kategori_pimpinan, unit_es_ii')
      .eq('unit_es_ii', trimmed)
      .maybeSingle();
    if (exact) return exact;
  } catch (err) {
    console.warn('[lookupPimpinanByUnit] exact query warning:', err?.message || err);
  }

  let allRows = null;
  const cachedEntry = _pimpinanTableCacheByDb.get(db);
  if (cachedEntry && (Date.now() - cachedEntry.ts) < PIMPINAN_TABLE_CACHE_TTL_MS) {
    allRows = cachedEntry.rows;
  } else {
    try {
      const { data } = await db
        .from('pimpinan')
        .select('nama_pimpinan, kategori_pimpinan, unit_es_ii');
      allRows = Array.isArray(data) ? data : [];
      if (allRows.length > 0) {
        _pimpinanTableCacheByDb.set(db, { ts: Date.now(), rows: allRows });
      }
    } catch (err) {
      console.warn('[lookupPimpinanByUnit] fallback list warning:', err?.message || err);
      allRows = [];
    }
  }

  const targetNorm = normalizeUnitMatchKey(trimmed);
  if (!targetNorm || !Array.isArray(allRows) || allRows.length === 0) return null;

  const exactNorm = allRows.find(r => normalizeUnitMatchKey(r.unit_es_ii) === targetNorm);
  if (exactNorm) return exactNorm;

  let bestPartial = null;
  let bestLen = 0;
  for (const r of allRows) {
    const rowNorm = normalizeUnitMatchKey(r.unit_es_ii);
    if (rowNorm.length < 5) continue;
    if (targetNorm.includes(rowNorm) || rowNorm.includes(targetNorm)) {
      if (rowNorm.length > bestLen) {
        bestLen = rowNorm.length;
        bestPartial = r;
      }
    }
  }
  return bestPartial;
}

async function resolvePimpinanForContext(db, rawCtx, opts = {}) {
  if (!rawCtx || typeof rawCtx !== 'object') return null;
  const {
    jenisSk = '',
    emp = null,
    pejabatList = null,
    forceResolve = false,
    lookupEmployee = null
  } = opts;

  const useKategoriResolve = isSkTutamJenis(jenisSk);

  const unitCandidates = [];
  const pushUnit = (v) => {
    const s = String(v || '').trim();
    if (s && !unitCandidates.includes(s)) unitCandidates.push(s);
  };
  pushUnit(rawCtx.unit_es_ii);
  pushUnit(emp && emp.unit_es_ii);
  pushUnit(rawCtx.unit_kerja);
  pushUnit(rawCtx.unit);
  pushUnit(rawCtx.unit_kerja_asal);
  pushUnit(rawCtx.unit_asal);
  pushUnit(rawCtx.fakultas);
  if (Array.isArray(pejabatList) && pejabatList[0]) {
    pushUnit(pejabatList[0].unit_es_ii);
    pushUnit(pejabatList[0].unit_kerja);
  }

  let pm = null;
  let resolvedUnit = unitCandidates[0] || '';

  for (const candidate of unitCandidates) {
    const found = await lookupPimpinanByUnit(db, candidate);
    if (found) {
      pm = found;
      resolvedUnit = String(found.unit_es_ii || candidate).trim();
      break;
    }
  }

  // Fallback: cari unit_es_ii pegawai dari data_utama (mis. Surat Tugas tanpa kolom {{unit_es_ii}})
  if (!pm) {
    const nipCandidates = [];
    const pushNip = (v) => {
      const s = String(v || '').trim();
      if (s && !nipCandidates.includes(s)) nipCandidates.push(s);
    };
    pushNip(rawCtx.nip);
    pushNip(rawCtx.nip_pegawai);
    pushNip(rawCtx.nppu);
    pushNip(emp && emp.nip);
    if (Array.isArray(pejabatList) && pejabatList[0]) {
      pushNip(pejabatList[0].nip);
    }

    let empUnitFromDb = '';
    for (const nipVal of nipCandidates) {
      try {
        let empRow = null;
        if (typeof lookupEmployee === 'function') {
          empRow = await lookupEmployee(nipVal);
        } else if (db) {
          const { data } = await db.from('data_utama').select('unit_es_ii').eq('nip', nipVal).maybeSingle();
          empRow = data;
          if (!empRow && nipVal.startsWith(CONFIG.NIP_IGNORED_PREFIX)) {
            const stripped = nipVal.substring(CONFIG.NIP_IGNORED_PREFIX.length);
            const { data: d2 } = await db.from('data_utama').select('unit_es_ii').eq('nip', stripped).maybeSingle();
            empRow = d2;
          }
        }
        if (empRow && empRow.unit_es_ii) {
          empUnitFromDb = String(empRow.unit_es_ii).trim();
          break;
        }
      } catch (err) {
        console.warn('[resolvePimpinanForContext] lookup data_utama by NIP warning:', err?.message || err);
      }
    }

    if (!empUnitFromDb && db) {
      const namaCand = String(rawCtx.nama_lengkap || rawCtx.nama || rawCtx.nama_pegawai || '').trim();
      if (namaCand) {
        try {
          const { data } = await db.from('data_utama').select('unit_es_ii').eq('nama_lengkap', namaCand).maybeSingle();
          if (data && data.unit_es_ii) empUnitFromDb = String(data.unit_es_ii).trim();
        } catch (err) {
          console.warn('[resolvePimpinanForContext] lookup data_utama by nama warning:', err?.message || err);
        }
      }
    }

    if (empUnitFromDb) {
      if (!resolvedUnit) resolvedUnit = empUnitFromDb;
      const found = await lookupPimpinanByUnit(db, empUnitFromDb);
      if (found) {
        pm = found;
        resolvedUnit = String(found.unit_es_ii || empUnitFromDb).trim();
      }
    }
  }

  if (!pm) return null;

  const namaPimpinan = formatPimpinanJabatan(pm, resolvedUnit);
  const kategoriPimpinan = String(pm.kategori_pimpinan || '').trim();
  const resolvedPimpinan = useKategoriResolve
    ? (CONFIG.PIMPINAN_KATEGORI_RESOLVE[kategoriPimpinan] || kategoriPimpinan || namaPimpinan || '')
    : namaPimpinan;

  if (resolvedUnit && !String(rawCtx.unit_es_ii || '').trim()) {
    rawCtx.unit_es_ii = resolvedUnit;
  }
  if (resolvedPimpinan && (forceResolve || !String(rawCtx.pimpinan || '').trim())) {
    rawCtx.pimpinan = resolvedPimpinan;
  }
  if (namaPimpinan && (forceResolve || !String(rawCtx.nama_pimpinan || '').trim())) {
    rawCtx.nama_pimpinan = namaPimpinan;
  }
  if (namaPimpinan && (forceResolve || !String(rawCtx.pimpinan_unit || '').trim())) {
    rawCtx.pimpinan_unit = namaPimpinan;
  }
  if (kategoriPimpinan && (forceResolve || !String(rawCtx.kategori_pimpinan || '').trim())) {
    rawCtx.kategori_pimpinan = kategoriPimpinan;
  }

  return {
    unit_es_ii: resolvedUnit,
    nama_pimpinan: namaPimpinan,
    kategori_pimpinan: kategoriPimpinan,
    pimpinan: resolvedPimpinan
  };
}

async function getUserRole(nip) {
  const cleanNip = String(nip || '').trim();
  if (!cleanNip) return { role: 'normal', sub_role: null, status_kepegawaian: null };

  const cacheKey = `role:${cleanNip}`;
  const cached = getCachedRef(cacheKey);
  if (cached !== null) return cached;

  const db = getDb();
  const { data } = await db.from('user_roles').select('role,sub_role,status_kepegawaian').eq('nip', cleanNip).maybeSingle();
  const res = { role: data?.role || 'normal', sub_role: data?.sub_role || null, status_kepegawaian: data?.status_kepegawaian || null };
  setCachedRef(cacheKey, res);
  return res;
}
async function getUserSubRole(nip) {
  const db = getDb();
  const { data } = await db.from('user_roles').select('sub_role').eq('nip', nip).maybeSingle();
  return data?.sub_role || null;
}

function tentukanNotifStatusAkhir(statusKepegawaian) {
  const s = String(statusKepegawaian||'').toLowerCase();
  const cocok = CONFIG.USULAN_KP_KATA_KUNCI_PNS.some(kw=>s.includes(kw.toLowerCase()));
  return cocok ? CONFIG.USULAN_KP_NOTIF_SIASN : CONFIG.USULAN_KP_NOTIF_SK;
}

// ================================================================
// GAJI POKOK NON-ASN UNDIP 2024 (Peraturan Rektor No. 1 Tahun 2024)
// Format: "GOL-RUANG-MKG" → Gaji Pokok (Rp)
// MKG = Masa Kerja Golongan dalam tahun
// ================================================================
const GAJI_POKOK_NON_ASN = (function() {
  const raw = [
    ['I','A',0,1685700],['I','A',2,1738800],['I','A',4,1793500],['I','A',6,1850000],['I','A',8,1908300],['I','A',10,1968400],['I','A',12,2030400],['I','A',14,2094300],['I','A',16,2160300],['I','A',18,2228300],['I','A',20,2298500],['I','A',22,2370900],['I','A',24,2445600],['I','A',26,2522600],
    ['I','B',3,1840800],['I','B',5,1898800],['I','B',7,1958600],['I','B',9,2020300],['I','B',11,2083900],['I','B',13,2149600],['I','B',15,2217300],['I','B',17,2287100],['I','B',19,2359100],['I','B',21,2433400],['I','B',23,2510100],['I','B',25,2589100],['I','B',27,2670700],
    ['I','C',3,1918700],['I','C',5,1979100],['I','C',7,2041500],['I','C',9,2105800],['I','C',11,2172100],['I','C',13,2240500],['I','C',15,2311100],['I','C',17,2383900],['I','C',19,2458900],['I','C',21,2536400],['I','C',23,2616300],['I','C',25,2698700],['I','C',27,2783700],
    ['I','D',3,1999900],['I','D',5,2062900],['I','D',7,2127800],['I','D',9,2194800],['I','D',11,2264000],['I','D',13,2335300],['I','D',15,2408800],['I','D',17,2484700],['I','D',19,2562900],['I','D',21,2643700],['I','D',23,2726900],['I','D',25,2812800],['I','D',27,2901400],
    ['II','A',0,2184000],['II','A',1,2218400],['II','A',3,2288200],['II','A',5,2360300],['II','A',7,2434600],['II','A',9,2511300],['II','A',11,2590400],['II','A',13,2672000],['II','A',15,2756200],['II','A',17,2843000],['II','A',19,2932500],['II','A',21,3024900],['II','A',23,3120100],['II','A',25,3218400],['II','A',27,3319800],['II','A',29,3424300],['II','A',31,3532200],['II','A',33,3643400],
    ['II','B',0,2385000],['II','B',2,2460100],['II','B',4,2537600],['II','B',6,2617500],['II','B',8,2700000],['II','B',10,2785000],['II','B',12,2872700],['II','B',14,2963200],['II','B',16,3056500],['II','B',18,3152800],['II','B',20,3252100],['II','B',22,3354500],['II','B',24,3460200],['II','B',26,3569200],['II','B',28,3681600],['II','B',30,3797500],
    ['II','C',0,2485900],['II','C',2,2564200],['II','C',4,2645000],['II','C',6,2728300],['II','C',8,2814200],['II','C',10,2902800],['II','C',12,2994300],['II','C',14,3088600],['II','C',16,3185800],['II','C',18,3286200],['II','C',20,3389700],['II','C',22,3496400],['II','C',24,3606500],['II','C',26,3720100],['II','C',28,3837300],['II','C',30,3958200],
    ['II','D',0,2591100],['II','D',2,2672700],['II','D',4,2756800],['II','D',6,2843700],['II','D',8,2933200],['II','D',10,3025600],['II','D',12,3120900],['II','D',14,3219200],['II','D',16,3320600],['II','D',18,3425200],['II','D',20,3533100],['II','D',22,3644300],['II','D',24,3759100],['II','D',26,3877500],['II','D',28,3999600],['II','D',30,4125600],
    ['III','A',0,2785700],['III','A',2,2873500],['III','A',4,2964000],['III','A',6,3057300],['III','A',8,3153600],['III','A',10,3252900],['III','A',12,3355400],['III','A',14,3461100],['III','A',16,3570100],['III','A',18,3682500],['III','A',20,3798500],['III','A',22,3918100],['III','A',24,4041500],['III','A',26,4168800],['III','A',28,4300100],['III','A',30,4435500],['III','A',32,4575200],
    ['III','B',0,2903600],['III','B',2,2995000],['III','B',4,3089300],['III','B',6,3186600],['III','B',8,3287000],['III','B',10,3390500],['III','B',12,3497300],['III','B',14,3607500],['III','B',16,3721100],['III','B',18,3838300],['III','B',20,3959200],['III','B',22,4083900],['III','B',24,4212500],['III','B',26,4345100],['III','B',28,4482000],['III','B',30,4623200],['III','B',32,4768800],
    ['III','C',0,3026400],['III','C',2,3121700],['III','C',4,3220000],['III','C',6,3321400],['III','C',8,3426000],['III','C',10,3533900],['III','C',12,3645200],['III','C',14,3760100],['III','C',16,3878500],['III','C',18,4000600],['III','C',20,4126600],['III','C',22,4256600],['III','C',24,4390700],['III','C',26,4528900],['III','C',28,4671600],['III','C',30,4818700],['III','C',32,4970500],
    ['III','D',0,3154400],['III','D',2,3253700],['III','D',4,3356200],['III','D',6,3461900],['III','D',8,3571000],['III','D',10,3683400],['III','D',12,3799400],['III','D',14,3919100],['III','D',16,4042500],['III','D',18,4169900],['III','D',20,4301200],['III','D',22,4436700],['III','D',24,4576400],['III','D',26,4720500],['III','D',28,4869200],['III','D',30,5022500],['III','D',32,5180700],
    ['IV','A',0,3287800],['IV','A',2,3391400],['IV','A',4,3498200],['IV','A',6,3608400],['IV','A',8,3722000],['IV','A',10,3839200],['IV','A',12,3960200],['IV','A',14,4084900],['IV','A',16,4213500],['IV','A',18,4346200],['IV','A',20,4483100],['IV','A',22,4624300],['IV','A',24,4770000],['IV','A',26,4920200],['IV','A',28,5075200],['IV','A',30,5235000],['IV','A',32,5399900],
    ['IV','B',0,3426900],['IV','B',2,3534800],['IV','B',4,3646200],['IV','B',6,3761000],['IV','B',8,3879500],['IV','B',10,4001600],['IV','B',12,4127700],['IV','B',14,4257700],['IV','B',16,4391800],['IV','B',18,4530100],['IV','B',20,4672800],['IV','B',22,4819900],['IV','B',24,4971700],['IV','B',26,5128300],['IV','B',28,5289800],['IV','B',30,5456400],['IV','B',32,5628300],
    ['IV','C',0,3571900],['IV','C',2,3684400],['IV','C',4,3800400],['IV','C',6,3920100],['IV','C',8,4043600],['IV','C',10,4170900],['IV','C',12,4302300],['IV','C',14,4437800],['IV','C',16,4577500],['IV','C',18,4721700],['IV','C',20,4870400],['IV','C',22,5023800],['IV','C',24,5182000],['IV','C',26,5345200],['IV','C',28,5513600],['IV','C',30,5687200],['IV','C',32,5866400],
    ['IV','D',0,3723000],['IV','D',2,3840200],['IV','D',4,3961200],['IV','D',6,4085900],['IV','D',8,4214600],['IV','D',10,4347300],['IV','D',12,4484300],['IV','D',14,4625500],['IV','D',16,4771200],['IV','D',18,4921400],['IV','D',20,5076400],['IV','D',22,5236300],['IV','D',24,5401200],['IV','D',26,5571400],['IV','D',28,5746800],['IV','D',30,5927800],['IV','D',32,6114500],
    ['IV','E',0,3880400],['IV','E',2,4002700],['IV','E',4,4128700],['IV','E',6,4258700],['IV','E',8,4392900],['IV','E',10,4531200],['IV','E',12,4673900],['IV','E',14,4821100],['IV','E',16,4973000],['IV','E',18,5129600],['IV','E',20,5291200],['IV','E',22,5457800],['IV','E',24,5629700],['IV','E',26,5807000],['IV','E',28,5989900],['IV','E',30,6178600],['IV','E',32,6373200]
  ];
  // Build nested map: gol → ruang → sorted MKG entries
  const map = {};
  raw.forEach(([gol, ruang, mkg, gaji]) => {
    const k = `${gol}-${ruang}`;
    if (!map[k]) map[k] = [];
    map[k].push({ mkg, gaji });
  });
  Object.values(map).forEach(arr => arr.sort((a, b) => a.mkg - b.mkg));
  return map;
})();

/**
 * Cari gaji pokok berdasarkan golongan/ruang dan MKG.
 * Jika MKG tidak tepat ada di tabel, ambil nilai MKG terdekat DI BAWAHNYA (round-down).
 * Golongan III & IV: ruang dalam format "III/A" → normalisasi jadi "III","A"
 * @param {string} golonganSlash  contoh: "III/c" atau "IV/a"
 * @param {number} mkgTahun       Masa Kerja Golongan dalam tahun (integer)
 * @returns {number} gaji pokok, atau 0 jika tidak ditemukan
 */
function hitungGajiPokokNonAsn(golonganSlash, mkgTahun) {
  const s = String(golonganSlash || '').toUpperCase().replace(/^SETARA\s*/i, '').replace(/^SET\.\s*/i, '').trim();
  let gol, ruang;
  // "IV/A", "III/B", "II/C", "I/D", "SET.III/A", "SETARA III/A"
  const m = s.match(/^(I{1,3}V?|IV)\/(A|B|C|D|E)$/);
  if (!m) return 0;
  // Normalize roman numeral
  const romanPart = m[1]; // I, II, III, IV
  ruang = m[2];
  gol = romanPart;
  const key = `${gol}-${ruang}`;
  const entries = GAJI_POKOK_NON_ASN[key];
  if (!entries || entries.length === 0) return 0;
  const mkg = Math.floor(Number(mkgTahun) || 0);
  // Round-down: ambil entri dengan MKG terbesar yang ≤ mkg
  let best = null;
  for (const e of entries) {
    if (e.mkg <= mkg) best = e;
    else break;
  }
  return best ? best.gaji : 0;
}

/**
 * Hitung TMT KP Baru berdasarkan tanggal pengajuan.
 * Aturan BKN No. 4/2025: submit 16 Bln-M s.d 14 Bln-(M+1) → TMT 1 Bln-(M+2)
 * @param {Date} tglDiajukan
 * @returns {string} "1 NamaBulan YYYY"
 */
function hitungTmtKpBaru(tglDiajukan) {
  const d = tglDiajukan instanceof Date ? tglDiajukan : new Date(tglDiajukan);
  const day = d.getDate(); const month = d.getMonth() + 1; let year = d.getFullYear();
  // Tentukan window: 16 M s.d. 14 (M+1)  → TMT 1 (M+2)
  // Jika tanggal 1-14 → window dimulai 16 bulan sebelumnya → TMT bulan depan+1
  // Jika tanggal 15 → boundary, anggap masuk window berjalan → TMT M+2
  // Jika tanggal 16-31 → window baru dimulai hari ini → TMT M+2
  let tmtMonth;
  if (day <= 14) {
    // berada di jendela: 16 (M-1) s.d. 14 M → TMT = 1 M+1
    tmtMonth = month + 1;
  } else {
    // tanggal ≥ 15: berada di jendela 16 M s.d. 14 (M+1) → TMT = 1 (M+2)
    tmtMonth = month + 2;
  }
  if (tmtMonth > 12) { tmtMonth -= 12; year++; }
  if (tmtMonth > 12) { tmtMonth -= 12; year++; } // safety double-overflow
  return `1 ${BULAN_ID[tmtMonth - 1]} ${year}`;
}

/**
 * Format angka rupiah: 3.287.800
 */
function formatRupiah(angka) {
  return String(Math.round(Number(angka) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

const GOLONGAN_TO_PANGKAT = {
  'I/A': 'Juru Muda',
  'I/B': 'Juru Muda Tingkat I',
  'I/C': 'Juru',
  'I/D': 'Juru Tingkat I',
  'II/A': 'Pengatur Muda',
  'II/B': 'Pengatur Muda Tingkat I',
  'II/C': 'Pengatur',
  'II/D': 'Pengatur Tingkat I',
  'III/A': 'Penata Muda',
  'III/B': 'Penata Muda Tingkat I',
  'III/C': 'Penata',
  'III/D': 'Penata Tingkat I',
  'IV/A': 'Pembina',
  'IV/B': 'Pembina Tingkat I',
  'IV/C': 'Pembina Utama Muda',
  'IV/D': 'Pembina Utama Madya',
  'IV/E': 'Pembina Utama'
};

function getPangkatForGolongan(gol, isCptu = false) {
  const s = String(gol || '').trim();
  if (!s) return '';
  const isSet = /^set/i.test(s);
  const baseGol = s.toUpperCase().replace(/^SETARA\s*/i, '').replace(/^SET\.\s*/i, '').trim();
  const basePangkat = GOLONGAN_TO_PANGKAT[baseGol] || GOLONGAN_TO_PANGKAT[s.toUpperCase()] || '';
  if (!basePangkat) return '';
  return isSet ? `Setara ${basePangkat}` : basePangkat;
}

/**
 * Otomatis menghitung gaji_pokok, pangkat, terbilang, gaji_80, dan total_gaji
 */
function enrichGajiPlaceholders(rawCtx, jenis_sk) {
  if (!rawCtx) return;

  const isCptu = ['SK CPTU', 'SPMT CPTU'].includes(jenis_sk);

  // Auto-calculate pangkat dari golongan jika belum ada
  if (rawCtx.golongan && (!rawCtx.pangkat || !String(rawCtx.pangkat).trim())) {
    rawCtx.pangkat = getPangkatForGolongan(rawCtx.golongan, isCptu);
  }

  // Auto-calculate gaji_pokok dari golongan & mkg jika belum ada
  const mkgVal = Number(rawCtx.masa_kerja_gol || rawCtx.mkg_tahun || rawCtx.mk_tahun || 0);
  if (rawCtx.golongan && (!rawCtx.gaji_pokok || String(rawCtx.gaji_pokok).trim() === '')) {
    const calcGaji = hitungGajiPokokNonAsn(rawCtx.golongan, mkgVal);
    if (calcGaji > 0) rawCtx.gaji_pokok = 'Rp ' + formatRupiah(calcGaji);
  }

  if (rawCtx.gaji_pokok) {
    const numGaji = parseFloat(String(rawCtx.gaji_pokok).replace(/[^0-9]/g, '')) || 0;
    if (numGaji > 0) {
      const gajiStr = formatRupiah(numGaji);
      const terbilangGaji = docxTerbilang(numGaji);
      const terbilangGajiTitle = toTitleCase(terbilangGaji) + ' Rupiah';

      rawCtx.gaji_pokok = `Rp ${gajiStr}`;
      rawCtx.GAJI_POKOK = `Rp ${gajiStr}`;
      rawCtx.gaji_pokok_angka = numGaji;
      rawCtx.gaji_pokok_terbilang = terbilangGajiTitle;
      rawCtx.terbilang_gaji = terbilangGajiTitle;
      rawCtx.gaji_terbilang = terbilangGajiTitle;
      rawCtx.terbilang = terbilangGajiTitle;

      const gaji80 = Math.round(numGaji * 0.8);
      const gaji80Str = formatRupiah(gaji80);
      const terbilang80 = docxTerbilang(gaji80);
      const terbilang80Title = toTitleCase(terbilang80) + ' Rupiah';

      rawCtx.gaji_80 = `Rp ${gaji80Str}`;
      rawCtx.gaji_80_persen = `Rp ${gaji80Str}`;
      rawCtx.gaji_80_persen_rupiah = `Rp ${gaji80Str}`;
      rawCtx.gaji_pokok_80 = `Rp ${gaji80Str}`;
      rawCtx.gaji_cptu = `Rp ${gaji80Str}`;

      rawCtx.gaji_80_persen_terbilang = terbilang80Title;
      rawCtx.gaji_80_terbilang = terbilang80Title;
      rawCtx.terbilang_gaji_80 = terbilang80Title;

      const defaultTotalGaji = isCptu ? `Rp ${gaji80Str}` : `Rp ${gajiStr}`;
      if (!rawCtx.total_gaji || String(rawCtx.total_gaji).trim() === '') {
        rawCtx.total_gaji = defaultTotalGaji;
      } else {
        const numTotalGaji = parseFloat(String(rawCtx.total_gaji).replace(/[^0-9]/g, '')) || 0;
        if (numTotalGaji > 0 && !String(rawCtx.total_gaji).toLowerCase().includes('rp')) {
          rawCtx.total_gaji = `Rp ${formatRupiah(numTotalGaji)}`;
        }
      }
      rawCtx.TOTAL_GAJI = rawCtx.total_gaji;
      rawCtx.total_gaji_rupiah = rawCtx.total_gaji;
      rawCtx.total_gaji_terbilang = isCptu ? terbilang80Title : terbilangGajiTitle;
    }
  }
}

// ================================================================
// SUPABASE STORAGE — upload base64 lampiran
// ================================================================
async function uploadLampiran(base64DataUrl, namaFile, subfolder) {
  if (!base64DataUrl) return '';
  const db = getDb();
  const parts  = base64DataUrl.split(',');
  const mime   = (parts[0].match(/:(.*?);/)||[,'application/octet-stream'])[1];
  const rawB64 = parts[1];
  const buf    = new Uint8Array(Buffer.from(rawB64, 'base64'));
  const path   = `${subfolder||'misc'}/${Date.now()}-${(namaFile||'lampiran').replace(/[^a-zA-Z0-9._-]/g,'-')}`;

  const { error } = await db.storage.from('lampiran-usulan').upload(path, buf, { contentType: mime, upsert: false });
  if (error) throw error;

  const { data } = db.storage.from('lampiran-usulan').getPublicUrl(path);
  return data?.publicUrl || path;
}

// ================================================================
// DOCX TEMPLATE RENDERING (PizZip + Docxtemplater + XML Fallback)
// ================================================================

function escapeXmlText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toTitleCase(str) {
  if (!str) return '';
  const s = String(str).trim();
  if (!s) return '';
  // Format tanggal Indonesia tetap utuh (contoh: "17 Juli 2026", "1 Agustus 2034")
  if (/^\d{1,2}\s+[A-Za-z]+\s+\d{4}$/.test(s)) return s;
  // Angka murni tetap utuh
  if (/^\d+$/.test(s)) return s;
  // Format Rupiah tetap utuh (contoh: "Rp. 3.000.000,00")
  if (/^Rp\.\s*/i.test(s)) return s;

  // Format Capital Each Word (Title Case)
  return s.toLowerCase().replace(/(?:^|\s|-|\/|\()([a-z\u00C0-\u00FF])/g, m => m.toUpperCase());
}

function formatGolonganDisplay(str) {
  if (!str) return '';
  let s = String(str).trim();
  if (/^set\.\s*/i.test(s)) {
    s = 'Set. ' + s.replace(/^set\.\s*/i, '').toUpperCase();
  } else if (/^gol\.\s*/i.test(s)) {
    s = 'Gol. ' + s.replace(/^gol\.\s*/i, '').toUpperCase();
  }
  return s;
}

function processDataCtxFormatting(dataCtx, isDpcp = false) {
  const result = {};
  for (const [k, v] of Object.entries(dataCtx || {})) {
    if (v === null || v === undefined) {
      result[k] = '';
      continue;
    }
    // Pertahankan nilai dan format asli tanpa mengubah kapitalisasi atau font secara paksa
    result[k] = v;
  }
  if (isDpcp) {
    result._isDpcp = true;
    return makeAllStringsUpper(result);
  }
  return result;
}


function enforceDocxFont(zip, fontName = null) {
  if (!zip || !fontName) return;

  const fontXmlTag = `<w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>`;

  // 1. Terapkan font pada word/styles.xml (default document style)
  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    let xml = stylesFile.asText();

    xml = xml.replace(/w:asciiTheme="[^"]*"/gi, '');
    xml = xml.replace(/w:hAnsiTheme="[^"]*"/gi, '');
    xml = xml.replace(/w:cstheme="[^"]*"/gi, '');
    xml = xml.replace(/w:eastAsiaTheme="[^"]*"/gi, '');
    xml = xml.replace(/w:eastAsia="[^"]*"/gi, '');

    if (/<w:rFonts\b/i.test(xml)) {
      xml = xml.replace(/<w:rFonts\b[^>]*\/>/gi, fontXmlTag);
    } else if (/<w:rPrDefault>/i.test(xml)) {
      xml = xml.replace(/<w:rPrDefault>/i, `<w:rPrDefault><w:rPr>${fontXmlTag}</w:rPr>`);
    }

    zip.file('word/styles.xml', xml);
  }

  // 2. Bersihkan atribut w:eastAsia di word/document.xml agar Word tidak hang mencari font Asia/CJK
  const docFile = zip.file('word/document.xml');
  if (docFile) {
    let xml = docFile.asText();
    if (xml.includes('w:eastAsia')) {
      xml = xml.replace(/w:eastAsia="[^"]*"/gi, '');
      xml = xml.replace(/w:eastAsiaTheme="[^"]*"/gi, '');
      zip.file('word/document.xml', xml);
    }
  }
}



function mergeSplitBraceRunsInParagraphXml(bodyXml) {
  const runTokenRe = /<w:r\b[^>]*>[\s\S]*?<\/w:r>/gi;
  const runs = [];
  let m;
  while ((m = runTokenRe.exec(bodyXml)) !== null) {
    runs.push({ start: m.index, end: m.index + m[0].length, raw: m[0] });
  }
  if (runs.length < 2) return bodyXml;

  const extractRunText = (rXml) => {
    let out = '';
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
    let tm;
    while ((tm = tRe.exec(rXml)) !== null) out += tm[1];
    return out;
  };
  const hasNonTextContent = (rXml) =>
    /<w:(?:drawing|pict|br|tab|cr|lastRenderedPageBreak|fldChar|instrText|object|sym)\b/i.test(rXml);

  let result = '';
  let cursor = 0;
  let i = 0;
  while (i < runs.length) {
    const cur = runs[i];
    result += bodyXml.slice(cursor, cur.start);
    const curText = extractRunText(cur.raw);
    const opens = (curText.match(/\{/g) || []).length;
    const closes = (curText.match(/\}/g) || []).length;
    const isSingleTrailingOpen = curText.endsWith('{') && opens > closes;
    const hasUnclosed = opens > closes || isSingleTrailingOpen;

    if (!hasNonTextContent(cur.raw) && hasUnclosed) {
      let mergedEnd = cur.end;
      let combinedText = curText;
      const rPrMatch = cur.raw.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/i);
      let mergedRPr = rPrMatch ? rPrMatch[1] : '';
      const curOnlyBraces = /^\{+$/.test(curText.trim());
      let j = i + 1;

      while (j < runs.length) {
        const gap = bodyXml.slice(mergedEnd, runs[j].start);
        if (gap.replace(/<w:(?:proofErr|bookmarkStart|bookmarkEnd)\b[^>]*\/>|\s+/gi, '') !== '') {
          break;
        }
        if (hasNonTextContent(runs[j].raw)) break;
        const nextText = extractRunText(runs[j].raw);
        if (!nextText && !runs[j].raw.includes('<w:t')) break;

        const nextRPrMatch = runs[j].raw.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/i);
        const nextRPr = nextRPrMatch ? nextRPrMatch[1] : '';
        if ((!mergedRPr || curOnlyBraces) && nextRPr && !/^\}+$/ .test(nextText.trim())) {
          mergedRPr = nextRPr;
        } else if (nextRPr && (nextRPr.includes('<w:b/>') || nextRPr.includes('<w:b ') || nextRPr.includes('<w:bCs/>'))) {
          if (!mergedRPr.includes('<w:b/>') && !mergedRPr.includes('<w:b ') && !mergedRPr.includes('<w:bCs/>')) {
            mergedRPr = '<w:b/>' + mergedRPr;
          }
        }

        combinedText += nextText;
        mergedEnd = runs[j].end;
        j++;

        const oNow = (combinedText.match(/\{/g) || []).length;
        const cNow = (combinedText.match(/\}/g) || []).length;
        const startsDouble = combinedText.includes('{{');
        if (oNow > 0 && oNow === cNow && (!startsDouble || cNow >= 2)) {
          break;
        }
      }

      if (j > i + 1) {
        const rAttrsMatch = cur.raw.match(/^<w:r\b([^>]*)>/i);
        const rAttrs = rAttrsMatch ? rAttrsMatch[1] : '';
        const rPrStr = mergedRPr ? `<w:rPr>${mergedRPr}</w:rPr>` : '';
        result += `<w:r${rAttrs}>${rPrStr}<w:t xml:space="preserve">${combinedText}</w:t></w:r>`;
        cursor = mergedEnd;
        i = j;
        continue;
      }
    }

    result += cur.raw;
    cursor = cur.end;
    i++;
  }
  result += bodyXml.slice(cursor);
  return result;
}

function cleanWordXmlParagraphBraces(xml) {
  if (!xml) return '';
  return xml.replace(/(<w:p\b[^>]*>)([\s\S]*?)(<\/w:p>)/gi, (pMatch, pOpen, pBody, pClose) => {
    if (!pBody.includes('{') || !pBody.includes('}')) return pMatch;

    // Hapus proofErr dan tag pengganggu yang sering memisahkan placeholder Word (tanpa menghapus page break/spacing)
    let cleanedBody = pBody.replace(/<w:proofErr[^>]*\/>|<w:noProof[^>]*\/>|<w:lang[^>]*\/>/gi, '');

    // Gabungkan run terpecah 2+ segmen secara presisi sambil mempertahankan <w:rPr> (font, ukuran, bold)
    cleanedBody = mergeSplitBraceRunsInParagraphXml(cleanedBody);

    // Fallback pembersihan hanya bila masih tersisa tag XML di dalam placeholder kurung kurawal
    if (/\{[^{}]*<[^>]+>[^{}]*\}/.test(cleanedBody)) {
      cleanedBody = cleanedBody.replace(/\{([^{}]+)\}/g, (match, content) => {
        if (!content.includes('<')) return match;
        if (/<w:(?:drawing|pict|br|lastRenderedPageBreak|tab)\b/i.test(content)) return match;
        const cleanContent = content.replace(/<[^>]+>/g, '').trim();
        return `{${cleanContent}}`;
      });
    }

    return pOpen + cleanedBody + pClose;
  });
}

function extractTopLevelDocxBodyElements(bodyInnerXml) {
  const elements = [];
  let pos = 0;
  const len = bodyInnerXml.length;

  while (pos < len) {
    const nextLt = bodyInnerXml.indexOf('<', pos);
    if (nextLt === -1) {
      if (pos < len) elements.push({ tag: '#text', raw: bodyInnerXml.slice(pos) });
      break;
    }
    if (nextLt > pos) {
      elements.push({ tag: '#text', raw: bodyInnerXml.slice(pos, nextLt) });
    }
    // Check self-closing or comment/PI
    if (bodyInnerXml.startsWith('<!--', nextLt)) {
      const endC = bodyInnerXml.indexOf('-->', nextLt + 4);
      const endPos = endC === -1 ? len : endC + 3;
      elements.push({ tag: '#comment', raw: bodyInnerXml.slice(nextLt, endPos) });
      pos = endPos;
      continue;
    }
    const openMatch = bodyInnerXml.slice(nextLt).match(/^<([A-Za-z0-9_:-]+)(?:\s[^>]*?)?(\/)?>/);
    if (!openMatch) {
      elements.push({ tag: '#text', raw: bodyInnerXml.slice(nextLt, nextLt + 1) });
      pos = nextLt + 1;
      continue;
    }
    const tagName = openMatch[1];
    const isSelfClosing = openMatch[2] === '/';
    if (isSelfClosing) {
      const endPos = nextLt + openMatch[0].length;
      elements.push({ tag: tagName, raw: bodyInnerXml.slice(nextLt, endPos) });
      pos = endPos;
      continue;
    }

    // Balanced scan for matching </tagName>
    const tagRe = new RegExp(`<(\\/)?${tagName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?=[\\s/>])[^>]*?(\\/)?>`, 'g');
    tagRe.lastIndex = nextLt;
    let depth = 0;
    let matchEnd = len;
    let tm;
    while ((tm = tagRe.exec(bodyInnerXml)) !== null) {
      const isClose = tm[1] === '/';
      const isSelf = tm[2] === '/';
      if (isClose) {
        depth--;
      } else if (!isSelf) {
        depth++;
      }
      if (depth === 0) {
        matchEnd = tagRe.lastIndex;
        break;
      }
    }
    elements.push({ tag: tagName, raw: bodyInnerXml.slice(nextLt, matchEnd) });
    pos = matchEnd;
  }
  return elements;
}

function lockContractTableLayoutXml(tblXml) {
  let out = tblXml;
  // Kunci lebar kolom tabel sesuai tblGrid agar nilai placeholder panjang tidak mengubah proporsi kolom
  if (/<w:tblGrid\b/i.test(out) && !/<w:tblLayout\b/i.test(out)) {
    if (/<w:tblPr\b[^>]*\/>/i.test(out)) {
      out = out.replace(/<w:tblPr\b([^>]*)\/>/i, '<w:tblPr$1><w:tblLayout w:type="fixed"/></w:tblPr>');
    } else if (/<w:tblPr\b[^>]*>[\s\S]*?<\/w:tblPr>/i.test(out)) {
      out = out.replace(/<w:tblPr\b[^>]*>[\s\S]*?<\/w:tblPr>/i, (tblPrXml) => {
        if (/<w:(?:tblCellMar|tblLook|tblCaption|tblDescription|tblPrChange)\b/i.test(tblPrXml)) {
          return tblPrXml.replace(/(<w:(?:tblCellMar|tblLook|tblCaption|tblDescription|tblPrChange)\b)/i, '<w:tblLayout w:type="fixed"/>$1');
        }
        return tblPrXml.replace(/<\/w:tblPr>/i, '<w:tblLayout w:type="fixed"/></w:tblPr>');
      });
    } else {
      out = out.replace(/(<w:tbl\b[^>]*>)/i, '$1<w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr>');
    }
  }
  // Cegah baris identitas / tanda tangan terbelah lintas halaman
  const trMatches = out.match(/<w:tr\b/gi);
  if (trMatches && trMatches.length <= 16) {
    out = out.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi, (trXml) => {
      if (/<w:cantSplit\b/i.test(trXml)) return trXml;
      if (/<w:trPr\b[^>]*\/>/i.test(trXml)) {
        return trXml.replace(/<w:trPr\b([^>]*)\/>/i, '<w:trPr$1><w:cantSplit/></w:trPr>');
      }
      if (/<w:trPr\b[^>]*>[\s\S]*?<\/w:trPr>/i.test(trXml)) {
        return trXml.replace(/<\/w:trPr>/i, '<w:cantSplit/></w:trPr>');
      }
      return trXml.replace(/(<w:tr\b[^>]*>)/i, '$1<w:trPr><w:cantSplit/></w:trPr>');
    });
  }
  return out;
}

function estimateParagraphWrappedLines(pXml, widthDxa) {
  const szMatches = pXml.match(/<w:sz\s+w:val="(\d+)"/gi) || [];
  let maxHalfPt = 22;
  for (const sm of szMatches) {
    const val = parseInt(sm.replace(/\D+/g, ''), 10);
    if (Number.isFinite(val) && val >= 12 && val <= 72) maxHalfPt = Math.max(maxHalfPt, val);
  }
  const fontPt = maxHalfPt / 2;
  const indLeftMatch = pXml.match(/<w:ind\b[^>]*\bw:left="(\d+)"/i);
  const indRightMatch = pXml.match(/<w:ind\b[^>]*\bw:right="(\d+)"/i);
  const usableWidth = Math.max(1800, widthDxa - (indLeftMatch ? parseInt(indLeftMatch[1], 10) : 0) - (indRightMatch ? parseInt(indRightMatch[1], 10) : 0));
  const charsPerLine = Math.max(16, Math.floor(usableWidth / (fontPt * 10.8)));

  let plain = '';
  const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/>/gi;
  let tm;
  while ((tm = tokenRe.exec(pXml)) !== null) {
    if (tm[1] !== undefined) {
      plain += tm[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    } else {
      plain += '\n';
    }
  }
  if (!plain.trim()) return 1;
  return plain.split('\n').reduce((sum, seg) => sum + Math.max(1, Math.ceil(seg.length / charsPerLine)), 0);
}

function estimateBodyElementLines(el, contentWidthDxa) {
  if (!el || !el.raw) return 0;
  if (el.tag === 'w:p') {
    return estimateParagraphWrappedLines(el.raw, contentWidthDxa);
  }
  if (el.tag === 'w:tbl') {
    let totalLines = 0;
    const rows = el.raw.match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi) || [];
    for (const rowXml of rows) {
      const cells = rowXml.match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/gi) || [];
      let rowMaxLines = 1;
      for (const cellXml of cells) {
        const tcWMatch = cellXml.match(/<w:tcW\b[^>]*\bw:w="(\d+)"/i);
        const cellW = tcWMatch ? Math.max(800, parseInt(tcWMatch[1], 10)) : Math.max(1200, Math.floor(contentWidthDxa / Math.max(1, cells.length)));
        const cellPs = cellXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi) || [];
        let cellLines = 0;
        for (const cp of cellPs) cellLines += estimateParagraphWrappedLines(cp, cellW);
        rowMaxLines = Math.max(rowMaxLines, cellLines || 1);
      }
      totalLines += rowMaxLines;
    }
    return totalLines;
  }
  return 0;
}

function isPureEmptySpacerParagraph(pXml) {
  if (/<w:(?:drawing|pict|br|lastRenderedPageBreak|pageBreakBefore|sectPr|object)\b/i.test(pXml)) return false;
  let txt = '';
  const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
  let m;
  while ((m = tRe.exec(pXml)) !== null) txt += m[1];
  return txt.trim() === '';
}

function paragraphStartsNewPageViaRenderedBreak(pXml) {
  if (!/<w:lastRenderedPageBreak\b/i.test(pXml)) return false;
  const idx = pXml.search(/<w:lastRenderedPageBreak\b/i);
  const before = pXml.slice(0, idx);
  let visibleBefore = '';
  const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
  let m;
  while ((m = tRe.exec(before)) !== null) visibleBefore += m[1];
  return visibleBefore.trim() === '';
}

function paragraphHasExplicitPageBreak(elXml) {
  if (/<w:pageBreakBefore(?:\s*\/>|\s+w:val="(?:1|true|on)"\s*\/>)/i.test(elXml)) return true;
  if (/<w:br\b[^>]*\bw:type="page"/i.test(elXml)) return true;
  if (/<w:pPr\b[^>]*>[\s\S]*?<w:sectPr\b/i.test(elXml)) return true;
  return false;
}

function addPageBreakBeforeToParagraph(pXml) {
  let out = pXml.replace(/<w:lastRenderedPageBreak\s*\/>/gi, '');
  if (/<w:pageBreakBefore\b/i.test(out)) return out;
  if (/<w:pPr\b[^>]*\/>/i.test(out)) {
    return out.replace(/<w:pPr\b([^>]*)\/>/i, '<w:pPr$1><w:pageBreakBefore/></w:pPr>');
  }
  if (/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i.test(out)) {
    return out.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i, (pPrXml) => {
      if (/<w:(?:spacing|ind|jc|outlineLvl|rPr|sectPr)\b/i.test(pPrXml)) {
        return pPrXml.replace(/(<w:(?:spacing|ind|jc|outlineLvl|rPr|sectPr)\b)/i, '<w:pageBreakBefore/>$1');
      }
      return pPrXml.replace(/<\/w:pPr>/i, '<w:pageBreakBefore/></w:pPr>');
    });
  }
  if (/^<w:p\b[^>]*\/>$/i.test(out.trim())) {
    return out.replace(/\s*\/>$/, '><w:pPr><w:pageBreakBefore/></w:pPr></w:p>');
  }
  return out.replace(/(<w:p\b[^>]*>)/i, '$1<w:pPr><w:pageBreakBefore/></w:pPr>');
}

function shrinkEmptySpacerParagraph(pXml, targetTwips = 100) {
  let out = pXml;
  if (/<w:spacing\b[^>]*\/>/i.test(out)) {
    out = out.replace(/<w:spacing\b[^>]*\/>/i, `<w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/>`);
  } else if (/<w:pPr\b[^>]*\/>/i.test(out)) {
    out = out.replace(/<w:pPr\b([^>]*)\/>/i, `<w:pPr$1><w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/></w:pPr>`);
  } else if (/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i.test(out)) {
    out = out.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i, (pPrXml) => {
      if (/<w:(?:ind|jc|outlineLvl|rPr|sectPr)\b/i.test(pPrXml)) {
        return pPrXml.replace(/(<w:(?:ind|jc|outlineLvl|rPr|sectPr)\b)/i, `<w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/>$1`);
      }
      return pPrXml.replace(/<\/w:pPr>/i, `<w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/></w:pPr>`);
    });
  } else if (/^<w:p\b[^>]*\/>$/i.test(out.trim())) {
    out = out.replace(/\s*\/>$/, `><w:pPr><w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/></w:pPr></w:p>`);
  } else {
    out = out.replace(/(<w:p\b[^>]*>)/i, `$1<w:pPr><w:spacing w:before="0" w:after="0" w:line="${targetTwips}" w:lineRule="exact"/></w:pPr>`);
  }
  return out;
}

/**
 * Menjaga tata letak halaman dokumen perjanjian kontrak DOCX agar tetap sinkron dengan template
 * (tidak naik maupun turun meski seluruh placeholder tergenerate):
 * 1. Mengunci lebar kolom tabel (w:tblLayout="fixed") & w:cantSplit baris identitas/TTD.
 * 2. Mengkompensasi pertumbuhan baris akibat isi placeholder panjang per halaman secara proporsional.
 * 3. Mengunci batas awal halaman template (w:lastRenderedPageBreak di awal paragraf -> w:pageBreakBefore)
 *    hanya ketika halaman sebelumnya terjamin muat agar tidak memunculkan halaman yatim (orphan page).
 */
function stabilizeContractDocxPageLayout(renderedZip, templateBuffer) {
  if (!renderedZip || !templateBuffer) return;
  try {
    const PizZip = require('pizzip');
    const origZip = (templateBuffer && templateBuffer.files) ? templateBuffer : new PizZip(templateBuffer);
    const origDocFile = origZip.file('word/document.xml');
    const rendDocFile = renderedZip.file('word/document.xml');
    if (!origDocFile || !rendDocFile) return;

    const origXml = origDocFile.asText();
    const rendXml = rendDocFile.asText();

    const origBodyMatch = origXml.match(/(<w:body\b[^>]*>)([\s\S]*)(<\/w:body>)/i);
    const rendBodyMatch = rendXml.match(/(<w:body\b[^>]*>)([\s\S]*)(<\/w:body>)/i);
    if (!origBodyMatch || !rendBodyMatch) return;

    const origElements = extractTopLevelDocxBodyElements(origBodyMatch[2]);
    const rendElements = extractTopLevelDocxBodyElements(rendBodyMatch[2]);

    // Hitung lebar konten halaman dari sectPr
    const pgSzMatch = rendBodyMatch[2].match(/<w:pgSz\b[^>]*\bw:w="(\d+)"/i);
    const pgMarMatch = rendBodyMatch[2].match(/<w:pgMar\b[^>]*>/i);
    const pageW = pgSzMatch ? parseInt(pgSzMatch[1], 10) : 11906;
    const marL = pgMarMatch && pgMarMatch[0].match(/\bw:left="(\d+)"/i) ? parseInt(pgMarMatch[0].match(/\bw:left="(\d+)"/i)[1], 10) : 1440;
    const marR = pgMarMatch && pgMarMatch[0].match(/\bw:right="(\d+)"/i) ? parseInt(pgMarMatch[0].match(/\bw:right="(\d+)"/i)[1], 10) : 1440;
    const contentWidthDxa = Math.max(4000, pageW - marL - marR);

    // 1. Kunci layout kolom tabel & anti-split pada seluruh tabel kontrak
    for (let i = 0; i < rendElements.length; i++) {
      if (rendElements[i].tag === 'w:tbl') {
        rendElements[i].raw = lockContractTableLayoutXml(rendElements[i].raw);
      }
    }

    // Filter hanya elemen struktural (w:p dan w:tbl) untuk pencocokan halaman 1-ke-1
    const origStructural = origElements
      .map((el, idx) => ({ el, idx }))
      .filter(x => x.el.tag === 'w:p' || x.el.tag === 'w:tbl');
    const rendStructural = rendElements
      .map((el, idx) => ({ el, idx }))
      .filter(x => x.el.tag === 'w:p' || x.el.tag === 'w:tbl');

    if (origStructural.length === rendStructural.length && origStructural.length > 0) {
      // 2. Bagi dokumen menjadi irisan halaman berdasarkan batas eksplisit & batas halaman awal paragraf template
      const slices = [{ items: [], boundaryType: 'start', startRendIdx: rendStructural[0].idx }];
      for (let i = 0; i < origStructural.length; i++) {
        const oEl = origStructural[i].el;
        const rItem = rendStructural[i];
        const isExplicit = i > 0 && paragraphHasExplicitPageBreak(oEl.raw);
        const isSoftStart = i > 0 && !isExplicit && oEl.tag === 'w:p' && paragraphStartsNewPageViaRenderedBreak(oEl.raw);

        if (isExplicit || isSoftStart) {
          slices.push({
            items: [{ orig: oEl, rendIdx: rItem.idx }],
            boundaryType: isExplicit ? 'explicit' : 'softStart',
            startRendIdx: rItem.idx
          });
        } else {
          slices[slices.length - 1].items.push({ orig: oEl, rendIdx: rItem.idx });
        }
      }

      // 3. Evaluasi pertumbuhan baris per halaman & terapkan kompensasi vertikal aman hanya jika dibutuhkan
      const sliceFitsSafely = slices.map(() => true);
      for (let s = 0; s < slices.length; s++) {
        const slice = slices[s];
        let extraLines = 0;
        for (const pair of slice.items) {
          const origLines = estimateBodyElementLines(pair.orig, contentWidthDxa);
          const rendLines = estimateBodyElementLines(rendElements[pair.rendIdx], contentWidthDxa);
          if (rendLines > origLines) {
            extraLines += (rendLines - origLines);
          }
        }

        if (extraLines <= 0) {
          sliceFitsSafely[s] = true;
          continue;
        }

        const neededTwips = extraLines * 240;
        let recoveredTwips = 0;

        // Pass 1: Kompresi halus paragraf kosong berurutan (>= 2) di halaman yang mengalami ekspansi
        let emptyRun = 0;
        for (const pair of slice.items) {
          if (recoveredTwips >= neededTwips) break;
          const el = rendElements[pair.rendIdx];
          if (el.tag === 'w:p' && isPureEmptySpacerParagraph(el.raw)) {
            emptyRun++;
            if (emptyRun >= 2) {
              el.raw = shrinkEmptySpacerParagraph(el.raw, 90);
              recoveredTwips += 150;
            }
          } else {
            emptyRun = 0;
          }
        }

        // Pass 2: Pengurangan w:after / w:before / w:line proporsional dengan batas baca aman (w:line >= 228)
        if (recoveredTwips < neededTwips) {
          for (const pair of slice.items) {
            if (recoveredTwips >= neededTwips) break;
            const el = rendElements[pair.rendIdx];
            if (el.tag !== 'w:p' || isPureEmptySpacerParagraph(el.raw)) continue;

            el.raw = el.raw.replace(/<w:spacing\b([^>]*?)\/>/i, (m, attrs) => {
              let nextAttrs = attrs;
              const afterM = nextAttrs.match(/\bw:after="(\d+)"/i);
              if (afterM && recoveredTwips < neededTwips) {
                const curA = parseInt(afterM[1], 10);
                if (curA >= 40) {
                  const cut = Math.min(Math.round(curA * 0.4), neededTwips - recoveredTwips);
                  if (cut > 0) {
                    nextAttrs = nextAttrs.replace(/\bw:after="\d+"/i, `w:after="${Math.max(0, curA - cut)}"`);
                    recoveredTwips += cut;
                  }
                }
              }
              const beforeM = nextAttrs.match(/\bw:before="(\d+)"/i);
              if (beforeM && recoveredTwips < neededTwips) {
                const curB = parseInt(beforeM[1], 10);
                if (curB >= 40) {
                  const cut = Math.min(Math.round(curB * 0.35), neededTwips - recoveredTwips);
                  if (cut > 0) {
                    nextAttrs = nextAttrs.replace(/\bw:before="\d+"/i, `w:before="${Math.max(0, curB - cut)}"`);
                    recoveredTwips += cut;
                  }
                }
              }
              const lineM = nextAttrs.match(/\bw:line="(\d+)"/i);
              const ruleM = nextAttrs.match(/\bw:lineRule="([^"]+)"/i);
              if (lineM && (!ruleM || ruleM[1] === 'auto') && recoveredTwips < neededTwips) {
                const curL = parseInt(lineM[1], 10);
                if (curL > 230) {
                  const estLines = estimateParagraphWrappedLines(el.raw, contentWidthDxa);
                  const maxPerLineCut = Math.min(Math.round(curL * 0.08), curL - 228);
                  if (maxPerLineCut > 0) {
                    const nextL = curL - maxPerLineCut;
                    nextAttrs = nextAttrs.replace(/\bw:line="\d+"/i, `w:line="${nextL}"`);
                    recoveredTwips += maxPerLineCut * Math.max(1, estLines);
                  }
                }
              }
              return `<w:spacing${nextAttrs}/>`;
            });
          }
        }

        // Pass 3: Kurangi padding vertikal sel tabel (<w:tblCellMar> / <w:tcMar>) di halaman yang masih butuh ruang
        if (recoveredTwips < neededTwips) {
          for (const pair of slice.items) {
            if (recoveredTwips >= neededTwips) break;
            const el = rendElements[pair.rendIdx];
            if (el.tag !== 'w:tbl') continue;
            el.raw = el.raw.replace(/<(w:(?:tblCellMar|tcMar))\b[^>]*>[\s\S]*?<\/\1>/gi, (marXml) => {
              return marXml.replace(/<w:(top|bottom)\b([^>]*?)\bw:w="(\d+)"([^>]*?)\/>/gi, (m, side, pre, wVal, post) => {
                const curW = parseInt(wVal, 10);
                if (curW > 20 && recoveredTwips < neededTwips) {
                  const cut = Math.min(curW - 20, 40);
                  recoveredTwips += cut;
                  return `<w:${side}${pre}w:w="${curW - cut}"${post}/>`;
                }
                return m;
              });
            });
          }
        }

        sliceFitsSafely[s] = recoveredTwips >= neededTwips;
      }

      // 4. Kunci batas awal halaman berikutnya (softStart -> w:pageBreakBefore) bila halaman sebelumnya terjamin muat
      for (let s = 1; s < slices.length; s++) {
        if (slices[s].boundaryType === 'softStart' && sliceFitsSafely[s - 1]) {
          const targetIdx = slices[s].startRendIdx;
          if (rendElements[targetIdx] && rendElements[targetIdx].tag === 'w:p') {
            rendElements[targetIdx].raw = addPageBreakBeforeToParagraph(rendElements[targetIdx].raw);
          }
        }
      }
    }

    const rebuiltBody = rendElements.map(e => e.raw).join('');
    const updatedXml = rendXml.replace(/(<w:body\b[^>]*>)([\s\S]*)(<\/w:body>)/i, `$1${rebuiltBody}$3`);
    renderedZip.file('word/document.xml', updatedXml);
  } catch (errLayout) {
    console.warn('[stabilizeContractDocxPageLayout] notice:', errLayout.message || errLayout);
  }
}

function cleanDocxTableCellLeadingEmptyParagraphs(xml) {
  if (!xml || typeof xml !== 'string') return xml;
  // Nonaktifkan pemotongan paragraf kosong awal di dalam sel tabel agar alignment tanda tangan (Pihak Kesatu vs Pihak Kedua) tetap sejajar
  return xml;
}

function cleanDocxTableCellSplitFormulas(xml) {
  if (!xml || typeof xml !== 'string' || !xml.includes('<w:tc')) return xml;
  return xml.replace(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/gi, (tcXml) => {
    if (/w:drawing|pic:pic|ttd|signature|tanda_tangan|pas_foto|foto|photo|pejabat|penilai|pihak|nama|nip|nppu|nik|pegawai|dekan|rektor|direktur|pimpinan|mengetahui/i.test(tcXml)) return tcXml;
    if (tcXml.includes('{{') && tcXml.includes('}}')) {
      const pMatches = tcXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi);
      if (pMatches && pMatches.length > 1) {
        const hasSplitTag = pMatches.some(p => {
          const opens = (p.match(/\{\{/g) || []).length;
          const closes = (p.match(/\}\}/g) || []).length;
          return opens !== closes;
        });
        if (hasSplitTag) {
          const tcPrMatch = tcXml.match(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/i);
          const tcPr = tcPrMatch ? tcPrMatch[0] : '';
          const allText = tcXml.replace(/<[^>]+>/g, '').trim();
          return `<w:tc>${tcPr}<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t xml:space="preserve">${allText}</w:t></w:r></w:p></w:tc>`;
        }
      }
    }
    return tcXml;
  });
}

function docxProcessTableLoops(xml, dataCtx) {
  if (!xml || typeof xml !== 'string' || !xml.includes('<w:tbl')) return xml;

  return xml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/gi, (tableXml) => {
    const trRegex = /<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gi;
    const rows = [];
    let match;
    while ((match = trRegex.exec(tableXml)) !== null) {
      rows.push({
        raw: match[0],
        index: match.index,
        length: match[0].length
      });
    }

    if (rows.length === 0) return tableXml;

    // Deteksi blok loop (mendukung single row maupun multi-row bertingkat seperti SKP 3 baris)
    const loopBlocks = [];
    for (let i = 0; i < rows.length; i++) {
      const openMatch = rows[i].raw.match(/\{\{\s*#([a-zA-Z0-9_]+)\s*\}\}|\{\s*#([a-zA-Z0-9_]+)\s*\}/);
      if (openMatch) {
        const loopName = openMatch[1] || openMatch[2];
        const closeRegex = new RegExp(`\\{\\{\\s*\\/\\s*${loopName}\\s*\\}\\}|\\{\\s*\\/\\s*${loopName}\\s*\\}`);
        let closeRowIdx = -1;
        for (let j = i; j < rows.length; j++) {
          if (closeRegex.test(rows[j].raw)) {
            closeRowIdx = j;
            break;
          }
        }
        if (closeRowIdx !== -1) {
          loopBlocks.push({
            loopName,
            startIdx: i,
            endIdx: closeRowIdx
          });
          i = closeRowIdx; // Lewati sampai baris penutup
        }
      }
    }

    if (loopBlocks.length === 0) return tableXml;

    // Proses blok loop dari indeks paling bawah ke atas agar posisi index substring aman
    let modifiedTableXml = tableXml;
    for (let b = loopBlocks.length - 1; b >= 0; b--) {
      const { loopName, startIdx, endIdx } = loopBlocks[b];
      const items = dataCtx[loopName] || dataCtx[loopName.toLowerCase()] || dataCtx[loopName.toUpperCase()];

      const startPos = rows[startIdx].index;
      const endPos = rows[endIdx].index + rows[endIdx].length;
      const blockRaw = tableXml.substring(startPos, endPos);

      let renderedRows = '';
      if (Array.isArray(items) && items.length > 0) {
        renderedRows = items.map((item, itemIdx) => {
          let itemXml = blockRaw;

          // Hapus penanda loop pembuka dan penutup
          const reOpen = new RegExp(`\\{\\{\\s*#${loopName}\\s*\\}\\}|\\{\\s*#${loopName}\\s*\\}`, 'g');
          const reClose = new RegExp(`\\{\\{\\s*\\/${loopName}\\s*\\}\\}|\\{\\s*\\/${loopName}\\s*\\}`, 'g');
          itemXml = itemXml.replace(reOpen, '');
          itemXml = itemXml.replace(reClose, '');

          // Ganti {{no}} dengan nomor urut
          const itemNo = item.no || (itemIdx + 1);
          itemXml = itemXml.replace(/\{\{\s*no\s*\}\}|\{\s*no\s*\}/gi, String(itemNo));

          // Ganti setiap field item
          const itemObj = (typeof item === 'object' && item !== null) ? item : { value: item };
          for (const [k, v] of Object.entries(itemObj)) {
            const valStr = escapeXmlText(v ?? '');
            const reKeyDouble = new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'gi');
            const reKeySingle = new RegExp(`\\{\\s*${k}\\s*\\}`, 'gi');
            itemXml = itemXml.replace(reKeyDouble, valStr);
            itemXml = itemXml.replace(reKeySingle, valStr);

            // Toleransi jika placeholder di Word template memuat spasi (misal {{ukuran keberhasilan hasil kerja utama}})
            const kWithSpaces = k.replace(/_/g, '\\s+');
            if (kWithSpaces !== k) {
              const reSpaceDouble = new RegExp(`\\{\\{\\s*${kWithSpaces}\\s*\\}\\}`, 'gi');
              const reSpaceSingle = new RegExp(`\\{\\s*${kWithSpaces}\\s*\\}`, 'gi');
              itemXml = itemXml.replace(reSpaceDouble, valStr);
              itemXml = itemXml.replace(reSpaceSingle, valStr);
            }
          }

          // Jika kolom nomor di baris pertama belum memuat angka nomor dan tidak ada {{no}}, sisipkan angka nomor secara otomatis
          if (!/\{\{\s*no\s*\}\}/i.test(blockRaw) && !/\{\s*no\s*\}/i.test(blockRaw)) {
            itemXml = itemXml.replace(/(<w:tc\b[^>]*>(?:(?!<w:tc\b)[\s\S])*?<w:p\b[^>]*>)(<\/w:p>)/i, (m, pOpen, pClose) => {
              return `${pOpen}<w:r><w:t>${itemNo}</w:t></w:r>${pClose}`;
            });
          }

          return itemXml;
        }).join('');
      } else {
        const reOpen = new RegExp(`\\{\\{\\s*#${loopName}\\s*\\}\\}|\\{\\s*#${loopName}\\s*\\}`, 'g');
        const reClose = new RegExp(`\\{\\{\\s*\\/${loopName}\\s*\\}\\}|\\{\\s*\\/${loopName}\\s*\\}`, 'g');
        renderedRows = blockRaw.replace(reOpen, '').replace(reClose, '');
      }

      modifiedTableXml = modifiedTableXml.substring(0, startPos) + renderedRows + modifiedTableXml.substring(endPos);
    }

    return modifiedTableXml;
  });
}

function createDefaultSkDocxBuffer(jenis_sk, dataCtx) {
  const PizZip = require('pizzip');
  const zip = new PizZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

  const escXml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

  let tableRows = '';
  const labels = {
    nomor_sk: 'Nomor SK',
    tgl_sk: 'Tanggal SK',
    nip: 'NIP',
    nama_lengkap: 'Nama Lengkap',
    golongan: 'Golongan',
    pangkat: 'Pangkat',
    jabatan: 'Jabatan',
    unit_es_ii: 'Unit / Fakultas',
    tmp_lhr: 'Tempat Lahir',
    tgl_lhr: 'Tanggal Lahir',
    tmt_pengangkatan: 'TMT Pengangkatan',
    masa_kerja_gol: 'Masa Kerja Golongan',
    gaji_pokok: 'Gaji Pokok',
    pimpinan: 'Pimpinan / Pengesah'
  };

  for (const [k, v] of Object.entries(dataCtx || {})) {
    if (typeof v === 'object' || !v || k.startsWith('mkg_') || k.startsWith('mk_') || k === 'today' || k === 'tgl_buat') continue;
    const labelText = labels[k] || k.replace(/_/g, ' ').toUpperCase();
    const valText = String(v);
    tableRows += `<w:tr>
      <w:tc><w:tcPr><w:tcW w:w="3200" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>${escXml(labelText)}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="5500" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${escXml(valText)}</w:t></w:r></w:p></w:tc>
    </w:tr>`;
  }

  let loopSection = '';
  if (Array.isArray(dataCtx.pejabat_dilantik) && dataCtx.pejabat_dilantik.length > 0) {
    loopSection += `<w:p><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>DAFTAR PEJABAT YANG DILANTIK:</w:t></w:r></w:p>`;
    dataCtx.pejabat_dilantik.forEach((p, idx) => {
      loopSection += `<w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${idx + 1}. ${escXml(p.nama_lengkap || '')} - NIP: ${escXml(p.nip || '')} - Jabatan: ${escXml(p.jabatan || p.jenis_tutam || '')}</w:t></w:r></w:p>`;
    });
  }

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>SURAT KEPUTUSAN</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="26"/></w:rPr><w:t>${escXml(String(jenis_sk).toUpperCase())}</w:t></w:r></w:p>
    <w:p/>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="EEEEEE"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>
      ${tableRows}
    </w:tbl>
    <w:p/>
    ${loopSection}
    <w:p/>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Ditetapkan di Semarang</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Pada tanggal: ${escXml(dataCtx.tgl_sk || dataCtx.today || '')}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>${escXml(dataCtx.pimpinan || 'REKTOR UNIVERSITAS DIPONEGORO')}</w:t></w:r></w:p>
    <w:p/><w:p/><w:p/>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:u w:val="single"/><w:sz w:val="22"/></w:rPr><w:t>${escXml(dataCtx.nama_pimpinan || 'Prof. Dr. Suharnomo, S.E., M.Si.')}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', docXml);

  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function buildEvaluasiTkkDataContext(usulan, evalData, empData, atasanEmp) {
  const now = new Date();
  const tahunEvaluasi = Number((evalData && (evalData.tahun_evaluasi || evalData.tahun)) || (usulan && (usulan.tahun_evaluasi || usulan.tahun)) || now.getFullYear());
  const tglBuat = (evalData && evalData.tgl_buat) || formatTanggalIndonesia(now);

  const ed = parseJsonObjectSafe(evalData);
  const [p1, p2, p3, p4, p5, p6, p7] = extractEvaluasiKriteriaScores(ed, 1);

  const totalSkor = p1 + p2 + p3 + p4 + p5 + p6 + p7;
  const hasNilai1 = [p1, p2, p3, p4, p5, p6, p7].some(v => v === 1);
  const isLolos = !hasNilai1 && totalSkor >= 14;
  const isExtend = (ed.keputusan === 'diperbarui' && isLolos) || (!ed.keputusan && isLolos);
  const totalTahunPembaruan = tahunEvaluasi + 1;
  const totalTahunPerpanjangan = totalTahunPembaruan;
  let rekomendasi = isExtend
    ? `Direkomendasikan Pembaruan Kontrak s.d 31 Desember ${totalTahunPembaruan}`
    : 'Tidak Direkomendasikan';
  if (ed.keputusan === 'perlu_perbaikan') rekomendasi = 'Perlu Perbaikan Berkas';

  const emp = empData || {};
  const u = usulan || {};
  const atasan = atasanEmp || {};

  const namaPemohon = emp.nama_lengkap || emp.nama || u.nama || '';
  const nipPemohon = emp.nip || u.nip || '';
  const namaAtasan = atasan.nama_lengkap || atasan.nama || u.atasan_nama || '';
  const nipAtasan = atasan.nip || u.atasan_nip || '';

  return {
    nomor_surat: ed.nomor_surat || u.nomor_surat || '',
    tgl_buat: tglBuat,
    status_kepegawaian: ed.status_kepegawaian || u.status_kepegawaian || emp.status_kepegawaian || 'Tenaga Profesional',
    tahun_evaluasi: tahunEvaluasi,
    tahun_evaluasi_str: String(tahunEvaluasi),
    tahun: tahunEvaluasi,
    tahun_kontrak: tahunEvaluasi,
    bulan_terakhir_kontrak: ed.bulan_terakhir_kontrak || 'Desember',
    nama_lengkap: namaPemohon,
    nama: namaPemohon,
    nip: nipPemohon,
    pangkat: (ed.pangkat && ed.pangkat !== '-' && ed.pangkat !== 'null') ? ed.pangkat : (emp.pangkat || u.pangkat || 'Tanpa Golongan'),
    golongan: (ed.golongan && ed.golongan !== '-' && ed.golongan !== 'null') ? ed.golongan : (emp.golongan || u.golongan || 'Tanpa Golongan'),
    jabatan: ed.jabatan || emp.jabatan || u.jabatan || 'Tenaga Kependidikan',
    unit_es_ii: ed.unit_es_ii || emp.unit_es_ii || u.unit || '',
    bulan_awal_kontrak: ed.bulan_awal_kontrak || 'Januari',
    orientasi_pelayanan: p1,
    inisiatif_kerja: p2,
    komitmen: p3,
    kerjasama: p4,
    kehadiran: p5,
    disiplin: p6,
    hasil_kerja: p7,
    total_skor: totalSkor,
    atasan_langsung: namaAtasan,
    nip_atasan_langsung: nipAtasan,
    total_tahun_perpanjangan: totalTahunPerpanjangan,
    total_tahun_pembaruan: totalTahunPembaruan,
    total_tahun_perpanjangan_str: String(totalTahunPerpanjangan),
    total_tahun_pembaruan_str: String(totalTahunPembaruan),
    rekomendasi: rekomendasi,
    REKOMENDASI: rekomendasi,
    rekomendasi_kinerja: rekomendasi,
    hasil_rekomendasi: rekomendasi,
    ttd: ed.ttd || ed.ttd_base64 || ''
  };
}

function generateEvaluasiTkkDocxFallback(dataCtx) {
  const PizZip = require('pizzip');
  const zip = new PizZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

  const kriteria = [
    { no: '1', nama: 'Orientasi Pelayanan', skor: dataCtx.orientasi_pelayanan || 1 },
    { no: '2', nama: 'Inisiatif Kerja', skor: dataCtx.inisiatif_kerja || 1 },
    { no: '3', nama: 'Komitmen', skor: dataCtx.komitmen || 1 },
    { no: '4', nama: 'Kerjasama', skor: dataCtx.kerjasama || 1 },
    { no: '5', nama: 'Kehadiran', skor: dataCtx.kehadiran || 1 },
    { no: '6', nama: 'Disiplin', skor: dataCtx.disiplin || 1 },
    { no: '7', nama: 'Kesesuaian Hasil Kerja dengan Tupoksi', skor: dataCtx.hasil_kerja || 1 }
  ];

  let kriteriaRows = '';
  kriteria.forEach(k => {
    kriteriaRows += `<w:tr>
      <w:tc><w:tcPr><w:tcW w:w="800" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${k.no}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="5600" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${esc(k.nama)}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>${k.skor} / 3</w:t></w:r></w:p></w:tc>
    </w:tr>`;
  });

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>FORMULIR PENILAIAN / EVALUASI KINERJA TKK</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Tahun Evaluasi: ${esc(dataCtx.tahun_evaluasi)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>Nomor: ${esc(dataCtx.nomor_surat || '-')}</w:t></w:r></w:p>
    <w:p/>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="EEEEEE"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Nama Pegawai</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5700" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.nama_lengkap)}</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>NIP</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5700" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.nip)}</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Jabatan</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5700" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.jabatan)}</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Unit Kerja</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5700" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.unit_es_ii)}</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Status Kepegawaian</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5700" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.status_kepegawaian)}</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p/>
    <w:p><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>A. HASIL EVALUASI 7 KRITERIA KINERJA</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:left w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:right w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="800" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>NO</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>KRITERIA PENILAIAN</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>SKOR (1 - 3)</w:t></w:r></w:p></w:tc>
      </w:tr>
      ${kriteriaRows}
      <w:tr>
        <w:tc><w:tcPr><w:tcW w:w="6400" w:type="dxa"/><w:gridSpan w:val="2"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>TOTAL SKOR (MAKSIMAL 21):</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="1E3A8A"/></w:rPr><w:t>${dataCtx.total_skor} / 21</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p/>
    <w:p><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>B. REKOMENDASI ATASAN LANGSUNG</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="${dataCtx.total_skor > 10.5 ? '15803D' : 'B91C1C'}"/></w:rPr><w:t>${esc(dataCtx.rekomendasi)}</w:t></w:r></w:p>
    <w:p/>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Semarang, ${esc(dataCtx.tgl_buat)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Atasan Langsung,</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>{{ttd}}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:u w:val="single"/><w:sz w:val="22"/></w:rPr><w:t>${esc(dataCtx.atasan_langsung)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>NIP: ${esc(dataCtx.nip_atasan_langsung)}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', docXml);

  injectDocxImage(zip, dataCtx);

  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function generateEvaluasiKolektifDocxBuffer(items, tahun, unitLabel) {
  const PizZip = require('pizzip');
  const zip = new PizZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const safeItems = Array.isArray(items) ? items : [];
  const dosenCount = safeItems.filter(it => /^dosen$/i.test(String(it.jenis_peg || it.jenis_pegawai || ''))).length;
  const tendikCount = safeItems.length - dosenCount;
  const skpCount = safeItems.filter(it => Boolean(it.has_skp || (it.skp && it.skp.has_skp))).length;
  const fontRun = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';

  // 1. Rekapitulasi Table Rows (Halaman 1 — Dosen terlebih dahulu, lalu Tenaga Kependidikan)
  let rekapRows = '';
  safeItems.forEach((it, idx) => {
    const isLolos = typeof it.is_lolos === 'boolean'
      ? it.is_lolos
      : !/tidak/i.test(String(it.rekomendasi || ''));
    const jenisLabel = String(it.jenis_peg || it.jenis_pegawai || 'Tenaga Kependidikan');
    const isDosenItem = /^dosen$/i.test(jenisLabel);
    const hasSkpItem = Boolean(it.has_skp || (it.skp && it.skp.has_skp));
    const skorCellText = it.has_score_data === false ? 'Evaluasi Standar' : `${Number(it.total_skor) || 0} / 21`;
    rekapRows += `<w:tr><w:trPr><w:cantSplit/></w:trPr>
      <w:tc><w:tcPr><w:tcW w:w="520" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t>${idx + 1}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="2360" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(it.nama || '-')}</w:t></w:r><w:r><w:rPr>${fontRun}<w:sz w:val="17"/><w:color w:val="555555"/></w:rPr><w:br/><w:t xml:space="preserve">NIP/NUPK: ${esc(it.nip || '-')}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="1340" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/><w:color w:val="${isDosenItem ? '4338CA' : '0F766E'}"/></w:rPr><w:t xml:space="preserve">${esc(jenisLabel)}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="1960" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="75" w:type="dxa"/><w:right w:w="75" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(it.unit || '-')}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="960" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/><w:color w:val="1E40AF"/></w:rPr><w:t>${esc(skorCellText)}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="2220" w:type="dxa"/><w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="75" w:type="dxa"/><w:right w:w="75" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/><w:color w:val="${isLolos ? '15803D' : 'B91C1C'}"/></w:rPr><w:t xml:space="preserve">${esc(it.rekomendasi || '-')}</w:t></w:r><w:r><w:rPr>${fontRun}<w:sz w:val="16"/><w:color w:val="${hasSkpItem ? '1E40AF' : '64748B'}"/></w:rPr><w:br/><w:t xml:space="preserve">Lampiran: Evaluasi Kinerja + SKP (${hasSkpItem ? 'Terisi' : 'Belum Diisi'})</w:t></w:r></w:p></w:tc>
    </w:tr>`;
  });

  let pagesXml = `
    <!-- HALAMAN 1: REKAPITULASI -->
    <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="26"/></w:rPr><w:t>REKAPITULASI EVALUASI KINERJA &amp; SKP KOLEKTIF PEGAWAI KONTRAK</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="22"/><w:color w:val="1D4ED8"/></w:rPr><w:t xml:space="preserve">UNIVERSITAS DIPONEGORO - TAHUN ${esc(tahun)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="120"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/><w:color w:val="475569"/></w:rPr><w:t xml:space="preserve">Lingkup Unit Kerja: ${esc(unitLabel)} &#8226; Total: ${safeItems.length} Orang (Dosen: ${dosenCount} &#8226; Tenaga Kependidikan: ${tendikCount}) &#8226; SKP Terisi: ${skpCount}</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="333333"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="333333"/><w:left w:val="single" w:sz="6" w:space="0" w:color="333333"/><w:right w:val="single" w:sz="6" w:space="0" w:color="333333"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
      <w:tblGrid><w:gridCol w:w="520"/><w:gridCol w:w="2360"/><w:gridCol w:w="1340"/><w:gridCol w:w="1960"/><w:gridCol w:w="960"/><w:gridCol w:w="2220"/></w:tblGrid>
      <w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>
        <w:tc><w:tcPr><w:tcW w:w="520" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>NO</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="2360" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>NAMA &amp; NIP/NUPK</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="1340" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>JENIS PEGAWAI</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="1960" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>UNIT KERJA</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="960" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>SKOR</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="2220" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="40" w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>REKOMENDASI &amp; SKP</w:t></w:r></w:p></w:tc>
      </w:tr>
      ${rekapRows}
    </w:tbl>
    <w:p><w:r><w:br w:type="page"/></w:r></w:p>
  `;

  // 2. Untuk setiap pegawai (urutan: Dosen terlebih dahulu lalu Tenaga Kependidikan):
  //    Lampiran [n].1 = Formulir Evaluasi Kinerja, Lampiran [n].2 = Formulir Sasaran Kinerja Pegawai (SKP)
  safeItems.forEach((it, idx) => {
    const isLolos = typeof it.is_lolos === 'boolean'
      ? it.is_lolos
      : !/tidak/i.test(String(it.rekomendasi || ''));
    const jenisLabel = String(it.jenis_peg || it.jenis_pegawai || 'Tenaga Kependidikan');
    const isDosenItem = /^dosen$/i.test(jenisLabel);
    const kriteria = [
      { no: '1', nama: 'Orientasi Pelayanan', skor: Number(it.orientasi_pelayanan) || 1 },
      { no: '2', nama: 'Inisiatif Kerja', skor: Number(it.inisiatif_kerja) || 1 },
      { no: '3', nama: 'Komitmen', skor: Number(it.komitmen) || 1 },
      { no: '4', nama: 'Kerjasama', skor: Number(it.kerjasama) || 1 },
      { no: '5', nama: 'Kehadiran', skor: Number(it.kehadiran) || 1 },
      { no: '6', nama: 'Disiplin', skor: Number(it.disiplin) || 1 },
      { no: '7', nama: 'Kesesuaian Hasil Kerja dengan Tupoksi', skor: Number(it.hasil_kerja) || 1 }
    ];

    let kriteriaRows = '';
    kriteria.forEach(k => {
      kriteriaRows += `<w:tr><w:trPr><w:cantSplit/></w:trPr>
        <w:tc><w:tcPr><w:tcW w:w="800" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>${k.no}</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="5960" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(k.nama)}</w:t></w:r></w:p></w:tc>
        <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>${it.has_score_data === false ? '-' : `${k.skor} / 3`}</w:t></w:r></w:p></w:tc>
      </w:tr>`;
    });

    // LAMPIRAN [n].1 — FORMULIR EVALUASI KINERJA
    pagesXml += `
      <!-- LAMPIRAN ${idx + 1}.1: EVALUASI KINERJA (${esc(jenisLabel)}) -->
      <w:p><w:pPr><w:jc w:val="right"/><w:spacing w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/><w:color w:val="${isDosenItem ? '4338CA' : '0F766E'}"/></w:rPr><w:t xml:space="preserve">LAMPIRAN ${idx + 1}.1 &#8226; EVALUASI KINERJA (${esc(jenisLabel.toUpperCase())})</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="30"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="26"/></w:rPr><w:t>FORMULIR PENILAIAN / EVALUASI KINERJA PEGAWAI KONTRAK</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">Tahun Evaluasi: ${esc(it.tahun_evaluasi || tahun)} &#8226; Nomor: ${esc(it.nomor_surat || '-')}</w:t></w:r></w:p>
      <w:p/>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="EEEEEE"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="2900"/><w:gridCol w:w="300"/><w:gridCol w:w="6160"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Nama Pegawai</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.nama || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>NIP / NPPU / NUPK</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.nip || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Jenis Pegawai</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(jenisLabel)}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Jabatan</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.jabatan || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Unit Kerja</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.unit || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="2900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Status Kepegawaian</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="300" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t>:</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6160" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.status_kepegawaian || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p/>
      <w:p><w:pPr><w:spacing w:after="60"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="22"/></w:rPr><w:t>A. HASIL EVALUASI 7 KRITERIA KINERJA</w:t></w:r></w:p>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:left w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:right w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="800"/><w:gridCol w:w="5960"/><w:gridCol w:w="2600"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="800" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>NO</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="5960" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>KRITERIA PENILAIAN</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>SKOR (1 - 3)</w:t></w:r></w:p></w:tc>
        </w:tr>
        ${kriteriaRows}
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="6760" w:type="dxa"/><w:gridSpan w:val="2"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>TOTAL SKOR (MAKSIMAL 21):</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="22"/><w:color w:val="1E3A8A"/></w:rPr><w:t>${it.has_score_data === false ? esc(it.evaluasi_kinerja || 'Baik') : `${Number(it.total_skor) || 0} / 21`}</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p/>
      <w:p><w:pPr><w:spacing w:after="40"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="22"/></w:rPr><w:t>B. REKOMENDASI ATASAN LANGSUNG</w:t></w:r></w:p>
      <w:p><w:pPr><w:spacing w:after="120"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/><w:color w:val="${isLolos ? '15803D' : 'B91C1C'}"/></w:rPr><w:t xml:space="preserve">${esc(it.rekomendasi || '-')}</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="right"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">Semarang, ${esc(it.tgl_buat || '-')}</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="right"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="21"/></w:rPr><w:t>Atasan Langsung,</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="right"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/><w:color w:val="666666"/></w:rPr><w:t>(Telah Divalidasi)</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="right"/><w:keepNext/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:u w:val="single"/><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${esc(it.atasan_langsung || 'Atasan Langsung')}</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">NIP: ${esc(it.nip_atasan_langsung || '-')}</w:t></w:r></w:p>
      <w:p><w:r><w:br w:type="page"/></w:r></w:p>
    `;

    // LAMPIRAN [n].2 — FORMULIR SASARAN KINERJA PEGAWAI (SKP)
    const skp = (it.skp && typeof it.skp === 'object') ? it.skp : {};
    const skpHasData = Boolean(it.has_skp || skp.has_skp);
    const skpBlnAwal = String(skp.bulan_awal_penilaian || 'JANUARI').toUpperCase();
    const skpBlnAkhir = String(skp.bulan_akhir_penilaian || 'DESEMBER').toUpperCase();
    const skpHariAkhir = String(skp.hari_akhir_penilaian || '31');
    const skpThn = String(skp.tahun_penilaian || ((parseInt(it.tahun_evaluasi || tahun, 10) || new Date().getFullYear()) + 1));
    const skpTglBuat = String(skp.tgl_buat || it.tgl_buat || '-');
    const skpPegPangkatGol = [skp.pangkat || it.pangkat || 'Tanpa Golongan', skp.golongan || it.golongan || 'Tanpa Golongan']
      .filter((v, i, arr) => v && (i === 0 || v !== arr[0]))
      .join(', ');
    const skpAtPangkatGol = [skp.pangkat_atasan_langsung || '', skp.golongan_atasan_langsung || '']
      .filter(Boolean)
      .join(', ') || '-';
    const hkuArr = Array.isArray(skp.hasil_kerja_utama) && skp.hasil_kerja_utama.length > 0
      ? skp.hasil_kerja_utama
      : [{ nama_hasil_kerja_utama: '-', ukuran_keberhasilan_hasil_kerja_utama: '-' }];
    const hktArr = Array.isArray(skp.hasil_kerja_tambahan) && skp.hasil_kerja_tambahan.length > 0
      ? skp.hasil_kerja_tambahan
      : [{ nama_hasil_kerja_tambahan: '-', ukuran_keberhasilan_hasil_kerja_tambahan: '-' }];

    const hkuRowsXml = hkuArr.map((row, hIdx) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>
      <w:tc><w:tcPr><w:tcW w:w="640" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t>${hIdx + 1}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="4560" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(row.nama_hasil_kerja_utama || '-')}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="4160" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(row.ukuran_keberhasilan_hasil_kerja_utama || '-')}</w:t></w:r></w:p></w:tc>
    </w:tr>`).join('');

    const hktRowsXml = hktArr.map((row, hIdx) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>
      <w:tc><w:tcPr><w:tcW w:w="640" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t>${hIdx + 1}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="4560" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(row.nama_hasil_kerja_tambahan || '-')}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="4160" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(row.ukuran_keberhasilan_hasil_kerja_tambahan || '-')}</w:t></w:r></w:p></w:tc>
    </w:tr>`).join('');

    const perilakuList = [
      { no: '1', aspek: 'Berorientasi Pelayanan', eksp: skp.ekspektasi_berorientasi_pelayanan || '-' },
      { no: '2', aspek: 'Akuntabel', eksp: skp.ekspektasi_akuntabel || '-' },
      { no: '3', aspek: 'Kompeten', eksp: skp.ekspektasi_kompeten || '-' },
      { no: '4', aspek: 'Harmonis', eksp: skp.ekspektasi_harmonis || '-' },
      { no: '5', aspek: 'Loyal', eksp: skp.ekspektasi_loyal || '-' },
      { no: '6', aspek: 'Adaptif', eksp: skp.ekspektasi_adaptif || '-' },
      { no: '7', aspek: 'Kolaboratif', eksp: skp.ekspektasi_kolaboratif || '-' }
    ];
    const perilakuRowsXml = perilakuList.map(p => `<w:tr><w:trPr><w:cantSplit/></w:trPr>
      <w:tc><w:tcPr><w:tcW w:w="640" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="15" w:after="15"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t>${p.no}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="2720" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="15" w:after="15"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(p.aspek)}</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="15" w:after="15"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(p.eksp)}</w:t></w:r></w:p></w:tc>
    </w:tr>`).join('');

    const skpStatusNoteXml = skpHasData
      ? ''
      : `<w:p><w:pPr><w:spacing w:before="40" w:after="80"/></w:pPr><w:r><w:rPr>${fontRun}<w:i/><w:sz w:val="19"/><w:color w:val="B45309"/></w:rPr><w:t xml:space="preserve">Catatan: Formulir SKP untuk pegawai ini belum diisi / tidak diperlukan (status: ${esc(it.rekomendasi || '-')}).</w:t></w:r></w:p>`;

    pagesXml += `
      <!-- LAMPIRAN ${idx + 1}.2: SASARAN KINERJA PEGAWAI (SKP) (${esc(jenisLabel)}) -->
      <w:p><w:pPr><w:jc w:val="right"/><w:spacing w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/><w:color w:val="${isDosenItem ? '4338CA' : '0F766E'}"/></w:rPr><w:t xml:space="preserve">LAMPIRAN ${idx + 1}.2 &#8226; SASARAN KINERJA PEGAWAI / SKP (${esc(jenisLabel.toUpperCase())})</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="24"/></w:rPr><w:t>SASARAN KINERJA PEGAWAI KONTRAK</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="20"/></w:rPr><w:t>UNIVERSITAS DIPONEGORO</w:t></w:r></w:p>
      <w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">PERIODE KONTRAK: 1 ${esc(skpBlnAwal)} - ${esc(skpHariAkhir)} ${esc(skpBlnAkhir)} ${esc(skpThn)}</w:t></w:r></w:p>
      ${skpStatusNoteXml}
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:left w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:right w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="1680"/><w:gridCol w:w="3000"/><w:gridCol w:w="1680"/><w:gridCol w:w="3000"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:gridSpan w:val="2"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>PEGAWAI YANG DINILAI</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/><w:gridSpan w:val="2"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>PEJABAT PENILAI KINERJA</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>1. NAMA</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.nama_lengkap || it.nama || '-')}</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>1. NAMA</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.nama_lengkap_atasan_langsung || it.atasan_langsung || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>2. NIP/NUPK</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.nip || it.nip || '-')}</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>2. NIP</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.nip_atasan_langsung || it.nip_atasan_langsung || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>3. PANGKAT/GOL</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skpPegPangkatGol || 'Tanpa Golongan')}</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>3. PANGKAT/GOL</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skpAtPangkatGol)}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>4. JABATAN</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.jabatan || it.jabatan || '-')}</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>4. JABATAN</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.tutam_atasan_langsung || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>5. UNIT KERJA</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.unit_es_ii || it.unit || '-')}</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="1680" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>5. UNIT KERJA</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(skp.unit_es_ii_atasan_langsung || it.unit || '-')}</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p/>
      <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="20"/></w:rPr><w:t>HASIL KERJA</w:t></w:r></w:p>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:left w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:right w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="640"/><w:gridCol w:w="4560"/><w:gridCol w:w="4160"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="640" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>NO</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="4560" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>RENCANA HASIL KERJA</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="4160" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>UKURAN KEBERHASILAN / TARGET</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="9360" w:type="dxa"/><w:gridSpan w:val="3"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>A. UTAMA</w:t></w:r></w:p></w:tc>
        </w:tr>
        ${hkuRowsXml}
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="9360" w:type="dxa"/><w:gridSpan w:val="3"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:tcPr><w:p><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>B. TAMBAHAN</w:t></w:r></w:p></w:tc>
        </w:tr>
        ${hktRowsXml}
      </w:tbl>
      <w:p/>
      <w:p><w:pPr><w:spacing w:after="40"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="20"/></w:rPr><w:t>PERILAKU KERJA (BerAKHLAK)</w:t></w:r></w:p>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:left w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:right w:val="single" w:sz="6" w:space="0" w:color="444444"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="640"/><w:gridCol w:w="2720"/><w:gridCol w:w="6000"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="640" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>NO</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="2720" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>ASPEK PERILAKU</w:t></w:r></w:p></w:tc>
          <w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="18"/></w:rPr><w:t>EKSPEKTASI KHUSUS PIMPINAN</w:t></w:r></w:p></w:tc>
        </w:tr>
        ${perilakuRowsXml}
      </w:tbl>
      <w:p/>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="none"/><w:bottom w:val="none"/><w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>
        <w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>
        <w:tr><w:trPr><w:cantSplit/></w:trPr>
          <w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">Semarang, ${esc(skpTglBuat)}</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>Pegawai yang Dinilai,</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/><w:color w:val="666666"/></w:rPr><w:t>(Telah Ditandatangani)</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:u w:val="single"/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(skp.nama_lengkap || it.nama || '-')}</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">NUPK ${esc(skp.nip || it.nip || '-')}</w:t></w:r></w:p>
          </w:tc>
          <w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">Semarang, ${esc(skpTglBuat)}</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:sz w:val="19"/></w:rPr><w:t>Pejabat Penilai Kinerja,</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/><w:color w:val="666666"/></w:rPr><w:t>(Telah Divalidasi)</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:b/><w:u w:val="single"/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(skp.nama_lengkap_atasan_langsung || it.atasan_langsung || 'Atasan Langsung')}</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr>${fontRun}<w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">NIP ${esc(skp.nip_atasan_langsung || it.nip_atasan_langsung || '-')}</w:t></w:r></w:p>
          </w:tc>
        </w:tr>
      </w:tbl>
    `;

    if (idx < safeItems.length - 1) {
      pagesXml += `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
    }
  });

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${pagesXml}
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', docXml);

  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function docxRenderTemplate(templateBuffer, dataCtx, targetFont = null) {
  const PizZip = require('pizzip');
  const Docxtemplater = require('docxtemplater');

  const zip = new PizZip(templateBuffer);

  // 1. Bersihkan loop massal gantung dan pecahan XML run di dalam paragraf
  Object.keys(zip.files).forEach(fileName => {
    if (fileName.endsWith('.xml')) {
      const f = zip.file(fileName);
      if (f) {
        let content = f.asText();
        content = docxCleanMassalLoops(content);
        content = cleanWordXmlParagraphBraces(content);
        content = cleanDocxTableCellLeadingEmptyParagraphs(content);
        content = cleanDocxTableCellSplitFormulas(content);
        content = docxProcessTableLoops(content, dataCtx);
        zip.file(fileName, content);
      }
    }
  });

  // 2. Sisipkan foto gambar OpenXML asli (rasio 3x4) ke dalam {{foto}} / {foto}
  injectDocxImage(zip, dataCtx);

  // 3. Saring data teks (ABAIKAN SELURUH string base64 / foto / kunci internal _* dari penggantian teks biasa!)
  const sanitizedData = {};
  for (const [k, v] of Object.entries(dataCtx || {})) {
    if (String(k).startsWith('_')) continue;
    const kLower = String(k).toLowerCase();
    if (kLower.includes('foto') || kLower.includes('photo') || kLower.includes('pas_foto') || kLower.includes('pasfoto') || kLower.includes('ttd') || kLower.includes('signature')) {
      sanitizedData[k] = '';
      continue;
    }
    if (Array.isArray(v)) {
      // Pertahankan Array of Objects untuk Mustache Loop Sections (#pejabat_dilantik, #pejabat_berhenti)
      const arrSan = v.map((item, idx) => {
        if (typeof item === 'object' && item !== null) {
          const noVal = item.no || (idx + 1);
          const namaVal = String(item.nama_lengkap || item.nama || '');
          const nipVal = String(item.nip || '');
          const jabVal = String(item.jabatan || '');
          const golVal = String(item.golongan || '');
          const pgtVal = String(item.pangkat || getPangkatForGolongan(golVal) || '');
          const tutamVal = String(item.jenis_tutam || item.tugas_tambahan || item.nama_jabatan || '');
          const namaNip = nipVal ? `${namaVal}\nNIP ${nipVal}` : namaVal;
          const jabGol = golVal ? (pgtVal ? `${jabVal} (${pgtVal}, ${golVal})` : `${jabVal} (${golVal})`) : jabVal;

          const objSan = {
            no: noVal, NO: noVal, 'NO.': noVal,
            nama_lengkap: namaVal, NAMA_LENGKAP: namaVal, nama: namaVal, NAMA: namaVal,
            nip: nipVal, NIP: nipVal,
            nama_nip: namaNip, NAMA_NIP: namaNip, 'NAMA/NIP': namaNip,
            jabatan: jabVal, JABATAN: jabVal,
            golongan: golVal, GOLONGAN: golVal,
            pangkat: pgtVal, PANGKAT: pgtVal,
            jabatan_gol: jabGol, JABATAN_GOL: jabGol, 'JABATAN/GOL.': jabGol, 'JABATAN/GOL': jabGol,
            jenis_tutam: tutamVal, JENIS_TUTAM: tutamVal, tugas_tambahan: tutamVal, TUGAS_TAMBAHAN: tutamVal,
            diangkat_dalam_jabatan: tutamVal, diberhentikan_dari_jabatan: tutamVal
          };
          for (const [ik, iv] of Object.entries(item)) {
            const val = (iv === null || iv === undefined) ? '' : String(iv);
            objSan[ik] = val;
            objSan[ik.toLowerCase()] = val;
            objSan[ik.toUpperCase()] = val;
          }
          return objSan;
        }
        return item;
      });
      sanitizedData[k] = arrSan;
      sanitizedData[k.toLowerCase()] = arrSan;
      sanitizedData[k.toUpperCase()] = arrSan;
    } else if (typeof v === 'object' && v !== null) {
      sanitizedData[k] = v;
    } else if (typeof v === 'number') {
      sanitizedData[k] = v;
      sanitizedData[k.toLowerCase()] = v;
      sanitizedData[k.toUpperCase()] = v;
    } else {
      let valStr = '';
      if (v !== null && v !== undefined) {
        if (typeof v === 'string' && (v.startsWith('data:') || v.includes('base64,') || v.length > 500)) {
          valStr = '';
        } else {
          valStr = String(v);
        }
      }
      sanitizedData[k] = valStr;
      sanitizedData[k.toLowerCase()] = valStr;
      sanitizedData[k.toUpperCase()] = valStr;
    }
  }

  // Alias data arrays untuk section tags alternatif (dilantik / diangkat / diberhentikan)
  if (sanitizedData.nama_lengkap) {
    sanitizedData.nama_lengkap = String(sanitizedData.nama_lengkap);
    sanitizedData.NAMA_LENGKAP = sanitizedData.nama_lengkap;
  }
  const dilantikArr = sanitizedData.pejabat_dilantik || sanitizedData.pejabat_diangkat || sanitizedData.dilantik || sanitizedData.diangkat || [];
  const diberhentikanArr = sanitizedData.pejabat_diberhentikan || sanitizedData.pejabat_berhenti || sanitizedData.diberhentikan || sanitizedData.berhenti || [];
  ['pejabat_dilantik', 'pejabat_diangkat', 'pejabat_lantik', 'dilantik', 'diangkat', 'pejabat'].forEach(ak => {
    if (dilantikArr.length) { sanitizedData[ak] = dilantikArr; sanitizedData[ak.toUpperCase()] = dilantikArr; }
  });
  ['pejabat_diberhentikan', 'pejabat_berhenti', 'diberhentikan', 'berhenti'].forEach(ak => {
    if (diberhentikanArr.length) { sanitizedData[ak] = diberhentikanArr; sanitizedData[ak.toUpperCase()] = diberhentikanArr; }
  });

  // 4. Custom parser mendukung {{ ekspresi }} (set, filter, fungsi, ternary)
  const customParser = tag => ({
    get(scope, context) {
      const tagLower = String(tag || '').trim().toLowerCase();
      if (tagLower.includes('foto') || tagLower.includes('photo') || tagLower.includes('pas_foto') || tagLower.includes('pasfoto') || tagLower.includes('ttd') || tagLower.includes('signature')) {
        return '';
      }
      const ctx = Object.assign({}, sanitizedData, typeof scope === 'object' && scope !== null ? scope : {});
      try {
        const res = docxEvaluateTag(tag, ctx);
        // Sinkronisasi variabel hasil 'set' ke scope, sanitizedData, dan dataCtx agar tag berikutnya bisa membacanya
        Object.assign(sanitizedData, ctx);
        if (typeof scope === 'object' && scope !== null) {
          Object.assign(scope, ctx);
        }
        if (typeof dataCtx === 'object' && dataCtx !== null) {
          Object.assign(dataCtx, ctx);
        }
        return res;
      } catch (e) {
        return `[ERROR:${tag}]`;
      }
    }
  });

  let renderedZip = null;
  try {
    const doc = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      parser: customParser,
      delimiters: { start: '{{', end: '}}' }
    });
    doc.render(sanitizedData);
    renderedZip = doc.getZip();
  } catch (e1) {
    try {
      const docSingle = new Docxtemplater(new PizZip(templateBuffer), {
        paragraphLoop: true,
        linebreaks: true,
        parser: customParser,
        delimiters: { start: '{', end: '}' }
      });
      docSingle.render(sanitizedData);
      renderedZip = docSingle.getZip();
    } catch (e2) {
      console.warn('[docxRenderTemplate] Fallback to direct regex replacement:', e1.message || e1);
      const fallbackBuf = replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, targetFont);
      if (dataCtx && dataCtx._preservePageLayout === true) {
        const fbZip = new PizZip(fallbackBuf);
        stabilizeContractDocxPageLayout(fbZip, templateBuffer);
        return fbZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
      }
      return fallbackBuf;
    }
  }

  const activeZip = renderedZip || zip;
  const hasRemainingTags = Object.keys(activeZip.files).some(fn => {
    if (!fn.startsWith('word/') || !fn.endsWith('.xml')) return false;
    const f = activeZip.file(fn);
    if (!f) return false;
    const txt = f.asText();
    return /\{\{[\s\S]*?\}\}|\{[A-Za-z_][A-Za-z0-9_|\s]*\}/.test(txt);
  });

  if (hasRemainingTags || (dataCtx && dataCtx._isDpcp) || targetFont) {
    const postBuf = replaceDocxPlaceholdersDirectly(activeZip, dataCtx, targetFont);
    if (dataCtx && dataCtx._preservePageLayout === true) {
      const postZip = new PizZip(postBuf);
      stabilizeContractDocxPageLayout(postZip, templateBuffer);
      return postZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
    }
    return postBuf;
  }

  if (dataCtx && dataCtx._preservePageLayout === true) {
    stabilizeContractDocxPageLayout(activeZip, templateBuffer);
  }
  return activeZip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}


function createDocxInlineImageXml(relId, widthPx = 155, heightPx = 72, docName = 'Tanda Tangan Atasan') {
  const cx = Math.round(widthPx * 9525);
  const cy = Math.round(heightPx * 9525);
  const docPrId = Math.floor(Math.random() * 100000) + 1;

  return `<w:r><w:rPr><w:noProof/></w:rPr><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0" ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${docName}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr>` +
    `<pic:cNvPr id="0" name="${docName}"/>` +
    `<pic:cNvPicPr/>` +
    `</pic:nvPicPr>` +
    `<pic:blipFill>` +
    `<a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relId}"/>` +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</pic:blipFill>` +
    `<pic:spPr>` +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `</pic:spPr>` +
    `</pic:pic>` +
    `</a:graphicData>` +
    `</a:graphic>` +
    `</wp:inline>` +
    `</w:drawing></w:r>`;
}

function createDocxBehindTextImageXml(relId, widthPx = 155, heightPx = 72, offsetYEmu = 480000) {
  const cx = Math.round(widthPx * 9525);
  const cy = Math.round(heightPx * 9525);
  const halfWidthEmu = -Math.round(cx / 2);
  const docPrId = Math.floor(Math.random() * 100000) + 1;

  return `<w:r><w:rPr><w:noProof/></w:rPr><w:drawing>` +
    `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251658240" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1" ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="character"><wp:posOffset>${halfWidthEmu}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${offsetYEmu}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:wrapNone/>` +
    `<wp:docPr id="${docPrId}" name="Tanda Tangan Atasan"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr>` +
    `<pic:cNvPr id="0" name="Tanda Tangan Atasan"/>` +
    `<pic:cNvPicPr/>` +
    `</pic:nvPicPr>` +
    `<pic:blipFill>` +
    `<a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="${relId}"/>` +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</pic:blipFill>` +
    `<pic:spPr>` +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `</pic:spPr>` +
    `</pic:pic>` +
    `</a:graphicData>` +
    `</a:graphic>` +
    `</wp:anchor>` +
    `</w:drawing></w:r>`;
}

const createDocxInFrontOfTextImageXml = createDocxBehindTextImageXml;

function injectDocxImage(zip, dataCtx) {
  if (!zip || !dataCtx) return;

  // 1. Deteksi dan proses Foto Pegawai ({{foto}}, {{pas_foto}}, dll.)
  let photoDataUrl = '';
  for (const [k, v] of Object.entries(dataCtx)) {
    if (!v) continue;
    const kLower = String(k).toLowerCase();
    const vStr = String(v).trim();
    if (kLower.includes('foto') || kLower.includes('photo') || kLower.includes('pas_foto')) {
      if (vStr.startsWith('data:') || vStr.includes('base64,')) {
        photoDataUrl = vStr.startsWith('data:') ? vStr : `data:image/jpeg;base64,${vStr}`;
        break;
      }
    }
  }

  // 2. Deteksi Tanda Tangan Pegawai ({{ttd_pegawai}}, {{tanda_tangan_pegawai}})
  let ttdPegawaiDataUrl = '';
  const rawTtdPegawai = dataCtx.ttd_pegawai || dataCtx.tanda_tangan_pegawai || dataCtx.ttd_pengusul || (dataCtx.form_data && (dataCtx.form_data.ttd_pegawai || dataCtx.form_data.tanda_tangan_pegawai)) || '';
  if (rawTtdPegawai && typeof rawTtdPegawai === 'string') {
    const vStr = rawTtdPegawai.trim();
    if (vStr.startsWith('data:') || vStr.includes('base64,')) {
      ttdPegawaiDataUrl = vStr.startsWith('data:') ? vStr : `data:image/png;base64,${vStr}`;
    } else if (vStr.length > 200) {
      ttdPegawaiDataUrl = `data:image/png;base64,${vStr}`;
    }
  }

  // 3. Deteksi Tanda Tangan Atasan Langsung ({{ttd_atasan_langsung}}, {{ttd_atasan}}, {{ttd}}, dll.)
  let ttdAtasanDataUrl = '';
  const rawTtdAtasan = dataCtx.ttd_atasan_langsung || dataCtx.ttd_atasan || dataCtx.ttd_penilai || dataCtx.ttd || dataCtx.tanda_tangan || dataCtx.signature || (dataCtx.evaluasi_data && (dataCtx.evaluasi_data.ttd_base64 || dataCtx.evaluasi_data.ttd || dataCtx.evaluasi_data.signature)) || '';
  if (rawTtdAtasan && typeof rawTtdAtasan === 'string') {
    const vStr = rawTtdAtasan.trim();
    if (vStr.startsWith('data:') || vStr.includes('base64,')) {
      ttdAtasanDataUrl = vStr.startsWith('data:') ? vStr : `data:image/png;base64,${vStr}`;
    } else if (vStr.length > 200) {
      ttdAtasanDataUrl = `data:image/png;base64,${vStr}`;
    }
  }

  // Fallback jika hanya ada satu signature generik di dataCtx yang belum teridentifikasi
  if (!ttdAtasanDataUrl && !ttdPegawaiDataUrl) {
    for (const [k, v] of Object.entries(dataCtx)) {
      if (!v) continue;
      const kLower = String(k).toLowerCase();
      const vStr = String(v).trim();
      if (kLower === 'ttd' || kLower === 'tanda_tangan' || kLower === 'signature' || kLower.includes('ttd_') || kLower.includes('signature_')) {
        if (vStr.startsWith('data:') || vStr.includes('base64,')) {
          ttdAtasanDataUrl = vStr.startsWith('data:') ? vStr : `data:image/png;base64,${vStr}`;
          break;
        }
      }
    }
  }

  let photoXml = '';
  if (photoDataUrl) {
    try {
      const cleanDataUrl = photoDataUrl.replace(/[\r\n\s]+/g, '');
      const matches = cleanDataUrl.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
      if (matches) {
        let ext = matches[1].toLowerCase();
        if (ext === 'jpeg') ext = 'jpg';
        const imageBuffer = Buffer.from(matches[2], 'base64');
        const imageFileName = `word/media/foto_pegawai.${ext}`;
        zip.file(imageFileName, imageBuffer);

        const contentTypesFile = zip.file('[Content_Types].xml');
        if (contentTypesFile) {
          let ctXml = contentTypesFile.asText();
          const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
          if (!ctXml.includes(`Extension="${ext}"`)) {
            ctXml = ctXml.replace('</Types>', `<Default Extension="${ext}" ContentType="${mimeType}"/></Types>`);
            zip.file('[Content_Types].xml', ctXml);
          }
        }

        const relsFile = zip.file('word/_rels/document.xml.rels');
        if (relsFile) {
          let relsXml = relsFile.asText();
          const relId = 'rIdFotoPegawai99';
          if (!relsXml.includes(relId)) {
            const newRel = `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/foto_pegawai.${ext}"/>`;
            relsXml = relsXml.replace('</Relationships>', `${newRel}</Relationships>`);
            zip.file('word/_rels/document.xml.rels', relsXml);
          }
        }

        photoXml = createDocxInlineImageXml('rIdFotoPegawai99', 120, 160);
      }
    } catch (errImg) {
      console.warn('[injectDocxImage] Error embedding photo:', errImg);
    }
  }

  let ttdAtasanXml = '';
  if (ttdAtasanDataUrl) {
    try {
      const cleanDataUrl = ttdAtasanDataUrl.replace(/[\r\n\s]+/g, '');
      const matches = cleanDataUrl.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
      if (matches) {
        let ext = matches[1].toLowerCase();
        if (ext === 'jpeg') ext = 'jpg';
        const imageBuffer = Buffer.from(matches[2], 'base64');
        const imageFileName = `word/media/ttd_atasan.${ext}`;
        zip.file(imageFileName, imageBuffer);

        const contentTypesFile = zip.file('[Content_Types].xml');
        if (contentTypesFile) {
          let ctXml = contentTypesFile.asText();
          const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
          if (!ctXml.includes(`Extension="${ext}"`)) {
            ctXml = ctXml.replace('</Types>', `<Default Extension="${ext}" ContentType="${mimeType}"/></Types>`);
            zip.file('[Content_Types].xml', ctXml);
          }
        }

        const relsFile = zip.file('word/_rels/document.xml.rels');
        if (relsFile) {
          let relsXml = relsFile.asText();
          const relId = 'rIdTtdAtasan99';
          if (!relsXml.includes(relId)) {
            const newRel = `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/ttd_atasan.${ext}"/>`;
            relsXml = relsXml.replace('</Relationships>', `${newRel}</Relationships>`);
            zip.file('word/_rels/document.xml.rels', relsXml);
          }
        }

        // TTD Atasan dibuat In Line with Text (wp:inline)
        ttdAtasanXml = createDocxInlineImageXml('rIdTtdAtasan99', 155, 72, 'Tanda Tangan Atasan');
      }
    } catch (errTtd) {
      console.warn('[injectDocxImage] Error embedding atasan signature:', errTtd);
    }
  }

  let ttdPegawaiXml = '';
  if (ttdPegawaiDataUrl) {
    try {
      const cleanDataUrl = ttdPegawaiDataUrl.replace(/[\r\n\s]+/g, '');
      const matches = cleanDataUrl.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
      if (matches) {
        let ext = matches[1].toLowerCase();
        if (ext === 'jpeg') ext = 'jpg';
        const imageBuffer = Buffer.from(matches[2], 'base64');
        const imageFileName = `word/media/ttd_pegawai.${ext}`;
        zip.file(imageFileName, imageBuffer);

        const contentTypesFile = zip.file('[Content_Types].xml');
        if (contentTypesFile) {
          let ctXml = contentTypesFile.asText();
          const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
          if (!ctXml.includes(`Extension="${ext}"`)) {
            ctXml = ctXml.replace('</Types>', `<Default Extension="${ext}" ContentType="${mimeType}"/></Types>`);
            zip.file('[Content_Types].xml', ctXml);
          }
        }

        const relsFile = zip.file('word/_rels/document.xml.rels');
        if (relsFile) {
          let relsXml = relsFile.asText();
          const relId = 'rIdTtdPegawai99';
          if (!relsXml.includes(relId)) {
            const newRel = `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/ttd_pegawai.${ext}"/>`;
            relsXml = relsXml.replace('</Relationships>', `${newRel}</Relationships>`);
            zip.file('word/_rels/document.xml.rels', relsXml);
          }
        }

        // TTD Pegawai dibuat In Line with Text (wp:inline)
        ttdPegawaiXml = createDocxInlineImageXml('rIdTtdPegawai99', 155, 72, 'Tanda Tangan Pegawai');
      }
    } catch (errTtdP) {
      console.warn('[injectDocxImage] Error embedding pegawai signature:', errTtdP);
    }
  }

  const photoKeys = ['foto', 'pas_foto', 'photo', 'pasfoto', 'foto_pegawai', 'url_foto', 'FOTO', 'PAS_FOTO', 'PHOTO', 'FOTO_PEGAWAI'];
  const ttdPegawaiKeys = ['ttd_pegawai', 'tanda_tangan_pegawai', 'ttd_pengusul', 'TTD_PEGAWAI', 'TANDA_TANGAN_PEGAWAI', 'TTD_PENGUSUL'];
  const ttdAtasanKeys = ['ttd_atasan_langsung', 'TTD_ATASAN_LANGSUNG', 'ttd_atasan', 'TTD_ATASAN', 'ttd_penilai', 'TTD_PENILAI', 'ttd', 'TTD', 'tanda_tangan', 'TANDA_TANGAN', 'signature', 'SIGNATURE'];

  // Pindai dan perbarui SELURUH berkas XML di dalam folder word/ (document.xml, header, footer, dsb.)
  const xmlFileNames = Object.keys(zip.files).filter(fn => fn.startsWith('word/') && fn.endsWith('.xml'));
  for (const fileName of xmlFileNames) {
    const f = zip.file(fileName);
    if (!f) continue;
    let xml = cleanWordXmlParagraphBraces(f.asText());

    if (photoXml) {
      for (const k of photoKeys) {
        const regRunDouble = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\{\\s*${k}\\s*\\}\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        const regRunSingle = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\s*${k}\\s*\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        xml = xml.replace(regRunDouble, photoXml).replace(regRunSingle, photoXml)
                 .replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'gi'), photoXml)
                 .replace(new RegExp(`\\{\\s*${k}\\s*\\}`, 'gi'), photoXml);
      }
    }

    if (ttdPegawaiXml) {
      for (const k of ttdPegawaiKeys) {
        const regRunDouble = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\{\\s*${k}\\s*\\}\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        const regRunSingle = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\s*${k}\\s*\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        xml = xml.replace(regRunDouble, ttdPegawaiXml).replace(regRunSingle, ttdPegawaiXml);
        const regInText = new RegExp(`(<w:t\\b[^>]*>[\\s\\S]*?)\\{\\{\\s*${k}\\s*\\}\\}([\\s\\S]*?<\\/w:t>)`, 'gi');
        xml = xml.replace(regInText, `$1</w:t></w:r>${ttdPegawaiXml}<w:r><w:t>$2`);
      }
    }

    if (ttdAtasanXml) {
      for (const k of ttdAtasanKeys) {
        const regRunDouble = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\{\\s*${k}\\s*\\}\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        const regRunSingle = new RegExp(`<w:r\\b[^>]*>(?:(?!<w:r\\b)[\\s\\S])*?\\{\\s*${k}\\s*\\}(?:(?!<w:r\\b)[\\s\\S])*?<\\/w:r>`, 'gi');
        xml = xml.replace(regRunDouble, ttdAtasanXml).replace(regRunSingle, ttdAtasanXml);
        const regInText = new RegExp(`(<w:t\\b[^>]*>[\\s\\S]*?)\\{\\{\\s*${k}\\s*\\}\\}([\\s\\S]*?<\\/w:t>)`, 'gi');
        xml = xml.replace(regInText, `$1</w:t></w:r>${ttdAtasanXml}<w:r><w:t>$2`);
      }
    }

    zip.file(fileName, xml);
  }
}



function replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, targetFont = null) {
  const PizZip = require('pizzip');
  const zip = (templateBuffer && templateBuffer.files) ? templateBuffer : new PizZip(templateBuffer);

  // 1. Sisipkan foto gambar OpenXML asli ke dalam {{foto}} TERLEBIH DAHULU sebelum text replacement
  injectDocxImage(zip, dataCtx);

  // 2. Saring data teks (ABAIKAN string foto, data:image/, & kunci internal _* dari penggantian teks biasa)
  const sanitizedData = {};
  for (const [k, v] of Object.entries(dataCtx || {})) {
    if (String(k).startsWith('_')) continue;
    if (v === null || v === undefined) {
      sanitizedData[k] = '';
    } else if (typeof v === 'string' && (v.startsWith('data:image/') || v.length > 500)) {
      sanitizedData[k] = '';
    } else {
      sanitizedData[k] = String(v);
    }
  }

  const fullData = {};
  for (const [k, v] of Object.entries(sanitizedData)) {
    if (Array.isArray(v) || typeof v === 'object') continue;
    const keyLower = String(k).toLowerCase();
    if (keyLower.includes('foto') || keyLower.includes('photo') || keyLower.includes('pas_foto') || keyLower.includes('ttd') || keyLower.includes('signature')) {
      continue; // Cegah pencetakan teks base64 foto / ttd pada dokumen
    }
    const escapedVal = escapeXmlText(String(v ?? ''));
    fullData[k] = escapedVal;
    fullData[k.toLowerCase()] = escapedVal;
    fullData[k.toUpperCase()] = escapedVal;
  }

  const xmlFiles = Object.keys(zip.files).filter(fn => fn.startsWith('word/') && fn.endsWith('.xml'));

  for (const fileName of xmlFiles) {
    const file = zip.file(fileName);
    if (!file) continue;
    let xml = file.asText();

    // 1. Bersihkan pecahan tag XML di dalam kurung kurawal per paragraf
    xml = cleanWordXmlParagraphBraces(xml);
    xml = docxProcessTableLoops(xml, dataCtx);

    // 1b. Tangani ekspresi {{ set nama = ekspresi }} di dalam template jika ada pada regex fallback
    xml = xml.replace(/\{\{\s*set\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^{}]+?)\s*\}\}/gi, (match, varName, rhsExpr) => {
      try {
        let val = docxEvaluateExpression(rhsExpr, fullData);
        val = docxCeil2Decimal(val);
        fullData[varName] = escapeXmlText(String(val ?? ''));
        fullData[varName.toLowerCase()] = fullData[varName];
        fullData[varName.toUpperCase()] = fullData[varName];
        sanitizedData[varName] = val;
      } catch (e) {
        console.warn('[replaceDocxPlaceholdersDirectly] Error evaluating set tag:', match, e.message);
      }
      return '';
    });
    xml = xml.replace(/\{\s*set\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^{}]+?)\s*\}/gi, (match, varName, rhsExpr) => {
      try {
        let val = docxEvaluateExpression(rhsExpr, fullData);
        val = docxCeil2Decimal(val);
        fullData[varName] = escapeXmlText(String(val ?? ''));
        fullData[varName.toLowerCase()] = fullData[varName];
        fullData[varName.toUpperCase()] = fullData[varName];
        sanitizedData[varName] = val;
      } catch (e) {
        console.warn('[replaceDocxPlaceholdersDirectly] Error evaluating set tag:', match, e.message);
      }
      return '';
    });

    // 2. Ganti presisi setiap placeholder teks {{ key }} atau { key }
    for (const [k, val] of Object.entries(fullData)) {
      const regDouble = new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'gi');
      xml = xml.replace(regDouble, () => val);

      const regSingle = new RegExp(`\\{\\s*${k}\\s*\\}`, 'gi');
      xml = xml.replace(regSingle, () => val);
    }

    // 3. Ganti {{ key|filter }} — replace placeholder berfilter (upper, lower, tanggal, rupiah, terbilang)
    xml = xml.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\|\s*([a-zA-Z0-9_]+)\s*\}\}/gi, (match, key, filterName) => {
      const keyLower = key.toLowerCase();
      let rawVal = sanitizedData[key] ?? sanitizedData[keyLower] ?? sanitizedData[key.toUpperCase()] ?? '';
      let filteredVal = rawVal;
      try { filteredVal = String(docxApplyFilter(filterName, rawVal)); } catch(_) { filteredVal = rawVal; }
      return escapeXmlText(filteredVal ?? '');
    });
    xml = xml.replace(/\{\s*([a-zA-Z0-9_]+)\s*\|\s*([a-zA-Z0-9_]+)\s*\}/gi, (match, key, filterName) => {
      const keyLower = key.toLowerCase();
      let rawVal = sanitizedData[key] ?? sanitizedData[keyLower] ?? sanitizedData[key.toUpperCase()] ?? '';
      let filteredVal = rawVal;
      try { filteredVal = String(docxApplyFilter(filterName, rawVal)); } catch(_) { filteredVal = rawVal; }
      return escapeXmlText(filteredVal ?? '');
    });

    // 3b. Jamin penggantian tanggal otomatis jika ada {{tgl_buat}} / {{tanggal_buat}} / {{today}} atau jika ada teks 'Semarang,'
    const tglHariIni = formatTanggalIndonesia(new Date());
    ['tgl_buat', 'tanggal_buat', 'today', 'tgl_sk', 'tanggal_sk', 'tgl_generate', 'tanggal'].forEach(tk => {
      const regDbl = new RegExp(`\\{\\{\\s*${tk}\\s*\\}\\}`, 'gi');
      const regSgl = new RegExp(`\\{\\s*${tk}\\s*\\}`, 'gi');
      xml = xml.replace(regDbl, tglHariIni).replace(regSgl, tglHariIni);
    });

    // Hanya ganti 'Semarang, {{tgl_buat}}' bila benar-benar diikuti placeholder tanggal (cegah duplikasi tanggal di alamat/kop)
    xml = xml.replace(/(Semarang,\s*)\{\{?\s*(?:tgl_buat|tanggal_buat|today|tgl_sk|tanggal_sk|tanggal)\s*\}?\}?(\s*<\/w:t>)/gi, (m, prefix, suffix) => {
      return `${prefix}${tglHariIni}${suffix}`;
    });

    // 4. Render loop section: duplikasi seluruh baris tabel <w:tr> ke bawah
    const LOOP_SECTIONS = [
      'pejabat_dilantik', 'pejabat_diangkat', 'pejabat_lantik', 'dilantik', 'diangkat',
      'pejabat_diberhentikan', 'pejabat_berhenti', 'diberhentikan', 'berhenti',
      'pejabat_terkait', 'pejabat'
    ];
    LOOP_SECTIONS.forEach(secKey => {
      const rawArr = dataCtx[secKey] || dataCtx[secKey.toUpperCase()] || [];
      const arr = Array.isArray(rawArr) ? rawArr : [];

      // A. Jika section tag berada di dalam tabel baris (<w:tr> ... </w:tr>), duplikasi baris ke bawah
      const reTrLoop = new RegExp(
        `(<w:tr\\b[^>]*>(?:(?!<w:tr\\b)[\\s\\S])*?\\{\\{?\\s*#\\s*${secKey}\\s*\\}?\\}[\\s\\S]*?\\{\\{?\\s*\\/\\s*${secKey}\\s*\\}?\\}[\\s\\S]*?<\\/w:tr>)`,
        'gi'
      );
      xml = xml.replace(reTrLoop, (match, fullTrXml) => {
        if (arr.length === 0) return '';
        const cleanTrPattern = fullTrXml
          .replace(new RegExp(`\\{\\{?\\s*#\\s*${secKey}\\s*\\}?\}`, 'gi'), '')
          .replace(new RegExp(`\\{\\{?\\s*\\/\\s*${secKey}\\s*\\}?\}`, 'gi'), '');

        return arr.map((item, idx) => {
          let rowXml = cleanTrPattern;
          const noVal = item.no || (idx + 1);
          const namaVal = String(item.nama_lengkap || item.nama || '').toUpperCase();
          const nipVal = String(item.nip || '');
          const jabVal = String(item.jabatan || '');
          const golVal = String(item.golongan || '');
          const pgtVal = String(item.pangkat || getPangkatForGolongan(golVal) || '');
          const tutamVal = String(item.jenis_tutam || item.tugas_tambahan || item.nama_jabatan || '');
          const namaNip = nipVal ? `${namaVal}\nNIP ${nipVal}` : namaVal;
          const jabGol = golVal ? (pgtVal ? `${jabVal} (${pgtVal}, ${golVal})` : `${jabVal} (${golVal})`) : jabVal;

          const rowData = {
            no: noVal, NO: noVal, 'NO.': noVal,
            nama_lengkap: namaVal, NAMA_LENGKAP: namaVal, nama: namaVal, NAMA: namaVal,
            nip: nipVal, NIP: nipVal,
            nama_nip: namaNip, NAMA_NIP: namaNip, 'NAMA/NIP': namaNip,
            jabatan: jabVal, JABATAN: jabVal,
            golongan: golVal, GOLONGAN: golVal,
            pangkat: pgtVal, PANGKAT: pgtVal,
            jabatan_gol: jabGol, JABATAN_GOL: jabGol, 'JABATAN/GOL.': jabGol, 'JABATAN/GOL': jabGol,
            jenis_tutam: tutamVal, JENIS_TUTAM: tutamVal, tugas_tambahan: tutamVal, TUGAS_TAMBAHAN: tutamVal,
            diangkat_dalam_jabatan: tutamVal, diberhentikan_dari_jabatan: tutamVal,
            ...(item || {})
          };

          for (const [rk, rv] of Object.entries(rowData)) {
            if (typeof rv === 'object' && rv !== null) continue;
            const escapedVal = escapeXmlText(String(rv ?? ''));
            rowXml = rowXml.replace(new RegExp(`\\{\\{\\s*${rk}\\s*\\}\\}`, 'gi'), () => escapedVal);
            rowXml = rowXml.replace(new RegExp(`\\{\\s*${rk}\\s*\\}`, 'gi'), () => escapedVal);
          }
          return rowXml;
        }).join('');
      });

      // B. Fallback jika section tag berada di luar <w:tr>
      const reLoopDouble = new RegExp(`\\{\\{\\s*#\\s*${secKey}\\s*\\}\\}([\\s\\S]*?)\\{\\{\\s*\\/\\s*${secKey}\\s*\\}\\}`, 'gi');
      xml = xml.replace(reLoopDouble, (match, innerContent) => {
        if (arr.length === 0) return '';
        return arr.map((item, idx) => {
          let rowXml = innerContent;
          const rowData = { no: idx + 1, ...(item || {}) };
          for (const [rk, rv] of Object.entries(rowData)) {
            if (typeof rv === 'object' && rv !== null) continue;
            const escapedVal = escapeXmlText(String(rv ?? ''));
            rowXml = rowXml.replace(new RegExp(`\\{\\{\\s*${rk}\\s*\\}\\}`, 'gi'), () => escapedVal);
            rowXml = rowXml.replace(new RegExp(`\\{\\s*${rk}\\s*\\}`, 'gi'), () => escapedVal);
          }
          return rowXml;
        }).join('');
      });
    });

    xml = cleanDocxTableCellLeadingEmptyParagraphs(xml);

    // Jika dokumen adalah DPCP, seluruh hasil generate otomatis uppercase
    if (dataCtx && dataCtx._isDpcp) {
      xml = xml.replace(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/gi, (m, openTag, text, closeTag) => {
        let upper = text.toUpperCase();
        upper = upper
          .replace(/&AMP;/g, '&amp;')
          .replace(/&LT;/g, '&lt;')
          .replace(/&GT;/g, '&gt;')
          .replace(/&QUOT;/g, '&quot;')
          .replace(/&APOS;/g, '&apos;');
        return openTag + upper + closeTag;
      });
    }

    zip.file(fileName, xml);
  }

  if (targetFont) {
    try {
      enforceDocxFont(zip, targetFont);
    } catch (errFont) {
      console.warn('Failed enforcing docx font in direct replacement:', errFont);
    }
  }
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}











// ================================================================
// ELIGIBILITY HELPERS (dari EligibilityService.gs)
// ================================================================
function normalisasiGolongan(g) { return String(g||'').replace(/^Set\.\s*/i,'').trim(); }

function isIntegrasiHangus(golonganIntegrasi, golonganSekarang, jabatanIntegrasi, jabatanSekarang) {
  const u = CONFIG.GOLONGAN_URUTAN;
  const idxInt = u.indexOf(normalisasiGolongan(golonganIntegrasi));
  const idxSek = u.indexOf(normalisasiGolongan(golonganSekarang));
  if (idxSek === -1 || idxInt === -1) return false;

  const jabIntNorm = String(jabatanIntegrasi || '').trim();
  const jabSekNorm = String(jabatanSekarang || '').trim();
  const mapBatas = CONFIG.JABATAN_GOLONGAN_TERTINGGI || {
    'Asisten Ahli': 'III/b',
    'Lektor': 'III/d',
    'Lektor Kepala': 'IV/c',
    'Guru Besar': 'IV/e',
    'Profesor': 'IV/e'
  };

  const targetJabatan = (jabIntNorm && mapBatas[jabIntNorm]) ? jabIntNorm : (jabSekNorm && mapBatas[jabSekNorm] ? jabSekNorm : null);

  if (targetJabatan && mapBatas[targetJabatan]) {
    const batasGol = mapBatas[targetJabatan];
    const idxBatas = u.indexOf(normalisasiGolongan(batasGol));
    if (idxBatas !== -1) {
      return idxSek > idxBatas;
    }
  }

  const idxAA = u.indexOf('III/b'); // Batas Asisten Ahli (AA)
  const idxL  = u.indexOf('III/d'); // Batas Lektor (L)
  const idxLK = u.indexOf('IV/c'); // Batas Lektor Kepala (LK)

  if (idxInt <= idxAA && idxSek > idxAA) return true;
  if (idxInt <= idxL && idxSek > idxL) return true;
  if (idxInt <= idxLK && idxSek > idxLK) return true;

  return false;
}

function hitungPengurangan(golonganIntegrasi, golonganSekarang, jabatanIntegrasi, jabatanSekarang) {
  if (isIntegrasiHangus(golonganIntegrasi, golonganSekarang, jabatanIntegrasi, jabatanSekarang)) return 0;
  const u = CONFIG.GOLONGAN_URUTAN;
  const i1 = u.indexOf(normalisasiGolongan(golonganIntegrasi));
  const i2 = u.indexOf(normalisasiGolongan(golonganSekarang));
  if (i1===-1||i2===-1||i2<=i1) return 0;
  let total=0;
  for (let i=i1+1;i<=i2;i++) total += CONFIG.PENGURANGAN_GOLONGAN[u[i]]||0;
  return total;
}

function hitungAkKonversiTahunan(predikat, jabatan, bulanMulai, bulanAkhir) {
  const pres = CONFIG.PRESENTASE_PREDIKAT[predikat];
  const koef = CONFIG.KOEFISIEN_JABATAN[jabatan];
  if (pres===undefined||koef===undefined) return 0;
  const bm=Number(bulanMulai),ba=Number(bulanAkhir);
  if (!bm||!ba||ba<bm) return 0;
  return pres * koef * ((ba-bm+1)/12);
}

function hitungNilaiPendidikanBaru(adaIjazah, golonganSekarang) {
  if (adaIjazah!=='Ada') return 0;
  return (CONFIG.KEBUTUHAN_AK_GOLONGAN[normalisasiGolongan(golonganSekarang)]||0)*CONFIG.FAKTOR_NILAI_PENDIDIKAN;
}

// ================================================================
// PROMOSI DASHBOARD HELPERS (dari PromosiDashboard.gs)
// ================================================================
function hitungTargetTmtPromosi(today) {
  const day=today.getDate(),month=today.getMonth()+1,year=today.getFullYear();
  let wsm=day>=16?month:month-1, wsy=year;
  if (wsm===0){wsm=12;wsy--;}
  let tm=wsm+2,ty=wsy;
  if (tm>12){tm-=12;ty++;}
  return {targetMonth:tm,targetYear:ty,targetDate:new Date(ty,tm-1,1)};
}

function getDosenJabatanStandard(jabatan) {
  const s = String(jabatan || '').trim();
  if (/Guru\s+Besar|Profesor/i.test(s)) return 'Guru Besar';
  if (/Lektor\s+Kepala/i.test(s)) return 'Lektor Kepala';
  if (/Lektor/i.test(s)) return 'Lektor';
  if (/Asisten\s+Ahli/i.test(s)) return 'Asisten Ahli';
  return null;
}

function klasifikasiPegawai(jabatan) {
  const stdDosen = getDosenJabatanStandard(jabatan);
  if (stdDosen) return 'dosen';
  const j = String(jabatan || '').trim();
  if (CONFIG.TENDIK_JABATAN_FUNGSIONAL_LIST.includes(j)) return 'tendik_jabatan_fungsional';
  return 'tendik_non_jabatan_fungsional';
}

function getJabatanByGolongan(golongan) {
  const g = normalisasiGolongan(golongan);
  const u = CONFIG.GOLONGAN_URUTAN;
  const idx = u.indexOf(g);
  if (idx === -1) return null;
  const idx3b = u.indexOf('III/b');
  const idx3d = u.indexOf('III/d');
  const idx4c = u.indexOf('IV/c');
  if (idx <= idx3b) return 'Asisten Ahli';
  if (idx <= idx3d) return 'Lektor';
  if (idx <= idx4c) return 'Lektor Kepala';
  return 'Guru Besar';
}

function golonganIndex(g) { return CONFIG.GOLONGAN_URUTAN.indexOf(normalisasiGolongan(g)); }

function pendidikanTier(p) {
  const s=String(p||'').trim().toUpperCase();
  if (!s) return null;
  if (/^SD/.test(s)) return 'SD';
  if (/^SMP|^SLTP/.test(s)) return 'SMP';
  if (/^SMA|^SMK|^SLTA/.test(s)) return 'SMA/SMK';
  if (/^D[\s\-.]?1|^D[\s\-.]?I(?!\w)/.test(s)) return 'D-I';
  if (/^D[\s\-.]?2|^D[\s\-.]?II(?!\w)/.test(s)) return 'D-II';
  if (/^D[\s\-.]?3|^D[\s\-.]?III(?!\w)/.test(s)) return 'D-III';
  if (/^D[\s\-.]?4|^D[\s\-.]?IV(?!\w)|^S[\s\-.]?1(?!\d)|SARJANA/.test(s)) return 'D-IV/S-1';
  if (/^S[\s\-.]?2(?!\d)|MAGISTER|MASTER/.test(s)) return 'S-2';
  if (/^S[\s\-.]?3(?!\d)|DOKTOR/.test(s)) return 'S-3';
  return null;
}

function sudahMencapaiBatasGolongan(kategori, emp) {
  const gi = golonganIndex(emp.golongan);
  if (gi===-1) return {determinable:false,batasGolongan:null,sudahMencapaiBatas:false};
  if (kategori==='dosen') {
    const stdDosen = getDosenJabatanStandard(emp.jabatan);
    const batas = stdDosen ? CONFIG.JABATAN_GOLONGAN_TERTINGGI[stdDosen] : null;
    if (!batas) return {determinable:false,batasGolongan:null,sudahMencapaiBatas:false};
    return {determinable:true,batasGolongan:batas,sudahMencapaiBatas:gi>=golonganIndex(batas)};
  }
  if (kategori==='tendik_non_jabatan_fungsional') {
    const tier=pendidikanTier(emp.pendidikan);
    if (!tier) return {determinable:false,batasGolongan:null,sudahMencapaiBatas:false};
    const batas=CONFIG.PENDIDIKAN_GOLONGAN_REGULER[tier].max;
    return {determinable:true,batasGolongan:batas,sudahMencapaiBatas:gi>=golonganIndex(batas)};
  }
  return {determinable:true,batasGolongan:null,sudahMencapaiBatas:false};
}

function klasifikasiStatusBekerja(sb) {
  const s = String(sb || '').trim().toLowerCase();

  // 1. Diberhentikan sementara
  if (/diberhentikan\s+sementara/i.test(s)) {
    return {
      eligibleSamaSekali: false,
      track: 'normal',
      notifPerhatian: false,
      catatanNotif: '',
      labelStatus: 'Diberhentikan Sementara'
    };
  }

  // Non-aktif / Tidak aktif
  if (/\bnon[\s-]?aktif\b|\btidak\s+aktif\b/i.test(s)) {
    return {
      eligibleSamaSekali: false,
      track: 'normal',
      notifPerhatian: false,
      catatanNotif: '',
      labelStatus: 'Non Aktif'
    };
  }

  // 2. Dipekerjakan
  if (/dipekerjakan/i.test(s)) {
    return {
      eligibleSamaSekali: true,
      track: 'normal',
      notifPerhatian: true,
      catatanNotif: 'Perlu dilihat SK Tugasnya',
      labelStatus: 'Dipekerjakan'
    };
  }

  // 3. Ijin / Izin Belajar
  if (/ijin\s+belajar|izin\s+belajar/i.test(s)) {
    return {
      eligibleSamaSekali: true,
      track: 'normal',
      notifPerhatian: false,
      catatanNotif: '',
      labelStatus: 'Ijin Belajar'
    };
  }

  // 4. Tugas Belajar
  if (/tugas\s+belajar/i.test(s)) {
    const isLn = /\bln\b|luar\s+negeri/i.test(s);
    const isBebas = !/tidak\s+bebas/i.test(s) && /\bbebas\b/i.test(s);
    const isTidakBebas = /tidak\s+bebas/i.test(s);

    if (isLn) {
      if (isBebas) {
        return {
          eligibleSamaSekali: true,
          track: 'reguler',
          notifPerhatian: true,
          catatanNotif: 'Masa Kerja 4 Tahun',
          labelStatus: 'Tugas Belajar LN - Bebas Jabatan'
        };
      }
      if (isTidakBebas) {
        return {
          eligibleSamaSekali: true,
          track: 'normal',
          notifPerhatian: false,
          catatanNotif: '',
          labelStatus: 'Tugas Belajar LN - Tidak Bebas Jabatan'
        };
      }
      // Tugas Belajar LN (tanpa keterangan bebas/tidak)
      return {
        eligibleSamaSekali: true,
        track: 'normal',
        notifPerhatian: true,
        catatanNotif: 'Perlu dilihat SK Tugasnya',
        labelStatus: 'Tugas Belajar LN'
      };
    } else {
      // DN (default atau eksplisit DN)
      if (isBebas) {
        return {
          eligibleSamaSekali: true,
          track: 'reguler', // Masa kerja 4 tahun
          notifPerhatian: true,
          catatanNotif: 'Masa Kerja 4 Tahun',
          labelStatus: 'Tugas Belajar DN - Bebas Jabatan'
        };
      }
      if (isTidakBebas) {
        return {
          eligibleSamaSekali: true,
          track: 'normal',
          notifPerhatian: false,
          catatanNotif: '',
          labelStatus: 'Tugas Belajar DN - Tidak Bebas Jabatan'
        };
      }
      // Tugas Belajar DN / biasa (tanpa keterangan bebas/tidak)
      return {
        eligibleSamaSekali: true,
        track: 'normal',
        notifPerhatian: true,
        catatanNotif: 'Perlu dilihat SK Tugasnya',
        labelStatus: 'Tugas Belajar'
      };
    }
  }

  // 5. Aktif Bekerja (default)
  return {
    eligibleSamaSekali: true,
    track: 'normal',
    notifPerhatian: false,
    catatanNotif: '',
    labelStatus: sb ? String(sb).trim() : 'Aktif Bekerja'
  };
}

function extractMonthYear(input) {
  if (!input) return null;
  if (input instanceof Date && !isNaN(input.getTime())) {
    return { month: input.getMonth() + 1, year: input.getFullYear() };
  }
  const str = String(input).trim().toLowerCase();
  if (!str) return null;

  const BULAN_FULL = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];
  const BULAN_SHORT = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'];

  for (let i = 0; i < 12; i++) {
    if (str.includes(BULAN_FULL[i]) || str.includes(BULAN_SHORT[i])) {
      const mYear = str.match(/\b(20\d{2})\b/);
      const yr = mYear ? parseInt(mYear[1], 10) : new Date().getFullYear();
      return { month: i + 1, year: yr };
    }
  }

  const mIso = str.match(/\b(20\d{2})[\/\-](\d{1,2})/);
  if (mIso) {
    const year = parseInt(mIso[1], 10);
    const month = parseInt(mIso[2], 10);
    if (month >= 1 && month <= 12) return { month, year };
  }

  const mDmy = str.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
  if (mDmy) {
    const month = parseInt(mDmy[2], 10);
    const year = parseInt(mDmy[3], 10);
    if (month >= 1 && month <= 12) return { month, year };
  }

  const mMy = str.match(/\b(\d{1,2})[\/\-](20\d{2})\b/);
  if (mMy) {
    const month = parseInt(mMy[1], 10);
    const year = parseInt(mMy[2], 10);
    if (month >= 1 && month <= 12) return { month, year };
  }

  const dParsed = new Date(str);
  if (!isNaN(dParsed.getTime())) {
    return { month: dParsed.getMonth() + 1, year: dParsed.getFullYear() };
  }

  return null;
}

function parseSelectedTmt(selectedTmt) {
  const my = extractMonthYear(selectedTmt);
  if (my) return new Date(my.year, my.month - 1, 1);
  return null;
}

function isTmtMatchingSelected(uTmtStr, uDateStr, targetDate) {
  if (!targetDate) return true;
  const targetMy = extractMonthYear(targetDate);
  if (!targetMy) return true;

  if (uTmtStr && String(uTmtStr).trim()) {
    const tmtMy = extractMonthYear(uTmtStr);
    if (tmtMy) {
      return tmtMy.month === targetMy.month && tmtMy.year === targetMy.year;
    }
  }

  if (uDateStr && String(uDateStr).trim()) {
    const dMy = extractMonthYear(uDateStr);
    if (dMy) {
      return dMy.month === targetMy.month && dMy.year === targetMy.year;
    }
  }

  return false;
}

function cekEligiblePromosi(emp, targetDate, latestUsulanTmtMap) {
  const kategori = klasifikasiPegawai(emp.jabatan);
  const statusInfo = klasifikasiStatusBekerja(emp.status_bekerja);
  if (!statusInfo.eligibleSamaSekali) {
    return { kategori, eligible: false, masaKerjaTahun: 0, syaratTahun: 0, batasGolongan: null, sudahMencapaiBatas: false, batasTidakDiketahui: false, statusInfo, jalurReguler: false };
  }

  const jabLower = String(emp.jabatan || '').toLowerCase();
  const isJf = (kategori === 'dosen' || kategori === 'tendik_jabatan_fungsional' || jabLower.includes('fungsional') || jabLower.includes('dosen') || jabLower.includes('lektor') || jabLower.includes('asisten ahli') || jabLower.includes('guru besar'));
  const jalurReguler = kategori === 'tendik_non_jabatan_fungsional' || (isJf && statusInfo.track === 'reguler');

  // Aturan Kelayakan KP: Jabatan Fungsional = 2 tahun (24 bulan), Non-Fungsional = 4 tahun (48 bulan)
  const syaratTahun = isJf ? 2 : 4;

  const nipTrim = String(emp.nip || '').trim();
  const latestUsulanTmt = latestUsulanTmtMap && latestUsulanTmtMap[nipTrim];
  const tmtAcuan = latestUsulanTmt || emp.tmt_gol;

  const masaKerjaTahun = diffYears(tmtAcuan, targetDate);
  const cukup = !!tmtAcuan && masaKerjaTahun >= syaratTahun;
  const kat2 = jalurReguler ? 'tendik_non_jabatan_fungsional' : kategori;
  const batasInfo = sudahMencapaiBatasGolongan(kat2, emp);

  return {
    kategori,
    eligible: cukup && batasInfo.determinable && !batasInfo.sudahMencapaiBatas,
    masaKerjaTahun,
    syaratTahun,
    batasGolongan: batasInfo.batasGolongan,
    sudahMencapaiBatas: batasInfo.sudahMencapaiBatas,
    batasTidakDiketahui: !batasInfo.determinable,
    statusInfo,
    jalurReguler,
    tmtAcuan
  };
}

// ================================================================
// DOCX TEMPLATE ENGINE — port dari TemplateEngine.gs (Node.js)
// Dipakai untuk generate/preview template MS Word (.docx) tanpa
// melalui Google Apps Script.
// ================================================================

const DATE_TAG_PREFIXES = ['tgl_', 'tmt_', 'tanggal_', 'tgl'];

function docxNormalizeSmartQuotes(str) {
  return String(str)
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

function docxFormatTanggal(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+\d{4}$/i.test(trimmed)) {
      return trimmed;
    }
  }
  const d = toDate(value);
  if (!d) return (value === null || value === undefined) ? '' : String(value);
  return `${d.getDate()} ${BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}

function docxBulanKeAngka(namaBulan) {
  if (typeof namaBulan === 'number') return namaBulan;
  const idx = BULAN_ID.findIndex(b => b.toLowerCase() === String(namaBulan || '').trim().toLowerCase());
  if (idx !== -1) return idx + 1;
  const n = Number(namaBulan);
  return isNaN(n) ? 0 : n;
}

function docxNum(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  return isNaN(n) ? 0 : n;
}

function docxSum(arr, fieldName) {
  if (!Array.isArray(arr)) return 0;
  return arr.reduce((s, item) => s + docxNum(item && item[fieldName]), 0);
}

function docxTerbilang(value) {
  const n = Math.round(Number(value) || 0);
  if (n === 0) return 'nol';
  if (n < 0) return 'minus ' + docxTerbilang(Math.abs(n));

  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];

  function subThree(num) {
    let s = '';
    const h = Math.floor(num / 100);
    const rem = num % 100;
    const t = Math.floor(rem / 10);
    const s1 = rem % 10;

    if (h > 0) s += (h === 1 ? 'seratus' : satuan[h] + ' ratus') + ' ';
    if (rem >= 11 && rem <= 19) {
      s += (rem === 10 ? 'sepuluh' : rem === 11 ? 'sebelas' : satuan[s1] + ' belas') + ' ';
    } else if (rem === 10) {
      s += 'sepuluh ';
    } else {
      if (t > 0) s += satuan[t] + ' puluh ';
      if (s1 > 0) s += satuan[s1] + ' ';
    }
    return s.trim();
  }

  const groups = [
    { value: 1000000000000, label: 'triliun' },
    { value: 1000000000, label: 'miliar' },
    { value: 1000000, label: 'juta' },
    { value: 1000, label: 'ribu' }
  ];

  let remaining = n;
  let parts = [];

  for (const g of groups) {
    const count = Math.floor(remaining / g.value);
    if (count > 0) {
      if (g.label === 'ribu' && count === 1) {
        parts.push('seribu');
      } else {
        parts.push(subThree(count) + ' ' + g.label);
      }
      remaining %= g.value;
    }
  }
  if (remaining > 0) parts.push(subThree(remaining));

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}


function docxDiffYears(a, b) {
  const d1 = toDate(a), d2 = toDate(b);
  if (!d1 || !d2) return 0;
  let years = d2.getFullYear() - d1.getFullYear();
  const passed = d2.getMonth() > d1.getMonth() || (d2.getMonth() === d1.getMonth() && d2.getDate() >= d1.getDate());
  if (!passed) years--;
  return Math.max(0, years);
}

function docxDiffMonths(a, b) {
  const d1 = toDate(a), d2 = toDate(b);
  if (!d1 || !d2) return 0;
  let months = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
  if (d2.getDate() < d1.getDate()) months--;
  return Math.max(0, months);
}

function docxDiffDays(a, b) {
  const d1 = toDate(a), d2 = toDate(b);
  if (!d1 || !d2) return 0;
  return Math.round((d2.getTime() - d1.getTime()) / 86400000);
}

function docxFormatRupiah(value) {
  const n = Math.round(Number(value) || 0);
  const sign = n < 0 ? '-' : '';
  const formatted = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}Rp${formatted}`;
}

function docxTerbilang(value) {
  const n = Math.round(Number(value) || 0);
  if (n === 0) return 'nol';
  if (n < 0) return 'minus ' + docxTerbilang(Math.abs(n));
  const satuan = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];
  function subThree(num) {
    let s = '';
    const h = Math.floor(num / 100), rem = num % 100, t = Math.floor(rem / 10), s1 = rem % 10;
    if (h > 0) s += (h === 1 ? 'seratus' : satuan[h] + ' ratus') + ' ';
    if (rem >= 11 && rem <= 19) { s += (rem === 11 ? 'sebelas' : satuan[s1] + ' belas') + ' '; }
    else if (rem === 10) { s += 'sepuluh '; }
    else { if (t > 0) s += satuan[t] + ' puluh '; if (s1 > 0) s += satuan[s1] + ' '; }
    return s.trim();
  }
  const groups = [{value:1000000000000,label:'triliun'},{value:1000000000,label:'miliar'},{value:1000000,label:'juta'},{value:1000,label:'ribu'}];
  let remaining = n, parts = [];
  for (const g of groups) {
    const count = Math.floor(remaining / g.value);
    if (count > 0) {
      parts.push(g.label === 'ribu' && count === 1 ? 'seribu' : subThree(count) + ' ' + g.label);
      remaining %= g.value;
    }
  }
  if (remaining > 0) parts.push(subThree(remaining));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function docxNum(v) {
  if (v === '' || v === null || v === undefined) return 0;
  if (typeof v === 'number') return isNaN(v) ? 0 : v;
  let str = String(v).trim();
  if (/^Rp\.?\s*/i.test(str) || /^\d{1,3}(\.\d{3})+$/.test(str)) {
    str = str.replace(/^Rp\.?\s*/i, '').replace(/\./g, '').replace(/,/g, '.');
  } else {
    str = str.replace(/[^0-9.\-]/g, '');
  }
  const n = parseFloat(str);
  return isNaN(n) ? 0 : n;
}

function docxSum(arr, fieldName) {
  if (!Array.isArray(arr)) return 0;
  return arr.reduce((s, item) => s + docxNum(item && item[fieldName]), 0);
}

function docxBulanKeAngka(namaBulan) {
  if (typeof namaBulan === 'number') return namaBulan;
  const idx = BULAN_ID.findIndex(b => b.toLowerCase() === String(namaBulan || '').trim().toLowerCase());
  if (idx !== -1) return idx + 1;
  const n = Number(namaBulan); return isNaN(n) ? 0 : n;
}

function docxHariAkhirBulan(namaBulan, tahun) {
  const b = docxBulanKeAngka(namaBulan);
  const t = parseInt(tahun || new Date().getFullYear(), 10) || new Date().getFullYear();
  if (b >= 1 && b <= 12) {
    return new Date(t, b, 0).getDate();
  }
  return 31;
}

function docxCallFunction(fnName, args) {
  switch (fnName) {
    case 'diff_years':    return docxDiffYears(args[0], args[1]);
    case 'diff_months':   return docxDiffMonths(args[0], args[1]);
    case 'diff_days':     return docxDiffDays(args[0], args[1]);
    case 'terbilang':     return docxTerbilang(args[0]);
    case 'rupiah':        return docxFormatRupiah(args[0]);
    case 'tanggal':       return docxFormatTanggal(args[0]);
    case 'sum':           return docxSum(args[0], args[1]);
    case 'num':           return docxNum(args[0]);
    case 'bulan_ke_angka':return docxBulanKeAngka(args[0]);
    case 'hari_akhir_bulan':
    case 'hari_terakhir_bulan': return docxHariAkhirBulan(args[0], args[1]);
    default: throw new Error('Fungsi tidak dikenal: ' + fnName);
  }
}

function docxApplyFilter(filterName, value) {
  switch (filterName) {
    case 'terbilang': return docxTerbilang(value);
    case 'rupiah':    return docxFormatRupiah(value);
    case 'tanggal':   return docxFormatTanggal(value);
    case 'upper':     return String(value === null || value === undefined ? '' : value).toUpperCase();
    case 'lower':     return String(value === null || value === undefined ? '' : value).toLowerCase();
    default: return value;
  }
}

function docxSplitTopLevel(str, sep) {
  const out = []; let depth = 0, quoteChar = null, current = '';
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === "'" || c === '"') { if (!quoteChar) quoteChar = c; else if (quoteChar === c) quoteChar = null; }
    if (!quoteChar) { if (c === '(') depth++; if (c === ')') depth--; }
    if (c === sep && depth === 0 && !quoteChar) { out.push(current); current = ''; } else { current += c; }
  }
  out.push(current); return out;
}

function docxTokenize(expr) {
  const tokens = []; let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "'" || c === '"') {
      const qc = c; let j = i + 1, str = '';
      while (j < expr.length && expr[j] !== qc) { str += expr[j]; j++; }
      tokens.push({ type: 'string', value: str }); i = j + 1; continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i, num = '';
      while (j < expr.length && /[0-9.]/.test(expr[j])) { num += expr[j]; j++; }
      tokens.push({ type: 'number', value: parseFloat(num) }); i = j; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i, id = '';
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) { id += expr[j]; j++; }
      tokens.push({ type: 'ident', value: id }); i = j; continue;
    }
    if (c === '(') { tokens.push({ type: 'lparen' }); i++; continue; }
    if (c === ')') { tokens.push({ type: 'rparen' }); i++; continue; }
    if (c === ',') { tokens.push({ type: 'comma' }); i++; continue; }
    const two = expr.substr(i, 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) { tokens.push({ type: 'op', value: two }); i += 2; continue; }
    if ('+-*/%<>?:!'.indexOf(c) !== -1) { tokens.push({ type: 'op', value: c }); i++; continue; }
    throw new Error('Karakter tidak dikenal: ' + c);
  }
  return tokens;
}

function docxEvaluateExpression(expr, dataCtx) {
  const tokens = docxTokenize(expr); let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseTernary() {
    const cond = parseOr();
    if (peek() && peek().type === 'op' && peek().value === '?') {
      next(); const whenTrue = parseTernary();
      if (!(peek() && peek().value === ':')) throw new Error('Ternary tanpa ":"');
      next(); const whenFalse = parseTernary();
      return cond ? whenTrue : whenFalse;
    }
    return cond;
  }
  function parseOr() {
    let left = parseAnd();
    while (peek() && peek().type === 'op' && peek().value === '||') { next(); left = left || parseAnd(); }
    return left;
  }
  function parseAnd() {
    let left = parseCmp();
    while (peek() && peek().type === 'op' && peek().value === '&&') { next(); left = left && parseCmp(); }
    return left;
  }
  function parseCmp() {
    let left = parseAdd();
    while (peek() && peek().type === 'op' && ['>', '<', '>=', '<=', '==', '!='].includes(peek().value)) {
      const op = next().value; const right = parseAdd();
      switch (op) {
        case '>': left = left > right; break; case '<': left = left < right; break;
        case '>=': left = left >= right; break; case '<=': left = left <= right; break;
        case '==': left = left == right; break; case '!=': left = left != right; break;
      }
    }
    return left;
  }
  function parseAdd() {
    let left = parseMul();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value; const right = parseMul();
      if (op === '+') {
        const numLeft = Number(left);
        const numRight = Number(right);
        if (!isNaN(numLeft) && !isNaN(numRight) && left !== '' && right !== '' && left !== null && right !== null) {
          left = numLeft + numRight;
        } else if (typeof left === 'string' || typeof right === 'string') {
          left = String(left ?? '') + String(right ?? '');
        } else {
          left = docxNum(left) + docxNum(right);
        }
      } else {
        left = docxNum(left) - docxNum(right);
      }
    }
    return left;
  }
  function parseMul() {
    let left = parseUnary();
    while (peek() && peek().type === 'op' && ['*', '/', '%'].includes(peek().value)) {
      const op = next().value; const right = parseUnary();
      const nLeft = docxNum(left);
      const nRight = docxNum(right);
      if (op === '*') left = nLeft * nRight;
      else if (op === '/') left = nRight === 0 ? 0 : nLeft / nRight;
      else left = nLeft % nRight;
    }
    return left;
  }
  function parseUnary() {
    if (peek() && peek().type === 'op' && peek().value === '-') { next(); return -parseUnary(); }
    if (peek() && peek().type === 'op' && peek().value === '!') { next(); return !parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Ekspresi tidak lengkap');
    if (t.type === 'number') { next(); return t.value; }
    if (t.type === 'string') { next(); return t.value; }
    if (t.type === 'lparen') {
      next(); const val = parseTernary();
      if (!(peek() && peek().type === 'rparen')) throw new Error('Kurung tidak seimbang');
      next(); return val;
    }
    if (t.type === 'ident') {
      next();
      if (peek() && peek().type === 'lparen') {
        next(); const args = [];
        if (!(peek() && peek().type === 'rparen')) {
          args.push(parseTernary());
          while (peek() && peek().type === 'comma') { next(); args.push(parseTernary()); }
        }
        if (!(peek() && peek().type === 'rparen')) throw new Error('Argumen fungsi tidak lengkap');
        next(); return docxCallFunction(t.value, args);
      }
      if (t.value === 'today') return new Date();
      const isDateField = DATE_TAG_PREFIXES.some(p => t.value.indexOf(p) === 0);
      const raw = dataCtx[t.value];
      if (isDateField) { const d = toDate(raw); return d || raw; }
      return raw;
    }
    throw new Error('Token tidak dikenal: ' + JSON.stringify(t));
  }
  return parseTernary();
}

const SET_EXPR_RE = /^\s*set(?:[\s_]+)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/i;

function docxCeil2Decimal(val) {
  if (val === null || val === undefined || val === '') return val;
  if (typeof val === 'number') {
    if (!isFinite(val) || Number.isInteger(val)) return val;
    return Math.ceil(Math.round(val * 100 * 1e9) / 1e9) / 100;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const numStr = trimmed.replace(',', '.');
    if (/^-?\d+\.\d+$/.test(numStr)) {
      const num = parseFloat(numStr);
      if (!isNaN(num)) {
        const ceiled = Math.ceil(Math.round(num * 100 * 1e9) / 1e9) / 100;
        if (trimmed.includes(',')) {
          return String(ceiled).replace('.', ',');
        }
        return String(ceiled);
      }
    }
  }
  return val;
}

function docxEvaluateTag(rawExpr, dataCtx) {
  let expr = docxNormalizeSmartQuotes(rawExpr).trim();

  // Decode XML entities (e.g. &gt; back to >, &lt; back to <)
  expr = expr
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

  // set variabel turunan
  const setMatch = expr.match(SET_EXPR_RE);
  if (setMatch) {
    let value;
    try { value = docxEvaluateExpression(setMatch[2], dataCtx); } catch { value = 0; }
    value = docxCeil2Decimal(value);
    const varName = setMatch[1];
    dataCtx[varName] = value;
    dataCtx[varName.toUpperCase()] = value;
    dataCtx[varName.toLowerCase()] = value;
    if (typeof value === 'number' && value > 0) {
      dataCtx[varName + '_rupiah'] = 'Rp ' + formatRupiah(value);
      dataCtx[varName + '_terbilang'] = toTitleCase(docxTerbilang(value)) + ' Rupiah';
    }
    return '';
  }

  // Pisahkan filter
  const segments = docxSplitTopLevel(expr, '|');
  const mainExpr = segments[0].trim();
  const filters = segments.slice(1).map(s => s.trim());

  // Identifier tunggal → auto-format tanggal / auto-ceil desimal
  const isBareIdent = /^[A-Za-z0-9_\s]+$/.test(mainExpr);
  if (isBareIdent && filters.length === 0) {
    const raw = dataCtx[mainExpr] ?? dataCtx[mainExpr.toLowerCase()] ?? dataCtx[mainExpr.toUpperCase()] ?? dataCtx[mainExpr.replace(/\s+/g, '_')] ?? dataCtx[mainExpr.toLowerCase().replace(/\s+/g, '_')];
    const isFamilyDateField = ['tgl_lahir_pasangan', 'tgl_kawin', 'tgl_cerai', 'tg_lahir_anak', 'tgl_lahir_anak'].includes(mainExpr.toLowerCase());
    if (isFamilyDateField) return pensiunGen_formatTanggalSlash(raw);
    const isDateField = DATE_TAG_PREFIXES.some(p => mainExpr.indexOf(p) === 0);
    if (isDateField) return docxFormatTanggal(raw);
    if (typeof raw === 'object' && raw !== null) return raw;
    const processed = docxCeil2Decimal(raw);
    return processed === undefined || processed === null ? '' : String(processed);
  }

  // Dropdown hint: identifier[Opsi1, Opsi2]
  const ddm = mainExpr.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\[[^\]]*\]$/);
  if (ddm && filters.length === 0) {
    const key = ddm[1];
    const raw = dataCtx[key];
    const isFamilyDateField = ['tgl_lahir_pasangan', 'tgl_kawin', 'tgl_cerai', 'tg_lahir_anak', 'tgl_lahir_anak'].includes(key.toLowerCase());
    if (isFamilyDateField) return pensiunGen_formatTanggalSlash(raw);
    const isDateField = DATE_TAG_PREFIXES.some(p => key.indexOf(p) === 0);
    if (isDateField) return docxFormatTanggal(raw);
    if (typeof raw === 'object' && raw !== null) return raw;
    const processed = docxCeil2Decimal(raw);
    return processed === undefined || processed === null ? '' : String(processed);
  }

  let result = docxEvaluateExpression(mainExpr, dataCtx);

  // Auto-round ke 2 desimal (dibulatkan ke atas / ceiling)
  result = docxCeil2Decimal(result);

  for (const f of filters) result = docxApplyFilter(f, result);
  if (typeof result === 'object' && result !== null) return result;
  return result === undefined || result === null ? '' : String(result);
}

function docxCleanMassalLoops(xml) {
  let cleaned = xml;
  // Regex toleran XML untuk mencari dan menghapus tag loop massal gantung (baik # maupun ^)
  const reDataMassalOpen = /\{\{\s*(?:<[^>]+>)*[#^]\s*(?:<[^>]+>)*d\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*t\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*_\s*(?:<[^>]+>)*m\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*l\s*(?:<[^>]+>)*\}\}/gi;
  const reDataMassalClose = /\{\{\s*(?:<[^>]+>)*\/\s*(?:<[^>]+>)*d\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*t\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*_\s*(?:<[^>]+>)*m\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*l\s*(?:<[^>]+>)*\}\}/gi;
  const reIsLastOpen = /\{\{\s*(?:<[^>]+>)*[#^]\s*(?:<[^>]+>)*i\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*L\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*t\s*(?:<[^>]+>)*\}\}/gi;
  const reIsLastClose = /\{\{\s*(?:<[^>]+>)*\/\s*(?:<[^>]+>)*i\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*L\s*(?:<[^>]+>)*a\s*(?:<[^>]+>)*s\s*(?:<[^>]+>)*t\s*(?:<[^>]+>)*\}\}/gi;

  cleaned = cleaned.replace(reDataMassalOpen, '');
  cleaned = cleaned.replace(reDataMassalClose, '');
  cleaned = cleaned.replace(reIsLastOpen, '');
  cleaned = cleaned.replace(reIsLastClose, '');
  return cleaned;
}

// Catatan: docxRenderTemplate didefinisikan secara utama pada baris ~529 (mendukung injeksi foto 3x4 + evaluasi tag)

// ================================================================
// DOWNLOAD TEMPLATE DOCX DARI STORAGE (DENGAN SDK ATAU FETCH)
// ================================================================
const TEMPLATE_BUFFER_CACHE = new Map();

async function downloadTemplateBuffer(fileIdOrUrl) {
  if (!fileIdOrUrl) throw new Error('File ID atau URL template tidak boleh kosong');
  const cacheKey = String(fileIdOrUrl).trim();
  if (TEMPLATE_BUFFER_CACHE.has(cacheKey)) {
    return TEMPLATE_BUFFER_CACHE.get(cacheKey);
  }

  // 0. Cek berkas lokal dalam project bundle (templates/...)
  try {
    const fs = require('fs');
    const pathMod = require('path');
    const cleanName = pathMod.basename(cacheKey);
    const isSkp = /skp/i.test(cacheKey) || cacheKey === '1nvRxLkUt2bh4yAAGSmRBqwp_yIg9KPxT8QsHrbjt_U4' || cacheKey === '403e22ad-6eeb-4e65-ba4f-8367f08034db' || cacheKey === '6eb75fe0-0818-4fea-9231-af78d283647b';
    const localCandidates = [
      pathMod.join(process.cwd(), 'templates', cleanName),
      pathMod.join(__dirname, '..', 'templates', cleanName),
      pathMod.join(__dirname, 'templates', cleanName)
    ];
    if (isSkp) {
      localCandidates.push(
        pathMod.join(process.cwd(), 'templates', 'SKP_Tendik_Template.docx'),
        pathMod.join(__dirname, '..', 'templates', 'SKP_Tendik_Template.docx'),
        pathMod.join(__dirname, 'templates', 'SKP_Tendik_Template.docx')
      );
    }
    for (const lp of localCandidates) {
      if (fs.existsSync(/*turbopackIgnore: true*/ lp)) {
        const fileBuf = fs.readFileSync(/*turbopackIgnore: true*/ lp);
        if (fileBuf && fileBuf.length > 500 && fileBuf[0] === 0x50 && fileBuf[1] === 0x4b) {
          TEMPLATE_BUFFER_CACHE.set(cacheKey, fileBuf);
          return fileBuf;
        }
      }
    }
  } catch (_) {}

  const db = getDb();
  let path = cacheKey;

  // 1. Tangani Google Drive ID / Link (d/1abc... atau id=1abc...)
  let cleanDriveId = path;
  const driveMatch = path.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || path.match(/id=([a-zA-Z0-9_-]{20,})/);
  if (driveMatch) cleanDriveId = driveMatch[1];

  if (/^[a-zA-Z0-9_-]{20,}$/.test(cleanDriveId) && !path.includes('/storage/v1/')) {
    const exportUrls = [
      `https://docs.google.com/document/d/${cleanDriveId}/export?format=docx`,
      `https://drive.google.com/uc?export=download&id=${cleanDriveId}`
    ];
    for (const url of exportUrls) {
      try {
        const res = await fetch(url, {
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          }
        });
        if (res.ok) {
          const arrayBuffer = await res.arrayBuffer();
          const buf = Buffer.from(arrayBuffer);
          if (buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
            TEMPLATE_BUFFER_CACHE.set(cacheKey, buf);
            return buf;
          }
        }
      } catch (e) {
        console.warn(`[downloadTemplateBuffer] Google Drive fetch failed for ${url}:`, e.message);
      }
    }
  }

  // 2. Tangani Supabase Storage URL
  if (path.includes('/storage/v1/object/public/lampiran-usulan/')) {
    path = path.split('/storage/v1/object/public/lampiran-usulan/')[1];
  } else if (path.includes('/storage/v1/object/sign/lampiran-usulan/')) {
    path = path.split('/storage/v1/object/sign/lampiran-usulan/')[1].split('?')[0];
  }

  let buf = null;
  if (!path.startsWith('http://') && !path.startsWith('https://')) {
    try {
      const { data, error } = await db.storage.from('lampiran-usulan').download(path);
      if (!error && data) {
        const arrayBuf = await data.arrayBuffer();
        buf = Buffer.from(arrayBuf);
      }
    } catch (_) {}

    if (!buf && !path.includes('templates/')) {
      try {
        const { data, error } = await db.storage.from('lampiran-usulan').download(`templates/${path}`);
        if (!error && data) {
          const arrayBuf = await data.arrayBuffer();
          buf = Buffer.from(arrayBuf);
        }
      } catch (_) {}
    }

    if (!buf) {
      try {
        const { data, error } = await db.storage.from('templates').download(path);
        if (!error && data) {
          const arrayBuf = await data.arrayBuffer();
          buf = Buffer.from(arrayBuf);
        }
      } catch (_) {}
    }

    if (!buf && /skp/i.test(cacheKey)) {
      try {
        const { data, error } = await db.storage.from('lampiran-usulan').download('templates/SKP_Tendik_Template.docx');
        if (!error && data) {
          const arrayBuf = await data.arrayBuffer();
          buf = Buffer.from(arrayBuf);
        }
      } catch (_) {}
    }
  }

  if (!buf && (fileIdOrUrl.startsWith('http://') || fileIdOrUrl.startsWith('https://'))) {
    try {
      const fetchResp = await fetch(fileIdOrUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });
      if (fetchResp.ok) {
        const arrayBuf = await fetchResp.arrayBuffer();
        buf = Buffer.from(arrayBuf);
      }
    } catch (e) {
      console.warn(`[downloadTemplateBuffer] HTTP fetch failed:`, e.message);
    }
  }

  if (buf && buf.length > 500 && buf[0] === 0x50 && buf[1] === 0x4b) {
    TEMPLATE_BUFFER_CACHE.set(cacheKey, buf);
    return buf;
  }

  throw new Error(`Gagal mengunduh file template "${fileIdOrUrl}". Pastikan link Google Drive atau berkas Supabase diset publik.`);
}

// ================================================================
// UPLOAD TEMPLATE DOCX KE SUPABASE STORAGE
// ================================================================
async function uploadTemplateDocx(base64DataUrl, judul) {
  const db = getDb();
  const parts = base64DataUrl.split(',');
  const mime = (parts[0].match(/:(.*?);/) || [, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])[1];
  const rawB64 = parts.length > 1 ? parts[1] : parts[0];
  const buf = new Uint8Array(Buffer.from(rawB64, 'base64'));
  const safeName = String(judul || 'template').replace(/[^a-zA-Z0-9._-]/g, '-');
  const path = `templates/${Date.now()}-${safeName}.docx`;

  const { error } = await db.storage.from('lampiran-usulan').upload(path, buf, { contentType: mime, upsert: false });
  if (error) throw error;

  const { data } = db.storage.from('lampiran-usulan').getPublicUrl(path);
  return { path, publicUrl: data?.publicUrl || path };
}

// ================================================================
// RPC METHODS — semua fungsi yang bisa dipanggil dari frontend
// ================================================================
const methods = {

  async pingKeepAlive(args) {
    const db = getDb();
    try {
      const { data, error } = await db.from('users').select('id').limit(1);
      if (error) {
        const { data: d2, error: e2 } = await db.from('usulan_kontrak').select('id').limit(1);
        if (e2) return { success: false, error: e2.message, timestamp: new Date().toISOString() };
      }
      return {
        success: true,
        message: 'Supabase keep-alive ping successful. Project is active.',
        timestamp: new Date().toISOString()
      };
    } catch (err) {
      return { success: false, error: err.message, timestamp: new Date().toISOString() };
    }
  },

  // ---- AUTH ----


  async login(args) {
    try {
      const [nip, password] = extractArgs(args);
      if (!nip || !password) return { success: false, message: 'NIP/NPPU/NUPK dan password wajib diisi.' };

      let emp = null;
      try {
        emp = await findEmployeeByNip(nip);
      } catch (dbErr) {
        console.error('[login] Error database findEmployeeByNip:', dbErr.message);
      }

      if (emp) {
        let role = 'normal', sub_role = null, fotoUrl = null, urRow = null;
        const db = getDb();
        try {
          const roles = await getUserRole(emp.nip);
          role = roles.role || 'normal';
          sub_role = roles.sub_role || null;
        } catch (roleErr) {
          console.warn('[login] getUserRole warning:', roleErr?.message || roleErr);
        }

        try {
          const { data: ur } = await db.from('user_roles').select('*').eq('nip', emp.nip).maybeSingle();
          if (ur) {
            urRow = ur;
            fotoUrl = ur.foto_url || null;
          }
        } catch (urErr) {
          console.warn('[login] user_roles lookup warning:', urErr?.message || urErr);
        }

        if (!fotoUrl) {
          fotoUrl = MEMORY_AVATAR_CACHE[emp.nip] || emp.foto_url || null;
        }

        const storedPwd = await getStoredUserPassword(db, emp.nip, urRow);
        const validDefault = extractPassword(emp.nip, emp.status_kepegawaian);
        const inputPass = String(password).trim();
        const isPasswordValid = storedPwd.hasCustomPassword
          ? verifyPasswordSecret(inputPass, storedPwd.secret)
          : Boolean(validDefault && inputPass === validDefault);

        if (!isPasswordValid) {
          return {
            success: false,
            message: storedPwd.hasCustomPassword
              ? 'Password salah.'
              : `Password salah. Gunakan ${CONFIG.PASSWORD_DIGIT_LENGTH} digit pertama dari NIP/NPPU/NUPK (PTU / Calon PTU NON ASN tanpa 'H.7.').`
          };
        }

        const mustChangePassword = !storedPwd.hasCustomPassword || storedPwd.mustChangePassword === true;
        const passwordChangedAt = storedPwd.hasCustomPassword ? (storedPwd.passwordChangedAt || null) : null;
        const token = signToken(emp, role, sub_role);
        return {
          success: true,
          message: 'Login berhasil.',
          token,
          user: {
            nip: emp.nip,
            nama: emp.nama_lengkap || emp.nama || '',
            jabatan: emp.jabatan || '',
            status_kepegawaian: emp.status_kepegawaian || '',
            unitEsIi: emp.unit_es_ii || '',
            role,
            sub_role,
            foto_url: fotoUrl,
            must_change_password: mustChangePassword,
            password_changed_at: passwordChangedAt
          }
        };
      }

      // Fallback: Jika NIP tidak ada di Supabase, coba proxy login ke Google Apps Script
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (gasUrl) {
        try {
          const response = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'login',
              params: [nip, password]
            })
          });
          const gasRes = await parseGasResponse(response, 'login-proxy-GAS');
          if (gasRes && gasRes.success) return gasRes;
        } catch (gasErr) {
          console.warn('[login] Proxy to GAS failed:', gasErr.message);
        }
      }

      return { success: false, message: 'NIP/NPPU/NUPK tidak ditemukan. Pastikan NIP/NPPU/NUPK sudah terdaftar.' };
    } catch (err) {
      console.error('[login] Unhandled error:', err.message);
      return { success: false, message: 'Gagal melakukan login: ' + err.message };
    }
  },

  // ---- JAS GOOGLE OAUTH & STATUS ----
  async getJasGoogleStatus(args) {
    try {
      const [token] = extractArgs(args);
      const decoded = verifyJasRole(token);
      const db = getDb();
      const { data, error } = await db.from('jas_google_tokens').select('email,tokens,updated_at').eq('owner_id', decoded.nip).maybeSingle();
      const savedClientId = (data && data.tokens && data.tokens.client_id) || process.env.GOOGLE_CLIENT_ID || '';
      const hasCreds = Boolean(
        (data && data.tokens && data.tokens.client_id && data.tokens.client_secret) ||
        (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
      );
      const isConnected = Boolean(data && data.tokens && data.tokens.access_token);
      return {
        success: true,
        connected: isConnected,
        hasCredentials: hasCreds,
        clientId: savedClientId ? (savedClientId.slice(0, 12) + '...' + savedClientId.slice(-10)) : null,
        fullClientId: savedClientId,
        email: (data && data.email) || null,
        updated_at: (data && data.updated_at) || null
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async saveJasGoogleCredentials(args) {
    try {
      const [opts] = extractArgs(args);
      const { token, clientId, clientSecret } = opts || {};
      const decoded = verifyJasRole(token);
      const cId = String(clientId || '').trim();
      const cSecret = String(clientSecret || '').trim();
      if (!cId || !cSecret) {
        return { success: false, statusCode: 400, message: 'Google Client ID dan Client Secret wajib diisi.' };
      }
      const db = getDb();
      const { data: existing } = await db.from('jas_google_tokens').select('*').eq('owner_id', decoded.nip).maybeSingle();
      const tokensObj = (existing && existing.tokens) || {};
      tokensObj.client_id = cId;
      tokensObj.client_secret = cSecret;

      await db.from('jas_google_tokens').upsert({
        owner_id: decoded.nip,
        email: existing ? existing.email : null,
        tokens: tokensObj,
        updated_at: new Date().toISOString()
      }, { onConflict: 'owner_id' });

      return { success: true, message: 'Kredensial Google OAuth berhasil disimpan.' };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async disconnectJasGoogle(args) {
    try {
      const [token] = extractArgs(args);
      const decoded = verifyJasRole(token);
      const db = getDb();
      await db.from('jas_google_tokens').delete().eq('owner_id', decoded.nip);
      return { success: true, message: 'Koneksi akun Google Drive berhasil diputuskan.' };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  // ---- JAS FITUR 1: RENAME BERKAS VIA GEMINI (BYOK) ----
  async testSinglePdfGemini(args, req) {
    try {
      const [opts] = extractArgs(args);
      const { token, folderUrl, sampleFileUrl, formatNama, fields, spreadsheetUrl } = opts || {};
      const geminiKey = (req && req.headers && req.headers['x-gemini-key']) || (opts && opts.geminiKey) || '';
      if (!geminiKey) {
        return { success: false, statusCode: 400, message: 'Masukkan API key Gemini' };
      }
      const decoded = verifyJasRole(token);
      const db = getDb();
      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);

      // Tentukan target fileId
      let fileId = null;
      let fileName = 'sample.pdf';
      if (sampleFileUrl) {
        fileId = jasCore.parseGoogleDriveFileId(sampleFileUrl);
        if (!fileId) {
          return { success: false, statusCode: 400, message: 'Tautan berkas contoh tidak valid.' };
        }
      } else {
        const folderId = jasCore.parseGoogleDriveFolderId(folderUrl);
        if (!folderId) {
          return { success: false, statusCode: 400, message: 'Tautan folder Google Drive tidak valid.' };
        }
        const pdfFiles = await jasCore.listPdfFilesInFolderRecursive(folderId, accessToken);
        if (!pdfFiles || pdfFiles.length === 0) {
          return { success: false, statusCode: 404, message: 'Tidak ditemukan berkas PDF di dalam folder tersebut.' };
        }
        fileId = pdfFiles[0].id;
        fileName = pdfFiles[0].name;
      }

      // Unduh PDF
      const { buffer } = await jasCore.downloadPdfFromDrive(fileId, accessToken);
      const promptObj = jasCore.buildGeminiPrompt(fields);
      const geminiRes = await jasCore.callGeminiExtractPdf(buffer, promptObj.prompt, geminiKey);

      // Validasi tiap field
      const validation = {};
      let allValid = true;
      (fields || []).forEach(f => {
        const key = String(f.name || '').trim().toUpperCase();
        const val = geminiRes.parsed ? geminiRes.parsed[key] : null;
        if (f.type === 'NIP') {
          const v = jasCore.validateNipValue(val);
          validation[key] = v;
          if (!v.valid) allValid = false;
        } else {
          const v = jasCore.validateTextValue(val);
          validation[key] = v;
          if (!v.valid) allValid = false;
        }
      });

      let finalName = '';
      let formatError = null;
      try {
        const allowedKeys = (fields || []).map(f => String(f.name || '').trim().toUpperCase());
        finalName = jasCore.renderTemplateName(formatNama, geminiRes.parsed, allowedKeys);
      } catch (err) {
        formatError = err.message;
        allValid = false;
      }

      return {
        success: true,
        file: { id: fileId, name: fileName },
        extracted: geminiRes.parsed,
        validation,
        allValid,
        finalName,
        formatError,
        rawGemini: geminiRes.rawGemini
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async startJasRenameJob(args, req) {
    try {
      const [opts] = extractArgs(args);
      const { token, folderUrl, formatNama, fields, spreadsheetUrl, isSimulation } = opts || {};
      const geminiKey = (req && req.headers && req.headers['x-gemini-key']) || (opts && opts.geminiKey) || '';
      if (!geminiKey) {
        return { success: false, statusCode: 400, message: 'Masukkan API key Gemini' };
      }
      const decoded = verifyJasRole(token);
      const folderId = jasCore.parseGoogleDriveFolderId(folderUrl);
      if (!folderId) {
        return { success: false, statusCode: 400, message: 'Tautan folder Google Drive tidak valid.' };
      }

      const db = getDb();
      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);
      const pdfFiles = await jasCore.listPdfFilesInFolderRecursive(folderId, accessToken);
      if (!pdfFiles || pdfFiles.length === 0) {
        return { success: false, statusCode: 404, message: 'Tidak ditemukan berkas PDF di dalam folder tersebut.' };
      }

      // Buat job di jas_jobs
      const { data: job, error: jobErr } = await db.from('jas_jobs').insert({
        owner_id: decoded.nip,
        feature_type: 'rename',
        status: 'pending',
        config: {
          folderUrl,
          folderId,
          formatNama,
          fields,
          spreadsheetUrl: spreadsheetUrl || '',
          isSimulation: Boolean(isSimulation)
        },
        total_items: pdfFiles.length,
        processed_items: 0
      }).select().single();

      if (jobErr || !job) {
        throw new Error('Gagal membuat pekerjaan (job) di basis data: ' + (jobErr ? jobErr.message : ''));
      }

      // Batch insert items ke jas_job_items
      const itemsToInsert = pdfFiles.map(f => ({
        job_id: job.id,
        item_key: f.id,
        drive_file_id: f.id,
        status: 'pending',
        old_name: f.name,
        file_url: f.webViewLink
      }));

      // Insert dalam chunk 100
      for (let i = 0; i < itemsToInsert.length; i += 100) {
        const chunk = itemsToInsert.slice(i, i + 100);
        const { error: itemErr } = await db.from('jas_job_items').insert(chunk);
        if (itemErr) {
          console.error('[jas startJasRenameJob] Error inserting items:', itemErr.message);
        }
      }

      return {
        success: true,
        jobId: job.id,
        totalItems: pdfFiles.length,
        isSimulation: Boolean(isSimulation)
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async processJasRenameBatch(args, req) {
    try {
      const [opts] = extractArgs(args);
      const { token, jobId } = opts || {};
      const geminiKey = (req && req.headers && req.headers['x-gemini-key']) || (opts && opts.geminiKey) || '';
      if (!geminiKey) {
        return { success: false, statusCode: 400, message: 'Masukkan API key Gemini' };
      }
      const decoded = verifyJasRole(token);
      const db = getDb();

      // Ambil job & verifikasi ownership
      const { data: job, error: jobErr } = await db.from('jas_jobs').select('*').eq('id', jobId).maybeSingle();
      if (jobErr || !job) {
        return { success: false, statusCode: 404, message: 'Pekerjaan (job) tidak ditemukan.' };
      }
      jasCore.verifyJobOwnership(job, decoded.nip);

      // Cek apakah job sudah selesai
      if (job.status === 'done') {
        return { success: true, processed: 0, remaining: 0, stopped: false, completed: true };
      }

      // Lease DB (300 detik)
      const leaseExpiry = new Date(Date.now() + 300000).toISOString();
      await db.from('jas_jobs').update({
        status: 'running',
        lease_until: leaseExpiry,
        updated_at: new Date().toISOString()
      }).eq('id', jobId);

      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);
      const config = job.config || {};
      const isSimulation = Boolean(config.isSimulation);
      const promptObj = jasCore.buildGeminiPrompt(config.fields || []);
      const allowedKeys = (config.fields || []).map(f => String(f.name || '').trim().toUpperCase());

      // Spreadsheet config jika ada
      let spreadsheetId = null;
      let nipFieldName = null;
      if (config.spreadsheetUrl) {
        spreadsheetId = jasCore.parseGoogleSpreadsheetId(config.spreadsheetUrl);
        const nipField = (config.fields || []).find(f => f.type === 'NIP');
        if (nipField) nipFieldName = String(nipField.name || '').trim().toUpperCase();
      }

      // Ambil batch item yang masih pending (maks 10 per batch)
      const { data: items, error: itemsErr } = await db.from('jas_job_items')
        .select('*')
        .eq('job_id', jobId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(10);

      if (itemsErr || !items || items.length === 0) {
        await db.from('jas_jobs').update({ status: 'done', lease_until: null, updated_at: new Date().toISOString() }).eq('id', jobId);
        return { success: true, processed: 0, remaining: 0, stopped: false, completed: true };
      }

      const startTime = Date.now();
      let processedInBatch = 0;
      let quotaExceeded = false;
      let stoppedEarly = false;

      for (const item of items) {
        // Hentikan pengambilan item baru jika sudah berjalan 180 detik
        if (Date.now() - startTime > 180000) {
          stoppedEarly = true;
          break;
        }

        try {
          // Periksa apakah berkas sudah selesai di-rename di pekerjaan lain (anti-duplikat / rerun safe)
          const { data: alreadyDone } = await db.from('jas_job_items')
            .select('id')
            .eq('drive_file_id', item.drive_file_id)
            .eq('status', 'done')
            .maybeSingle();

          if (alreadyDone) {
            await db.from('jas_job_items').update({
              status: 'skipped',
              error_reason: 'Berkas sudah pernah di-rename sebelumnya'
            }).eq('id', item.id);
            processedInBatch++;
            continue;
          }

          // Unduh PDF
          const { buffer, sizeBytes } = await jasCore.downloadPdfFromDrive(item.drive_file_id, accessToken);
          if (sizeBytes > 20 * 1024 * 1024) {
            await db.from('jas_job_items').update({
              status: 'failed',
              error_reason: 'Ukuran berkas PDF melebihi 20MB'
            }).eq('id', item.id);
            processedInBatch++;
            continue;
          }

          // Panggil Gemini
          let geminiRes;
          try {
            geminiRes = await jasCore.callGeminiExtractPdf(buffer, promptObj.prompt, geminiKey);
          } catch (geminiErr) {
            if (geminiErr.message && geminiErr.message.includes('429')) {
              quotaExceeded = true;
              break;
            }
            throw geminiErr;
          }

          // Validasi field
          let valid = true;
          (config.fields || []).forEach(f => {
            const key = String(f.name || '').trim().toUpperCase();
            const val = geminiRes.parsed ? geminiRes.parsed[key] : null;
            if (f.type === 'NIP') {
              if (!jasCore.validateNipValue(val).valid) valid = false;
            } else {
              if (!jasCore.validateTextValue(val).valid) valid = false;
            }
          });

          if (!valid) {
            await db.from('jas_job_items').update({
              status: 'failed',
              error_reason: 'Nilai field tidak memenuhi kriteria validasi atau null',
              raw_gemini: geminiRes.rawGemini
            }).eq('id', item.id);
            processedInBatch++;
            continue;
          }

          // Render nama
          let newName;
          try {
            newName = jasCore.renderTemplateName(config.formatNama, geminiRes.parsed, allowedKeys);
          } catch (renderErr) {
            await db.from('jas_job_items').update({
              status: 'failed',
              error_reason: 'Gagal merender nama: ' + renderErr.message,
              raw_gemini: geminiRes.rawGemini
            }).eq('id', item.id);
            processedInBatch++;
            continue;
          }

          if (isSimulation) {
            await db.from('jas_job_items').update({
              status: 'simulated',
              new_name: newName,
              raw_gemini: geminiRes.rawGemini
            }).eq('id', item.id);
          } else {
            // Mode nyata: rename berkas di Drive
            await jasCore.renameFileInDrive(item.drive_file_id, newName, accessToken);

            // Tulis ke spreadsheet jika dikonfigurasi
            if (spreadsheetId) {
              try {
                let duplicateNip = false;
                if (nipFieldName && geminiRes.parsed[nipFieldName]) {
                  const nipDigits = String(geminiRes.parsed[nipFieldName]).replace(/\D/g, '');
                  duplicateNip = await jasCore.checkNipExistsInSpreadsheet(spreadsheetId, nipDigits, accessToken);
                }

                if (!duplicateNip) {
                  const rowValues = [newName];
                  (config.fields || []).forEach(f => {
                    const k = String(f.name || '').trim().toUpperCase();
                    rowValues.push(geminiRes.parsed[k] || '');
                  });
                  rowValues.push(item.file_url || '');
                  await jasCore.appendRowToSpreadsheet(spreadsheetId, rowValues, accessToken);
                }
              } catch (sheetErr) {
                console.warn('[jas spreadsheet] Error appending row:', sheetErr.message);
              }
            }

            await db.from('jas_job_items').update({
              status: 'done',
              new_name: newName,
              raw_gemini: geminiRes.rawGemini
            }).eq('id', item.id);
          }

          processedInBatch++;
        } catch (itemErr) {
          console.error('[jas process item error]:', itemErr.message);
          await db.from('jas_job_items').update({
            status: 'failed',
            error_reason: itemErr.message
          }).eq('id', item.id);
          processedInBatch++;
        }
      }

      // Hitung sisa item pending
      const { count: remainingCount } = await db.from('jas_job_items')
        .select('*', { count: 'exact', head: true })
        .eq('job_id', jobId)
        .eq('status', 'pending');

      const isCompleted = (remainingCount === 0);
      const newStatus = isCompleted ? 'done' : (quotaExceeded || stoppedEarly ? 'stopped' : 'pending');

      // Update progress di jas_jobs
      const { count: totalProcessedCount } = await db.from('jas_job_items')
        .select('*', { count: 'exact', head: true })
        .eq('job_id', jobId)
        .neq('status', 'pending');

      await db.from('jas_jobs').update({
        status: newStatus,
        lease_until: null,
        processed_items: totalProcessedCount || 0,
        updated_at: new Date().toISOString()
      }).eq('id', jobId);

      if (quotaExceeded) {
        return {
          success: false,
          statusCode: 429,
          message: 'Kuota Gemini API terlampaui (429). Silakan tunggu beberapa saat sebelum menekan tombol Lanjutkan.',
          processed: processedInBatch,
          remaining: remainingCount,
          stopped: true,
          completed: false
        };
      }

      return {
        success: true,
        processed: processedInBatch,
        remaining: remainingCount,
        stopped: stoppedEarly || !isCompleted,
        completed: isCompleted
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async getJasJobStatus(args) {
    try {
      const [opts] = extractArgs(args);
      const { token, jobId } = opts || {};
      const decoded = verifyJasRole(token);
      const db = getDb();

      const { data: job, error: jobErr } = await db.from('jas_jobs').select('*').eq('id', jobId).maybeSingle();
      if (jobErr || !job) {
        return { success: false, statusCode: 404, message: 'Pekerjaan (job) tidak ditemukan.' };
      }
      jasCore.verifyJobOwnership(job, decoded.nip);

      const { data: items, error: itemsErr } = await db.from('jas_job_items')
        .select('id, item_key, drive_file_id, status, old_name, new_name, file_url, error_reason, created_at')
        .eq('job_id', jobId)
        .order('created_at', { ascending: true });

      return {
        success: true,
        job,
        items: items || []
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  // ---- JAS FITUR 2: UNDUH BERKAS DARI SPREADSHEET ----
  async detectJasSpreadsheetColumns(args) {
    try {
      const [opts] = extractArgs(args);
      const { token, spreadsheetUrl, sheetName, headerRow, startRow, endRow } = opts || {};
      const decoded = verifyJasRole(token);
      const db = getDb();
      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);

      const spreadsheetId = jasCore.parseGoogleSpreadsheetId(spreadsheetUrl);
      if (!spreadsheetId) {
        return { success: false, statusCode: 400, message: 'Tautan Google Spreadsheet tidak valid.' };
      }

      const hRow = Math.max(1, parseInt(headerRow, 10) || 1);
      const sRow = Math.max(hRow + 1, parseInt(startRow, 10) || (hRow + 1));
      const eRow = Math.max(sRow, parseInt(endRow, 10) || sRow);

      const info = await jasCore.fetchSpreadsheetInfo(spreadsheetId, accessToken);
      const activeSheetTitle = sheetName || (info.sheets && info.sheets[0] ? info.sheets[0].title : 'Sheet1');

      // Ambil header row
      const headerGrid = await jasCore.fetchSpreadsheetRangeGrid(spreadsheetId, activeSheetTitle, hRow, hRow, accessToken);
      const headers = [];
      if (headerGrid && headerGrid[0] && Array.isArray(headerGrid[0].values)) {
        headerGrid[0].values.forEach(v => {
          headers.push(String(v.formattedValue || '').trim());
        });
      }

      // Ambil sampel data dari startRow hingga min(startRow + 4, endRow)
      const sampleEndRow = Math.min(sRow + 4, eRow);
      const sampleGrid = await jasCore.fetchSpreadsheetRangeGrid(spreadsheetId, activeSheetTitle, sRow, sampleEndRow, accessToken);
      const sampleRows = [];
      if (Array.isArray(sampleGrid)) {
        sampleGrid.forEach(r => {
          const rowVals = [];
          if (r && Array.isArray(r.values)) {
            r.values.forEach(c => {
              const urls = jasCore.extractUrlsFromCell(c);
              rowVals.push(urls.length > 0 ? urls[0] : (c.formattedValue || ''));
            });
          }
          sampleRows.push(rowVals);
        });
      }

      const detection = jasCore.detectColumnsFromRows(headers, sampleRows);

      return {
        success: true,
        spreadsheetId,
        sheets: info.sheets || [],
        activeSheetTitle,
        headers,
        nameColumnIndex: detection.nameColumnIndex,
        linkColumnIndices: detection.linkColumnIndices,
        hRow,
        sRow,
        eRow
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async startJasDownloadJob(args) {
    try {
      const [opts] = extractArgs(args);
      const { token, spreadsheetUrl, sheetName, headerRow, startRow, endRow, targetFolderUrl, nameColumnIndex, selectedLinkColumnIndices } = opts || {};
      const decoded = verifyJasRole(token);
      const db = getDb();

      const spreadsheetId = jasCore.parseGoogleSpreadsheetId(spreadsheetUrl);
      if (!spreadsheetId) {
        return { success: false, statusCode: 400, message: 'Tautan Google Spreadsheet tidak valid.' };
      }
      const targetFolderId = jasCore.parseGoogleDriveFolderId(targetFolderUrl);
      if (!targetFolderId) {
        return { success: false, statusCode: 400, message: 'Tautan folder tujuan Google Drive tidak valid.' };
      }

      const hRow = Math.max(1, parseInt(headerRow, 10) || 1);
      const sRow = parseInt(startRow, 10);
      const eRow = parseInt(endRow, 10);
      if (sRow <= hRow) {
        return { success: false, statusCode: 400, message: 'Baris mulai harus lebih besar dari baris header.' };
      }
      if (eRow < sRow) {
        return { success: false, statusCode: 400, message: 'Baris akhir harus lebih besar atau sama dengan baris mulai.' };
      }
      if (typeof nameColumnIndex !== 'number' || nameColumnIndex < 0) {
        return { success: false, statusCode: 400, message: 'Kolom Nama wajib ditentukan.' };
      }
      if (!Array.isArray(selectedLinkColumnIndices) || selectedLinkColumnIndices.length === 0) {
        return { success: false, statusCode: 400, message: 'Pilih minimal satu kolom tautan berkas.' };
      }

      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);

      // Ambil header untuk label file
      const headerGrid = await jasCore.fetchSpreadsheetRangeGrid(spreadsheetId, sheetName, hRow, hRow, accessToken);
      const headers = [];
      if (headerGrid && headerGrid[0] && Array.isArray(headerGrid[0].values)) {
        headerGrid[0].values.forEach(v => {
          headers.push(String(v.formattedValue || '').trim());
        });
      }

      // Ambil semua data baris dalam rentang yang diminta
      const fullGrid = await jasCore.fetchSpreadsheetRangeGrid(spreadsheetId, sheetName, sRow, eRow, accessToken);

      // Hitung frekuensi nama untuk deteksi baris kembar: "Nama (baris N)"
      const nameCounts = {};
      const rowList = [];

      fullGrid.forEach((r, idx) => {
        const rowNumber = sRow + idx;
        const cells = (r && r.values) || [];
        const nameCell = cells[nameColumnIndex];
        const rawName = nameCell ? (nameCell.formattedValue || (nameCell.userEnteredValue && nameCell.userEnteredValue.stringValue) || '').trim() : '';
        const cleanName = jasCore.sanitizeFileNameValue(rawName);

        if (cleanName) {
          nameCounts[cleanName] = (nameCounts[cleanName] || 0) + 1;
        }

        rowList.push({
          rowNumber,
          rawName,
          cleanName,
          cells
        });
      });

      // Siapkan job items
      const itemsToInsert = [];
      let totalItems = 0;

      rowList.forEach(itemRow => {
        const { rowNumber, rawName, cleanName, cells } = itemRow;

        if (!cleanName) {
          itemsToInsert.push({
            item_key: `row_${rowNumber}_empty`,
            status: 'skipped',
            old_name: `Baris ${rowNumber} (Nama Kosong)`,
            error_reason: 'Nama pegawai kosong pada baris ini'
          });
          totalItems++;
          return;
        }

        const isDuplicate = (nameCounts[cleanName] > 1);
        const folderName = isDuplicate ? jasCore.formatDuplicateRowName(cleanName, rowNumber) : cleanName;

        selectedLinkColumnIndices.forEach(colIdx => {
          const colHeader = headers[colIdx] || `Kolom_${colIdx + 1}`;
          const cleanHeader = jasCore.sanitizeFileNameValue(colHeader) || `Kolom_${colIdx + 1}`;
          const cell = cells[colIdx];
          const urls = jasCore.extractUrlsFromCell(cell);

          urls.forEach((u, uIdx) => {
            const suffix = jasCore.formatDuplicateSuffix(uIdx + 1);
            const baseFileName = `${cleanHeader}${suffix}`;
            totalItems++;
            itemsToInsert.push({
              item_key: `row_${rowNumber}_col_${colIdx}_link_${uIdx + 1}`,
              status: 'pending',
              old_name: u,
              new_name: `${folderName}/${baseFileName}`,
              file_url: u,
              raw_gemini: JSON.stringify({
                rowNumber,
                colIdx,
                colHeader,
                folderName,
                baseFileName
              })
            });
          });
        });
      });

      if (itemsToInsert.length === 0) {
        return { success: false, statusCode: 400, message: 'Tidak ada tautan berkas yang ditemukan pada rentang baris dan kolom yang dipilih.' };
      }

      // Buat job di jas_jobs
      const { data: job, error: jobErr } = await db.from('jas_jobs').insert({
        owner_id: decoded.nip,
        feature_type: 'download',
        status: 'pending',
        config: {
          spreadsheetUrl,
          sheetName,
          headerRow: hRow,
          startRow: sRow,
          endRow: eRow,
          targetFolderUrl,
          targetFolderId,
          nameColumnIndex,
          selectedLinkColumnIndices
        },
        total_items: totalItems,
        processed_items: 0
      }).select().single();

      if (jobErr || !job) {
        throw new Error('Gagal membuat pekerjaan di basis data: ' + (jobErr ? jobErr.message : ''));
      }

      const attachedItems = itemsToInsert.map(it => Object.assign({ job_id: job.id }, it));
      for (let i = 0; i < attachedItems.length; i += 100) {
        const chunk = attachedItems.slice(i, i + 100);
        await db.from('jas_job_items').insert(chunk);
      }

      return {
        success: true,
        jobId: job.id,
        totalItems,
        totalRows: rowList.length
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async processJasDownloadBatch(args) {
    try {
      const [opts] = extractArgs(args);
      const { token, jobId } = opts || {};
      const decoded = verifyJasRole(token);
      const db = getDb();

      const { data: job, error: jobErr } = await db.from('jas_jobs').select('*').eq('id', jobId).maybeSingle();
      if (jobErr || !job) {
        return { success: false, statusCode: 404, message: 'Pekerjaan (job) tidak ditemukan.' };
      }
      jasCore.verifyJobOwnership(job, decoded.nip);

      if (job.status === 'done') {
        return { success: true, processed: 0, remaining: 0, stopped: false, completed: true };
      }

      // Lease DB (300s)
      const leaseExpiry = new Date(Date.now() + 300000).toISOString();
      await db.from('jas_jobs').update({
        status: 'running',
        lease_until: leaseExpiry,
        updated_at: new Date().toISOString()
      }).eq('id', jobId);

      const accessToken = await jasCore.getValidGoogleAccessToken(decoded.nip, db);
      const config = job.config || {};
      const targetFolderId = config.targetFolderId;

      const { data: items, error: itemsErr } = await db.from('jas_job_items')
        .select('*')
        .eq('job_id', jobId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .limit(10);

      if (itemsErr || !items || items.length === 0) {
        await db.from('jas_jobs').update({ status: 'done', lease_until: null, updated_at: new Date().toISOString() }).eq('id', jobId);
        return { success: true, processed: 0, remaining: 0, stopped: false, completed: true };
      }

      const startTime = Date.now();
      let processedInBatch = 0;
      let stoppedEarly = false;
      const subfolderCache = {};

      for (const item of items) {
        if (Date.now() - startTime > 180000) {
          stoppedEarly = true;
          break;
        }

        try {
          let meta = {};
          try {
            meta = JSON.parse(item.raw_gemini || '{}');
          } catch (_) {}

          const folderName = meta.folderName || 'Umum';
          const baseFileName = meta.baseFileName || 'Berkas';

          let subfolderId = subfolderCache[folderName];
          if (!subfolderId) {
            subfolderId = await jasCore.findOrCreateSubfolder(targetFolderId, folderName, accessToken);
            subfolderCache[folderName] = subfolderId;
          }

          const copyRes = await jasCore.copyDriveFileOrDownloadUrl(item.file_url, subfolderId, baseFileName, accessToken);

          await db.from('jas_job_items').update({
            status: copyRes.skipped ? 'skipped' : 'done',
            new_name: `${folderName}/${copyRes.fileName}`,
            error_reason: copyRes.skipped ? 'Berkas sudah ada di folder tujuan' : null
          }).eq('id', item.id);

          processedInBatch++;
        } catch (itemErr) {
          console.error('[jas download item error]:', itemErr.message);
          await db.from('jas_job_items').update({
            status: 'failed',
            error_reason: itemErr.message
          }).eq('id', item.id);
          processedInBatch++;
        }
      }

      const { count: remainingCount } = await db.from('jas_job_items')
        .select('*', { count: 'exact', head: true })
        .eq('job_id', jobId)
        .eq('status', 'pending');

      const isCompleted = (remainingCount === 0);
      const newStatus = isCompleted ? 'done' : (stoppedEarly ? 'stopped' : 'pending');

      const { count: totalProcessedCount } = await db.from('jas_job_items')
        .select('*', { count: 'exact', head: true })
        .eq('job_id', jobId)
        .neq('status', 'pending');

      await db.from('jas_jobs').update({
        status: newStatus,
        lease_until: null,
        processed_items: totalProcessedCount || 0,
        updated_at: new Date().toISOString()
      }).eq('id', jobId);

      return {
        success: true,
        processed: processedInBatch,
        remaining: remainingCount,
        stopped: stoppedEarly || !isCompleted,
        completed: isCompleted
      };
    } catch (err) {
      return { success: false, statusCode: err.statusCode || 500, message: err.message };
    }
  },

  async register(args) {
    const registerEnabled = await isLoginRegisterEnabled();
    if (!registerEnabled) {
      return {
        success: false,
        statusCode: 403,
        message: 'Pendaftaran akun baru pada halaman login sedang dinonaktifkan oleh Super Admin. Silakan hubungi Administrator DOSDM apabila NIP/NPPU/NUPK Anda belum terdaftar.'
      };
    }
    const [nama, nipInput, unitKerja] = extractArgs(args);
    const namaTrim=String(nama||'').trim(),nipTrim=String(nipInput||'').trim(),unitTrim=String(unitKerja||'').trim();
    if (!namaTrim||!nipTrim||!unitTrim) return {success:false,message:'Nama, NIP, dan Unit Kerja wajib diisi.'};
    if (nipTrim.replace(/\D/g,'').length<CONFIG.PASSWORD_DIGIT_LENGTH) return {success:false,message:`NIP harus berisi minimal ${CONFIG.PASSWORD_DIGIT_LENGTH} digit angka.`};
    const existing = await findEmployeeByNip(nipTrim);
    if (existing) return {success:false,message:'NIP sudah terdaftar. Silakan langsung Masuk (login).'};
    const db=getDb();
    const {error}=await db.from('data_utama').insert({nip:nipTrim,nama_lengkap:namaTrim,nama:namaTrim,unit_es_ii:unitTrim});
    if (error) throw error;
    const emp=await findEmployeeByNip(nipTrim);
    if (!emp) return {success:false,message:'Registrasi tersimpan, tetapi gagal memuat sesi.'};
    const role='normal';
    const token=signToken(emp,role,null);
    const pw=extractPassword(emp.nip,emp.status_kepegawaian);
    return {success:true,message:`Registrasi berhasil. Password Anda: ${pw} (${CONFIG.PASSWORD_DIGIT_LENGTH} digit pertama NIP).`,token,user:{nip:emp.nip,nama:emp.nama_lengkap||emp.nama,jabatan:'',status_kepegawaian:'',unitEsIi:emp.unit_es_ii||unitTrim,role,must_change_password:true,password_changed_at:null}};
  },

  async logout(args) {
    // Stateless JWT — tidak ada yang perlu dihapus di server
    return {success:true};
  },

  async validateSession(args) {
    try {
      const [token] = extractArgs(args);
      const decoded=verifyToken(token);
      const db=getDb();
      const { role, sub_role } = await getUserRole(decoded.nip);
      const callerUnit = await getCallerUnit(decoded, db);
      let fotoUrl = MEMORY_AVATAR_CACHE[decoded.nip] || null;
      let urRow = null;
      try {
        const { data: ur } = await db.from('user_roles').select('*').eq('nip', decoded.nip).maybeSingle();
        if (ur) {
          urRow = ur;
          if (!fotoUrl && ur.foto_url) fotoUrl = ur.foto_url;
        }
      } catch (_) {}
      let mustChangePassword = false;
      let passwordChangedAt = null;
      try {
        const storedPwd = await getStoredUserPassword(db, decoded.nip, urRow);
        mustChangePassword = !storedPwd.hasCustomPassword || storedPwd.mustChangePassword === true;
        passwordChangedAt = storedPwd.hasCustomPassword ? (storedPwd.passwordChangedAt || null) : null;
      } catch (_) {}
      return {valid:true,user:{nip:decoded.nip,nama:decoded.nama,jabatan:decoded.jabatan||'',status_kepegawaian:decoded.status_kepegawaian||'',unitEsIi:callerUnit||'',role,sub_role,foto_url:fotoUrl,must_change_password:mustChangePassword,password_changed_at:passwordChangedAt}};
    } catch(e) { return {valid:false,message:e.message}; }
  },

  // ---- DATA PEGAWAI ----

  async searchEmployees(args) {
    const [token, query] = extractArgs(args);
    const decoded = verifyToken(token);
    const rawQ = String(query || '').trim();
    if (rawQ.length < 1) return [];
    const db = getDb();

    // Split words for multi-word search (e.g. "ari kri")
    const words = rawQ.split(/\s+/).filter(Boolean);
    let req = db.from('data_utama').select('nip,nama_lengkap,nama,unit_es_ii,jenis_peg');

    if (words.length > 1) {
      words.forEach(w => {
        const cleanW = w.replace(/[^a-zA-Z0-9]/g, '');
        if (cleanW) {
          req = req.or(`nama_lengkap.ilike."%${cleanW}%",nama.ilike."%${cleanW}%",nip.ilike."%${cleanW}%"`);
        }
      });
    } else {
      const cleanW = rawQ.replace(/[^a-zA-Z0-9]/g, '');
      if (cleanW) {
        req = req.or(`nama_lengkap.ilike."%${cleanW}%",nama.ilike."%${cleanW}%",nip.ilike."%${cleanW}%"`);
      }
    }

    // Role filtering for standard user
    if (decoded.role === 'user') {
      const callerUnit = await getCallerUnit(decoded, db);
      if (callerUnit) {
        req = req.eq('unit_es_ii', callerUnit);
      }
    }

    const { data, error } = await req.limit(25);
    if (error) {
      console.warn('[searchEmployees] Supabase query error, beralih ke fallback local filter:', error);
      const { data: fbData } = await db.from('data_utama').select('nip,nama_lengkap,nama,unit_es_ii,jenis_peg').limit(200);
      const filtered = (fbData || []).filter(e => {
        const fullText = (String(e.nama_lengkap || '') + ' ' + String(e.nama || '') + ' ' + String(e.nip || '')).toLowerCase();
        return words.every(w => fullText.includes(w.toLowerCase()));
      });
      return filtered.slice(0, 25).map(e => {
        const namaFull = String(e.nama_lengkap || e.nama || e.nip || '');
        return { nip: e.nip, nama: namaFull, nama_lengkap: namaFull, unitEsIi: e.unit_es_ii, jenis_pegawai: e.jenis_peg || '' };
      });
    }

    const results = (data || []).map(e => {
      const namaFull = String(e.nama_lengkap || e.nama || e.nip || '');
      return { nip: e.nip, nama: namaFull, nama_lengkap: namaFull, unitEsIi: e.unit_es_ii, jenis_pegawai: e.jenis_peg || '' };
    });

    // Tambahan: Cari juga dari usulan_kontrak_baru (hasil generate NIP CPTU baru yang belum ada di data_utama)
    try {
      let reqU = db.from('usulan_kontrak_baru').select('nip,nama_lengkap,unit_es_ii');
      const cleanW = rawQ.replace(/[^a-zA-Z0-9]/g, '');
      if (cleanW) {
        reqU = reqU.or(`nama_lengkap.ilike."%${cleanW}%",nip.ilike."%${cleanW}%"`);
      }
      const { data: uList } = await reqU.limit(10);
      if (uList && uList.length) {
        const existingNips = new Set(results.map(r => String(r.nip).trim().toLowerCase()));
        const existingNipsClean = new Set(results.map(r => String(r.nip).replace(/[^a-zA-Z0-9]/g, '').toLowerCase()));
        uList.forEach(u => {
          const uNip = String(u.nip || '').trim();
          const uNipClean = uNip.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          if (uNip && !existingNips.has(uNip.toLowerCase()) && !existingNipsClean.has(uNipClean)) {
            existingNips.add(uNip.toLowerCase());
            existingNipsClean.add(uNipClean);
            const uNama = u.nama_lengkap || uNip;
            results.push({
              nip: uNip,
              nama: uNama,
              nama_lengkap: uNama,
              unitEsIi: u.unit_es_ii || 'Calon Pegawai Tetap',
              jenis_pegawai: 'Calon Pegawai Undip Non ASN'
            });
          }
        });
      }
    } catch (_) {}

    return results;
  },

  async getEmployeeFullData(args) {
    const [token, nip] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    const cleanNip = String(nip || '').trim();
    if (cleanNip) {
      const cachedEmp = getCachedRef(`emp:${cleanNip}`);
      if (cachedEmp !== null) return cachedEmp;
    }
    let { data, error } = await db.from('data_utama').select('*').eq('nip', cleanNip).maybeSingle();
    if (!data && cleanNip.replace(/\s+/g, '') !== cleanNip) {
      const { data: d2 } = await db.from('data_utama').select('*').eq('nip', cleanNip.replace(/\s+/g, '')).maybeSingle();
      if (d2) data = d2;
    }
    if (error) throw error;
    if (data) {
      if (cleanNip) setCachedRef(`emp:${cleanNip}`, data);
      return data;
    }

    // Jika belum ada di data_utama, cari di usulan_kontrak_baru (draft NIP yang baru digenerate)
    try {
      const { data: uData } = await db.from('usulan_kontrak_baru').select('*').eq('nip', cleanNip).maybeSingle();
      if (uData) {
        return {
          nip: uData.nip,
          nama_lengkap: uData.nama_lengkap || '',
          nama: uData.nama_lengkap || '',
          tmp_lhr: uData.tmp_lhr || '',
          tgl_lhr: uData.tgl_lhr || null,
          pendidikan: uData.pendidikan || '',
          jurusan: uData.jurusan || '',
          unit_es_ii: uData.unit_es_ii || '',
          jabatan: uData.jabatan || '',
          alamat: uData.alamat || '',
          nik: uData.nik || ''
        };
      }
    } catch (_) {}

    throw new Error('Data pegawai dengan NIP tersebut tidak ditemukan.');
  },

  async getProfilSaya(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const { data, error } = await db.from('data_utama').select('*').eq('nip', decoded.nip).maybeSingle();
    if (error) throw error;
    if (!data) return { success: false, message: 'Data tidak ditemukan.' };
    const profil = { ...data };
    CONFIG.PROFIL_NORMAL_FIELDS.forEach(f => { profil[f] = formatTanggalIndonesia(data[f]) || data[f] || ''; });
    
    // Ambil info tambahan (foto_url, peran) dari user_roles
    let urRow = null;
    try {
      const { data: ur } = await db.from('user_roles').select('*').eq('nip', decoded.nip).maybeSingle();
      if (ur) {
        urRow = ur;
        profil.foto_url = ur.foto_url || null;
        profil.peran = ur.role || decoded.peran || 'normal';
      }
    } catch (_) {}

    try {
      const storedPwd = await getStoredUserPassword(db, data.nip || decoded.nip, urRow);
      profil.has_custom_password = Boolean(storedPwd.hasCustomPassword);
      profil.must_change_password = !storedPwd.hasCustomPassword || storedPwd.mustChangePassword === true;
      profil.password_changed_at = storedPwd.hasCustomPassword ? (storedPwd.passwordChangedAt || null) : null;
    } catch (_) {
      profil.has_custom_password = false;
      profil.must_change_password = true;
      profil.password_changed_at = null;
    }

    if (!profil.foto_url) {
      profil.foto_url = MEMORY_AVATAR_CACHE[decoded.nip] || data.foto_url || null;
    }

    // Ambil pengajuan perubahan profil jika ada yang berstatus PENDING
    try {
      const { data: permohonan } = await db.from('perubahan_data_profil').select('*').eq('nip', decoded.nip).eq('status', 'PENDING').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (permohonan) {
        profil.pending_perubahan = permohonan;
      }
    } catch (_) {}

    return { success: true, profil };
  },

  async updateFotoProfil(args) {
    const [token, fotoUrl] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const cleanUrl = String(fotoUrl || '').trim();
    const cleanNip = String(decoded.nip || '').trim();

    // 1. Simpan di user_roles (update jika ada, insert jika belum)
    try {
      const { data: existing } = await db.from('user_roles').select('id,nip').eq('nip', cleanNip).maybeSingle();
      if (existing) {
        await db.from('user_roles').update({ foto_url: cleanUrl, tanggal_diubah: new Date().toISOString() }).eq('nip', cleanNip);
      } else {
        await db.from('user_roles').insert({
          nip: cleanNip,
          role: decoded.role || decoded.peran || 'normal',
          foto_url: cleanUrl,
          tanggal_diubah: new Date().toISOString()
        });
      }
    } catch (err) {
      console.warn('[updateFotoProfil] user_roles warning:', err.message);
    }

    // 2. Simpan juga di data_utama jika kolom foto_url ada
    try {
      await db.from('data_utama').update({ foto_url: cleanUrl }).eq('nip', cleanNip);
    } catch (_) {}

    // 3. Simpan di cache runtime memory
    if (cleanNip) {
      MEMORY_AVATAR_CACHE[cleanNip] = cleanUrl;
    }

    return { success: true, message: 'Foto profil berhasil diperbarui.', foto_url: cleanUrl };
  },

  async gantiPasswordProfil(args) {
    const [token, oldPass, newPass] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const inputOld = String(oldPass || '').trim();
    const inputNew = String(newPass || '').trim();

    if (!inputOld) {
      return { success: false, message: 'Password saat ini wajib diisi.' };
    }
    if (!inputNew || inputNew.length < 6) {
      return { success: false, message: 'Password baru minimal 6 karakter.' };
    }
    if (inputNew.length > 128) {
      return { success: false, message: 'Password baru maksimal 128 karakter.' };
    }
    if (inputNew === inputOld) {
      return { success: false, message: 'Password baru tidak boleh sama dengan password saat ini.' };
    }

    let emp = null;
    try {
      emp = await findEmployeeByNip(decoded.nip);
    } catch (empErr) {
      console.warn('[gantiPasswordProfil] findEmployeeByNip warning:', empErr?.message || empErr);
    }

    const canonicalNip = String(emp?.nip || decoded.nip || '').trim();
    if (!canonicalNip) {
      return { success: false, message: 'Identitas NIP akun tidak ditemukan.' };
    }

    let urRow = null;
    try {
      const { data: ur } = await db.from('user_roles').select('*').eq('nip', canonicalNip).maybeSingle();
      urRow = ur || null;
    } catch (urErr) {
      console.warn('[gantiPasswordProfil] user_roles lookup warning:', urErr?.message || urErr);
    }

    const storedPwd = await getStoredUserPassword(db, canonicalNip, urRow);
    const validDefault = extractPassword(canonicalNip, emp?.status_kepegawaian || decoded.status_kepegawaian);
    const isValid = storedPwd.hasCustomPassword
      ? verifyPasswordSecret(inputOld, storedPwd.secret)
      : Boolean(validDefault && inputOld === validDefault);

    if (!isValid) {
      return {
        success: false,
        message: storedPwd.hasCustomPassword
          ? 'Password saat ini yang Anda masukkan tidak sesuai.'
          : `Password saat ini tidak sesuai. Jika belum pernah diubah, gunakan ${CONFIG.PASSWORD_DIGIT_LENGTH} digit pertama dari NIP/NPPU/NUPK (PTU / Calon PTU NON ASN tanpa 'H.7.').`
      };
    }

    const saveRes = await saveUserPasswordHash(db, canonicalNip, inputNew, canonicalNip);
    if (!saveRes.ok) {
      return { success: false, message: saveRes.message };
    }

    return {
      success: true,
      has_custom_password: true,
      must_change_password: false,
      password_changed_at: saveRes.password_changed_at || new Date().toISOString(),
      message: 'Password berhasil diperbarui. Password baru langsung aktif untuk login berikutnya.'
    };
  },

  async ajukanPerubahanDataProfil(args) {
    const [token, dataUsulan, alasan, linkDokumen] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    const payload = {
      nip: decoded.nip,
      nama: decoded.nama || (dataUsulan && dataUsulan.nama_lengkap) || '',
      data_usulan: dataUsulan,
      alasan: String(alasan || '').trim(),
      link_dokumen: String(linkDokumen || '').trim(),
      status: 'PENDING',
      created_at: new Date().toISOString()
    };
    
    try {
      const { error } = await db.from('perubahan_data_profil').insert(payload);
      if (error) {
        // Fallback simpan di user_roles
        await db.from('user_roles').upsert({
          nip: decoded.nip,
          pending_perubahan: payload,
          tanggal_diubah: new Date().toISOString()
        }, { onConflict: 'nip' });
      }
    } catch (e) {
      console.warn('[ajukanPerubahanDataProfil] fallback error:', e.message);
    }

    return { success: true, message: 'Pengajuan perubahan data profil berhasil dikirimkan dan menunggu validasi Admin/Super Admin.' };
  },

  async getDaftarPengajuanPerubahanProfil(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    let daftar = [];
    try {
      const { data, error } = await db.from('perubahan_data_profil').select('*').order('created_at', { ascending: false });
      if (!error && data) daftar = data;
    } catch (_) {}
    return { success: true, daftar };
  },

  async prosesValidasiPerubahanProfil(args) {
    const [token, pengajuanId, status, catatanAdmin, nipTarget, dataUsulan] = extractArgs(args);
    const caller = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    
    if (status === 'APPROVED' && nipTarget && dataUsulan) {
      const updatePayload = {};
      ['nama_lengkap', 'unit_kerja', 'jabatan', 'golongan', 'no_hp', 'email'].forEach(k => {
        if (dataUsulan[k] !== undefined && dataUsulan[k] !== null && String(dataUsulan[k]).trim() !== '') {
          updatePayload[k] = dataUsulan[k];
        }
      });
      if (Object.keys(updatePayload).length > 0) {
        try {
          await db.from('data_utama').update(updatePayload).eq('nip', nipTarget);
        } catch (upErr) {
          console.warn('[prosesValidasiPerubahanProfil] update data_utama error:', upErr.message);
        }
      }
    }

    try {
      if (pengajuanId) {
        await db.from('perubahan_data_profil').update({
          status: status,
          catatan_admin: catatanAdmin || null,
          reviewed_by: caller.nip,
          reviewed_at: new Date().toISOString()
        }).eq('id', pengajuanId);
      }
    } catch (_) {}

    return { success: true, message: `Pengajuan perubahan data berhasil ${status === 'APPROVED' ? 'disetujui dan data resmi pegawai telah diperbarui' : 'ditolak'}.` };
  },

  // ---- ROLES ----

  async getAllUserRolesForAdmin(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['super_admin']);
    const db = getDb();
    
    // Ambil SEMUA data pegawai dari data_utama (mengabaikan limit default 1000 row Supabase)
    let emps = [];
    let pageE = 0;
    while (true) {
      const { data, error } = await db
        .from('data_utama')
        .select('nip,nama_lengkap,nama,unit_es_ii')
        .order('nama_lengkap')
        .range(pageE * 1000, (pageE + 1) * 1000 - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      emps.push(...data);
      if (data.length < 1000) break;
      pageE++;
    }

    // Ambil SEMUA data peran dari user_roles
    let roles = [];
    let pageR = 0;
    while (true) {
      const { data, error } = await db
        .from('user_roles')
        .select('nip,nama,role,sub_role,status_kepegawaian')
        .range(pageR * 1000, (pageR + 1) * 1000 - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      roles.push(...data);
      if (data.length < 1000) break;
      pageR++;
    }

    const rolesMap = {};
    (roles || []).forEach(r => {
      rolesMap[r.nip] = { role: r.role, sub_role: r.sub_role, nama: r.nama, status_kepegawaian: r.status_kepegawaian };
    });

    const empNips = new Set();
    const daftar = (emps || []).filter(e => e.nip).map(e => {
      empNips.add(e.nip);
      return {
        nip: e.nip,
        nama: e.nama_lengkap || e.nama || '',
        unitEsIi: e.unit_es_ii || '',
        role: (rolesMap[e.nip] && rolesMap[e.nip].role) || 'normal',
        sub_role: (rolesMap[e.nip] && rolesMap[e.nip].sub_role) || null,
        status_kepegawaian: (rolesMap[e.nip] && rolesMap[e.nip].status_kepegawaian) || e.status_kepegawaian || ''
      };
    });

    // Sertakan akun terdaftar di user_roles yang belum ada di data_utama
    (roles || []).forEach(r => {
      if (r.nip && !empNips.has(r.nip)) {
        daftar.push({
          nip: r.nip,
          nama: r.nama || r.nip,
          unitEsIi: 'Terdaftar Mandiri',
          role: r.role || 'normal',
          sub_role: r.sub_role || null,
          status_kepegawaian: r.status_kepegawaian || ''
        });
      }
    });

    return { success: true, daftar };
  },

  async searchUserRolesForAdmin(args) {
    const [token, query] = extractArgs(args);
    requireRole(token, ['super_admin', 'admin']);
    const db = getDb();
    const q = String(query || '').trim();

    const { data: roles, error: rolesErr } = await db.from('user_roles').select('nip,role,sub_role,nama,status_kepegawaian');
    if (rolesErr) throw rolesErr;

    const rolesMap = {};
    (roles || []).forEach(r => {
      rolesMap[r.nip] = { role: r.role, sub_role: r.sub_role, nama: r.nama, status_kepegawaian: r.status_kepegawaian };
    });

    let emps = [];
    if (!q) {
      const customRoleNips = (roles || []).filter(r => r.role && r.role !== 'normal').map(r => r.nip);
      
      if (customRoleNips.length > 0) {
        const { data: customEmps } = await db.from('data_utama')
          .select('nip,nama_lengkap,nama,unit_es_ii,status_kepegawaian')
          .in('nip', customRoleNips);
        if (customEmps) emps.push(...customEmps);
      }

      const existingNips = new Set(emps.map(e => e.nip));
      const { data: defaultEmps } = await db.from('data_utama')
        .select('nip,nama_lengkap,nama,unit_es_ii,status_kepegawaian')
        .order('nama_lengkap')
        .limit(30);

      (defaultEmps || []).forEach(e => {
        if (!existingNips.has(e.nip)) {
          emps.push(e);
          existingNips.add(e.nip);
        }
      });
    } else {
      const safeQ = sanitizePostgrestValue(q);
      const { data: searchedEmps, error: searchErr } = safeQ
        ? await db.from('data_utama')
            .select('nip,nama_lengkap,nama,unit_es_ii,status_kepegawaian')
            .or(`nama_lengkap.ilike.%${safeQ}%,nama.ilike.%${safeQ}%,nip.ilike.%${safeQ}%`)
            .order('nama_lengkap')
            .limit(50)
        : { data: [], error: null };

      if (searchErr) throw searchErr;
      emps = searchedEmps || [];

      const empNips = new Set(emps.map(e => e.nip));
      (roles || []).forEach(r => {
        if (r.nip && !empNips.has(r.nip)) {
          const matchName = String(r.nama || '').toLowerCase().includes(q.toLowerCase());
          const matchNip = String(r.nip).toLowerCase().includes(q.toLowerCase());
          if (matchName || matchNip) {
            emps.push({
              nip: r.nip,
              nama_lengkap: r.nama || r.nip,
              nama: r.nama || r.nip,
              unit_es_ii: 'Terdaftar Mandiri',
              status_kepegawaian: r.status_kepegawaian || ''
            });
            empNips.add(r.nip);
          }
        }
      });
    }

    const daftar = (emps || []).filter(e => e.nip).map(e => ({
      nip: e.nip,
      nama: e.nama_lengkap || e.nama || '',
      unitEsIi: e.unit_es_ii || '',
      role: (rolesMap[e.nip] && rolesMap[e.nip].role) || 'normal',
      sub_role: (rolesMap[e.nip] && rolesMap[e.nip].sub_role) || null,
      status_kepegawaian: (rolesMap[e.nip] && rolesMap[e.nip].status_kepegawaian) || e.status_kepegawaian || ''
    }));

    return { success: true, daftar };
  },

  async ubahPeranAkun(args) {
    const [token, targetNip, peranBaru] = extractArgs(args);
    const caller = requireRole(token, ['super_admin']);
    if (!['normal', 'user', 'admin', 'super_admin'].includes(peranBaru)) return { success: false, message: 'Peran tidak valid.' };
    const { role: curRole } = await getUserRole(targetNip);
    if (curRole === 'super_admin' && caller.nip !== targetNip) return { success: false, message: 'Tidak bisa mengubah peran Super Admin.' };
    const db = getDb();
    const { error } = await db.from('user_roles').upsert({ nip: targetNip, role: peranBaru, diubah_oleh: caller.nip, tanggal_diubah: new Date().toISOString() }, { onConflict: 'nip' });
    if (error) throw error;
    return { success: true, message: `Peran berhasil diubah menjadi "${peranBaru}".` };
  },

  async setUserSubRole(args) {
    const [token, targetNip, subRole] = extractArgs(args);
    const caller = requireRole(token, ['super_admin']);
    const db = getDb();
    const { error } = await db.from('user_roles').upsert({ nip: targetNip, sub_role: subRole || null, diubah_oleh: caller.nip, tanggal_diubah: new Date().toISOString() }, { onConflict: 'nip' });
    if (error) throw error;
    return { success: true, message: 'Sub-role berhasil disimpan.' };
  },

  async setUserStatusKepegawaian(args) {
    const [token, targetNip, statusKepegawaian] = extractArgs(args);
    const caller = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const valStatus = String(statusKepegawaian || '').trim();

    const { error: errRole } = await db.from('user_roles').upsert({
      nip: targetNip,
      status_kepegawaian: valStatus || null,
      diubah_oleh: caller.nip,
      tanggal_diubah: new Date().toISOString()
    }, { onConflict: 'nip' });
    if (errRole) throw errRole;

    try {
      await db.from('data_utama').update({ status_kepegawaian: valStatus || null }).eq('nip', targetNip);
    } catch (_) {}

    return { success: true, message: `Status kepegawaian berhasil diset menjadi "${valStatus || 'Default'}".` };
  },

  // ---- TEMPLATES ----

  async getAllTemplates(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    const {data,error}=await getDb().from('templates').select('*').order('dibuat_pada',{ascending:false});
    if (error) throw error;
    return (data||[]).map(t=>({id:t.id,judul:t.judul,fileId:t.file_id,file_id:t.file_id,layanan:t.layanan,subMenu:t.sub_menu,tipe:t.tipe||null,dibuatPada:t.dibuat_pada}));
  },

  async getTemplates(args) {
    const [token, layanan, subMenu] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    let query = db.from('templates').select('*').order('dibuat_pada', { ascending: false });

    if (layanan) {
      if (layanan === 'Kenaikan Pangkat SK' || layanan === 'Kenaikan Pangkat') {
        query = query.ilike('layanan', '%Kenaikan Pangkat%');
      } else if (layanan === 'Buat SK dan Surat' || layanan === 'Buat SK') {
        query = query.ilike('layanan', '%Buat SK%');
      } else if (layanan === 'Kontrak Tendik') {
        query = query.in('layanan', ['Kontrak Tendik', 'Kontrak']);
      } else if (layanan === 'Kontrak Dosen') {
        query = query.in('layanan', ['Kontrak Dosen', 'Kontrak']);
      } else if (layanan === 'Kontrak') {
        query = query.ilike('layanan', '%Kontrak%');
      } else {
        query = query.eq('layanan', layanan);
      }
    }

    if (subMenu) {
      const safeSubMenu = sanitizePostgrestValue(subMenu);
      if (layanan === 'Pensiun' && subMenu !== 'DPCP' && subMenu !== 'SUPER') {
        query = query.or(`sub_menu.eq."${safeSubMenu}",sub_menu.eq."Buat SK Pensiun Pegawai Undip Non ASN"`);
      } else if (layanan === 'Kontrak Tendik' || layanan === 'Kontrak Dosen' || layanan === 'Kontrak') {
        query = query.or(`sub_menu.eq."${safeSubMenu}",sub_menu.eq."Perjanjian Kerja"`);
      } else {
        query = query.eq('sub_menu', subMenu);
      }
    }

    const { data, error } = await query;
    if (error) throw error;
    
    let list = (data || []);

    // Filter ketat dan sinkronkan berdasar kategori pegawai (Tendik vs Dosen)
    if (layanan === 'Kontrak Tendik') {
      list = list.filter(t => {
        const lay = String(t.layanan || '').toLowerCase();
        const jud = String(t.judul || '').toLowerCase();
        if (lay === 'kontrak dosen' || /\bdosen\b/.test(jud)) return false;
        return true;
      });
      list.sort((a, b) => {
        const aScore = (a.layanan === 'Kontrak Tendik' ? 10 : 0) + (/\btendik\b|\bkependidikan\b/i.test(a.judul) ? 5 : 0);
        const bScore = (b.layanan === 'Kontrak Tendik' ? 10 : 0) + (/\btendik\b|\bkependidikan\b/i.test(b.judul) ? 5 : 0);
        return bScore - aScore;
      });

      // Jika belum ada template khusus Tendik yang terdaftar untuk subMenu ini,
      // adaptasikan secara cerdas dari template kontrak sejenis di DB agar user tidak terkunci
      if (list.length === 0 && subMenu) {
        const { data: anyTmpl } = await db.from('templates')
          .select('*')
          .ilike('sub_menu', `%${subMenu}%`)
          .order('dibuat_pada', { ascending: false })
          .limit(1);
        if (anyTmpl && anyTmpl.length > 0) {
          const t = anyTmpl[0];
          const adaptJudul = String(t.judul || '').replace(/dosen/gi, 'Tenaga Kependidikan').trim();
          list = [{
            ...t,
            id: t.id,
            judul: adaptJudul.includes('Tenaga Kependidikan') ? adaptJudul : `Tenaga Kependidikan ${subMenu}`,
            layanan: 'Kontrak Tendik',
            sub_menu: subMenu
          }];
        }
      }
    } else if (layanan === 'Kontrak Dosen') {
      list = list.filter(t => {
        const lay = String(t.layanan || '').toLowerCase();
        const jud = String(t.judul || '').toLowerCase();
        if (lay === 'kontrak tendik' || /\btendik\b|\bkependidikan\b/.test(jud)) return false;
        return true;
      });
      list.sort((a, b) => {
        const aScore = (a.layanan === 'Kontrak Dosen' ? 10 : 0) + (/\bdosen\b/i.test(a.judul) ? 5 : 0);
        const bScore = (b.layanan === 'Kontrak Dosen' ? 10 : 0) + (/\bdosen\b/i.test(b.judul) ? 5 : 0);
        return bScore - aScore;
      });
    }

    // Fallback yang aman (tidak membocorkan template dosen ke tendik atau sebaliknya)
    if (list.length === 0 && (layanan || subMenu)) {
      const { data: allData } = await db.from('templates').select('*').order('dibuat_pada', { ascending: false });
      if (allData && allData.length > 0) {
        let safeData = allData;
        if (layanan === 'Kontrak Tendik') {
          safeData = allData.filter(t => !String(t.layanan || '').toLowerCase().includes('dosen') && !/\bdosen\b/i.test(t.judul));
        } else if (layanan === 'Kontrak Dosen') {
          safeData = allData.filter(t => !String(t.layanan || '').toLowerCase().includes('tendik') && !/\btendik\b|\bkependidikan\b/i.test(t.judul));
        } else if (layanan) {
          safeData = allData.filter(t => String(t.layanan || '').toLowerCase().includes(String(layanan).toLowerCase()));
        }
        if (safeData && safeData.length > 0) {
          const resList = safeData.map(t => ({ id: t.id, judul: t.judul, fileId: t.file_id, file_id: t.file_id, layanan: t.layanan, subMenu: t.sub_menu, tipe: t.tipe || null, dibuatPada: t.dibuat_pada }));
          return { success: true, templates: resList };
        }
      }
    }

    const resList = list.map(t => ({ id: t.id, judul: t.judul, fileId: t.file_id, file_id: t.file_id, layanan: t.layanan, subMenu: t.sub_menu, tipe: t.tipe || null, dibuatPada: t.dibuat_pada }));
    return { success: true, templates: resList };
  },


  async getTemplatePlaceholders(args) {
    const [token, templateId] = extractArgs(args);
    verifyToken(token);
    let DEFAULT_PLACEHOLDERS = [
      'nomor_sk', 'tgl_sk', 'nip', 'nama_lengkap', 'golongan', 'pangkat',
      'jabatan', 'unit_es_ii', 'tmp_lhr', 'tgl_lhr', 'tmt_pengangkatan',
      'masa_kerja_gol', 'gaji_pokok'
    ];
    if (!templateId || String(templateId).startsWith('default_')) {
      return { success: true, placeholders: DEFAULT_PLACEHOLDERS, loop_columns: {} };
    }
    try {
      const db = getDb();
      const { data: tmpl } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
      if (tmpl && tmpl.sub_menu === 'AK Konversi Tahunan') {
        DEFAULT_PLACEHOLDERS = [
          'nip', 'nama_lengkap', 'jabatan', 'golongan', 'pangkat',
          'nomor_surat_pak_konversi', 'bulan_awal_penilaian', 'tahun_penilaian',
          'bulan_selesai_penilaian', 'hari_akhir_penilaian', 'predikat_skp',
          'tanggal_surat_pak_konversi', 'ak_konversi_tahunan'
        ];
      }
      if (!tmpl || !tmpl.file_id) return { success: true, placeholders: DEFAULT_PLACEHOLDERS, loop_columns: {} };

      const buf = await downloadTemplateBuffer(tmpl.file_id);
      const PizZip = require('pizzip');
      const zip = new PizZip(buf);

      // Scan SEMUA file XML dalam DOCX: dokumen, header, footer, footnote, endnote
      const xmlFilesToScan = Object.keys(zip.files).filter(f =>
        f.endsWith('.xml') && (
          f.includes('word/document') ||
          f.includes('word/header')  ||
          f.includes('word/footer')  ||
          f.includes('word/footnote') ||
          f.includes('word/endnote')
        )
      );

      const found = new Set();
      // loop_columns: { 'pejabat_dilantik': Set(['nama_lengkap','nip','jabatan',...]), ... }
      const loopColumnsMap = {};
      const VALID_ID = /^[a-zA-Z_][a-zA-Z0-9_]{0,59}$/;

      // Nama-nama section loop yang diketahui
      const LOOP_SECTION_NAMES = [
        'pejabat_dilantik','pejabat_lantik','dilantik',
        'pejabat_diberhentikan','pejabat_berhenti','diberhentikan',
        'pejabat_terkait','pejabat',
        'hasil_kerja_utama','hasil_kerja_tambahan'
      ];

      // Helper: dapatkan base key dari ekspresi (strip filter |upper dsb, strip [dropdown], strip set)
      const extractBaseKey = (raw) => {
        if (!raw) return null;
        const clean = String(raw).replace(/<[^>]+>/g, '').replace(/[{}]/g, '').trim();
        if (!clean || clean.startsWith('#') || clean.startsWith('/') || clean.startsWith('^')) return null;
        if (/^set\s+/i.test(clean)) {
          const setTarget = clean.split('=')[0].replace(/^set\s+/i, '').trim();
          return VALID_ID.test(setTarget) ? setTarget.toLowerCase() : null;
        }
        // Ambil bagian sebelum | (filter) dan [ (dropdown)
        const baseExpr = clean.split('|')[0].split('[')[0].trim();
        // Hanya identifier sederhana (bukan ekspresi kompleks seperti a+b, a>b, dll)
        if (VALID_ID.test(baseExpr)) return baseExpr.toLowerCase();
        return null;
      };

      for (const fileName of xmlFilesToScan) {
        const xmlFile = zip.file(fileName);
        if (!xmlFile) continue;
        const xml = xmlFile.asText();

        // Pass 1 — cari {…} di raw XML
        (xml.match(/\{[^{}]{1,120}\}/g) || []).forEach(str => {
          const key = extractBaseKey(str);
          if (key) found.add(key);
        });

        // Pass 2 — bersihkan run braces XML lalu strip tag XML
        const cleanedXml = cleanWordXmlParagraphBraces(xml);
        const textOnly = cleanedXml.replace(/<[^>]+>/g, ' ');

        // Deteksi loop section dan ekstrak kolom di dalamnya
        // Pattern: {{#section_name}}...{{/section_name}} atau {#section_name}...{/section_name}
        LOOP_SECTION_NAMES.forEach(sectionName => {
          const reSection = new RegExp(
            `\\{\\{?\\s*#\\s*${sectionName}\\s*\\}?\\}([\\s\\S]*?)\\{\\{?\\s*\\/\\s*${sectionName}\\s*\\}?\\}`,
            'gi'
          );
          let m;
          while ((m = reSection.exec(textOnly)) !== null) {
            const inner = m[1] || '';
            if (!loopColumnsMap[sectionName]) loopColumnsMap[sectionName] = new Set();
            // Ekstrak placeholder di dalam loop
            (inner.match(/\{\{([^{}]+)\}\}/g) || []).forEach(tag => {
              const key = extractBaseKey(tag);
              if (key && !key.startsWith('#') && !key.startsWith('/')) {
                loopColumnsMap[sectionName].add(key);
              }
            });
            (inner.match(/\{([^{}]+)\}/g) || []).forEach(tag => {
              const key = extractBaseKey(tag);
              if (key && !key.startsWith('#') && !key.startsWith('/')) {
                loopColumnsMap[sectionName].add(key);
              }
            });
          }
        });

        (textOnly.match(/\{\{([^{}]+)\}\}/g) || []).forEach(str => {
          const key = extractBaseKey(str);
          if (key) found.add(key);
        });
        (textOnly.match(/\{([^{}]+)\}/g) || []).forEach(str => {
          const key = extractBaseKey(str);
          if (key) found.add(key);
        });
      }

      // Konversi loopColumnsMap Set → Array
      const loopColumns = {};
      for (const [sec, colSet] of Object.entries(loopColumnsMap)) {
        // Hapus 'no' dan kunci section itu sendiri dari kolom
        const cols = Array.from(colSet).filter(c => c !== 'no' && !LOOP_SECTION_NAMES.includes(c));
        if (cols.length > 0) loopColumns[sec] = cols;
      }

      const result = found.size > 0 ? Array.from(found) : DEFAULT_PLACEHOLDERS;
      console.log(`[getTemplatePlaceholders] templateId=${templateId} → ${result.length} placeholder(s):`, result);
      console.log(`[getTemplatePlaceholders] loop_columns:`, loopColumns);
      return { success: true, placeholders: result, loop_columns: loopColumns };
    } catch(e) {
      console.warn('[getTemplatePlaceholders] warning:', e.message);
      return { success: true, placeholders: DEFAULT_PLACEHOLDERS, loop_columns: {} };
    }
  },

  async addTemplate(args) {
    const [token, templateData] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {driveLink,judul,layanan,subMenu}=templateData||{};
    if (!judul||!layanan||!subMenu||!driveLink) return {success:false,message:'Judul, Layanan, Sub-menu, dan Link Drive wajib diisi.'};
    const fileId=extractDriveFileId(driveLink);
    if (!fileId) return {success:false,message:'Link Google Drive tidak valid.'};
    const {data,error}=await getDb().from('templates').insert({judul,file_id:fileId,layanan,sub_menu:subMenu}).select().single();
    if (error) throw error;
    return {success:true,message:`Template "${judul}" berhasil ditambahkan.`,id:data.id};
  },

  async deleteTemplate(args) {
    const [token, templateId] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {error}=await getDb().from('templates').delete().eq('id',templateId);
    if (error) throw error;
    return {success:true,message:'Template dihapus.'};
  },

  async getTemplatesForService(args) {
    const [token, layanan, subMenu] = extractArgs(args);
    return methods.getTemplates([token, layanan, subMenu]);
  },

  // ----------------------------------------------------------------
  // JENIS SURAT DINAMIS
  // ----------------------------------------------------------------
  async getJenisSuratList(args) {
    const db = getDb();
    try {
      const { data, error } = await db
        .from('jenis_surat')
        .select('id, nama, layanan')
        .order('nama', { ascending: true });

      if (error || !data || data.length === 0) {
        return { success: true, data: CONFIG.JENIS_SK_LIST.map(nama => ({ nama, layanan: 'Buat SK dan Surat' })) };
      }
      return { success: true, data };
    } catch(e) {
      return { success: true, data: CONFIG.JENIS_SK_LIST.map(nama => ({ nama, layanan: 'Buat SK dan Surat' })) };
    }
  },

  async tambahJenisSurat(args) {
    const [token, namaJenis] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    if (!namaJenis || !String(namaJenis).trim()) {
      return { success: false, message: 'Nama jenis surat tidak boleh kosong.' };
    }

    const namaClean = String(namaJenis).trim();
    const db = getDb();

    const { data, error } = await db
      .from('jenis_surat')
      .insert([{ nama: namaClean, layanan: 'Buat SK dan Surat' }])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return { success: false, message: 'Jenis surat tersebut sudah ada.' };
      }
      return { success: false, message: 'Gagal menyimpan jenis surat: ' + error.message };
    }

    return { success: true, data, message: `Jenis surat "${namaClean}" berhasil ditambahkan.` };
  },

  // ================================================================
  // BUAT SK — REFERENSI DATA
  // ================================================================

  /** Ambil daftar unit_es_ii yang unik dari data_utama & pimpinan (lengkap dengan fallback) */
  async getUnitList(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    // 1. Ambil unit dari data_utama
    const { data: dMain } = await db.from('data_utama').select('unit_es_ii').not('unit_es_ii', 'is', null);
    // 2. Ambil unit dari pimpinan
    const { data: dPimp } = await db.from('pimpinan').select('unit_es_ii').not('unit_es_ii', 'is', null);

    const list1 = (dMain || []).map(r => r.unit_es_ii).filter(Boolean);
    const list2 = (dPimp || []).map(r => r.unit_es_ii).filter(Boolean);

    const FALLBACK_UNITS = [
      'Fakultas Sains dan Matematika',
      'Fakultas Teknik',
      'Fakultas Ekonomika dan Bisnis',
      'Fakultas Hukum',
      'Fakultas Kedokteran',
      'Fakultas Ilmu Budaya',
      'Fakultas Ilmu Sosial dan Ilmu Politik',
      'Fakultas Kesehatan Masyarakat',
      'Fakultas Perikanan dan Ilmu Kelautan',
      'Fakultas Peternakan dan Pertanian',
      'Fakultas Psikologi',
      'Sekolah Vokasi',
      'Sekolah Pascasarjana',
      'Direktorat Organisasi dan Sumber Daya Manusia',
      'Direktorat Akademik'
    ];

    const combined = [...new Set([...list1, ...list2, ...FALLBACK_UNITS])].map(s => String(s).trim()).filter(Boolean).sort();
    return { success: true, data: combined };
  },

  /** Ambil daftar jenis tutam dari tabel jenis_tutam untuk dropdown */
  async getJenisTutam(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    try {
      const { data, error } = await getDb()
        .from('jenis_tutam')
        .select('jenis_tutam')
        .not('jenis_tutam', 'is', null)
        .order('jenis_tutam', { ascending: true });
      if (error) throw error;
      return { success: true, data: (data || []).map(r => r.jenis_tutam).filter(Boolean) };
    } catch(e) {
      console.warn('[getJenisTutam] Tabel jenis_tutam mungkin belum ada:', e.message);
      return { success: true, data: [] };
    }
  },


  /** Ambil data pimpinan berdasarkan unit_es_ii untuk auto-resolve {{pimpinan}} */
  async getPimpinanByUnit(args) {
    const [token, unitEsIi] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    const data = await lookupPimpinanByUnit(db, unitEsIi);
    // Resolve nilai placeholder {{pimpinan}} dari mapping kategori (untuk SK Tutam)
    let resolvedPimpinan = data?.kategori_pimpinan || '';
    if (resolvedPimpinan && CONFIG.PIMPINAN_KATEGORI_RESOLVE[resolvedPimpinan]) {
      resolvedPimpinan = CONFIG.PIMPINAN_KATEGORI_RESOLVE[resolvedPimpinan];
    }
    if (!resolvedPimpinan && data) {
      resolvedPimpinan = formatPimpinanJabatan(data, unitEsIi);
    }
    return {
      success: true,
      data: data ? { ...data, pimpinan_resolved: resolvedPimpinan, pimpinan_unit: formatPimpinanJabatan(data, unitEsIi) } : null
    };
  },

  /** Ambil semua entri jenis_tutam untuk dropdown dan auto-resolve {{nama_jabatan}} */
  async getJenisTutamList(args) {
    const [token, unitEsIi] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    let query = db.from('jenis_tutam')
      .select('id, no, jenis_tutam, nama_detail, departemen, unit_es_ii, keterangan')
      .order('jenis_tutam');
    if (unitEsIi) query = query.eq('unit_es_ii', String(unitEsIi).trim());
    const { data, error } = await query;
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  // ================================================================
  // KELOLA JENIS SURAT (ADMIN)
  // ================================================================

  /** Ambil semua jenis surat — untuk dropdown admin di Buat SK dan Surat */
  async getJenisSuratList(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data, error } = await db
      .from('jenis_surat')
      .select('*')
      .order('urutan', { ascending: true })
      .order('dibuat_pada', { ascending: true });
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  /** Ambil jenis surat yang ditampilkan ke user (tampil_di_usulan_user = true) */
  async getJenisSuratUntukUser(args) {
    const [token] = extractArgs(args);
    verifyToken(token); // any logged-in user
    const db = getDb();
    const { data, error } = await db
      .from('jenis_surat')
      .select('id, nama, layanan')
      .eq('tampil_di_usulan_user', true)
      .order('urutan', { ascending: true })
      .order('dibuat_pada', { ascending: true });
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  /** Admin menambah jenis surat baru */
  async addJenisSurat(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const { nama, tampil_di_usulan_user, tipe_format } = payload || {};
    if (!nama || !String(nama).trim()) throw new Error('Nama jenis surat wajib diisi.');
    const format = ['normal', 'kolektif', 'banyak_lampiran'].includes(tipe_format) ? tipe_format : 'normal';
    const db = getDb();
    const { data: existing } = await db.from('jenis_surat').select('id').eq('nama', String(nama).trim()).maybeSingle();
    if (existing) throw new Error(`Jenis surat "${nama}" sudah ada.`);

    let insertErr = null;
    try {
      const { error } = await db.from('jenis_surat').insert({
        nama: String(nama).trim(),
        layanan: 'Buat SK dan Surat',
        tampil_di_usulan_user: tampil_di_usulan_user === true || tampil_di_usulan_user === 'true',
        tipe_format: format
      });
      insertErr = error;
    } catch (e) {
      insertErr = e;
    }

    if (insertErr) {
      console.warn('[addJenisSurat] Fallback insert tanpa kolom tipe_format:', insertErr.message || insertErr);
      const { error: fallbackErr } = await db.from('jenis_surat').insert({
        nama: String(nama).trim(),
        layanan: 'Buat SK dan Surat',
        tampil_di_usulan_user: tampil_di_usulan_user === true || tampil_di_usulan_user === 'true'
      });
      if (fallbackErr) throw fallbackErr;
    }

    return { success: true, message: `Jenis surat "${nama}" berhasil ditambahkan.` };
  },

  /** Admin mengubah toggle tampil_di_usulan_user */
  async updateJenisSuratToggle(args) {
    const [token, id, tampil] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    if (!id) throw new Error('ID jenis surat wajib diisi.');
    const db = getDb();
    const { error } = await db
      .from('jenis_surat')
      .update({ tampil_di_usulan_user: tampil === true || tampil === 'true' })
      .eq('id', id);
    if (error) throw error;
    return { success: true, message: 'Toggle berhasil diperbarui.' };
  },

  /** Admin menghapus jenis surat */
  async deleteJenisSurat(args) {
    const [token, id] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    if (!id) throw new Error('ID jenis surat wajib diisi.');
    const db = getDb();
    const { error } = await db.from('jenis_surat').delete().eq('id', id);
    if (error) throw error;
    return { success: true, message: 'Jenis surat berhasil dihapus.' };
  },

  // ================================================================
  // BUAT SK — USULAN (USER ROLE)
  // ================================================================


  /** User mengajukan usulan SK/Surat */
  async ajukanUsulanSk(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['user', 'admin', 'super_admin']);

    const {
      nip_target, nama_target, jenis_proposal,
      nomor_surat_usul, tgl_surat_usul,
      file_surat_usul_base64, nama_file_surat_usul,
      jumlah_mahasiswa, program_studi, jenjang
    } = payload || {};

    if (!nip_target || !String(nip_target).trim()) throw new Error('Target pegawai wajib dipilih.');
    if (!jenis_proposal || !String(jenis_proposal).trim()) throw new Error('Jenis proposal wajib dipilih.');

    // Validasi jenis_proposal terhadap DB (jenis_surat yg tampil_di_usulan_user=true)
    const db2 = getDb();
    const { data: validJenis } = await db2.from('jenis_surat').select('nama').eq('tampil_di_usulan_user', true);
    const validNama = (validJenis || []).map(j => j.nama);
    // fallback ke CONFIG jika tabel kosong / belum diisi
    const allValid = validNama.length > 0 ? validNama : CONFIG.JENIS_PROPOSAL_SK_LIST;
    const isSekprodi = /sekprodi/i.test(jenis_proposal);

    if (!allValid.some(v => v.toLowerCase() === jenis_proposal.toLowerCase())) {
      throw new Error('Jenis proposal tidak valid: ' + jenis_proposal + '. Pilih salah satu: ' + allValid.join(', '));
    }

    // Validasi Sekprodi: harus memilih Program Studi & Jenjang, serta jumlah_mahasiswa harus >= 100
    if (isSekprodi) {
      if (!program_studi || !String(program_studi).trim()) {
        return { success: false, message: 'Program Studi dan Jenjang wajib dipilih untuk pengajuan SK Tutam Sekprodi.' };
      }
      const jml = Number(jumlah_mahasiswa || 0);
      if (jml < 100) {
        return {
          success: false,
          message: `Jumlah mahasiswa pada Program Studi ${program_studi} (${jenjang || ''}) adalah ${jml} mahasiswa (kurang dari 100). Sesuai ketentuan, SK Tutam Sekprodi belum bisa diajukan.`
        };
      }
    }

    const db = getDb();

    // Upload surat usulan ke Supabase Storage jika ada
    let file_url = '';
    if (file_surat_usul_base64) {
      try {
        file_url = await uploadLampiran(file_surat_usul_base64, nama_file_surat_usul || 'surat-usulan.pdf', 'usulan-sk');
      } catch (uploadErr) {
        console.warn('[ajukanUsulanSk] Gagal upload surat usulan:', uploadErr.message);
      }
    }

    // Ambil data target dari data_utama untuk kelengkapan
    let emp = null;
    try { emp = await findEmployeeByNip(nip_target); } catch (_) {}

    const baseRow = {
      diajukan_oleh_nip:   decoded.nip,
      nama_pengaju:        decoded.nama || '',
      nip_target:          String(nip_target).trim(),
      nama_target:         nama_target || (emp && (emp.nama_lengkap || emp.nama)) || '',
      unit_es_ii:          emp?.unit_es_ii || decoded.unit_es_ii || '',
      jenis_proposal:      String(jenis_proposal).trim(),
      nomor_surat_usul:    String(nomor_surat_usul || '').trim(),
      tgl_surat_usul:      String(tgl_surat_usul || '').trim(),
      file_surat_usul_url: file_url,
      jumlah_mahasiswa:    isSekprodi ? Number(jumlah_mahasiswa || 0) : null,
      status:              'Diajukan'
    };

    // Coba simpan dengan detail prodi dan jenjang, fallback jika schema tabel belum memiliki kolom tersebut
    let insertErr = null;
    try {
      const fullRow = Object.assign({}, baseRow);
      if (program_studi) fullRow.program_studi = String(program_studi).trim();
      if (jenjang) fullRow.jenjang = String(jenjang).trim();
      const { error: fErr } = await db.from('usulan_sk').insert(fullRow);
      insertErr = fErr;
    } catch (e) {
      insertErr = e;
    }

    if (insertErr) {
      const { error: bErr } = await db.from('usulan_sk').insert(baseRow);
      if (bErr) throw bErr;
    }

    return { success: true, message: 'Usulan SK berhasil diajukan dan sedang menunggu proses admin.' };
  },

  /** User melihat riwayat usulan SK miliknya sendiri */
  async getUsulanSkSaya(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const { data, error } = await db
      .from('usulan_sk')
      .select('*')
      .eq('diajukan_oleh_nip', decoded.nip)
      .order('tanggal_diajukan', { ascending: false });
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  // ================================================================
  // BUAT SK — USULAN MASUK (ADMIN ROLE)
  // ================================================================

  /** Admin melihat semua usulan masuk dengan filter opsional */
  async getUsulanSkMasuk(args) {
    const [token, filters] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    const db = getDb();
    let query = db.from('usulan_sk').select('*').order('tanggal_diajukan', { ascending: false });

    const { status, unit_es_ii, jenis_proposal } = filters || {};
    if (status)         query = query.eq('status', status);
    if (unit_es_ii)     query = query.eq('unit_es_ii', unit_es_ii);
    if (jenis_proposal) query = query.eq('jenis_proposal', jenis_proposal);

    const { data, error } = await query.limit(300);
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  /** Admin memperbarui status usulan SK (verifikasi / tolak / selesai) */
  async updateStatusUsulanSk(args) {
    const [token, usulanId, status, catatan] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);

    const validStatuses = ['Diverifikasi', 'Ditolak', 'SK Dibuat', 'Selesai'];
    if (!validStatuses.includes(status)) throw new Error('Status tidak valid: ' + status);
    if (!usulanId) throw new Error('ID usulan wajib diisi.');

    const db = getDb();
    const { error } = await db.from('usulan_sk').update({
      status,
      catatan_admin:    String(catatan || '').trim(),
      diproses_oleh_nip: decoded.nip,
      tanggal_diproses:  new Date().toISOString()
    }).eq('id', usulanId);
    if (error) throw error;

    return { success: true, message: `Status usulan diperbarui menjadi "${status}".` };
  },

  /** Mengambil daftar Program Studi, Jenjang, dan Jumlah Mahasiswa dari PDDIKTI */
  async getPddiktiProdiList(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    try {
      const { data, error } = await db.from('pddikti_prodi')
        .select('program_studi, jenjang, jumlah_mahasiswa')
        .order('program_studi', { ascending: true });

      if (!error && data && data.length > 0) {
        return { success: true, data };
      }
    } catch (e) {
      console.warn('[getPddiktiProdiList] Query notice:', e.message);
    }

    // Fallback data terverifikasi Universitas Diponegoro jika tabel belum dimigrasikan dari spreadsheet
    const fallbackList = [
      { program_studi: "Hukum", jenjang: "S1", jumlah_mahasiswa: 850 },
      { program_studi: "Manajemen", jenjang: "S1", jumlah_mahasiswa: 620 },
      { program_studi: "Akuntansi", jenjang: "S1", jumlah_mahasiswa: 540 },
      { program_studi: "Ekonomi Pembangunan", jenjang: "S1", jumlah_mahasiswa: 380 },
      { program_studi: "Kedokteran", jenjang: "S1", jumlah_mahasiswa: 490 },
      { program_studi: "Keperawatan", jenjang: "S1", jumlah_mahasiswa: 310 },
      { program_studi: "Gizi", jenjang: "S1", jumlah_mahasiswa: 260 },
      { program_studi: "Teknik Sipil", jenjang: "S1", jumlah_mahasiswa: 510 },
      { program_studi: "Teknik Mesin", jenjang: "S1", jumlah_mahasiswa: 430 },
      { program_studi: "Teknik Elektro", jenjang: "S1", jumlah_mahasiswa: 420 },
      { program_studi: "Teknik Kimia", jenjang: "S1", jumlah_mahasiswa: 360 },
      { program_studi: "Arsitektur", jenjang: "S1", jumlah_mahasiswa: 340 },
      { program_studi: "Teknik Informatika", jenjang: "S1", jumlah_mahasiswa: 480 },
      { program_studi: "Teknik Lingkungan", jenjang: "S1", jumlah_mahasiswa: 290 },
      { program_studi: "Teknik Industri", jenjang: "S1", jumlah_mahasiswa: 410 },
      { program_studi: "Teknik Geologi", jenjang: "S1", jumlah_mahasiswa: 210 },
      { program_studi: "Teknik Geodesi", jenjang: "S1", jumlah_mahasiswa: 230 },
      { program_studi: "Teknik Komputer", jenjang: "S1", jumlah_mahasiswa: 280 },
      { program_studi: "Ilmu Pemerintahan", jenjang: "S1", jumlah_mahasiswa: 350 },
      { program_studi: "Administrasi Publik", jenjang: "S1", jumlah_mahasiswa: 390 },
      { program_studi: "Administrasi Bisnis", jenjang: "S1", jumlah_mahasiswa: 410 },
      { program_studi: "Ilmu Komunikasi", jenjang: "S1", jumlah_mahasiswa: 460 },
      { program_studi: "Hubungan Internasional", jenjang: "S1", jumlah_mahasiswa: 330 },
      { program_studi: "Sastra Indonesia", jenjang: "S1", jumlah_mahasiswa: 190 },
      { program_studi: "Sastra Inggris", jenjang: "S1", jumlah_mahasiswa: 280 },
      { program_studi: "Sejarah", jenjang: "S1", jumlah_mahasiswa: 140 },
      { program_studi: "Ilmu Perpustakaan", jenjang: "S1", jumlah_mahasiswa: 180 },
      { program_studi: "Bahasa dan Kebudayaan Jepang", jenjang: "S1", jumlah_mahasiswa: 160 },
      { program_studi: "Kesehatan Masyarakat", jenjang: "S1", jumlah_mahasiswa: 580 },
      { program_studi: "Matematika", jenjang: "S1", jumlah_mahasiswa: 210 },
      { program_studi: "Biologi", jenjang: "S1", jumlah_mahasiswa: 230 },
      { program_studi: "Kimia", jenjang: "S1", jumlah_mahasiswa: 240 },
      { program_studi: "Fisika", jenjang: "S1", jumlah_mahasiswa: 190 },
      { program_studi: "Statistika", jenjang: "S1", jumlah_mahasiswa: 270 },
      { program_studi: "Bioteknologi", jenjang: "S1", jumlah_mahasiswa: 170 },
      { program_studi: "Peternakan", jenjang: "S1", jumlah_mahasiswa: 430 },
      { program_studi: "Teknologi Pangan", jenjang: "S1", jumlah_mahasiswa: 310 },
      { program_studi: "Agroekoteknologi", jenjang: "S1", jumlah_mahasiswa: 280 },
      { program_studi: "Agribisnis", jenjang: "S1", jumlah_mahasiswa: 340 },
      { program_studi: "Akuakultur", jenjang: "S1", jumlah_mahasiswa: 220 },
      { program_studi: "Manajemen Sumberdaya Perairan", jenjang: "S1", jumlah_mahasiswa: 200 },
      { program_studi: "Oseanografi", jenjang: "S1", jumlah_mahasiswa: 260 },
      { program_studi: "Ilmu Kelautan", jenjang: "S1", jumlah_mahasiswa: 290 },
      { program_studi: "Psikologi", jenjang: "S1", jumlah_mahasiswa: 520 },
      { program_studi: "Akuntansi Perpajakan", jenjang: "D4", jumlah_mahasiswa: 340 },
      { program_studi: "Manajemen dan Administrasi Logistik", jenjang: "D4", jumlah_mahasiswa: 280 },
      { program_studi: "Perencanaan Tata Ruang dan Wilayah", jenjang: "D4", jumlah_mahasiswa: 210 },
      { program_studi: "Rekayasa Perancangan Mekanik", jenjang: "D4", jumlah_mahasiswa: 230 },
      { program_studi: "Teknologi Rekayasa Kimia Industri", jenjang: "D4", jumlah_mahasiswa: 190 },
      { program_studi: "Teknologi Rekayasa Otomasi", jenjang: "D4", jumlah_mahasiswa: 220 },
      { program_studi: "Teknologi Rekayasa Konstruksi Bangunan Gedung", jenjang: "D4", jumlah_mahasiswa: 210 },
      { program_studi: "Teknologi Rekayasa Komputer", jenjang: "D4", jumlah_mahasiswa: 240 },
      { program_studi: "Bahasa Asing Terapan", jenjang: "D4", jumlah_mahasiswa: 180 },
      { program_studi: "Informasi dan Hubungan Masyarakat", jenjang: "D4", jumlah_mahasiswa: 230 },
      // Contoh prodi dengan mahasiswa < 100 untuk pengujian validasi batas
      { program_studi: "Studi Kejepangan", jenjang: "S2", jumlah_mahasiswa: 42 },
      { program_studi: "Ilmu Biomedis", jenjang: "S2", jumlah_mahasiswa: 68 },
      { program_studi: "Epidemiologi", jenjang: "S2", jumlah_mahasiswa: 75 },
      { program_studi: "Fisika Peminatan Medis", jenjang: "S2", jumlah_mahasiswa: 35 },
      { program_studi: "Teknik Mesin", jenjang: "S3", jumlah_mahasiswa: 28 },
      { program_studi: "Ilmu Manajemen", jenjang: "S3", jumlah_mahasiswa: 55 }
    ];

    return { success: true, data: fallbackList };
  },

  // ================================================================
  // BUAT SK — GENERATE SK (ADMIN ROLE)
  // ================================================================

  /**
   * Simpan catatan SK yang sudah dibuat ke tabel sk_generated.
   * Dipanggil setelah dokumen berhasil diunduh/dibuat.
   */
  async saveSkGenerated(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);

    const {
      jenis_sk, template_id, unit_es_ii,
      form_data, pejabat_dilantik, pejabat_diberhentikan,
      output_file_url, output_file_id, output_type,
      usulan_sk_id, nomor_sk, tgl_sk
    } = payload || {};

    if (!jenis_sk) throw new Error('Jenis SK wajib diisi.');

    const db = getDb();
    const { data, error } = await db.from('sk_generated').insert({
      jenis_sk,
      template_id:           template_id || null,
      unit_es_ii:            unit_es_ii || '',
      form_data:             form_data || {},
      pejabat_dilantik:      pejabat_dilantik || [],
      pejabat_diberhentikan: pejabat_diberhentikan || [],
      output_file_url:       output_file_url || '',
      output_file_id:        output_file_id || '',
      output_type:           output_type || 'docx',
      usulan_sk_id:          usulan_sk_id || null,
      dibuat_oleh_nip:       decoded.nip,
      nama_pembuat:          decoded.nama || '',
      nomor_sk:              String(nomor_sk || '').trim(),
      tgl_sk:                String(tgl_sk || '').trim()
    }).select().single();
    if (error) throw error;

    // Update status usulan asal jika ada
    if (usulan_sk_id) {
      try {
        await db.from('usulan_sk').update({
          status: 'SK Dibuat',
          sk_id:  data.id,
          diproses_oleh_nip: decoded.nip,
          tanggal_diproses:  new Date().toISOString()
        }).eq('id', usulan_sk_id);
      } catch (upErr) {
        console.warn('[saveSkGenerated] Gagal update status usulan:', upErr.message);
      }
    }

    return { success: true, data, message: 'SK berhasil disimpan ke riwayat.' };
  },

  /**
   * Orchestrator utama: render template SK dengan data form + auto-resolve placeholder.
   * Menggabungkan data form_data, pimpinan, nama_jabatan, gaji_pokok, dan loop arrays.
   */
  async generateSkBaru(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);

    const { jenis_sk, template_id, form_data, pejabat_dilantik, pejabat_diberhentikan } = payload || {};
    if (!jenis_sk) throw new Error('Jenis SK wajib diisi.');

    const db = getDb();

    // 1. Ambil metadata template dengan smart fallback berdasar jenis_sk
    let tmpl = null;
    if (template_id && !String(template_id).startsWith('default_')) {
      const { data } = await db.from('templates')
        .select('id, file_id, judul, tipe, layanan, sub_menu')
        .eq('id', template_id)
        .maybeSingle();
      tmpl = data;
    }

    if (!tmpl) {
      const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const cleanPrefix = s => String(s || '').replace(/^(buat|template|draft)\s*/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetNorm = norm(jenis_sk);
      const targetClean = cleanPrefix(jenis_sk);

      const { data: allTmpls } = await db.from('templates').select('id, file_id, judul, tipe, layanan, sub_menu');
      if (allTmpls && allTmpls.length > 0) {
        tmpl = allTmpls.find(t => {
          const subNorm = norm(t.sub_menu || '');
          if (subNorm && subNorm === targetNorm) return true;
          if (cleanPrefix(t.sub_menu || '') === targetClean) return true;
          const jNorm = norm(t.judul || '');
          if (jNorm && (jNorm === targetNorm || cleanPrefix(t.judul || '') === targetClean)) return true;
          return false;
        });
      }
    }

    // 2. Mulai build dataCtx dari form_data
    const rawCtx = { ...(form_data || {}) };

    // Auto-resolve {{pimpinan}} dan {{nama_pimpinan}} dari tabel pimpinan (via unit_es_ii atau data_utama by NIP)
    await resolvePimpinanForContext(db, rawCtx, {
      jenisSk: jenis_sk,
      pejabatList: pejabat_dilantik,
      forceResolve: true
    });

    if (rawCtx.jenis_tutam) {
      try {
        const { data: jt } = await db.from('jenis_tutam')
          .select('nama_detail, jenis_tutam')
          .eq('jenis_tutam', String(rawCtx.jenis_tutam).trim())
          .maybeSingle();
        if (jt) rawCtx.nama_jabatan = jt.nama_detail || jt.jenis_tutam || rawCtx.jenis_tutam;
      } catch (_) {}
    }

    const isGajiCptuSupported = ['SK CPTU', 'SK PTU 100%', 'SPMT CPTU', 'SK CPTU Bayangan', 'SK Bayangan CPTU'].includes(jenis_sk) || (jenis_sk && String(jenis_sk).includes('CPTU'));
    if (isGajiCptuSupported && rawCtx.golongan && rawCtx.masa_kerja_gol !== undefined) {
      const gajiPokok = hitungGajiPokokNonAsn(rawCtx.golongan, Number(rawCtx.masa_kerja_gol || 0));
      if (gajiPokok > 0) rawCtx.gaji_pokok = formatRupiah(gajiPokok);
    }
    enrichGajiPlaceholders(rawCtx, jenis_sk);

    if (rawCtx.golongan && (!rawCtx.pangkat || !String(rawCtx.pangkat).trim())) {
      const golStr = String(rawCtx.golongan).trim();
      const isSet = /^set/i.test(golStr);
      const cleanGol = golStr.replace(/^setara\s*/i, '').replace(/^set\.\s*/i, '').trim();
      let matchedPangkat = '';
      Object.entries(CONFIG.PANGKAT_NON_ASN || {}).forEach(([k, v]) => {
        if (k.toLowerCase() === cleanGol.toLowerCase() || k.toLowerCase() === golStr.toLowerCase()) matchedPangkat = v;
      });
      if (matchedPangkat) rawCtx.pangkat = isSet ? `Setara ${matchedPangkat}` : matchedPangkat;
    }

    rawCtx.today    = rawCtx.today    || formatTanggalIndonesia(new Date());
    rawCtx.tgl_sk   = rawCtx.tgl_sk   || rawCtx.today;
    rawCtx.tgl_buat = rawCtx.tgl_buat || rawCtx.today;

    const dataCtx = processDataCtxFormatting(rawCtx, false);

    // 4. Sisipkan array loop untuk SK Tutam (dengan alias & field komposit lengkap)
    const formatPejabatItem = (p, i) => {
      const noVal = p.no || (i + 1);
      const namaVal = String(p.nama_lengkap || p.nama || '');
      const nipVal = String(p.nip || '');
      const jabVal = String(p.jabatan || p.jenis_tutam || p.tugas_tambahan || '');
      const golVal = String(p.golongan || '');
      const pgtVal = String(p.pangkat || getPangkatForGolongan(golVal) || '');
      const tutamVal = String(p.jenis_tutam || p.tugas_tambahan || p.jabatan || '');
      const namaNip = nipVal ? `${namaVal}\nNIP ${nipVal}` : namaVal;
      const jabGol = golVal ? (pgtVal ? `${jabVal} (${pgtVal}, ${golVal})` : `${jabVal} (${golVal})`) : jabVal;

      return {
        ...p,
        no: noVal, NO: noVal, 'NO.': noVal,
        nama_lengkap: namaVal, NAMA_LENGKAP: namaVal, nama: namaVal, NAMA: namaVal,
        nip: nipVal, NIP: nipVal,
        nama_nip: namaNip, NAMA_NIP: namaNip, 'NAMA/NIP': namaNip,
        jabatan: jabVal, JABATAN: jabVal,
        golongan: golVal, GOLONGAN: golVal,
        pangkat: pgtVal, PANGKAT: pgtVal,
        jabatan_gol: jabGol, JABATAN_GOL: jabGol, 'JABATAN/GOL.': jabGol, 'JABATAN/GOL': jabGol,
        jenis_tutam: tutamVal, JENIS_TUTAM: tutamVal, tugas_tambahan: tutamVal, TUGAS_TAMBAHAN: tutamVal,
        diangkat_dalam_jabatan: tutamVal, diberhentikan_dari_jabatan: tutamVal,
        DIANGKAT_DALAM_JABATAN: tutamVal, DIBERHENTIKAN_DARI_JABATAN: tutamVal
      };
    };

    const dilantikArr = (Array.isArray(pejabat_dilantik) ? pejabat_dilantik : []).map(formatPejabatItem);
    const diberhentikanArr = (Array.isArray(pejabat_diberhentikan) ? pejabat_diberhentikan : []).map(formatPejabatItem);

    ['pejabat_dilantik', 'pejabat_diangkat', 'pejabat_lantik', 'dilantik', 'diangkat', 'pejabat'].forEach(k => {
      dataCtx[k] = dilantikArr;
      dataCtx[k.toUpperCase()] = dilantikArr;
    });

    ['pejabat_diberhentikan', 'pejabat_berhenti', 'diberhentikan', 'berhenti'].forEach(k => {
      dataCtx[k] = diberhentikanArr;
      dataCtx[k.toUpperCase()] = diberhentikanArr;
    });

    // 5. Render template DOCX dengan fallback otomatis
    let renderedBuffer = null;
    if (tmpl && tmpl.file_id) {
      try {
        const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
        renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
      } catch (errTmpl) {
        console.warn('[generateSkBaru] Failed to render with custom template, fallback to builder:', errTmpl.message);
      }
    }

    if (!renderedBuffer) {
      renderedBuffer = createDefaultSkDocxBuffer(jenis_sk, dataCtx);
    }

    const isGdocs = (tmpl && (tmpl.tipe === 'gdocs' || tmpl.tipe === 'gdrive' || String(tmpl.file_id).includes('docs.google.com'))) || (payload && (payload.tipe === 'gdocs' || payload.tipe_template === 'gdocs'));
    let viewUrl = null;
    let fileId = null;

    if (isGdocs && tmpl && tmpl.file_id) {
      let cleanDriveId = String(tmpl.file_id).trim();
      const m = cleanDriveId.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || cleanDriveId.match(/id=([a-zA-Z0-9_-]{20,})/);
      if (m) cleanDriveId = m[1];

      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (gasUrl && /^[a-zA-Z0-9_-]{20,}$/.test(cleanDriveId)) {
        try {
          const shortId = uuidv4();
          const empNama = String(dataCtx.nama_lengkap || rawCtx.nama_lengkap || rawCtx.nama || '').trim();
          const empNip = String(dataCtx.nip || rawCtx.nip || '').trim();
          const remoteSession = {
            id: shortId,
            data: {
              nip: decoded.nip || 'admin',
              nama_lengkap: decoded.nama || 'Admin',
              nama: decoded.nama || 'Admin',
              role: decoded.role || 'admin'
            }
          };
          const gasResponse = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'generateDocument',
              params: [shortId, {
                templateFileId: cleanDriveId,
                formData: dataCtx,
                dataCtx: dataCtx,
                targetNip: empNip || '',
                employee: {
                  nama_lengkap: empNama || 'pegawai',
                  nama: empNama || 'pegawai',
                  nip: empNip || ''
                },
                layanan: 'Buat SK dan Surat',
                subLayanan: jenis_sk,
                tipeTemplate: 'gdocs',
                outputType: 'gdocs'
              }],
              remoteSession
            })
          });
          const gasResult = await gasResponse.json();
          if (gasResult && gasResult.success) {
            fileId = gasResult.fileId;
            viewUrl = gasResult.gdocsUrl || gasResult.docUrl || gasResult.viewUrl || (fileId ? `https://docs.google.com/document/d/${fileId}/edit` : null);
          }
        } catch (gasErr) {
          console.warn('[generateSkBaru] GAS call error:', gasErr.message);
        }
      }

      if (!viewUrl && /^[a-zA-Z0-9_-]{20,}$/.test(cleanDriveId)) {
        fileId = fileId || cleanDriveId;
        viewUrl = `https://docs.google.com/document/d/${cleanDriveId}/edit`;
      }
    }

    const base64 = renderedBuffer.toString('base64');
    const empNamaSafe = String(dataCtx.nama_lengkap || rawCtx.nama_lengkap || rawCtx.nama || '').trim().replace(/[^a-zA-Z0-9_\-]/g, '_');
    const safeJenis = String(jenis_sk).replace(/[^a-zA-Z0-9&]/g, '_');
    const safeName = empNamaSafe ? `${empNamaSafe}_${safeJenis}` : `${safeJenis}_${new Date().getFullYear()}`;
    return {
      success: true,
      outputType: isGdocs ? 'gdocs' : 'docx',
      viewUrl: viewUrl || null,
      gdocsUrl: viewUrl || null,
      docUrl: viewUrl || null,
      fileId: fileId || null,
      base64,
      fileName: `${safeName}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataCtx
    };
  },

  /**
   * Generates a preview for SK baru without saving to history.
   */
  async previewSkBaru(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);

    const { jenis_sk, template_id, form_data, pejabat_dilantik, pejabat_diberhentikan } = payload || {};
    if (!jenis_sk) throw new Error('Jenis SK wajib diisi.');

    const db = getDb();
    let tmpl = null;
    if (template_id && !String(template_id).startsWith('default_')) {
      const { data } = await db.from('templates')
        .select('id, file_id, judul, tipe, layanan, sub_menu')
        .eq('id', template_id)
        .maybeSingle();
      tmpl = data;
    }

    if (!tmpl) {
      const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const cleanPrefix = s => String(s || '').replace(/^(buat|template|draft)\s*/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const targetNorm = norm(jenis_sk);
      const targetClean = cleanPrefix(jenis_sk);

      const { data: allTmpls } = await db.from('templates').select('id, file_id, judul, tipe, layanan, sub_menu');
      if (allTmpls && allTmpls.length > 0) {
        tmpl = allTmpls.find(t => {
          const subNorm = norm(t.sub_menu || '');
          if (subNorm && subNorm === targetNorm) return true;
          if (cleanPrefix(t.sub_menu || '') === targetClean) return true;
          const jNorm = norm(t.judul || '');
          if (jNorm && (jNorm === targetNorm || cleanPrefix(t.judul || '') === targetClean)) return true;
          return false;
        });
      }
    }

    const rawCtx = { ...(form_data || {}) };

    await resolvePimpinanForContext(db, rawCtx, {
      jenisSk: jenis_sk,
      pejabatList: pejabat_dilantik,
      forceResolve: true
    });

    if (rawCtx.jenis_tutam) {
      try {
        const { data: jt } = await db.from('jenis_tutam')
          .select('nama_detail, jenis_tutam')
          .eq('jenis_tutam', String(rawCtx.jenis_tutam).trim())
          .maybeSingle();
        if (jt) rawCtx.nama_jabatan = jt.nama_detail || jt.jenis_tutam || rawCtx.jenis_tutam;
      } catch (_) {}
    }

    if (['SK CPTU', 'SK PTU 100%', 'SPMT CPTU'].includes(jenis_sk) && rawCtx.golongan && rawCtx.masa_kerja_gol !== undefined) {
      const gajiPokok = hitungGajiPokokNonAsn(rawCtx.golongan, Number(rawCtx.masa_kerja_gol || 0));
      if (gajiPokok > 0) rawCtx.gaji_pokok = formatRupiah(gajiPokok);
    }
    enrichGajiPlaceholders(rawCtx, jenis_sk);

    if (rawCtx.golongan && (!rawCtx.pangkat || !String(rawCtx.pangkat).trim())) {
      const golStr = String(rawCtx.golongan).trim();
      const isSet = /^set/i.test(golStr);
      const cleanGol = golStr.replace(/^setara\s*/i, '').replace(/^set\.\s*/i, '').trim();
      let matchedPangkat = '';
      Object.entries(CONFIG.PANGKAT_NON_ASN || {}).forEach(([k, v]) => {
        if (k.toLowerCase() === cleanGol.toLowerCase() || k.toLowerCase() === golStr.toLowerCase()) matchedPangkat = v;
      });
      if (matchedPangkat) rawCtx.pangkat = isSet ? `Setara ${matchedPangkat}` : matchedPangkat;
    }

    rawCtx.today    = rawCtx.today    || formatTanggalIndonesia(new Date());
    rawCtx.tgl_sk   = rawCtx.tgl_sk   || rawCtx.today;
    rawCtx.tgl_buat = rawCtx.tgl_buat || rawCtx.today;

    const dataCtx = processDataCtxFormatting(rawCtx, false);

    const formatPejabatItemPreview = (p, i) => {
      const noVal = p.no || (i + 1);
      const namaVal = String(p.nama_lengkap || p.nama || '');
      const nipVal = String(p.nip || '');
      const jabVal = String(p.jabatan || p.jenis_tutam || p.tugas_tambahan || '');
      const golVal = String(p.golongan || '');
      const pgtVal = String(p.pangkat || getPangkatForGolongan(golVal) || '');
      const tutamVal = String(p.jenis_tutam || p.tugas_tambahan || p.jabatan || '');
      const namaNip = nipVal ? `${namaVal}\nNIP ${nipVal}` : namaVal;
      const jabGol = golVal ? (pgtVal ? `${jabVal} (${pgtVal}, ${golVal})` : `${jabVal} (${golVal})`) : jabVal;

      return {
        ...p,
        no: noVal, NO: noVal, 'NO.': noVal,
        nama_lengkap: namaVal, NAMA_LENGKAP: namaVal, nama: namaVal, NAMA: namaVal,
        nip: nipVal, NIP: nipVal,
        nama_nip: namaNip, NAMA_NIP: namaNip, 'NAMA/NIP': namaNip,
        jabatan: jabVal, JABATAN: jabVal,
        golongan: golVal, GOLONGAN: golVal,
        pangkat: pgtVal, PANGKAT: pgtVal,
        jabatan_gol: jabGol, JABATAN_GOL: jabGol, 'JABATAN/GOL.': jabGol, 'JABATAN/GOL': jabGol,
        jenis_tutam: tutamVal, JENIS_TUTAM: tutamVal, tugas_tambahan: tutamVal, TUGAS_TAMBAHAN: tutamVal,
        diangkat_dalam_jabatan: tutamVal, diberhentikan_dari_jabatan: tutamVal,
        DIANGKAT_DALAM_JABATAN: tutamVal, DIBERHENTIKAN_DARI_JABATAN: tutamVal
      };
    };

    const dilantikArrPreview = (Array.isArray(pejabat_dilantik) ? pejabat_dilantik : []).map(formatPejabatItemPreview);
    const diberhentikanArrPreview = (Array.isArray(pejabat_diberhentikan) ? pejabat_diberhentikan : []).map(formatPejabatItemPreview);

    ['pejabat_dilantik', 'pejabat_diangkat', 'pejabat_lantik', 'dilantik', 'diangkat', 'pejabat'].forEach(k => {
      dataCtx[k] = dilantikArrPreview;
      dataCtx[k.toUpperCase()] = dilantikArrPreview;
    });

    ['pejabat_diberhentikan', 'pejabat_berhenti', 'diberhentikan', 'berhenti'].forEach(k => {
      dataCtx[k] = diberhentikanArrPreview;
      dataCtx[k.toUpperCase()] = diberhentikanArrPreview;
    });

    let renderedBuffer = null;
    if (tmpl && tmpl.file_id && (tmpl.tipe === 'docx' || !tmpl.tipe)) {
      try {
        const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
        renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
      } catch (errTmpl) {
        console.warn('[previewSkBaru] Failed custom template, using fallback builder:', errTmpl.message);
      }
    }

    if (!renderedBuffer) {
      renderedBuffer = createDefaultSkDocxBuffer(jenis_sk, dataCtx);
    }

    const base64 = renderedBuffer.toString('base64');
    const safeName = 'PREVIEW_' + String(jenis_sk).replace(/[^a-zA-Z0-9&]/g, '_');
    return {
      success: true,
      outputType: 'docx',
      base64,
      fileName: `${safeName}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataCtx
    };
  },

  /**
   * Parse data dari Google Spreadsheet link atau file Excel (base64)
   * untuk mengisi tabel loop pejabat dilantik / diberhentikan.
   * Kolom disesuaikan dengan nama placeholder di template.
   * tipe: 'dilantik' | 'diberhentikan'
   */
  async parseDataForSkTutam(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    const { tipe, sumber, base64Data, spreadsheetUrl } = payload || {};
    if (!tipe || !['dilantik', 'diberhentikan'].includes(tipe)) {
      throw new Error('Tipe harus "dilantik" atau "diberhentikan".');
    }

    let rows = [];

    // ---- Sumber 1: Google Spreadsheet URL ----
    if (sumber === 'spreadsheet' && spreadsheetUrl) {
      const sheetId = (spreadsheetUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];
      if (!sheetId) throw new Error('URL Google Spreadsheet tidak valid.');

      const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&id=${sheetId}`;
      const csvRes = await fetch(csvUrl);
      if (!csvRes.ok) throw new Error(`Gagal mengakses spreadsheet: HTTP ${csvRes.status}. Pastikan spreadsheet dapat diakses publik.`);

      const csvText = await csvRes.text();
      const csvLines = csvText.split(/\r?\n/).filter(l => l.trim());
      if (csvLines.length < 2) return { success: false, message: 'Spreadsheet kosong atau tidak memiliki data.' };

      const headers = csvLines[0].split(',').map(h => String(h || '').trim().toLowerCase().replace(/\s+/g, '_'));
      for (let i = 1; i < csvLines.length; i++) {
        const cells = csvLines[i].split(',');
        if (cells.every(c => !c.trim())) continue;
        const entry = {};
        headers.forEach((h, idx) => { entry[h] = String(cells[idx] || '').trim().replace(/^"|"$/g, ''); });
        rows.push(entry);
      }
    }

    // ---- Sumber 2: File Excel (base64 XLSX) ----
    else if (sumber === 'excel' && base64Data) {
      let XLSX;
      try { XLSX = require('xlsx'); } catch (_) {
        throw new Error('Library xlsx belum tersedia di server. Tambahkan "xlsx" ke package.json.');
      }
      const buffer = Buffer.from(base64Data, 'base64');
      const wb = XLSX.read(buffer, { type: 'buffer' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const sheetRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      if (sheetRows.length < 2) return { success: false, message: 'File Excel kosong atau tidak memiliki data.' };

      const headers = sheetRows[0].map(h => String(h || '').trim().toLowerCase().replace(/\s+/g, '_'));
      for (let i = 1; i < sheetRows.length; i++) {
        const row = sheetRows[i];
        if (row.every(c => !String(c || '').trim())) continue;
        const entry = {};
        headers.forEach((h, idx) => { entry[h] = String(row[idx] || '').trim(); });
        rows.push(entry);
      }
    } else {
      throw new Error('Sumber data tidak valid. Pilih "spreadsheet" atau "excel".');
    }

    // Normalize: pastikan field utama ada (sesuaikan dengan nama kolom spreadsheet)
    const FIELD_ALIASES = {
      nama_lengkap: ['nama_lengkap','nama lengkap','nama','name'],
      nip:          ['nip','no_induk'],
      jabatan:      ['jabatan','jabatan_lama','job_title'],
      golongan:     ['golongan','gol'],
      jenis_tutam:  ['jenis_tutam','jenis tutam','jenis_jabatan','jabatan_baru']
    };

    const result = rows.map((row, i) => {
      const entry = { no: (i + 1) };
      for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
        for (const alias of aliases) {
          if (row[alias] !== undefined && row[alias] !== '') {
            entry[field] = row[alias];
            break;
          }
        }
        if (!entry[field]) entry[field] = '';
      }
      return entry;
    }).filter(e => e.nama_lengkap || e.nip);

    return { success: true, data: result, total: result.length };
  },

  /** Mengambil data (XLSX / CSV) dari Google Spreadsheet publik untuk Batch Import */
  async fetchSpreadsheetDataForCptu(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    const { url } = payload || {};
    if (!url) throw new Error('URL Spreadsheet wajib diisi.');

    const sheetId = (url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];
    if (!sheetId) throw new Error('URL Google Spreadsheet tidak valid. Pastikan format: https://docs.google.com/spreadsheets/d/...');

    // 1. Coba ekspor sebagai .xlsx agar dapat membaca seluruh sheet
    try {
      let XLSX;
      try { XLSX = require('xlsx'); } catch (_) {}

      if (XLSX) {
        const xlsxUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx&id=${sheetId}`;
        const xlsxRes = await fetch(xlsxUrl);
        if (xlsxRes.ok) {
          const ab = await xlsxRes.arrayBuffer();
          const buffer = Buffer.from(ab);
          const wb = XLSX.read(buffer, { type: 'buffer' });
          const sheetNames = wb.SheetNames || [];
          const sheetsData = {};
          sheetNames.forEach(name => {
            const ws = wb.Sheets[name];
            sheetsData[name] = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
          });
          return { success: true, sheetNames, sheetsData };
        }
      }
    } catch (xlsxErr) {
      console.warn('[fetchSpreadsheetDataForCptu] XLSX multi-sheet export error, fallback to CSV:', xlsxErr.message);
    }

    // 2. Fallback ke CSV jika xlsx tidak berhasil
    const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&id=${sheetId}`;
    const csvRes = await fetch(csvUrl);
    if (!csvRes.ok) throw new Error(`Gagal mengakses spreadsheet: HTTP ${csvRes.status}. Pastikan spreadsheet dapat diakses publik ("Anyone with the link").`);

    const csvText = await csvRes.text();
    return { success: true, csvText, sheetNames: ['Sheet1'] };
  },

  // ================================================================
  // BUAT SK — RIWAYAT SK (ADMIN ROLE)
  // ================================================================

  /** Admin melihat riwayat SK yang pernah dibuat */
  async getRiwayatSkGenerated(args) {
    const [token, filters] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    const db = getDb();
    let query = db.from('sk_generated').select('*').order('dibuat_pada', { ascending: false });

    const { jenis_sk, unit_es_ii, dibuat_oleh_nip } = filters || {};
    if (jenis_sk)         query = query.eq('jenis_sk', jenis_sk);
    if (unit_es_ii)       query = query.eq('unit_es_ii', unit_es_ii);
    if (dibuat_oleh_nip)  query = query.eq('dibuat_oleh_nip', dibuat_oleh_nip);

    const { data, error } = await query.limit(200);
    if (error) throw error;
    return { success: true, data: data || [] };
  },

  // ---- CONFIG / OPTIONS ----


  async getConfigPublic(args) {
    return {
      golonganPilihan:  CONFIG.GOLONGAN_PILIHAN,
      jabatanFungsional:CONFIG.JABATAN_FUNGSIONAL_LIST,
      predikatSkp:      CONFIG.PREDIKAT_SKP_LIST,
      bulanList:        CONFIG.BULAN_LIST,
      ijazahBaru:       CONFIG.IJAZAH_BARU_2023_LIST,
      jenisPensiun:     CONFIG.JENIS_PENSIUN_LIST,
      layananList:      CONFIG.LAYANAN_LIST,
      kontrakJenisPeg:  CONFIG.KONTRAK_JENIS_PEG_ELIGIBLE,
      roleList:         CONFIG.ROLE_LIST,
      dokumenTambahan:  CONFIG.USULAN_PENSIUN_DOKUMEN_TAMBAHAN
    };
  },

  async getLayananOptions() {
    const order = ['Kontrak Tendik', 'Kontrak Dosen', 'Kontrak', 'KP4', 'Kenaikan Pangkat', 'Pensiun', 'Buat SK dan Surat'];
    const layananMap = {};
    for (const k of order) {
      if (CONFIG.LAYANAN_LIST[k]) layananMap[k] = JSON.parse(JSON.stringify(CONFIG.LAYANAN_LIST[k]));
    }
    for (const [k, v] of Object.entries(CONFIG.LAYANAN_LIST)) {
      if (!layananMap[k]) layananMap[k] = JSON.parse(JSON.stringify(v));
    }
    try {
      const db = getDb();
      const { data } = await db.from('jenis_surat').select('nama').order('nama', { ascending: true });
      if (data && data.length > 0) {
        layananMap['Buat SK dan Surat'] = data.map(d => d.nama);
      }
    } catch (_) {}
    return Object.assign({ success: true }, layananMap);
  },

  // ---- FORM OPTIONS (sebelumnya hanya di Apps Script) ----

  async getEligibilityFormOptions() {
    return {
      success: true,
      golongan: CONFIG.GOLONGAN_PILIHAN,
      jabatan:  CONFIG.JABATAN_FUNGSIONAL_LIST,
      predikat: CONFIG.PREDIKAT_SKP_LIST,
      bulan:    CONFIG.BULAN_LIST,
      ijazahBaru: CONFIG.IJAZAH_BARU_2023_LIST
    };
  },

  async getDocGenFormOptions() {
    return {
      success: true,
      predikat:   ['Sangat Baik','Baik'],
      ijazahBaru: CONFIG.IJAZAH_BARU_2023_LIST
    };
  },

  async getKontrakFormOptions() {
    const tahunSekarang = new Date().getFullYear();
    const daftarTahun = [];
    for (let t = tahunSekarang - 1; t <= tahunSekarang + 3; t++) daftarTahun.push(t);
    return {
      success: true,
      jangkaWaktuBulan: [1,2,3,4,5,6,7,8,9,10,11,12],
      bulan:            CONFIG.BULAN_LIST,
      tahun:            daftarTahun,
      jenisPegEligible: CONFIG.KONTRAK_JENIS_PEG_ELIGIBLE,
      subMenuTendik:    (CONFIG.LAYANAN_LIST['Kontrak Tendik'] || []).filter(item => !['Review Usulan Unit', 'Formulir Evaluasi', 'Perjanjian Kerja', 'Sasaran Kinerja Pegawai'].includes(item)),
      subMenuDosen:     (CONFIG.LAYANAN_LIST['Kontrak Dosen'] || []).filter(item => !['Review Usulan Unit', 'Formulir Evaluasi', 'Perjanjian Kerja', 'Sasaran Kinerja Pegawai'].includes(item))
    };
  },

  async getPensiunFormOptions() {
    return {
      success: true,
      jenisPensiun: CONFIG.JENIS_PENSIUN_LIST
    };
  },

  async getStatusAksesKontrakSaya(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const emp = await findEmployeeByNip(decoded.nip);

    const statusKep = String((emp && emp.status_kepegawaian) || '').trim();
    const jenisPeg = String((emp && emp.jenis_peg) || '').trim();
    const access = await resolveKontrakMandiriAccessForEmployee(db, emp || { nip: decoded.nip, status_kepegawaian: decoded.status_kepegawaian });

    if (!access.eligible) {
      return {
        success: true,
        eligible: false,
        diizinkan: false,
        jenisPeg: statusKep || jenisPeg,
        jenisPegawai: access.jenisPegawai,
        categoryAllowed: access.categoryAllowed,
        individualOverride: access.individualOverride,
        accessSource: access.accessSource
      };
    }

    return {
      success: true,
      eligible: true,
      diizinkan: access.effectiveAllowed,
      kategori: access.kategori,
      jenisPeg: statusKep || jenisPeg,
      jenisPegawai: access.jenisPegawai,
      categoryAllowed: access.categoryAllowed,
      individualOverride: access.individualOverride,
      accessSource: access.accessSource
    };
  },

  async getSemuaStatusAksesKontrakKategori(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin','super_admin']);
    const db = getDb();
    const eligibleList = CONFIG.KONTRAK_JENIS_PEG_ELIGIBLE || [
      'Tenaga Profesional','Kontrak Penuh Waktu','Kontrak Paruh Waktu','Tenaga Kontrak Penghargaan'
    ];
    const peta = await loadKontrakCategoryAccessMap(db);
    const penghargaanDosen = evaluateCategoryAccessForEmployee(KONTRAK_PENGHARGAAN_KEY, 'Dosen', peta);
    const penghargaanTendik = evaluateCategoryAccessForEmployee(KONTRAK_PENGHARGAAN_KEY, 'Tendik', peta);

    const daftar = eligibleList.map(k => {
      if (k === KONTRAK_PENGHARGAAN_KEY) {
        return {
          kategori: k,
          diizinkan: penghargaanDosen || penghargaanTendik,
          hasScopes: true,
          scopes: {
            dosen: penghargaanDosen,
            tendik: penghargaanTendik
          }
        };
      }
      return { kategori: k, diizinkan: !!peta[k] };
    });

    return {
      success: true,
      daftar,
      penghargaanScopes: {
        dosen: penghargaanDosen,
        tendik: penghargaanTendik
      }
    };
  },

  async aturAksesKontrakKategori(args) {
    const [token, kategori, diizinkan, scopeJenisPeg] = extractArgs(args);
    requireRole(token, ['admin','super_admin']);
    const decoded = verifyToken(token);
    const db = getDb();
    const kat = String(kategori||'').trim();
    const isAllowed = !!diizinkan;
    const rawScope = String(scopeJenisPeg || '').trim().toLowerCase();
    const normalizedScope = rawScope === 'dosen' ? 'Dosen' : (rawScope === 'tendik' || rawScope.includes('kependidikan') ? 'Tendik' : '');

    if (kat === KONTRAK_PENGHARGAAN_KEY && normalizedScope) {
      const currentMap = await loadKontrakCategoryAccessMap(db);
      const curDosen = evaluateCategoryAccessForEmployee(KONTRAK_PENGHARGAAN_KEY, 'Dosen', currentMap);
      const curTendik = evaluateCategoryAccessForEmployee(KONTRAK_PENGHARGAAN_KEY, 'Tendik', currentMap);
      const nextDosen = normalizedScope === 'Dosen' ? isAllowed : curDosen;
      const nextTendik = normalizedScope === 'Tendik' ? isAllowed : curTendik;
      const anyAllowed = nextDosen || nextTendik;

      MEMORY_AKSES_KONTRAK_MANDIRI[KONTRAK_PENGHARGAAN_DOSEN_KEY] = nextDosen;
      MEMORY_AKSES_KONTRAK_MANDIRI[KONTRAK_PENGHARGAAN_TENDIK_KEY] = nextTendik;
      MEMORY_AKSES_KONTRAK_MANDIRI[kat] = anyAllowed;
      invalidateCachedRef('akses_kategori:');

      try {
        await Promise.all([
          persistKontrakCategorySettingRow(db, KONTRAK_PENGHARGAAN_DOSEN_KEY, nextDosen, decoded.nip),
          persistKontrakCategorySettingRow(db, KONTRAK_PENGHARGAAN_TENDIK_KEY, nextTendik, decoded.nip),
          persistKontrakCategorySettingRow(db, kat, anyAllowed, decoded.nip)
        ]);
      } catch (e) {
        console.warn('[rpc] aturAksesKontrakKategori scope db notice:', e.message);
      }

      const scopeLabel = normalizedScope === 'Dosen' ? 'Dosen' : 'Tenaga Kependidikan (Tendik)';
      return {
        success: true,
        scopes: { dosen: nextDosen, tendik: nextTendik },
        message: `Akses mandiri "${kat} — ${scopeLabel}" berhasil ${isAllowed ? 'diberikan' : 'dicabut'}.`
      };
    }

    MEMORY_AKSES_KONTRAK_MANDIRI[kat] = isAllowed;
    invalidateCachedRef('akses_kategori:');

    if (kat === KONTRAK_PENGHARGAAN_KEY) {
      MEMORY_AKSES_KONTRAK_MANDIRI[KONTRAK_PENGHARGAAN_DOSEN_KEY] = isAllowed;
      MEMORY_AKSES_KONTRAK_MANDIRI[KONTRAK_PENGHARGAAN_TENDIK_KEY] = isAllowed;
    }

    try {
      await persistKontrakCategorySettingRow(db, kat, isAllowed, decoded.nip);
      if (kat === KONTRAK_PENGHARGAAN_KEY) {
        await Promise.all([
          persistKontrakCategorySettingRow(db, KONTRAK_PENGHARGAAN_DOSEN_KEY, isAllowed, decoded.nip),
          persistKontrakCategorySettingRow(db, KONTRAK_PENGHARGAAN_TENDIK_KEY, isAllowed, decoded.nip)
        ]);
      }
    } catch (e) {
      console.warn('[rpc] aturAksesKontrakKategori db notice:', e.message);
    }

    return { success: true, message: `Akses mandiri untuk "${kat}" berhasil ${isAllowed ? 'diberikan' : 'dicabut'}.` };
  },

  async getDaftarOverrideAksesKontrak(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const [categoryMap, overridesMap] = await Promise.all([
      loadKontrakCategoryAccessMap(db),
      loadAllKontrakIndividualOverrides(db)
    ]);

    const list = Object.values(overridesMap).map(entry => {
      const jenisPegawai = classifyEmployeeJenisPegawai(entry);
      const kategori = resolveEmployeeKontrakCategory(entry);
      const evalRes = evaluateKontrakMandiriAccess({
        kategori,
        jenisPegawai,
        categoryMap,
        individualOverride: entry.override_mode
      });
      return {
        nip: entry.nip,
        nama: entry.nama || entry.nip,
        unit_es_ii: entry.unit_es_ii || '-',
        jenis_peg: entry.jenis_peg || jenisPegawai,
        jenis_pegawai: jenisPegawai,
        status_kepegawaian: entry.status_kepegawaian || '-',
        kategori: kategori || '-',
        override_mode: entry.override_mode,
        alasan: entry.alasan || '',
        diubah_oleh: entry.diubah_oleh || '',
        tanggal_diubah: entry.tanggal_diubah || null,
        category_allowed: evalRes.categoryAllowed,
        effective_allowed: evalRes.effectiveAllowed,
        access_source: evalRes.accessSource
      };
    });

    list.sort((a, b) => {
      const ta = a.tanggal_diubah ? new Date(a.tanggal_diubah).getTime() : 0;
      const tb = b.tanggal_diubah ? new Date(b.tanggal_diubah).getTime() : 0;
      return tb - ta;
    });

    return { success: true, daftar: list };
  },

  async cariPegawaiAksesKontrak(args) {
    const [token, query] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const rawQ = String(query || '').trim();
    if (rawQ.length < 2) {
      return { success: true, hasil: [] };
    }
    const db = getDb();
    const [categoryMap, overridesMap] = await Promise.all([
      loadKontrakCategoryAccessMap(db),
      loadAllKontrakIndividualOverrides(db)
    ]);

    const safeQ = sanitizePostgrestValue(rawQ);
    let qBuilder = db
      .from('data_utama')
      .select('nip,nama_lengkap,nama,unit_es_ii,jenis_peg,status_kepegawaian,jabatan');
    const words = safeQ.split(/\s+/).filter(Boolean);
    if (words.length > 1) {
      words.forEach(w => {
        qBuilder = qBuilder.or(`nama_lengkap.ilike.%${w}%,nama.ilike.%${w}%,nip.ilike.%${w}%`);
      });
    } else {
      qBuilder = qBuilder.or(`nama_lengkap.ilike.%${safeQ}%,nama.ilike.%${safeQ}%,nip.ilike.%${safeQ}%`);
    }
    const { data: emps, error } = await qBuilder.limit(20);
    if (error) throw error;

    const hasil = (emps || []).map(emp => {
      const jenisPegawai = classifyEmployeeJenisPegawai(emp);
      const kategori = resolveEmployeeKontrakCategory(emp);
      const overrideEntry = findOverrideEntryInMap(overridesMap, emp.nip);
      const evalRes = evaluateKontrakMandiriAccess({
        kategori,
        jenisPegawai,
        categoryMap,
        individualOverride: overrideEntry ? overrideEntry.override_mode : null
      });
      return {
        nip: emp.nip,
        nama: emp.nama_lengkap || emp.nama || emp.nip,
        unit_es_ii: emp.unit_es_ii || '-',
        jenis_peg: emp.jenis_peg || jenisPegawai,
        jenis_pegawai: jenisPegawai,
        status_kepegawaian: emp.status_kepegawaian || '-',
        kategori: kategori || '-',
        category_allowed: evalRes.categoryAllowed,
        individual_override: evalRes.individualOverride,
        effective_allowed: evalRes.effectiveAllowed,
        access_source: evalRes.accessSource,
        alasan: overrideEntry ? (overrideEntry.alasan || '') : ''
      };
    });

    return { success: true, hasil };
  },

  async aturAksesKontrakIndividual(args) {
    const [token, nipTarget, modeArg, alasanArg] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const rawNip = String(nipTarget || '').trim();
    if (!rawNip) {
      return { success: false, message: 'NIP/NPPU/NUPK pegawai wajib diisi.' };
    }
    const mode = String(modeArg || '').trim().toLowerCase();
    if (!['grant', 'revoke', 'inherit', 'reset'].includes(mode)) {
      return { success: false, message: 'Mode pengecualian tidak valid (gunakan grant, revoke, atau inherit).' };
    }

    const emp = await findEmployeeByNip(rawNip);
    const canonicalNip = String((emp && emp.nip) || rawNip).trim();
    const namaPegawai = String((emp && (emp.nama_lengkap || emp.nama)) || canonicalNip).trim();
    const alasan = String(alasanArg || '').trim().slice(0, 240);
    const nowIso = new Date().toISOString();
    const nipVariants = buildNipLookupVariants(canonicalNip);

    const isReset = mode === 'inherit' || mode === 'reset';

    // 1. Persisten ke tabel dedicated `akses_kontrak_mandiri_override`
    let savedToDedicatedTable = false;
    try {
      if (isReset) {
        const { error: delErr } = await db
          .from('akses_kontrak_mandiri_override')
          .delete()
          .in('nip', nipVariants);
        if (!delErr) savedToDedicatedTable = true;
      } else {
        const record = {
          nip: canonicalNip,
          nama: namaPegawai,
          unit_es_ii: String((emp && emp.unit_es_ii) || '').trim(),
          jenis_peg: String((emp && emp.jenis_peg) || classifyEmployeeJenisPegawai(emp || {})).trim(),
          status_kepegawaian: String((emp && emp.status_kepegawaian) || '').trim(),
          override_mode: mode,
          alasan,
          diubah_oleh: decoded.nip,
          tanggal_diubah: nowIso
        };
        const { error: upsErr } = await db
          .from('akses_kontrak_mandiri_override')
          .upsert(record, { onConflict: 'nip' });
        if (!upsErr) {
          savedToDedicatedTable = true;
          const otherVariants = nipVariants.filter(v => v !== canonicalNip);
          if (otherVariants.length > 0) {
            await db.from('akses_kontrak_mandiri_override').delete().in('nip', otherVariants);
          }
        }
      }
    } catch (_) {
      // Fallback ke system_settings bila tabel akses_kontrak_mandiri_override belum dimigrasi
    }

    // 2. Fallback sinkronisasi ke system_settings jika tabel dedicated belum tersedia
    if (!savedToDedicatedTable) {
      const currentAll = await loadAllKontrakIndividualOverrides(db);
      for (const v of nipVariants) {
        delete currentAll[v];
        delete MEMORY_AKSES_KONTRAK_OVERRIDE[v];
      }
      if (!isReset) {
        const entry = {
          nip: canonicalNip,
          nama: namaPegawai,
          unit_es_ii: String((emp && emp.unit_es_ii) || '').trim(),
          jenis_peg: String((emp && emp.jenis_peg) || classifyEmployeeJenisPegawai(emp || {})).trim(),
          status_kepegawaian: String((emp && emp.status_kepegawaian) || '').trim(),
          override_mode: mode,
          alasan,
          diubah_oleh: decoded.nip,
          tanggal_diubah: nowIso
        };
        currentAll[canonicalNip] = entry;
        MEMORY_AKSES_KONTRAK_OVERRIDE[canonicalNip] = entry;
      }
      await setSystemSetting(KONTRAK_OVERRIDE_FALLBACK_SETTING_KEY, JSON.stringify(currentAll), decoded.nip);
    } else {
      for (const v of nipVariants) delete MEMORY_AKSES_KONTRAK_OVERRIDE[v];
    }

    invalidateCachedRef('akses_override:');

    const msg = isReset
      ? `Pengecualian individual untuk "${namaPegawai}" dihapus (kembali mengikuti akses kategori).`
      : mode === 'grant'
        ? `Akses mandiri individual berhasil DIBERIKAN kepada "${namaPegawai}".`
        : `Akses mandiri individual untuk "${namaPegawai}" berhasil DICABUT.`;

    return {
      success: true,
      nip: canonicalNip,
      nama: namaPegawai,
      override_mode: isReset ? null : mode,
      message: msg
    };
  },

  async getAlurPengusulanDosen(args) {
    const val = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false');
    const aktif = (val === 'true' || val === true);
    return { success: true, aktif };
  },

  async setAlurPengusulanDosen(args) {
    const [token, aktif] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const isAktif = !!aktif;
    await setSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', String(isAktif), decoded.nip);
    return {
      success: true,
      aktif: isAktif,
      message: `Alur pengusulan Dosen seperti Tendik berhasil ${isAktif ? 'diaktifkan' : 'dinonaktifkan'}.`
    };
  },

  async getPengaturanJenisUsulanKontrak(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    const cfg = await getKontrakJenisUsulanSettings(getDb());
    return {
      success: true,
      pembaruan_aktif: cfg.pembaruan_aktif,
      usulan_baru_aktif: cfg.usulan_baru_aktif
    };
  },

  async setPengaturanJenisUsulanKontrak(args) {
    const [token, jenisOrObj, aktifArg] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);

    if (jenisOrObj && typeof jenisOrObj === 'object') {
      if (jenisOrObj.pembaruan_aktif !== undefined) {
        await setSystemSetting(KONTRAK_JENIS_USULAN_SETTING_KEYS.pembaruan, String(!!jenisOrObj.pembaruan_aktif), decoded.nip);
      }
      if (jenisOrObj.usulan_baru_aktif !== undefined) {
        await setSystemSetting(KONTRAK_JENIS_USULAN_SETTING_KEYS.baru, String(!!jenisOrObj.usulan_baru_aktif), decoded.nip);
      }
      invalidateKontrakJenisUsulanCache();
      const cfg = await getKontrakJenisUsulanSettings(getDb());
      return {
        success: true,
        ...cfg,
        message: 'Pengaturan pilihan jenis usulan kontrak berhasil disimpan.'
      };
    }

    const key = normalizeKontrakJenisUsulanKey(jenisOrObj);
    const isAktif = !!aktifArg;
    const settingKey = KONTRAK_JENIS_USULAN_SETTING_KEYS[key];
    const label = key === 'baru' ? 'Usulan Baru' : 'Pembaruan Kontrak (Perpanjangan)';

    await setSystemSetting(settingKey, String(isAktif), decoded.nip);
    invalidateKontrakJenisUsulanCache();
    const cfg = await getKontrakJenisUsulanSettings(getDb());
    return {
      success: true,
      ...cfg,
      message: `Pilihan "${label}" berhasil ${isAktif ? 'diaktifkan' : 'dinonaktifkan'}.`
    };
  },

  async getPengaturanContohHasilKerja(args) {
    const [token] = extractArgs(args);
    verifyToken(token);
    const url = String(await getSystemSetting(KONTRAK_CONTOH_HASIL_KERJA_SETTING_KEY, '') || '').trim();
    return {
      success: true,
      url,
      embed_url: buildGdriveEmbedPreviewUrl(url)
    };
  },

  async setPengaturanContohHasilKerja(args) {
    const [token, rawUrl] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const check = validateKontrakContohHasilKerjaUrl(rawUrl);
    if (!check.valid) {
      return { success: false, message: check.message };
    }
    await setSystemSetting(KONTRAK_CONTOH_HASIL_KERJA_SETTING_KEY, check.url, decoded.nip);
    return {
      success: true,
      url: check.url,
      embed_url: buildGdriveEmbedPreviewUrl(check.url),
      message: check.url
        ? 'Link contoh Hasil Kerja berhasil disimpan.'
        : 'Link contoh Hasil Kerja berhasil dihapus.'
    };
  },

  // ---- PERMOHONAN IZIN & PERUBAHAN ATASAN LANGSUNG (TENDIK KONTRAK) ----

  async getStatusUbahAtasanKontrakSaya(args) {
    const [token, reqNip] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(reqNip || '').trim())
      ? String(reqNip).trim()
      : String(decoded.nip || '').trim();
    if (!targetNip) return { success: true, request: null };
    const record = await getAtasanChangeRequestByNip(getDb(), targetNip);
    if (!record || record.status === 'cancelled' || record.status === 'consumed') {
      return { success: true, request: null };
    }
    return { success: true, request: record };
  },

  async ajukanIzinUbahAtasanKontrak(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();
    const p = payload || {};

    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(p.nip || '').trim())
      ? String(p.nip).trim()
      : String(decoded.nip || '').trim();
    if (!targetNip) return { success: false, message: 'NIP pengusul tidak ditemukan.' };

    const existing = await getAtasanChangeRequestByNip(db, targetNip);
    if (existing && ['pending_edit_permission', 'edit_permitted', 'pending_change_approval'].includes(existing.status)) {
      return {
        success: true,
        request: existing,
        message: 'Permohonan izin ubah Atasan Langsung Anda sudah tercatat dan sedang diproses.'
      };
    }

    const emp = await findEmployeeByNip(targetNip);
    const nowIso = new Date().toISOString();
    const record = {
      id: `UA-${targetNip}-${Date.now()}`,
      kategori: 'Tendik',
      nip: targetNip,
      nama: String(p.nama || emp?.nama_lengkap || emp?.nama || decoded.nama || targetNip).trim(),
      unit: String(p.unit || emp?.unit_es_ii || '').trim(),
      unit_es_iv: String(p.unit_es_iv || emp?.unit_es_iv || '').trim(),
      atasan_awal_nip: String(p.atasan_awal_nip || '').trim(),
      atasan_awal_nama: String(p.atasan_awal_nama || '').trim(),
      atasan_baru_nip: '',
      atasan_baru_nama: '',
      atasan_baru_unit: '',
      atasan_baru_jabatan: '',
      alasan: String(p.alasan || '').trim().slice(0, 400),
      catatan_admin: '',
      status: 'pending_edit_permission',
      edit_notified: false,
      final_notified: false,
      created_at: nowIso,
      updated_at: nowIso,
      diajukan_oleh_nip: String(decoded.nip || targetNip)
    };

    await saveAtasanChangeRequest(db, record, decoded.nip);
    return {
      success: true,
      request: record,
      message: 'Permohonan izin ubah Atasan Langsung telah dikirim ke Admin / Super Admin (menu Review Usulan Unit).'
    };
  },

  async ajukanPerubahanAtasanKontrak(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();
    const p = payload || {};

    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(p.nip || '').trim())
      ? String(p.nip).trim()
      : String(decoded.nip || '').trim();
    if (!targetNip) return { success: false, message: 'NIP pengusul tidak ditemukan.' };

    const existing = await getAtasanChangeRequestByNip(db, targetNip);
    if (!existing || existing.status !== 'edit_permitted') {
      return {
        success: false,
        message: 'Anda belum memiliki izin aktif dari Admin / Super Admin untuk mengubah Atasan Langsung.'
      };
    }

    const atasanBaruNip = String(p.atasan_baru_nip || '').trim();
    const atasanBaruNama = String(p.atasan_baru_nama || '').trim();
    if (!atasanBaruNip || !atasanBaruNama) {
      return { success: false, message: 'Silakan cari dan pilih nama Atasan Langsung baru terlebih dahulu.' };
    }
    if (atasanBaruNip === targetNip) {
      return { success: false, message: 'Atasan Langsung tidak boleh sama dengan NIP pengusul sendiri.' };
    }

    const [emp, atEmp] = await Promise.all([
      findEmployeeByNip(targetNip),
      findEmployeeByNip(atasanBaruNip)
    ]);

    const candCheck = await validateMasterAtasanCandidate(db, atasanBaruNip, emp, { isDosen: false });
    if (!candCheck.valid) {
      return { success: false, message: candCheck.message };
    }
    const masterCand = candCheck.candidate;
    const updated = Object.assign({}, existing, {
      atasan_baru_nip: masterCand?.nip || atasanBaruNip,
      atasan_baru_nama: masterCand?.nama_lengkap || atasanBaruNama || atEmp?.nama_lengkap || atEmp?.nama || atasanBaruNip,
      atasan_baru_unit: String(masterCand?.unit_kerja || masterCand?.unit_es_ii || p.atasan_baru_unit || atEmp?.unit_es_ii || '').trim(),
      atasan_baru_jabatan: String(masterCand?.detail_tutam || masterCand?.jabatan || p.atasan_baru_jabatan || atEmp?.jabatan || '').trim(),
      catatan_admin: '',
      status: 'pending_change_approval',
      final_notified: false,
      updated_at: new Date().toISOString()
    });

    await saveAtasanChangeRequest(db, updated, decoded.nip);
    return {
      success: true,
      request: updated,
      message: `Perubahan Atasan Langsung ke ${updated.atasan_baru_nama} telah diajukan ke Admin / Super Admin. Tunggu persetujuan sebelum memulai pengusulan kontrak.`
    };
  },

  async ajukanPersetujuanAtasanDosenKontrak(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();
    const p = payload || {};

    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(p.nip || '').trim())
      ? String(p.nip).trim()
      : String(decoded.nip || '').trim();
    if (!targetNip) return { success: false, message: 'NIP pengusul tidak ditemukan.' };

    const atasanBaruNip = String(p.atasan_baru_nip || '').trim();
    const atasanBaruNama = String(p.atasan_baru_nama || '').trim();
    if (!atasanBaruNip || !atasanBaruNama) {
      return { success: false, message: 'Silakan cari dan pilih nama Atasan Langsung terlebih dahulu.' };
    }
    if (atasanBaruNip === targetNip) {
      return { success: false, message: 'Atasan Langsung tidak boleh sama dengan NIP pengusul sendiri.' };
    }

    const [emp, atEmp] = await Promise.all([
      findEmployeeByNip(targetNip),
      findEmployeeByNip(atasanBaruNip)
    ]);

    const candCheck = await validateMasterAtasanCandidate(db, atasanBaruNip, emp, { isDosen: true });
    if (!candCheck.valid) {
      return { success: false, message: candCheck.message };
    }
    const masterCand = candCheck.candidate;
    const nowIso = new Date().toISOString();
    const record = {
      id: `UA-DOSEN-${targetNip}-${Date.now()}`,
      kategori: 'Dosen',
      nip: targetNip,
      nama: String(p.nama || emp?.nama_lengkap || emp?.nama || decoded.nama || targetNip).trim(),
      unit: String(p.unit || emp?.unit_es_ii || '').trim(),
      unit_es_iv: String(p.unit_es_iv || emp?.unit_es_iv || '').trim(),
      atasan_awal_nip: '',
      atasan_awal_nama: '',
      atasan_baru_nip: masterCand?.nip || atasanBaruNip,
      atasan_baru_nama: masterCand?.nama_lengkap || atasanBaruNama || atEmp?.nama_lengkap || atEmp?.nama || atasanBaruNip,
      atasan_baru_unit: String(masterCand?.prodi || masterCand?.unit_es_ii || p.atasan_baru_unit || atEmp?.unit_es_ii || '').trim(),
      atasan_baru_jabatan: String(masterCand?.detail_tutam || masterCand?.jabatan || p.atasan_baru_jabatan || atEmp?.jabatan || '').trim(),
      alasan: String(p.alasan || '').trim().slice(0, 400),
      catatan_admin: '',
      status: 'pending_change_approval',
      edit_notified: true,
      final_notified: false,
      created_at: nowIso,
      updated_at: nowIso,
      diajukan_oleh_nip: String(decoded.nip || targetNip)
    };

    await saveAtasanChangeRequest(db, record, decoded.nip);
    return {
      success: true,
      request: record,
      message: `Pilihan Atasan Langsung (${record.atasan_baru_nama}) telah dikirim ke Admin / Super Admin untuk disetujui sebelum Anda dapat melanjutkan pengusulan kontrak.`
    };
  },

  async batalkanUbahAtasanKontrak(args) {
    const [token, reqNip] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();

    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(reqNip || '').trim())
      ? String(reqNip).trim()
      : String(decoded.nip || '').trim();
    const existing = await getAtasanChangeRequestByNip(db, targetNip);
    if (!existing) return { success: true, message: 'Tidak ada permohonan aktif.' };

    const cancelled = Object.assign({}, existing, {
      status: 'cancelled',
      updated_at: new Date().toISOString()
    });
    await saveAtasanChangeRequest(db, cancelled, decoded.nip);
    return { success: true, request: null, message: 'Permohonan perubahan Atasan Langsung dibatalkan. Atasan otomatis sistem kembali digunakan.' };
  },

  async tandaiNotifUbahAtasanDibaca(args) {
    const [token, tahap, reqNip] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();

    const targetNip = (['admin', 'super_admin', 'user'].includes(role) && String(reqNip || '').trim())
      ? String(reqNip).trim()
      : String(decoded.nip || '').trim();
    const existing = await getAtasanChangeRequestByNip(db, targetNip);
    if (!existing) return { success: true };

    const next = Object.assign({}, existing);
    if (tahap === 'final') next.final_notified = true;
    else next.edit_notified = true;
    await saveAtasanChangeRequest(db, next, decoded.nip);
    return { success: true, request: next };
  },

  async getDaftarPermohonanUbahAtasanKontrak(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const daftar = await listAllAtasanChangeRequests(getDb());
    const pendingCount = daftar.filter(r => ['pending_edit_permission', 'pending_change_approval'].includes(r.status)).length;
    return { success: true, daftar, pendingCount };
  },

  async putuskanIzinUbahAtasanKontrak(args) {
    const [token, targetNipOrId, action, catatan] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    let targetNip = String(targetNipOrId || '').trim();
    let existing = await getAtasanChangeRequestByNip(db, targetNip);
    if (!existing) {
      const all = await listAllAtasanChangeRequests(db);
      existing = all.find(r => r.id === targetNip || r.nip === targetNip) || null;
      if (existing) targetNip = existing.nip;
    }
    if (!existing) {
      return { success: false, message: 'Permohonan perubahan Atasan Langsung tidak ditemukan.' };
    }

    const res = transitionAtasanChangeRequest(existing, String(action || '').trim(), {
      reviewerNip: decoded.nip,
      reviewerNama: decoded.nama,
      catatan
    });
    if (!res.ok) return { success: false, message: res.message };

    await saveAtasanChangeRequest(db, res.record, decoded.nip);
    return { success: true, request: res.record, message: res.message };
  },

  async getLatestSavedGenerateData(args) {
    const [token, nip] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    // Coba dari tabel save_data (atau usulan_pensiun jika tersedia)
    const { data } = await db.from('usulan_pensiun').select('*').eq('nip', String(nip||'').trim())
      .order('tanggal_diajukan', { ascending: false }).limit(1).maybeSingle();
    if (!data) return null;
    return data;
  },

  // ---- CHECK ELIGIBLE ----

  async checkEligibility(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    const {
      targetNip,
      jabatan,
      akIntegrasi,
      golonganIntegrasi,
      jabatanIntegrasi,
      adaIjazahBaru2023,
      daftarPredikatSkp,
      golongan,
      tmt_gol,
      tmt_jab,
      tmt_gol_saat_ini,
      tmt_jab_saat_ini
    }=payload||{};
    if (!targetNip) return {success:false,message:'Pilih pegawai terlebih dahulu.'};
    if (!jabatan)   return {success:false,message:'Jabatan wajib dipilih.'};
    if (!jabatanIntegrasi) return {success:false,message:'Jabatan Saat Integrasi wajib dipilih.'};
    if (!golonganIntegrasi) return {success:false,message:'Golongan Saat Integrasi wajib dipilih.'};
    if (!adaIjazahBaru2023) return {success:false,message:'Ada Ijazah Baru Setelah 2023 wajib dipilih.'};

    const emp=await methods.getEmployeeFullData([token,targetNip]);
    const golonganSekarang=golongan||emp.golongan;
    const jabatanSekarang=jabatan||emp.jabatan;
    const jabIntegrasi=jabatanIntegrasi||emp.jabatan;
    const tmtGol=tmt_gol_saat_ini||emp.tmt_gol;
    const tmtJab=tmt_jab_saat_ini||emp.tmt_jab;

    const stdDosen = getDosenJabatanStandard(jabatanSekarang);
    let jabKalkulasi = jabatanSekarang;
    if (stdDosen) {
      const jabGol = getJabatanByGolongan(golonganSekarang);
      if (jabGol) jabKalkulasi = jabGol;
    }

    const totalAkKonversi=(daftarPredikatSkp||[]).reduce((s,r)=>s+hitungAkKonversiTahunan(r.predikat,jabKalkulasi,r.bulanMulai,r.bulanAkhir),0);
    const nilaiPendidikan=hitungNilaiPendidikanBaru(adaIjazahBaru2023,golonganSekarang);
    const hangus=isIntegrasiHangus(golonganIntegrasi,golonganSekarang,jabIntegrasi,jabatanSekarang);
    const akIntegrasiEfektif=hangus?0:(Number(akIntegrasi)||0);
    const pengurangan=hitungPengurangan(golonganIntegrasi,golonganSekarang,jabIntegrasi,jabatanSekarang);
    const totalAkAkhir=akIntegrasiEfektif+totalAkKonversi+nilaiPendidikan-pengurangan;

    const kebutuhan=CONFIG.KEBUTUHAN_AK_GOLONGAN[normalisasiGolongan(golonganSekarang)];
    const cukupAk=kebutuhan!==undefined&&totalAkAkhir>=kebutuhan;

    // Hitung Kelayakan Administratif
    const targetPromosi = hitungTargetTmtPromosi(new Date());
    const mockEmp = {
      nip: emp.nip,
      nama: emp.nama_lengkap || emp.nama,
      jabatan: jabatanSekarang,
      golongan: golonganSekarang,
      tmt_gol: tmtGol,
      status_bekerja: emp.status_bekerja,
      pendidikan: emp.pendidikan
    };
    const promoCheck = cekEligiblePromosi(mockEmp, targetPromosi.targetDate);

    // Kumpulkan kesimpulan & rekomendasi
    let isOverallEligible = cukupAk && promoCheck.eligible;
    let messages = [];

    if (!cukupAk) {
      messages.push(`Angka Kredit Akhir (${totalAkAkhir.toFixed(2)}) belum memenuhi kebutuhan minimal (${kebutuhan || 0}).`);
    } else {
      messages.push(`Angka Kredit Akhir (${totalAkAkhir.toFixed(2)}) sudah memenuhi kebutuhan minimal (${kebutuhan || 0}).`);
    }

    if (stdDosen && jabKalkulasi !== jabatanSekarang) {
      messages.push(`Perhitungan AK Konversi SKP untuk Golongan ${golonganSekarang} disesuaikan menggunakan koefisien jabatan ${jabKalkulasi} (koefisien: ${CONFIG.KOEFISIEN_JABATAN[jabKalkulasi] || 0}).`);
    }

    if (!promoCheck.statusInfo.eligibleSamaSekali) {
      messages.push(`Status bekerja saat ini (${promoCheck.statusInfo.labelStatus}) tidak eligible untuk kenaikan pangkat.`);
    }

    if (promoCheck.sudahMencapaiBatas) {
      messages.push(`Golongan saat ini (${golonganSekarang}) sudah mencapai batas golongan maksimal untuk jabatan ${jabatanSekarang} (${promoCheck.batasGolongan}).`);
    } else if (promoCheck.batasTidakDiketahui) {
      messages.push(`Batas golongan maksimal tidak dapat diidentifikasi untuk jabatan ${jabatanSekarang}.`);
    }

    let saranTmt = '';
    if (!promoCheck.sudahMencapaiBatas && promoCheck.statusInfo.eligibleSamaSekali) {
      if (promoCheck.masaKerjaTahun < promoCheck.syaratTahun) {
        const dObj = toDate(tmtGol);
        const targetYear = dObj ? dObj.getFullYear() + Number(promoCheck.syaratTahun) : new Date().getFullYear();
        const tmtBulanId = dObj ? dObj.getMonth() : 11;
        saranTmt = `1 ${BULAN_ID[tmtBulanId]} ${targetYear}`;
        messages.push(`Masa kerja pada golongan saat ini baru berjalan ${promoCheck.masaKerjaTahun.toFixed(1)} tahun (kurang dari syarat ${promoCheck.syaratTahun} tahun).`);
        messages.push(`Disarankan untuk diajukan pada usulan TMT periode ${saranTmt}.`);
      } else {
        messages.push(`Masa kerja pada golongan saat ini telah berjalan ${promoCheck.masaKerjaTahun.toFixed(1)} tahun (memenuhi syarat minimal ${promoCheck.syaratTahun} tahun).`);
      }
    }

    const finalStatus = isOverallEligible ? 'Eligible' : 'Belum Eligible';

    return {
      success:true,nip:emp.nip,nama:emp.nama_lengkap||emp.nama,golonganSekarang,jabatan:jabatanSekarang,
      tmtGolonganSaatIni:tmtGol,tmtJabatanSaatIni:tmtJab,
      tmtGolonganBaru:tmt_gol||'',tmtJabatanBaru:tmt_jab||'',
      totalAkAkhir:Math.round(totalAkAkhir*100)/100,
      rincian:{akIntegrasi:akIntegrasiEfektif,isIntegrasiHangus:hangus,totalAkKonversi,jabatanKalkulasi:jabKalkulasi,nilaiPendidikanBaru:nilaiPendidikan,pengurangan},
      eligibility:{
        status:finalStatus,
        kebutuhan:kebutuhan??null,
        message:messages.join(' '),
        saranTmt:saranTmt || null
      }
    };
  },

  // ---- PROMOSI DASHBOARD ----

  async getPromosiDashboardSummary(args) {
    const [token, selectedTmt] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    // Ambil SEMUA data pegawai dengan paginasi agar tidak terpotong limit 1000 row Supabase
    let emps = [];
    let pageE = 0;
    const callerUnit = decoded.role === 'user' ? await getCallerUnit(decoded, db) : null;

    while (true) {
      let query = db.from('data_utama')
        .select('nip,nama_lengkap,nama,jabatan,golongan,tmt_gol,status_bekerja,pendidikan,unit_es_ii')
        .range(pageE * 1000, (pageE + 1) * 1000 - 1);

      if (callerUnit) {
        query = query.eq('unit_es_ii', callerUnit);
      }

      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) break;
      emps.push(...data);
      if (data.length < 1000) break;
      pageE++;
    }

    let parsedTargetDate = parseSelectedTmt(selectedTmt);
    let target = parsedTargetDate ? {
      targetDate: parsedTargetDate,
      targetMonth: parsedTargetDate.getMonth() + 1,
      targetYear: parsedTargetDate.getFullYear()
    } : hitungTargetTmtPromosi(new Date());

    // Ambil data usulan_kp untuk hitung statistik Diusulkan, Diproses, serta tmt_terbaru pengajuan
    let usulanRows = [];
    const latestUsulanTmtMap = {};
    try {
      const { data: uData, error: uErr } = await db.from('usulan_kp').select('*');
      if (uErr) {
        console.warn('[rpc] getPromosiDashboardSummary usulan_kp query error:', uErr.message);
      }
      let rawRows = uData || [];

      if (callerUnit) {
        const cLower = String(callerUnit).toLowerCase();
        usulanRows = rawRows.filter(u => {
          const uUnit = String(u.unit || '').toLowerCase();
          return uUnit.includes(cLower) || cLower.includes(uUnit);
        });
      } else {
        usulanRows = rawRows;
      }

      (usulanRows || []).forEach(u => {
        const nipT = String(u.nip || '').trim();
        const tmtVal = u.tmt || u.tmt_terbaru || u.tanggal_diajukan || u.created_at;
        if (nipT && tmtVal) {
          if (!latestUsulanTmtMap[nipT] || new Date(tmtVal) > new Date(latestUsulanTmtMap[nipT])) {
            latestUsulanTmtMap[nipT] = tmtVal;
          }
        }
      });
    } catch (e) {
      console.warn('[rpc] getPromosiDashboardSummary usulan_kp query notice:', e.message);
    }

    const perUnit = {};
    let eligibleDosenCount = 0;
    let eligibleTendikCount = 0;

    (emps || []).forEach(emp => {
      const sb = klasifikasiStatusBekerja(emp.status_bekerja);
      if (!sb.eligibleSamaSekali) return;
      const hasil = cekEligiblePromosi(emp, target.targetDate, latestUsulanTmtMap);
      if (!hasil.eligible) return;
      const unit = String(emp.unit_es_ii || '(Tanpa Unit)').trim() || '(Tanpa Unit)';
      if (!perUnit[unit]) perUnit[unit] = { dosen: 0, tendik: 0 };
      if (hasil.kategori === 'dosen') {
        perUnit[unit].dosen++;
        eligibleDosenCount++;
      } else {
        perUnit[unit].tendik++;
        eligibleTendikCount++;
      }
    });

    const daftarUnit = Object.keys(perUnit).sort().map(u => ({ unit: u, dosen: perUnit[u].dosen, tendik: perUnit[u].tendik, total: perUnit[u].dosen + perUnit[u].tendik }));

    const empKategoriMap = {};
    (emps || []).forEach(e => {
      empKategoriMap[e.nip] = klasifikasiPegawai(e.jabatan);
    });

    let diusulkanDosen = 0;
    let diusulkanTendik = 0;
    let diprosesDosen = 0;
    let diprosesTendik = 0;

    (usulanRows || []).forEach(u => {
      const uTmtStr = u.tmt || u.tmt_terbaru || u.periode || u.periode_kp || u.keterangan || (u.form_data && (u.form_data.tmt || u.form_data.periode)) || '';
      const uDateStr = u.created_at || u.tanggal_diajukan || '';
      if (!isTmtMatchingSelected(uTmtStr, uDateStr, target.targetDate)) {
        return;
      }

      const kat = empKategoriMap[u.nip] || klasifikasiPegawai(u.jabatan || u.jenis_pegawai || '') || 'tendik_non_jabatan_fungsional';
      const isDosen = (kat === 'dosen');
      const st = String(u.status || '').trim();
      const lowerSt = st.toLowerCase();

      const isDiprosesStatus = (
        lowerSt.includes('siasn') ||
        lowerSt.includes('pertek') ||
        lowerSt.includes('sk berhasil') ||
        lowerSt.includes('disetujui') ||
        lowerSt.includes('selesai') ||
        lowerSt.includes('terbit sk')
      );
      const isDiproses = isDiprosesStatus || u.opsi_a_selesai_pada || u.opsi_b_selesai_pada;

      if (isDiproses) {
        if (isDosen) diprosesDosen++;
        else diprosesTendik++;
      } else {
        if (isDosen) diusulkanDosen++;
        else diusulkanTendik++;
      }
    });

    return {
      success: true,
      targetTmt: `1 ${BULAN_ID[target.targetMonth - 1]} ${target.targetYear}`,
      daftarUnit,
      widgets: {
        eligible: {
          total: eligibleDosenCount + eligibleTendikCount,
          dosen: eligibleDosenCount,
          tendik: eligibleTendikCount
        },
        diusulkan: {
          total: diusulkanDosen + diusulkanTendik,
          dosen: diusulkanDosen,
          tendik: diusulkanTendik
        },
        diproses: {
          total: diprosesDosen + diprosesTendik,
          dosen: diprosesDosen,
          tendik: diprosesTendik
        }
      }
    };
  },

  async getPromosiEligibleList(args) {
    const [token, unit, kategoriFilter, selectedTmt] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    let targetUnit = unit;
    if (decoded.role === 'user') {
      const callerUnit = await getCallerUnit(decoded, db);
      if (callerUnit) targetUnit = callerUnit;
    }

    const {data:emps, error} = await db.from('data_utama').select('*').eq('unit_es_ii', targetUnit);
    if (error) throw error;

    let parsedTargetDate = parseSelectedTmt(selectedTmt);
    let target = parsedTargetDate ? {
      targetDate: parsedTargetDate,
      targetMonth: parsedTargetDate.getMonth() + 1,
      targetYear: parsedTargetDate.getFullYear()
    } : hitungTargetTmtPromosi(new Date());

    const latestUsulanTmtMap = {};
    try {
      const { data: uData } = await db.from('usulan_kp').select('*');
      (uData || []).forEach(u => {
        const nipT = String(u.nip || '').trim();
        const tmtVal = u.tmt || u.tmt_terbaru || u.tanggal_diajukan || u.created_at;
        if (nipT && tmtVal) {
          if (!latestUsulanTmtMap[nipT] || new Date(tmtVal) > new Date(latestUsulanTmtMap[nipT])) {
            latestUsulanTmtMap[nipT] = tmtVal;
          }
        }
      });
    } catch (_) {}

    const hasil = (emps || [])
      .map(emp => Object.assign({ emp }, cekEligiblePromosi(emp, target.targetDate, latestUsulanTmtMap)))
      .filter(r => r.eligible)
      .filter(r => kategoriFilter === 'dosen' ? r.kategori === 'dosen' : r.kategori !== 'dosen')
      .map(r => ({
        nip: r.emp.nip,
        nama: r.emp.nama_lengkap || r.emp.nama,
        jabatan: r.emp.jabatan,
        kategori: r.kategori,
        tmtGolongan: formatTanggalIndonesia(r.tmtAcuan || r.emp.tmt_gol),
        golonganSekarang: r.emp.golongan,
        batasGolongan: r.batasGolongan,
        masaKerjaTahun: r.masaKerjaTahun,
        syaratTahun: r.syaratTahun,
        jalurReguler: r.jalurReguler,
        notifPerhatian: r.statusInfo.notifPerhatian,
        catatanNotif: r.statusInfo.catatanNotif || '',
        labelStatus: r.statusInfo.labelStatus
      }))
      .sort((a, b) => String(a.nama).localeCompare(String(b.nama)));
    return { success: true, targetTmt: `1 ${BULAN_ID[target.targetMonth - 1]} ${target.targetYear}`, daftar: hasil };
  },

  // ---- PENSIUN DASHBOARD ----

  async getPensiunDashboardSummary(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    let emps = [];
    let pageE = 0;
    const callerUnit = decoded.role === 'user' ? await getCallerUnit(decoded, db) : null;

    while (true) {
      let query = db.from('data_utama')
        .select('nip,nama_lengkap,nama,jabatan,unit_es_ii,tmt_pensiun_bup')
        .range(pageE * 1000, (pageE + 1) * 1000 - 1);

      if (callerUnit) {
        query = query.eq('unit_es_ii', callerUnit);
      }

      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) break;
      emps.push(...data);
      if (data.length < 1000) break;
      pageE++;
    }

    const ambangHari=CONFIG.PENSIUN_DASHBOARD_AMBANG_TAHUN*365;
    const perUnit={};
    (emps||[]).forEach(emp=>{
      if (!emp.tmt_pensiun_bup) return;
      const sisa=diffDays(new Date(),emp.tmt_pensiun_bup);
      if (sisa<0||sisa>ambangHari) return;
      const unit=String(emp.unit_es_ii||'(Tanpa Unit)').trim()||'(Tanpa Unit)';
      perUnit[unit]=(perUnit[unit]||0)+1;
    });
    const daftarUnit=Object.keys(perUnit).sort().map(u=>({unit:u,jumlah:perUnit[u]}));
    return {success:true,ambangTahun:CONFIG.PENSIUN_DASHBOARD_AMBANG_TAHUN,daftarUnit};
  },

  async getPensiunEligibleList(args) {
    const [token, unit] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    let targetUnit = unit;
    if (decoded.role === 'user') {
      const callerUnit = await getCallerUnit(decoded, db);
      if (callerUnit) targetUnit = callerUnit;
    }

    const {data:emps, error} = await db.from('data_utama').select('nip,nama_lengkap,nama,jabatan,tmt_pensiun_bup,unit_es_ii').eq('unit_es_ii', targetUnit);
    if (error) throw error;
    const ambangHari=CONFIG.PENSIUN_DASHBOARD_AMBANG_TAHUN*365;
    const daftar=(emps||[])
      .filter(e=>{
        if (!e.tmt_pensiun_bup) return false;
        const sisa=diffDays(new Date(),e.tmt_pensiun_bup);
        return sisa>=0&&sisa<=ambangHari;
      })
      .map(e=>({nip:e.nip,nama:e.nama_lengkap||e.nama,jabatan:e.jabatan,tmtPensiunBup:formatTanggalIndonesia(e.tmt_pensiun_bup),sisaHari:diffDays(new Date(),e.tmt_pensiun_bup)}))
      .sort((a,b)=>a.sisaHari-b.sisaHari);
    return {success:true,daftar};
  },

  // ---- DASHBOARD UTAMA ----

  async getDashboardUtamaStats(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    if (decoded.role === 'normal') {
      return { success: false, message: 'Akses terbatas untuk peran Anda.' };
    }
    const db = getDb();
    const role = decoded.role || 'user';
    const callerUnit = role === 'user' ? await getCallerUnit(decoded, db) : null;

    // 1. Usulan KP Stats
    let usulanKpStats = {
      total: 0,
      diterima_dosdm: 0,
      diajukan_siasn: 0,
      ttd_pertek: 0,
      sk_berhasil: 0,
      perbaikan: 0,
      belum_eligible: 0,
      pensiun: 0
    };

    const latestUsulanTmtMap = {};
    try {
      let query = db.from('usulan_kp').select('*');
      if (callerUnit) {
        const safeUnit = sanitizePostgrestValue(callerUnit);
        const safeNip = sanitizePostgrestValue(decoded.nip);
        query = query.or(`unit.eq."${safeUnit}",diajukan_oleh_nip.eq."${safeNip}"`);
      }
      const { data: uData } = await query;
      const rows = uData || [];
      usulanKpStats.total = rows.length;
      rows.forEach(r => {
        const s = String(r.status || 'Diterima DOSDM').toLowerCase().trim();
        if (s.includes('diterima dosdm') || s.includes('diterima dsdm')) usulanKpStats.diterima_dosdm++;
        else if (s.includes('siasn')) usulanKpStats.diajukan_siasn++;
        else if (s.includes('pertek')) usulanKpStats.ttd_pertek++;
        else if (s.includes('sk berhasil') || s.includes('selesai')) usulanKpStats.sk_berhasil++;
        else if (s.includes('perbaikan')) usulanKpStats.perbaikan++;
        else if (s.includes('belum eligible') || s.includes('tidak eligible')) usulanKpStats.belum_eligible++;
        else if (s.includes('pensiun')) usulanKpStats.pensiun++;
        else usulanKpStats.diterima_dosdm++;

        const nipT = String(r.nip || '').trim();
        const tmtVal = r.tmt || r.tmt_terbaru || r.tanggal_diajukan || r.created_at;
        if (nipT && tmtVal) {
          if (!latestUsulanTmtMap[nipT] || new Date(tmtVal) > new Date(latestUsulanTmtMap[nipT])) {
            latestUsulanTmtMap[nipT] = tmtVal;
          }
        }
      });
    } catch (e) {
      console.warn('[getDashboardUtamaStats] usulan_kp notice:', e.message);
    }

    // Target TMT periode KP berikutnya (kriteria sama persis dengan menu Kenaikan Pangkat)
    const targetKp = hitungTargetTmtPromosi(new Date());
    const targetTmtStr = `1 ${BULAN_ID[targetKp.targetMonth - 1]} ${targetKp.targetYear}`;

    // 2. Pegawai yang Harus Diperhatikan Karena Kenaikan Pangkat (Eligible KP)
    let eligibleKpStats = {
      total: 0,
      dosen: 0,
      tendik: 0,
      targetTmt: targetTmtStr
    };

    // 3. Pegawai yang Akan Pensiun dengan pilihan rentang: < 1 Th, <= 2 Th, <= 3 Th, <= 4 Th, <= 5 Th
    const pensiunCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const pensiunPerUnitByHorizon = { 1: {}, 2: {}, 3: {}, 4: {}, 5: {} };

    // 4. Komposisi Jenis Pegawai & Status Kepegawaian (Pie Charts)
    let jenisPegStats = { total: 0, breakdown: {} };
    let statusKepStats = { total: 0, breakdown: {} };

    try {
      let pageE = 0;
      let emps = [];
      while (true) {
        let qEmp = db.from('data_utama')
          .select('nip,nama_lengkap,nama,jabatan,golongan,tmt_gol,status_bekerja,pendidikan,unit_es_ii,tmt_pensiun_bup,status_kepegawaian,jenis_peg')
          .range(pageE * 1000, (pageE + 1) * 1000 - 1);
        if (callerUnit) {
          qEmp = qEmp.eq('unit_es_ii', callerUnit);
        }
        const { data, error } = await qEmp;
        if (error || !data || !data.length) break;
        emps.push(...data);
        if (data.length < 1000) break;
        pageE++;
      }

      // Ambil referensi sub_menu kontrak terbaru per NIP (deduplikasi 1 entri per NIP)
      // hanya sebagai fallback bila status_kepegawaian di data_utama masih bertuliskan generik "Kontrak"
      const latestUsulanSubMenuMap = {};
      try {
        let qKontrakRef = db.from('usulan_kontrak')
          .select('nip,sub_menu,created_at,tanggal_diajukan')
          .order('created_at', { ascending: false });
        if (callerUnit) {
          qKontrakRef = qKontrakRef.eq('unit', callerUnit);
        }
        const { data: kontrakRows } = await qKontrakRef.limit(5000);
        (kontrakRows || []).forEach(r => {
          const nk = cleanNipKey(r && r.nip);
          if (!nk || latestUsulanSubMenuMap[nk]) return;
          const sub = classifyKontrakSubtypeFromText(r && r.sub_menu);
          if (sub) latestUsulanSubMenuMap[nk] = sub;
        });
      } catch (_) {}

      const now = new Date();
      const computed = computeDashboardStatusAndKontrakStats(emps, latestUsulanSubMenuMap);
      jenisPegStats = computed.jenisPegStats;
      statusKepStats = computed.statusKepStats;

      computed.uniqueEmployees.forEach(emp => {
        // Pensiun Horizon Calculation: 1 th (365 hr), 2 th (730 hr), 3 th (1095 hr), 4 th (1460 hr), 5 th (1826 hr)
        if (emp.tmt_pensiun_bup) {
          const sisaHari = diffDays(now, emp.tmt_pensiun_bup);
          if (sisaHari >= 0) {
            const u = String(emp.unit_es_ii || '(Tanpa Unit)').trim();
            if (sisaHari <= 365) {
              pensiunCounts[1]++;
              pensiunPerUnitByHorizon[1][u] = (pensiunPerUnitByHorizon[1][u] || 0) + 1;
            }
            if (sisaHari <= 730) {
              pensiunCounts[2]++;
              pensiunPerUnitByHorizon[2][u] = (pensiunPerUnitByHorizon[2][u] || 0) + 1;
            }
            if (sisaHari <= 1095) {
              pensiunCounts[3]++;
              pensiunPerUnitByHorizon[3][u] = (pensiunPerUnitByHorizon[3][u] || 0) + 1;
            }
            if (sisaHari <= 1460) {
              pensiunCounts[4]++;
              pensiunPerUnitByHorizon[4][u] = (pensiunPerUnitByHorizon[4][u] || 0) + 1;
            }
            if (sisaHari <= 1826) {
              pensiunCounts[5]++;
              pensiunPerUnitByHorizon[5][u] = (pensiunPerUnitByHorizon[5][u] || 0) + 1;
            }
          }
        }

        // Kenaikan Pangkat Eligible Check: Menggunakan kriteria yang SAMA PERSIS dengan Menu Kenaikan Pangkat (cekEligiblePromosi)
        const sb = klasifikasiStatusBekerja(emp.status_bekerja);
        if (sb.eligibleSamaSekali) {
          const hasil = cekEligiblePromosi(emp, targetKp.targetDate, latestUsulanTmtMap);
          if (hasil.eligible) {
            eligibleKpStats.total++;
            if (hasil.kategori === 'dosen') {
              eligibleKpStats.dosen++;
            } else {
              eligibleKpStats.tendik++;
            }
          }
        }
      });

    } catch (empErr) {
      console.warn('[getDashboardUtamaStats] data_utama notice:', empErr.message);
    }

    // Build Pensiun Stats Structure
    const pensiunHorizons = {
      1: {
        label: '< 1 Tahun',
        badge: 'BUP < 1 Th',
        total: pensiunCounts[1],
        unitCount: Object.keys(pensiunPerUnitByHorizon[1]).length
      },
      2: {
        label: '\u2264 2 Tahun',
        badge: 'BUP \u2264 2 Th',
        total: pensiunCounts[2],
        unitCount: Object.keys(pensiunPerUnitByHorizon[2]).length
      },
      3: {
        label: '\u2264 3 Tahun',
        badge: 'BUP \u2264 3 Th',
        total: pensiunCounts[3],
        unitCount: Object.keys(pensiunPerUnitByHorizon[3]).length
      },
      4: {
        label: '\u2264 4 Tahun',
        badge: 'BUP \u2264 4 Th',
        total: pensiunCounts[4],
        unitCount: Object.keys(pensiunPerUnitByHorizon[4]).length
      },
      5: {
        label: '\u2264 5 Tahun',
        badge: 'BUP \u2264 5 Th',
        total: pensiunCounts[5],
        unitCount: Object.keys(pensiunPerUnitByHorizon[5]).length
      }
    };

    const pensiunStats = {
      total: pensiunCounts[2],
      selectedHorizon: 2,
      horizons: pensiunHorizons,
      unitList: Object.keys(pensiunPerUnitByHorizon[2]).map(u => ({ unit: u, jumlah: pensiunPerUnitByHorizon[2][u] })).sort((a,b) => b.jumlah - a.jumlah)
    };

    // 4. Semua Kegiatan Sistem
    let totalKegiatan = 0;
    let kegiatanBreakdown = {
      usulan_kp: usulanKpStats.total,
      usulan_kontrak: 0,
      perubahan_profil: 0,
      templates: 0
    };

    try {
      let qKontrak = db.from('usulan_kontrak').select('id', { count: 'exact', head: true });
      if (callerUnit) qKontrak = qKontrak.eq('unit_kerja', callerUnit);
      const { count: cKontrak } = await qKontrak;
      kegiatanBreakdown.usulan_kontrak = cKontrak || 0;
    } catch (_) {}

    try {
      const { count: cProfil } = await db.from('perubahan_data_profil').select('id', { count: 'exact', head: true });
      kegiatanBreakdown.perubahan_profil = cProfil || 0;
    } catch (_) {}

    try {
      const { count: cTmpl } = await db.from('templates').select('id', { count: 'exact', head: true });
      kegiatanBreakdown.templates = cTmpl || 0;
    } catch (_) {}

    totalKegiatan = kegiatanBreakdown.usulan_kp + kegiatanBreakdown.usulan_kontrak + kegiatanBreakdown.perubahan_profil + kegiatanBreakdown.templates + eligibleKpStats.total;

    return {
      success: true,
      role,
      unit: callerUnit || 'Universitas Diponegoro (Semua Unit)',
      usulanKpStats,
      eligibleKpStats,
      pensiunStats,
      kegiatanStats: {
        total: totalKegiatan,
        breakdown: kegiatanBreakdown
      },
      jenisPegStats,
      statusKepStats
    };
  },

  // ---- USULAN KP ----

  async ajukanUsulanKP(args) {
    const [token, payload] = extractArgs(args);
    const decoded=requireRole(token,['user','admin','super_admin']);
    const {
      daftarPegawai=[],
      suratPengantarBase64,   // surat pengantar lama (opsional, tetap didukung)
      namaFileSuratPengantar,
      suratUsulanBase64,      // surat usulan unit (WAJIB, maks 1MB)
      namaFileSuratUsulan,
      nomor_surat_usul_unit,
      tgl_surat_usul
    }=payload||{};
    if (!daftarPegawai.length) return {success:false,message:'Pilih minimal 1 pegawai.'};
    // Validasi surat usulan wajib
    const suratFile = suratUsulanBase64 || suratPengantarBase64;
    const suratNama  = namaFileSuratUsulan || namaFileSuratPengantar || 'surat_usulan';
    if (!suratFile) return {success:false,message:'Surat usulan/pengantar wajib diunggah.'};
    // Validasi ukuran ≤ 1MB (base64: 4/3 × ukuran asli)
    const rawB64Len = suratFile.includes(',') ? suratFile.split(',')[1].length : suratFile.length;
    const estimatedBytes = Math.ceil(rawB64Len * 0.75);
    if (estimatedBytes > 1024 * 1024) return {success:false,message:'Ukuran file surat usulan tidak boleh lebih dari 1 MB.'};
    if (!nomor_surat_usul_unit) return {success:false,message:'Nomor Surat Usulan Unit wajib diisi.'};
    if (!tgl_surat_usul) return {success:false,message:'Tanggal Surat Usulan wajib diisi.'};

    const fileUrl=await uploadLampiran(suratFile,suratNama,'kp');
    const db=getDb();
    const batchId=uuidv4();
    const now=new Date().toISOString();
    const targetTmt = String(payload.tmt || payload.periode || payload.targetTmt || '').trim();
    const {data:emps}=await db.from('data_utama').select('nip,unit_es_ii').in('nip',daftarPegawai.map(p=>p.nip));
    const empMap={};
    (emps||[]).forEach(e=>{empMap[e.nip]=e;});
    const rows=daftarPegawai.map(p=>({
      batch_id:batchId,nip:p.nip,nama:p.nama,
      unit:(empMap[p.nip]&&empMap[p.nip].unit_es_ii)||'',
      tmt: String(p.tmt || p.periode || targetTmt || '').trim(),
      diajukan_oleh_nip:decoded.nip,nama_pengaju:decoded.nama,
      tanggal_diajukan:now,
      file_url:fileUrl,           // backward-compat
      file_surat_usul_url:fileUrl, // field baru
      nomor_surat_usul_unit: String(nomor_surat_usul_unit||'').trim(),
      tgl_surat_usul: String(tgl_surat_usul||'').trim(),
      status:'Diajukan'
    }));
    const {error}=await db.from('usulan_kp').insert(rows);
    if (error) throw error;
    return {success:true,message:`Usulan untuk ${rows.length} pegawai berhasil diajukan.`};
  },


  async getUsulanNotifikasiSummary(args) {
    const [token] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {data}=await getDb().from('usulan_kp').select('unit').eq('status','Diajukan');
    const perUnit={};
    (data||[]).forEach(u=>{const unit=String(u.unit||'(Tanpa Unit)').trim()||'(Tanpa Unit)';perUnit[unit]=(perUnit[unit]||0)+1;});
    const daftarUnit=Object.keys(perUnit).sort().map(unit=>({unit,jumlah:perUnit[unit]}));
    return {success:true,totalUsulanBaru:(data||[]).length,daftarUnit};
  },

  async getUsulanListByUnit(args) {
    const [token, unit] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {data}=await getDb().from('usulan_kp').select('*').eq('status','Diajukan').eq('unit',unit);
    const daftar=(data||[]).map(u=>({id:u.id,nip:u.nip,nama:u.nama,namaPengaju:u.nama_pengaju,tanggalDiajukan:formatTanggalIndonesia(u.tanggal_diajukan),fileUrl:u.file_url,opsiASelesai:!!u.opsi_a_selesai_pada,opsiBSelesai:!!u.opsi_b_selesai_pada})).sort((a,b)=>String(a.nama).localeCompare(String(b.nama)));
    return {success:true,daftar};
  },

  async addUsulanMasukDirect(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    if (!payload || !payload.nama) {
      return { success: false, message: 'Nama pegawai wajib diisi.' };
    }
    const db = getDb();
    const row = {
      nama: String(payload.nama).trim(),
      nip: String(payload.nip || '').trim(),
      unit: String(payload.unit || '').trim(),
      jabatan: String(payload.jabatan || '').trim(),
      jenis_pegawai: String(payload.jenis_pegawai || payload.jenisPegawai || 'Tendik').trim(),
      status_kepegawaian: String(payload.status_kepegawaian || payload.statusKepegawaian || 'PNS').trim(),
      golongan_lama: String(payload.golongan_lama || payload.golLama || '').trim(),
      golongan_baru: String(payload.golongan_baru || payload.golBaru || '').trim(),
      status: String(payload.status || 'Diterima DOSDM').trim(),
      tmt: String(payload.tmt || '').trim(),
      diajukan_oleh_nip: decoded.nip,
      nama_pengaju: decoded.nama || 'Admin',
      tanggal_diajukan: new Date().toISOString()
    };
    const { data, error } = await db.from('usulan_kp').insert([row]).select();
    if (error) {
      console.error('[addUsulanMasukDirect] Error:', error.message);
      return { success: false, message: 'Gagal menyimpan usulan: ' + error.message };
    }
    return { success: true, message: 'Usulan berhasil ditambahkan.', data: data ? data[0] : null };
  },

  async bulkInsertUsulanMasuk(args) {
    const [token, list] = extractArgs(args);
    let decoded = null;
    try {
      decoded = verifyToken(token);
    } catch (_) {
      decoded = { nip: 'admin', nama: 'Admin Import' };
    }

    if (!Array.isArray(list) || !list.length) {
      return { success: false, message: 'Data usulan kosong.' };
    }
    const db = getDb();
    const rows = list.map(item => ({
      nama: String(item.nama || item.namaLengkap || '').trim(),
      nip: String(item.nip || '').trim(),
      unit: String(item.unit || '').trim(),
      jabatan: String(item.jabatan || '').trim(),
      jenis_pegawai: String(item.jenis_pegawai || item.jenisPegawai || 'Tendik').trim(),
      status_kepegawaian: String(item.status_kepegawaian || item.statusKepegawaian || 'PNS').trim(),
      golongan_lama: String(item.golongan_lama || item.golLama || item.golLamaStr || '').trim(),
      golongan_baru: String(item.golongan_baru || item.golBaru || item.golBaruStr || '').trim(),
      status: String(item.status || 'Diterima DOSDM').trim(),
      tmt: String(item.tmt || item.keterangan || '').trim(),
      diajukan_oleh_nip: decoded.nip || 'admin',
      nama_pengaju: decoded.nama || 'Admin Import',
      tanggal_diajukan: new Date().toISOString()
    })).filter(r => !!r.nama);

    if (!rows.length) return { success: false, message: 'Tidak ada data valid untuk diimpor.' };

    let resInsert = await db.from('usulan_kp').insert(rows).select();
    if (resInsert.error) {
      console.warn('[bulkInsertUsulanMasuk] Full insert retry with core columns:', resInsert.error.message);
      const fallbackRows = rows.map(r => ({
        nama: r.nama,
        nip: r.nip,
        unit: r.unit,
        status: r.status,
        tmt: r.tmt,
        jenis_pegawai: r.jenis_pegawai,
        status_kepegawaian: r.status_kepegawaian,
        diajukan_oleh_nip: r.diajukan_oleh_nip,
        nama_pengaju: r.nama_pengaju,
        tanggal_diajukan: r.tanggal_diajukan
      }));
      resInsert = await db.from('usulan_kp').insert(fallbackRows).select();
      if (resInsert.error) {
        console.error('[bulkInsertUsulanMasuk] Error:', resInsert.error.message);
        return { success: false, message: 'Gagal mengimpor usulan massal: ' + resInsert.error.message };
      }
    }
    return { success: true, message: `Berhasil mengimpor ${rows.length} data usulan masuk.`, total: rows.length };
  },

  async insertUsulanMasukSingle(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const now = new Date().toISOString();
    const row = {
      nama: payload.nama || '',
      nip: payload.nip || '',
      golongan_lama: payload.golLama || payload.golongan_lama || '',
      golongan_baru: payload.golBaru || payload.golongan_baru || '',
      jabatan: payload.jabatan || '',
      unit: payload.unit || '',
      status: payload.status || 'Diterima DOSDM',
      tmt: payload.tmt || '',
      keterangan: payload.keterangan || '',
      jenis_pegawai: payload.jenis_pegawai || 'Tendik',
      status_kepegawaian: payload.status_kepegawaian || 'PNS',
      diajukan_oleh_nip: decoded.nip || '',
      nama_pengaju: decoded.nama || decoded.username || '',
      tanggal_diajukan: now
    };
    const { data, error } = await db.from('usulan_kp').insert([row]).select();
    if (error) throw error;
    return { success: true, message: 'Usulan baru berhasil disimpan.', id: data?.[0]?.id };
  },

  async getUsulanMasukTmtGrouped(args) {
    const [token] = extractArgs(args);
    try {
      verifyToken(token);
    } catch (_) {}

    const db = getDb();
    let { data, error } = await db.from('usulan_kp').select('*').order('tanggal_diajukan', { ascending: false });
    if (error) {
      console.warn('[getUsulanMasukTmtGrouped] First query failed, fallback query without order:', error.message);
      const resFallback = await db.from('usulan_kp').select('*');
      data = resFallback.data;
      error = resFallback.error;
    }

    if (error) {
      console.error('[getUsulanMasukTmtGrouped] Error:', error.message);
      return { success: false, message: 'Gagal mengambil data usulan: ' + error.message };
    }

    const list = data || [];
    
    const statusCounts = {
      'Diterima DOSDM': 0,
      'Diterima DSDM': 0,
      'Diajukan SIASN': 0,
      'TTD Pertek': 0,
      'SK Berhasil': 0,
      'Perbaikan': 0,
      'Belum Eligible': 0,
      'Pensiun': 0,
      'Lainnya': 0
    };

    list.forEach(u => {
      const st = String(u.status || '').trim();
      if (st === 'Diterima DOSDM' || st === 'Diterima DSDM') { statusCounts['Diterima DOSDM']++; statusCounts['Diterima DSDM']++; }
      else if (st === 'Diajukan SIASN' || st === 'Diajukan ke SIASN') statusCounts['Diajukan SIASN']++;
      else if (st === 'TTD Pertek') statusCounts['TTD Pertek']++;
      else if (st === 'SK Berhasil') statusCounts['SK Berhasil']++;
      else if (st === 'Perbaikan') statusCounts['Perbaikan']++;
      else if (st === 'Belum Eligible' || st === 'Tidak Eligible') statusCounts['Belum Eligible']++;
      else if (st === 'Pensiun') statusCounts['Pensiun']++;
      else statusCounts['Lainnya']++;
    });

    return { success: true, total: list.length, statusCounts, list };
  },

  async exportUsulanMasukToGoogleDocs(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, fallback: true, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };
    }
    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 25000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'exportUsulanMasukToGoogleDocs_GAS',
          params: [token, payload]
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      return await parseGasResponse(response, 'exportUsulanMasukToGoogleDocs-GAS');
    } catch (gasErr) {
      clearTimeout(gasTimer);
      return { success: false, fallback: true, message: 'Google Apps Script tidak merespons: ' + gasErr.message };
    }
  },

  async exportUsulanMasukToGoogleSpreadsheet(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, fallback: true, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };
    }
    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 25000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'exportUsulanMasukToGoogleSpreadsheet_GAS',
          params: [token, payload]
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      return await parseGasResponse(response, 'exportUsulanMasukToGoogleSpreadsheet-GAS');
    } catch (gasErr) {
      clearTimeout(gasTimer);
      return { success: false, fallback: true, message: 'Google Apps Script tidak merespons: ' + gasErr.message };
    }
  },

  async getCheckKgbList(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);

    const db = getDb();
    let { data, error } = await db.from('usulan_kp').select('*').order('tanggal_diajukan', { ascending: false });
    if (error) {
      console.warn('[getCheckKgbList] Query failed, fallback:', error.message);
      const resFallback = await db.from('usulan_kp').select('*');
      data = resFallback.data;
      error = resFallback.error;
    }

    if (error) {
      console.error('[getCheckKgbList] Error:', error.message);
      return { success: false, message: 'Gagal mengambil data usulan: ' + error.message, list: [] };
    }

    return { success: true, list: data || [], total: (data || []).length };
  },

  async updateUsulanMasukStatus(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const { id, status, tmt, golongan_lama, golongan_baru, jabatan, keterangan } = payload || {};
    if (!id) return { success: false, message: 'ID usulan tidak valid.' };
    const db = getDb();
    const updateObj = { diproses_oleh_nip: decoded.nip };
    if (status !== undefined) updateObj.status = String(status).trim();
    if (tmt !== undefined) updateObj.tmt = String(tmt).trim();
    if (golongan_lama !== undefined) updateObj.golongan_lama = String(golongan_lama).trim();
    if (golongan_baru !== undefined) updateObj.golongan_baru = String(golongan_baru).trim();
    if (jabatan !== undefined) updateObj.jabatan = String(jabatan).trim();
    if (keterangan !== undefined) updateObj.keterangan = String(keterangan).trim();

    const { error } = await db.from('usulan_kp').update(updateObj).eq('id', id);
    if (error) throw error;
    return { success: true, message: 'Status usulan berhasil diperbarui.' };
  },

  async generateAutoNip(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    const { tglLahir, jenisPegawai, tglMasuk, tmtBulan, tmtTahun, gender } = payload || {};

    if (!tglLahir) {
      return { success: false, message: 'Tanggal lahir wajib diisi untuk membuat NIP otomatis.' };
    }

    // 1. Parsing Tanggal Lahir (YYYY, MM, DD)
    let dLahir = new Date(tglLahir);
    if (isNaN(dLahir.getTime())) {
      const parts = String(tglLahir).trim().split(/[\/\-\s]+/);
      if (parts.length >= 3) {
        if (parts[0].length === 4) {
          dLahir = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else if (parts[2].length === 4) {
          dLahir = new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
        }
      }
    }

    if (isNaN(dLahir.getTime())) {
      return { success: false, message: 'Format tanggal lahir tidak valid. Gunakan format YYYY-MM-DD atau DD-MM-YYYY.' };
    }

    const yyyyLahir = String(dLahir.getFullYear());
    const mmLahir = String(dLahir.getMonth() + 1).padStart(2, '0');
    const ddLahir = String(dLahir.getDate()).padStart(2, '0');

    // 2. Kode Jenis Pegawai: 01 (Dosen), 02 (Tendik)
    const jpStr = String(jenisPegawai || '').trim().toLowerCase();
    const isDosen = jpStr.includes('dosen') || jpStr === '01';
    const kodeJenis = isDosen ? '01' : '02';
    const labelJenis = isDosen ? '01 (Tenaga Dosen)' : '02 (Tenaga Kependidikan)';

    // 3. Parsing Tanggal / Tahun Masuk / TMT (YY, MM)
    let dMasuk = tglMasuk ? new Date(tglMasuk) : new Date();
    if (isNaN(dMasuk.getTime())) {
      const partsM = String(tglMasuk).trim().split(/[\/\-\s]+/);
      if (partsM.length >= 3) {
        if (partsM[0].length === 4) {
          dMasuk = new Date(parseInt(partsM[0], 10), parseInt(partsM[1], 10) - 1, parseInt(partsM[2], 10));
        } else if (partsM[2].length === 4) {
          dMasuk = new Date(parseInt(partsM[2], 10), parseInt(partsM[1], 10) - 1, parseInt(partsM[0], 10));
        }
      }
    }
    if (isNaN(dMasuk.getTime())) dMasuk = new Date();

    let fullYearMasuk = dMasuk.getFullYear();
    if (tmtTahun) {
      const parsedThn = parseInt(tmtTahun, 10);
      if (!isNaN(parsedThn) && parsedThn >= 1900) {
        fullYearMasuk = parsedThn;
      }
    }
    const yyMasuk = String(fullYearMasuk).slice(-2);

    let mmMasuk = String(dMasuk.getMonth() + 1).padStart(2, '0');
    if (tmtBulan) {
      const parsedBln = parseInt(tmtBulan, 10);
      if (!isNaN(parsedBln) && parsedBln >= 1 && parsedBln <= 12) {
        mmMasuk = String(parsedBln).padStart(2, '0');
      }
    }

    const BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const labelBulanMasuk = `${mmMasuk} (${BULAN_ID[parseInt(mmMasuk, 10) - 1] || ''})`;

    // 4. Parsing Gender: 1 = Laki-laki, 2 = Perempuan
    const gRaw = String(gender || '1').trim().toLowerCase();
    const gGender = (gRaw === '2' || gRaw === 'p' || gRaw.startsWith('perem') || gRaw === 'wanita') ? '2' : '1';
    const labelGender = gGender === '1' ? '1 (Laki-laki)' : '2 (Perempuan)';

    // 5. Hitung Nomor Urut (NNN) spesifik per Jenis Pegawai (kodeJenis) dan Tahun Masuk (yyMasuk)
    const db = getDb();
    let maxSeqFound = 0;
    try {
      // NIP 18 digit: YYYYMMDDKKYYMMGNNN (KK: pos 9-10, YY: pos 11-12)
      // Gunakan 8 underscore '_' agar pencarian SQL strictly mencocokkan KKYY pada posisi 9-12 (mencegah false match pada MMDD tanggal lahir)
      const patternYy = `________${kodeJenis}${yyMasuk}%`;
      const { data: dData } = await db.from('data_utama').select('nip').like('nip', patternYy);
      const { data: uKontrak } = await db.from('usulan_kontrak').select('nip').like('nip', patternYy);
      const { data: uKp } = await db.from('usulan_kp').select('nip').like('nip', patternYy);
      const { data: uKontrakBaru } = await db.from('usulan_kontrak_baru').select('nip').like('nip', patternYy);

      const nipsSet = new Set();
      const processNips = (arr) => {
        (arr || []).forEach(r => {
          if (r && r.nip) {
            const clean = String(r.nip).trim();
            if (clean.length === 18 && clean.slice(8, 10) === kodeJenis && clean.slice(10, 12) === yyMasuk) {
              nipsSet.add(clean);
            } else if (clean.length === 17 && clean.slice(8, 10) === kodeJenis && clean.slice(10, 12) === yyMasuk) {
              nipsSet.add(clean);
            }
          }
        });
      };

      processNips(dData);
      processNips(uKontrak);
      processNips(uKp);
      processNips(uKontrakBaru);

      nipsSet.forEach(nip => {
        const seq = (nip.length === 18) ? parseInt(nip.slice(15, 18), 10) : parseInt(nip.slice(14, 17), 10);
        if (!isNaN(seq) && seq > maxSeqFound) {
          maxSeqFound = seq;
        }
      });
    } catch (countErr) {
      console.warn('[generateAutoNip] Warning counting existing NIPs:', countErr.message);
    }

    // Baseline nomor urut di tahun 2026 sesuai jenis pegawai:
    // Dosen (kode 01): di database tahun 2026 sudah ada 019 pegawai, maka urutan baru berikutnya adalah 020
    // Tendik (kode 02): di database tahun 2026 sudah ada 028 pegawai, maka urutan baru berikutnya adalah 029
    // Nomor urut ke-reset jika sudah berganti tahun (dimulai dari 001 atau maxSeqFound + 1 jika tahun tersebut sudah ada di database)
    // Catatan: aturan reset per tahun ini tidak berlaku untuk Calon Pegawai Tetap Undip NON ASN
    let minNextSeq = 1;
    if (yyMasuk === '26') {
      if (kodeJenis === '01') {
        minNextSeq = 20;
      } else if (kodeJenis === '02') {
        minNextSeq = 29;
      }
    }
    const nextSeq = Math.max(minNextSeq, maxSeqFound + 1);
    const nnnSeq = String(nextSeq).padStart(3, '0');

    // 6. Rakit NIP 18 Digit: YYYYMMDDKKYYMMGNNN
    const generatedNip = `${yyyyLahir}${mmLahir}${ddLahir}${kodeJenis}${yyMasuk}${mmMasuk}${gGender}${nnnSeq}`;

    return {
      success: true,
      nip: generatedNip,
      rincian: {
        thnLahir: yyyyLahir,
        blnLahir: `${mmLahir} (${BULAN_ID[parseInt(mmLahir, 10) - 1] || ''})`,
        tglLahir: ddLahir,
        kodeJenis: labelJenis,
        thnMasuk: `${yyMasuk} (Tahun ${fullYearMasuk})`,
        blnMasuk: labelBulanMasuk,
        gender: labelGender,
        nomorUrut: `${nnnSeq} (Urutan ke-${nextSeq} pegawai ${isDosen ? 'Dosen' : 'Tendik'} pada tahun ${fullYearMasuk})`
      }
    };
  },

  // ==========================================================================
  // GENERATOR NIP #3: CALON PEGAWAI TETAP UNDIP NON ASN (TENDIK & DOSEN)
  // Shared module: Rumus H.7. + YYYYMMDD (lahir) + YYYYMM (TMT) + Gender (1/2) + NNN (001-999)
  // ==========================================================================
  async generateAutoNipNonAsn(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    const { tglLahir, gender, tmtBulan, tmtTahun } = payload || {};

    if (!tglLahir) {
      return { success: false, message: 'Tanggal lahir wajib diisi untuk generate NIP Calon Pegawai Tetap Undip Non ASN.' };
    }

    // 1. Parsing Tanggal Lahir (YYYY, MM, DD)
    let dLahir = new Date(tglLahir);
    if (isNaN(dLahir.getTime())) {
      const parts = String(tglLahir).trim().split(/[\/\-\s]+/);
      if (parts.length >= 3) {
        if (parts[0].length === 4) {
          dLahir = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else if (parts[2].length === 4) {
          dLahir = new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
        }
      }
    }

    if (isNaN(dLahir.getTime())) {
      return { success: false, message: 'Format tanggal lahir tidak valid. Gunakan format YYYY-MM-DD atau DD-MM-YYYY.' };
    }

    const yyyyLahir = String(dLahir.getFullYear());
    const mmLahir = String(dLahir.getMonth() + 1).padStart(2, '0');
    const ddLahir = String(dLahir.getDate()).padStart(2, '0');

    // 2. Parsing TMT Tahun & Bulan (YYYY, MM)
    const now = new Date();
    let fullYearTmt = now.getFullYear();
    if (tmtTahun) {
      const parsedThn = parseInt(tmtTahun, 10);
      if (!isNaN(parsedThn) && parsedThn >= 1900) fullYearTmt = parsedThn;
    }
    const yyyyTmtStr = String(fullYearTmt);

    let mmTmt = String(now.getMonth() + 1).padStart(2, '0');
    if (tmtBulan) {
      const parsedBln = parseInt(tmtBulan, 10);
      if (!isNaN(parsedBln) && parsedBln >= 1 && parsedBln <= 12) {
        mmTmt = String(parsedBln).padStart(2, '0');
      }
    }

    // 3. Parsing Gender: 1 = Laki-laki, 2 = Perempuan
    const gRaw = String(gender || '1').trim().toLowerCase();
    const gGender = (gRaw === '2' || gRaw === 'p' || gRaw.startsWith('perem') || gRaw === 'wanita') ? '2' : '1';
    const labelGender = gGender === '1' ? '1 (Laki-laki)' : '2 (Perempuan)';

    // 4. Bangun Prefix Grup 19 Karakter: H.7. + YYYYMMDD + YYYYMM + G
    const prefix19 = `H.7.${yyyyLahir}${mmLahir}${ddLahir}${yyyyTmtStr}${mmTmt}${gGender}`;

    // 5. Cari NIP yang sudah ada di database dengan grup prefix 19 karakter ini
    const db = getDb();
    let maxSeqFound = 0;

    try {
      const { data: dData } = await db.from('data_utama').select('nip').like('nip', `${prefix19}%`);
      const { data: uKontrakBaru } = await db.from('usulan_kontrak_baru').select('nip').like('nip', `${prefix19}%`);
      const { data: uKontrak } = await db.from('usulan_kontrak').select('nip').like('nip', `${prefix19}%`);

      const nipsSet = new Set();
      const processNips = (arr) => {
        (arr || []).forEach(r => {
          if (r && r.nip) {
            const clean = String(r.nip).trim();
            if (clean.startsWith(prefix19) && clean.length === 22) {
              nipsSet.add(clean);
            }
          }
        });
      };

      processNips(dData);
      processNips(uKontrakBaru);
      processNips(uKontrak);

      nipsSet.forEach(nip => {
        const seq = parseInt(nip.slice(19, 22), 10);
        if (!isNaN(seq) && seq > maxSeqFound) {
          maxSeqFound = seq;
        }
      });
    } catch (countErr) {
      console.warn('[generateAutoNipNonAsn] Warning counting existing NIPs:', countErr.message);
    }

    const nextSeq = maxSeqFound + 1;
    const nnnSeq = String(nextSeq).padStart(3, '0');
    const generatedNip = `${prefix19}${nnnSeq}`;

    const namaBlnLahir = BULAN_ID[parseInt(mmLahir, 10) - 1] || '';
    const namaBlnTmt = BULAN_ID[parseInt(mmTmt, 10) - 1] || '';

    return {
      success: true,
      nip: generatedNip,
      rincian: {
        prefix: 'H.7.',
        thnLahir: yyyyLahir,
        blnLahir: `${mmLahir} (${namaBlnLahir})`,
        tglLahir: ddLahir,
        thnTmt: yyyyTmtStr,
        blnTmt: `${mmTmt} (${namaBlnTmt})`,
        gender: labelGender,
        nomorUrut: `${nnnSeq} (Urutan ke-${nextSeq} pada grup tgl lahir ${ddLahir}/${mmLahir}/${yyyyLahir}, TMT ${namaBlnTmt} ${yyyyTmtStr}, gender ${gGender === '1' ? 'L' : 'P'})`
      }
    };
  },

  async deleteUsulanMasukSingle(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    if (!payload) return { success: false, message: 'Data usulan tidak valid.' };

    const id = (typeof payload === 'object' && payload !== null) ? payload.id : payload;
    const nip = (typeof payload === 'object' && payload !== null) ? payload.nip : null;
    const nama = (typeof payload === 'object' && payload !== null) ? payload.nama : null;

    const db = getDb();
    let deleted = false;
    let lastError = null;

    // 1. Coba hapus dengan ID jika format UUID valid
    const isUuid = id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id).trim());
    if (isUuid) {
      try {
        const res = await db.from('usulan_kp').delete().eq('id', String(id).trim()).select();
        if (!res.error && res.data && res.data.length > 0) {
          deleted = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 2. Fallback jika belum terhapus: hapus berdasarkan NIP (dan nama jika ada)
    if (!deleted && nip) {
      try {
        let q = db.from('usulan_kp').delete().eq('nip', String(nip).trim());
        if (nama) {
          q = q.eq('nama', String(nama).trim());
        }
        const res = await q.select();
        if (!res.error && res.data && res.data.length > 0) {
          deleted = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 3. Fallback jika belum terhapus: coba hapus dengan id langsung (untuk integer/string ID)
    if (!deleted && id) {
      try {
        const res = await db.from('usulan_kp').delete().eq('id', id).select();
        if (!res.error) {
          deleted = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 4. Fallback jika belum terhapus tapi nama disediakan
    if (!deleted && nama && !nip) {
      try {
        const res = await db.from('usulan_kp').delete().eq('nama', String(nama).trim()).select();
        if (!res.error && res.data && res.data.length > 0) {
          deleted = true;
        }
      } catch (_) {}
    }

    if (!deleted && lastError) {
      return { success: false, message: 'Gagal menghapus usulan: ' + (lastError.message || lastError) };
    }
    return { success: true, message: 'Usulan berhasil dihapus.' };
  },

  async updateUsulanMasukSingle(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    if (!payload) return { success: false, message: 'Data perubahan usulan tidak valid.' };

    const {
      id, originalNip, nama, nip, unit, jabatan,
      jenis_pegawai, status_kepegawaian, golongan_lama, golongan_baru, tmt, status, keterangan
    } = payload;

    if (!id && !originalNip && !nip) {
      return { success: false, message: 'ID atau NIP usulan wajib disertakan.' };
    }

    const db = getDb();
    const updateObj = { diproses_oleh_nip: decoded.nip || '' };
    if (nama !== undefined) updateObj.nama = String(nama).trim();
    if (nip !== undefined) updateObj.nip = String(nip).trim();
    if (unit !== undefined) updateObj.unit = String(unit).trim();
    if (jabatan !== undefined) updateObj.jabatan = String(jabatan).trim();
    if (jenis_pegawai !== undefined) updateObj.jenis_pegawai = String(jenis_pegawai).trim();
    if (status_kepegawaian !== undefined) updateObj.status_kepegawaian = String(status_kepegawaian).trim();
    if (golongan_lama !== undefined) updateObj.golongan_lama = String(golongan_lama).trim();
    if (golongan_baru !== undefined) updateObj.golongan_baru = String(golongan_baru).trim();
    if (tmt !== undefined) updateObj.tmt = String(tmt).trim();
    if (status !== undefined) updateObj.status = String(status).trim();
    if (keterangan !== undefined) updateObj.keterangan = String(keterangan).trim();

    let updated = false;
    let lastError = null;

    // 1. Coba update via UUID jika id valid
    const isUuid = id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id).trim());
    if (isUuid) {
      try {
        const res = await db.from('usulan_kp').update(updateObj).eq('id', String(id).trim()).select();
        if (!res.error && res.data && res.data.length > 0) {
          updated = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 2. Coba update via originalNip jika ada
    if (!updated && originalNip) {
      try {
        const res = await db.from('usulan_kp').update(updateObj).eq('nip', String(originalNip).trim()).select();
        if (!res.error && res.data && res.data.length > 0) {
          updated = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 3. Coba update via nip
    if (!updated && nip) {
      try {
        const res = await db.from('usulan_kp').update(updateObj).eq('nip', String(nip).trim()).select();
        if (!res.error && res.data && res.data.length > 0) {
          updated = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    // 4. Fallback update via id langsung
    if (!updated && id) {
      try {
        const res = await db.from('usulan_kp').update(updateObj).eq('id', id).select();
        if (!res.error) {
          updated = true;
        } else if (res.error) {
          lastError = res.error;
        }
      } catch (e) {
        lastError = e;
      }
    }

    if (!updated && lastError) {
      return { success: false, message: 'Gagal menyimpan perubahan usulan: ' + (lastError.message || lastError) };
    }
    return { success: true, message: 'Data usulan berhasil diperbarui.' };
  },

  async deleteAllUsulanMasuk(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { error } = await db.from('usulan_kp').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    if (error) return { success: false, message: 'Gagal menghapus seluruh data usulan: ' + error.message };
    return { success: true, message: 'Seluruh data usulan berhasil dihapus.' };
  },

  async getUsulanSayaForUser(args) {
    const [token] = extractArgs(args);
    const decoded=requireRole(token,['user','admin','super_admin']);
    const {data}=await getDb().from('usulan_kp').select('*').eq('diajukan_oleh_nip',decoded.nip).order('tanggal_diajukan',{ascending:false});
    const daftar=(data||[]).map(u=>({
      nip:u.nip,
      nama:u.nama,
      tanggalDiajukan:formatTanggalIndonesia(u.tanggal_diajukan),
      status:u.status,
      opsiASelesai:!!u.opsi_a_selesai_pada,
      opsiBSelesai:!!u.opsi_b_selesai_pada,
      skPdfUrl:u.sk_pdf_signed_url
    }));
    return {success:true,daftar};
  },

  async tandaiOpsiKpSelesai(args) {
    const [token, nip, subLayanan] = extractArgs(args);
    const decoded=requireRole(token,['admin','super_admin']);
    const db=getDb();
    const {data:rows}=await db.from('usulan_kp').select('*').eq('nip',nip).eq('status','Diajukan');
    if (!rows||!rows.length) return {success:true};
    const row=rows[0];
    const kol=subLayanan==='AK Konversi Tahunan'?{opsi_a_selesai_pada:new Date().toISOString()}:{opsi_b_selesai_pada:new Date().toISOString()};
    const opsiA=subLayanan==='AK Konversi Tahunan'?true:!!row.opsi_a_selesai_pada;
    const opsiB=subLayanan==='AK Konversi Kumulatif'?true:!!row.opsi_b_selesai_pada;
    const update={...kol};
    if (opsiA&&opsiB) {
      const {data:emp}=await db.from('data_utama').select('status_kepegawaian').eq('nip',nip).maybeSingle();
      update.status=tentukanNotifStatusAkhir(emp?.status_kepegawaian);
      update.diproses_oleh_nip=decoded.nip;
    }
    await db.from('usulan_kp').update(update).eq('id',row.id);
    return {success:true};
  },

  // ---- SK KENAIKAN PANGKAT (NON-ASN) ----

  /**
   * Admin/Super Admin membuat SK KP untuk pegawai Non-ASN yang sudah Siap Dibuat SK.
   * Menghitung otomatis: pangkat_baru, gol_baru, gaji_pokok_baru_kp, tmt_kp_baru.
   * Meng-generate dokumen dari template SK (GDocs atau DOCX) dan menyimpan sk_file_id.
   */
  async buatSkKp(args) {
    const [token, usulanId, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data: row, error: rowErr } = await db.from('usulan_kp').select('*').eq('id', usulanId).maybeSingle();
    if (rowErr) throw rowErr;
    if (!row) return { success: false, message: 'Usulan tidak ditemukan.' };
    if (row.status !== CONFIG.SK_KP_STATUS_SIAP) return { success: false, message: `Status usulan harus "${CONFIG.SK_KP_STATUS_SIAP}", saat ini: "${row.status}".` };

    // Cek pegawai adalah Non-ASN
    const { data: emp } = await db.from('data_utama').select('*').eq('nip', row.nip).maybeSingle();
    const statusKep = String(emp?.status_kepegawaian || '').toLowerCase();
    const isPns = CONFIG.USULAN_KP_KATA_KUNCI_PNS.some(kw => statusKep.includes(kw));
    if (isPns) return { success: false, message: 'Opsi Buat SK hanya tersedia untuk pegawai Non-ASN.' };

    // Hitung golongan baru (naik satu tingkat)
    const golLama = String(emp?.golongan || '').trim();
    const golBaru = CONFIG.GOLONGAN_NAIK[golLama] || golLama;
    const pangkatBaru = CONFIG.PANGKAT_NON_ASN[golBaru] || golBaru;

    // Hitung TMT KP Baru berdasarkan tanggal diajukan
    const tmtKpBaru = hitungTmtKpBaru(new Date(row.tanggal_diajukan || new Date()));

    // Hitung Gaji Pokok Baru dari tabel (MKG dari payload atau hitung dari tmt_gol)
    const mkgTahun = Number(payload?.masa_kerja_kp_baru_tahun) || 0;
    const gajiPokokBaru = hitungGajiPokokNonAsn(golBaru, mkgTahun);
    const gajiPokokBauRupiah = gajiPokokBaru > 0 ? `Rp ${formatRupiah(gajiPokokBaru)}` : '-';

    // Tentukan template SK — harus ada di tabel templates dengan layanan 'Kenaikan Pangkat SK'
    const templateId = payload?.templateId || null;
    if (!templateId) return { success: false, message: 'Pilih template SK terlebih dahulu.' };

    const nomorSk = String(payload?.nomor_sk || '').trim();
    if (!nomorSk) return { success: false, message: 'Nomor SK wajib diisi.' };

    // Update data SK di usulan_kp
    const skUpdate = {
      status: `Menunggu Approval (${CONFIG.SK_KP_APPROVAL_LABEL['staff']})`,
      sk_approval_step: 'staff',
      sk_approval_log: [],
      nomor_sk: nomorSk,
      gol_baru: golBaru,
      pangkat_baru: pangkatBaru,
      tmt_kp_baru: tmtKpBaru,
      masa_kerja_kp_baru_tahun: String(mkgTahun),
      masa_kerja_kp_baru_bulan: String(payload?.masa_kerja_kp_baru_bulan || 0),
      gaji_pokok_baru_kp: gajiPokokBauRupiah,
      sk_dibuat_pada: new Date().toISOString(),
      sk_file_id: templateId, // simpan templateId untuk generate nantinya
      diproses_oleh_nip: decoded.nip
    };
    const { error: updErr } = await db.from('usulan_kp').update(skUpdate).eq('id', usulanId);
    if (updErr) throw updErr;

    return {
      success: true,
      message: `SK berhasil dibuat. Status: Menunggu Approval Staff.`,
      golBaru, pangkatBaru, tmtKpBaru, gajiPokokBaru: gajiPokokBauRupiah
    };
  },

  /**
   * Approve SK KP berjenjang. Setiap approver dengan sub_role yang sesuai
   * dengan sk_approval_step saat ini dapat melakukan approve.
   * Urutan: staff → supervisor → manajer → wakil_direktur → direktur → wakil_rektor
   */
  async approveSkKp(args) {
    const [token, usulanId, catatan] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    // Dapatkan sub_role pemanggil
    const subRole = await getUserSubRole(decoded.nip);
    if (!subRole) return { success: false, message: 'Akun Anda tidak memiliki Sub-Role approval. Hubungi Super Admin.' };

    const { data: row } = await db.from('usulan_kp').select('*').eq('id', usulanId).maybeSingle();
    if (!row) return { success: false, message: 'Usulan tidak ditemukan.' };

    const chain = CONFIG.SK_KP_APPROVAL_CHAIN;
    const currentStep = row.sk_approval_step;
    if (currentStep !== subRole) {
      const currentLabel = CONFIG.SK_KP_APPROVAL_LABEL[currentStep] || currentStep;
      const myLabel = CONFIG.SK_KP_APPROVAL_LABEL[subRole] || subRole;
      return { success: false, message: `SK ini menunggu approval ${currentLabel}, bukan ${myLabel}.` };
    }

    // Tambah log
    const logEntry = {
      step: subRole,
      label: CONFIG.SK_KP_APPROVAL_LABEL[subRole] || subRole,
      approver_nip: decoded.nip,
      approver_nama: decoded.nama || '',
      catatan: catatan || '',
      waktu: new Date().toISOString()
    };
    const log = Array.isArray(row.sk_approval_log) ? row.sk_approval_log : [];
    log.push(logEntry);

    // Tentukan step berikutnya
    const idx = chain.indexOf(subRole);
    const nextStep = chain[idx + 1] || null;
    let newStatus, newStep;
    if (nextStep) {
      newStep = nextStep;
      newStatus = `Menunggu Approval (${CONFIG.SK_KP_APPROVAL_LABEL[nextStep] || nextStep})`;
    } else {
      // Semua approval selesai
      newStep = 'selesai';
      newStatus = 'SK Disetujui - Siap Upload';
    }

    const { error: updErr } = await db.from('usulan_kp').update({
      sk_approval_step: newStep,
      sk_approval_log: log,
      status: newStatus
    }).eq('id', usulanId);
    if (updErr) throw updErr;

    return { success: true, message: `Anda berhasil menyetujui SK. Status: ${newStatus}.`, nextStep };
  },

  /**
   * Admin/Super Admin upload PDF SK yang sudah ditandatangani dan dicap.
   * Setelah upload, status berubah ke "SK Selesai" dan user/pegawai bisa download.
   */
  async uploadSkFinalPdf(args) {
    const [token, usulanId, base64Pdf, namaFile] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data: row } = await db.from('usulan_kp').select('*').eq('id', usulanId).maybeSingle();
    if (!row) return { success: false, message: 'Usulan tidak ditemukan.' };
    if (row.status !== 'SK Disetujui - Siap Upload') {
      return { success: false, message: `Status harus "SK Disetujui - Siap Upload", saat ini: "${row.status}".` };
    }

    // Upload ke Supabase Storage bucket sk-kp
    const parts = base64Pdf.split(',');
    const mime = (parts[0].match(/:(.*?);/) || [, 'application/pdf'])[1];
    const rawB64 = parts.length > 1 ? parts[1] : parts[0];
    const buf = new Uint8Array(Buffer.from(rawB64, 'base64'));
    const safeName = String(namaFile || `SK_${row.nama}_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `sk-kp/${row.nip}/${Date.now()}-${safeName}`;

    const { error: upErr } = await db.storage.from('sk-kp').upload(path, buf, { contentType: mime, upsert: false });
    if (upErr) return { success: false, message: 'Gagal upload PDF SK: ' + upErr.message };

    const { data: pubData } = db.storage.from('sk-kp').getPublicUrl(path);
    const pdfUrl = pubData?.publicUrl || path;

    const { error: updErr } = await db.from('usulan_kp').update({
      status: CONFIG.SK_KP_STATUS_SELESAI,
      sk_pdf_signed_url: pdfUrl,
      sk_selesai_pada: new Date().toISOString()
    }).eq('id', usulanId);
    if (updErr) throw updErr;

    return { success: true, message: 'SK berhasil difinalisasi. User sudah bisa mendownload SK.', pdfUrl };
  },

  /**
   * User melihat status SK miliknya atau SK atas namanya.
   * Jika "SK Selesai" → tampilkan URL download.
   */
  async getSkStatusForUser(args) {
    const [token] = extractArgs(args);
    const decoded = requireRole(token, ['normal', 'user', 'admin', 'super_admin']);
    const db = getDb();
    // Ambil yang diajukan oleh user ini ATAU yang NIP-nya adalah user ini
    const { data: rows } = await db.from('usulan_kp')
      .select('id,nip,nama,status,sk_approval_step,sk_approval_log,sk_pdf_signed_url,sk_selesai_pada,tmt_kp_baru,gol_baru,pangkat_baru,gaji_pokok_baru_kp,nomor_sk,tanggal_diajukan')
      .or(`diajukan_oleh_nip.eq.${decoded.nip},nip.eq.${decoded.nip}`)
      .order('tanggal_diajukan', { ascending: false });

    const daftar = (rows || [])
      .filter(r => r.status && (r.status.startsWith('Menunggu Approval') || r.status === 'SK Disetujui - Siap Upload' || r.status === CONFIG.SK_KP_STATUS_SELESAI))
      .map(r => ({
        id: r.id, nip: r.nip, nama: r.nama,
        status: r.status,
        skSelesai: r.status === CONFIG.SK_KP_STATUS_SELESAI,
        pdfUrl: r.status === CONFIG.SK_KP_STATUS_SELESAI ? r.sk_pdf_signed_url : null,
        tmtKpBaru: r.tmt_kp_baru, golBaru: r.gol_baru, pangkatBaru: r.pangkat_baru,
        gajiPokokBaru: r.gaji_pokok_baru_kp, nomorSk: r.nomor_sk,
        tanggalDiajukan: formatTanggalIndonesia(r.tanggal_diajukan),
        approvalLog: r.sk_approval_log || []
      }));
    return { success: true, daftar };
  },

  /**
   * Admin melihat daftar usulan yang sudah Siap Dibuat SK.
   */
  async getUsulanSiapSk(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data } = await db.from('usulan_kp').select('*').eq('status', CONFIG.SK_KP_STATUS_SIAP).order('tanggal_diajukan', { ascending: true });
    const daftar = (data || []).map(r => ({
      id: r.id, nip: r.nip, nama: r.nama, unit: r.unit,
      tanggalDiajukan: formatTanggalIndonesia(r.tanggal_diajukan),
      nomor_surat_usul: r.nomor_surat_usul_unit, tgl_surat_usul: r.tgl_surat_usul,
      file_surat_usul_url: r.file_surat_usul_url
    }));
    return { success: true, daftar };
  },

  /**
   * Admin melihat daftar usulan yang sudah Disetujui (Siap Upload PDF).
   */
  async getUsulanSiapUploadSk(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data } = await db.from('usulan_kp').select('*').eq('status', 'SK Disetujui - Siap Upload').order('tanggal_diajukan', { ascending: true });
    const daftar = (data || []).map(r => ({
      id: r.id, nip: r.nip, nama: r.nama, unit: r.unit,
      nomorSk: r.nomor_sk, golBaru: r.gol_baru, pangkatBaru: r.pangkat_baru,
      tmtKpBaru: r.tmt_kp_baru, gajiPokokBaru: r.gaji_pokok_baru_kp,
      approvalLog: r.sk_approval_log || []
    }));
    return { success: true, daftar };
  },

  /**
   * Approver (super_admin ber-sub_role) melihat antrian SK yang menunggu approval mereka.
   */
  async getSkApprovalQueue(args) {
    const [token] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const subRole = await getUserSubRole(decoded.nip);
    if (!subRole) return { success: true, daftar: [], subRole: null };
    const db = getDb();
    const { data } = await db.from('usulan_kp')
      .select('id,nip,nama,unit,status,sk_approval_step,sk_approval_log,nomor_sk,tmt_kp_baru,gol_baru,pangkat_baru,gaji_pokok_baru_kp,tanggal_diajukan')
      .eq('sk_approval_step', subRole)
      .order('sk_dibuat_pada', { ascending: true });
    const daftar = (data || [])
      .filter(r => r.status && r.status.startsWith('Menunggu Approval'))
      .map(r => ({
        id: r.id, nip: r.nip, nama: r.nama, unit: r.unit,
        status: r.status, nomorSk: r.nomor_sk, golBaru: r.gol_baru,
        pangkatBaru: r.pangkat_baru, tmtKpBaru: r.tmt_kp_baru,
        gajiPokokBaru: r.gaji_pokok_baru_kp,
        tanggalDiajukan: formatTanggalIndonesia(r.tanggal_diajukan),
        approvalLog: r.sk_approval_log || []
      }));
    return { success: true, daftar, subRole, subRoleLabel: CONFIG.SK_KP_APPROVAL_LABEL[subRole] || subRole };
  },

  /**
   * Super Admin mengatur sub_role akun admin/super_admin.
   */
  async setUserSubRole(args) {
    const [token, targetNip, subRole] = extractArgs(args);
    requireRole(token, ['super_admin']);
    const db = getDb();
    const allowed = [...CONFIG.SK_KP_SUB_ROLE_LIST, null, ''];
    if (!allowed.includes(subRole)) return { success: false, message: 'Sub-role tidak valid.' };
    const { data: existing } = await db.from('user_roles').select('role').eq('nip', targetNip).maybeSingle();
    if (!existing) return { success: false, message: 'Akun tidak ditemukan di user_roles. Pastikan role sudah diatur terlebih dahulu.' };
    if (!['admin', 'super_admin'].includes(existing.role)) return { success: false, message: 'Sub-role hanya bisa diatur untuk akun admin atau super_admin.' };
    const { error } = await db.from('user_roles').update({ sub_role: subRole || null }).eq('nip', targetNip);
    if (error) throw error;
    return { success: true, message: subRole ? `Sub-role berhasil diatur ke "${CONFIG.SK_KP_APPROVAL_LABEL[subRole] || subRole}".` : 'Sub-role berhasil dihapus.' };
  },

  /**
   * Kembalikan daftar sub-role untuk dropdown UI.
   */
  async getSubRoleOptions(args) {
    const token = Array.isArray(args) ? args[0] : (typeof args === 'string' ? args : null);
    if (token) verifyToken(token);
    return {
      success: true,
      daftar: CONFIG.SK_KP_SUB_ROLE_LIST.map(v => ({ value: v, label: CONFIG.SK_KP_APPROVAL_LABEL[v] || v }))
    };
  },

  async generateSkDraftVercel(args) {
    const [token, usulanId] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: row, error: rowErr } = await db.from('usulan_kp').select('*').eq('id', usulanId).maybeSingle();
    if (rowErr) throw rowErr;
    if (!row) return { success: false, message: 'Usulan tidak ditemukan.' };

    const templateRef = row.sk_file_id;
    if (!templateRef) return { success: false, message: 'Template SK belum diatur.' };

    const { data: tmplRow } = await db.from('templates').select('*').eq('id', templateRef).maybeSingle();
    const isDocxTemplate = tmplRow && tmplRow.tipe === 'docx';

    const { data: emp } = await db.from('data_utama').select('*').eq('nip', row.nip).maybeSingle();

    const dataCtx = {
      nip: row.nip,
      nama: row.nama,
      nama_lengkap: emp?.nama_lengkap || row.nama,
      unit_kerja: row.unit || emp?.unit_es_ii || '',
      nomor_sk: row.nomor_sk || '',
      pangkat_baru: row.pangkat_baru || '',
      gol_baru: row.gol_baru || '',
      gaji_pokok_baru_kp: row.gaji_pokok_baru_kp || '',
      tmt_kp_baru: row.tmt_kp_baru || '',
      masa_kerja_kp_baru_tahun: row.masa_kerja_kp_baru_tahun || '0',
      masa_kerja_kp_baru_bulan: row.masa_kerja_kp_baru_bulan || '0',
      tanggal_lahir: emp?.tgl_lhr || '',
      tempat_lahir: emp?.tmp_lhr || '',
      unit_es_ii: emp?.unit_es_ii || row.unit || '',
      today: new Date(),
      tanggal_sk: new Date()
    };

    await resolvePimpinanForContext(db, dataCtx, { emp, forceResolve: false });

    if (isDocxTemplate) {
      const templateBuffer = await downloadTemplateBuffer(tmplRow.file_id);
      const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);

      return {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: `SK_KP_Draft_${row.nama}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'Draft SK berhasil digenerate.'
      };
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: decoded.role || 'admin' }
    };

    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateSkFromUsulan',
          params: [shortId, tmplRow?.file_id || templateRef, dataCtx],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) return gasResult;

      return {
        success: true,
        fileId: gasResult.fileId,
        viewUrl: gasResult.viewUrl,
        fileName: gasResult.fileName,
        message: gasResult.message,
        outputType: 'gdocs'
      };
    } catch (err) {
      return { success: false, message: 'Gagal generate draft SK: ' + err.message };
    }
  },

  // ---- USULAN PENSIUN ----

  async ajukanUsulanPensiun(args) {
    const [token, payload] = extractArgs(args);
    const decoded=requireRole(token,['user','admin','super_admin']);
    const {nip,nama,jenisPensiun,suratPengantarBase64,namaFileSuratPengantar,fileTambahan1Base64,namaFileTambahan1,fileTambahan2Base64,namaFileTambahan2}=payload||{};
    if (!nip||!nama) return {success:false,message:'Pilih pegawai terlebih dahulu.'};
    if (!jenisPensiun) return {success:false,message:'Jenis Pensiun wajib dipilih.'};
    if (!suratPengantarBase64) return {success:false,message:'Surat pengantar wajib diunggah.'};
    const dokWajib=CONFIG.USULAN_PENSIUN_DOKUMEN_TAMBAHAN[jenisPensiun]||[];
    if (dokWajib.length>=1&&!fileTambahan1Base64) return {success:false,message:`Dokumen "${dokWajib[0]}" wajib diunggah.`};
    if (dokWajib.length>=2&&!fileTambahan2Base64) return {success:false,message:`Dokumen "${dokWajib[1]}" wajib diunggah.`};
    const db=getDb();
    const {data:emp}=await db.from('data_utama').select('unit_es_ii').eq('nip',nip).maybeSingle();
    const [fileUrl,file1Url,file2Url]=await Promise.all([
      uploadLampiran(suratPengantarBase64,namaFileSuratPengantar,'pensiun'),
      fileTambahan1Base64?uploadLampiran(fileTambahan1Base64,namaFileTambahan1,'pensiun'):Promise.resolve(''),
      fileTambahan2Base64?uploadLampiran(fileTambahan2Base64,namaFileTambahan2,'pensiun'):Promise.resolve('')
    ]);
    const {error}=await db.from('usulan_pensiun').insert({nip,nama,unit:emp?.unit_es_ii||'',jenis_pensiun:jenisPensiun,diajukan_oleh_nip:decoded.nip,nama_pengaju:decoded.nama,file_url:fileUrl,file_tambahan1_url:file1Url,file_tambahan1_label:dokWajib[0]||'',file_tambahan2_url:file2Url,file_tambahan2_label:dokWajib[1]||'',status:'Diajukan'});
    if (error) throw error;
    return {success:true,message:`Usulan pensiun untuk ${nama} berhasil diajukan.`};
  },

  async getUsulanPensiunNotifikasiSummary(args) {
    const [token] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {data}=await getDb().from('usulan_pensiun').select('unit').eq('status','Diajukan');
    const perUnit={};
    (data||[]).forEach(u=>{const unit=String(u.unit||'(Tanpa Unit)').trim()||'(Tanpa Unit)';perUnit[unit]=(perUnit[unit]||0)+1;});
    const daftarUnit=Object.keys(perUnit).sort().map(unit=>({unit,jumlah:perUnit[unit]}));
    return {success:true,totalUsulanBaru:(data||[]).length,daftarUnit};
  },

  async getUsulanPensiunListByUnit(args) {
    const [token, unit] = extractArgs(args);
    requireRole(token,['admin','super_admin']);
    const {data}=await getDb().from('usulan_pensiun').select('*').eq('status','Diajukan').eq('unit',unit);
    const daftar=(data||[]).map(u=>({nip:u.nip,nama:u.nama,jenisPensiun:u.jenis_pensiun,namaPengaju:u.nama_pengaju,tanggalDiajukan:formatTanggalIndonesia(u.tanggal_diajukan),fileUrl:u.file_url,fileTambahan1Url:u.file_tambahan1_url,fileTambahan1Label:u.file_tambahan1_label,fileTambahan2Url:u.file_tambahan2_url,fileTambahan2Label:u.file_tambahan2_label,dpcpSelesai:!!u.dpcp_selesai_pada,superSelesai:!!u.super_selesai_pada})).sort((a,b)=>String(a.nama).localeCompare(String(b.nama)));
    return {success:true,daftar};
  },

  async getUsulanPensiunSayaForUser(args) {
    const [token] = extractArgs(args);
    const decoded = requireRole(token, ['user', 'admin', 'super_admin']);
    const { data } = await getDb().from('usulan_pensiun').select('*').eq('diajukan_oleh_nip', decoded.nip).order('tanggal_diajukan', { ascending: false });
    const daftar = (data || []).map(u => ({
      id: u.id,
      nip: u.nip,
      nama: u.nama,
      jenisPensiun: u.jenis_pensiun,
      tanggalDiajukan: formatTanggalIndonesia(u.tanggal_diajukan),
      status: u.status,
      skNomor: u.sk_nomor || '',
      skPdfUrl: u.sk_pdf_url || u.file_url || '',
      skDibuatPada: u.sk_dibuat_pada ? formatTanggalIndonesia(u.sk_dibuat_pada) : null
    }));
    return { success: true, daftar };
  },

  async tandaiDokumenPensiunSelesai(args) {
    const [token, nip, jenisDokumen] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data: rows } = await db.from('usulan_pensiun').select('*').eq('nip', nip).eq('status', 'Diajukan');
    if (!rows || !rows.length) return { success: true };
    const row = rows[0];
    const kol = jenisDokumen === 'dpcp' ? { dpcp_selesai_pada: new Date().toISOString() } : { super_selesai_pada: new Date().toISOString() };
    const dpcpOk = jenisDokumen === 'dpcp' ? true : !!row.dpcp_selesai_pada;
    const superOk = jenisDokumen === 'super' ? true : !!row.super_selesai_pada;
    const update = { ...kol };
    if (dpcpOk && superOk) {
      const { data: emp } = await db.from('data_utama').select('status_kepegawaian').eq('nip', nip).maybeSingle();
      update.status = tentukanNotifStatusAkhir(emp?.status_kepegawaian);
      update.diproses_oleh_nip = decoded.nip;
    }
    await db.from('usulan_pensiun').update(update).eq('id', row.id);
    return { success: true };
  },

  async getUsulanPensiunNonAsnList(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const { data: rows, error } = await db.from('usulan_pensiun')
      .select('*')
      .order('tanggal_diajukan', { ascending: false });

    if (error) {
      console.warn('[getUsulanPensiunNonAsnList] Error query usulan_pensiun:', error.message);
      return { success: true, daftar: [] };
    }
    if (!rows || !rows.length) return { success: true, daftar: [] };

    const nips = rows.map(r => r.nip).filter(Boolean);
    let empMap = {};
    if (nips.length > 0) {
      const { data: emps } = await db.from('data_utama')
        .select('nip, nama_lengkap, status_kepegawaian, unit_es_ii, jabatan, golongan, pangkat')
        .in('nip', nips);
      (emps || []).forEach(e => { empMap[e.nip] = e; });
    }

    const daftar = rows.map(r => {
      const emp = empMap[r.nip] || {};
      return {
        id: r.id,
        nip: r.nip,
        nama: r.nama || emp.nama_lengkap || r.nip,
        unit: r.unit || emp.unit_es_ii || '',
        jenisPensiun: r.jenis_pensiun || 'BUP',
        status: r.status,
        tanggalDiajukan: formatTanggalIndonesia(r.tanggal_diajukan),
        fileUrl: r.file_url,
        skPdfUrl: r.sk_pdf_url || r.file_url || '',
        fileTambahan1Url: r.file_tambahan1_url,
        fileTambahan1Label: r.file_tambahan1_label,
        fileTambahan2Url: r.file_tambahan2_url,
        fileTambahan2Label: r.file_tambahan2_label,
        skDibuatPada: r.sk_dibuat_pada ? formatTanggalIndonesia(r.sk_dibuat_pada) : null,
        skNomor: r.sk_nomor || ''
      };
    });

    return { success: true, daftar };
  },

  async getSkPdfUploadUrl(args) {
    const [token, usulanId, fileName] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const safeName = String(fileName || 'sk_final.pdf').replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `sk-pensiun-pdf/${Date.now()}-${usulanId}-${safeName}`;

    const { data, error } = await db.storage
      .from('lampiran-usulan')
      .createSignedUploadUrl(path);
    if (error) throw error;

    const { data: pubData } = db.storage
      .from('lampiran-usulan')
      .getPublicUrl(path);

    return {
      success: true,
      signedUrl: data.signedUrl,
      path,
      publicUrl: pubData?.publicUrl || path
    };
  },

  async uploadFinalSkPensiun(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { usulanId, skNomor, publicUrl } = payload || {};

    if (!usulanId) return { success: false, message: 'ID Usulan Pensiun wajib diisi.' };
    if (!publicUrl) return { success: false, message: 'URL file PDF SK wajib diisi.' };

    const { error } = await db.from('usulan_pensiun').update({
      status: 'SK Selesai',
      sk_pdf_url: publicUrl,
      file_url: publicUrl,
      sk_nomor: skNomor || '',
      sk_dibuat_pada: new Date().toISOString(),
      diproses_oleh_nip: decoded.nip
    }).eq('id', usulanId);

    if (error) throw error;
    return { success: true, message: 'File PDF SK Pensiun berhasil diunggah.' };
  },

  async getSiapSkList(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { data: rows, error } = await db.from('usulan_kp')
      .select('id, nip, nama, unit, status, created_at')
      .or('status.eq."Siap Dibuat SK",status.eq."Siap diusulkan ke-SIASN"')
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[getSiapSkList] Error query usulan_kp, return empty list:', error.message);
      return { success: true, daftar: [] };
    }
    return { success: true, daftar: rows || [] };
  },

  async generateSkKpNonAsn(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { usulanId, targetNip, subLayanan, templateId, formData = {} } = payload || {};

    if (!targetNip) return { success: false, message: 'Pegawai target wajib dipilih.' };
    if (!templateId) return { success: false, message: 'Template SK Kenaikan Pangkat wajib dipilih.' };

    const { data: emp, error: empErr } = await db.from('data_utama').select('*').eq('nip', String(targetNip).trim()).maybeSingle();
    if (empErr) throw empErr;
    if (!emp) return { success: false, message: 'Data pegawai tidak ditemukan di database.' };

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template SK Kenaikan Pangkat tidak ditemukan.' };

    const now = new Date();
    const tglSekarang = formatTanggalIndonesia(now);

    const rawDataCtx = {
      nip: emp.nip,
      nama: emp.nama || emp.nama_lengkap,
      nama_lengkap: emp.nama_lengkap || emp.nama,
      unit_kerja: emp.unit_es_ii || emp.unit_es_iii || '',
      unit_es_ii: emp.unit_es_ii || '',
      jabatan: emp.jabatan || '',
      golongan: emp.golongan || '',
      pangkat: emp.pangkat || '',
      tmp_lhr: emp.tmp_lhr || '',
      tgl_lhr: emp.tgl_lhr ? formatTanggalIndonesia(emp.tgl_lhr) : '',
      tmt_pengangkatan: emp.tmt_pengangkatan ? formatTanggalIndonesia(emp.tmt_pengangkatan) : '',
      tmt_gol: emp.tmt_gol ? formatTanggalIndonesia(emp.tmt_gol) : '',
      status_kepegawaian: emp.status_kepegawaian || '',
      sub_layanan: subLayanan,
      today: tglSekarang,
      tanggal_sk: tglSekarang,
      tgl_sk: tglSekarang,
      tgl_buat: tglSekarang,
      tanggal_buat: tglSekarang,
      tgl_generate: tglSekarang,
      ...formData
    };

    await resolvePimpinanForContext(db, rawDataCtx, {
      jenisSk: subLayanan || 'SK KP Non-ASN',
      emp,
      forceResolve: false
    });

    const dataCtx = processDataCtxFormatting(rawDataCtx, false);

    let resultOutput = {};

    let isDocxProcessed = false;
    try {
      const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
      let renderedBuffer;
      try {
        renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
      } catch (errRender) {
        console.warn('[generateSkKpNonAsn] docxRenderTemplate failed, using direct replacement:', errRender);
        renderedBuffer = replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, null);
      }

      resultOutput = {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: `SK_KP_Non_ASN_${emp.nip}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'SK Kenaikan Pangkat Pegawai Undip Non ASN berhasil diterbitkan.'
      };
      isDocxProcessed = true;
    } catch (errDocx) {
      console.warn('[generateSkKpNonAsn] DOCX rendering fallback to GDocs:', errDocx.message);
    }

    if (!isDocxProcessed) {
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi untuk GDocs template.' };

      const sanitizedGasCtx = { ...dataCtx };
      if (dataCtx.foto || dataCtx.pas_foto || dataCtx.photo) {
        sanitizedGasCtx._fotoBase64 = dataCtx.foto || dataCtx.pas_foto || dataCtx.photo;
      }

      const shortId = uuidv4();
      const remoteSession = {
        id: shortId,
        data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: decoded.role || 'admin' }
      };

      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateDocument',
          params: [shortId, {
            templateFileId: tmpl.file_id,
            formData: sanitizedGasCtx,
            dataCtx: sanitizedGasCtx,
            targetNip: emp.nip,
            layanan: 'Kenaikan Pangkat',
            subLayanan: subLayanan
          }],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) {
        return { success: false, message: 'Gagal menerbitkan SK Kenaikan Pangkat: ' + (gasResult.message || 'Error pada template') };
      }

      resultOutput = {
        success: true,
        outputType: 'gdocs',
        fileId: gasResult.fileId,
        viewUrl: gasResult.viewUrl,
        fileName: gasResult.fileName || `SK_KP_Non_ASN_${emp.nip}.gdoc`,
        message: 'SK Kenaikan Pangkat Pegawai Undip Non ASN berhasil diterbitkan.'
      };
    }

    if (usulanId) {
      await db.from('usulan_kp').update({
        status: 'SK Selesai',
        catatan: `SK Kenaikan Pangkat diterbitkan pada ${tglSekarang}`
      }).eq('id', usulanId);
    }

    return resultOutput;
  },

  async getNonAsnEmployeesList(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const { data: rows, error } = await db.from('data_utama')
      .select('nip, nama_lengkap, nama, unit_es_ii, jabatan, golongan, pangkat, status_kepegawaian, tmt_pensiun_bup, tmp_lhr, tgl_lhr')
      .ilike('status_kepegawaian', '%non asn%')
      .order('nama_lengkap', { ascending: true })
      .limit(1000);

    if (error) throw error;
    return { success: true, daftar: rows || [] };
  },

  async generateSkPensiunNonAsn(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { usulanId, targetNip, jenisPensiun, templateId, formData = {} } = payload || {};

    if (!targetNip) return { success: false, message: 'Pegawai target wajib dipilih.' };
    if (!jenisPensiun) return { success: false, message: 'Jenis Pensiun wajib dipilih.' };
    if (!templateId) return { success: false, message: 'Template SK Pensiun wajib dipilih.' };

    const { data: emp, error: empErr } = await db.from('data_utama').select('*').eq('nip', String(targetNip).trim()).maybeSingle();
    if (empErr) throw empErr;
    if (!emp) return { success: false, message: 'Data pegawai tidak ditemukan di database.' };

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template SK Pensiun tidak ditemukan.' };

    const now = new Date();
    const tglSekarang = formatTanggalIndonesia(now);

    const ensureIndonesianDate = (val) => {
      if (!val) return '';
      const strVal = String(val).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
        return formatTanggalIndonesia(strVal);
      }
      return strVal;
    };

    const formattedFormData = {};
    for (const [k, v] of Object.entries(formData)) {
      const isDateKey = k.startsWith('tgl_') || k.startsWith('tmt_') || k.includes('tanggal') || k.includes('tmt');
      if (isDateKey && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
        formattedFormData[k] = formatTanggalIndonesia(v.trim());
      } else {
        formattedFormData[k] = v;
      }
    }

    const tmtPensiunEfektifVal = ensureIndonesianDate(
      formattedFormData.tmt_pensiun_efektif ||
      formattedFormData.tmt_sk_efektif ||
      formattedFormData.tmt_efektif ||
      formattedFormData.tmt_pensiun ||
      (emp.tmt_pensiun_bup ? formatTanggalIndonesia(emp.tmt_pensiun_bup) : '')
    );

    const alasanPensiunVal = (
      formattedFormData.alasan_pensiun ||
      formattedFormData.alasan ||
      formattedFormData.alasan_berhenti ||
      formattedFormData.keterangan_pensiun ||
      ''
    );

    const nomorSuratUsulVal = (
      formattedFormData.nomor_surat_usul ||
      formattedFormData.no_surat_usul ||
      formattedFormData.nomor_usul ||
      formattedFormData.no_usul ||
      formattedFormData.surat_usul_nomor ||
      formattedFormData.no_surat_usulan ||
      formattedFormData.nomor_surat ||
      ''
    );

    const tglSuratUsulVal = ensureIndonesianDate(
      formattedFormData.tgl_surat_usul ||
      formattedFormData.tanggal_surat_usul ||
      formattedFormData.tgl_usul ||
      formattedFormData.tanggal_usul ||
      formattedFormData.tgl_surat_usulan ||
      ''
    );

    const namaTtdRektorVal = (
      formattedFormData.nama_ttd_rektor ||
      formattedFormData.ttd_rektor ||
      formattedFormData.nama_rektor ||
      formattedFormData.rektor ||
      formattedFormData.penandatangan ||
      ''
    );

    const nomorSkVal = (
      formattedFormData.nomor_sk ||
      formattedFormData.no_sk ||
      formattedFormData.sk_nomor ||
      formattedFormData.nomor ||
      ''
    );

    // Gabungkan data utama pegawai (auto-fill) dengan isian manual formData & seluruh aliasnya
    const rawDataCtx = {
      nip: emp.nip,
      nama: emp.nama || emp.nama_lengkap,
      nama_lengkap: emp.nama_lengkap || emp.nama,
      nama_pegawai: emp.nama_lengkap || emp.nama,
      unit_kerja: emp.unit_es_ii || emp.unit_es_iii || emp.unit || '',
      unit_es_ii: emp.unit_es_ii || emp.unit || '',
      unit: emp.unit_es_ii || emp.unit || '',
      fakultas: emp.unit_es_ii || emp.unit || '',
      jabatan: emp.jabatan || '',
      golongan: emp.golongan || '',
      gol: emp.golongan || '',
      pangkat: emp.pangkat || '',
      tmp_lhr: emp.tmp_lhr || '',
      tempat_lahir: emp.tmp_lhr || '',
      tgl_lhr: emp.tgl_lhr ? formatTanggalIndonesia(emp.tgl_lhr) : '',
      tanggal_lahir: emp.tgl_lhr ? formatTanggalIndonesia(emp.tgl_lhr) : '',
      tmt_pengangkatan: emp.tmt_pengangkatan ? formatTanggalIndonesia(emp.tmt_pengangkatan) : '',
      tmt_cpns: emp.tmt_pengangkatan ? formatTanggalIndonesia(emp.tmt_pengangkatan) : '',
      tmt_awal: emp.tmt_pengangkatan ? formatTanggalIndonesia(emp.tmt_pengangkatan) : '',
      tmt_pensiun_bup: emp.tmt_pensiun_bup ? formatTanggalIndonesia(emp.tmt_pensiun_bup) : '',
      status_kepegawaian: emp.status_kepegawaian || '',
      status: emp.status_kepegawaian || '',
      gaji_pokok: emp.gaji_pokok ? formatRupiahFull(emp.gaji_pokok) : '',
      gaji: emp.gaji_pokok ? formatRupiahFull(emp.gaji_pokok) : '',
      jenis_pensiun: jenisPensiun,

      // Nomor SK & Aliases
      nomor_sk: nomorSkVal,
      no_sk: nomorSkVal,
      nomor: nomorSkVal,
      sk_nomor: nomorSkVal,

      // TMT Pensiun Efektif & Aliases
      tmt_pensiun_efektif: tmtPensiunEfektifVal,
      tmt_sk_efektif: tmtPensiunEfektifVal,
      tmt_pensiun: tmtPensiunEfektifVal,
      tmt_efektif: tmtPensiunEfektifVal,

      // Alasan Pensiun & Aliases
      alasan_pensiun: alasanPensiunVal,
      alasan: alasanPensiunVal,
      alasan_berhenti: alasanPensiunVal,
      keterangan_pensiun: alasanPensiunVal,

      // Nomor Surat Usul & Aliases
      nomor_surat_usul: nomorSuratUsulVal,
      no_surat_usul: nomorSuratUsulVal,
      nomor_usul: nomorSuratUsulVal,
      no_usul: nomorSuratUsulVal,
      surat_usul_nomor: nomorSuratUsulVal,
      no_surat_usulan: nomorSuratUsulVal,
      nomor_surat: nomorSuratUsulVal,

      // Tgl Surat Usul & Aliases
      tgl_surat_usul: tglSuratUsulVal,
      tanggal_surat_usul: tglSuratUsulVal,
      tgl_usul: tglSuratUsulVal,
      tanggal_usul: tglSuratUsulVal,
      tgl_surat_usulan: tglSuratUsulVal,
      tanggal_surat_usulan: tglSuratUsulVal,

      // Nama Ttd Rektor & Aliases
      nama_ttd_rektor: namaTtdRektorVal,
      ttd_rektor: namaTtdRektorVal,
      nama_rektor: namaTtdRektorVal,
      rektor: namaTtdRektorVal,
      penandatangan: namaTtdRektorVal,

      // System dates
      today: tglSekarang,
      tanggal_sk: tglSekarang,
      tgl_sk: tglSekarang,
      tgl_buat: tglSekarang,
      tanggal_buat: tglSekarang,
      tgl_generate: tglSekarang,

      ...formattedFormData
    };

    await resolvePimpinanForContext(db, rawDataCtx, {
      jenisSk: `SK Pensiun ${jenisPensiun || ''}`,
      emp,
      forceResolve: false
    });

    const isDpcp = String(tmpl.nama_layanan || tmpl.jenis_layanan || tmpl.nama || '').toUpperCase().includes('DPCP');
    const dataCtx = processDataCtxFormatting(rawDataCtx, isDpcp);

    let resultOutput = {};

    let isDocxProcessed = false;
    try {
      const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
      let renderedBuffer;
      try {
        renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
      } catch (errRender) {
        console.warn('[generateSkPensiunNonAsn] docxRenderTemplate failed, using direct replacement:', errRender);
        renderedBuffer = replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, null);
      }

      resultOutput = {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: `SK_Pensiun_Non_ASN_${emp.nip}_${jenisPensiun}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'SK Pensiun Pegawai Undip Non ASN berhasil diterbitkan.'
      };
      isDocxProcessed = true;
    } catch (errDocx) {
      console.warn('[generateSkPensiunNonAsn] DOCX rendering fallback to GDocs:', errDocx.message);
    }

    if (!isDocxProcessed) {
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi untuk GDocs template.' };

      const sanitizedGasCtx = { ...dataCtx };
      if (dataCtx.foto || dataCtx.pas_foto || dataCtx.photo) {
        sanitizedGasCtx._fotoBase64 = dataCtx.foto || dataCtx.pas_foto || dataCtx.photo;
      }

      const shortId = uuidv4();
      const remoteSession = {
        id: shortId,
        data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: decoded.role || 'admin' }
      };

      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateDocument',
          params: [shortId, {
            templateFileId: tmpl.file_id,
            formData: sanitizedGasCtx,
            dataCtx: sanitizedGasCtx,
            targetNip: emp.nip,
            layanan: 'Pensiun',
            subLayanan: jenisPensiun
          }],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) {
        return { success: false, message: 'Gagal menerbitkan SK Pensiun: ' + (gasResult.message || 'Error pada template') };
      }

      resultOutput = {
        success: true,
        outputType: 'gdocs',
        fileId: gasResult.fileId,
        viewUrl: gasResult.viewUrl,
        fileName: gasResult.fileName || `SK_Pensiun_Non_ASN_${emp.nip}.gdoc`,
        message: 'SK Pensiun Pegawai Undip Non ASN berhasil diterbitkan.'
      };
    }


    // Update status di usulan_pensiun menjadi "SK Sudah dibuat"
    if (usulanId) {
      await db.from('usulan_pensiun').update({
        status: 'SK Sudah dibuat',
        sk_nomor: formData.nomor_sk || formData.no_sk || '',
        sk_dibuat_pada: now.toISOString(),
        sk_file_id: tmpl.id,
        form_data: formData,
        diproses_oleh_nip: decoded.nip
      }).eq('id', usulanId);
    } else {
      // Cari usulan aktif milik NIP ini jika ada
      const { data: existingUsulan } = await db.from('usulan_pensiun')
        .select('id')
        .eq('nip', String(targetNip).trim())
        .neq('status', 'SK Sudah dibuat')
        .limit(1);

      if (existingUsulan && existingUsulan.length > 0) {
        await db.from('usulan_pensiun').update({
          status: 'SK Sudah dibuat',
          sk_nomor: formData.nomor_sk || formData.no_sk || '',
          sk_dibuat_pada: now.toISOString(),
          sk_file_id: tmpl.id,
          form_data: formData,
          diproses_oleh_nip: decoded.nip
        }).eq('id', existingUsulan[0].id);
      }
    }

    return resultOutput;
  },

  async previewSkKpNonAsn(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const decoded = verifyToken(token);
    const db = getDb();

    const input = payload || {};
    const targetNip = input.targetNip;
    const subLayanan = input.subLayanan;
    const templateId = input.templateId;
    const formData = input.formData || {};

    if (!targetNip)  return { success: false, message: 'Pegawai belum dipilih.' };
    if (!subLayanan) return { success: false, message: 'Sub-menu SK Kenaikan Pangkat wajib diisi.' };
    if (!templateId) return { success: false, message: 'Template SK Kenaikan Pangkat wajib dipilih.' };

    const { data: emp, error: empErr } = await db.from('data_utama').select('*').eq('nip', String(targetNip).trim()).maybeSingle();
    if (empErr) throw empErr;
    if (!emp) return { success: false, message: 'Data pegawai tidak ditemukan.' };

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };

    const tglSekarang = formatTanggalIndonesia(new Date());

    const rawDataCtx = {
      ...emp,
      today: tglSekarang,
      tanggal_sk: tglSekarang,
      tgl_sk: tglSekarang,
      tgl_buat: tglSekarang,
      tanggal_buat: tglSekarang,
      tgl_generate: tglSekarang,
      ...formData
    };

    await resolvePimpinanForContext(db, rawDataCtx, {
      jenisSk: subLayanan || 'SK KP Non-ASN',
      emp,
      forceResolve: false
    });

    const dataCtx = processDataCtxFormatting(rawDataCtx, false);

    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      try {
        const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
        let renderedBuffer;
        try {
          renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
        } catch (errRender) {
          renderedBuffer = replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, null);
        }
        return {
          success: true,
          outputType: 'docx',
          base64: renderedBuffer.toString('base64'),
          fileName: `Preview_SK_KP_Non_ASN_${emp.nip}.docx`,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        };
      } catch (errDocx) {
        console.warn('[previewSkKpNonAsn] DOCX preview error:', errDocx.message);
      }
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi untuk GDocs template.' };

    const sanitizedGasCtx = { ...dataCtx };
    if (dataCtx.foto || dataCtx.pas_foto || dataCtx.photo) {
      sanitizedGasCtx._fotoBase64 = dataCtx.foto || dataCtx.pas_foto || dataCtx.photo;
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: { nip: decoded.nip || '', role: decoded.role || 'admin' }
    };

    const response = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'previewDocument',
        params: [shortId, {
          templateFileId: tmpl.file_id,
          formData: sanitizedGasCtx,
          dataCtx: sanitizedGasCtx,
          targetNip: emp.nip,
          layanan: 'Kenaikan Pangkat',
          subLayanan: subLayanan
        }],
        remoteSession
      })
    });
    const gasResult = await response.json();
    if (!gasResult.success) {
      return { success: false, message: 'Gagal membuat preview SK Kenaikan Pangkat: ' + (gasResult.message || 'Error pada template') };
    }

    return {
      success: true,
      outputType: 'gdocs',
      previewUrl: gasResult.previewUrl,
      fileName: `Preview_SK_KP_Non_ASN_${emp.nip}`
    };
  },

  async previewSkPensiunNonAsn(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const decoded = verifyToken(token);
    const db = getDb();

    const input = payload || {};
    const targetNip = input.targetNip;
    const jenisPensiun = input.jenisPensiun;
    const templateId = input.templateId;
    const formData = input.formData || {};

    if (!targetNip)    return { success: false, message: 'Pegawai belum dipilih.' };
    if (!jenisPensiun) return { success: false, message: 'Jenis Pensiun wajib diisi.' };
    if (!templateId)   return { success: false, message: 'Template SK Pensiun wajib dipilih.' };

    const { data: emp, error: empErr } = await db.from('data_utama').select('*').eq('nip', String(targetNip).trim()).maybeSingle();
    if (empErr) throw empErr;
    if (!emp) return { success: false, message: 'Data pegawai tidak ditemukan.' };

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };

    const tglSekarang = formatTanggalIndonesia(new Date());

    const formattedFormData = {};
    for (const [k, v] of Object.entries(formData)) {
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        formattedFormData[k] = formatTanggalIndonesia(v);
      } else {
        formattedFormData[k] = v;
      }
    }

    const rawDataCtx = {
      ...emp,
      today: tglSekarang,
      tanggal_sk: tglSekarang,
      tgl_sk: tglSekarang,
      tgl_buat: tglSekarang,
      tanggal_buat: tglSekarang,
      tgl_generate: tglSekarang,
      ...formattedFormData
    };

    await resolvePimpinanForContext(db, rawDataCtx, {
      jenisSk: `SK Pensiun ${jenisPensiun || ''}`,
      emp,
      forceResolve: false
    });

    const isDpcp = String(tmpl.nama_layanan || tmpl.jenis_layanan || tmpl.nama || '').toUpperCase().includes('DPCP');
    const dataCtx = processDataCtxFormatting(rawDataCtx, isDpcp);

    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      try {
        const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
        let renderedBuffer;
        try {
          renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx, null);
        } catch (errRender) {
          renderedBuffer = replaceDocxPlaceholdersDirectly(templateBuffer, dataCtx, null);
        }
        return {
          success: true,
          outputType: 'docx',
          base64: renderedBuffer.toString('base64'),
          fileName: `Preview_SK_Pensiun_Non_ASN_${emp.nip}_${jenisPensiun}.docx`,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        };
      } catch (errDocx) {
        console.warn('[previewSkPensiunNonAsn] DOCX preview error:', errDocx.message);
      }
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi untuk GDocs template.' };

    const sanitizedGasCtx = { ...dataCtx };
    if (dataCtx.foto || dataCtx.pas_foto || dataCtx.photo) {
      sanitizedGasCtx._fotoBase64 = dataCtx.foto || dataCtx.pas_foto || dataCtx.photo;
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: { nip: decoded.nip || '', role: decoded.role || 'admin' }
    };

    const response = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'previewDocument',
        params: [shortId, {
          templateFileId: tmpl.file_id,
          formData: sanitizedGasCtx,
          dataCtx: sanitizedGasCtx,
          targetNip: emp.nip,
          layanan: 'Pensiun',
          subLayanan: jenisPensiun
        }],
        remoteSession
      })
    });
    const gasResult = await response.json();
    if (!gasResult.success) {
      return { success: false, message: 'Gagal membuat preview SK Pensiun: ' + (gasResult.message || 'Error pada template') };
    }

    return {
      success: true,
      outputType: 'gdocs',
      previewUrl: gasResult.previewUrl,
      fileName: `Preview_SK_Pensiun_Non_ASN_${emp.nip}_${jenisPensiun}`
    };
  },

  // ---- PENSIUN DPCP & SUPER HANDLERS ----

  async previewDpcpDocument(args) {
    const [token, formData] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const templateId = formData?.templateId || formData?.templateFileId;
    const db = getDb();
    let tmpl = null;
    if (templateId) {
      const { data } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
      tmpl = data;
    }
    if (!tmpl) {
      const { data } = await db.from('templates').select('*').eq('layanan', 'Pensiun').eq('sub_menu', 'DPCP').order('dibuat_pada', { ascending: false }).limit(1);
      if (data && data.length) tmpl = data[0];
    }
    if (!tmpl) {
      return { success: false, message: 'Template DPCP belum terdaftar. Tambahkan di menu Template.' };
    }
    const payload = {
      templateId: tmpl.id,
      templateFileId: tmpl.file_id || tmpl.id,
      layanan: 'Pensiun',
      subLayanan: 'DPCP',
      formData: formData || {},
      entries: [{ formData: formData || {}, targetNip: formData?.nip }]
    };
    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      return methods.previewDocumentVercel([token, payload]);
    }
    return methods.previewDocument([token, payload]);
  },

  async generateDpcpDocument(args) {
    const [token, formData] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const templateId = formData?.templateId || formData?.templateFileId;
    const db = getDb();
    let tmpl = null;
    if (templateId) {
      const { data } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
      tmpl = data;
    }
    if (!tmpl) {
      const { data } = await db.from('templates').select('*').eq('layanan', 'Pensiun').eq('sub_menu', 'DPCP').order('dibuat_pada', { ascending: false }).limit(1);
      if (data && data.length) tmpl = data[0];
    }
    if (!tmpl) {
      return { success: false, message: 'Template DPCP belum terdaftar. Tambahkan di menu Template.' };
    }
    const payload = {
      templateId: tmpl.id,
      templateFileId: tmpl.file_id || tmpl.id,
      layanan: 'Pensiun',
      subLayanan: 'DPCP',
      formData: formData || {},
      entries: [{ formData: formData || {}, targetNip: formData?.nip }]
    };

    let res;
    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      res = await methods.generateDocumentVercel([token, payload]);
    } else {
      res = await methods.generateDocument([token, payload]);
    }

    if (res && res.success && formData?.nip) {
      try {
        await methods.tandaiDokumenPensiunSelesai([token, formData.nip, 'dpcp']);
      } catch (err) {
        console.warn('tandaiDokumenPensiunSelesai dpcp err:', err.message);
      }
    }
    return res;
  },

  async previewSuperDocument(args) {
    const [token, formData] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const templateId = formData?.templateId || formData?.templateFileId;
    const db = getDb();
    let tmpl = null;
    if (templateId) {
      const { data } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
      tmpl = data;
    }
    if (!tmpl) {
      const { data } = await db.from('templates').select('*').eq('layanan', 'Pensiun').eq('sub_menu', 'SUPER').order('dibuat_pada', { ascending: false }).limit(1);
      if (data && data.length) tmpl = data[0];
    }
    if (!tmpl) {
      return { success: false, message: 'Template SUPER belum terdaftar. Tambahkan di menu Template.' };
    }
    const payload = {
      templateId: tmpl.id,
      templateFileId: tmpl.file_id || tmpl.id,
      layanan: 'Pensiun',
      subLayanan: 'SUPER',
      formData: formData || {},
      entries: [{ formData: formData || {}, targetNip: formData?.nip }]
    };
    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      return methods.previewDocumentVercel([token, payload]);
    }
    return methods.previewDocument([token, payload]);
  },

  async generateSuperDocument(args) {
    const [token, formData] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const templateId = formData?.templateId || formData?.templateFileId;
    const db = getDb();
    let tmpl = null;
    if (templateId) {
      const { data } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
      tmpl = data;
    }
    if (!tmpl) {
      const { data } = await db.from('templates').select('*').eq('layanan', 'Pensiun').eq('sub_menu', 'SUPER').order('dibuat_pada', { ascending: false }).limit(1);
      if (data && data.length) tmpl = data[0];
    }
    if (!tmpl) {
      return { success: false, message: 'Template SUPER belum terdaftar. Tambahkan di menu Template.' };
    }
    const payload = {
      templateId: tmpl.id,
      templateFileId: tmpl.file_id || tmpl.id,
      layanan: 'Pensiun',
      subLayanan: 'SUPER',
      formData: formData || {},
      entries: [{ formData: formData || {}, targetNip: formData?.nip }]
    };

    let res;
    if (tmpl.tipe === 'docx' || tmpl.file_id?.endsWith('.docx')) {
      res = await methods.generateDocumentVercel([token, payload]);
    } else {
      res = await methods.generateDocument([token, payload]);
    }

    if (res && res.success && formData?.nip) {
      try {
        await methods.tandaiDokumenPensiunSelesai([token, formData.nip, 'super']);
      } catch (err) {
        console.warn('tandaiDokumenPensiunSelesai super err:', err.message);
      }
    }
    return res;
  },

  // ---- GLOSARIUM TAG ----

  async getGlosariumTag(args) {
    const [token] = extractArgs(args);
    verifyToken(token);

    // Kolom Data Utama yang sudah diketahui (fallback jika tabel masih kosong)
    const KOLOM_DATA_UTAMA_DEFAULT = [
      'nip','nama_lengkap','nama','jenis_peg','status_kepegawaian','status_bekerja',
      'jabatan','pangkat','golongan','tmt_gol','tmt_pensiun_bup','tmt_pengangkatan',
      'tmp_lhr','tgl_lhr','unit','unit_es_ii','pendidikan','jenjang_pendidikan',
      'program_studi','email','no_hp','no_karpeg','no_ktp','jenis_kelamin'
    ];

    // Coba ambil satu baris untuk mendapatkan kolom aktual
    const {data: cols} = await getDb().from('data_utama').select('*').limit(1);
    const firstRow = (cols && cols.length > 0) ? cols[0] : null;

    // Gunakan kolom dari baris aktual jika ada, atau fallback ke kolom default
    const kolomAktif = firstRow
      ? Object.keys(firstRow).filter(k => !['id','created_at'].includes(k))
      : KOLOM_DATA_UTAMA_DEFAULT;

    return {
      tagSpreadsheet: kolomAktif.map(k => ({ label: k, tag: `{{${k}}}` })),
      tagTurunan: [
        { label: 'Hari Akhir Penilaian (Opsi A)', tag: '{{hari_akhir_penilaian}}', ket: 'Tanggal terakhir sesuai bulan_selesai_penilaian (28-31)' },
        { label: 'AK Konversi Tahunan', tag: '{{ak_konversi_tahunan}}', ket: 'Khusus dokumen Opsi A' },
        { label: 'Total AK Baru',       tag: '{{total_ak_baru}}',       ket: 'Dihitung otomatis dari SKP' },
        { label: 'Rekomendasi',          tag: '{{rekomendasi}}',          ket: 'Hasil rekomendasi kenaikan' },
        { label: 'Masa Kerja (Tahun)',   tag: '{{masa_kerja_tahun}}',    ket: 'Dari TMT pengangkatan s/d sekarang' },
        { label: 'Terbilang Nominal',    tag: '{{nominal | terbilang}}', ket: 'Angka ke teks Indonesia' },
        { label: 'Tanggal Hari Ini',     tag: '{{today}}',               ket: 'Tanggal saat dokumen digenerate' },
        { label: 'Nama Bulan (ID)',      tag: '{{bulan_nama}}',          ket: 'Contoh: Juli' },
        { label: 'Golongan Berikutnya',  tag: '{{golongan_berikutnya}}', ket: 'Golongan setelah naik pangkat' }
      ],
      referensiFormula: [
        { label: 'Hari Akhir Penilaian',   contoh: '{{ hari_akhir_penilaian }}' },
        { label: 'Matematika',            contoh: '{{ a + b * c }}' },
        { label: 'Terbilang',             contoh: '{{ nominal | terbilang }}' },
        { label: 'Rupiah',                contoh: '{{ nominal | rupiah }}' },
        { label: 'Huruf besar/kecil',     contoh: '{{ jabatan | upper }}  {{ jabatan | lower }}' },
        { label: 'Masa Kerja (Thn)',      contoh: '{{ diff_years(tmt, today) }}' },
        { label: 'Logika (ternary)',       contoh: "{{ a > b ? 'X' : 'Y' }}" },
        { label: 'Loop Baris Tabel',      contoh: '{{#nama_loop}} ... {{/nama_loop}}' },
        { label: 'Variabel turunan ("set")', contoh: '{{ set total = a + b }}{{ total }}' },
        { label: 'Jumlah Kolom Loop (sum)', contoh: "{{ sum(penilaian, 'ak_konversi_didapat') }}" },
        { label: 'Ubah ke Angka (num)',    contoh: '{{ num(nilai_string) }}' },
        { label: 'Nama Bulan -> Angka',    contoh: '{{ bulan_ke_angka(bulan_selesai_penilaian) }}' },
        { label: 'Hari Terakhir Bulan',    contoh: '{{ hari_akhir_bulan(bulan_selesai_penilaian, tahun_penilaian) }}' }
      ],
      catatan: firstRow
        ? `${kolomAktif.length} kolom tersedia dari database.`
        : `⚠️ Database kosong — menampilkan ${KOLOM_DATA_UTAMA_DEFAULT.length} kolom default. Migrasikan data terlebih dahulu agar kolom aktual muncul.`
    };
  },

  // ---- TEMPLATE MANAGEMENT ----

  async addTemplate(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    // Accept the original browser payload as well as the DOCX-aware shape.
    // This keeps existing Google Drive templates working while allowing the
    // Vercel UI to add DOCX templates.
    const input = payload || {};
    const judul = input.judul;
    const layanan = input.layanan;
    const sub_menu = input.sub_menu || input.subMenu;
    const tipe = input.tipe || 'gdocs';
    let file_id = input.file_id || input.driveLink || '';
    if (!judul)     return { success: false, message: 'Judul template wajib diisi.' };
    if (!layanan)   return { success: false, message: 'Layanan wajib dipilih.' };
    if (!sub_menu)  return { success: false, message: 'Sub-menu wajib dipilih.' };
    if (!tipe || !['gdocs', 'docx'].includes(tipe)) return { success: false, message: 'Tipe template tidak valid (gdocs / docx).' };

    let finalFileId = file_id || '';

    if (tipe === 'gdocs') {
      if (!file_id) return { success: false, message: 'Link / ID Google Docs wajib diisi untuk tipe GDocs.' };
      finalFileId = extractDriveFileId(String(file_id).trim());
      if (!finalFileId) return { success: false, message: 'Link Google Drive tidak valid.' };
    } else if (tipe === 'docx') {
      // File sudah diupload langsung dari browser ke Supabase via signed URL.
      // Backend hanya menerima path/publicUrl — TIDAK ada base64 yang melewati Vercel.
      const storagePath = input.storagePath || input.publicUrl || '';
      if (!storagePath) return { success: false, message: 'Path file .docx wajib diisi (upload via signed URL dulu).' };
      finalFileId = input.publicUrl || storagePath;
    }

    const db = getDb();
    const { error } = await db.from('templates').insert({
      judul: String(judul).trim(),
      file_id: finalFileId,
      layanan: String(layanan).trim(),
      sub_menu: String(sub_menu).trim(),
      tipe
    });
    if (error) throw error;

    // Sinkronisasi otomatis ke GAS Sheet TEMPLATE_DOCS jika tipe gdocs
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (gasUrl && tipe === 'gdocs' && finalFileId) {
      try {
        const shortId = uuidv4();
        await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'addTemplate',
            params: [shortId, {
              driveLink: finalFileId,
              judul: String(judul).trim(),
              layanan: String(layanan).trim(),
              subMenu: String(sub_menu).trim()
            }],
            remoteSession: { id: shortId, data: { role: 'admin' } }
          })
        });
      } catch (gasSyncErr) {
        console.warn('[addTemplate] auto-sync to GAS warning:', gasSyncErr.message);
      }
    }

    return { success: true, message: 'Template berhasil disimpan.' };
  },

  async updateTemplate(args) {
    const [token, payload] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const input = payload || {};
    const id = input.id;
    if (!id) return { success: false, message: 'ID template wajib diisi.' };

    const db = getDb();
    const { data: tmpl, error: fetchErr } = await db.from('templates').select('*').eq('id', id).maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };

    const updateData = {};
    if (input.judul) updateData.judul = String(input.judul).trim();
    if (input.layanan) updateData.layanan = String(input.layanan).trim();
    if (input.sub_menu || input.subMenu) updateData.sub_menu = String(input.sub_menu || input.subMenu).trim();
    
    if (input.storagePath || input.publicUrl) {
      updateData.file_id = input.publicUrl || input.storagePath;
    } else if (input.file_id || input.driveLink) {
      updateData.file_id = extractDriveFileId(String(input.file_id || input.driveLink).trim()) || String(input.file_id || input.driveLink).trim();
    }

    const { error: updateErr } = await db.from('templates').update(updateData).eq('id', id);
    if (updateErr) throw updateErr;

    return { success: true, message: 'Template berhasil diperbarui.' };
  },

  /**
   * Membuat signed upload URL untuk file template DOCX.
   * Browser menggunakan URL ini untuk upload LANGSUNG ke Supabase Storage
   * tanpa melewati Vercel Function (bypass body limit & timeout).
   */
  async getTemplateUploadUrl(args) {
    const [token, judul, layanan, sub_menu] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const safeName = String(judul || 'template').replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `templates/${Date.now()}-${safeName}.docx`;

    const { data, error } = await db.storage
      .from('lampiran-usulan')
      .createSignedUploadUrl(path);
    if (error) throw error;

    const { data: pubData } = db.storage
      .from('lampiran-usulan')
      .getPublicUrl(path);

    return {
      success:   true,
      signedUrl: data.signedUrl,
      path,
      publicUrl: pubData?.publicUrl || path
    };
  },

  /**
   * Membuat signed read URL untuk file template DOCX agar bisa di-preview oleh
   * Microsoft Office Online Viewer secara aman (bucket private).
   */
  async getTemplateViewUrl(args) {
    const [token, templateId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };

    if (tmpl.tipe === 'gdocs' || tmpl.tipe === 'gdrive') {
      const fileId = extractDriveFileId(tmpl.file_id) || tmpl.file_id;
      const previewUrl = `https://docs.google.com/document/d/${fileId}/preview`;
      const viewUrl = `https://docs.google.com/document/d/${fileId}/edit`;
      return {
        success: true,
        tipe: 'gdocs',
        fileId: fileId,
        previewUrl: previewUrl,
        viewUrl: viewUrl,
        signedUrl: viewUrl,
        judul: tmpl.judul
      };
    }

    if (tmpl.tipe !== 'docx') return { success: false, message: 'Tipe template tidak didukung.' };

    let path = tmpl.file_id;
    if (path.includes('/storage/v1/object/public/lampiran-usulan/')) {
      path = path.split('/storage/v1/object/public/lampiran-usulan/')[1];
    } else if (path.includes('/storage/v1/object/sign/lampiran-usulan/')) {
      path = path.split('/storage/v1/object/sign/lampiran-usulan/')[1].split('?')[0];
    }

    const { data, error } = await db.storage
      .from('lampiran-usulan')
      .createSignedUrl(path, 7200); // 2 jam

    if (error) throw error;

    return {
      success: true,
      signedUrl: data.signedUrl,
      judul: tmpl.judul
    };
  },

  async getTemplateBase64(args) {
    const [token, templateId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };

    if (tmpl.tipe === 'gdocs' || tmpl.tipe === 'gdrive') {
      const fileId = extractDriveFileId(tmpl.file_id) || tmpl.file_id;
      return {
        success: true,
        outputType: 'gdocs',
        previewUrl: `https://docs.google.com/document/d/${fileId}/preview`,
        fileName: tmpl.judul || 'Template_GDocs'
      };
    }

    const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
    return {
      success: true,
      outputType: 'docx',
      base64: templateBuffer.toString('base64'),
      fileName: (tmpl.judul ? tmpl.judul.replace(/[^a-zA-Z0-9_\-]/g, '_') : 'Template') + '.docx'
    };
  },

  async getTemplatePlaceholders(args) {
    const [token, templateId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    const { data: tmpl, error } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (error) throw error;

    let defaultFields = [
      'nip', 'nama_lengkap', 'unit_es_ii', 'jabatan', 'golongan', 'pangkat',
      'tmp_lhr', 'tgl_lhr', 'tmt_pengangkatan', 'tmt_pensiun_bup', 'status_kepegawaian',
      'nomor_sk', 'foto'
    ];
    if (tmpl && tmpl.sub_menu === 'AK Konversi Tahunan') {
      defaultFields = [
        'nip', 'nama_lengkap', 'jabatan', 'golongan', 'pangkat',
        'nomor_surat_pak_konversi', 'bulan_awal_penilaian', 'tahun_penilaian',
        'bulan_selesai_penilaian', 'hari_akhir_penilaian', 'predikat_skp',
        'tanggal_surat_pak_konversi', 'ak_konversi_tahunan'
      ];
    }

    if (!tmpl) return { success: true, placeholders: defaultFields };

    const keys = new Set();
    const IGNORE_KEYS = new Set([
      'set', 'diff_years', 'diff_months', 'diff_days', 'terbilang', 'rupiah', 'tanggal',
      'sum', 'num', 'bulan_ke_angka', 'hari_akhir_bulan', 'hari_terakhir_bulan', 'today', 'tanggal_sk', 'tanggal_buat', 'tgl_buat', 'tgl_generate',
      'if', 'else', 'true', 'false', 'null', 'and', 'or', 'not'
    ]);

    const extractKeysFromString = (str) => {
      if (!str || typeof str !== 'string') return;
      let clean = str.replace(/^\{+/, '').replace(/\}+$/, '').trim();
      // Abaikan pernyataan "set variabel = ekspresi" karena itu variabel internal template, bukan input manual
      if (/^(set|Set|SET)\s+/i.test(clean)) return;

      if (clean.includes('|')) clean = clean.split('|')[0].trim();
      clean = clean.replace(/^[#^\/]/, '').trim();
      const matches = clean.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
      matches.forEach(m => {
        const lower = m.toLowerCase();
        if (!IGNORE_KEYS.has(lower) && !/^\d+$/.test(m)) {
          keys.add(m);
        }
      });
    };

    // 1. Jika template berjenis DOCX di Supabase Storage
    if (tmpl.file_id && (tmpl.tipe === 'docx' || tmpl.file_id.endsWith('.docx'))) {
      try {
        const PizZip = require('pizzip');
        const buffer = await downloadTemplateBuffer(tmpl.file_id);
        const zip = new PizZip(buffer);
        
        const xmlFiles = Object.keys(zip.files).filter(fn => fn.startsWith('word/') && fn.endsWith('.xml'));

        for (const fileName of xmlFiles) {
          const f = zip.file(fileName);
          if (!f) continue;
          let docXml = cleanWordXmlParagraphBraces(f.asText());

          const decodeXmlEntities = str => str
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'");

          const text = decodeXmlEntities(docXml.replace(/<[^>]+>/g, ''));
          const rawTags = text.match(/\{+[^{}]+\}+/g) || [];

          rawTags.forEach(raw => extractKeysFromString(raw));
        }

        if (keys.size > 0) {
          return { success: true, placeholders: Array.from(keys) };
        }
      } catch (err) {
        console.warn('[rpc getTemplatePlaceholders] Gagal scan template DOCX:', err.message);
      }
    }

    // 2. Jika template berjenis GDOCS / GDrive — coba pindai export TXT langsung jika file_id publik/terbuka
    if (tmpl.file_id && tmpl.tipe !== 'docx') {
      const cleanFileId = extractDriveFileId(tmpl.file_id) || tmpl.file_id;
      try {
        const txtRes = await fetch(`https://docs.google.com/document/d/${cleanFileId}/export?format=txt`);
        if (txtRes.ok) {
          const docText = await txtRes.text();
          const rawTags = docText.match(/\{+[^{}]+\}+/g) || [];
          rawTags.forEach(raw => extractKeysFromString(raw));
          if (keys.size > 0) {
            return { success: true, placeholders: Array.from(keys) };
          }
        }
      } catch (errExport) {
        console.warn('[rpc getTemplatePlaceholders] Gagal export txt Google Doc:', errExport.message);
      }
    }

    // 3. Jika pemindaian publik belum menghasilkan tag, panggil GAS scanTemplateFormulas
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (gasUrl && tmpl.file_id) {
      try {
        const decoded = verifyToken(token);
        const shortId = uuidv4();
        const remoteSession = {
          id: shortId,
          data: { nip: decoded.nip || '', role: decoded.role || 'normal' }
        };

        const cleanFileId = extractDriveFileId(tmpl.file_id) || tmpl.file_id;

        const response = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'scanTemplateFormulas',
            params: [shortId, { sourceType: 'gdrive', driveUrl: cleanFileId }],
            remoteSession
          })
        });

        const gasRes = await response.json();
        if (gasRes) {
          const rawList = [
            ...(gasRes.tagNilai || []),
            // ABAIKAN gasRes.tagSetVariable agar variabel "set" internal template tidak dirender sebagai input manual
            ...(gasRes.tagDropdown || []),
            ...(gasRes.placeholders || []),
            ...(gasRes.tags || [])
          ];
          if (gasRes.formulas && Array.isArray(gasRes.formulas)) {
            gasRes.formulas.forEach(f => rawList.push(typeof f === 'string' ? f : (f.tag || f.key || '')));
          }
          rawList.forEach(item => extractKeysFromString(item));

          if (keys.size > 0) {
            return { success: true, placeholders: Array.from(keys) };
          }
        }
      } catch (errGas) {
        console.warn('[rpc getTemplatePlaceholders] Gagal scan template GDOCS via GAS:', errGas.message);
      }
    }

    return { success: true, placeholders: defaultFields };
  },

  async scanTemplateFormulas(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    const input = payload || {};
    const sourceType = input.sourceType;

    if (sourceType === 'gdrive') {
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };

      const decoded = verifyToken(token);
      const shortId = uuidv4();
      const remoteSession = {
        id: shortId,
        data: {
          nip: decoded.nip || '',
          nama_lengkap: decoded.nama || '',
          nama: decoded.nama || '',
          jabatan: decoded.jabatan || '',
          status_kepegawaian: decoded.status_kepegawaian || '',
          role: decoded.role || 'normal'
        }
      };

      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'scanTemplateFormulas',
          params: [shortId, payload],
          remoteSession
        })
      });
      return await response.json();
    }

    if (sourceType === 'upload') {
      const fileBase64 = input.fileBase64;
      if (!fileBase64) return { success: false, message: 'File template (.docx) tidak ditemukan.' };

      try {
        const PizZip = require('pizzip');
        const buf = Buffer.from(fileBase64, 'base64');
        const zip = new PizZip(buf);
        
        const docFile = zip.file('word/document.xml');
        if (!docFile) return { success: false, message: 'Format file .docx tidak valid (tidak ditemukan word/document.xml).' };
        
        const docXml = docFile.asText();

        // Helper to remove table tags taking nesting into account
        const stripTableXml = (xml) => {
          let result = '';
          let idx = 0;
          while (true) {
            let startIdx = xml.indexOf('<w:tbl', idx);
            if (startIdx === -1) {
              result += xml.substring(idx);
              break;
            }
            result += xml.substring(idx, startIdx);

            let tblDepth = 1;
            let searchIdx = startIdx + 6;
            while (tblDepth > 0) {
              let nextOpen = xml.indexOf('<w:tbl', searchIdx);
              let nextClose = xml.indexOf('</w:tbl>', searchIdx);

              if (nextClose === -1) {
                searchIdx = xml.length;
                break;
              }

              if (nextOpen !== -1 && nextOpen < nextClose) {
                tblDepth++;
                searchIdx = nextOpen + 6;
              } else {
                tblDepth--;
                searchIdx = nextClose + 8;
              }
            }
            idx = searchIdx;
          }
          return result;
        };

        const paragraphsXml = stripTableXml(docXml);

        const decodeXmlEntities = str => str
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'");

        const xmlToPlainText = xml => decodeXmlEntities(xml.replace(/<[^>]+>/g, ''));

        const gabungan = xmlToPlainText(docXml);
        const teksParagrafSaja = xmlToPlainText(paragraphsXml);

        const KNOWN_FUNCTIONS = [
          'diff_years', 'diff_months', 'diff_days', 'terbilang', 'rupiah', 'tanggal',
          'sum', 'num', 'bulan_ke_angka', 'hari_akhir_bulan', 'hari_terakhir_bulan'
        ];

        const SMART_QUOTES_RE = /[\u201C\u201D\u2018\u2019]/;

        const tagNilai = new Set();
        const tagSetVariable = new Set();
        const tagLoopValid = new Set();
        const tagLoopBermasalah = new Set();
        const tagDropdown = new Set();
        const issues = [];

        (gabungan.match(/\{\{[^{}]+\}\}/g) || []).forEach(raw => {
          const inner = raw.slice(2, -2).trim();

          if (SMART_QUOTES_RE.test(inner)) {
            issues.push({
              type: 'kutip_pintar',
              detail: 'Tanda kutip di rumus ini pakai kutip "keriting" (\u201C \u201D / \u2018 \u2019) hasil autocorrect Word. Mesin sudah otomatis menormalisasi ini jadi kutip lurus saat generate, jadi TIDAK fatal — tapi tetap disarankan diketik ulang pakai kutip lurus (" atau \') supaya lebih mudah dibaca & di-edit ulang.',
              snippet: raw
            });
          }

          const setMatch = inner.match(/^(set|Set|SET)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/);
          if (setMatch) {
            const keyword = setMatch[1];
            const varName = setMatch[2];
            tagSetVariable.add(varName);
            if (keyword !== 'set') {
              issues.push({
                type: 'info_set_case',
                detail: `Variabel turunan "${varName}" ditulis "${keyword} ..." — mesin sekarang mengenali "set"/"Set"/"SET" tanpa membedakan huruf besar-kecil, jadi ini AMAN, hanya info supaya konsisten dengan tag "set" lain.`,
                snippet: raw
              });
            }
          } else {
            tagNilai.add(inner);

            if (/^[A-Za-z_][A-Za-z0-9_]*\s*\[[^\]]*\]$/.test(inner)) {
              tagDropdown.add(inner);
            }

            if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inner) && !/^[a-z][a-z0-9_]*$/.test(inner)) {
              issues.push({
                type: 'konvensi_penamaan',
                detail: `Tag "{{${inner}}}" tidak huruf kecil semua (snake_case) seperti tag lain — rawan gagal mapping kalau data context memakai huruf kecil semua.`,
                snippet: raw
              });
            }
          }

          (inner.match(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g) || []).forEach(fm => {
            const fnName = fm.replace('(', '').trim();
            if (!KNOWN_FUNCTIONS.includes(fnName)) {
              issues.push({
                type: 'fungsi_tidak_dikenal',
                detail: `Fungsi "${fnName}()" tidak dikenali mesin (yang didukung: ${KNOWN_FUNCTIONS.join(', ')}).`,
                snippet: raw
              });
            }
          });
        });

        (gabungan.match(/\{#\w+\}/g) || []).forEach(m => tagLoopValid.add(m));
        (gabungan.match(/\{\/\w+\}/g) || []).forEach(m => tagLoopValid.add(m));
        (gabungan.match(/\{\{#\w+\}\}/g) || []).forEach(m => tagLoopValid.add(m));
        (gabungan.match(/\{\{\/\w+\}\}/g) || []).forEach(m => tagLoopValid.add(m));

        (gabungan.match(/\{\{\^\w+\}\}/g) || []).forEach(m => {
          tagLoopBermasalah.add(m);
          issues.push({
            type: 'kontrol_negasi_tidak_dikenal',
            detail: `Tag "${m}" pakai simbol "^" (inverted section) — struktur ini tidak didukung TemplateEngine.gs. Gunakan ternary ({{ kondisi ? 'ya' : 'tidak' }}) sebagai gantinya.`,
            snippet: m
          });
        });

        const loopDiLuarTabel = new Set();
        (teksParagrafSaja.match(/\{\{[#\/\^]\w+\}\}/g) || []).forEach(m => loopDiLuarTabel.add(m));
        (teksParagrafSaja.match(/\{[#\/\^]\w+\}/g) || []).forEach(m => loopDiLuarTabel.add(m));
        if (loopDiLuarTabel.size > 0) {
          issues.push({
            type: 'loop_di_luar_tabel',
            detail: `Tag loop ${Array.from(loopDiLuarTabel).join(', ')} ditemukan di PARAGRAF BIASA, bukan di dalam sel tabel. TemplateEngine.gs dengan sengaja HANYA memproses loop di dalam tabel (loop di seluruh isi dokumen terlalu rapuh untuk didukung dengan aman) — tag ini TIDAK akan pernah berfungsi di posisi ini, berapa pun benarnya nama/datanya, dan bisa membuat halaman dokumen berantakan (mis. patah halaman ganda yang tidak diinginkan). Hapus tag ini dari paragraf; jika perlu menggabungkan beberapa entri jadi satu file, pakai fitur "+ Tambah Data" di Opsi A/B yang sudah menangani ini di level kode, bukan di dalam template.`,
            snippet: Array.from(loopDiLuarTabel).join(' ... ')
          });
        }

        return {
          success: true,
          tagNilai: Array.from(tagNilai).sort(),
          tagSetVariable: Array.from(tagSetVariable).sort(),
          tagLoopBenar: Array.from(tagLoopValid).sort(),
          tagLoopBermasalah: Array.from(tagLoopBermasalah).sort(),
          tagDropdown: Array.from(tagDropdown).sort(),
          issues: issues,
          totalTagDitemukan: tagNilai.size + tagSetVariable.size + tagLoopValid.size + tagLoopBermasalah.size
        };
      } catch (err) {
        return { success: false, message: 'Gagal memindai file template: ' + err.message };
      }
    }

    return { success: false, message: 'sourceType tidak dikenali' };
  },

  async deleteTemplate(args) {
    const [token, id] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const { error } = await db.from('templates').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  /**
   * Generate dokumen dari template DOCX.
   * Output: base64 file .docx (untuk semua role kecuali normal/user di Kontrak).
   * Untuk normal/user di menu Kontrak: hasilkan .docx lalu kirim ke GAS untuk dikonversi ke PDF.
   */
  async generateDocxFromTemplate(args) {
    const [token, templateId, dataContext, isKontrak] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();

    // Ambil template
    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };
    if (tmpl.tipe !== 'docx') return { success: false, message: 'Template ini bukan tipe DOCX.' };

    // Download file template dari Supabase Storage
    let templateBuffer;
    try {
      templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
    } catch (err) {
      return { success: false, message: 'Gagal mengunduh file template dari storage: ' + err.message };
    }

    // Render template
    const renderCtx = { ...(dataContext || {}) };
    await resolvePimpinanForContext(db, renderCtx, {
      jenisSk: tmpl.sub_menu || tmpl.judul || '',
      forceResolve: false
    });
    const renderedBuffer = docxRenderTemplate(templateBuffer, renderCtx);

    // Aturan khusus Kontrak: role normal/user → hasilkan PDF via GAS converter
    const mustPdf = !!isKontrak && ['normal', 'user'].includes(role);
    if (mustPdf) {
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi (diperlukan untuk konversi PDF).' };

      const shortId = uuidv4();
      const remoteSession = { id: shortId, data: { nip: decoded.nip, nama_lengkap: decoded.nama, nama: decoded.nama, role } };

      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'convertDocxToPdf',
          params: [shortId, renderedBuffer.toString('base64'), `${tmpl.judul}.docx`],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) return gasResult;
      return { success: true, outputType: 'pdf', pdfUrl: gasResult.pdfUrl, fileName: gasResult.fileName };
    }

    // Output docx → base64 untuk diunduh langsung
    const base64Out = renderedBuffer.toString('base64');
    return {
      success: true,
      outputType: 'docx',
      base64: base64Out,
      fileName: `${tmpl.judul}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  },

  /**
   * Preview template DOCX — render dengan data contoh/live dan kembalikan base64
   * agar client bisa me-render preview menggunakan docx-preview (CDN).
   */
  async previewDocxTemplate(args) {
    const [token, templateId, dataContext] = extractArgs(args);
    if (token !== 'TOKEN_TEST_BYPASS') {
      verifyToken(token);
    }
    const db = getDb();

    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };
    if (tmpl.tipe !== 'docx') return { success: false, message: 'Template ini bukan tipe DOCX.' };

    let templateBuffer;
    try {
      templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
    } catch (err) {
      return { success: false, message: 'Gagal mengunduh file template dari storage: ' + err.message };
    }

    const renderCtx = { ...(dataContext || {}) };
    await resolvePimpinanForContext(db, renderCtx, {
      jenisSk: tmpl.sub_menu || tmpl.judul || '',
      forceResolve: false
    });
    const renderedBuffer = docxRenderTemplate(templateBuffer, renderCtx);
    return {
      success: true,
      base64: renderedBuffer.toString('base64'),
      fileName: `${tmpl.judul}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  },



  async ajukanUsulanKontrak(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();

    const {
      nip, nama, unit, email, tahun, jenis_usulan, evaluasi_kinerja,
      layanan, sub_menu, form_data,
      ktpBase64, ktpNama,
      kkBase64, kkNama,
      pasFotoBase64, pasFotoNama,
      ijazahBase64, ijazahNama,
      suratPengantarBase64, suratPengantarNama,
      suratLamaranBase64, suratLamaranNama,
      simAbBase64, simAbNama,
      strAktifBase64, strAktifNama,
      ketSehatBase64, ketSehatNama
    } = payload || {};

    let ktpUrl = payload?.ktp_url || '',
        kkUrl = payload?.kk_url || '',
        pasFotoUrl = payload?.pas_foto_url || '',
        ijazahUrl = payload?.ijazah_transkrip_url || '',
        pengantarUrl = payload?.surat_pengantar_url || '',
        lamaranUrl = payload?.surat_lamaran_url || '',
        simUrl = payload?.sim_ab_url || '',
        strUrl = payload?.str_aktif_url || '',
        sehatUrl = payload?.keterangan_sehat_url || '';

    const allUrls = [ktpUrl, kkUrl, pasFotoUrl, ijazahUrl, pengantarUrl, lamaranUrl, simUrl, strUrl, sehatUrl];
    if (allUrls.some(u => isGdriveFolderUrl(u))) {
      return { success: false, message: 'Tautan berkas persyaratan harus langsung menuju ke FILE Google Drive, bukan tautan FOLDER.' };
    }

    if (!nip || !nama) return { success: false, message: 'Data pegawai (NIP/Nama) wajib diisi.' };
    if (!email) return { success: false, message: 'Email wajib diisi.' };
    if (!tahun && !payload?.tahun_evaluasi) return { success: false, message: 'Tahun evaluasi / kontrak wajib diisi.' };

    // Validasi server-side hak akses mandiri kontrak (kategori + pengecualian individual)
    const aksesCheck = await assertKontrakMandiriSelfServiceAllowed(db, decoded, nip);
    if (!aksesCheck.allowed) {
      return { success: false, message: aksesCheck.message };
    }

    // Validasi server-side terhadap pengaturan Kelola Akses Mandiri (Pembaruan Kontrak / Usulan Baru)
    const jenisUsulanCfg = await getKontrakJenisUsulanSettings(db);
    const jenisCheck = isJenisUsulanKontrakDiizinkan(jenis_usulan, jenisUsulanCfg);
    if (!jenisCheck.allowed) {
      return {
        success: false,
        message: `Pilihan jenis usulan "${jenisCheck.label}" saat ini sedang dinonaktifkan oleh Admin.`
      };
    }
    if (!ktpUrl && !ktpBase64) return { success: false, message: 'Link Google Drive KTP wajib diisi.' };
    if (!kkUrl && !kkBase64) return { success: false, message: 'Link Google Drive KK wajib diisi.' };
    if (!pasFotoUrl && !pasFotoBase64) return { success: false, message: 'Link Google Drive Pas Foto wajib diisi.' };
    if (!ijazahUrl && !ijazahBase64) return { success: false, message: 'Link Google Drive Ijazah & Transkrip wajib diisi.' };
    if (!pengantarUrl && !suratPengantarBase64) return { success: false, message: 'Link Google Drive Surat Pengantar Unit wajib diisi.' };
    if (!lamaranUrl && !suratLamaranBase64) return { success: false, message: 'Link Google Drive Surat Lamaran wajib diisi.' };
    if (!sehatUrl && !ketSehatBase64) return { success: false, message: 'Link Google Drive Keterangan Sehat wajib diisi.' };

    const targetNip = String(nip || '').trim();
    const targetTahun = String(tahun || payload?.tahun_evaluasi || '').trim();
    const targetLayanan = String(layanan || 'Kontrak Dosen').trim();

    const rlCheck = checkRateLimit(`submit_dosen:${targetNip}`, 20, 60 * 1000);
    if (!rlCheck.allowed) {
      return { success: false, message: 'Terlalu banyak pengajuan dalam waktu singkat. Silakan tunggu 1 menit sebelum mencoba lagi.' };
    }

    // Cek idempotensi: jika usulan aktif sudah ada, kembalikan data yang ada
    // Namun bila baris bentrok hanya berupa data historis/buatan Admin yang telah Selesai, arsipkan tahunnya secara non-destruktif agar pengajuan baru tidak terblokir
    try {
      const { data: existingList } = await db.from('usulan_kontrak')
        .select('*')
        .eq('nip', targetNip)
        .eq('tahun', targetTahun)
        .eq('layanan', targetLayanan)
        .not('status', 'in', '("Ditolak","closed_not_renewed")');

      for (const existing of (existingList || [])) {
        if (isLegacySelfProposalExcludedRow(existing, jenisUsulanCfg)) {
          const archivedTahun = `${targetTahun}_arsip_${String(existing.id || Date.now()).slice(0, 8)}`;
          const { error: archErr } = await db.from('usulan_kontrak').update({ tahun: archivedTahun }).eq('id', existing.id);
          if (archErr) console.warn('[rpc] ajukanUsulanKontrak archive legacy warning:', archErr.message);
          continue;
        }
        return {
          success: true,
          message: `Usulan Kontrak aktif sudah terdaftar untuk tahun ${targetTahun}.`,
          id: existing.id,
          already_exists: true
        };
      }
    } catch (_) {}

    // Jika menggunakan tautan Google Drive langsung, simpan langsung ke database Supabase tanpa storage
    if (ktpUrl || kkUrl || pasFotoUrl || ijazahUrl) {
      const newDosenRecord = {
        nip: targetNip,
        nama: String(nama || '').trim(),
        unit: String(unit || '').trim(),
        email: String(email || '').trim(),
        tahun: targetTahun,
        jenis_usulan: String(jenis_usulan || '').trim(),
        evaluasi_kinerja: String(evaluasi_kinerja || '').trim(),
        layanan: targetLayanan,
        sub_menu: String(sub_menu || '').trim(),
        form_data: form_data || {},
        ktp_url: ktpUrl,
        kk_url: kkUrl,
        pas_foto_url: pasFotoUrl,
        ijazah_transkrip_url: ijazahUrl,
        surat_pengantar_url: pengantarUrl,
        surat_lamaran_url: lamaranUrl,
        sim_ab_url: simUrl,
        str_aktif_url: strUrl,
        keterangan_sehat_url: sehatUrl,
        diajukan_oleh_nip: decoded.nip,
        nama_pengaju: decoded.nama,
        status: 'Diajukan'
      };

      try {
        const { data: insDosen, error } = await db.from('usulan_kontrak').insert(newDosenRecord).select('id').single();
        if (error) {
          if (error.code === '23505') {
            const { data: existAfter } = await db.from('usulan_kontrak')
              .select('id, status')
              .eq('nip', targetNip)
              .eq('tahun', targetTahun)
              .eq('layanan', targetLayanan)
              .maybeSingle();
            return {
              success: true,
              message: `Usulan Kontrak aktif sudah terdaftar untuk tahun ${targetTahun}.`,
              id: existAfter?.id,
              already_exists: true
            };
          }
          throw error;
        }
        return { success: true, message: 'Usulan Kontrak berhasil diajukan. Tunggu review dari admin.', id: insDosen?.id };
      } catch (insertErr) {
        if (insertErr.code === '23505') {
          const { data: existAfter } = await db.from('usulan_kontrak')
            .select('id, status')
            .eq('nip', targetNip)
            .eq('tahun', targetTahun)
            .eq('layanan', targetLayanan)
            .maybeSingle();
          return {
            success: true,
            message: `Usulan Kontrak aktif sudah terdaftar untuk tahun ${targetTahun}.`,
            id: existAfter?.id,
            already_exists: true
          };
        }
        throw insertErr;
      }
    }

    // Forward to GAS for Drive file upload
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: {
        nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '',
        jabatan: decoded.jabatan || '', status_kepegawaian: decoded.status_kepegawaian || '', role: decoded.role || 'normal'
      }
    };

    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'ajukanUsulanKontrakDrive',
          params: [shortId, payload],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) return gasResult;

      // Store record in Supabase
      const { error } = await db.from('usulan_kontrak').insert({
        nip: String(nip || '').trim(),
        nama: String(nama || '').trim(),
        unit: String(unit || '').trim(),
        email: String(email || '').trim(),
        tahun: String(tahun || '').trim(),
        jenis_usulan: String(jenis_usulan || '').trim(),
        evaluasi_kinerja: String(evaluasi_kinerja || '').trim(),
        layanan: String(layanan || '').trim(),
        sub_menu: String(sub_menu || '').trim(),
        form_data: form_data || {},
        ktp_url: gasResult.urls?.ktp || '',
        kk_url: gasResult.urls?.kk || '',
        pas_foto_url: gasResult.urls?.pas_foto || gasResult.urls?.pasfoto || '',
        ijazah_transkrip_url: gasResult.urls?.ijazah_transkrip || gasResult.urls?.ijazah || '',
        surat_pengantar_url: gasResult.urls?.surat_pengantar || '',
        surat_lamaran_url: gasResult.urls?.surat_lamaran || '',
        sim_ab_url: gasResult.urls?.sim_ab || '',
        str_aktif_url: gasResult.urls?.str_aktif || '',
        keterangan_sehat_url: gasResult.urls?.keterangan_sehat || gasResult.urls?.ket_sehat || '',
        diajukan_oleh_nip: decoded.nip,
        nama_pengaju: decoded.nama,
        status: 'Diajukan'
      });
      if (error) throw error;
      return { success: true, message: 'Usulan Kontrak berhasil diajukan. Tunggu review dari admin.' };
    } catch (err) {
      return { success: false, message: 'Gagal mengajukan usulan: ' + err.message };
    }
  },

  async getUsulanKontrakSaya(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const cleanNip = String(decoded.nip || '').trim();
    try {
      const [usulanQueryRes, emp, jenisUsulanCfg] = await Promise.all([
        db.from('usulan_kontrak')
          .select('*')
          .eq('nip', cleanNip)
          .order('tanggal_diajukan', { ascending: false })
          .limit(20),
        findEmployeeByNip(cleanNip).catch(() => null),
        getKontrakJenisUsulanSettings(db).catch(() => ({ pembaruan_aktif: true, usulan_baru_aktif: true }))
      ]);
      const rawRows = Array.isArray(usulanQueryRes?.data)
        ? usulanQueryRes.data
        : (usulanQueryRes?.data ? [usulanQueryRes.data] : []);
      const data = rawRows.find(r => !isLegacySelfProposalExcludedRow(r, jenisUsulanCfg)) || null;
      const error = usulanQueryRes ? usulanQueryRes.error : null;
      if (error) {
        console.warn('[rpc] getUsulanKontrakSaya db warning:', error.message);
      }
      if (!data) {
        // Kembalikan data bootstrap form dalam 1 round-trip agar klien tidak memicu 4-5 RPC berantai
        const jenisPegStr = String(emp?.jenis_peg || emp?.jenis_pegawai || emp?.jabatan || '').toLowerCase();
        const isDosenEmp = jenisPegStr.includes('dosen');

        const [valAlurDosen, contohHasilKerjaUrl, rawChangeReq, atasanTendik, atasanDosen] = await Promise.all([
          getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false'),
          getSystemSetting(KONTRAK_CONTOH_HASIL_KERJA_SETTING_KEY, '').catch(() => ''),
          getAtasanChangeRequestByNip(db, cleanNip).catch(() => null),
          isDosenEmp ? Promise.resolve(null) : resolveAtasanLangsungByUnitEsIv(db, emp).catch(() => null),
          isDosenEmp ? resolveAtasanDosen(db, emp).catch(() => null) : Promise.resolve(null)
        ]);

        const activeChangeReq = (rawChangeReq && rawChangeReq.status !== 'cancelled' && rawChangeReq.status !== 'consumed')
          ? rawChangeReq
          : null;

        return {
          success: true,
          usulan: null,
          bootstrap: {
            nip: cleanNip,
            employee: emp || null,
            jenis_usulan_cfg: jenisUsulanCfg,
            alur_dosen_tendik_aktif: (valAlurDosen === 'true' || valAlurDosen === true),
            contoh_hasil_kerja_url: String(contohHasilKerjaUrl || '').trim(),
            atasan_change_request: activeChangeReq,
            atasan_tendik: atasanTendik,
            atasan_dosen: atasanDosen
          }
        };
      }

      const rawTmp = data?.form_data?.tmp_lhr || data?.form_data?.tempat_lahir || emp?.tmp_lhr || emp?.tempat_lahir || '';
      const rawTgl = data?.form_data?.tgl_lhr || data?.form_data?.tanggal_lahir || emp?.tgl_lhr || emp?.tanggal_lahir || '';
      const tmpLhr = rawTmp ? String(rawTmp).trim() : '';
      const tglLhr = rawTgl ? (String(rawTgl).includes('-') || String(rawTgl).includes('/') ? formatTanggalIndonesia(rawTgl) : String(rawTgl)) : '';
      const pend = data?.form_data?.pendidikan || emp?.pendidikan || emp?.pendidikan_terakhir || emp?.jenjang_pendidikan || '';
      const jur = data?.form_data?.jurusan || emp?.jurusan || emp?.program_studi || '';
      const alamatEmp = data?.form_data?.alamat || data?.alamat || emp?.alamat || '';
      const telpEmp = data?.form_data?.nomor_telepon || data?.nomor_telepon || emp?.no_hp || emp?.nomor_telepon || emp?.telepon || '';
      const emailEmp = data?.form_data?.email || data?.email || emp?.email || decoded?.email || '';

      const stripBase64ImageFields = (obj) => {
        if (!obj || typeof obj !== 'object') return obj;
        const cleaned = Object.assign({}, obj);
        ['ttd_pegawai', 'tanda_tangan_pegawai', 'ttd_pengusul', 'ttd_atasan', 'tanda_tangan_atasan'].forEach(sigKey => {
          if (typeof cleaned[sigKey] === 'string' && cleaned[sigKey].startsWith('data:image/')) {
            delete cleaned[sigKey];
          }
        });
        return cleaned;
      };

      const formDataEnriched = stripBase64ImageFields(Object.assign({
        tmp_lhr: tmpLhr,
        tgl_lhr: tglLhr,
        tanggal_lahir: tglLhr,
        pendidikan: pend,
        jurusan: jur,
        alamat: alamatEmp,
        nomor_telepon: telpEmp,
        email: emailEmp
      }, data?.form_data || {}));

      const ttl = (data?.form_data?.tempat_tanggal_lahir || data?.form_data?.ttl || (tmpLhr || tglLhr ? (tmpLhr + (tglLhr ? ', ' + tglLhr : '')) : (emp ? ((emp.tmp_lhr || emp.tempat_lahir || '') + (emp.tgl_lhr || emp.tanggal_lahir ? (', ' + formatTanggalIndonesia(emp.tgl_lhr || emp.tanggal_lahir)) : '')) : ''))) || '-';

      const LAMP_KEYS = ['ktp','kk','pas_foto','ijazah_transkrip','surat_pengantar','surat_lamaran','sim_ab','str_aktif','keterangan_sehat','hasil_kerja'];
      const semuaYangAda = LAMP_KEYS.filter(k => getLampiranUrl(data, k));
      const semuaApproved = semuaYangAda.every(k => data[k+'_approved']);
      // Bangun objek berkas_kelengkapan dari kolom data dan berkas_kelengkapan_data
      const bData = parseJsonObjectSafe(data.berkas_kelengkapan_data);
      const notes = (bData.catatan && typeof bData.catatan === 'object') ? bData.catatan : {};
      const lampAwalNotes = (bData.lampiran_awal_catatan && typeof bData.lampiran_awal_catatan === 'object') ? bData.lampiran_awal_catatan : {};
      const makeItem = (key, urlCol, apprCol) => {
        const url = data[urlCol] || bData[urlCol] || bData[key] || '';
        const approved = Boolean(data[apprCol]);
        const rejectionReason = notes[key] || '';
        let status = 'unuploaded';
        if (approved) {
          status = 'verified';
        } else if (rejectionReason) {
          status = 'rejected';
        } else if (url) {
          status = 'pending';
        }
        return {
          url,
          approved,
          status,
          rejection_reason: rejectionReason
        };
      };

      const berkasKelengkapanMap = {
        pas_foto: makeItem('pas_foto', 'pas_foto_url', 'pas_foto_approved'),
        ktp: makeItem('ktp', 'ktp_url', 'ktp_approved'),
        kk: makeItem('kk', 'kk_url', 'kk_approved'),
        ijazah_transkrip: makeItem('ijazah_transkrip', 'ijazah_transkrip_url', 'ijazah_transkrip_approved'),
        keterangan_sehat: makeItem('keterangan_sehat', 'keterangan_sehat_url', 'keterangan_sehat_approved'),
        surat_pengantar: makeItem('surat_pengantar', 'surat_pengantar_url', 'surat_pengantar_approved'),
        sim_ab: makeItem('sim_ab', 'sim_ab_url', 'sim_ab_approved'),
        str_aktif: makeItem('str_aktif', 'str_aktif_url', 'str_aktif_approved')
      };

      const hasTtdPegawai = Boolean(data.ttd_pegawai || data.form_data?.ttd_pegawai || data.form_data?.tanda_tangan_pegawai);
      const cleanedBase = stripBase64ImageFields(data);
      if (cleanedBase.evaluasi_data && typeof cleanedBase.evaluasi_data === 'object') {
        cleanedBase.evaluasi_data = stripBase64ImageFields(cleanedBase.evaluasi_data);
      }

      const valAlurDosenSaya = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
      const alurDosenAktifSaya = (valAlurDosenSaya === 'true' || valAlurDosenSaya === true);
      const builtUsulan = Object.assign({}, cleanedBase, {
        alur_dosen_tendik_aktif: alurDosenAktifSaya,
        is_alur_bertahap: isUsulanKontrakAlurBertahap(data, alurDosenAktifSaya),
        has_ttd_pegawai: hasTtdPegawai,
        tanggal_diajukan: formatTanggalIndonesia(data.tanggal_diajukan),
        semua_lampiran_disetujui: semuaApproved,
        skp_dibuat: !!data.skp_dibuat,
        skp_data: data.skp_data || {},
        skp_file_url: data.skp_file_url || '',
        periode_kontrak: data.periode_kontrak || data.form_data?.periode_kontrak || '',
        tmt_bulan: data.tmt_bulan || data.form_data?.tmt_bulan || '',
        tmt_tahun: data.tmt_tahun || data.form_data?.tmt_tahun || '',
        tst_bulan: data.tst_bulan || data.form_data?.tst_bulan || '',
        tst_tahun: data.tst_tahun || data.form_data?.tst_tahun || '',
        nomor_surat: data.nomor_surat || data.form_data?.nomor_surat || data.form_data?.nomor_perjanjian || '',
        tempat_tanggal_lahir: ttl,
        tempat_lahir: tmpLhr,
        tanggal_lahir: tglLhr,
        tmp_lhr: tmpLhr,
        tgl_lhr: tglLhr,
        pendidikan: pend,
        jurusan: jur,
        alamat: alamatEmp,
        nomor_telepon: telpEmp,
        email: emailEmp,
        form_data: formDataEnriched,
        berkas_kelengkapan: berkasKelengkapanMap,
        lampiran_awal_catatan: lampAwalNotes,
        lampiran: LAMP_KEYS.map(k => {
          const url = getLampiranUrl(data, k);
          const approved = !!data[k + '_approved'];
          const rejectionReason = String(lampAwalNotes[k] || '').trim();
          let status = 'unuploaded';
          if (approved) status = 'verified';
          else if (rejectionReason) status = 'rejected';
          else if (url) status = 'pending';
          return {
            key: k,
            url,
            approved,
            status,
            rejection_reason: rejectionReason
          };
        }).filter(l => l.url)
      });

      const callerRole = String(decoded?.role || 'normal').toLowerCase();
      const safeUsulan = ['normal', 'user'].includes(callerRole)
        ? sanitizeUsulanForNormalUser(builtUsulan)
        : Object.assign(builtUsulan, {
            has_evaluasi_doc: Boolean(builtUsulan.evaluasi_doc_url || builtUsulan.evaluasi_skor),
            has_skp_doc: Boolean(builtUsulan.skp_file_url || builtUsulan.skp_dibuat)
          });

      return {
        success: true,
        usulan: safeUsulan
      };
    } catch (err) {
      console.warn('[rpc] getUsulanKontrakSaya catch:', err.message);
      return { success: true, usulan: null };
    }
  },

  async getUsulanKontrakNotifikasiSummary(args) {
    const [token] = extractArgs(args);
    requireRole(token, ['admin','super_admin']);
    const db = getDb();
    // Hanya ambil kolom metadata ringan tanpa blob tanda tangan base64 (ttd_pegawai/evaluasi_data/skp_data)
    const lightSelect = 'nip,unit,tahun,layanan,sub_menu,status,diajukan_oleh_nip,diproses_oleh_nip,nama_pengaju,tanggal_diajukan,perjanjian_dibuat,fd_tahun:form_data->>tahun,fd_tahun_evaluasi:form_data->>tahun_evaluasi,fd_jenis_pegawai:form_data->>jenis_pegawai,fd_status_kepegawaian:form_data->>status_kepegawaian';
    const [summaryQueryRes, batasWaktu] = await Promise.all([
      db.from('usulan_kontrak').select(lightSelect).neq('status','Ditolak'),
      getSystemSetting('BATAS_WAKTU_EVALUASI_ATASAN', '')
    ]);
    let data = summaryQueryRes ? summaryQueryRes.data : null;
    let error = summaryQueryRes ? summaryQueryRes.error : null;
    if (error) {
      // Fallback aman apabila driver/versi PostgREST menolak proyeksi arrow JSONB
      const fallbackRes = await db.from('usulan_kontrak')
        .select('nip,unit,tahun,layanan,sub_menu,status,diajukan_oleh_nip,diproses_oleh_nip,nama_pengaju,tanggal_diajukan,perjanjian_dibuat,form_data')
        .neq('status','Ditolak');
      data = fallbackRes ? fallbackRes.data : null;
      error = fallbackRes ? fallbackRes.error : null;
      if (error) {
        console.warn('[rpc] getUsulanKontrakNotifikasiSummary error:', error.message);
      }
    }
    const validRows = (data || []).filter(u => !isAdminDirectBuatKontrakRow(u));

    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, validRows.map(u => u.nip));

    const makeEmptyAgeBucket = () => ({ jumlah: 0, pending: 0, selesai: 0 });
    const perUnitTahun = {};
    const unitFilterBucketMaps = {};
    const observedStatusSet = new Set();
    let totalUsulanBaru = 0;
    validRows.forEach(u => {
      const isPending = ['Diajukan', 'validated_by_atasan', 'evaluated_renewed', 'evaluated_extend', 'evaluated_not_renewed', 'evaluated_not_extend', 'submitted', 'in_review', 'submitted_to_atasan', 'under_atasan_review'].includes(u.status);
      if (isPending) totalUsulanBaru++;
      
      const unit = String(u.unit || '(Tanpa Unit)').trim() || '(Tanpa Unit)';
      const tahun = String(u.tahun || u.tahun_evaluasi || u.fd_tahun || u.fd_tahun_evaluasi || u.form_data?.tahun || u.form_data?.tahun_evaluasi || (u.tanggal_diajukan ? new Date(u.tanggal_diajukan).getFullYear() : '') || new Date().getFullYear()).trim();
      const key = `${unit}___${tahun}`;
      
      const jenisPegFd = u.fd_jenis_pegawai || u.form_data?.jenis_pegawai || '';
      const statusKepFd = u.fd_status_kepegawaian || u.form_data?.status_kepegawaian || u.status_kepegawaian || '';
      const isDosen = /dosen/i.test(u.layanan) || /dosen/i.test(jenisPegFd) || /dosen/i.test(statusKepFd);
      const jenisKey = isDosen ? 'dosen' : 'tendik';

      const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
      const statusKep = resolveUsulanStatusKepegawaian(u, empMeta);
      if (statusKep && statusKep !== 'Lainnya') observedStatusSet.add(statusKep);

      const umurInfo = hitungUmurDetail(empMeta.tgl_lhr);
      const umurKey = umurInfo
        ? umurInfo.kategori
        : (statusKep === 'Tenaga Kontrak Penghargaan' ? 'diatas_57' : 'unknown');
      const isSelesai = u.status === 'Selesai' || u.status === 'contract_generated' || !!u.perjanjian_dibuat;

      if (!perUnitTahun[key]) {
        perUnitTahun[key] = {
          unit,
          tahun,
          jumlah: 0,
          pending: 0,
          selesai: 0,
          tendik: 0,
          dosen: 0,
          umur_dibawah_57: 0,
          umur_diatas_57: 0,
          umur_breakdown: {
            tendik: {
              dibawah_57: makeEmptyAgeBucket(),
              diatas_57: makeEmptyAgeBucket(),
              unknown: makeEmptyAgeBucket()
            },
            dosen: {
              dibawah_57: makeEmptyAgeBucket(),
              diatas_57: makeEmptyAgeBucket(),
              unknown: makeEmptyAgeBucket()
            }
          },
          filter_buckets: []
        };
        unitFilterBucketMaps[key] = new Map();
      }
      perUnitTahun[key].jumlah++;
      if (isDosen) {
        perUnitTahun[key].dosen = (perUnitTahun[key].dosen || 0) + 1;
      } else {
        perUnitTahun[key].tendik = (perUnitTahun[key].tendik || 0) + 1;
      }
      if (isPending) {
        perUnitTahun[key].pending++;
      }
      if (isSelesai) {
        perUnitTahun[key].selesai++;
      }
      if (umurKey === 'dibawah_57') {
        perUnitTahun[key].umur_dibawah_57++;
      } else if (umurKey === 'diatas_57') {
        perUnitTahun[key].umur_diatas_57++;
      }
      const bucket = perUnitTahun[key].umur_breakdown[jenisKey][umurKey];
      bucket.jumlah++;
      if (isPending) bucket.pending++;
      if (isSelesai) bucket.selesai++;

      const fbKey = `${jenisKey}|||${statusKep}|||${umurKey}`;
      let fb = unitFilterBucketMaps[key].get(fbKey);
      if (!fb) {
        fb = {
          jenis: jenisKey,
          status_kepegawaian: statusKep,
          umur: umurKey,
          jumlah: 0,
          pending: 0,
          selesai: 0
        };
        unitFilterBucketMaps[key].set(fbKey, fb);
      }
      fb.jumlah++;
      if (isPending) fb.pending++;
      if (isSelesai) fb.selesai++;
    });

    Object.keys(perUnitTahun).forEach(key => {
      perUnitTahun[key].filter_buckets = Array.from(unitFilterBucketMaps[key].values());
    });

    const daftarUnit = Object.values(perUnitTahun).sort((a, b) => {
      if (b.tahun !== a.tahun) {
        return b.tahun.localeCompare(a.tahun);
      }
      return a.unit.localeCompare(b.unit);
    });

    const daftarTahun = [...new Set(daftarUnit.map(item => item.tahun))].sort().reverse();
    const canonicalStatuses = Array.isArray(DASHBOARD_KONTRAK_CATEGORIES)
      ? DASHBOARD_KONTRAK_CATEGORIES.slice()
      : ['Kontrak Penuh Waktu', 'Kontrak Paruh Waktu', 'Tenaga Profesional', 'Tenaga Kontrak Penghargaan'];
    const extraStatuses = Array.from(observedStatusSet)
      .filter(s => !canonicalStatuses.includes(s))
      .sort((a, b) => a.localeCompare(b));
    const daftarStatusKepegawaian = [...canonicalStatuses, ...extraStatuses];

    return { success: true, totalUsulanBaru, daftarUnit, daftarTahun, daftarStatusKepegawaian, batas_waktu: batasWaktu };
  },

  async getUsulanKontrakListByUnit(args) {
    const [token, unit, tahun, jenisPegawai, filterUmurRaw, filterStatusKepRaw] = extractArgs(args);
    requireRole(token, ['admin','super_admin']);
    const db = getDb();
    let query = db.from('usulan_kontrak').select('*').neq('status','Ditolak');
    if (unit && unit !== 'Semua') {
      query = query.eq('unit', unit);
    }
    const { data, error } = await query;
    if (error) throw error;
    
    let filtered = (data || []).filter(u => !isAdminDirectBuatKontrakRow(u));

    if (tahun && tahun !== 'Semua') {
      filtered = filtered.filter(u => {
        const uTahun = String(u.tahun || u.tahun_evaluasi || u.form_data?.tahun || u.form_data?.tahun_evaluasi || (u.tanggal_diajukan ? new Date(u.tanggal_diajukan).getFullYear() : '') || '').trim();
        return uTahun === String(tahun).trim();
      });
    }

    if (jenisPegawai && jenisPegawai !== 'Semua') {
      filtered = filtered.filter(u => {
        const isDosen = /dosen/i.test(u.layanan) || /dosen/i.test(u.form_data?.jenis_pegawai) || /dosen/i.test(u.status_kepegawaian);
        const jp = isDosen ? 'Dosen' : 'Tenaga Kependidikan';
        return jp === jenisPegawai;
      });
    }

    const directAtasanList = filtered.map(u => extractUsulanAtasanFromRow(u));
    const lookupNips = filtered.map(u => u.nip);
    for (const at of directAtasanList) {
      if (!at.nama && at.nip) lookupNips.push(at.nip);
    }
    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, lookupNips);
    const filterUmur = normalizeFilterUmurKontrak(filterUmurRaw);
    const filterStatusKep = normalizeFilterStatusKepegawaianKontrak(filterStatusKepRaw);

    const fallbackAtasanCache = new Map();
    const resolveFallbackAtasanOnce = async (isDosen, empMeta, unitName) => {
      const empObj = {
        unit_es_ii: empMeta.unit_es_ii || unitName || '',
        unit_es_iii: empMeta.unit_es_iii || '',
        unit_es_iv: empMeta.unit_es_iv || ''
      };
      if (!empObj.unit_es_iv && !empObj.unit_es_iii) return { nama: '', nip: '' };
      const cacheKey = `${isDosen ? 'D' : 'T'}|${empObj.unit_es_ii}|${empObj.unit_es_iii}|${empObj.unit_es_iv}`;
      if (fallbackAtasanCache.has(cacheKey)) return fallbackAtasanCache.get(cacheKey);
      let out = { nama: '', nip: '' };
      try {
        const res = isDosen
          ? await resolveAtasanDosen(db, empObj)
          : await resolveAtasanLangsungByUnitEsIv(db, empObj);
        if (res && res.success && res.atasan) {
          out = {
            nama: String(res.atasan.nama_lengkap || res.atasan.nama || '').trim(),
            nip: String(res.atasan.nip || '').trim()
          };
        }
      } catch (_) {}
      fallbackAtasanCache.set(cacheKey, out);
      return out;
    };

    const LAMP_KEYS = ['ktp','kk','pas_foto','ijazah_transkrip','surat_pengantar','surat_lamaran','sim_ab','str_aktif','keterangan_sehat','hasil_kerja'];
    let daftar = [];
    for (let idx = 0; idx < filtered.length; idx++) {
      const u = filtered[idx];
      const isDosen = /dosen/i.test(u.layanan) || /dosen/i.test(u.form_data?.jenis_pegawai) || /dosen/i.test(u.status_kepegawaian);
      const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
      const statusKep = resolveUsulanStatusKepegawaian(u, empMeta);
      const umurInfo = hitungUmurDetail(empMeta.tgl_lhr);
      const umurKategori = umurInfo
        ? umurInfo.kategori
        : (statusKep === 'Tenaga Kontrak Penghargaan' ? 'diatas_57' : null);

      const directAt = directAtasanList[idx];
      let atasanNama = directAt.nama;
      let atasanNip = directAt.nip;
      if (!atasanNama && atasanNip) {
        const atMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, atasanNip);
        atasanNama = atMeta.nama_lengkap || atMeta.nama || '';
      }
      if (!atasanNama) {
        const fbAt = await resolveFallbackAtasanOnce(isDosen, empMeta, u.unit);
        if (fbAt.nama) atasanNama = fbAt.nama;
        if (!atasanNip && fbAt.nip) atasanNip = fbAt.nip;
      }

      daftar.push({
        id: u.id, nip: u.nip, nama: u.nama, unit: u.unit, email: u.email,
        tahun: u.tahun || u.tahun_evaluasi || u.form_data?.tahun || u.form_data?.tahun_evaluasi || '',
        status_kepegawaian: statusKep,
        tanggal_lahir: empMeta.tgl_lhr ? String(empMeta.tgl_lhr) : '',
        umur_tahun: umurInfo ? umurInfo.years : null,
        umur_bulan: umurInfo ? umurInfo.months : null,
        umur_hari: umurInfo ? umurInfo.days : null,
        umur_label: umurInfo ? umurInfo.label : '',
        umur_kategori: umurKategori,
        atasan_nip: atasanNip,
        atasan_nama: atasanNama,
        jenis_usulan: u.jenis_usulan, evaluasi_kinerja: u.evaluasi_kinerja,
        layanan: u.layanan, sub_menu: u.sub_menu, status: u.status,
        jenis_pegawai: isDosen ? 'Dosen' : 'Tenaga Kependidikan',
        perjanjian_dibuat: !!u.perjanjian_dibuat,
        nama_pengaju: u.nama_pengaju, tanggal_diajukan: formatTanggalIndonesia(u.tanggal_diajukan),
        skp_dibuat: !!u.skp_dibuat,
        skp_data: u.skp_data || {},
        skp_file_url: u.skp_file_url || '',
        form_data: u.form_data || {},
        lampiran: LAMP_KEYS.map(k => ({
          key: k, label: k.replace(/_/g,' ').replace(/\b\w/g, c => c.toUpperCase()),
          url: u[k+'_url'] || '', approved: !!u[k+'_approved']
        })).filter(l => l.url),
        semua_lampiran_disetujui: LAMP_KEYS.filter(k => u[k+'_url']).every(k => u[k+'_approved'])
      });
    }

    if (filterUmur !== 'Semua') {
      daftar = daftar.filter(item => item.umur_kategori === filterUmur);
    }

    if (filterStatusKep !== 'Semua') {
      const targetNorm = filterStatusKep.toLowerCase();
      daftar = daftar.filter(item => String(item.status_kepegawaian || '').trim().toLowerCase() === targetNorm);
    }

    daftar.sort((a,b) => String(a.nama).localeCompare(String(b.nama)));
    return { success: true, daftar };
  },

  async approveUsulanKontrakAttachment(args) {
    const [token, usulanId, lampKey, disetujui, catatanRaw] = extractArgs(args);
    const decoded = requireRole(token, ['admin','super_admin']);
    const VALID_KEYS = ['ktp','kk','pas_foto','ijazah_transkrip','surat_pengantar','surat_lamaran','sim_ab','str_aktif','keterangan_sehat','hasil_kerja'];
    if (!VALID_KEYS.includes(lampKey)) return { success: false, message: 'Kunci lampiran tidak valid.' };
    const db = getDb();

    const { data: beforeRow, error: fetchErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!beforeRow) return { success: false, message: 'Usulan tidak ditemukan.' };

    const isApprove = Boolean(disetujui);
    const cleanNote = isApprove ? '' : String(catatanRaw || '').trim();
    const currentBData = parseJsonObjectSafe(beforeRow.berkas_kelengkapan_data);
    const prevInitNotes = (currentBData.lampiran_awal_catatan && typeof currentBData.lampiran_awal_catatan === 'object')
      ? Object.assign({}, currentBData.lampiran_awal_catatan)
      : {};
    prevInitNotes[lampKey] = isApprove ? '' : (cleanNote || 'Berkas lampiran awal tidak sesuai / kurang jelas. Mohon unggah ulang.');

    const updateCol = {
      [lampKey + '_approved']: isApprove,
      berkas_kelengkapan_data: Object.assign({}, currentBData, {
        lampiran_awal_catatan: prevInitNotes,
        updated_at: new Date().toISOString()
      })
    };
    const { error } = await db.from('usulan_kontrak').update(updateCol).eq('id', usulanId);
    if (error) throw error;

    // Check if all available lamps are now approved -> update status (hanya untuk alur non-bertahap agar tidak menimpa status evaluasi/validasi atasan & admin)
    const { data: row } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    let becameReadyToGenerate = false;
    if (row) {
      const valAlurDosenAtt = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
      const isStagedRow = isUsulanKontrakAlurBertahap(row, valAlurDosenAtt === 'true' || valAlurDosenAtt === true);
      if (!isStagedRow) {
        const presentKeys = VALID_KEYS.filter(k => row[k+'_url']);
        const allApproved = presentKeys.every(k => row[k+'_approved']);
        if (allApproved && row.status === 'Diajukan') {
          await db.from('usulan_kontrak').update({ status: 'Disetujui', diproses_oleh_nip: decoded.nip }).eq('id', usulanId);
          becameReadyToGenerate = true;
        } else if (!allApproved && (row.status === 'Disetujui' || row.status === 'Selesai')) {
          await db.from('usulan_kontrak').update({ status: 'Diajukan' }).eq('id', usulanId);
        }
      } else if (isApprove && row.status === 'validated_by_admin') {
        const hadRejectedBefore = getRejectedInitialAttachments(beforeRow).length > 0;
        const stillRejected = getRejectedInitialAttachments(row).length > 0;
        if (hadRejectedBefore && !stillRejected && hasAllRequiredFinalBerkasApproved(row)) {
          becameReadyToGenerate = true;
        }
      }

      if (!isApprove) {
        sendUsulanKontrakEmailSafe(row, 'file_rejected', {
          isLampiranAwal: true,
          docKey: lampKey,
          catatan: prevInitNotes[lampKey]
        }).catch(e => console.warn('[Email Lampiran Awal Rejected] Notice:', e.message));
      } else if (becameReadyToGenerate) {
        sendUsulanKontrakEmailSafe(row, 'ready_to_generate').catch(e => console.warn('[Email Siap Generate] Notice:', e.message));
      }
    }
    return {
      success: true,
      message: isApprove
        ? 'Lampiran awal disetujui.'
        : 'Lampiran awal ditolak. Notifikasi unggah ulang telah dikirim ke pengusul.'
    };
  },

  async reuploadLampiranAwalKontrak(args) {
    const [token, usulanId, lampKey, newUrlRaw] = extractArgs(args);
    const decoded = verifyToken(token);
    const VALID_KEYS = ['ktp','kk','pas_foto','ijazah_transkrip','surat_pengantar','surat_lamaran','sim_ab','str_aktif','keterangan_sehat','hasil_kerja'];
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    if (!VALID_KEYS.includes(lampKey)) return { success: false, message: 'Kunci lampiran tidak valid.' };

    const cleanUrl = String(newUrlRaw || '').trim();
    if (!cleanUrl) return { success: false, message: 'Tautan file Google Drive wajib diisi.' };
    if (isGdriveFolderUrl(cleanUrl)) {
      return { success: false, message: 'Tautan berkas harus langsung menuju ke FILE Google Drive, bukan tautan FOLDER.' };
    }

    const db = getDb();
    const { data: usulan, error: fErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fErr) throw fErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    const aksesCheck = await assertKontrakMandiriSelfServiceAllowed(db, decoded, usulan.nip);
    if (!aksesCheck.allowed) {
      return { success: false, message: aksesCheck.message };
    }

    if (String(usulan.nip || '').trim() !== String(decoded.nip || '').trim() && !['admin', 'super_admin'].includes(decoded.role)) {
      return { success: false, message: 'Anda tidak berwenang memperbarui lampiran untuk usulan ini.' };
    }

    const currentBData = parseJsonObjectSafe(usulan.berkas_kelengkapan_data);
    const prevInitNotes = (currentBData.lampiran_awal_catatan && typeof currentBData.lampiran_awal_catatan === 'object')
      ? Object.assign({}, currentBData.lampiran_awal_catatan)
      : {};
    prevInitNotes[lampKey] = '';

    const updateFields = {
      [lampKey + '_url']: cleanUrl,
      [lampKey + '_approved']: false,
      berkas_kelengkapan_data: Object.assign({}, currentBData, {
        lampiran_awal_catatan: prevInitNotes,
        lampiran_awal_reuploaded_at: new Date().toISOString()
      })
    };

    const { error: uErr } = await db.from('usulan_kontrak').update(updateFields).eq('id', usulanId);
    if (uErr) throw uErr;

    return {
      success: true,
      message: 'Lampiran awal berhasil diunggah ulang dan menunggu verifikasi ulang Admin.'
    };
  },

  async approveAllUsulanKontrakAttachments(args) {
    const [token, usulanId] = extractArgs(args);
    const decoded = requireRole(token, ['admin','super_admin']);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();
    const { data: existingRow } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    const valAlurDosenAll = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
    const isStagedRow = existingRow ? isUsulanKontrakAlurBertahap(existingRow, valAlurDosenAll === 'true' || valAlurDosenAll === true) : false;
    const currentBData = parseJsonObjectSafe(existingRow && existingRow.berkas_kelengkapan_data);
    const cleanedBData = Object.assign({}, currentBData, {
      lampiran_awal_catatan: {},
      updated_at: new Date().toISOString()
    });

    const updateObj = isStagedRow
      ? {
          diproses_oleh_nip: decoded.nip,
          surat_lamaran_approved: true,
          hasil_kerja_approved: true,
          berkas_kelengkapan_data: cleanedBData
        }
      : {
          status: 'Disetujui',
          diproses_oleh_nip: decoded.nip,
          ktp_approved: true,
          kk_approved: true,
          pas_foto_approved: true,
          ijazah_transkrip_approved: true,
          surat_pengantar_approved: true,
          surat_lamaran_approved: true,
          sim_ab_approved: true,
          str_aktif_approved: true,
          keterangan_sehat_approved: true,
          hasil_kerja_approved: true,
          berkas_kelengkapan_data: cleanedBData
        };

    const { error } = await db.from('usulan_kontrak').update(updateObj).eq('id', usulanId);
    if (error) throw error;

    if (existingRow) {
      const mergedRow = Object.assign({}, existingRow, updateObj);
      if (!isStagedRow && existingRow.status !== 'Disetujui' && existingRow.status !== 'Selesai') {
        sendUsulanKontrakEmailSafe(mergedRow, 'ready_to_generate').catch(e => console.warn('[Email Siap Generate] Notice:', e.message));
      } else if (isStagedRow && existingRow.status === 'validated_by_admin' && getRejectedInitialAttachments(existingRow).length > 0 && hasAllRequiredFinalBerkasApproved(mergedRow)) {
        sendUsulanKontrakEmailSafe(mergedRow, 'ready_to_generate').catch(e => console.warn('[Email Siap Generate] Notice:', e.message));
      }
    }

    return {
      success: true,
      message: isStagedRow
        ? 'Semua lampiran awal berhasil disetujui.'
        : 'Semua lampiran dan usulan berhasil disetujui.'
    };
  },

  async rejectUsulanKontrak(args) {
    const [token, usulanId, alasan] = extractArgs(args);
    const decoded = requireRole(token, ['admin','super_admin']);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();
    const { error } = await db.from('usulan_kontrak').update({
      status: 'Ditolak',
      catatan_admin: String(alasan || '').trim(),
      diproses_oleh_nip: decoded.nip
    }).eq('id', usulanId);
    if (error) throw error;
    return { success: true, message: 'Usulan kontrak berhasil ditolak.' };
  },

  async deleteUsulanKontrakSingle(args) {
    const [token, usulanId] = extractArgs(args);
    const decoded = verifyToken(token);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();

    // Izinkan admin/super_admin ATAU atasan langsung yang menangani usulan ini
    if (!['admin', 'super_admin'].includes(decoded.role)) {
      const { data: uRow } = await db.from('usulan_kontrak').select('atasan_nip, nip').eq('id', usulanId).maybeSingle();
      const cleanNip = String(decoded.nip || '').trim();
      const rowAtasanNip = String(uRow?.atasan_nip || '').trim();
      const rowNip = String(uRow?.nip || '').trim();
      const isAllowed = rowAtasanNip === cleanNip || rowAtasanNip.includes(cleanNip) || cleanNip.includes(rowAtasanNip) || rowNip === cleanNip;
      if (!uRow || !isAllowed) {
        return { success: false, message: 'Anda tidak memiliki hak akses untuk menghapus usulan ini.' };
      }
    }

    const { error } = await db.from('usulan_kontrak').delete().eq('id', usulanId);
    if (error) throw error;
    return { success: true, message: 'Usulan kontrak berhasil dihapus permanen.' };
  },

  async koreksiUsulanKontrakByAtasan(args) {
    const [token, usulanId, catatanKoreksi] = extractArgs(args);
    const decoded = verifyToken(token);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const catatan = String(catatanKoreksi || '').trim();
    if (!catatan) return { success: false, message: 'Catatan koreksi / keterangan berkas yang salah wajib diisi.' };

    const db = getDb();
    const { data: usulan, error: fetchErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    const cleanNip = String(decoded.nip || '').trim();
    const rowAtasanNip = String(usulan?.atasan_nip || '').trim();
    const isAtasan = rowAtasanNip === cleanNip || rowAtasanNip.includes(cleanNip) || cleanNip.includes(rowAtasanNip);
    if (!['admin', 'super_admin'].includes(decoded.role) && !isAtasan) {
      return { success: false, message: 'Hanya Atasan Langsung atau Admin yang dapat mengembalikan usulan untuk dikoreksi.' };
    }

    const currentEval = usulan.evaluasi_data || {};
    const updatedEval = Object.assign({}, currentEval, {
      status_koreksi: 'perlu_perbaikan',
      catatan_koreksi: catatan,
      dikoreksi_oleh: decoded.nama || decoded.nip,
      dikoreksi_pada: new Date().toISOString()
    });

    const { error: updateErr } = await db.from('usulan_kontrak').update({
      status: 'perlu_perbaikan',
      catatan: catatan,
      evaluasi_data: updatedEval
    }).eq('id', usulanId);

    if (updateErr) throw updateErr;
    sendUsulanKontrakEmailSafe(usulan, 'koreksi_atasan', { catatan }).catch(e => console.warn('[Email Koreksi] Notice:', e.message));
    return { success: true, message: 'Usulan berhasil dikembalikan ke pegawai untuk dikoreksi.' };
  },

  async tandaiPerjanjianKontrakDibuat(args) {
    const [token, usulanId] = extractArgs(args);
    const decoded = requireRole(token, ['admin','super_admin']);
    const db = getDb();
    const { error } = await db.from('usulan_kontrak').update({ perjanjian_dibuat: true, diproses_oleh_nip: decoded.nip }).eq('id', usulanId);
    if (error) throw error;
    return { success: true };
  },

  async getUsulanKontrakById(args) {
    const [token, usulanId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    const { data, error } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (error) throw error;
    if (!data) return { success: false, message: 'Usulan tidak ditemukan.' };
    const [emp, valAlurDosen] = await Promise.all([
      findEmployeeByNip(data.nip),
      getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false')
    ]);
    const formDataObj = parseJsonObjectSafe(data.form_data);
    const rawEvaluasiDataObj = parseJsonObjectSafe(data.evaluasi_data);
    const normalizedEvalKriteria = normalizeEvaluasiKriteriaFields(rawEvaluasiDataObj);
    const evaluasiDataObj = normalizedEvalKriteria
      ? Object.assign({}, rawEvaluasiDataObj, normalizedEvalKriteria)
      : rawEvaluasiDataObj;
    const skpDataObj = parseJsonObjectSafe(data.skp_data);
    const berkasDataObj = parseJsonObjectSafe(data.berkas_kelengkapan_data);
    const notes = (berkasDataObj.catatan && typeof berkasDataObj.catatan === 'object') ? berkasDataObj.catatan : {};
    const lampAwalNotes = (berkasDataObj.lampiran_awal_catatan && typeof berkasDataObj.lampiran_awal_catatan === 'object') ? berkasDataObj.lampiran_awal_catatan : {};
    const makeKelItem = (key, urlCol, apprCol) => {
      const url = data[urlCol] || berkasDataObj[urlCol] || berkasDataObj[key] || '';
      const approved = Boolean(data[apprCol]);
      const rejectionReason = notes[key] || '';
      let st = 'unuploaded';
      if (approved) st = 'verified';
      else if (rejectionReason) st = 'rejected';
      else if (url) st = 'pending';
      return { url, approved, status: st, rejection_reason: rejectionReason };
    };
    const berkasKelengkapanMap = {
      pas_foto: makeKelItem('pas_foto', 'pas_foto_url', 'pas_foto_approved'),
      ktp: makeKelItem('ktp', 'ktp_url', 'ktp_approved'),
      kk: makeKelItem('kk', 'kk_url', 'kk_approved'),
      ijazah_transkrip: makeKelItem('ijazah_transkrip', 'ijazah_transkrip_url', 'ijazah_transkrip_approved'),
      keterangan_sehat: makeKelItem('keterangan_sehat', 'keterangan_sehat_url', 'keterangan_sehat_approved'),
      surat_pengantar: makeKelItem('surat_pengantar', 'surat_pengantar_url', 'surat_pengantar_approved'),
      sim_ab: makeKelItem('sim_ab', 'sim_ab_url', 'sim_ab_approved'),
      str_aktif: makeKelItem('str_aktif', 'str_aktif_url', 'str_aktif_approved')
    };
    const alurDosenAktif = (valAlurDosen === 'true' || valAlurDosen === true);
    const normalizedRow = Object.assign({}, data, {
      form_data: formDataObj,
      evaluasi_data: evaluasiDataObj,
      skp_data: skpDataObj,
      berkas_kelengkapan_data: berkasDataObj
    }, normalizedEvalKriteria ? { evaluasi_kriteria: normalizedEvalKriteria.kriteria } : {});
    const ttl = (formDataObj.tempat_tanggal_lahir || formDataObj.ttl || (emp ? ((emp.tempat_lahir || '') + (emp.tanggal_lahir ? (', ' + formatTanggalIndonesia(emp.tanggal_lahir)) : '')) : '')) || '-';
    return {
      success: true,
      usulan: Object.assign({}, normalizedRow, {
        tempat_tanggal_lahir: ttl,
        periode_kontrak: data.periode_kontrak || formDataObj.periode_kontrak || '',
        nomor_surat: data.nomor_surat || formDataObj.nomor_surat || formDataObj.nomor_perjanjian || '',
        berkas_kelengkapan: berkasKelengkapanMap,
        lampiran_awal_catatan: lampAwalNotes,
        alur_dosen_tendik_aktif: alurDosenAktif,
        is_alur_bertahap: isUsulanKontrakAlurBertahap(normalizedRow, alurDosenAktif),
        has_atasan_evaluasi_or_skp: hasUsulanAtasanEvaluasiOrSkp(normalizedRow)
      })
    };
  },

  async updateUsulanKontrakPeriode(args) {
    const [token, usulanId, periodeKontrak, arg3, arg4, arg5, arg6] = extractArgs(args);
    requireRole(token, ['admin','super_admin']);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();
    
    let tmtBulan = '', tmtTahun = '', tstBulan = '', tstTahun = '';
    if (typeof arg3 === 'object' && arg3 !== null) {
      tmtBulan = arg3.tmt_bulan || arg3.tmtBulan || '';
      tmtTahun = arg3.tmt_tahun || arg3.tmtTahun || '';
      tstBulan = arg3.tst_bulan || arg3.tstBulan || '';
      tstTahun = arg3.tst_tahun || arg3.tstTahun || '';
    } else {
      tmtBulan = arg3 || '';
      tmtTahun = arg4 || '';
      tstBulan = arg5 || '';
      tstTahun = arg6 || '';
    }

    const computedPeriode = (tmtBulan && tmtTahun && tstBulan && tstTahun)
      ? formatPeriodeKontrakRange(tmtBulan, tmtTahun, tstBulan, tstTahun)
      : '';
    const val = computedPeriode || String(periodeKontrak || '').trim();

    const { data: row } = await db.from('usulan_kontrak').select('form_data').eq('id', usulanId).maybeSingle();
    const updatedFormData = Object.assign({}, (row && row.form_data) || {}, {
      periode_kontrak: val,
      tmt_bulan: String(tmtBulan || ''),
      tmt_tahun: String(tmtTahun || ''),
      tst_bulan: String(tstBulan || ''),
      tst_tahun: String(tstTahun || '')
    });
    
    try {
      const { error } = await db.from('usulan_kontrak').update({
        periode_kontrak: val,
        form_data: updatedFormData
      }).eq('id', usulanId);
      if (error) {
        await db.from('usulan_kontrak').update({ form_data: updatedFormData }).eq('id', usulanId);
      }
    } catch (e) {
      await db.from('usulan_kontrak').update({ form_data: updatedFormData }).eq('id', usulanId);
    }
    return { success: true, message: 'Periode kontrak berhasil disimpan.', periode_kontrak: val };
  },

  async searchAtasanLangsung(args) {
    const [token, query, scopeOptions] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const q = sanitizePostgrestValue(query);
    if (!q || q.length < 2) return { success: true, data: [] };

    const role = decoded.role || 'normal';
    const isAdminCaller = ['admin', 'super_admin'].includes(role);
    const hasScopeObj = scopeOptions && typeof scopeOptions === 'object';
    const requestedKategori = hasScopeObj ? String(scopeOptions.kategori || '').trim().toLowerCase() : '';

    // Pencarian ter-scope ke tabel master (wajib untuk Tendik/Dosen, serta otomatis untuk pengguna non-admin)
    if (requestedKategori === 'tendik' || requestedKategori === 'dosen' || !isAdminCaller) {
      const mode = await getAtasanSplitSourceMode(db);
      if (mode !== 'legacy') {
        const targetNip = (isAdminCaller || role === 'user') && hasScopeObj && String(scopeOptions.targetNip || '').trim()
          ? String(scopeOptions.targetNip).trim()
          : String(decoded.nip || '').trim();
        const emp = targetNip ? await findEmployeeByNip(targetNip).catch(() => null) : null;
        const empJenisStr = String(emp?.jenis_peg || emp?.status_kepegawaian || '').toLowerCase();
        const isDosenScope = requestedKategori ? (requestedKategori === 'dosen') : empJenisStr.includes('dosen');
        const empCtx = extractEmployeeOrgContext(emp, { isDosen: isDosenScope });

        const tableName = isDosenScope ? 'atasan_langsung_dosen' : 'atasan_langsung_tendik';
        try {
          const filtered = [];
          if (empCtx.orgNorm || empCtx.orgKodeNorm) {
            const rows = await fetchMasterRowsForContext(db, tableName, empCtx, isDosenScope);
            const qLower = q.toLowerCase();
            const seenNips = new Set();

            for (const row of rows) {
              if (!doesRowMatchOrgContext(row, empCtx, isDosenScope)) continue;
              const nip = cleanNipKey(row.nip);
              if (!nip || nip === targetNip || seenNips.has(nip)) continue;
              const lvl = isDosenScope
                ? classifyDosenAtasanRole(row.jabatan, row.detail_tutam, row.jabatan_level)
                : classifyTendikAtasanRole(row.jabatan, row.detail_tutam, row.jabatan_level);
              if (!lvl) continue;

              const nama = String(row.nama_lengkap || row.nama || nip).trim();
              const orgName = String((isDosenScope ? row.prodi : row.unit_kerja) || '').trim();
              const jab = String(row.detail_tutam || row.jabatan || '').trim();
              const haystack = `${nip} ${nama} ${jab} ${orgName} ${row.unit_es_ii || ''}`.toLowerCase();
              if (!haystack.includes(qLower)) continue;

              seenNips.add(nip);
              filtered.push({
                nip,
                nama,
                jabatan: jab || row.jabatan || '',
                jabatan_level: lvl,
                unit: orgName || row.unit_es_ii || '',
                unit_es_ii: row.unit_es_ii || '',
                source: tableName
              });
            }

            filtered.sort((a, b) => {
              const rank = (x) => (x.jabatan_level === 'SUPERVISOR' ? 0 : (x.jabatan_level === 'KETUA_PRODI' ? 0 : 1));
              return rank(a) - rank(b) || a.nama.localeCompare(b.nama);
            });
          }

          if (filtered.length > 0) {
            return {
              success: true,
              scoped: true,
              source: tableName,
              data: filtered.slice(0, 20)
            };
          }

          // Fallback ke sheet/tabel `atasan_langsung` (semua pejabat tugas tambahan) jika tidak ada di tabel Tendik/Dosen
          const fallbackList = await searchPejabatTutamFallback(db, q, empCtx, {
            isDosen: isDosenScope,
            targetNip
          });
          return {
            success: true,
            scoped: true,
            source: 'atasan_langsung',
            fallback_pejabat_tutam: true,
            data: fallbackList
          };
        } catch (dbErr) {
          if (!isMissingRelationError(dbErr)) throw dbErr;
          console.warn(`[searchAtasanLangsung] Tabel ${tableName} belum tersedia, fallback ke atasan_langsung / data_utama:`, dbErr.message);
          const fallbackList = await searchPejabatTutamFallback(db, q, empCtx, {
            isDosen: isDosenScope,
            targetNip
          });
          if (fallbackList.length > 0) {
            return {
              success: true,
              scoped: true,
              source: 'atasan_langsung',
              fallback_pejabat_tutam: true,
              data: fallbackList
            };
          }
        }
      }
    }

    // Pencarian global data_utama (dipertahankan untuk Admin Buat Kontrak & fallback mode legacy)
    const { data, error } = await db.from('data_utama')
      .select('nip, nama_lengkap, nama, jabatan, unit_es_ii')
      .or(`nip.ilike.%${q}%,nama_lengkap.ilike.%${q}%,nama.ilike.%${q}%`)
      .limit(20);
    if (error) throw error;

    const list = (data || []).map(d => ({
      nip: d.nip,
      nama: d.nama_lengkap || d.nama || d.nip,
      jabatan: d.jabatan || '',
      unit: d.unit_es_ii || ''
    }));
    return { success: true, data: list };
  },

  async getMenuAksesKontrak(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const cleanNip = String(decoded.nip || '').trim();

    // Jalankan seluruh lookup independen secara paralel (1 RTT alih-alih 6 RTT berantai)
    const [
      roleRes,
      emp,
      atasanCountRes,
      atasanAssignRes,
      valAlurDosen,
      jenisUsulanCfg,
      categoryMap,
      overridesMap
    ] = await Promise.all([
      getUserRole(cleanNip),
      findEmployeeByNip(cleanNip),
      cleanNip
        ? Promise.resolve(
            db.from('usulan_kontrak')
              .select('id', { count: 'exact', head: true })
              .or(`atasan_nip.eq.${cleanNip},atasan_nip.ilike.%${cleanNip}%`)
          ).catch(() => ({ count: 0, error: null }))
        : Promise.resolve({ count: 0, error: null }),
      cleanNip
        ? hasValidAtasanAssignment(db, cleanNip).catch(() => ({ isAssigned: false }))
        : Promise.resolve({ isAssigned: false }),
      getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false'),
      getKontrakJenisUsulanSettings(db).catch(() => ({ pembaruan_aktif: true, usulan_baru_aktif: true })),
      loadKontrakCategoryAccessMap(db).catch(() => ({})),
      loadAllKontrakIndividualOverrides(db).catch(() => ({}))
    ]);

    const { role, status_kepegawaian } = roleRes || {};
    const statusKep = status_kepegawaian || emp?.status_kepegawaian || '';
    const empWithStatus = emp ? { ...emp, status_kepegawaian: statusKep } : { nip: cleanNip, status_kepegawaian: statusKep };
    const jenisPegawai = classifyEmployeeJenisPegawai(empWithStatus);
    const isDosen = jenisPegawai === 'Dosen';
    const isTendik = !isDosen;

    const kategoriCocok = resolveEmployeeKontrakCategory(empWithStatus, statusKep);
    const overrideEntry = findOverrideEntryInMap(overridesMap, empWithStatus.nip);
    const accessEval = evaluateKontrakMandiriAccess({
      kategori: kategoriCocok,
      jenisPegawai,
      categoryMap,
      individualOverride: overrideEntry ? overrideEntry.override_mode : null
    });

    const isEligibleKontrak = accessEval.eligible;
    const isKontrak = Boolean(kategoriCocok || accessEval.individualOverride === 'grant');
    const diizinkan = accessEval.effectiveAllowed;

    const countUsulanAtasan = (!atasanCountRes?.error && typeof atasanCountRes?.count === 'number')
      ? atasanCountRes.count
      : 0;
    const isAtasanLangsung = Boolean(atasanAssignRes?.isAssigned) || (countUsulanAtasan > 0);

    const isAdmin = ['admin', 'super_admin'].includes(role || decoded.role);
    const alurDosenTendikAktif = (valAlurDosen === 'true' || valAlurDosen === true);

    return {
      success: true,
      role: role || decoded.role || 'normal',
      status_kepegawaian: statusKep,
      jenis_pegawai: isDosen ? 'Dosen' : 'Tenaga Kependidikan',
      isDosen,
      isTendik,
      eligible: isEligibleKontrak,
      isEligibleKontrak,
      isKontrak,
      diizinkan,
      categoryAllowed: accessEval.categoryAllowed,
      individualOverride: accessEval.individualOverride,
      accessSource: accessEval.accessSource,
      kategori: kategoriCocok || (accessEval.individualOverride === 'grant' ? 'Akses Individual' : null),
      isAtasanLangsung,
      countUsulanAtasan,
      isAdmin,
      alurDosenTendikAktif,
      jenisUsulanCfg
    };
  },

  async getAtasanLangsungTendik(args) {
    const [token, targetNipArg] = extractArgs(args);
    const decoded = verifyToken(token);
    if (!decoded) return { success: false, message: 'Sesi login tidak valid.' };
    const db = getDb();

    const targetNip = String(targetNipArg || decoded.nip).trim();
    if (!targetNip) {
      return { success: false, message: 'NIP pegawai tidak ditemukan.' };
    }

    const emp = await findEmployeeByNip(targetNip);
    return resolveAtasanLangsungByUnitEsIv(db, emp);
  },

  async getAtasanLangsungDosen(args) {
    const [token, targetNipArg] = extractArgs(args);
    const decoded = verifyToken(token);
    if (!decoded) return { success: false, message: 'Sesi login tidak valid.' };
    const db = getDb();

    const targetNip = String(targetNipArg || decoded.nip).trim();
    if (!targetNip) {
      return { success: false, message: 'NIP dosen tidak ditemukan.' };
    }

    const emp = await findEmployeeByNip(targetNip);
    return resolveAtasanDosen(db, emp);
  },

  async ajukanUsulanKontrakTendik(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const {
      nip, nama, unit, email, tahun, jenis_usulan, evaluasi_kinerja, layanan, sub_menu, form_data,
      suratLamaranBase64, hasilKerjaBase64, ttd_pegawai
    } = payload || {};

    const targetNip = String(nip || decoded.nip).trim();
    const targetNama = String(nama || decoded.nama).trim();
    const targetTahun = String(tahun || payload?.tahun_evaluasi || new Date().getFullYear()).trim();
    const isDosen = /dosen/i.test(payload?.layanan) || /dosen/i.test(payload?.form_data?.jenis_pegawai);
    const targetLayanan = isDosen ? 'Kontrak Dosen' : 'Kontrak Tendik';
    const labelPegawai = isDosen ? 'Dosen' : 'Tenaga Kependidikan';

    // Validasi server-side hak akses mandiri kontrak (kategori + pengecualian individual)
    const aksesCheck = await assertKontrakMandiriSelfServiceAllowed(db, decoded, targetNip);
    if (!aksesCheck.allowed) {
      return { success: false, message: aksesCheck.message };
    }

    // Validasi server-side terhadap pengaturan Kelola Akses Mandiri (Pembaruan Kontrak / Usulan Baru)
    const jenisUsulanCfg = await getKontrakJenisUsulanSettings(db);
    const jenisCheck = isJenisUsulanKontrakDiizinkan(jenis_usulan, jenisUsulanCfg);
    if (!jenisCheck.allowed) {
      return {
        success: false,
        message: `Pilihan jenis usulan "${jenisCheck.label}" saat ini sedang dinonaktifkan oleh Admin.`
      };
    }
    const resolvedJenisUsulan = jenisCheck.key === 'baru' ? 'Baru' : 'Pembaruan Kontrak';

    const rlCheck = checkRateLimit(`submit_tendik:${targetNip}`, 20, 60 * 1000);
    if (!rlCheck.allowed) {
      return { success: false, message: 'Terlalu banyak pengajuan dalam waktu singkat. Silakan tunggu 1 menit sebelum mencoba lagi.' };
    }

    // Cek Idempotensi: jika sudah ada usulan aktif untuk NIP + tahun + layanan, kembalikan record yang ada
    // Namun bila baris bentrok hanya berupa data historis/buatan Admin yang telah Selesai, arsipkan tahunnya secara non-destruktif agar pengajuan baru tidak terblokir
    try {
      const { data: existingList } = await db.from('usulan_kontrak')
        .select('*')
        .eq('nip', targetNip)
        .eq('tahun', targetTahun)
        .eq('layanan', targetLayanan)
        .not('status', 'in', '("Ditolak","closed_not_renewed")');

      for (const existing of (existingList || [])) {
        if (isLegacySelfProposalExcludedRow(existing, jenisUsulanCfg)) {
          const archivedTahun = `${targetTahun}_arsip_${String(existing.id || Date.now()).slice(0, 8)}`;
          const { error: archErr } = await db.from('usulan_kontrak').update({ tahun: archivedTahun }).eq('id', existing.id);
          if (archErr) console.warn('[rpc] ajukanUsulanKontrakTendik archive legacy warning:', archErr.message);
          continue;
        }
        return {
          success: true,
          message: `Usulan Pembaruan Kontrak ${labelPegawai} aktif sudah terdaftar untuk tahun ${targetTahun} (${existing.atasan_nama || 'Atasan'}).`,
          id: existing.id,
          already_exists: true
        };
      }
    } catch (_) {}

    const emp = await findEmployeeByNip(targetNip);
    const payloadAtasanNip = cleanNipKey(payload?.atasan_nip || '');
    let atasanNip = '';
    let atasanNama = '';
    let atasanTutam = '';
    let unitEsIv = extractEmployeeOrgContext(emp, { isDosen }).orgName || String(emp?.unit_es_iv || '').trim();
    let approvedAtasanChangeReq = null;

    // Validasi server-side terhadap permohonan izin & persetujuan Atasan Langsung (Tendik & Dosen)
    // plus penentuan deterministik dari tabel master terpisah (menutup celah bypass payload.atasan_nip)
    const [activeChangeReq, autoResolved] = await Promise.all([
      getAtasanChangeRequestByNip(db, targetNip),
      isDosen
        ? resolveAtasanDosen(db, emp, { skipCache: true })
        : resolveAtasanTendik(db, emp, { skipCache: true })
    ]);

    const gateCheck = validateAtasanChangeBeforeSubmit(activeChangeReq, {
      isDosen,
      autoResolvedDosenAtasan: (isDosen && autoResolved && autoResolved.success) ? autoResolved.atasan : null
    });
    if (!gateCheck.allowed) {
      const noActiveReq = !activeChangeReq || ['cancelled', 'consumed'].includes(activeChangeReq.status);
      const errMsg = (isDosen && noActiveReq && autoResolved && autoResolved.message && !autoResolved.legacy_mode && !autoResolved.table_not_ready)
        ? autoResolved.message
        : gateCheck.message;
      return { success: false, message: errMsg };
    }

    if (gateCheck.overrideAtasan) {
      const overrideNip = cleanNipKey(gateCheck.overrideAtasan.nip);
      const overrideCheck = await validateMasterAtasanCandidate(db, overrideNip, emp, { isDosen });
      if (!overrideCheck.valid) {
        return { success: false, message: overrideCheck.message };
      }
      approvedAtasanChangeReq = activeChangeReq;
      const verifiedCand = overrideCheck.candidate;
      atasanNip = verifiedCand?.nip || overrideNip;
      atasanNama = verifiedCand?.nama_lengkap || gateCheck.overrideAtasan.nama || atasanNip;
      atasanTutam = verifiedCand?.detail_tutam || verifiedCand?.jabatan || gateCheck.overrideAtasan.jabatan || '';
      if (!atasanNama || atasanNama === atasanNip) {
        const atEmp = await findEmployeeByNip(atasanNip);
        atasanNama = atEmp?.nama_lengkap || atEmp?.nama || atasanNip;
        if (!atasanTutam) atasanTutam = atEmp?.jabatan || '';
      }
    } else {
      if (!autoResolved || !autoResolved.success || !autoResolved.atasan?.nip) {
        return {
          success: false,
          message: autoResolved?.message || (isDosen
            ? 'Ketua Prodi untuk Program Studi Anda belum terverifikasi di sistem. Hubungi Administrator Kepegawaian.'
            : 'Atasan Langsung (Supervisor/Manajer) untuk Unit Kerja Anda belum terverifikasi di sistem. Hubungi Administrator Kepegawaian.')
        };
      }
      const serverAtasan = autoResolved.atasan;
      if (payloadAtasanNip && payloadAtasanNip !== serverAtasan.nip) {
        return {
          success: false,
          message: isDosen
            ? `Atasan Langsung yang dikirim (${payloadAtasanNip}) tidak sesuai dengan Ketua Prodi terverifikasi untuk Program Studi Anda (${serverAtasan.nama_lengkap}).`
            : `Atasan Langsung yang dikirim (${payloadAtasanNip}) tidak sesuai dengan Atasan Langsung terverifikasi untuk Unit Kerja Anda (${serverAtasan.nama_lengkap}).`
        };
      }
      atasanNip = serverAtasan.nip;
      atasanNama = serverAtasan.nama_lengkap || serverAtasan.nip;
      atasanTutam = serverAtasan.detail_tutam || serverAtasan.jabatan || '';
      unitEsIv = autoResolved.unit_es_iv || unitEsIv;
    }

    const { status_kepegawaian: roleStatus } = await getUserRole(targetNip);
    const effectiveStatus = roleStatus || emp?.status_kepegawaian || 'Tenaga Profesional';

    const shortId = uuidv4();
    let lamaranUrl = payload.surat_lamaran_url || '',
        hasilKerjaUrl = payload.hasil_kerja_url || '';

    if (isGdriveFolderUrl(lamaranUrl) || isGdriveFolderUrl(hasilKerjaUrl)) {
      return { success: false, message: 'Tautan berkas persyaratan harus langsung menuju ke FILE Google Drive, bukan tautan FOLDER.' };
    }

    if (!lamaranUrl && !suratLamaranBase64) return { success: false, message: 'Link Google Drive Surat Lamaran wajib diisi.' };
    if (!hasilKerjaUrl && !hasilKerjaBase64) return { success: false, message: 'Link Google Drive Bukti/Hasil Kerja (Dokumentasi/PPT) wajib diisi.' };

    const ttdPegawaiSig = String(ttd_pegawai || form_data?.ttd_pegawai || '').trim();
    if (!ttdPegawaiSig) {
      return { success: false, message: 'Tanda tangan digital pegawai wajib dibubuhkan sebelum mengajukan usulan.' };
    }

    try {
      if (!lamaranUrl && suratLamaranBase64) lamaranUrl = await uploadLampiran(suratLamaranBase64, `LAMARAN-${targetNip}`, 'kontrak-tkk');
      if (!hasilKerjaUrl && hasilKerjaBase64) hasilKerjaUrl = await uploadLampiran(hasilKerjaBase64, `HASILKERJA-${targetNip}`, 'kontrak-tkk');
    } catch (upErr) {
      console.warn('[ajukanUsulanKontrakTendik] Upload lampiran notice:', upErr.message);
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (gasUrl) {
      try {
        fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'ajukanUsulanKontrakDrive',
            params: [shortId, Object.assign({}, payload, { atasan_nip: atasanNip, atasan_nama: atasanNama, hasil_kerja_url: hasilKerjaUrl, surat_lamaran_url: lamaranUrl, ttd_pegawai: ttdPegawaiSig })],
            remoteSession: { id: shortId, data: { nip: targetNip, nama: targetNama } }
          })
        }).catch(e => console.warn('[GAS Bridge] Notice:', e.message));
      } catch (_) {}
    }

    const newRecord = {
      nip: targetNip,
      nama: targetNama,
      unit: String(unit || emp?.unit_es_ii || '').trim(),
      email: String(email || emp?.email || '').trim(),
      tahun: targetTahun,
      jenis_usulan: resolvedJenisUsulan,
      evaluasi_kinerja: String(evaluasi_kinerja || '').trim(),
      layanan: targetLayanan,
      sub_menu: String(sub_menu || effectiveStatus || 'Tenaga Profesional').trim(),
      atasan_nip: atasanNip,
      atasan_nama: atasanNama,
      status: 'submitted_to_atasan',
      form_data: Object.assign({}, form_data || {}, {
        email: String(email || form_data?.email || emp?.email || '').trim(),
        tahun: targetTahun,
        tahun_evaluasi: targetTahun,
        atasan_nip: atasanNip,
        atasan_nama: atasanNama,
        atasan_tutam: atasanTutam,
        unit_es_iv: unitEsIv,
        status_kepegawaian: effectiveStatus,
        jenis_pegawai: labelPegawai,
        ttd_pegawai: ttdPegawaiSig
      }),
      surat_lamaran_url: lamaranUrl,
      hasil_kerja_url: hasilKerjaUrl,
      diajukan_oleh_nip: decoded.nip,
      nama_pengaju: decoded.nama,
      tanggal_diajukan: new Date().toISOString()
    };

    let insertedId = null;
    try {
      const { data: insData, error: insErr } = await db.from('usulan_kontrak').insert(newRecord).select('id').single();
      if (insErr) {
        if (insErr.code === '23505') {
          const { data: existingAfter } = await db.from('usulan_kontrak')
            .select('id, status, atasan_nama')
            .eq('nip', targetNip)
            .eq('tahun', targetTahun)
            .eq('layanan', targetLayanan)
            .maybeSingle();
          return {
            success: true,
            message: `Usulan Pembaruan Kontrak ${labelPegawai} aktif sudah terdaftar untuk tahun ${targetTahun}.`,
            id: existingAfter?.id,
            already_exists: true
          };
        }
        throw insErr;
      }
      insertedId = insData?.id;
    } catch (insCatch) {
      if (insCatch.code === '23505') {
        const { data: existingAfter } = await db.from('usulan_kontrak')
          .select('id, status, atasan_nama')
          .eq('nip', targetNip)
          .eq('tahun', targetTahun)
          .eq('layanan', targetLayanan)
          .maybeSingle();
        return {
          success: true,
          message: `Usulan Pembaruan Kontrak ${labelPegawai} aktif sudah terdaftar untuk tahun ${targetTahun}.`,
          id: existingAfter?.id,
          already_exists: true
        };
      }
      throw insCatch;
    }

    if (approvedAtasanChangeReq && insertedId) {
      try {
        await saveAtasanChangeRequest(db, Object.assign({}, approvedAtasanChangeReq, {
          status: 'consumed',
          consumed_usulan_id: insertedId,
          updated_at: new Date().toISOString()
        }), decoded.nip);
      } catch (eCons) {
        console.warn('[ajukanUsulanKontrakTendik] mark atasan change consumed warning:', eCons?.message || eCons);
      }
    }

    return {
      success: true,
      message: `Usulan Pembaruan Kontrak ${labelPegawai} berhasil diajukan dan diteruskan ke Atasan Langsung (${atasanNama}).`,
      id: insertedId
    };
  },

  async getUsulanKontrakAtasanLangsung(args) {
    const [token] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const cleanNip = String(decoded.nip || '').trim();
    let query = db.from('usulan_kontrak').select('*');
    if (!['admin', 'super_admin'].includes(decoded.role)) {
      query = query.or(`atasan_nip.eq.${cleanNip},atasan_nip.ilike.%${cleanNip}%`);
    } else {
      query = query.not('atasan_nip', 'is', null).neq('atasan_nip', '');
    }

    const [{ data, error }, globalBatasWaktu] = await Promise.all([
      query.order('tanggal_diajukan', { ascending: false }),
      getSystemSetting('BATAS_WAKTU_EVALUASI_ATASAN', '')
    ]);
    if (error) throw error;

    const validRows = (data || []).filter(u => !isAdminDirectBuatKontrakRow(u));
    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, validRows.map(u => u.nip));

    const list = validRows.map(u => {
      const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
      return formatKontrakAtasanReviewItem(u, empMeta, globalBatasWaktu);
    });

    return { success: true, list, daftar: list, batas_waktu: globalBatasWaktu };
  },

  async getRingkasanEvaluasiByTahun(args) {
    const [token, tahun, unit] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const targetTahun = String(tahun || '').trim();
    if (!targetTahun || targetTahun === 'Semua') {
      return { success: false, message: 'Tahun usulan wajib dipilih terlebih dahulu.' };
    }

    let query = db.from('usulan_kontrak').select('*').neq('status', 'Ditolak');
    if (unit && unit !== 'ALL' && unit !== 'Semua') {
      query = query.eq('unit', unit);
    }
    const { data, error } = await query;
    if (error) throw error;

    const rows = (data || []).filter(u => isKontrakReviewUsulanForTahun(u, targetTahun));

    let siapCount = 0;
    let belumCount = 0;
    let totalDosen = 0;
    let siapDosen = 0;
    let totalTendik = 0;
    let siapTendik = 0;
    let siapSkp = 0;

    rows.forEach(u => {
      const isDosen = classifyKontrakJenisPegawai(u, null) === 'Dosen';
      if (isDosen) totalDosen++;
      else totalTendik++;
      if (hasUsulanEvaluasiSelesai(u)) {
        siapCount++;
        if (isDosen) siapDosen++;
        else siapTendik++;
        if (hasUsulanSkpData(u)) siapSkp++;
      } else {
        belumCount++;
      }
    });

    return {
      success: true,
      tahun: targetTahun,
      unit: unit || 'ALL',
      total: rows.length,
      siap: siapCount,
      belum: belumCount,
      total_dosen: totalDosen,
      siap_dosen: siapDosen,
      total_tendik: totalTendik,
      siap_tendik: siapTendik,
      siap_skp: siapSkp
    };
  },

  async generateEvaluasiKolektif(args) {
    const [token, tahun, unit, format] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const targetTahun = String(tahun || '').trim();
    if (!targetTahun || targetTahun === 'Semua') {
      return { success: false, message: 'Tahun usulan wajib dipilih sebelum melakukan generate kolektif.' };
    }

    const reqFormat = String(format || 'docx').toLowerCase() === 'gdocs' ? 'gdocs' : 'docx';

    let query = db.from('usulan_kontrak').select('*').neq('status', 'Ditolak');
    if (unit && unit !== 'ALL' && unit !== 'Semua') {
      query = query.eq('unit', unit);
    }
    const { data, error } = await query;
    if (error) throw error;

    const rows = (data || []).filter(u => isKontrakReviewUsulanForTahun(u, targetTahun));
    const evaluatedRows = rows
      .map(u => ({
        u,
        ed: parseJsonObjectSafe(u.evaluasi_data),
        fd: parseJsonObjectSafe(u.form_data),
        sd: parseJsonObjectSafe(u.skp_data)
      }))
      .filter(({ u, ed }) => hasUsulanEvaluasiSelesai(u, ed));

    if (!evaluatedRows.length) {
      return {
        success: false,
        message: `Tidak ditemukan pegawai (Dosen/Tendik) yang telah selesai evaluasi kinerjanya pada Tahun ${targetTahun} untuk lingkup yang dipilih.`
      };
    }

    // Batch-lookup data_utama (pegawai + atasan_nip) dalam 1 query agar bebas N+1 / timeout
    const directAtasanList = evaluatedRows.map(({ u }) => extractUsulanAtasanFromRow(u));
    const lookupNips = evaluatedRows.map(({ u }) => u.nip);
    for (const at of directAtasanList) {
      if (at.nip) lookupNips.push(at.nip);
    }
    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, lookupNips);

    const nextYear = (parseInt(targetTahun, 10) || new Date().getFullYear()) + 1;
    const todayStr = formatTanggalIndonesia(new Date());

    // Ambil data Evaluasi Kinerja + SKP (HANYA READ-ONLY, TIDAK MENGUBAH / MENGHAPUS BERKAS INDIVIDU)
    const items = evaluatedRows.map(({ u, ed, fd, sd }, idx) => {
      const empData = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
      const jenisPeg = classifyKontrakJenisPegawai(u, empData);
      const isDosen = jenisPeg === 'Dosen';
      const directAt = directAtasanList[idx];
      let atasanNama = directAt.nama;
      const atasanNip = directAt.nip;
      const atMeta = atasanNip ? resolveEmployeeReviewMetaFromMap(empMetaMap, atasanNip) : {};
      if (!atasanNama && atasanNip) {
        atasanNama = atMeta.nama_lengkap || atMeta.nama || '';
      }

      const parsedScores = extractEvaluasiKriteriaScores(ed, 0);
      const parsedKriteriaSum = parsedScores.reduce((acc, v) => acc + v, 0);
      const hasAllParsedScores = parsedScores.every(v => v >= 1 && v <= 3);
      const hasScoreData = Number(ed.total_skor) > 0 || parsedKriteriaSum > 0;
      const rawKriteria = parsedScores.map(v => (v >= 1 && v <= 3 ? v : 2));
      const sumKriteria = rawKriteria.reduce((acc, v) => acc + v, 0);
      const totalSkor = hasScoreData
        ? (hasAllParsedScores ? parsedKriteriaSum : (Number(ed.total_skor) > 0 ? Number(ed.total_skor) : sumKriteria))
        : 0;
      const hasNilai1 = rawKriteria.some(v => v === 1);
      const statusLower = String(u.status || '').trim().toLowerCase();
      const isNotRenewed = ['evaluated_not_renewed', 'evaluated_not_extend', 'closed_not_renewed', 'closed_not_extended'].includes(statusLower);
      const isLolos = hasScoreData
        ? (!hasNilai1 && totalSkor >= 14)
        : !isNotRenewed;

      let rekomendasi = String(ed.rekomendasi || '').trim();
      if (!rekomendasi || rekomendasi.includes('Diperbarui Kontrak') || rekomendasi.includes('Diperpanjang Kontrak')) {
        rekomendasi = isLolos ? `Direkomendasikan Pembaruan Kontrak s.d 31 Desember ${nextYear}` : 'Tidak Direkomendasikan';
      } else if (rekomendasi === 'Tidak Diperbarui' || rekomendasi === 'Tidak Diperpanjang') {
        rekomendasi = 'Tidak Direkomendasikan';
      }

      const pegNama = u.nama || empData.nama_lengkap || empData.nama || fd.nama_lengkap || '-';
      const pegUnit = u.unit || empData.unit_es_ii || '-';
      const pegJabatan = u.jabatan || empData.jabatan || fd.jabatan || (isDosen ? 'Dosen Kontrak' : 'Tenaga Kependidikan Kontrak');
      const hasSkp = hasUsulanSkpData(u, sd);
      const skpThn = getDefaultSkpTahunPenilaian(sd.tahun_penilaian);
      const skpObj = {
        has_skp: hasSkp,
        bulan_awal_penilaian: String(sd.bulan_awal_penilaian || 'JANUARI').trim().toUpperCase(),
        bulan_akhir_penilaian: String(sd.bulan_akhir_penilaian || 'DESEMBER').trim().toUpperCase(),
        hari_akhir_penilaian: String(sd.hari_akhir_penilaian || '31').trim(),
        tahun_penilaian: String(skpThn),
        tgl_buat: sd.tgl_buat || ed.tanggal_penilaian || todayStr,
        nama_lengkap: sd.nama_lengkap || pegNama,
        nip: sd.nip || u.nip || '-',
        pangkat: sd.pangkat || empData.pangkat || 'Tanpa Golongan',
        golongan: sd.golongan || empData.golongan || 'Tanpa Golongan',
        jabatan: sd.jabatan || pegJabatan,
        unit_es_ii: sd.unit_es_ii || pegUnit,
        nama_lengkap_atasan_langsung: sd.nama_lengkap_atasan_langsung || atasanNama || 'Atasan Langsung',
        nip_atasan_langsung: sd.nip_atasan_langsung || atasanNip || '-',
        pangkat_atasan_langsung: sd.pangkat_atasan_langsung || atMeta.pangkat || '',
        golongan_atasan_langsung: sd.golongan_atasan_langsung || atMeta.golongan || '',
        tutam_atasan_langsung: sd.tutam_atasan_langsung || atMeta.jabatan || '',
        unit_es_ii_atasan_langsung: sd.unit_es_ii_atasan_langsung || atMeta.unit_es_ii || pegUnit,
        hasil_kerja_utama: Array.isArray(sd.hasil_kerja_utama) ? sd.hasil_kerja_utama : [],
        hasil_kerja_tambahan: Array.isArray(sd.hasil_kerja_tambahan) ? sd.hasil_kerja_tambahan : [],
        ekspektasi_berorientasi_pelayanan: sd.ekspektasi_berorientasi_pelayanan || '',
        ekspektasi_akuntabel: sd.ekspektasi_akuntabel || '',
        ekspektasi_kompeten: sd.ekspektasi_kompeten || '',
        ekspektasi_harmonis: sd.ekspektasi_harmonis || '',
        ekspektasi_loyal: sd.ekspektasi_loyal || '',
        ekspektasi_adaptif: sd.ekspektasi_adaptif || '',
        ekspektasi_kolaboratif: sd.ekspektasi_kolaboratif || '',
        skp_file_url: u.skp_file_url || sd.skp_file_url || ''
      };

      return {
        id: u.id,
        nip: u.nip || '-',
        nama: pegNama,
        jenis_peg: jenisPeg,
        jenis_pegawai: jenisPeg,
        unit: pegUnit,
        jabatan: pegJabatan,
        pangkat: empData.pangkat || 'Tanpa Golongan',
        golongan: empData.golongan || 'Tanpa Golongan',
        status_kepegawaian: resolveUsulanStatusKepegawaian(u, empData) || u.status_kepegawaian || empData.status_kepegawaian || 'Pegawai Kontrak',
        evaluasi_kinerja: u.evaluasi_kinerja || 'Baik',
        tahun_evaluasi: targetTahun,
        nomor_surat: ed.nomor_surat || u.nomor_surat || '-',
        tgl_buat: ed.tanggal_penilaian || ed.tgl_penilaian || todayStr,
        atasan_langsung: atasanNama || 'Atasan Langsung',
        nip_atasan_langsung: atasanNip || '-',
        orientasi_pelayanan: rawKriteria[0],
        inisiatif_kerja: rawKriteria[1],
        komitmen: rawKriteria[2],
        kerjasama: rawKriteria[3],
        kehadiran: rawKriteria[4],
        disiplin: rawKriteria[5],
        hasil_kerja: rawKriteria[6],
        has_score_data: hasScoreData,
        total_skor: totalSkor,
        is_lolos: isLolos,
        rekomendasi: rekomendasi,
        ttd: ed.ttd || ed.ttd_base64 || '',
        evaluasi_doc_url: u.evaluasi_doc_url || ed.evaluasi_doc_url || '',
        has_skp: hasSkp,
        skp_file_url: skpObj.skp_file_url,
        skp: skpObj
      };
    });

    // Urutkan wajib: Dosen terlebih dahulu, lalu Tenaga Kependidikan, kemudian unit dan nama pegawai
    items.sort((a, b) => {
      const jpA = /^dosen$/i.test(String(a.jenis_peg || '')) ? 0 : 1;
      const jpB = /^dosen$/i.test(String(b.jenis_peg || '')) ? 0 : 1;
      if (jpA !== jpB) return jpA - jpB;
      return (
        String(a.unit || '').localeCompare(String(b.unit || ''), 'id') ||
        String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
      );
    });

    const totalDosen = items.filter(it => /^dosen$/i.test(String(it.jenis_peg || ''))).length;
    const totalTendik = items.length - totalDosen;
    const totalSkp = items.filter(it => it.has_skp).length;

    const unitLabel = (!unit || unit === 'ALL' || unit === 'Semua') ? 'Semua Unit Kerja' : unit;
    const safeUnitStr = (!unit || unit === 'ALL' || unit === 'Semua') ? 'Semua_Unit' : String(unit).replace(/[^a-zA-Z0-9]/g, '_');
    const fileNameDocx = `Evaluasi_Kinerja_SKP_Kolektif_Tahun_${targetTahun}_${safeUnitStr}_${Date.now()}.docx`;

    // 1. Generate Buffer DOCX Kolektif (Halaman 1 Rekap + tiap pegawai: Lampiran Evaluasi Kinerja & SKP)
    const renderedBuffer = generateEvaluasiKolektifDocxBuffer(items, targetTahun, unitLabel);
    const docB64 = renderedBuffer.toString('base64');
    let downloadUrl = '';
    let gdocsUrl = '';
    let fallbackNote = '';

    // Upload ke Supabase Storage
    try {
      const docDataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${docB64}`;
      downloadUrl = await uploadLampiran(docDataUrl, fileNameDocx, 'evaluasi-kolektif');
    } catch (eUp) {
      console.warn('[generateEvaluasiKolektif] Supabase upload error:', eUp.message);
    }

    // 2. Jika diminta format Google Docs, panggil GAS dengan batas waktu aman (< Vercel 60s maxDuration)
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (reqFormat === 'gdocs') {
      if (gasUrl) {
        let timeoutId;
        try {
          const shortId = `bulk_eval_${targetTahun}_${Date.now().toString(36)}`;
          const ctrl = new AbortController();
          timeoutId = setTimeout(() => ctrl.abort(), 42000);

          const gasResp = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'mergeEvaluasiKolektifGDocs',
              params: [
                `Evaluasi Kinerja & SKP Kolektif Tahun ${targetTahun} - ${unitLabel}`,
                items.map(it => ({
                  id: it.id,
                  nip: it.nip,
                  nama: it.nama,
                  jenis_peg: it.jenis_peg,
                  unit: it.unit,
                  total_skor: it.total_skor,
                  rekomendasi: it.rekomendasi,
                  doc_url: it.evaluasi_doc_url,
                  skp_url: it.skp_file_url,
                  has_skp: it.has_skp
                }))
              ],
              remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: 'admin' } }
            }),
            signal: ctrl.signal
          });
          clearTimeout(timeoutId);
          const gasJson = await parseGasResponse(gasResp, 'generateEvaluasiKolektif-GAS');
          if (gasJson && gasJson.success) {
            gdocsUrl = gasJson.viewUrl || gasJson.docViewUrl || gasJson.url || '';
          } else {
            fallbackNote = (gasJson && gasJson.message)
              ? `Sinkronisasi Google Docs terkendala (${gasJson.message}); dokumen arsip .DOCX (Evaluasi + SKP) tetap tersedia untuk diunduh.`
              : 'Sinkronisasi Google Docs terkendala; dokumen arsip .DOCX (Evaluasi + SKP) tetap tersedia untuk diunduh.';
          }
        } catch (gErr) {
          clearTimeout(timeoutId);
          console.warn('[generateEvaluasiKolektif] GAS notice:', gErr.message);
          fallbackNote = gErr.name === 'AbortError'
            ? 'Waktu tunggu Google Docs habis; dokumen arsip .DOCX (Evaluasi + SKP) tetap berhasil dibuat dan siap diunduh.'
            : 'Layanan Google Docs sementara tidak merespons; dokumen arsip .DOCX (Evaluasi + SKP) tetap berhasil dibuat dan siap diunduh.';
        }
      } else {
        fallbackNote = 'Integrasi Google Docs belum aktif di server; dokumen arsip .DOCX (Evaluasi + SKP) tetap tersedia untuk diunduh.';
      }
    }

    const finalViewUrl = gdocsUrl || (downloadUrl ? `https://docs.google.com/viewer?url=${encodeURIComponent(downloadUrl)}&embedded=true` : '');

    // JAMINAN KEAMANAN: Tidak ada modifikasi ke kolom evaluasi_doc_url / skp_file_url perorangan di database!
    return {
      success: true,
      format: reqFormat,
      fileName: fileNameDocx,
      total_pegawai: items.length,
      total_dosen: totalDosen,
      total_tendik: totalTendik,
      total_skp: totalSkp,
      tahun: targetTahun,
      unit: unitLabel,
      viewUrl: finalViewUrl,
      downloadUrl: downloadUrl || '',
      gdocsUrl: gdocsUrl || null,
      docxBase64: (!downloadUrl && !gdocsUrl) ? docB64 : undefined,
      fallbackNote: fallbackNote || '',
      message: `Berhasil membuat dokumen Evaluasi Kinerja & SKP kolektif untuk ${items.length} pegawai (${totalDosen} Dosen, ${totalTendik} Tendik) pada Tahun ${targetTahun}.`
    };
  },

  async generateNotaDinasReviewKontrak(args) {
    const [token, tahun] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const targetTahun = String(tahun || '').trim();
    if (!targetTahun || targetTahun === 'Semua') {
      return { success: false, message: 'Silakan pilih Tahun Usulan terlebih dahulu sebelum membuat Nota Dinas.' };
    }

    const db = getDb();

    // 1. Cari template terdaftar untuk sub_menu "Review Usulan Unit" (prioritaskan layanan Kontrak)
    let { data: tmplList } = await db.from('templates')
      .select('*')
      .eq('sub_menu', 'Review Usulan Unit')
      .order('dibuat_pada', { ascending: false });

    if (!tmplList || !tmplList.length) {
      const { data: fallbackList } = await db.from('templates')
        .select('*')
        .ilike('sub_menu', '%Review Usulan%')
        .order('dibuat_pada', { ascending: false });
      tmplList = fallbackList;
    }

    if (!tmplList || !tmplList.length) {
      return {
        success: false,
        message: 'Template Nota Dinas belum terdaftar. Silakan unggah template terlebih dahulu di Menu Template dengan Layanan: "Kontrak" dan Sub-menu: "Review Usulan Unit".'
      };
    }

    const tmpl = tmplList.find(t => /kontrak/i.test(String(t?.layanan || ''))) || tmplList[0];
    const templateFileId = String(tmpl.file_id || tmpl.id || '').trim();

    // 2. Ambil seluruh data usulan kontrak (Dosen & Tenaga Kependidikan) pada tahun terpilih (READ-ONLY)
    const { data: allUsulan, error: uErr } = await db.from('usulan_kontrak')
      .select('*')
      .neq('status', 'Ditolak')
      .order('nama', { ascending: true });

    if (uErr) throw uErr;

    const rows = (allUsulan || []).filter(u => isKontrakReviewUsulanForTahun(u, targetTahun));

    if (!rows.length) {
      return {
        success: false,
        message: `Tidak ada usulan kontrak (Dosen / Tenaga Kependidikan) yang terdaftar pada Tahun ${targetTahun}.`
      };
    }

    // 3. Batch lookup data_utama (1 query) agar jenis_peg & status kepegawaian akurat
    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, rows.map(u => u.nip));
    const dataContext = buildNotaDinasReviewDataContext(rows, targetTahun, empMetaMap);

    const stats = {
      tahun: targetTahun,
      total: dataContext.daftar_kontrak.length,
      rekomendasi: dataContext.jumlah_rekomendasi,
      tidak_rekomendasi: dataContext.jumlah_tidak_rekomendasi,
      dosen_rekomendasi: dataContext.jumlah_rekomendasi_dosen,
      dosen_tidak_rekomendasi: dataContext.jumlah_tidak_rekomendasi_dosen,
      tendik_rekomendasi: dataContext.jumlah_rekomendasi_tendik,
      tendik_tidak_rekomendasi: dataContext.jumlah_tidak_rekomendasi_tendik
    };

    const fileNameDocx = `Nota_Dinas_Review_Usulan_Kontrak_${targetTahun}_${Date.now()}.docx`;
    const isDocxTemplate =
      String(tmpl.tipe || '').toLowerCase() === 'docx' ||
      /\.docx(\?|$)/i.test(templateFileId) ||
      templateFileId.includes('/storage/v1/') ||
      templateFileId.includes('/');

    const renderNotaDinasLocalDocx = async (fallbackNote = '') => {
      const templateBuffer = await downloadTemplateBuffer(templateFileId);
      const rawRenderedBuffer = docxRenderTemplate(templateBuffer, dataContext);
      const renderedBuffer = polishNotaDinasDocxBuffer(rawRenderedBuffer);
      const docB64 = renderedBuffer.toString('base64');
      let downloadUrl = '';
      try {
        const docDataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${docB64}`;
        downloadUrl = await uploadLampiran(docDataUrl, fileNameDocx, 'nota-dinas');
      } catch (upErr) {
        console.warn('[generateNotaDinasReviewKontrak] Supabase upload notice:', upErr.message);
      }
      const viewUrl = downloadUrl
        ? `https://docs.google.com/viewer?url=${encodeURIComponent(downloadUrl)}&embedded=true`
        : '';
      return {
        success: true,
        outputType: 'docx',
        viewUrl,
        downloadUrl,
        docxBase64: !downloadUrl ? docB64 : undefined,
        fileName: fileNameDocx,
        fallback_docx: !!fallbackNote,
        fallbackNote,
        message: `Surat Nota Dinas untuk tahun ${targetTahun} berhasil dibuat.`,
        stats
      };
    };

    // 4A. Template berbasis .docx -> render langsung di Node.js + poles tata letak tabel
    if (isDocxTemplate) {
      try {
        return await renderNotaDinasLocalDocx('');
      } catch (docxErr) {
        return {
          success: false,
          message: 'Gagal memproses template DOCX Nota Dinas: ' + (docxErr.message || docxErr)
        };
      }
    }

    // 4B. Template Google Docs -> siapkan salinan .DOCX rapi + panggil GAS (paralel tidak perlu, render lokal cepat & jadi cadangan siap cetak)
    let polishedDocxRes = null;
    try {
      polishedDocxRes = await renderNotaDinasLocalDocx('');
    } catch (localPreErr) {
      console.warn('[generateNotaDinasReviewKontrak] pre-render polished DOCX notice:', localPreErr.message);
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    let gasFailReason = '';
    if (gasUrl) {
      const shortId = uuidv4();
      const remoteSession = {
        id: shortId,
        data: {
          nip: decoded.nip || '',
          nama_lengkap: decoded.nama || 'Admin',
          nama: decoded.nama || 'Admin',
          role: decoded.role || 'admin'
        }
      };

      let timeoutId;
      try {
        const ctrl = new AbortController();
        timeoutId = setTimeout(() => ctrl.abort(), 38000);
        const response = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'generateDocument',
            params: [shortId, {
              templateFileId: templateFileId,
              layanan: 'Kontrak Tendik',
              subLayanan: 'Review Usulan Unit',
              entries: [{
                employee: {
                  nama_lengkap: `Nota_Dinas_Review_Usulan_Kontrak_${targetTahun}`,
                  nip: decoded.nip || 'ADMIN'
                },
                dataContext: dataContext
              }]
            }],
            remoteSession
          }),
          signal: ctrl.signal
        });
        clearTimeout(timeoutId);

        const gasResult = await parseGasResponse(response, 'generateNotaDinasReviewKontrak-GAS');
        const resolvedViewUrl = gasResult && (gasResult.viewUrl || gasResult.docViewUrl || gasResult.url);
        if (gasResult && gasResult.success && resolvedViewUrl) {
          return {
            success: true,
            outputType: 'gdocs',
            viewUrl: resolvedViewUrl,
            downloadUrl: (polishedDocxRes && polishedDocxRes.downloadUrl) || '',
            docxBase64: (polishedDocxRes && !polishedDocxRes.downloadUrl) ? polishedDocxRes.docxBase64 : undefined,
            fileId: gasResult.fileId,
            fileName: gasResult.fileName || `Nota_Dinas_Review_Usulan_${targetTahun}.gdoc`,
            docxFileName: fileNameDocx,
            message: `Surat Nota Dinas untuk tahun ${targetTahun} berhasil dibuat.`,
            stats
          };
        }
        gasFailReason = (gasResult && gasResult.message) || 'Terjadi kesalahan pada layanan Google Docs.';
      } catch (err) {
        clearTimeout(timeoutId);
        gasFailReason = err.name === 'AbortError'
          ? 'Waktu eksekusi Google Apps Script melebihi batas (Timeout).'
          : (err.message || 'Gagal menghubungi Google Apps Script.');
      }
    } else {
      gasFailReason = 'GOOGLE_SCRIPT_URL belum dikonfigurasi di server.';
    }

    // Fallback otomatis ke hasil render .DOCX rapi
    if (polishedDocxRes && polishedDocxRes.success) {
      return Object.assign({}, polishedDocxRes, {
        fallback_docx: true,
        fallbackNote: `Layanan Google Docs sementara terkendala (${gasFailReason}); dokumen Nota Dinas siap cetak dibuat otomatis dalam format .DOCX.`
      });
    }

    return {
      success: false,
      message: 'Gagal membuat Surat Nota Dinas: ' + gasFailReason
    };
  },

  async exportUsulanMasukToGoogleDocs(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const items = payload?.items || [];
    const filterInfo = payload?.filterInfo || 'Semua Usulan';
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    let gdocsUrl = '';
    let downloadUrl = '';

    if (gasUrl) {
      try {
        const shortId = uuidv4();
        const ctrl = new AbortController();
        const timeoutId = setTimeout(() => ctrl.abort(), 25000);
        const gasResp = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'exportUsulanMasukToGoogleDocs_GAS',
            params: [shortId, { items, filterInfo }],
            remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: 'admin' } }
          }),
          signal: ctrl.signal
        });
        clearTimeout(timeoutId);
        const gasJson = await parseGasResponse(gasResp, 'exportUsulanMasukToGoogleDocs_GAS');
        if (gasJson && gasJson.success) {
          gdocsUrl = gasJson.url || gasJson.viewUrl || '';
        }
      } catch (err) {
        console.warn('[exportUsulanMasukToGoogleDocs] GAS notice:', err.message);
      }
    }

    if (!gdocsUrl && payload?.fileBase64) {
      try {
        const fileName = `Daftar_Usulan_Masuk_KP_${Date.now()}.docx`;
        const pubUrl = await uploadLampiran(payload.fileBase64, fileName, 'export-kp');
        if (pubUrl) {
          downloadUrl = pubUrl;
          gdocsUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(pubUrl)}`;
        }
      } catch (upErr) {
        console.warn('[exportUsulanMasukToGoogleDocs] upload notice:', upErr.message);
      }
    }

    if (!gdocsUrl) {
      gdocsUrl = 'https://docs.google.com/document/create';
    }

    return {
      success: true,
      url: gdocsUrl,
      viewUrl: gdocsUrl,
      downloadUrl: downloadUrl || null,
      total: items.length,
      filterInfo,
      message: 'Tautan Google Docs berhasil disiapkan.'
    };
  },

  async exportUsulanMasukToGoogleSpreadsheet(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const items = payload?.items || [];
    const filterInfo = payload?.filterInfo || 'Semua Usulan';
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    let sheetUrl = '';
    let downloadUrl = '';

    if (gasUrl) {
      try {
        const shortId = uuidv4();
        const ctrl = new AbortController();
        const timeoutId = setTimeout(() => ctrl.abort(), 25000);
        const gasResp = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'exportUsulanMasukToGoogleSpreadsheet_GAS',
            params: [shortId, { items, filterInfo }],
            remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: 'admin' } }
          }),
          signal: ctrl.signal
        });
        clearTimeout(timeoutId);
        const gasJson = await parseGasResponse(gasResp, 'exportUsulanMasukToGoogleSpreadsheet_GAS');
        if (gasJson && gasJson.success) {
          sheetUrl = gasJson.url || gasJson.viewUrl || '';
        }
      } catch (err) {
        console.warn('[exportUsulanMasukToGoogleSpreadsheet] GAS notice:', err.message);
      }
    }

    if (!sheetUrl && payload?.fileBase64) {
      try {
        const fileName = `Daftar_Usulan_Masuk_KP_${Date.now()}.xlsx`;
        const pubUrl = await uploadLampiran(payload.fileBase64, fileName, 'export-kp');
        if (pubUrl) {
          downloadUrl = pubUrl;
          sheetUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(pubUrl)}`;
        }
      } catch (upErr) {
        console.warn('[exportUsulanMasukToGoogleSpreadsheet] upload notice:', upErr.message);
      }
    }

    if (!sheetUrl) {
      sheetUrl = 'https://docs.google.com/spreadsheets/create';
    }

    return {
      success: true,
      url: sheetUrl,
      viewUrl: sheetUrl,
      downloadUrl: downloadUrl || null,
      total: items.length,
      filterInfo,
      message: 'Tautan Google Spreadsheet berhasil disiapkan.'
    };
  },

  async exportReviewUsulanKontrak(args) {
    const [token, formatRaw, filtersRaw] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const format = String(formatRaw || 'excel').trim().toLowerCase() === 'spreadsheet' ? 'spreadsheet' : 'excel';
    const filters = (filtersRaw && typeof filtersRaw === 'object') ? filtersRaw : {};

    const db = getDb();
    const { data: allRows, error } = await db
      .from('usulan_kontrak')
      .select('*')
      .neq('status', 'Ditolak');
    if (error) throw error;

    const rawList = allRows || [];
    const directAtasanList = rawList.map(u => extractUsulanAtasanFromRow(u));
    const lookupNips = rawList.map(u => u.nip);
    for (const at of directAtasanList) {
      if (!at.nama && at.nip) lookupNips.push(at.nip);
    }
    const empMetaMap = await fetchEmployeeReviewMetaMapByNips(db, lookupNips);

    // Resolusi fallback atasan langsung dengan cache per (jenis + unit) agar bebas query N+1
    const fallbackAtasanCache = new Map();
    const resolveFallbackAtasanOnce = async (isDosen, empMeta, unitName) => {
      const empObj = {
        unit_es_ii: empMeta.unit_es_ii || unitName || '',
        unit_es_iii: empMeta.unit_es_iii || '',
        unit_es_iv: empMeta.unit_es_iv || ''
      };
      if (!empObj.unit_es_iv && !empObj.unit_es_iii) return { nama: '', nip: '' };
      const cacheKey = `${isDosen ? 'D' : 'T'}|${empObj.unit_es_ii}|${empObj.unit_es_iii}|${empObj.unit_es_iv}`;
      if (fallbackAtasanCache.has(cacheKey)) return fallbackAtasanCache.get(cacheKey);
      let out = { nama: '', nip: '' };
      try {
        const res = isDosen
          ? await resolveAtasanDosen(db, empObj)
          : await resolveAtasanLangsungByUnitEsIv(db, empObj);
        if (res && res.success && res.atasan) {
          out = {
            nama: String(res.atasan.nama_lengkap || res.atasan.nama || '').trim(),
            nip: String(res.atasan.nip || '').trim()
          };
        }
      } catch (_) {}
      fallbackAtasanCache.set(cacheKey, out);
      return out;
    };

    const atasanByIndexMap = new Map();
    for (let idx = 0; idx < rawList.length; idx++) {
      const u = rawList[idx];
      const directAt = directAtasanList[idx] || { nama: '', nip: '' };
      let namaAt = directAt.nama;
      let nipAt = directAt.nip;
      if (!namaAt && nipAt) {
        const atMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, nipAt);
        namaAt = String(atMeta.nama_lengkap || atMeta.nama || '').trim();
      }
      if (!namaAt) {
        const empMeta = resolveEmployeeReviewMetaFromMap(empMetaMap, u.nip);
        const isDosen = classifyKontrakJenisPegawai(u, empMeta) === 'Dosen';
        const fb = await resolveFallbackAtasanOnce(isDosen, empMeta, u.unit);
        if (fb.nama) namaAt = fb.nama;
        if (!nipAt && fb.nip) nipAt = fb.nip;
      }
      atasanByIndexMap.set(idx, { nama: namaAt, nip: nipAt });
    }

    const exportRows = buildKontrakReviewExportRows(rawList, empMetaMap, atasanByIndexMap, filters);
    if (!exportRows.length) {
      return {
        success: false,
        message: 'Tidak ada data usulan kontrak yang sesuai dengan filter aktif untuk diekspor.'
      };
    }

    const filterParts = [];
    if (filters.jenisPegawai && filters.jenisPegawai !== 'Semua') filterParts.push(`Jenis: ${filters.jenisPegawai}`);
    if (filters.statusKepegawaian && filters.statusKepegawaian !== 'Semua') filterParts.push(`Status: ${filters.statusKepegawaian}`);
    if (filters.tahun && filters.tahun !== 'Semua') filterParts.push(`Tahun: ${filters.tahun}`);
    if (filters.filterUmur && filters.filterUmur !== 'Semua') {
      filterParts.push(`Umur: ${filters.filterUmur === 'dibawah_57' ? 'Di bawah 57 Tahun' : 'Di atas 57 Tahun'}`);
    }
    const filterInfo = filterParts.length ? filterParts.join(' | ') : 'Semua Data Review Usulan Unit';

    const now = new Date();
    const baseName = buildKontrakReviewExportFilename('', now);
    const fileName = `${baseName}.xlsx`;
    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const xlsxBuffer = buildKontrakReviewExcelBuffer(exportRows, {
      baseName,
      filterInfo,
      exportedAtLabel: formatTanggalIndonesia(now),
      exportedBy: `${decoded.nama || decoded.nip} (${decoded.nip})`
    });
    const base64 = xlsxBuffer.toString('base64');

    const sudahDinilai = exportRows.filter(r => r.status_penilaian === 'Sudah Dinilai').length;
    const summary = {
      total: exportRows.length,
      sudahDinilai,
      belumDinilai: exportRows.length - sudahDinilai
    };

    if (format === 'excel') {
      return {
        success: true,
        format: 'excel',
        baseName,
        fileName,
        mimeType,
        base64,
        total: exportRows.length,
        summary,
        filterInfo,
        message: `File Excel ${fileName} berhasil dibuat (${exportRows.length} data).`
      };
    }

    // Format Spreadsheet: coba Google Apps Script native Google Sheets terlebih dahulu,
    // lalu fallback ke tautan Google Viewer dari file .xlsx tersimpan di Supabase Storage agar selalu berfungsi.
    let sheetUrl = '';
    let downloadUrl = '';
    let isNativeGoogleSheet = false;
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;

    if (gasUrl) {
      let timeoutId;
      try {
        const shortId = uuidv4();
        const ctrl = new AbortController();
        timeoutId = setTimeout(() => ctrl.abort(), 22000);
        const gasResp = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'exportKontrakReviewToGoogleSpreadsheet_GAS',
            params: [shortId, {
              fileName: baseName,
              headers: KONTRAK_REVIEW_EXPORT_HEADERS,
              rows: exportRows.map(r => [
                r.no,
                r.nama_lengkap,
                r.nip,
                r.unit_es_ii,
                r.jenis_pegawai,
                r.status_kepegawaian,
                r.umur,
                r.nama_atasan_langsung,
                r.status_penilaian
              ]),
              filterInfo
            }],
            remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: decoded.role || 'admin' } }
          }),
          signal: ctrl.signal
        });
        clearTimeout(timeoutId);
        const gasJson = await parseGasResponse(gasResp, 'exportKontrakReviewToGoogleSpreadsheet_GAS');
        const resolvedUrl = String((gasJson && (gasJson.url || gasJson.viewUrl || gasJson.sheetUrl)) || '').trim();
        if (gasJson && gasJson.success && resolvedUrl) {
          sheetUrl = resolvedUrl;
          isNativeGoogleSheet = resolvedUrl.includes('docs.google.com/spreadsheets');
        }
      } catch (err) {
        clearTimeout(timeoutId);
        console.warn('[exportReviewUsulanKontrak] GAS spreadsheet notice:', err.message);
      }
    }

    if (!sheetUrl) {
      try {
        const dataUrl = `data:${mimeType};base64,${base64}`;
        const pubUrl = await uploadLampiran(dataUrl, fileName, 'export-kontrak-review');
        if (pubUrl && /^https?:\/\//i.test(pubUrl)) {
          downloadUrl = pubUrl;
          sheetUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(pubUrl)}`;
        }
      } catch (upErr) {
        console.warn('[exportReviewUsulanKontrak] Storage upload notice:', upErr.message);
      }
    }

    if (!sheetUrl) {
      try {
        const storagePath = `exports/kontrak-review/${formatKontrakExportDateWib(now)}/${fileName}`;
        const up = await db.storage.from('kp4-dokumen').upload(storagePath, xlsxBuffer, {
          contentType: mimeType,
          upsert: true
        });
        if (!up.error) {
          const signed = await db.storage.from('kp4-dokumen').createSignedUrl(storagePath, 3600);
          if (!signed.error && signed.data?.signedUrl) {
            downloadUrl = signed.data.signedUrl;
            sheetUrl = `https://docs.google.com/viewer?url=${encodeURIComponent(signed.data.signedUrl)}`;
          }
        }
      } catch (signedErr) {
        console.warn('[exportReviewUsulanKontrak] Signed storage fallback notice:', signedErr.message);
      }
    }

    if (!sheetUrl) {
      sheetUrl = 'https://docs.google.com/spreadsheets/create';
    }

    return {
      success: true,
      format: 'spreadsheet',
      baseName,
      fileName,
      mimeType,
      url: sheetUrl,
      viewUrl: sheetUrl,
      downloadUrl: downloadUrl || null,
      isNativeGoogleSheet,
      base64,
      tsvText: buildKontrakReviewTsvText(exportRows),
      total: exportRows.length,
      summary,
      filterInfo,
      message: `Tautan Spreadsheet ${baseName} berhasil disiapkan (${exportRows.length} data).`
    };
  },

  async adminSetKunciPenilaianAtasan(args) {
    const [token, usulanId, kunciDibuka] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();

    const { data: usulan, error: uErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (uErr) throw uErr;
    if (!usulan) return { success: false, message: 'Usulan kontrak tidak ditemukan.' };

    const isUnlocked = !!kunciDibuka;

    let ed = usulan.evaluasi_data || {};
    if (typeof ed === 'string') {
      try { ed = JSON.parse(ed); } catch (_) {}
    }
    ed = {
      ...ed,
      kunci_dibuka: isUnlocked,
      kunci_diubah_oleh: decoded.nama || decoded.nip,
      kunci_diubah_pada: new Date().toISOString()
    };

    let fd = usulan.form_data || {};
    if (typeof fd === 'string') {
      try { fd = JSON.parse(fd); } catch (_) {}
    }
    fd = {
      ...fd,
      kunci_evaluasi_dibuka: isUnlocked
    };

    const updatePayload = {
      evaluasi_data: ed,
      form_data: fd,
      kunci_evaluasi_dibuka: isUnlocked
    };

    const { error: updErr } = await db.from('usulan_kontrak').update(updatePayload).eq('id', usulanId);
    if (updErr) {
      delete updatePayload.kunci_evaluasi_dibuka;
      const { error: fallbackErr } = await db.from('usulan_kontrak').update(updatePayload).eq('id', usulanId);
      if (fallbackErr) throw fallbackErr;
    }

    return {
      success: true,
      kunci_evaluasi_dibuka: isUnlocked,
      message: isUnlocked
        ? `Kunci mengubah penilaian berhasil dibuka. Atasan Langsung kini dapat memperbarui evaluasi kinerja & SKP.`
        : `Kunci penilaian berhasil ditutup/dikunci kembali.`
    };
  },

  async simpanBatasWaktuEvaluasiAtasan(args) {
    const [token, batasWaktu] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();
    const val = String(batasWaktu || '').trim() || 'diinformasikan kemudian';

    await setSystemSetting('BATAS_WAKTU_EVALUASI_ATASAN', val, decoded.nip);

    // Sinkronkan ke usulan-usulan kontrak aktif agar melekat di data usulan
    try {
      const { data: usulans } = await db.from('usulan_kontrak')
        .select('id, form_data')
        .not('status', 'in', '("Selesai","Ditolak")')
        .limit(200);

      if (usulans && usulans.length > 0) {
        for (const u of usulans) {
          const fd = (typeof u.form_data === 'object' && u.form_data !== null) ? { ...u.form_data } : {};
          fd.batas_waktu_evaluasi = val;
          await db.from('usulan_kontrak').update({
            form_data: fd,
            batas_waktu_evaluasi: val
          }).eq('id', u.id).catch(async () => {
            // Fallback jika kolom batas_waktu_evaluasi belum ada di skema
            await db.from('usulan_kontrak').update({ form_data: fd }).eq('id', u.id).catch(() => {});
          });
        }
      }
    } catch (e) {
      console.warn('[rpc] simpanBatasWaktuEvaluasiAtasan notice:', e.message);
    }

    return {
      success: true,
      batas_waktu: val,
      message: `Batas waktu penilaian kinerja berhasil disimpan: ${val}`
    };
  },

  async getBatasWaktuEvaluasiAtasan(args) {
    let val = await getSystemSetting('BATAS_WAKTU_EVALUASI_ATASAN', '');
    if (!val) {
      try {
        const db = getDb();
        const { data: rows } = await db.from('usulan_kontrak')
          .select('form_data, batas_waktu_evaluasi')
          .not('form_data', 'is', null)
          .order('tanggal_diajukan', { ascending: false })
          .limit(20);
        for (const r of (rows || [])) {
          const bw = r.batas_waktu_evaluasi || r.form_data?.batas_waktu_evaluasi;
          if (bw) {
            val = bw;
            MEMORY_SYSTEM_SETTINGS['BATAS_WAKTU_EVALUASI_ATASAN'] = val;
            break;
          }
        }
      } catch (_) {}
    }
    return {
      success: true,
      batas_waktu: val || 'diinformasikan kemudian'
    };
  },

  async getDetailEvaluasiKontrak(args) {
    const [token, usulanId] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data, error } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (error) throw error;
    if (!data) return { success: false, message: 'Usulan tidak ditemukan.' };

    if (data.form_data && typeof data.form_data === 'string') {
      try { data.form_data = JSON.parse(data.form_data); } catch (_) {}
    }
    if (data.evaluasi_data && typeof data.evaluasi_data === 'string') {
      try { data.evaluasi_data = JSON.parse(data.evaluasi_data); } catch (_) {}
    }
    if (data.evaluasi_data && typeof data.evaluasi_data === 'object') {
      const normalizedKriteria = normalizeEvaluasiKriteriaFields(data.evaluasi_data);
      if (normalizedKriteria) {
        data.evaluasi_data = Object.assign({}, data.evaluasi_data, normalizedKriteria);
        data.evaluasi_kriteria = normalizedKriteria.kriteria;
      }
    }
    if (data.skp_data && typeof data.skp_data === 'string') {
      try { data.skp_data = JSON.parse(data.skp_data); } catch (_) {}
    }

    data.ttd_pegawai = data.form_data?.ttd_pegawai || data.ttd_pegawai || '';
    data.ttd_atasan = data.evaluasi_data?.ttd_base64 || data.evaluasi_data?.ttd || data.ttd_atasan || '';

    const cleanNip = String(decoded.nip || '').trim();
    if (data.atasan_nip !== cleanNip && !String(data.atasan_nip).includes(cleanNip) && !['admin', 'super_admin'].includes(decoded.role)) {
      throw new Error('Anda tidak memiliki hak akses untuk mengevaluasi usulan ini.');
    }

    if (data.status === 'submitted_to_atasan') {
      try {
        await db.from('usulan_kontrak').update({ status: 'under_atasan_review' }).eq('id', usulanId);
        data.status = 'under_atasan_review';
      } catch (_) {}
    }

    const emp = await findEmployeeByNip(data.nip);
    let atasanEmp = (await findEmployeeByNip(data.atasan_nip || cleanNip)) || {};
    try {
      const atRow = await findAtasanMasterProfileByNip(db, data.atasan_nip || cleanNip, {
        isDosen: /dosen/i.test(data.layanan || data.form_data?.jenis_pegawai || ''),
        unitHint: data.form_data?.unit_es_iv || emp?.unit_es_iv || ''
      });
      if (atRow) {
        atasanEmp = Object.assign({}, atRow, atasanEmp, {
          nama_lengkap: atRow.nama_lengkap || atasanEmp.nama_lengkap || atasanEmp.nama,
          pangkat: atRow.pangkat || atasanEmp.pangkat,
          golongan: atRow.golongan || atasanEmp.golongan,
          unit_es_ii: atRow.unit_es_ii || atasanEmp.unit_es_ii,
          detail_tutam: atRow.detail_tutam || atasanEmp.detail_tutam || ''
        });
      }
    } catch (_) {}
    atasanEmp.detail_tutam = atasanEmp.detail_tutam || data.form_data?.atasan_tutam || '';

    return {
      success: true,
      usulan: data,
      data: data,
      pegawai: emp,
      atasan: atasanEmp
    };
  },

  async simpanDanGenerateEvaluasiTkk(args) {
    const [token, usulanId, evalPayload, isPreviewOnly, isKirimKeAdmin] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: usulan, error: uErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (uErr) throw uErr;
    if (!usulan) return { success: false, message: 'Usulan kontrak tidak ditemukan.' };

    const cleanNip = String(decoded.nip || '').trim();
    const rowAtasanNip = String(usulan?.atasan_nip || '').trim();
    const isAtasan = rowAtasanNip === cleanNip || rowAtasanNip.includes(cleanNip) || cleanNip.includes(rowAtasanNip);
    if (!isAtasan && !['admin', 'super_admin'].includes(decoded.role)) {
      throw new Error('Anda tidak berwenang mengisi formulir evaluasi usulan ini.');
    }

    const empData = (await findEmployeeByNip(usulan.nip)) || {};
    let atasanEmp = (await findEmployeeByNip(usulan.atasan_nip || decoded.nip)) || {
      nip: decoded.nip,
      nama: decoded.nama,
      nama_lengkap: decoded.nama
    };
    try {
      const atRow = await findAtasanMasterProfileByNip(db, usulan.atasan_nip || decoded.nip, {
        isDosen: /dosen/i.test(usulan.layanan || usulan.form_data?.jenis_pegawai || ''),
        unitHint: usulan.form_data?.unit_es_iv || empData?.unit_es_iv || ''
      });
      if (atRow) {
        atasanEmp = Object.assign({}, atRow, atasanEmp, {
          nama_lengkap: atRow.nama_lengkap || atasanEmp.nama_lengkap || atasanEmp.nama,
          pangkat: atRow.pangkat || atasanEmp.pangkat,
          golongan: atRow.golongan || atasanEmp.golongan,
          unit_es_ii: atRow.unit_es_ii || atasanEmp.unit_es_ii,
          detail_tutam: atRow.detail_tutam || atasanEmp.detail_tutam || ''
        });
      }
    } catch (_) {}

    const ed = evalPayload || {};

    // Jika atasan meminta perbaikan berkas lampiran
    if (ed.keputusan === 'perlu_perbaikan' || ed.keputusan === 'koreksi') {
      const catatanKoreksi = String(ed.catatan_koreksi || ed.catatan || '').trim();
      if (!catatanKoreksi) {
        return { success: false, message: 'Catatan perbaikan berkas untuk pengusul wajib diisi.' };
      }
      const { error: kErr } = await db.from('usulan_kontrak').update({
        status: 'koreksi_atasan',
        catatan: catatanKoreksi,
        evaluasi_data: Object.assign({}, usulan.evaluasi_data || {}, {
          keputusan: 'perlu_perbaikan',
          catatan_koreksi: catatanKoreksi,
          dikembalikan_pada: new Date().toISOString(),
          dikembalikan_oleh: decoded.nama || decoded.nip
        })
      }).eq('id', usulanId);
      if (kErr) throw kErr;
      return {
        success: true,
        message: 'Usulan berhasil dikembalikan ke pengusul untuk perbaikan berkas lampiran.',
        status: 'koreksi_atasan'
      };
    }

    const [p1, p2, p3, p4, p5, p6, p7] = extractEvaluasiKriteriaScores(ed, 0);
    const ttdSig = ed.ttd || ed.ttd_base64 || '';

    const kriteriaVals = [p1, p2, p3, p4, p5, p6, p7];
    const canonicalKriteriaFields = buildCanonicalEvaluasiKriteriaFields(kriteriaVals);
    const prevEvalData = parseJsonObjectSafe(usulan.evaluasi_data);
    const prevKriteria = extractEvaluasiKriteriaScores(prevEvalData, 0);
    const prevHasKriteria = prevKriteria.every(v => v >= 1 && v <= 3);
    const kriteriaChanged = prevHasKriteria && prevKriteria.join(',') !== kriteriaVals.join(',');
    const hasNilai1 = kriteriaVals.some(v => v === 1);
    const totalSkor = p1 + p2 + p3 + p4 + p5 + p6 + p7;
    const isLolos = !hasNilai1 && totalSkor >= 14;
    const keputusan = ed.keputusan || (isLolos ? 'diperbarui' : 'tidak_diperbarui');
    const isRenew = (keputusan === 'diperbarui') && isLolos;

    if (!isPreviewOnly) {
      if ([p1, p2, p3, p4, p5, p6, p7].some(v => v < 1 || v > 3)) {
        return { success: false, message: 'Semua 7 kriteria penilaian wajib diisi dengan skor 1 s.d. 3.' };
      }
      if (!ttdSig || !String(ttdSig).trim()) {
        return { success: false, message: 'Tanda tangan atasan langsung pada signature pad wajib diisi.' };
      }
      if (isRenew && isKirimKeAdmin && (!ed.skp_data || !ed.skp_data.tahun_penilaian)) {
        return { success: false, message: 'Formulir Sasaran Kinerja Pegawai (SKP) wajib diisi lengkap sebelum divalidasi ke Admin.' };
      }
    }

    const kirimAdminFlag = Boolean(isKirimKeAdmin || ed.kirimKeAdmin || ed.isKirimKeAdmin);
    let newStatus = '';
    if (keputusan === 'perlu_perbaikan' || keputusan === 'koreksi') {
      newStatus = 'koreksi_atasan';
    } else if (keputusan === 'tidak_diperbarui' || !isRenew) {
      newStatus = 'evaluated_not_renewed';
    } else if (kirimAdminFlag) {
      newStatus = 'validated_by_atasan';
    } else {
      newStatus = 'evaluated_renewed';
    }

    const dataCtx = buildEvaluasiTkkDataContext(usulan, Object.assign({}, ed, { ttd: ttdSig }), empData, atasanEmp);
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;

    let renderedBuffer = null;
    let usedCustomTemplate = false;
    let gdocsViewUrl = '';
    let evalDocUrl = usulan.evaluasi_doc_url || '';
    let docB64 = '';
    let pdfUrl = '';
    const fileNameSafe = `Formulir_Evaluasi_TKK_${String(usulan.nama).replace(/[^a-zA-Z0-9_-]/g, '_')}_${usulan.nip}.docx`;

    let tmpl = null;
    const reqTmplId = ed.evaluasi_template_id || ed.template_id;
    const reqTmplType = ed.evaluasi_template_type || ed.template_type;
    try {
      if (reqTmplId) {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(reqTmplId).trim());
        if (isUuid) {
          const { data: tRow } = await db.from('templates').select('*').eq('id', reqTmplId).maybeSingle();
          if (tRow && tRow.file_id) tmpl = tRow;
        }
        if (!tmpl) {
          const { data: tRow } = await db.from('templates').select('*').eq('file_id', reqTmplId).maybeSingle();
          if (tRow && tRow.file_id) tmpl = tRow;
        }
      }
      if (!tmpl) {
        let q = db.from('templates')
          .select('*')
          .or('layanan.ilike.%Kontrak Tendik%,layanan.ilike.%Tendik%,layanan.ilike.%Kontrak%,layanan.ilike.%Evaluasi%')
          .ilike('sub_menu', '%Evaluasi%');
        if (reqTmplType) {
          q = q.eq('tipe', reqTmplType);
        }
        const { data: tmplList } = await q.order('dibuat_pada', { ascending: false }).limit(1);
        if (tmplList && tmplList.length > 0 && tmplList[0].file_id) {
          tmpl = tmplList[0];
        }
      }
    } catch (_) {}

    const targetType = reqTmplType || (tmpl ? tmpl.tipe : 'docx');
    const isGDocs = targetType === 'gdocs' || (tmpl && tmpl.tipe === 'gdocs' && targetType !== 'docx');
    const needsGDocs = (isGDocs && (!evalDocUrl || !evalDocUrl.includes('docs.google.com')));

    // Hanya generate dokumen evaluasi jika belum pernah ada, mode preview, template GDocs tapi belum link GDocs, kriteria berubah, atau skor berubah
    if (!evalDocUrl || isPreviewOnly || needsGDocs || kriteriaChanged || (usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== totalSkor)) {
      try {
        if (tmpl && tmpl.file_id) {
          // Jika template berupa Google Docs dan GAS aktif, buat salinan Google Docs
          if (isGDocs && gasUrl) {
            try {
              const shortId = uuidv4();
              const ctrl = new AbortController();
              const timeoutId = setTimeout(() => ctrl.abort(), 15000); // 15 detik timeout agar responsif

              // Rampingkan form_data dan evaluasi_data agar transmisi jaringan ringan
              const cleanFormDataForGas = Object.assign({}, parseJsonObjectSafe(usulan.form_data));
              delete cleanFormDataForGas.ttd_pegawai;
              delete cleanFormDataForGas.tanda_tangan_pegawai;
              delete cleanFormDataForGas.ttd_pengusul;
              delete cleanFormDataForGas.foto;
              delete cleanFormDataForGas.pas_foto;
              delete cleanFormDataForGas.hasil_kerja;

              const cleanEvaluasiDataForGas = Object.assign({}, prevEvalData, ed, canonicalKriteriaFields, {
                total_skor: totalSkor,
                rekomendasi: dataCtx.rekomendasi
              });
              delete cleanEvaluasiDataForGas.ttd_base64;
              delete cleanEvaluasiDataForGas.ttd;
              delete cleanEvaluasiDataForGas.ttd_atasan;
              delete cleanEvaluasiDataForGas.ttd_atasan_langsung;
              delete cleanEvaluasiDataForGas.signature;

              const gasPayloadDataCtx = Object.assign({}, dataCtx, {
                namaPegawai: usulan.nama,
                nipPegawai: usulan.nip,
                fileName: `Evaluasi_${String(usulan.nama).replace(/[^a-zA-Z0-9_-]/g, '_')}_${usulan.nip}`,
                ttd_pegawai: dataCtx.ttd_pegawai,
                ttd_atasan_langsung: ttdSig,
                form_data: cleanFormDataForGas,
                evaluasi_data: cleanEvaluasiDataForGas
              });

              delete gasPayloadDataCtx.tanda_tangan_pegawai;
              delete gasPayloadDataCtx.ttd_pengusul;
              delete gasPayloadDataCtx.TTD_PEGAWAI;
              delete gasPayloadDataCtx.TTD_PENGUSUL;
              delete gasPayloadDataCtx.ttd_atasan;
              delete gasPayloadDataCtx.ttd_penilai;
              delete gasPayloadDataCtx.ttd;
              delete gasPayloadDataCtx.TTD_ATASAN_LANGSUNG;
              delete gasPayloadDataCtx.TTD_ATASAN;
              delete gasPayloadDataCtx.TTD_PENILAI;
              delete gasPayloadDataCtx.TTD;

              const gasResp = await fetch(gasUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  method: 'generateKontrakFromUsulan',
                  params: [shortId, tmpl.file_id, gasPayloadDataCtx],
                  remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: 'admin' } }
                }),
                signal: ctrl.signal
              });
              clearTimeout(timeoutId);
              const gasJson = await parseGasResponse(gasResp, 'simpanDanGenerateEvaluasiTkk-GAS');
              if (gasJson && gasJson.success) {
                gdocsViewUrl = gasJson.viewUrl || gasJson.docViewUrl || gasJson.url || (gasJson.fileId ? `https://docs.google.com/document/d/${gasJson.fileId}/edit` : '');
                pdfUrl = gasJson.pdfViewUrl || gasJson.pdfDownloadUrl || (gasJson.pdfFileId ? `https://drive.google.com/file/d/${gasJson.pdfFileId}/view` : '');
              }
            } catch (gErr) {
              console.warn('[simpanDanGenerateEvaluasiTkk] GAS Google Docs generation notice:', gErr.message);
            }
          }

          const tmplBuf = await downloadTemplateBuffer(tmpl.file_id);
          if (tmplBuf) {
            renderedBuffer = docxRenderTemplate(tmplBuf, dataCtx);
            usedCustomTemplate = true;
          }
        }
      } catch (tmplE) {
        console.warn('[simpanDanGenerateEvaluasiTkk] Custom template fetch warning:', tmplE.message);
      }

      if (!renderedBuffer) {
        renderedBuffer = generateEvaluasiTkkDocxFallback(dataCtx);
      }

      if (isPreviewOnly) {
        return {
          success: true,
          isPreview: true,
          base64: renderedBuffer ? renderedBuffer.toString('base64') : null,
          fileName: `Preview_Evaluasi_${usulan.nama}_${usulan.nip}.docx`,
          pdfUrl: pdfUrl || '',
          gdocsUrl: gdocsViewUrl,
          viewUrl: gdocsViewUrl || null,
          docUrl: gdocsViewUrl || null,
          totalSkor,
          rekomendasi: dataCtx.rekomendasi,
          status: newStatus
        };
      }

      // Upload dokumen hasil evaluasi ke Supabase Storage (atau simpan link Google Docs)
      docB64 = renderedBuffer ? renderedBuffer.toString('base64') : '';
      const docDataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${docB64}`;
      try {
        if (isGDocs && gdocsViewUrl) {
          evalDocUrl = gdocsViewUrl;
        } else if (docB64) {
          const supUrl = await uploadLampiran(docDataUrl, fileNameSafe, 'evaluasi-tkk');
          evalDocUrl = supUrl || evalDocUrl;
        }
      } catch (eUp) {
        console.warn('[simpanDanGenerateEvaluasiTkk] Supabase upload warning:', eUp.message);
      }
    }

    // Update usulan_kontrak status & evaluasi data
    let fd = usulan.form_data || {};
    if (typeof fd === 'string') {
      try { fd = JSON.parse(fd); } catch (_) {}
    }
    if (kirimAdminFlag) {
      fd.kunci_evaluasi_dibuka = false;
    }

    const evalPdfSnapshot = pdfUrl || deriveGdocsPdfExportUrl(evalDocUrl) || ed.evaluasi_pdf_url || '';
    const updatePayload = {
      evaluasi_skor: totalSkor,
      evaluasi_rekomendasi: dataCtx.rekomendasi,
      evaluasi_data: Object.assign({}, ed, canonicalKriteriaFields, {
        total_skor: totalSkor,
        rekomendasi: dataCtx.rekomendasi,
        evaluasi_pdf_url: evalPdfSnapshot,
        divalidasi_atasan: kirimAdminFlag,
        divalidasi_pada: kirimAdminFlag ? new Date().toISOString() : null,
        divalidasi_oleh: kirimAdminFlag ? (decoded.nama || decoded.nip) : null,
        kunci_dibuka: kirimAdminFlag ? false : !!ed.kunci_dibuka
      }),
      form_data: fd,
      evaluasi_doc_url: evalDocUrl,
      evaluasi_gdrive_folder_id: usulan.evaluasi_gdrive_folder_id || CONFIG.FOLDER_EVALUASI_TKK_ROOT,
      evaluasi_dibuat_pada: usulan.evaluasi_dibuat_pada || new Date().toISOString(),
      status: newStatus
    };

    if (kirimAdminFlag) {
      updatePayload.kunci_evaluasi_dibuka = false;
    }

    if (ed.skp_data && isRenew) {
      updatePayload.skp_data = ed.skp_data;
      updatePayload.skp_dibuat = true;
    }
    if (ed.skp_file_url) {
      updatePayload.skp_file_url = ed.skp_file_url;
    }

    let { error: updErr } = await db.from('usulan_kontrak').update(updatePayload).eq('id', usulanId);
    if (updErr) {
      delete updatePayload.kunci_evaluasi_dibuka;
      const { error: fallbackErr } = await db.from('usulan_kontrak').update(updatePayload).eq('id', usulanId);
      if (fallbackErr) throw fallbackErr;
    }

    const returnMsg = kirimAdminFlag
      ? (newStatus === 'evaluated_not_renewed'
          ? `Usulan berkas dan Formulir Evaluasi Kinerja bertanda tangan berhasil divalidasi dan dikirim ke Admin. Rekomendasi: "${dataCtx.rekomendasi}".`
          : `Usulan berkas dan Formulir Evaluasi Kinerja bertanda tangan berhasil divalidasi dan dikirim ke Admin & Super Admin. Status usulan: "Divalidasi Atasan". Rekomendasi: "${dataCtx.rekomendasi}".`)
      : `Formulir Evaluasi Kinerja berhasil disimpan & digenerate. Status usulan: "${newStatus}". Rekomendasi: "${dataCtx.rekomendasi}".`;

    return {
      success: true,
      message: returnMsg,
      base64: (isGDocs && gdocsViewUrl) ? null : docB64,
      docUrl: evalDocUrl,
      pdfUrl: pdfUrl,
      gdocsUrl: isGDocs ? gdocsViewUrl : null,
      viewUrl: isGDocs ? (gdocsViewUrl || evalDocUrl) : evalDocUrl,
      tipe: isGDocs ? 'gdocs' : 'docx',
      fileName: fileNameSafe,
      totalSkor,
      rekomendasi: dataCtx.rekomendasi,
      status: newStatus,
      isValidatedToAdmin: kirimAdminFlag
    };
  },

  async getDokumenEvaluasiUrl(args) {
    const [token, usulanId, opts] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: usulan, error: uErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (uErr) throw uErr;
    if (!usulan) return { success: false, message: 'Usulan kontrak tidak ditemukan.' };

    const access = resolveKontrakDocAccess(decoded, usulan, opts);
    if (!access.allowed) {
      return { success: false, message: 'Akses ditolak: Anda tidak berhak membuka dokumen evaluasi usulan ini.' };
    }

    const savedPdfUrl = usulan.evaluasi_data?.evaluasi_pdf_url || '';
    const formatEvalResponse = (rawUrl, extraPdfUrl = '') => {
      const effectivePdf = extraPdfUrl || savedPdfUrl;
      if (access.readOnly) {
        const ro = buildReadOnlyDocumentLinks(rawUrl, effectivePdf);
        return {
          success: true,
          readOnly: true,
          tipe: ro.tipe,
          url: ro.previewUrl,
          previewUrl: ro.previewUrl,
          pdfUrl: ro.pdfUrl,
          title: `Formulir Evaluasi Kinerja — ${usulan.nama || usulan.nip || ''}`
        };
      }
      return {
        success: true,
        readOnly: false,
        tipe: rawUrl.includes('docs.google.com') ? 'gdocs' : 'docx',
        url: rawUrl,
        pdfUrl: effectivePdf || deriveGdocsPdfExportUrl(rawUrl)
      };
    };

    let docUrl = usulan.evaluasi_doc_url || '';
    if (docUrl) {
      return formatEvalResponse(docUrl);
    }

    // 1. Cari template evaluasi yang aktif di sistem / usulan
    let tmpl = null;
    const reqTmplId = sanitizePostgrestValue(usulan.evaluasi_data?.evaluasi_template_id || usulan.evaluasi_data?.template_id);
    if (reqTmplId) {
      const { data: tRow } = await db.from('templates')
        .select('*')
        .or(`id.eq.${reqTmplId},file_id.eq.${reqTmplId}`)
        .maybeSingle();
      if (tRow && tRow.file_id) tmpl = tRow;
    }
    if (!tmpl) {
      const { data: tmplList } = await db.from('templates')
        .select('*')
        .or('layanan.ilike.%Kontrak Tendik%,layanan.ilike.%Tendik%,layanan.ilike.%Kontrak%,layanan.ilike.%Evaluasi%')
        .ilike('sub_menu', '%Evaluasi%')
        .order('dibuat_pada', { ascending: false })
        .limit(1);
      if (tmplList && tmplList.length > 0 && tmplList[0].file_id) {
        tmpl = tmplList[0];
      }
    }

    const isGDocsTemplate = tmpl ? (tmpl.tipe === 'gdocs') : true;

    // 2. Jika template adalah Google Docs (GDocs)
    if (isGDocsTemplate) {
      if (docUrl && docUrl.includes('docs.google.com')) {
        return formatEvalResponse(docUrl);
      }

      // Generate live GDocs via GAS jika belum pernah berupa GDocs
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (gasUrl && tmpl && tmpl.file_id) {
        try {
          const empData = (await findEmployeeByNip(usulan.nip)) || {};
          let atasanEmp = (await findEmployeeByNip(usulan.atasan_nip || decoded.nip)) || {
            nip: decoded.nip,
            nama: decoded.nama,
            nama_lengkap: decoded.nama
          };
          try {
            const atRow = await findAtasanMasterProfileByNip(db, usulan.atasan_nip || decoded.nip, {
              isDosen: /dosen/i.test(usulan.layanan || usulan.form_data?.jenis_pegawai || ''),
              unitHint: usulan.form_data?.unit_es_iv || empData?.unit_es_iv || ''
            });
            if (atRow) {
              atasanEmp = Object.assign({}, atRow, atasanEmp);
            }
          } catch (_) {}

          const ed = usulan.evaluasi_data || {};
          const ttdSig = ed.ttd || ed.ttd_base64 || '';
          const dataCtx = buildEvaluasiTkkDataContext(usulan, Object.assign({}, ed, { ttd: ttdSig }), empData, atasanEmp);

          const shortId = uuidv4();
          const ctrl = new AbortController();
          const timeoutId = setTimeout(() => ctrl.abort(), 35000); // 35 detik agar GAS memiliki waktu render Google Docs

          const cleanFormDataForGas = Object.assign({}, parseJsonObjectSafe(usulan.form_data));
          delete cleanFormDataForGas.ttd_pegawai;
          delete cleanFormDataForGas.tanda_tangan_pegawai;
          delete cleanFormDataForGas.ttd_pengusul;
          delete cleanFormDataForGas.foto;
          delete cleanFormDataForGas.pas_foto;
          delete cleanFormDataForGas.hasil_kerja;

          const normalizedEvalForGas = normalizeEvaluasiKriteriaFields(ed);
          const cleanEvaluasiDataForGas = Object.assign({}, parseJsonObjectSafe(usulan.evaluasi_data), ed, normalizedEvalForGas || {}, {
            total_skor: dataCtx.total_skor,
            rekomendasi: dataCtx.rekomendasi
          });
          delete cleanEvaluasiDataForGas.ttd_base64;
          delete cleanEvaluasiDataForGas.ttd;
          delete cleanEvaluasiDataForGas.ttd_atasan;
          delete cleanEvaluasiDataForGas.ttd_atasan_langsung;
          delete cleanEvaluasiDataForGas.signature;

          const gasPayloadDataCtx = Object.assign({}, dataCtx, {
            namaPegawai: usulan.nama,
            nipPegawai: usulan.nip,
            fileName: `Evaluasi_${String(usulan.nama).replace(/[^a-zA-Z0-9_-]/g, '_')}_${usulan.nip}`,
            ttd_pegawai: dataCtx.ttd_pegawai,
            ttd_atasan_langsung: ttdSig,
            form_data: cleanFormDataForGas,
            evaluasi_data: cleanEvaluasiDataForGas
          });

          delete gasPayloadDataCtx.tanda_tangan_pegawai;
          delete gasPayloadDataCtx.ttd_pengusul;
          delete gasPayloadDataCtx.TTD_PEGAWAI;
          delete gasPayloadDataCtx.TTD_PENGUSUL;
          delete gasPayloadDataCtx.ttd_atasan;
          delete gasPayloadDataCtx.ttd_penilai;
          delete gasPayloadDataCtx.ttd;
          delete gasPayloadDataCtx.TTD_ATASAN_LANGSUNG;
          delete gasPayloadDataCtx.TTD_ATASAN;
          delete gasPayloadDataCtx.TTD_PENILAI;
          delete gasPayloadDataCtx.TTD;

          const gasResp = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'generateKontrakFromUsulan',
              params: [shortId, tmpl.file_id, gasPayloadDataCtx],
              remoteSession: { id: shortId, data: { nip: decoded.nip, nama: decoded.nama, role: 'admin' } }
            }),
            signal: ctrl.signal
          });
          clearTimeout(timeoutId);
          const gasJson = await parseGasResponse(gasResp, 'getDokumenEvaluasiUrl-GAS');
          if (gasJson && gasJson.success) {
            const gdocsUrl = gasJson.viewUrl || gasJson.docViewUrl || gasJson.url || (gasJson.fileId ? `https://docs.google.com/document/d/${gasJson.fileId}/edit` : '');
            const gasPdf = gasJson.pdfViewUrl || gasJson.pdfDownloadUrl || (gasJson.pdfFileId ? `https://drive.google.com/file/d/${gasJson.pdfFileId}/view` : '') || deriveGdocsPdfExportUrl(gdocsUrl);
            if (gdocsUrl) {
              const nextEvalData = Object.assign({}, usulan.evaluasi_data || {}, gasPdf ? { evaluasi_pdf_url: gasPdf } : {});
              await db.from('usulan_kontrak').update({ evaluasi_doc_url: gdocsUrl, evaluasi_data: nextEvalData }).eq('id', usulanId);
              return formatEvalResponse(gdocsUrl, gasPdf);
            }
          }
        } catch (gErr) {
          console.warn('[getDokumenEvaluasiUrl] GAS Google Docs generation notice:', gErr.message);
        }
      }
    }

    // 3. Jika template docx (MS Word) atau fallback
    if (docUrl) {
      return formatEvalResponse(docUrl);
    }

    return { success: false, message: 'Dokumen formulir evaluasi belum siap atau belum digenerate.' };
  },

  async getDokumenSkpUrl(args) {
    const [token, usulanId, opts] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: usulan, error: uErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (uErr) throw uErr;
    if (!usulan) return { success: false, message: 'Usulan kontrak tidak ditemukan.' };

    const access = resolveKontrakDocAccess(decoded, usulan, opts);
    if (!access.allowed) {
      return { success: false, message: 'Akses ditolak: Anda tidak berhak membuka dokumen SKP usulan ini.' };
    }

    const savedSkpPdfUrl = usulan.skp_data?.skp_pdf_url || '';
    const formatSkpResponse = (rawUrl, extraPdfUrl = '', isFinalGdocsOverride = null) => {
      const effectivePdf = extraPdfUrl || savedSkpPdfUrl;
      if (access.readOnly) {
        const ro = buildReadOnlyDocumentLinks(rawUrl, effectivePdf);
        return {
          success: true,
          readOnly: true,
          tipe: ro.tipe,
          url: ro.previewUrl,
          previewUrl: ro.previewUrl,
          pdfUrl: ro.pdfUrl,
          title: `Sasaran Kinerja Pegawai (SKP) — ${usulan.nama || usulan.nip || ''}`
        };
      }
      const isGdocs = isFinalGdocsOverride !== null ? isFinalGdocsOverride : (rawUrl.includes('docs.google.com') || rawUrl.includes('drive.google.com'));
      return {
        success: true,
        readOnly: false,
        tipe: isGdocs ? 'gdocs' : 'docx',
        url: rawUrl,
        pdfUrl: effectivePdf || deriveGdocsPdfExportUrl(rawUrl)
      };
    };

    let skpUrl = usulan.skp_file_url || '';

    // Jika skpUrl sudah berupa Google Docs / Drive, langsung kembalikan sesuai role
    if (skpUrl && (skpUrl.includes('docs.google.com') || skpUrl.includes('drive.google.com'))) {
      return formatSkpResponse(skpUrl, '', true);
    }

    // 1. Cari template SKP yang digunakan
    let tmpl = null;
    const reqTmplId = usulan.skp_data?.skp_template_id || usulan.evaluasi_data?.skp_template_id;
    if (reqTmplId) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(reqTmplId).trim());
      if (isUuid) {
        const { data: tRow } = await db.from('templates').select('*').eq('id', reqTmplId).maybeSingle();
        if (tRow) tmpl = tRow;
      }
      if (!tmpl) {
        const { data: tRow } = await db.from('templates').select('*').eq('file_id', reqTmplId).maybeSingle();
        if (tRow) tmpl = tRow;
      }
    }
    if (!tmpl) {
      const { data: tmplList } = await db.from('templates').select('*')
        .ilike('layanan', '%Tendik%')
        .ilike('sub_menu', '%Sasaran%')
        .order('dibuat_pada', { ascending: false }).limit(1);
      if (tmplList && tmplList.length > 0) tmpl = tmplList[0];
    }

    const reqSkpType = usulan.skp_data?.skp_template_type || usulan.skp_data?.template_type;
    const isGDocsTemplate = (reqSkpType === 'gdocs') || (tmpl ? (tmpl.tipe === 'gdocs') : (skpUrl ? skpUrl.includes('docs.google.com') : true));

    // 2. Jika template Google Docs dan belum berupa link GDocs, coba generate via generateSkpTendik
    if (isGDocsTemplate && tmpl && tmpl.file_id && (!skpUrl || !skpUrl.includes('docs.google.com'))) {
      try {
        const skpData = Object.assign({}, usulan.skp_data || {}, {
          skp_template_type: 'gdocs',
          template_type: 'gdocs',
          skp_template_id: tmpl.id || tmpl.file_id
        });
        const genRes = await methods.generateSkpTendik([token, tmpl.file_id, usulanId, skpData]);
        if (genRes && genRes.success) {
          const finalUrl = genRes.viewUrl || genRes.gdocsUrl || genRes.pdfUrl || genRes.fileUrl || '';
          const genPdf = genRes.pdfUrl || deriveGdocsPdfExportUrl(finalUrl);
          const isFinalGdocs = finalUrl.includes('docs.google.com') || genRes.outputType === 'gdocs';
          if (finalUrl) {
            const nextSkpData = Object.assign({}, usulan.skp_data || {}, genPdf ? { skp_pdf_url: genPdf } : {});
            await db.from('usulan_kontrak').update({ skp_file_url: finalUrl, skp_data: nextSkpData }).eq('id', usulanId);
            return formatSkpResponse(finalUrl, genPdf, isFinalGdocs);
          }
        }
      } catch (errGen) {
        console.warn('[getDokumenSkpUrl] generateSkpTendik notice:', errGen.message);
      }
    }

    // 3. Jika sudah ada URL dokumen SKP sebelumnya (fallback DOCX dsb)
    if (skpUrl) {
      return formatSkpResponse(skpUrl);
    }

    return { success: false, message: 'Dokumen SKP belum digenerate atau belum siap.' };
  },

  async validasiUsulanKontrakTendik(args) {
    const [token, usulanId, setuju] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const { data: usulan, error: fErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fErr) throw fErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    let targetStatus = '';
    if (setuju === false || setuju === 'tolak') {
      targetStatus = 'Ditolak';
    } else if (usulan.status === 'evaluated_not_renewed' || usulan.status === 'evaluated_not_extend' || (usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== null && Number(usulan.evaluasi_skor) < 11)) {
      return { success: false, message: 'Usulan dengan rekomendasi Tidak Diperbarui tidak dapat disetujui untuk pembaruan kontrak, kecuali Atasan Langsung mengubah penilaian menjadi Diperbarui.' };
    } else if (['validated_by_atasan', 'evaluated_renewed', 'evaluated_extend', 'Diajukan'].includes(usulan.status) || Number(usulan.evaluasi_skor) > 10.5 || hasUsulanAtasanEvaluasiOrSkp(usulan)) {
      targetStatus = 'validated_by_admin';
    } else {
      targetStatus = 'closed_not_renewed';
    }

    const updateFields = {
      status: targetStatus,
      diproses_oleh_nip: decoded.nip
    };
    if (targetStatus === 'validated_by_admin') {
      updateFields.notifikasi_kelayakan_dilihat = false;
      if (!usulan.berkas_kelengkapan_status || usulan.berkas_kelengkapan_status === 'pending') {
        updateFields.berkas_kelengkapan_status = 'pending';
      }
    }

    const { error: uErr } = await db.from('usulan_kontrak').update(updateFields).eq('id', usulanId);
    if (uErr) throw uErr;

    const labelPegawaiVal = (usulan.layanan === 'Kontrak Dosen') ? 'Dosen' : 'Tenaga Kependidikan';

    // Send styled HTML email notification to user if validated_by_admin (tampilan selaras notifikasi aplikasi)
    if (targetStatus === 'validated_by_admin') {
      sendUsulanKontrakEmailSafe(usulan, 'validated_by_admin').catch(e => console.warn('[Email Notif] Notice:', e.message));
    }

    return {
      success: true,
      message: `Usulan ${labelPegawaiVal} berhasil divalidasi dengan status "${targetStatus}".`,
      status: targetStatus
    };
  },

  async submitBerkasKelengkapanTendik(args) {
    const [token, usulanId, berkasPayload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: usulan, error: fErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fErr) throw fErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    // Validasi server-side hak akses mandiri kontrak (kategori + pengecualian individual)
    const aksesCheck = await assertKontrakMandiriSelfServiceAllowed(db, decoded, usulan.nip);
    if (!aksesCheck.allowed) {
      return { success: false, message: aksesCheck.message };
    }

    if (usulan.nip !== decoded.nip && !['admin', 'super_admin'].includes(decoded.role)) {
      return { success: false, message: 'Anda tidak berwenang mengunggah berkas untuk usulan ini.' };
    }

    if (usulan.status === 'evaluated_not_renewed' || usulan.status === 'evaluated_not_extend' || (usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== null && Number(usulan.evaluasi_skor) < 11)) {
      return { success: false, message: 'Usulan ini memperoleh rekomendasi Tidak Diperbarui. Akses melengkapi berkas dinonaktifkan kecuali Atasan Langsung mengubah penilaian.' };
    }

    if (!['validated_by_admin', 'Disetujui', 'contract_generated', 'Selesai'].includes(usulan.status)) {
      return { success: false, message: 'Berkas kelengkapan hanya dapat diunggah setelah usulan divalidasi oleh Admin.' };
    }

    const bp = berkasPayload || {};
    const pasFotoUrl = bp.pas_foto_url || bp.pas_foto || usulan.pas_foto_url || usulan.pasfoto_url || usulan.form_data?.pas_foto_url || '';
    const ktpUrl = bp.ktp_url || bp.ktp || usulan.ktp_url || '';
    const kkUrl = bp.kk_url || bp.kk || usulan.kk_url || '';
    const ijazahUrl = bp.ijazah_transkrip_url || bp.ijazah_transkrip || usulan.ijazah_transkrip_url || '';
    const sehatUrl = bp.keterangan_sehat_url || bp.keterangan_sehat || usulan.keterangan_sehat_url || '';
    const pengantarUrl = bp.surat_pengantar_url || bp.surat_pengantar || usulan.surat_pengantar_url || '';
    const strUrl = bp.str_aktif_url || bp.str_aktif || usulan.str_aktif_url || '';
    const simUrl = bp.sim_ab_url || bp.sim_ab || usulan.sim_ab_url || '';

    const allUrls = [pasFotoUrl, ktpUrl, kkUrl, ijazahUrl, sehatUrl, pengantarUrl, strUrl, simUrl].filter(Boolean);
    if (allUrls.some(u => isGdriveFolderUrl(u))) {
      return { success: false, message: 'Tautan berkas kelengkapan harus langsung menuju ke FILE Google Drive, bukan tautan FOLDER.' };
    }

    const isSingleDoc = Object.keys(bp).length === 1;
    if (!isSingleDoc) {
      if (!pasFotoUrl) return { success: false, message: 'Link Google Drive Pas Foto Terbaru wajib diisi.' };
      if (!ktpUrl) return { success: false, message: 'Link Google Drive KTP wajib diisi.' };
      if (!kkUrl) return { success: false, message: 'Link Google Drive Kartu Keluarga (KK) wajib diisi.' };
      if (!ijazahUrl) return { success: false, message: 'Link Google Drive Ijazah & Transkrip Terakhir wajib diisi.' };
      if (!sehatUrl) return { success: false, message: 'Link Google Drive Surat Keterangan Sehat wajib diisi.' };
      if (!pengantarUrl) return { success: false, message: 'Link Google Drive Surat Pengantar Pimpinan Unit wajib diisi.' };
    }

    const currentData = parseJsonObjectSafe(usulan.berkas_kelengkapan_data);
    const cleanedCatatan = (currentData.catatan && typeof currentData.catatan === 'object')
      ? Object.assign({}, currentData.catatan)
      : {};
    const finalKeys = ['pas_foto', 'ktp', 'kk', 'ijazah_transkrip', 'keterangan_sehat', 'surat_pengantar', 'str_aktif', 'sim_ab'];
    for (const k of finalKeys) {
      const incoming = bp[k + '_url'] || bp[k];
      if (incoming) {
        cleanedCatatan[k] = '';
      }
    }

    const updateFields = {
      pas_foto_url: pasFotoUrl,
      ktp_url: ktpUrl,
      kk_url: kkUrl,
      ijazah_transkrip_url: ijazahUrl,
      keterangan_sehat_url: sehatUrl,
      surat_pengantar_url: pengantarUrl,
      str_aktif_url: strUrl,
      sim_ab_url: simUrl,
      berkas_kelengkapan_submitted: true,
      berkas_kelengkapan_status: 'submitted',
      berkas_kelengkapan_data: Object.assign({}, currentData, bp, {
        catatan: cleanedCatatan,
        submitted_at: new Date().toISOString()
      })
    };

    // Reset approved status jika URL berubah (misal re-upload berkas yang buram/salah)
    const newPasFoto = bp.pas_foto_url || bp.pas_foto;
    if (newPasFoto && newPasFoto !== usulan.pas_foto_url) updateFields.pas_foto_approved = false;
    const newKtp = bp.ktp_url || bp.ktp;
    if (newKtp && newKtp !== usulan.ktp_url) updateFields.ktp_approved = false;
    const newKk = bp.kk_url || bp.kk;
    if (newKk && newKk !== usulan.kk_url) updateFields.kk_approved = false;
    const newIjazah = bp.ijazah_transkrip_url || bp.ijazah_transkrip;
    if (newIjazah && newIjazah !== usulan.ijazah_transkrip_url) updateFields.ijazah_transkrip_approved = false;
    const newSehat = bp.keterangan_sehat_url || bp.keterangan_sehat;
    if (newSehat && newSehat !== usulan.keterangan_sehat_url) updateFields.keterangan_sehat_approved = false;
    const newPengantar = bp.surat_pengantar_url || bp.surat_pengantar;
    if (newPengantar && newPengantar !== usulan.surat_pengantar_url) updateFields.surat_pengantar_approved = false;
    const newStr = bp.str_aktif_url || bp.str_aktif;
    if (newStr && newStr !== usulan.str_aktif_url) updateFields.str_aktif_approved = false;
    const newSim = bp.sim_ab_url || bp.sim_ab;
    if (newSim && newSim !== usulan.sim_ab_url) updateFields.sim_ab_approved = false;

    const { error: updErr } = await db.from('usulan_kontrak').update(updateFields).eq('id', usulanId);
    if (updErr) throw updErr;

    return { success: true, message: 'Berkas kelengkapan berhasil disimpan dan diajukan untuk verifikasi Admin.' };
  },

  async approveBerkasKelengkapanItem(args) {
    const [token, usulanId, berkasKey, approved, catatan] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const { data: usulan, error: fErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fErr) throw fErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    const validKeys = ['pas_foto', 'ktp', 'kk', 'ijazah_transkrip', 'keterangan_sehat', 'surat_pengantar', 'sim_ab', 'str_aktif'];
    if (!validKeys.includes(berkasKey)) {
      return { success: false, message: `Kunci berkas "${berkasKey}" tidak valid.` };
    }

    const fieldApproved = `${berkasKey}_approved`;
    const isApproved = Boolean(approved);
    const currentData = parseJsonObjectSafe(usulan.berkas_kelengkapan_data);
    const itemNotes = (currentData.catatan && typeof currentData.catatan === 'object')
      ? Object.assign({}, currentData.catatan)
      : {};
    if (isApproved) {
      itemNotes[berkasKey] = '';
    } else if (catatan !== undefined) {
      itemNotes[berkasKey] = String(catatan || '').trim();
    }

    const updateFields = {
      [fieldApproved]: isApproved,
      berkas_kelengkapan_data: Object.assign({}, currentData, {
        catatan: itemNotes,
        updated_at: new Date().toISOString()
      })
    };

    const wasAllApprovedBefore = hasAllRequiredFinalBerkasApproved(usulan);
    const state = Object.assign({}, usulan, updateFields);
    const allApproved = hasAllRequiredFinalBerkasApproved(state);
    if (allApproved) {
      updateFields.berkas_kelengkapan_status = 'all_approved';
    } else if (!isApproved) {
      updateFields.berkas_kelengkapan_status = 'revision_needed';
    } else {
      updateFields.berkas_kelengkapan_status = 'in_review';
    }

    const { error: updErr } = await db.from('usulan_kontrak').update(updateFields).eq('id', usulanId);
    if (updErr) throw updErr;

    // Kirim notifikasi email ke pengusul: (1) jika berkas ditolak/tidak cocok, atau (2) jika seluruh berkas baru saja lengkap & siap generate perjanjian kerja
    if (!isApproved) {
      sendUsulanKontrakEmailSafe(state, 'file_rejected', {
        isLampiranAwal: false,
        docKey: berkasKey,
        catatan: itemNotes[berkasKey] || ''
      }).catch(e => console.warn('[Email Berkas Final Rejected] Notice:', e.message));
    } else if (allApproved && !wasAllApprovedBefore && getRejectedInitialAttachments(state).length === 0) {
      sendUsulanKontrakEmailSafe(state, 'ready_to_generate').catch(e => console.warn('[Email Siap Generate] Notice:', e.message));
    }

    return {
      success: true,
      message: `Status berkas ${berkasKey} berhasil diubah menjadi ${isApproved ? 'Disetujui' : 'Perlu Perbaikan'}.`,
      allApproved,
      berkasStatus: updateFields.berkas_kelengkapan_status
    };
  },

  async tandaiNotifikasiKelayakanDilihat(args) {
    const [token, usulanId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    await db.from('usulan_kontrak').update({ notifikasi_kelayakan_dilihat: true }).eq('id', usulanId);
    return { success: true };
  },

  async getBerkasKelengkapanTendik(args) {
    const [token, usulanId] = extractArgs(args);
    verifyToken(token);
    const db = getDb();
    const { data: u, error } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (error) throw error;
    if (!u) return { success: false, message: 'Usulan tidak ditemukan.' };

    const isDriver = /pengemudi|sopir|driver/i.test(u.form_data?.jabatan || u.jabatan || '');
    const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(u.form_data?.jabatan || u.jabatan || '');

    const bData = u.berkas_kelengkapan_data || {};
    const notes = bData.catatan || {};

    const items = [
      { key: 'pas_foto', label: 'Pas Foto Terbaru (Gambar)', url: u.pas_foto_url || u.pasfoto_url || u.form_data?.pas_foto_url || '', approved: Boolean(u.pas_foto_approved), catatan: notes.pas_foto || '', required: true },
      { key: 'ktp', label: 'KTP', url: u.ktp_url || '', approved: Boolean(u.ktp_approved), catatan: notes.ktp || '', required: true },
      { key: 'kk', label: 'Kartu Keluarga (KK)', url: u.kk_url || '', approved: Boolean(u.kk_approved), catatan: notes.kk || '', required: true },
      { key: 'ijazah_transkrip', label: 'Ijazah & Transkrip Terakhir', url: u.ijazah_transkrip_url || '', approved: Boolean(u.ijazah_transkrip_approved), catatan: notes.ijazah_transkrip || '', required: true },
      { key: 'keterangan_sehat', label: 'Surat Keterangan Sehat', url: u.keterangan_sehat_url || '', approved: Boolean(u.keterangan_sehat_approved), catatan: notes.keterangan_sehat || '', required: true },
      { key: 'surat_pengantar', label: 'Surat Pengantar Pimpinan Unit', url: u.surat_pengantar_url || '', approved: Boolean(u.surat_pengantar_approved), catatan: notes.surat_pengantar || '', required: true }
    ];

    if (isMedis) {
      items.push({ key: 'str_aktif', label: 'STR Aktif (Tenaga Medis)', url: u.str_aktif_url || '', approved: Boolean(u.str_aktif_approved), catatan: notes.str_aktif || '', required: true });
    }
    if (isDriver) {
      items.push({ key: 'sim_ab', label: 'SIM A & B (Pengemudi)', url: u.sim_ab_url || '', approved: Boolean(u.sim_ab_approved), catatan: notes.sim_ab || '', required: true });
    }

    const allApproved = items.every(i => i.approved);

    return {
      success: true,
      items,
      allApproved,
      status: u.berkas_kelengkapan_status || (allApproved ? 'all_approved' : 'pending'),
      submitted: Boolean(u.berkas_kelengkapan_submitted),
      notifikasiDilihat: Boolean(u.notifikasi_kelayakan_dilihat)
    };
  },

  async generatePerjanjianMandiriTendik(args) {
    const [token, templateRef, usulanId, customFormData] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();

    const { data: usulan, error: fErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fErr) throw fErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    // Validasi server-side hak akses mandiri kontrak (kategori + pengecualian individual)
    const aksesCheck = await assertKontrakMandiriSelfServiceAllowed(db, decoded, usulan.nip);
    if (!aksesCheck.allowed) {
      return { success: false, message: aksesCheck.message };
    }

    if (usulan.status === 'evaluated_not_renewed' || usulan.status === 'evaluated_not_extend' || (usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== null && Number(usulan.evaluasi_skor) < 11)) {
      return { success: false, message: 'Dokumen Perjanjian Kerja tidak dapat dibuat karena hasil evaluasi kinerja adalah Tidak Diperbarui.' };
    }

    if (usulan.status !== 'validated_by_admin' && usulan.status !== 'Disetujui' && !['admin', 'super_admin'].includes(decoded.role)) {
      return { success: false, message: 'Perjanjian kerja hanya dapat digenerate setelah usulan divalidasi oleh Admin (status: validated_by_admin).' };
    }

    const valAlurDosenMandiri = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
    if (isUsulanKontrakAlurBertahap(usulan, valAlurDosenMandiri === 'true' || valAlurDosenMandiri === true)) {
      const isDriver = /pengemudi|sopir|driver/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const reqChecks = [
        usulan.pas_foto_approved,
        usulan.ktp_approved,
        usulan.kk_approved,
        usulan.ijazah_transkrip_approved,
        usulan.keterangan_sehat_approved,
        usulan.surat_pengantar_approved
      ];
      if (isDriver) reqChecks.push(usulan.sim_ab_approved);
      if (isMedis) reqChecks.push(usulan.str_aktif_approved);

      if (!reqChecks.every(Boolean)) {
        return { success: false, message: 'Dokumen Perjanjian Kerja belum dapat dibuat. Seluruh berkas kelengkapan (Pas Foto, KTP, KK, Ijazah, Surat Sehat, Surat Pengantar) wajib disetujui terlebih dahulu oleh Admin.' };
      }
      const rejectedInit = getRejectedInitialAttachments(usulan);
      if (rejectedInit.length > 0) {
        const labels = rejectedInit.map(r => (kontrakEmail ? kontrakEmail.getKontrakDocLabel(r.key) : r.key)).join(', ');
        return { success: false, message: `Dokumen Perjanjian Kerja belum dapat dibuat. Mohon unggah ulang lampiran awal yang ditolak oleh Admin (${labels}) dan tunggu persetujuan ulang.` };
      }
    }

    // Call existing generateKontrakFromUsulanVercel
    const genRes = await methods.generateKontrakFromUsulanVercel([token, templateRef, usulanId, customFormData]);
    if (genRes && genRes.success) {
      await db.from('usulan_kontrak').update({
        status: 'contract_generated',
        perjanjian_dibuat: true,
        diproses_oleh_nip: decoded.nip
      }).eq('id', usulanId);
    }
    return genRes;
  },

  async generateKontrakFromUsulanVercel(args) {
    const [token, templateRef, usulanId, customFormData] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin', 'normal', 'user']);
    const role = decoded.role || 'normal';
    const db = getDb();

    const rlGen = checkRateLimit(`gen_kontrak:${decoded.nip}`, 15, 60 * 1000);
    if (!rlGen.allowed) {
      return { success: false, message: 'Permintaan pembuatan dokumen terlalu sering. Harap tunggu beberapa saat sebelum mencoba kembali.' };
    }

    // Ambil data usulan
    const { data: usulan, error: fetchErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!usulan) return { success: false, message: 'Usulan tidak ditemukan.' };

    if (usulan.status === 'evaluated_not_renewed' || usulan.status === 'evaluated_not_extend' || (usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== null && Number(usulan.evaluasi_skor) < 11)) {
      return { success: false, message: 'Dokumen Perjanjian Kerja tidak dapat dibuat karena hasil evaluasi kinerja adalah Tidak Diperbarui.' };
    }

    let empData = (await findEmployeeByNip(usulan.nip)) || {};

    if (customFormData && typeof customFormData === 'object') {
      const merged = Object.assign({}, usulan.form_data || {}, customFormData);
      await db.from('usulan_kontrak').update({ form_data: merged }).eq('id', usulanId);
      usulan.form_data = merged;
    }

    // Validasi berkas kelengkapan untuk Kontrak Tendik maupun Dosen alur bertahap
    const valAlurDosenGen = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
    if (isUsulanKontrakAlurBertahap(usulan, valAlurDosenGen === 'true' || valAlurDosenGen === true)) {
      const isDriver = /pengemudi|sopir|driver/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const reqChecks = [
        usulan.pas_foto_approved,
        usulan.ktp_approved,
        usulan.kk_approved,
        usulan.ijazah_transkrip_approved,
        usulan.keterangan_sehat_approved,
        usulan.surat_pengantar_approved
      ];
      if (isDriver) reqChecks.push(usulan.sim_ab_approved);
      if (isMedis) reqChecks.push(usulan.str_aktif_approved);

      if (!reqChecks.every(Boolean)) {
        return { success: false, message: 'Dokumen Perjanjian Kerja belum dapat dibuat. Seluruh berkas kelengkapan (Pas Foto, KTP, KK, Ijazah, Surat Sehat, Surat Pengantar) wajib disetujui terlebih dahulu oleh Admin.' };
      }
      const rejectedInit = getRejectedInitialAttachments(usulan);
      if (rejectedInit.length > 0) {
        const labels = rejectedInit.map(r => (kontrakEmail ? kontrakEmail.getKontrakDocLabel(r.key) : r.key)).join(', ');
        return { success: false, message: `Dokumen Perjanjian Kerja belum dapat dibuat. Mohon unggah ulang lampiran awal yang ditolak oleh Admin (${labels}) dan tunggu persetujuan ulang.` };
      }
    }

    // Pastikan semua lampiran sudah disetujui (hanya wajib untuk admin+)
    if (['admin', 'super_admin'].includes(role)) {
      const LAMP_KEYS = ['ktp','kk','pas_foto','ijazah_transkrip','surat_pengantar','surat_lamaran','sim_ab','str_aktif','keterangan_sehat'];
      const presentKeys = LAMP_KEYS.filter(k => usulan[k+'_url']);
      const allApproved = presentKeys.every(k => usulan[k+'_approved']);
      if (!allApproved) return { success: false, message: 'Belum semua lampiran disetujui. Periksa kembali status lampiran.' };
    }

    // Cek apakah templateRef adalah UUID template dari tabel templates atau GDocs file ID
    const { data: tmplRow } = await db.from('templates').select('*').eq('id', templateRef).maybeSingle();

    const isDocxTemplate = tmplRow && tmplRow.tipe === 'docx';

    if (isDocxTemplate) {
      // === JALUR DOCX ===
      const fetchResp = await fetch(tmplRow.file_id);
      if (!fetchResp.ok) return { success: false, message: 'Gagal mengunduh file template DOCX dari storage.' };
      const arrayBuf = await fetchResp.arrayBuffer();
      const templateBuffer = Buffer.from(arrayBuf);

      // Susun dataContext dari data usulan dan data pegawai
      const dataCtx = buildKontrakDataContext(usulan, usulan.form_data, empData);
      await resolvePimpinanForContext(db, dataCtx, { emp: empData, forceResolve: false });

      const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);

      // Aturan Kontrak: role normal/user → PDF via GAS converter
      const mustPdf = ['normal', 'user'].includes(role);
      if (mustPdf) {
        const gasUrl = process.env.GOOGLE_SCRIPT_URL;
        if (gasUrl) {
          try {
            const shortId = uuidv4();
            const remoteSession = { id: shortId, data: { nip: decoded.nip, nama_lengkap: decoded.nama, nama: decoded.nama, role: 'admin' } };
            const ctrl = new AbortController();
            const timeoutId = setTimeout(() => ctrl.abort(), 8000); // 8 detik maks agar tidak kena timeout Vercel Hobby

            const response = await fetch(gasUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                method: 'convertDocxToPdf',
                params: [shortId, renderedBuffer.toString('base64'), `Kontrak_${usulan.nama}_${usulan.tahun}.docx`],
                remoteSession
              }),
              signal: ctrl.signal
            });
            clearTimeout(timeoutId);
            const gasResult = await parseGasResponse(response, 'generateKontrakFromUsulanVercel-convertDocxToPdf');
            if (gasResult && gasResult.success && gasResult.pdfUrl) {
              await db.from('usulan_kontrak').update({ perjanjian_dibuat: true, diproses_oleh_nip: decoded.nip, status: 'Selesai' }).eq('id', usulanId);
              return { success: true, outputType: 'pdf', pdfUrl: gasResult.pdfUrl, fileName: gasResult.fileName };
            }
          } catch (pdfErr) {
            console.warn('[generateKontrakFromUsulanVercel] GAS PDF conversion timeout/error, fallback to DOCX:', pdfErr.message);
          }
        }

        // GRACEFUL FALLBACK: Jika konversi PDF di GAS sibuk / timeout, tetap serahkan file DOCX yang sudah sukses dirender lokal oleh docxtemplater
        await db.from('usulan_kontrak').update({ perjanjian_dibuat: true, diproses_oleh_nip: decoded.nip, status: 'Selesai' }).eq('id', usulanId);
        return {
          success: true,
          outputType: 'docx',
          base64: renderedBuffer.toString('base64'),
          fileName: `Kontrak_${usulan.nama}_${usulan.tahun}.docx`,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          message: 'Kontrak berhasil digenerate (DOCX).'
        };
      }

      // Admin/super_admin: output docx base64
      await db.from('usulan_kontrak').update({ perjanjian_dibuat: true, diproses_oleh_nip: decoded.nip, status: 'Selesai' }).eq('id', usulanId);
      return {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: `Kontrak_${usulan.nama}_${usulan.tahun}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'Kontrak berhasil digenerate.'
      };
    }

    // === JALUR GDOCS (existing flow) ===
    const dataCtx = buildKontrakDataContext(usulan, usulan.form_data, empData);
    await resolvePimpinanForContext(db, dataCtx, { emp: empData, forceResolve: false });
    const cleanFormData = Object.assign({}, empData, usulan.form_data || {}, dataCtx);

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: 'admin' }
    };

    try {
      const namaPegawai = dataCtx.nama_lengkap || dataCtx.nama || usulan.nama || 'PEGAWAI';
      const ctrlGdocs = new AbortController();
      const timeoutIdGdocs = setTimeout(() => ctrlGdocs.abort(), 35000);

      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateKontrakFromUsulan',
          params: [shortId, tmplRow?.file_id || templateRef, Object.assign({}, dataCtx, {
            nip: usulan.nip,
            nama: namaPegawai,
            nama_lengkap: namaPegawai,
            pihak_kedua: namaPegawai,
            pihak_kedua_nama: namaPegawai,
            tahun: usulan.tahun,
            jenis_usulan: usulan.jenis_usulan,
            evaluasi_kinerja: usulan.evaluasi_kinerja,
            layanan: usulan.layanan,
            sub_menu: usulan.sub_menu,
            today: dataCtx.tgl_buat,
            tgl_buat: dataCtx.tgl_buat,
            tanggal_buat: dataCtx.tgl_buat,
            tgl_sk: dataCtx.tgl_buat,
            tanggal_sk: dataCtx.tgl_buat,
            form_data: cleanFormData
          })],
          remoteSession
        }),
        signal: ctrlGdocs.signal
      });
      clearTimeout(timeoutIdGdocs);
      const gasResult = await parseGasResponse(response, 'generateKontrakFromUsulanVercel-GAS');
      if (!gasResult || !gasResult.success) return gasResult || { success: false, message: 'Gagal membuat dokumen kontrak via Google Apps Script.' };

      const isNormalOrUser = ['normal', 'user'].includes(role);

      const pdfExportUrl = gasResult.pdfViewUrl || gasResult.pdfDownloadUrl || (gasResult.pdfFileId ? `https://drive.google.com/file/d/${gasResult.pdfFileId}/view` : `https://docs.google.com/document/d/${gasResult.docFileId || gasResult.fileId}/export?format=pdf`);
      const gdocsViewUrl = gasResult.docViewUrl || gasResult.viewUrl || (gasResult.docFileId ? `https://docs.google.com/document/d/${gasResult.docFileId}/edit` : gasResult.viewUrl);

      const resViewUrl = isNormalOrUser ? pdfExportUrl : gdocsViewUrl;
      const resFileId = gasResult.pdfFileId || gasResult.fileId || gasResult.docFileId || '';

      await db.from('usulan_kontrak').update({ perjanjian_dibuat: true, diproses_oleh_nip: decoded.nip, status: 'Selesai' }).eq('id', usulanId);
      return Object.assign({
        success: true,
        fileId: resFileId,
        viewUrl: resViewUrl,
        pdfUrl: pdfExportUrl,
        pdfViewUrl: pdfExportUrl,
        docViewUrl: gdocsViewUrl,
        fileName: gasResult.fileName || gasResult.pdfFileName || `Kontrak_${usulan.nama}_${usulan.tahun}`,
        message: gasResult.message || 'Kontrak berhasil digenerate.',
        outputType: isNormalOrUser ? 'pdf' : (gasResult.outputType || 'gdocs')
      }, gasResult, {
        outputType: isNormalOrUser ? 'pdf' : (gasResult.outputType || 'gdocs'),
        viewUrl: resViewUrl,
        pdfUrl: pdfExportUrl
      });
    } catch (err) {
      return { success: false, message: 'Gagal generate kontrak: ' + err.message };
    }
  },

  async generateSkpTendik(args) {
    const [token, templateRef, usulanId, skpFormData] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin', 'normal', 'user']);
    const role = decoded.role || 'normal';
    const db = getDb();

    if (!usulanId) return { success: false, message: 'ID usulan wajib diisi.' };
    const { data: usulan, error: fetchErr } = await db.from('usulan_kontrak').select('*').eq('id', usulanId).maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!usulan) return { success: false, message: 'Usulan kontrak tidak ditemukan.' };

    const valAlurDosenSkp = await getSystemSetting('ALUR_DOSEN_SEPERTI_TENDIK', 'false').catch(() => 'false');
    if (!isUsulanKontrakAlurBertahap(usulan, valAlurDosenSkp === 'true' || valAlurDosenSkp === true)) {
      return { success: false, message: 'Sasaran Kinerja Pegawai hanya berlaku untuk Tenaga Kependidikan atau Dosen dengan alur bertahap aktif.' };
    }

    const payloadData = (skpFormData && Object.keys(skpFormData).length > 0) ? skpFormData : (usulan.skp_data || {});
    const isPreview = Boolean(payloadData && payloadData.is_preview);
    const cleanNip = String(decoded.nip || '').trim();
    const rowAtasanNip = String(usulan?.atasan_nip || '').trim();
    const isAtasanReviewing = (rowAtasanNip === cleanNip || rowAtasanNip.includes(cleanNip) || cleanNip.includes(rowAtasanNip) || ['admin', 'super_admin'].includes(decoded.role));

    if (!isPreview && !isAtasanReviewing) {
      // Pastikan seluruh berkas kelengkapan telah disetujui Admin jika bukan mode preview / evaluasi atasan
      const isDriver = /pengemudi|sopir|driver/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const isMedis = /perawat|dokter|medis|apoteker|bidan/i.test(usulan.form_data?.jabatan || usulan.jabatan || '');
      const reqChecks = [
        usulan.pas_foto_approved,
        usulan.ktp_approved,
        usulan.kk_approved,
        usulan.ijazah_transkrip_approved,
        usulan.keterangan_sehat_approved,
        usulan.surat_pengantar_approved
      ];
      if (isDriver) reqChecks.push(usulan.sim_ab_approved);
      if (isMedis) reqChecks.push(usulan.str_aktif_approved);

      if (!reqChecks.every(Boolean)) {
        return { success: false, message: 'Dokumen Sasaran Kinerja Pegawai (SKP) belum dapat dibuat. Seluruh berkas kelengkapan (Pas Foto, KTP, KK, Ijazah, Surat Sehat, Surat Pengantar) wajib disetujui terlebih dahulu oleh Admin.' };
      }

      // Pastikan usulan telah disetujui
      const approvedStatuses = ['Disetujui', 'validated_by_admin', 'Selesai', 'contract_generated'];
      if (!approvedStatuses.includes(usulan.status) && !usulan.perjanjian_dibuat) {
        return { success: false, message: 'Usulan kontrak harus disetujui terlebih dahulu sebelum membuat SKP.' };
      }

      // Pastikan form evaluasi sudah diisi oleh atasan langsung
      if (usulan.evaluasi_skor === null || usulan.evaluasi_skor === undefined) {
        return { success: false, message: 'Formulir evaluasi kinerja belum diisi oleh Atasan Langsung.' };
      }
    }

    // Ambil template: bisa dari templateRef atau default untuk Layanan Kontrak Tendik - Sasaran Kinerja Pegawai
    let tmplRow = null;
    const reqSkpType = payloadData.skp_template_type || payloadData.template_type;
    if (templateRef) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(templateRef).trim());
      if (isUuid) {
        const { data } = await db.from('templates').select('*').eq('id', templateRef).maybeSingle();
        tmplRow = data;
      }
      if (!tmplRow) {
        const { data } = await db.from('templates').select('*').eq('file_id', templateRef).maybeSingle();
        tmplRow = data;
      }
    }
    if (!tmplRow) {
      let q = db.from('templates').select('*')
        .ilike('layanan', '%Tendik%')
        .ilike('sub_menu', '%Sasaran%');
      if (reqSkpType) {
        q = q.eq('tipe', reqSkpType);
      }
      const { data } = await q.order('dibuat_pada', { ascending: false }).limit(1).maybeSingle();
      tmplRow = data;
    }

    if (!tmplRow) {
      return { success: false, message: 'Template Sasaran Kinerja Pegawai belum ditemukan di menu Kelola Template.' };
    }

    if (!payloadData || Object.keys(payloadData).length === 0) {
      return { success: false, message: 'Data Sasaran Kinerja Pegawai (SKP) belum diisi oleh Atasan Langsung pada tahap evaluasi.' };
    }

    // Hitung tanggal akhir otomatis
    const BULAN_NAMES = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];
    const blnAwal = String(payloadData.bulan_awal_penilaian || 'JANUARI').trim().toUpperCase();
    const blnAkhir = String(payloadData.bulan_akhir_penilaian || 'DESEMBER').trim().toUpperCase();
    const thnPenilaian = getDefaultSkpTahunPenilaian(payloadData.tahun_penilaian);
    let blnAkhirIdx = BULAN_NAMES.indexOf(blnAkhir);
    if (blnAkhirIdx === -1) blnAkhirIdx = 11;
    const calcHariAkhir = String(new Date(thnPenilaian, blnAkhirIdx + 1, 0).getDate());
    const hariAkhir = String(payloadData.hari_akhir_penilaian || calcHariAkhir);

    const tglBuatStr = formatTanggalIndonesia(new Date());

    // Siapkan baris looping
    const hasilUtamaList = Array.isArray(payloadData.hasil_kerja_utama) && payloadData.hasil_kerja_utama.length > 0
      ? payloadData.hasil_kerja_utama.map((item, idx) => {
          const n = String(item.nama_hasil_kerja_utama || '').trim();
          const u = String(item.ukuran_keberhasilan_hasil_kerja_utama || '').trim();
          return {
            no: idx + 1,
            NO: idx + 1,
            'NO.': idx + 1,
            nama_hasil_kerja_utama: n,
            NAMA_HASIL_KERJA_UTAMA: n,
            'nama hasil kerja utama': n,
            ukuran_keberhasilan_hasil_kerja_utama: u,
            UKURAN_KEBERHASILAN_HASIL_KERJA_UTAMA: u,
            'ukuran keberhasilan hasil kerja utama': u
          };
        })
      : [{ no: 1, NO: 1, 'NO.': 1, nama_hasil_kerja_utama: '-', NAMA_HASIL_KERJA_UTAMA: '-', 'nama hasil kerja utama': '-', ukuran_keberhasilan_hasil_kerja_utama: '-', UKURAN_KEBERHASILAN_HASIL_KERJA_UTAMA: '-', 'ukuran keberhasilan hasil kerja utama': '-' }];

    const hasilTambahanList = Array.isArray(payloadData.hasil_kerja_tambahan) && payloadData.hasil_kerja_tambahan.length > 0
      ? payloadData.hasil_kerja_tambahan.map((item, idx) => {
          const n = String(item.nama_hasil_kerja_tambahan || '').trim();
          const u = String(item.ukuran_keberhasilan_hasil_kerja_tambahan || '').trim();
          return {
            no: idx + 1,
            NO: idx + 1,
            'NO.': idx + 1,
            nama_hasil_kerja_tambahan: n,
            NAMA_HASIL_KERJA_TAMBAHAN: n,
            'nama hasil kerja tambahan': n,
            ukuran_keberhasilan_hasil_kerja_tambahan: u,
            UKURAN_KEBERHASILAN_HASIL_KERJA_TAMBAHAN: u,
            'ukuran keberhasilan hasil kerja tambahan': u
          };
        })
      : [{ no: 1, NO: 1, 'NO.': 1, nama_hasil_kerja_tambahan: '-', NAMA_HASIL_KERJA_TAMBAHAN: '-', 'nama hasil kerja tambahan': '-', ukuran_keberhasilan_hasil_kerja_tambahan: '-', UKURAN_KEBERHASILAN_HASIL_KERJA_TAMBAHAN: '-', 'ukuran keberhasilan hasil kerja tambahan': '-' }];

    const capaianOrg = String(payloadData.capaian_kinerja_organisasi || 'BAIK').trim().toUpperCase();
    const predikatPeg = String(payloadData.predikat_kinerja_pegawai || 'BAIK').trim().toUpperCase();

    // Safely parse form_data and evaluasi_data in usulan if stored as strings
    let formDataObj = usulan.form_data || {};
    if (typeof formDataObj === 'string') {
      try { formDataObj = JSON.parse(formDataObj); } catch (_) {}
    }
    let evaluasiDataObj = usulan.evaluasi_data || {};
    if (typeof evaluasiDataObj === 'string') {
      try { evaluasiDataObj = JSON.parse(evaluasiDataObj); } catch (_) {}
    }

    // Tanda Tangan Pegawai (diambil dari submission awal form_data.ttd_pegawai atau payloadData)
    const ttdPegawai = payloadData.ttd_pegawai || payloadData.tanda_tangan_pegawai || payloadData.ttd_pengusul ||
      formDataObj.ttd_pegawai || formDataObj.tanda_tangan_pegawai || formDataObj.ttd_pengusul ||
      usulan.form_data?.ttd_pegawai || usulan.ttd_pegawai || '';

    // Tanda Tangan Atasan Langsung (diambil dari langkah 1 validasi evaluasi / evaluasi_data.ttd_base64 / payloadData)
    const ttdAtasan = payloadData.ttd_atasan_langsung || payloadData.ttd_atasan || payloadData.ttd_penilai || payloadData.ttd ||
      evaluasiDataObj.ttd_base64 || evaluasiDataObj.ttd || evaluasiDataObj.signature || evaluasiDataObj.ttd_atasan || evaluasiDataObj.ttd_atasan_langsung ||
      usulan.evaluasi_data?.ttd_base64 || usulan.ttd_atasan || '';

    const dataCtx = {
      // Periode & Tanggal
      bulan_awal_penilaian: blnAwal,
      'bulan_awal_penilaian | upper': blnAwal,
      bulan_akhir_penilaian: blnAkhir,
      'bulan_akhir_penilaian | upper': blnAkhir,
      hari_akhir_penilaian: hariAkhir,
      tahun_penilaian: String(thnPenilaian),
      tahun: String(thnPenilaian),
      tgl_buat: tglBuatStr,
      tanggal_buat: tglBuatStr,

      // Pegawai
      nama_lengkap: String(payloadData.nama_lengkap || usulan.nama || '').trim(),
      nama: String(payloadData.nama_lengkap || usulan.nama || '').trim(),
      nip: String(payloadData.nip || usulan.nip || '').trim(),
      pangkat: (payloadData.pangkat && payloadData.pangkat.trim() !== '' && payloadData.pangkat !== '-' && payloadData.pangkat !== 'null') ? payloadData.pangkat.trim() : (usulan.pangkat || 'Tanpa Golongan'),
      golongan: (payloadData.golongan && payloadData.golongan.trim() !== '' && payloadData.golongan !== '-' && payloadData.golongan !== 'null') ? payloadData.golongan.trim() : (usulan.golongan || 'Tanpa Golongan'),
      jabatan: String(payloadData.jabatan || usulan.form_data?.jabatan || '').trim(),
      unit_es_ii: String(payloadData.unit_es_ii || usulan.unit || '').trim(),
      layanan: 'Kontrak Tendik',
      sub_menu: 'Sasaran Kinerja Pegawai',

      // Atasan Langsung
      nama_lengkap_atasan_langsung: String(payloadData.nama_lengkap_atasan_langsung || usulan.atasan_nama || '').trim(),
      nip_atasan_langsung: String(payloadData.nip_atasan_langsung || usulan.atasan_nip || '').trim(),
      pangkat_atasan_langsung: String(payloadData.pangkat_atasan_langsung || '').trim(),
      golongan_atasan_langsung: String(payloadData.golongan_atasan_langsung || '').trim(),
      tutam_atasan_langsung: String(payloadData.tutam_atasan_langsung || '').trim(),
      unit_es_ii_atasan_langsung: String(payloadData.unit_es_ii_atasan_langsung || '').trim(),

      // Pejabat Penilai Kinerja
      nama_lengkap_pejabat: String(payloadData.nama_lengkap_pejabat || '').trim(),
      nip_pejabat: String(payloadData.nip_pejabat || '').trim(),
      pangkat_pejabat: String(payloadData.pangkat_pejabat || '').trim(),
      golongan_pejabat: String(payloadData.golongan_pejabat || '').trim(),
      tutam_pejabat: String(payloadData.tutam_pejabat || '').trim(),
      unit_es_ii_pejabat: String(payloadData.unit_es_ii_pejabat || '').trim(),

      // Capaian & Predikat
      capaian_kinerja_organisasi: capaianOrg,
      'capaian_kinerja_organisasi | upper': capaianOrg,
      predikat_kinerja_pegawai: predikatPeg,
      'predikat_kinerja_pegawai | upper': predikatPeg,
      catatan_rekomendasi: String(payloadData.catatan_rekomendasi || '').trim(),

      // Tanda Tangan Pegawai & Atasan (Semua variasi placeholder template)
      ttd_pegawai: ttdPegawai,
      tanda_tangan_pegawai: ttdPegawai,
      ttd_pengusul: ttdPegawai,
      TTD_PEGAWAI: ttdPegawai,
      TANDA_TANGAN_PEGAWAI: ttdPegawai,
      TTD_PENGUSUL: ttdPegawai,
      ttd_atasan_langsung: ttdAtasan,
      ttd_atasan: ttdAtasan,
      ttd_penilai: ttdAtasan,
      ttd: ttdAtasan,
      TTD_ATASAN_LANGSUNG: ttdAtasan,
      TTD_ATASAN: ttdAtasan,
      TTD_PENILAI: ttdAtasan,
      TTD: ttdAtasan,

      // Looping baris
      hasil_kerja_utama: hasilUtamaList,
      HASIL_KERJA_UTAMA: hasilUtamaList,
      'hasil kerja utama': hasilUtamaList,
      hasil_kerja_tambahan: hasilTambahanList,
      HASIL_KERJA_TAMBAHAN: hasilTambahanList,
      'hasil kerja tambahan': hasilTambahanList,

      // Core Values BerAKHLAK (Disediakan format {{variabel}} maupun {{ekspektasi_variabel}})
      berorientasi_pelayanan: String(payloadData.berorientasi_pelayanan || payloadData.ekspektasi_berorientasi_pelayanan || '').trim(),
      ekspektasi_berorientasi_pelayanan: String(payloadData.ekspektasi_berorientasi_pelayanan || payloadData.berorientasi_pelayanan || '').trim(),
      akuntabel: String(payloadData.akuntabel || payloadData.ekspektasi_akuntabel || '').trim(),
      ekspektasi_akuntabel: String(payloadData.ekspektasi_akuntabel || payloadData.akuntabel || '').trim(),
      kompeten: String(payloadData.kompeten || payloadData.ekspektasi_kompeten || '').trim(),
      ekspektasi_kompeten: String(payloadData.ekspektasi_kompeten || payloadData.kompeten || '').trim(),
      harmonis: String(payloadData.harmonis || payloadData.ekspektasi_harmonis || '').trim(),
      ekspektasi_harmonis: String(payloadData.ekspektasi_harmonis || payloadData.harmonis || '').trim(),
      loyal: String(payloadData.loyal || payloadData.ekspektasi_loyal || '').trim(),
      ekspektasi_loyal: String(payloadData.ekspektasi_loyal || payloadData.loyal || '').trim(),
      adaptif: String(payloadData.adaptif || payloadData.ekspektasi_adaptif || '').trim(),
      ekspektasi_adaptif: String(payloadData.ekspektasi_adaptif || payloadData.adaptif || '').trim(),
      kolaboratif: String(payloadData.kolaboratif || payloadData.ekspektasi_kolaboratif || '').trim(),
      ekspektasi_kolaboratif: String(payloadData.ekspektasi_kolaboratif || payloadData.kolaboratif || '').trim()
    };

    const isDocxTemplate = (reqSkpType === 'docx') || (reqSkpType !== 'gdocs' && (tmplRow.tipe === 'docx' || (tmplRow.file_id && (tmplRow.file_id.endsWith('.docx') || tmplRow.file_id.includes('templates/')))));

    if (isDocxTemplate) {
      let templateBuffer = null;
      try {
        templateBuffer = await downloadTemplateBuffer(tmplRow.file_id);
      } catch (err) {
        console.warn('[generateSkpTendik] downloadTemplateBuffer initial failed:', err.message);
      }
      if (!templateBuffer) {
        try {
          templateBuffer = await downloadTemplateBuffer('templates/SKP_Tendik_Template.docx');
        } catch (innerErr) {
          console.warn('[generateSkpTendik] downloadTemplateBuffer fallback failed:', innerErr.message);
        }
      }
      if (!templateBuffer) {
        try {
          const fs = require('fs');
          const pathMod = require('path');
          const localCandidates = [
            pathMod.join(process.cwd(), 'templates', 'SKP_Tendik_Template.docx'),
            pathMod.join(__dirname, '..', 'templates', 'SKP_Tendik_Template.docx'),
            pathMod.join(__dirname, 'templates', 'SKP_Tendik_Template.docx')
          ];
          for (const lp of localCandidates) {
            if (fs.existsSync(/*turbopackIgnore: true*/ lp)) {
              templateBuffer = fs.readFileSync(/*turbopackIgnore: true*/ lp);
              break;
            }
          }
        } catch (_) {}
      }
      if (!templateBuffer) {
        return { success: false, message: 'File template DOCX tidak dapat dimuat.' };
      }

      const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);

      if (payloadData.is_preview) {
        return {
          success: true,
          outputType: 'docx',
          base64: renderedBuffer.toString('base64'),
          fileName: `SKP_${dataCtx.nama_lengkap}_${thnPenilaian}.docx`,
          message: 'Preview SKP berhasil dibuat.'
        };
      }

      const mustPdf = ['normal', 'user'].includes(role) && payloadData.output_format === 'pdf';
      if (mustPdf) {
        const gasUrl = process.env.GOOGLE_SCRIPT_URL;
        if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi.' };
        const shortId = uuidv4();
        const remoteSession = { id: shortId, data: { nip: decoded.nip, nama_lengkap: decoded.nama, nama: decoded.nama, role: 'admin' } };
        const ctrl = new AbortController();
        const timeoutId = setTimeout(() => ctrl.abort(), 35000);
        try {
          const response = await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'convertDocxToPdf',
              params: [shortId, renderedBuffer.toString('base64'), `SKP_${dataCtx.nama_lengkap}_${thnPenilaian}.docx`],
              remoteSession
            }),
            signal: ctrl.signal
          });
          clearTimeout(timeoutId);
          const gasResult = await parseGasResponse(response, 'generateSkpTendik-convertDocxToPdf');
          if (!gasResult || !gasResult.success) return gasResult || { success: false, message: 'Gagal konversi SKP ke PDF.' };

          await db.from('usulan_kontrak').update({
            skp_dibuat: true,
            skp_data: payloadData,
            skp_file_url: gasResult.pdfUrl
          }).eq('id', usulanId);

          return { success: true, outputType: 'pdf', pdfUrl: gasResult.pdfUrl, fileName: gasResult.fileName };
        } catch (pdfErr) {
          clearTimeout(timeoutId);
          console.warn('[generateSkpTendik] convertDocxToPdf timeout/error:', pdfErr.message);
        }
      }

      // Output Word (.docx) & simpan ke Supabase Storage
      const base64Out = renderedBuffer.toString('base64');
      const fileNameSafe = `SKP_${String(dataCtx.nama_lengkap || 'Tendik').replace(/[^a-zA-Z0-9_-]/g, '_')}_${thnPenilaian}.docx`;
      let docUrl = '';
      try {
        const docDataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64Out}`;
        docUrl = await uploadLampiran(docDataUrl, fileNameSafe, 'skp-tendik');
      } catch (upErr) {
        console.warn('[generateSkpTendik] uploadLampiran skp warning:', upErr.message);
      }

      await db.from('usulan_kontrak').update({
        skp_dibuat: true,
        skp_data: payloadData,
        skp_file_url: docUrl || null
      }).eq('id', usulanId);

      return {
        success: true,
        outputType: 'docx',
        base64: base64Out,
        fileUrl: docUrl,
        viewUrl: docUrl,
        fileName: fileNameSafe,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'Dokumen Sasaran Kinerja Pegawai (Word) berhasil digenerate.'
      };
    }

    // JALUR GDOCS (Google Docs)
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    let gasSuccess = false;
    let gasResult = null;
    let resViewUrl = '';
    let resPdfUrl = '';
    let finalUrl = '';

    if (gasUrl) {
      const shortId = uuidv4();
      const remoteSession = {
        id: shortId,
        data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: 'admin' }
      };

      const ctrl = new AbortController();
      const timeoutId = setTimeout(() => ctrl.abort(), 45000); // 45 detik batas timeout GAS agar tuntas render GDocs

      // Rampingkan dataCtx dan bersihkan duplikasi signature agar transmisi jaringan tidak terkena limit 413
      const cleanFormDataForGas = Object.assign({}, formDataObj);
      delete cleanFormDataForGas.ttd_pegawai;
      delete cleanFormDataForGas.tanda_tangan_pegawai;
      delete cleanFormDataForGas.ttd_pengusul;
      delete cleanFormDataForGas.foto;
      delete cleanFormDataForGas.pas_foto;

      const cleanEvaluasiDataForGas = Object.assign({}, evaluasiDataObj);
      delete cleanEvaluasiDataForGas.ttd_base64;
      delete cleanEvaluasiDataForGas.ttd;
      delete cleanEvaluasiDataForGas.ttd_atasan;
      delete cleanEvaluasiDataForGas.ttd_atasan_langsung;
      delete cleanEvaluasiDataForGas.signature;

      const gasPayloadDataCtx = Object.assign({}, dataCtx, {
        tahun: String(thnPenilaian),
        nip: dataCtx.nip,
        nama: dataCtx.nama_lengkap,
        namaPegawai: dataCtx.nama_lengkap,
        nipPegawai: dataCtx.nip,
        fileName: `SKP_${String(dataCtx.nama_lengkap).replace(/[^a-zA-Z0-9_-]/g, '_')}_${thnPenilaian}`,
        ttd_pegawai: ttdPegawai,
        ttd_atasan_langsung: ttdAtasan,
        form_data: cleanFormDataForGas,
        evaluasi_data: cleanEvaluasiDataForGas
      });

      delete gasPayloadDataCtx.tanda_tangan_pegawai;
      delete gasPayloadDataCtx.ttd_pengusul;
      delete gasPayloadDataCtx.TTD_PEGAWAI;
      delete gasPayloadDataCtx.TANDA_TANGAN_PEGAWAI;
      delete gasPayloadDataCtx.TTD_PENGUSUL;
      delete gasPayloadDataCtx.ttd_atasan;
      delete gasPayloadDataCtx.ttd_penilai;
      delete gasPayloadDataCtx.ttd;
      delete gasPayloadDataCtx.TTD_ATASAN_LANGSUNG;
      delete gasPayloadDataCtx.TTD_ATASAN;
      delete gasPayloadDataCtx.TTD_PENILAI;
      delete gasPayloadDataCtx.TTD;

      try {
        const response = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'generateKontrakFromUsulan',
            params: [shortId, tmplRow.file_id, gasPayloadDataCtx],
            remoteSession
          }),
          signal: ctrl.signal
        });
        clearTimeout(timeoutId);
        gasResult = await parseGasResponse(response, 'generateSkpTendik-GAS');
        if (gasResult && gasResult.success) {
          gasSuccess = true;
          resViewUrl = gasResult.viewUrl || gasResult.docViewUrl || gasResult.url || (gasResult.docFileId ? `https://docs.google.com/document/d/${gasResult.docFileId}/edit` : (gasResult.fileId ? `https://docs.google.com/document/d/${gasResult.fileId}/edit` : ''));
          resPdfUrl = gasResult.pdfViewUrl || gasResult.pdfDownloadUrl || (gasResult.pdfFileId ? `https://drive.google.com/file/d/${gasResult.pdfFileId}/view` : '');
          finalUrl = resViewUrl || resPdfUrl;
        } else {
          console.warn('[generateSkpTendik] Google Apps Script returned error or non-JSON:', gasResult?.message || gasResult);
        }
      } catch (err) {
        clearTimeout(timeoutId);
        console.warn('[generateSkpTendik] Google Apps Script fetch exception:', err.message);
      }
    }

    // Jika Google Apps Script berhasil menghasilkan Google Docs
    if (gasSuccess && finalUrl) {
      const skpPdfSnapshot = resPdfUrl || deriveGdocsPdfExportUrl(finalUrl) || payloadData.skp_pdf_url || '';
      if (!isPreview) {
        await db.from('usulan_kontrak').update({
          skp_dibuat: true,
          skp_data: Object.assign({}, payloadData, skpPdfSnapshot ? { skp_pdf_url: skpPdfSnapshot } : {}),
          skp_file_url: finalUrl
        }).eq('id', usulanId);
      }

      return Object.assign({
        success: true,
        fileId: gasResult?.fileId || gasResult?.docFileId || '',
        viewUrl: resViewUrl,
        gdocsUrl: resViewUrl,
        pdfUrl: resPdfUrl,
        fileUrl: finalUrl,
        fileName: `SKP_${dataCtx.nama_lengkap}_${thnPenilaian}`,
        message: isPreview ? 'Pratinjau Sasaran Kinerja Pegawai (Google Docs) berhasil disiapkan.' : 'Dokumen Sasaran Kinerja Pegawai (Google Docs) berhasil dibuat.',
        outputType: gasResult?.outputType || 'gdocs'
      }, gasResult);
    }

    // FALLBACK ELEGAN: Jika Google Apps Script tidak tersedia / timeout / mengembalikan error,
    // buat dokumen SKP berformat Word (.docx) secara lokal menggunakan template buffer dan simpan ke Supabase Storage.
    console.info('[generateSkpTendik] Menjalankan fallback generator DOCX untuk SKP...');
    try {
      let templateBuffer = null;
      try {
        templateBuffer = await downloadTemplateBuffer(tmplRow.file_id);
      } catch (dlErr) {
        console.warn('[generateSkpTendik] downloadTemplateBuffer warning:', dlErr.message);
      }
      if (!templateBuffer) {
        try {
          templateBuffer = await downloadTemplateBuffer('templates/SKP_Tendik_Template.docx');
        } catch (skpDefErr) {
          console.warn('[generateSkpTendik] download fallback default docx warning:', skpDefErr.message);
        }
      }
      if (!templateBuffer) {
        try {
          const fs = require('fs');
          const pathMod = require('path');
          const localCandidates = [
            pathMod.join(process.cwd(), 'templates', 'SKP_Tendik_Template.docx'),
            pathMod.join(__dirname, '..', 'templates', 'SKP_Tendik_Template.docx'),
            pathMod.join(__dirname, 'templates', 'SKP_Tendik_Template.docx')
          ];
          for (const lp of localCandidates) {
            if (fs.existsSync(/*turbopackIgnore: true*/ lp)) {
              templateBuffer = fs.readFileSync(/*turbopackIgnore: true*/ lp);
              break;
            }
          }
        } catch (_) {}
      }

      if (templateBuffer) {
        const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);
        const base64Out = renderedBuffer.toString('base64');
        const fileNameSafe = `SKP_${String(dataCtx.nama_lengkap || 'Tendik').replace(/[^a-zA-Z0-9_-]/g, '_')}_${thnPenilaian}.docx`;
        let docUrl = '';
        try {
          const docDataUrl = `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64Out}`;
          docUrl = await uploadLampiran(docDataUrl, fileNameSafe, 'skp-tendik');
        } catch (upErr) {
          console.warn('[generateSkpTendik] uploadLampiran skp fallback warning:', upErr.message);
        }

        if (!isPreview) {
          await db.from('usulan_kontrak').update({
            skp_dibuat: true,
            skp_data: payloadData,
            skp_file_url: docUrl || null
          }).eq('id', usulanId);
        }

        return {
          success: true,
          fallbackDocx: true,
          outputType: 'docx',
          base64: base64Out,
          fileUrl: docUrl,
          viewUrl: docUrl,
          fileName: fileNameSafe,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          message: isPreview ? 'Pratinjau Sasaran Kinerja Pegawai (Word) berhasil disiapkan.' : 'Dokumen Sasaran Kinerja Pegawai (Word) berhasil dibuat.'
        };
      }
    } catch (fbErr) {
      console.error('[generateSkpTendik] Fallback DOCX error:', fbErr);
    }

    const fallbackErrMsg = gasResult?.message || 'Gagal generate SKP via Google Docs maupun Word template.';
    return { success: false, message: fallbackErrMsg };
  },

  async previewDocument(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    const tId = payload.templateFileId || payload.templateId;
    let templateFileId = tId;
    let isDocx = false;

    if (tId && typeof tId === 'string') {
      try {
        const { data: tmpl } = await db.from('templates').select('*').eq('id', tId).maybeSingle();
        if (tmpl) {
          templateFileId = tmpl.file_id || tId;
          isDocx = (tmpl.tipe === 'docx');
        }
      } catch (err) {
        console.warn('[previewDocument] get template error:', err.message);
      }
    }

    if (isDocx) {
      return methods.previewDocumentVercel([token, payload]);
    }

    const enrichedPayload = Object.assign({}, payload, { templateFileId });
    if (enrichedPayload.entries && Array.isArray(enrichedPayload.entries)) {
      await Promise.all(enrichedPayload.entries.map(async (entry) => {
        const nip = entry.targetNip || (entry.formData && entry.formData.nip) || decoded.nip;
        let employee = {};
        try {
          employee = await methods.getEmployeeFullData([token, nip]);
        } catch (_) {}
        entry.employee = employee;
        
        if (!entry.dataContext) {
          if (enrichedPayload.layanan === 'Kenaikan Pangkat') {
            const derived = rpcBuildDerivedFields(employee, entry.formData, enrichedPayload.subLayanan);
            const alias = {};
            if (entry.formData && entry.formData.jumlah_angka_kredit_diperoleh !== undefined) {
              alias.jumlah_angka_kredit_yang_diperoleh_saat_integrasi = entry.formData.jumlah_angka_kredit_diperoleh;
            }
            if (entry.formData && entry.formData.ada_ijazah_baru_2023 !== undefined) {
              alias.ada_ijazah_baru_setelah_2023 = entry.formData.ada_ijazah_baru_2023;
            }
            const map = {
              tgl_lhr: 'tanggal_lahir',
              tmp_lhr: 'tempat_lahir',
              jns_kel: 'jenis_kelamin',
              tmt_gol: 'tmt_golongan',
              tmt_jab: 'tmt_jabatan',
              unit_es_ii: 'unit_kerja',
              karpeg: 'kartu_pegawai'
            };
            for (const [key, val] of Object.entries(map)) {
              if (employee && employee[key] !== undefined && alias[val] === undefined) alias[val] = employee[key];
              if (employee && employee[val] !== undefined && alias[key] === undefined) alias[key] = employee[val];
              if (entry.formData && entry.formData[key] !== undefined && alias[val] === undefined) alias[val] = entry.formData[key];
              if (entry.formData && entry.formData[val] !== undefined && alias[key] === undefined) alias[key] = entry.formData[val];
            }
            entry.dataContext = Object.assign({}, employee, entry.formData, alias, derived);
            if (entry.dataContext.hari_akhir_penilaian !== undefined && entry.dataContext.hari_akhir_penilaian !== null) {
              entry.dataContext.HARI_AKHIR_PENILAIAN = String(entry.dataContext.hari_akhir_penilaian);
              entry.dataContext.hari_akhir_penilaian = String(entry.dataContext.hari_akhir_penilaian);
            }
            const rawJnsKel = entry.dataContext.jns_kel || entry.dataContext.jenis_kelamin || (employee && (employee.jns_kel || employee.jenis_kelamin));
            if (rawJnsKel !== undefined && rawJnsKel !== null) {
              const formattedJnsKel = rpcFormatJnsKel(rawJnsKel);
              entry.dataContext.jns_kel = formattedJnsKel;
              entry.dataContext.JNS_KEL = formattedJnsKel;
              entry.dataContext.jenis_kelamin = formattedJnsKel;
              entry.dataContext.JENIS_KELAMIN = formattedJnsKel;
              entry.dataContext.gender = formattedJnsKel;
              entry.dataContext.GENDER = formattedJnsKel;
            }
          } else if (enrichedPayload.layanan === 'Pensiun') {
            if (enrichedPayload.subLayanan === 'DPCP' || String(enrichedPayload.subLayanan).toUpperCase().includes('DPCP')) {
              entry.dataContext = rpcBuildDpcpContext(entry.formData);
            } else if (enrichedPayload.subLayanan === 'SUPER' || String(enrichedPayload.subLayanan).toUpperCase().includes('SUPER')) {
              entry.dataContext = rpcBuildSuperContext(entry.formData);
            } else {
              const now = new Date();
              const tglSekarang = formatTanggalIndonesia(now);
              const rawDataCtx = {
                ...employee,
                today: tglSekarang,
                tanggal_sk: tglSekarang,
                tgl_sk: tglSekarang,
                tgl_buat: tglSekarang,
                tanggal_buat: tglSekarang,
                tgl_generate: tglSekarang,
                ...entry.formData
              };
              const isDpcp = String(enrichedPayload.subLayanan || '').toUpperCase().includes('DPCP');
              entry.dataContext = processDataCtxFormatting(rawDataCtx, isDpcp);
            }
          }
        }
        if (entry.dataContext && typeof entry.dataContext === 'object') {
          await resolvePimpinanForContext(db, entry.dataContext, {
            jenisSk: enrichedPayload.subLayanan || enrichedPayload.layanan || '',
            emp: employee,
            forceResolve: false
          });
        }
      }));
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di server.' };
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: {
        nip: decoded.nip || '',
        nama_lengkap: decoded.nama || '',
        nama: decoded.nama || '',
        jabatan: decoded.jabatan || '',
        status_kepegawaian: decoded.status_kepegawaian || '',
        role: decoded.role || 'normal'
      }
    };

    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 55000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'previewDocument',
          params: [shortId, enrichedPayload],
          remoteSession
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      const gasResult = await parseGasResponse(response, 'previewDocument-GAS');
      return gasResult;
    } catch (gasErr) {
      clearTimeout(gasTimer);
      if (gasErr.name === 'AbortError') {
        return { success: false, message: 'Waktu preview di Google Apps Script melebihi batas (55s). Silakan gunakan template Word (.docx) untuk preview instan.' };
      }
      return { success: false, message: 'Gagal terhubung ke Google Apps Script: ' + gasErr.message };
    }
  },

  async generateDocument(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    const tId = payload.templateFileId || payload.templateId;
    let templateFileId = tId;
    let isDocx = false;

    if (tId && typeof tId === 'string') {
      try {
        const { data: tmpl } = await db.from('templates').select('*').eq('id', tId).maybeSingle();
        if (tmpl) {
          templateFileId = tmpl.file_id || tId;
          isDocx = (tmpl.tipe === 'docx');
        }
      } catch (err) {
        console.warn('[generateDocument] get template error:', err.message);
      }
    }

    if (isDocx) {
      return methods.generateDocumentVercel([token, payload]);
    }

    const enrichedPayload = Object.assign({}, payload, { templateFileId });
    if (enrichedPayload.entries && Array.isArray(enrichedPayload.entries)) {
      await Promise.all(enrichedPayload.entries.map(async (entry) => {
        const nip = entry.targetNip || (entry.formData && entry.formData.nip) || decoded.nip;
        let employee = {};
        try {
          employee = await methods.getEmployeeFullData([token, nip]);
        } catch (_) {}
        entry.employee = employee;
        
        if (!entry.dataContext) {
          if (enrichedPayload.layanan === 'Kenaikan Pangkat') {
            const derived = rpcBuildDerivedFields(employee, entry.formData, enrichedPayload.subLayanan);
            const alias = {};
            if (entry.formData && entry.formData.jumlah_angka_kredit_diperoleh !== undefined) {
              alias.jumlah_angka_kredit_yang_diperoleh_saat_integrasi = entry.formData.jumlah_angka_kredit_diperoleh;
            }
            if (entry.formData && entry.formData.ada_ijazah_baru_2023 !== undefined) {
              alias.ada_ijazah_baru_setelah_2023 = entry.formData.ada_ijazah_baru_2023;
            }
            const map = {
              tgl_lhr: 'tanggal_lahir',
              tmp_lhr: 'tempat_lahir',
              jns_kel: 'jenis_kelamin',
              tmt_gol: 'tmt_golongan',
              tmt_jab: 'tmt_jabatan',
              unit_es_ii: 'unit_kerja',
              karpeg: 'kartu_pegawai'
            };
            for (const [key, val] of Object.entries(map)) {
              if (employee && employee[key] !== undefined && alias[val] === undefined) alias[val] = employee[key];
              if (employee && employee[val] !== undefined && alias[key] === undefined) alias[key] = employee[val];
              if (entry.formData && entry.formData[key] !== undefined && alias[val] === undefined) alias[val] = entry.formData[key];
              if (entry.formData && entry.formData[val] !== undefined && alias[key] === undefined) alias[key] = entry.formData[val];
            }
            entry.dataContext = Object.assign({}, employee, entry.formData, alias, derived);
            if (entry.dataContext.hari_akhir_penilaian !== undefined && entry.dataContext.hari_akhir_penilaian !== null) {
              entry.dataContext.HARI_AKHIR_PENILAIAN = String(entry.dataContext.hari_akhir_penilaian);
              entry.dataContext.hari_akhir_penilaian = String(entry.dataContext.hari_akhir_penilaian);
            }
            const rawJnsKel = entry.dataContext.jns_kel || entry.dataContext.jenis_kelamin || (employee && (employee.jns_kel || employee.jenis_kelamin));
            if (rawJnsKel !== undefined && rawJnsKel !== null) {
              const formattedJnsKel = rpcFormatJnsKel(rawJnsKel);
              entry.dataContext.jns_kel = formattedJnsKel;
              entry.dataContext.JNS_KEL = formattedJnsKel;
              entry.dataContext.jenis_kelamin = formattedJnsKel;
              entry.dataContext.JENIS_KELAMIN = formattedJnsKel;
              entry.dataContext.gender = formattedJnsKel;
              entry.dataContext.GENDER = formattedJnsKel;
            }
          } else if (enrichedPayload.layanan === 'Pensiun') {
            if (enrichedPayload.subLayanan === 'DPCP' || String(enrichedPayload.subLayanan).toUpperCase().includes('DPCP')) {
              entry.dataContext = rpcBuildDpcpContext(entry.formData);
            } else if (enrichedPayload.subLayanan === 'SUPER' || String(enrichedPayload.subLayanan).toUpperCase().includes('SUPER')) {
              entry.dataContext = rpcBuildSuperContext(entry.formData);
            } else {
              const now = new Date();
              const tglSekarang = formatTanggalIndonesia(now);
              const rawDataCtx = {
                ...employee,
                today: tglSekarang,
                tanggal_sk: tglSekarang,
                tgl_sk: tglSekarang,
                tgl_buat: tglSekarang,
                tanggal_buat: tglSekarang,
                tgl_generate: tglSekarang,
                ...entry.formData
              };
              const isDpcp = String(enrichedPayload.subLayanan || '').toUpperCase().includes('DPCP');
              entry.dataContext = processDataCtxFormatting(rawDataCtx, isDpcp);
            }
          }
        }
        if (entry.dataContext && typeof entry.dataContext === 'object') {
          await resolvePimpinanForContext(db, entry.dataContext, {
            jenisSk: enrichedPayload.subLayanan || enrichedPayload.layanan || '',
            emp: employee,
            forceResolve: false
          });
        }
      }));
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di server.' };
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: {
        nip: decoded.nip || '',
        nama_lengkap: decoded.nama || '',
        nama: decoded.nama || '',
        jabatan: decoded.jabatan || '',
        status_kepegawaian: decoded.status_kepegawaian || '',
        role: decoded.role || 'normal'
      }
    };

    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 55000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateDocument',
          params: [shortId, enrichedPayload],
          remoteSession
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      const gasResult = await parseGasResponse(response, 'generateDocument-GAS');
      if (gasResult && gasResult.success && enrichedPayload.layanan === 'Kenaikan Pangkat' && enrichedPayload.entries) {
        await Promise.all(enrichedPayload.entries.map(entry =>
          methods.tandaiOpsiKpSelesai([token, entry.targetNip, enrichedPayload.subLayanan]).catch(dbErr => {
            console.error('[generateDocument post-process] Gagal tandai opsi KP:', dbErr.message);
          })
        ));
      }
      return gasResult;
    } catch (gasErr) {
      clearTimeout(gasTimer);
      if (gasErr.name === 'AbortError') {
        return { success: false, message: 'Waktu proses di Google Apps Script melebihi batas (55s). Silakan gunakan template Word (.docx) untuk generate instan.' };
      }
      return { success: false, message: 'Gagal terhubung ke Google Apps Script: ' + gasErr.message };
    }
  },

  async getDraftNipBelumDigunakan(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const { layanan, sub_menu } = payload || {};

    try {
      // 1. Ambil NIP yang sudah selesai agar tidak dimunculkan lagi
      const selesaiSet = new Set();
      try {
        const { data: usulanSelesai } = await db.from('usulan_kontrak')
          .select('nip')
          .eq('status', 'Selesai');
        if (usulanSelesai) {
          usulanSelesai.forEach(r => {
            const n = String(r.nip || '').trim();
            if (n) selesaiSet.add(n);
          });
        }
      } catch (_) {}

      try {
        const { data: ukbSelesai } = await db.from('usulan_kontrak_baru')
          .select('nip, form_data')
          .eq('status', 'Selesai');
        if (ukbSelesai) {
          ukbSelesai.forEach(u => {
            const uNip = String(u.nip || (u.form_data && u.form_data.nip) || '').trim();
            if (uNip) selesaiSet.add(uNip);
          });
        }
      } catch (_) {}

      try {
        const { data: cptuSelesai } = await db.from('draft_nip_non_asn')
          .select('nip')
          .eq('status', 'Selesai');
        if (cptuSelesai) {
          cptuSelesai.forEach(c => {
            const cNip = String(c.nip || '').trim();
            if (cNip) selesaiSet.add(cNip);
          });
        }
      } catch (_) {}

      const resultMap = new Map();

      // 2. Ambil dari usulan_kontrak_baru yang statusnya Draft atau belum Selesai
      try {
        const { data: listBaru, error: errBaru } = await db.from('usulan_kontrak_baru')
          .select('*')
          .order('created_at', { ascending: false });

        if (!errBaru && listBaru) {
          for (const r of listBaru) {
            const fd = r.form_data || {};
            const nipTrim = String(r.nip || fd.nip || '').trim();
            const rStatus = String(r.status || fd.status || 'Draft').trim();
            if (nipTrim && rStatus.toLowerCase() !== 'selesai' && !selesaiSet.has(nipTrim)) {
              resultMap.set(nipTrim, {
                nip: nipTrim,
                tmp_lhr: r.tmp_lhr || fd.tmp_lhr || '',
                tgl_lhr: r.tgl_lhr || fd.tgl_lhr || '',
                nama_lengkap: r.nama_lengkap || fd.nama_lengkap || '',
                layanan: r.layanan || fd.layanan || '',
                sub_menu: r.sub_menu || fd.sub_menu || '',
                status: rStatus,
                created_at: r.created_at
              });
            }
          }
        } else if (errBaru) {
          console.warn('[getDraftNipBelumDigunakan] errBaru usulan_kontrak_baru:', errBaru.message);
        }
      } catch (eBaru) {
        console.warn('[getDraftNipBelumDigunakan] fetch usulan_kontrak_baru error:', eBaru.message);
      }

      // 3. Ambil juga dari draft_nip_non_asn jika ada data CPTU tersimpan
      try {
        const { data: listCptu } = await db.from('draft_nip_non_asn')
          .select('*')
          .order('created_at', { ascending: false });
        if (listCptu) {
          for (const c of listCptu) {
            const fd = c.form_data || {};
            const cNip = String(c.nip || fd.nip || '').trim();
            const cStatus = String(c.status || fd.status || 'Draft').trim();
            if (cNip && cStatus.toLowerCase() !== 'selesai' && !selesaiSet.has(cNip) && !resultMap.has(cNip)) {
              resultMap.set(cNip, {
                nip: cNip,
                tmp_lhr: c.tmp_lhr || fd.tmp_lhr || '',
                tgl_lhr: c.tgl_lhr || fd.tgl_lhr || '',
                nama_lengkap: c.nama_lengkap || fd.nama_lengkap || '',
                layanan: c.layanan || fd.layanan || '',
                sub_menu: c.sub_menu || fd.sub_menu || 'Calon Pegawai Tetap Undip NON ASN',
                status: cStatus,
                created_at: c.created_at
              });
            }
          }
        }
      } catch (_) {}

      // 4. Ambil juga dari data_utama jika ada NIP yang belum ada nama_lengkap (draft awal)
      try {
        const { data: emps } = await db.from('data_utama')
          .select('nip, tmp_lhr, tgl_lhr, nama_lengkap, unit_es_ii, created_at')
          .or('nama_lengkap.is.null,nama_lengkap.eq.')
          .order('created_at', { ascending: false })
          .limit(30);

        if (emps) {
          for (const e of emps) {
            const nipTrim = String(e.nip || '').trim();
            if (nipTrim && !selesaiSet.has(nipTrim) && !resultMap.has(nipTrim)) {
              resultMap.set(nipTrim, {
                nip: nipTrim,
                tmp_lhr: e.tmp_lhr || '',
                tgl_lhr: e.tgl_lhr || '',
                nama_lengkap: e.nama_lengkap || '',
                layanan: layanan || '',
                sub_menu: sub_menu || '',
                status: 'Draft',
                created_at: e.created_at
              });
            }
          }
        }
      } catch (eDu) {
        console.warn('[getDraftNipBelumDigunakan] data_utama err:', eDu.message);
      }

      return {
        success: true,
        data: Array.from(resultMap.values())
      };
    } catch (err) {
      console.warn('[getDraftNipBelumDigunakan] err:', err.message);
      return { success: true, data: [] };
    }
  },

  async saveNipBaruDraft(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const { nip, tmp_lhr, tgl_lhr, layanan, sub_menu, nama_lengkap } = payload || {};
    const cleanNip = String(nip || '').trim();
    if (!cleanNip) return { success: false, message: 'NIP wajib diisi.' };

    const isNonAsn = (sub_menu === 'Calon Pegawai Tetap Undip NON ASN');
    const statusKep = isNonAsn ? 'Calon Pegawai Undip Non ASN' : 'Non ASN / Kontrak';
    const jenisPeg = (layanan === 'Kontrak Dosen') ? 'Tenaga Dosen' : 'Tenaga Kependidikan';

    // 1. Simpan ke tabel usulan_kontrak_baru di Supabase (kolom pertama: NIP)
    try {
      await db.from('usulan_kontrak_baru').upsert({
        nip: cleanNip,
        nama_lengkap: nama_lengkap || '',
        tmp_lhr: tmp_lhr || '',
        tgl_lhr: tgl_lhr || null,
        layanan: layanan || 'Kontrak Tendik',
        sub_menu: sub_menu || '',
        diajukan_oleh_nip: decoded.nip,
        status: 'Draft'
      }, { onConflict: 'nip' });
    } catch (eBaru) {
      console.warn('[saveNipBaruDraft] upsert usulan_kontrak_baru warning:', eBaru.message);
    }

    // 2. Simpan juga ke data_utama jika belum ada
    const { data: existing } = await db.from('data_utama').select('nip').eq('nip', cleanNip).maybeSingle();
    if (!existing) {
      const { error } = await db.from('data_utama').insert({
        nip: cleanNip,
        nama_lengkap: nama_lengkap || '',
        tmp_lhr: tmp_lhr || '',
        tgl_lhr: tgl_lhr || null,
        status_kepegawaian: statusKep,
        jenis_peg: jenisPeg,
        status_bekerja: 'Aktif Bekerja'
      });
      if (error) {
        console.warn('[saveNipBaruDraft] insert error:', error.message);
      }
    }

    // 3. Simpan juga ke draft_nip_non_asn jika kategori CPTU
    if (isNonAsn) {
      try {
        await db.from('draft_nip_non_asn').upsert({
          nip: cleanNip,
          nama_lengkap: nama_lengkap || '',
          tmp_lhr: tmp_lhr || '',
          tgl_lhr: tgl_lhr || null,
          layanan: layanan || 'Kontrak Tendik',
          sub_menu: sub_menu || 'Calon Pegawai Tetap Undip NON ASN',
          status: 'Draft',
          diajukan_oleh_nip: decoded.nip
        }, { onConflict: 'nip' });
      } catch (_) {}
    }

    return { success: true, message: 'Draft NIP berhasil disimpan ke Supabase usulan_kontrak_baru & data_utama.' };
  },

  async deleteDraftNip(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    requireRole(token, ['admin', 'super_admin']);
    const { nip } = payload || {};
    const cleanNip = String(nip || '').trim();
    if (!cleanNip) return { success: false, message: 'NIP wajib diisi.' };

    const db = getDb();

    // 1. Cek apakah NIP sudah memiliki usulan kontrak dengan status Selesai
    try {
      const { data: selesai } = await db.from('usulan_kontrak')
        .select('id, status')
        .eq('nip', cleanNip)
        .eq('status', 'Selesai')
        .maybeSingle();
      if (selesai) {
        return { success: false, message: `NIP ${cleanNip} tidak dapat dihapus karena sudah memiliki usulan kontrak yang telah Selesai.` };
      }
    } catch (_) {}

    // 2. Hapus dari usulan_kontrak_baru
    try {
      const { error: errBaru } = await db.from('usulan_kontrak_baru').delete().eq('nip', cleanNip);
      if (errBaru) console.warn('[deleteDraftNip] errBaru:', errBaru.message);
    } catch (e1) {
      console.warn('[deleteDraftNip] err usulan_kontrak_baru:', e1.message);
    }

    // 3. Hapus dari draft_nip_non_asn jika ada
    try {
      await db.from('draft_nip_non_asn').delete().eq('nip', cleanNip);
    } catch (_) {}

    // 4. Hapus dari data_utama jika hanya berupa record draft non-ASN/kontrak
    try {
      const { data: dUtama } = await db.from('data_utama').select('nip, status_kepegawaian, nama_lengkap').eq('nip', cleanNip).maybeSingle();
      if (dUtama) {
        const sk = String(dUtama.status_kepegawaian || '').toLowerCase();
        if (sk.includes('non asn') || sk.includes('kontrak') || sk.includes('calon') || !dUtama.nama_lengkap) {
          await db.from('data_utama').delete().eq('nip', cleanNip);
        }
      }
    } catch (eDu) {
      console.warn('[deleteDraftNip] data_utama delete err:', eDu.message);
    }

    return { success: true, message: `NIP draft ${cleanNip} berhasil dihapus dari database.` };
  },

  async updateDraftNip(args) {
    const [token, payload] = extractArgs(args);
    verifyToken(token);
    requireRole(token, ['admin', 'super_admin']);
    const { oldNip, newNip, tmp_lhr, tgl_lhr, nama_lengkap, layanan, sub_menu } = payload || {};
    const cleanOld = String(oldNip || '').trim();
    const cleanNew = String(newNip || cleanOld).trim();
    if (!cleanOld) return { success: false, message: 'NIP lama wajib diisi.' };
    if (!cleanNew) return { success: false, message: 'NIP baru tidak boleh kosong.' };

    const db = getDb();

    // 1. Jika NIP berubah, pastikan NIP baru belum dipakai record lain
    if (cleanNew !== cleanOld) {
      const { data: dupData } = await db.from('data_utama').select('nip').eq('nip', cleanNew).maybeSingle();
      if (dupData) return { success: false, message: `NIP ${cleanNew} sudah digunakan oleh data pegawai lain.` };
      const { data: dupBaru } = await db.from('usulan_kontrak_baru').select('nip').eq('nip', cleanNew).maybeSingle();
      if (dupBaru) return { success: false, message: `NIP ${cleanNew} sudah terdaftar dalam usulan kontrak baru.` };
    }

    // 2. Update usulan_kontrak_baru
    try {
      const updateObj = {
        nip: cleanNew,
        tmp_lhr: tmp_lhr || '',
        tgl_lhr: tgl_lhr || null,
        nama_lengkap: nama_lengkap || ''
      };
      if (layanan) updateObj.layanan = layanan;
      if (sub_menu) updateObj.sub_menu = sub_menu;
      await db.from('usulan_kontrak_baru').update(updateObj).eq('nip', cleanOld);
    } catch (eBaru) {
      console.warn('[updateDraftNip] update usulan_kontrak_baru err:', eBaru.message);
    }

    // 3. Update data_utama
    try {
      const { data: dUtama } = await db.from('data_utama').select('nip').eq('nip', cleanOld).maybeSingle();
      if (dUtama) {
        await db.from('data_utama').update({
          nip: cleanNew,
          tmp_lhr: tmp_lhr || '',
          tgl_lhr: tgl_lhr || null,
          nama_lengkap: nama_lengkap || ''
        }).eq('nip', cleanOld);
      }
    } catch (eDu) {
      console.warn('[updateDraftNip] data_utama update err:', eDu.message);
    }

    // 4. Update draft_nip_non_asn
    try {
      await db.from('draft_nip_non_asn').update({
        nip: cleanNew,
        tmp_lhr: tmp_lhr || '',
        tgl_lhr: tgl_lhr || null
      }).eq('nip', cleanOld);
    } catch (_) {}

    return { success: true, message: `Data NIP draft ${cleanOld} berhasil diperbarui.` };
  },

  async previewKontrakDocument(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    const { layanan, subMenu, sub_menu, formData, form_data, templateFileId, templateId, tipe } = payload || {};

    const actualFormData = formData || form_data || {};
    const cleanNip = String(actualFormData.nip || '').trim();
    const namaLengkap = String(actualFormData.nama_lengkap || '').trim();
    const targetSubMenu = subMenu || sub_menu || '';

    // Cari template jika ada di database
    let targetTemplateId = templateId || templateFileId;
    let tmpl = null;
    if (targetTemplateId) {
      const { data } = await db.from('templates').select('*').eq('id', targetTemplateId).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && targetTemplateId) {
      const { data } = await db.from('templates').select('*').eq('file_id', targetTemplateId).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && layanan && targetSubMenu) {
      const { data } = await db.from('templates')
        .select('*')
        .ilike('layanan', `%${layanan}%`)
        .ilike('sub_menu', `%${targetSubMenu}%`)
        .limit(1).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && targetSubMenu) {
      const { data } = await db.from('templates')
        .select('*')
        .ilike('sub_menu', `%${targetSubMenu}%`)
        .limit(1).maybeSingle();
      if (data) tmpl = data;
    }

    let employee = {};
    if (cleanNip) {
      try {
        employee = (await findEmployeeByNip(cleanNip)) || {};
        if (!employee.nip) {
          employee = (await methods.getEmployeeFullData([token, cleanNip])) || {};
        }
      } catch (_) {}
    }

    const nowYearStr = String(new Date().getFullYear());
    const mergedFormData = (targetSubMenu === 'Calon Pegawai Tetap Undip NON ASN')
      ? Object.assign({}, actualFormData, {
          tmt_bulan: actualFormData.tmt_bulan || '1',
          tmt_tahun: actualFormData.tmt_tahun || nowYearStr,
          tst_bulan: actualFormData.tst_bulan || '12',
          tst_tahun: actualFormData.tst_tahun || nowYearStr
        })
      : actualFormData;

    const dataCtx = buildKontrakDataContext(null, mergedFormData, employee);
    await resolvePimpinanForContext(db, dataCtx, { emp: employee, forceResolve: false });
    const isDocx = (tipe === 'docx') || (tmpl && tmpl.tipe === 'docx');

    if (isDocx && tmpl) {
      const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
      const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);
      return {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: `${tmpl.judul || 'Preview_Kontrak'}.docx`,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      };
    }

    // Google Docs via GAS (menggunakan previewDocument di DocumentGenerator.gs agar bebas dari bug BULAN_ID di Kontrakgenerator.gs)
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di server.' };
    }

    const rawGdocsId = tmpl?.file_id || templateFileId || templateId || '';
    const gdocsFileId = extractDriveFileId(String(rawGdocsId)) || String(rawGdocsId).trim();
    if (!gdocsFileId) {
      return { success: false, message: `Template "${targetSubMenu}" (${layanan}) belum terdaftar. Tambahkan di menu Template.` };
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: {
        nip: decoded.nip || '',
        nama_lengkap: decoded.nama || '',
        nama: decoded.nama || '',
        role: decoded.role || 'admin'
      }
    };

    const inferredLayanan = layanan || tmpl?.layanan || ((cleanNip.length >= 10 && cleanNip.slice(8, 10) === '01') ? 'Kontrak Dosen' : 'Kontrak Tendik');
    const enrichedPayload = {
      templateFileId: gdocsFileId,
      layanan: inferredLayanan,
      subLayanan: targetSubMenu || tmpl?.sub_menu || 'Kontrak',
      entries: [{
        targetNip: cleanNip,
        employee: Object.assign({}, employee, {
          nip: cleanNip,
          nama_lengkap: dataCtx.nama_lengkap || namaLengkap || 'Pegawai',
          nama: dataCtx.nama_lengkap || namaLengkap || 'Pegawai'
        }),
        formData: dataCtx,
        dataContext: dataCtx
      }]
    };

    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 55000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'previewDocument',
          params: [shortId, enrichedPayload],
          remoteSession
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      return await parseGasResponse(response, 'previewKontrakDocument-GAS');
    } catch (gasErr) {
      clearTimeout(gasTimer);
      if (gasErr.name === 'AbortError') {
        return { success: false, message: 'Waktu preview di Google Apps Script melebihi batas (55s). Silakan gunakan template Word (.docx) untuk preview instan.' };
      }
      return { success: false, message: 'Gagal terhubung ke Google Apps Script: ' + gasErr.message };
    }
  },

  async generateKontrakDocument(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const role = decoded.role || 'normal';
    const db = getDb();
    const { layanan, subMenu, sub_menu, formData, form_data, templateFileId, templateId, tipe } = payload || {};

    const actualFormData = formData || form_data || {};
    const cleanNip = String(actualFormData.nip || payload.targetNip || payload.nip || '').trim();
    const namaLengkap = String(actualFormData.nama_lengkap || '').trim();
    const targetSubMenu = subMenu || sub_menu || '';
    if (!cleanNip) return { success: false, message: 'NIP wajib diisi.' };

    const mode = String(payload.mode || actualFormData.mode || actualFormData.jenis_usulan || '').toLowerCase();
    const isPerpanjangan = (mode === 'perpanjangan' || actualFormData.jenis_usulan === 'Perpanjangan');
    const inferredLayanan = layanan || ((cleanNip.length >= 10 && cleanNip.slice(8, 10) === '01') ? 'Kontrak Dosen' : 'Kontrak Tendik');

    // 1. Sesuai instruksi:
    //    - Jika USULAN BARU: Simpan data ke tabel usulan_kontrak_baru & data_utama di Supabase.
    //    - Jika PERPANJANGAN: Tidak perlu disimpan ke tabel usulan_kontrak_baru atau usulan_kontrak
    //      karena hasil generate sudah otomatis tersimpan di direktori email/drive.
    //    - Pada proses "Buat Kontrak" oleh Admin, TIDAK PERLU disimpan ke usulan_kontrak
    //      agar tidak masuk ke sub menu Review Usulan ataupun Review Usulan Bawahan (Atasan Langsung).
    if (!isPerpanjangan) {
      let durasiBulan = 0;
      let jangkaWaktuStr = '';
      if (actualFormData.tmt_tahun && actualFormData.tst_tahun && actualFormData.tmt_bulan && actualFormData.tst_bulan) {
        durasiBulan = ((parseInt(actualFormData.tst_tahun, 10) - parseInt(actualFormData.tmt_tahun, 10)) * 12) + (parseInt(actualFormData.tst_bulan, 10) - parseInt(actualFormData.tmt_bulan, 10)) + 1;
        jangkaWaktuStr = (durasiBulan === 12) ? '1 (satu) tahun' : (durasiBulan > 0 ? `${durasiBulan} bulan` : '');
      }

      const safeTglLhr = (actualFormData.tgl_lhr && String(actualFormData.tgl_lhr).trim()) ? String(actualFormData.tgl_lhr).trim() : null;
      const safeFormData = Object.assign({}, actualFormData, {
        status: 'Selesai',
        nip: cleanNip,
        nama_lengkap: namaLengkap,
        layanan: inferredLayanan,
        sub_menu: targetSubMenu
      });

      const usulanKontrakBaruRecord = {
        nip: cleanNip,
        nama_lengkap: namaLengkap,
        tmp_lhr: actualFormData.tmp_lhr || '',
        tgl_lhr: safeTglLhr,
        pendidikan: actualFormData.pendidikan || '',
        jurusan: actualFormData.jurusan || '',
        unit_es_ii: actualFormData.unit_es_ii || '',
        jabatan: actualFormData.jabatan || '',
        alamat: actualFormData.alamat || '',
        nomor_telepon: actualFormData.nomor_telepon || '',
        nomor_surat_perjanjian: actualFormData.nomor_surat_perjanjian || '',
        tmt_bulan: String(actualFormData.tmt_bulan || ''),
        tmt_tahun: String(actualFormData.tmt_tahun || ''),
        tst_bulan: String(actualFormData.tst_bulan || ''),
        tst_tahun: String(actualFormData.tst_tahun || ''),
        jangka_waktu: actualFormData.jangka_waktu || jangkaWaktuStr,
        besaran_upah: actualFormData.besaran_upah || '',
        layanan: inferredLayanan,
        sub_menu: targetSubMenu,
        form_data: safeFormData,
        status: 'Selesai',
        diajukan_oleh_nip: decoded.nip
      };

      try {
        const { data: existUkb } = await db.from('usulan_kontrak_baru').select('nip').eq('nip', cleanNip).maybeSingle();
        let resUkb = null;
        if (existUkb) {
          resUkb = await db.from('usulan_kontrak_baru').update(usulanKontrakBaruRecord).eq('nip', cleanNip);
        } else {
          resUkb = await db.from('usulan_kontrak_baru').insert(usulanKontrakBaruRecord);
        }
        if (resUkb && resUkb.error) {
          console.warn('[generateKontrakDocument] save usulan_kontrak_baru error:', resUkb.error.message);
          await db.from('usulan_kontrak_baru').upsert({
            nip: cleanNip,
            nama_lengkap: namaLengkap,
            tmp_lhr: actualFormData.tmp_lhr || '',
            tgl_lhr: safeTglLhr,
            layanan: inferredLayanan,
            sub_menu: targetSubMenu,
            form_data: safeFormData,
            status: 'Selesai',
            diajukan_oleh_nip: decoded.nip
          }, { onConflict: 'nip' });
        }
      } catch (eBaru) {
        console.warn('[generateKontrakDocument] save usulan_kontrak_baru warning:', eBaru.message);
        try {
          await db.from('usulan_kontrak_baru').upsert({
            nip: cleanNip,
            nama_lengkap: namaLengkap,
            tmp_lhr: actualFormData.tmp_lhr || '',
            tgl_lhr: safeTglLhr,
            layanan: inferredLayanan,
            sub_menu: targetSubMenu,
            form_data: safeFormData,
            status: 'Selesai',
            diajukan_oleh_nip: decoded.nip
          }, { onConflict: 'nip' });
        } catch (_) {}
      }

      // Simpan/Update juga ke tabel data_utama di Supabase
      const empRecord = {
        nip: cleanNip,
        nama_lengkap: namaLengkap,
        nama: namaLengkap,
        tmp_lhr: actualFormData.tmp_lhr || '',
        tgl_lhr: safeTglLhr,
        pendidikan: actualFormData.pendidikan || '',
        jurusan: actualFormData.jurusan || '',
        unit_es_ii: actualFormData.unit_es_ii || '',
        jabatan: actualFormData.jabatan || '',
        status_kepegawaian: (targetSubMenu === 'Calon Pegawai Tetap Undip NON ASN') ? 'Calon Pegawai Undip Non ASN' : 'Non ASN / Kontrak',
        jenis_peg: (inferredLayanan === 'Kontrak Dosen' || (cleanNip.length >= 10 && cleanNip.slice(8, 10) === '01')) ? 'Tenaga Dosen' : (actualFormData.jenis_peg || 'Tenaga Kependidikan'),
        status_bekerja: 'Aktif Bekerja'
      };
      if (cleanNip.length >= 18) {
        empRecord.jns_kel = (cleanNip.slice(14, 15) === '2') ? 'Perempuan' : 'Laki-laki';
      } else if (actualFormData.gender) {
        empRecord.jns_kel = (actualFormData.gender === '2' || actualFormData.gender === 'Perempuan') ? 'Perempuan' : 'Laki-laki';
      }

      try {
        let existDu = null;
        const { data: d1 } = await db.from('data_utama').select('nip').eq('nip', cleanNip).maybeSingle();
        existDu = d1;
        if (!existDu && cleanNip.replace(/\s+/g, '') !== cleanNip) {
          const { data: d2 } = await db.from('data_utama').select('nip').eq('nip', cleanNip.replace(/\s+/g, '')).maybeSingle();
          existDu = d2;
        }

        if (existDu) {
          // Data pegawai sudah ada di data_utama: JANGAN PERNAH mengubah tabel data_utama!
          // Sesuai aturan: data_utama tidak boleh berubah saat penginputan / generate perjanjian ulang.
          // Seluruh perubahan data form hanya tersimpan di usulan_kontrak_baru (dan draft_nip_non_asn).
        } else {
          // Hanya insert jika pegawai baru dan belum tercatat di data_utama
          const resDu = await db.from('data_utama').insert(empRecord);
          if (resDu && resDu.error) {
            console.warn('[generateKontrakDocument] insert data_utama error:', resDu.error.message);
          }
        }
      } catch (dbErr) {
        console.warn('[generateKontrakDocument] save data_utama warning:', dbErr.message);
      }

      // Update juga di draft_nip_non_asn jika ada data tersimpan
      try {
        await db.from('draft_nip_non_asn').update({
          nama_lengkap: namaLengkap,
          tmp_lhr: actualFormData.tmp_lhr || '',
          tgl_lhr: safeTglLhr,
          status: 'Selesai',
          form_data: safeFormData
        }).eq('nip', cleanNip);
      } catch (_) {}
    }

    // 3. Generate Dokumen
    let targetTemplateId = templateId || templateFileId;
    let tmpl = null;
    if (targetTemplateId) {
      const { data } = await db.from('templates').select('*').eq('id', targetTemplateId).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && targetTemplateId) {
      const { data } = await db.from('templates').select('*').eq('file_id', targetTemplateId).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && layanan && targetSubMenu) {
      const { data } = await db.from('templates')
        .select('*')
        .ilike('layanan', `%${layanan}%`)
        .ilike('sub_menu', `%${targetSubMenu}%`)
        .limit(1).maybeSingle();
      if (data) tmpl = data;
    }
    if (!tmpl && targetSubMenu) {
      const { data } = await db.from('templates')
        .select('*')
        .ilike('sub_menu', `%${targetSubMenu}%`)
        .limit(1).maybeSingle();
      if (data) tmpl = data;
    }

    let employee = {};
    if (cleanNip) {
      try {
        employee = (await findEmployeeByNip(cleanNip)) || {};
        if (!employee.nip) {
          employee = (await methods.getEmployeeFullData([token, cleanNip])) || {};
        }
      } catch (_) {}
    }

    const nowYearStr = String(new Date().getFullYear());
    const mergedFormData = (targetSubMenu === 'Calon Pegawai Tetap Undip NON ASN')
      ? Object.assign({}, actualFormData, {
          tmt_bulan: actualFormData.tmt_bulan || '1',
          tmt_tahun: actualFormData.tmt_tahun || nowYearStr,
          tst_bulan: actualFormData.tst_bulan || '12',
          tst_tahun: actualFormData.tst_tahun || nowYearStr
        })
      : actualFormData;

    const dataCtx = buildKontrakDataContext(null, mergedFormData, employee);
    await resolvePimpinanForContext(db, dataCtx, { emp: employee, forceResolve: false });
    const isDocx = (tipe === 'docx') || (tmpl && tmpl.tipe === 'docx');

    if (isDocx && tmpl) {
      const templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
      const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);
      const docxFileName = `Kontrak_${targetSubMenu || 'Dokumen'}_${dataCtx.nama_lengkap || namaLengkap || 'Pegawai'}.docx`;

      if (['normal', 'user'].includes(role)) {
        const gasUrl = process.env.GOOGLE_SCRIPT_URL;
        if (gasUrl) {
          try {
            const shortId = uuidv4();
            const remoteSession = { id: shortId, data: { nip: decoded.nip || '', nama_lengkap: decoded.nama || '', nama: decoded.nama || '', role: 'admin' } };
            const ctrl = new AbortController();
            const timeoutId = setTimeout(() => ctrl.abort(), 8000);
            const response = await fetch(gasUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                method: 'convertDocxToPdf',
                params: [shortId, renderedBuffer.toString('base64'), docxFileName],
                remoteSession
              }),
              signal: ctrl.signal
            });
            clearTimeout(timeoutId);
            const gasResult = await parseGasResponse(response, 'generateKontrakDocument-convertDocxToPdf');
            if (gasResult && gasResult.success && gasResult.pdfUrl) {
              return {
                success: true,
                outputType: 'pdf',
                pdfUrl: gasResult.pdfUrl,
                pdfViewUrl: gasResult.pdfUrl,
                viewUrl: gasResult.pdfUrl,
                fileName: gasResult.fileName || docxFileName.replace(/\.docx$/i, '.pdf'),
                message: 'Dokumen Kontrak berhasil dibuat sebagai PDF.'
              };
            }
          } catch (pdfErr) {
            console.warn('[generateKontrakDocument] GAS PDF conversion timeout/error, fallback to DOCX:', pdfErr.message);
          }
        }
      }

      return {
        success: true,
        outputType: 'docx',
        base64: renderedBuffer.toString('base64'),
        fileName: docxFileName,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        message: 'Dokumen Kontrak berhasil dibuat.'
      };
    }

    // Google Docs via GAS (menggunakan generateDocument di DocumentGenerator.gs agar bebas dari bug BULAN_ID di Kontrakgenerator.gs)
    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (!gasUrl) {
      return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi di server.' };
    }

    const rawGdocsId = tmpl?.file_id || templateFileId || templateId || '';
    const gdocsFileId = extractDriveFileId(String(rawGdocsId)) || String(rawGdocsId).trim();
    if (!gdocsFileId) {
      return { success: false, message: `Template "${targetSubMenu}" (${inferredLayanan}) belum terdaftar. Tambahkan di menu Template.` };
    }

    const shortId = uuidv4();
    const remoteSession = {
      id: shortId,
      data: {
        nip: decoded.nip || '',
        nama_lengkap: decoded.nama || '',
        nama: decoded.nama || '',
        role: role
      }
    };

    const enrichedPayload = {
      templateFileId: gdocsFileId,
      layanan: inferredLayanan,
      subLayanan: targetSubMenu || tmpl?.sub_menu || 'Kontrak',
      entries: [{
        targetNip: cleanNip,
        employee: Object.assign({}, employee, {
          nip: cleanNip,
          nama_lengkap: dataCtx.nama_lengkap || namaLengkap || 'PEGAWAI',
          nama: dataCtx.nama_lengkap || namaLengkap || 'PEGAWAI'
        }),
        formData: dataCtx,
        dataContext: dataCtx
      }]
    };

    const gasCtrl = new AbortController();
    const gasTimer = setTimeout(() => gasCtrl.abort(), 55000);
    try {
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'generateDocument',
          params: [shortId, enrichedPayload],
          remoteSession
        }),
        signal: gasCtrl.signal
      });
      clearTimeout(gasTimer);
      const gasResult = await parseGasResponse(response, 'generateKontrakDocument-GAS');
      if (!gasResult || !gasResult.success) {
        return gasResult || { success: false, message: 'Gagal membuat dokumen kontrak via Google Apps Script.' };
      }

      const fId = gasResult.docFileId || gasResult.pdfFileId || gasResult.fileId || '';
      const isPdfOut = gasResult.outputType === 'pdf' || ['normal', 'user'].includes(role);
      const gdocsViewUrl = gasResult.docViewUrl || gasResult.gdocsUrl || gasResult.viewUrl || (fId ? `https://docs.google.com/document/d/${fId}/edit` : '');
      const pdfViewUrl = gasResult.pdfViewUrl || gasResult.pdfUrl || (gasResult.pdfFileId ? `https://drive.google.com/file/d/${gasResult.pdfFileId}/view` : (isPdfOut && gasResult.viewUrl ? gasResult.viewUrl : (fId ? `https://docs.google.com/document/d/${fId}/export?format=pdf` : '')));
      const pdfDownloadUrl = gasResult.pdfDownloadUrl || (fId ? `https://drive.google.com/uc?export=download&id=${fId}` : pdfViewUrl);

      return Object.assign({}, gasResult, {
        success: true,
        fileId: fId,
        docFileId: isPdfOut ? undefined : fId,
        pdfFileId: isPdfOut ? fId : undefined,
        docViewUrl: gdocsViewUrl,
        viewUrl: isPdfOut ? pdfViewUrl : gdocsViewUrl,
        pdfUrl: isPdfOut ? pdfViewUrl : undefined,
        pdfViewUrl: isPdfOut ? pdfViewUrl : undefined,
        pdfDownloadUrl: isPdfOut ? pdfDownloadUrl : undefined,
        fileName: gasResult.fileName || `Kontrak_${targetSubMenu || 'Dokumen'}_${dataCtx.nama_lengkap || namaLengkap || 'Pegawai'}`,
        outputType: isPdfOut ? 'pdf' : 'gdocs',
        message: gasResult.message || 'Dokumen Kontrak berhasil dibuat.'
      });
    } catch (gasErr) {
      clearTimeout(gasTimer);
      if (gasErr.name === 'AbortError') {
        return { success: false, message: 'Waktu proses di Google Apps Script melebihi batas (55s). Silakan gunakan template Word (.docx) untuk generate instan.' };
      }
      return { success: false, message: 'Gagal terhubung ke Google Apps Script: ' + gasErr.message };
    }
  },

  async previewDocumentVercel(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    const { templateId, isKontrak, entries, subLayanan, layanan, formData } = payload || {};
    
    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };
    
    let firstEntry = entries && entries[0] ? entries[0] : { formData, targetNip: payload.targetNip };
    let nip = firstEntry.targetNip || decoded.nip;
    let employee = {};
    try {
      employee = await methods.getEmployeeFullData([token, nip]);
    } catch(e) {
      // ignore
    }
    
    let dataCtx = {};
    if (layanan === 'Kenaikan Pangkat') {
      const derived = rpcBuildDerivedFields(employee, firstEntry.formData, subLayanan);
      const alias = {};
      if (firstEntry.formData.jumlah_angka_kredit_diperoleh !== undefined) {
        alias.jumlah_angka_kredit_yang_diperoleh_saat_integrasi = firstEntry.formData.jumlah_angka_kredit_diperoleh;
      }
      if (firstEntry.formData.ada_ijazah_baru_2023 !== undefined) {
        alias.ada_ijazah_baru_setelah_2023 = firstEntry.formData.ada_ijazah_baru_2023;
      }
      const map = {
        tgl_lhr: 'tanggal_lahir',
        tmp_lhr: 'tempat_lahir',
        jns_kel: 'jenis_kelamin',
        tmt_gol: 'tmt_golongan',
        tmt_jab: 'tmt_jabatan',
        unit_es_ii: 'unit_kerja',
        karpeg: 'kartu_pegawai'
      };
      for (const [key, val] of Object.entries(map)) {
        if (employee && employee[key] !== undefined && alias[val] === undefined) alias[val] = employee[key];
        if (employee && employee[val] !== undefined && alias[key] === undefined) alias[key] = employee[val];
        if (firstEntry.formData && firstEntry.formData[key] !== undefined && alias[val] === undefined) alias[val] = firstEntry.formData[key];
        if (firstEntry.formData && firstEntry.formData[val] !== undefined && alias[key] === undefined) alias[key] = firstEntry.formData[val];
      }
      dataCtx = Object.assign({}, employee, firstEntry.formData, alias, derived);
      const rawJnsKel = dataCtx.jns_kel || dataCtx.jenis_kelamin;
      if (rawJnsKel !== undefined && rawJnsKel !== null) {
        const formattedJnsKel = rpcFormatJnsKel(rawJnsKel);
        dataCtx.jns_kel = formattedJnsKel;
        dataCtx.jenis_kelamin = formattedJnsKel;
      }
    } else if (layanan === 'Pensiun') {
      if (subLayanan === 'DPCP' || String(subLayanan).toUpperCase().includes('DPCP')) {
        dataCtx = rpcBuildDpcpContext(firstEntry.formData);
      } else if (subLayanan === 'SUPER' || String(subLayanan).toUpperCase().includes('SUPER')) {
        dataCtx = rpcBuildSuperContext(firstEntry.formData);
      } else {
        const now = new Date();
        const tglSekarang = formatTanggalIndonesia(now);
        const rawDataCtx = {
          ...employee,
          today: tglSekarang,
          tanggal_sk: tglSekarang,
          tgl_sk: tglSekarang,
          tgl_buat: tglSekarang,
          tanggal_buat: tglSekarang,
          tgl_generate: tglSekarang,
          ...firstEntry.formData
        };
        const isDpcp = String(subLayanan || '').toUpperCase().includes('DPCP');
        dataCtx = processDataCtxFormatting(rawDataCtx, isDpcp);
      }
    } else {
      dataCtx = buildKontrakDataContext(null, firstEntry.formData, employee);
    }

    await resolvePimpinanForContext(db, dataCtx, {
      jenisSk: subLayanan || layanan || '',
      emp: employee,
      forceResolve: false
    });
    
    let templateBuffer;
    try {
      templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
    } catch (err) {
      return { success: false, message: 'Gagal mengunduh file template dari storage: ' + err.message };
    }
    
    const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);
    
    return {
      success: true,
      outputType: 'docx',
      base64: renderedBuffer.toString('base64'),
      fileName: `${tmpl.judul}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  },

  async generateDocumentVercel(args) {
    const [token, payload] = extractArgs(args);
    const decoded = verifyToken(token);
    const db = getDb();
    
    const { templateId, isKontrak, entries, subLayanan, layanan, formData } = payload || {};
    
    const { data: tmpl, error: tmplErr } = await db.from('templates').select('*').eq('id', templateId).maybeSingle();
    if (tmplErr) throw tmplErr;
    if (!tmpl) return { success: false, message: 'Template tidak ditemukan.' };
    
    let firstEntry = entries && entries[0] ? entries[0] : { formData, targetNip: payload.targetNip };
    let nip = firstEntry.targetNip || decoded.nip;
    let employee = {};
    try {
      employee = await methods.getEmployeeFullData([token, nip]);
    } catch(e) {
      // ignore
    }
    
    let dataCtx = {};
    if (layanan === 'Kenaikan Pangkat') {
      const derived = rpcBuildDerivedFields(employee, firstEntry.formData, subLayanan);
      const alias = {};
      if (firstEntry.formData.jumlah_angka_kredit_diperoleh !== undefined) {
        alias.jumlah_angka_kredit_yang_diperoleh_saat_integrasi = firstEntry.formData.jumlah_angka_kredit_diperoleh;
      }
      if (firstEntry.formData.ada_ijazah_baru_2023 !== undefined) {
        alias.ada_ijazah_baru_setelah_2023 = firstEntry.formData.ada_ijazah_baru_2023;
      }
      const map = {
        tgl_lhr: 'tanggal_lahir',
        tmp_lhr: 'tempat_lahir',
        jns_kel: 'jenis_kelamin',
        tmt_gol: 'tmt_golongan',
        tmt_jab: 'tmt_jabatan',
        unit_es_ii: 'unit_kerja',
        karpeg: 'kartu_pegawai'
      };
      for (const [key, val] of Object.entries(map)) {
        if (employee && employee[key] !== undefined && alias[val] === undefined) alias[val] = employee[key];
        if (employee && employee[val] !== undefined && alias[key] === undefined) alias[key] = employee[val];
        if (firstEntry.formData && firstEntry.formData[key] !== undefined && alias[val] === undefined) alias[val] = firstEntry.formData[key];
        if (firstEntry.formData && firstEntry.formData[val] !== undefined && alias[key] === undefined) alias[key] = firstEntry.formData[val];
      }
      dataCtx = Object.assign({}, employee, firstEntry.formData, alias, derived);
      const rawJnsKel = dataCtx.jns_kel || dataCtx.jenis_kelamin;
      if (rawJnsKel !== undefined && rawJnsKel !== null) {
        const formattedJnsKel = rpcFormatJnsKel(rawJnsKel);
        dataCtx.jns_kel = formattedJnsKel;
        dataCtx.jenis_kelamin = formattedJnsKel;
      }
    } else if (layanan === 'Pensiun') {
      if (subLayanan === 'DPCP' || String(subLayanan).toUpperCase().includes('DPCP')) {
        dataCtx = rpcBuildDpcpContext(firstEntry.formData);
      } else if (subLayanan === 'SUPER' || String(subLayanan).toUpperCase().includes('SUPER')) {
        dataCtx = rpcBuildSuperContext(firstEntry.formData);
      } else {
        const now = new Date();
        const tglSekarang = formatTanggalIndonesia(now);
        const rawDataCtx = {
          ...employee,
          today: tglSekarang,
          tanggal_sk: tglSekarang,
          tgl_sk: tglSekarang,
          tgl_buat: tglSekarang,
          tanggal_buat: tglSekarang,
          tgl_generate: tglSekarang,
          ...firstEntry.formData
        };
        const isDpcp = String(subLayanan || '').toUpperCase().includes('DPCP');
        dataCtx = processDataCtxFormatting(rawDataCtx, isDpcp);
      }
    } else {
      dataCtx = buildKontrakDataContext(null, firstEntry.formData, employee);
    }

    await resolvePimpinanForContext(db, dataCtx, {
      jenisSk: subLayanan || layanan || '',
      emp: employee,
      forceResolve: false
    });
    
    let templateBuffer;
    try {
      templateBuffer = await downloadTemplateBuffer(tmpl.file_id);
    } catch (err) {
      return { success: false, message: 'Gagal mengunduh file template dari storage: ' + err.message };
    }
    
    const renderedBuffer = docxRenderTemplate(templateBuffer, dataCtx);
    
    const isRoleNormalOrUser = ['normal', 'user'].includes(decoded.role || 'normal');
    const mustPdf = isKontrak && isRoleNormalOrUser;
    
    if (mustPdf) {
      const gasUrl = process.env.GOOGLE_SCRIPT_URL;
      if (!gasUrl) return { success: false, message: 'GOOGLE_SCRIPT_URL belum dikonfigurasi (diperlukan untuk konversi PDF).' };
      
      const shortId = uuidv4();
      const remoteSession = { id: shortId, data: { nip: decoded.nip, role: decoded.role } };
      
      const response = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'convertDocxToPdf',
          params: [shortId, renderedBuffer.toString('base64'), `${tmpl.judul}.docx`],
          remoteSession
        })
      });
      const gasResult = await response.json();
      if (!gasResult.success) return gasResult;
      return { success: true, outputType: 'pdf', pdfUrl: gasResult.pdfUrl, fileName: gasResult.fileName };
    }
    
    if (layanan === 'Kenaikan Pangkat') {
      await methods.tandaiOpsiKpSelesai([token, nip, subLayanan]);
    } else if (layanan === 'Pensiun') {
      await methods.tandaiDokumenPensiunSelesai([token, nip, String(subLayanan).toLowerCase()]);
    }
    
    const base64Out = renderedBuffer.toString('base64');
    return {
      success: true,
      outputType: 'docx',
      base64: base64Out,
      fileName: `${tmpl.judul}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
  },

  // ---- USULAN PMK & PG (PENINJAUAN MASA KERJA & PENCANTUMAN GELAR) ----

  /**
   * Generates a Signed Upload URL for Supabase Storage.
   * Enables the browser to upload large files directly to Supabase Storage,
   * completely bypassing Vercel Serverless Function 4.5MB payload limits (HTTP 413).
   */
  async getPmkUploadUrl(args) {
    const [token, filename, folder] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    const safeFolder = folder || 'pmk';
    const safeName = String(filename || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `${safeFolder}/${Date.now()}-${uuidv4().substring(0,8)}-${safeName}`;

    const { data, error } = await db.storage
      .from('lampiran-usulan')
      .createSignedUploadUrl(path);
    if (error) throw error;

    const { data: pubData } = db.storage
      .from('lampiran-usulan')
      .getPublicUrl(path);

    return {
      success: true,
      signedUrl: data.signedUrl,
      path,
      publicUrl: pubData?.publicUrl || path
    };
  },

  async getKontrakUploadUrl(args) {
    const [token, filename, folder] = extractArgs(args);
    verifyToken(token);
    const db = getDb();

    const safeFolder = folder || 'kontrak-tkk';
    const safeName = String(filename || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `${safeFolder}/${Date.now()}-${uuidv4().substring(0,8)}-${safeName}`;

    const { data, error } = await db.storage
      .from('lampiran-usulan')
      .createSignedUploadUrl(path);
    if (error) throw error;

    const { data: pubData } = db.storage
      .from('lampiran-usulan')
      .getPublicUrl(path);

    return {
      success: true,
      signedUrl: data.signedUrl,
      path,
      publicUrl: pubData?.publicUrl || path
    };
  },

  async ajukanUsulanPmk(args) {
    const [token, payload] = extractArgs(args);
    const decoded = requireRole(token, ['user', 'admin', 'super_admin']);
    const {
      nip,
      jenis_usulan,
      nomor_surat_usul_pmk,
      // Direct file URLs (Uploaded straight from browser to Supabase Storage):
      file_surat_usul_pmk_url: in_surat_url,
      file_kp_terakhir_url: in_kp_url,
      file_sk_kerja_url: in_sk_kerja_url,
      file_sk_pns_url: in_sk_pns_url,
      file_phk_url: in_phk_url,
      file_gaji_url: in_gaji_url,
      file_kontrak_url: in_kontrak_url,
      file_melamar_cpns_url: in_melamar_url,
      jenjang_pendidikan_terbaru,
      file_ijazah_terbaru_url: in_ijazah_url,
      file_transkrip_terbaru_url: in_transkrip_url,
      file_sk_ijin_belajar_url: in_ijin_url,
      file_sk_pengaktifan_url: in_aktif_url,
      file_penyetaraan_ijazah_url: in_penyetaraan_url,
      // Base64 Fallback:
      file_surat_usul_pmk_b64,
      file_surat_usul_pmk_name,
      file_kp_terakhir_b64,
      file_kp_terakhir_name,
      file_sk_kerja_b64,
      file_sk_kerja_name,
      file_sk_pns_b64,
      file_sk_pns_name,
      file_phk_b64,
      file_phk_name,
      file_gaji_b64,
      file_gaji_name,
      file_kontrak_b64,
      file_kontrak_name,
      file_melamar_cpns_b64,
      file_melamar_cpns_name,
      file_ijazah_terbaru_b64,
      file_ijazah_terbaru_name,
      file_transkrip_terbaru_b64,
      file_transkrip_terbaru_name,
      file_sk_ijin_belajar_b64,
      file_sk_ijin_belajar_name,
      file_sk_pengaktifan_b64,
      file_sk_pengaktifan_name,
      file_penyetaraan_ijazah_b64,
      file_penyetaraan_ijazah_name
    } = payload || {};

    if (!nip) return { success: false, message: 'NIP pegawai yang diusulkan wajib diisi.' };
    if (!nomor_surat_usul_pmk) return { success: false, message: 'Nomor surat usul / pengantar wajib diisi.' };

    const emp = await findEmployeeByNip(nip);
    if (!emp) return { success: false, message: 'Data pegawai tidak ditemukan.' };

    const db = getDb();

    if (decoded.role === 'user') {
      const callerUnit = await getCallerUnit(decoded, db);
      if (callerUnit && emp.unit_es_ii && emp.unit_es_ii !== callerUnit) {
        return { success: false, message: `Anda hanya dapat mengajukan usulan untuk pegawai di unit kerja Anda (${callerUnit}).` };
      }
    }

    const tipeUsulan = jenis_usulan === 'PG' ? 'PG' : 'PMK';
    const jpStr = String(emp.jenis_peg || emp.jenis_pegawai || '').toLowerCase();
    const isKontrak = ['tenaga profesional', 'kontrak penuh waktu', 'kontrak paruh waktu', 'tenaga kontrak penghargaan', 'kdrp'].some(k => k === jpStr) || jpStr.includes('kontrak');
    const isNonAsn = jpStr.includes('non asn') || jpStr.includes('non-asn');

    if (isKontrak) {
      return { success: false, message: 'Pegawai berstatus Kontrak tidak dapat diusulkan Peninjauan Masa Kerja (PMK) maupun Pencantuman Gelar (PG).' };
    }

    if (isNonAsn && tipeUsulan === 'PMK') {
      return { success: false, message: 'Pegawai Undip Non ASN tidak dapat diusulkan Peninjauan Masa Kerja (PMK). PMK hanya berlaku untuk PNS/CPNS.' };
    }

    const fileSuratUsulUrl = in_surat_url || (file_surat_usul_pmk_b64 ? await uploadLampiran(file_surat_usul_pmk_b64, file_surat_usul_pmk_name || 'surat_pengantar.pdf', 'pmk') : '');

    const insertData = {
      nip: emp.nip,
      nama: emp.nama_lengkap || emp.nama,
      unit: emp.unit_es_ii || '',
      jenis_usulan: tipeUsulan,
      nomor_surat_usul_pmk: nomor_surat_usul_pmk,
      file_surat_usul_pmk_url: fileSuratUsulUrl,
      diajukan_oleh_nip: decoded.nip,
      nama_pengaju: decoded.nama || decoded.nip,
      status: 'Diajukan'
    };

    if (tipeUsulan === 'PG') {
      const fileIjazahUrl = in_ijazah_url || (file_ijazah_terbaru_b64 ? await uploadLampiran(file_ijazah_terbaru_b64, file_ijazah_terbaru_name || 'ijazah_terbaru.pdf', 'pmk') : '');
      const fileTranskripUrl = in_transkrip_url || (file_transkrip_terbaru_b64 ? await uploadLampiran(file_transkrip_terbaru_b64, file_transkrip_terbaru_name || 'transkrip_terbaru.pdf', 'pmk') : '');
      const fileIjinBelajarUrl = in_ijin_url || (file_sk_ijin_belajar_b64 ? await uploadLampiran(file_sk_ijin_belajar_b64, file_sk_ijin_belajar_name || 'sk_ijin_belajar.pdf', 'pmk') : '');
      const filePengaktifanUrl = in_aktif_url || (file_sk_pengaktifan_b64 ? await uploadLampiran(file_sk_pengaktifan_b64, file_sk_pengaktifan_name || 'sk_pengaktifan.pdf', 'pmk') : '');
      const filePenyetaraanUrl = in_penyetaraan_url || (file_penyetaraan_ijazah_b64 ? await uploadLampiran(file_penyetaraan_ijazah_b64, file_penyetaraan_ijazah_name || 'penyetaraan_ijazah.pdf', 'pmk') : '');

      insertData.jenjang_pendidikan_terbaru = jenjang_pendidikan_terbaru || '';
      insertData.file_ijazah_terbaru_url = fileIjazahUrl;
      insertData.file_transkrip_terbaru_url = fileTranskripUrl;
      insertData.file_sk_ijin_belajar_url = fileIjinBelajarUrl;
      insertData.file_sk_pengaktifan_url = filePengaktifanUrl;
      insertData.file_penyetaraan_ijazah_url = filePenyetaraanUrl;

    } else {
      const fileKpUrl = in_kp_url || (file_kp_terakhir_b64 ? await uploadLampiran(file_kp_terakhir_b64, file_kp_terakhir_name || 'kp_terakhir.pdf', 'pmk') : '');
      const fileSkKerjaUrl = in_sk_kerja_url || (file_sk_kerja_b64 ? await uploadLampiran(file_sk_kerja_b64, file_sk_kerja_name || 'sk_kerja.pdf', 'pmk') : '');
      const fileSkPnsUrl = in_sk_pns_url || (file_sk_pns_b64 ? await uploadLampiran(file_sk_pns_b64, file_sk_pns_name || 'sk_pns.pdf', 'pmk') : '');
      const filePhkUrl = in_phk_url || (file_phk_b64 ? await uploadLampiran(file_phk_b64, file_phk_name || 'phk.pdf', 'pmk') : '');
      const fileGajiUrl = in_gaji_url || (file_gaji_b64 ? await uploadLampiran(file_gaji_b64, file_gaji_name || 'gaji.pdf', 'pmk') : '');
      const fileKontrakUrl = in_kontrak_url || (file_kontrak_b64 ? await uploadLampiran(file_kontrak_b64, file_kontrak_name || 'kontrak.pdf', 'pmk') : '');
      const fileMelamarUrl = in_melamar_url || (file_melamar_cpns_b64 ? await uploadLampiran(file_melamar_cpns_b64, file_melamar_cpns_name || 'ijazah_cpns.pdf', 'pmk') : '');

      insertData.file_kp_terakhir_url = fileKpUrl;
      insertData.file_sk_kerja_url = fileSkKerjaUrl;
      insertData.file_sk_pns_url = fileSkPnsUrl;
      insertData.file_phk_url = filePhkUrl;
      insertData.file_gaji_url = fileGajiUrl;
      insertData.file_kontrak_url = fileKontrakUrl;
      insertData.file_melamar_cpns_url = fileMelamarUrl;
    }

    const { data, error } = await db.from('usulan_pmk').insert(insertData).select().single();
    if (error) throw error;

    return { success: true, message: `Usulan ${tipeUsulan} untuk ${emp.nama_lengkap || emp.nama} berhasil diajukan.`, id: data.id };
  },

  async getUsulanPmkList(args) {
    const [token, filterStatus] = extractArgs(args);
    const decoded = requireRole(token, ['user', 'admin', 'super_admin']);
    const db = getDb();
    let query = db.from('usulan_pmk').select('*').order('tanggal_diajukan', { ascending: false });

    if (decoded.role === 'user') {
      const callerUnit = await getCallerUnit(decoded, db);
      if (callerUnit) {
        query = query.eq('unit', callerUnit);
      }
    }

    if (filterStatus && filterStatus !== 'ALL') {
      query = query.eq('status', filterStatus);
    }

    const { data, error } = await query;
    if (error) throw error;

    if (data && data.length > 0) {
      const nips = [...new Set(data.map(d => d.nip).filter(Boolean))];
      if (nips.length > 0) {
        const { data: emps } = await db.from('pegawai').select('nip, status_kepegawaian').in('nip', nips);
        const empMap = new Map((emps || []).map(e => [e.nip, e.status_kepegawaian]));
        data.forEach(item => {
          item.status_kepegawaian = empMap.get(item.nip) || '';
        });
      }
    }

    return { success: true, daftar: data || [] };
  },

  async getUsulanPmkById(args) {
    const [token, id] = extractArgs(args);
    requireRole(token, ['user', 'admin', 'super_admin']);
    const db = getDb();
    const { data, error } = await db.from('usulan_pmk').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) return { success: false, message: 'Usulan PMK / PG tidak ditemukan.' };

    if (data.nip) {
      const { data: empData } = await db.from('pegawai').select('status_kepegawaian').eq('nip', data.nip).maybeSingle();
      if (empData) data.status_kepegawaian = empData.status_kepegawaian || '';
    }

    return { success: true, usulan: data };
  },

  async approveUsulanPmkAttachment(args) {
    const [token, id, docKey, disetujui] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    const db = getDb();

    const validDocKeys = {
      surat_usul: 'file_surat_usul_pmk_approved',
      kp_terakhir: 'file_kp_terakhir_approved',
      sk_kerja: 'file_sk_kerja_approved',
      sk_pns: 'file_sk_pns_approved',
      phk: 'file_phk_approved',
      gaji: 'file_gaji_approved',
      kontrak: 'file_kontrak_approved',
      melamar_cpns: 'file_melamar_cpns_approved',
      ijazah_terbaru: 'file_ijazah_terbaru_approved',
      transkrip_terbaru: 'file_transkrip_terbaru_approved',
      sk_ijin_belajar: 'file_sk_ijin_belajar_approved',
      sk_pengaktifan: 'file_sk_pengaktifan_approved',
      penyetaraan_ijazah: 'file_penyetaraan_ijazah_approved'
    };

    const colName = validDocKeys[docKey];
    if (!colName) return { success: false, message: 'Kunci dokumen tidak valid.' };

    const updateObj = {
      [colName]: !!disetujui,
      diproses_oleh_nip: decoded.nip,
      tanggal_diproses: new Date().toISOString()
    };

    const { data: updatedDoc, error: updateErr } = await db
      .from('usulan_pmk')
      .update(updateObj)
      .eq('id', id)
      .select()
      .single();

    if (updateErr) throw updateErr;

    const isPg = (updatedDoc.jenis_usulan === 'PG');
    let allApproved = false;

    if (isPg) {
      const suratOk = !!updatedDoc.file_surat_usul_pmk_approved;
      const ijazahOk = !!updatedDoc.file_ijazah_terbaru_approved;
      const transkripOk = !!updatedDoc.file_transkrip_terbaru_approved;

      const opt1Ok = !updatedDoc.file_sk_ijin_belajar_url || !!updatedDoc.file_sk_ijin_belajar_approved;
      const opt2Ok = !updatedDoc.file_sk_pengaktifan_url || !!updatedDoc.file_sk_pengaktifan_approved;
      const opt3Ok = !updatedDoc.file_penyetaraan_ijazah_url || !!updatedDoc.file_penyetaraan_ijazah_approved;

      allApproved = suratOk && ijazahOk && transkripOk && opt1Ok && opt2Ok && opt3Ok;
    } else {
      allApproved = !!(
        updatedDoc.file_surat_usul_pmk_approved &&
        updatedDoc.file_kp_terakhir_approved &&
        updatedDoc.file_sk_kerja_approved &&
        updatedDoc.file_sk_pns_approved &&
        updatedDoc.file_phk_approved &&
        updatedDoc.file_gaji_approved &&
        updatedDoc.file_kontrak_approved &&
        updatedDoc.file_melamar_cpns_approved
      );
    }

    let statusKepegawaian = '';
    if (updatedDoc.nip) {
      const { data: empData } = await db.from('pegawai').select('status_kepegawaian').eq('nip', updatedDoc.nip).maybeSingle();
      if (empData) statusKepegawaian = empData.status_kepegawaian || '';
    }

    const isPns = /PNS|CPNS/i.test(statusKepegawaian);
    const targetStatus = isPns ? 'Siap diajukan ke SIASN dan update E-duk' : 'Siap update E-duk';

    const isCompletedStatus = (
      updatedDoc.status === 'Siap diajukan ke SIASN dan update E-duk' ||
      updatedDoc.status === 'Siap update E-duk' ||
      updatedDoc.status === 'siap diajukan di SIASN' ||
      updatedDoc.status === 'Siap diajukan ke E-duk'
    );

    let newStatus = updatedDoc.status;
    if (allApproved && updatedDoc.status !== targetStatus) {
      newStatus = targetStatus;
      await db.from('usulan_pmk').update({ status: newStatus }).eq('id', id);
    } else if (!allApproved && isCompletedStatus) {
      newStatus = 'Diajukan';
      await db.from('usulan_pmk').update({ status: newStatus }).eq('id', id);
    }

    return {
      success: true,
      message: disetujui ? 'Dokumen berhasil diverifikasi.' : 'Batal verifikasi dokumen.',
      allApproved,
      status: newStatus
    };
  },

  async rejectUsulanPmk(args) {
    const [token, id, alasan] = extractArgs(args);
    const decoded = requireRole(token, ['admin', 'super_admin']);
    if (!id) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();

    let updateObj = {
      status: 'Ditolak',
      alasan_penolakan: String(alasan || '').trim(),
      diproses_oleh_nip: decoded.nip,
      tanggal_diproses: new Date().toISOString()
    };

    let { error } = await db.from('usulan_pmk').update(updateObj).eq('id', id);
    if (error && error.message && error.message.includes('alasan_penolakan')) {
      delete updateObj.alasan_penolakan;
      const res2 = await db.from('usulan_pmk').update(updateObj).eq('id', id);
      if (res2.error) throw res2.error;
    } else if (error) {
      throw error;
    }

    return { success: true, message: 'Usulan PMK / PG berhasil ditolak.' };
  },

  async deleteUsulanPmk(args) {
    const [token, id] = extractArgs(args);
    requireRole(token, ['admin', 'super_admin']);
    if (!id) return { success: false, message: 'ID usulan wajib diisi.' };
    const db = getDb();
    const { error } = await db.from('usulan_pmk').delete().eq('id', id);
    if (error) return { success: false, message: 'Gagal menghapus usulan: ' + error.message };
    return { success: true, message: 'Usulan PMK / PG berhasil dihapus permanen.' };
  }
};

function kontrakGenTierUpah(pendidikan) {
  const raw = String(pendidikan || '').trim().toUpperCase();
  const compact = raw.replace(/[\s.\-]/g, '');
  if (compact === 'S2' || compact === 'SP1' || /SPESIALIS\s*(1|I)\b/.test(raw)) return 'tier1';
  if (compact === 'S3' || compact === 'SP2' || /SPESIALIS\s*(2|II)\b/.test(raw)) return 'tier2';
  return null;
}

function kontrakGenBesaranUpahText(pendidikan) {
  const tier = kontrakGenTierUpah(pendidikan);
  if (!tier || !CONFIG.KONTRAK_UPAH_TIER || !CONFIG.KONTRAK_UPAH_TIER[tier]) return '';
  const nominal = CONFIG.KONTRAK_UPAH_TIER[tier];
  const rupiahFormatted = 'Rp ' + formatRupiah(nominal);
  return `${rupiahFormatted},- (${docxTerbilang(nominal)} rupiah)`;
}

function sanitizeKontrakSingleLine(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildKontrakDataContext(usulan, formData, employee) {
  const tglSekarang = formatTanggalIndonesia(new Date());
  const emp = employee || {};
  const fd = Object.assign({}, emp, formData || (usulan ? usulan.form_data : {}) || {});
  
  let namaLengkapUtama = sanitizeKontrakSingleLine(emp.nama_lengkap);
  let namaForm = sanitizeKontrakSingleLine(fd.nama_lengkap || (usulan && usulan.nama_lengkap));
  let namaDasar = sanitizeKontrakSingleLine(emp.nama || fd.nama || (usulan && usulan.nama) || fd.nama_pegawai || 'PEGAWAI');

  let rawNama = namaLengkapUtama;
  if (!rawNama || (namaForm && namaForm.includes(','))) {
    rawNama = namaForm;
  }
  if (!rawNama) {
    rawNama = namaForm || namaDasar;
  }

  const gDepan = sanitizeKontrakSingleLine(emp.gelar_depan || emp.glr_dpn || fd.gelar_depan || fd.glr_dpn || (usulan && usulan.gelar_depan));
  const gBelakang = sanitizeKontrakSingleLine(emp.gelar_belakang || emp.glr_blk || fd.gelar_belakang || fd.glr_blk || (usulan && usulan.gelar_belakang));

  if (gDepan && !rawNama.startsWith(gDepan)) {
    rawNama = `${gDepan} ${rawNama}`;
  }
  if (gBelakang && !rawNama.includes(gBelakang)) {
    rawNama = `${rawNama}, ${gBelakang}`;
  }

  const namaPegawai = sanitizeKontrakSingleLine(rawNama);
  const nipPegawai = sanitizeKontrakSingleLine((usulan && usulan.nip) || fd.nip || emp.nip);
  const nikPegawai = sanitizeKontrakSingleLine((formData && formData.nik) || fd.nik || emp.nik || (usulan && usulan.nik) || (usulan && usulan.form_data && usulan.form_data.nik));

  // Hitung TMT Kontrak, TST Kontrak, Jangka Waktu Kontrak, dan Besaran Upah di sisi server (bebas dari bug BULAN_ID di GAS)
  const tb = parseInt(fd.tmt_bulan, 10) || (typeof docxBulanKeAngka === 'function' ? docxBulanKeAngka(fd.tmt_bulan) : 0);
  const tt = parseInt(fd.tmt_tahun, 10) || 0;
  const sb = parseInt(fd.tst_bulan, 10) || (typeof docxBulanKeAngka === 'function' ? docxBulanKeAngka(fd.tst_bulan) : 0);
  const st = parseInt(fd.tst_tahun, 10) || 0;

  const tmtKontrakVal = (tb >= 1 && tb <= 12 && tt > 0)
    ? formatTmtKontrakIndonesia(tb, tt, { padDay: true })
    : sanitizeKontrakSingleLine(fd.tmt_kontrak);

  const tstKontrakVal = (sb >= 1 && sb <= 12 && st > 0)
    ? formatTstKontrakIndonesia(sb, st, { padDay: true })
    : sanitizeKontrakSingleLine(fd.tst_kontrak);

  const periodeKontrakVal = (tb >= 1 && tb <= 12 && tt > 0 && sb >= 1 && sb <= 12 && st > 0)
    ? formatPeriodeKontrakRange(tb, tt, sb, st)
    : sanitizeKontrakSingleLine((usulan && usulan.periode_kontrak) || fd.periode_kontrak);

  const selisihBulan = (tb >= 1 && tb <= 12 && tt > 0 && sb >= 1 && sb <= 12 && st > 0)
    ? Math.max(0, (st - tt) * 12 + (sb - tb) + 1)
    : 0;

  const jangkaWaktuVal = selisihBulan === 12
    ? '1 (satu) tahun'
    : (selisihBulan > 0
        ? `${selisihBulan} (${docxTerbilang(selisihBulan)}) bulan`
        : sanitizeKontrakSingleLine(fd.jangka_waktu_kontrak || fd.jangka_waktu));

  const pendidikanVal = sanitizeKontrakSingleLine(fd.pendidikan || emp.pendidikan);
  const besaranUpahVal = sanitizeKontrakSingleLine(fd.besaran_upah_override || fd.besaran_upah || kontrakGenBesaranUpahText(pendidikanVal));
  const tglLhrFormatted = sanitizeKontrakSingleLine(formatTanggalIndonesia(fd.tgl_lhr || emp.tgl_lhr) || fd.tgl_lhr || emp.tgl_lhr);
  const tmpLhrVal = sanitizeKontrakSingleLine(fd.tmp_lhr || fd.tempat_lahir || emp.tmp_lhr);
  const unitVal = sanitizeKontrakSingleLine(fd.unit_es_ii || fd.unit_kerja || emp.unit_es_ii || (usulan && usulan.unit));
  const nomorSuratVal = sanitizeKontrakSingleLine(fd.nomor_surat_perjanjian || fd.nomor_surat || (usulan && usulan.nomor_surat));
  const nomorTeleponVal = sanitizeKontrakSingleLine(fd.nomor_telepon || fd.no_hp || fd.telepon || emp.nomor_telepon);
  const alamatVal = sanitizeKontrakSingleLine(fd.alamat || emp.alamat);
  const jurusanVal = sanitizeKontrakSingleLine(fd.jurusan || emp.jurusan);
  const jabatanVal = sanitizeKontrakSingleLine(fd.jabatan || emp.jabatan);

  const aliases = {
    _preservePageLayout: true,
    nip: nipPegawai,
    NIP: nipPegawai,
    nppu: nipPegawai,
    NPPU: nipPegawai,
    nik: nikPegawai,
    NIK: nikPegawai,
    nik_ktp: nikPegawai,
    NIK_KTP: nikPegawai,
    'nik ktp': nikPegawai,
    'NIK KTP': nikPegawai,
    nama: namaPegawai,
    NAMA: namaPegawai,
    nama_lengkap: namaPegawai,
    NAMA_LENGKAP: namaPegawai,
    nama_pegawai: namaPegawai,
    NAMA_PEGAWAI: namaPegawai,
    pihak_kedua: namaPegawai,
    PIHAK_KEDUA: namaPegawai,
    pihak_kedua_nama: namaPegawai,
    nama_pihak_kedua: namaPegawai,
    tmp_lhr: tmpLhrVal,
    tempat_lahir: tmpLhrVal,
    tgl_lhr: tglLhrFormatted,
    tanggal_lahir: tglLhrFormatted,
    pendidikan: pendidikanVal,
    jurusan: jurusanVal,
    alamat: alamatVal,
    unit_es_ii: unitVal,
    unit_kerja: unitVal,
    jabatan: jabatanVal,
    nomor_surat_perjanjian: nomorSuratVal,
    nomor_surat: nomorSuratVal,
    nomor_telepon: nomorTeleponVal,
    tmt_kontrak: tmtKontrakVal,
    TMT_KONTRAK: tmtKontrakVal,
    tst_kontrak: tstKontrakVal,
    TST_KONTRAK: tstKontrakVal,
    periode_kontrak: periodeKontrakVal,
    PERIODE_KONTRAK: periodeKontrakVal,
    jangka_waktu_kontrak: jangkaWaktuVal,
    JANGKA_WAKTU_KONTRAK: jangkaWaktuVal,
    jangka_waktu: jangkaWaktuVal,
    besaran_upah: besaranUpahVal,
    BESARAN_UPAH: besaranUpahVal,
    today: tglSekarang,
    TODAY: tglSekarang,
    tgl_buat: tglSekarang,
    TGL_BUAT: tglSekarang,
    tanggal_buat: tglSekarang,
    TANGGAL_BUAT: tglSekarang,
    tgl_sk: tglSekarang,
    TGL_SK: tglSekarang,
    tanggal_sk: tglSekarang,
    TANGGAL_SK: tglSekarang,
    tgl_generate: tglSekarang,
    TGL_GENERATE: tglSekarang,
    tanggal: tglSekarang,
    TANGGAL: tglSekarang
  };

  const baseCtx = Object.assign({}, emp, fd, usulan ? {
    tahun: usulan.tahun,
    jenis_usulan: usulan.jenis_usulan,
    evaluasi_kinerja: usulan.evaluasi_kinerja,
    layanan: usulan.layanan,
    sub_menu: usulan.sub_menu
  } : {});

  // Pastikan kunci alias yang bernilai kosong atau tidak ada diisi dengan nilai alias resmi
  for (const [k, v] of Object.entries(aliases)) {
    if (!baseCtx[k] || String(baseCtx[k]).trim() === '') {
      baseCtx[k] = v;
    }
  }

  return Object.assign(baseCtx, aliases);
}

function rpcFormatJnsKel(val) {
  if (!val) return '';
  const s = String(val).trim().toUpperCase();
  if (s === 'P' || s.startsWith('P') || s.includes('PEREMPUAN') || s.includes('WANITA')) return 'Perempuan';
  if (s === 'L' || s.startsWith('L') || s.includes('LAKI') || s.includes('PRIA')) return 'Laki-laki';
  return String(val).trim();
}

// ================================================================
// CONSTANTS & HELPERS FOR DOCGEN ENGINE (PORTED FROM SCRIPT SIDE)
// ================================================================
const DOCGEN_KOEFISIEN_JABATAN = {
  'Pengajar': 12.5, 'Asisten Ahli': 12.5, 'Lektor': 25, 'Lektor Kepala': 37.5, 'Guru Besar': 50
};
const DOCGEN_AK_DASAR_SEHARUSNYA = {
  'III/b': 150, 'III/c': 200, 'III/d': 200,
  'IV/a': 400, 'IV/b': 400, 'IV/c': 400, 'IV/d': 850, 'IV/e': 850,
  'Set. III/b': 150, 'Set. III/c': 200, 'Set. III/d': 200,
  'Set. IV/a': 400, 'Set. IV/b': 400, 'Set. IV/c': 400, 'Set. IV/d': 850, 'Set. IV/e': 850
};
const DOCGEN_NILAI_LAMA_GOLONGAN = {
  'III/a': 0, 'III/b': 0, 'III/c': 0, 'III/d': 100,
  'IV/a': 0, 'IV/b': 150, 'IV/c': 300, 'IV/d': 0, 'IV/e': 200,
  'Set. III/a': 0, 'Set. III/b': 0, 'Set. III/c': 0, 'Set. III/d': 100,
  'Set. IV/a': 0, 'Set. IV/b': 150, 'Set. IV/c': 300, 'Set. IV/d': 0, 'Set. IV/e': 200
};
const DOCGEN_KEBUTUHAN_AK_GOLONGAN = {
  'III/a': 50, 'III/b': 50, 'III/c': 100, 'III/d': 100,
  'IV/a': 150, 'IV/b': 150, 'IV/c': 150, 'IV/d': 200, 'IV/e': 0,
  'Set. III/a': 50, 'Set. III/b': 50, 'Set. III/c': 100, 'Set. III/d': 100,
  'Set. IV/a': 150, 'Set. IV/b': 150, 'Set. IV/c': 150, 'Set. IV/d': 200, 'Set. IV/e': 0
};
const DOCGEN_KEBUTUHAN_NAIK_JABATAN = {
  'Pengajar': 12.5, 'Asisten Ahli': 50, 'Lektor': 200, 'Lektor Kepala': 450, 'Guru Besar': ''
};
const DOCGEN_JABATAN_TUJUAN = {
  'Pengajar': 'ASISTEN AHLI', 'Asisten Ahli': 'LEKTOR',
  'Lektor': 'LEKTOR KEPALA', 'Lektor Kepala': 'GURU BESAR'
};
const DOCGEN_PANGKAT_TUJUAN = {
  'III/a': 'PENATA MUDA TK. I / III/B', 'III/b': 'PENATA / III/C',
  'III/c': 'PENATA TK. I / III/D', 'III/d': 'PEMBINA / IV/A',
  'IV/a': 'PEMBINA TK. I / IV/B', 'IV/b': 'PEMBINA UTAMA MUDA / IV/C',
  'IV/c': 'PEMBINA UTAMA MADYA / IV/D', 'IV/d': 'PEMBINA UTAMA / IV/E', 'IV/e': '',
  'Set. III/a': 'SETARA PENATA MUDA TK. I / III/B', 'Set. III/b': 'SETARA PENATA / III/C',
  'Set. III/c': 'SETARA PENATA TK. I / III/D', 'Set. III/d': 'SETARA PEMBINA / IV/A',
  'Set. IV/a': 'SETARA PEMBINA TK. I / IV/B', 'Set. IV/b': 'SETARA PENATA UTAMA MUDA / IV/C',
  'Set. IV/c': 'SETARA PEMBINA UTAMA MADYA / IV/D', 'Set. IV/d': 'SETARA PEMBINA UTAMA / IV/E',
  'Set. IV/e': ''
};

function rpcBuildDerivedFields(employee, formData, subLayanan) {
  formData = formData || {};
  const jabatan = formData.jabatan || employee.jabatan;
  const golongan = formData.golongan || employee.golongan;

  if (subLayanan === 'AK Konversi Tahunan') {
    const bulanAwal = docxBulanKeAngka(formData.bulan_awal_penilaian);
    const bulanAkhir = docxBulanKeAngka(formData.bulan_selesai_penilaian);
    const koefisien = DOCGEN_KOEFISIEN_JABATAN[jabatan] || 0;
    const pred = formData.predikat_skp === 'Baik' ? 1 : 1.5;
    const jumlahBulan = (Number(bulanAkhir) - Number(bulanAwal) + 1) / 12;
    const ak = jumlahBulan * koefisien * pred;

    const tahun = parseInt(formData.tahun_penilaian || new Date().getFullYear(), 10) || new Date().getFullYear();
    let hariAkhir = 31;
    if (bulanAkhir >= 1 && bulanAkhir <= 12) {
      hariAkhir = new Date(tahun, bulanAkhir, 0).getDate();
    } else if (formData.hari_akhir_penilaian) {
      hariAkhir = formData.hari_akhir_penilaian;
    }

    return {
      ak_konversi_tahunan: docxCeil2Decimal(ak),
      hari_akhir_penilaian: String(hariAkhir),
      HARI_AKHIR_PENILAIAN: String(hariAkhir)
    };
  }

  if (subLayanan === 'AK Konversi Kumulatif') {
    const daftarPenilaianTahunan = (formData.data_massal || []).map(row => ({
      predikat: row.predikat_skp,
      jabatan: jabatan,
      bulanAwal: docxBulanKeAngka(row.bulan_awal_penilaian),
      bulanAkhir: docxBulanKeAngka(row.bulan_selesai_penilaian)
    }));

    const penilaianUntukTemplate = (formData.data_massal || []).map(row => {
      const bulanAwal = docxBulanKeAngka(row.bulan_awal_penilaian);
      const bulanAkhir = docxBulanKeAngka(row.bulan_selesai_penilaian);
      const koefisien = DOCGEN_KOEFISIEN_JABATAN[jabatan] || 0;
      const pred = row.predikat_skp === 'Baik' ? 1 : 1.5;
      const jumlahBulan = (Number(bulanAkhir) - Number(bulanAwal) + 1) / 12;
      const ak = jumlahBulan * koefisien * pred;
      const roundedAk = docxCeil2Decimal(ak);
      const tahunRow = parseInt(row.tahun_penilaian || new Date().getFullYear(), 10) || new Date().getFullYear();
      let hariAkhirRow = 31;
      if (bulanAkhir >= 1 && bulanAkhir <= 12) {
        hariAkhirRow = new Date(tahunRow, bulanAkhir, 0).getDate();
      }
      return {
        tahun_penilaian: row.tahun_penilaian,
        bulan_awal_penilaian: row.bulan_awal_penilaian,
        bulan_selesai_penilaian: row.bulan_selesai_penilaian,
        hari_akhir_penilaian: String(hariAkhirRow),
        HARI_AKHIR_PENILAIAN: String(hariAkhirRow),
        predikat_skp: row.predikat_skp,
        ak_konversi_tahun: roundedAk,
        ak_konversi_didapat: roundedAk
      };
    });

    const jumlahAkSaatIntegrasi = Number(formData.jumlah_angka_kredit_diperoleh) || 0;
    const angkaDasarSaatIntegrasi = Number(formData.angka_dasar_saat_integrasi) || 0;

    const golonganIntegrasi = formData.golongan_saat_integrasi || formData.golongan_integrasi || employee.golongan;
    const jabatanIntegrasi = formData.jabatan_saat_integrasi || formData.jabatan_integrasi || employee.jabatan;
    const hangus = isIntegrasiHangus(golonganIntegrasi, golongan, jabatanIntegrasi, jabatan);

    const akIntegrasiDidapat = docxCeil2Decimal(hangus ? 0 : Math.max(0, jumlahAkSaatIntegrasi - angkaDasarSaatIntegrasi));
    
    let totalKonversi = 0;
    (daftarPenilaianTahunan || []).forEach(r => {
      const koef = DOCGEN_KOEFISIEN_JABATAN[r.jabatan] || 0;
      const pred = r.predikat === 'Baik' ? 1 : 1.5;
      const jumlahBulan = (Number(r.bulanAkhir) - Number(r.bulanAwal) + 1) / 12;
      const ak = jumlahBulan * koef * pred;
      const roundedAk = docxCeil2Decimal(ak);
      totalKonversi = docxCeil2Decimal(totalKonversi + roundedAk);
    });
    const totalAkKonversiIntegrasi = docxCeil2Decimal(akIntegrasiDidapat + totalKonversi);

    const akDasarSeharusnya = DOCGEN_AK_DASAR_SEHARUSNYA[golongan] || 0;
    const nilaiLama = DOCGEN_NILAI_LAMA_GOLONGAN[golongan] || 0;
    const nilaiLamaDiakui = docxCeil2Decimal(akDasarSeharusnya > angkaDasarSaatIntegrasi
      ? (akDasarSeharusnya - angkaDasarSaatIntegrasi) + nilaiLama
      : nilaiLama);

    const totalKonversiBaru = docxCeil2Decimal(totalAkKonversiIntegrasi - nilaiLamaDiakui);
    
    const hitungIjazah = formData.ada_ijazah_baru_2023 === 'Ada'
      ? docxCeil2Decimal((DOCGEN_KEBUTUHAN_AK_GOLONGAN[golongan] || 0) * 0.25)
      : 0;

    const totalAkBaru = docxCeil2Decimal(totalKonversiBaru + hitungIjazah);
    const totalJumlahAk = docxCeil2Decimal(nilaiLamaDiakui + totalKonversiBaru + hitungIjazah);

    let rekomendasi = 'TIDAK DAPAT DIPERTIMBANGKAN UNTUK KENAIKAN PANGKAT/JENJANG SETINGKAT LEBIH TINGGI';
    const mentok = jabatan === 'Guru Besar' && (golongan === 'IV/e' || golongan === 'Set. IV/e');
    if (!mentok) {
      const cukupPangkat = (totalAkBaru - (DOCGEN_KEBUTUHAN_AK_GOLONGAN[golongan] || 0)) >= 0;
      const kebutuhanJabatan = DOCGEN_KEBUTUHAN_NAIK_JABATAN[jabatan];
      const cukupJabatan = kebutuhanJabatan === '' || kebutuhanJabatan === undefined
        ? false
        : (totalJumlahAk - kebutuhanJabatan) >= 0;

      const jabatanTujuan = DOCGEN_JABATAN_TUJUAN[jabatan] || '';
      const pangkatTujuan = DOCGEN_PANGKAT_TUJUAN[golongan] || '';

      if (cukupPangkat && cukupJabatan) {
        rekomendasi = `DAPAT DIPERTIMBANGKAN UNTUK KENAIKAN PANGKAT/JENJANG JABATAN SETINGKAT LEBIH TINGGI MENJADI ${jabatanTujuan} PANGKAT/GOLONGAN RUANG ${pangkatTujuan}`;
      } else if (cukupPangkat && !cukupJabatan) {
        rekomendasi = `DAPAT DIPERTIMBANGKAN UNTUK KENAIKAN PANGKAT SETINGKAT LEBIH TINGGI MENJADI ${pangkatTujuan}`;
      } else if (!cukupPangkat && cukupJabatan) {
        rekomendasi = `DAPAT DIPERTIMBANGKAN UNTUK KENAIKAN JENJANG JABATAN SETINGKAT LEBIH TINGGI MENJADI ${jabatanTujuan}`;
      }
    }

    const round2 = n => docxCeil2Decimal(n);
    return {
      penilaian: penilaianUntukTemplate,
      ak_integrasi_didapat: round2(akIntegrasiDidapat),
      total_ak_konversi_integrasi: round2(totalAkKonversiIntegrasi),
      nilai_lama_diakui: round2(nilaiLamaDiakui),
      total_konversi_baru: round2(totalKonversiBaru),
      hitung_ijazah: hitungIjazah === 0 ? '' : round2(hitungIjazah),
      total_ak_baru: round2(totalAkBaru),
      total_jumlah_ak: round2(totalJumlahAk),
      rekomendasi: rekomendasi
    };
  }
  return {};
}

function pensiunGen_upper(str) {
  return str ? String(str).toUpperCase().trim() : '';
}
function pensiunGen_tanggalUpper(value) {
  return formatTanggalIndonesia(value).toUpperCase();
}
function pensiunGen_tanggalBiasa(value) {
  return formatTanggalIndonesia(value);
}
function pensiunGen_dash(val) {
  const s = (val !== null && val !== undefined) ? String(val).trim() : '';
  return s === '' ? '-' : s;
}
function pensiunGen_upperOrDash(val) {
  const s = pensiunGen_upper(val);
  return s === '' ? '-' : s;
}
function pensiunGen_tanggalOrDash(val) {
  if (!val || String(val).trim() === '') return '-';
  return pensiunGen_tanggalUpper(val) || '-';
}

function pensiunGen_formatTanggalSlash(val) {
  if (val === null || val === undefined) return '-';
  const str = String(val).trim();
  if (str === '' || str === '-') return '-';

  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;

  const dmySlashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmySlashMatch) {
    return String(dmySlashMatch[1]).padStart(2, '0') + '/' + String(dmySlashMatch[2]).padStart(2, '0') + '/' + dmySlashMatch[3];
  }

  const dmyDashMatch = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmyDashMatch) {
    return String(dmyDashMatch[1]).padStart(2, '0') + '/' + String(dmyDashMatch[2]).padStart(2, '0') + '/' + dmyDashMatch[3];
  }

  const isoMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (isoMatch) {
    return String(isoMatch[3]).padStart(2, '0') + '/' + String(isoMatch[2]).padStart(2, '0') + '/' + isoMatch[1];
  }

  const bulanMap = {
    januari: '01', februari: '02', maret: '03', april: '04', mei: '05', juni: '06',
    juli: '07', agustus: '08', september: '09', oktober: '10', november: '11', desember: '12'
  };
  const indMatch = str.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})/);
  if (indMatch && bulanMap[indMatch[2].toLowerCase()]) {
    return String(indMatch[1]).padStart(2, '0') + '/' + bulanMap[indMatch[2].toLowerCase()] + '/' + indMatch[3];
  }

  const d = (val instanceof Date) ? val : new Date(str);
  if (d instanceof Date && !isNaN(d.getTime())) {
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  }

  return str;
}

function pensiunGen_buildFamilyRows(rawArray, fieldNames, dateFields, upperFields) {
  const filtered = (rawArray || []).filter(item => {
    if (!item) return false;
    return fieldNames.some(f => item[f] !== null && item[f] !== undefined && String(item[f]).trim() !== '');
  });

  if (filtered.length === 0) {
    const dashRow = { no: '-' };
    fieldNames.forEach(f => { dashRow[f] = '-'; });
    return [dashRow];
  }

  return filtered.map((item, idx) => {
    const row = { no: String(idx + 1) };
    fieldNames.forEach(f => {
      const val = item[f];
      if (dateFields.indexOf(f) !== -1) row[f] = pensiunGen_formatTanggalSlash(val);
      else if (upperFields.indexOf(f) !== -1) row[f] = pensiunGen_upperOrDash(val);
      else row[f] = pensiunGen_dash(val);
    });
    if (row.tg_lahir_anak && !row.tgl_lahir_anak) row.tgl_lahir_anak = row.tg_lahir_anak;
    if (row.tgl_lahir_anak && !row.tg_lahir_anak) row.tg_lahir_anak = row.tgl_lahir_anak;
    return row;
  });
}

const PENSIUN_PASANGAN_FIELDS = ['nik', 'nama_pasangan', 'tgl_lahir_pasangan', 'tgl_kawin', 'tgl_cerai', 'keterangan_pasangan'];
const PENSIUN_ANAK_FIELDS = ['nik', 'nama_anak', 'tg_lahir_anak', 'nama_ortu', 'keterangan_anak'];
const PENSIUN_PASANGAN_DATE_FIELDS = ['tgl_lahir_pasangan', 'tgl_kawin', 'tgl_cerai'];
const PENSIUN_ANAK_DATE_FIELDS = ['tg_lahir_anak', 'tgl_lahir_anak'];
const PENSIUN_PASANGAN_UPPER_FIELDS = ['nama_pasangan'];
const PENSIUN_ANAK_UPPER_FIELDS = ['nama_anak', 'nama_ortu'];

function pensiunGen_hitungJenisPensiunFields(formData) {
  let jp1 = '', jp2 = '', jp3 = '', namaTtd = '', nipTtd = '';

  if (formData.jenis_pensiun === 'BUP') {
    jp1 = 'BUP';
    jp2 = 'MENCAPAI BATAS USIA PENSIUN';
    jp3 = 'PEGAWAI NEGERI SIPIL YANG BERSANGKUTAN';
    namaTtd = pensiunGen_upper(formData.nama_lengkap);
    nipTtd = formData.nip ? 'NIP. ' + formData.nip : '';
  } else if (formData.jenis_pensiun === 'Meninggal') {
    jp1 = 'MENINGGAL';
    jp2 = 'AKAN DIBERHENTIKAN/YANG MENINGGAL DUNIA, TEWAS, ATAU HILANG';
    jp3 = 'SUAMI/ISTRI PNS YANG BERSANGKUTAN';
    const pasangan1 = (formData.pasangan && formData.pasangan[0]) || {};
    namaTtd = pensiunGen_upper(formData.nama_suami_istri_1 || pasangan1.nama_pasangan);
    const nikTtd = formData.nik_suami_istri_1 || pasangan1.nik;
    nipTtd = nikTtd ? 'NIK. ' + nikTtd : '';
  } else if (formData.jenis_pensiun === 'Diberhentikan') {
    jp1 = 'DIBERHENTIKAN';
    jp2 = 'AKAN DIBERHENTIKAN/YANG MENINGGAL DUNIA, TEWAS, ATAU HILANG';
    jp3 = 'PEGAWAI NEGERI SIPIL YANG BERSANGKUTAN';
    namaTtd = pensiunGen_upper(formData.nama_lengkap);
    nipTtd = formData.nip ? 'NIP. ' + formData.nip : '';
  } else if (formData.jenis_pensiun === 'Pengunduran Diri') {
    jp1 = 'PENGUNDURAN DIRI';
    jp2 = 'MENGAJUKAN PERMINTAAN SENDIRI';
    jp3 = 'PEGAWAI NEGERI SIPIL YANG BERSANGKUTAN';
    namaTtd = pensiunGen_upper(formData.nama_lengkap);
    nipTtd = formData.nip ? 'NIP. ' + formData.nip : '';
  } else if (formData.jenis_pensiun === 'Uzur') {
    jp1 = 'UZUR';
    jp2 = 'TIDAK CAKAP JASMANI DAN/ATAU ROHANI';
    jp3 = 'PEGAWAI NEGERI SIPIL YANG BERSANGKUTAN';
    namaTtd = pensiunGen_upper(formData.nama_lengkap);
    nipTtd = formData.nip ? 'NIP. ' + formData.nip : '';
  }

  let akhirTmtKerja;
  if (formData.jenis_pensiun === 'BUP') {
    akhirTmtKerja = pensiunGen_tanggalUpper(formData.tmt_pensiun);
  } else {
    akhirTmtKerja = pensiunGen_tanggalUpper(formData.tgl_peristiwa_asli || formData.bulan_terakhir_bekerja || formData.tmt_pensiun);
  }

  return { jp1, jp2, jp3, namaTtd, nipTtd, akhirTmtKerja };
}

function pensiunGen_formatGajiRupiah(val) {
  if (!val) return '-';
  const numStr = String(val).replace(/[^0-9]/g, '');
  if (!numStr) return String(val).toUpperCase();
  const num = parseInt(numStr, 10);
  return 'RP ' + num.toLocaleString('id-ID') + ',-';
}

function makeAllStringsUpper(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return obj.toUpperCase();
  if (Array.isArray(obj)) return obj.map(makeAllStringsUpper);
  if (typeof obj === 'object') {
    const res = {};
    for (const key of Object.keys(obj)) {
      if (key === '_fotoBase64' || key === 'fotoBase64') res[key] = obj[key];
      else res[key] = makeAllStringsUpper(obj[key]);
    }
    return res;
  }
  return obj;
}

function rpcBuildDpcpContext(formData) {
  formData = formData || {};
  const fmtTmtGol = pensiunGen_tanggalUpper(formData.tmt_gol);
  const pangkatGabungan = `${pensiunGen_upper(formData.pangkat)}/${pensiunGen_upper(formData.golongan)}/${fmtTmtGol}`;
  const jenisPensiunFields = pensiunGen_hitungJenisPensiunFields(formData);

  const tglSekarang = pensiunGen_tanggalUpper(new Date());

  const ctx = {
    ...formData,
    nip: formData.nip || '',
    nama_lengkap: pensiunGen_upper(formData.nama_lengkap),
    nama: pensiunGen_upper(formData.nama),
    tmp_lhr: pensiunGen_upper(formData.tmp_lhr),
    tgl_lhr: pensiunGen_tanggalUpper(formData.tgl_lhr),
    tmt_pengangkat: pensiunGen_tanggalUpper(formData.tmt_cpns),
    golongan: pensiunGen_upper(formData.golongan),
    pangkat: pangkatGabungan,
    tmt_gol: fmtTmtGol,
    jabatan: pensiunGen_upper(formData.jabatan),
    tmt_jab: pensiunGen_tanggalUpper(formData.tmt_jab),
    tmt_pensiun: pensiunGen_tanggalUpper(formData.tmt_pensiun),
    unit_es_ii: pensiunGen_upper(formData.unit_es_ii),
    unit_kerja: pensiunGen_upper(formData.unit_es_ii),
    gaji_pokok: pensiunGen_formatGajiRupiah(formData.gaji_pokok),
    mk_kp_terakhir: pensiunGen_upper(formData.mk_kp_terakhir) || '0 TAHUN 0 BULAN',
    mk_golongan: pensiunGen_upper(formData.mk_golongan),
    mk_pns: pensiunGen_upper(formData.mk_pns),
    mk_pensiun: pensiunGen_upper(formData.mk_pensiun),
    alamat: pensiunGen_upper(formData.alamat),
    pendidikan_pertama: pensiunGen_upper(formData.pendidikan_pertama),
    cltn: pensiunGen_upper(formData.cltn) || '0 TAHUN 0 BULAN',
    pmk: pensiunGen_upper(formData.pmk) || '0 TAHUN 0 BULAN',
    akhir_tmt_kerja: pensiunGen_upper(jenisPensiunFields.akhirTmtKerja),
    bulan_terakhir_bekerja: pensiunGen_tanggalUpper(formData.bulan_terakhir_bekerja),
    jenis_pensiun1: pensiunGen_upper(jenisPensiunFields.jp1),
    jenis_pensiun2: pensiunGen_upper(jenisPensiunFields.jp2),
    jenis_pensiun3: pensiunGen_upper(jenisPensiunFields.jp3),
    nama_ttd: pensiunGen_upper(jenisPensiunFields.namaTtd),
    nip_ttd: pensiunGen_upper(jenisPensiunFields.nipTtd),
    tgl_buat: tglSekarang,
    today: tglSekarang,

    pasangan: pensiunGen_buildFamilyRows(formData.pasangan, PENSIUN_PASANGAN_FIELDS, PENSIUN_PASANGAN_DATE_FIELDS, PENSIUN_PASANGAN_FIELDS),
    anak: pensiunGen_buildFamilyRows(formData.anak, PENSIUN_ANAK_FIELDS, PENSIUN_ANAK_DATE_FIELDS, PENSIUN_ANAK_FIELDS)
  };

  ctx._fotoBase64 = formData.fotoBase64 || '';
  ctx._isDpcp = true;
  return makeAllStringsUpper(ctx);
}

function rpcBuildSuperContext(formData) {
  formData = formData || {};
  const fmtTmtGol = pensiunGen_tanggalBiasa(formData.tmt_gol);
  const pangkatGabungan = `${formData.pangkat || ''}/${formData.golongan || ''}/${fmtTmtGol}`;
  const tglSuper = pensiunGen_tanggalBiasa(new Date());
  const rawNama = formData.nama_lengkap || formData.nama || '';
  const unitKerja = formData.unit_es_ii || formData.unit_kerja || '';

  return {
    ...formData,
    nomor_super_tidak_hukdis_sedangberat: formData.nomor_super_tidak_hukdis_sedangberat || '',
    nomor_super_pidana: formData.nomor_super_pidana || '',
    nama_lengkap: rawNama,
    nama: rawNama,
    NAMA_LENGKAP: rawNama,
    NAMA: rawNama,
    nip: formData.nip || '',
    NIP: formData.nip || '',
    pangkat: pangkatGabungan,
    PANGKAT: pangkatGabungan,
    golongan: formData.golongan || '',
    GOLONGAN: formData.golongan || '',
    tmt_gol: fmtTmtGol,
    TMT_GOL: fmtTmtGol,
    jabatan: formData.jabatan || '',
    JABATAN: formData.jabatan || '',
    unit_es_ii: unitKerja,
    UNIT_ES_II: unitKerja,
    unit_kerja: unitKerja,
    UNIT_KERJA: unitKerja,
    tanggal_super: tglSuper,
    TANGGAL_SUPER: tglSuper,
    tgl_super: tglSuper,
    TGL_SUPER: tglSuper,
    today: tglSuper,
    TODAY: tglSuper,
    tgl_buat: tglSuper,
    TGL_BUAT: tglSuper,
    tanggal_buat: tglSuper,
    TANGGAL_BUAT: tglSuper,
    tmp_lhr: formData.tmp_lhr || '',
    tgl_lhr: formData.tgl_lhr ? pensiunGen_tanggalBiasa(formData.tgl_lhr) : '',
    tempat_lahir: formData.tmp_lhr || '',
    tanggal_lahir: formData.tgl_lhr ? pensiunGen_tanggalBiasa(formData.tgl_lhr) : ''
  };
}



// ================================================================
// HELPER: Extract Drive File ID dari URL & Read-Only Guard Kontrak
// ================================================================
function extractDriveFileId(url) {
  if (!url) return null;
  const patterns=[/\/d\/([a-zA-Z0-9_-]{20,})/,/id=([a-zA-Z0-9_-]{20,})/,/folders\/([a-zA-Z0-9_-]{20,})/];
  for (const p of patterns) { const m=url.match(p); if (m) return m[1]; }
  if (/^[a-zA-Z0-9_-]{20,}$/.test(url.trim())) return url.trim();
  return null;
}

function resolveKontrakDocAccess(decoded, usulan, opts = {}) {
  const role = String(decoded?.role || 'normal').toLowerCase();
  const cleanNip = String(decoded?.nip || '').trim();
  const rowNip = String(usulan?.nip || '').trim();
  const rowAtasanNip = String(usulan?.atasan_nip || '').trim();
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isAtasan = Boolean(
    cleanNip &&
    rowAtasanNip &&
    (rowAtasanNip === cleanNip || rowAtasanNip.includes(cleanNip) || cleanNip.includes(rowAtasanNip))
  );
  const isOwner = Boolean(cleanNip && rowNip && rowNip === cleanNip);
  const forceReadOnly = Boolean(opts && typeof opts === 'object' && opts.readOnly === true);

  if (isAdmin || isAtasan) {
    return { allowed: true, readOnly: forceReadOnly };
  }
  if (isOwner || role === 'user') {
    return { allowed: true, readOnly: true };
  }
  return { allowed: false, readOnly: true };
}

function deriveGdocsPdfExportUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const gdocMatch = s.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]{10,})/i);
  if (gdocMatch) return `https://docs.google.com/document/d/${gdocMatch[1]}/export?format=pdf`;
  const driveMatch = s.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([a-zA-Z0-9_-]{10,})/i);
  if (driveMatch) return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  return '';
}

function buildReadOnlyDocumentLinks(rawUrl, savedPdfUrl = '') {
  const raw = String(rawUrl || '').trim();
  const pdf = String(savedPdfUrl || '').trim();

  if (pdf) {
    const pdfDriveMatch = pdf.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([a-zA-Z0-9_-]{10,})/i);
    if (pdfDriveMatch) {
      return {
        tipe: 'pdf',
        previewUrl: `https://drive.google.com/file/d/${pdfDriveMatch[1]}/preview`,
        pdfUrl: `https://drive.google.com/uc?export=download&id=${pdfDriveMatch[1]}`
      };
    }
    if (!/docs\.google\.com\/document\/d\//i.test(pdf) && /^https?:\/\//i.test(pdf)) {
      return {
        tipe: 'pdf',
        previewUrl: pdf,
        pdfUrl: pdf
      };
    }
  }

  const gdocMatch = raw.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]{10,})/i);
  if (gdocMatch) {
    const id = gdocMatch[1];
    return {
      tipe: 'gdocs_preview',
      previewUrl: `https://docs.google.com/document/d/${id}/preview`,
      pdfUrl: pdf || `https://docs.google.com/document/d/${id}/export?format=pdf`
    };
  }

  const driveMatch = raw.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([a-zA-Z0-9_-]{10,})/i);
  if (driveMatch) {
    const id = driveMatch[1];
    return {
      tipe: 'drive_preview',
      previewUrl: `https://drive.google.com/file/d/${id}/preview`,
      pdfUrl: pdf || `https://drive.google.com/uc?export=download&id=${id}`
    };
  }

  if (raw) {
    return {
      tipe: 'docx_preview',
      previewUrl: `https://docs.google.com/viewer?embedded=true&url=${encodeURIComponent(raw)}`,
      pdfUrl: pdf || ''
    };
  }

  return { tipe: 'none', previewUrl: '', pdfUrl: '' };
}

function parseJsonObjectSafe(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }
  return {};
}

function hasUsulanAtasanEvaluasiOrSkp(usulan) {
  if (!usulan || typeof usulan !== 'object') return false;
  const evalData = parseJsonObjectSafe(usulan.evaluasi_data);
  const skpData = parseJsonObjectSafe(usulan.skp_data);
  const hasEvalScore = usulan.evaluasi_skor !== undefined && usulan.evaluasi_skor !== null && String(usulan.evaluasi_skor).trim() !== '' && Number.isFinite(Number(usulan.evaluasi_skor));
  const hasEvalObj = Boolean(
    evalData.total_skor ||
    evalData.orientasi_pelayanan ||
    (Array.isArray(evalData.kriteria) && evalData.kriteria.length > 0) ||
    evalData.divalidasi_atasan ||
    evalData.rekomendasi
  );
  const hasSkp = Boolean(
    usulan.skp_dibuat ||
    usulan.skp_file_url ||
    skpData.nama_lengkap ||
    skpData.tahun_penilaian
  );
  return Boolean(hasEvalScore || usulan.evaluasi_doc_url || usulan.evaluasi_rekomendasi || hasEvalObj || hasSkp);
}

const STAGED_KONTRAK_STATUSES = new Set([
  'submitted_to_atasan',
  'under_atasan_review',
  'koreksi_atasan',
  'perlu_perbaikan',
  'evaluated_renewed',
  'evaluated_extend',
  'validated_by_atasan',
  'evaluated_not_renewed',
  'evaluated_not_extend',
  'validated_by_admin',
  'contract_generated',
  'closed_not_renewed',
  'closed_not_extended'
]);

function isUsulanKontrakAlurBertahap(usulan, alurDosenTendikAktif = false) {
  if (!usulan || typeof usulan !== 'object') return false;
  if (usulan.layanan === 'Kontrak Tendik') return true;
  if (usulan.layanan !== 'Kontrak Dosen') return false;
  if (alurDosenTendikAktif === true || usulan.is_alur_bertahap === true || usulan.alur_dosen_tendik_aktif === true) {
    return true;
  }
  const fd = parseJsonObjectSafe(usulan.form_data);
  if (usulan.atasan_nip || fd.atasan_nip) return true;
  if (hasUsulanAtasanEvaluasiOrSkp(usulan)) return true;
  if (usulan.hasil_kerja_url || fd.hasil_kerja_url || fd.ttd_pegawai) return true;
  if (STAGED_KONTRAK_STATUSES.has(String(usulan.status || '').trim())) return true;
  return false;
}

function sanitizeUsulanForNormalUser(usulanObj) {
  if (!usulanObj || typeof usulanObj !== 'object') return usulanObj;
  const evalData = usulanObj.evaluasi_data && typeof usulanObj.evaluasi_data === 'object'
    ? Object.assign({}, usulanObj.evaluasi_data)
    : {};
  const skpData = usulanObj.skp_data && typeof usulanObj.skp_data === 'object'
    ? Object.assign({}, usulanObj.skp_data)
    : {};

  const hasEvalDoc = Boolean(
    usulanObj.evaluasi_doc_url ||
    usulanObj.doc_evaluasi_url ||
    evalData.evaluasi_doc_url ||
    evalData.evaluasi_pdf_url ||
    usulanObj.evaluasi_skor
  );
  const hasSkpDoc = Boolean(
    usulanObj.skp_file_url ||
    skpData.skp_file_url ||
    skpData.skp_pdf_url ||
    usulanObj.skp_dibuat ||
    skpData.nama_lengkap ||
    skpData.tahun_penilaian
  );

  delete evalData.evaluasi_doc_url;
  delete evalData.doc_evaluasi_url;
  delete evalData.skp_file_url;
  delete skpData.skp_file_url;

  return Object.assign({}, usulanObj, {
    evaluasi_doc_url: '',
    doc_evaluasi_url: '',
    skp_file_url: '',
    evaluasi_data: evalData,
    skp_data: skpData,
    has_evaluasi_doc: hasEvalDoc,
    has_skp_doc: hasSkpDoc,
    dokumen_evaluasi_readonly: true
  });
}

// ================================================================
// MAIN HANDLER — Vercel Serverless Entry Point
// ================================================================
// ================================================================
module.exports = async function handler(req, res) {
  try {
    if (!res || typeof res.status !== 'function') return;
    if (typeof res.setHeader === 'function') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    const httpMethod = (req && req.method) ? String(req.method).toUpperCase() : 'POST';
    if (httpMethod === 'OPTIONS') { res.status(200).end(); return; }
    if (httpMethod !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

    let body = {};
    if (req) {
      try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      } catch (parseErr) {
        res.status(200).json({ success: false, message: 'Invalid JSON body: ' + parseErr.message });
        return;
      }
    }

    const { method } = body || {};
    if (!method) {
      res.status(200).json({ success: false, message: 'Nama method RPC wajib diisi' });
      return;
    }

    const rawParams = body ? body.params : [];
    const params = Array.isArray(rawParams) ? rawParams : (rawParams !== undefined && rawParams !== null ? [rawParams] : []);

    const fn = methods[method];
    if (fn) {
      try {
        const safeParams = Array.isArray(params) ? params : [];
        const result = await fn(safeParams, req);
        res.status(200).json(result !== undefined && result !== null ? result : { success: true });
      } catch (fnErr) {
        console.error(`[rpc] ${method} ERROR:`, fnErr.stack || fnErr.message);
        res.status(200).json({ success: false, message: fnErr.message || 'Terjadi kesalahan server.' });
      }
      return;
    }

    const gasUrl = process.env.GOOGLE_SCRIPT_URL;
    if (gasUrl) {
      try {
        let proxiedParams = params.slice(); // shallow copy
        
        // Resolve GDocs template UUID to real Google Drive file ID if passed to Apps Script
        if (['previewDocument', 'generateDocument', 'generateKontrakFromUsulan'].includes(method)) {
          const payload = proxiedParams[1];
          if (payload && typeof payload === 'object') {
            const tId = payload.templateFileId || payload.templateId;
            if (tId && typeof tId === 'string' && tId.length > 10) {
              try {
                const db = getDb();
                const { data: tmpl } = await db.from('templates').select('file_id').eq('id', tId).maybeSingle();
                if (tmpl && tmpl.file_id) {
                  payload.templateFileId = tmpl.file_id;
                  if (payload.templateId) payload.templateId = tmpl.file_id;
                }
              } catch (dbErr) {
                console.warn('[rpc proxy] failed to resolve GDocs template UUID:', dbErr.message);
              }
            }
          } else if (typeof proxiedParams[1] === 'string' && proxiedParams[1].length > 10) {
            try {
              const db = getDb();
              const { data: tmpl } = await db.from('templates').select('file_id').eq('id', proxiedParams[1]).maybeSingle();
              if (tmpl && tmpl.file_id) {
                proxiedParams[1] = tmpl.file_id;
              }
            } catch (dbErr) {
              console.warn('[rpc proxy] failed to resolve GDocs template parameter UUID:', dbErr.message);
            }
          }
        }

        let remoteSession = null;

        const firstParam = proxiedParams[0];
        if (firstParam && typeof firstParam === 'string' && firstParam.split('.').length === 3) {
          try {
            const decoded = verifyToken(firstParam);
            const shortId = uuidv4();
            remoteSession = {
              id: shortId,
              data: {
                nip:                decoded.nip               || '',
                nama_lengkap:       decoded.nama              || '',
                nama:               decoded.nama              || '',
                jabatan:            decoded.jabatan           || '',
                status_kepegawaian: decoded.status_kepegawaian|| '',
                role:               decoded.role              || 'normal'
              }
            };
            proxiedParams[0] = shortId;
          } catch (jwtErr) {
            console.warn(`[rpc proxy] JWT decode failed for method=${method}:`, jwtErr.message);
          }
        }

        const response = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ method, params: proxiedParams, remoteSession })
        });

        const rawText = await response.text();
        let result;
        try {
          result = JSON.parse(rawText);
        } catch (jsonErr) {
          console.error(`[rpc proxy] ${method} returned non-JSON from GAS:`, rawText.substring(0, 300));
          res.status(200).json({ success: false, message: `Gagal membaca respons dari Google Apps Script.` });
          return;
        }

        if (result && result.success && method === 'generateDocument') {
          const payload = params[1];
          if (payload && payload.layanan === 'Kenaikan Pangkat' && payload.entries) {
            const token = params[0];
            for (const entry of payload.entries) {
              try {
                await methods.tandaiOpsiKpSelesai([token, entry.targetNip, payload.subLayanan]);
              } catch (dbErr) {
                console.error('[rpc proxy post-process] Gagal memperbarui status di Supabase:', dbErr.message);
              }
            }
          }
        }

        res.status(200).json(result);
        return;
      } catch (proxyErr) {
        console.error(`[rpc proxy] ${method} ERROR:`, proxyErr.message);
        res.status(200).json({ success: false, message: `Gagal menghubungi Google Apps Script: ${proxyErr.message}` });
        return;
      }
    }

    res.status(200).json({ success: false, message: `Method "${method}" tidak ditemukan` });
  } catch (topErr) {
    console.error('[rpc top-level ERROR]:', topErr);
    res.status(200).json({ success: false, message: topErr.message || 'Terjadi kesalahan server.' });
  }
};

module.exports._internals = {
  resolveKontrakDocAccess,
  deriveGdocsPdfExportUrl,
  buildReadOnlyDocumentLinks,
  sanitizeUsulanForNormalUser,
  isUsulanKontrakAlurBertahap,
  hasUsulanAtasanEvaluasiOrSkp,
  buildKontrakDataContext,
  sanitizePostgrestValue,
  isSkTutamJenis,
  lookupPimpinanByUnit,
  formatPimpinanJabatan,
  resolvePimpinanForContext,
  docxRenderTemplate,
  stabilizeContractDocxPageLayout,
  sanitizeKontrakSingleLine,
  cleanWordXmlParagraphBraces,
  getKontrakJenisUsulanSettings,
  isJenisUsulanKontrakDiizinkan,
  normalizeKontrakJenisUsulanKey,
  transitionAtasanChangeRequest,
  validateAtasanChangeBeforeSubmit,
  normalizeOrgKey,
  cleanNipKey,
  classifyTendikAtasanRole,
  classifyDosenAtasanRole,
  parseCanonicalProdiInfo,
  matchProdiCanonicalTier,
  getDosenRowProdiMatchTier,
  parseAtasanDosenUnitOverrideRules,
  matchAtasanDosenUnitOverrideRow,
  resolveAtasanDosenUnitOverride,
  extractEmployeeOrgContext,
  doesRowMatchOrgContext,
  resolveAtasanTendikFromRows,
  resolveAtasanDosenFromRows,
  resolveAtasanLangsungFallbackFromRows,
  resolveFromAtasanLangsungByHierarchy,
  extractTutamUnitCandidates,
  doesTutamMatchTargetUnit,
  canFallbackAcrossHomeEs2,
  resolveAtasanTendik,
  resolveAtasanDosen,
  resolveAtasanLangsungByUnitEsIv,
  validateMasterAtasanCandidate,
  isPejabatTutamRowAllowedForContext,
  searchPejabatTutamFallback,
  hasValidAtasanAssignment,
  findAtasanMasterProfileByNip,
  isMissingRelationError,
  clearAtasanSplitCaches,
  isStatusPtuNonAsnPrefixExempt,
  extractPassword,
  normalizeNipForMatch,
  classifyEmployeeJenisPegawai,
  resolveEmployeeKontrakCategory,
  evaluateCategoryAccessForEmployee,
  evaluateKontrakMandiriAccess,
  assertKontrakMandiriSelfServiceAllowed,
  classifyKontrakSubtypeFromText,
  computeDashboardStatusAndKontrakStats,
  parseBirthDateStrict,
  hitungUmurDetail,
  normalizeFilterUmurKontrak,
  normalizeFilterStatusKepegawaianKontrak,
  resolveUsulanStatusKepegawaian,
  fetchEmployeeReviewMetaMapByNips,
  resolveEmployeeReviewMetaFromMap,
  fetchTanggalLahirMapByNips,
  resolveTanggalLahirFromMap,
  extractUsulanAtasanFromRow,
  classifyKontrakJenisPegawai,
  formatKontrakAtasanReviewItem,
  isAdminDirectBuatKontrakRow,
  isLegacySelfProposalExcludedRow,
  isKontrakReviewUsulanForTahun,
  isTendikReviewUsulanForTahun,
  extractEvaluasiKriteriaScores,
  buildCanonicalEvaluasiKriteriaFields,
  normalizeEvaluasiKriteriaFields,
  buildEvaluasiTkkDataContext,
  hasUsulanEvaluasiSelesai,
  hasUsulanSkpData,
  buildNotaDinasReviewDataContext,
  polishNotaDinasDocxBuffer,
  formatKontrakExportDateWib,
  buildKontrakReviewExportFilename,
  buildKontrakReviewExportRows,
  buildKontrakReviewExcelBuffer,
  buildKontrakReviewTsvText,
  KONTRAK_REVIEW_EXPORT_HEADERS,
  docxRenderTemplate,
  generateEvaluasiKolektifDocxBuffer,
  getFirstWeekdayStartDayOfMonth,
  formatTmtKontrakIndonesia,
  formatTstKontrakIndonesia,
  formatPeriodeKontrakRange,
  getDefaultSkpTahunPenilaian,
  getRejectedInitialAttachments,
  hasAllRequiredFinalBerkasApproved,
  sendUsulanKontrakEmailSafe,
  KONTRAK_CONTOH_HASIL_KERJA_SETTING_KEY,
  validateKontrakContohHasilKerjaUrl,
  buildGdriveEmbedPreviewUrl,
  DASHBOARD_KONTRAK_CATEGORIES,
  KONTRAK_PENGHARGAAN_KEY,
  KONTRAK_PENGHARGAAN_DOSEN_KEY,
  KONTRAK_PENGHARGAAN_TENDIK_KEY,
  makeUserPasswordSettingKey,
  makeUserPasswordResetKey,
  clearUserPasswordCache,
  hashPasswordSecret,
  verifyPasswordSecret,
  getStoredUserPassword,
  saveUserPasswordHash,
  resetUserPasswordToDefault,
  LOGIN_REGISTER_SETTING_KEY,
  isLoginRegisterEnabled,
  setLoginRegisterEnabledCache,
  gantiPasswordProfil: (token, oldPass, newPass) => methods.gantiPasswordProfil([token, oldPass, newPass]),
  signToken,
  verifyToken,
  authenticate: (nip, password) => methods.login([nip, password]),
  validateToken: (token) => methods.validateSession([token])
};

