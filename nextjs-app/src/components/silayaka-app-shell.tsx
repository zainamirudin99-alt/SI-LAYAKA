"use client";

import React, { useEffect } from "react";

interface SiLayakaAppShellProps {
  html: string;
}

function loadExternalScript(src: string): Promise<void> {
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

const StaticDomContainer = React.memo(
  function StaticDomContainer({ html }: SiLayakaAppShellProps) {
    return (
      <div
        id="silayaka-dom-host"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  },
  () => true
);

export function SiLayakaAppShell({ html }: SiLayakaAppShellProps) {
  useEffect(() => {
    // 1. Boot core SI-LAYAKA client immediately so Login / Session / Theme never wait on CDNs
    void loadExternalScript("/si-layaka-client.js").catch((err) => {
      console.error("[SI-LAYAKA] Client runtime error:", err);
    });

    // 2. Load non-critical document/chart vendor libraries off the critical path
    // docx-preview depends on global JSZip, so chain jszip -> docx-preview
    void loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js")
      .then(() =>
        loadExternalScript(
          "https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js"
        )
      )
      .catch((err) => console.warn("[SI-LAYAKA] Optional DOCX preview vendor load skipped:", err));

    void loadExternalScript("https://cdn.jsdelivr.net/npm/chart.js").catch((err) =>
      console.warn("[SI-LAYAKA] Optional Chart.js vendor load skipped:", err)
    );

    void loadExternalScript(
      "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
    ).catch((err) => console.warn("[SI-LAYAKA] Optional XLSX vendor load skipped:", err));
  }, []);

  return <StaticDomContainer html={html} />;
}
