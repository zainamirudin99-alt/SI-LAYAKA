"use client";

import React from "react";

export interface ViewSliceItem {
  id: string;
  html: string;
}

const MemoHtmlSlice = React.memo(
  function MemoHtmlSlice({ html }: { html: string }) {
    return (
      <div
        style={{ display: "contents" }}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  },
  () => true
);

export function DomainViewPanels({ views }: { views: ViewSliceItem[] }) {
  return (
    <>
      {views.map((view) => (
        <MemoHtmlSlice key={view.id} html={view.html} />
      ))}
    </>
  );
}

export function LegacyModalsHost({ html }: { html: string }) {
  return <MemoHtmlSlice html={html} />;
}
