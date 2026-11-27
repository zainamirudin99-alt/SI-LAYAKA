"use client";

export default function GlobalRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mecha-ui-scope flex min-h-dvh items-center justify-center p-6">
      <div className="mecha-frame max-w-md rounded-lg p-6">
        <h2 className="font-display text-lg font-bold">Terjadi Gangguan Antarmuka</h2>
        <p className="mt-2 text-sm opacity-80">
          {error.message || "Gagal memuat tampilan SI-LAYAKA."}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
        >
          Muat Ulang
        </button>
      </div>
    </main>
  );
}
