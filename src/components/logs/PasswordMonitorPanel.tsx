"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Loader2,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { formatLogTimestampWib } from "@/lib/logs/activity-log";
import type {
  PasswordMonitorQueryResult,
  PasswordMonitorRow,
} from "@/lib/logs/password-monitor";
import { kp4FetchJson, kp4Notify } from "@/components/kp4/kp4-client";

export function PasswordMonitorPanel({ isActive }: { isActive: boolean }) {
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PasswordMonitorQueryResult | null>(null);

  const [q, setQ] = useState("");
  const [unit, setUnit] = useState("");
  const [status, setStatus] = useState("all");
  const [sortBy, setSortBy] = useState("password_changed_at");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [resetTarget, setResetTarget] = useState<PasswordMonitorRow | null>(null);
  const [resetReason, setResetReason] = useState("");
  const [resetting, setResetting] = useState(false);

  const loadPasswordMonitor = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      const sp = new URLSearchParams();
      if (q.trim()) sp.set("q", q.trim());
      if (unit) sp.set("unit", unit);
      if (status && status !== "all") sp.set("status", status);
      sp.set("sortBy", sortBy);
      sp.set("sortDir", sortDir);
      sp.set("page", String(page));
      sp.set("pageSize", String(pageSize));

      const res = await kp4FetchJson<PasswordMonitorQueryResult>(
        `/api/logs/passwords?${sp.toString()}`,
        signal ? { signal } : undefined
      );
      if (signal?.aborted) return;
      setLoading(false);

      if (res.status === 403) {
        setForbidden(true);
        setError(
          res.data.message ||
            "Submenu Password pada menu LOG hanya dapat diakses oleh Super Admin."
        );
        return;
      }
      if (!res.ok) {
        setForbidden(false);
        setError(res.data.message || "Gagal memuat data monitoring perubahan password.");
        return;
      }
      setForbidden(false);
      setError(null);
      setData(res.data as unknown as PasswordMonitorQueryResult);
    },
    [q, unit, status, sortBy, sortDir, page]
  );

  useEffect(() => {
    if (!isActive) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadPasswordMonitor(controller.signal);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isActive, loadPasswordMonitor]);

  const handleResetFilters = () => {
    setQ("");
    setUnit("");
    setStatus("all");
    setSortBy("password_changed_at");
    setSortDir("desc");
    setPage(1);
  };

  useEffect(() => {
    if (!resetTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !resetting) {
        setResetTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [resetTarget, resetting]);

  const handleConfirmResetPassword = async () => {
    if (!resetTarget || resetting) return;
    setResetting(true);
    const res = await kp4FetchJson<{
      nip?: string;
      nama?: string;
      reset_at?: string;
    }>("/api/logs/passwords/reset", {
      method: "POST",
      body: JSON.stringify({
        nip: resetTarget.nip,
        reason: resetReason.trim() || undefined,
      }),
    });
    setResetting(false);

    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal mereset password pengguna.");
      return;
    }

    kp4Notify(
      "success",
      res.data.message ||
        `Password ${resetTarget.nama} berhasil direset ke password default dan tercatat di log audit.`
    );
    setResetTarget(null);
    setResetReason("");
    void loadPasswordMonitor();
  };

  if (forbidden) {
    return (
      <div className="slog-alert slog-alert-danger">
        <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Akses Terbatas (Khusus Super Admin):</strong> {error}
        </div>
      </div>
    );
  }

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const summary = data?.summary;

  return (
    <>
      {data?.migrationPending ? (
        <div className="slog-alert slog-alert-warn">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Info Database:</strong> Tabel dedicated <code>user_password_status</code>{" "}
            belum dimigrasi (saat ini membaca status aman dari <code>system_settings</code>).
            Jalankan{" "}
            <code>
              supabase/migrations/20261208000001_password_status_and_kontrak_overrides.sql
            </code>{" "}
            di Supabase SQL Editor untuk indeks penuh &amp; pencatatan reset terstruktur.
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          className="slog-alert slog-alert-danger"
          style={{ justifyContent: "space-between", alignItems: "center" }}
        >
          <span>{error}</span>
          <button
            type="button"
            className="slog-btn"
            onClick={() => void loadPasswordMonitor()}
          >
            <RefreshCw size={14} /> Muat Ulang
          </button>
        </div>
      ) : null}

      {/* Header & Security Notice */}
      <section className="slog-card">
        <div className="slog-head">
          <div>
            <h2 className="slog-title">
              <KeyRound size={19} />
              <span>Monitoring Perubahan Password Pegawai</span>
            </h2>
            <p className="slog-desc">
              Pantau status penggantian password default seluruh akun pegawai berdasarkan database
              aktual. Password disimpan menggunakan hashing kriptografis (<code>scrypt</code>) dan{" "}
              <strong>tidak pernah disimpan atau ditampilkan dalam bentuk plaintext</strong>.
            </p>
          </div>
          <div className="slog-export-bar">
            <button
              type="button"
              className="slog-btn"
              onClick={() => void loadPasswordMonitor()}
              disabled={loading}
              aria-label="Refresh data monitoring password"
            >
              {loading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <RefreshCw size={14} />
              )}
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* KPI Ringkas */}
        <div className="slog-kpi-grid" style={{ marginTop: 16 }}>
          <div className="slog-kpi-box">
            <span className="slog-kpi-label">Total Akun Pegawai</span>
            <strong className="slog-kpi-val">
              {(summary?.totalUsers ?? 0).toLocaleString("id-ID")}
            </strong>
          </div>
          <div className="slog-kpi-box slog-kpi-success">
            <span className="slog-kpi-label">Sudah Mengganti Password</span>
            <strong className="slog-kpi-val">
              {(summary?.changedCount ?? 0).toLocaleString("id-ID")}
            </strong>
          </div>
          <div className="slog-kpi-box slog-kpi-warn">
            <span className="slog-kpi-label">Masih Password Default</span>
            <strong className="slog-kpi-val">
              {(summary?.defaultCount ?? 0).toLocaleString("id-ID")}
            </strong>
          </div>
          <div className="slog-kpi-box">
            <span className="slog-kpi-label">Tingkat Kepatuhan</span>
            <strong className="slog-kpi-val">{summary?.complianceRate ?? 0}%</strong>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="slog-pwd-filters" role="search" aria-label="Filter monitoring password">
          <div className="slog-search-wrap">
            <Search size={15} className="slog-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="slog-input slog-input-search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama pegawai atau NIP/NPPU/NUPK..."
              aria-label="Cari nama atau NIP/NPPU/NUPK"
            />
          </div>

          <select
            className="slog-select"
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setPage(1);
            }}
            aria-label="Filter Unit Kerja"
          >
            <option value="">Semua Unit Kerja</option>
            {(data?.availableUnits ?? []).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          <select
            className="slog-select"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter Status Password"
          >
            <option value="all">Semua Status Password</option>
            <option value="changed">Sudah Mengganti Password</option>
            <option value="default">Belum Mengganti (Password Default)</option>
            <option value="reset">Direset ke Default (Wajib Ganti)</option>
          </select>

          <select
            className="slog-select"
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [sb, sd] = e.target.value.split(":");
              setSortBy(sb || "password_changed_at");
              setSortDir(sd === "asc" ? "asc" : "desc");
              setPage(1);
            }}
            aria-label="Urutkan daftar"
          >
            <option value="password_changed_at:desc">Waktu Perubahan: Terbaru</option>
            <option value="password_changed_at:asc">Waktu Perubahan: Terlama</option>
            <option value="nama:asc">Nama: A - Z</option>
            <option value="nama:desc">Nama: Z - A</option>
            <option value="unit_kerja:asc">Unit Kerja: A - Z</option>
          </select>

          <button
            type="button"
            className="slog-btn"
            onClick={handleResetFilters}
            title="Reset semua filter"
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>
        </div>
      </section>

      {/* Tabel Monitoring Perubahan Password */}
      <section className="slog-card">
        <div className="slog-table-meta">
          <span>
            Menampilkan <strong>{rows.length}</strong> dari{" "}
            <strong>{total.toLocaleString("id-ID")}</strong> akun pegawai
          </span>
          <span className="slog-meta-hint">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Password terenkripsi satu arah — tidak tersedia tampilan plaintext</span>
          </span>
        </div>

        <div className="slog-table-wrap">
          <table className="slog-table" aria-label="Tabel Monitoring Perubahan Password">
            <thead>
              <tr>
                <th scope="col" style={{ width: 56 }}>
                  No.
                </th>
                <th scope="col">Nama</th>
                <th scope="col">NIP/NPPU/NUPK</th>
                <th scope="col">Unit Kerja</th>
                <th scope="col">Status Password</th>
                <th scope="col">Waktu Perubahan</th>
                <th scope="col" style={{ width: 150, textAlign: "right" }}>
                  Tindakan Aman
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="slog-empty-cell">
                    <Loader2 size={18} className="animate-spin" style={{ display: "inline" }} />{" "}
                    Memuat data monitoring password...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="slog-empty-cell">
                    Tidak ada akun pegawai yang sesuai dengan kriteria pencarian atau filter.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => {
                  const rowNo = (page - 1) * pageSize + idx + 1;
                  return (
                    <tr key={row.nip}>
                      <td className="slog-td-num">{rowNo}</td>
                      <td>
                        <div className="slog-actor-name">{row.nama}</div>
                        <div className="slog-actor-sub">{row.status_kepegawaian}</div>
                      </td>
                      <td className="slog-td-mono">{row.nip}</td>
                      <td>{row.unit_kerja}</td>
                      <td>
                        {row.status_password === "sudah_diganti" ? (
                          <span className="slog-pwd-pill slog-pwd-pill-ok">
                            <CheckCircle2 size={13} aria-hidden="true" />
                            <span>Sudah Mengganti Password</span>
                          </span>
                        ) : row.status_password === "direset_ke_default" ? (
                          <span className="slog-pwd-pill slog-pwd-pill-reset">
                            <LockKeyhole size={13} aria-hidden="true" />
                            <span>Direset ke Default</span>
                          </span>
                        ) : (
                          <span className="slog-pwd-pill slog-pwd-pill-default">
                            <AlertTriangle size={13} aria-hidden="true" />
                            <span>Belum Mengganti (Default)</span>
                          </span>
                        )}
                      </td>
                      <td className="slog-td-time">
                        {row.password_changed_at
                          ? formatLogTimestampWib(row.password_changed_at)
                          : row.reset_at
                            ? `Direset: ${formatLogTimestampWib(row.reset_at)}`
                            : "Belum pernah diubah"}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="slog-btn slog-btn-reset-pwd"
                          onClick={() => {
                            setResetTarget(row);
                            setResetReason("");
                          }}
                          disabled={!row.has_changed_password && row.status_password !== "sudah_diganti"}
                          title={
                            row.has_changed_password
                              ? "Reset password akun ini kembali ke password default (tercatat di Log Audit)"
                              : "Akun ini sudah menggunakan password default"
                          }
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                          <span>Reset Default</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="slog-pagination">
          <button
            type="button"
            className="slog-btn"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} /> Sebelumnya
          </button>
          <span className="slog-page-info">
            Halaman <strong>{page}</strong> dari <strong>{totalPages}</strong>
          </span>
          <button
            type="button"
            className="slog-btn"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Berikutnya <ChevronRight size={14} />
          </button>
        </div>
      </section>

      {/* Dialog Konfirmasi Reset Password Aman (Tercatat Log Audit) */}
      {resetTarget ? (
        <div
          className="slog-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="slogResetPwdModalTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget && !resetting) setResetTarget(null);
          }}
        >
          <div className="slog-modal-card">
            <h3 id="slogResetPwdModalTitle" className="slog-modal-title">
              Konfirmasi Reset Password ke Default
            </h3>
            <p className="slog-modal-desc">
              Anda akan mereset password untuk <strong>{resetTarget.nama}</strong> (
              <code>{resetTarget.nip}</code>) kembali ke password default (8 digit pertama
              NIP/NPPU/NUPK; Pegawai Tetap / Calon Pegawai Tetap Undip NON ASN tanpa{" "}
              <code>H.7.</code>).
            </p>
            <p className="slog-modal-desc" style={{ marginTop: 6 }}>
              Pengguna akan otomatis menerima notifikasi wajib ganti password pada login berikutnya,
              dan tindakan ini <strong>tercatat di Log Audit Sistem</strong>.
            </p>
            <label className="slog-modal-field">
              <span>Alasan Reset (opsional, dicatat di Log Audit)</span>
              <input
                type="text"
                className="slog-input"
                maxLength={240}
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="Contoh: Pengguna lupa password dan melapor ke DOSDM"
              />
            </label>
            <div className="slog-modal-actions">
              <button
                type="button"
                className="slog-btn"
                disabled={resetting}
                onClick={() => setResetTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="slog-btn slog-btn-danger"
                disabled={resetting}
                onClick={() => void handleConfirmResetPassword()}
              >
                {resetting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RotateCcw size={14} />
                )}
                <span>Ya, Reset ke Default</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
