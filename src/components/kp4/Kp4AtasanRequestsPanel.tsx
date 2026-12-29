"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  UserCheck,
  UserCog,
  XCircle,
} from "lucide-react";
import {
  isKp4AtasanChangeAwaitingAdmin,
  type Kp4AtasanChangeAdminListItem,
  type Kp4AtasanChangeStatus,
} from "@/lib/kp4/atasan-change";
import { formatIdDateTime, kp4FetchJson, kp4Notify } from "./kp4-client";

interface Kp4AtasanRequestsPanelProps {
  migrationPending?: boolean;
  onDecisionApplied?: () => void;
}

type AdminDecisionAction =
  | "approve_permission"
  | "reject_permission"
  | "approve_change"
  | "reject_change";

function getChangeStatusMeta(status: Kp4AtasanChangeStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case "pending_edit_permission":
      return {
        label: "Tahap 1 · Minta Izin Ubah",
        className: "kp4-status-badge kp4-status-menunggu_review_atasan",
      };
    case "edit_permitted":
      return {
        label: "Izin Aktif · Pengusul Memilih Atasan",
        className: "kp4-status-badge kp4-status-menunggu_ttd_pengusul",
      };
    case "pending_change_approval":
      return {
        label: "Tahap 2 · Validasi Atasan Baru",
        className: "kp4-status-badge kp4-status-menunggu_ttd_atasan",
      };
    case "approved":
      return {
        label: "Disetujui",
        className: "kp4-status-badge kp4-status-disetujui",
      };
    case "rejected":
      return {
        label: "Ditolak",
        className: "kp4-status-badge kp4-status-dikembalikan_perbaikan",
      };
    default:
      return {
        label: status,
        className: "kp4-status-badge kp4-status-draft",
      };
  }
}

export function Kp4AtasanRequestsPanel({
  migrationPending = false,
  onDecisionApplied,
}: Kp4AtasanRequestsPanelProps) {
  const [items, setItems] = useState<Kp4AtasanChangeAdminListItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"pending" | "all">("pending");
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadRequests = useCallback(async (showSpinner = false, signal?: AbortSignal) => {
    if (showSpinner) setLoading(true);
    const res = await kp4FetchJson<{
      items?: Kp4AtasanChangeAdminListItem[];
      pendingCount?: number;
      migrationPending?: boolean;
    }>("/api/kp4/atasan-requests", signal ? { signal } : undefined);

    if (signal?.aborted) return;
    setLoading(false);
    if (!res.ok) {
      setError(res.data.message || "Gagal memuat permohonan ubah Atasan Langsung KP4.");
      return;
    }
    setError(null);
    setItems(Array.isArray(res.data.items) ? res.data.items : []);
    setPendingCount(Number(res.data.pendingCount) || 0);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadRequests(false, controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadRequests]);

  const visibleItems = useMemo(() => {
    if (activeTab === "all") return items;
    return items.filter((item) => isKp4AtasanChangeAwaitingAdmin(item.request));
  }, [items, activeTab]);

  const handleDecision = async (pengajuanId: string, action: AdminDecisionAction) => {
    const key = `${pengajuanId}:${action}`;
    setBusyKey(key);
    const catatanAdmin = (notesById[pengajuanId] || "").trim();
    const res = await kp4FetchJson<{ message?: string }>("/api/kp4/atasan-requests", {
      method: "POST",
      body: JSON.stringify({
        pengajuan_id: pengajuanId,
        action,
        catatan_admin: catatanAdmin,
      }),
    });
    setBusyKey(null);

    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal memproses keputusan validasi atasan.");
      return;
    }

    setNotesById((prev) => {
      const next = { ...prev };
      delete next[pengajuanId];
      return next;
    });
    kp4Notify("success", res.data.message || "Keputusan validasi Atasan Langsung tersimpan.");
    void loadRequests(false);
    if (action === "approve_change") {
      onDecisionApplied?.();
    }
  };

  return (
    <section className="kp4-card">
      <div className="kp4-card-head" style={{ marginBottom: 14 }}>
        <div>
          <h3 className="kp4-card-title">
            <UserCog size={18} />
            <span>Permohonan Izin &amp; Persetujuan Ubah Atasan Langsung KP4</span>
            <span
              className="kp4-status-badge"
              style={{
                background:
                  pendingCount > 0 ? "rgba(245,158,11,0.16)" : "rgba(16,185,129,0.14)",
                color: pendingCount > 0 ? "#b45309" : "#059669",
              }}
            >
              {pendingCount} Menunggu
            </span>
          </h3>
          <p className="kp4-card-desc">
            Validasi dua tahap perubahan Atasan Langsung pengusul KP4: (1) setujui izin agar
            pengusul bisa memilih nama atasan baru, lalu (2) validasi nama atasan baru agar berkas
            KP4 langsung dapat dikirim ke atasan tersebut.
          </p>
        </div>

        <div className="kp4-atasan-panel-controls">
          <div className="kp4-preview-switch" role="tablist" aria-label="Filter status permohonan">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "pending"}
              className={`kp4-preview-switch-btn${activeTab === "pending" ? " is-active" : ""}`}
              onClick={() => setActiveTab("pending")}
            >
              Menunggu Tindakan ({pendingCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "all"}
              className={`kp4-preview-switch-btn${activeTab === "all" ? " is-active" : ""}`}
              onClick={() => setActiveTab("all")}
            >
              Semua Riwayat ({items.length})
            </button>
          </div>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            disabled={loading}
            onClick={() => void loadRequests(true)}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error ? (
        <div
          className="kp4-alert kp4-alert-danger"
          style={{ justifyContent: "space-between", alignItems: "center" }}
        >
          <span>{error}</span>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            onClick={() => void loadRequests(true)}
          >
            <RefreshCw size={13} />
            <span>Coba Lagi</span>
          </button>
        </div>
      ) : loading && items.length === 0 ? (
        <div
          className="kp4-helper"
          style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 2px" }}
        >
          <Loader2 size={15} className="animate-spin" />
          <span>Memuat permohonan perubahan Atasan Langsung KP4...</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="kp4-atasan-empty">
          {activeTab === "pending"
            ? "Tidak ada permohonan ubah Atasan Langsung KP4 yang menunggu tindakan saat ini."
            : "Belum ada riwayat permohonan ubah Atasan Langsung KP4."}
        </div>
      ) : (
        <div className="kp4-atasan-req-list">
          {visibleItems.map((item) => {
            const req = item.request;
            const st = getChangeStatusMeta(req.status);
            const awaitingStage1 = req.status === "pending_edit_permission";
            const awaitingStage2 = req.status === "pending_change_approval";
            const isItemBusy = busyKey !== null && busyKey.startsWith(`${item.pengajuan_id}:`);

            return (
              <article key={`${item.pengajuan_id}-${req.id}`} className="kp4-atasan-req-card">
                <div className="kp4-atasan-req-head">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: 14 }}>{item.nama_lengkap}</strong>
                      <code style={{ fontSize: 12, color: "var(--text-muted)" }}>{item.nip}</code>
                    </div>
                    <div className="kp4-helper" style={{ marginTop: 3 }}>
                      {item.jenis_peg || "Pegawai"} &bull; {item.unit_es_ii || "-"} &bull; KP4 Tahun{" "}
                      <strong>{item.tahun}</strong>
                    </div>
                  </div>
                  <span className={st.className}>{st.label}</span>
                </div>

                {req.alasan ? (
                  <div className="kp4-atasan-req-reason">
                    <strong>Alasan Pengusul:</strong> {req.alasan}
                  </div>
                ) : null}

                <div className="kp4-atasan-compare-grid">
                  <div className="kp4-kv-box">
                    <div className="kp4-kv-label">Atasan Awal (Sistem)</div>
                    <div className="kp4-kv-value">{req.atasan_awal_nama || "-"}</div>
                    <div className="kp4-helper" style={{ marginTop: 2 }}>
                      {req.atasan_awal_jabatan || "-"}
                      {req.atasan_awal_nip ? ` · NIP: ${req.atasan_awal_nip}` : ""}
                    </div>
                    <div className="kp4-helper">{req.atasan_awal_unit || "-"}</div>
                  </div>

                  <div
                    className={`kp4-kv-box${req.atasan_baru_nama ? " is-highlight" : ""}`}
                  >
                    <div className="kp4-kv-label">Atasan Baru Usulan Pengusul</div>
                    {req.atasan_baru_nama ? (
                      <>
                        <div className="kp4-kv-value">{req.atasan_baru_nama}</div>
                        <div className="kp4-helper" style={{ marginTop: 2 }}>
                          {req.atasan_baru_tutam || req.atasan_baru_jabatan || "-"}
                          {req.atasan_baru_nip ? ` · NIP: ${req.atasan_baru_nip}` : ""}
                        </div>
                        <div className="kp4-helper">{req.atasan_baru_unit || "-"}</div>
                      </>
                    ) : (
                      <div className="kp4-helper" style={{ marginTop: 4 }}>
                        {req.status === "edit_permitted"
                          ? "Izin aktif — menunggu pengusul memilih nama Atasan Langsung baru."
                          : "Belum dipilih (menunggu persetujuan izin tahap 1)."}
                      </div>
                    )}
                  </div>
                </div>

                <div className="kp4-atasan-req-meta">
                  <span>
                    <Clock size={12} style={{ display: "inline", verticalAlign: "-2px", marginRight: 4 }} />
                    Diajukan: {formatIdDateTime(req.requested_at)}
                  </span>
                  {req.permission_decided_at ? (
                    <span>
                      Izin oleh <strong>{req.permission_decided_by_nama || "Admin"}</strong> (
                      {formatIdDateTime(req.permission_decided_at)})
                    </span>
                  ) : null}
                  {req.final_decided_at ? (
                    <span>
                      Validasi akhir oleh <strong>{req.final_decided_by_nama || "Admin"}</strong> (
                      {formatIdDateTime(req.final_decided_at)})
                    </span>
                  ) : null}
                </div>

                {req.catatan_admin && !awaitingStage1 && !awaitingStage2 ? (
                  <div className="kp4-helper">
                    <strong>Catatan Admin:</strong> {req.catatan_admin}
                  </div>
                ) : null}

                {awaitingStage1 || awaitingStage2 ? (
                  <div className="kp4-atasan-req-action-row">
                    <input
                      type="text"
                      maxLength={400}
                      className="kp4-input"
                      style={{ flex: "1 1 240px" }}
                      placeholder="Catatan Admin (opsional, misalnya alasan persetujuan/penolakan)..."
                      value={notesById[item.pengajuan_id] || ""}
                      onChange={(e) =>
                        setNotesById((prev) => ({
                          ...prev,
                          [item.pengajuan_id]: e.target.value,
                        }))
                      }
                      disabled={isItemBusy || migrationPending}
                      aria-label={`Catatan admin untuk ${item.nama_lengkap}`}
                    />
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {awaitingStage1 ? (
                        <>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            disabled={isItemBusy || migrationPending}
                            onClick={() =>
                              void handleDecision(item.pengajuan_id, "approve_permission")
                            }
                          >
                            {busyKey === `${item.pengajuan_id}:approve_permission` ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <CheckCircle2 size={13} />
                            )}
                            <span>Setujui Izin</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-danger"
                            disabled={isItemBusy || migrationPending}
                            onClick={() =>
                              void handleDecision(item.pengajuan_id, "reject_permission")
                            }
                          >
                            {busyKey === `${item.pengajuan_id}:reject_permission` ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <XCircle size={13} />
                            )}
                            <span>Tolak Izin</span>
                          </button>
                        </>
                      ) : null}

                      {awaitingStage2 ? (
                        <>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-success"
                            disabled={isItemBusy || migrationPending}
                            onClick={() =>
                              void handleDecision(item.pengajuan_id, "approve_change")
                            }
                          >
                            {busyKey === `${item.pengajuan_id}:approve_change` ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <UserCheck size={13} />
                            )}
                            <span>Setujui Atasan Baru</span>
                          </button>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-danger"
                            disabled={isItemBusy || migrationPending}
                            onClick={() =>
                              void handleDecision(item.pengajuan_id, "reject_change")
                            }
                          >
                            {busyKey === `${item.pengajuan_id}:reject_change` ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <XCircle size={13} />
                            )}
                            <span>Tolak</span>
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
