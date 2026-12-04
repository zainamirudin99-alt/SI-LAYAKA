const ALLOWED_DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);

const FOLDER_PATTERNS = [
  /\/drive\/folders\//i,
  /\/drive\/u\/\d+\/folders\//i,
  /\/folders\//i,
];

const FILE_ID_PATTERNS = [
  /\/file\/d\/([a-zA-Z0-9_-]{15,})/,
  /\/document\/d\/([a-zA-Z0-9_-]{15,})/,
  /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/,
  /\/presentation\/d\/([a-zA-Z0-9_-]{15,})/,
  /[?&]id=([a-zA-Z0-9_-]{15,})/,
];

export interface DriveValidationResult {
  valid: boolean;
  url: string;
  fileId: string | null;
  error?: string;
}

export interface DriveAccessibilityResult {
  validFormat: boolean;
  accessible: boolean;
  status: "accessible" | "restricted" | "not_found" | "unverified" | "invalid";
  message: string;
  fileId: string | null;
  httpStatus?: number;
}

export function validateGoogleDriveFileUrl(
  rawUrl: unknown,
  opts?: { required?: boolean; fieldLabel?: string }
): DriveValidationResult {
  const required = opts?.required ?? true;
  const label = opts?.fieldLabel || "Link Google Drive";
  const trimmed = String(rawUrl || "").trim();

  if (!trimmed) {
    if (!required) {
      return { valid: true, url: "", fileId: null };
    }
    return {
      valid: false,
      url: "",
      fileId: null,
      error: `${label} wajib diisi.`,
    };
  }

  if (trimmed.length > 2048) {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} melebihi panjang URL yang diizinkan.`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} harus berupa URL valid (diawali https://).`,
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} wajib menggunakan protokol HTTPS yang aman.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_DRIVE_HOSTS.has(host)) {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} harus berasal dari domain Google Drive (drive.google.com atau docs.google.com).`,
    };
  }

  if (FOLDER_PATTERNS.some((re) => re.test(parsed.pathname))) {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} harus mengarah langsung ke FILE, bukan folder Google Drive.`,
    };
  }

  let fileId: string | null = null;
  for (const pat of FILE_ID_PATTERNS) {
    const m = trimmed.match(pat);
    if (m && m[1]) {
      fileId = m[1];
      break;
    }
  }

  if (!fileId) {
    return {
      valid: false,
      url: trimmed,
      fileId: null,
      error: `${label} tidak memuat ID file Google Drive yang valid (contoh: https://drive.google.com/file/d/.../view).`,
    };
  }

  return {
    valid: true,
    url: trimmed,
    fileId,
  };
}

/**
 * Verifikasi server-side terbatas (whitelisted drive.google.com/docs.google.com saja, anti-SSRF)
 * untuk mendeteksi apakah file Google Drive terkunci login (accounts.google.com) atau 403/404.
 */
export async function checkGoogleDriveAccessibility(
  rawUrl: string
): Promise<DriveAccessibilityResult> {
  const check = validateGoogleDriveFileUrl(rawUrl, { required: true });
  if (!check.valid || !check.fileId) {
    return {
      validFormat: false,
      accessible: false,
      status: "invalid",
      message: check.error || "Format link Google Drive tidak valid.",
      fileId: null,
    };
  }

  // Construct strictly canonical whitelisted URL (never pass arbitrary user URL directly to fetch)
  const canonicalProbeUrl = `https://drive.google.com/file/d/${encodeURIComponent(check.fileId)}/view`;

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(canonicalProbeUrl, {
      method: "HEAD",
      redirect: "manual",
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SI-LAYAKA-KP4-Validator/1.0)",
      },
    });
    clearTimeout(timeout);

    const location = (res.headers.get("location") || "").toLowerCase();
    if (location.includes("accounts.google.com")) {
      return {
        validFormat: true,
        accessible: false,
        status: "restricted",
        message:
          "File Google Drive terdeteksi masih terkunci (memerlukan login). Ubah izin berbagi menjadi 'Siapa saja yang memiliki link dapat melihat'.",
        fileId: check.fileId,
        httpStatus: res.status,
      };
    }

    if (res.status === 404) {
      return {
        validFormat: true,
        accessible: false,
        status: "not_found",
        message: "File Google Drive tidak ditemukan (404). Periksa kembali tautan Anda.",
        fileId: check.fileId,
        httpStatus: 404,
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        validFormat: true,
        accessible: false,
        status: "restricted",
        message:
          "Akses file Google Drive ditolak (403). Pastikan akses berbagi file sudah dibuka.",
        fileId: check.fileId,
        httpStatus: res.status,
      };
    }

    if (res.status >= 200 && res.status < 400) {
      return {
        validFormat: true,
        accessible: true,
        status: "accessible",
        message: "Link Google Drive valid dan dapat dijangkau.",
        fileId: check.fileId,
        httpStatus: res.status,
      };
    }

    return {
      validFormat: true,
      accessible: false,
      status: "unverified",
      message: `Status akses file belum dapat dipastikan (HTTP ${res.status}). Pastikan izin berbagi file sudah dibuka.`,
      fileId: check.fileId,
      httpStatus: res.status,
    };
  } catch {
    clearTimeout(timeout);
    return {
      validFormat: true,
      accessible: false,
      status: "unverified",
      message:
        "Format link Google Drive valid, namun pengecekan jaringan otomatis tidak selesai. Pastikan akses berbagi file sudah dibuka.",
      fileId: check.fileId,
    };
  }
}

export function buildDrivePreviewUrl(rawUrl: string): string | null {
  const check = validateGoogleDriveFileUrl(rawUrl, { required: false });
  if (!check.valid || !check.fileId) return null;
  if (rawUrl.includes("docs.google.com/document/")) {
    return `https://docs.google.com/document/d/${check.fileId}/preview`;
  }
  return `https://drive.google.com/file/d/${check.fileId}/preview`;
}
