"use client";

import { RouteErrorFallback } from "@/components/ui/StateFeedback";

export default function WorkspaceRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorFallback
      title="Gagal Memuat Halaman Ruang Kerja"
      message={
        error.message ||
        "Halaman ruang kerja mengalami kendala sementara. Data Anda aman, silakan coba lagi."
      }
      digest={error.digest}
      onRetry={reset}
      showHomeLink={true}
    />
  );
}
