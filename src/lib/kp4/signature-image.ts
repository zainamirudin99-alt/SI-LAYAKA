import zlib from "node:zlib";

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Target 465x216 px = tepat 3x dari ukuran penyisipan Google Docs (155x72 pt),
// menjaga rasio aspek 1:1 goresan asli tanpa distorsi & mengisi area TTD secara penuh/jelas.
export const KP4_SIG_NORMALIZED_WIDTH = 465;
export const KP4_SIG_NORMALIZED_HEIGHT = 216;

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

interface DecodedRgbaPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function decodePngToRgba(buf: Buffer): DecodedRgbaPng | null {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;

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

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  if (inflated.length < (stride + 1) * height) return null;

  const recon = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (stride + 1)];
    const srcStart = y * (stride + 1) + 1;
    const dstStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = inflated[srcStart + x];
      const a = x >= bpp ? recon[dstStart + x - bpp] : 0;
      const b = y > 0 ? recon[dstStart - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[dstStart - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      recon[dstStart + x] = out;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const dst = i * 4;
    if (colorType === 6) {
      const src = i * 4;
      rgba[dst] = recon[src];
      rgba[dst + 1] = recon[src + 1];
      rgba[dst + 2] = recon[src + 2];
      rgba[dst + 3] = recon[src + 3];
    } else if (colorType === 2) {
      const src = i * 3;
      const r = recon[src];
      const g = recon[src + 1];
      const b = recon[src + 2];
      const isNearWhite = r > 245 && g > 245 && b > 245;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = isNearWhite ? 0 : 255;
    } else if (colorType === 4) {
      const src = i * 2;
      const g = recon[src];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = recon[src + 1];
    } else {
      const g = recon[i];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = g > 245 ? 0 : 255;
    }
  }

  return { width, height, rgba };
}

function encodeRgbaToPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    const srcStart = y * width * 4;
    raw.set(rgba.subarray(srcStart, srcStart + width * 4), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_MAGIC,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Memangkas margin kosong transparan di sekeliling goresan tanda tangan PNG
 * lalu menskalakan goresan secara proporsional (rasio 1:1 terjaga, tanpa gepeng)
 * ke kanvas 465x216 (rasio tepat 155:72 untuk Google Docs, DOCX, & PDF)
 * sehingga tanda tangan tampil besar, tegas, dan rapi.
 */
export function normalizeSignaturePngDataUrl(
  dataUrl: string | null | undefined,
  opts?: { targetWidth?: number; targetHeight?: number }
): string | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const clean = dataUrl.trim();
  const match = clean.match(/^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) return clean;

  try {
    const srcBuf = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
    const decoded = decodePngToRgba(srcBuf);
    if (!decoded) return clean;

    const { width, height, rgba } = decoded;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const a = rgba[(y * width + x) * 4 + 3];
        if (a > 12) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    // Tidak ada goresan terdeteksi -> kembalikan apa adanya
    if (maxX < minX || maxY < minY) return clean;

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    if (cropW < 4 || cropH < 4) return clean;

    const targetW = opts?.targetWidth || KP4_SIG_NORMALIZED_WIDTH;
    const targetH = opts?.targetHeight || KP4_SIG_NORMALIZED_HEIGHT;

    // Jika gambar sudah berukuran target dan mengisi >=78% dimensi tanpa margin berlebih, pertahankan
    const fillW = cropW / width;
    const fillH = cropH / height;
    if (
      width === targetW &&
      height === targetH &&
      (fillW >= 0.78 || fillH >= 0.78)
    ) {
      return clean;
    }

    const padX = Math.round(targetW * 0.05);
    const padY = Math.round(targetH * 0.06);
    const availW = targetW - padX * 2;
    const availH = targetH - padY * 2;

    const scale = Math.min(availW / cropW, availH / cropH);
    const drawW = Math.max(1, Math.round(cropW * scale));
    const drawH = Math.max(1, Math.round(cropH * scale));
    const offsetX = Math.floor((targetW - drawW) / 2);
    const offsetY = Math.floor((targetH - drawH) / 2);

    const outRgba = new Uint8Array(targetW * targetH * 4);

    // Bilinear sampling (premultiplied alpha) agar goresan tetap halus & tajam saat diperbesar
    for (let dy = 0; dy < drawH; dy += 1) {
      const sy = minY + ((dy + 0.5) / drawH) * cropH - 0.5;
      const y0 = Math.max(minY, Math.min(maxY, Math.floor(sy)));
      const y1 = Math.max(minY, Math.min(maxY, y0 + 1));
      const fy = Math.max(0, Math.min(1, sy - y0));

      for (let dx = 0; dx < drawW; dx += 1) {
        const sx = minX + ((dx + 0.5) / drawW) * cropW - 0.5;
        const x0 = Math.max(minX, Math.min(maxX, Math.floor(sx)));
        const x1 = Math.max(minX, Math.min(maxX, x0 + 1));
        const fx = Math.max(0, Math.min(1, sx - x0));

        const i00 = (y0 * width + x0) * 4;
        const i10 = (y0 * width + x1) * 4;
        const i01 = (y1 * width + x0) * 4;
        const i11 = (y1 * width + x1) * 4;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const a00 = rgba[i00 + 3];
        const a10 = rgba[i10 + 3];
        const a01 = rgba[i01 + 3];
        const a11 = rgba[i11 + 3];

        const alpha = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
        if (alpha < 4) continue;

        const rPremul =
          rgba[i00] * a00 * w00 +
          rgba[i10] * a10 * w10 +
          rgba[i01] * a01 * w01 +
          rgba[i11] * a11 * w11;
        const gPremul =
          rgba[i00 + 1] * a00 * w00 +
          rgba[i10 + 1] * a10 * w10 +
          rgba[i01 + 1] * a01 * w01 +
          rgba[i11 + 1] * a11 * w11;
        const bPremul =
          rgba[i00 + 2] * a00 * w00 +
          rgba[i10 + 2] * a10 * w10 +
          rgba[i01 + 2] * a01 * w01 +
          rgba[i11 + 2] * a11 * w11;

        const dstIdx = ((offsetY + dy) * targetW + (offsetX + dx)) * 4;
        outRgba[dstIdx] = Math.min(255, Math.round(rPremul / alpha));
        outRgba[dstIdx + 1] = Math.min(255, Math.round(gPremul / alpha));
        outRgba[dstIdx + 2] = Math.min(255, Math.round(bPremul / alpha));
        // Penguatan tipis kontras alpha agar tinta tidak pudar saat dicetak/PDF
        outRgba[dstIdx + 3] = Math.min(255, Math.round(alpha * 1.15));
      }
    }

    const encoded = encodeRgbaToPng(targetW, targetH, outRgba);
    return `data:image/png;base64,${encoded.toString("base64")}`;
  } catch {
    return clean;
  }
}
