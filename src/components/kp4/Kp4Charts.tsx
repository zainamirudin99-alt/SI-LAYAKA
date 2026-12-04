"use client";

import React from "react";

export interface DonutSlice {
  key: string;
  label: string;
  count: number;
  percent: number;
  color: string;
}

export function Kp4DonutChart({
  slices,
  centerValue,
  centerLabel,
  ariaLabel,
}: {
  slices: DonutSlice[];
  centerValue: string;
  centerLabel: string;
  ariaLabel: string;
}) {
  const total = slices.reduce((acc, s) => acc + Math.max(0, s.count), 0);
  const radius = 64;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "center",
        gap: 20,
      }}
    >
      <div style={{ position: "relative", width: 176, height: 176, flexShrink: 0 }}>
        <svg viewBox="0 0 180 180" width="176" height="176" role="img" aria-label={ariaLabel}>
          <circle
            cx="90"
            cy="90"
            r={radius}
            fill="none"
            stroke="var(--border)"
            strokeWidth={strokeWidth}
            opacity="0.35"
          />
          {total > 0
            ? slices.map((slice) => {
                if (slice.count <= 0) return null;
                const frac = slice.count / total;
                const dash = frac * circumference;
                const offset = -cumulative * circumference;
                cumulative += frac;
                return (
                  <circle
                    key={slice.key}
                    cx="90"
                    cy="90"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${dash} ${circumference}`}
                    strokeDashoffset={offset}
                    transform="rotate(-90 90 90)"
                  >
                    <title>{`${slice.label}: ${slice.count} (${slice.percent}%)`}</title>
                  </circle>
                );
              })
            : null}
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            pointerEvents: "none",
            padding: 16,
          }}
        >
          <span style={{ fontSize: 22, fontWeight: 800, color: "var(--text)", lineHeight: 1.1 }}>
            {centerValue}
          </span>
          <span style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>
            {centerLabel}
          </span>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: "1 1 200px", minWidth: 180 }}>
        {slices.map((slice) => (
          <div
            key={slice.key}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              fontSize: 12.5,
              padding: "5px 8px",
              borderRadius: 8,
              background: "var(--surface-alt)",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 3,
                  background: slice.color,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  color: "var(--text)",
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {slice.label}
              </span>
            </span>
            <span style={{ fontWeight: 800, color: "var(--text)", whiteSpace: "nowrap" }}>
              {slice.count}{" "}
              <span style={{ fontWeight: 500, color: "var(--text-muted)", fontSize: 11 }}>
                ({slice.percent}%)
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Kp4HorizontalBarChart({
  items,
  emptyMessage = "Belum ada data pengajuan KP4 pada filter ini.",
}: {
  items: Array<{
    unit: string;
    total: number;
    selesai: number;
    dalamProses: number;
    belumDiproses: number;
  }>;
  emptyMessage?: string;
}) {
  if (!items || items.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
        {emptyMessage}
      </div>
    );
  }

  const maxVal = Math.max(1, ...items.map((i) => i.total));
  const visible = items.slice(0, 12);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {visible.map((row) => {
        const pctTotal = Math.max(4, Math.round((row.total / maxVal) * 100));
        const pctDone = row.total > 0 ? Math.round((row.selesai / row.total) * 100) : 0;
        const pctProc = row.total > 0 ? Math.round((row.dalamProses / row.total) * 100) : 0;
        return (
          <div key={row.unit} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                fontSize: 12.5,
              }}
            >
              <span
                style={{
                  fontWeight: 600,
                  color: "var(--text)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={row.unit}
              >
                {row.unit}
              </span>
              <span style={{ fontWeight: 800, color: "var(--text)", whiteSpace: "nowrap" }}>
                {row.total} pengajuan
              </span>
            </div>
            <div
              style={{
                width: "100%",
                height: 12,
                borderRadius: 999,
                background: "var(--surface-alt)",
                overflow: "hidden",
                border: "1px solid var(--border)",
              }}
              title={`Selesai: ${row.selesai} | Dalam Proses: ${row.dalamProses} | Belum Diproses: ${row.belumDiproses}`}
            >
              <div
                style={{
                  width: `${pctTotal}%`,
                  height: "100%",
                  display: "flex",
                }}
              >
                {row.selesai > 0 ? (
                  <div style={{ width: `${pctDone}%`, background: "#10b981" }} />
                ) : null}
                {row.dalamProses > 0 ? (
                  <div style={{ width: `${pctProc}%`, background: "#f59e0b" }} />
                ) : null}
                {row.belumDiproses > 0 ? (
                  <div style={{ flex: 1, background: "#64748b" }} />
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
      {items.length > 12 ? (
        <div style={{ fontSize: 11.5, color: "var(--text-muted)", textAlign: "right" }}>
          Menampilkan 12 unit teratas dari {items.length} unit.
        </div>
      ) : null}
    </div>
  );
}

export function Kp4MonthlyTrendChart({
  data,
  yearLabel,
}: {
  data: Array<{ monthIndex: number; label: string; total: number; selesai: number }>;
  yearLabel: string;
}) {
  const maxVal = Math.max(1, ...data.map((d) => d.total));
  const chartW = 540;
  const chartH = 190;
  const padL = 32;
  const padR = 14;
  const padT = 18;
  const padB = 28;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const slotW = plotW / 12;

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg
        viewBox={`0 0 ${chartW} ${chartH}`}
        style={{ width: "100%", minWidth: 380, height: "auto", display: "block" }}
        role="img"
        aria-label={`Diagram Tren Pengajuan KP4 Bulanan ${yearLabel}`}
      >
        {[0, 0.5, 1].map((ratio) => {
          const yPos = padT + plotH * (1 - ratio);
          const tickVal = Math.round(maxVal * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                y1={yPos}
                x2={chartW - padR}
                y2={yPos}
                stroke="var(--border)"
                strokeDasharray="3 3"
                opacity="0.6"
              />
              <text
                x={padL - 6}
                y={yPos + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {data.map((d, idx) => {
          const barW = Math.max(12, slotW * 0.56);
          const x = padL + idx * slotW + (slotW - barW) / 2;
          const totalH = (d.total / maxVal) * plotH;
          const doneH = (d.selesai / maxVal) * plotH;
          const yTotal = padT + plotH - totalH;
          const yDone = padT + plotH - doneH;

          return (
            <g key={d.monthIndex}>
              <rect
                x={x}
                y={yTotal}
                width={barW}
                height={Math.max(2, totalH)}
                rx="4"
                fill="var(--primary)"
                opacity="0.35"
              >
                <title>{`${d.label}: ${d.total} pengajuan (${d.selesai} selesai/disetujui)`}</title>
              </rect>
              {d.selesai > 0 ? (
                <rect
                  x={x}
                  y={yDone}
                  width={barW}
                  height={Math.max(2, doneH)}
                  rx="4"
                  fill="#10b981"
                />
              ) : null}
              {d.total > 0 ? (
                <text
                  x={x + barW / 2}
                  y={Math.max(11, yTotal - 4)}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="700"
                  fill="var(--text)"
                >
                  {d.total}
                </text>
              ) : null}
              <text
                x={x + barW / 2}
                y={chartH - 8}
                textAnchor="middle"
                fontSize="10"
                fill="var(--text-muted)"
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          gap: 16,
          marginTop: 6,
          fontSize: 11.5,
          color: "var(--text-muted)",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: 3,
              background: "var(--primary)",
              opacity: 0.45,
            }}
          />
          Total Pengajuan
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: "#10b981" }} />
          Disetujui / Selesai
        </span>
      </div>
    </div>
  );
}
