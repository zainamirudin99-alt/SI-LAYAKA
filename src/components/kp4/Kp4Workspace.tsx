"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import type { Kp4AccessSummary } from "@/lib/kp4/auth";
import { Kp4BuatWizard } from "./Kp4BuatWizard";
import { Kp4ReviewPanel } from "./Kp4ReviewPanel";
import { Kp4DashboardPanel } from "./Kp4DashboardPanel";
import { kp4FetchJson } from "./kp4-client";
import "./kp4.css";

export type Kp4SubTab = "buat" | "review" | "dashboard";

type Kp4GlobalWindow = Window & {
  __SILAYAKA_REFRESH_KP4_ACCESS__?: (opts?: { force?: boolean }) => Promise<Kp4AccessSummary | null>;
  __SILAYAKA_ROUTER__?: {
    resolveByView: (view: string, subKey?: string | null) => { path: string; title: string; pageTitle: string };
    syncUrl: (route: unknown, opts?: { replace?: boolean }) => void;
  };
  __SILAYAKA_APPLY_ROUTE__?: (pathname: string, opts?: { replace?: boolean; silent?: boolean }) => void;
};

const VALID_KP4_TABS: readonly Kp4SubTab[] = ["buat", "review", "dashboard"];

function normalizeSubTab(raw: unknown): Kp4SubTab | null {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "buat" || s === "review" || s === "dashboard") return s;
  return null;
}

function syncKp4SidebarDom(access: Kp4AccessSummary | null, activeTab?: Kp4SubTab | null) {
  if (typeof document === "undefined") return;
  const group = document.getElementById("navGroupKp4");
  const parentBtn = document.getElementById("navKp4");
  const subBuat = document.getElementById("navSubKp4Buat");
  const subReview = document.getElementById("navSubKp4Review");
  const subReviewBadge = document.getElementById("navSubKp4ReviewBadge");
  const subDash = document.getElementById("navSubKp4Dashboard");

  if (!access || !access.canSeeMenu) {
    if (group) group.style.display = "none";
    if (parentBtn) parentBtn.style.display = "none";
    return;
  }

  if (group) group.style.display = "block";
  if (parentBtn) parentBtn.style.display = "flex";
  if (subBuat) subBuat.style.display = access.canBuat ? "flex" : "none";
  if (subReview) subReview.style.display = access.canReview ? "flex" : "none";
  if (subDash) subDash.style.display = access.canDashboard ? "flex" : "none";

  if (subReviewBadge) {
    if (access.pendingReviewCount > 0) {
      subReviewBadge.textContent = String(access.pendingReviewCount);
      subReviewBadge.style.display = "inline-flex";
    } else {
      subReviewBadge.style.display = "none";
    }
  }

  // Pastikan highlight sub-menu aktif pada sidebar tetap akurat saat panel KP4 sedang terbuka
  const kp4Panel = document.getElementById("view-kp4");
  if (activeTab && kp4Panel && kp4Panel.style.display !== "none") {
    const mapId: Record<Kp4SubTab, string> = {
      buat: "navSubKp4Buat",
      review: "navSubKp4Review",
      dashboard: "navSubKp4Dashboard",
    };
    const submenu = document.getElementById("navSubmenuKp4");
    if (parentBtn) {
      parentBtn.classList.add("active", "expanded");
      parentBtn.setAttribute("aria-expanded", "true");
    }
    if (submenu) {
      submenu.classList.add("open");
      submenu.style.display = "flex";
    }
    document.querySelectorAll('.nav-subitem[data-parent-view="kp4"]').forEach((el) => {
      el.classList.remove("active");
      el.removeAttribute("aria-current");
    });
    const targetEl = document.getElementById(mapId[activeTab]);
    if (targetEl && targetEl.style.display !== "none") {
      targetEl.classList.add("active");
      targetEl.setAttribute("aria-current", "page");
    }
  }
}

function pickAllowedTab(access: Kp4AccessSummary, preferred?: Kp4SubTab | null): Kp4SubTab | null {
  if (preferred) {
    if (preferred === "buat" && access.canBuat) return "buat";
    if (preferred === "review" && access.canReview) return "review";
    if (preferred === "dashboard" && access.canDashboard) return "dashboard";
  }
  if (access.canBuat) return "buat";
  if (access.canReview) return "review";
  if (access.canDashboard) return "dashboard";
  return null;
}

class Kp4ErrorBoundary extends React.Component<
  { children: React.ReactNode; panelName: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; panelName: string }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || "Terjadi kesalahan render." };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="kp4-alert kp4-alert-danger" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <strong>Gagal memuat sub-menu {this.props.panelName}:</strong> {this.state.message}
          </div>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            onClick={() => this.setState({ hasError: false, message: "" })}
          >
            <RefreshCw size={14} /> Muat Ulang
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function Kp4Workspace({ initialSubTab }: { initialSubTab?: Kp4SubTab | null }) {
  const initialResolved = normalizeSubTab(initialSubTab);
  const defaultTab: Kp4SubTab = initialResolved || "buat";
  const [access, setAccess] = useState<Kp4AccessSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Kp4SubTab>(defaultTab);
  // Lazy-mount: hanya render sub-panel ketika user benar-benar membuka /kp4* (hemat query saat login di /profil)
  const [visitedTabs, setVisitedTabs] = useState<Record<Kp4SubTab, boolean>>({
    buat: initialResolved === "buat",
    review: initialResolved === "review",
    dashboard: initialResolved === "dashboard",
  });

  // Refs mencegah stale closure, infinite re-fetch, dan race condition saat pindah sub-menu
  const activeTabRef = useRef<Kp4SubTab>(defaultTab);
  const accessRef = useRef<Kp4AccessSummary | null>(null);
  const lastNipRef = useRef<string | null>(null);
  const lastFetchedTsRef = useRef<number>(0);
  const inFlightRef = useRef<Promise<Kp4AccessSummary | null> | null>(null);

  const activateTabSafe = useCallback((next: Kp4SubTab, markVisited = true) => {
    activeTabRef.current = next;
    setActiveTab(next);
    if (markVisited) {
      setVisitedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
    }
    syncKp4SidebarDom(accessRef.current, next);
  }, []);

  const isKp4PanelOpen = () => {
    if (typeof document === "undefined") return false;
    const panel = document.getElementById("view-kp4");
    if (panel && panel.style.display !== "none") return true;
    if (typeof window !== "undefined") {
      const p = window.location.pathname || "";
      return p === "/kp4" || p.startsWith("/kp4/");
    }
    return false;
  };

  const refreshAccess = useCallback(
    async (opts?: { force?: boolean; requestedSub?: Kp4SubTab | null }): Promise<Kp4AccessSummary | null> => {
      const requestedSub = opts?.requestedSub ?? null;
      const shouldMountNow = Boolean(requestedSub) || isKp4PanelOpen();

      // Gunakan cache client 45 detik bila tidak force-refresh agar pindah sub-menu instan
      if (
        !opts?.force &&
        accessRef.current &&
        Date.now() - lastFetchedTsRef.current < 45_000
      ) {
        const resolved = pickAllowedTab(accessRef.current, requestedSub ?? activeTabRef.current);
        if (resolved) activateTabSafe(resolved, shouldMountNow);
        return accessRef.current;
      }

      if (inFlightRef.current && !opts?.force) {
        const reused = await inFlightRef.current;
        if (reused && (requestedSub || isKp4PanelOpen())) {
          const resolved = pickAllowedTab(reused, requestedSub ?? activeTabRef.current);
          if (resolved) activateTabSafe(resolved, true);
        }
        return reused;
      }

      // Tampilkan loading spinner bila belum punya akses agar tidak kedip pesan error saat transisi login
      if (!accessRef.current) {
        setLoading(true);
      }

      const promise = (async () => {
        const res = await kp4FetchJson<{ access?: Kp4AccessSummary }>("/api/kp4/access");
        setLoading(false);
        if (!res.ok || !res.data.access) {
          accessRef.current = null;
          lastNipRef.current = null;
          syncKp4SidebarDom(null);
          setAccess(null);
          return null;
        }

        const acc = res.data.access;
        const userChanged = lastNipRef.current !== null && lastNipRef.current !== acc.userNip;
        lastNipRef.current = acc.userNip;
        accessRef.current = acc;
        lastFetchedTsRef.current = Date.now();
        setAccess(acc);

        const targetPreferred = requestedSub ?? activeTabRef.current;
        const resolved = pickAllowedTab(acc, targetPreferred);
        syncKp4SidebarDom(acc, resolved);

        const mountActive = Boolean(requestedSub) || isKp4PanelOpen();
        if (userChanged) {
          setVisitedTabs({
            buat: mountActive && resolved === "buat",
            review: mountActive && resolved === "review",
            dashboard: mountActive && resolved === "dashboard",
          });
        }

        if (resolved) {
          activeTabRef.current = resolved;
          setActiveTab(resolved);
          if (mountActive) {
            setVisitedTabs((prev) => (prev[resolved] ? prev : { ...prev, [resolved]: true }));
          }
        }

        // Guard deep-link URL hanya saat benar-benar berada pada route /kp4*
        if (typeof window !== "undefined") {
          const curPath = window.location.pathname || "";
          if (curPath === "/kp4" || curPath.startsWith("/kp4/")) {
            if (!acc.canSeeMenu) {
              (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.("/profil", {
                replace: true,
                silent: false,
              });
            } else if (
              (curPath === "/kp4/dashboard" && !acc.canDashboard) ||
              (curPath === "/kp4/buat" && !acc.canBuat) ||
              (curPath === "/kp4/review" && !acc.canReview)
            ) {
              (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.(
                resolved ? `/kp4/${resolved}` : "/profil",
                { replace: true, silent: false }
              );
            }
          }
        }
        return acc;
      })();

      inFlightRef.current = promise;
      try {
        return await promise;
      } finally {
        if (inFlightRef.current === promise) {
          inFlightRef.current = null;
        }
      }
    },
    [activateTabSafe]
  );

  // Mount listener SEKALI SAJA (tanpa dependency activeTab!) -> menghilangkan bug sub-menu mental/error
  useEffect(() => {
    const w = window as Kp4GlobalWindow;
    w.__SILAYAKA_REFRESH_KP4_ACCESS__ = (opts) =>
      refreshAccess({ force: Boolean(opts?.force) });

    const onKp4Nav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ subKey?: string | null }>).detail;
      const requested = normalizeSubTab(detail?.subKey);

      // Pindah tab secara sinkron & instan bila akses sudah diketahui
      if (accessRef.current) {
        const resolved = pickAllowedTab(accessRef.current, requested ?? activeTabRef.current);
        if (resolved) {
          activateTabSafe(resolved);
          const router = w.__SILAYAKA_ROUTER__;
          if (router && (!requested || resolved !== requested)) {
            router.syncUrl(router.resolveByView("kp4", resolved), { replace: true });
          }
        }
        return;
      }

      if (requested && VALID_KP4_TABS.includes(requested)) {
        activateTabSafe(requested);
      }
      void refreshAccess({ requestedSub: requested });
    };

    window.addEventListener("silayaka:kp4-navigate", onKp4Nav);
    const timer = window.setTimeout(() => {
      void refreshAccess({ requestedSub: normalizeSubTab(initialSubTab) });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("silayaka:kp4-navigate", onKp4Nav);
    };
  }, [activateTabSafe, initialSubTab, refreshAccess]);

  return (
    <div className="kp4-root">
      {loading ? (
        <div className="kp4-card" style={{ textAlign: "center", padding: 36 }}>
          <Loader2 size={24} className="animate-spin" style={{ margin: "0 auto 8px" }} />
          <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
            Memverifikasi hak akses modul KP4...
          </div>
        </div>
      ) : !access || !access.canSeeMenu ? (
        <div className="kp4-alert kp4-alert-warning">
          <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Akses KP4 Belum Diaktifkan:</strong> Menu KP4 saat ini belum diaktifkan untuk
            kategori akun Anda. Hubungi Administrator Kepegawaian SI-LAYAKA.
          </div>
        </div>
      ) : (
        <>
          {access.canBuat && visitedTabs.buat ? (
            <div style={{ display: activeTab === "buat" ? "block" : "none" }}>
              <Kp4ErrorBoundary panelName="Buat KP4">
                <Kp4BuatWizard
                  key={`buat-${access.userNip}`}
                  onSubmitted={() => void refreshAccess({ force: true, requestedSub: "buat" })}
                />
              </Kp4ErrorBoundary>
            </div>
          ) : null}

          {access.canReview && visitedTabs.review ? (
            <div style={{ display: activeTab === "review" ? "block" : "none" }}>
              <Kp4ErrorBoundary panelName="Review KP4">
                <Kp4ReviewPanel
                  key={`review-${access.userNip}`}
                  isAdmin={access.isAdmin}
                  onReviewed={() => void refreshAccess({ force: true, requestedSub: "review" })}
                />
              </Kp4ErrorBoundary>
            </div>
          ) : null}

          {access.canDashboard && visitedTabs.dashboard ? (
            <div style={{ display: activeTab === "dashboard" ? "block" : "none" }}>
              <Kp4ErrorBoundary panelName="Dashboard dan Pengaturan KP4">
                <Kp4DashboardPanel
                  key={`dashboard-${access.userNip}`}
                  onAccessChanged={() =>
                    void refreshAccess({ force: true, requestedSub: "dashboard" })
                  }
                />
              </Kp4ErrorBoundary>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
