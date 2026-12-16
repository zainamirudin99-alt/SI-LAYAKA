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
import { getKp4Supabase } from "@/lib/kp4/db";
import { getLoginRegisterSetting } from "@/lib/auth-registration-setting";

export function buildWorkspaceMetadata(pathname: string): Metadata {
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

export async function renderWorkspaceRoute(pathname: string) {
  const matched = resolveRouteByPath(pathname);
  if (!matched) {
    notFound();
  }

  const [initialSession, loginRegisterSetting] = await Promise.all([
    getServerSilayakaSession(),
    (async () => {
      try {
        return await getLoginRegisterSetting(getKp4Supabase());
      } catch {
        return { enabled: true, updatedAt: null, updatedBy: null };
      }
    })(),
  ]);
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
      initialLoginRegisterEnabled={loginRegisterSetting.enabled}
    />
  );
}
