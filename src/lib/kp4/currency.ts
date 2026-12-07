const MAX_RUPIAH_DIGITS = 15;

/**
 * Ekstrak digit bilangan bulat Rupiah tanpa merusak/memotong angka maupun
 * salah mengonversi desimal Indonesia (,00) menjadi 100x lebih besar.
 */
export function parseRupiahDigits(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return "";
    return String(Math.round(raw)).slice(0, MAX_RUPIAH_DIGITS);
  }

  let s = String(raw).trim();
  if (!s) return "";

  // Hilangkan desimal Indonesia di akhir (contoh: "Rp 4.150.000,00" -> "Rp 4.150.000")
  s = s.replace(/,\d{1,2}$/, "");
  // Hilangkan desimal titik tunggal di akhir hanya jika tidak ada pemisah ribuan titik lain (contoh: "4150000.00")
  if (/^\s*(?:Rp\.?\s*)?\d+\.\d{1,2}\s*$/i.test(s)) {
    s = s.replace(/\.\d{1,2}\s*$/, "");
  }

  const digits = s.replace(/[^0-9]/g, "");
  if (!digits) return "";

  const normalized = digits.replace(/^0+(?=\d)/, "");
  return normalized.slice(0, MAX_RUPIAH_DIGITS);
}

/**
 * Format input/nilai nominal menjadi format resmi Rupiah ("Rp 4.150.000").
 * Mengembalikan string kosong bila tidak ada angka.
 */
export function formatRupiahDisplay(raw: unknown): string {
  const digits = parseRupiahDigits(raw);
  if (!digits) return "";
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `Rp ${grouped}`;
}

/**
 * Format nominal Rupiah khusus untuk output dokumen (DOCX/PDF/Preview).
 * Menjamin nilai opsional kosong tampil rapi ("-") dan tidak pernah "undefined"/"null".
 */
export function formatRupiahForDocument(raw: unknown, fallback = "-"): string {
  const formatted = formatRupiahDisplay(raw);
  return formatted || fallback;
}

/**
 * Cek apakah nilai memiliki nominal Rupiah positif (> 0).
 */
export function hasPositiveRupiahAmount(raw: unknown): boolean {
  const digits = parseRupiahDigits(raw);
  if (!digits) return false;
  return /[1-9]/.test(digits);
}

/**
 * Untuk kolom penghasilan pasangan yang opsional dan dapat berupa nominal angka
 * (contoh: "2000000" -> "Rp 2.000.000") atau keterangan teks (contoh: "Tidak Berpenghasilan").
 */
export function formatOptionalMixedIncome(raw: unknown): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  // Jika pengguna mengetik angka murni atau format Rp/titik/koma, format otomatis ke Rupiah
  if (/^(?:Rp\.?\s*)?[\d.,\s]+$/i.test(trimmed) && /\d/.test(trimmed)) {
    return formatRupiahDisplay(trimmed);
  }
  return trimmed;
}
