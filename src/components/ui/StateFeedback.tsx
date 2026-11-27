"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Home,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

export function WorkspaceSkeleton() {
  return (
    <div
      className="sl-route-skeleton"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Memuat ruang kerja SI-LAYAKA"
    >
      <div className="sl-route-skeleton-topbar">
        <div className="sl-route-skeleton-left">
          <div className="sl-skeleton sl-skeleton-icon" />
          <div className="sl-route-skeleton-title-group">
            <div className="sl-skeleton sl-skeleton-title" />
            <div className="sl-skeleton sl-skeleton-crumb" />
          </div>
        </div>
        <div className="sl-route-skeleton-right">
          <div className="sl-skeleton sl-skeleton-pill" />
          <div className="sl-skeleton sl-skeleton-avatar" />
        </div>
      </div>

      <div className="sl-route-skeleton-body">
        <div className="sl-route-skeleton-stats">
          <div className="sl-skeleton sl-skeleton-stat-card" />
          <div className="sl-skeleton sl-skeleton-stat-card" />
          <div className="sl-skeleton sl-skeleton-stat-card" />
          <div className="sl-skeleton sl-skeleton-stat-card" />
        </div>
        <div className="sl-route-skeleton-panel">
          <div className="sl-skeleton sl-skeleton-heading" />
          <div className="sl-skeleton sl-skeleton-line" />
          <div className="sl-skeleton sl-skeleton-line sl-skeleton-line-md" />
          <div className="sl-skeleton sl-skeleton-line sl-skeleton-line-sm" />
        </div>
      </div>
      <span className="sr-only">Memuat SI-LAYAKA Personnel System...</span>
    </div>
  );
}

interface RouteErrorFallbackProps {
  title?: string;
  message?: string;
  digest?: string;
  onRetry?: () => void;
  showHomeLink?: boolean;
}

export function RouteErrorFallback({
  title = "Terjadi Gangguan Saat Memuat Halaman",
  message = "Sistem mengalami kendala sementara. Silakan coba muat ulang halaman atau kembali ke beranda.",
  digest,
  onRetry,
  showHomeLink = true,
}: RouteErrorFallbackProps) {
  return (
    <main className="sl-route-error-shell" role="alert" aria-live="assertive">
      <section className="sl-route-error-card" aria-labelledby="slRouteErrorHeading">
        <div className="sl-route-error-icon" aria-hidden="true">
          <AlertTriangle size={28} strokeWidth={2.2} />
        </div>
        <div className="sl-route-error-eyebrow">SI-LAYAKA · PEMULIHAN ANTARMUKA</div>
        <h1 id="slRouteErrorHeading" className="sl-route-error-title">
          {title}
        </h1>
        <p className="sl-route-error-desc">{message}</p>
        {digest ? (
          <div className="sl-route-error-digest">
            Kode referensi: <code>{digest}</code>
          </div>
        ) : null}
        <div className="sl-route-error-actions">
          {onRetry ? (
            <button type="button" onClick={onRetry} className="sl-btn-primary">
              <RefreshCw size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Coba Lagi</span>
            </button>
          ) : null}
          {showHomeLink ? (
            <Link href="/profil" className="sl-btn-secondary">
              <Home size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>Kembali ke Beranda</span>
            </Link>
          ) : null}
        </div>
      </section>
    </main>
  );
}

interface SilayakaProgressStateApi {
  begin: (label?: string) => void;
  end: () => void;
  reset: () => void;
}

declare global {
  interface Window {
    __SILAYAKA_PROGRESS__?: SilayakaProgressStateApi;
  }
}

interface GlobalFeedbackShellProps {
  runtimeError: string | null;
  onRetryRuntime: () => void;
  onDismissRuntimeError: () => void;
}

export function GlobalFeedbackShell({
  runtimeError,
  onRetryRuntime,
  onDismissRuntimeError,
}: GlobalFeedbackShellProps) {
  const [barVisible, setBarVisible] = useState(false);
  const [barFinishing, setBarFinishing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [justReconnected, setJustReconnected] = useState(false);
  const inFlightRef = useRef(0);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const begin = () => {
      inFlightRef.current += 1;
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setBarFinishing(false);
      // 120ms delay avoids flashing progress indicator on near-instant (<120ms) operations
      if (!showTimerRef.current && inFlightRef.current === 1) {
        showTimerRef.current = setTimeout(() => {
          showTimerRef.current = null;
          if (inFlightRef.current > 0) {
            setBarVisible(true);
          }
        }, 120);
      }
    };

    const end = () => {
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (inFlightRef.current === 0) {
        if (showTimerRef.current) {
          clearTimeout(showTimerRef.current);
          showTimerRef.current = null;
        }
        setBarFinishing(true);
        hideTimerRef.current = setTimeout(() => {
          setBarVisible(false);
          setBarFinishing(false);
          hideTimerRef.current = null;
        }, 260);
      }
    };

    const reset = () => {
      inFlightRef.current = 0;
      if (showTimerRef.current) clearTimeout(showTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      showTimerRef.current = null;
      hideTimerRef.current = null;
      setBarVisible(false);
      setBarFinishing(false);
    };

    window.__SILAYAKA_PROGRESS__ = { begin, end, reset };

    const handleOffline = () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      setJustReconnected(false);
      setIsOffline(true);
    };
    const handleOnline = () => {
      setIsOffline(false);
      setJustReconnected(true);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => setJustReconnected(false), 3500);
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      handleOffline();
    }

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    return () => {
      delete window.__SILAYAKA_PROGRESS__;
      if (showTimerRef.current) clearTimeout(showTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  return (
    <>
      <div
        id="silayakaTopProgressBar"
        className={`sl-top-progress${barVisible ? " is-active" : ""}${barFinishing ? " is-finishing" : ""}`}
        role="progressbar"
        aria-label="Memuat data sistem"
        aria-hidden={!barVisible}
      >
        <div className="sl-top-progress-bar" />
      </div>

      {isOffline ? (
        <div id="silayakaNetworkBanner" className="sl-network-banner is-offline" role="alert" aria-live="assertive">
          <WifiOff size={16} strokeWidth={2.2} aria-hidden="true" />
          <span>Koneksi internet terputus. Perubahan dan pemuatan data akan tersedia kembali saat online.</span>
        </div>
      ) : null}

      {!isOffline && justReconnected ? (
        <div id="silayakaNetworkBanner" className="sl-network-banner is-online" role="status" aria-live="polite">
          <Wifi size={16} strokeWidth={2.2} aria-hidden="true" />
          <span>Koneksi internet kembali terhubung.</span>
        </div>
      ) : null}

      {runtimeError ? (
        <div id="silayakaRuntimeErrorBanner" className="sl-runtime-error-banner" role="alert" aria-live="assertive">
          <div className="sl-runtime-error-body">
            <AlertTriangle size={18} strokeWidth={2.2} aria-hidden="true" className="sl-runtime-error-ico" />
            <div>
              <strong>Gagal memuat modul aplikasi SI-LAYAKA.</strong>{" "}
              <span>{runtimeError}</span>
            </div>
          </div>
          <div className="sl-runtime-error-actions">
            <button type="button" className="sl-runtime-retry-btn" onClick={onRetryRuntime}>
              <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>Muat Ulang Modul</span>
            </button>
            <button
              type="button"
              className="sl-runtime-close-btn"
              onClick={onDismissRuntimeError}
              aria-label="Tutup peringatan"
            >
              <X size={15} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
