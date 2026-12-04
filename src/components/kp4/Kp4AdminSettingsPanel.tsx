"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  FilePlus2,
  History,
  Loader2,
  RefreshCw,
  Shield,
  Upload,
} from "lucide-react";
import type { Kp4RoleToggleState } from "@/lib/kp4/auth";
import { formatIdDateTime, kp4FetchJson, kp4Notify } from "./kp4-client";

interface TemplateRow {
  id: string;
  kategori: "PNS" | "PTU";
  nama: string;
  tipe: "builtin" | "docx" | "gdocs";
  file_id: string | null;
  storage_path: string | null;
  is_active: boolean;
  updated_by_nama: string | null;
  updated_at: string;
}

interface ActivityRow {
  id: string;
  event_type: string;
  actor_nip: string | null;
  actor_nama: string | null;
  actor_role: string | null;
  summary: string | null;
  created_at: string;
}

export function Kp4AdminSettingsPanel({
  onAccessChanged,
}: {
  onAccessChanged?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [toggles, setToggles] = useState<{
    user: Kp4RoleToggleState;
    normal: Kp4RoleToggleState;
  } | null>(null);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [history, setHistory] = useState<ActivityRow[]>([]);
  const [savingRole, setSavingRole] = useState<"user" | "normal" | null>(null);

  // Form tambah template baru
  const [tplKategori, setTplKategori] = useState<"PNS" | "PTU">("PNS");
  const [tplNama, setTplNama] = useState("");
  const [tplTipe, setTplTipe] = useState<"gdocs" | "docx">("gdocs");
  const [tplGdocsUrl, setTplGdocsUrl] = useState("");
  const [tplDocxBase64, setTplDocxBase64] = useState("");
  const [tplDocxFilename, setTplDocxFilename] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);

  const loadAll = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    const [settingsRes, templatesRes] = await Promise.all([
      kp4FetchJson<{
        migrationPending?: boolean;
        toggles?: { user: Kp4RoleToggleState; normal: Kp4RoleToggleState };
        history?: ActivityRow[];
      }>("/api/kp4/settings"),
      kp4FetchJson<{ templates?: TemplateRow[]; migrationPending?: boolean }>(
        "/api/kp4/templates"
      ),
    ]);

    setLoading(false);
    if (!settingsRes.ok) {
      setError(settingsRes.data.message || "Gagal memuat pengaturan admin KP4.");
      return;
    }
    setError(null);

    setMigrationPending(Boolean(settingsRes.data.migrationPending || templatesRes.data.migrationPending));
    if (settingsRes.data.toggles) setToggles(settingsRes.data.toggles);
    if (Array.isArray(settingsRes.data.history)) setHistory(settingsRes.data.history);
    if (templatesRes.ok && Array.isArray(templatesRes.data.templates)) {
      setTemplates(templatesRes.data.templates);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const handleToggle = async (roleKey: "user" | "normal", nextEnabled: boolean) => {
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
    void loadAll();
  };

  const handleDocxFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setTplDocxBase64("");
      setTplDocxFilename("");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".docx")) {
      kp4Notify("error", "Berkas harus berekstensi .docx");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      kp4Notify("error", "Ukuran maksimal berkas template adalah 4 MB.");
      return;
    }
    setTplDocxFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setTplDocxBase64(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsDataURL(file);
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplNama.trim()) {
      kp4Notify("error", "Nama template wajib diisi.");
      return;
    }
    setSavingTemplate(true);
    const res = await kp4FetchJson("/api/kp4/templates", {
      method: "POST",
      body: JSON.stringify({
        kategori: tplKategori,
        nama: tplNama.trim(),
        tipe: tplTipe,
        gdocs_url: tplTipe === "gdocs" ? tplGdocsUrl.trim() : undefined,
        docx_base64: tplTipe === "docx" ? tplDocxBase64 : undefined,
        set_active: true,
      }),
    });
    setSavingTemplate(false);

    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal menambahkan template KP4.");
      return;
    }

    kp4Notify("success", res.data.message || "Template KP4 berhasil ditambahkan dan diaktifkan.");
    setTplNama("");
    setTplGdocsUrl("");
    setTplDocxBase64("");
    setTplDocxFilename("");
    void loadAll();
  };

  const handleActivateTemplate = async (id: string) => {
    setActivatingId(id);
    const res = await kp4FetchJson("/api/kp4/templates", {
      method: "PUT",
      body: JSON.stringify({ id }),
    });
    setActivatingId(null);
    if (!res.ok) {
      kp4Notify("error", res.data.message || "Gagal mengaktifkan template.");
      return;
    }
    kp4Notify("success", res.data.message || "Template berhasil diaktifkan.");
    void loadAll();
  };

  if (loading) {
    return (
      <div className="kp4-card" style={{ textAlign: "center", padding: 36 }}>
        <Loader2 size={24} className="animate-spin" style={{ margin: "0 auto 8px" }} />
        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
          Memuat Pengaturan Admin KP4...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="kp4-alert kp4-alert-danger">
        <div>
          <strong>Gagal Memuat Pengaturan:</strong> {error}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {migrationPending ? (
        <div className="kp4-alert kp4-alert-warning">
          <div>
            <strong>Migrasi Database KP4 Belum Dijalankan:</strong> Jalankan berkas{" "}
            <code>supabase/migrations/20261204000001_kp4_module.sql</code> pada Supabase SQL Editor
            agar pengaturan toggle dan pengajuan KP4 tersimpan permanen.
          </div>
        </div>
      ) : null}

      {/* 1. Kontrol Akses Role User & Akun Normal */}
      <section className="kp4-card">
        <div className="kp4-card-head">
          <div>
            <h3 className="kp4-card-title">
              <Shield size={18} />
              <span>Kontrol Akses Menu KP4</span>
            </h3>
            <p className="kp4-card-desc">
              Aktifkan atau nonaktifkan akses pengajuan KP4 bagi Role User dan Akun Normal.
              Pengaturan tersimpan di Supabase serta ditegakkan di frontend dan backend API. Akses
              Admin dan Super Admin selalu aktif dan tidak terpengaruh toggle ini.
            </p>
          </div>
          <button type="button" className="kp4-btn kp4-btn-sm" onClick={() => void loadAll()}>
            <RefreshCw size={14} />
            <span>Segarkan</span>
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
          {(["user", "normal"] as const).map((key) => {
            const state = toggles?.[key];
            const enabled = Boolean(state?.enabled);
            const busy = savingRole === key;
            const title = key === "user" ? "Role User (Operator / Unit)" : "Akun Normal (Pegawai)";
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
                    <strong>{state?.updated_by_nama || state?.updated_by_nip || "Default Sistem"}</strong>{" "}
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
                  onClick={() => void handleToggle(key, !enabled)}
                >
                  <span className="kp4-switch-knob" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. Manajemen Template KP4 (PNS vs Pegawai Tetap Undip) */}
      <section className="kp4-card">
        <div className="kp4-card-head">
          <div>
            <h3 className="kp4-card-title">
              <FilePlus2 size={18} />
              <span>Konfigurasi Template KP4 (PNS &amp; Pegawai Tetap Undip)</span>
            </h3>
            <p className="kp4-card-desc">
              Sistem otomatis memilih template sesuai status kepegawaian pada Data Utama agar
              template PNS tidak pernah tertukar dengan Pegawai Tetap Undip. Placeholder didukung:{" "}
              <code>{"{{nama_lengkap}}"}</code>, <code>{"{{nip}}"}</code>, <code>{"{{nik}}"}</code>,{" "}
              <code>{"{{ttd_pengusul}}"}</code>, <code>{"{{ttd_atasan}}"}</code>, dst.
            </p>
          </div>
        </div>

        <div className="kp4-table-wrap" style={{ marginBottom: 18 }}>
          <table className="kp4-table">
            <thead>
              <tr>
                <th>Kategori</th>
                <th>Nama Template</th>
                <th>Format</th>
                <th>Status</th>
                <th>Diperbarui</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {templates.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)" }}>
                    Template bawaan resmi PNS &amp; Pegawai Tetap Undip digunakan secara otomatis.
                  </td>
                </tr>
              ) : (
                templates.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.kategori === "PNS" ? "PNS" : "Pegawai Tetap Undip"}</strong>
                    </td>
                    <td>{t.nama}</td>
                    <td style={{ textTransform: "uppercase", fontWeight: 700, fontSize: 12 }}>
                      {t.tipe}
                    </td>
                    <td>
                      {t.is_active ? (
                        <span
                          className="kp4-status-badge"
                          style={{ background: "rgba(16,185,129,0.16)", color: "#059669" }}
                        >
                          <CheckCircle2 size={13} /> Aktif
                        </span>
                      ) : (
                        <span className="kp4-badge-opt">Cadangan</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      {t.updated_by_nama || "Sistem"} · {formatIdDateTime(t.updated_at)}
                    </td>
                    <td>
                      {t.is_active ? (
                        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Digunakan</span>
                      ) : (
                        <button
                          type="button"
                          className="kp4-btn kp4-btn-sm kp4-btn-primary"
                          disabled={activatingId === t.id}
                          onClick={() => void handleActivateTemplate(t.id)}
                        >
                          {activatingId === t.id ? "Mengaktifkan..." : "Aktifkan"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleCreateTemplate} className="kp4-form-grid">
          <div className="kp4-field">
            <label className="kp4-label" htmlFor="kp4TplKategori">
              Kategori Pegawai <span className="kp4-badge-req">Wajib</span>
            </label>
            <select
              id="kp4TplKategori"
              className="kp4-select"
              value={tplKategori}
              onChange={(e) => setTplKategori(e.target.value as "PNS" | "PTU")}
            >
              <option value="PNS">PNS (Pegawai Negeri Sipil)</option>
              <option value="PTU">Pegawai Tetap Undip (Non-ASN)</option>
            </select>
          </div>

          <div className="kp4-field">
            <label className="kp4-label" htmlFor="kp4TplTipe">
              Format Template <span className="kp4-badge-req">Wajib</span>
            </label>
            <select
              id="kp4TplTipe"
              className="kp4-select"
              value={tplTipe}
              onChange={(e) => setTplTipe(e.target.value as "gdocs" | "docx")}
            >
              <option value="gdocs">Google Docs (Link / File ID)</option>
              <option value="docx">Microsoft Word (.docx Upload)</option>
            </select>
          </div>

          <div className="kp4-field">
            <label className="kp4-label" htmlFor="kp4TplNama">
              Nama Template <span className="kp4-badge-req">Wajib</span>
            </label>
            <input
              id="kp4TplNama"
              type="text"
              className="kp4-input"
              placeholder="Contoh: Template Resmi KP4 PNS UNDIP 2026"
              value={tplNama}
              onChange={(e) => setTplNama(e.target.value)}
              required
            />
          </div>

          {tplTipe === "gdocs" ? (
            <div className="kp4-field">
              <label className="kp4-label" htmlFor="kp4TplGdocs">
                Link atau File ID Google Docs <span className="kp4-badge-req">Wajib</span>
              </label>
              <input
                id="kp4TplGdocs"
                type="text"
                className="kp4-input"
                placeholder="https://docs.google.com/document/d/.../edit"
                value={tplGdocsUrl}
                onChange={(e) => setTplGdocsUrl(e.target.value)}
                required
              />
            </div>
          ) : (
            <div className="kp4-field">
              <label className="kp4-label" htmlFor="kp4TplDocx">
                Unggah Berkas .docx (Maks. 4 MB) <span className="kp4-badge-req">Wajib</span>
              </label>
              <input
                id="kp4TplDocx"
                type="file"
                accept=".docx"
                className="kp4-input"
                onChange={handleDocxFilePick}
                required
              />
              {tplDocxFilename ? (
                <p className="kp4-helper">Berkas siap diunggah: {tplDocxFilename}</p>
              ) : null}
            </div>
          )}

          <div className="kp4-field kp4-field-full" style={{ alignItems: "flex-start" }}>
            <button
              type="submit"
              className="kp4-btn kp4-btn-primary"
              disabled={savingTemplate || migrationPending}
            >
              {savingTemplate ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
              <span>Simpan &amp; Aktifkan Template</span>
            </button>
          </div>
        </form>
      </section>

      {/* 3. Riwayat Perubahan Pengaturan */}
      <section className="kp4-card">
        <div className="kp4-card-head">
          <h3 className="kp4-card-title">
            <History size={18} />
            <span>Riwayat Perubahan Pengaturan &amp; Template</span>
          </h3>
        </div>
        <div className="kp4-table-wrap">
          <table className="kp4-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Administrator</th>
                <th>Peran</th>
                <th>Aktivitas</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center", color: "var(--text-muted)" }}>
                    Belum ada riwayat perubahan tercatat.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                      {formatIdDateTime(h.created_at)}
                    </td>
                    <td>
                      <strong>{h.actor_nama || "-"}</strong>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {h.actor_nip || "-"}
                      </div>
                    </td>
                    <td style={{ textTransform: "uppercase", fontSize: 11.5, fontWeight: 700 }}>
                      {h.actor_role || "-"}
                    </td>
                    <td>{h.summary || h.event_type}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
