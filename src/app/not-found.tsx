import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Compass, Home } from "lucide-react";

export const metadata: Metadata = {
  title: "Halaman Tidak Ditemukan — SI-LAYAKA",
};

export default function NotFoundPage() {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        background: "var(--background)",
        color: "var(--foreground)",
      }}
    >
      <section
        aria-labelledby="notFoundHeading"
        style={{
          maxWidth: 460,
          width: "100%",
          padding: "32px 28px",
          borderRadius: 14,
          background: "var(--card)",
          border: "1px solid var(--border)",
          boxShadow: "0 16px 40px rgba(2, 6, 23, 0.10)",
          textAlign: "center",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 56,
            height: 56,
            borderRadius: 14,
            margin: "0 auto 16px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--secondary)",
            color: "var(--primary)",
          }}
        >
          <Compass size={28} strokeWidth={2} />
        </div>
        <div
          style={{
            fontFamily: "var(--font-jetbrains-mono), monospace",
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "var(--muted-foreground)",
            marginBottom: 6,
          }}
        >
          HTTP 404 · RUTE TIDAK TERDAFTAR
        </div>
        <h1
          id="notFoundHeading"
          style={{
            fontFamily: "var(--font-sora), sans-serif",
            fontSize: 22,
            fontWeight: 700,
            margin: "0 0 10px",
          }}
        >
          Halaman SI-LAYAKA Tidak Ditemukan
        </h1>
        <p
          style={{
            fontSize: 14,
            lineHeight: 1.55,
            color: "var(--muted-foreground)",
            margin: "0 0 24px",
          }}
        >
          Alamat menu yang Anda buka tidak tersedia atau telah dipindahkan ke struktur rute baru.
        </p>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            justifyContent: "center",
          }}
        >
          <Link
            href="/profil"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 16px",
              borderRadius: 8,
              background: "#0038b8",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 13.5,
              textDecoration: "none",
            }}
          >
            <Home size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>Buka Profil Saya</span>
          </Link>
          <Link
            href="/"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 16px",
              borderRadius: 8,
              background: "var(--secondary)",
              color: "var(--secondary-foreground)",
              fontWeight: 600,
              fontSize: 13.5,
              textDecoration: "none",
            }}
          >
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>Kembali ke Beranda</span>
          </Link>
        </div>
      </section>
    </main>
  );
}
