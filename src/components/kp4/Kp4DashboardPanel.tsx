"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import type { Kp4RoleToggleState } from "@/lib/kp4/auth";
import {
  extractKp4CollectedDriveLinks,
  type Kp4DashboardAnalytics,
  type Kp4DashboardRow,
} from "@/lib/kp4/dashboard";
import { Kp4AtasanRequestsPanel } from "./Kp4AtasanRequestsPanel";
import { Kp4DonutChart, Kp4HorizontalBarChart } from "./Kp4Charts";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import {
  downloadKp4BinaryFile,
  formatIdDate,
  formatIdDateTime,
  getStatusBadgeStyle,
  kp4FetchJson,
  kp4Notify,
} from "./kp4-client";

export function Kp4DashboardPanel({
  onAccessChanged,
}: {
  onAccessChanged?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [analytics, setAnalytics] = useState<Kp4DashboardAnalytics | null>(null);
  const [toggles, setToggles] = useState<{
    user: Kp4RoleToggleState;
    normal: Kp4RoleToggleState;
  } | null>(null);
  const [savingRole, setSavingRole] = useState<"user" | "normal" | null>(null);

  // Filters
  const [filterTahun, setFilterTahun] = useState<string>(String(new Date().getFullYear()));
  const [filterUnit, setFilterUnit] = useState<string>("");
  const [searchQ, setSearchQ] = useState<string>("");
  const [exporting, setExporting] = useState<"xlsx" | "csv" | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Kp4DashboardRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadDashboard = useCallback(
    async (showSpinner = false, signal?: AbortSignal) => {
      if (showSpinner) setLoading(true);
      const params = new URLSearchParams({ scope: "kp4" });
      if (filterTahun) params.set("tahun", filterTahun);
      if (filterUnit) params.set("unit", filterUnit);

      const res = await kp4FetchJson<{
        migrationPending?: boolean;
        toggles?: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState } | null;
        analytics?: Kp4DashboardAnalytics;
      }>(`/api/kp4/dashboard?${params.toString()}`, signal ? { signal } : undefined);

      if (signal?.aborted) return;
      setLoading(false);
      if (!res.ok || !res.data.analytics) {
        setError(res.data.message || "Gagal memuat Dashboard KP4.");
        return;
      }
      setError(null);
      setMigrationPending(Boolean(res.data.migrationPending));
      setAnalytics(res.data.analytics);
      if (res.data.toggles) {
        setToggles(res.data.toggles);
      }
    },
    [filterTahun, filterUnit]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadDashboard(false, controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadDashboard]);

  const handleToggleAccess = async (roleKey: "user" | "normal", nextEnabled: boolean) => {
    setSavingRole(roleKey);
    const res = await kp4FetchJson<{
      toggles?: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState };
    }>("/api/kp4/settings", {
      method: "PUT",
      body: JSON.stringify({ role_key: roleKey, enabled: nextEnabled }),
    });
    setSavingRole(null);

    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal memperbarui akses KP4.");
      return;
    }

    if (res.data.toggles) setToggles(res.data.toggles);
    kp4Notify("success", res.data.message || "Pengaturan akses KP4 berhasil disimpan.");
    onAccessChanged?.();
  };

  const handleExport = async (format: "xlsx" | "csv") => {
    setExporting(format);
    const params = new URLSearchParams({ format });
    if (filterTahun) params.set("tahun", filterTahun);
    if (filterUnit) params.set("unit", filterUnit);
    const fallback = `Monitoring-KP4-${filterTahun || "Semua"}.${format}`;
    const res = await downloadKp4BinaryFile(`/api/kp4/export?${params.toString()}`, fallback);
    setExporting(null);
    if (!res.ok) {
      kp4Notify("error", res.message || `Gagal mengekspor ${format.toUpperCase()}.`);
    } else {
      kp4Notify("success", `Berkas ${fallback} berhasil diekspor.`);
    }
  };

  const handleMarkCompleted = async (id: string) => {
    setMarkingId(id);
    const res = await kp4FetchJson(`/api/kp4/pengajuan/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: JSON.stringify({ action: "mark_completed" }),
    });
    setMarkingId(null);
    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal menandai selesai.");
      return;
    }
    kp4Notify("success", "Pengajuan KP4 berhasil ditandai Selesai.");
    void loadDashboard(false);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeletingId(target.id);
    const res = await kp4FetchJson<{ deletedId?: string }>(
      `/api/kp4/pengajuan/${encodeURIComponent(target.id)}`,
      { method: "DELETE" }
    );
    setDeletingId(null);
    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal menghapus ajuan KP4.");
      return;
    }
    setDeleteTarget(null);
    kp4Notify(
      "success",
      res.data.message || `Ajuan KP4 ${target.nama_lengkap} berhasil dihapus.`
    );
    void loadDashboard(false);
    onAccessChanged?.();
  };

  useEffect(() => {
    if (!deleteTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deletingId) setDeleteTarget(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deletingId]);

  if (loading && !analytics) {
    return (
      <div className="kp4-card" style={{ textAlign: "center", padding: 36 }}>
        <Loader2 size={24} className="animate-spin" style={{ margin: "0 auto 8px" }} />
        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
          Memuat statistik dan monitoring KP4 Universitas Diponegoro...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="kp4-alert kp4-alert-danger" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <span>{error}</span>
        <button type="button" className="kp4-btn kp4-btn-sm" onClick={() => void loadDashboard(true)}>
          <RefreshCw size={14} /> Coba Lagi
        </button>
      </div>
    );
  }

  if (!analytics) return null;

  const s = analytics.summary;
  const visibleRows = analytics.monitoringRows.filter((r) => {
    if (!searchQ.trim()) return true;
    const q = searchQ.trim().toLowerCase();
    return (
      r.nama_lengkap.toLowerCase().includes(q) ||
      r.nip.toLowerCase().includes(q) ||
      (r.unit_es_ii || "").toLowerCase().includes(q)
    );
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {migrationPending ? (
        <div className="kp4-alert kp4-alert-warning">
          Tabel KP4 belum dimigrasi di Supabase. Jalankan{" "}
          <code>supabase/migrations/20261204000001_kp4_module.sql</code> untuk mulai merekam data.
        </div>
      ) : null}

      {/* Kontrol Akses Menu KP4 (dipindah ke Dashboard KP4 untuk Admin & Super Admin) */}
      {toggles ? (
        <section className="kp4-card">
          <div className="kp4-card-head" style={{ marginBottom: 14 }}>
            <div>
              <h3 className="kp4-card-title">
                <Shield size={18} />
                <span>Kontrol Akses Menu KP4</span>
              </h3>
              <p className="kp4-card-desc">
                Aktifkan atau nonaktifkan akses pengajuan KP4 bagi Role User dan Akun Normal.
                Tersimpan permanen di Supabase dan ditegakkan di frontend serta backend API. Akses
                Admin &amp; Super Admin selalu aktif.
              </p>
            </div>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={loading}
              onClick={() => void loadDashboard(true)}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))",
              gap: 14,
            }}
          >
            {(["user", "normal"] as const).map((key) => {
              const state = toggles[key];
              const enabled = Boolean(state?.enabled);
              const busy = savingRole === key;
              const title =
                key === "user" ? "Role User (Operator / Unit)" : "Akun Normal (Pegawai)";
              const desc =
                key === "user"
                  ? "Izinkan akun dengan peran User mengakses sub-menu Buat KP4."
                  : "Izinkan seluruh pegawai dengan kategori Akun Normal mengakses sub-menu Buat KP4.";
              return (
                <div key={key} className="kp4-toggle-card">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 14 }}>{title}</strong>
                      <span
                        className="kp4-status-badge"
                        style={{
                          background: enabled ? "rgba(16,185,129,0.16)" : "rgba(100,116,139,0.16)",
                          color: enabled ? "#059669" : "var(--text-muted)",
                        }}
                      >
                        {enabled ? "AKTIF" : "NONAKTIF"}
                      </span>
                    </div>
                    <p className="kp4-helper" style={{ marginTop: 4 }}>
                      {desc}
                    </p>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 8 }}>
                      Terakhir diubah:{" "}
                      <strong>
                        {state?.updated_by_nama || state?.updated_by_nip || "Default Sistem"}
                      </strong>{" "}
                      &bull; {formatIdDateTime(state?.updated_at)}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`Toggle akses KP4 untuk ${title}`}
                    disabled={busy || migrationPending}
                    className={`kp4-switch${enabled ? " is-on" : ""}`}
                    onClick={() => void handleToggleAccess(key, !enabled)}
                  >
                    <span className="kp4-switch-knob" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Permohonan Izin & Validasi Ubah Atasan Langsung KP4 (Admin & Super Admin) */}
      <Kp4AtasanRequestsPanel
        migrationPending={migrationPending}
        onDecisionApplied={() => void loadDashboard(false)}
      />

      {/* Filter & Export Toolbar */}
      <section className="kp4-card">
        <div className="kp4-card-head" style={{ marginBottom: 12 }}>
          <div>
            <h3 className="kp4-card-title">
              <BarChart3 size={18} />
              <span>Filter Monitoring &amp; Ekspor Data KP4</span>
            </h3>
            <p className="kp4-card-desc">
              Perubahan filter Tahun dan Unit Kerja otomatis memperbarui pie chart, ringkasan,
              tabel monitoring, dan hasil ekspor Excel/Spreadsheet. Template dokumen KP4 (PNS &amp;
              Pegawai Tetap Undip Non ASN) dikelola melalui menu <strong>Template</strong>.
            </p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm kp4-btn-success"
              disabled={exporting !== null}
              onClick={() => void handleExport("xlsx")}
            >
              {exporting === "xlsx" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileSpreadsheet size={14} />
              )}
              <span>Ekspor Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={exporting !== null}
              onClick={() => void handleExport("csv")}
            >
              {exporting === "csv" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              <span>Ekspor Spreadsheet (.csv)</span>
            </button>
          </div>
        </div>

        <div className="kp4-filter-bar">
          <select
            className="kp4-select"
            value={filterTahun}
            onChange={(e) => setFilterTahun(e.target.value)}
            aria-label="Filter Tahun KP4"
          >
            <option value="">Semua Tahun</option>
            {analytics.availableYears.map((y) => (
              <option key={y} value={String(y)}>
                Tahun {y}
              </option>
            ))}
          </select>

          <select
            className="kp4-select"
            style={{ minWidth: 240 }}
            value={filterUnit}
            onChange={(e) => setFilterUnit(e.target.value)}
            aria-label="Filter Unit Kerja"
          >
            <option value="">Semua Unit Kerja</option>
            {analytics.availableUnits.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* KPI Cards */}
      <div className="kp4-kpi-grid">
        <div className="kp4-kpi-card">
          <div className="kp4-kpi-label">Total Unit Kerja</div>
          <div className="kp4-kpi-value">{s.totalUnitKerja}</div>
          <div className="kp4-kpi-sub">Unit terpantau pada filter aktif</div>
        </div>
        <div className="kp4-kpi-card">
          <div className="kp4-kpi-label">Unit Sudah KP4</div>
          <div className="kp4-kpi-value" style={{ color: "#10b981" }}>
            {s.unitSudahKp4}
          </div>
          <div className="kp4-kpi-sub">{s.persentaseUnitKp4}% dari total unit</div>
        </div>
        <div className="kp4-kpi-card">
          <div className="kp4-kpi-label">Unit Belum KP4</div>
          <div className="kp4-kpi-value" style={{ color: "#f59e0b" }}>
            {s.unitBelumKp4}
          </div>
          <div className="kp4-kpi-sub">Belum memiliki pengajuan terkirim</div>
        </div>
        <div className="kp4-kpi-card">
          <div className="kp4-kpi-label">Total Pengajuan KP4</div>
          <div className="kp4-kpi-value" style={{ color: "var(--primary)" }}>
            {s.totalPengajuan}
          </div>
          <div className="kp4-kpi-sub">
            Disetujui: {s.disetujui} · Selesai: {s.selesai} ({s.persentasePenyelesaian}%)
          </div>
        </div>
      </div>

      {/* Pie Chart Unit Kerja & Distribusi Per Unit */}
      <div className="kp4-charts-grid">
        <section className="kp4-card">
          <div className="kp4-card-head">
            <div>
              <h3 className="kp4-card-title">Pie Chart Penyelesaian KP4 per Unit Kerja</h3>
              <p className="kp4-card-desc">
                Unit dihitung sudah melakukan KP4 apabila memiliki minimal 1 pengajuan yang telah
                dikirim/ditandatangani (status Menunggu Review Atasan, Menunggu TTD Atasan,
                Disetujui, atau Selesai — bukan draft).
              </p>
            </div>
          </div>
          <Kp4DonutChart
            slices={analytics.unitCompletionPie}
            centerValue={`${s.persentaseUnitKp4}%`}
            centerLabel={`${s.unitSudahKp4}/${s.totalUnitKerja} Unit`}
            ariaLabel="Pie Chart Persentase Unit Kerja Sudah KP4"
          />
        </section>

        <section className="kp4-card">
          <div className="kp4-card-head">
            <div>
              <h3 className="kp4-card-title">Volume Pengajuan KP4 per Unit Kerja</h3>
              <p className="kp4-card-desc">
                Perbandingan jumlah pengajuan KP4 berdasarkan status penyelesaian tiap unit kerja.
              </p>
            </div>
          </div>
          <Kp4HorizontalBarChart items={analytics.perUnitCounts} />
        </section>
      </div>

      {/* Tabel Monitoring KP4 */}
      <section className="kp4-card">
        <div className="kp4-card-head">
          <div>
            <h3 className="kp4-card-title">
              Tabel Monitoring Pengajuan KP4 ({visibleRows.length})
            </h3>
            <p className="kp4-card-desc">
              Daftar seluruh pengusul KP4 sesuai filter aktif. Tautan dokumen final hanya tampil
              apabila dokumen sudah disetujui/selesai.
            </p>
          </div>
          <div style={{ position: "relative", minWidth: 220 }}>
            <Search
              size={15}
              style={{
                position: "absolute",
                left: 11,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-muted)",
              }}
            />
            <input
              type="search"
              className="kp4-input"
              style={{ paddingLeft: 34 }}
              placeholder="Cari Nama, NIP, Unit..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
        </div>

        <div className="kp4-table-wrap">
          <table className="kp4-table">
            <thead>
              <tr>
                <th>Nama</th>
                <th>NIP</th>
                <th>Unit Kerja</th>
                <th>Link Google Drive KP4 Lama</th>
                <th>Berkas Pengajuan (GDrive)</th>
                <th>Status Pengajuan</th>
                <th>Tanggal Pengajuan</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="kp4-empty-cell">
                    Belum ada data pengajuan KP4 pada filter Tahun/Unit ini.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  const st = getStatusBadgeStyle(row.status);
                  const collectedLinks = extractKp4CollectedDriveLinks(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.nama_lengkap}</strong>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                          {row.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip Non ASN"}{" "}
                          · {row.tahun}
                        </div>
                      </td>
                      <td style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>{row.nip}</td>
                      <td>{row.unit_es_ii || "-"}</td>
                      <td>
                        {row.link_kp4_lama ? (
                          <a
                            href={row.link_kp4_lama}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="kp4-doc-chip kp4-doc-chip-primary"
                          >
                            <ExternalLink size={12} />
                            <span>KP4 Lama</span>
                          </a>
                        ) : (
                          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>-</span>
                        )}
                      </td>
                      <td>
                        <div className="kp4-doc-links-stack">
                          <span
                            className={`kp4-change-pill ${
                              row.ada_perubahan_data ? "is-changed" : "is-unchanged"
                            }`}
                          >
                            {row.ada_perubahan_data ? "Ada Perubahan" : "Tidak Ada Perubahan"}
                          </span>
                          {row.nik_identitas ? (
                            <span className="kp4-nik-meta" title="NIK Pengusul (16 digit)">
                              NIK: {row.nik_identitas}
                            </span>
                          ) : null}
                          {collectedLinks.length > 0 ? (
                            <div className="kp4-doc-chips">
                              {collectedLinks.map((doc) => (
                                <a
                                  key={doc.key}
                                  href={doc.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="kp4-doc-chip"
                                  title={`Buka ${doc.label} di Google Drive`}
                                >
                                  <ExternalLink size={11} />
                                  <span>{doc.shortLabel}</span>
                                </a>
                              ))}
                            </div>
                          ) : (
                            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                              Belum dilampirkan
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className={st.className}>{st.shortLabel}</span>
                      </td>
                      <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                        {formatIdDate(row.submitted_at || row.created_at)}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {row.dokumen_ready ? (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm kp4-btn-primary"
                              onClick={() => setPreviewDocId(row.id)}
                            >
                              <Eye size={13} />
                              <span>Lihat Dokumen</span>
                            </button>
                          ) : (
                            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                              Dokumen belum final
                            </span>
                          )}
                          {row.status === "disetujui" ? (
                            <button
                              type="button"
                              className="kp4-btn kp4-btn-sm kp4-btn-success"
                              disabled={markingId === row.id}
                              onClick={() => void handleMarkCompleted(row.id)}
                            >
                              <CheckCircle2 size={13} />
                              <span>{markingId === row.id ? "..." : "Selesai"}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-danger"
                            disabled={deletingId === row.id}
                            onClick={() => setDeleteTarget(row)}
                            title={`Hapus ajuan KP4 ${row.nama_lengkap}`}
                          >
                            {deletingId === row.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                            <span>Hapus Ajuan</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {deleteTarget ? (
        <div
          className="kp4-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kp4DeleteModalTitle"
          onClick={() => {
            if (!deletingId) setDeleteTarget(null);
          }}
        >
          <div
            className="kp4-modal-card"
            style={{ maxWidth: 480 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kp4-modal-head">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <AlertTriangle size={18} style={{ color: "#dc2626", flexShrink: 0 }} />
                <strong id="kp4DeleteModalTitle" style={{ fontSize: 15 }}>
                  Konfirmasi Hapus Ajuan KP4
                </strong>
              </div>
              <button
                type="button"
                className="kp4-btn kp4-btn-sm"
                disabled={Boolean(deletingId)}
                onClick={() => setDeleteTarget(null)}
                aria-label="Tutup dialog konfirmasi hapus"
              >
                <X size={14} />
              </button>
            </div>
            <div className="kp4-modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                Apakah Anda yakin ingin menghapus ajuan KP4 berikut secara permanen?
              </p>
              <div className="kp4-subpanel" style={{ padding: "12px 14px", gap: 4 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{deleteTarget.nama_lengkap}</div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                  NIP: <code>{deleteTarget.nip}</code> · Tahun {deleteTarget.tahun}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                  Unit Kerja: {deleteTarget.unit_es_ii || "-"}
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: "#dc2626" }}>
                Seluruh berkas generate, tanda tangan, dan riwayat status pada ajuan ini akan
                dihapus dan tidak dapat dikembalikan.
              </p>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                padding: "14px 20px",
                borderTop: "1px solid var(--kp4-border)",
              }}
            >
              <button
                type="button"
                className="kp4-btn kp4-btn-sm"
                disabled={Boolean(deletingId)}
                onClick={() => setDeleteTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="kp4-btn kp4-btn-sm kp4-btn-danger"
                disabled={Boolean(deletingId)}
                onClick={() => void handleConfirmDelete()}
              >
                {deletingId ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Trash2 size={14} />
                )}
                <span>{deletingId ? "Menghapus..." : "Ya, Hapus Ajuan"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Kp4DocumentPreviewModal pengajuanId={previewDocId} onClose={() => setPreviewDocId(null)} />
    </div>
  );
}
