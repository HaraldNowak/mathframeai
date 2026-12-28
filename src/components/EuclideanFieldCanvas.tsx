import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type CompiledProgram,
  computeFieldBounds,
  evalSafeForPlot,
  formatPiTick,
  isDarkColor,
  surfaceGradientCss,
  valueToSurfaceColorRGB,
} from '../utils/exprEngine';

interface EuclideanFieldCanvasProps {
  program: CompiledProgram;
  yCoord: number;
  timeCoord: number;
  paramValues?: Record<string, number>;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  customZRange?: { min: number; max: number } | null;
  bgColor: string;
  lowColor: string;
  highColor: string;
  probeX: number | null;
  pinnedX: number | null;
  showVector: boolean;
  piTicks: boolean;
  onChangeY: (y: number) => void;
  onHoverX: (x: number | null) => void;
  onPinX: (x: number | null) => void;
}

export const EuclideanFieldCanvas: React.FC<EuclideanFieldCanvasProps> = ({
  program,
  yCoord,
  timeCoord,
  paramValues,
  xMin,
  xMax,
  yMin,
  yMax,
  customZRange,
  bgColor,
  lowColor,
  highColor,
  probeX,
  pinnedX,
  showVector,
  piTicks,
  onChangeY,
  onHoverX,
  onPinX,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 520, height: 420 });
  const draggingYRef = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(260, Math.floor(entry.contentRect.width));
        const h = Math.max(220, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pad = { top: 24, right: 20, bottom: 40, left: 52 };
  const plotW = Math.max(20, size.width - pad.left - pad.right);
  const plotH = Math.max(20, size.height - pad.top - pad.bottom);

  const xSpan = Math.max(1e-6, xMax - xMin);
  const ySpan = Math.max(1e-6, yMax - yMin);

  const autoBounds = useMemo(
    () => computeFieldBounds(program, xMin, xMax, yMin, yMax, 0, paramValues),
    [program, xMin, xMax, yMin, yMax, paramValues]
  );

  const { fieldBitmap, bounds } = useMemo(() => {
    if (typeof document === 'undefined') {
      return {
        fieldBitmap: null,
        bounds: { minVal: -1, maxVal: 1, negScale: 1, posScale: 1 },
      };
    }
    const hasCustom =
      customZRange &&
      Number.isFinite(customZRange.min) &&
      Number.isFinite(customZRange.max) &&
      customZRange.max > customZRange.min;

    const b = hasCustom
      ? {
          minVal: customZRange.min,
          maxVal: customZRange.max,
          negScale: customZRange.min < 0 ? Math.max(1e-6, Math.abs(customZRange.min)) : 1,
          posScale: customZRange.max > 0 ? Math.max(1e-6, customZRange.max) : 1,
        }
      : autoBounds;
    const offscreen = document.createElement('canvas');
    const scale = Math.min(1, 360 / plotW);
    const w = Math.max(20, Math.floor(plotW * scale));
    const h = Math.max(20, Math.floor(plotH * scale));
    offscreen.width = w;
    offscreen.height = h;
    const octx = offscreen.getContext('2d');
    if (!octx) return { fieldBitmap: null, bounds: b };

    const img = octx.createImageData(w, h);
    const data = img.data;

    for (let py = 0; py < h; py++) {
      const yVal = yMax - ((py + 0.5) / h) * (yMax - yMin);
      for (let px = 0; px < w; px++) {
        const xVal = xMin + ((px + 0.5) / w) * (xMax - xMin);
        const z = evalSafeForPlot(program, xVal, yVal, 0, timeCoord, paramValues);
        const [rCol, gCol, bCol] = valueToSurfaceColorRGB(
          z,
          b.minVal,
          b.maxVal,
          lowColor,
          highColor
        );
        const idx = (py * w + px) * 4;
        data[idx] = rCol;
        data[idx + 1] = gCol;
        data[idx + 2] = bCol;
        data[idx + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    return { fieldBitmap: offscreen, bounds: b };
  }, [program, timeCoord, paramValues, autoBounds, plotW, plotH, xMin, xMax, yMin, yMax, customZRange, lowColor, highColor]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.floor(size.width * dpr);
    const targetH = Math.floor(size.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const darkBg = isDarkColor(bgColor);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, size.width, size.height);

    const toPxX = (x: number) => pad.left + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPxY = (y: number) => pad.top + ((yMax - y) / (yMax - yMin)) * plotH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    if (fieldBitmap) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fieldBitmap, pad.left, pad.top, plotW, plotH);
    }

    // Axes intersecting at origin (0, 0)
    const ox = toPxX(0);
    const oy = toPxY(0);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, oy);
    ctx.lineTo(pad.left + plotW, oy);
    ctx.moveTo(ox, pad.top);
    ctx.lineTo(ox, pad.top + plotH);
    ctx.stroke();

    // Active horizontal slice line y = yCoord
    const sliceY = toPxY(yCoord);
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad.left, sliceY);
    ctx.lineTo(pad.left + plotW, sliceY);
    ctx.stroke();

    ctx.fillStyle = '#0284C7';
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = sliceY < pad.top + 18 ? 'top' : 'bottom';
    ctx.fillText(
      `y = ${yCoord.toFixed(2)}`,
      pad.left + 6,
      sliceY < pad.top + 18 ? sliceY + 4 : sliceY - 4
    );

    // Distance vector right triangle from (0,0) to (activeX, yCoord)
    const activeX = probeX ?? pinnedX;
    if (showVector && activeX !== null && activeX >= xMin && activeX <= xMax) {
      const px = toPxX(activeX);
      const py = sliceY;
      const dist = Math.hypot(activeX, yCoord);

      ctx.fillStyle = 'rgba(217, 119, 6, 0.12)';
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(px, oy);
      ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(px, oy);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(px, py);
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(ox, oy, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#D97706';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const midX = (ox + px) / 2;
      const midY = (oy + py) / 2;
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const label = `d = ${dist.toFixed(2)}`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fillRect(midX - tw / 2 - 4, midY - 9, tw + 8, 18);
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(midX - tw / 2 - 4, midY - 9, tw + 8, 18);
      ctx.fillStyle = '#B45309';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, midX, midY);
    }

    ctx.restore();

    ctx.strokeStyle = darkBg ? '#334155' : '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    const xTickStep = piTicks
      ? xSpan / Math.PI <= 8
        ? Math.PI
        : 2 * Math.PI
      : Math.max(0.5, Number((xSpan / 6).toPrecision(1)));
    const yTickStep = piTicks
      ? ySpan / Math.PI <= 8
        ? Math.PI
        : 2 * Math.PI
      : Math.max(0.5, Number((ySpan / 6).toPrecision(1)));
    ctx.fillStyle = darkBg ? '#CBD5E1' : '#475569';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const startTickX = Math.ceil(xMin / xTickStep) * xTickStep;
    for (let x = startTickX; x <= xMax + xTickStep * 0.001; x += xTickStep) {
      const px = toPxX(x);
      if (px < pad.left + 14 || px > pad.left + plotW - 14) continue;
      ctx.fillText(piTicks ? formatPiTick(x) : x.toFixed(1), px, pad.top + plotH + 8);
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const startTickY = Math.ceil(yMin / yTickStep) * yTickStep;
    for (let y = startTickY; y <= yMax + yTickStep * 0.001; y += yTickStep) {
      const py = toPxY(y);
      if (py < pad.top + 10 || py > pad.top + plotH - 10) continue;
      ctx.fillText(piTicks ? formatPiTick(y) : y.toFixed(1), pad.left - 8, py);
    }

    ctx.fillStyle = darkBg ? '#F1F5F9' : '#334155';
    ctx.font = '500 11px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('x', pad.left + plotW - 4, pad.top + plotH + 28);

    ctx.save();
    ctx.translate(14, pad.top + 8);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('y', 0, 0);
    ctx.restore();
  }, [
    size,
    fieldBitmap,
    bgColor,
    yCoord,
    xMin,
    xMax,
    yMin,
    yMax,
    probeX,
    pinnedX,
    showVector,
    piTicks,
    plotW,
    plotH,
    xSpan,
    ySpan,
  ]);

  const coordsFromEvent = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    if (
      lx < pad.left ||
      lx > pad.left + plotW ||
      ly < pad.top ||
      ly > pad.top + plotH
    ) {
      return null;
    }
    const x = xMin + ((lx - pad.left) / plotW) * (xMax - xMin);
    const y = yMax - ((ly - pad.top) / plotH) * (yMax - yMin);
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = coordsFromEvent(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingYRef.current = true;
    const clampedY = Math.max(yMin, Math.min(yMax, Number(pt.y.toFixed(2))));
    onChangeY(clampedY);
    onPinX(pt.x);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = coordsFromEvent(e.clientX, e.clientY);
    if (!pt) {
      onHoverX(null);
      return;
    }
    onHoverX(pt.x);
    if (draggingYRef.current) {
      const clampedY = Math.max(yMin, Math.min(yMax, Number(pt.y.toFixed(2))));
      onChangeY(clampedY);
    }
  };

  const handlePointerUp = () => {
    draggingYRef.current = false;
  };

  const darkBg = isDarkColor(bgColor);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden"
      style={{ backgroundColor: bgColor }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          draggingYRef.current = false;
          onHoverX(null);
        }}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      <div
        className={`pointer-events-none absolute right-3 bottom-12 flex items-center gap-2 border px-2.5 py-1.5 backdrop-blur-sm ${
          darkBg
            ? 'border-slate-700 bg-slate-900/90 text-slate-300'
            : 'border-slate-200 bg-white/95 text-slate-700'
        }`}
      >
        <span className="font-mono text-[10px] tabular-nums">
          {bounds.minVal.toFixed(2)}
        </span>
        <div
          className={`h-2.5 w-24 border ${darkBg ? 'border-slate-600' : 'border-slate-200'}`}
          style={{
            background: surfaceGradientCss(lowColor, highColor),
          }}
        />
        <span className="font-mono text-[10px] tabular-nums">
          {bounds.maxVal.toFixed(2)}
        </span>
      </div>

      <div
        className={`pointer-events-none absolute top-3 right-3 border px-2.5 py-1 text-[11px] backdrop-blur-sm ${
          darkBg
            ? 'border-slate-700 bg-slate-900/90 text-slate-300'
            : 'border-slate-200 bg-white/95 text-slate-600'
        }`}
      >
        Click or drag vertically to set y
      </div>
    </div>
  );
};
