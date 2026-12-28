export interface BindingInfo {
  name: string;
  exprText: string;
  slotIndex: number;
}

export interface FunctionInfo {
  name: string;
  params: string[];
  exprText: string;
}

export interface OutputSeries {
  label: string;
  exprText: string;
  evaluate: (
    x: number,
    y: number,
    t?: number,
    time?: number,
    params?: Record<string, number>
  ) => number;
}

export type PlotMode = 'x' | 'xy' | 'param2d' | 'param3d';

export interface CompiledProgram {
  source: string;
  bindings: BindingInfo[];
  functions: FunctionInfo[];
  resultExprText: string;
  series: OutputSeries[];
  usesX: boolean;
  usesY: boolean;
  usesT: boolean;
  usesTime: boolean;
  /** Undefined variables referenced by plotted series, in order of first appearance. */
  freeParams: string[];
  /** Automatic plot mode: param2d/param3d if t is used, xy if y is used, otherwise x. */
  mode: PlotMode;
  slotNames: string[];
  evaluate: (
    x: number,
    y: number,
    t?: number,
    time?: number,
    params?: Record<string, number>
  ) => number;
  evaluateAll: (
    x: number,
    y: number,
    t?: number,
    time?: number,
    params?: Record<string, number>
  ) => {
    values: number[];
    locals: Record<string, number>;
  };
  evaluateWithLocals: (
    x: number,
    y: number,
    t?: number,
    time?: number,
    params?: Record<string, number>
  ) => {
    value: number;
    locals: Record<string, number>;
  };
}

export interface CompileResult {
  program: CompiledProgram | null;
  error: string | null;
  errorIndex?: number;
}

export interface PointEvaluation {
  x: number;
  y: number;
  t: number;
  time: number;
  value: number;
  dfDx: number;
  locals: Record<string, number>;
}

export interface ZeroCrossing {
  index: number;
  x: number;
}

export interface IntersectionPoint {
  index: number;
  i: number;
  j: number;
  x: number;
  value: number;
}

const PLOT_COLORS_LIGHT = [
  '#0284C7',
  '#D97706',
  '#059669',
  '#7C3AED',
  '#E11D48',
  '#475569',
];

const PLOT_COLORS_DARK = [
  '#38BDF8',
  '#FBBF24',
  '#34D399',
  '#A78BFA',
  '#FB7185',
  '#CBD5E1',
];

export function getSeriesColor(
  index: number,
  darkBg = false,
  overrides?: string[]
): string {
  const custom = overrides?.[index];
  if (custom && /^#[0-9a-fA-F]{6}$/.test(custom)) {
    return custom;
  }
  const palette = darkBg ? PLOT_COLORS_DARK : PLOT_COLORS_LIGHT;
  return palette[index % palette.length];
}

// ---------- Tokenizer ----------

type TokenType =
  | 'number'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'lbrace'
  | 'rbrace'
  | 'comma'
  | 'assign'
  | 'question'
  | 'colon'
  | 'semi'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  π: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  τ: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
};

const BUILTIN_FUNCS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(a),
  acos: (a) => Math.acos(a),
  atan: (a) => Math.atan(a),
  atan2: (y, x) => Math.atan2(y, x),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  asinh: (a) => Math.asinh(a),
  acosh: (a) => Math.acosh(a),
  atanh: (a) => Math.atanh(a),
  sqrt: (a) => Math.sqrt(a),
  cbrt: (a) => Math.cbrt(a),
  abs: (a) => Math.abs(a),
  exp: (a) => Math.exp(a),
  ln: (a) => Math.log(a),
  log: (a, base) =>
    base === undefined ? Math.log10(a) : Math.log(a) / Math.log(base),
  log2: (a) => Math.log2(a),
  log10: (a) => Math.log10(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  round: (a) => Math.round(a),
  trunc: (a) => Math.trunc(a),
  sign: (a) => Math.sign(a),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
  pow: (a, b) => Math.pow(a, b),
  mod: (a, b) => ((a % b) + b) % b,
  hypot: (...args) => Math.hypot(...args),
  sinc: (r) => {
    if (Math.abs(r) < 1e-6) {
      const r2 = r * r;
      return 1 - r2 / 6 + (r2 * r2) / 120 - (r2 * r2 * r2) / 5040;
    }
    return Math.sin(r) / r;
  },
  step: (edge, x) => (x < edge ? 0 : 1),
  smoothstep: (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  },
  if: (cond, a, b) => (cond ? a : b),
};

const FUNC_ARITY: Record<string, [number, number]> = {
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  asin: [1, 1],
  acos: [1, 1],
  atan: [1, 1],
  atan2: [2, 2],
  sinh: [1, 1],
  cosh: [1, 1],
  tanh: [1, 1],
  asinh: [1, 1],
  acosh: [1, 1],
  atanh: [1, 1],
  sqrt: [1, 1],
  cbrt: [1, 1],
  abs: [1, 1],
  exp: [1, 1],
  ln: [1, 1],
  log: [1, 2],
  log2: [1, 1],
  log10: [1, 1],
  floor: [1, 1],
  ceil: [1, 1],
  round: [1, 1],
  trunc: [1, 1],
  sign: [1, 1],
  min: [1, 16],
  max: [1, 16],
  clamp: [3, 3],
  pow: [2, 2],
  mod: [2, 2],
  hypot: [1, 16],
  sinc: [1, 1],
  step: [2, 2],
  smoothstep: [3, 3],
  if: [3, 3],
};

class SyntaxErrorWithPos extends Error {
  pos: number;
  constructor(message: string, pos: number) {
    super(message);
    this.pos = pos;
  }
}

function isIdentStart(ch: string): boolean {
  return /[a-zA-Z_πτ]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[a-zA-Z0-9_πτ]/.test(ch);
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Comments // ... or # ...
    if ((ch === '/' && input[i + 1] === '/') || ch === '#') {
      while (i < n && input[i] !== '\n') i++;
      continue;
    }

    // Statement delimiter
    if (ch === ';') {
      tokens.push({ type: 'semi', value: ';', pos: i });
      i++;
      continue;
    }

    // Assignment :=
    if (ch === ':' && input[i + 1] === '=') {
      tokens.push({ type: 'assign', value: ':=', pos: i });
      i += 2;
      continue;
    }

    // Ternary conditional punctuation
    if (ch === '?') {
      tokens.push({ type: 'question', value: '?', pos: i });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon', value: ':', pos: i });
      i++;
      continue;
    }

    // Punctuation
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(', pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')', pos: i });
      i++;
      continue;
    }
    if (ch === '{') {
      tokens.push({ type: 'lbrace', value: '{', pos: i });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ type: 'rbrace', value: '}', pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',', pos: i });
      i++;
      continue;
    }

    // Numbers (integers, decimals, scientific notation)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] || ''))) {
      const start = i;
      let hasDot = false;
      while (i < n && (/[0-9]/.test(input[i]) || (!hasDot && input[i] === '.'))) {
        if (input[i] === '.') hasDot = true;
        i++;
      }
      if (
        (input[i] === 'e' || input[i] === 'E') &&
        (/[0-9]/.test(input[i + 1] || '') ||
          ((input[i + 1] === '+' || input[i + 1] === '-') &&
            /[0-9]/.test(input[i + 2] || '')))
      ) {
        i++;
        if (input[i] === '+' || input[i] === '-') i++;
        while (i < n && /[0-9]/.test(input[i])) i++;
      }
      tokens.push({ type: 'number', value: input.slice(start, i), pos: start });
      continue;
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(input[i])) i++;
      tokens.push({ type: 'ident', value: input.slice(start, i), pos: start });
      continue;
    }

    // Two-character operators
    const two = input.slice(i, i + 2);
    if (
      two === '**' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!='
    ) {
      tokens.push({ type: 'op', value: two === '**' ? '^' : two, pos: i });
      i += 2;
      continue;
    }

    // Single-character operators
    if ('+-*/^%<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === '=') {
      throw new SyntaxErrorWithPos(
        "Use ':=' to define a variable or '==' to compare values.",
        i
      );
    }

    throw new SyntaxErrorWithPos(`Unexpected character '${ch}'.`, i);
  }

  tokens.push({ type: 'eof', value: '', pos: n });
  return tokens;
}

// ---------- AST & Compiler ----------

type CompiledNode = (
  x: number,
  y: number,
  t: number,
  time: number,
  locals: Float64Array,
  params: number[]
) => number;

const EMPTY_PARAMS: number[] = [];

interface UserFuncDef {
  name: string;
  arity: number;
  fn: CompiledNode;
  usesX: boolean;
  usesY: boolean;
  usesT: boolean;
  usesTime: boolean;
  usedSlots: Set<number>;
}

interface ParsedExpr {
  fn: CompiledNode;
  usesX: boolean;
  usesY: boolean;
  usesT: boolean;
  usesTime: boolean;
  usedSlots: Set<number>;
}

function mergeExpr(a: ParsedExpr, b: ParsedExpr): {
  usesX: boolean;
  usesY: boolean;
  usesT: boolean;
  usesTime: boolean;
  usedSlots: Set<number>;
} {
  const usedSlots = new Set<number>(a.usedSlots);
  for (const s of b.usedSlots) usedSlots.add(s);
  return {
    usesX: a.usesX || b.usesX,
    usesY: a.usesY || b.usesY,
    usesT: a.usesT || b.usesT,
    usesTime: a.usesTime || b.usesTime,
    usedSlots,
  };
}

function canStartImplicitMul(tok: Token): boolean {
  return tok.type === 'ident' || tok.type === 'lparen' || tok.type === 'number';
}

export function compileExpression(source: string): CompileResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      program: null,
      error: 'Enter an expression to plot, e.g. r := sqrt(x^2 + y^2); sin(r)/r;',
      errorIndex: 0,
    };
  }

  try {
    const tokens = tokenize(source);
    let idx = 0;

    const peek = () => tokens[idx];
    const peekAt = (offset: number) => tokens[idx + offset] ?? tokens[tokens.length - 1];
    const consume = () => tokens[idx++];

    let nextSlot = 0;
    const allocSlot = () => nextSlot++;
    const slotByName = new Map<string, number>();
    const slotNames: string[] = [];
    const bindingSlots: { name: string; slot: number }[] = [];
    const freeSlotByName = new Map<string, number>();
    const freeParamSlots: { name: string; slot: number }[] = [];
    const slotMeta = new Map<
      number,
      { usesX: boolean; usesY: boolean; usesT: boolean; usesTime: boolean; deps: Set<number> }
    >();
    const bindings: BindingInfo[] = [];
    const userFuncs = new Map<string, UserFuncDef>();
    const functions: FunctionInfo[] = [];
    let activeParamMap: Map<string, number> | null = null;

    const matchFuncDefHeader = (): { name: string; params: string[]; endIdx: number } | null => {
      if (peekAt(0).type !== 'ident' || peekAt(1).type !== 'lparen') return null;
      const name = peekAt(0).value;
      const params: string[] = [];
      let j = 2;
      if (peekAt(j).type !== 'rparen') {
        while (true) {
          const t = peekAt(j);
          if (t.type !== 'ident') return null;
          params.push(t.value);
          j++;
          if (peekAt(j).type === 'comma') {
            j++;
            continue;
          }
          break;
        }
      }
      if (peekAt(j).type !== 'rparen' || peekAt(j + 1).type !== 'assign') {
        return null;
      }
      return { name, params, endIdx: idx + j + 2 };
    };

    const parseTernary = (): ParsedExpr => {
      const cond = parseComparison();
      if (peek().type === 'question') {
        consume(); // '?'
        const thenExpr = parseTernary();
        if (peek().type !== 'colon') {
          throw new SyntaxErrorWithPos(
            "Expected ':' in ternary conditional expression (cond ? a : b).",
            peek().pos
          );
        }
        consume(); // ':'
        const elseExpr = parseTernary();

        const cfn = cond.fn;
        const tfn = thenExpr.fn;
        const efn = elseExpr.fn;
        const usedSlots = new Set<number>([
          ...cond.usedSlots,
          ...thenExpr.usedSlots,
          ...elseExpr.usedSlots,
        ]);
        return {
          fn: (x, y, t, tm, loc, p) =>
            cfn(x, y, t, tm, loc, p)
              ? tfn(x, y, t, tm, loc, p)
              : efn(x, y, t, tm, loc, p),
          usesX: cond.usesX || thenExpr.usesX || elseExpr.usesX,
          usesY: cond.usesY || thenExpr.usesY || elseExpr.usesY,
          usesT: cond.usesT || thenExpr.usesT || elseExpr.usesT,
          usesTime: cond.usesTime || thenExpr.usesTime || elseExpr.usesTime,
          usedSlots,
        };
      }
      return cond;
    };

    const parseComparison = (): ParsedExpr => {
      let left = parseAddSub();
      while (
        peek().type === 'op' &&
        (peek().value === '<' ||
          peek().value === '<=' ||
          peek().value === '>' ||
          peek().value === '>=' ||
          peek().value === '==' ||
          peek().value === '!=')
      ) {
        const op = consume().value;
        const right = parseAddSub();
        const lfn = left.fn;
        const rfn = right.fn;
        const meta = mergeExpr(left, right);
        let fn: CompiledNode;
        if (op === '<')
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) < rfn(x, y, t, tm, loc, p) ? 1 : 0;
        else if (op === '<=')
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) <= rfn(x, y, t, tm, loc, p) ? 1 : 0;
        else if (op === '>')
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) > rfn(x, y, t, tm, loc, p) ? 1 : 0;
        else if (op === '>=')
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) >= rfn(x, y, t, tm, loc, p) ? 1 : 0;
        else if (op === '==')
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) === rfn(x, y, t, tm, loc, p) ? 1 : 0;
        else
          fn = (x, y, t, tm, loc, p) =>
            lfn(x, y, t, tm, loc, p) !== rfn(x, y, t, tm, loc, p) ? 1 : 0;
        left = { fn, ...meta };
      }
      return left;
    };

    const parseAddSub = (): ParsedExpr => {
      let left = parseMulDiv();
      while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMulDiv();
        const lfn = left.fn;
        const rfn = right.fn;
        const meta = mergeExpr(left, right);
        const fn: CompiledNode =
          op === '+'
            ? (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) + rfn(x, y, t, tm, loc, p)
            : (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) - rfn(x, y, t, tm, loc, p);
        left = { fn, ...meta };
      }
      return left;
    };

    const parseMulDiv = (): ParsedExpr => {
      let left = parseUnary();
      while (true) {
        const tok = peek();
        if (tok.type === 'op' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
          const op = consume().value;
          const right = parseUnary();
          const lfn = left.fn;
          const rfn = right.fn;
          const meta = mergeExpr(left, right);
          const fn: CompiledNode =
            op === '*'
              ? (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) * rfn(x, y, t, tm, loc, p)
              : op === '/'
                ? (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) / rfn(x, y, t, tm, loc, p)
                : (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) % rfn(x, y, t, tm, loc, p);
          left = { fn, ...meta };
        } else if (canStartImplicitMul(tok)) {
          // Implicit multiplication: e.g., 2x, 2pi, 2(x+1), (x+1)(x-1)
          const right = parsePower();
          const lfn = left.fn;
          const rfn = right.fn;
          const meta = mergeExpr(left, right);
          left = {
            fn: (x, y, t, tm, loc, p) => lfn(x, y, t, tm, loc, p) * rfn(x, y, t, tm, loc, p),
            ...meta,
          };
        } else {
          break;
        }
      }
      return left;
    };

    const parseUnary = (): ParsedExpr => {
      if (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const inner = parseUnary();
        if (op === '+') return inner;
        const fn = inner.fn;
        return {
          fn: (x, y, t, tm, loc, p) => -fn(x, y, t, tm, loc, p),
          usesX: inner.usesX,
          usesY: inner.usesY,
          usesT: inner.usesT,
          usesTime: inner.usesTime,
          usedSlots: inner.usedSlots,
        };
      }
      return parsePower();
    };

    const parsePower = (): ParsedExpr => {
      const base = parsePrimary();
      if (peek().type === 'op' && peek().value === '^') {
        consume();
        // Allow unary sign in exponent: 2^-3, e^(-x^2)
        const exp = parseUnary();
        const bfn = base.fn;
        const efn = exp.fn;
        const meta = mergeExpr(base, exp);
        return {
          fn: (x, y, t, tm, loc, p) =>
            Math.pow(bfn(x, y, t, tm, loc, p), efn(x, y, t, tm, loc, p)),
          ...meta,
        };
      }
      return base;
    };

    const parsePrimary = (): ParsedExpr => {
      const tok = peek();

      if (tok.type === 'number') {
        consume();
        const val = parseFloat(tok.value);
        if (Number.isNaN(val)) {
          throw new SyntaxErrorWithPos(`Invalid number '${tok.value}'.`, tok.pos);
        }
        return {
          fn: () => val,
          usesX: false,
          usesY: false,
          usesT: false,
          usesTime: false,
          usedSlots: new Set(),
        };
      }

      if (tok.type === 'lparen') {
        consume();
        const inner = parseTernary();
        if (peek().type !== 'rparen') {
          throw new SyntaxErrorWithPos("Expected closing ')'.", peek().pos);
        }
        consume();
        return inner;
      }

      if (tok.type === 'ident') {
        consume();
        const name = tok.value;

        // Function call (user-defined or built-in)
        if (peek().type === 'lparen') {
          const userFn = userFuncs.get(name);
          const fnImpl = userFn ? null : BUILTIN_FUNCS[name];
          if (!userFn && !fnImpl) {
            throw new SyntaxErrorWithPos(`Unknown function '${name}'.`, tok.pos);
          }
          consume(); // '('
          const args: ParsedExpr[] = [];
          if (peek().type !== 'rparen') {
            args.push(parseTernary());
            while (peek().type === 'comma') {
              consume();
              args.push(parseTernary());
            }
          }
          if (peek().type !== 'rparen') {
            throw new SyntaxErrorWithPos(`Expected ')' after arguments to '${name}'.`, peek().pos);
          }
          consume();

          if (userFn) {
            if (args.length !== userFn.arity) {
              throw new SyntaxErrorWithPos(
                `'${name}' expects ${userFn.arity} argument${userFn.arity === 1 ? '' : 's'}, got ${args.length}.`,
                tok.pos
              );
            }
            let usesX = userFn.usesX;
            let usesY = userFn.usesY;
            let usesT = userFn.usesT;
            let usesTime = userFn.usesTime;
            const usedSlots = new Set<number>(userFn.usedSlots);
            for (const a of args) {
              if (a.usesX) usesX = true;
              if (a.usesY) usesY = true;
              if (a.usesT) usesT = true;
              if (a.usesTime) usesTime = true;
              for (const s of a.usedSlots) usedSlots.add(s);
            }
            const bodyFn = userFn.fn;
            if (args.length === 0) {
              return {
                fn: (x, y, t, tm, loc) => bodyFn(x, y, t, tm, loc, EMPTY_PARAMS),
                usesX,
                usesY,
                usesT,
                usesTime,
                usedSlots,
              };
            }
            if (args.length === 1) {
              const f0 = args[0].fn;
              return {
                fn: (x, y, t, tm, loc, p) =>
                  bodyFn(x, y, t, tm, loc, [f0(x, y, t, tm, loc, p)]),
                usesX,
                usesY,
                usesT,
                usesTime,
                usedSlots,
              };
            }
            if (args.length === 2) {
              const f0 = args[0].fn;
              const f1 = args[1].fn;
              return {
                fn: (x, y, t, tm, loc, p) =>
                  bodyFn(x, y, t, tm, loc, [
                    f0(x, y, t, tm, loc, p),
                    f1(x, y, t, tm, loc, p),
                  ]),
                usesX,
                usesY,
                usesT,
                usesTime,
                usedSlots,
              };
            }
            if (args.length === 3) {
              const f0 = args[0].fn;
              const f1 = args[1].fn;
              const f2 = args[2].fn;
              return {
                fn: (x, y, t, tm, loc, p) =>
                  bodyFn(x, y, t, tm, loc, [
                    f0(x, y, t, tm, loc, p),
                    f1(x, y, t, tm, loc, p),
                    f2(x, y, t, tm, loc, p),
                  ]),
                usesX,
                usesY,
                usesT,
                usesTime,
                usedSlots,
              };
            }
            const fns = args.map((a) => a.fn);
            return {
              fn: (x, y, t, tm, loc, p) =>
                bodyFn(
                  x,
                  y,
                  t,
                  tm,
                  loc,
                  fns.map((f) => f(x, y, t, tm, loc, p))
                ),
              usesX,
              usesY,
              usesT,
              usesTime,
              usedSlots,
            };
          }

          const [minA, maxA] = FUNC_ARITY[name];
          if (args.length < minA || args.length > maxA) {
            const expected = minA === maxA ? `${minA}` : `${minA}–${maxA}`;
            throw new SyntaxErrorWithPos(
              `'${name}' expects ${expected} argument${minA === 1 && maxA === 1 ? '' : 's'}, got ${args.length}.`,
              tok.pos
            );
          }

          let usesX = false;
          let usesY = false;
          let usesT = false;
          let usesTime = false;
          const usedSlots = new Set<number>();
          for (const a of args) {
            if (a.usesX) usesX = true;
            if (a.usesY) usesY = true;
            if (a.usesT) usesT = true;
            if (a.usesTime) usesTime = true;
            for (const s of a.usedSlots) usedSlots.add(s);
          }

          if (args.length === 1) {
            const f0 = args[0].fn;
            return {
              fn: (x, y, t, tm, loc, p) => fnImpl!(f0(x, y, t, tm, loc, p)),
              usesX,
              usesY,
              usesT,
              usesTime,
              usedSlots,
            };
          }
          if (args.length === 2) {
            const f0 = args[0].fn;
            const f1 = args[1].fn;
            return {
              fn: (x, y, t, tm, loc, p) =>
                fnImpl!(f0(x, y, t, tm, loc, p), f1(x, y, t, tm, loc, p)),
              usesX,
              usesY,
              usesT,
              usesTime,
              usedSlots,
            };
          }
          if (args.length === 3) {
            const f0 = args[0].fn;
            const f1 = args[1].fn;
            const f2 = args[2].fn;
            return {
              fn: (x, y, t, tm, loc, p) =>
                fnImpl!(
                  f0(x, y, t, tm, loc, p),
                  f1(x, y, t, tm, loc, p),
                  f2(x, y, t, tm, loc, p)
                ),
              usesX,
              usesY,
              usesT,
              usesTime,
              usedSlots,
            };
          }
          const fns = args.map((a) => a.fn);
          return {
            fn: (x, y, t, tm, loc, p) => fnImpl!(...fns.map((f) => f(x, y, t, tm, loc, p))),
            usesX,
            usesY,
            usesT,
            usesTime,
            usedSlots,
          };
        }

        // Local function parameter lookup (highest priority, strictly local to function body)
        if (activeParamMap && activeParamMap.has(name)) {
          const pIdx = activeParamMap.get(name)!;
          return {
            fn: (_x, _y, _t, _tm, _loc, p) => p[pIdx],
            usesX: false,
            usesY: false,
            usesT: false,
            usesTime: false,
            usedSlots: new Set(),
          };
        }

        // Local binding lookup (takes precedence so e.g. `y := 5; sin(x + y)` shadows y)
        if (slotByName.has(name)) {
          const slot = slotByName.get(name)!;
          const sm = slotMeta.get(slot)!;
          const usedSlots = new Set<number>(sm.deps);
          usedSlots.add(slot);
          return {
            fn: (_x, _y, _t, _tm, loc) => loc[slot],
            usesX: sm.usesX,
            usesY: sm.usesY,
            usesT: sm.usesT,
            usesTime: sm.usesTime,
            usedSlots,
          };
        }

        // Free coordinates, parameter t, and animation variable time
        if (name === 'x') {
          return {
            fn: (x) => x,
            usesX: true,
            usesY: false,
            usesT: false,
            usesTime: false,
            usedSlots: new Set(),
          };
        }
        if (name === 'y') {
          return {
            fn: (_x, y) => y,
            usesX: false,
            usesY: true,
            usesT: false,
            usesTime: false,
            usedSlots: new Set(),
          };
        }
        if (name === 't') {
          return {
            fn: (_x, _y, t) => t,
            usesX: false,
            usesY: false,
            usesT: true,
            usesTime: false,
            usedSlots: new Set(),
          };
        }
        if (name === 'time') {
          return {
            fn: (_x, _y, _t, tm) => tm,
            usesX: false,
            usesY: false,
            usesT: false,
            usesTime: true,
            usedSlots: new Set(),
          };
        }

        // Constants
        if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) {
          const val = CONSTANTS[name];
          return {
            fn: () => val,
            usesX: false,
            usesY: false,
            usesT: false,
            usesTime: false,
            usedSlots: new Set(),
          };
        }

        // Reject bare built-in function names without parentheses
        if (Object.prototype.hasOwnProperty.call(BUILTIN_FUNCS, name)) {
          throw new SyntaxErrorWithPos(
            `Function '${name}' requires parentheses, e.g. ${name}(x).`,
            tok.pos
          );
        }

        // Undefined variable becomes a free parameter exposed in the controls panel
        let freeSlot = freeSlotByName.get(name);
        if (freeSlot === undefined) {
          freeSlot = allocSlot();
          freeSlotByName.set(name, freeSlot);
          freeParamSlots.push({ name, slot: freeSlot });
        }
        const capturedSlot = freeSlot;
        return {
          fn: (_x, _y, _t, _tm, loc) => loc[capturedSlot],
          usesX: false,
          usesY: false,
          usesT: false,
          usesTime: false,
          usedSlots: new Set([capturedSlot]),
        };
      }

      if (tok.type === 'eof' || tok.type === 'semi' || tok.type === 'rbrace' || tok.type === 'comma') {
        throw new SyntaxErrorWithPos('Unexpected end of expression.', tok.pos);
      }

      throw new SyntaxErrorWithPos(`Unexpected token '${tok.value}'.`, tok.pos);
    };

    // Parse semicolon-delimited statements
    const assignSteps: { slot: number; fn: CompiledNode }[] = [];
    type SeriesItem = { expr: ParsedExpr; text: string; label?: string };
    let lastExpr: ParsedExpr | null = null;
    let lastExprText = '';
    let lastList: SeriesItem[] | null = null;

    const parseFuncDef = (
      stmtStartTok: Token,
      fnHeader: { name: string; params: string[]; endIdx: number },
      allowedTerminators: readonly TokenType[]
    ) => {
      const { name, params, endIdx } = fnHeader;
      if (Object.prototype.hasOwnProperty.call(BUILTIN_FUNCS, name)) {
        throw new SyntaxErrorWithPos(
          `Cannot redefine built-in function '${name}'.`,
          stmtStartTok.pos
        );
      }
      const paramMap = new Map<string, number>();
      for (let pIdx = 0; pIdx < params.length; pIdx++) {
        const pName = params[pIdx];
        if (paramMap.has(pName)) {
          throw new SyntaxErrorWithPos(
            `Duplicate parameter '${pName}' in definition of '${name}'.`,
            stmtStartTok.pos
          );
        }
        paramMap.set(pName, pIdx);
      }

      idx = endIdx;
      const rhsStart = peek().pos;
      let rhs: ParsedExpr;
      activeParamMap = paramMap;
      try {
        rhs = parseTernary();
      } finally {
        activeParamMap = null;
      }
      const rhsEnd = peek().pos;

      if (!allowedTerminators.includes(peek().type)) {
        const expected = allowedTerminators.includes('rbrace')
          ? "';', ',', or '}'"
          : "';'";
        throw new SyntaxErrorWithPos(
          `Expected ${expected} after function definition '${name}(${params.join(', ')})'.`,
          peek().pos
        );
      }

      const exprText = source.slice(rhsStart, rhsEnd).trim();
      userFuncs.set(name, {
        name,
        arity: params.length,
        fn: rhs.fn,
        usesX: rhs.usesX,
        usesY: rhs.usesY,
        usesT: rhs.usesT,
        usesTime: rhs.usesTime,
        usedSlots: new Set(rhs.usedSlots),
      });
      const existingIdx = functions.findIndex((f) => f.name === name);
      if (existingIdx !== -1) functions.splice(existingIdx, 1);
      functions.push({ name, params, exprText });
    };

    const parseVarAssign = (
      stmtStartTok: Token,
      allowedTerminators: readonly TokenType[]
    ): { name: string; exprText: string; expr: ParsedExpr } => {
      const name = consume().value;
      consume(); // ':='
      if (Object.prototype.hasOwnProperty.call(BUILTIN_FUNCS, name)) {
        throw new SyntaxErrorWithPos(
          `Cannot redefine built-in function '${name}'.`,
          stmtStartTok.pos
        );
      }
      const rhsStart = peek().pos;
      const rhs = parseTernary();
      const rhsEnd = peek().pos;

      if (!allowedTerminators.includes(peek().type)) {
        const expected = allowedTerminators.includes('rbrace')
          ? "';', ',', or '}'"
          : "';'";
        throw new SyntaxErrorWithPos(
          `Expected ${expected} after assignment to '${name}'.`,
          peek().pos
        );
      }

      const slot = allocSlot();
      slotNames.push(name);
      bindingSlots.push({ name, slot });
      slotByName.set(name, slot);
      slotMeta.set(slot, {
        usesX: rhs.usesX,
        usesY: rhs.usesY,
        usesT: rhs.usesT,
        usesTime: rhs.usesTime,
        deps: new Set(rhs.usedSlots),
      });
      assignSteps.push({ slot, fn: rhs.fn });

      const exprText = source.slice(rhsStart, rhsEnd).trim();
      bindings.push({ name, exprText, slotIndex: slot });
      const expr: ParsedExpr = {
        fn: (_x, _y, _t, _tm, loc) => loc[slot],
        usesX: rhs.usesX,
        usesY: rhs.usesY,
        usesT: rhs.usesT,
        usesTime: rhs.usesTime,
        usedSlots: new Set([slot, ...rhs.usedSlots]),
      };
      return { name, exprText, expr };
    };

    while (true) {
      while (peek().type === 'semi') consume();
      if (peek().type === 'eof') break;

      const stmtStartTok = peek();
      const fnHeader = matchFuncDefHeader();

      if (fnHeader) {
        parseFuncDef(stmtStartTok, fnHeader, ['semi', 'eof']);
      } else if (stmtStartTok.type === 'ident' && peekAt(1).type === 'assign') {
        const assigned = parseVarAssign(stmtStartTok, ['semi', 'eof']);
        lastExpr = assigned.expr;
        lastExprText = assigned.exprText;
        lastList = null;
      } else if (stmtStartTok.type === 'lbrace') {
        consume(); // '{'
        const items: SeriesItem[] = [];
        const commaVarItems: SeriesItem[] = [];
        let lastVarItem: SeriesItem | null = null;
        let lastFuncName: string | null = null;
        let prevSep: 'none' | 'semi' | 'comma' = 'none';

        while (true) {
          while (peek().type === 'semi') {
            consume();
            prevSep = 'semi';
          }
          if (peek().type === 'rbrace') break;

          const itemStartTok = peek();
          const itemFnHeader = matchFuncDefHeader();
          if (itemFnHeader) {
            parseFuncDef(itemStartTok, itemFnHeader, ['semi', 'comma', 'rbrace']);
            lastFuncName = itemFnHeader.name;
            if (peek().type === 'semi') {
              consume();
              prevSep = 'semi';
              continue;
            }
            if (peek().type === 'comma') {
              consume();
              prevSep = 'comma';
              continue;
            }
            break;
          }

          if (itemStartTok.type === 'ident' && peekAt(1).type === 'assign') {
            const assigned = parseVarAssign(itemStartTok, ['semi', 'comma', 'rbrace']);
            const varItem: SeriesItem = {
              expr: assigned.expr,
              text: assigned.exprText,
              label: assigned.name,
            };
            lastVarItem = varItem;
            const sep = peek().type;
            if (sep === 'comma') {
              commaVarItems.push(varItem);
              consume();
              prevSep = 'comma';
              continue;
            }
            if (sep === 'semi') {
              consume();
              prevSep = 'semi';
              continue;
            }
            if (prevSep === 'comma') {
              commaVarItems.push(varItem);
            }
            break;
          }

          const itemStart = itemStartTok.pos;
          const expr = parseTernary();
          const itemEnd = peek().pos;
          const text = source.slice(itemStart, itemEnd).trim();
          items.push({ expr, text });

          if (peek().type === 'comma') {
            consume();
            prevSep = 'comma';
            continue;
          }
          if (peek().type === 'semi') {
            consume();
            prevSep = 'semi';
            continue;
          }
          break;
        }
        if (peek().type !== 'rbrace') {
          throw new SyntaxErrorWithPos(
            "Expected ',', ';', or '}' in plot list.",
            peek().pos
          );
        }
        consume(); // '}'
        if (peek().type !== 'semi' && peek().type !== 'eof') {
          throw new SyntaxErrorWithPos(
            `Unexpected token '${peek().value}'. Use ';' to separate statements.`,
            peek().pos
          );
        }

        const resolvedItems =
          items.length > 0
            ? items
            : commaVarItems.length > 0
              ? commaVarItems
              : lastVarItem
                ? [lastVarItem]
                : [];
        if (resolvedItems.length === 0) {
          throw new SyntaxErrorWithPos(
            lastFuncName
              ? `Function '${lastFuncName}' defined inside { ... }. Add an expression to plot it.`
              : 'Plot list cannot be empty. Enter at least one expression inside { ... }.',
            peek().pos
          );
        }
        lastList = resolvedItems;
        lastExpr = resolvedItems[0].expr;
        lastExprText = resolvedItems.map((it) => it.text).join(', ');
      } else {
        const exprStart = stmtStartTok.pos;
        const expr = parseTernary();
        const exprEnd = peek().pos;

        if (peek().type !== 'semi' && peek().type !== 'eof') {
          throw new SyntaxErrorWithPos(
            `Unexpected token '${peek().value}'. Use ';' to separate expressions.`,
            peek().pos
          );
        }

        lastExpr = expr;
        lastExprText = source.slice(exprStart, exprEnd).trim();
        lastList = null;
      }
    }

    if (!lastExpr) {
      if (functions.length > 0) {
        const fnDef = functions[functions.length - 1];
        const callSig = `${fnDef.name}(${fnDef.params.join(', ')})`;
        return {
          program: null,
          error: `Function '${fnDef.name}' defined. Add an expression after ';' to plot it, e.g. ${callSig};`,
          errorIndex: source.length,
        };
      }
      return {
        program: null,
        error: 'Enter at least one expression to evaluate.',
        errorIndex: 0,
      };
    }

    const numSlots = nextSlot;
    const scratchLocals = new Float64Array(numSlots);
    const seriesItems =
      lastList && lastList.length > 0
        ? lastList
        : [{ expr: lastExpr, text: lastExprText }];
    const isMulti = seriesItems.length > 1;
    const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
    const makeSubscript = (n: number) =>
      String(n)
        .split('')
        .map((d) => SUBSCRIPT_DIGITS[Number(d)] ?? d)
        .join('');

    const usedSeriesSlots = new Set<number>();
    for (const item of seriesItems) {
      for (const s of item.expr.usedSlots) usedSeriesSlots.add(s);
    }
    const activeFreeSlots = freeParamSlots.filter((fp) => usedSeriesSlots.has(fp.slot));
    const freeParams = activeFreeSlots.map((fp) => fp.name);
    const numActiveFree = activeFreeSlots.length;

    const fillLocals = (
      loc: Float64Array,
      x: number,
      y: number,
      t: number,
      time: number,
      params?: Record<string, number>
    ) => {
      for (let i = 0; i < numActiveFree; i++) {
        const fp = activeFreeSlots[i];
        const v = params ? params[fp.name] : undefined;
        loc[fp.slot] = v !== undefined && Number.isFinite(v) ? v : 1;
      }
      for (let i = 0; i < assignSteps.length; i++) {
        const step = assignSteps[i];
        loc[step.slot] = step.fn(x, y, t, time, loc, EMPTY_PARAMS);
      }
    };

    const series: OutputSeries[] = seriesItems.map((item, i) => {
      const fn = item.expr.fn;
      return {
        label: item.label ?? (isMulti ? `f${makeSubscript(i + 1)}` : 'f'),
        exprText: item.text,
        evaluate: (
          x: number,
          y: number,
          t = 0,
          time = 0,
          params?: Record<string, number>
        ): number => {
          fillLocals(scratchLocals, x, y, t, time, params);
          return fn(x, y, t, time, scratchLocals, EMPTY_PARAMS);
        },
      };
    });

    const resultFns = seriesItems.map((item) => item.expr.fn);
    const resultFn = resultFns[0];

    const evaluate = (
      x: number,
      y: number,
      t = 0,
      time = 0,
      params?: Record<string, number>
    ): number => {
      fillLocals(scratchLocals, x, y, t, time, params);
      return resultFn(x, y, t, time, scratchLocals, EMPTY_PARAMS);
    };

    const evaluateAll = (
      x: number,
      y: number,
      t = 0,
      time = 0,
      params?: Record<string, number>
    ) => {
      const localArr = new Float64Array(numSlots);
      fillLocals(localArr, x, y, t, time, params);
      const values = resultFns.map((fn) => fn(x, y, t, time, localArr, EMPTY_PARAMS));
      const locals: Record<string, number> = {};
      for (let i = 0; i < bindingSlots.length; i++) {
        const bs = bindingSlots[i];
        locals[bs.name] = localArr[bs.slot];
      }
      return { values, locals };
    };

    const evaluateWithLocals = (
      x: number,
      y: number,
      t = 0,
      time = 0,
      params?: Record<string, number>
    ) => {
      const { values, locals } = evaluateAll(x, y, t, time, params);
      return { value: values[0], locals };
    };

    const usesX = seriesItems.some((item) => item.expr.usesX);
    const usesY = seriesItems.some((item) => item.expr.usesY);
    const usesT = seriesItems.some((item) => item.expr.usesT);
    const usesTime = seriesItems.some((item) => item.expr.usesTime);
    const mode: PlotMode = usesT
      ? seriesItems.length >= 3
        ? 'param3d'
        : 'param2d'
      : usesY
        ? 'xy'
        : 'x';

    return {
      program: {
        source,
        bindings,
        functions,
        resultExprText: isMulti ? `{ ${lastExprText} }` : lastExprText,
        series,
        usesX,
        usesY,
        usesT,
        usesTime,
        freeParams,
        mode,
        slotNames,
        evaluate,
        evaluateAll,
        evaluateWithLocals,
      },
      error: null,
    };
  } catch (err) {
    if (err instanceof SyntaxErrorWithPos) {
      return { program: null, error: err.message, errorIndex: err.pos };
    }
    return {
      program: null,
      error: err instanceof Error ? err.message : 'Unable to parse expression.',
    };
  }
}

/**
 * Evaluates a point with removable-singularity smoothing ONLY when direct
 * evaluation returns NaN/Infinity while symmetric neighbors agree closely
 * (so sin(r)/r at (0,0) smoothly yields 1, while 1/x stays discontinuous).
 */
function evalFnSafeForPlot(
  evalFn: (
    x: number,
    y: number,
    t?: number,
    time?: number,
    params?: Record<string, number>
  ) => number,
  x: number,
  y: number,
  t = 0,
  time = 0,
  params?: Record<string, number>
): number {
  const v = evalFn(x, y, t, time, params);
  if (Number.isFinite(v)) return v;

  const h = 1e-5;
  const vL = evalFn(x - h, y, t, time, params);
  const vR = evalFn(x + h, y, t, time, params);
  if (
    Number.isFinite(vL) &&
    Number.isFinite(vR) &&
    Math.abs(vL) < 1e6 &&
    Math.abs(vR) < 1e6 &&
    Math.abs(vL - vR) < 1e-3
  ) {
    // Verify values stay stable at 2h so even-order poles like 1/x^2 are not
    // mistaken for removable singularities like sin(x)/x.
    const vL2 = evalFn(x - 2 * h, y, t, time, params);
    const vR2 = evalFn(x + 2 * h, y, t, time, params);
    if (
      Number.isFinite(vL2) &&
      Number.isFinite(vR2) &&
      Math.abs(vL - vL2) < 0.05 * Math.max(1, Math.abs(vL)) &&
      Math.abs(vR - vR2) < 0.05 * Math.max(1, Math.abs(vR))
    ) {
      return (vL + vR) * 0.5;
    }
  }
  return v;
}

export function evalSafeForPlot(
  program: CompiledProgram,
  x: number,
  y: number,
  t = 0,
  time = 0,
  params?: Record<string, number>
): number {
  return evalFnSafeForPlot(program.evaluate, x, y, t, time, params);
}

export function evalSeriesSafeForPlot(
  program: CompiledProgram,
  seriesIndex: number,
  x: number,
  y: number,
  t = 0,
  time = 0,
  params?: Record<string, number>
): number {
  const s = program.series[seriesIndex] ?? program.series[0];
  return evalFnSafeForPlot(s.evaluate, x, y, t, time, params);
}

export function evalParamPoint(
  program: CompiledProgram,
  t: number,
  time = 0,
  params?: Record<string, number>
): { t: number; x: number; y: number; z: number; locals: Record<string, number> } {
  const { values, locals } = program.evaluateAll(0, 0, t, time, params);
  if (values.length >= 3) {
    return { t, x: values[0], y: values[1], z: values[2], locals };
  }
  if (values.length === 2) {
    return { t, x: values[0], y: values[1], z: 0, locals };
  }
  return { t, x: t, y: values[0] ?? Number.NaN, z: 0, locals };
}

export function evaluatePoint(
  program: CompiledProgram,
  x: number,
  y: number,
  time = 0,
  params?: Record<string, number>
): PointEvaluation {
  const { value: rawValue, locals } = program.evaluateWithLocals(x, y, 0, time, params);
  const value = Number.isFinite(rawValue)
    ? rawValue
    : evalSafeForPlot(program, x, y, 0, time, params);

  const h = 1e-5;
  const fPlus = evalSafeForPlot(program, x + h, y, 0, time, params);
  const fMinus = evalSafeForPlot(program, x - h, y, 0, time, params);
  const dfDx =
    Number.isFinite(fPlus) && Number.isFinite(fMinus)
      ? (fPlus - fMinus) / (2 * h)
      : Number.NaN;

  return { x, y, t: 0, time, value, dfDx, locals };
}

/**
 * Finds approximate zero crossings f(x, y, time) = 0 in [xMin, xMax] via sampling + bisection.
 */
export function findZeroCrossings(
  program: CompiledProgram,
  y: number,
  xMin: number,
  xMax: number,
  samples = 500,
  time = 0,
  params?: Record<string, number>
): ZeroCrossing[] {
  const crossings: ZeroCrossing[] = [];
  const step = (xMax - xMin) / samples;
  if (step <= 0) return crossings;

  let prevX = xMin;
  let prevF = evalSafeForPlot(program, prevX, y, 0, time, params);

  for (let i = 1; i <= samples; i++) {
    const currX = xMin + i * step;
    const currF = evalSafeForPlot(program, currX, y, 0, time, params);

    if (Number.isFinite(prevF) && Number.isFinite(currF)) {
      if (Math.abs(currF) < 1e-10) {
        const last = crossings[crossings.length - 1];
        if (!last || Math.abs(currX - last.x) > step * 0.5) {
          crossings.push({ index: crossings.length + 1, x: currX });
        }
      } else if (prevF * currF < 0) {
        // Bisection refinement
        let a = prevX;
        let b = currX;
        let fa = prevF;
        let fb = currF;
        let valid = true;

        for (let iter = 0; iter < 28; iter++) {
          const mid = (a + b) * 0.5;
          const fm = evalSafeForPlot(program, mid, y, 0, time, params);
          if (!Number.isFinite(fm)) {
            valid = false;
            break;
          }
          if (Math.abs(fm) < 1e-11) {
            a = b = mid;
            break;
          }
          if (fa * fm <= 0) {
            b = mid;
            fb = fm;
          } else {
            a = mid;
            fa = fm;
          }
        }

        // Guard against vertical asymptote jumps (e.g., 1/x or tan(x))
        const rootX = (a + b) * 0.5;
        const rootVal = evalSafeForPlot(program, rootX, y, 0, time, params);
        if (valid && Number.isFinite(rootVal) && Math.abs(rootVal) < 0.05 && Math.abs(fa - fb) < 10) {
          const last = crossings[crossings.length - 1];
          if (!last || Math.abs(rootX - last.x) > step * 0.5) {
            crossings.push({ index: crossings.length + 1, x: rootX });
          }
        }
      }
    }

    prevX = currX;
    prevF = currF;
  }

  return crossings;
}

/**
 * Finds approximate intersections f_i(x, y, time) = f_j(x, y, time) across all pairs
 * of series in a multi-expression program via sampling + bisection.
 */
export function findIntersections(
  program: CompiledProgram,
  y: number,
  xMin: number,
  xMax: number,
  samples = 500,
  time = 0,
  params?: Record<string, number>
): IntersectionPoint[] {
  const count = program.series.length;
  if (count < 2) return [];
  const step = (xMax - xMin) / samples;
  if (step <= 0) return [];

  const found: { i: number; j: number; x: number; value: number }[] = [];

  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const fi = program.series[i].evaluate;
      const fj = program.series[j].evaluate;
      const diffAt = (x: number) =>
        evalFnSafeForPlot(fi, x, y, 0, time, params) -
        evalFnSafeForPlot(fj, x, y, 0, time, params);

      let prevX = xMin;
      let prevD = diffAt(prevX);

      for (let k = 1; k <= samples; k++) {
        const currX = xMin + k * step;
        const currD = diffAt(currX);

        if (Number.isFinite(prevD) && Number.isFinite(currD)) {
          if (Math.abs(currD) < 1e-10) {
            const val = evalFnSafeForPlot(fi, currX, y, 0, time, params);
            const dup = found.some(
              (p) => p.i === i && p.j === j && Math.abs(currX - p.x) <= step * 0.5
            );
            if (!dup && Number.isFinite(val)) {
              found.push({ i, j, x: currX, value: val });
            }
          } else if (prevD * currD < 0) {
            let a = prevX;
            let b = currX;
            let fa = prevD;
            let fb = currD;
            let valid = true;

            for (let iter = 0; iter < 30; iter++) {
              const mid = (a + b) * 0.5;
              const fm = diffAt(mid);
              if (!Number.isFinite(fm)) {
                valid = false;
                break;
              }
              if (Math.abs(fm) < 1e-11) {
                a = b = mid;
                break;
              }
              if (fa * fm <= 0) {
                b = mid;
                fb = fm;
              } else {
                a = mid;
                fa = fm;
              }
            }

            const rootX = (a + b) * 0.5;
            const vi = evalFnSafeForPlot(fi, rootX, y, 0, time, params);
            const vj = evalFnSafeForPlot(fj, rootX, y, 0, time, params);
            // Guard against vertical asymptote sign flips (e.g. tan(x) vs x)
            if (
              valid &&
              Number.isFinite(vi) &&
              Number.isFinite(vj) &&
              Math.abs(vi - vj) < 0.05 &&
              Math.abs(fa - fb) < 10
            ) {
              const dup = found.some(
                (p) => p.i === i && p.j === j && Math.abs(rootX - p.x) <= step * 0.5
              );
              if (!dup) {
                found.push({ i, j, x: rootX, value: (vi + vj) * 0.5 });
              }
            }
          }
        }

        prevX = currX;
        prevD = currD;
      }
    }
  }

  found.sort((a, b) => a.x - b.x || a.i - b.i || a.j - b.j);
  return found.map((item, idx) => ({ index: idx + 1, ...item }));
}

/**
 * Calibrated diverging colormap normalized to [zMin, zMax] with 0 at crisp slate-white.
 */
export function valueToColorRGB(
  value: number,
  zNegMax: number,
  zPosMax: number
): [number, number, number] {
  if (!Number.isFinite(value)) return [226, 232, 240];

  if (value >= 0) {
    const denom = zPosMax > 1e-9 ? zPosMax : 1;
    const t = Math.min(1, Math.max(0, value / denom));
    if (t < 0.35) {
      const u = t / 0.35;
      return [
        Math.round(248 + (125 - 248) * u),
        Math.round(250 + (211 - 250) * u),
        Math.round(252 + (252 - 252) * u),
      ];
    } else if (t < 0.7) {
      const u = (t - 0.35) / 0.35;
      return [
        Math.round(125 + (2 - 125) * u),
        Math.round(211 + (132 - 211) * u),
        Math.round(252 + (199 - 252) * u),
      ];
    } else {
      const u = (t - 0.7) / 0.3;
      return [
        Math.round(2 + (12 - 2) * u),
        Math.round(132 + (74 - 132) * u),
        Math.round(199 + (110 - 199) * u),
      ];
    }
  } else {
    const denom = zNegMax > 1e-9 ? zNegMax : 1;
    const t = Math.min(1, Math.max(0, -value / denom));
    if (t < 0.5) {
      const u = t / 0.5;
      return [
        Math.round(248 + (251 - 248) * u),
        Math.round(250 + (191 - 250) * u),
        Math.round(252 + (36 - 252) * u),
      ];
    } else {
      const u = (t - 0.5) / 0.5;
      return [
        Math.round(251 + (180 - 251) * u),
        Math.round(191 + (83 - 191) * u),
        Math.round(36 + (9 - 36) * u),
      ];
    }
  }
}

export const DEFAULT_BG_COLOR = '#FFFFFF';
export const DEFAULT_LOW_COLOR = '#B45309';
export const DEFAULT_HIGH_COLOR = '#0284C7';

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  } else if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [128, 128, 128];
}

export function rgbLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function isDarkColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return rgbLuminance(r, g, b) < 0.45;
}

/**
 * Determines whether a low/high pair looks like a diverging pair (similar
 * luminance and distinct hues) so we route smoothly through a crisp neutral
 * midpoint rather than a muddy RGB gray. Sequential pairs (e.g. black→white,
 * navy→cyan) blend directly.
 */
function shouldUseDivergingMid(
  lowRgb: [number, number, number],
  highRgb: [number, number, number]
): boolean {
  const lumDiff = Math.abs(rgbLuminance(...highRgb) - rgbLuminance(...lowRgb));
  const dist = Math.hypot(
    highRgb[0] - lowRgb[0],
    highRgb[1] - lowRgb[1],
    highRgb[2] - lowRgb[2]
  );
  return lumDiff < 0.38 && dist > 110;
}

export function surfaceGradientCss(lowColor: string, highColor: string): string {
  const lo = hexToRgb(lowColor);
  const hi = hexToRgb(highColor);
  if (shouldUseDivergingMid(lo, hi)) {
    return `linear-gradient(to right, ${lowColor}, #F8FAFC 50%, ${highColor})`;
  }
  return `linear-gradient(to right, ${lowColor}, ${highColor})`;
}

/**
 * Maps a scalar value in [minVal, maxVal] to RGB using custom low/high colors.
 */
export function valueToSurfaceColorRGB(
  value: number,
  minVal: number,
  maxVal: number,
  lowColor: string,
  highColor: string
): [number, number, number] {
  if (!Number.isFinite(value)) return [226, 232, 240];
  const span = Math.max(1e-9, maxVal - minVal);
  const t = Math.min(1, Math.max(0, (value - minVal) / span));

  const lo = hexToRgb(lowColor);
  const hi = hexToRgb(highColor);

  if (shouldUseDivergingMid(lo, hi)) {
    const mid: [number, number, number] = [248, 250, 252];
    if (t <= 0.5) {
      const u = t * 2;
      return [
        Math.round(lo[0] + (mid[0] - lo[0]) * u),
        Math.round(lo[1] + (mid[1] - lo[1]) * u),
        Math.round(lo[2] + (mid[2] - lo[2]) * u),
      ];
    }
    const u = (t - 0.5) * 2;
    return [
      Math.round(mid[0] + (hi[0] - mid[0]) * u),
      Math.round(mid[1] + (hi[1] - mid[1]) * u),
      Math.round(mid[2] + (hi[2] - mid[2]) * u),
    ];
  }

  return [
    Math.round(lo[0] + (hi[0] - lo[0]) * t),
    Math.round(lo[1] + (hi[1] - lo[1]) * t),
    Math.round(lo[2] + (hi[2] - lo[2]) * t),
  ];
}

export function formatPiTick(value: number): string {
  if (Math.abs(value) < 1e-9) return '0';
  const piRatio = value / Math.PI;
  const rounded = Math.round(piRatio * 2) / 2;
  if (Math.abs(piRatio - rounded) < 0.02) {
    if (rounded === 1) return 'π';
    if (rounded === -1) return '-π';
    if (Number.isInteger(rounded)) return `${rounded}π`;
    if (rounded === 0.5) return 'π/2';
    if (rounded === -0.5) return '-π/2';
    return `${rounded}π`;
  }
  return value.toFixed(1);
}

/**
 * Computes robust [lo, hi] display bounds while:
 * 1. Filtering IEEE-754 finite float poles (e.g. Math.tan(π/2) ≈ 1.63e16) that
 *    would otherwise poison low/high percentiles when a grid lands on a pole.
 * 2. Clipping asymptotic tails (detected via non-finite samples, dropped float
 *    poles, or steep neighbor jumps) to symmetric 5th/95th percentiles.
 * 3. Preserving narrow smooth bounded peaks (e.g. sin(r)/r = 1, 5*exp(-r^2)).
 */
function computeRobustExtent(
  finiteSamples: number[],
  hadNonFinite: boolean,
  maxJumpFn: (hardLimit: number) => number
): { lo: number; hi: number } | null {
  if (finiteSamples.length === 0) return null;

  const absSorted = finiteSamples.map(Math.abs).sort((a, b) => a - b);
  const medAbs = absSorted[Math.floor(absSorted.length * 0.5)] || 0;
  const hardLimit = Math.max(1e6, medAbs * 1e6);

  let droppedPoles = 0;
  const cleaned: number[] = [];
  for (let i = 0; i < finiteSamples.length; i++) {
    const v = finiteSamples[i];
    if (Math.abs(v) > hardLimit) droppedPoles++;
    else cleaned.push(v);
  }
  if (cleaned.length === 0) return null;

  cleaned.sort((a, b) => a - b);
  const len = cleaned.length;
  const qLo = (p: number) => cleaned[Math.min(len - 1, Math.max(0, Math.floor(len * p)))];
  const qHi = (p: number) => cleaned[Math.min(len - 1, Math.max(0, Math.ceil(len * (1 - p)) - 1))];

  const rawMin = cleaned[0];
  const rawMax = cleaned[len - 1];
  const q05 = qLo(0.05);
  const q95 = qHi(0.05);
  const q10 = qLo(0.10);
  const q90 = qHi(0.10);
  const coreSpan = Math.max(1e-3, q90 - q10);

  const maxJump = maxJumpFn(hardLimit);
  const hasAsymptote =
    hadNonFinite || droppedPoles > 0 || maxJump > Math.max(10, coreSpan * 2.5);

  const margin = Math.max(1, coreSpan * 0.5);
  const lo = hasAsymptote && q05 - rawMin > margin ? q05 : rawMin;
  const hi = hasAsymptote && rawMax - q95 > margin ? q95 : rawMax;

  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi) };
}

export function computeAutoZRange(
  program: CompiledProgram,
  y: number,
  xMin: number,
  xMax: number,
  time = 0,
  params?: Record<string, number>
): { zMin: number; zMax: number } {
  const N = 240;
  const seriesCount = program.series.length;
  const grids: number[][] = Array.from({ length: seriesCount }, () => new Array(N + 1));
  const finite: number[] = [];
  let hadNonFinite = false;

  for (let s = 0; s < seriesCount; s++) {
    const evalFn = program.series[s].evaluate;
    const grid = grids[s];
    for (let i = 0; i <= N; i++) {
      const x = xMin + (i / N) * (xMax - xMin);
      const v = evalFnSafeForPlot(evalFn, x, y, 0, time, params);
      grid[i] = v;
      if (Number.isFinite(v)) finite.push(v);
      else hadNonFinite = true;
    }
    if (xMin <= 0 && xMax >= 0) {
      const v0 = evalFnSafeForPlot(evalFn, 0, y, 0, time, params);
      if (Number.isFinite(v0)) finite.push(v0);
      else hadNonFinite = true;
    }
  }

  const extent = computeRobustExtent(finite, hadNonFinite, (hardLimit) => {
    let maxJump = 0;
    for (let s = 0; s < seriesCount; s++) {
      const grid = grids[s];
      for (let i = 1; i <= N; i++) {
        const a = grid[i - 1];
        const b = grid[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        if (Math.abs(a) > hardLimit || Math.abs(b) > hardLimit) continue;
        const d = Math.abs(b - a);
        if (d > maxJump) maxJump = d;
      }
    }
    return maxJump;
  });

  if (!extent) return { zMin: -1, zMax: 1 };

  const span = Math.max(0.5, extent.hi - extent.lo);
  const pad = span * 0.14;

  return {
    zMin: extent.lo - pad,
    zMax: extent.hi + pad,
  };
}

export function computeParamBounds(
  program: CompiledProgram,
  tMin: number,
  tMax: number,
  time = 0,
  params?: Record<string, number>
): { xMin: number; xMax: number; yMin: number; yMax: number; zMin: number; zMax: number } {
  const N = 600;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  let hadNFX = false;
  let hadNFY = false;
  let hadNFZ = false;

  for (let i = 0; i <= N; i++) {
    const t = tMin + (i / N) * (tMax - tMin);
    const pt = evalParamPoint(program, t, time, params);
    if (Number.isFinite(pt.x)) xs.push(pt.x);
    else hadNFX = true;
    if (Number.isFinite(pt.y)) ys.push(pt.y);
    else hadNFY = true;
    if (Number.isFinite(pt.z)) zs.push(pt.z);
    else hadNFZ = true;
  }

  const padAxis = (arr: number[], hadNF: boolean): [number, number] => {
    const ext = computeRobustExtent(arr, hadNF, () => 0);
    if (!ext) return [-1, 1];
    const span = ext.hi - ext.lo;
    if (span < 1e-4) {
      return [ext.lo - 1, ext.hi + 1];
    }
    const pad = span * 0.14;
    return [ext.lo - pad, ext.hi + pad];
  };

  const [xMin, xMax] = padAxis(xs, hadNFX);
  const [yMin, yMax] = padAxis(ys, hadNFY);
  const [zMin, zMax] = padAxis(zs, hadNFZ);
  return { xMin, xMax, yMin, yMax, zMin, zMax };
}

export function computeFieldBounds(
  program: CompiledProgram,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  time = 0,
  params?: Record<string, number>
): { minVal: number; maxVal: number; negScale: number; posScale: number } {
  const N = 60;
  const stride = N + 1;
  const grid = new Float64Array(stride * stride);
  const finite: number[] = [];
  let hadNonFinite = false;

  for (let i = 0; i <= N; i++) {
    const x = xMin + (i / N) * (xMax - xMin);
    const rowOffset = i * stride;
    for (let j = 0; j <= N; j++) {
      const y = yMin + (j / N) * (yMax - yMin);
      const v = evalSafeForPlot(program, x, y, 0, time, params);
      grid[rowOffset + j] = v;
      if (Number.isFinite(v)) finite.push(v);
      else hadNonFinite = true;
    }
  }
  if (xMin <= 0 && xMax >= 0 && yMin <= 0 && yMax >= 0) {
    const v0 = evalSafeForPlot(program, 0, 0, 0, time, params);
    if (Number.isFinite(v0)) finite.push(v0);
    else hadNonFinite = true;
  }

  const extent = computeRobustExtent(finite, hadNonFinite, (hardLimit) => {
    let maxJump = 0;
    for (let i = 0; i <= N; i++) {
      const rowOffset = i * stride;
      for (let j = 0; j <= N; j++) {
        const v = grid[rowOffset + j];
        if (!Number.isFinite(v) || Math.abs(v) > hardLimit) continue;
        if (i > 0) {
          const left = grid[rowOffset - stride + j];
          if (Number.isFinite(left) && Math.abs(left) <= hardLimit) {
            const d = Math.abs(v - left);
            if (d > maxJump) maxJump = d;
          }
        }
        if (j > 0) {
          const down = grid[rowOffset + j - 1];
          if (Number.isFinite(down) && Math.abs(down) <= hardLimit) {
            const d = Math.abs(v - down);
            if (d > maxJump) maxJump = d;
          }
        }
      }
    }
    return maxJump;
  });

  if (!extent) {
    return { minVal: -1, maxVal: 1, negScale: 1, posScale: 1 };
  }

  const negScale = extent.lo < 0 ? Math.abs(extent.lo) : 1;
  const posScale = extent.hi > 0 ? extent.hi : 1;
  return {
    minVal: extent.lo,
    maxVal: extent.hi,
    negScale: Math.max(1e-6, negScale),
    posScale: Math.max(1e-6, posScale),
  };
}

export function generateSliceCsv(
  program: CompiledProgram,
  y: number,
  xMin: number,
  xMax: number,
  samples = 401,
  time = 0,
  tMin = 0,
  tMax = 2 * Math.PI,
  params?: Record<string, number>
): string {
  const freeCols = program.freeParams;
  const freeVals = freeCols.map((k) => {
    const v = params ? params[k] : undefined;
    const resolved = v !== undefined && Number.isFinite(v) ? v : 1;
    return resolved.toFixed(6);
  });
  const extraCols = program.slotNames;
  if (program.usesT) {
    const is3D = program.mode === 'param3d';
    const baseHeader = program.usesTime ? ['t', 'time'] : ['t'];
    const coordHeader = is3D ? ['x', 'y', 'z'] : ['x', 'y'];
    const header = [...baseHeader, ...freeCols, ...extraCols, ...coordHeader].join(',');
    const lines = [header];
    const step = (tMax - tMin) / (samples - 1);
    for (let i = 0; i < samples; i++) {
      const t = tMin + i * step;
      const pt = evalParamPoint(program, t, time, params);
      const baseVals = program.usesTime
        ? [t.toFixed(6), time.toFixed(6)]
        : [t.toFixed(6)];
      const localsStr = extraCols.map((k) => {
        const v = pt.locals[k];
        return Number.isFinite(v) ? v.toFixed(6) : '';
      });
      const coords = is3D
        ? [
            Number.isFinite(pt.x) ? pt.x.toFixed(8) : '',
            Number.isFinite(pt.y) ? pt.y.toFixed(8) : '',
            Number.isFinite(pt.z) ? pt.z.toFixed(8) : '',
          ]
        : [
            Number.isFinite(pt.x) ? pt.x.toFixed(8) : '',
            Number.isFinite(pt.y) ? pt.y.toFixed(8) : '',
          ];
      lines.push([...baseVals, ...freeVals, ...localsStr, ...coords].join(','));
    }
    return lines.join('\n');
  }

  const baseHeader = program.usesTime ? ['x', 'y', 'time'] : ['x', 'y'];
  const isMulti = program.series.length > 1;
  const valHeaders = isMulti
    ? program.series.map((_, idx) => `f${idx + 1}`)
    : ['value'];
  const header = [
    ...baseHeader,
    ...freeCols,
    ...extraCols,
    ...valHeaders,
    isMulti ? 'df1_dx' : 'df_dx',
  ].join(',');
  const lines = [header];
  const step = (xMax - xMin) / (samples - 1);
  for (let i = 0; i < samples; i++) {
    const x = xMin + i * step;
    const { values, locals } = program.evaluateAll(x, y, 0, time, params);
    const pt = evaluatePoint(program, x, y, time, params);
    const localsStr = extraCols.map((k) => {
      const v = locals[k];
      return Number.isFinite(v) ? v.toFixed(6) : '';
    });
    const baseVals = program.usesTime
      ? [pt.x.toFixed(6), pt.y.toFixed(6), pt.time.toFixed(6)]
      : [pt.x.toFixed(6), pt.y.toFixed(6)];
    const valCols = values.map((v, idx) => {
      const safe = Number.isFinite(v)
        ? v
        : evalSeriesSafeForPlot(program, idx, x, y, 0, time, params);
      return Number.isFinite(safe) ? safe.toFixed(8) : '';
    });
    lines.push(
      [
        ...baseVals,
        ...freeVals,
        ...localsStr,
        ...valCols,
        Number.isFinite(pt.dfDx) ? pt.dfDx.toFixed(8) : '',
      ].join(',')
    );
  }
  return lines.join('\n');
}

export interface ExpressionPreset {
  label: string;
  expression: string;
  domainHalf: number;
  defaultY?: number;
  defaultTRange?: { min: number; max: number };
}

export const EXPRESSION_PRESETS: ExpressionPreset[] = [
  {
    label: 'Radial sinc',
    expression: 'r := sqrt(x^2 + y^2);\nr == 0 ? 1 : sin(r) / r;',
    domainHalf: 4 * Math.PI,
    defaultY: 1,
  },
  {
    label: 'Traveling ripple',
    expression:
      'r := sqrt(x^2 + y^2);\n(r == 0 ? 1 : sin(r - 2 * time) / (0.6 + 0.35 * r));',
    domainHalf: 4 * Math.PI,
    defaultY: 0,
  },
  {
    label: 'Wave interference',
    expression:
      'd1 := sqrt((x + 2.5)^2 + y^2);\nd2 := sqrt((x - 2.5)^2 + y^2);\n0.5 * (cos(1.8 * d1 - time) + cos(1.8 * d2 - time));',
    domainHalf: 4 * Math.PI,
    defaultY: 0,
  },
  {
    label: 'Damped oscillation',
    expression: 'decay := 0.18;\nfreq := 2.4;\nexp(-decay * abs(x)) * cos(freq * x - time);',
    domainHalf: 4 * Math.PI,
    defaultY: 0,
  },
  {
    label: 'Gaussian packet',
    expression: 'sigma := 3.2;\nk := 2.2;\nexp(-x^2 / (2 * sigma^2)) * sin(k * x);',
    domainHalf: 4 * Math.PI,
    defaultY: 0,
  },
  {
    label: 'Saddle surface',
    expression: 'scale := 0.04;\nscale * (x^2 - y^2);',
    domainHalf: 2 * Math.PI,
    defaultY: 0,
  },
  {
    label: 'cos(x) vs x',
    expression: '{ cos(x), x }',
    domainHalf: 3,
    defaultY: 0,
  },
  {
    label: 'tanh(x) vs x/2',
    expression: '{ tanh(x), 0.5 * x }',
    domainHalf: 3,
    defaultY: 0,
  },
  {
    label: 'Lissajous (t)',
    expression: '{ sin(3 * t + time), sin(2 * t) }',
    domainHalf: 1.4,
    defaultTRange: { min: 0, max: 2 * Math.PI },
  },
  {
    label: '3D helix (t)',
    expression: '{ cos(t), sin(t), t / (2 * pi) }',
    domainHalf: 1.5,
    defaultTRange: { min: -2 * Math.PI, max: 2 * Math.PI },
  },
];
