import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { resolveRouteByPath } from "@/lib/routes";
import { buildWorkspaceMetadata, renderWorkspaceRoute } from "@/server/workspace-page";

export const dynamic = "force-dynamic";

interface CatchAllPageProps {
  params: Promise<{ slug: string[] }>;
}

export async function generateMetadata({ params }: CatchAllPageProps): Promise<Metadata> {
  const { slug } = await params;
  const pathname = "/" + slug.join("/");
  if (!resolveRouteByPath(pathname)) {
    notFound();
  }
  return buildWorkspaceMetadata(pathname);
}

export default async function CatchAllWorkspacePage({ params }: CatchAllPageProps) {
  const { slug } = await params;
  const pathname = "/" + slug.join("/");
  if (!resolveRouteByPath(pathname)) {
    notFound();
  }
  return renderWorkspaceRoute(pathname);
}
