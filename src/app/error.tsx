"use client";

export default function RootRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-md rounded-lg border border-border bg-card p-6 text-card-foreground shadow-sm">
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
