"use client";

import React, { useEffect } from "react";
import { LoginScreen } from "@/components/auth/LoginScreen";
import { SidebarNav } from "@/components/layout/SidebarNav";
import { TopbarHeader } from "@/components/layout/TopbarHeader";
import { ReadOnlyDocDialog } from "@/components/modals/ReadOnlyDocDialog";
import {
  DomainViewPanels,
  LegacyModalsHost,
  type ViewSliceItem,
} from "@/components/views/DomainViewPanels";

interface SiLayakaWorkspaceProps {
  logosHtml: string;
  views: ViewSliceItem[];
  legacyModalsHtml: string;
}

function loadScriptDeferred(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.defer = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.appendChild(script);
  });
}

export function SiLayakaWorkspace({
  logosHtml,
  views,
  legacyModalsHtml,
}: SiLayakaWorkspaceProps) {
  useEffect(() => {
    // 1. Boot SI-LAYAKA business & state runtime immediately (zero CDN block)
    void loadScriptDeferred("/si-layaka-client.js").catch((err) => {
      console.error("[SI-LAYAKA] Client runtime error:", err);
    });

    // 2. Defer non-critical document preview & analytics libraries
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
  }, []);

  return (
    <>
      {/* Hidden compatibility theme trigger expected by legacy initTheme/updateThemeIcon */}
      <div className="theme-toggle" style={{ display: "none" }} aria-hidden="true">
        <span id="themeLabel">Light</span>
        <button id="themeToggleBtn" type="button">
          🌙
        </button>
      </div>

      {/* Native React/Next.js Login & Register Screen */}
      <LoginScreen logosHtml={logosHtml} />

      {/* Native React/Next.js App Shell (Sidebar + Topbar + 11 Modular Domain View Slices) */}
      <div id="appShell">
        <div className="app-layout">
          <SidebarNav />
          <main className="main-content">
            <TopbarHeader />
            <DomainViewPanels views={views} />
          </main>
        </div>
      </div>

      {/* Legacy Workflow Modals + Native HTML <dialog> Read-Only Document Viewer */}
      <LegacyModalsHost html={legacyModalsHtml} />
      <ReadOnlyDocDialog />
    </>
  );
}
