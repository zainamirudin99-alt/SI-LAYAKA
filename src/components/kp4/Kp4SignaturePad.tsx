"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Eye, RotateCcw } from "lucide-react";
import { KP4_ALLOWED_INK_COLORS, type Kp4InkColor } from "@/lib/kp4/constants";

export interface Kp4SignatureResult {
  dataUrl: string;
  inkColor: Kp4InkColor;
  strokeWidth: number;
}

interface Kp4SignaturePadProps {
  signerLabel: string;
  signerName: string;
  signerNip: string;
  onChange: (result: Kp4SignatureResult | null) => void;
  disabled?: boolean;
}

export function Kp4SignaturePad({
  signerLabel,
  signerName,
  signerNip,
  onChange,
  disabled = false,
}: Kp4SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const hasStrokeRef = useRef(false);

  const [inkColor, setInkColor] = useState<Kp4InkColor>("#111827");
  const [strokeWidth, setStrokeWidth] = useState<number>(3.5);
  const [hasStroke, setHasStroke] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(300, Math.round(rect.width || 560));
    const height = 210;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(dpr, dpr);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
      }
    }
  }, []);

  useEffect(() => {
    setupCanvas();
  }, [setupCanvas]);

  const exportNormalizedPng = useCallback((source: HTMLCanvasElement): string => {
    try {
      const ctx = source.getContext("2d");
      if (!ctx) return source.toDataURL("image/png");
      const { width, height } = source;
      const imgData = ctx.getImageData(0, 0, width, height).data;

      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (imgData[(y * width + x) * 4 + 3] > 12) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return source.toDataURL("image/png");

      const cropW = Math.max(4, maxX - minX + 1);
      const cropH = Math.max(4, maxY - minY + 1);

      // Kanvas 465x216 (rasio tepat 155:72 sesuai penyisipan Google Docs & DOCX)
      // dengan pemangkasan margin kosong + penskalaan proporsional (1:1, tanpa gepeng).
      const targetW = 465;
      const targetH = 216;
      const out = document.createElement("canvas");
      out.width = targetW;
      out.height = targetH;
      const outCtx = out.getContext("2d");
      if (!outCtx) return source.toDataURL("image/png");

      const padX = Math.round(targetW * 0.05);
      const padY = Math.round(targetH * 0.06);
      const scale = Math.min((targetW - padX * 2) / cropW, (targetH - padY * 2) / cropH);
      const drawW = Math.max(1, Math.round(cropW * scale));
      const drawH = Math.max(1, Math.round(cropH * scale));
      const dx = Math.floor((targetW - drawW) / 2);
      const dy = Math.floor((targetH - drawH) / 2);

      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = "high";
      outCtx.drawImage(source, minX, minY, cropW, cropH, dx, dy, drawW, drawH);
      return out.toDataURL("image/png");
    } catch {
      return source.toDataURL("image/png");
    }
  }, []);

  const emitSnapshot = useCallback(
    (color: Kp4InkColor, width: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !hasStrokeRef.current) {
        setPreviewDataUrl(null);
        onChange(null);
        return;
      }
      const dataUrl = exportNormalizedPng(canvas);
      setPreviewDataUrl(dataUrl);
      onChange({ dataUrl, inkColor: color, strokeWidth: width });
    },
    [exportNormalizedPng, onChange]
  );

  const getRelativePoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    setupCanvas();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    canvas.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e);
    drawingRef.current = true;
    lastPointRef.current = pt;

    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();

    hasStrokeRef.current = true;
    setHasStroke(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !lastPointRef.current) return;

    const pt = getRelativePoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    emitSnapshot(inkColor, strokeWidth);
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    hasStrokeRef.current = false;
    setHasStroke(false);
    setPreviewDataUrl(null);
    setShowPreview(false);
    onChange(null);
  };

  return (
    <div className="kp4-sig-wrap">
      <div className="kp4-sig-toolbar">
        <div className="kp4-sig-colors">
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)" }}>
            Warna Tinta:
          </span>
          {KP4_ALLOWED_INK_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              disabled={disabled}
              className={`kp4-color-dot${inkColor === c.value ? " is-active" : ""}`}
              style={{ background: c.value }}
              title={`Tinta ${c.label}`}
              aria-label={`Pilih tinta ${c.label}`}
              onClick={() => setInkColor(c.value)}
            >
              {inkColor === c.value ? <Check size={14} color="#ffffff" strokeWidth={3} /> : null}
            </button>
          ))}
        </div>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 12,
            fontWeight: 700,
            color: "var(--text-muted)",
          }}
        >
          <span>Ketebalan ({strokeWidth.toFixed(1)}px):</span>
          <input
            type="range"
            min={2}
            max={7}
            step={0.5}
            value={strokeWidth}
            disabled={disabled}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            aria-label="Pengaturan ketebalan garis tanda tangan"
          />
        </label>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            disabled={!hasStroke || disabled}
            onClick={() => setShowPreview((prev) => !prev)}
          >
            <Eye size={14} />
            <span>{showPreview ? "Tutup Preview" : "Preview TTD"}</span>
          </button>
          <button
            type="button"
            className="kp4-btn kp4-btn-sm"
            disabled={!hasStroke || disabled}
            onClick={handleClear}
          >
            <RotateCcw size={14} />
            <span>Hapus / Ulangi</span>
          </button>
        </div>
      </div>

      <div className="kp4-sig-canvas-box">
        <canvas
          ref={canvasRef}
          className="kp4-sig-canvas"
          aria-label={`Area gambar tanda tangan ${signerLabel}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
        <div className="kp4-sig-guide" aria-hidden="true" />
        {!hasStroke ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              color: "#94a3b8",
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            Gambar tanda tangan {signerLabel} di sini (mouse atau layar sentuh)
          </div>
        ) : null}
      </div>

      {showPreview && previewDataUrl ? (
        <div className="kp4-sig-preview-box">
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", marginBottom: 8 }}>
            Preview Tanda Tangan Sebelum Disimpan
          </div>
          <img src={previewDataUrl} alt={`Preview tanda tangan ${signerLabel}`} />
          <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", marginTop: 6 }}>
            {signerName}
          </div>
          <div style={{ fontSize: 11, color: "#475569" }}>NIP. {signerNip}</div>
        </div>
      ) : null}

      <p className="kp4-helper">
        Tanda tangan elektronik internal SI-LAYAKA mencatat identitas penanda tangan, stempel waktu,
        dan sidik hash integritas SHA-256 (bukan TTE tersertifikasi BSrE).
      </p>
    </div>
  );
}
