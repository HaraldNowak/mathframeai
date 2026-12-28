import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import {
  type CompiledProgram,
  computeFieldBounds,
  computeParamBounds,
  evalParamPoint,
  evalSafeForPlot,
  evalSeriesSafeForPlot,
  getSeriesColor,
  hexToRgb,
  isDarkColor,
  rgbLuminance,
  surfaceGradientCss,
  valueToSurfaceColorRGB,
} from '../utils/exprEngine';

interface Surface3DCanvasProps {
  program: CompiledProgram;
  yCoord: number;
  timeCoord: number;
  paramValues?: Record<string, number>;
  tMin?: number;
  tMax?: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  customZRange?: { min: number; max: number } | null;
  gridPoints: number;
  smoothShading: boolean;
  showBoundaries: boolean;
  bgColor: string;
  lowColor: string;
  highColor: string;
  seriesColors?: string[];
  probeX: number | null;
  pinnedX: number | null;
  probeT?: number | null;
  pinnedT?: number | null;
}

interface ProjectedPoint {
  sx: number;
  sy: number;
  depth: number;
}

const SURFACE_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute float aColorT;

uniform float uCosY;
uniform float uSinY;
uniform float uCosP;
uniform float uSinP;
uniform float uFov;
uniform float uCamDist;
uniform float uZHeight;
uniform vec2 uCenter;
uniform vec2 uSize;

varying vec3 vNormal;
varying float vColorT;

void main() {
  float zScaled = aPos.z * uZHeight;
  float rx = aPos.x * uCosY - aPos.y * uSinY;
  float ry = aPos.x * uSinY + aPos.y * uCosY;
  float ty = ry * uCosP - zScaled * uSinP;
  float tz = ry * uSinP + zScaled * uCosP;

  float w = max(0.2, uCamDist + ty);
  float persp = uFov / w;
  float sx = uCenter.x + rx * persp;
  float sy = uCenter.y - tz * persp;

  float ndcX = (sx / uSize.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (sy / uSize.y) * 2.0;
  float ndcZ = clamp(ty / 5.0, -0.99, 0.99);

  gl_Position = vec4(ndcX * w, ndcY * w, ndcZ * w, w);
  vNormal = aNormal;
  vColorT = aColorT;
}
`;

const SURFACE_FS = `
precision mediump float;

uniform vec3 uLowColor;
uniform vec3 uHighColor;
uniform float uDiverging;
uniform vec3 uLightDir;
uniform vec3 uHalfDir;

varying vec3 vNormal;
varying float vColorT;

void main() {
  float t = clamp(vColorT, 0.0, 1.0);
  vec3 base;
  if (uDiverging > 0.5) {
    vec3 mid = vec3(0.9725, 0.9804, 0.9882);
    if (t <= 0.5) {
      base = mix(uLowColor, mid, t * 2.0);
    } else {
      base = mix(mid, uHighColor, (t - 0.5) * 2.0);
    }
  } else {
    base = mix(uLowColor, uHighColor, t);
  }

  float nLen = length(vNormal);
  vec3 n = nLen > 1e-6 ? vNormal / nLen : vec3(0.0, 0.0, 1.0);
  float dotL = abs(dot(n, uLightDir));
  float dotH = abs(dot(n, uHalfDir));
  float spec = pow(max(0.0, dotH), 22.0) * 0.22;
  float gain = 0.56 + dotL * 0.54;

  vec3 lit = clamp(base * gain + vec3(spec), 0.0, 1.0);
  gl_FragColor = vec4(lit, 1.0);
}
`;

const LINE_VS = `
attribute vec3 aPos;

uniform float uCosY;
uniform float uSinY;
uniform float uCosP;
uniform float uSinP;
uniform float uFov;
uniform float uCamDist;
uniform float uZHeight;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uDepthBias;

void main() {
  float zScaled = aPos.z * uZHeight;
  float rx = aPos.x * uCosY - aPos.y * uSinY;
  float ry = aPos.x * uSinY + aPos.y * uCosY;
  float ty = ry * uCosP - zScaled * uSinP;
  float tz = ry * uSinP + zScaled * uCosP;

  float w = max(0.2, uCamDist + ty);
  float persp = uFov / w;
  float sx = uCenter.x + rx * persp;
  float sy = uCenter.y - tz * persp;

  float ndcX = (sx / uSize.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (sy / uSize.y) * 2.0;
  float ndcZ = clamp(ty / 5.0 - uDepthBias, -0.99, 0.99);

  gl_Position = vec4(ndcX * w, ndcY * w, ndcZ * w, w);
}
`;

const LINE_FS = `
precision mediump float;
uniform vec4 uColor;
void main() {
  gl_FragColor = uColor;
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(
  gl: WebGLRenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

interface GLState {
  gl: WebGLRenderingContext;
  surfaceProg: WebGLProgram;
  lineProg: WebGLProgram;
  surfaceBuf: WebGLBuffer;
  wireBuf: WebGLBuffer;
  sAttrPos: number;
  sAttrNorm: number;
  sAttrColorT: number;
  sUni: {
    cosY: WebGLUniformLocation | null;
    sinY: WebGLUniformLocation | null;
    cosP: WebGLUniformLocation | null;
    sinP: WebGLUniformLocation | null;
    fov: WebGLUniformLocation | null;
    camDist: WebGLUniformLocation | null;
    zHeight: WebGLUniformLocation | null;
    center: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    lowColor: WebGLUniformLocation | null;
    highColor: WebGLUniformLocation | null;
    diverging: WebGLUniformLocation | null;
    lightDir: WebGLUniformLocation | null;
    halfDir: WebGLUniformLocation | null;
  };
  lAttrPos: number;
  lUni: {
    cosY: WebGLUniformLocation | null;
    sinY: WebGLUniformLocation | null;
    cosP: WebGLUniformLocation | null;
    sinP: WebGLUniformLocation | null;
    fov: WebGLUniformLocation | null;
    camDist: WebGLUniformLocation | null;
    zHeight: WebGLUniformLocation | null;
    center: WebGLUniformLocation | null;
    size: WebGLUniformLocation | null;
    depthBias: WebGLUniformLocation | null;
    color: WebGLUniformLocation | null;
  };
}

// Normalized light and Blinn-Phong half vector matching prior 2D shading
const LIGHT_LEN = Math.hypot(0.42, -0.34, 0.84);
const LIGHT_DIR: [number, number, number] = [
  0.42 / LIGHT_LEN,
  -0.34 / LIGHT_LEN,
  0.84 / LIGHT_LEN,
];
const HALF_LEN = Math.hypot(LIGHT_DIR[0], LIGHT_DIR[1] - 0.45, LIGHT_DIR[2] + 0.89);
const HALF_DIR: [number, number, number] = [
  LIGHT_DIR[0] / HALF_LEN,
  (LIGHT_DIR[1] - 0.45) / HALF_LEN,
  (LIGHT_DIR[2] + 0.89) / HALF_LEN,
];

function shouldUseDiverging(
  lowRgb: [number, number, number],
  highRgb: [number, number, number]
) {
  const lumDiff = Math.abs(rgbLuminance(...highRgb) - rgbLuminance(...lowRgb));
  const dist = Math.hypot(
    highRgb[0] - lowRgb[0],
    highRgb[1] - lowRgb[1],
    highRgb[2] - lowRgb[2]
  );
  return lumDiff < 0.38 && dist > 110;
}

export const Surface3DCanvas: React.FC<Surface3DCanvasProps> = ({
  program,
  yCoord,
  timeCoord,
  paramValues,
  tMin = 0,
  tMax = 2 * Math.PI,
  xMin,
  xMax,
  yMin,
  yMax,
  customZRange,
  gridPoints,
  smoothShading,
  showBoundaries,
  bgColor,
  lowColor,
  highColor,
  seriesColors,
  probeX,
  pinnedX,
  probeT = null,
  pinnedT = null,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const glStateRef = useRef<GLState | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const [size, setSize] = useState({ width: 700, height: 480 });
  const [yaw, setYaw] = useState(-0.68);
  const [pitch, setPitch] = useState(0.55);
  const [zoom, setZoom] = useState(1.0);
  const dragRef = useRef<{
    active: boolean;
    x: number;
    y: number;
    yaw: number;
    pitch: number;
  } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setSize({
          width: Math.max(200, Math.floor(entry.contentRect.width)),
          height: Math.max(180, Math.floor(entry.contentRect.height)),
        });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Initialize hardware-accelerated WebGL context once
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);

    const gl =
      (canvas.getContext('webgl', {
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      }) as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl', {
        antialias: true,
        alpha: false,
      }) as WebGLRenderingContext | null);

    if (!gl) {
      setWebglUnavailable(true);
      return () => canvas.removeEventListener('webglcontextlost', handleContextLost);
    }

    const surfaceProg = createProgram(gl, SURFACE_VS, SURFACE_FS);
    const lineProg = createProgram(gl, LINE_VS, LINE_FS);
    const surfaceBuf = gl.createBuffer();
    const wireBuf = gl.createBuffer();

    if (!surfaceProg || !lineProg || !surfaceBuf || !wireBuf) {
      setWebglUnavailable(true);
      return () => canvas.removeEventListener('webglcontextlost', handleContextLost);
    }

    glStateRef.current = {
      gl,
      surfaceProg,
      lineProg,
      surfaceBuf,
      wireBuf,
      sAttrPos: gl.getAttribLocation(surfaceProg, 'aPos'),
      sAttrNorm: gl.getAttribLocation(surfaceProg, 'aNormal'),
      sAttrColorT: gl.getAttribLocation(surfaceProg, 'aColorT'),
      sUni: {
        cosY: gl.getUniformLocation(surfaceProg, 'uCosY'),
        sinY: gl.getUniformLocation(surfaceProg, 'uSinY'),
        cosP: gl.getUniformLocation(surfaceProg, 'uCosP'),
        sinP: gl.getUniformLocation(surfaceProg, 'uSinP'),
        fov: gl.getUniformLocation(surfaceProg, 'uFov'),
        camDist: gl.getUniformLocation(surfaceProg, 'uCamDist'),
        zHeight: gl.getUniformLocation(surfaceProg, 'uZHeight'),
        center: gl.getUniformLocation(surfaceProg, 'uCenter'),
        size: gl.getUniformLocation(surfaceProg, 'uSize'),
        lowColor: gl.getUniformLocation(surfaceProg, 'uLowColor'),
        highColor: gl.getUniformLocation(surfaceProg, 'uHighColor'),
        diverging: gl.getUniformLocation(surfaceProg, 'uDiverging'),
        lightDir: gl.getUniformLocation(surfaceProg, 'uLightDir'),
        halfDir: gl.getUniformLocation(surfaceProg, 'uHalfDir'),
      },
      lAttrPos: gl.getAttribLocation(lineProg, 'aPos'),
      lUni: {
        cosY: gl.getUniformLocation(lineProg, 'uCosY'),
        sinY: gl.getUniformLocation(lineProg, 'uSinY'),
        cosP: gl.getUniformLocation(lineProg, 'uCosP'),
        sinP: gl.getUniformLocation(lineProg, 'uSinP'),
        fov: gl.getUniformLocation(lineProg, 'uFov'),
        camDist: gl.getUniformLocation(lineProg, 'uCamDist'),
        zHeight: gl.getUniformLocation(lineProg, 'uZHeight'),
        center: gl.getUniformLocation(lineProg, 'uCenter'),
        size: gl.getUniformLocation(lineProg, 'uSize'),
        depthBias: gl.getUniformLocation(lineProg, 'uDepthBias'),
        color: gl.getUniformLocation(lineProg, 'uColor'),
      },
    };

    return () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      gl.deleteBuffer(surfaceBuf);
      gl.deleteBuffer(wireBuf);
      gl.deleteProgram(surfaceProg);
      gl.deleteProgram(lineProg);
      glStateRef.current = null;
    };
  }, []);

  // Native non-passive wheel listener so Windows/Chrome trackpad pinch-zoom (ctrl+wheel)
  // zooms the 3D camera instead of zooming the entire webpage.
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rawFactor = e.ctrlKey
        ? Math.exp(-e.deltaY * 0.01)
        : e.deltaY > 0
          ? 0.92
          : 1.08;
      const factor = Math.max(0.75, Math.min(1.33, rawFactor));
      setZoom((z) => Math.max(0.55, Math.min(2.4, z * factor)));
    };
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, []);

  const zoomBy = (factor: number) => {
    setZoom((z) => Math.max(0.55, Math.min(2.4, z * factor)));
  };

  const N = Math.max(6, Math.min(120, Math.round(gridPoints)));

  const safeXMin = Number.isFinite(xMin) ? xMin : -10;
  const safeXMax = Number.isFinite(xMax) && xMax > safeXMin ? xMax : safeXMin + 1;
  const safeYMin = Number.isFinite(yMin) ? yMin : -10;
  const safeYMax = Number.isFinite(yMax) && yMax > safeYMin ? yMax : safeYMin + 1;

  const xCenter = (safeXMin + safeXMax) * 0.5;
  const xHalf = Math.max(1e-6, (safeXMax - safeXMin) * 0.5);
  const yCenter = (safeYMin + safeYMax) * 0.5;
  const yHalf = Math.max(1e-6, (safeYMax - safeYMin) * 0.5);

  const isParam3D = program.mode === 'param3d';
  const safeTMin = Number.isFinite(tMin) ? tMin : 0;
  const safeTMax = Number.isFinite(tMax) && tMax > safeTMin ? tMax : safeTMin + 1;

  // Memoize bounds at time=0 so animated waves keep a rock-steady height/color scale
  const autoBounds = useMemo(
    () =>
      isParam3D
        ? { minVal: -1, maxVal: 1, negScale: 1, posScale: 1 }
        : computeFieldBounds(program, safeXMin, safeXMax, safeYMin, safeYMax, 0, paramValues),
    [isParam3D, program, safeXMin, safeXMax, safeYMin, safeYMax, paramValues]
  );

  const paramBounds = useMemo(
    () =>
      isParam3D
        ? computeParamBounds(
            program,
            safeTMin,
            safeTMax,
            program.usesTime ? 0 : timeCoord,
            paramValues
          )
        : null,
    [isParam3D, program, safeTMin, safeTMax, timeCoord, paramValues]
  );

  // Evaluate surface heights & smooth vertex normals (independent of colors/shading mode)
  const surfaceGrid = useMemo(() => {
    if (isParam3D) {
      const pBounds = paramBounds ?? {
        xMin: safeXMin,
        xMax: safeXMax,
        yMin: safeYMin,
        yMax: safeYMax,
        zMin: -1,
        zMax: 1,
      };
      const hasCustom =
        customZRange &&
        Number.isFinite(customZRange.min) &&
        Number.isFinite(customZRange.max) &&
        customZRange.max > customZRange.min;
      const minVal = hasCustom ? customZRange.min : pBounds.zMin;
      const maxVal = hasCustom ? customZRange.max : pBounds.zMax;
      const zSpan = Math.max(1e-4, maxVal - minVal);
      return {
        stride: 1,
        nxArr: new Float32Array(0),
        nyArr: new Float32Array(0),
        zArr: new Float32Array(0),
        zNormArr: new Float32Array(0),
        colorTArr: new Float32Array(0),
        validArr: new Uint8Array(0),
        normX: new Float32Array(0),
        normY: new Float32Array(0),
        normZ: new Float32Array(0),
        bounds: {
          minVal,
          maxVal,
          negScale: minVal < 0 ? Math.max(1e-6, Math.abs(minVal)) : 1,
          posScale: maxVal > 0 ? Math.max(1e-6, maxVal) : 1,
        },
        zCenter: (minVal + maxVal) * 0.5,
        zNormHalf: Math.max(1e-4, zSpan * 0.5),
        zClampLo: minVal,
        zClampHi: maxVal,
        zHeight: 0.68,
      };
    }

    const hasCustom =
      customZRange &&
      Number.isFinite(customZRange.min) &&
      Number.isFinite(customZRange.max) &&
      customZRange.max > customZRange.min;

    const bounds = hasCustom
      ? {
          minVal: customZRange.min,
          maxVal: customZRange.max,
          negScale:
            customZRange.min < 0 ? Math.max(1e-6, Math.abs(customZRange.min)) : 1,
          posScale: customZRange.max > 0 ? Math.max(1e-6, customZRange.max) : 1,
        }
      : autoBounds;

    const zSpan = Math.max(1e-4, bounds.maxVal - bounds.minVal);
    const zClampLo = hasCustom ? bounds.minVal : bounds.minVal - zSpan * 0.25;
    const zClampHi = hasCustom ? bounds.maxVal : bounds.maxVal + zSpan * 0.25;
    const zCenter = (bounds.minVal + bounds.maxVal) * 0.5;
    const zNormHalf = Math.max(1e-4, zSpan * (hasCustom ? 0.5 : 0.55));
    const zHeight = 0.52;
    const colorSpan = Math.max(1e-9, bounds.maxVal - bounds.minVal);

    const stride = N + 1;
    const total = stride * stride;
    const nxArr = new Float32Array(total);
    const nyArr = new Float32Array(total);
    const zArr = new Float32Array(total);
    const zNormArr = new Float32Array(total);
    const colorTArr = new Float32Array(total);
    const validArr = new Uint8Array(total);

    for (let i = 0; i <= N; i++) {
      const x = safeXMin + ((safeXMax - safeXMin) * i) / N;
      const nx = (x - xCenter) / xHalf;
      const rowOffset = i * stride;
      for (let j = 0; j <= N; j++) {
        const idx = rowOffset + j;
        const y = safeYMin + ((safeYMax - safeYMin) * j) / N;
        const ny = (y - yCenter) / yHalf;
        const val = evalSafeForPlot(program, x, y, 0, timeCoord, paramValues);
        const valid = Number.isFinite(val);
        const clamped = valid
          ? Math.max(zClampLo, Math.min(zClampHi, val))
          : zCenter;
        nxArr[idx] = nx;
        nyArr[idx] = ny;
        zArr[idx] = clamped;
        zNormArr[idx] = (clamped - zCenter) / zNormHalf;
        colorTArr[idx] = Math.max(0, Math.min(1, (clamped - bounds.minVal) / colorSpan));
        validArr[idx] = valid ? 1 : 0;
      }
    }

    // Central-difference smooth vertex normals
    const dStep = 2 / N;
    const normX = new Float32Array(total);
    const normY = new Float32Array(total);
    const normZ = new Float32Array(total);

    for (let i = 0; i <= N; i++) {
      const iL = Math.max(0, i - 1);
      const iR = Math.min(N, i + 1);
      const dxDen = (iR - iL) * dStep;
      const rowOffset = i * stride;
      for (let j = 0; j <= N; j++) {
        const jD = Math.max(0, j - 1);
        const jU = Math.min(N, j + 1);
        const dyDen = (jU - jD) * dStep;
        const idx = rowOffset + j;

        const dzdx =
          ((zNormArr[iR * stride + j] - zNormArr[iL * stride + j]) * zHeight) / dxDen;
        const dzdy =
          ((zNormArr[i * stride + jU] - zNormArr[i * stride + jD]) * zHeight) / dyDen;
        const len = Math.hypot(-dzdx, -dzdy, 1);
        normX[idx] = -dzdx / len;
        normY[idx] = -dzdy / len;
        normZ[idx] = 1 / len;
      }
    }

    return {
      stride,
      nxArr,
      nyArr,
      zArr,
      zNormArr,
      colorTArr,
      validArr,
      normX,
      normY,
      normZ,
      bounds,
      zCenter,
      zNormHalf,
      zClampLo,
      zClampHi,
      zHeight,
    };
  }, [
    isParam3D,
    paramBounds,
    program,
    timeCoord,
    paramValues,
    autoBounds,
    N,
    safeXMin,
    safeXMax,
    safeYMin,
    safeYMax,
    xCenter,
    xHalf,
    yCenter,
    yHalf,
    customZRange,
  ]);

  // Pack GPU vertex buffers (rebuilt only when geometry or shading mode changes — NOT on orbit/zoom)
  const gpuMesh = useMemo(() => {
    if (isParam3D) {
      return {
        triData: new Float32Array(0),
        wireData: new Float32Array(0),
        triVerts: 0,
        wireVerts: 0,
      };
    }
    const {
      stride,
      nxArr,
      nyArr,
      zArr,
      zNormArr,
      colorTArr,
      validArr,
      normX,
      normY,
      normZ,
      bounds,
      zHeight,
    } = surfaceGrid;

    const maxQuads = N * N;
    // 7 floats per vertex: px, py, pz, nx, ny, nz, colorT
    const triData = new Float32Array(maxQuads * 6 * 7);
    const wireData = new Float32Array(maxQuads * 8 * 3);
    const colorSpan = Math.max(1e-9, bounds.maxVal - bounds.minVal);
    const invTwoStep = 1 / (2 / N);

    let tPtr = 0;
    let wPtr = 0;
    let triVerts = 0;
    let wireVerts = 0;

    for (let i = 0; i < N; i++) {
      const r0 = i * stride;
      const r1 = (i + 1) * stride;
      for (let j = 0; j < N; j++) {
        const i00 = r0 + j;
        const i10 = r1 + j;
        const i11 = r1 + j + 1;
        const i01 = r0 + j + 1;

        if (!validArr[i00] || !validArr[i10] || !validArr[i11] || !validArr[i01]) {
          continue;
        }

        const x00 = nxArr[i00], y00 = nyArr[i00], z00 = zNormArr[i00];
        const x10 = nxArr[i10], y10 = nyArr[i10], z10 = zNormArr[i10];
        const x11 = nxArr[i11], y11 = nyArr[i11], z11 = zNormArr[i11];
        const x01 = nxArr[i01], y01 = nyArr[i01], z01 = zNormArr[i01];

        if (smoothShading) {
          const verts = [i00, i10, i11, i00, i11, i01];
          for (let k = 0; k < 6; k++) {
            const vi = verts[k];
            triData[tPtr++] = nxArr[vi];
            triData[tPtr++] = nyArr[vi];
            triData[tPtr++] = zNormArr[vi];
            triData[tPtr++] = normX[vi];
            triData[tPtr++] = normY[vi];
            triData[tPtr++] = normZ[vi];
            triData[tPtr++] = colorTArr[vi];
          }
        } else {
          const avgZ = (zArr[i00] + zArr[i10] + zArr[i11] + zArr[i01]) * 0.25;
          const flatT = Math.max(0, Math.min(1, (avgZ - bounds.minVal) / colorSpan));
          const dzdx = (z10 - z00 + z11 - z01) * 0.5 * zHeight * invTwoStep;
          const dzdy = (z01 - z00 + z11 - z10) * 0.5 * zHeight * invTwoStep;
          const len = Math.hypot(-dzdx, -dzdy, 1);
          const fnx = -dzdx / len;
          const fny = -dzdy / len;
          const fnz = 1 / len;

          const coords = [
            x00, y00, z00,
            x10, y10, z10,
            x11, y11, z11,
            x00, y00, z00,
            x11, y11, z11,
            x01, y01, z01,
          ];
          for (let k = 0; k < 18; k += 3) {
            triData[tPtr++] = coords[k];
            triData[tPtr++] = coords[k + 1];
            triData[tPtr++] = coords[k + 2];
            triData[tPtr++] = fnx;
            triData[tPtr++] = fny;
            triData[tPtr++] = fnz;
            triData[tPtr++] = flatT;
          }
        }
        triVerts += 6;

        // Quad outer boundary edges only (avoids diagonal triangulation clutter)
        wireData[wPtr++] = x00; wireData[wPtr++] = y00; wireData[wPtr++] = z00;
        wireData[wPtr++] = x10; wireData[wPtr++] = y10; wireData[wPtr++] = z10;
        wireData[wPtr++] = x10; wireData[wPtr++] = y10; wireData[wPtr++] = z10;
        wireData[wPtr++] = x11; wireData[wPtr++] = y11; wireData[wPtr++] = z11;
        wireData[wPtr++] = x11; wireData[wPtr++] = y11; wireData[wPtr++] = z11;
        wireData[wPtr++] = x01; wireData[wPtr++] = y01; wireData[wPtr++] = z01;
        wireData[wPtr++] = x01; wireData[wPtr++] = y01; wireData[wPtr++] = z01;
        wireData[wPtr++] = x00; wireData[wPtr++] = y00; wireData[wPtr++] = z00;
        wireVerts += 8;
      }
    }

    return {
      triData: triData.subarray(0, tPtr),
      wireData: wireData.subarray(0, wPtr),
      triVerts,
      wireVerts,
    };
  }, [isParam3D, surfaceGrid, N, smoothShading]);

  // Upload vertex buffers to GPU when mesh changes
  useEffect(() => {
    const state = glStateRef.current;
    if (!state) return;
    const { gl, surfaceBuf, wireBuf } = state;

    gl.bindBuffer(gl.ARRAY_BUFFER, surfaceBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gpuMesh.triData, gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, wireBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gpuMesh.wireData, gl.DYNAMIC_DRAW);
  }, [gpuMesh]);

  // Render frame on WebGL (GPU) + crisp labels/slice/probe on lightweight 2D overlay
  useEffect(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const fov = Math.min(size.width, size.height) * 0.78 * zoom;
    const camDist = 2.85;
    const cx = size.width / 2;
    const cy = size.height / 2 + 12;
    const darkBg = isDarkColor(bgColor);

    const { bounds, zCenter, zNormHalf, zClampLo, zClampHi, zHeight } = surfaceGrid;
    const zZeroNorm =
      bounds.minVal <= 0 && bounds.maxVal >= 0 ? (0 - zCenter) / zNormHalf : -1;

    const project = (nx: number, ny: number, zNorm: number): ProjectedPoint => {
      const zScaled = zNorm * zHeight;
      const rx = nx * cosY - ny * sinY;
      const ry = nx * sinY + ny * cosY;
      const ty = ry * cosP - zScaled * sinP;
      const tz = ry * sinP + zScaled * cosP;
      const persp = fov / Math.max(0.2, camDist + ty);
      return {
        sx: cx + rx * persp,
        sy: cy - tz * persp,
        depth: ty,
      };
    };

    // 1. Hardware-accelerated WebGL surface + polygon boundaries
    const state = glStateRef.current;
    const glCanvas = glCanvasRef.current;
    if (state && glCanvas && !webglUnavailable) {
      const targetW = Math.floor(size.width * dpr);
      const targetH = Math.floor(size.height * dpr);
      if (glCanvas.width !== targetW || glCanvas.height !== targetH) {
        glCanvas.width = targetW;
        glCanvas.height = targetH;
      }

      const { gl, surfaceProg, lineProg, surfaceBuf, wireBuf, sUni, lUni } = state;
      const bgRgb = hexToRgb(bgColor);
      const loRgb = hexToRgb(lowColor);
      const hiRgb = hexToRgb(highColor);
      const diverging = shouldUseDiverging(loRgb, hiRgb) ? 1.0 : 0.0;

      gl.viewport(0, 0, targetW, targetH);
      gl.clearColor(bgRgb[0] / 255, bgRgb[1] / 255, bgRgb[2] / 255, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);

      // Draw lit surface triangles with hardware z-buffer
      if (gpuMesh.triVerts > 0) {
        gl.useProgram(surfaceProg);
        gl.uniform1f(sUni.cosY, cosY);
        gl.uniform1f(sUni.sinY, sinY);
        gl.uniform1f(sUni.cosP, cosP);
        gl.uniform1f(sUni.sinP, sinP);
        gl.uniform1f(sUni.fov, fov);
        gl.uniform1f(sUni.camDist, camDist);
        gl.uniform1f(sUni.zHeight, zHeight);
        gl.uniform2f(sUni.center, cx, cy);
        gl.uniform2f(sUni.size, size.width, size.height);
        gl.uniform3f(sUni.lowColor, loRgb[0] / 255, loRgb[1] / 255, loRgb[2] / 255);
        gl.uniform3f(sUni.highColor, hiRgb[0] / 255, hiRgb[1] / 255, hiRgb[2] / 255);
        gl.uniform1f(sUni.diverging, diverging);
        gl.uniform3f(sUni.lightDir, LIGHT_DIR[0], LIGHT_DIR[1], LIGHT_DIR[2]);
        gl.uniform3f(sUni.halfDir, HALF_DIR[0], HALF_DIR[1], HALF_DIR[2]);

        gl.bindBuffer(gl.ARRAY_BUFFER, surfaceBuf);
        const strideBytes = 7 * 4;
        gl.enableVertexAttribArray(state.sAttrPos);
        gl.vertexAttribPointer(state.sAttrPos, 3, gl.FLOAT, false, strideBytes, 0);
        gl.enableVertexAttribArray(state.sAttrNorm);
        gl.vertexAttribPointer(state.sAttrNorm, 3, gl.FLOAT, false, strideBytes, 3 * 4);
        gl.enableVertexAttribArray(state.sAttrColorT);
        gl.vertexAttribPointer(state.sAttrColorT, 1, gl.FLOAT, false, strideBytes, 6 * 4);

        if (showBoundaries) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(1.0, 1.0);
        }
        gl.disable(gl.BLEND);
        gl.drawArrays(gl.TRIANGLES, 0, gpuMesh.triVerts);
        if (showBoundaries) {
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }
        if (state.sAttrNorm >= 0) gl.disableVertexAttribArray(state.sAttrNorm);
        if (state.sAttrColorT >= 0) gl.disableVertexAttribArray(state.sAttrColorT);
      }

      // Draw crisp quad boundaries directly on GPU
      if (showBoundaries && gpuMesh.wireVerts > 0) {
        gl.useProgram(lineProg);
        gl.uniform1f(lUni.cosY, cosY);
        gl.uniform1f(lUni.sinY, sinY);
        gl.uniform1f(lUni.cosP, cosP);
        gl.uniform1f(lUni.sinP, sinP);
        gl.uniform1f(lUni.fov, fov);
        gl.uniform1f(lUni.camDist, camDist);
        gl.uniform1f(lUni.zHeight, zHeight);
        gl.uniform2f(lUni.center, cx, cy);
        gl.uniform2f(lUni.size, size.width, size.height);
        gl.uniform1f(lUni.depthBias, 0.001);
        if (darkBg) {
          gl.uniform4f(lUni.color, 0.97, 0.98, 0.99, 0.22);
        } else {
          gl.uniform4f(lUni.color, 0.06, 0.09, 0.16, 0.15);
        }

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, wireBuf);
        gl.enableVertexAttribArray(state.lAttrPos);
        gl.vertexAttribPointer(state.lAttrPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, gpuMesh.wireVerts);
        gl.disable(gl.BLEND);
      }
    }

    // 2. Lightweight 2D overlay canvas for base frame, slice curve, probe & axis labels
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const targetW = Math.floor(size.width * dpr);
    const targetH = Math.floor(size.height * dpr);
    if (overlay.width !== targetW || overlay.height !== targetH) {
      overlay.width = targetW;
      overlay.height = targetH;
    }
    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    // Rare software fallback when WebGL context is unavailable
    if (webglUnavailable && !isParam3D) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, size.width, size.height);
      const { stride, nxArr, nyArr, zArr, zNormArr, validArr } = surfaceGrid;
      const quads: { i: number; j: number; depth: number }[] = [];
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const i00 = i * stride + j;
          const i10 = (i + 1) * stride + j;
          const i11 = (i + 1) * stride + j + 1;
          const i01 = i * stride + j + 1;
          if (!validArr[i00] || !validArr[i10] || !validArr[i11] || !validArr[i01]) continue;
          const depth =
            (project(nxArr[i00], nyArr[i00], zNormArr[i00]).depth +
              project(nxArr[i10], nyArr[i10], zNormArr[i10]).depth +
              project(nxArr[i11], nyArr[i11], zNormArr[i11]).depth +
              project(nxArr[i01], nyArr[i01], zNormArr[i01]).depth) *
            0.25;
          quads.push({ i, j, depth });
        }
      }
      quads.sort((a, b) => b.depth - a.depth);
      for (const q of quads) {
        const i00 = q.i * stride + q.j;
        const i10 = (q.i + 1) * stride + q.j;
        const i11 = (q.i + 1) * stride + q.j + 1;
        const i01 = q.i * stride + q.j + 1;
        const p00 = project(nxArr[i00], nyArr[i00], zNormArr[i00]);
        const p10 = project(nxArr[i10], nyArr[i10], zNormArr[i10]);
        const p11 = project(nxArr[i11], nyArr[i11], zNormArr[i11]);
        const p01 = project(nxArr[i01], nyArr[i01], zNormArr[i01]);
        const avgZ = (zArr[i00] + zArr[i10] + zArr[i11] + zArr[i01]) * 0.25;
        const rgb = valueToSurfaceColorRGB(avgZ, bounds.minVal, bounds.maxVal, lowColor, highColor);
        const fill = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.beginPath();
        ctx.moveTo(p00.sx, p00.sy);
        ctx.lineTo(p10.sx, p10.sy);
        ctx.lineTo(p11.sx, p11.sy);
        ctx.lineTo(p01.sx, p01.sy);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (showBoundaries) {
          ctx.strokeStyle = darkBg ? 'rgba(248,250,252,0.2)' : 'rgba(15,23,42,0.14)';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
      }
    }

    if (isParam3D) {
      const pBounds = paramBounds ?? {
        xMin: safeXMin,
        xMax: safeXMax,
        yMin: safeYMin,
        yMax: safeYMax,
        zMin: bounds.minVal,
        zMax: bounds.maxVal,
      };
      const pxC = (pBounds.xMin + pBounds.xMax) * 0.5;
      const pxH = Math.max(1e-6, (pBounds.xMax - pBounds.xMin) * 0.5);
      const pyC = (pBounds.yMin + pBounds.yMax) * 0.5;
      const pyH = Math.max(1e-6, (pBounds.yMax - pBounds.yMin) * 0.5);
      const pz0 = bounds.minVal <= 0 && bounds.maxVal >= 0 ? (0 - zCenter) / zNormHalf : -1;

      // Dashed base frame
      const corners = [
        project(-1, -1, pz0),
        project(1, -1, pz0),
        project(1, 1, pz0),
        project(-1, 1, pz0),
      ];
      ctx.strokeStyle = darkBg
        ? 'rgba(203, 213, 225, 0.38)'
        : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(corners[0].sx, corners[0].sy);
      ctx.lineTo(corners[1].sx, corners[1].sy);
      ctx.lineTo(corners[2].sx, corners[2].sy);
      ctx.lineTo(corners[3].sx, corners[3].sy);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Sample 3D parametric space curve
      const steps = 600;
      const pts: { t: number; nx: number; ny: number; nz: number; sx: number; sy: number; valid: boolean }[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = safeTMin + (i / steps) * (safeTMax - safeTMin);
        const pt = evalParamPoint(program, t, timeCoord, paramValues);
        const valid = Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z);
        if (!valid) {
          pts.push({ t, nx: 0, ny: 0, nz: 0, sx: 0, sy: 0, valid: false });
          continue;
        }
        const nx = (pt.x - pxC) / pxH;
        const ny = (pt.y - pyC) / pyH;
        const nz = (Math.max(zClampLo, Math.min(zClampHi, pt.z)) - zCenter) / zNormHalf;
        const p = project(nx, ny, nz);
        pts.push({ t, nx, ny, nz, sx: p.sx, sy: p.sy, valid: true });
      }

      const traceCurve = () => {
        ctx.beginPath();
        let down = false;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (!p.valid) {
            down = false;
            continue;
          }
          if (!down) {
            ctx.moveTo(p.sx, p.sy);
            down = true;
          } else {
            ctx.lineTo(p.sx, p.sy);
          }
        }
        ctx.stroke();
      };

      ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
      ctx.lineWidth = 4.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      traceCurve();

      ctx.strokeStyle = getSeriesColor(0, darkBg, seriesColors);
      ctx.lineWidth = 2.6;
      traceCurve();

      const firstValid = pts.find((p) => p.valid);
      const lastValid = [...pts].reverse().find((p) => p.valid);
      if (firstValid) {
        ctx.fillStyle = '#10B981';
        ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(firstValid.sx, firstValid.sy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (lastValid) {
        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(lastValid.sx, lastValid.sy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Active parametric probe marker + drop line
      const activeT = probeT ?? pinnedT;
      if (activeT !== null && activeT >= safeTMin && activeT <= safeTMax) {
        const pt = evalParamPoint(program, activeT, timeCoord, paramValues);
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)) {
          const nx = (pt.x - pxC) / pxH;
          const ny = (pt.y - pyC) / pyH;
          const nz = (Math.max(zClampLo, Math.min(zClampHi, pt.z)) - zCenter) / zNormHalf;
          const pBase = project(nx, ny, pz0);
          const pCurve = project(nx, ny, nz);
          ctx.strokeStyle = 'rgba(217, 119, 6, 0.75)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(pBase.sx, pBase.sy);
          ctx.lineTo(pCurve.sx, pCurve.sy);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = '#D97706';
          ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pCurve.sx, pCurve.sy, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Vertical z reference spine at (-1, -1)
      const zBot = project(-1, -1, -1);
      const zTop = project(-1, -1, 1);
      ctx.strokeStyle = darkBg
        ? 'rgba(203, 213, 225, 0.4)'
        : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(zBot.sx, zBot.sy);
      ctx.lineTo(zTop.sx, zTop.sy);
      ctx.stroke();

      ctx.fillStyle = darkBg ? '#CBD5E1' : '#475569';
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(bounds.minVal.toFixed(2), zBot.sx - 6, zBot.sy);
      ctx.fillText(bounds.maxVal.toFixed(2), zTop.sx - 6, zTop.sy);

      const labelXMax = project(1.12, 0, pz0);
      const labelYMax = project(0, 1.12, pz0);
      const labelZ = project(-1, -1, 1.18);
      ctx.fillStyle = darkBg ? '#F1F5F9' : '#334155';
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`x [${pBounds.xMin.toFixed(1)}, ${pBounds.xMax.toFixed(1)}]`, labelXMax.sx, labelXMax.sy);
      ctx.fillText(`y [${pBounds.yMin.toFixed(1)}, ${pBounds.yMax.toFixed(1)}]`, labelYMax.sx, labelYMax.sy);
      ctx.fillText('z', labelZ.sx, labelZ.sy);
    } else {
      // Dashed base plane at z = 0 (or bottom)
      const corners = [
        project(-1, -1, zZeroNorm),
        project(1, -1, zZeroNorm),
        project(1, 1, zZeroNorm),
        project(-1, 1, zZeroNorm),
      ];
      ctx.strokeStyle = darkBg
        ? 'rgba(203, 213, 225, 0.38)'
        : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(corners[0].sx, corners[0].sy);
      ctx.lineTo(corners[1].sx, corners[1].sy);
      ctx.lineTo(corners[2].sx, corners[2].sy);
      ctx.lineTo(corners[3].sx, corners[3].sy);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Active y slice curve
      if (yCoord >= safeYMin && yCoord <= safeYMax) {
        const nySlice = (yCoord - yCenter) / yHalf;
        const sliceSteps = Math.max(120, N * 2);
        const baseStart = project(-1, nySlice, zZeroNorm);
        const baseEnd = project(1, nySlice, zZeroNorm);
        ctx.strokeStyle = darkBg
          ? 'rgba(56, 189, 248, 0.5)'
          : 'rgba(2, 132, 199, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(baseStart.sx, baseStart.sy);
        ctx.lineTo(baseEnd.sx, baseEnd.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        for (let sIdx = program.series.length - 1; sIdx >= 0; sIdx--) {
          const traceSlice = () => {
            ctx.beginPath();
            let down = false;
            for (let i = 0; i <= sliceSteps; i++) {
              const x = safeXMin + ((safeXMax - safeXMin) * i) / sliceSteps;
              const nx = (x - xCenter) / xHalf;
              const val = evalSeriesSafeForPlot(
                program,
                sIdx,
                x,
                yCoord,
                0,
                timeCoord,
                paramValues
              );
              if (!Number.isFinite(val)) {
                down = false;
                continue;
              }
              const clamped = Math.max(zClampLo, Math.min(zClampHi, val));
              const pt = project(nx, nySlice, (clamped - zCenter) / zNormHalf);
              if (!down) {
                ctx.moveTo(pt.sx, pt.sy);
                down = true;
              } else {
                ctx.lineTo(pt.sx, pt.sy);
              }
            }
            ctx.stroke();
          };

          ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
          ctx.lineWidth = sIdx === 0 ? 4.5 : 3.8;
          traceSlice();

          ctx.strokeStyle = getSeriesColor(sIdx, darkBg, seriesColors);
          ctx.lineWidth = sIdx === 0 ? 2.5 : 2.1;
          traceSlice();
        }
      }

      // Active probe point on 3D surface
      const activeX = probeX ?? pinnedX;
      if (
        activeX !== null &&
        activeX >= safeXMin &&
        activeX <= safeXMax &&
        yCoord >= safeYMin &&
        yCoord <= safeYMax
      ) {
        const val = evalSafeForPlot(program, activeX, yCoord, 0, timeCoord, paramValues);
        if (Number.isFinite(val)) {
          const clamped = Math.max(zClampLo, Math.min(zClampHi, val));
          const nx = (activeX - xCenter) / xHalf;
          const ny = (yCoord - yCenter) / yHalf;
          const ox = safeXMin <= 0 && safeXMax >= 0 ? (0 - xCenter) / xHalf : nx;
          const oy = safeYMin <= 0 && safeYMax >= 0 ? (0 - yCenter) / yHalf : ny;
          const p0 = project(ox, oy, zZeroNorm);
          const pBase = project(nx, ny, zZeroNorm);
          const pSurf = project(nx, ny, (clamped - zCenter) / zNormHalf);

          ctx.strokeStyle = '#D97706';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(p0.sx, p0.sy);
          ctx.lineTo(pBase.sx, pBase.sy);
          ctx.lineTo(pSurf.sx, pSurf.sy);
          ctx.stroke();

          ctx.fillStyle = '#D97706';
          ctx.strokeStyle = darkBg ? '#0F172A' : '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pSurf.sx, pSurf.sy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Vertical z reference spine at (-1, -1)
      const zBot = project(-1, -1, -1);
      const zTop = project(-1, -1, 1);
      ctx.strokeStyle = darkBg
        ? 'rgba(203, 213, 225, 0.4)'
        : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(zBot.sx, zBot.sy);
      ctx.lineTo(zTop.sx, zTop.sy);
      ctx.stroke();

      ctx.fillStyle = darkBg ? '#CBD5E1' : '#475569';
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(bounds.minVal.toFixed(2), zBot.sx - 6, zBot.sy);
      ctx.fillText(bounds.maxVal.toFixed(2), zTop.sx - 6, zTop.sy);

      // Axis end labels showing active x, y, z ranges
      const labelXMin = project(-1.08, -1, zZeroNorm);
      const labelXMax = project(1.12, 0, zZeroNorm);
      const labelYMax = project(0, 1.12, zZeroNorm);
      const labelZ = project(-1, -1, 1.18);

      ctx.fillStyle = darkBg ? '#94A3B8' : '#64748B';
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`x=${safeXMin.toFixed(1)}`, labelXMin.sx, labelXMin.sy + 4);

      ctx.fillStyle = darkBg ? '#F1F5F9' : '#334155';
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`x [${safeXMin.toFixed(1)}, ${safeXMax.toFixed(1)}]`, labelXMax.sx, labelXMax.sy);
      ctx.fillText(`y [${safeYMin.toFixed(1)}, ${safeYMax.toFixed(1)}]`, labelYMax.sx, labelYMax.sy);
      ctx.fillText('z', labelZ.sx, labelZ.sy);
    }
  }, [
    isParam3D,
    paramBounds,
    safeTMin,
    safeTMax,
    size,
    yaw,
    pitch,
    zoom,
    surfaceGrid,
    gpuMesh,
    webglUnavailable,
    program,
    N,
    yCoord,
    timeCoord,
    paramValues,
    safeXMin,
    safeXMax,
    safeYMin,
    safeYMax,
    xCenter,
    xHalf,
    yCenter,
    yHalf,
    showBoundaries,
    bgColor,
    lowColor,
    highColor,
    seriesColors,
    probeX,
    pinnedX,
    probeT,
    pinnedT,
  ]);

  const darkBg = isDarkColor(bgColor);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden overscroll-none"
      style={{ backgroundColor: bgColor }}
    >
      <canvas
        ref={glCanvasRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const pointers = pointersRef.current;
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.size === 1) {
            pinchRef.current = null;
            dragRef.current = {
              active: true,
              x: e.clientX,
              y: e.clientY,
              yaw,
              pitch,
            };
          } else if (pointers.size === 2) {
            dragRef.current = null;
            const [p0, p1] = Array.from(pointers.values());
            const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
            pinchRef.current = {
              startDist: Math.max(10, dist),
              startZoom: zoom,
            };
          }
        }}
        onPointerMove={(e) => {
          const pointers = pointersRef.current;
          if (!pointers.has(e.pointerId)) return;
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (pointers.size === 2 && pinchRef.current) {
            const [p0, p1] = Array.from(pointers.values());
            const dist = Math.max(10, Math.hypot(p1.x - p0.x, p1.y - p0.y));
            const nextZoom =
              pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
            setZoom(Math.max(0.55, Math.min(2.4, nextZoom)));
            return;
          }

          const d = dragRef.current;
          if (!d?.active) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          setYaw(d.yaw - dx * 0.008);
          setPitch(Math.max(-0.2, Math.min(1.45, d.pitch + dy * 0.008)));
        }}
        onPointerUp={(e) => {
          const pointers = pointersRef.current;
          pointers.delete(e.pointerId);
          if (pointers.size < 2) {
            pinchRef.current = null;
          }
          if (pointers.size === 1) {
            const [rem] = Array.from(pointers.values());
            dragRef.current = {
              active: true,
              x: rem.x,
              y: rem.y,
              yaw,
              pitch,
            };
          } else if (pointers.size === 0) {
            dragRef.current = null;
          }
        }}
        onPointerCancel={(e) => {
          const pointers = pointersRef.current;
          pointers.delete(e.pointerId);
          if (pointers.size < 2) {
            pinchRef.current = null;
          }
          if (pointers.size === 1) {
            const [rem] = Array.from(pointers.values());
            dragRef.current = {
              active: true,
              x: rem.x,
              y: rem.y,
              yaw,
              pitch,
            };
          } else {
            dragRef.current = null;
          }
        }}
        className="block h-full w-full cursor-grab active:cursor-grabbing touch-none"
      />

      <canvas
        ref={overlayCanvasRef}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />

      <div
        className={`pointer-events-auto absolute top-3 right-3 flex items-center gap-1 border p-1 backdrop-blur-sm ${
          darkBg
            ? 'border-slate-700 bg-slate-900/90 text-slate-200'
            : 'border-slate-200 bg-white/95 text-slate-700'
        }`}
      >
        <button
          type="button"
          onClick={() => zoomBy(1.18)}
          title="Zoom in"
          aria-label="Zoom in"
          className={`p-1.5 cursor-pointer ${
            darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.18)}
          title="Zoom out"
          aria-label="Zoom out"
          className={`p-1.5 cursor-pointer ${
            darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setYaw(-0.68);
            setPitch(0.55);
            setZoom(1.0);
          }}
          title="Reset camera"
          aria-label="Reset camera"
          className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
            darkBg ? 'hover:bg-slate-800 hover:text-white' : 'hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Reset Camera</span>
        </button>
      </div>

      <div
        className={`pointer-events-none absolute top-3 left-3 border px-2.5 py-1 text-[11px] backdrop-blur-sm ${
          darkBg
            ? 'border-slate-700 bg-slate-900/90 text-slate-300'
            : 'border-slate-200 bg-white/95 text-slate-600'
        }`}
      >
        {isParam3D ? (
          <>
            Drag to orbit · Pinch/scroll to zoom · Parametric 3D · t ∈ [{safeTMin.toFixed(2)},{' '}
            {safeTMax.toFixed(2)}]{program.usesTime ? ` · time = ${timeCoord.toFixed(2)}` : ''}
          </>
        ) : (
          <>
            Drag to orbit · Pinch/scroll to zoom · {N}×{N} grid · y = {yCoord.toFixed(2)}
            {program.usesTime ? ` · time = ${timeCoord.toFixed(2)}` : ''}
          </>
        )}
      </div>

      {!isParam3D && (
        <div
          className={`pointer-events-none absolute right-3 bottom-3 flex items-center gap-2 border px-2.5 py-1.5 backdrop-blur-sm ${
            darkBg
              ? 'border-slate-700 bg-slate-900/90 text-slate-300'
              : 'border-slate-200 bg-white/95 text-slate-700'
          }`}
        >
          <span className="font-mono text-[10px] tabular-nums">
            {surfaceGrid.bounds.minVal.toFixed(2)}
          </span>
          <div
            className={`h-2.5 w-24 border ${darkBg ? 'border-slate-600' : 'border-slate-200'}`}
            style={{
              background: surfaceGradientCss(lowColor, highColor),
            }}
          />
          <span className="font-mono text-[10px] tabular-nums">
            {surfaceGrid.bounds.maxVal.toFixed(2)}
          </span>
        </div>
      )}
    </div>
  );
};
