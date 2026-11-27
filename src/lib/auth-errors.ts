export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  MISSING_FIELDS: "NIP dan password wajib diisi.",
  WRONG_PASSWORD_DEFAULT: "Password salah. Gunakan 8 digit pertama dari NIP.",
  WRONG_PASSWORD_CUSTOM: "Password salah.",
  NIP_NOT_FOUND: "NIP tidak ditemukan. Pastikan NIP sudah terdaftar.",
  INVALID_TOKEN: "Sesi tidak valid atau telah berakhir. Silakan login kembali.",
  AUTH_FAILED: "Gagal melakukan autentikasi. Silakan coba lagi.",
};

export function mapLoginErrorToCode(message: string): string {
  const m = String(message || "").toLowerCase();
  if (m.includes("wajib diisi")) return "MISSING_FIELDS";
  if (m.includes("8 digit") || m.includes("digit pertama")) return "WRONG_PASSWORD_DEFAULT";
  if (m.includes("password salah")) return "WRONG_PASSWORD_CUSTOM";
  if (m.includes("tidak ditemukan")) return "NIP_NOT_FOUND";
  return "AUTH_FAILED";
}

export function resolveAuthErrorMessage(code?: string | null, fallback?: string): string {
  if (code && AUTH_ERROR_MESSAGES[code]) {
    return AUTH_ERROR_MESSAGES[code];
  }
  return fallback || AUTH_ERROR_MESSAGES.AUTH_FAILED;
}
