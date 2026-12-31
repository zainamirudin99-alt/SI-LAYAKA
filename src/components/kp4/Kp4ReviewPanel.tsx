"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { KP4_STATUS_META, KP4_STATUSES } from "@/lib/kp4/constants";
import { Kp4SignaturePad, type Kp4SignatureResult } from "./Kp4SignaturePad";
import { Kp4DocumentPreviewModal } from "./Kp4DocumentPreviewModal";
import { formatIdDateTime, getStatusBadgeStyle, kp4FetchJson, kp4Notify } from "./kp4-client";

interface ReviewItem {
  id: string;
  tahun: number;
  nip: string;
  nama_lengkap: string;
  jns_kel: string | null;
  status_kepegawaian: string | null;
  kategori_template: "PNS" | "PTU";
  pangkat: string | null;
  golongan: string | null;
  jabatan: string | null;
  unit_es_ii: string | null;
  unit_es_iii: string | null;
  unit_es_iv: string | null;
  link_kp4_lama: string;
  perempuan_tanggung_suami_ortu: boolean | null;
  link_cortex_pajak: string | null;
  ada_perubahan_data: boolean;
  dokumen_pendukung: Record<string, string>;
  data_tambahan: Record<string, unknown>;
  atasan_nip: string | null;
  atasan_nama: string | null;
  atasan_jabatan: string | null;
  status: string;
  catatan_perbaikan: string | null;
  dokumen_docx_path?: string | null;
  dokumen_pdf_path?: string | null;
  dokumen_gdocs_url?: string | null;
  dokumen_sha256?: string | null;
  dokumen_generated_at?: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at?: string | null;
  canActAsAtasan: boolean;
}

interface SignatureRow {
  id: string;
  signer_role: "pengusul" | "atasan";
  signer_nama: string;
  signer_nip: string;
  signature_data_url: string;
  signed_at: string;
}

export function Kp4ReviewPanel({
  isAdmin,
  onReviewed,
}: {
  isAdmin: boolean;
  onReviewed?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [years, setYears] = useState<number[]>([new Date().getFullYear()]);

  // Filter & Sort state
  const [searchQ, setSearchQ] = useState("");
  const [filterTahun, setFilterTahun] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [adminScope, setAdminScope] = useState<"assigned" | "all">("assigned");

  // Detail review modal state
  const [selected, setSelected] = useState<ReviewItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailSigs, setDetailSigs] = useState<SignatureRow[]>([]);
  const [reviewAction, setReviewAction] = useState<"approve" | "return" | null>(null);
  const [atasanSig, setAtasanSig] = useState<Kp4SignatureResult | null>(null);
  const [returnNote, setReturnNote] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewCacheKey, setPreviewCacheKey] = useState<string>("");

  const loadList = useCallback(async (showSpinner = false, signal?: AbortSignal) => {
    if (showSpinner) setLoading(true);
    const params = new URLSearchParams();
    if (searchQ.trim()) params.set("q", searchQ.trim());
    if (filterTahun) params.set("tahun", filterTahun);
    if (filterStatus) params.set("status", filterStatus);
    params.set("sort", sortDir);
    if (isAdmin && adminScope === "all") params.set("scope", "all");

    const res = await kp4FetchJson<{
      items?: ReviewItem[];
      availableYears?: number[];
    }>(`/api/kp4/review?${params.toString()}`, signal ? { signal } : undefined);

    if (signal?.aborted) return;
    setLoading(false);
    if (!res.ok) {
      setError(res.data.message || "Gagal memuat daftar review KP4.");
      return;
    }
    setError(null);
    setItems(res.data.items || []);
    if (Array.isArray(res.data.availableYears) && res.data.availableYears.length > 0) {
      setYears(res.data.availableYears);
    }
  }, [searchQ, filterTahun, filterStatus, sortDir, isAdmin, adminScope]);

  useEffect(() => {
    const controller = new AbortController();
    const delayMs = searchQ.trim() ? 250 : 0;
    const timer = window.setTimeout(() => {
      void loadList(false, controller.signal);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadList, searchQ]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !processing) setSelected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, processing]);

  const openReviewDetail = async (item: ReviewItem) => {
    setSelected(item);
    setReviewAction(null);
    setAtasanSig(null);
    setReturnNote("");
    setActionError(null);
    setDetailSigs([]);
    setDetailLoading(true);

    const res = await kp4FetchJson<{ signatures?: SignatureRow[] }>(
      `/api/kp4/pengajuan/${encodeURIComponent(item.id)}`
    );
    setDetailLoading(false);
    if (res.ok && Array.isArray(res.data.signatures)) {
      setDetailSigs(res.data.signatures);
    }
  };

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !processing && !previewDocId) {
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, processing, previewDocId]);

  const handleApproveAndSign = async () => {
    if (!selected || processing) return;
    if (!atasanSig?.dataUrl) {
      const msg = "Bubuhkan tanda tangan digital atasan terlebih dahulu.";
      setActionError(msg);
      kp4Notify("error", msg);
      return;
    }
    setActionError(null);
    setProcessing(true);
    try {
      const res = await kp4FetchJson(
        `/api/kp4/pengajuan/${encodeURIComponent(selected.id)}/review`,
        {
          method: "POST",
          timeoutMs: 45000,
          body: JSON.stringify({
            action: "approve_and_sign",
            signature_data_url: atasanSig.dataUrl,
            ink_color: atasanSig.inkColor,
            stroke_width: atasanSig.strokeWidth,
          }),
        }
      );

      if (!res.ok) {
        const msg = res.data.message || "Gagal menyetujui dan menandatangani KP4.";
        setActionError(msg);
        kp4Notify("error", msg);
        return;
      }

      kp4Notify(
        "success",
        res.data.message || "Pengajuan KP4 disetujui dan dokumen final telah dibuat."
      );
      setPreviewCacheKey(String(Date.now()));
      setSelected(null);
      void loadList();
      onReviewed?.();
    } finally {
      setProcessing(false);
    }
  };

  const handleReturnRevision = async () => {
    if (!selected || processing) return;
    if (returnNote.trim().length < 5) {
      const msg = "Catatan perbaikan wajib diisi minimal 5 karakter.";
      setActionError(msg);
      kp4Notify("error", msg);
      return;
    }
    setActionError(null);
    setProcessing(true);
    try {
      const res = await kp4FetchJson(
        `/api/kp4/pengajuan/${encodeURIComponent(selected.id)}/review`,
        {
          method: "POST",
          timeoutMs: 30000,
          body: JSON.stringify({
            action: "return_for_revision",
            catatan: returnNote.trim(),
          }),
        }
      );

      if (!res.ok) {
        const msg = res.data.message || "Gagal mengembalikan pengajuan KP4.";
        setActionError(msg);
        kp4Notify("error", msg);
        return;
      }

      kp4Notify(
        "success",
        res.data.message || "Pengajuan dikembalikan kepada pengusul untuk perbaikan."
      );
      setSelected(null);
      void loadList();
      onReviewed?.();
    } finally {
      setProcessing(false);
    }
  };

  const handleMarkCompleted = async (id: string) => {
    if (processing) return;
    setActionError(null);
    setProcessing(true);
    try {
      const res = await kp4FetchJson(`/api/kp4/pengajuan/${encodeURIComponent(id)}/review`, {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({ action: "mark_completed" }),
      });
      if (!res.ok) {
        const msg = res.data.message || "Gagal menandai selesai.";
        setActionError(msg);
        kp4Notify("error", msg);
        return;
      }
      kp4Notify("success", res.data.message || "Pengajuan ditandai Selesai.");
      setSelected(null);
      void loadList();
      onReviewed?.();
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <section className="kp4-card">
        <div className="kp4-card-head">
          <div>
            <h3 className="kp4-card-title">
              <ClipboardCheck size={18} />
              <span>Daftar Pengajuan KP4 untuk Review Atasan</span>
            </h3>
            <p className="kp4-card-desc">
              Menampilkan pengajuan KP4 bawahan yang menjadi tanggung jawab penandatanganan Anda.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {isAdmin ? (
              <select
                className="kp4-select"
                style={{ width: "auto" }}
                value={adminScope}
                onChange={(e) => setAdminScope(e.target.value as "assigned" | "all")}
                aria-label="Cakupan Tampilan Review"
              >
                <option value="assigned">Tugas Review Saya</option>
                <option value="all">Pantau Semua Pengajuan (Admin)</option>
              </select>
            ) : null}
            <button type="button" className="kp4-btn kp4-btn-sm" onClick={() => void loadList()}>
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="kp4-filter-bar" style={{ marginBottom: 16 }}>
          <div style={{ position: "relative", flex: "1 1 220px", minWidth: 200 }}>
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
              style={{ width: "100%", paddingLeft: 34 }}
              placeholder="Cari Nama Pengusul atau NIP..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>

          <select
            className="kp4-select"
            value={filterTahun}
            onChange={(e) => setFilterTahun(e.target.value)}
            aria-label="Filter Tahun"
          >
            <option value="">Semua Tahun</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                Tahun {y}
              </option>
            ))}
          </select>

          <select
            className="kp4-select"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter Status"
          >
            <option value="">Semua Status</option>
            {KP4_STATUSES.filter((s) => s !== "draft").map((s) => (
              <option key={s} value={s}>
                {KP4_STATUS_META[s].label}
              </option>
            ))}
          </select>

          <select
            className="kp4-select"
            value={sortDir}
            onChange={(e) => setSortDir(e.target.value as "desc" | "asc")}
            aria-label="Urutan Tanggal Pengajuan"
          >
            <option value="desc">Terbaru Diajukan</option>
            <option value="asc">Terlama Diajukan</option>
          </select>
        </div>

        {loading ? (
          <div style={{ padding: 36, textAlign: "center", color: "var(--text-muted)" }}>
            <Loader2 size={22} className="animate-spin" style={{ margin: "0 auto 8px" }} />
            <div>Memuat daftar pengajuan KP4...</div>
          </div>
        ) : error ? (
          <div className="kp4-alert kp4-alert-danger">{error}</div>
        ) : (
          <div className="kp4-table-wrap">
            <table className="kp4-table">
              <thead>
                <tr>
                  <th>Nama Pengusul</th>
                  <th>NIP</th>
                  <th>Jabatan</th>
                  <th>Unit Kerja</th>
                  <th>Tanggal Pengajuan</th>
                  <th>Status</th>
                  <th>Aksi Review</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--text-muted)" }}>
                      Tidak ada pengajuan KP4 yang sesuai dengan filter saat ini.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const st = getStatusBadgeStyle(item.status);
                    return (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.nama_lengkap}</strong>
                          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            Tahun {item.tahun} · {item.kategori_template === "PNS" ? "PNS" : "PTU"}
                          </div>
                        </td>
                        <td style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>{item.nip}</td>
                        <td>{item.jabatan || "-"}</td>
                        <td>{item.unit_es_ii || "-"}</td>
                        <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                          {formatIdDateTime(item.submitted_at || item.created_at)}
                        </td>
                        <td>
                          <span className={st.className}>
                            {st.shortLabel}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="kp4-btn kp4-btn-sm kp4-btn-primary"
                            onClick={() => void openReviewDetail(item)}
                          >
                            <ClipboardCheck size={14} />
                            <span>{item.canActAsAtasan ? "Review & TTD" : "Detail"}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal Detail Review & Tanda Tangan Atasan */}
      {selected ? (
        <div
          className="kp4-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Detail Review KP4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !processing) setSelected(null);
          }}
        >
          <div className="kp4-modal-card">
            <div className="kp4-modal-head">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                  Review Pengajuan KP4 — {selected.nama_lengkap}
                </h3>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                  NIP {selected.nip} &bull; {selected.unit_es_ii || "-"} &bull; Tahun{" "}
                  {selected.tahun}
                </div>
              </div>
              <button
                type="button"
                className="kp4-btn kp4-btn-sm"
                onClick={() => setSelected(null)}
                disabled={processing}
                aria-label="Tutup modal review KP4"
              >
                <X size={16} />
              </button>
            </div>

            <div className="kp4-modal-body" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* Identitas Pengusul */}
              <div className="kp4-profile-grid">
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Nama / NIP</div>
                  <div className="kp4-kv-value">
                    {selected.nama_lengkap} ({selected.nip})
                  </div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">NIK (e-KTP)</div>
                  <div className="kp4-kv-value" style={{ fontFamily: "var(--font-mono)" }}>
                    {selected.data_tambahan?.nik ? String(selected.data_tambahan.nik) : "-"}
                  </div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Jabatan / Pangkat</div>
                  <div className="kp4-kv-value">
                    {selected.jabatan || "-"} · {[selected.pangkat, selected.golongan].filter(Boolean).join(" / ") || "-"}
                  </div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Status Perubahan Data</div>
                  <div className="kp4-kv-value">
                    {selected.ada_perubahan_data ? "Ada Perubahan Data" : "Tidak Ada Perubahan"}
                  </div>
                </div>
                <div className="kp4-kv-box">
                  <div className="kp4-kv-label">Atasan Penandatangan</div>
                  <div className="kp4-kv-value">
                    {selected.atasan_nama || "-"} ({selected.atasan_jabatan || "-"})
                  </div>
                </div>
              </div>

              {/* Tautan Dokumen Google Drive Pendukung */}
              <div>
                <h4 style={{ margin: "0 0 8px", fontSize: 13.5, fontWeight: 700 }}>
                  Tautan Dokumen Pendukung (Google Drive)
                </h4>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {[
                    ["KP4 Lama", selected.link_kp4_lama],
                    ["Profil Cortex / Pajak", selected.link_cortex_pajak],
                    ["KTP", selected.dokumen_pendukung?.ktp_url],
                    ["Kartu Keluarga", selected.dokumen_pendukung?.kk_url],
                    ["Buku Nikah", selected.dokumen_pendukung?.buku_nikah_url],
                    ["Surat Cerai", selected.dokumen_pendukung?.surat_cerai_url],
                    ["Akta Kelahiran", selected.dokumen_pendukung?.akta_kelahiran_url],
                    ["Akta Kematian", selected.dokumen_pendukung?.akta_kematian_url],
                    ["KP4 Hardfile (TTD Basah)", selected.dokumen_pendukung?.hardfile_signed_url],
                    ["NIK (Arsip Lama)", selected.dokumen_pendukung?.nik_url],
                  ]
                    .filter(([, url]) => Boolean(url))
                    .map(([label, url]) => (
                      <a
                        key={String(label)}
                        href={String(url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="kp4-btn kp4-btn-sm"
                      >
                        <ExternalLink size={13} />
                        <span>{label}</span>
                      </a>
                    ))}
                  <button
                    type="button"
                    className="kp4-btn kp4-btn-sm kp4-btn-primary"
                    disabled={
                      !Boolean(
                        selected.dokumen_generated_at ||
                          selected.dokumen_docx_path ||
                          selected.dokumen_gdocs_url ||
                          selected.dokumen_sha256 ||
                          selected.status !== "draft"
                      )
                    }
                    title={
                      selected.dokumen_generated_at ||
                      selected.dokumen_docx_path ||
                      selected.dokumen_gdocs_url ||
                      selected.dokumen_sha256 ||
                      selected.status !== "draft"
                        ? "Buka preview dokumen KP4 hasil generate"
                        : "Dokumen KP4 belum digenerate"
                    }
                    onClick={() => {
                      setPreviewCacheKey(
                        selected.dokumen_generated_at || selected.updated_at || String(Date.now())
                      );
                      setPreviewDocId(selected.id);
                    }}
                  >
                    <Eye size={13} />
                    <span>Preview Dokumen KP4</span>
                  </button>
                </div>
              </div>

              {/* Tanda Tangan Pengusul */}
              <div>
                <h4 style={{ margin: "0 0 8px", fontSize: 13.5, fontWeight: 700 }}>
                  Tanda Tangan Pengusul
                </h4>
                {detailLoading ? (
                  <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                    Memuat tanda tangan...
                  </div>
                ) : (
                  (() => {
                    const pSig = detailSigs.find((s) => s.signer_role === "pengusul");
                    if (!pSig) {
                      return (
                        <div className="kp4-alert kp4-alert-warning">
                          Tanda tangan pengusul belum tersedia.
                        </div>
                      );
                    }
                    return (
                      <div className="kp4-sig-preview-box">
                        <img src={pSig.signature_data_url} alt="Tanda Tangan Pengusul" />
                        <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", marginTop: 4 }}>
                          {pSig.signer_nama} (NIP {pSig.signer_nip})
                        </div>
                        <div style={{ fontSize: 11, color: "#475569" }}>
                          Ditandatangani pada {formatIdDateTime(pSig.signed_at)}
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>

              {/* Aksi Review khusus Atasan yang Ditentukan Sistem */}
              {selected.canActAsAtasan ? (
                <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
                    <button
                      type="button"
                      className={`kp4-btn ${
                        reviewAction === "approve" ? "kp4-btn-success" : ""
                      }`}
                      disabled={processing}
                      onClick={() => {
                        setActionError(null);
                        setReviewAction("approve");
                      }}
                    >
                      <CheckCircle2 size={15} />
                      <span>Setujui dan Tandatangani</span>
                    </button>
                    <button
                      type="button"
                      className={`kp4-btn ${
                        reviewAction === "return" ? "kp4-btn-danger" : ""
                      }`}
                      disabled={processing}
                      onClick={() => {
                        setActionError(null);
                        setReviewAction("return");
                      }}
                    >
                      <RotateCcw size={15} />
                      <span>Kembalikan untuk Perbaikan</span>
                    </button>
                  </div>

                  {actionError ? (
                    <div
                      className="kp4-alert kp4-alert-danger"
                      role="alert"
                      style={{ marginBottom: 12 }}
                    >
                      <span>{actionError}</span>
                    </div>
                  ) : null}

                  {reviewAction === "approve" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      <Kp4SignaturePad
                        signerLabel="Atasan Penandatangan"
                        signerName={selected.atasan_nama || "Atasan Langsung"}
                        signerNip={selected.atasan_nip || "-"}
                        onChange={(sig) => {
                          setActionError(null);
                          setAtasanSig(sig);
                        }}
                        disabled={processing}
                      />
                      <button
                        type="button"
                        className="kp4-btn kp4-btn-success"
                        disabled={processing || !atasanSig?.dataUrl}
                        onClick={() => void handleApproveAndSign()}
                      >
                        {processing ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <CheckCircle2 size={15} />
                        )}
                        <span>
                          {processing
                            ? "Menyimpan TTD & menyusun dokumen final..."
                            : "Konfirmasi Setujui, Tandatangani & Hasilkan Dokumen Final"}
                        </span>
                      </button>
                    </div>
                  ) : null}

                  {reviewAction === "return" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <label className="kp4-label" htmlFor="kp4ReturnNote">
                        Catatan Perbaikan untuk Pengusul <span className="kp4-badge-req">Wajib</span>
                      </label>
                      <textarea
                        id="kp4ReturnNote"
                        rows={3}
                        className="kp4-textarea"
                        placeholder="Jelaskan dokumen atau data yang perlu diperbaiki oleh pengusul..."
                        value={returnNote}
                        onChange={(e) => setReturnNote(e.target.value)}
                      />
                      <button
                        type="button"
                        className="kp4-btn kp4-btn-danger"
                        disabled={processing || returnNote.trim().length < 5}
                        onClick={() => void handleReturnRevision()}
                      >
                        {processing ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <RotateCcw size={15} />
                        )}
                        <span>Kirim Pengembalian untuk Perbaikan</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : selected.status === "disetujui" ? (
                <div className="kp4-alert kp4-alert-success" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <span>Pengajuan telah disetujui dan dokumen final sudah tersedia.</span>
                  <button
                    type="button"
                    className="kp4-btn kp4-btn-sm kp4-btn-success"
                    disabled={processing}
                    onClick={() => void handleMarkCompleted(selected.id)}
                  >
                    Tandai Selesai
                  </button>
                </div>
              ) : null}
            </div>

            <div className="kp4-modal-foot">
              <button
                type="button"
                className="kp4-btn"
                disabled={processing}
                onClick={() => setSelected(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Kp4DocumentPreviewModal
        pengajuanId={previewDocId}
        cacheKey={previewCacheKey}
        onClose={() => setPreviewDocId(null)}
      />
    </div>
  );
}
