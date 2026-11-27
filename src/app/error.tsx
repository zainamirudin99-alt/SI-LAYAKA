"use client";

import { RouteErrorFallback } from "@/components/ui/StateFeedback";

export default function RootRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      title="Terjadi Gangguan Antarmuka"
      message={error.message || "Gagal memuat tampilan SI-LAYAKA. Silakan coba muat ulang."}
      digest={error.digest}
      onRetry={reset}
      showHomeLink={true}
    />
  );
}
