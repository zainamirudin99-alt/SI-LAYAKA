import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Dedicated non-streaming 404 endpoint outside the (workspace) loading.tsx Suspense boundary
 * so Next.js 16 proxy rewrites for unknown paths emit genuine HTTP 404 in both dev & prod.
 */
export default function NotFoundTriggerPage() {
  notFound();
}
