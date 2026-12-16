"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "next-auth";
import { SessionProvider, signIn, signOut, useSession } from "next-auth/react";
import { LoginScreen } from "@/components/auth/LoginScreen";
import { SidebarNav } from "@/components/layout/SidebarNav";
import { TopbarHeader } from "@/components/layout/TopbarHeader";
import { ReadOnlyDocDialog } from "@/components/modals/ReadOnlyDocDialog";
import { GlobalFeedbackShell } from "@/components/ui/StateFeedback";
import {
  DomainViewPanels,
  LegacyModalsHost,
  type ViewSliceItem,
} from "@/components/views/DomainViewPanels";
import { Kp4Workspace, type Kp4SubTab } from "@/components/kp4/Kp4Workspace";
import { Kp4MainDashboardPortal } from "@/components/kp4/Kp4MainDashboardSection";
import { ActivityLogPanel } from "@/components/logs/ActivityLogPanel";
import type { InitialSilayakaSession } from "@/server/auth-session";
import { AUTH_ERROR_MESSAGES, resolveAuthErrorMessage } from "@/lib/auth-errors";
import {
  canAccessRoute,
  DEFAULT_ROUTE,
  resolveRouteByPath,
  resolveRouteByViewAndSub,
  SILAYAKA_ROUTES,
  type SilayakaRoute,
} from "@/lib/routes";

interface SiLayakaWorkspaceProps {
  logosHtml: string;
  views: ViewSliceItem[];
  legacyModalsHtml: string;
  initialSession: InitialSilayakaSession | null;
  initialRoute: SilayakaRoute;
  requestedPath: string;
  initialLoginRegisterEnabled?: boolean;
}

interface NextAuthBridgeApi {
  signInWithCredentials: (params: {
    nip: string;
    password: string;
    rememberMe?: boolean;
  }) => Promise<{
    success: boolean;
    message?: string;
    token?: string;
    user?: InitialSilayakaSession["user"];
    rememberMe?: boolean;
  }>;
  handoffToken: (params: {
    rpcToken: string;
    rememberMe?: boolean;
  }) => Promise<{
    success: boolean;
    message?: string;
    token?: string;
    user?: InitialSilayakaSession["user"];
    rememberMe?: boolean;
  }>;
  signOutSession: () => Promise<void>;
  fetchBridgeSession: () => Promise<{
    authenticated: boolean;
    token: string | null;
    user: InitialSilayakaSession["user"] | null;
    rememberMe: boolean;
  }>;
  errorMessages: Record<string, string>;
}

interface SilayakaRouterBridge {
  initialRoute: SilayakaRoute;
  requestedPath: string;
  routes: readonly SilayakaRoute[];
  resolveByPath: (pathname: string) => SilayakaRoute | null;
  resolveByView: (view: string, subKey?: string | null) => SilayakaRoute;
  canAccess: (
    route: SilayakaRoute,
    user?: { role?: string | null; sub_role?: string | null } | null
  ) => boolean;
  syncUrl: (route: SilayakaRoute | null | undefined, opts?: { replace?: boolean }) => void;
}

declare global {
  interface Window {
    __SILAYAKA_INITIAL_SESSION__?: InitialSilayakaSession | null;
    __SILAYAKA_NEXTAUTH__?: NextAuthBridgeApi;
    __SILAYAKA_ON_SESSION_CHANGE__?: (status: string, session: Session | null) => void;
    __SILAYAKA_ROUTER__?: SilayakaRouterBridge;
    __SILAYAKA_APPLY_ROUTE__?: (
      pathname: string,
      opts?: { replace?: boolean; fromPopState?: boolean; fromInit?: boolean }
    ) => void;
  }
}

async function fetchBridgeSession(): Promise<{
  authenticated: boolean;
  token: string | null;
  user: InitialSilayakaSession["user"] | null;
  rememberMe: boolean;
}> {
  const res = await fetch("/api/auth/session-bridge", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    return { authenticated: false, token: null, user: null, rememberMe: false };
  }
  const data = await res.json();
  return {
    authenticated: Boolean(data?.authenticated && data?.token && data?.user?.nip),
    token: data?.token || null,
    user: data?.user || null,
    rememberMe: Boolean(data?.rememberMe),
  };
}

function createNextAuthBridge(): NextAuthBridgeApi {
  return {
    async signInWithCredentials({ nip, password, rememberMe = false }) {
      const result = await signIn("silayaka-credentials", {
        nip,
        password,
        rememberMe: rememberMe ? "true" : "false",
        redirect: false,
      });

      if (!result || result.error) {
        return {
          success: false,
          message: resolveAuthErrorMessage(result?.code || result?.error),
        };
      }

      const bridge = await fetchBridgeSession();
      if (!bridge.authenticated || !bridge.token || !bridge.user) {
        return {
          success: false,
          message: AUTH_ERROR_MESSAGES.INVALID_TOKEN,
        };
      }

      window.__SILAYAKA_INITIAL_SESSION__ = {
        token: bridge.token,
        user: bridge.user,
        rememberMe: bridge.rememberMe,
        expires: new Date(Date.now() + (bridge.rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000).toISOString(),
        provider: "next-auth",
      };

      return {
        success: true,
        token: bridge.token,
        user: bridge.user,
        rememberMe: bridge.rememberMe,
      };
    },

    async handoffToken({ rpcToken, rememberMe = true }) {
      const result = await signIn("silayaka-credentials", {
        rpcToken,
        rememberMe: rememberMe ? "true" : "false",
        redirect: false,
      });

      if (!result || result.error) {
        return {
          success: false,
          message: resolveAuthErrorMessage(result?.code || result?.error),
        };
      }

      const bridge = await fetchBridgeSession();
      if (!bridge.authenticated || !bridge.token || !bridge.user) {
        return { success: false, message: AUTH_ERROR_MESSAGES.INVALID_TOKEN };
      }

      window.__SILAYAKA_INITIAL_SESSION__ = {
        token: bridge.token,
        user: bridge.user,
        rememberMe: bridge.rememberMe,
        expires: new Date(Date.now() + (bridge.rememberMe ? 30 * 24 : 12) * 60 * 60 * 1000).toISOString(),
        provider: "next-auth",
      };

      return {
        success: true,
        token: bridge.token,
        user: bridge.user,
        rememberMe: bridge.rememberMe,
      };
    },

    async signOutSession() {
      window.__SILAYAKA_INITIAL_SESSION__ = null;
      await signOut({ redirect: false });
    },

    fetchBridgeSession,
    errorMessages: AUTH_ERROR_MESSAGES,
  };
}

function NextAuthCrossTabObserver() {
  const { data, status } = useSession();

  useEffect(() => {
    if (status === "loading") return;
    if (typeof window.__SILAYAKA_ON_SESSION_CHANGE__ === "function") {
      window.__SILAYAKA_ON_SESSION_CHANGE__(status, data ?? null);
    }
  }, [status, data]);

  return null;
}

function loadScriptDeferred(src: string, forceReload = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (forceReload && existing.dataset.loaded !== "true") {
        existing.remove();
      } else if (existing.dataset.loaded === "true") {
        resolve();
        return;
      } else {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), {
          once: true,
        });
        return;
      }
    }

    const script = document.createElement("script");
    script.src = src;
    script.defer = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Failed to load ${src}`));
    };
    document.body.appendChild(script);
  });
}

export function SiLayakaWorkspace({
  logosHtml,
  views,
  legacyModalsHtml,
  initialSession,
  initialRoute,
  requestedPath,
  initialLoginRegisterEnabled = true,
}: SiLayakaWorkspaceProps) {
  const [activeRoute, setActiveRoute] = useState<SilayakaRoute>(initialRoute || DEFAULT_ROUTE);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const bootClientRuntime = useCallback((forceReload = false) => {
    void loadScriptDeferred("/si-layaka-client.js", forceReload)
      .then(() => setRuntimeError(null))
      .catch((err) => {
        console.error("[SI-LAYAKA] Client runtime error:", err);
        setRuntimeError(
          "Periksa koneksi jaringan Anda lalu klik Muat Ulang Modul untuk melanjutkan."
        );
      });
  }, []);

  const nextAuthInitialSession = useMemo<Session | null>(() => {
    if (!initialSession) return null;
    return {
      user: {
        ...initialSession.user,
        name: initialSession.user.nama,
      },
      rpcToken: initialSession.token,
      rememberMe: initialSession.rememberMe,
      expires: initialSession.expires,
    };
  }, [initialSession]);

  useEffect(() => {
    window.__SILAYAKA_INITIAL_SESSION__ = initialSession;
    window.__SILAYAKA_NEXTAUTH__ = createNextAuthBridge();
    let lastTrackedPath = "";
    let lastTrackedAt = 0;
    const trackMenuVisit = (path: string) => {
      if (typeof window === "undefined" || !path) return;
      const now = Date.now();
      if (path === lastTrackedPath && now - lastTrackedAt < 12_000) return;
      const token =
        window.__SILAYAKA_INITIAL_SESSION__?.token ||
        (() => {
          try {
            return (
              window.localStorage?.getItem("simpeg_token") ||
              window.sessionStorage?.getItem("simpeg_token") ||
              ""
            );
          } catch {
            return "";
          }
        })();
      if (!token && !window.__SILAYAKA_INITIAL_SESSION__?.user?.nip) return;
      lastTrackedPath = path;
      lastTrackedAt = now;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      void fetch("/api/logs/track", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ path }),
        keepalive: true,
      }).catch(() => {
        // Non-blocking activity tracker
      });
    };

    window.__SILAYAKA_ROUTER__ = {
      initialRoute: initialRoute || DEFAULT_ROUTE,
      requestedPath: requestedPath || "/",
      routes: SILAYAKA_ROUTES,
      resolveByPath: resolveRouteByPath,
      resolveByView: resolveRouteByViewAndSub,
      canAccess: canAccessRoute,
      syncUrl(route, opts = {}) {
        const target = route || DEFAULT_ROUTE;
        setActiveRoute((prev) => (prev.path === target.path ? prev : target));
        if (typeof document !== "undefined" && target.pageTitle) {
          document.title = target.pageTitle;
        }
        if (typeof window !== "undefined" && window.history) {
          const currentPath = window.location.pathname;
          if (currentPath !== target.path) {
            const state = { silayakaPath: target.path };
            if (opts.replace) {
              window.history.replaceState(state, "", target.path);
            } else {
              window.history.pushState(state, "", target.path);
            }
          }
        }
        trackMenuVisit(target.path);
      },
    };

    const handlePopState = () => {
      if (typeof window.__SILAYAKA_APPLY_ROUTE__ === "function") {
        window.__SILAYAKA_APPLY_ROUTE__(window.location.pathname, {
          fromPopState: true,
          replace: true,
        });
      }
    };
    window.addEventListener("popstate", handlePopState);

    // 1. Boot SI-LAYAKA business & state runtime immediately (zero CDN block)
    bootClientRuntime(false);

    // 2. Defer non-critical document preview & analytics CDN libraries until after window load
    // so slow third-party CDNs never block initial page load or LCP
    const loadOptionalLibs = () => {
      void loadScriptDeferred("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js")
        .then(() =>
          loadScriptDeferred(
            "https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js"
          )
        )
        .catch((err) => console.warn("[SI-LAYAKA] DOCX preview library skipped:", err));

      void loadScriptDeferred("https://cdn.jsdelivr.net/npm/chart.js").catch((err) =>
        console.warn("[SI-LAYAKA] Chart.js library skipped:", err)
      );

      void loadScriptDeferred(
        "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
      ).catch((err) => console.warn("[SI-LAYAKA] XLSX library skipped:", err));
    };

    if (document.readyState === "complete") {
      loadOptionalLibs();
    } else {
      window.addEventListener("load", loadOptionalLibs, { once: true });
    }

    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("load", loadOptionalLibs);
    };
  }, [initialSession, initialRoute, requestedPath, bootClientRuntime]);

  const isInitiallyAuthenticated = Boolean(initialSession?.token && initialSession?.user?.nip);

  return (
    <SessionProvider session={nextAuthInitialSession} refetchOnWindowFocus={true}>
      <NextAuthCrossTabObserver />
      <GlobalFeedbackShell
        runtimeError={runtimeError}
        onRetryRuntime={() => {
          setRuntimeError(null);
          bootClientRuntime(true);
        }}
        onDismissRuntimeError={() => setRuntimeError(null)}
      />

      {/* Hidden compatibility theme trigger expected by legacy initTheme/updateThemeIcon */}
      <div className="theme-toggle" style={{ display: "none" }} aria-hidden="true">
        <span id="themeLabel">Light</span>
        <button id="themeToggleBtn" type="button">
          🌙
        </button>
      </div>

      {/* Native React/Next.js Login & Register Screen (hidden immediately on authenticated new tabs) */}
      <LoginScreen
        logosHtml={logosHtml}
        initialAuthenticated={isInitiallyAuthenticated}
        initialLoginRegisterEnabled={initialLoginRegisterEnabled}
      />

      {/* Native React/Next.js App Shell (Sidebar + Topbar + 11 Modular Domain View Slices) */}
      <div id="appShell" style={isInitiallyAuthenticated ? { display: "block" } : undefined}>
        <div className="app-layout">
          <SidebarNav initialRoute={initialRoute || DEFAULT_ROUTE} />
          <main className="main-content">
            <TopbarHeader activeRoute={activeRoute} />
            <DomainViewPanels views={views} />
            <div className="view-panel" id="view-kp4" style={{ display: "none" }}>
              <Kp4Workspace
                initialSubTab={
                  initialRoute?.view === "kp4"
                    ? ((initialRoute.subKey as Kp4SubTab | undefined) ?? "buat")
                    : null
                }
              />
            </div>
            <div className="view-panel" id="view-activity-log" style={{ display: "none" }}>
              <ActivityLogPanel
                isActive={activeRoute.view === "activity-log"}
                initialSubTab={
                  initialRoute?.view === "activity-log"
                    ? ((initialRoute.subKey as "aktivitas" | "password" | undefined) ?? "aktivitas")
                    : "aktivitas"
                }
              />
            </div>
            <Kp4MainDashboardPortal isDashboardActive={activeRoute.view === "dashboard-utama"} />
          </main>
        </div>
      </div>

      {/* Legacy Workflow Modals + Native HTML <dialog> Read-Only Document Viewer */}
      <LegacyModalsHost html={legacyModalsHtml} />
      <ReadOnlyDocDialog />
    </SessionProvider>
  );
}
