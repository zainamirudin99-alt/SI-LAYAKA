const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rpc = require('../src/server/legacy-api/rpc.js');
const {
  extractEvaluasiKriteriaScores,
  buildCanonicalEvaluasiKriteriaFields,
  normalizeEvaluasiKriteriaFields,
  buildEvaluasiTkkDataContext,
  buildNotaDinasReviewDataContext,
  hasUsulanEvaluasiSelesai,
  hasUsulanAtasanEvaluasiOrSkp
} = rpc._internals;

const repoRoot = path.join(__dirname, '..');
const rpcSource = fs.readFileSync(path.join(repoRoot, 'src/server/legacy-api/rpc.js'), 'utf8');
const clientSource = fs.readFileSync(path.join(repoRoot, 'public/si-layaka-client.js'), 'utf8');

function extractClientHelperFn() {
  const startIdx = clientSource.indexOf('const EVALUASI_KRITERIA_KEYS_ = [');
  const endIdx = clientSource.indexOf('async function openModalEvaluasiTkk(usulanId)');
  assert.ok(startIdx >= 0 && endIdx > startIdx, 'Helper extractEvaluasiKriteriaScores_ harus ada di public/si-layaka-client.js');
  const snippet = clientSource.slice(startIdx, endIdx);
  const ctx = {};
  vm.runInNewContext(`${snippet}\nthis.extractEvaluasiKriteriaScores_ = extractEvaluasiKriteriaScores_;\nthis.syncActiveEvaluasiDetailScores_ = syncActiveEvaluasiDetailScores_;`, ctx);
  return ctx;
}

test('extractEvaluasiKriteriaScores membaca baris legacy DB yang hanya menyimpan evaluasi_data.kriteria', () => {
  const legacyDbEvalData = {
    kriteria: [2, 3, 2, 3, 2, 2, 3],
    total_skor: 17,
    ttd_base64: 'data:image/png;base64,AAA'
  };
  assert.deepEqual(extractEvaluasiKriteriaScores(legacyDbEvalData, 0), [2, 3, 2, 3, 2, 2, 3]);

  const normalized = normalizeEvaluasiKriteriaFields(legacyDbEvalData);
  assert.deepEqual(normalized, {
    kriteria: [2, 3, 2, 3, 2, 2, 3],
    orientasi_pelayanan: 2,
    inisiatif_kerja: 3,
    komitmen: 2,
    kerjasama: 3,
    kehadiran: 2,
    disiplin: 2,
    hasil_kerja: 3
  });
});

test('extractEvaluasiKriteriaScores memprioritaskan kriteria[] baru di atas key bernama yang basi dan mendukung string/JSON', () => {
  const mixed = {
    kriteria: ['3', '2', '3', '2', '2', '2', '2'],
    orientasi_pelayanan: 2,
    hasil_kerja: 3
  };
  assert.deepEqual(extractEvaluasiKriteriaScores(mixed, 0), [3, 2, 3, 2, 2, 2, 2]);

  const stringified = { kriteria: '[1,2,3,2,2,2,3]' };
  assert.deepEqual(extractEvaluasiKriteriaScores(stringified, 0), [1, 2, 3, 2, 2, 2, 3]);

  const namedOnly = {
    orientasi_pelayanan: 3,
    inisiatif_kerja: 3,
    komitmen: 2,
    kerjasama: 2,
    kehadiran: 3,
    disiplin: 2,
    hasil_kerja: 2
  };
  assert.deepEqual(extractEvaluasiKriteriaScores(namedOnly, 0), [3, 3, 2, 2, 3, 2, 2]);

  assert.equal(normalizeEvaluasiKriteriaFields({}), null);
  assert.equal(normalizeEvaluasiKriteriaFields({ catatan_koreksi: 'Perbaiki KTP' }), null);
});

test('buildEvaluasiTkkDataContext mempertahankan skor asli dari kriteria[] (termasuk nilai 1 & total tepat)', () => {
  const ctx16 = buildEvaluasiTkkDataContext(
    { nama: 'Pegawai Uji', nip: '199901012020011001', tahun: 2026 },
    { kriteria: [2, 3, 2, 2, 2, 2, 3], total_skor: 16 },
    { nama_lengkap: 'Pegawai Uji', nip: '199901012020011001' },
    { nama_lengkap: 'Atasan Uji', nip: '198001012010011001' }
  );
  assert.equal(ctx16.orientasi_pelayanan, 2);
  assert.equal(ctx16.inisiatif_kerja, 3);
  assert.equal(ctx16.hasil_kerja, 3);
  assert.equal(ctx16.total_skor, 16);
  assert.match(ctx16.rekomendasi, /Direkomendasikan Pembaruan Kontrak/i);

  const ctxNilai1 = buildEvaluasiTkkDataContext(
    { nama: 'Pegawai Nilai 1', nip: '199901012020011002', tahun: 2026 },
    { kriteria: [1, 3, 3, 3, 3, 3, 3], total_skor: 19 },
    { nama_lengkap: 'Pegawai Nilai 1', nip: '199901012020011002' },
    { nama_lengkap: 'Atasan Uji', nip: '198001012010011001' }
  );
  assert.equal(ctxNilai1.orientasi_pelayanan, 1);
  assert.equal(ctxNilai1.total_skor, 19);
  assert.equal(ctxNilai1.rekomendasi, 'Tidak Direkomendasikan');
});

test('buildNotaDinasReviewDataContext mendeteksi nilai 1 dan skor dari evaluasi_data.kriteria', () => {
  const rows = [
    {
      id: 'u1',
      nip: '199001012020011001',
      nama: 'Pegawai Lolos',
      layanan: 'Kontrak Tendik',
      tahun: 2026,
      status: 'validated_by_atasan',
      evaluasi_data: { kriteria: [2, 3, 2, 3, 2, 2, 3], total_skor: 17 }
    },
    {
      id: 'u2',
      nip: '199001012020011002',
      nama: 'Pegawai Ada Nilai 1',
      layanan: 'Kontrak Tendik',
      tahun: 2026,
      status: 'under_atasan_review',
      evaluasi_data: { kriteria: [1, 3, 3, 3, 3, 3, 3], total_skor: 19 }
    }
  ];
  const ctx = buildNotaDinasReviewDataContext(rows, 2026, new Map());
  assert.equal(ctx.jumlah_rekomendasi, 1);
  assert.equal(ctx.jumlah_tidak_rekomendasi, 1);
  assert.equal(ctx.daftar_kontrak.length, 2);
});

test('hasUsulanEvaluasiSelesai dan hasUsulanAtasanEvaluasiOrSkp mengenali evaluasi_data.kriteria', () => {
  const rowOnlyKriteria = {
    status: 'under_atasan_review',
    evaluasi_data: { kriteria: [2, 3, 2, 2, 2, 2, 3] }
  };
  assert.equal(hasUsulanEvaluasiSelesai(rowOnlyKriteria), true);
  assert.equal(hasUsulanAtasanEvaluasiOrSkp(rowOnlyKriteria), true);
  assert.deepEqual(buildCanonicalEvaluasiKriteriaFields([2, 3, 2, 2, 2, 2, 3]).kriteria, [2, 3, 2, 2, 2, 2, 3]);
});

test('client extractEvaluasiKriteriaScores_ memulihkan nilai tersimpan di modal evaluasi alih-alih reset ke default 2', () => {
  const { extractEvaluasiKriteriaScores_, syncActiveEvaluasiDetailScores_ } = extractClientHelperFn();

  // Skenario utama dari bug: DB hanya punya evaluasi_data.kriteria tanpa evaluasi_kriteria atau key bernama
  const existingEvaluated = {
    id: 'row-1',
    evaluasi_skor: 17,
    evaluasi_data: {
      kriteria: [2, 3, 2, 3, 2, 2, 3],
      total_skor: 17,
      ttd_base64: 'data:image/png;base64,SIG'
    }
  };
  assert.deepEqual(Array.from(extractEvaluasiKriteriaScores_(existingEvaluated)), [2, 3, 2, 3, 2, 2, 3]);

  // Skenario nilai 1 tetap terbaca 1 (bukan fallback ke 2)
  assert.deepEqual(
    Array.from(extractEvaluasiKriteriaScores_({ evaluasi_data: { kriteria: [1, 2, 3, 2, 1, 2, 3] } })),
    [1, 2, 3, 2, 1, 2, 3]
  );

  // Skenario usulan baru belum dinilai -> default [2,2,2,2,2,2,2]
  assert.deepEqual(Array.from(extractEvaluasiKriteriaScores_({ evaluasi_data: null })), [2, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(Array.from(extractEvaluasiKriteriaScores_({ evaluasi_data: {} })), [2, 2, 2, 2, 2, 2, 2]);

  // Skenario syncActiveEvaluasiDetailScores_ menjaga cache detail di memori tetap selaras
  const detail = { id: 'row-2' };
  syncActiveEvaluasiDetailScores_(detail, [3, 3, 2, 3, 2, 3, 3], { docUrl: 'https://docs.google.com/document/d/abc/edit', totalSkor: 19, rekomendasi: 'Direkomendasikan' }, 'data:image/png;base64,TTD');
  assert.deepEqual(Array.from(detail.evaluasi_kriteria), [3, 3, 2, 3, 2, 3, 3]);
  assert.deepEqual(Array.from(detail.evaluasi_data.kriteria), [3, 3, 2, 3, 2, 3, 3]);
  assert.equal(detail.evaluasi_data.hasil_kerja, 3);
  assert.equal(detail.evaluasi_skor, 19);
});

test('kontrak integrasi rpc.js dan client JS menjaga konsistensi penyimpanan, regenerasi, dan preview', () => {
  assert.match(rpcSource, /const normalizedKriteria = normalizeEvaluasiKriteriaFields\(data\.evaluasi_data\);/);
  assert.match(rpcSource, /const kriteriaChanged = prevHasKriteria && prevKriteria\.join\(','\) !== kriteriaVals\.join\(','\);/);
  assert.match(rpcSource, /delete cleanFormDataForGas\.hasil_kerja;/);
  assert.match(rpcSource, /evaluasi_data:\s*Object\.assign\(\{\},\s*ed,\s*canonicalKriteriaFields,/);
  assert.match(clientSource, /const savedScores = extractEvaluasiKriteriaScores_\(u\);/);
  assert.match(clientSource, /orientasi_pelayanan:\s*kriteria\[0\]/);
  assert.match(clientSource, /hasil_kerja:\s*kriteria\[6\]/);
  assert.match(clientSource, /const isCacheFresh = Boolean\(cached && \(!cached\.kriteriaKey \|\| !currentKriteriaKey \|\| cached\.kriteriaKey === currentKriteriaKey\)\);/);
});
