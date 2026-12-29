"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, FileText, X } from "lucide-react";
import { kp4Notify } from "./kp4-client";

export interface Kp4GdocsLinkInfo {
  url: string;
  filename?: string | null;
  message?: string | null;
}

interface Kp4GdocsLinkDialogProps {
  info: Kp4GdocsLinkInfo | null;
  onClose: () => void;
}

export function Kp4GdocsLinkDialog({ info, onClose }: Kp4GdocsLinkDialogProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!info) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [info, onClose]);

  if (!info) return null;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(info.url);
      } else {
        const ta = document.createElement("textarea");
        ta.value = info.url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      kp4Notify("success", "Tautan Google Docs berhasil disalin.");
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      kp4Notify("error", "Gagal menyalin tautan. Silakan salin manual dari kolom di atas.");
    }
  };

  return (
    <div
      className="kp4-mini-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Tautan Dokumen Google Docs KP4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="kp4-mini-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kp4-mini-modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <div className="kp4-mini-modal-icon" aria-hidden="true">
              <FileText size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "var(--kp4-heading)" }}>
                Dokumen Google Docs Siap
              </h4>
              {info.filename ? (
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text-muted)",
                    marginTop: 2,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {info.filename}
                </div>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            onClick={onClose}
            aria-label="Tutup Pop-up Google Docs"
          >
            <X size={15} />
          </button>
        </div>

        <div className="kp4-mini-modal-body">
          <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--text)", lineHeight: 1.5 }}>
            {info.message ||
              "Salin tautan di bawah atau klik tombol Buka di Google Docs untuk membuka dokumen di tab baru."}
          </p>
          <label
            htmlFor="kp4GdocsLinkField"
            style={{
              display: "block",
              fontSize: 11.5,
              fontWeight: 700,
              color: "var(--text-muted)",
              marginBottom: 6,
            }}
          >
            Tautan Google Docs
          </label>
          <div className="kp4-gdocs-link-row">
            <input
              id="kp4GdocsLinkField"
              type="text"
              readOnly
              className="kp4-input kp4-gdocs-link-input"
              value={info.url}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="kp4-btn kp4-btn-sm"
              onClick={() => void handleCopy()}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? "Tersalin" : "Salin"}</span>
            </button>
          </div>
        </div>

        <div className="kp4-mini-modal-foot">
          <button type="button" className="kp4-btn kp4-btn-sm" onClick={onClose}>
            Tutup
          </button>
          <a
            href={info.url}
            target="_blank"
            rel="noopener noreferrer"
            className="kp4-btn kp4-btn-primary kp4-btn-sm"
          >
            <ExternalLink size={14} />
            <span>Buka Tautan Google Docs</span>
          </a>
        </div>
      </div>
    </div>
  );
}
