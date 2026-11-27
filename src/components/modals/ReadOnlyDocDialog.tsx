"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, Info, Lock, RefreshCw, X } from "lucide-react";

interface ReadOnlyDocPayload {
  title?: string;
  previewUrl?: string;
  pdfUrl?: string;
}

type BridgeWindow = Window & {
  __SILAYAKA_OPEN_RO_DIALOG__?: (payload: ReadOnlyDocPayload) => void;
  __SILAYAKA_CLOSE_RO_DIALOG__?: () => void;
};

/**
 * Native HTML <dialog> modal viewer for read-only Evaluasi Kinerja & SKP documents.
 * Uses showModal(), native top-layer focus/Esc management, closedby="any", and
 * a pointer-rect light-dismiss fallback for browsers without closedBy support (Safari).
 */
export function ReadOnlyDocDialog() {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const [doc, setDoc] = useState<ReadOnlyDocPayload>({
    title: "Pratinjau Dokumen",
    previewUrl: "",
    pdfUrl: "",
  });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const loadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLoadTimer = useCallback(() => {
    if (loadTimerRef.current) {
      clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
  }, []);

  const startLoadWatchdog = useCallback(() => {
    clearLoadTimer();
    loadTimerRef.current = setTimeout(() => {
      setLoading(false);
      setLoadError(
        "Pratinjau dokumen terlalu lama dimuat atau diblokir browser. Coba muat ulang pratinjau atau unduh salinan PDF."
      );
    }, 15000);
  }, [clearLoadTimer]);

  const closeDialog = useCallback(() => {
    clearLoadTimer();
    const el = dialogRef.current;
    if (el && el.open) {
      el.close();
    }
    setDoc((prev) => ({ ...prev, previewUrl: "" }));
    setLoading(false);
    setLoadError(null);
  }, [clearLoadTimer]);

  const openDialog = useCallback((payload: ReadOnlyDocPayload) => {
    const nextUrl = payload?.previewUrl || "";
    setDoc({
      title: payload?.title || "Pratinjau Dokumen (Hanya Lihat)",
      previewUrl: nextUrl,
      pdfUrl: payload?.pdfUrl || "",
    });
    if (!nextUrl) {
      clearLoadTimer();
      setLoading(false);
      setLoadError("Tautan pratinjau dokumen tidak tersedia.");
    } else {
      setLoadError(null);
      setLoading(true);
      setFrameKey((k) => k + 1);
      startLoadWatchdog();
    }
    const el = dialogRef.current;
    if (el && !el.open) {
      el.showModal();
    }
  }, [clearLoadTimer, startLoadWatchdog]);

  const retryPreview = useCallback(() => {
    if (!doc.previewUrl) return;
    setLoadError(null);
    setLoading(true);
    setFrameKey((k) => k + 1);
    startLoadWatchdog();
  }, [doc.previewUrl, startLoadWatchdog]);

  useEffect(() => () => clearLoadTimer(), [clearLoadTimer]);

  useEffect(() => {
    const win = window as BridgeWindow;
    win.__SILAYAKA_OPEN_RO_DIALOG__ = openDialog;
    win.__SILAYAKA_CLOSE_RO_DIALOG__ = closeDialog;
    return () => {
      delete win.__SILAYAKA_OPEN_RO_DIALOG__;
      delete win.__SILAYAKA_CLOSE_RO_DIALOG__;
    };
  }, [openDialog, closeDialog]);

  // Fallback light-dismiss when native `closedBy` is absent (Safari)
  useEffect(() => {
    const el = dialogRef.current;
    if (!el || typeof HTMLDialogElement === "undefined") return;
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
    };

    const onDown = (ev: PointerEvent) => {
      pressedOutsideRef.current = isOutside(ev);
    };
    const onUp = (ev: PointerEvent) => {
      if (pressedOutsideRef.current && isOutside(ev)) {
        closeDialog();
      }
      pressedOutsideRef.current = false;
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
    };
  }, [closeDialog]);

  return (
    <dialog
      ref={dialogRef}
      id="modalReadOnlyDocViewer"
      className="ro-native-dialog"
      aria-labelledby="roDocViewerTitle"
      onClose={() => {
        clearLoadTimer();
        if (dialogRef.current) dialogRef.current.returnValue = "";
        setDoc((prev) => ({ ...prev, previewUrl: "" }));
        setLoading(false);
        setLoadError(null);
      }}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="ro-doc-modal-card ro-native-dialog-card">
        <div className="guide-modal-header ro-doc-modal-header">
          <div className="ro-doc-title-group">
            <span className="ro-doc-lock-badge">
              <Lock size={13} strokeWidth={2.2} aria-hidden="true" />
              Hanya Lihat
            </span>
            <h1 id="roDocViewerTitle" className="guide-header-title ro-doc-title">
              {doc.title || "Pratinjau Dokumen"}
            </h1>
          </div>
          <div className="ro-doc-header-actions">
            {doc.pdfUrl ? (
              <a
                id="roDocViewerPdfBtn"
                href={doc.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ro-doc-btn-pdf"
              >
                <Download size={14} strokeWidth={2} aria-hidden="true" />
                Unduh PDF
              </a>
            ) : null}
            <button
              type="button"
              autoFocus
              className="guide-close-btn ro-doc-close-btn"
              onClick={closeDialog}
              title="Tutup (Esc)"
              aria-label="Tutup pratinjau dokumen"
            >
              <X size={16} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="ro-doc-banner">
          <Info size={15} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>
            Dokumen final hasil penilaian Atasan Langsung. Akun pegawai hanya dapat melihat atau
            mengunduh salinan PDF dan tidak dapat mengubah isi dokumen.
          </span>
        </div>

        <div className="ro-doc-frame-wrap">
          {loading ? (
            <div id="roDocViewerLoading" className="ro-doc-loading" role="status" aria-live="polite" aria-busy="true">
              <span className="spinner" aria-hidden="true" />
              <span>Memuat pratinjau dokumen read-only...</span>
            </div>
          ) : null}
          {loadError ? (
            <div id="roDocViewerError" className="ro-doc-error" role="alert" aria-live="assertive">
              <AlertTriangle size={24} strokeWidth={2.2} aria-hidden="true" />
              <div className="ro-doc-error-title">Gagal Menampilkan Pratinjau Dokumen</div>
              <p className="ro-doc-error-desc">{loadError}</p>
              <div className="ro-doc-error-actions">
                {doc.previewUrl ? (
                  <button type="button" className="sl-btn-primary" onClick={retryPreview}>
                    <RefreshCw size={15} strokeWidth={2.2} aria-hidden="true" />
                    <span>Muat Ulang Pratinjau</span>
                  </button>
                ) : null}
                {doc.pdfUrl ? (
                  <a
                    href={doc.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sl-btn-secondary"
                  >
                    <Download size={15} strokeWidth={2.2} aria-hidden="true" />
                    <span>Unduh PDF</span>
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}
          <iframe
            key={frameKey}
            id="roDocViewerFrame"
            className="ro-doc-frame"
            title="Pratinjau Dokumen Read-Only"
            referrerPolicy="no-referrer"
            src={doc.previewUrl || "about:blank"}
            onLoad={() => {
              clearLoadTimer();
              setLoading(false);
            }}
            onError={() => {
              clearLoadTimer();
              setLoading(false);
              setLoadError("Dokumen gagal dimuat oleh pratinjau browser.");
            }}
          />
        </div>
      </div>
    </dialog>
  );
}
