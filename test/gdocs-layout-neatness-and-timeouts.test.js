const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadGasVm() {
  const ElementType = {
    BODY_SECTION: 'BODY_SECTION',
    HEADER_SECTION: 'HEADER_SECTION',
    FOOTER_SECTION: 'FOOTER_SECTION',
    PARAGRAPH: 'PARAGRAPH',
    TEXT: 'TEXT',
    TABLE: 'TABLE',
    TABLE_ROW: 'TABLE_ROW',
    TABLE_CELL: 'TABLE_CELL',
    LIST_ITEM: 'LIST_ITEM',
    INLINE_IMAGE: 'INLINE_IMAGE',
    PAGE_BREAK: 'PAGE_BREAK',
    HORIZONTAL_RULE: 'HORIZONTAL_RULE',
  };
  const Attribute = { FONT_FAMILY: 'FONT_FAMILY', FONT_SIZE: 'FONT_SIZE', FOREGROUND_COLOR: 'FOREGROUND_COLOR', BOLD: 'BOLD' };
  const HorizontalAlignment = { LEFT: 'LEFT', CENTER: 'CENTER', RIGHT: 'RIGHT', JUSTIFY: 'JUSTIFY' };
  const VerticalAlignment = { TOP: 'TOP', CENTER: 'CENTER', BOTTOM: 'BOTTOM' };
  const ParagraphHeading = { HEADING_1: 'HEADING_1', NORMAL: 'NORMAL' };

  class MockText {
    constructor(text = '', fontSize = 11, bold = false, fontFamily = 'Times New Roman') {
      this._type = ElementType.TEXT;
      this._text = String(text);
      this._fontSize = fontSize;
      this._bold = bold;
      this._italic = false;
      this._fontFamily = fontFamily;
      this._color = '#000000';
      this._links = [];
      this._parent = null;
    }
    getType() { return this._type; }
    asText() { return this; }
    getText() { return this._text; }
    setText(t) { this._text = String(t); return this; }
    deleteText(s, e) { this._text = this._text.slice(0, s) + this._text.slice(e + 1); return this; }
    getFontSize() { return this._fontSize; }
    setFontSize(a, b, c) { this._fontSize = arguments.length === 1 ? a : c; return this; }
    getFontFamily() { return this._fontFamily; }
    setFontFamily(f) { this._fontFamily = f; return this; }
    isBold() { return this._bold; }
    setBold(a, b, c) { this._bold = arguments.length === 1 ? a : c; return this; }
    isItalic() { return this._italic; }
    setItalic(v) { this._italic = Boolean(v); return this; }
    getForegroundColor() { return this._color; }
    setForegroundColor(a, b, c) { this._color = arguments.length === 1 ? a : c; return this; }
    setUnderline() { return this; }
    setLinkUrl(s, e, url) { this._links.push({ s, e, url }); return this; }
    getParent() { return this._parent; }
    removeFromParent() {
      if (this._parent && this._parent._children) {
        const idx = this._parent._children.indexOf(this);
        if (idx !== -1) this._parent._children.splice(idx, 1);
      }
    }
    copy() {
      const c = new MockText(this._text, this._fontSize, this._bold, this._fontFamily);
      c._italic = this._italic;
      c._color = this._color;
      return c;
    }
  }

  class MockInlineImage {
    constructor(blob, w = 465, h = 216) {
      this._type = ElementType.INLINE_IMAGE;
      this._blob = blob;
      this._width = w;
      this._height = h;
      this._parent = null;
    }
    getType() { return this._type; }
    getWidth() { return this._width; }
    getHeight() { return this._height; }
    setWidth(w) { this._width = w; return this; }
    setHeight(h) { this._height = h; return this; }
    getParent() { return this._parent; }
    removeFromParent() {
      if (this._parent && this._parent._children) {
        const idx = this._parent._children.indexOf(this);
        if (idx !== -1) this._parent._children.splice(idx, 1);
      }
    }
    copy() { return new MockInlineImage(this._blob, this._width, this._height); }
  }

  function replaceStr(str, pattern, replacement) {
    assert.equal(typeof pattern, 'string', 'GAS replaceText MUST receive a string RE2 pattern, never a RegExp object');
    return str.replace(new RegExp(pattern, 'g'), String(replacement));
  }

  class MockParagraph {
    constructor(text = '', fontSize = 11, opts = {}) {
      this._type = opts.isListItem ? ElementType.LIST_ITEM : ElementType.PARAGRAPH;
      this._children = [];
      this._parent = null;
      this._alignment = opts.alignment || null;
      this._spacingBefore = opts.spacingBefore ?? null;
      this._spacingAfter = opts.spacingAfter ?? null;
      this._lineSpacing = opts.lineSpacing ?? null;
      this._listId = opts.listId || null;
      if (text !== '') {
        const t = new MockText(text, fontSize, opts.bold || false, opts.fontFamily || 'Times New Roman');
        t._parent = this;
        this._children.push(t);
      }
    }
    getType() { return this._type; }
    asParagraph() {
      if (this._type === ElementType.LIST_ITEM) throw new Error('asParagraph() invalid on LIST_ITEM');
      return this;
    }
    asListItem() { return this; }
    setHeading() { return this; }
    getListId() { return this._listId; }
    setListId(li) { this._listId = li._listId || 'list_new'; return this; }
    getNumChildren() { return this._children.length; }
    getChild(i) { return this._children[i]; }
    getChildIndex(el) { return this._children.indexOf(el); }
    getText() { return this._children.map(c => c.getType() === ElementType.TEXT ? c.getText() : '').join(''); }
    editAsText() {
      const existing = this._children.find(c => c.getType() === ElementType.TEXT);
      if (existing) return existing;
      const t = new MockText('', 11);
      t._parent = this;
      this._children.push(t);
      return t;
    }
    getAlignment() { return this._alignment; }
    setAlignment(a) { this._alignment = a; return this; }
    getSpacingBefore() { return this._spacingBefore; }
    setSpacingBefore(v) { this._spacingBefore = v; return this; }
    getSpacingAfter() { return this._spacingAfter; }
    setSpacingAfter(v) { this._spacingAfter = v; return this; }
    getLineSpacing() { return this._lineSpacing; }
    setLineSpacing(v) { this._lineSpacing = v; return this; }
    appendInlineImage(blob) {
      const img = new MockInlineImage(blob);
      img._parent = this;
      this._children.push(img);
      return img;
    }
    insertInlineImage(idx, blob) {
      const img = new MockInlineImage(blob);
      img._parent = this;
      this._children.splice(idx, 0, img);
      return img;
    }
    insertText(idx, txt) {
      const t = new MockText(txt, 11);
      t._parent = this;
      this._children.splice(idx, 0, t);
      return t;
    }
    replaceText(pattern, replacement) {
      for (const ch of this._children) {
        if (ch.getType() === ElementType.TEXT) ch._text = replaceStr(ch._text, pattern, replacement);
      }
      return this;
    }
    findText(pattern) {
      const re = new RegExp(String(pattern));
      for (const ch of this._children) {
        if (ch.getType() === ElementType.TEXT) {
          const m = re.exec(ch._text);
          if (m) return { getElement: () => ch, getStartOffset: () => m.index, getEndOffsetInclusive: () => m.index + m[0].length - 1 };
        }
      }
      return null;
    }
    getParent() { return this._parent; }
    removeFromParent() {
      if (this._parent && this._parent._children) {
        const idx = this._parent._children.indexOf(this);
        if (idx !== -1) this._parent._children.splice(idx, 1);
      }
    }
    copy() {
      const p = new MockParagraph('', 11, {
        isListItem: this._type === ElementType.LIST_ITEM,
        alignment: this._alignment,
        spacingBefore: this._spacingBefore,
        spacingAfter: this._spacingAfter,
        lineSpacing: this._lineSpacing,
        listId: this._listId,
      });
      p._children = this._children.map(c => { const cc = c.copy(); cc._parent = p; return cc; });
      return p;
    }
  }

  class MockTableCell {
    constructor(items = [], fontSize = 11) {
      this._type = ElementType.TABLE_CELL;
      this._children = [];
      this._parent = null;
      this._vAlign = null;
      this._padTop = null;
      this._bg = null;
      if (typeof items === 'string') {
        const p = new MockParagraph(items, fontSize);
        p._parent = this;
        this._children.push(p);
      } else {
        for (const it of items) {
          const el = typeof it === 'string' ? new MockParagraph(it, fontSize) : it;
          el._parent = this;
          this._children.push(el);
        }
      }
    }
    getType() { return this._type; }
    getNumChildren() { return this._children.length; }
    getChild(i) { return this._children[i]; }
    getText() { return this._children.map(c => c.getText()).join('\n'); }
    setText(t) {
      const p = new MockParagraph(String(t), 11);
      p._parent = this;
      this._children = [p];
      return this;
    }
    setVerticalAlignment(v) { this._vAlign = v; return this; }
    setPaddingTop(v) { this._padTop = v; return this; }
    setPaddingBottom() { return this; }
    setPaddingLeft() { return this; }
    setPaddingRight() { return this; }
    setBackgroundColor(c) { this._bg = c; return this; }
    replaceText(p, r) { for (const ch of this._children) if (ch.replaceText) ch.replaceText(p, r); return this; }
    findText(p) { for (const ch of this._children) { const f = ch.findText && ch.findText(p); if (f) return f; } return null; }
    copy() {
      const c = new MockTableCell([]);
      c._vAlign = this._vAlign;
      c._padTop = this._padTop;
      c._bg = this._bg;
      c._children = this._children.map(ch => { const cc = ch.copy(); cc._parent = c; return cc; });
      return c;
    }
  }

  class MockTableRow {
    constructor(cells = []) {
      this._type = ElementType.TABLE_ROW;
      this._cells = cells.map(c => { const cell = c instanceof MockTableCell ? c : new MockTableCell(c); cell._parent = this; return cell; });
      this._minHeight = null;
    }
    getType() { return this._type; }
    getNumCells() { return this._cells.length; }
    getCell(i) { return this._cells[i]; }
    getText() { return this._cells.map(c => c.getText()).join('\t'); }
    setMinimumHeight(h) { this._minHeight = h; return this; }
    replaceText(p, r) { for (const c of this._cells) c.replaceText(p, r); }
    findText(p) { for (const c of this._cells) { const f = c.findText(p); if (f) return f; } return null; }
    copy() { const r = new MockTableRow(this._cells.map(c => c.copy())); r._minHeight = this._minHeight; return r; }
  }

  class MockTable {
    constructor(rows = []) {
      this._type = ElementType.TABLE;
      this._rows = rows.map(r => (r instanceof MockTableRow ? r : new MockTableRow(r)));
      this._colWidths = {};
      this._attrs = {};
    }
    getType() { return this._type; }
    asTable() { return this; }
    getNumRows() { return this._rows.length; }
    getRow(i) { return this._rows[i]; }
    appendTableRow(r) { const row = r instanceof MockTableRow ? r : new MockTableRow(r); this._rows.push(row); return row; }
    insertTableRow(i, r) { const row = r instanceof MockTableRow ? r : new MockTableRow(r); this._rows.splice(i, 0, row); return row; }
    removeRow(i) {
      if (this._rows.length <= 1) throw new Error('Cannot remove the only remaining row in a table');
      this._rows.splice(i, 1);
    }
    setColumnWidth(c, w) { this._colWidths[c] = w; return this; }
    setBorderColor() { return this; }
    setBorderWidth() { return this; }
    setAttributes(a) { Object.assign(this._attrs, a); return this; }
    getText() { return this._rows.map(r => r.getText()).join('\n'); }
    replaceText(p, r) { for (const row of this._rows) row.replaceText(p, r); }
    findText(p) { for (const row of this._rows) { const f = row.findText(p); if (f) return f; } return null; }
    copy() { const t = new MockTable(this._rows.map(r => r.copy())); t._colWidths = Object.assign({}, this._colWidths); return t; }
  }

  class MockSection {
    constructor(type, children = []) {
      this._type = type;
      this._children = [];
      this._pageWidth = 595.28;
      this._pageHeight = 841.89;
      this._marginLeft = 72;
      this._marginRight = 72;
      for (const ch of children) { ch._parent = this; this._children.push(ch); }
    }
    getType() { return this._type; }
    getNumChildren() { return this._children.length; }
    getChild(i) { return this._children[i]; }
    getPageWidth() { return this._pageWidth; }
    setPageWidth(w) { this._pageWidth = w; return this; }
    setPageHeight(h) { this._pageHeight = h; return this; }
    getMarginLeft() { return this._marginLeft; }
    getMarginRight() { return this._marginRight; }
    setMarginTop() { return this; }
    setMarginBottom() { return this; }
    setMarginLeft(v) { this._marginLeft = v; return this; }
    setMarginRight(v) { this._marginRight = v; return this; }
    getTables() { return this._children.filter(c => c.getType() === ElementType.TABLE); }
    getParagraphs() { return this._children.filter(c => c.getType() === ElementType.PARAGRAPH); }
    appendParagraph(p) { const el = typeof p === 'string' ? new MockParagraph(p) : p; el._parent = this; this._children.push(el); return el; }
    appendTable(t) {
      const el = Array.isArray(t)
        ? new MockTable(t.map(row => new MockTableRow(row.map(c => new MockTableCell(String(c))))))
        : t;
      el._parent = this;
      this._children.push(el);
      return el;
    }
    appendListItem(li) { li._parent = this; this._children.push(li); return li; }
    appendImage(img) { img._parent = this; this._children.push(img); return img; }
    appendHorizontalRule() {}
    appendPageBreak() { const pb = { getType: () => ElementType.PAGE_BREAK, getText: () => '', copy: () => pb }; this._children.push(pb); return pb; }
    getText() { return this._children.map(c => (c.getText ? c.getText() : '')).join('\n'); }
    replaceText(p, r) { for (const ch of this._children) if (ch.replaceText) ch.replaceText(p, r); return this; }
    findText(p) { for (const ch of this._children) { const f = ch.findText && ch.findText(p); if (f) return f; } return null; }
    clone() { return new MockSection(this._type, this._children.map(c => (c.copy ? c.copy() : c))); }
  }

  class MockDocument {
    constructor(id, name, body, header = null, footer = null) {
      this._id = id;
      this._name = name;
      this._body = body;
      this._header = header;
      this._footer = footer;
      this._namedRanges = [];
    }
    getId() { return this._id; }
    getName() { return this._name; }
    getUrl() { return `https://docs.google.com/document/d/${this._id}/edit`; }
    getBody() { return this._body; }
    getHeader() { return this._header; }
    getFooter() { return this._footer; }
    newRange() {
      const els = [];
      return { addElement: el => { els.push({ getElement: () => el }); return this; }, build: () => ({ getRangeElements: () => els }) };
    }
    addNamedRange(name, range) {
      const nr = { _name: name, getName: () => name, getRange: () => range, remove: () => { const i = this._namedRanges.indexOf(nr); if (i !== -1) this._namedRanges.splice(i, 1); } };
      this._namedRanges.push(nr);
      return nr;
    }
    getNamedRanges(name) { return this._namedRanges.filter(nr => nr._name === name); }
    saveAndClose() {}
    clone(newId, newName) {
      return new MockDocument(newId, newName, this._body.clone(), this._header ? this._header.clone() : null, this._footer ? this._footer.clone() : null);
    }
  }

  const docsStore = new Map();
  const driveCreated = [];
  let seq = 1;
  const folderMock = {
    getFoldersByName: () => ({ hasNext: () => false }),
    createFolder: () => folderMock,
    addFile: () => {},
    createFile: () => ({ getId: () => 'pdf_' + (++seq), getName: () => 'out.pdf', getUrl: () => 'https://drive.google.com/file/d/pdf/view', setSharing: () => {} }),
  };
  const makeDriveFile = (doc) => ({
    getId: () => doc.getId(),
    getName: () => doc.getName(),
    getUrl: () => doc.getUrl(),
    makeCopy: (name) => { const nid = 'doc_' + (++seq); const cl = doc.clone(nid, name); docsStore.set(nid, cl); return makeDriveFile(cl); },
    setSharing: () => {},
    setTrashed: () => {},
    getParents: () => ({ hasNext: () => false }),
    getAs: () => ({ setName: () => {} }),
  });

  const sandbox = {
    console, Date, Math, Number, String, Boolean, Array, Object, RegExp, Error, JSON, parseInt, parseFloat, isNaN, isFinite,
    Logger: { log: () => {} },
    MimeType: { GOOGLE_DOCS: 'application/vnd.google-apps.document' },
    DocumentApp: {
      ElementType, Attribute, HorizontalAlignment, VerticalAlignment, ParagraphHeading,
      openById: (id) => docsStore.get(id),
      create: (title) => { const id = 'doc_' + (++seq); const d = new MockDocument(id, title, new MockSection(ElementType.BODY_SECTION, [])); docsStore.set(id, d); return d; },
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
      Permission: { VIEW: 'VIEW' },
      getFileById: (id) => makeDriveFile(docsStore.get(id)),
      getFolderById: () => folderMock,
    },
    Drive: {
      Files: {
        create: (meta, blob) => {
          const id = 'drv_' + (++seq);
          driveCreated.push({ id, meta, blob });
          docsStore.set(id, new MockDocument(id, meta.name, new MockSection(ElementType.BODY_SECTION, [])));
          return { id };
        },
      },
    },
    Utilities: {
      base64Decode: (s) => Buffer.from(String(s), 'base64'),
      newBlob: (data, contentType, name) => ({ data, contentType, name }),
      formatDate: (d, _tz, fmt) => fmt === 'yyyy' ? String(d.getFullYear()) : '30 Desember 2026',
    },
    requireRole_: () => ({ nip: '199001012020011001', nama_lengkap: 'Admin Uji', role: 'admin' }),
    requireSession_: () => ({ nip: '199001012020011001', role: 'admin' }),
    getUserRole_: () => 'admin',
    getEmployeeFullData: () => null,
    tandaiOpsiUsulanKpSelesai_: () => {},
    pensiunGen_formatTanggalSlash_: (v) => v ? `SLASH(${v})` : '-',
  };

  vm.createContext(sandbox);
  for (const fname of ['config.gs v2.txt', 'Utils v2.txt', 'Docgen.txt', 'TemplateEngine.gs v2.txt', 'DocumentGenerator.gs v2.txt', 'Usulankpservice.txt']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, fname), 'utf8'), sandbox, { filename: fname });
  }
  return { sandbox, docsStore, driveCreated, ElementType, HorizontalAlignment, VerticalAlignment, MockParagraph, MockTableCell, MockTableRow, MockTable, MockSection, MockDocument };
}

const FAKE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('Perbaikan Menyeluruh Template Google Docs (Broken, Rawan Berantakan, Rapi Bersyarat & KP Opsi A)', () => {
  it('KP Opsi A (AK Konversi Tahunan): merapikan sel rumus tanpa hapus font/alignment, hapus baris kosong {{set}}, dan auto-fit baris', () => {
    const { sandbox, docsStore, ElementType, HorizontalAlignment, VerticalAlignment, MockParagraph, MockTableCell, MockTableRow, MockTable, MockSection, MockDocument } = loadGasVm();
    const formulaCell = new MockTableCell([
      new MockParagraph('{{set persentase = predikat_skp == "Sangat Baik" ? 150 : 100}}', 10, { alignment: HorizontalAlignment.CENTER, fontFamily: 'Calibri' }),
      new MockParagraph('{{persentase}}%', 11, { bold: true, alignment: HorizontalAlignment.CENTER, fontFamily: 'Calibri' }),
    ]);
    const setCell = new MockTableCell([
      new MockParagraph('{{set koef = 25}}', 11),
      new MockParagraph('{{koef}}', 11, { alignment: HorizontalAlignment.CENTER }),
      new MockParagraph('', 11),
    ]);
    const tbl = new MockTable([
      new MockTableRow([
        new MockTableCell([new MockParagraph('KONVERSI PREDIKAT KINERJA KE ANGKA KREDIT', 12, { bold: true })]),
        new MockTableCell([new MockParagraph('KOEFISIEN', 12, { bold: true })]),
      ]),
      new MockTableRow([formulaCell, setCell]),
    ]);
    const body = new MockSection(ElementType.BODY_SECTION, [
      new MockParagraph('KONVERSI AK TAHUNAN - {{today}}'),
      tbl,
      new MockParagraph('Rektor,'),
      new MockParagraph(''),
      new MockParagraph(''),
      new MockParagraph(''),
      new MockParagraph('Prof. Dr. Rektor'),
    ]);
    docsStore.set('tpl_opsi_a', new MockDocument('tpl_opsi_a', 'AK Konversi Tahunan', body));

    const res = sandbox.generateDocument('tok', {
      templateFileId: 'tpl_opsi_a',
      layanan: 'Kenaikan Pangkat',
      subLayanan: 'AK Konversi Tahunan',
      tipeTemplate: 'gdocs',
      entries: [{ formData: { sub_layanan: 'AK Konversi Tahunan', predikat_skp: 'Sangat Baik' } }],
    });
    assert.equal(res.success, true);
    const outDoc = docsStore.get(res.fileId);
    const outTable = outDoc.getBody().getTables()[0];
    const outFormulaP = outTable.getRow(1).getCell(0).getChild(0);
    assert.equal(outFormulaP.getText(), '150%');
    assert.equal(outFormulaP.getAlignment(), HorizontalAlignment.CENTER);
    assert.equal(outFormulaP.editAsText().getFontSize(), 11);
    assert.equal(outFormulaP.editAsText().getFontFamily(), 'Calibri');
    assert.equal(outFormulaP.editAsText().isBold(), true);

    const outSetCell = outTable.getRow(1).getCell(1);
    assert.equal(outSetCell.getNumChildren(), 1, 'Paragraf kosong sisa {{set}} dan trailing blank harus terhapus');
    assert.equal(outSetCell.getText(), '25');
    assert.equal(outSetCell._vAlign, VerticalAlignment.CENTER);
    assert.equal(outTable.getRow(1)._minHeight, 0);

    // 3 baris spasi TTD basah di luar tabel tetap terjaga
    const emptyBodyParas = outDoc.getBody()._children.filter(c => c.getType() === ElementType.PARAGRAPH && c.getText().trim() === '').length;
    assert.equal(emptyBodyParas, 3);
    assert.ok(!outDoc.getBody().getText().includes('{{today}}'));
  });

  it('KP Opsi B (AK Kumulatif): enforceMinFontSizeInParagraph_ menaikkan font <9pt tetapi TIDAK menimpa header 12pt/11pt', () => {
    const { sandbox, docsStore, ElementType, MockParagraph, MockTableCell, MockTableRow, MockTable, MockSection, MockDocument } = loadGasVm();
    const tbl = new MockTable([
      new MockTableRow([
        new MockTableCell([new MockParagraph('UNSUR YANG DINILAI', 12, { bold: true })]),
        new MockTableCell([new MockParagraph('Catatan Kecil', 7)]),
      ]),
      new MockTableRow([
        new MockTableCell([new MockParagraph('Total AK', 11)]),
        new MockTableCell([new MockParagraph('{{total_ak_baru}}', 11)]),
      ]),
    ]);
    docsStore.set('tpl_opsi_b', new MockDocument('tpl_opsi_b', 'AK Kumulatif', new MockSection(ElementType.BODY_SECTION, [tbl])));

    const res = sandbox.generateDocument('tok', {
      templateFileId: 'tpl_opsi_b',
      layanan: 'Kenaikan Pangkat',
      subLayanan: 'AK Konversi Kumulatif',
      tipeTemplate: 'gdocs',
      entries: [{ formData: { sub_layanan: 'AK Konversi Kumulatif', total_ak_baru: '50' } }],
    });
    assert.equal(res.success, true);
    const outTable = docsStore.get(res.fileId).getBody().getTables()[0];
    assert.equal(outTable.getRow(0).getCell(0).getChild(0).editAsText().getFontSize(), 12);
    assert.equal(outTable.getRow(0).getCell(1).getChild(0).editAsText().getFontSize(), 9);
    assert.equal(outTable.getRow(1).getCell(0).getChild(0).editAsText().getFontSize(), 11);
  });

  it('KP Draft SK (generateSkFromUsulan) & Export Usulan Masuk GDocs (exportUsulanMasukToGoogleDocs_GAS) tidak lagi Broken (P0)', () => {
    const { sandbox, docsStore, ElementType, MockParagraph, MockSection, MockDocument } = loadGasVm();
    docsStore.set('tpl_sk_kp_12345678901234567890', new MockDocument(
      'tpl_sk_kp_12345678901234567890',
      'Draft SK KP',
      new MockSection(ElementType.BODY_SECTION, [
        new MockParagraph('Nama: {{nama}} | NIP: {{nip}} | Tanggal: {{tanggal_sk}}'),
      ])
    ));

    const skRes = sandbox.generateSkFromUsulan('tok', 'https://docs.google.com/document/d/tpl_sk_kp_12345678901234567890/edit', {
      nama: 'Dr. Budi',
      nip: '197505052005011001',
      tanggal_sk: '2026-12-30T00:00:00.000Z',
    });
    assert.equal(skRes.success, true);
    const skText = docsStore.get(skRes.fileId).getBody().getText();
    assert.match(skText, /Dr\. Budi/);
    assert.match(skText, /197505052005011001/);
    assert.match(skText, /30 Desember 2026/);
    assert.ok(!skText.includes('{{'));

    const expRes = sandbox.exportUsulanMasukToGoogleDocs_GAS('tok', {
      filterInfo: 'Semua Unit',
      items: [{ nama: 'Pegawai Satu', nip: '19800101', unit: 'FK', golongan_lama: 'III/b', golongan_baru: 'III/c', tmt: '01-04-2026', status: 'Diterima DOSDM' }],
    });
    assert.equal(expRes.success, true);
    assert.match(expRes.url, /docs\.google\.com\/document\/d\//);
  });

  it('Pensiun DPCP (tanggal KAPITAL April/Sept/Nov, {{foto}} in-place, loop case-insensitive) & SK Tutam (LIST_ITEM + {{NO.}} / {{NAMA/NIP}})', () => {
    const { sandbox, docsStore, ElementType, MockParagraph, MockTableCell, MockTableRow, MockTable, MockSection, MockDocument } = loadGasVm();
    const famTbl = new MockTable([
      new MockTableRow(['No', 'Nama']),
      new MockTableRow(['{{#KELUARGA}}{{no}}', '{{nama_kel}}{{/KELUARGA}}']),
    ]);
    const tutamTbl = new MockTable([
      new MockTableRow(['No', 'Nama/NIP', 'Tugas']),
      new MockTableRow([
        new MockTableCell([new MockParagraph('{{#pejabat_dilantik}}{{NO.}}')]),
        new MockTableCell([new MockParagraph('{{NAMA/NIP}}')]),
        new MockTableCell([
          new MockParagraph('{{jabatan}}{{/pejabat_dilantik}}'),
          new MockParagraph('Detail: {{uraian_khusus}}', 11, { isListItem: true, listId: 'l1' }),
        ]),
      ]),
    ]);
    const footer = new MockSection(ElementType.FOOTER_SECTION, [new MockParagraph('Paraf: {ttd}')]);
    const body = new MockSection(ElementType.BODY_SECTION, [
      new MockParagraph('Pas Foto 3x4: {{foto}}'),
      new MockParagraph('Lahir: {{tgl_lhr}} | TMT: {{tmt_pensiun}} | [pimpinan_unit_kerja]'),
      famTbl,
      tutamTbl,
    ]);
    docsStore.set('tpl_mix', new MockDocument('tpl_mix', 'Mix Test', body, null, footer));

    const res = sandbox.generateDocument('tok', {
      templateFileId: 'tpl_mix',
      layanan: 'Pensiun',
      subLayanan: 'DPCP',
      tipeTemplate: 'gdocs',
      formData: {
        foto: FAKE_PNG,
        ttd: FAKE_PNG,
        tgl_lhr: '15 APRIL 1965',
        tmt_pensiun: '01 NOVEMBER 2026',
        pimpinan_unit_kerja: 'Dekan Fakultas Kedokteran',
        keluarga: [{ no: '-', nama_kel: '-' }],
        pejabat_dilantik: [{ 'NO.': '1', 'NAMA/NIP': 'Prof. A / 1970', jabatan: 'Dekan', uraian_khusus: 'Memimpin Fakultas' }],
      },
    });
    assert.equal(res.success, true);
    const outDoc = docsStore.get(res.fileId);
    const outBody = outDoc.getBody();
    // Foto mempertahankan label "Pas Foto 3x4: "
    assert.match(outBody.getChild(0).getText(), /Pas Foto 3x4:/);
    // Tanggal KAPITAL April & November tidak berubah jadi Title Case
    assert.match(outBody.getChild(1).getText(), /15 APRIL 1965/);
    assert.match(outBody.getChild(1).getText(), /01 NOVEMBER 2026/);
    // Tag kurung siku [pimpinan_unit_kerja] terisi di GDocs Lapis 1
    assert.match(outBody.getChild(1).getText(), /Dekan Fakultas Kedokteran/);
    assert.ok(!outBody.getChild(1).getText().includes('[pimpinan_unit_kerja]'));
    // Loop {{#KELUARGA}} case-insensitive & mempertahankan no: "-"
    assert.equal(outBody.getTables()[0].getNumRows(), 2);
    assert.equal(outBody.getTables()[0].getRow(1).getCell(0).getText(), '-');
    // Loop Tutam mendukung {{NO.}}, {{NAMA/NIP}}, dan LIST_ITEM item-field
    const t2 = outBody.getTables()[1];
    assert.equal(t2.getRow(1).getCell(0).getText(), '1');
    assert.equal(t2.getRow(1).getCell(1).getText(), 'Prof. A / 1970');
    assert.equal(t2.getRow(1).getCell(2).getChild(1).getText(), 'Detail: Memimpin Fakultas');
    // Footer {ttd} diproses walau tanpa "{{"
    assert.ok(!outDoc.getFooter().getText().includes('{ttd}'));
  });

  it('Kontrak Nota Dinas (>20 baris), Evaluasi Kolektif (A4 Landscape), & generateKontrakFromUsulan (tidak clobber data baru)', () => {
    const { sandbox, docsStore, driveCreated, ElementType, HorizontalAlignment, MockParagraph, MockTableRow, MockTable, MockSection, MockDocument } = loadGasVm();

    // 1. Nota Dinas 35 baris tetap dirapikan alignment & padding
    const ndRows = [new MockTableRow(['No', 'Nama', 'NIP', 'Unit', 'Jenis Pegawai', 'Rekomendasi'])];
    for (let i = 1; i <= 35; i++) ndRows.push(new MockTableRow([String(i), `Peg ${i}`, `1980${i}`, 'FK', 'Dosen', 'Direkomendasikan']));
    const ndDoc = new MockDocument('nd35', 'Nota Dinas', new MockSection(ElementType.BODY_SECTION, [new MockTable(ndRows)]));
    sandbox.polishNotaDinasGoogleDoc_(ndDoc);
    assert.equal(ndDoc.getBody().getTables()[0].getRow(25).getCell(0).getChild(0).getAlignment(), HorizontalAlignment.CENTER);

    // 2. Evaluasi Kolektif A4 Landscape di Jalur 1 HTML & Jalur 2 Fallback
    const evalRes1 = sandbox.mergeEvaluasiKolektifGDocs('Evaluasi 2026', [{ nama: 'Peg 1', nip: '123', jenis_peg: 'Dosen', status_kepegawaian: 'Kontrak Penuh Waktu', unit: 'FK', total_skor: 20, is_lolos: true, rekomendasi: 'Direkomendasikan', usia: '35 tahun 1 bulan 2 hari', has_skp: true }]);
    assert.equal(evalRes1.success, true);
    assert.match(driveCreated[driveCreated.length - 1].blob.data, /size:A4 landscape/);

    const savedDrive = sandbox.Drive;
    sandbox.Drive = undefined;
    const evalRes2 = sandbox.mergeEvaluasiKolektifGDocs('Evaluasi Fallback', [{ nama: 'Peg 1', nip: '123', jenis_peg: 'Dosen', status_kepegawaian: 'Kontrak Penuh Waktu', unit: 'FK', total_skor: 20, is_lolos: true, rekomendasi: 'Direkomendasikan', usia: '35 tahun', has_skp: true }]);
    sandbox.Drive = savedDrive;
    const fbDoc = docsStore.get(evalRes2.fileId);
    assert.equal(fbDoc.getBody().getPageWidth(), 841.89);
    assert.equal(fbDoc.getBody().getTables()[0].getRow(1).getCell(0).getChild(0).getAlignment(), HorizontalAlignment.CENTER);

    // 3. generateKontrakFromUsulan memprioritaskan field baru (SKP/Evaluasi) di atas form_data lama
    docsStore.set('tpl_skp_12345678901234567890', new MockDocument(
      'tpl_skp_12345678901234567890',
      'SKP',
      new MockSection(ElementType.BODY_SECTION, [new MockParagraph('Tahun: {{tahun_penilaian}} | Jabatan: {{jabatan}}')])
    ));
    const skpRes = sandbox.generateKontrakFromUsulan('tok', 'https://docs.google.com/document/d/tpl_skp_12345678901234567890/edit', {
      nip: '19900101',
      nama: 'Pegawai SKP',
      tahun: '2026',
      tahun_penilaian: '2026',
      jabatan: 'Analis Baru',
      form_data: { tahun_penilaian: '2023', jabatan: 'Jabatan Lama' },
      evaluasi_data: { tahun_penilaian: '2024', jabatan: 'Jabatan Evaluasi Lama' },
    });
    assert.equal(skpRes.success, true);
    const skpTxt = docsStore.get(skpRes.fileId).getBody().getText();
    assert.match(skpTxt, /Tahun: 2026/);
    assert.match(skpTxt, /Jabatan: Analis Baru/);
  });

  it('Vercel rpc.js: tanpa duplikat method mati, typo Set. IV/b diperbaiki, loop_columns & HTML guard aktif, timeout terpadu', () => {
    const rpcSrc = fs.readFileSync(path.join(ROOT, 'src', 'server', 'legacy-api', 'rpc.js'), 'utf8');
    assert.equal((rpcSrc.match(/async getTemplatePlaceholders\s*\(/g) || []).length, 1);
    assert.equal((rpcSrc.match(/async exportUsulanMasukToGoogleDocs\s*\(/g) || []).length, 1);
    assert.equal((rpcSrc.match(/async exportUsulanMasukToGoogleSpreadsheet\s*\(/g) || []).length, 1);
    assert.ok(rpcSrc.includes("'Set. IV/b': 'SETARA PEMBINA UTAMA MUDA / IV/C'"));
    assert.ok(!rpcSrc.includes("'Set. IV/b': 'SETARA PENATA UTAMA MUDA / IV/C'"));
    assert.ok(rpcSrc.includes('extractLoopColumnsFromText'));
    assert.ok(rpcSrc.includes('NOTA_DINAS_BUDGET_MS = 48000'));
    assert.ok(rpcSrc.includes('GDOCS_TOTAL_BUDGET_MS = 48000'));
    assert.ok(rpcSrc.includes('if (!(isGDocs && gdocsViewUrl))'));
    assert.ok(!rpcSrc.includes("gdocsUrl = 'https://docs.google.com/document/create';"));
  });

  it('KP4, LOG Export & UI/A11y: dimensi TTD 155x72 seragam, LOG DOCX tblGrid/fixed, HTML colgroup, dan modal dialog WCAG 2.2 AA', () => {
    const kp4DocSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'kp4', 'document.ts'), 'utf8');
    assert.ok(kp4DocSrc.includes('createDocxInlinePngXml(relId, docPrId, 155, 72, fileName)'));
    assert.ok(kp4DocSrc.includes('detail_tutam: atasanTutam'));
    assert.ok(kp4DocSrc.includes('formatKp4JenisKelamin'));
    assert.ok(kp4DocSrc.includes('totalBudgetMs'));

    const logSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'logs', 'activity-log.ts'), 'utf8');
    assert.ok(logSrc.includes('<w:tblLayout w:type="fixed"/>'));
    assert.ok(logSrc.includes('<w:tblGrid>'));
    assert.ok(logSrc.includes('table-layout:fixed;'));
    assert.ok(logSrc.includes('e.includes("downloaded")'));

    const indexSrc = fs.readFileSync(path.join(ROOT, 'Index v2.txt'), 'utf8');
    assert.ok(indexSrc.includes('id="modalOverlay" role="dialog" aria-modal="true" aria-labelledby="modalTitle"'));
    assert.ok(indexSrc.includes('id="modalNotaDinasKontrak" role="dialog" aria-modal="true" aria-labelledby="modalNotaDinasTitle"'));
    assert.ok(indexSrc.includes('for="modalNotaDinasLinkInput"'));

    const clientSrc = fs.readFileSync(path.join(ROOT, 'JavaScriptClient v2.txt'), 'utf8');
    assert.ok(clientSrc.includes('hasZipFiles: zipFileCount > 0'));
    assert.ok(clientSrc.includes('if (typeof closeModal === \'function\') closeModal();'));
    assert.ok(clientSrc.includes('title="\' + safeTitle'));

    const kp4Css = fs.readFileSync(path.join(ROOT, 'src', 'components', 'kp4', 'kp4.css'), 'utf8');
    assert.ok(kp4Css.includes('min-width: 24px;'));
    assert.ok(kp4Css.includes('min-height: min(65dvh, 520px);'));
  });
});
