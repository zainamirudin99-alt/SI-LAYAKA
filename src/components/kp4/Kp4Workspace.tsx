"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  ClipboardCheck,
  FilePlus2,
  Loader2,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import type { Kp4AccessSummary } from "@/lib/kp4/auth";
import { Kp4BuatWizard } from "./Kp4BuatWizard";
import { Kp4ReviewPanel } from "./Kp4ReviewPanel";
import { Kp4DashboardPanel } from "./Kp4DashboardPanel";
import { Kp4AdminSettingsPanel } from "./Kp4AdminSettingsPanel";
import { kp4FetchJson } from "./kp4-client";
import "./kp4.css";

export type Kp4SubTab = "buat" | "review" | "dashboard" | "pengaturan";

type Kp4GlobalWindow = Window & {
  __SILAYAKA_REFRESH_KP4_ACCESS__?: () => Promise<Kp4AccessSummary | null>;
  __SILAYAKA_ROUTER__?: {
    resolveByView: (view: string, subKey?: string | null) => { path: string; title: string; pageTitle: string };
    syncUrl: (route: unknown, opts?: { replace?: boolean }) => void;
  };
  __SILAYAKA_APPLY_ROUTE__?: (pathname: string, opts?: { replace?: boolean; silent?: boolean }) => void;
};

function syncKp4SidebarDom(access: Kp4AccessSummary | null) {
  if (typeof document === "undefined") return;
  const group = document.getElementById("navGroupKp4");
  const parentBtn = document.getElementById("navKp4");
  const subBuat = document.getElementById("navSubKp4Buat");
  const subReview = document.getElementById("navSubKp4Review");
  const subReviewBadge = document.getElementById("navSubKp4ReviewBadge");
  const subDash = document.getElementById("navSubKp4Dashboard");
  const subSetting = document.getElementById("navSubKp4Pengaturan");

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
  if (subSetting) subSetting.style.display = access.canPengaturan ? "flex" : "none";

  if (subReviewBadge) {
    if (access.pendingReviewCount > 0) {
      subReviewBadge.textContent = String(access.pendingReviewCount);
      subReviewBadge.style.display = "inline-flex";
    } else {
      subReviewBadge.style.display = "none";
    }
  }
}

function pickDefaultTab(access: Kp4AccessSummary, preferred?: Kp4SubTab | null): Kp4SubTab | null {
  if (preferred) {
    if (preferred === "buat" && access.canBuat) return "buat";
    if (preferred === "review" && access.canReview) return "review";
    if (preferred === "dashboard" && access.canDashboard) return "dashboard";
    if (preferred === "pengaturan" && access.canPengaturan) return "pengaturan";
  }
  if (access.canBuat) return "buat";
  if (access.canReview) return "review";
  if (access.canDashboard) return "dashboard";
  if (access.canPengaturan) return "pengaturan";
  return null;
}

export function Kp4Workspace({ initialSubTab }: { initialSubTab?: Kp4SubTab | null }) {
  const [access, setAccess] = useState<Kp4AccessSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Kp4SubTab>(initialSubTab || "buat");

  const refreshAccess = useCallback(
    async (requestedSub?: Kp4SubTab | null): Promise<Kp4AccessSummary | null> => {
      const res = await kp4FetchJson<{ access?: Kp4AccessSummary }>("/api/kp4/access");
      setLoading(false);
      if (!res.ok || !res.data.access) {
        syncKp4SidebarDom(null);
        setAccess(null);
        return null;
      }

      const acc = res.data.access;
      setAccess(acc);
      syncKp4SidebarDom(acc);

      const resolved = pickDefaultTab(acc, requestedSub ?? activeTab);
      if (resolved) {
        setActiveTab(resolved);
      }

      // Guard deep-link langsung via URL jika pengguna ternyata tidak punya akses KP4
      if (typeof window !== "undefined") {
        const curPath = window.location.pathname || "";
        if (curPath === "/kp4" || curPath.startsWith("/kp4/")) {
          if (!acc.canSeeMenu) {
            (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.("/profil", {
              replace: true,
              silent: false,
            });
          } else if (curPath === "/kp4/dashboard" && !acc.canDashboard) {
            (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.(
              resolved ? `/kp4/${resolved}` : "/profil",
              { replace: true, silent: false }
            );
          } else if (curPath === "/kp4/pengaturan" && !acc.canPengaturan) {
            (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.(
              resolved ? `/kp4/${resolved}` : "/profil",
              { replace: true, silent: false }
            );
          } else if (curPath === "/kp4/buat" && !acc.canBuat) {
            (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.(
              resolved ? `/kp4/${resolved}` : "/profil",
              { replace: true, silent: false }
            );
          } else if (curPath === "/kp4/review" && !acc.canReview) {
            (window as Kp4GlobalWindow).__SILAYAKA_APPLY_ROUTE__?.(
              resolved ? `/kp4/${resolved}` : "/profil",
              { replace: true, silent: false }
            );
          }
        }
      }
      return acc;
    },
    [activeTab]
  );

  useEffect(() => {
    const w = window as Kp4GlobalWindow;
    w.__SILAYAKA_REFRESH_KP4_ACCESS__ = () => refreshAccess(null);

    const onKp4Nav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ subKey?: string | null }>).detail;
      const sub = (detail?.subKey || null) as Kp4SubTab | null;
      if (sub && ["buat", "review", "dashboard", "pengaturan"].includes(sub)) {
        setActiveTab(sub);
      }
      void refreshAccess(sub);
    };

    window.addEventListener("silayaka:kp4-navigate", onKp4Nav);
    const timer = window.setTimeout(() => {
      void refreshAccess(initialSubTab || null);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("silayaka:kp4-navigate", onKp4Nav);
    };
  }, [initialSubTab, refreshAccess]);

  const switchTab = (next: Kp4SubTab) => {
    setActiveTab(next);
    const w = window as Kp4GlobalWindow;
    if (w.__SILAYAKA_ROUTER__) {
      const route = w.__SILAYAKA_ROUTER__.resolveByView("kp4", next);
      w.__SILAYAKA_ROUTER__.syncUrl(route);
    }
    // Sync active highlight di sidebar
    const mapId: Record<Kp4SubTab, string> = {
      buat: "navSubKp4Buat",
      review: "navSubKp4Review",
      dashboard: "navSubKp4Dashboard",
      pengaturan: "navSubKp4Pengaturan",
    };
    document.querySelectorAll('.nav-subitem[data-parent-view="kp4"]').forEach((el) => {
      el.classList.remove("active");
      el.removeAttribute("aria-current");
    });
    const activeEl = document.getElementById(mapId[next]);
    if (activeEl) {
      activeEl.classList.add("active");
      activeEl.setAttribute("aria-current", "page");
    }
  };

  return (
    <div className="kp4-root">
      <div className="kp4-hero">
        <div>
          <h2 className="kp4-hero-title">
            <span>Formulir &amp; Layanan KP4</span>
          </h2>
          <p className="kp4-hero-sub">
            Pengajuan, pembuatan dokumen otomatis, pemeriksaan atasan, tanda tangan digital, dan
            monitoring KP4 Universitas Diponegoro.
          </p>
        </div>

        {access && access.canSeeMenu ? (
          <div className="kp4-tabs" role="tablist" aria-label="Sub-menu KP4">
            {access.canBuat ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "buat"}
                className={`kp4-tab-btn${activeTab === "buat" ? " is-active" : ""}`}
                onClick={() => switchTab("buat")}
              >
                <FilePlus2 size={15} />
                <span>Buat KP4</span>
              </button>
            ) : null}

            {access.canReview ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "review"}
                className={`kp4-tab-btn${activeTab === "review" ? " is-active" : ""}`}
                onClick={() => switchTab("review")}
              >
                <ClipboardCheck size={15} />
                <span>Review KP4</span>
                {access.pendingReviewCount > 0 ? (
                  <span className="kp4-tab-badge">{access.pendingReviewCount}</span>
                ) : null}
              </button>
            ) : null}

            {access.canDashboard ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "dashboard"}
                className={`kp4-tab-btn${activeTab === "dashboard" ? " is-active" : ""}`}
                onClick={() => switchTab("dashboard")}
              >
                <BarChart3 size={15} />
                <span>Dashboard</span>
              </button>
            ) : null}

            {access.canPengaturan ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "pengaturan"}
                className={`kp4-tab-btn${activeTab === "pengaturan" ? " is-active" : ""}`}
                onClick={() => switchTab("pengaturan")}
              >
                <Settings2 size={15} />
                <span>Pengaturan Admin</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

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
          {activeTab === "buat" && access.canBuat ? (
            <Kp4BuatWizard onSubmitted={() => void refreshAccess("buat")} />
          ) : null}
          {activeTab === "review" && access.canReview ? (
            <Kp4ReviewPanel
              isAdmin={access.isAdmin}
              onReviewed={() => void refreshAccess("review")}
            />
          ) : null}
          {activeTab === "dashboard" && access.canDashboard ? <Kp4DashboardPanel /> : null}
          {activeTab === "pengaturan" && access.canPengaturan ? (
            <Kp4AdminSettingsPanel onAccessChanged={() => void refreshAccess("pengaturan")} />
          ) : null}
        </>
      )}
    </div>
  );
}
