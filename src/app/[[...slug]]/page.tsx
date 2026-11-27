import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiLayakaWorkspace } from "@/components/SiLayakaWorkspace";
import {
  DEFAULT_ROUTE,
  resolveAuthorizedRoute,
  resolveRouteByPath,
} from "@/lib/routes";
import { getServerSilayakaSession } from "@/server/auth-session";
import { getGeneratedWorkspaceSlices } from "@/server/generated-slices";

export const dynamic = "force-dynamic";

interface RoutePageProps {
  params: Promise<{ slug?: string[] }>;
}

function slugToPathname(slug?: string[]): string {
  if (!slug || slug.length === 0) return "/";
  return "/" + slug.join("/");
}

export async function generateMetadata({ params }: RoutePageProps): Promise<Metadata> {
  const { slug } = await params;
  const pathname = slugToPathname(slug);
  const matched = resolveRouteByPath(pathname);

  if (!matched) {
    return {
      title: "Halaman Tidak Ditemukan — SI-LAYAKA",
    };
  }

  return {
    title: matched.pageTitle,
  };
}

export default async function WorkspaceRoutePage({ params }: RoutePageProps) {
  const { slug } = await params;
  const pathname = slugToPathname(slug);
  const matched = resolveRouteByPath(pathname);

  if (!matched) {
    notFound();
  }

  const initialSession = await getServerSilayakaSession();
  const { route: effectiveRoute } = initialSession?.user
    ? resolveAuthorizedRoute(pathname, initialSession.user)
    : { route: matched ?? DEFAULT_ROUTE };

  const { logosHtml, views, legacyModalsHtml } = getGeneratedWorkspaceSlices();

  return (
    <SiLayakaWorkspace
      logosHtml={logosHtml}
      views={views}
      legacyModalsHtml={legacyModalsHtml}
      initialSession={initialSession}
      initialRoute={effectiveRoute}
      requestedPath={pathname}
    />
  );
}
