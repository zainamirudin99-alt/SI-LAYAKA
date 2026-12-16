"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Building2,
  Clock,
  Eye,
  EyeOff,
  FileSignature,
  HelpCircle,
  IdCard,
  Info,
  Lock,
  MapPin,
  ShieldCheck,
  TrendingUp,
  User,
  UserPlus,
} from "lucide-react";

interface LoginScreenProps {
  logosHtml: string;
  initialAuthenticated?: boolean;
  initialLoginRegisterEnabled?: boolean;
}

const StaticLogos = React.memo(
  function StaticLogos({ html }: { html: string }) {
    return <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: html }} />;
  },
  () => true
);

export function LoginScreen({
  logosHtml,
  initialAuthenticated = false,
  initialLoginRegisterEnabled = true,
}: LoginScreenProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [loginRegisterOverride, setLoginRegisterOverride] = useState<boolean | null>(null);
  const loginRegisterEnabled = loginRegisterOverride ?? initialLoginRegisterEnabled;

  const syncLoginConfig = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/auth/login-config", {
        method: "GET",
        cache: "no-store",
        signal,
      });
      if (!res.ok) return;
      const json = (await res.json()) as { loginRegisterEnabled?: boolean };
      if (typeof json.loginRegisterEnabled === "boolean") {
        setLoginRegisterOverride(json.loginRegisterEnabled);
      }
    } catch {
      // Abaikan gangguan jaringan sementara; pertahankan state SSR awal
    }
  }, []);

  useEffect(() => {
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === "boolean") {
        setLoginRegisterOverride(detail.enabled);
      }
    };
    const onRefresh = () => {
      void syncLoginConfig();
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) void syncLoginConfig();
    };
    window.addEventListener("silayaka:login-register-setting-changed", onChanged);
    window.addEventListener("silayaka:refresh-login-config", onRefresh);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("silayaka:login-register-setting-changed", onChanged);
      window.removeEventListener("silayaka:refresh-login-config", onRefresh);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [syncLoginConfig]);

  useEffect(() => {
    if (loginRegisterEnabled) return;
    const tabMasuk = document.getElementById("tab-masuk");
    const tabDaftar = document.getElementById("tab-daftar");
    const paneLogin = document.getElementById("pane-login");
    const paneRegister = document.getElementById("pane-register");
    const subtitle = document.getElementById("authSubtitle");
    const regErr = document.getElementById("registerError");
    if (tabMasuk) tabMasuk.classList.add("active");
    if (tabDaftar) tabDaftar.classList.remove("active");
    if (paneLogin) paneLogin.classList.add("active");
    if (paneRegister) paneRegister.classList.remove("active");
    if (regErr) regErr.style.display = "none";
    if (subtitle) {
      subtitle.textContent = "Silakan masuk menggunakan NIP/NPPU/NUPK dan password Anda";
    }
  }, [loginRegisterEnabled]);

  return (
    <div id="loginScreen" style={initialAuthenticated ? { display: "none" } : undefined}>
      <header className="login-topbar">
        <div className="brand-title flex items-center gap-2">
          <img
            id="loginBrandLogo"
            src="/logo-silayaka.png"
            alt="SILAYAKA Logo"
            width={26}
            height={26}
            fetchPriority="high"
            style={{ height: 26, width: "auto", objectFit: "contain" }}
          />
          <span>SI-LAYAKA Personnel</span>
        </div>
        <div className="login-topbar-actions">
          <button
            type="button"
            className="topbar-btn theme-toggle-btn"
            id="loginThemeToggleBtn"
            title="Ganti Tema (Light / Dark Mode)"
            aria-label="Ganti Tema (Light / Dark Mode)"
          >
            <span id="loginThemeBtnIcon" className="theme-btn-icon" style={{ fontSize: 18 }}>
              🌙
            </span>
          </button>
          <button
            type="button"
            className="topbar-btn"
            title="Bantuan"
            aria-label="Bantuan"
            onClick={() =>
              window.alert(
                "Jika Anda mengalami kendala login, silakan hubungi Administrator DOSDM Universitas Diponegoro."
              )
            }
          >
            <HelpCircle size={20} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="login-center-body">
        <div className="login-hero-container">
          {/* Panel Informasi Sistem */}
          <section className="login-info-panel" aria-label="Informasi SI-LAYAKA">
            <div className="info-panel-brand">
              <img
                src="/logo-silayaka.png"
                alt="SILAYAKA Logo"
                width={44}
                height={44}
                className="info-brand-logo"
              />
              <div className="info-brand-text">
                <span className="info-system-name">SI-LAYAKA</span>
                <span className="info-sub-name">Personnel Management System</span>
              </div>
            </div>

            <h1 className="info-hero-title">Sistem Layanan Administrasi Kepegawaian</h1>

            <div className="info-badges">
              <span className="info-badge">CEPAT</span>
              <span className="info-badge">MUDAH</span>
              <span className="info-badge">TERUKUR</span>
            </div>

            <p className="info-hero-desc">
              Sistem manajemen administrasi kepegawaian digital terpadu Direktorat Organisasi dan
              Sumber Daya Manusia (DOSDM) Universitas Diponegoro untuk efisiensi birokrasi,
              transparansi proses, dan akuntabilitas data kepegawaian.
            </p>

            <div className="info-features-list">
              <div className="info-feature-item">
                <div className="info-feature-icon" aria-hidden="true">
                  <TrendingUp size={20} strokeWidth={2} />
                </div>
                <div className="info-feature-content">
                  <div className="info-feature-title">Kenaikan Pangkat &amp; Angka Kredit</div>
                  <div className="info-feature-subtitle">
                    Skrining masa kerja otomatis, integrasi predikat SKP, dan penetapan angka
                    kredit terstruktur.
                  </div>
                </div>
              </div>

              <div className="info-feature-item">
                <div className="info-feature-icon" aria-hidden="true">
                  <FileSignature size={20} strokeWidth={2} />
                </div>
                <div className="info-feature-content">
                  <div className="info-feature-title">Layanan Kontrak &amp; Buat SK Terstruktur</div>
                  <div className="info-feature-subtitle">
                    Pengusulan perpanjangan, verifikasi berjenjang, hingga penerbitan SK digital
                    tersentralisasi.
                  </div>
                </div>
              </div>

              <div className="info-feature-item">
                <div className="info-feature-icon" aria-hidden="true">
                  <Clock size={20} strokeWidth={2} />
                </div>
                <div className="info-feature-content">
                  <div className="info-feature-title">Pelacakan Status &amp; Layanan Pensiun</div>
                  <div className="info-feature-subtitle">
                    Pembuatan DPCP, verifikasi usulan PMK/PG, serta pelacakan status berkas
                    real-time.
                  </div>
                </div>
              </div>
            </div>

            <div className="info-landmark-footer">
              <MapPin size={16} strokeWidth={2} aria-hidden="true" />
              <span>Art Center &amp; Civic Park — Universitas Diponegoro</span>
            </div>
          </section>

          {/* Kartu Login & Daftar Akun */}
          <div className="login-card">
            <div className="mecha-corner mecha-corner-tl" aria-hidden="true" />
            <div className="mecha-corner mecha-corner-br" aria-hidden="true" />

            <StaticLogos html={logosHtml} />

            <div style={{ textAlign: "center", marginBottom: 24 }}>
              <h1
                style={{
                  fontFamily: "var(--font-sora), 'Sora', sans-serif",
                  fontSize: 21,
                  fontWeight: 700,
                  margin: "0 0 6px 0",
                  color: "var(--text)",
                  letterSpacing: "-0.3px",
                  lineHeight: 1.3,
                }}
              >
                Sistem Layanan Administrasi Kepegawaian
              </h1>
              <p
                className="subtitle"
                id="authSubtitle"
                style={{ fontSize: 13.5, color: "var(--text-muted)", margin: 0 }}
              >
                Silakan masuk menggunakan NIP/NPPU/NUPK dan password Anda
              </p>
            </div>

            <div
              className="auth-switch"
              data-auth-group="auth"
              hidden={!loginRegisterEnabled}
              style={loginRegisterEnabled ? undefined : { display: "none" }}
            >
              <button
                type="button"
                className="auth-switch-btn active"
                data-auth-target="pane-login"
                id="tab-masuk"
              >
                MASUK
              </button>
              <button
                type="button"
                className="auth-switch-btn"
                data-auth-target="pane-register"
                id="tab-daftar"
                disabled={!loginRegisterEnabled}
                hidden={!loginRegisterEnabled}
              >
                DAFTAR AKUN
              </button>
            </div>

            <div className="error-box" id="loginError" role="alert" />
            <div className="error-box" id="registerError" role="alert" />

            {/* Pane Login */}
            <div className="auth-pane active" data-auth-group-pane="auth" id="pane-login">
              <form id="loginForm">
                <div className="field">
                  <label htmlFor="loginNip">NIP/NPPU/NUPK</label>
                  <div className="input-with-icon">
                    <span className="input-icon-left" aria-hidden="true">
                      <IdCard size={18} strokeWidth={2} />
                    </span>
                    <input
                      type="text"
                      id="loginNip"
                      autoComplete="username"
                      required
                      placeholder="19XXXXXXXXXXXXX"
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="loginPassword">PASSWORD</label>
                  <div className="input-with-icon">
                    <span className="input-icon-left" aria-hidden="true">
                      <Lock size={18} strokeWidth={2} />
                    </span>
                    <input
                      type={showPassword ? "text" : "password"}
                      id="loginPassword"
                      className="has-icon-right"
                      autoComplete="current-password"
                      aria-describedby="loginPasswordNote loginPasswordDefaultInfo"
                      required
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      className="input-icon-right-btn"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? (
                        <EyeOff size={18} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Eye size={18} strokeWidth={2} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <p id="loginPasswordNote" className="login-password-note">
                    Untuk PTU NON ASN, password login tidak perlu menginputkan{" "}
                    <code>&apos;H.7.&apos;</code> (berlaku untuk Pegawai Tetap Undip NON ASN &amp;
                    Calon Pegawai Tetap Undip NON ASN).
                  </p>
                  <div id="loginPasswordDefaultInfo" className="info-banner" style={{ marginTop: 8 }}>
                    <Info
                      size={16}
                      strokeWidth={2}
                      aria-hidden="true"
                      style={{ flexShrink: 0, marginTop: 2 }}
                    />
                    <span>Password default = 8 digit angka pertama dari NIP/NPPU/NUPK Anda.</span>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: 16,
                    marginBottom: 24,
                    fontSize: 13,
                  }}
                >
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      cursor: "pointer",
                      color: "var(--text-muted)",
                      fontWeight: 500,
                      textTransform: "none",
                      margin: 0,
                    }}
                  >
                    <input
                      type="checkbox"
                      id="rememberMe"
                      style={{
                        width: 16,
                        height: 16,
                        accentColor: "#0038b8",
                        cursor: "pointer",
                        margin: 0,
                      }}
                    />
                    <span>Ingat Saya (30 hari · lintas tab)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      window.alert(
                        "Password default sistem Anda adalah 8 digit angka pertama dari NIP/NPPU/NUPK Anda (untuk Pegawai Tetap Undip NON ASN dan Calon Pegawai Tetap Undip NON ASN, tanpa menyertakan awalan 'H.7.'). Jika lupa, silakan hubungi Administrator DOSDM."
                      )
                    }
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      color: "#0038b8",
                      fontWeight: 700,
                      cursor: "pointer",
                      fontSize: 13,
                    }}
                  >
                    Lupa Password?
                  </button>
                </div>

                <button
                  type="submit"
                  id="loginSubmitBtn"
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                    padding: 13,
                    fontWeight: 800,
                    fontSize: 15,
                    letterSpacing: "0.5px",
                    borderRadius: 8,
                    background: "#0038b8",
                    color: "#ffffff",
                    border: "none",
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                  }}
                >
                  <span>MASUK</span>
                  <ArrowRight size={18} strokeWidth={2.5} aria-hidden="true" />
                </button>

                <div
                  style={{
                    marginTop: 14,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 7,
                    fontSize: 11.5,
                    color: "var(--text-muted)",
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--surface-alt)",
                  }}
                >
                  <ShieldCheck
                    size={15}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    style={{ color: "#10b981", flexShrink: 0 }}
                  />
                  <span>
                    Sesi terenkripsi <strong>NextAuth + Supabase</strong> — otomatis aktif di tab baru.
                  </span>
                </div>
              </form>
            </div>

            {/* Pane Register */}
            <div
              className="auth-pane"
              data-auth-group-pane="auth"
              id="pane-register"
              hidden={!loginRegisterEnabled}
              aria-hidden={!loginRegisterEnabled}
              style={loginRegisterEnabled ? undefined : { display: "none" }}
            >
              <div
                className="helper-text"
                style={{
                  marginBottom: 14,
                  textAlign: "left",
                  background: "var(--surface-alt)",
                  padding: "10px 12px",
                  borderRadius: 6,
                  fontSize: 12,
                }}
              >
                Gunakan formulir ini bila NIP/NPPU/NUPK Anda <strong>belum terdaftar</strong> di sistem.
                Password akan otomatis mengikuti aturan yang sama seperti login (8 digit pertama
                NIP/NPPU/NUPK).
              </div>
              <form id="registerForm">
                <div className="field">
                  <label htmlFor="regNama">Nama Lengkap</label>
                  <div className="input-with-icon">
                    <span className="input-icon-left" aria-hidden="true">
                      <User size={18} strokeWidth={2} />
                    </span>
                    <input
                      type="text"
                      id="regNama"
                      autoComplete="name"
                      required
                      disabled={!loginRegisterEnabled}
                      placeholder="Masukkan nama lengkap beserta gelar"
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="regNip">NIP/NPPU/NUPK (akan menjadi username)</label>
                  <div className="input-with-icon">
                    <span className="input-icon-left" aria-hidden="true">
                      <IdCard size={18} strokeWidth={2} />
                    </span>
                    <input
                      type="text"
                      id="regNip"
                      autoComplete="username"
                      required
                      disabled={!loginRegisterEnabled}
                      placeholder="Masukkan NIP/NPPU/NUPK"
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="regUnitKerja">Unit Kerja</label>
                  <div className="input-with-icon">
                    <span className="input-icon-left" aria-hidden="true">
                      <Building2 size={18} strokeWidth={2} />
                    </span>
                    <input
                      type="text"
                      id="regUnitKerja"
                      required
                      disabled={!loginRegisterEnabled}
                      placeholder="cth. Fakultas Teknik"
                    />
                  </div>
                  <div className="helper-text">
                    Diisi manual karena data Anda belum ada di sistem.
                  </div>
                </div>
                <button
                  type="submit"
                  id="registerSubmitBtn"
                  className="btn btn-primary"
                  disabled={!loginRegisterEnabled}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    padding: 12,
                    fontWeight: 700,
                    fontSize: 14,
                    marginTop: 20,
                  }}
                >
                  <UserPlus size={18} strokeWidth={2} aria-hidden="true" />
                  <span>Daftar &amp; Masuk</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
