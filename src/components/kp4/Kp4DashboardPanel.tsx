"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import type { Kp4DashboardAnalytics } from "@/lib/kp4/dashboard";
import { Kp4DonutChart, Kp4HorizontalBarChart } from "./Kp4Charts";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import {
  downloadKp4BinaryFile,
  formatIdDate,
  getStatusBadgeStyle,
  kp4FetchJson,
  kp4Notify,
} from "./kp4-client";

export function Kp4DashboardPanel() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [analytics, setAnalytics] = useState<Kp4DashboardAnalytics | null>(null);

  // Filters
  const [filterTahun, setFilterTahun] = useState<string>(String(new Date().getFullYear()));
  const [filterUnit, setFilterUnit] = useState<string>("");
  const [searchQ, setSearchQ] = useState<string>("");
  const [exporting, setExporting] = useState<"xlsx" | "csv" | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const loadDashboard = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    const params = new URLSearchParams({ scope: "kp4" });
    if (filterTahun) params.set("tahun", filterTahun);
    if (filterUnit) params.set("unit", filterUnit);

    const res = await kp4FetchJson<{
      migrationPending?: boolean;
      analytics?: Kp4DashboardAnalytics;
    }>(`/api/kp4/dashboard?${params.toString()}`);

    setLoading(false);
    if (!res.ok || !res.data.analytics) {
      setError(res.data.message || "Gagal memuat Dashboard KP4.");
      return;
    }
    setError(null);
    setMigrationPending(Boolean(res.data.migrationPending));
    setAnalytics(res.data.analytics);
  }, [filterTahun, filterUnit]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDashboard(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDashboard]);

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
    void loadDashboard();
  };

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
    return <div className="kp4-alert kp4-alert-danger">{error}</div>;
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
              tabel monitoring, dan hasil ekspor Excel/Spreadsheet.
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
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              disabled={loading}
              onClick={() => void loadDashboard()}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Segarkan</span>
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
                <th>Status Pengajuan</th>
                <th>Tanggal Pengajuan</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--text-muted)" }}>
                    Belum ada data pengajuan KP4 pada filter Tahun/Unit ini.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  const st = getStatusBadgeStyle(row.status);
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.nama_lengkap}</strong>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {row.kategori_template === "PNS" ? "PNS" : "Pegawai Tetap Undip"} ·{" "}
                          {row.tahun}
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
                            className="kp4-btn kp4-btn-sm"
                          >
                            <ExternalLink size={13} />
                            <span>Buka KP4 Lama</span>
                          </a>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>
                        <span className={st.className}>
                          {st.shortLabel}
                        </span>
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

      <Kp4DocumentPreviewModal pengajuanId={previewDocId} onClose={() => setPreviewDocId(null)} />
    </div>
  );
}
