import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, PinOff, Maximize2 } from 'lucide-react';
import {
  type CompiledProgram,
  evalParamPoint,
  evalSafeForPlot,
  evalSeriesSafeForPlot,
  evaluatePoint,
  findIntersections,
  findZeroCrossings,
  formatPiTick,
  getSeriesColor,
  hexToRgb,
  isDarkColor,
} from '../utils/exprEngine';

interface SincCurveCanvasProps {
  program: CompiledProgram;
  yCoord: number;
  timeCoord: number;
  paramValues?: Record<string, number>;
  tMin?: number;
  tMax?: number;
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  onViewportChange: (next: {
    xMin: number;
    xMax: number;
    zMin: number;
    zMax: number;
  }) => void;
  onResetViewport: () => void;
  onAutoFitY: () => void;
  showZeroRef: boolean;
  showZeros: boolean;
  showTangent: boolean;
  piTicks: boolean;
  bgColor: string;
  seriesColors?: string[];
  probeX: number | null;
  pinnedX: number | null;
  probeT?: number | null;
  pinnedT?: number | null;
  onHoverX: (x: number | null) => void;
  onPinX: (x: number | null) => void;
  onHoverT?: (t: number | null) => void;
  onPinT?: (t: number | null) => void;
  canvasRefExternal?: React.RefObject<HTMLCanvasElement | null>;
}

function getNiceStep(range: number, targetTicks: number): number {
  const rough = Math.max(1e-6, range) / targetTicks;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow10;
  let step = 1;
  if (norm < 1.5) step = 1;
  else if (norm < 3) step = 2;
  else if (norm < 7) step = 5;
  else step = 10;
  return step * pow10;
}

export const SincCurveCanvas: React.FC<SincCurveCanvasProps> = ({
  program,
  yCoord,
  timeCoord,
  paramValues,
  tMin = 0,
  tMax = 2 * Math.PI,
  xMin,
  xMax,
  zMin,
  zMax,
  onViewportChange,
  onResetViewport,
  onAutoFitY,
  showZeroRef,
  showZeros,
  showTangent,
  piTicks,
  bgColor,
  seriesColors,
  probeX,
  pinnedX,
  probeT = null,
  pinnedT = null,
  onHoverX,
  onPinX,
  onHoverT,
  onPinT,
  canvasRefExternal,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = canvasRefExternal ?? internalCanvasRef;
  const paramSamplesRef = useRef<{ t: number; px: number; py: number }[]>([]);
  const [size, setSize] = useState({ width: 700, height: 420 });
  const dragStateRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startClientX: number;
    startClientY: number;
    startXMin: number;
    startXMax: number;
    startZMin: number;
    startZMax: number;
  } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    anchorX: number;
    anchorZ: number;
    startXSpan: number;
    startZSpan: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(280, Math.floor(entry.contentRect.width));
        const h = Math.max(240, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pad = { top: 24, right: 24, bottom: 40, left: 60 };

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

    const plotW = size.width - pad.left - pad.right;
    const plotH = size.height - pad.top - pad.bottom;
    if (plotW <= 10 || plotH <= 10) return;

    const toPxX = (x: number) => pad.left + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPxZ = (z: number) => pad.top + ((zMax - z) / (zMax - zMin)) * plotH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const isParam2D = program.mode === 'param2d';
    const xRange = xMax - xMin;
    const zRange = zMax - zMin;
    const usePiTicks = piTicks && !isParam2D;

    let xStep: number;
    if (usePiTicks) {
      const piRatio = xRange / Math.PI;
      if (piRatio <= 5) xStep = Math.PI / 2;
      else if (piRatio <= 12) xStep = Math.PI;
      else if (piRatio <= 24) xStep = 2 * Math.PI;
      else xStep = 4 * Math.PI;
    } else {
      xStep = getNiceStep(xRange, 8);
    }

    const zStep = getNiceStep(zRange, 6);

    ctx.strokeStyle = darkBg ? 'rgba(148, 163, 184, 0.16)' : '#F1F5F9';
    ctx.lineWidth = 1;

    const firstX = Math.ceil(xMin / xStep) * xStep;
    for (let x = firstX; x <= xMax + xStep * 0.001; x += xStep) {
      const px = toPxX(x);
      ctx.beginPath();
      ctx.moveTo(px, pad.top);
      ctx.lineTo(px, pad.top + plotH);
      ctx.stroke();
    }

    const firstZ = Math.ceil(zMin / zStep) * zStep;
    for (let z = firstZ; z <= zMax + zStep * 0.001; z += zStep) {
      const pz = toPxZ(z);
      ctx.beginPath();
      ctx.moveTo(pad.left, pz);
      ctx.lineTo(pad.left + plotW, pz);
      ctx.stroke();
    }

    // Principal axes (x=0, f=0)
    ctx.strokeStyle = darkBg ? 'rgba(148, 163, 184, 0.45)' : '#CBD5E1';
    ctx.lineWidth = 1.25;
    if (0 >= zMin && 0 <= zMax) {
      const pz0 = toPxZ(0);
      ctx.beginPath();
      ctx.moveTo(pad.left, pz0);
      ctx.lineTo(pad.left + plotW, pz0);
      ctx.stroke();
    }
    if (0 >= xMin && 0 <= xMax) {
      const px0 = toPxX(0);
      ctx.beginPath();
      ctx.moveTo(px0, pad.top);
      ctx.lineTo(px0, pad.top + plotH);
      ctx.stroke();
    }

    if (isParam2D) {
      const pCount = Math.max(600, Math.min(2000, Math.floor(plotW * 2)));
      const safeTMin = Number.isFinite(tMin) ? tMin : 0;
      const safeTMax = Number.isFinite(tMax) && tMax > safeTMin ? tMax : safeTMin + 1;
      const pSamples: { t: number; x: number; y: number; px: number; py: number; valid: boolean }[] = [];
      const pickSamples: { t: number; px: number; py: number }[] = [];
      const diagJump = Math.hypot(xRange, zRange) * 1.35;

      for (let i = 0; i <= pCount; i++) {
        const t = safeTMin + (i / pCount) * (safeTMax - safeTMin);
        const pt = evalParamPoint(program, t, timeCoord, paramValues);
        const valid =
          Number.isFinite(pt.x) &&
          Number.isFinite(pt.y) &&
          Math.abs(pt.x) < xRange * 50 + 1000 &&
          Math.abs(pt.y) < zRange * 50 + 1000;
        const px = valid ? toPxX(pt.x) : 0;
        const py = valid ? toPxZ(pt.y) : 0;
        pSamples.push({ t, x: pt.x, y: pt.y, px, py, valid });
        if (valid) {
          pickSamples.push({ t, px, py });
        }
      }
      paramSamplesRef.current = pickSamples;

      ctx.strokeStyle = getSeriesColor(0, darkBg, seriesColors);
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      let penDown = false;
      let prevPt: { x: number; y: number } | null = null;
      for (let i = 0; i < pSamples.length; i++) {
        const s = pSamples[i];
        if (!s.valid) {
          penDown = false;
          prevPt = null;
          continue;
        }
        if (prevPt && Math.hypot(s.x - prevPt.x, s.y - prevPt.y) > diagJump) {
          penDown = false;
        }
        if (!penDown) {
          ctx.moveTo(s.px, s.py);
          penDown = true;
        } else {
          ctx.lineTo(s.px, s.py);
        }
        prevPt = s;
      }
      ctx.stroke();

      // Start (tMin) emerald dot & End (tMax) amber dot
      const firstValid = pSamples.find((s) => s.valid);
      const lastValid = [...pSamples].reverse().find((s) => s.valid);
      if (firstValid) {
        ctx.fillStyle = '#10B981';
        ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(firstValid.px, firstValid.py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (lastValid) {
        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(lastValid.px, lastValid.py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Active parametric probe marker
      const activeT = probeT ?? pinnedT;
      if (activeT !== null && activeT >= safeTMin && activeT <= safeTMax) {
        const pt = evalParamPoint(program, activeT, timeCoord, paramValues);
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          const px = toPxX(pt.x);
          const py = toPxZ(pt.y);
          const isPinned = probeT === null && pinnedT !== null;
          ctx.strokeStyle = isPinned
            ? 'rgba(217, 119, 6, 0.6)'
            : 'rgba(15, 23, 42, 0.3)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(px, pad.top);
          ctx.lineTo(px, pad.top + plotH);
          ctx.moveTo(pad.left, py);
          ctx.lineTo(pad.left + plotW, py);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = isPinned ? '#D97706' : '#0284C7';
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    } else {
      paramSamplesRef.current = [];
      const sampleCount = Math.max(450, Math.min(1600, Math.floor(plotW * 2)));
      const jumpThreshold = zRange * 1.4;

      // Reference y = 0 slice curve when expression depends on y
      if (showZeroRef && program.usesY && Math.abs(yCoord) > 1e-4) {
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        let prevVal: number | null = null;
        let started = false;
        for (let i = 0; i <= sampleCount; i++) {
          const x = xMin + (i / sampleCount) * xRange;
          const val = evalSafeForPlot(program, x, 0, 0, timeCoord, paramValues);
          if (!Number.isFinite(val) || Math.abs(val) > zRange * 20 + 100) {
            started = false;
            prevVal = null;
            continue;
          }
          if (prevVal !== null && Math.abs(val - prevVal) > jumpThreshold) {
            started = false;
          }
          const px = toPxX(x);
          const pz = toPxZ(val);
          if (!started) {
            ctx.moveTo(px, pz);
            started = true;
          } else {
            ctx.lineTo(px, pz);
          }
          prevVal = val;
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const isMulti = program.series.length > 1;

      // Evaluate and draw each series curve (primary last so it stays crisp on top)
      for (let sIdx = program.series.length - 1; sIdx >= 0; sIdx--) {
        const samples: { x: number; px: number; pz: number; val: number; valid: boolean }[] = [];
        for (let i = 0; i <= sampleCount; i++) {
          const x = xMin + (i / sampleCount) * xRange;
          const val = evalSeriesSafeForPlot(program, sIdx, x, yCoord, 0, timeCoord, paramValues);
          const valid = Number.isFinite(val) && Math.abs(val) < zRange * 40 + 1000;
          samples.push({
            x,
            px: toPxX(x),
            pz: valid ? toPxZ(val) : 0,
            val,
            valid,
          });
        }

        // Subtle shaded area under curve only in single-plot mode
        if (!isMulti && sIdx === 0) {
          const zBasePx = toPxZ(Math.max(zMin, Math.min(zMax, 0)));
          const [ar, ag, ab] = hexToRgb(getSeriesColor(0, darkBg, seriesColors));
          ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.09)`;
          let segStart = -1;
          for (let i = 0; i <= samples.length; i++) {
            const s = samples[i];
            const prev = i > 0 ? samples[i - 1] : null;
            const isBreak =
              i === samples.length ||
              !s.valid ||
              (prev && prev.valid && Math.abs(s.val - prev.val) > jumpThreshold);

            if (isBreak) {
              if (segStart !== -1 && i - segStart >= 2) {
                ctx.beginPath();
                ctx.moveTo(samples[segStart].px, zBasePx);
                for (let j = segStart; j < i; j++) {
                  ctx.lineTo(samples[j].px, samples[j].pz);
                }
                ctx.lineTo(samples[i - 1].px, zBasePx);
                ctx.closePath();
                ctx.fill();
              }
              segStart = i < samples.length && s.valid ? i : -1;
            } else if (segStart === -1) {
              segStart = i;
            }
          }
        }

        ctx.strokeStyle = getSeriesColor(sIdx, darkBg, seriesColors);
        ctx.lineWidth = sIdx === 0 ? 2.4 : 2.1;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        let penDown = false;
        let prevValidVal: number | null = null;
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          if (!s.valid) {
            penDown = false;
            prevValidVal = null;
            continue;
          }
          if (prevValidVal !== null && Math.abs(s.val - prevValidVal) > jumpThreshold) {
            penDown = false;
          }
          if (!penDown) {
            ctx.moveTo(s.px, s.pz);
            penDown = true;
          } else {
            ctx.lineTo(s.px, s.pz);
          }
          prevValidVal = s.val;
        }
        ctx.stroke();
      }

      // Zero crossing markers (for single curve) or intersection markers (for multi-plot)
      if (showZeros) {
        if (isMulti) {
          const intersections = findIntersections(
            program,
            yCoord,
            xMin,
            xMax,
            450,
            timeCoord,
            paramValues
          );
          for (const hit of intersections) {
            if (hit.value < zMin || hit.value > zMax) continue;
            const px = toPxX(hit.x);
            const pz = toPxZ(hit.value);
            ctx.fillStyle = darkBg ? '#FB7185' : '#E11D48';
            ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(px, pz, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        } else if (0 >= zMin && 0 <= zMax) {
          const zeros = findZeroCrossings(
            program,
            yCoord,
            xMin,
            xMax,
            400,
            timeCoord,
            paramValues
          );
          for (const z of zeros) {
            const px = toPxX(z.x);
            const pz = toPxZ(0);
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = getSeriesColor(0, darkBg, seriesColors);
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            ctx.arc(px, pz, 3.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      // Central x=0 marker if finite (single-plot mode)
      if (!isMulti && 0 >= xMin && 0 <= xMax) {
        const centerVal = evalSafeForPlot(program, 0, yCoord, 0, timeCoord, paramValues);
        if (Number.isFinite(centerVal) && centerVal >= zMin && centerVal <= zMax) {
          const px0 = toPxX(0);
          const pz0 = toPxZ(centerVal);
          ctx.fillStyle = '#0F172A';
          ctx.beginPath();
          ctx.arc(px0, pz0, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Active probe (hovered or pinned)
      const activeX = probeX ?? pinnedX;
      if (activeX !== null && activeX >= xMin && activeX <= xMax) {
        const pt = evaluatePoint(program, activeX, yCoord, timeCoord, paramValues);
        const isPinned = probeX === null && pinnedX !== null;
        const px = toPxX(activeX);

        ctx.strokeStyle = isPinned
          ? 'rgba(217, 119, 6, 0.65)'
          : 'rgba(15, 23, 42, 0.32)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(px, pad.top);
        ctx.lineTo(px, pad.top + plotH);
        if (!isMulti && Number.isFinite(pt.value)) {
          const pz = toPxZ(pt.value);
          ctx.moveTo(pad.left, pz);
          ctx.lineTo(pad.left + plotW, pz);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (showTangent && Number.isFinite(pt.value) && Number.isFinite(pt.dfDx)) {
          const dxSpan = xRange * 0.045;
          const x1 = activeX - dxSpan;
          const z1 = pt.value - pt.dfDx * dxSpan;
          const x2 = activeX + dxSpan;
          const z2 = pt.value + pt.dfDx * dxSpan;
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.85)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(toPxX(x1), toPxZ(z1));
          ctx.lineTo(toPxX(x2), toPxZ(z2));
          ctx.stroke();
        }

        if (isMulti) {
          for (let sIdx = program.series.length - 1; sIdx >= 0; sIdx--) {
            const val = evalSeriesSafeForPlot(
              program,
              sIdx,
              activeX,
              yCoord,
              0,
              timeCoord,
              paramValues
            );
            if (!Number.isFinite(val)) continue;
            const pz = toPxZ(val);
            ctx.fillStyle = getSeriesColor(sIdx, darkBg, seriesColors);
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(px, pz, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        } else if (Number.isFinite(pt.value)) {
          const pz = toPxZ(pt.value);
          ctx.fillStyle = isPinned ? '#D97706' : getSeriesColor(0, darkBg, seriesColors);
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, pz, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    ctx.restore();

    ctx.strokeStyle = darkBg ? '#334155' : '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    ctx.fillStyle = darkBg ? '#CBD5E1' : '#475569';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let x = firstX; x <= xMax + xStep * 0.001; x += xStep) {
      const px = toPxX(x);
      if (px < pad.left + 14 || px > pad.left + plotW - 14) continue;
      const label = usePiTicks ? formatPiTick(x) : x.toFixed(Math.abs(x) < 10 ? 1 : 0);
      ctx.fillText(label, px, pad.top + plotH + 8);
      ctx.strokeStyle = darkBg ? '#475569' : '#94A3B8';
      ctx.beginPath();
      ctx.moveTo(px, pad.top + plotH);
      ctx.lineTo(px, pad.top + plotH + 4);
      ctx.stroke();
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const decimals = zRange < 1 ? 3 : zRange < 10 ? 2 : 1;
    for (let z = firstZ; z <= zMax + zStep * 0.001; z += zStep) {
      const pz = toPxZ(z);
      if (pz < pad.top + 8 || pz > pad.top + plotH - 8) continue;
      const label = Math.abs(z) < 1e-9 ? '0' : z.toFixed(decimals);
      ctx.fillText(label, pad.left - 8, pz);
      ctx.strokeStyle = darkBg ? '#475569' : '#94A3B8';
      ctx.beginPath();
      ctx.moveTo(pad.left - 4, pz);
      ctx.lineTo(pad.left, pz);
      ctx.stroke();
    }

    ctx.fillStyle = darkBg ? '#F1F5F9' : '#334155';
    ctx.font = '500 11px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      isParam2D ? (program.series.length >= 2 ? 'x(t)' : 't') : 'x',
      pad.left + plotW - 4,
      pad.top + plotH + 28
    );

    ctx.save();
    ctx.translate(14, pad.top + 8);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(
      isParam2D
        ? program.series.length >= 2
          ? 'y(t)'
          : 'f(t)'
        : program.usesY
          ? `f(x, ${yCoord.toFixed(2)})`
          : 'f(x)',
      0,
      0
    );
    ctx.restore();
  }, [
    size,
    program,
    yCoord,
    timeCoord,
    paramValues,
    tMin,
    tMax,
    xMin,
    xMax,
    zMin,
    zMax,
    showZeroRef,
    showZeros,
    showTangent,
    piTicks,
    bgColor,
    seriesColors,
    probeX,
    pinnedX,
    probeT,
    pinnedT,
    canvasRef,
  ]);

  const clientToDataX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const plotW = size.width - pad.left - pad.right;
    if (localX < pad.left || localX > pad.left + plotW) return null;
    return xMin + ((localX - pad.left) / plotW) * (xMax - xMin);
  };

  const clientToNearestParamT = (clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current;
    const samples = paramSamplesRef.current;
    if (!canvas || samples.length === 0) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const plotW = size.width - pad.left - pad.right;
    const plotH = size.height - pad.top - pad.bottom;
    if (lx < pad.left || lx > pad.left + plotW || ly < pad.top || ly > pad.top + plotH) {
      return null;
    }
    let bestT: number | null = null;
    let bestDistSq = 36 * 36;
    for (let i = 0; i < samples.length; i++) {
      const dx = samples[i].px - lx;
      const dy = samples[i].py - ly;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestT = samples[i].t;
      }
    }
    return bestT;
  };

  const clientToPlotFracs = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const plotW = Math.max(1, size.width - pad.left - pad.right);
    const plotH = Math.max(1, size.height - pad.top - pad.bottom);
    return {
      fx: (clientX - rect.left - pad.left) / plotW,
      fz: (clientY - rect.top - pad.top) / plotH,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pointers = pointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      pinchRef.current = null;
      dragStateRef.current = {
        dragging: true,
        moved: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startXMin: xMin,
        startXMax: xMax,
        startZMin: zMin,
        startZMax: zMax,
      };
    } else if (pointers.size === 2) {
      dragStateRef.current = null;
      const [p0, p1] = Array.from(pointers.values());
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      const fracs = clientToPlotFracs(midX, midY);
      const startXSpan = xMax - xMin;
      const startZSpan = zMax - zMin;
      if (fracs) {
        pinchRef.current = {
          startDist: Math.max(10, dist),
          anchorX: xMin + fracs.fx * startXSpan,
          anchorZ: zMax - fracs.fz * startZSpan,
          startXSpan,
          startZSpan,
        };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointers.size === 2 && pinchRef.current) {
      const [p0, p1] = Array.from(pointers.values());
      const dist = Math.max(10, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const midX = (p0.x + p1.x) * 0.5;
      const midY = (p0.y + p1.y) * 0.5;
      const fracs = clientToPlotFracs(midX, midY);
      if (!fracs) return;

      const pinch = pinchRef.current;
      const rawScale = pinch.startDist / dist;
      const nextXSpan = Math.max(0.25, Math.min(400, pinch.startXSpan * rawScale));
      const effectiveScale = nextXSpan / pinch.startXSpan;
      const nextZSpan = pinch.startZSpan * effectiveScale;

      const nextXMin = pinch.anchorX - fracs.fx * nextXSpan;
      const nextXMax = nextXMin + nextXSpan;
      const nextZMax = pinch.anchorZ + fracs.fz * nextZSpan;
      const nextZMin = nextZMax - nextZSpan;

      onViewportChange({
        xMin: nextXMin,
        xMax: nextXMax,
        zMin: nextZMin,
        zMax: nextZMax,
      });
      return;
    }

    const drag = dragStateRef.current;
    if (drag?.dragging) {
      const dxPx = e.clientX - drag.startClientX;
      const dyPx = e.clientY - drag.startClientY;
      if (Math.hypot(dxPx, dyPx) > 3) {
        drag.moved = true;
      }
      const plotW = size.width - pad.left - pad.right;
      const plotH = size.height - pad.top - pad.bottom;
      const dxData = (dxPx / plotW) * (drag.startXMax - drag.startXMin);
      const dzData = (dyPx / plotH) * (drag.startZMax - drag.startZMin);
      onViewportChange({
        xMin: drag.startXMin - dxData,
        xMax: drag.startXMax - dxData,
        zMin: drag.startZMin + dzData,
        zMax: drag.startZMax + dzData,
      });
      return;
    }

    if (program.mode === 'param2d') {
      const t = clientToNearestParamT(e.clientX, e.clientY);
      onHoverT?.(t);
      return;
    }
    const x = clientToDataX(e.clientX);
    onHoverX(x);
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>, allowTapPin: boolean) => {
    const pointers = pointersRef.current;
    const hadMulti = pointers.size >= 2;
    pointers.delete(e.pointerId);

    if (pointers.size < 2) {
      pinchRef.current = null;
    }

    if (pointers.size === 1) {
      const [rem] = Array.from(pointers.values());
      dragStateRef.current = {
        dragging: true,
        moved: true,
        startClientX: rem.x,
        startClientY: rem.y,
        startXMin: xMin,
        startXMax: xMax,
        startZMin: zMin,
        startZMax: zMax,
      };
      return;
    }

    const drag = dragStateRef.current;
    if (allowTapPin && !hadMulti && drag && !drag.moved) {
      if (program.mode === 'param2d') {
        const t = clientToNearestParamT(e.clientX, e.clientY);
        if (t !== null) {
          onPinT?.(t);
        }
      } else {
        const x = clientToDataX(e.clientX);
        if (x !== null) {
          onPinX(x);
        }
      }
    }
    dragStateRef.current = null;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    endPointer(e, true);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    endPointer(e, false);
  };

  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rawFactor = e.ctrlKey
      ? Math.exp(e.deltaY * 0.01)
      : e.deltaY > 0
        ? 1.14
        : 0.88;
    const factor = Math.max(0.75, Math.min(1.33, rawFactor));
    const cursorX = clientToDataX(e.clientX);
    const centerX = cursorX ?? (xMin + xMax) / 2;
    const centerZ = (zMin + zMax) / 2;

    const nextXMin = centerX + (xMin - centerX) * factor;
    const nextXMax = centerX + (xMax - centerX) * factor;
    const nextZMin = centerZ + (zMin - centerZ) * factor;
    const nextZMax = centerZ + (zMax - centerZ) * factor;

    if (nextXMax - nextXMin < 0.25 || nextXMax - nextXMin > 400) return;

    onViewportChange({
      xMin: nextXMin,
      xMax: nextXMax,
      zMin: nextZMin,
      zMax: nextZMax,
    });
  };

  // Native non-passive wheel listener so Windows/Chrome trackpad pinch-zoom (ctrl+wheel)
  // zooms the plot instead of zooming the entire webpage.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => wheelHandlerRef.current(e);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canvasRef]);

  const zoomBy = (factor: number) => {
    const cx = (xMin + xMax) / 2;
    const cz = (zMin + zMax) / 2;
    onViewportChange({
      xMin: cx + (xMin - cx) * factor,
      xMax: cx + (xMax - cx) * factor,
      zMin: cz + (zMin - cz) * factor,
      zMax: cz + (zMax - cz) * factor,
    });
  };

  const isParam2D = program.mode === 'param2d';
  const displayX = probeX ?? pinnedX;
  const displayT = probeT ?? pinnedT;
  const isMulti = !isParam2D && program.series.length > 1;
  const activeParamEval =
    isParam2D && displayT !== null
      ? evalParamPoint(program, displayT, timeCoord, paramValues)
      : null;
  const activeEval =
    !isParam2D && displayX !== null
      ? evaluatePoint(program, displayX, yCoord, timeCoord, paramValues)
      : null;
  const activeSeriesVals =
    !isParam2D && displayX !== null && isMulti
      ? program.series.map((_, idx) =>
          evalSeriesSafeForPlot(program, idx, displayX, yCoord, 0, timeCoord, paramValues)
        )
      : null;

  const darkBg = isDarkColor(bgColor);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden overscroll-none"
      style={{ backgroundColor: bgColor }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => {
          if (pointersRef.current.size === 0) {
            dragStateRef.current = null;
            onHoverX(null);
            onHoverT?.(null);
          }
        }}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      <div
        className={`pointer-events-auto absolute top-3 right-3 flex items-center gap-1 border p-1 backdrop-blur-sm ${
          darkBg
            ? 'border-slate-700 bg-slate-900/90 text-slate-200'
            : 'border-slate-200 bg-white/95 text-slate-600'
        }`}
      >
        {(isParam2D ? pinnedT !== null : pinnedX !== null) && (
          <button
            type="button"
            onClick={() => (isParam2D ? onPinT?.(null) : onPinX(null))}
            title="Clear pinned probe"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-600 hover:bg-amber-500/10 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PinOff className="h-3.5 w-3.5" />
            <span>Unpin</span>
          </button>
        )}
        <button
          type="button"
          onClick={onAutoFitY}
          title="Auto-fit vertical scale"
          aria-label="Auto-fit vertical scale"
          className={`p-1.5 cursor-pointer ${darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'}`}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          title="Zoom in"
          aria-label="Zoom in"
          className={`p-1.5 cursor-pointer ${darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'}`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.25)}
          title="Zoom out"
          aria-label="Zoom out"
          className={`p-1.5 cursor-pointer ${darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'}`}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetViewport}
          title="Reset viewport"
          aria-label="Reset viewport"
          className={`p-1.5 cursor-pointer ${darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'}`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {activeParamEval && (
        <div
          className={`pointer-events-none absolute top-3 left-16 flex flex-wrap items-center gap-x-2 gap-y-0.5 max-w-[calc(100%-13rem)] border px-2.5 py-1.5 font-mono text-xs tabular-nums backdrop-blur-sm ${
            darkBg
              ? 'border-slate-700 bg-slate-900/90 text-slate-300'
              : 'border-slate-200 bg-white/95 text-slate-700'
          }`}
        >
          <span>
            <span className="text-slate-400">t=</span>
            <span className={`font-medium ${darkBg ? 'text-slate-100' : 'text-slate-900'}`}>
              {activeParamEval.t.toFixed(3)}
            </span>
          </span>
          <span className="text-slate-400">·</span>
          <span>
            <span className="text-slate-400">x=</span>
            <span className={`font-semibold ${darkBg ? 'text-sky-400' : 'text-sky-700'}`}>
              {Number.isFinite(activeParamEval.x) ? activeParamEval.x.toFixed(4) : 'undef'}
            </span>
          </span>
          <span className="text-slate-400">·</span>
          <span>
            <span className="text-slate-400">y=</span>
            <span className={`font-semibold ${darkBg ? 'text-sky-400' : 'text-sky-700'}`}>
              {Number.isFinite(activeParamEval.y) ? activeParamEval.y.toFixed(4) : 'undef'}
            </span>
          </span>
          {program.usesTime && (
            <>
              <span className="text-slate-400">·</span>
              <span>
                <span className="text-slate-400">time=</span>
                <span className={`font-medium ${darkBg ? 'text-slate-100' : 'text-slate-900'}`}>
                  {timeCoord.toFixed(2)}
                </span>
              </span>
            </>
          )}
        </div>
      )}

      {activeEval && (
        <div
          className={`pointer-events-none absolute top-3 left-16 flex flex-wrap items-center gap-x-2 gap-y-0.5 max-w-[calc(100%-13rem)] border px-2.5 py-1.5 font-mono text-xs tabular-nums backdrop-blur-sm ${
            darkBg
              ? 'border-slate-700 bg-slate-900/90 text-slate-300'
              : 'border-slate-200 bg-white/95 text-slate-700'
          }`}
        >
          <span>
            <span className="text-slate-400">x=</span>
            <span className={`font-medium ${darkBg ? 'text-slate-100' : 'text-slate-900'}`}>
              {activeEval.x.toFixed(3)}
            </span>
          </span>
          {isMulti && activeSeriesVals ? (
            program.series.map((s, idx) => (
              <span key={`${s.label}-${idx}`} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2 w-2 shrink-0"
                  style={{ backgroundColor: getSeriesColor(idx, darkBg, seriesColors) }}
                />
                <span className="text-slate-400">{s.label}=</span>
                <span className={`font-semibold ${darkBg ? 'text-slate-100' : 'text-slate-900'}`}>
                  {Number.isFinite(activeSeriesVals[idx])
                    ? activeSeriesVals[idx].toFixed(4)
                    : 'undef'}
                </span>
              </span>
            ))
          ) : (
            <>
              <span className="text-slate-400">·</span>
              <span>
                <span className="text-slate-400">f=</span>
                <span className={`font-semibold ${darkBg ? 'text-sky-400' : 'text-sky-700'}`}>
                  {Number.isFinite(activeEval.value) ? activeEval.value.toFixed(5) : 'undef'}
                </span>
              </span>
              {showTangent && Number.isFinite(activeEval.dfDx) && (
                <>
                  <span className="text-slate-400">·</span>
                  <span>
                    <span className="text-slate-400">f′=</span>
                    <span className={`font-medium ${darkBg ? 'text-amber-400' : 'text-amber-700'}`}>
                      {activeEval.dfDx.toFixed(3)}
                    </span>
                  </span>
                </>
              )}
            </>
          )}
        </div>
      )}

      {isMulti && (
        <div
          className={`pointer-events-none absolute bottom-12 left-16 flex flex-wrap items-center gap-x-3 gap-y-1 border px-2.5 py-1 font-mono text-[10px] backdrop-blur-sm ${
            darkBg
              ? 'border-slate-700 bg-slate-900/90 text-slate-300'
              : 'border-slate-200 bg-white/95 text-slate-700'
          }`}
        >
          {program.series.map((s, idx) => (
            <span key={`${s.label}-${idx}`} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3.5 shrink-0"
                style={{ backgroundColor: getSeriesColor(idx, darkBg, seriesColors) }}
              />
              <span className="font-semibold">{s.label}</span>
              <span className="max-w-[110px] truncate text-slate-400">{s.exprText}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
