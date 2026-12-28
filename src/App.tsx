import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Image as ImageIcon,
  Layers,
  LineChart,
  Minus,
  Pause,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { SincCurveCanvas } from './components/SincCurveCanvas';
import { EuclideanFieldCanvas } from './components/EuclideanFieldCanvas';
import { Surface3DCanvas } from './components/Surface3DCanvas';
import {
  type CustomParamState,
  DEFAULT_CUSTOM_PARAM,
  ParamControl,
} from './components/ParamControl';
import {
  type CompiledProgram,
  type PlotMode,
  DEFAULT_BG_COLOR,
  DEFAULT_HIGH_COLOR,
  DEFAULT_LOW_COLOR,
  EXPRESSION_PRESETS,
  compileExpression,
  computeAutoZRange,
  computeParamBounds,
  evalParamPoint,
  evalSafeForPlot,
  evalSeriesSafeForPlot,
  evaluatePoint,
  findIntersections,
  findZeroCrossings,
  generateSliceCsv,
  getSeriesColor,
  isDarkColor,
} from './utils/exprEngine';

type ViewMode = 'surface' | 'curve' | 'field' | 'split';

const DEFAULT_EXPR = EXPRESSION_PRESETS[0].expression;
const DEFAULT_X_HALF = EXPRESSION_PRESETS[0].domainHalf;

function formatNum(val: number, digits = 5): string {
  if (!Number.isFinite(val)) return 'undef';
  if (Math.abs(val) >= 1e5 || (Math.abs(val) > 0 && Math.abs(val) < 1e-4)) {
    return val.toExponential(3);
  }
  return val.toFixed(digits);
}

interface SavedExpression {
  name: string;
  expression: string;
  savedAt: number;
}

const SAVED_EXPRS_STORAGE_KEY = 'mathframe_saved_expressions_v1';

function loadSavedExpressions(): SavedExpression[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_EXPRS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedExpression =>
        item &&
        typeof item.name === 'string' &&
        typeof item.expression === 'string' &&
        typeof item.savedAt === 'number'
    );
  } catch {
    return [];
  }
}

function persistSavedExpressions(items: SavedExpression[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SAVED_EXPRS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export default function App() {
  const initialCompile = useMemo(() => compileExpression(DEFAULT_EXPR), []);
  const initialProgram = initialCompile.program!;

  const [exprText, setExprText] = useState<string>(DEFAULT_EXPR);
  const [activeProgram, setActiveProgram] = useState<CompiledProgram>(initialProgram);
  const [compileError, setCompileError] = useState<string | null>(null);

  // Saved expressions in localStorage
  const [savedExpressions, setSavedExpressions] = useState<SavedExpression[]>(() =>
    loadSavedExpressions()
  );
  const [saveName, setSaveName] = useState<string>('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const saveNoticeTimerRef = useRef<number | null>(null);

  // On-demand overlay drawer for tabulated roots, sampled values, and language reference
  const [drawerTab, setDrawerTab] = useState<'data' | 'language' | null>(null);
  // Active panel on mobile (< lg) so the mobile view never scrolls
  const [mobilePanel, setMobilePanel] = useState<'plot' | 'left' | 'right'>('plot');

  useEffect(() => {
    if (!drawerTab && mobilePanel === 'plot') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drawerTab) {
          setDrawerTab(null);
        } else {
          setMobilePanel('plot');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerTab, mobilePanel]);

  useEffect(() => {
    return () => {
      if (saveNoticeTimerRef.current !== null) {
        window.clearTimeout(saveNoticeTimerRef.current);
      }
    };
  }, []);

  const flashSaveNotice = (msg: string) => {
    setSaveNotice(msg);
    if (saveNoticeTimerRef.current !== null) {
      window.clearTimeout(saveNoticeTimerRef.current);
    }
    saveNoticeTimerRef.current = window.setTimeout(() => {
      setSaveNotice(null);
      saveNoticeTimerRef.current = null;
    }, 2200);
  };

  const handleSaveExpression = () => {
    const trimmedName = saveName.trim();
    if (!trimmedName || !exprText.trim()) return;
    const lower = trimmedName.toLowerCase();
    const updated: SavedExpression[] = [
      { name: trimmedName, expression: exprText, savedAt: Date.now() },
      ...savedExpressions.filter((item) => item.name.toLowerCase() !== lower),
    ];
    setSavedExpressions(updated);
    persistSavedExpressions(updated);
    flashSaveNotice(`Saved "${trimmedName}"`);
  };

  const handleDeleteSavedExpression = (name: string) => {
    const updated = savedExpressions.filter((item) => item.name !== name);
    setSavedExpressions(updated);
    persistSavedExpressions(updated);
  };

  // Default to 'surface' for 2-variable (x, y) or 3D parametric expressions, 'curve' otherwise
  const [viewMode, setViewMode] = useState<ViewMode>(
    initialProgram.mode === 'xy' || initialProgram.mode === 'param3d' ? 'surface' : 'curve'
  );

  const [yCoord, setYCoord] = useState<number>(EXPRESSION_PRESETS[0].defaultY ?? 1);
  const [domainHalf, setDomainHalf] = useState<number>(DEFAULT_X_HALF);

  const [viewport, setViewport] = useState(() => {
    const zRange = computeAutoZRange(
      initialProgram,
      EXPRESSION_PRESETS[0].defaultY ?? 1,
      -DEFAULT_X_HALF,
      DEFAULT_X_HALF
    );
    return {
      xMin: -DEFAULT_X_HALF,
      xMax: DEFAULT_X_HALF,
      zMin: zRange.zMin,
      zMax: zRange.zMax,
    };
  });

  const [yRange, setYRange] = useState<{ min: number; max: number }>({
    min: -DEFAULT_X_HALF,
    max: DEFAULT_X_HALF,
  });
  const yRangeRef = useRef(yRange);
  yRangeRef.current = yRange;

  const [xMinInput, setXMinInput] = useState<string>(() =>
    Number(viewport.xMin.toFixed(3)).toString()
  );
  const [xMaxInput, setXMaxInput] = useState<string>(() =>
    Number(viewport.xMax.toFixed(3)).toString()
  );
  const [yMinInput, setYMinInput] = useState<string>(() =>
    Number((-DEFAULT_X_HALF).toFixed(3)).toString()
  );
  const [yMaxInput, setYMaxInput] = useState<string>(() =>
    Number(DEFAULT_X_HALF.toFixed(3)).toString()
  );

  const [autoZRange, setAutoZRange] = useState<boolean>(true);
  const [zMinInput, setZMinInput] = useState<string>(() =>
    Number(viewport.zMin.toFixed(3)).toString()
  );
  const [zMaxInput, setZMaxInput] = useState<string>(() =>
    Number(viewport.zMax.toFixed(3)).toString()
  );

  // Sync x/y/z inputs when bounds change externally (zoom/pan, presets, auto-fit)
  useEffect(() => {
    setXMinInput(Number(viewport.xMin.toFixed(3)).toString());
    setXMaxInput(Number(viewport.xMax.toFixed(3)).toString());
  }, [viewport.xMin, viewport.xMax]);

  useEffect(() => {
    setYMinInput(Number(yRange.min.toFixed(3)).toString());
    setYMaxInput(Number(yRange.max.toFixed(3)).toString());
  }, [yRange.min, yRange.max]);

  useEffect(() => {
    setZMinInput(Number(viewport.zMin.toFixed(3)).toString());
    setZMaxInput(Number(viewport.zMax.toFixed(3)).toString());
  }, [viewport.zMin, viewport.zMax]);

  // Layer toggles
  const [showZeroRef, setShowZeroRef] = useState(true);
  const [showZeros, setShowZeros] = useState(true);
  const [showTangent, setShowTangent] = useState(true);
  const [showVector, setShowVector] = useState(true);
  const [piTicks, setPiTicks] = useState(true);

  // Surface resolution, shading, and color style
  const [gridPoints, setGridPoints] = useState<number>(43);
  const [gridPointsInput, setGridPointsInput] = useState<string>('43');
  const [smoothShading, setSmoothShading] = useState<boolean>(true);
  const [showBoundaries, setShowBoundaries] = useState<boolean>(true);
  const [bgColor, setBgColor] = useState<string>(DEFAULT_BG_COLOR);
  const [lowColor, setLowColor] = useState<string>(DEFAULT_LOW_COLOR);
  const [highColor, setHighColor] = useState<string>(DEFAULT_HIGH_COLOR);
  const [customSeriesColors, setCustomSeriesColors] = useState<Record<number, string>>({});

  const handleGridPointsChange = (raw: string) => {
    setGridPointsInput(raw);
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(6, Math.min(120, parsed));
      setGridPoints(clamped);
    }
  };

  const stylesModified =
    bgColor.toUpperCase() !== DEFAULT_BG_COLOR ||
    lowColor.toUpperCase() !== DEFAULT_LOW_COLOR ||
    highColor.toUpperCase() !== DEFAULT_HIGH_COLOR ||
    Object.keys(customSeriesColors).length > 0;

  // Synchronized probe state across views
  const [probeX, setProbeX] = useState<number | null>(null);
  const [pinnedX, setPinnedX] = useState<number | null>(2.5);

  // Parametric curve parameter t state & probe
  const [paramTRange, setParamTRange] = useState<{ min: number; max: number }>({
    min: 0,
    max: 2 * Math.PI,
  });
  const paramTRangeRef = useRef(paramTRange);
  paramTRangeRef.current = paramTRange;
  const [paramTMinInput, setParamTMinInput] = useState<string>('0');
  const [paramTMaxInput, setParamTMaxInput] = useState<string>(() =>
    Number((2 * Math.PI).toFixed(3)).toString()
  );
  const [probeT, setProbeT] = useState<number | null>(null);
  const [pinnedT, setPinnedT] = useState<number | null>(null);

  useEffect(() => {
    setParamTMinInput(Number(paramTRange.min.toFixed(3)).toString());
    setParamTMaxInput(Number(paramTRange.max.toFixed(3)).toString());
  }, [paramTRange.min, paramTRange.max]);

  // Animation sweep state for y coordinate
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const [sweepSpeed, setSweepSpeed] = useState<number>(1);
  const sweepSpeedRef = useRef<number>(1);
  sweepSpeedRef.current = sweepSpeed;
  const sweepDirRef = useRef<number>(1);
  const lastFrameRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);

  // Built-in animation/sweep time variable state & forward-loop animation
  const [timeCoord, setTimeCoord] = useState<number>(0);
  const [timeRange, setTimeRange] = useState<{ min: number; max: number }>({ min: 0, max: 10 });
  const timeRangeRef = useRef(timeRange);
  timeRangeRef.current = timeRange;
  const [timeMinInput, setTimeMinInput] = useState<string>('0');
  const [timeMaxInput, setTimeMaxInput] = useState<string>('10');
  const [isTimePlaying, setIsTimePlaying] = useState(false);
  const isTimePlayingRef = useRef(false);
  const [timeSpeed, setTimeSpeed] = useState<number>(1);
  const timeSpeedRef = useRef<number>(1);
  timeSpeedRef.current = timeSpeed;
  const timeLastFrameRef = useRef<number | null>(null);
  const timeRafIdRef = useRef<number | null>(null);

  useEffect(() => {
    setTimeMinInput(Number(timeRange.min.toFixed(3)).toString());
    setTimeMaxInput(Number(timeRange.max.toFixed(3)).toString());
  }, [timeRange.min, timeRange.max]);

  const curveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastModeRef = useRef<PlotMode>(initialProgram.mode);

  const stopSweep = () => {
    isPlayingRef.current = false;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastFrameRef.current = null;
    setIsPlaying(false);
  };

  const toggleSweep = () => {
    if (isPlayingRef.current) {
      stopSweep();
    } else {
      isPlayingRef.current = true;
      setIsPlaying(true);
    }
  };

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (!isPlaying) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameRef.current = null;
      return;
    }

    const step = (ts: number) => {
      if (!isPlayingRef.current) {
        rafIdRef.current = null;
        return;
      }
      if (lastFrameRef.current === null) {
        lastFrameRef.current = ts;
      }
      const elapsed = ts - lastFrameRef.current;
      if (elapsed >= 32) {
        const dt = Math.min(0.06, elapsed / 1000);
        lastFrameRef.current = ts;

        setYCoord((prev) => {
          const lo = yRangeRef.current.min;
          const hi = yRangeRef.current.max;
          const span = Math.max(0.1, hi - lo);
          let next = prev + sweepDirRef.current * dt * (span / 7) * sweepSpeedRef.current;
          if (next >= hi) {
            next = hi;
            sweepDirRef.current = -1;
          } else if (next <= lo) {
            next = lo;
            sweepDirRef.current = 1;
          }
          return Number(next.toFixed(3));
        });
      }

      if (isPlayingRef.current) {
        rafIdRef.current = requestAnimationFrame(step);
      }
    };

    rafIdRef.current = requestAnimationFrame(step);
    return () => {
      isPlayingRef.current = false;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [isPlaying]);

  const stopTimeAnim = () => {
    isTimePlayingRef.current = false;
    if (timeRafIdRef.current !== null) {
      cancelAnimationFrame(timeRafIdRef.current);
      timeRafIdRef.current = null;
    }
    timeLastFrameRef.current = null;
    setIsTimePlaying(false);
  };

  const toggleTimeAnim = () => {
    if (isTimePlayingRef.current) {
      stopTimeAnim();
    } else {
      isTimePlayingRef.current = true;
      setIsTimePlaying(true);
    }
  };

  useEffect(() => {
    isTimePlayingRef.current = isTimePlaying;
    if (!isTimePlaying) {
      if (timeRafIdRef.current !== null) {
        cancelAnimationFrame(timeRafIdRef.current);
        timeRafIdRef.current = null;
      }
      timeLastFrameRef.current = null;
      return;
    }

    const step = (ts: number) => {
      if (!isTimePlayingRef.current) {
        timeRafIdRef.current = null;
        return;
      }
      if (timeLastFrameRef.current === null) {
        timeLastFrameRef.current = ts;
      }
      const elapsed = ts - timeLastFrameRef.current;
      if (elapsed >= 32) {
        const dt = Math.min(0.06, elapsed / 1000);
        timeLastFrameRef.current = ts;

        setTimeCoord((prev) => {
          const lo = timeRangeRef.current.min;
          const hi = timeRangeRef.current.max;
          const span = Math.max(0.1, hi - lo);
          let next = prev + dt * (span / 8) * timeSpeedRef.current;
          if (next > hi) {
            next = lo + ((next - lo) % span);
          } else if (next < lo) {
            next = lo;
          }
          return Number(next.toFixed(span < 1 ? 4 : 3));
        });
      }

      if (isTimePlayingRef.current) {
        timeRafIdRef.current = requestAnimationFrame(step);
      }
    };

    timeRafIdRef.current = requestAnimationFrame(step);
    return () => {
      isTimePlayingRef.current = false;
      if (timeRafIdRef.current !== null) {
        cancelAnimationFrame(timeRafIdRef.current);
        timeRafIdRef.current = null;
      }
    };
  }, [isTimePlaying]);

  // Free (undefined) variables discovered in the expression
  const [customParams, setCustomParams] = useState<Record<string, CustomParamState>>({});
  const customParamsRef = useRef(customParams);
  customParamsRef.current = customParams;
  const paramSweepDirsRef = useRef<Record<string, 1 | -1>>({});
  const paramRafIdRef = useRef<number | null>(null);
  const paramLastFrameRef = useRef<number | null>(null);

  const activeFreeParams = activeProgram.freeParams;
  const activeFreeParamsRef = useRef(activeFreeParams);
  activeFreeParamsRef.current = activeFreeParams;

  const activeParamValues = useMemo(() => {
    const map: Record<string, number> = {};
    for (const name of activeFreeParams) {
      const entry = customParams[name];
      map[name] = entry && Number.isFinite(entry.value) ? entry.value : DEFAULT_CUSTOM_PARAM.value;
    }
    return map;
  }, [activeFreeParams, customParams]);

  const anyParamPlaying = useMemo(
    () => activeFreeParams.some((name) => customParams[name]?.playing),
    [activeFreeParams, customParams]
  );

  const handleCustomParamValue = (name: string, value: number) => {
    setCustomParams((prev) => {
      const cur = prev[name] ?? DEFAULT_CUSTOM_PARAM;
      return { ...prev, [name]: { ...cur, value, playing: false } };
    });
  };

  const handleCustomParamRange = (name: string, min: number, max: number) => {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;
    setCustomParams((prev) => {
      const cur = prev[name] ?? DEFAULT_CUSTOM_PARAM;
      const value = Math.max(min, Math.min(max, cur.value));
      return { ...prev, [name]: { ...cur, min, max, value } };
    });
  };

  const handleToggleCustomParamPlay = (name: string) => {
    setCustomParams((prev) => {
      const cur = prev[name] ?? DEFAULT_CUSTOM_PARAM;
      return { ...prev, [name]: { ...cur, playing: !cur.playing } };
    });
  };

  const handleCustomParamSpeed = (name: string, speed: number) => {
    setCustomParams((prev) => {
      const cur = prev[name] ?? DEFAULT_CUSTOM_PARAM;
      return { ...prev, [name]: { ...cur, speed } };
    });
  };

  useEffect(() => {
    if (!anyParamPlaying) {
      if (paramRafIdRef.current !== null) {
        cancelAnimationFrame(paramRafIdRef.current);
        paramRafIdRef.current = null;
      }
      paramLastFrameRef.current = null;
      return;
    }

    let cancelled = false;
    const step = (ts: number) => {
      if (cancelled) return;
      if (paramLastFrameRef.current === null) {
        paramLastFrameRef.current = ts;
      }
      const elapsed = ts - paramLastFrameRef.current;
      if (elapsed >= 32) {
        const dt = Math.min(0.06, elapsed / 1000);
        paramLastFrameRef.current = ts;
        const activeSet = new Set(activeFreeParamsRef.current);

        setCustomParams((prev) => {
          let changed = false;
          let next: Record<string, CustomParamState> | null = null;
          for (const name of activeSet) {
            const cur = prev[name];
            if (!cur || !cur.playing) continue;
            const lo = cur.min;
            const hi = cur.max;
            const span = Math.max(0.01, hi - lo);
            let dir = paramSweepDirsRef.current[name] ?? 1;
            let val = cur.value + dir * dt * (span / 6) * cur.speed;
            if (val >= hi) {
              val = hi;
              dir = -1;
            } else if (val <= lo) {
              val = lo;
              dir = 1;
            }
            paramSweepDirsRef.current[name] = dir;
            const rounded = Number(val.toFixed(span < 1 ? 4 : 3));
            if (rounded !== cur.value) {
              if (!next) next = { ...prev };
              next[name] = { ...cur, value: rounded };
              changed = true;
            }
          }
          return changed && next ? next : prev;
        });
      }
      paramRafIdRef.current = requestAnimationFrame(step);
    };

    paramRafIdRef.current = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      if (paramRafIdRef.current !== null) {
        cancelAnimationFrame(paramRafIdRef.current);
        paramRafIdRef.current = null;
      }
    };
  }, [anyParamPlaying]);

  // Compile live as user edits expression
  const applyExpressionText = (
    nextText: string,
    opts?: {
      forceDefaultView?: boolean;
      domainHalfOverride?: number;
      yOverride?: number;
      defaultTRange?: { min: number; max: number };
    }
  ) => {
    setExprText(nextText);
    const res = compileExpression(nextText);
    if (!res.program) {
      setCompileError(res.error ?? 'Invalid expression.');
      return;
    }

    const prog = res.program;
    setCompileError(null);
    setActiveProgram(prog);

    const prevMode = lastModeRef.current;
    const modeChanged = prog.mode !== prevMode;
    const wasParam = prevMode === 'param2d' || prevMode === 'param3d';

    const nextTRange = opts?.defaultTRange ?? paramTRangeRef.current;
    if (opts?.defaultTRange) {
      setParamTRange(opts.defaultTRange);
      setProbeT(null);
      setPinnedT(null);
    }

    // Stop y-sweep if expression no longer depends on y or is parametric
    if ((!prog.usesY || prog.usesT) && isPlayingRef.current) {
      stopSweep();
    }

    // Stop time animation if expression no longer depends on time
    if (!prog.usesTime && isTimePlayingRef.current) {
      stopTimeAnim();
    }

    // Preserve user-tuned values/ranges for free params, init new ones, stop removed ones
    const activeSet = new Set(prog.freeParams);
    const nextParamValues: Record<string, number> = {};
    const prevCustom = customParamsRef.current;
    let customChanged = false;
    const nextCustom: Record<string, CustomParamState> = { ...prevCustom };
    for (const key of Object.keys(nextCustom)) {
      if (!activeSet.has(key) && nextCustom[key].playing) {
        nextCustom[key] = { ...nextCustom[key], playing: false };
        customChanged = true;
      }
    }
    for (const name of prog.freeParams) {
      const existing = nextCustom[name];
      if (!existing) {
        nextCustom[name] = { ...DEFAULT_CUSTOM_PARAM };
        customChanged = true;
      }
      nextParamValues[name] = nextCustom[name].value;
    }
    if (customChanged) {
      setCustomParams(nextCustom);
    }

    // Switch default view when plot mode changes or when loading a preset
    if (opts?.forceDefaultView || modeChanged) {
      setViewMode(prog.mode === 'xy' || prog.mode === 'param3d' ? 'surface' : 'curve');
      lastModeRef.current = prog.mode;
    }

    if (prog.usesT) {
      if (opts?.domainHalfOverride !== undefined) {
        setDomainHalf(opts.domainHalfOverride);
      }
      if (autoZRange || opts?.forceDefaultView || opts?.defaultTRange || !wasParam) {
        const b = computeParamBounds(
          prog,
          nextTRange.min,
          nextTRange.max,
          timeCoord,
          nextParamValues
        );
        if (opts?.forceDefaultView) setAutoZRange(true);
        setYRange({ min: b.yMin, max: b.yMax });
        setViewport({
          xMin: b.xMin,
          xMax: b.xMax,
          zMin: prog.mode === 'param3d' ? b.zMin : b.yMin,
          zMax: prog.mode === 'param3d' ? b.zMax : b.yMax,
        });
      }
      return;
    }

    const nextXMin =
      opts?.domainHalfOverride !== undefined
        ? -opts.domainHalfOverride
        : wasParam
          ? -domainHalf
          : viewport.xMin;
    const nextXMax =
      opts?.domainHalfOverride !== undefined
        ? opts.domainHalfOverride
        : wasParam
          ? domainHalf
          : viewport.xMax;
    const nextY = opts?.yOverride ?? yCoord;
    if (opts?.domainHalfOverride !== undefined) {
      setDomainHalf(opts.domainHalfOverride);
      setYRange({ min: -opts.domainHalfOverride, max: opts.domainHalfOverride });
    } else if (wasParam) {
      setYRange({ min: -domainHalf, max: domainHalf });
    }
    if (opts?.yOverride !== undefined) setYCoord(nextY);

    if (autoZRange || opts?.forceDefaultView || wasParam) {
      const zRange = computeAutoZRange(
        prog,
        nextY,
        nextXMin,
        nextXMax,
        timeCoord,
        nextParamValues
      );
      if (opts?.forceDefaultView) setAutoZRange(true);
      setViewport({
        xMin: nextXMin,
        xMax: nextXMax,
        zMin: zRange.zMin,
        zMax: zRange.zMax,
      });
    } else {
      setViewport((prev) => ({
        ...prev,
        xMin: nextXMin,
        xMax: nextXMax,
      }));
    }
  };

  const usesY = activeProgram.usesY;
  const usesT = activeProgram.usesT;
  const usesTime = activeProgram.usesTime;
  const isParam = usesT;
  const isParam2D = activeProgram.mode === 'param2d';
  const isParam3D = activeProgram.mode === 'param3d';
  const isMulti = !isParam && activeProgram.series.length > 1;

  const activeX = probeX ?? pinnedX ?? 0;
  const activeEval = useMemo(
    () => evaluatePoint(activeProgram, activeX, yCoord, timeCoord, activeParamValues),
    [activeProgram, activeX, yCoord, timeCoord, activeParamValues]
  );
  const activeAll = useMemo(
    () => activeProgram.evaluateAll(activeX, yCoord, 0, timeCoord, activeParamValues),
    [activeProgram, activeX, yCoord, timeCoord, activeParamValues]
  );

  const activeT =
    probeT ?? pinnedT ?? (paramTRange.min + paramTRange.max) * 0.5;
  const activeParamEval = useMemo(
    () =>
      isParam
        ? evalParamPoint(activeProgram, activeT, timeCoord, activeParamValues)
        : null,
    [isParam, activeProgram, activeT, timeCoord, activeParamValues]
  );
  const paramBounds = useMemo(
    () =>
      isParam
        ? computeParamBounds(
            activeProgram,
            paramTRange.min,
            paramTRange.max,
            timeCoord,
            activeParamValues
          )
        : null,
    [isParam, activeProgram, paramTRange.min, paramTRange.max, timeCoord, activeParamValues]
  );
  const paramSamplePoints = useMemo(() => {
    if (!isParam) return [];
    const count = 11;
    const span = paramTRange.max - paramTRange.min;
    return Array.from({ length: count }, (_, i) => {
      const t = paramTRange.min + (i / (count - 1)) * span;
      return evalParamPoint(activeProgram, t, timeCoord, activeParamValues);
    });
  }, [isParam, activeProgram, paramTRange.min, paramTRange.max, timeCoord, activeParamValues]);

  const centerEval = useMemo(
    () => evaluatePoint(activeProgram, 0, yCoord, timeCoord, activeParamValues),
    [activeProgram, yCoord, timeCoord, activeParamValues]
  );

  const zeroCrossings = useMemo(
    () =>
      isParam
        ? []
        : findZeroCrossings(
            activeProgram,
            yCoord,
            viewport.xMin,
            viewport.xMax,
            450,
            timeCoord,
            activeParamValues
          ),
    [isParam, activeProgram, yCoord, viewport.xMin, viewport.xMax, timeCoord, activeParamValues]
  );

  const intersections = useMemo(
    () =>
      isMulti
        ? findIntersections(
            activeProgram,
            yCoord,
            viewport.xMin,
            viewport.xMax,
            500,
            timeCoord,
            activeParamValues
          )
        : [],
    [activeProgram, isMulti, yCoord, viewport.xMin, viewport.xMax, timeCoord, activeParamValues]
  );

  const sampleStats = useMemo(() => {
    if (isParam) {
      return {
        minV: paramBounds?.yMin ?? Number.NaN,
        maxV: paramBounds?.yMax ?? Number.NaN,
      };
    }
    let minV = Infinity;
    let maxV = -Infinity;
    const N = 200;
    for (let s = 0; s < activeProgram.series.length; s++) {
      for (let i = 0; i <= N; i++) {
        const x = viewport.xMin + (i / N) * (viewport.xMax - viewport.xMin);
        const v = evalSeriesSafeForPlot(
          activeProgram,
          s,
          x,
          yCoord,
          0,
          timeCoord,
          activeParamValues
        );
        if (Number.isFinite(v)) {
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }
    return {
      minV: Number.isFinite(minV) ? minV : Number.NaN,
      maxV: Number.isFinite(maxV) ? maxV : Number.NaN,
    };
  }, [
    isParam,
    paramBounds,
    activeProgram,
    yCoord,
    viewport.xMin,
    viewport.xMax,
    timeCoord,
    activeParamValues,
  ]);

  const samplePoints = useMemo(() => {
    if (isParam) return [];
    const span = viewport.xMax - viewport.xMin;
    const count = 9;
    return Array.from({ length: count }, (_, i) => {
      const x = viewport.xMin + ((i + 0.5) / count) * span;
      const pt = evaluatePoint(activeProgram, x, yCoord, timeCoord, activeParamValues);
      const values = activeProgram.series.map((_, sIdx) =>
        evalSeriesSafeForPlot(activeProgram, sIdx, x, yCoord, 0, timeCoord, activeParamValues)
      );
      return { ...pt, values };
    });
  }, [isParam, activeProgram, yCoord, viewport.xMin, viewport.xMax, timeCoord, activeParamValues]);

  const setDomainHalfWidth = (half: number) => {
    setDomainHalf(half);
    setYRange({ min: -half, max: half });
    setYCoord((y) => Math.max(-half, Math.min(half, y)));
    if (autoZRange) {
      const zRange = computeAutoZRange(
        activeProgram,
        yCoord,
        -half,
        half,
        timeCoord,
        activeParamValues
      );
      setViewport({
        xMin: -half,
        xMax: half,
        zMin: zRange.zMin,
        zMax: zRange.zMax,
      });
    } else {
      setViewport((prev) => ({
        ...prev,
        xMin: -half,
        xMax: half,
      }));
    }
  };

  const applyParamRange = (nextMin: number, nextMax: number) => {
    if (!Number.isFinite(nextMin) || !Number.isFinite(nextMax) || nextMax <= nextMin) return;
    setParamTRange({ min: nextMin, max: nextMax });
    setPinnedT((prev) =>
      prev !== null ? Math.max(nextMin, Math.min(nextMax, prev)) : null
    );
    if (isParam && autoZRange) {
      const b = computeParamBounds(
        activeProgram,
        nextMin,
        nextMax,
        timeCoord,
        activeParamValues
      );
      setYRange({ min: b.yMin, max: b.yMax });
      setViewport({
        xMin: b.xMin,
        xMax: b.xMax,
        zMin: isParam3D ? b.zMin : b.yMin,
        zMax: isParam3D ? b.zMax : b.yMax,
      });
    }
  };

  const handleParamTMinChange = (raw: string) => {
    setParamTMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < paramTRange.max) {
      applyParamRange(v, paramTRange.max);
    }
  };

  const handleParamTMaxChange = (raw: string) => {
    setParamTMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > paramTRange.min) {
      applyParamRange(paramTRange.min, v);
    }
  };

  const handleXMinChange = (raw: string) => {
    setXMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < viewport.xMax) {
      if (!isParam && autoZRange) {
        const zRange = computeAutoZRange(
          activeProgram,
          yCoord,
          v,
          viewport.xMax,
          timeCoord,
          activeParamValues
        );
        setViewport({ xMin: v, xMax: viewport.xMax, zMin: zRange.zMin, zMax: zRange.zMax });
      } else {
        setViewport((prev) => ({ ...prev, xMin: v }));
      }
    }
  };

  const handleXMaxChange = (raw: string) => {
    setXMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > viewport.xMin) {
      if (!isParam && autoZRange) {
        const zRange = computeAutoZRange(
          activeProgram,
          yCoord,
          viewport.xMin,
          v,
          timeCoord,
          activeParamValues
        );
        setViewport({ xMin: viewport.xMin, xMax: v, zMin: zRange.zMin, zMax: zRange.zMax });
      } else {
        setViewport((prev) => ({ ...prev, xMax: v }));
      }
    }
  };

  const handleYMinChange = (raw: string) => {
    setYMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < yRange.max) {
      setYRange((prev) => ({ ...prev, min: v }));
      if (isParam2D) {
        setAutoZRange(false);
        setViewport((prev) => ({ ...prev, zMin: v }));
      } else {
        setYCoord((y) => Math.max(v, Math.min(yRange.max, y)));
      }
    }
  };

  const handleYMaxChange = (raw: string) => {
    setYMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > yRange.min) {
      setYRange((prev) => ({ ...prev, max: v }));
      if (isParam2D) {
        setAutoZRange(false);
        setViewport((prev) => ({ ...prev, zMax: v }));
      } else {
        setYCoord((y) => Math.max(yRange.min, Math.min(v, y)));
      }
    }
  };

  const handleTimeMinChange = (raw: string) => {
    setTimeMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < timeRange.max) {
      setTimeRange((prev) => ({ ...prev, min: v }));
      setTimeCoord((tc) => Math.max(v, Math.min(timeRange.max, tc)));
    }
  };

  const handleTimeMaxChange = (raw: string) => {
    setTimeMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > timeRange.min) {
      setTimeRange((prev) => ({ ...prev, max: v }));
      setTimeCoord((tc) => Math.max(timeRange.min, Math.min(v, tc)));
    }
  };

  const handleAutoFitY = () => {
    setAutoZRange(true);
    if (isParam) {
      const b = computeParamBounds(
        activeProgram,
        paramTRange.min,
        paramTRange.max,
        timeCoord,
        activeParamValues
      );
      setYRange({ min: b.yMin, max: b.yMax });
      setViewport({
        xMin: b.xMin,
        xMax: b.xMax,
        zMin: isParam3D ? b.zMin : b.yMin,
        zMax: isParam3D ? b.zMax : b.yMax,
      });
      return;
    }
    const zRange = computeAutoZRange(
      activeProgram,
      yCoord,
      viewport.xMin,
      viewport.xMax,
      timeCoord,
      activeParamValues
    );
    setViewport((prev) => ({
      ...prev,
      zMin: zRange.zMin,
      zMax: zRange.zMax,
    }));
  };

  const handleZMinChange = (raw: string) => {
    setZMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < viewport.zMax) {
      setAutoZRange(false);
      setViewport((prev) => ({ ...prev, zMin: v }));
      if (isParam2D) setYRange((prev) => ({ ...prev, min: v }));
    }
  };

  const handleZMaxChange = (raw: string) => {
    setZMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > viewport.zMin) {
      setAutoZRange(false);
      setViewport((prev) => ({ ...prev, zMax: v }));
      if (isParam2D) setYRange((prev) => ({ ...prev, max: v }));
    }
  };

  const handleCurveViewportChange = (next: {
    xMin: number;
    xMax: number;
    zMin: number;
    zMax: number;
  }) => {
    if (
      Math.abs(next.zMin - viewport.zMin) > 1e-6 ||
      Math.abs(next.zMax - viewport.zMax) > 1e-6
    ) {
      setAutoZRange(false);
    }
    setViewport(next);
    if (isParam2D) {
      setYRange({ min: next.zMin, max: next.zMax });
    }
  };

  const handleResetViewport = () => {
    if (isParam) {
      handleAutoFitY();
    } else {
      setDomainHalfWidth(domainHalf);
    }
  };

  const handleExportCsv = () => {
    const csv = generateSliceCsv(
      activeProgram,
      yCoord,
      viewport.xMin,
      viewport.xMax,
      501,
      timeCoord,
      paramTRange.min,
      paramTRange.max,
      activeParamValues
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const timeSuffix = usesTime ? `_time_${timeCoord.toFixed(2)}` : '';
    a.download = isParam
      ? `mathframe_param_t_${paramTRange.min.toFixed(2)}_${paramTRange.max.toFixed(2)}${timeSuffix}.csv`
      : `mathframe_plot_y_${yCoord.toFixed(2)}${timeSuffix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    const canvas = curveCanvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    const timeSuffix = usesTime ? `_time_${timeCoord.toFixed(2)}` : '';
    a.download = isParam
      ? `mathframe_param_t${timeSuffix}.png`
      : `mathframe_curve_y_${yCoord.toFixed(2)}${timeSuffix}.png`;
    a.click();
  };

  const yPresets = [
    { label: '0', value: 0 },
    { label: 'π/2', value: Number((Math.PI / 2).toFixed(4)) },
    { label: 'π', value: Number(Math.PI.toFixed(4)) },
    { label: '3π/2', value: Number(((3 * Math.PI) / 2).toFixed(4)) },
    { label: '2π', value: Number((2 * Math.PI).toFixed(4)) },
  ];

  const timeSpan = Math.max(1e-6, timeRange.max - timeRange.min);
  const timeStep = Math.max(0.01, Number((timeSpan / 100).toPrecision(1)));
  const timePresets = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const value = Number((timeRange.min + frac * timeSpan).toFixed(timeSpan < 1 ? 3 : 2));
    return { label: Number(value.toFixed(2)).toString(), value };
  });

  const domainHalfSpan = (viewport.xMax - viewport.xMin) / 2;
  const fnArgs = [
    ...(activeProgram.usesX ? ['x'] : []),
    ...(usesY ? ['y'] : []),
    ...(usesTime ? ['time'] : []),
  ];
  const freeParamSuffix =
    activeFreeParams.length > 0
      ? ` · ${activeFreeParams.length} param${activeFreeParams.length === 1 ? '' : 's'} (${activeFreeParams.join(', ')})`
      : '';
  const varBadge = isParam3D
    ? `Parametric 3D${usesTime ? ' · time' : ''}${freeParamSuffix}`
    : isParam2D
      ? `Parametric 2D${usesTime ? ' · time' : ''}${freeParamSuffix}`
      : fnArgs.length === 0
        ? activeFreeParams.length > 0
          ? `Constant${freeParamSuffix}`
          : 'Constant'
        : fnArgs.length === 1
          ? `1 var (${fnArgs[0]})${freeParamSuffix}`
          : `${fnArgs.length} vars (${fnArgs.join(', ')})${freeParamSuffix}`;
  const fnVarBadge = isMulti
    ? `${activeProgram.series.length} plots · ${varBadge}`
    : varBadge;
  const fnSignature = fnArgs.length > 0 ? `f(${fnArgs.join(', ')})` : 'f';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#F8FAFC] text-slate-900">
      {/* Compact Top Bar */}
      <header className="shrink-0 border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-4 px-3 py-1.5 sm:gap-6 sm:px-4 sm:py-2">
          <button
            type="button"
            onClick={() => {
              setDrawerTab(null);
              setMobilePanel('plot');
            }}
            className="text-sm font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Mathframe
          </button>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setDrawerTab(null)}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                drawerTab === null
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'hover:text-slate-900'
              }`}
            >
              Plotter
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab((prev) => (prev === 'data' ? null : 'data'))}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                drawerTab === 'data'
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'hover:text-slate-900'
              }`}
            >
              Roots &amp; Values
            </button>
            <button
              type="button"
              onClick={() =>
                setDrawerTab((prev) => (prev === 'language' ? null : 'language'))
              }
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                drawerTab === 'language'
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'hover:text-slate-900'
              }`}
            >
              Language
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-3 sm:py-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export CSV</span>
              <span className="sm:hidden">CSV</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Non-Scrolling Workbench (switchable narrow drawers on mobile) */}
      <main id="plotter" className="relative flex min-h-0 flex-1 flex-row overflow-hidden">
        {mobilePanel !== 'plot' && (
          <div
            className="absolute inset-0 z-20 bg-slate-900/20 lg:hidden"
            aria-hidden="true"
            onClick={() => setMobilePanel('plot')}
          />
        )}

        {/* Left Sidebar: Expression, Ranges, Style */}
        <aside
          className={`w-[272px] max-w-[82vw] shrink-0 overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] transition-transform duration-150 ease-out lg:static lg:z-auto lg:w-[276px] lg:max-w-none lg:translate-x-0 lg:shadow-none xl:w-[292px] ${
            mobilePanel === 'left'
              ? 'absolute inset-y-0 left-0 z-30 translate-x-0 shadow-lg'
              : 'pointer-events-none absolute inset-y-0 left-0 z-30 -translate-x-full lg:pointer-events-auto'
          }`}
        >
          {/* Expression Editor */}
          <div className="border-b border-slate-200 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="expr-editor"
                className="text-xs font-semibold text-slate-800"
              >
                Expression
              </label>
              <span className="font-mono text-[10px] text-slate-500">
                {fnVarBadge}
              </span>
            </div>

            <textarea
              id="expr-editor"
              value={exprText}
              onChange={(e) => applyExpressionText(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="r := sqrt(x^2 + y^2);&#10;sin(r) / r;"
              className={`mt-1.5 w-full resize-y border bg-white px-2.5 py-1.5 font-mono text-[12px] leading-snug text-slate-900 focus:outline-none ${
                compileError
                  ? 'border-rose-500 focus:border-rose-600'
                  : 'border-slate-300 focus:border-sky-600'
              }`}
            />

            {compileError ? (
              <div className="mt-1 flex items-start gap-1 text-[11px] text-rose-700">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>{compileError}</span>
              </div>
            ) : isMulti ? (
              <div className="mt-1 space-y-0.5 text-[10px] text-slate-600">
                {activeProgram.series.map((s, idx) => (
                  <div key={`${s.label}-${idx}`} className="flex items-center gap-1.5 font-mono">
                    <span
                      className="inline-block h-2 w-2 shrink-0"
                      style={{
                        backgroundColor:
                          customSeriesColors[idx] ?? getSeriesColor(idx, false),
                      }}
                    />
                    <span className="font-semibold text-slate-800">{s.label}</span>
                    <span className="truncate text-slate-500">{s.exprText}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                <span className="truncate font-mono">
                  → <span className="text-slate-800">{activeProgram.resultExprText}</span>
                </span>
                <span className="whitespace-nowrap shrink-0 text-slate-400">
                  := · {`{ }`} · ?:
                </span>
              </div>
            )}

            <div className="mt-2 flex items-center gap-1">
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveExpression();
                  }
                }}
                placeholder="Save as…"
                aria-label="Expression name to save"
                className="min-w-0 flex-1 border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveExpression}
                disabled={!saveName.trim() || !exprText.trim()}
                className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="h-3 w-3" />
                <span>Save</span>
              </button>
            </div>
            {saveNotice && (
              <div className="mt-1 text-[10px] font-medium text-sky-700">
                {saveNotice}
              </div>
            )}
          </div>

          {/* Domain & Ranges (compact inline rows, no redundant x/y/z sub-headers) */}
          <div className="border-b border-slate-200 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Ranges
              </span>
              <span className="font-mono text-[10px] tabular-nums text-slate-500">
                {isParam
                  ? `t ∈ [${paramTRange.min.toFixed(1)}, ${paramTRange.max.toFixed(1)}]`
                  : `±${domainHalfSpan.toFixed(1)}`}
              </span>
            </div>

            {isParam ? (
              <div className="mt-1.5 grid grid-cols-4 border border-slate-200 bg-white">
                {[
                  { label: '0..π', min: 0, max: Math.PI },
                  { label: '0..2π', min: 0, max: 2 * Math.PI },
                  { label: '-π..π', min: -Math.PI, max: Math.PI },
                  { label: '-2π..2π', min: -2 * Math.PI, max: 2 * Math.PI },
                ].map((opt, idx) => {
                  const active =
                    Math.abs(paramTRange.min - opt.min) < 0.05 &&
                    Math.abs(paramTRange.max - opt.max) < 0.05;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => applyParamRange(opt.min, opt.max)}
                      className={`py-1 font-mono text-[10px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        active
                          ? 'bg-slate-900 font-medium text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-1.5 grid grid-cols-4 border border-slate-200 bg-white">
                {[
                  { label: '±6', half: 6 },
                  { label: '±2π', half: 2 * Math.PI },
                  { label: '±4π', half: 4 * Math.PI },
                  { label: '±10π', half: 10 * Math.PI },
                ].map((opt, idx) => {
                  const active =
                    Math.abs(viewport.xMin + opt.half) < 0.25 &&
                    Math.abs(viewport.xMax - opt.half) < 0.25 &&
                    Math.abs(yRange.min + opt.half) < 0.25 &&
                    Math.abs(yRange.max - opt.half) < 0.25;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setDomainHalfWidth(opt.half)}
                      className={`py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        active
                          ? 'bg-slate-900 font-medium text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-2 space-y-1.5">
              {/* t range for parametric plots */}
              {isParam && (
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex items-center border border-sky-300 bg-sky-50/40 focus-within:border-sky-600">
                    <span className="border-r border-sky-200 px-1.5 font-mono text-[10px] font-medium text-sky-800 whitespace-nowrap select-none">
                      t min
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      aria-label="t min"
                      value={paramTMinInput}
                      onChange={(e) => handleParamTMinChange(e.target.value)}
                      className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                    />
                  </label>
                  <label className="flex items-center border border-sky-300 bg-sky-50/40 focus-within:border-sky-600">
                    <span className="border-r border-sky-200 px-1.5 font-mono text-[10px] font-medium text-sky-800 whitespace-nowrap select-none">
                      t max
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      aria-label="t max"
                      value={paramTMaxInput}
                      onChange={(e) => handleParamTMaxChange(e.target.value)}
                      className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                    />
                  </label>
                </div>
              )}

              {/* x */}
              <div className="grid grid-cols-2 gap-1.5">
                <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                  <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                    x min
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    aria-label="x min"
                    value={xMinInput}
                    onChange={(e) => handleXMinChange(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                  />
                </label>
                <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                  <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                    x max
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    aria-label="x max"
                    value={xMaxInput}
                    onChange={(e) => handleXMaxChange(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                  />
                </label>
              </div>

              {/* y */}
              {(usesY || isParam || viewMode !== 'curve') && (
                <div className="flex items-stretch gap-1.5">
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
                    <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                      <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                        y min
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        aria-label="y min"
                        value={yMinInput}
                        onChange={(e) => handleYMinChange(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                      <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                        y max
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        aria-label="y max"
                        value={yMaxInput}
                        onChange={(e) => handleYMaxChange(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                      />
                    </label>
                  </div>
                  {isParam2D && (
                    <button
                      type="button"
                      onClick={handleAutoFitY}
                      title="Auto-fit parametric range"
                      className={`border px-1.5 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        autoZRange
                          ? 'border-sky-600 bg-sky-50 text-sky-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      Auto
                    </button>
                  )}
                </div>
              )}

              {/* z + Auto */}
              {!isParam2D && (
                <div className="flex items-stretch gap-1.5">
                  <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
                    <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                      <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                        z min
                      </span>
                      <input
                        type="number"
                        step="0.25"
                        aria-label="z min"
                        value={zMinInput}
                        onChange={(e) => handleZMinChange(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                      <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                        z max
                      </span>
                      <input
                        type="number"
                        step="0.25"
                        aria-label="z max"
                        value={zMaxInput}
                        onChange={(e) => handleZMaxChange(e.target.value)}
                        className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoFitY}
                    title="Auto-fit z range"
                    className={`border px-1.5 text-[10px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      autoZRange
                        ? 'border-sky-600 bg-sky-50 text-sky-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    Auto
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Surface & Style (compact) */}
          <div className="px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Surface &amp; Style
              </span>
              {stylesModified && (
                <button
                  type="button"
                  onClick={() => {
                    setBgColor(DEFAULT_BG_COLOR);
                    setLowColor(DEFAULT_LOW_COLOR);
                    setHighColor(DEFAULT_HIGH_COLOR);
                    setCustomSeriesColors({});
                  }}
                  className="border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            {/* Grid Resolution */}
            <div className="mt-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="grid-points-input"
                  className="text-[11px] font-medium text-slate-700"
                >
                  Grid points
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[10px] tabular-nums text-slate-400">
                    {gridPoints}×{gridPoints}
                  </span>
                  <input
                    id="grid-points-input"
                    type="number"
                    min={6}
                    max={120}
                    step={1}
                    value={gridPointsInput}
                    onChange={(e) => handleGridPointsChange(e.target.value)}
                    onBlur={() => setGridPointsInput(String(gridPoints))}
                    className="w-16 lg:w-12 border border-slate-200 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                </div>
              </div>
              <input
                type="range"
                aria-label="Grid points slider"
                min={6}
                max={120}
                step={1}
                value={gridPoints}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  setGridPoints(n);
                  setGridPointsInput(String(n));
                }}
                className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none bg-slate-200"
              />
            </div>

            {/* Shading & Boundaries */}
            <div className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-700">
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={smoothShading}
                  onChange={(e) => setSmoothShading(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                <span>Smooth shade</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showBoundaries}
                  onChange={(e) => setShowBoundaries(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                <span>Boundaries</span>
              </label>
            </div>

            {/* Background & Surface Color Ramp */}
            <div className="mt-2 grid grid-cols-3 gap-1.5 border-t border-slate-200 pt-2 text-[10px] text-slate-600">
              <label className="block cursor-pointer">
                <span className="block truncate">Bg</span>
                <input
                  type="color"
                  aria-label="Background color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="mt-0.5 h-6 w-full cursor-pointer border border-slate-300 bg-white p-0.5"
                />
              </label>
              <label className="block cursor-pointer">
                <span className="block truncate">Low</span>
                <input
                  type="color"
                  aria-label="Surface low color"
                  value={lowColor}
                  onChange={(e) => setLowColor(e.target.value)}
                  className="mt-0.5 h-6 w-full cursor-pointer border border-slate-300 bg-white p-0.5"
                />
              </label>
              <label className="block cursor-pointer">
                <span className="block truncate">High</span>
                <input
                  type="color"
                  aria-label="Surface high color"
                  value={highColor}
                  onChange={(e) => setHighColor(e.target.value)}
                  className="mt-0.5 h-6 w-full cursor-pointer border border-slate-300 bg-white p-0.5"
                />
              </label>
            </div>

            {/* 2D Plot / Curve Color(s) */}
            <div className="mt-2 border-t border-slate-200 pt-2 text-[10px] text-slate-600">
              <div className="mb-1 flex items-center justify-between">
                <span>{isMulti ? 'Plot colors' : 'Plot color'}</span>
              </div>
              {isMulti ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {activeProgram.series.map((s, idx) => {
                    const colorVal =
                      customSeriesColors[idx] ??
                      getSeriesColor(idx, isDarkColor(bgColor));
                    return (
                      <label key={`${s.label}-${idx}`} className="block cursor-pointer">
                        <span className="block truncate font-mono text-slate-700">
                          {s.label}
                        </span>
                        <input
                          type="color"
                          aria-label={`${s.label} plot color`}
                          value={colorVal}
                          onChange={(e) =>
                            setCustomSeriesColors((prev) => ({
                              ...prev,
                              [idx]: e.target.value,
                            }))
                          }
                          className="mt-0.5 h-6 w-full cursor-pointer border border-slate-300 bg-white p-0.5"
                        />
                      </label>
                    );
                  })}
                </div>
              ) : (
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-mono text-slate-700">
                    {isParam ? 'Curve' : usesY ? 'Slice / curve' : 'f(x)'}
                  </span>
                  <input
                    type="color"
                    aria-label="Plot curve color"
                    value={
                      customSeriesColors[0] ?? getSeriesColor(0, isDarkColor(bgColor))
                    }
                    onChange={(e) =>
                      setCustomSeriesColors((prev) => ({
                        ...prev,
                        0: e.target.value,
                      }))
                    }
                    className="h-6 w-16 cursor-pointer border border-slate-300 bg-white p-0.5"
                  />
                </label>
              )}
            </div>

            {/* Display Overlays */}
            <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-700">
              {usesY && (
                <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showZeroRef}
                    onChange={(e) => setShowZeroRef(e.target.checked)}
                    className="h-3.5 w-3.5 accent-sky-600"
                  />
                  <span>y = 0 slice</span>
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showZeros}
                  onChange={(e) => setShowZeros(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                <span>{isMulti ? 'Intersections' : 'Zeros (f=0)'}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showTangent}
                  onChange={(e) => setShowTangent(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                <span>Tangent</span>
              </label>
              {usesY && (
                <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showVector}
                    onChange={(e) => setShowVector(e.target.checked)}
                    className="h-3.5 w-3.5 accent-sky-600"
                  />
                  <span>Origin vec</span>
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={piTicks}
                  onChange={(e) => setPiTicks(e.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-600"
                />
                <span>π ticks</span>
              </label>
            </div>
          </div>
        </aside>

        {/* Center Main Visualization Stage */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
          {/* Workspace Toolbar */}
          <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-slate-200 bg-white px-2 py-1.5 sm:gap-2 sm:px-3">
            <div className="flex items-center gap-0.5 border border-slate-200 bg-slate-100 p-0.5">
              {(
                [
                  { id: 'surface', label: '3D Surface', short: '3D' },
                  { id: 'curve', label: '1D Curve', short: '1D' },
                  { id: 'field', label: '2D Field', short: '2D' },
                  { id: 'split', label: 'Split', short: 'Split' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:px-2.5 sm:text-xs ${
                    viewMode === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.short}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-500 sm:gap-2">
              <span className="hidden xl:inline font-mono text-[11px] tabular-nums">
                {isParam
                  ? `t ∈ [${paramTRange.min.toFixed(2)}, ${paramTRange.max.toFixed(2)}]${usesTime ? ` · time = ${timeCoord.toFixed(2)}` : ''}`
                  : usesY && usesTime
                    ? `y = ${yCoord.toFixed(2)} · time = ${timeCoord.toFixed(2)}`
                    : usesY
                      ? `y = ${yCoord.toFixed(2)}`
                      : usesTime
                        ? `time = ${timeCoord.toFixed(2)} · x ∈ [${viewport.xMin.toFixed(1)}, ${viewport.xMax.toFixed(1)}]`
                        : `x ∈ [${viewport.xMin.toFixed(1)}, ${viewport.xMax.toFixed(1)}]`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMobilePanel('plot');
                  setDrawerTab((prev) => (prev === 'data' ? null : 'data'));
                }}
                aria-label="Roots and Values"
                className={`inline-flex items-center gap-1 border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                  drawerTab === 'data'
                    ? 'border-sky-600 bg-sky-50 text-sky-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Roots &amp; Values</span>
                <span className="sm:hidden">Roots</span>
              </button>
              {(viewMode === 'split' || viewMode === 'curve') && (
                <button
                  type="button"
                  onClick={handleExportPng}
                  aria-label="Save PNG"
                  className="inline-flex items-center gap-1.5 border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer sm:px-2.5"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Save PNG</span>
                </button>
              )}
            </div>
          </div>

          {/* Plot Viewport Area */}
          <div className="relative min-h-0 w-full flex-1">
            {viewMode === 'surface' && (
              <Surface3DCanvas
                program={activeProgram}
                yCoord={yCoord}
                timeCoord={timeCoord}
                paramValues={activeParamValues}
                tMin={paramTRange.min}
                tMax={paramTRange.max}
                xMin={viewport.xMin}
                xMax={viewport.xMax}
                yMin={yRange.min}
                yMax={yRange.max}
                customZRange={
                  autoZRange ? null : { min: viewport.zMin, max: viewport.zMax }
                }
                gridPoints={gridPoints}
                smoothShading={smoothShading}
                showBoundaries={showBoundaries}
                bgColor={bgColor}
                lowColor={lowColor}
                highColor={highColor}
                seriesColors={Array.from({ length: activeProgram.series.length }, (_, idx) =>
                  customSeriesColors[idx] ?? getSeriesColor(idx, isDarkColor(bgColor))
                )}
                probeX={probeX}
                pinnedX={pinnedX}
                probeT={probeT}
                pinnedT={pinnedT}
              />
            )}

            {viewMode === 'curve' && (
              <SincCurveCanvas
                program={activeProgram}
                yCoord={yCoord}
                timeCoord={timeCoord}
                paramValues={activeParamValues}
                tMin={paramTRange.min}
                tMax={paramTRange.max}
                xMin={viewport.xMin}
                xMax={viewport.xMax}
                zMin={viewport.zMin}
                zMax={viewport.zMax}
                onViewportChange={handleCurveViewportChange}
                onResetViewport={handleResetViewport}
                onAutoFitY={handleAutoFitY}
                showZeroRef={showZeroRef}
                showZeros={showZeros}
                showTangent={showTangent}
                piTicks={piTicks}
                bgColor={bgColor}
                seriesColors={Array.from({ length: activeProgram.series.length }, (_, idx) =>
                  customSeriesColors[idx] ?? getSeriesColor(idx, isDarkColor(bgColor))
                )}
                probeX={probeX}
                pinnedX={pinnedX}
                probeT={probeT}
                pinnedT={pinnedT}
                onHoverX={setProbeX}
                onPinX={setPinnedX}
                onHoverT={setProbeT}
                onPinT={setPinnedT}
                canvasRefExternal={curveCanvasRef}
              />
            )}

            {viewMode === 'field' && (
              <EuclideanFieldCanvas
                program={activeProgram}
                yCoord={yCoord}
                timeCoord={timeCoord}
                paramValues={activeParamValues}
                xMin={viewport.xMin}
                xMax={viewport.xMax}
                yMin={yRange.min}
                yMax={yRange.max}
                customZRange={
                  autoZRange ? null : { min: viewport.zMin, max: viewport.zMax }
                }
                bgColor={bgColor}
                lowColor={lowColor}
                highColor={highColor}
                probeX={probeX}
                pinnedX={pinnedX}
                showVector={showVector}
                piTicks={piTicks}
                onChangeY={(y) => {
                  stopSweep();
                  setYCoord(y);
                }}
                onHoverX={setProbeX}
                onPinX={setPinnedX}
              />
            )}

            {viewMode === 'split' && (
              <div className="flex h-full flex-col lg:flex-row">
                <div className="h-1/2 w-full border-b border-slate-200 lg:h-full lg:w-[58%] lg:border-r lg:border-b-0">
                  <SincCurveCanvas
                    program={activeProgram}
                    yCoord={yCoord}
                    timeCoord={timeCoord}
                    paramValues={activeParamValues}
                    tMin={paramTRange.min}
                    tMax={paramTRange.max}
                    xMin={viewport.xMin}
                    xMax={viewport.xMax}
                    zMin={viewport.zMin}
                    zMax={viewport.zMax}
                    onViewportChange={handleCurveViewportChange}
                    onResetViewport={handleResetViewport}
                    onAutoFitY={handleAutoFitY}
                    showZeroRef={showZeroRef}
                    showZeros={showZeros}
                    showTangent={showTangent}
                    piTicks={piTicks}
                    bgColor={bgColor}
                    seriesColors={Array.from({ length: activeProgram.series.length }, (_, idx) =>
                      customSeriesColors[idx] ?? getSeriesColor(idx, isDarkColor(bgColor))
                    )}
                    probeX={probeX}
                    pinnedX={pinnedX}
                    probeT={probeT}
                    pinnedT={pinnedT}
                    onHoverX={setProbeX}
                    onPinX={setPinnedX}
                    onHoverT={setProbeT}
                    onPinT={setPinnedT}
                    canvasRefExternal={curveCanvasRef}
                  />
                </div>
                <div className="h-1/2 w-full lg:h-full lg:w-[42%]">
                  <EuclideanFieldCanvas
                    program={activeProgram}
                    yCoord={yCoord}
                    timeCoord={timeCoord}
                    paramValues={activeParamValues}
                    xMin={viewport.xMin}
                    xMax={viewport.xMax}
                    yMin={yRange.min}
                    yMax={yRange.max}
                    customZRange={
                      autoZRange
                        ? null
                        : { min: viewport.zMin, max: viewport.zMax }
                    }
                    bgColor={bgColor}
                    lowColor={lowColor}
                    highColor={highColor}
                    probeX={probeX}
                    pinnedX={pinnedX}
                    showVector={showVector}
                    piTicks={piTicks}
                    onChangeY={(y) => {
                      stopSweep();
                      setYCoord(y);
                    }}
                    onHoverX={setProbeX}
                    onPinX={setPinnedX}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right Sidebar: Time, y Slice, Examples, Saved, Defined, Point Probe */}
        <aside
          className={`w-[264px] max-w-[82vw] shrink-0 overflow-y-auto border-l border-slate-200 bg-[#F8FAFC] transition-transform duration-150 ease-out lg:static lg:z-auto lg:w-[264px] lg:max-w-none lg:translate-x-0 lg:shadow-none xl:w-[280px] ${
            mobilePanel === 'right'
              ? 'absolute inset-y-0 right-0 z-30 translate-x-0 shadow-lg'
              : 'pointer-events-none absolute inset-y-0 right-0 z-30 translate-x-full lg:pointer-events-auto'
          }`}
        >
          {/* Free Variable Parameter Controls */}
          {activeFreeParams.map((name) => (
            <ParamControl
              key={name}
              name={name}
              state={customParams[name] ?? DEFAULT_CUSTOM_PARAM}
              onChangeValue={handleCustomParamValue}
              onChangeRange={handleCustomParamRange}
              onTogglePlay={handleToggleCustomParamPlay}
              onChangeSpeed={handleCustomParamSpeed}
            />
          ))}

          {/* Time (time) Control */}
          {usesTime && (
            <div className="border-b border-slate-200 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="time-coord-input"
                  className="text-xs font-semibold text-slate-800"
                >
                  Time (time)
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Decrease time"
                    onClick={() => {
                      stopTimeAnim();
                      setTimeCoord((tc) =>
                        Math.max(timeRange.min, Number((tc - timeStep).toFixed(3)))
                      );
                    }}
                    className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    id="time-coord-input"
                    type="number"
                    step={timeStep}
                    min={timeRange.min}
                    max={timeRange.max}
                    value={timeCoord}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) {
                        stopTimeAnim();
                        setTimeCoord(Math.max(timeRange.min, Math.min(timeRange.max, v)));
                      }
                    }}
                    className="w-20 lg:w-16 border border-slate-200 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Increase time"
                    onClick={() => {
                      stopTimeAnim();
                      setTimeCoord((tc) =>
                        Math.min(timeRange.max, Number((tc + timeStep).toFixed(3)))
                      );
                    }}
                    className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <input
                type="range"
                aria-label="Time slider"
                min={timeRange.min}
                max={timeRange.max}
                step={Math.max(0.001, Number((timeSpan / 1000).toPrecision(1)))}
                value={Math.max(timeRange.min, Math.min(timeRange.max, timeCoord))}
                onChange={(e) => {
                  stopTimeAnim();
                  setTimeCoord(parseFloat(e.target.value));
                }}
                className="mt-2 h-1.5 w-full cursor-pointer appearance-none bg-slate-200"
              />

              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                  <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                    min
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    aria-label="time min"
                    value={timeMinInput}
                    onChange={(e) => handleTimeMinChange(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                  />
                </label>
                <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
                  <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
                    max
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    aria-label="time max"
                    value={timeMaxInput}
                    onChange={(e) => handleTimeMaxChange(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
                  />
                </label>
              </div>

              <div className="mt-1.5 grid grid-cols-5 border border-slate-200 bg-white">
                {timePresets.map((preset, idx) => {
                  const isSelected =
                    Math.abs(timeCoord - preset.value) < Math.max(0.01, timeSpan * 0.01);
                  return (
                    <button
                      key={`${idx}-${preset.label}`}
                      type="button"
                      onClick={() => {
                        stopTimeAnim();
                        setTimeCoord(preset.value);
                      }}
                      className={`py-0.5 font-mono text-[10px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        isSelected
                          ? 'bg-sky-600 font-semibold text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={toggleTimeAnim}
                  className={`flex flex-1 items-center justify-center gap-1.5 border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isTimePlaying
                      ? 'border-amber-600 bg-amber-50 text-amber-800'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {isTimePlaying ? (
                    <>
                      <Pause className="h-3 w-3" />
                      <span>Pause Time</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3" />
                      <span>Play Time</span>
                    </>
                  )}
                </button>

                <div className="flex border border-slate-200 bg-white">
                  {[0.5, 1, 2].map((spd, idx) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setTimeSpeed(spd)}
                      className={`px-1.5 py-1 font-mono text-[10px] tabular-nums cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        timeSpeed === spd
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* y Slice Control */}
          {usesY && !isParam && (
            <div className="border-b border-slate-200 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="y-coord-input"
                  className="text-xs font-semibold text-slate-800"
                >
                  y Slice
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Decrease y"
                    onClick={() => {
                      stopSweep();
                      setYCoord((y) => Math.max(yRange.min, Number((y - 0.05).toFixed(2))));
                    }}
                    className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    id="y-coord-input"
                    type="number"
                    step="0.05"
                    min={yRange.min}
                    max={yRange.max}
                    value={yCoord}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) {
                        stopSweep();
                        setYCoord(Math.max(yRange.min, Math.min(yRange.max, v)));
                      }
                    }}
                    className="w-20 lg:w-16 border border-slate-200 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Increase y"
                    onClick={() => {
                      stopSweep();
                      setYCoord((y) => Math.min(yRange.max, Number((y + 0.05).toFixed(2))));
                    }}
                    className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <input
                type="range"
                aria-label="y coordinate slider"
                min={yRange.min}
                max={yRange.max}
                step={Math.max(0.001, Number(((yRange.max - yRange.min) / 1000).toPrecision(1)))}
                value={Math.max(yRange.min, Math.min(yRange.max, yCoord))}
                onChange={(e) => {
                  stopSweep();
                  setYCoord(parseFloat(e.target.value));
                }}
                className="mt-2 h-1.5 w-full cursor-pointer appearance-none bg-slate-200"
              />

              <div className="mt-1.5 grid grid-cols-5 border border-slate-200 bg-white">
                {yPresets.map((preset, idx) => {
                  const isSelected = Math.abs(yCoord - preset.value) < 0.015;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        stopSweep();
                        setYRange((prev) => ({
                          min: Math.min(prev.min, preset.value),
                          max: Math.max(prev.max, preset.value),
                        }));
                        setYCoord(preset.value);
                      }}
                      className={`py-0.5 font-mono text-[10px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        isSelected
                          ? 'bg-sky-600 font-semibold text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={toggleSweep}
                  className={`flex flex-1 items-center justify-center gap-1.5 border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isPlaying
                      ? 'border-amber-600 bg-amber-50 text-amber-800'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3 w-3" />
                      <span>Pause y</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3" />
                      <span>Sweep y</span>
                    </>
                  )}
                </button>

                <div className="flex border border-slate-200 bg-white">
                  {[0.5, 1, 2].map((spd, idx) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setSweepSpeed(spd)}
                      className={`px-1.5 py-1 font-mono text-[10px] tabular-nums cursor-pointer ${
                        idx > 0 ? 'border-l border-slate-200' : ''
                      } ${
                        sweepSpeed === spd
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Examples */}
          <div className="border-b border-slate-200 px-3 py-2.5">
            <div className="text-xs font-semibold text-slate-800">Examples</div>
            <div className="mt-1.5 grid grid-cols-2 gap-1">
              {EXPRESSION_PRESETS.map((preset) => {
                const isActive = exprText.trim() === preset.expression.trim();
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      stopSweep();
                      stopTimeAnim();
                      applyExpressionText(preset.expression, {
                        forceDefaultView: true,
                        domainHalfOverride: preset.domainHalf,
                        yOverride: preset.defaultY ?? 0,
                        defaultTRange: preset.defaultTRange,
                      });
                    }}
                    className={`border px-2 py-1 text-left text-[11px] font-medium transition-colors whitespace-nowrap truncate cursor-pointer ${
                      isActive
                        ? 'border-sky-600 bg-sky-50 text-sky-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Saved Expressions */}
          <div className="border-b border-slate-200 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Saved</span>
              <span className="font-mono text-[10px] tabular-nums text-slate-400">
                {savedExpressions.length}
              </span>
            </div>

            {savedExpressions.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-500">
                Save named expressions on the left to recall here.
              </p>
            ) : (
              <div className="mt-1.5 max-h-36 overflow-y-auto divide-y divide-slate-200 border border-slate-200 bg-white">
                {savedExpressions.map((item) => {
                  const isActive = exprText.trim() === item.expression.trim();
                  return (
                    <div
                      key={item.name}
                      className={`flex items-center gap-1 transition-colors ${
                        isActive ? 'bg-sky-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          stopSweep();
                          stopTimeAnim();
                          setSaveName(item.name);
                          applyExpressionText(item.expression);
                        }}
                        className="min-w-0 flex-1 px-2 py-1 text-left cursor-pointer"
                      >
                        <div
                          className={`truncate text-[11px] font-medium ${
                            isActive ? 'text-sky-900' : 'text-slate-900'
                          }`}
                        >
                          {item.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500">
                          {item.expression.replace(/\s+/g, ' ').trim()}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSavedExpression(item.name)}
                        title={`Delete "${item.name}"`}
                        aria-label={`Delete saved expression ${item.name}`}
                        className="mr-1 p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active parsed local bindings & user-defined functions */}
          {(activeProgram.bindings.length > 0 || activeProgram.functions.length > 0) && (
            <div className="border-b border-slate-200 px-3 py-2.5">
              <div className="text-xs font-semibold text-slate-800">
                {activeProgram.functions.length > 0
                  ? activeProgram.bindings.length > 0
                    ? 'Variables & functions'
                    : 'Functions'
                  : 'Variables'}
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-700">
                {activeProgram.functions.map((f) => (
                  <div
                    key={`fn-${f.name}`}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <span className="truncate">
                      <span className="font-semibold text-slate-900">
                        {f.name}({f.params.join(', ')})
                      </span>
                      <span className="text-slate-400"> := </span>
                      <span className="text-slate-600">{f.exprText}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-400">fn</span>
                  </div>
                ))}
                {activeProgram.bindings.map((b) => {
                  const val = isParam && activeParamEval
                    ? activeParamEval.locals[b.name]
                    : activeEval.locals[b.name];
                  return (
                    <div
                      key={`${b.name}-${b.slotIndex}`}
                      className="flex items-baseline justify-between gap-2"
                    >
                      <span className="truncate">
                        <span className="font-semibold text-slate-900">{b.name}</span>
                        <span className="text-slate-400"> := </span>
                        <span className="text-slate-600">{b.exprText}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-amber-700">
                        {formatNum(val, 3)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live Point Probe Readout */}
          <div className="px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                Point Probe
              </span>
              <span className="text-[10px] text-slate-500">
                {isParam
                  ? probeT !== null
                    ? 'Hovering'
                    : pinnedT !== null
                      ? 'Pinned'
                      : 'Midpoint'
                  : probeX !== null
                    ? 'Hovering'
                    : pinnedX !== null
                      ? 'Pinned'
                      : 'Origin'}
              </span>
            </div>

            {isParam && activeParamEval ? (
              <dl className="mt-1.5 space-y-1.5 font-mono text-[11px] tabular-nums">
                <div className={`grid gap-x-2 ${usesTime ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  <div>
                    <dt className="text-[10px] text-slate-500">t</dt>
                    <dd className="text-xs font-medium text-slate-900">
                      {activeParamEval.t.toFixed(3)}
                    </dd>
                  </div>
                  {usesTime && (
                    <div>
                      <dt className="text-[10px] text-slate-500">time</dt>
                      <dd className="text-xs font-medium text-slate-900">
                        {timeCoord.toFixed(3)}
                      </dd>
                    </div>
                  )}
                </div>
                <div className={`grid gap-x-2 ${isParam3D ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <div>
                    <dt className="text-[10px] text-slate-500">x(t)</dt>
                    <dd className="text-xs font-semibold text-sky-700">
                      {formatNum(activeParamEval.x, 4)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] text-slate-500">y(t)</dt>
                    <dd className="text-xs font-semibold text-sky-700">
                      {formatNum(activeParamEval.y, 4)}
                    </dd>
                  </div>
                  {isParam3D && (
                    <div>
                      <dt className="text-[10px] text-slate-500">z(t)</dt>
                      <dd className="text-xs font-semibold text-sky-700">
                        {formatNum(activeParamEval.z, 4)}
                      </dd>
                    </div>
                  )}
                </div>
              </dl>
            ) : (
              <dl className="mt-1.5 space-y-1.5 font-mono text-[11px] tabular-nums">
                <div
                  className={`grid gap-x-2 ${
                    usesY && usesTime ? 'grid-cols-3' : usesY || usesTime ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  <div>
                    <dt className="text-[10px] text-slate-500">x</dt>
                    <dd className="text-xs font-medium text-slate-900">
                      {activeEval.x.toFixed(3)}
                    </dd>
                  </div>
                  {usesY && (
                    <div>
                      <dt className="text-[10px] text-slate-500">y</dt>
                      <dd className="text-xs font-medium text-slate-900">
                        {activeEval.y.toFixed(3)}
                      </dd>
                    </div>
                  )}
                  {usesTime && (
                    <div>
                      <dt className="text-[10px] text-slate-500">time</dt>
                      <dd className="text-xs font-medium text-slate-900">
                        {activeEval.time.toFixed(3)}
                      </dd>
                    </div>
                  )}
                </div>
                {isMulti ? (
                  <div className="space-y-1">
                    {activeProgram.series.map((s, idx) => {
                      const val = activeAll.values[idx];
                      const safeVal = Number.isFinite(val)
                        ? val
                        : evalSeriesSafeForPlot(
                            activeProgram,
                            idx,
                            activeX,
                            yCoord,
                            0,
                            timeCoord,
                            activeParamValues
                          );
                      return (
                        <div
                          key={`${s.label}-${idx}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[10px] text-slate-600">
                            <span
                              className="inline-block h-2 w-2 shrink-0"
                              style={{
                                backgroundColor:
                                  customSeriesColors[idx] ?? getSeriesColor(idx, false),
                              }}
                            />
                            <span className="font-semibold text-slate-800">{s.label}</span>
                            <span className="truncate text-slate-400">{s.exprText}</span>
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-slate-900">
                            {formatNum(safeVal, 5)}
                          </span>
                        </div>
                      );
                    })}
                    {activeProgram.series.length === 2 && (
                      <div className="flex items-center justify-between border-t border-slate-200 pt-1 text-[10px]">
                        <span className="text-slate-500">Δ = f₁ − f₂</span>
                        <span className="font-semibold text-rose-700">
                          {formatNum(
                            evalSeriesSafeForPlot(
                              activeProgram,
                              0,
                              activeX,
                              yCoord,
                              0,
                              timeCoord,
                              activeParamValues
                            ) -
                              evalSeriesSafeForPlot(
                                activeProgram,
                                1,
                                activeX,
                                yCoord,
                                0,
                                timeCoord,
                                activeParamValues
                              ),
                            5
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-x-2">
                    <div>
                      <dt className="text-[10px] text-slate-500">{fnSignature}</dt>
                      <dd className="text-xs font-semibold text-sky-700">
                        {formatNum(activeEval.value, 5)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-slate-500">
                        {usesY ? '∂f/∂x' : "f′(x)"}
                      </dt>
                      <dd className="text-xs font-medium text-slate-800">
                        {formatNum(activeEval.dfDx, 4)}
                      </dd>
                    </div>
                  </div>
                )}
              </dl>
            )}
          </div>
        </aside>
      </main>

      {/* Mobile Sidebar Switcher Bar (< lg) */}
      <nav
        aria-label="Workspace panels"
        className="grid shrink-0 grid-cols-3 border-t border-slate-200 bg-white lg:hidden"
      >
        <button
          type="button"
          onClick={() => setMobilePanel((p) => (p === 'left' ? 'plot' : 'left'))}
          className={`flex items-center justify-center gap-1.5 border-t-2 py-2 text-[11px] transition-colors cursor-pointer ${
            mobilePanel === 'left'
              ? 'border-sky-600 bg-sky-50/50 font-semibold text-sky-900'
              : 'border-transparent font-medium text-slate-600 hover:bg-slate-50'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Expression</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePanel('plot')}
          className={`flex items-center justify-center gap-1.5 border-t-2 border-l border-l-slate-100 py-2 text-[11px] transition-colors cursor-pointer ${
            mobilePanel === 'plot'
              ? 'border-t-sky-600 bg-sky-50/50 font-semibold text-sky-900'
              : 'border-t-transparent font-medium text-slate-600 hover:bg-slate-50'
          }`}
        >
          <LineChart className="h-3.5 w-3.5" />
          <span>Plot</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePanel((p) => (p === 'right' ? 'plot' : 'right'))}
          className={`flex items-center justify-center gap-1.5 border-t-2 border-l border-l-slate-100 py-2 text-[11px] transition-colors cursor-pointer ${
            mobilePanel === 'right'
              ? 'border-t-sky-600 bg-sky-50/50 font-semibold text-sky-900'
              : 'border-t-transparent font-medium text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Controls</span>
        </button>
      </nav>

      {/* On-Demand Overlay Drawer: Properties, Roots, Sampled Values & Language Reference */}
      {drawerTab !== null && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/30 p-4"
          onClick={() => setDrawerTab(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              drawerTab === 'data'
                ? 'Roots, Summary & Sampled Values'
                : 'Mathframe Expression Language'
            }
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[84vh] w-full max-w-5xl flex-col border border-slate-200 bg-white shadow-xl"
          >
            {/* Drawer Header */}
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <div className="flex items-center gap-1 border border-slate-200 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setDrawerTab('data')}
                  className={`px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    drawerTab === 'data'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Roots &amp; Values{' '}
                  <span className="ml-1 font-mono text-[10px] text-slate-400">
                    {isParam ? paramSamplePoints.length : isMulti ? intersections.length : zeroCrossings.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('language')}
                  className={`px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    drawerTab === 'language'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Language
                </button>
              </div>

              <div className="flex items-center gap-2">
                {drawerTab === 'data' && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerTab(null)}
                  aria-label="Close panel"
                  className="p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Drawer Scrollable Body */}
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {drawerTab === 'data' ? (
                isParam ? (
                  <div className="space-y-5">
                    <div className="border border-slate-200 bg-white">
                      <div className="grid grid-cols-2 divide-y divide-slate-200 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
                        <div className="p-4">
                          <div className="text-[11px] font-medium text-slate-500">
                            Parameter Range
                          </div>
                          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-sky-700">
                            [{paramTRange.min.toFixed(2)}, {paramTRange.max.toFixed(2)}]
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {isParam3D ? '3D parametric curve' : '2D parametric curve'}
                            {usesTime ? ` · time = ${timeCoord.toFixed(2)}` : ''}
                          </div>
                        </div>
                        <div className="p-4">
                          <div className="text-[11px] font-medium text-slate-500">x(t) Range</div>
                          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                            {paramBounds
                              ? `[${paramBounds.xMin.toFixed(2)}, ${paramBounds.xMax.toFixed(2)}]`
                              : '—'}
                          </div>
                        </div>
                        <div className="p-4">
                          <div className="text-[11px] font-medium text-slate-500">y(t) Range</div>
                          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                            {paramBounds
                              ? `[${paramBounds.yMin.toFixed(2)}, ${paramBounds.yMax.toFixed(2)}]`
                              : '—'}
                          </div>
                        </div>
                        <div className="p-4">
                          <div className="text-[11px] font-medium text-slate-500">
                            {isParam3D ? 'z(t) Range' : 'Samples'}
                          </div>
                          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-700">
                            {isParam3D && paramBounds
                              ? `[${paramBounds.zMin.toFixed(2)}, ${paramBounds.zMax.toFixed(2)}]`
                              : paramSamplePoints.length}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="border border-slate-200 bg-white">
                      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                        <h2 className="text-xs font-semibold text-slate-900">
                          Sampled Parametric Values
                        </h2>
                        <span className="font-mono text-[11px] text-slate-500">
                          Click a row to pin t
                        </span>
                      </div>
                      <div className="max-h-72 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">t</th>
                              {activeProgram.slotNames.slice(0, 2).map((name) => (
                                <th key={name} className="px-3 py-2 font-medium">
                                  {name}
                                </th>
                              ))}
                              <th className="px-3 py-2 font-medium">x(t)</th>
                              <th className="px-3 py-2 font-medium">y(t)</th>
                              {isParam3D && <th className="px-3 py-2 font-medium">z(t)</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                            {paramSamplePoints.map((pt, i) => (
                              <tr
                                key={`${pt.t}-${i}`}
                                onClick={() => setPinnedT(pt.t)}
                                className="cursor-pointer hover:bg-slate-50"
                              >
                                <td className="px-3 py-1.5 font-medium text-slate-900">
                                  {pt.t.toFixed(3)}
                                </td>
                                {activeProgram.slotNames.slice(0, 2).map((name) => (
                                  <td key={name} className="px-3 py-1.5 text-amber-700">
                                    {formatNum(pt.locals[name], 3)}
                                  </td>
                                ))}
                                <td className="px-3 py-1.5 font-medium text-sky-700">
                                  {formatNum(pt.x, 5)}
                                </td>
                                <td className="px-3 py-1.5 font-medium text-sky-700">
                                  {formatNum(pt.y, 5)}
                                </td>
                                {isParam3D && (
                                  <td className="px-3 py-1.5 font-medium text-sky-700">
                                    {formatNum(pt.z, 5)}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                ) : (
                <div className="space-y-5">
                  {/* Analytical Properties Strip */}
                  <div className="border border-slate-200 bg-white">
                    <div className="grid grid-cols-2 divide-y divide-slate-200 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
                      <div className="p-4">
                        <div className="text-[11px] font-medium text-slate-500">
                          Value at x = 0
                        </div>
                        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-sky-700">
                          {formatNum(centerEval.value, 5)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {usesY
                            ? `f(0, ${yCoord.toFixed(2)})${usesTime ? ` · time = ${timeCoord.toFixed(2)}` : ''}`
                            : usesTime
                              ? `f(0) · time = ${timeCoord.toFixed(2)}`
                              : 'f(0)'}
                        </div>
                      </div>

                      <div className="p-4">
                        <div className="text-[11px] font-medium text-slate-500">
                          Visible Minimum
                        </div>
                        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
                          {formatNum(sampleStats.minV, 4)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          x ∈ [{viewport.xMin.toFixed(1)}, {viewport.xMax.toFixed(1)}]
                        </div>
                      </div>

                      <div className="p-4">
                        <div className="text-[11px] font-medium text-slate-500">
                          Visible Maximum
                        </div>
                        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
                          {formatNum(sampleStats.maxV, 4)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          x ∈ [{viewport.xMin.toFixed(1)}, {viewport.xMax.toFixed(1)}]
                        </div>
                      </div>

                      <div className="p-4">
                        <div className="text-[11px] font-medium text-slate-500">
                          {isMulti ? 'Intersections Found' : 'Zero Crossings Found'}
                        </div>
                        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-amber-700">
                          {isMulti ? intersections.length : zeroCrossings.length}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                          {isMulti
                            ? intersections.length > 0
                              ? `Nearest |x| = ${Math.min(...intersections.map((z) => Math.abs(z.x))).toFixed(3)}`
                              : 'No intersections in view'
                            : zeroCrossings.length > 0
                              ? `Nearest |x| = ${Math.min(...zeroCrossings.map((z) => Math.abs(z.x))).toFixed(3)}`
                              : 'No real roots in view'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Roots / Intersections & Sampled Values Tables */}
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div className="border border-slate-200 bg-white">
                      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                        <h2 className="text-xs font-semibold text-slate-900">
                          {isMulti
                            ? 'Intersections in Active Window'
                            : 'Roots in Active Window'}
                        </h2>
                        <span className="font-mono text-[11px] text-slate-500">
                          {isMulti
                            ? `fᵢ(x) = fⱼ(x)${usesY ? ` @ y=${yCoord.toFixed(2)}` : ''}${usesTime ? ` @ time=${timeCoord.toFixed(2)}` : ''}`
                            : usesY
                              ? `f(x, ${yCoord.toFixed(2)})${usesTime ? ` @ time=${timeCoord.toFixed(2)}` : ''} = 0`
                              : usesTime
                                ? `f(x) @ time=${timeCoord.toFixed(2)} = 0`
                                : 'f(x) = 0'}
                        </span>
                      </div>

                      <div className="max-h-72 overflow-y-auto">
                        {isMulti ? (
                          intersections.length === 0 ? (
                            <div className="px-4 py-6 text-xs text-slate-500">
                              No intersections detected inside [{viewport.xMin.toFixed(2)},{' '}
                              {viewport.xMax.toFixed(2)}]{usesY ? ` for y = ${yCoord.toFixed(2)}` : ''}
                              {usesTime ? ` at time = ${timeCoord.toFixed(2)}` : ''}.
                            </div>
                          ) : (
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                                <tr>
                                  <th className="px-3 py-2 font-medium">#</th>
                                  <th className="px-3 py-2 font-medium">Pair</th>
                                  <th className="px-3 py-2 font-medium">x</th>
                                  <th className="px-3 py-2 font-medium">Value</th>
                                  <th className="px-3 py-2 text-right font-medium">Inspect</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                                {intersections.map((hit) => (
                                  <tr
                                    key={`${hit.index}-${hit.i}-${hit.j}-${hit.x}`}
                                    className="hover:bg-slate-50"
                                  >
                                    <td className="px-3 py-1.5 text-slate-600">{hit.index}</td>
                                    <td className="px-3 py-1.5 text-[11px] text-slate-700 whitespace-nowrap">
                                      <span
                                        className="font-semibold"
                                        style={{
                                          color:
                                            customSeriesColors[hit.i] ??
                                            getSeriesColor(hit.i, false),
                                        }}
                                      >
                                        {activeProgram.series[hit.i].label}
                                      </span>
                                      <span className="mx-1 text-slate-400">=</span>
                                      <span
                                        className="font-semibold"
                                        style={{
                                          color:
                                            customSeriesColors[hit.j] ??
                                            getSeriesColor(hit.j, false),
                                        }}
                                      >
                                        {activeProgram.series[hit.j].label}
                                      </span>
                                    </td>
                                    <td className="px-3 py-1.5 font-medium text-slate-900">
                                      {hit.x.toFixed(5)}
                                    </td>
                                    <td className="px-3 py-1.5 text-slate-600">
                                      {formatNum(hit.value, 5)}
                                    </td>
                                    <td className="px-3 py-1.5 text-right">
                                      <button
                                        type="button"
                                        onClick={() => setPinnedX(hit.x)}
                                        className="font-sans text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                                      >
                                        Pin point
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )
                        ) : zeroCrossings.length === 0 ? (
                          <div className="px-4 py-6 text-xs text-slate-500">
                            No zero crossings detected inside [{viewport.xMin.toFixed(2)},{' '}
                            {viewport.xMax.toFixed(2)}]{usesY ? ` for y = ${yCoord.toFixed(2)}` : ''}
                            {usesTime ? ` at time = ${timeCoord.toFixed(2)}` : ''}.
                          </div>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                              <tr>
                                <th className="px-4 py-2 font-medium">#</th>
                                <th className="px-4 py-2 font-medium">x Root</th>
                                <th className="px-4 py-2 font-medium">f(x) Check</th>
                                <th className="px-4 py-2 text-right font-medium">Inspect</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                              {zeroCrossings.map((z) => (
                                <tr key={`${z.index}-${z.x}`} className="hover:bg-slate-50">
                                  <td className="px-4 py-1.5 text-slate-600">{z.index}</td>
                                  <td className="px-4 py-1.5 font-medium text-slate-900">
                                    {z.x.toFixed(5)}
                                  </td>
                                  <td className="px-4 py-1.5 text-slate-500">
                                    {formatNum(
                                      evalSafeForPlot(
                                        activeProgram,
                                        z.x,
                                        yCoord,
                                        0,
                                        timeCoord,
                                        activeParamValues
                                      ),
                                      6
                                    )}
                                  </td>
                                  <td className="px-4 py-1.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() => setPinnedX(z.x)}
                                      className="font-sans text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                                    >
                                      Pin point
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>

                    <div className="border border-slate-200 bg-white">
                      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                        <h2 className="text-xs font-semibold text-slate-900">
                          Sampled Values
                        </h2>
                        <span className="font-mono text-[11px] text-slate-500">
                          {usesY && usesTime
                            ? `y = ${yCoord.toFixed(2)} · time = ${timeCoord.toFixed(2)}`
                            : usesY
                              ? `y = ${yCoord.toFixed(2)}`
                              : usesTime
                                ? `time = ${timeCoord.toFixed(2)}`
                                : '1D slice'}
                        </span>
                      </div>

                      <div className="max-h-72 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">x</th>
                              {activeProgram.slotNames.slice(0, 2).map((name) => (
                                <th key={name} className="px-3 py-2 font-medium">
                                  {name}
                                </th>
                              ))}
                              {isMulti ? (
                                activeProgram.series.map((s, sIdx) => (
                                  <th
                                    key={`${s.label}-${sIdx}`}
                                    className="px-3 py-2 font-medium"
                                    style={{
                                      color:
                                        customSeriesColors[sIdx] ??
                                        getSeriesColor(sIdx, false),
                                    }}
                                  >
                                    {s.label}
                                  </th>
                                ))
                              ) : (
                                <>
                                  <th className="px-3 py-2 font-medium">value</th>
                                  <th className="px-3 py-2 text-right font-medium">
                                    {usesY ? '∂f/∂x' : "f′(x)"}
                                  </th>
                                </>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                            {samplePoints.map((pt, i) => (
                              <tr
                                key={`${pt.x}-${i}`}
                                onClick={() => setPinnedX(pt.x)}
                                className="cursor-pointer hover:bg-slate-50"
                              >
                                <td className="px-3 py-1.5 font-medium text-slate-900">
                                  {pt.x.toFixed(3)}
                                </td>
                                {activeProgram.slotNames.slice(0, 2).map((name) => (
                                  <td key={name} className="px-3 py-1.5 text-amber-700">
                                    {formatNum(pt.locals[name], 3)}
                                  </td>
                                ))}
                                {isMulti ? (
                                  pt.values.map((v, sIdx) => (
                                    <td
                                      key={sIdx}
                                      className="px-3 py-1.5 font-medium text-slate-800"
                                    >
                                      {formatNum(v, 4)}
                                    </td>
                                  ))
                                ) : (
                                  <>
                                    <td className="px-3 py-1.5 font-medium text-sky-700">
                                      {formatNum(pt.value, 5)}
                                    </td>
                                    <td className="px-3 py-1.5 text-right text-slate-600">
                                      {formatNum(pt.dfDx, 4)}
                                    </td>
                                  </>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
                )
              ) : (
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Mathframe Expression Language
                  </h2>
                  <div className="mt-4 grid grid-cols-1 gap-6 text-sm leading-relaxed text-slate-600 md:grid-cols-3">
                    <div>
                      <h3 className="font-medium text-slate-900">
                        01. Variables, Functions &amp; Statements
                      </h3>
                      <p className="mt-1.5">
                        Assign variables with{' '}
                        <span className="font-mono text-slate-800">param := value</span>{' '}
                        or local-parameter functions with{' '}
                        <span className="font-mono text-slate-800">
                          r(x, y) := sqrt(x^2 + y^2)
                        </span>{' '}
                        (parameters are scoped strictly until the next{' '}
                        <span className="font-mono text-slate-800">;</span>). Branch with{' '}
                        <span className="font-mono text-slate-800">cond ? a : b</span>,
                        and separate statements with{' '}
                        <span className="font-mono text-slate-800">;</span>.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-medium text-slate-900">
                        02. Automatic Plot Mode
                      </h3>
                      <p className="mt-1.5">
                        Expressions referencing both{' '}
                        <span className="font-mono text-slate-800">x</span> and{' '}
                        <span className="font-mono text-slate-800">y</span> open in{' '}
                        <span className="font-medium text-slate-800">3D Surface</span>{' '}
                        mode by default, with live{' '}
                        <span className="font-mono text-slate-800">y</span> slicing and 2D
                        scalar fields. Single-variable expressions using only{' '}
                        <span className="font-mono text-slate-800">x</span> default to{' '}
                        <span className="font-medium text-slate-800">1D Curve</span>. Plot
                        multiple expressions at once with{' '}
                        <span className="font-mono text-slate-800">
                          {`{ tanh(x), 0.5 * x }`}
                        </span>{' '}
                        to highlight and tabulate intersections automatically. Use{' '}
                        <span className="font-mono text-slate-800">t</span> for
                        parametric plots with editable{' '}
                        <span className="font-mono text-slate-800">t min</span> /{' '}
                        <span className="font-mono text-slate-800">t max</span> bounds:{' '}
                        <span className="font-mono text-slate-800">
                          {`{ cos(t), sin(t) }`}
                        </span>{' '}
                        for 2D or{' '}
                        <span className="font-mono text-slate-800">
                          {`{ cos(t), sin(t), t / (2 * pi) }`}
                        </span>{' '}
                        for 3D. Variable and function definitions with{' '}
                        <span className="font-mono text-slate-800">:=</span> are also
                        allowed inside <span className="font-mono text-slate-800">{`{ }`}</span>.
                        Add the built-in animation variable{' '}
                        <span className="font-mono text-slate-800">time</span> to sweep
                        or animate any regular or parametric expression over time. Any
                        other undefined variable (e.g.{' '}
                        <span className="font-mono text-slate-800">a * sin(k * x)</span>)
                        automatically appears in the right panel with value, editable
                        range, and play/pause sweep controls.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-medium text-slate-900">
                        03. Built-in Functions &amp; Constants
                      </h3>
                      <p className="mt-1.5 font-mono text-xs leading-relaxed text-slate-700">
                        sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, sqrt,
                        cbrt, abs, exp, ln, log, log2, floor, ceil, round, sign, min, max,
                        clamp, pow, mod, hypot, sinc, step, smoothstep, if · pi, e, tau,
                        phi
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
