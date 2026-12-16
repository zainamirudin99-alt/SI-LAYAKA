const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.join(__dirname, '..');

function runOpenKontrakResultModal(clientCode, resPayload, role = 'normal') {
  const startIdx = clientCode.indexOf('function openKontrakResultModal(res) {');
  const endIdx = clientCode.indexOf('/* ------------------------- KONTRAK USER PROPOSAL & ADMIN REVIEW ------------------------- */');
  assert.ok(startIdx >= 0 && endIdx > startIdx, 'openKontrakResultModal harus ditemukan di public/si-layaka-client.js');

  const fnSource = clientCode.slice(startIdx, endIdx);
  const elements = {
    modalTitle: { textContent: '' },
    modalBody: { innerHTML: '' },
    modalOverlay: { style: { display: 'none' } }
  };

  const sandbox = {
    SESSION: { user: { role } },
    escapeHtml: (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    convertBase64ToBlobUrl_: () => 'blob:mock-pdf',
    showToast: () => {},
    window: { open: () => ({}) },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: () => ({ click: () => {}, href: '', download: '' }),
      body: { appendChild: () => {}, removeChild: () => {} }
    }
  };

  vm.runInNewContext(`${fnSource}\nopenKontrakResultModal(RES_PAYLOAD);`, Object.assign({}, sandbox, { RES_PAYLOAD: resPayload }));
  return elements;
}

test('openKontrakResultModal menampilkan petunjuk Rangkap 1-3 dan keterangan Surat Pernyataan cetak 1x, ditandatangani, Meterai Rp 10.000', () => {
  const clientCode = fs.readFileSync(path.join(repoRoot, 'public/si-layaka-client.js'), 'utf8');
  const els = runOpenKontrakResultModal(clientCode, {
    outputType: 'pdf',
    pdfUrl: 'https://example.com/kontrak.pdf',
    fileName: '199508100225011002-Hamy Dwi Kurniawan, A.Md.-2026.pdf'
  }, 'normal');

  assert.match(els.modalTitle.textContent, /Dokumen Perjanjian Kerja \/ Kontrak Siap/);
  assert.equal(els.modalOverlay.style.display, 'flex');

  const html = els.modalBody.innerHTML;
  assert.match(html, /Petunjuk Pencetakan &amp; Penandatanganan Dokumen/);
  assert.match(html, /Folio \/ F4/);
  assert.match(html, /Perjanjian Kerja: 3 \(Tiga\) Rangkap/);
  assert.match(html, /Surat Pernyataan: Hanya 1x \(1 Rangkap\)/);
  assert.match(html, /Dokumen Rangkap ke-1/);
  assert.match(html, /Dokumen Rangkap ke-2/);
  assert.match(html, /Dokumen Rangkap ke-3/);
  assert.match(html, /Surat Pernyataan &bull; Cetak 1x/);
  assert.match(html, /Untuk <strong>Surat Pernyataan<\/strong> hanya dicetak <strong>1x \(1 Rangkap\)<\/strong>, lalu <strong>ditandatangani<\/strong> dan diberi <strong>Meterai \(Rp 10\.000\)<\/strong>\./);
});

test('CSS petunjuk pencetakan kontrak tersinkron tunggal di Stylesheet & generated CSS dengan dukungan dark mode', () => {
  const cssSrc = fs.readFileSync(path.join(repoRoot, 'Stylesheet v1.txt'), 'utf8');
  const matches = cssSrc.match(/\.kontrak-result-modal-wrap\s*\{/g) || [];
  assert.equal(matches.length, 1, 'Blok CSS .kontrak-result-modal-wrap harus muncul tepat 1 kali');
  assert.match(cssSrc, /\.kontrak-print-rule--amber\s*\{/);
  assert.match(cssSrc, /body\.theme-dark \.kontrak-print-badge--amber\s*\{/);

  const generatedCssPath = path.join(repoRoot, 'src/styles/silayaka-legacy.css');
  const genCss = fs.readFileSync(generatedCssPath, 'utf8');
  assert.match(genCss, /\.kontrak-print-rule--amber/);
  assert.match(genCss, /body\.theme-dark \.kontrak-print-badge--amber/);
});
