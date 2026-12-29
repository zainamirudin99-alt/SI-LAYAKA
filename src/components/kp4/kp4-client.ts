"use client";

import { KP4_STATUS_META, isKp4Status, type Kp4Status } from "@/lib/kp4/constants";

type LegacyClientWindow = Window & {
  SESSION?: { token?: string | null; user?: { nip?: string; role?: string } | null };
  __SILAYAKA_INITIAL_SESSION__?: { token?: string | null } | null;
  showToast?: (type: "success" | "error" | "info" | "warning", message: string) => void;
};

export function getKp4AuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const w = window as LegacyClientWindow;
  const token = w.SESSION?.token || w.__SILAYAKA_INITIAL_SESSION__?.token || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function kp4FetchJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<{ ok: boolean; status: number; data: T & { success?: boolean; message?: string } }> {
  const { timeoutMs, ...fetchInit } = init || {};
  const headers: Record<string, string> = {
    ...getKp4AuthHeaders(),
    ...(fetchInit.body ? { "Content-Type": "application/json" } : {}),
    ...(fetchInit.headers ? (fetchInit.headers as Record<string, string>) : {}),
  };

  let internalCtrl: AbortController | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  if (!fetchInit.signal && typeof timeoutMs === "number" && timeoutMs > 0) {
    internalCtrl = new AbortController();
    timeoutId = setTimeout(() => {
      timedOut = true;
      internalCtrl?.abort();
    }, timeoutMs);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...fetchInit,
      signal: fetchInit.signal ?? internalCtrl?.signal,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: timedOut ? 408 : 0,
      data: {
        success: false,
        message: timedOut
          ? "Permintaan ke server melebihi batas waktu. Tekan Refresh untuk memastikan status terbaru lalu coba lagi."
          : isAbort
            ? "Permintaan dibatalkan."
            : "Koneksi ke server terganggu. Periksa jaringan lalu coba lagi.",
      } as T & { success?: boolean; message?: string },
    };
  }
  if (timeoutId) clearTimeout(timeoutId);

  let data: T & { success?: boolean; message?: string };
  try {
    data = (await res.json()) as T & { success?: boolean; message?: string };
  } catch {
    data = {
      success: false,
      message:
        res.status === 504
          ? "Server membutuhkan waktu terlalu lama (HTTP 504). Tekan Refresh untuk mengecek status terbaru lalu coba lagi."
          : `Respons server tidak valid (HTTP ${res.status}).`,
    } as T & {
      success?: boolean;
      message?: string;
    };
  }

  return { ok: res.ok && data?.success !== false, status: res.status, data };
}

export function kp4Notify(
  type: "success" | "error" | "info" | "warning",
  message: string
): void {
  if (typeof window === "undefined") return;
  const w = window as LegacyClientWindow;
  if (typeof w.showToast === "function") {
    w.showToast(type === "warning" ? "info" : type, message);
  }
}

export function getStatusBadgeStyle(status: string): {
  label: string;
  shortLabel: string;
  className: string;
} {
  const st: Kp4Status = isKp4Status(status) ? status : "draft";
  const meta = KP4_STATUS_META[st];
  return {
    label: meta.label,
    shortLabel: meta.shortLabel,
    className: `kp4-status-badge kp4-status-${st}`,
  };
}

export function formatIdDateTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatIdDate(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

export async function downloadKp4BinaryFile(
  url: string,
  fallbackFilename: string
): Promise<{ ok: boolean; message?: string }> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: getKp4AuthHeaders(),
    });
  } catch {
    return { ok: false, message: "Koneksi terganggu saat mengunduh dokumen." };
  }
  if (!res.ok) {
    let msg = `Gagal mengunduh file (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { message?: string };
      if (json?.message) msg = json.message;
    } catch {
      // ignore non-json error
    }
    return { ok: false, message: msg };
  }

  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") || "";
  const match = cd.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
  return { ok: true };
}
