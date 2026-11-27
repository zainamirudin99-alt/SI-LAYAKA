import type { Metadata } from "next";
import { buildWorkspaceMetadata, renderWorkspaceRoute } from "@/server/workspace-page";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return buildWorkspaceMetadata("/");
}

export default async function HomePage() {
  return renderWorkspaceRoute("/");
}
