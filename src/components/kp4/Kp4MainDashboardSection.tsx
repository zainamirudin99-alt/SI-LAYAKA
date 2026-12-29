"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BarChart3, Eye, Loader2, RefreshCw } from "lucide-react";
import { KP4_STATUS_META, KP4_STATUSES } from "@/lib/kp4/constants";
import type { Kp4DashboardAnalytics } from "@/lib/kp4/dashboard";
import {
  Kp4DonutChart,
  Kp4HorizontalBarChart,
  Kp4MonthlyTrendChart,
} from "./Kp4Charts";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import { formatIdDate, getStatusBadgeStyle, kp4FetchJson } from "./kp4-client";
import "./kp4.css";

type NavWindow = Window & {
  __SILAYAKA_APPLY_ROUTE__?: (pathname: string) => void;
};

function Kp4MainDashboardContent() {
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<string>("user");
  const [scopedUnit, setScopedUnit] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Kp4DashboardAnalytics | null>(null);

  const [filterTahun, setFilterTahun] = useState<string>(String(new Date().getFullYear()));
  const [filterUnit, setFilterUnit] = useState<string>("");
  const [filterStatus, setFilterStatus] = useState<string>("");
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const loadData = useCallback(async (showSpinner = false, signal?: AbortSignal) => {
    if (showSpinner) setLoading(true);
    const params = new URLSearchParams({ scope: "main" });
    if (filterTahun) params.set("tahun", filterTahun);
    if (filterUnit) params.set("unit", filterUnit);
    if (filterStatus) params.set("status", filterStatus);

    const res = await kp4FetchJson<{
      role?: string;
      scopedUnit?: string | null;
      analytics?: Kp4DashboardAnalytics;
    }>(`/api/kp4/dashboard?${params.toString()}`, signal ? { signal } : undefined);

    if (signal?.aborted) return;
    setLoading(false);
    if (res.status === 401 || res.status === 403) {
      setUnauthorized(true);
      return;
    }
    if (!res.ok || !res.data.analytics) {
      setError(res.data.message || "Gagal memuat ringkasan statistik KP4.");
      return;
    }
    setError(null);
    setUnauthorized(false);
    setRole(res.data.role || "user");
    setScopedUnit(res.data.scopedUnit || null);
    setAnalytics(res.data.analytics);
  }, [filterTahun, filterUnit, filterStatus]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadData(false, controller.signal);
    }, 0);
    const onRefresh = () => {
      void loadData(true);
    };
    window.addEventListener("silayaka:dashboard-refresh", onRefresh);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      window.removeEventListener("silayaka:dashboard-refresh", onRefresh);
    };
  }, [loadData]);

  if (unauthorized) return null;

  const isAdmin = role === "admin" || role === "super_admin";
  const s = analytics?.summary;

  return (
    <section
      className="kp4-main-dash-section"
      id="dashKp4AnalyticsSection"
      aria-label="Analitik dan Monitoring KP4"
    >
      {/* Header Bagian KP4 di Dashboard Utama */}
      <div
        className="kp4-card"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
        }}
      >
        <div>
          <h3 className="kp4-card-title" style={{ fontSize: 18 }}>
            <BarChart3 size={20} />
            <span>Ringkasan &amp; Analitik Layanan KP4</span>
            {scopedUnit ? (
              <span className="kp4-badge-opt">Unit: {scopedUnit}</span>
            ) : (
              <span className="kp4-badge-opt">Seluruh Universitas Diponegoro</span>
            )}
          </h3>
          <p className="kp4-card-desc">
            Statistik pengajuan, proporsi status, tren bulanan, dan tingkat penyelesaian KP4
            langsung dari database Supabase.
          </p>
        </div>

        <div className="kp4-filter-bar">
          <select
            className="kp4-select"
            value={filterTahun}
            onChange={(e) => setFilterTahun(e.target.value)}
            aria-label="Filter Tahun Diagram KP4"
          >
            <option value="">Semua Tahun</option>
            {(analytics?.availableYears || [new Date().getFullYear()]).map((y) => (
              <option key={y} value={String(y)}>
                Tahun {y}
              </option>
            ))}
          </select>

          {isAdmin ? (
            <select
              className="kp4-select"
              value={filterUnit}
              onChange={(e) => setFilterUnit(e.target.value)}
              aria-label="Filter Unit Kerja Diagram KP4"
            >
              <option value="">Semua Unit Kerja</option>
              {(analytics?.availableUnits || []).map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          ) : null}

          <select
            className="kp4-select"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter Status Pengajuan KP4"
          >
            <option value="">Semua Status</option>
            {KP4_STATUSES.map((st) => (
              <option key={st} value={st}>
                {KP4_STATUS_META[st].shortLabel}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            disabled={loading}
            onClick={() => void loadData(true)}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh KP4</span>
          </button>

          {isAdmin ? (
            <button
              type="button"
              className="kp4-btn kp4-btn-sm kp4-btn-primary"
              onClick={() =>
                (window as NavWindow).__SILAYAKA_APPLY_ROUTE__?.("/kp4/dashboard")
              }
            >
              <span>Dashboard KP4</span>
              <ArrowUpRight size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {loading && !analytics ? (
        <div className="kp4-card" style={{ textAlign: "center", padding: 30 }}>
          <Loader2 size={20} className="animate-spin" style={{ margin: "0 auto 6px" }} />
          <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
            Memuat visualisasi analitik KP4...
          </div>
        </div>
      ) : error ? (
        <div className="kp4-alert kp4-alert-danger">{error}</div>
      ) : analytics && s ? (
        <>
          {/* 6 Card Statistik KP4 (Section 16.1) */}
          <div className="kp4-kpi-grid">
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">Total Pengajuan KP4</div>
              <div className="kp4-kpi-value" style={{ color: "var(--primary)" }}>
                {s.totalPengajuan}
              </div>
              <div className="kp4-kpi-sub">Sesuai filter aktif</div>
            </div>
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">Dalam Proses</div>
              <div className="kp4-kpi-value" style={{ color: "#f59e0b" }}>
                {s.dalamProses}
              </div>
              <div className="kp4-kpi-sub">Review / Perbaikan / TTD Atasan</div>
            </div>
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">KP4 Disetujui</div>
              <div className="kp4-kpi-value" style={{ color: "#059669" }}>
                {s.disetujui}
              </div>
              <div className="kp4-kpi-sub">Dokumen final telah ditandatangani</div>
            </div>
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">KP4 Selesai</div>
              <div className="kp4-kpi-value" style={{ color: "#15803d" }}>
                {s.selesai}
              </div>
              <div className="kp4-kpi-sub">Arsip administrasi rampung</div>
            </div>
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">Dikembalikan Perbaikan</div>
              <div className="kp4-kpi-value" style={{ color: "#dc2626" }}>
                {s.dikembalikan}
              </div>
              <div className="kp4-kpi-sub">Menunggu revisi dari pengusul</div>
            </div>
            <div className="kp4-kpi-card">
              <div className="kp4-kpi-label">Persentase Penyelesaian</div>
              <div className="kp4-kpi-value" style={{ color: "#10b981" }}>
                {s.persentasePenyelesaian}%
              </div>
              <div className="kp4-kpi-sub">
                ({s.disetujui + s.selesai} dari {s.totalPengajuan} pengajuan)
              </div>
            </div>
          </div>

          {/* 4 Diagram KP4 (Section 16.2 A, B, C, D) */}
          <div className="kp4-charts-grid">
            {/* A. Pie Chart Status KP4 (7 status) */}
            <div className="kp4-card">
              <div className="kp4-card-head">
                <div>
                  <h4 className="kp4-card-title">Pie Chart Status KP4</h4>
                  <p className="kp4-card-desc">
                    Proporsi lengkap seluruh 7 status pengajuan KP4.
                  </p>
                </div>
              </div>
              <Kp4DonutChart
                slices={analytics.statusDistribution.map((item) => ({
                  key: item.status,
                  label: item.shortLabel,
                  count: item.count,
                  percent: item.percent,
                  color: item.color,
                }))}
                centerValue={String(s.totalPengajuan)}
                centerLabel="Total KP4"
                ariaLabel="Pie Chart Distribusi Status KP4"
              />
            </div>

            {/* D. Diagram Penyelesaian KP4 (3 kategori non-tumpang tindih) */}
            <div className="kp4-card">
              <div className="kp4-card-head">
                <div>
                  <h4 className="kp4-card-title">Diagram Penyelesaian KP4</h4>
                  <p className="kp4-card-desc">
                    Perbandingan saling lepas: Sudah Selesai vs Masih Dalam Proses vs Belum Diproses.
                  </p>
                </div>
              </div>
              <Kp4DonutChart
                slices={analytics.completionBreakdown}
                centerValue={`${s.persentasePenyelesaian}%`}
                centerLabel="Selesai"
                ariaLabel="Diagram Penyelesaian KP4"
              />
            </div>

            {/* B. Bar Chart Pengajuan KP4 per Unit Kerja */}
            <div className="kp4-card">
              <div className="kp4-card-head">
                <div>
                  <h4 className="kp4-card-title">Pengajuan KP4 per Unit Kerja</h4>
                  <p className="kp4-card-desc">
                    Perbandingan volume pengajuan KP4 pada masing-masing unit kerja.
                  </p>
                </div>
              </div>
              <Kp4HorizontalBarChart items={analytics.perUnitCounts} />
            </div>

            {/* C. Diagram Tren Pengajuan KP4 (Bulanan) */}
            <div className="kp4-card">
              <div className="kp4-card-head">
                <div>
                  <h4 className="kp4-card-title">
                    Tren Pengajuan KP4 Bulanan ({filterTahun || "Semua Tahun"})
                  </h4>
                  <p className="kp4-card-desc">
                    Perkembangan jumlah pengajuan masuk dan penyelesaian setiap bulan.
                  </p>
                </div>
              </div>
              <Kp4MonthlyTrendChart
                data={analytics.monthlyTrend}
                yearLabel={filterTahun || "Semua Tahun"}
              />
            </div>
          </div>

          {/* Tabel Ringkasan Pengajuan KP4 Terbaru (Section 16.4) */}
          <div className="kp4-card">
            <div className="kp4-card-head">
              <div>
                <h4 className="kp4-card-title">Pengajuan KP4 Terbaru</h4>
                <p className="kp4-card-desc">
                  Menampilkan hingga 8 pengajuan terbaru sesuai filter aktif.
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  className="kp4-btn kp4-btn-sm kp4-btn-primary"
                  onClick={() =>
                    (window as NavWindow).__SILAYAKA_APPLY_ROUTE__?.("/kp4/dashboard")
                  }
                >
                  <span>Lihat Seluruh Data di Dashboard KP4</span>
                  <ArrowUpRight size={14} />
                </button>
              ) : null}
            </div>

            <div className="kp4-table-wrap">
              <table className="kp4-table">
                <thead>
                  <tr>
                    <th>Nama</th>
                    <th>NIP</th>
                    <th>Unit Kerja</th>
                    <th>Tanggal Pengajuan</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.recentRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        style={{ textAlign: "center", padding: 24, color: "var(--text-muted)" }}
                      >
                        Belum ada pengajuan KP4 yang tercatat pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    analytics.recentRows.map((row) => {
                      const st = getStatusBadgeStyle(row.status);
                      return (
                        <tr key={row.id}>
                          <td>
                            <strong>{row.nama_lengkap}</strong>
                          </td>
                          <td style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
                            {row.nip}
                          </td>
                          <td>{row.unit_es_ii || "-"}</td>
                          <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                            {formatIdDate(row.submitted_at || row.created_at)}
                          </td>
                          <td>
                            <span className={st.className}>
                              {st.shortLabel}
                            </span>
                          </td>
                          <td>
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
                                Belum final
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      <Kp4DocumentPreviewModal pengajuanId={previewDocId} onClose={() => setPreviewDocId(null)} />
    </section>
  );
}

/**
 * Portal non-destruktif yang menyuntikkan analitik KP4 ke bagian bawah
 * #view-dashboard-utama .dashboard-utama-container tanpa mengubah HTML/chart lama.
 */
export function Kp4MainDashboardPortal({ isDashboardActive }: { isDashboardActive: boolean }) {
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!isDashboardActive) return;
    const raf = window.requestAnimationFrame(() => {
      const container = document.querySelector("#view-dashboard-utama .dashboard-utama-container");
      if (!container) return;
      let host = document.getElementById("kp4-main-dashboard-portal-host");
      if (!host) {
        host = document.createElement("div");
        host.id = "kp4-main-dashboard-portal-host";
        container.appendChild(host);
      }
      setMountNode(host);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isDashboardActive]);

  if (!mountNode || !isDashboardActive) return null;
  return createPortal(<Kp4MainDashboardContent />, mountNode);
}
