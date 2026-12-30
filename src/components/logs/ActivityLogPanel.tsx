"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  UserPlus,
  UserX,
} from "lucide-react";
import {
  ACTION_TYPE_LABELS,
  formatLogTimestampWib,
  ROLE_LABELS,
  type ActivityLogActionType,
  type ActivityLogQueryResult,
} from "@/lib/logs/activity-log";
import { downloadKp4BinaryFile, kp4FetchJson, kp4Notify } from "@/components/kp4/kp4-client";
import { Kp4GdocsLinkDialog, type Kp4GdocsLinkInfo } from "@/components/kp4/Kp4GdocsLinkDialog";
import { PasswordMonitorPanel } from "@/components/logs/PasswordMonitorPanel";
import "./activity-log.css";

type ExportFormat = "xlsx" | "spreadsheet" | "docx" | "gdocs";
export type LogSubTab = "aktivitas" | "password";

export function ActivityLogPanel({
  isActive,
  initialSubTab = "aktivitas",
}: {
  isActive: boolean;
  initialSubTab?: LogSubTab | null;
}) {
  const [hasNavigated, setHasNavigated] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<LogSubTab>(
    initialSubTab === "password" ? "password" : "aktivitas"
  );
  const [gdocsLinkInfo, setGdocsLinkInfo] = useState<Kp4GdocsLinkInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ActivityLogQueryResult | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [menu, setMenu] = useState("");
  const [action, setAction] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [loginRegisterEnabled, setLoginRegisterEnabled] = useState<boolean>(true);
  const [loginSettingLoaded, setLoginSettingLoaded] = useState(false);
  const [savingLoginSetting, setSavingLoginSetting] = useState(false);
  const [loginSettingMeta, setLoginSettingMeta] = useState<{
    updatedAt: string | null;
    updatedBy: string | null;
  }>({ updatedAt: null, updatedBy: null });
  const shouldRender = isActive || hasNavigated;

  const buildFilterQuery = useCallback(
    (extra?: Record<string, string>) => {
      const sp = new URLSearchParams();
      if (q.trim()) sp.set("q", q.trim());
      if (role) sp.set("role", role);
      if (menu) sp.set("menu", menu);
      if (action) sp.set("action", action);
      if (dateFrom) sp.set("dateFrom", dateFrom);
      if (dateTo) sp.set("dateTo", dateTo);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          if (v) sp.set(k, v);
        }
      }
      return sp.toString();
    },
    [q, role, menu, action, dateFrom, dateTo]
  );

  const loadLogs = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      const qs = buildFilterQuery({
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await kp4FetchJson<ActivityLogQueryResult>(
        `/api/logs?${qs}`,
        signal ? { signal } : undefined
      );
      if (signal?.aborted) return;
      setLoading(false);

      if (res.status === 403) {
        setForbidden(true);
        setError(
          res.data.message || "Menu LOG hanya dapat diakses oleh Super Admin."
        );
        return;
      }
      if (!res.ok) {
        setForbidden(false);
        setError(res.data.message || "Gagal memuat data Log Aktivitas.");
        return;
      }
      setForbidden(false);
      setError(null);
      setData(res.data as unknown as ActivityLogQueryResult);
    },
    [buildFilterQuery, page]
  );

  const loadLoginRegisterSetting = useCallback(async (signal?: AbortSignal) => {
    const res = await kp4FetchJson<{
      loginRegisterEnabled?: boolean;
      updatedAt?: string | null;
      updatedBy?: string | null;
    }>("/api/logs/settings", signal ? { signal } : undefined);
    if (signal?.aborted) return;
    if (res.ok && typeof res.data.loginRegisterEnabled === "boolean") {
      setLoginRegisterEnabled(res.data.loginRegisterEnabled);
      setLoginSettingMeta({
        updatedAt: res.data.updatedAt ?? null,
        updatedBy: res.data.updatedBy ?? null,
      });
      setLoginSettingLoaded(true);
    }
  }, []);

  const handleToggleLoginRegister = async () => {
    if (savingLoginSetting) return;
    const nextEnabled = !loginRegisterEnabled;
    setSavingLoginSetting(true);
    const res = await kp4FetchJson<{
      loginRegisterEnabled?: boolean;
      updatedAt?: string | null;
      updatedBy?: string | null;
      message?: string;
    }>("/api/logs/settings", {
      method: "PATCH",
      body: JSON.stringify({ loginRegisterEnabled: nextEnabled }),
    });
    setSavingLoginSetting(false);

    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal memperbarui pengaturan Daftar Akun.");
      return;
    }

    const applied =
      typeof res.data.loginRegisterEnabled === "boolean"
        ? res.data.loginRegisterEnabled
        : nextEnabled;
    setLoginRegisterEnabled(applied);
    setLoginSettingMeta({
      updatedAt: res.data.updatedAt ?? null,
      updatedBy: res.data.updatedBy ?? null,
    });
    setLoginSettingLoaded(true);

    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("silayaka:login-register-setting-changed", {
          detail: { enabled: applied },
        })
      );
    }

    kp4Notify(
      "success",
      res.data.message ||
        (applied
          ? "Opsi Daftar Akun pada halaman login berhasil diaktifkan."
          : "Opsi Daftar Akun pada halaman login berhasil dinonaktifkan.")
    );
    void loadLogs();
  };

  useEffect(() => {
    if (!shouldRender || activeSubTab !== "aktivitas") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadLoginRegisterSetting(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldRender, activeSubTab, loadLoginRegisterSetting]);

  useEffect(() => {
    if (!shouldRender || activeSubTab !== "aktivitas") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadLogs(controller.signal);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldRender, activeSubTab, loadLogs]);

  useEffect(() => {
    const onNav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ subKey?: string | null }>).detail;
      const nextTab: LogSubTab = detail?.subKey === "password" ? "password" : "aktivitas";
      setHasNavigated(true);
      setActiveSubTab(nextTab);
      if (nextTab === "aktivitas") {
        void loadLogs();
        void loadLoginRegisterSetting();
      }
    };
    window.addEventListener("silayaka:activity-log-navigate", onNav);
    return () => window.removeEventListener("silayaka:activity-log-navigate", onNav);
  }, [loadLogs, loadLoginRegisterSetting]);

  const switchLogSubTab = (tab: LogSubTab) => {
    setActiveSubTab(tab);
    setHasNavigated(true);
    if (typeof document !== "undefined") {
      const subAkt = document.getElementById("navSubLogAktivitas");
      const subPwd = document.getElementById("navSubLogPassword");
      if (subAkt) subAkt.classList.toggle("active", tab === "aktivitas");
      if (subPwd) subPwd.classList.toggle("active", tab === "password");
    }
    const router = typeof window !== "undefined" ? window.__SILAYAKA_ROUTER__ : undefined;
    if (router && typeof router.resolveByView === "function" && typeof router.syncUrl === "function") {
      const targetRoute = router.resolveByView("activity-log", tab);
      router.syncUrl(targetRoute);
    }
  };

  const handleResetFilters = () => {
    setQ("");
    setRole("");
    setMenu("");
    setAction("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const handleExport = async (format: ExportFormat) => {
    setExporting(format);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const qs = buildFilterQuery({ format });

    if (format === "gdocs") {
      const res = await kp4FetchJson<{
        isNativeGoogleDoc?: boolean;
        gdocsUrl?: string | null;
        viewerUrl?: string | null;
        signedDownloadUrl?: string | null;
        createDocsUrl?: string;
        htmlDocument?: string;
        filename?: string;
        total?: number;
      }>(`/api/logs/export?${qs}`, { timeoutMs: 32000 });
      setExporting(null);

      if (!res.ok) {
        kp4Notify("error", res.data.message || "Gagal menyiapkan ekspor Google Docs.");
        return;
      }

      // Salin tabel HTML terformat (plus teks ber-tab rapi) ke clipboard jika browser mendukung
      if (res.data.htmlDocument && typeof navigator !== "undefined" && navigator.clipboard) {
        try {
          if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
            const htmlBlob = new Blob([res.data.htmlDocument], { type: "text/html" });
            const plainRows = res.data.htmlDocument
              .replace(/<\/tr>/gi, "\n")
              .replace(/<\/t[dh]>/gi, "\t")
              .replace(/<br\s*\/?>/gi, " ")
              .replace(/<[^>]+>/g, "")
              .replace(/[ \t]+\n/g, "\n")
              .replace(/\n{2,}/g, "\n")
              .trim();
            const textBlob = new Blob([plainRows], { type: "text/plain" });
            await navigator.clipboard.write([
              new ClipboardItem({ "text/html": htmlBlob, "text/plain": textBlob }),
            ]);
          }
        } catch {
          // Non-fatal jika clipboard API dibatasi browser
        }
      }

      const targetUrl = res.data.gdocsUrl || res.data.viewerUrl;
      if (targetUrl) {
        // Gunakan mini-dialog tautan agar bebas pemblokiran popup browser setelah async fetch
        setGdocsLinkInfo({
          url: targetUrl,
          filename: res.data.filename || `LOG-AKTIVITAS-SI-LAYAKA-${stamp}`,
          message: res.data.isNativeGoogleDoc
            ? `Dokumen Google Docs asli (${res.data.total ?? 0} baris, A4 Landscape) siap dibuka atau disalin.`
            : `Tautan Google Docs Viewer (${res.data.total ?? 0} baris) siap dibuka; tabel rapi juga disalin ke clipboard.`,
        });
        kp4Notify(
          "success",
          res.data.isNativeGoogleDoc
            ? `Google Docs asli siap (${res.data.total ?? 0} baris).`
            : `Tautan Google Docs Viewer siap (${res.data.total ?? 0} baris).`
        );
      } else {
        const dl = await downloadKp4BinaryFile(
          `/api/logs/export?${buildFilterQuery({ format: "docx" })}`,
          res.data.filename || `LOG-AKTIVITAS-SI-LAYAKA-${stamp}.docx`
        );
        setGdocsLinkInfo({
          url: res.data.createDocsUrl || "https://docs.google.com/document/create",
          filename: res.data.filename || `LOG-AKTIVITAS-SI-LAYAKA-${stamp}.docx`,
          message:
            "Tabel terformat sudah disalin ke clipboard dan berkas .DOCX diunduh. Buka Google Docs lalu tempel (Ctrl+V).",
        });
        kp4Notify(
          dl.ok ? "success" : "info",
          "Tautan Google Docs siap. Tempel (Ctrl+V) tabel yang disalin atau unggah file DOCX."
        );
      }
      void loadLogs();
      return;
    }

    const ext = format === "spreadsheet" ? "csv" : format;
    const fallbackName = `LOG-AKTIVITAS-SI-LAYAKA-${stamp}.${ext}`;
    const res = await downloadKp4BinaryFile(`/api/logs/export?${qs}`, fallbackName);
    setExporting(null);

    if (!res.ok) {
      kp4Notify("error", res.message || `Gagal mengekspor format ${format.toUpperCase()}.`);
      return;
    }
    kp4Notify(
      "success",
      format === "spreadsheet"
        ? `Spreadsheet (${fallbackName}) berhasil diekspor dan siap dibuka di Google Sheets / Excel.`
        : `Berkas ${fallbackName} berhasil diekspor.`
    );
    void loadLogs();
  };

  if (!shouldRender) {
    return null;
  }

  if (forbidden) {
    return (
      <div className="slog-root">
        <div className="slog-alert slog-alert-danger">
          <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Akses Terbatas (Khusus Super Admin):</strong> {error}
          </div>
        </div>
      </div>
    );
  }

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rows = data?.rows ?? [];
  const summary = data?.summary;

  return (
    <div className="slog-root">
      {/* Sub-Navigasi Menu LOG (Khusus Super Admin) */}
      <nav className="slog-subnav" aria-label="Submenu LOG Super Admin">
        <button
          type="button"
          className={`slog-subnav-btn${activeSubTab === "aktivitas" ? " active" : ""}`}
          aria-current={activeSubTab === "aktivitas" ? "page" : undefined}
          onClick={() => switchLogSubTab("aktivitas")}
        >
          <ScrollText size={15} aria-hidden="true" />
          <span>Aktivitas Sistem</span>
        </button>
        <button
          type="button"
          className={`slog-subnav-btn${activeSubTab === "password" ? " active" : ""}`}
          aria-current={activeSubTab === "password" ? "page" : undefined}
          onClick={() => switchLogSubTab("password")}
        >
          <KeyRound size={15} aria-hidden="true" />
          <span>Password</span>
        </button>
      </nav>

      {activeSubTab === "password" ? (
        <PasswordMonitorPanel isActive={shouldRender && activeSubTab === "password"} />
      ) : (
        <>
          {data?.migrationPending ? (
        <div className="slog-alert slog-alert-warn">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Info Database:</strong> Tabel khusus{" "}
            <code>si_layaka_activity_logs</code> belum dimigrasi (saat ini menggunakan
            fallback tabel log aktif). Jalankan{" "}
            <code>supabase/migrations/20261207000001_activity_logs.sql</code> di Supabase SQL
            Editor untuk kapasitas &amp; indeks penuh.
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="slog-alert slog-alert-danger" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>{error}</span>
          <button type="button" className="slog-btn" onClick={() => void loadLogs()}>
            <RefreshCw size={14} /> Muat Ulang
          </button>
        </div>
      ) : null}

      {/* Header & Export Bar */}
      <section className="slog-card">
        <div className="slog-head">
          <div>
            <h2 className="slog-title">
              <ScrollText size={19} />
              <span>Log Aktivitas Sistem (Semua Akun &amp; Role)</span>
            </h2>
            <p className="slog-desc">
              Rekaman kegiatan seluruh akun (Super Admin, Admin, User, Normal) meliputi menu yang
              diakses serta pengajuan, dokumen, dan perubahan yang dibuat. Menu ini hanya dapat
              diakses oleh <strong>Super Admin</strong>.
            </p>
          </div>
          <div className="slog-export-bar" role="group" aria-label="Ekspor Log Aktivitas">
            <button
              type="button"
              className="slog-btn slog-btn-excel"
              disabled={exporting !== null}
              onClick={() => void handleExport("xlsx")}
              title="Unduh laporan rapi Excel (.xlsx) berisi Log Aktivitas & Ringkasan"
            >
              {exporting === "xlsx" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileSpreadsheet size={14} />
              )}
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              className="slog-btn slog-btn-sheets"
              disabled={exporting !== null}
              onClick={() => void handleExport("spreadsheet")}
              title="Unduh Spreadsheet (.csv UTF-8) siap buka di Google Sheets / Calc"
            >
              {exporting === "spreadsheet" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              <span>Spreadsheet</span>
            </button>
            <button
              type="button"
              className="slog-btn slog-btn-docx"
              disabled={exporting !== null}
              onClick={() => void handleExport("docx")}
              title="Unduh laporan tabel Landscape A4 Word (.docx)"
            >
              {exporting === "docx" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileText size={14} />
              )}
              <span>DOCX</span>
            </button>
            <button
              type="button"
              className="slog-btn slog-btn-gdocs"
              disabled={exporting !== null}
              onClick={() => void handleExport("gdocs")}
              title="Buka laporan rapi di Google Docs"
            >
              {exporting === "gdocs" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <ExternalLink size={14} />
              )}
              <span>Google Docs</span>
            </button>
            <button
              type="button"
              className="slog-btn"
              disabled={loading}
              onClick={() => {
                void loadLogs();
                void loadLoginRegisterSetting();
              }}
              title="Refresh data log terbaru"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </section>

      {/* Kontrol Akses Daftar Akun di Halaman Login (Khusus Super Admin) */}
      <section className="slog-card slog-setting-card" aria-label="Pengaturan Daftar Akun Login">
        <div className="slog-setting-row">
          <div className="slog-setting-info">
            <div
              className={`slog-setting-icon${loginRegisterEnabled ? " is-enabled" : " is-disabled"}`}
              aria-hidden="true"
            >
              {loginRegisterEnabled ? <UserPlus size={18} /> : <UserX size={18} />}
            </div>
            <div className="slog-setting-copy">
              <div className="slog-setting-title-row">
                <h3 className="slog-setting-title">Opsi Daftar Akun pada Halaman Login</h3>
                <span
                  className={`slog-setting-pill${loginRegisterEnabled ? " is-enabled" : " is-disabled"}`}
                >
                  {loginRegisterEnabled ? "Aktif" : "Dinonaktifkan"}
                </span>
              </div>
              <p className="slog-setting-desc">
                {loginRegisterEnabled
                  ? "Tab \"Daftar Akun\" ditampilkan pada halaman login dan pendaftaran akun baru diizinkan."
                  : "Tab \"Daftar Akun\" disembunyikan dari halaman login dan permintaan registrasi baru ditolak server."}
              </p>
              {loginSettingLoaded && loginSettingMeta.updatedAt ? (
                <div className="slog-setting-meta">
                  Terakhir diubah: {formatLogTimestampWib(loginSettingMeta.updatedAt)}
                  {loginSettingMeta.updatedBy ? ` oleh ${loginSettingMeta.updatedBy}` : ""}
                </div>
              ) : null}
            </div>
          </div>

          <div className="slog-setting-control">
            <button
              type="button"
              role="switch"
              aria-checked={loginRegisterEnabled}
              aria-label={
                loginRegisterEnabled
                  ? "Nonaktifkan Daftar Akun pada halaman login"
                  : "Aktifkan Daftar Akun pada halaman login"
              }
              disabled={savingLoginSetting}
              onClick={() => void handleToggleLoginRegister()}
              className={`slog-switch-btn${loginRegisterEnabled ? " is-on" : " is-off"}`}
            >
              <span className="slog-switch-track" aria-hidden="true">
                <span className="slog-switch-thumb" />
              </span>
              <span className="slog-switch-label">
                {savingLoginSetting ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : loginRegisterEnabled ? (
                  "Aktif (Klik untuk Nonaktifkan)"
                ) : (
                  "Nonaktif (Klik untuk Aktifkan)"
                )}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <div className="slog-kpi-grid">
        <div className="slog-kpi-card">
          <div className="slog-kpi-label">Total Aktivitas</div>
          <div className="slog-kpi-value">{summary?.totalEvents ?? 0}</div>
          <div className="slog-kpi-sub">
            Super Admin: {summary?.byRole.super_admin ?? 0} · Admin: {summary?.byRole.admin ?? 0} ·
            User: {summary?.byRole.user ?? 0} · Normal: {summary?.byRole.normal ?? 0}
          </div>
        </div>
        <div className="slog-kpi-card">
          <div className="slog-kpi-label">Akses Menu</div>
          <div className="slog-kpi-value" style={{ color: "#0284c7" }}>
            {summary?.menuAccessCount ?? 0}
          </div>
          <div className="slog-kpi-sub">Navigasi halaman &amp; sub-menu</div>
        </div>
        <div className="slog-kpi-card">
          <div className="slog-kpi-label">Pembuatan &amp; Dokumen</div>
          <div className="slog-kpi-value" style={{ color: "#059669" }}>
            {summary?.creationAndDocCount ?? 0}
          </div>
          <div className="slog-kpi-sub">Usulan, generate dokumen &amp; TTD</div>
        </div>
        <div className="slog-kpi-card">
          <div className="slog-kpi-label">Akun Terpantau</div>
          <div className="slog-kpi-value" style={{ color: "#7c3aed" }}>
            {summary?.uniqueActors ?? 0}
          </div>
          <div className="slog-kpi-sub">NIP unik pada filter aktif</div>
        </div>
      </div>

      {/* Filter & Table Card */}
      <section className="slog-card">
        <div className="slog-filters" style={{ marginBottom: 16 }}>
          <div className="slog-search-wrap">
            <Search size={15} />
            <input
              type="search"
              className="slog-input"
              placeholder="Cari Nama, NIP, Menu, atau Aktivitas..."
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              aria-label="Cari log aktivitas"
            />
          </div>

          <select
            className="slog-select"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
            aria-label="Filter Role Akun"
          >
            <option value="">Semua Role</option>
            <option value="super_admin">Super Admin</option>
            <option value="admin">Admin</option>
            <option value="user">User</option>
            <option value="normal">Normal</option>
          </select>

          <select
            className="slog-select"
            value={menu}
            onChange={(e) => {
              setMenu(e.target.value);
              setPage(1);
            }}
            aria-label="Filter Menu"
          >
            <option value="">Semua Menu</option>
            {(data?.availableMenus || []).map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            className="slog-select"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            aria-label="Filter Jenis Aktivitas"
          >
            <option value="">Semua Aktivitas</option>
            {(Object.entries(ACTION_TYPE_LABELS) as Array<[ActivityLogActionType, string]>).map(
              ([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              )
            )}
          </select>

          <input
            type="date"
            className="slog-input"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="Tanggal Mulai"
            title="Dari Tanggal"
          />

          <input
            type="date"
            className="slog-input"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="Tanggal Akhir"
            title="Sampai Tanggal"
          />

          <button
            type="button"
            className="slog-btn"
            onClick={handleResetFilters}
            title="Reset semua filter"
          >
            <RotateCcw size={13} />
            <span>Reset</span>
          </button>
        </div>

        <div className="slog-table-wrap">
          <table className="slog-table">
            <thead>
              <tr>
                <th>Waktu (WIB)</th>
                <th>Akun (Nama &amp; NIP)</th>
                <th>Role</th>
                <th>Menu Diakses</th>
                <th>Aktivitas</th>
                <th>Yang Dibuat / Ringkasan Kegiatan</th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 36, color: "var(--text-muted)" }}>
                    <Loader2 size={20} className="animate-spin" style={{ margin: "0 auto 8px" }} />
                    <div>Memuat log aktivitas seluruh pengguna...</div>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 36, color: "var(--text-muted)" }}>
                    Belum ada catatan aktivitas yang sesuai dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id}>
                    <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                      {formatLogTimestampWib(row.created_at)}
                    </td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{row.actor_nama}</div>
                      <div
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 11.5,
                          color: "var(--text-muted)",
                        }}
                      >
                        {row.actor_nip}
                      </div>
                    </td>
                    <td>
                      <span className={`slog-role-badge slog-role-${row.actor_role}`}>
                        {ROLE_LABELS[row.actor_role] || row.actor_role}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{row.menu_label}</div>
                      {row.route_path && row.route_path !== "-" ? (
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          <code>{row.route_path}</code>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`slog-action-badge slog-action-${row.action_type}`}>
                        {ACTION_TYPE_LABELS[row.action_type] || row.action_type}
                      </span>
                    </td>
                    <td>
                      <div>{row.summary}</div>
                      {row.resource_type && row.resource_type !== "-" ? (
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                          Objek: <strong>{row.resource_type}</strong>
                          {row.resource_id && row.resource_id !== "-"
                            ? ` · ID: ${row.resource_id.slice(0, 20)}`
                            : ""}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="slog-pagination">
          <div>
            Menampilkan{" "}
            <strong>
              {rows.length === 0 ? 0 : (page - 1) * pageSize + 1}–
              {(page - 1) * pageSize + rows.length}
            </strong>{" "}
            dari <strong>{total}</strong> catatan aktivitas
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="slog-btn"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} />
              <span>Sebelumnya</span>
            </button>
            <span>
              Hal <strong>{page}</strong> / {totalPages}
            </span>
            <button
              type="button"
              className="slog-btn"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <span>Berikutnya</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>
        </>
      )}
      <Kp4GdocsLinkDialog info={gdocsLinkInfo} onClose={() => setGdocsLinkInfo(null)} />
    </div>
  );
}
