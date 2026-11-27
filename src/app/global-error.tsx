"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="id">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          background: "#f4f6fb",
          color: "#0f172a",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <main
          role="alert"
          aria-live="assertive"
          style={{
            maxWidth: 460,
            width: "100%",
            background: "#ffffff",
            border: "1px solid #cbd5e1",
            borderRadius: 14,
            padding: "28px 24px",
            boxShadow: "0 18px 40px rgba(15, 23, 42, 0.10)",
            textAlign: "center",
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "#b91c1c",
              textTransform: "uppercase",
              marginBottom: 8,
            }}
          >
            SI-LAYAKA · GANGGUAN SISTEM
          </div>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: "0 0 10px" }}>
            Terjadi Kesalahan Fatal pada Antarmuka
          </h1>
          <p style={{ fontSize: 14, lineHeight: 1.55, color: "#475569", margin: "0 0 18px" }}>
            {error?.message || "Aplikasi gagal dirender. Silakan muat ulang halaman."}
          </p>
          {error?.digest ? (
            <div style={{ fontSize: 12, color: "#64748b", marginBottom: 18 }}>
              Kode referensi: <code>{error.digest}</code>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => reset()}
            style={{
              padding: "10px 18px",
              borderRadius: 8,
              border: 0,
              background: "#0038b8",
              color: "#ffffff",
              fontSize: 14,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Muat Ulang Aplikasi
          </button>
        </main>
      </body>
    </html>
  );
}
