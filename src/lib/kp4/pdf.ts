import zlib from "node:zlib";
import type { Kp4AnakItem, Kp4PasanganData, Kp4TemplateCategory } from "./constants";

export interface Kp4PdfDocumentInput {
  kategoriTemplate: Kp4TemplateCategory;
  tahun: number;
  namaLengkap: string;
  nip: string;
  nik: string;
  tempatTanggalLahir: string;
  jenisKelamin: string;
  agama: string;
  statusKepegawaian: string;
  pangkatGolongan: string;
  jabatan: string;
  unitKerja: string;
  instansi: string;
  statusMenikah: string;
  alamat: string;
  masaKerjaGolongan?: string;
  gajiPokok: string;
  tmtGajiPokok?: string;
  pekerjaanSampingan?: string;
  penghasilanSampingan: string;
  gajiPensiun: string;
  pasangan: Kp4PasanganData | null;
  anak: Kp4AnakItem[];
  kotaTtd: string;
  tanggalSurat: string;
  atasanNama: string;
  atasanNip: string;
  atasanJabatan: string;
  atasanUnit: string;
  ttdPengusulDataUrl?: string | null;
  ttdAtasanDataUrl?: string | null;
  verificationHash?: string | null;
}

interface DecodedRgbImage {
  width: number;
  height: number;
  rgbDeflated: Buffer;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode PNG data URL (8-bit RGBA/RGB/Grayscale+Alpha) ke DeviceRGB FlateDecode
 * yang dikomposit di atas latar putih — 100% murni Node.js (tanpa binary eksternal).
 */
export function decodePngDataUrlToPdfRgb(dataUrl: string | null | undefined): DecodedRgbImage | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.trim().match(/^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) return null;

  try {
    const buf = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (buf.length < 33 || !buf.subarray(0, 8).equals(pngSig)) return null;

    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    const idatChunks: Buffer[] = [];

    while (offset + 12 <= buf.length) {
      const len = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
      const dataStart = offset + 8;
      const dataEnd = dataStart + len;
      if (dataEnd + 4 > buf.length) break;

      if (type === "IHDR" && len >= 13) {
        width = buf.readUInt32BE(dataStart);
        height = buf.readUInt32BE(dataStart + 4);
        bitDepth = buf[dataStart + 8];
        colorType = buf[dataStart + 9];
      } else if (type === "IDAT") {
        idatChunks.push(buf.subarray(dataStart, dataEnd));
      } else if (type === "IEND") {
        break;
      }
      offset = dataEnd + 4;
    }

    if (!width || !height || width > 2000 || height > 2000 || bitDepth !== 8) return null;
    const bpp =
      colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
    if (!bpp) return null;

    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const stride = width * bpp;
    if (raw.length < (stride + 1) * height) return null;

    const recon = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)];
      const rowSrcStart = y * (stride + 1) + 1;
      const rowDstStart = y * stride;

      for (let x = 0; x < stride; x++) {
        const val = raw[rowSrcStart + x];
        const a = x >= bpp ? recon[rowDstStart + x - bpp] : 0;
        const b = y > 0 ? recon[rowDstStart - stride + x] : 0;
        const c = x >= bpp && y > 0 ? recon[rowDstStart - stride + x - bpp] : 0;

        let outByte = val;
        if (filter === 1) outByte = (val + a) & 0xff;
        else if (filter === 2) outByte = (val + b) & 0xff;
        else if (filter === 3) outByte = (val + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) outByte = (val + paethPredictor(a, b, c)) & 0xff;
        recon[rowDstStart + x] = outByte;
      }
    }

    // Kompositkan ke RGB dengan background putih (#FFFFFF)
    const rgb = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const srcIdx = y * stride + x * bpp;
        const dstIdx = (y * width + x) * 3;
        let r = 255;
        let g = 255;
        let bl = 255;
        let alpha = 255;
        if (colorType === 6) {
          r = recon[srcIdx];
          g = recon[srcIdx + 1];
          bl = recon[srcIdx + 2];
          alpha = recon[srcIdx + 3];
        } else if (colorType === 2) {
          r = recon[srcIdx];
          g = recon[srcIdx + 1];
          bl = recon[srcIdx + 2];
        } else if (colorType === 4) {
          r = g = bl = recon[srcIdx];
          alpha = recon[srcIdx + 1];
        } else if (colorType === 0) {
          r = g = bl = recon[srcIdx];
        }
        const aNorm = alpha / 255;
        rgb[dstIdx] = Math.round(r * aNorm + 255 * (1 - aNorm));
        rgb[dstIdx + 1] = Math.round(g * aNorm + 255 * (1 - aNorm));
        rgb[dstIdx + 2] = Math.round(bl * aNorm + 255 * (1 - aNorm));
      }
    }

    return {
      width,
      height,
      rgbDeflated: zlib.deflateSync(rgb),
    };
  } catch {
    return null;
  }
}

function pdfEscapeText(input: string): string {
  const ascii = String(input || "-")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ");
  return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = String(text || "-").trim() || "-";
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += " " + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ["-"];
}

/**
 * Menghasilkan file PDF 1.4 resmi KP4 (A4 Portrait) yang langsung dapat dibuka
 * dan diunduh tanpa headless browser, lengkap dengan tanda tangan pengusul & atasan.
 */
export function generateKp4PdfBuffer(doc: Kp4PdfDocumentInput): Buffer {
  const pageW = 595;
  const pageH = 842;
  const marginX = 48;
  const contentW = pageW - marginX * 2;

  const imgPengusul = decodePngDataUrlToPdfRgb(doc.ttdPengusulDataUrl);
  const imgAtasan = decodePngDataUrlToPdfRgb(doc.ttdAtasanDataUrl);

  const ops: string[] = [];
  const drawText = (
    x: number,
    y: number,
    text: string,
    opts?: { font?: "F1" | "F2"; size?: number; align?: "left" | "center" | "right"; maxWidth?: number }
  ) => {
    const font = opts?.font || "F1";
    const size = opts?.size || 9.5;
    const escaped = pdfEscapeText(text);
    let drawX = x;
    const approxWidth = text.length * size * (font === "F2" ? 0.53 : 0.49);
    if (opts?.align === "center" && opts.maxWidth) {
      drawX = x + Math.max(0, (opts.maxWidth - approxWidth) / 2);
    } else if (opts?.align === "right" && opts.maxWidth) {
      drawX = x + Math.max(0, opts.maxWidth - approxWidth);
    }
    ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${drawX.toFixed(1)} ${y.toFixed(1)} Tm (${escaped}) Tj ET`);
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, width = 0.7) => {
    ops.push(`q ${width} w 0.15 0.18 0.25 RG ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S Q`);
  };

  const drawRect = (x: number, y: number, w: number, h: number, fillGray?: number) => {
    if (fillGray !== undefined) {
      ops.push(`q ${fillGray} g ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`);
    }
    ops.push(`q 0.5 w 0.65 0.7 0.78 RG ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S Q`);
  };

  let y = pageH - 42;

  // Kop Surat Resmi
  const kopLine1 =
    doc.kategoriTemplate === "PNS"
      ? "KEMENTERIAN PENDIDIKAN TINGGI, SAINS, DAN TEKNOLOGI"
      : "UNIVERSITAS DIPONEGORO";
  const kopLine2 =
    doc.kategoriTemplate === "PNS"
      ? "UNIVERSITAS DIPONEGORO"
      : "DIREKTORAT ORGANISASI DAN SUMBER DAYA MANUSIA";
  drawText(marginX, y, kopLine1, { font: "F2", size: 10.5, align: "center", maxWidth: contentW });
  y -= 14;
  drawText(marginX, y, kopLine2, { font: "F2", size: 12, align: "center", maxWidth: contentW });
  y -= 12;
  drawText(
    marginX,
    y,
    "Jalan Prof. Soedarto, S.H. Tembalang Semarang Kode Pos 50275 | Laman: undip.ac.id",
    { font: "F1", size: 8, align: "center", maxWidth: contentW }
  );
  y -= 8;
  drawLine(marginX, y, pageW - marginX, y, 1.6);
  drawLine(marginX, y - 2.5, pageW - marginX, y - 2.5, 0.6);
  y -= 20;

  // Judul Dokumen
  drawText(
    marginX,
    y,
    "SURAT KETERANGAN UNTUK MENDAPATKAN PEMBAYARAN TUNJANGAN KELUARGA (KP4)",
    { font: "F2", size: 10.5, align: "center", maxWidth: contentW }
  );
  y -= 13;
  drawText(
    marginX,
    y,
    doc.kategoriTemplate === "PNS"
      ? `KATEGORI: PEGAWAI NEGERI SIPIL (PNS) - TAHUN ${doc.tahun}`
      : `KATEGORI: PEGAWAI TETAP UNIVERSITAS DIPONEGORO (NON-ASN) - TAHUN ${doc.tahun}`,
    { font: "F2", size: 8.8, align: "center", maxWidth: contentW }
  );
  y -= 18;

  drawText(marginX, y, "Saya yang bertanda tangan di bawah ini:", { font: "F1", size: 9.2 });
  y -= 15;

  // Tabel Identitas Pegawai (PNS vs Pegawai Tetap Undip Non ASN)
  const isPns = doc.kategoriTemplate === "PNS";
  const rows: Array<[string, string]> = [
    ["1. Nama Lengkap", doc.namaLengkap],
    [isPns ? "2. NIP" : "2. NIP / NPPU / NUPK", doc.nip],
    ["3. NIK", doc.nik || "-"],
    ["4. Tempat, Tanggal Lahir", doc.tempatTanggalLahir || "-"],
    ["5. Jenis Kelamin / Agama", `${doc.jenisKelamin || "-"} / ${doc.agama || "-"}`],
    ["6. Status Kepegawaian", doc.statusKepegawaian || "-"],
    [isPns ? "7. Pangkat / Golongan (PNS)" : "7. Pangkat / Golongan Setara (PTU)", doc.pangkatGolongan || "-"],
    ["8. Jabatan", doc.jabatan || "-"],
    ["9. Masa Kerja Golongan", doc.masaKerjaGolongan || "-"],
    ["10. Unit Kerja / Instansi", `${doc.unitKerja || "-"} - ${doc.instansi || "Universitas Diponegoro"}`],
    ["11. Status Perkawinan", doc.statusMenikah || "-"],
    [
      "12. Gaji Pokok Terakhir",
      doc.tmtGajiPokok && doc.tmtGajiPokok !== "-"
        ? `${doc.gajiPokok || "-"} (mulai ${doc.tmtGajiPokok})`
        : doc.gajiPokok || "-",
    ],
    [
      "13. Pekerjaan / Penghasilan Sampingan",
      doc.pekerjaanSampingan && doc.pekerjaanSampingan !== "-"
        ? `${doc.pekerjaanSampingan} (${doc.penghasilanSampingan || "-"})`
        : doc.penghasilanSampingan || "-",
    ],
    ["14. Gaji Pensiun", doc.gajiPensiun || "-"],
    ["15. Alamat Lengkap", doc.alamat || "-"],
  ];

  for (const [label, value] of rows) {
    const wrapped = wrapText(value, 62);
    drawText(marginX + 4, y, label, { font: "F1", size: 8.8 });
    drawText(marginX + 166, y, ":", { font: "F1", size: 8.8 });
    for (let i = 0; i < Math.min(wrapped.length, 2); i++) {
      drawText(marginX + 175, y - i * 10.5, wrapped[i], { font: "F2", size: 8.8 });
    }
    y -= wrapped.length > 1 ? 22 : 12.8;
  }

  y -= 5;
  drawText(marginX, y, "Susunan Keluarga / Tanggungan (Suami / Istri dan Anak):", {
    font: "F2",
    size: 9.3,
  });
  y -= 16;

  // Tabel Keluarga
  const colWidths = [24, 148, 82, 92, 90, 63];
  const headers = ["No", "Nama Lengkap", "Hubungan", "TTL", "Pekerjaan/Sekolah", "Tanggungan"];
  const rowH = 16;
  drawRect(marginX, y - 4, contentW, rowH, 0.93);
  let cx = marginX;
  for (let i = 0; i < headers.length; i++) {
    drawText(cx + 3, y, headers[i], { font: "F2", size: 8 });
    cx += colWidths[i];
  }
  y -= rowH;

  const familyRows: Array<[string, string, string, string, string, string]> = [];
  if (doc.pasangan && doc.pasangan.nama) {
    const ketParts: string[] = [];
    if (doc.pasangan.tgl_menikah) ketParts.push(`Nikah ${doc.pasangan.tgl_menikah}`);
    if (doc.pasangan.penghasilan && doc.pasangan.penghasilan !== "-") {
      ketParts.push(doc.pasangan.penghasilan);
    }
    familyRows.push([
      "1",
      doc.pasangan.nama,
      "Suami/Istri",
      `${doc.pasangan.tmp_lhr || "-"}, ${doc.pasangan.tgl_lhr || "-"}`,
      doc.pasangan.pekerjaan || "-",
      ketParts.join(" / ") || "Ya",
    ]);
  }
  for (const child of doc.anak || []) {
    if (!child || !child.nama) continue;
    familyRows.push([
      String(familyRows.length + 1),
      child.nama,
      child.status_anak || "Anak Kandung",
      `${child.tmp_lhr || "-"}, ${child.tgl_lhr || "-"}`,
      child.pendidikan_atau_pekerjaan || "-",
      child.ditanggung ? "Ditanggung" : "Tidak",
    ]);
  }
  if (familyRows.length === 0) {
    familyRows.push(["-", "Tidak ada tanggungan pasangan / anak yang didaftarkan", "-", "-", "-", "-"]);
  }

  for (const r of familyRows.slice(0, 6)) {
    drawRect(marginX, y - 4, contentW, rowH);
    let tx = marginX;
    for (let i = 0; i < r.length; i++) {
      const maxC = Math.max(4, Math.floor(colWidths[i] / 5));
      const val = r[i].length > maxC ? r[i].slice(0, maxC - 2) + ".." : r[i];
      drawText(tx + 3, y, val, { font: "F1", size: 7.8 });
      tx += colWidths[i];
    }
    y -= rowH;
  }

  y -= 12;
  const statementLines = wrapText(
    "Keterangan ini saya buat dengan sesungguhnya dan apabila keterangan ini ternyata tidak benar (palsu), saya bersedia dituntut di muka pengadilan berdasarkan peraturan perundang-undangan yang berlaku dan bersedia mengembalikan semua uang tunjangan keluarga yang telah saya terima yang seharusnya bukan menjadi hak saya.",
    96
  );
  for (const line of statementLines) {
    drawText(marginX, y, line, { font: "F1", size: 8.5 });
    y -= 11;
  }

  // Area Tanda Tangan (Kiri: Atasan Langsung, Kanan: Pengusul)
  const sigTopY = Math.max(166, y - 14);
  const leftX = marginX + 10;
  const rightX = marginX + 275;

  drawText(leftX, sigTopY, "Mengetahui,", { font: "F1", size: 9 });
  drawText(leftX, sigTopY - 12, doc.atasanJabatan || "Atasan Langsung", { font: "F2", size: 8.8 });
  drawText(rightX, sigTopY, `${doc.kotaTtd || "Semarang"}, ${doc.tanggalSurat}`, {
    font: "F1",
    size: 9,
  });
  drawText(rightX, sigTopY - 12, "Yang Menerangkan,", { font: "F2", size: 8.8 });

  const sigImgY = sigTopY - 90;
  if (imgAtasan) {
    ops.push(`q 155 0 0 72 ${leftX.toFixed(1)} ${sigImgY.toFixed(1)} cm /ImAtasan Do Q`);
  } else {
    drawText(leftX, sigImgY + 30, "[Menunggu Tanda Tangan Atasan]", { font: "F1", size: 8 });
  }
  if (imgPengusul) {
    ops.push(`q 155 0 0 72 ${rightX.toFixed(1)} ${sigImgY.toFixed(1)} cm /ImPengusul Do Q`);
  } else {
    drawText(rightX, sigImgY + 30, "[Menunggu Tanda Tangan Pengusul]", { font: "F1", size: 8 });
  }

  const nameY = sigImgY - 14;
  drawText(leftX, nameY, doc.atasanNama || "-", { font: "F2", size: 9 });
  drawText(leftX, nameY - 12, `NIP. ${doc.atasanNip || "-"}`, { font: "F1", size: 8.5 });

  drawText(rightX, nameY, doc.namaLengkap || "-", { font: "F2", size: 9 });
  drawText(rightX, nameY - 12, `NIP. ${doc.nip || "-"}`, { font: "F1", size: 8.5 });

  // Footer Audit Integritas (tidak mengklaim TTE tersertifikasi)
  drawLine(marginX, 42, pageW - marginX, 42, 0.4);
  const hashPart = doc.verificationHash ? ` | Integritas SHA-256: ${doc.verificationHash.slice(0, 16)}` : "";
  drawText(
    marginX,
    30,
    `Dokumen dihasilkan secara elektronik melalui SI-LAYAKA UNDIP (Tanda tangan elektronik internal non-tersertifikasi)${hashPart}`,
    { font: "F1", size: 7.2 }
  );

  // Rakit struktur PDF 1.4
  const contentStream = Buffer.from(ops.join("\n"), "latin1");
  const objects: Buffer[] = [];
  const addObj = (body: Buffer | string): number => {
    const id = objects.length + 1;
    objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
    return id;
  };

  const catalogId = addObj(""); // placeholder 1
  const pagesId = addObj(""); // placeholder 2
  const font1Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const font2Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

  const xObjectRefs: string[] = [];
  if (imgPengusul) {
    const head = Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${imgPengusul.width} /Height ${imgPengusul.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgPengusul.rgbDeflated.length} >>\nstream\n`,
      "latin1"
    );
    const tail = Buffer.from("\nendstream", "latin1");
    const imgId = addObj(Buffer.concat([head, imgPengusul.rgbDeflated, tail]));
    xObjectRefs.push(`/ImPengusul ${imgId} 0 R`);
  }
  if (imgAtasan) {
    const head = Buffer.from(
      `<< /Type /XObject /Subtype /Image /Width ${imgAtasan.width} /Height ${imgAtasan.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgAtasan.rgbDeflated.length} >>\nstream\n`,
      "latin1"
    );
    const tail = Buffer.from("\nendstream", "latin1");
    const imgId = addObj(Buffer.concat([head, imgAtasan.rgbDeflated, tail]));
    xObjectRefs.push(`/ImAtasan ${imgId} 0 R`);
  }

  const contentId = addObj(
    Buffer.concat([
      Buffer.from(`<< /Length ${contentStream.length} >>\nstream\n`, "latin1"),
      contentStream,
      Buffer.from("\nendstream", "latin1"),
    ])
  );

  const xObjDict = xObjectRefs.length > 0 ? `/XObject << ${xObjectRefs.join(" ")} >>` : "";
  const pageId = addObj(
    `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> ${xObjDict} >> /Contents ${contentId} 0 R >>`
  );

  objects[catalogId - 1] = Buffer.from(
    `<< /Type /Catalog /Pages ${pagesId} 0 R >>`,
    "latin1"
  );
  objects[pagesId - 1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`,
    "latin1"
  );

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "binary")];
  const offsets: number[] = [0];
  let byteLen = chunks[0].length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteLen);
    const header = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
    const footer = Buffer.from("\nendobj\n", "latin1");
    const full = Buffer.concat([header, objects[i], footer]);
    chunks.push(full);
    byteLen += full.length;
  }

  const xrefOffset = byteLen;
  const xrefLines = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n `);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("\n") + "\n" + trailer, "latin1"));

  return Buffer.concat(chunks);
}
