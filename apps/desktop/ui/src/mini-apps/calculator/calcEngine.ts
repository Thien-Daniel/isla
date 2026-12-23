/*
 * iSla Calculator Core Engine (100% Clean-Room MIT)
 * Supports Basic, Scientific, RPN Stack, Programmer (64-bit BigInt), and Unit Conversion.
 */

export type CalcMode = "basic" | "scientific" | "programmer" | "math_notes";
export type AngleUnit = "deg" | "rad";
export type ProgBase = 16 | 10 | 8 | 2;
export type ProgWordSize = 64 | 32 | 16 | 8;

export interface HistoryEntry {
  id: string;
  expr: string;
  result: string;
  rawValue: number;
  timestamp: number;
}

export interface UnitDef {
  id: string;
  short: string;
  name: string;
  toBase: (v: number) => number;
  fromBase: (v: number) => number;
}

export interface UnitCategory {
  id: string;
  name: string;
  defaultFrom: string;
  defaultTo: string;
  units: UnitDef[];
}

function linearUnit(id: string, short: string, name: string, factor: number): UnitDef {
  return {
    id,
    short,
    name,
    toBase: (v) => v * factor,
    fromBase: (v) => v / factor,
  };
}

export const UNIT_CATEGORIES: UnitCategory[] = [
  {
    id: "currency",
    name: "Tiền tệ",
    defaultFrom: "usd",
    defaultTo: "vnd",
    units: [
      linearUnit("vnd", "VND", "Đồng Việt Nam", 1 / 25450),
      linearUnit("usd", "USD", "Đô la Mỹ", 1),
      linearUnit("eur", "EUR", "Euro", 1.08),
      linearUnit("jpy", "JPY", "Yên Nhật", 1 / 154),
      linearUnit("krw", "KRW", "Won Hàn Quốc", 1 / 1385),
      linearUnit("cny", "CNY", "Nhân dân tệ", 1 / 7.24),
      linearUnit("gbp", "GBP", "Bảng Anh", 1.27),
      linearUnit("aud", "AUD", "Đô la Úc", 0.65),
      linearUnit("cad", "CAD", "Đô la Canada", 0.72),
      linearUnit("sgd", "SGD", "Đô la Singapore", 0.745),
      linearUnit("thb", "THB", "Baht Thái", 1 / 34.5),
      linearUnit("twd", "TWD", "Đài tệ", 1 / 32.1),
      linearUnit("chf", "CHF", "Franc Thụy Sĩ", 1.13),
      linearUnit("hkd", "HKD", "Đô la Hồng Kông", 1 / 7.78),
    ],
  },
  {
    id: "length",
    name: "Độ dài",
    defaultFrom: "km",
    defaultTo: "mi",
    units: [
      linearUnit("km", "km", "Kilômét", 1000),
      linearUnit("mi", "mi", "Dặm", 1609.344),
      linearUnit("m", "m", "Mét", 1),
      linearUnit("cm", "cm", "Xentimét", 0.01),
      linearUnit("mm", "mm", "Milimét", 0.001),
      linearUnit("yd", "yd", "Yard", 0.9144),
      linearUnit("ft", "ft", "Foot", 0.3048),
      linearUnit("in", "in", "Inch", 0.0254),
      linearUnit("nmi", "nmi", "Hải lý", 1852),
    ],
  },
  {
    id: "mass",
    name: "Khối lượng",
    defaultFrom: "kg",
    defaultTo: "lb",
    units: [
      linearUnit("kg", "kg", "Kilôgam", 1),
      linearUnit("g", "g", "Gam", 0.001),
      linearUnit("mg", "mg", "Miligam", 0.000001),
      linearUnit("t", "t", "Tấn", 1000),
      linearUnit("lb", "lb", "Pound", 0.45359237),
      linearUnit("oz", "oz", "Ounce", 0.028349523125),
    ],
  },
  {
    id: "temperature",
    name: "Nhiệt độ",
    defaultFrom: "c",
    defaultTo: "f",
    units: [
      {
        id: "c",
        short: "°C",
        name: "Độ C",
        toBase: (v) => v,
        fromBase: (v) => v,
      },
      {
        id: "f",
        short: "°F",
        name: "Độ F",
        toBase: (v) => ((v - 32) * 5) / 9,
        fromBase: (v) => (v * 9) / 5 + 32,
      },
      {
        id: "k",
        short: "K",
        name: "Kelvin",
        toBase: (v) => v - 273.15,
        fromBase: (v) => v + 273.15,
      },
    ],
  },
  {
    id: "area",
    name: "Diện tích",
    defaultFrom: "m2",
    defaultTo: "ft2",
    units: [
      linearUnit("m2", "m²", "Mét vuông", 1),
      linearUnit("km2", "km²", "Kilômét vuông", 1_000_000),
      linearUnit("ha", "ha", "Hecta", 10_000),
      linearUnit("cm2", "cm²", "Xentimét vuông", 0.0001),
      linearUnit("ft2", "ft²", "Foot vuông", 0.09290304),
      linearUnit("acre", "ac", "Mẫu Anh", 4046.8564224),
      linearUnit("mi2", "mi²", "Dặm vuông", 2_589_988.110336),
    ],
  },
  {
    id: "volume",
    name: "Thể tích",
    defaultFrom: "l",
    defaultTo: "gal",
    units: [
      linearUnit("l", "L", "Lít", 1),
      linearUnit("ml", "mL", "Mililít", 0.001),
      linearUnit("m3", "m³", "Mét khối", 1000),
      linearUnit("gal", "gal", "Gallon (Mỹ)", 3.785411784),
      linearUnit("qt", "qt", "Quart", 0.946352946),
      linearUnit("pt", "pt", "Pint", 0.473176473),
      linearUnit("cup", "cup", "Cốc", 0.2365882365),
      linearUnit("floz", "fl oz", "Fluid ounce", 0.0295735295625),
    ],
  },
  {
    id: "speed",
    name: "Tốc độ",
    defaultFrom: "kmh",
    defaultTo: "mph",
    units: [
      linearUnit("kmh", "km/h", "Kilômét/giờ", 1 / 3.6),
      linearUnit("ms", "m/s", "Mét/giây", 1),
      linearUnit("mph", "mph", "Dặm/giờ", 0.44704),
      linearUnit("kn", "kn", "Hải lý/giờ", 0.514444444444),
    ],
  },
  {
    id: "time",
    name: "Thời gian",
    defaultFrom: "hr",
    defaultTo: "min",
    units: [
      linearUnit("s", "giây", "Giây", 1),
      linearUnit("min", "phút", "Phút", 60),
      linearUnit("hr", "giờ", "Giờ", 3600),
      linearUnit("day", "ngày", "Ngày", 86400),
      linearUnit("wk", "tuần", "Tuần", 604800),
      linearUnit("yr", "năm", "Năm", 31557600),
    ],
  },
  {
    id: "data",
    name: "Dữ liệu",
    defaultFrom: "gb",
    defaultTo: "mb",
    units: [
      linearUnit("b", "B", "Byte", 1),
      linearUnit("kb", "KB", "Kilobyte", 1000),
      linearUnit("mb", "MB", "Megabyte", 1_000_000),
      linearUnit("gb", "GB", "Gigabyte", 1_000_000_000),
      linearUnit("tb", "TB", "Terabyte", 1_000_000_000_000),
      linearUnit("bit", "bit", "Bit", 0.125),
    ],
  },
  {
    id: "angle",
    name: "Góc",
    defaultFrom: "deg",
    defaultTo: "rad",
    units: [
      linearUnit("deg", "°", "Độ", 1),
      linearUnit("rad", "rad", "Radian", 180 / Math.PI),
      linearUnit("grad", "grad", "Gradian", 0.9),
    ],
  },
  {
    id: "energy",
    name: "Năng lượng",
    defaultFrom: "kcal",
    defaultTo: "kj",
    units: [
      linearUnit("j", "J", "Joule", 1),
      linearUnit("kj", "kJ", "Kilojoule", 1000),
      linearUnit("cal", "cal", "Calo", 4.184),
      linearUnit("kcal", "kcal", "Kilocalo", 4184),
      linearUnit("wh", "Wh", "Watt-giờ", 3600),
      linearUnit("kwh", "kWh", "Kilowatt-giờ", 3_600_000),
    ],
  },
  {
    id: "pressure",
    name: "Áp suất",
    defaultFrom: "atm",
    defaultTo: "kpa",
    units: [
      linearUnit("pa", "Pa", "Pascal", 1),
      linearUnit("kpa", "kPa", "Kilopascal", 1000),
      linearUnit("bar", "bar", "Bar", 100_000),
      linearUnit("atm", "atm", "Atmosphere", 101_325),
      linearUnit("psi", "psi", "PSI", 6894.757293168),
      linearUnit("mmhg", "mmHg", "mmHg", 133.322387415),
    ],
  },
];

export const STORAGE_FX_CACHE = "isla.calc.fx.v1";
const FX_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface CurrencyRatesState {
  rates: Record<string, number>;
  updatedAt: number | null;
  isLive: boolean;
}

export function loadCachedCurrencyRates(): CurrencyRatesState {
  try {
    const raw = localStorage.getItem(STORAGE_FX_CACHE);
    if (raw) {
      const parsed = JSON.parse(raw) as CurrencyRatesState;
      if (parsed && parsed.rates && typeof parsed.rates === "object") {
        return {
          rates: parsed.rates,
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : null,
          isLive: Boolean(parsed.isLive),
        };
      }
    }
  } catch {}
  return { rates: {}, updatedAt: null, isLive: false };
}

export async function fetchLiveCurrencyRates(force = false): Promise<CurrencyRatesState> {
  const cached = loadCachedCurrencyRates();
  if (
    !force &&
    cached.isLive &&
    cached.updatedAt !== null &&
    Date.now() - cached.updatedAt < FX_CACHE_TTL_MS &&
    Object.keys(cached.rates).length > 5
  ) {
    return cached;
  }
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD");
    if (!res.ok) return cached;
    const data = (await res.json()) as { result?: string; rates?: Record<string, number> };
    if (data.result === "success" && data.rates && typeof data.rates.VND === "number") {
      const next: CurrencyRatesState = {
        rates: data.rates,
        updatedAt: Date.now(),
        isLive: true,
      };
      try {
        localStorage.setItem(STORAGE_FX_CACHE, JSON.stringify(next));
      } catch {}
      return next;
    }
  } catch {
    // Silent fallback to cached/built-in rates
  }
  return cached;
}

export function convertUnitValue(
  value: number,
  categoryId: string,
  fromUnitId: string,
  toUnitId: string,
  liveCurrencyRates?: Record<string, number>
): number {
  if (!Number.isFinite(value)) return NaN;
  if (categoryId === "currency" && liveCurrencyRates) {
    const rf = liveCurrencyRates[fromUnitId.toUpperCase()];
    const rt = liveCurrencyRates[toUnitId.toUpperCase()];
    if (typeof rf === "number" && rf > 0 && typeof rt === "number" && rt > 0) {
      return (value / rf) * rt;
    }
  }
  const cat = UNIT_CATEGORIES.find((c) => c.id === categoryId) ?? UNIT_CATEGORIES[0];
  const fromU = cat.units.find((u) => u.id === fromUnitId) ?? cat.units[0];
  const toU = cat.units.find((u) => u.id === toUnitId) ?? cat.units[1] ?? cat.units[0];
  return toU.fromBase(fromU.toBase(value));
}

/** Clean floating-point noise like 0.30000000000000004 or -0 */
export function cleanFloat(n: number): number {
  if (!Number.isFinite(n)) return n;
  if (Math.abs(n) < 1e-15) return 0;
  const rounded = Number(n.toPrecision(12));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Format a numeric value for display using macOS thousands commas and true minus `−` */
export function formatCalcNumber(n: number, maxDigits = 12): string {
  if (!Number.isFinite(n)) return "Không xác định";
  const c = cleanFloat(n);
  if (c === 0) return "0";
  const neg = c < 0;
  const abs = Math.abs(c);

  if (abs >= 1e12 || (abs > 0 && abs < 1e-9)) {
    const expStr = abs
      .toExponential(Math.max(1, Math.min(7, maxDigits - 5)))
      .replace(/(\.\d*?[1-9])0+e/, "$1e")
      .replace(/\.0+e/, "e")
      .replace("e+", "e");
    return (neg ? "−" : "") + expStr;
  }

  const raw = Number(abs.toPrecision(maxDigits)).toString();
  const [intPart, fracPart] = raw.split(".");
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const combined = fracPart !== undefined ? `${withCommas}.${fracPart}` : withCommas;
  return (neg ? "−" : "") + combined;
}

/** Format raw typing buffer (preserving trailing decimal point / zeros / scientific `e`) */
export function formatBuffer(buf: string): string {
  if (!buf || buf === "-") return buf === "-" ? "−0" : "0";
  if (buf === "Không xác định") return buf;

  const neg = buf.startsWith("-") || buf.startsWith("−");
  const body = neg ? buf.slice(1) : buf;

  if (body.includes("e") || body.includes("E")) {
    const [mantissa, exp] = body.split(/[eE]/);
    return (neg ? "−" : "") + formatDecimalBody(mantissa) + "e" + exp.replace("-", "−");
  }

  return (neg ? "−" : "") + formatDecimalBody(body);
}

function formatDecimalBody(body: string): string {
  const dotIdx = body.indexOf(".");
  if (dotIdx === -1) {
    return body.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  const intPart = body.slice(0, dotIdx);
  const fracPart = body.slice(dotIdx + 1);
  const withCommas = (intPart || "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${withCommas}.${fracPart}`;
}

export function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0) return NaN;
  if (n > 170) return Infinity;
  if (Number.isInteger(n)) {
    let acc = 1;
    for (let i = 2; i <= n; i++) acc *= i;
    return acc;
  }
  // Lanczos approximation for Gamma(n + 1)
  return gamma(n + 1);
}

function gamma(z: number): number {
  const p = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  const zz = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < p.length; i++) x += p[i] / (zz + i + 1);
  const t = zz + p.length - 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, zz + 0.5) * Math.exp(-t) * x;
}

export type BinaryOp = "+" | "−" | "×" | "÷" | "pow" | "yroot" | "logy" | "yx";

export function applyBinaryOp(a: number, b: number, op: BinaryOp): number {
  switch (op) {
    case "+":
      return cleanFloat(a + b);
    case "−":
      return cleanFloat(a - b);
    case "×":
      return cleanFloat(a * b);
    case "÷":
      return b === 0 ? NaN : cleanFloat(a / b);
    case "pow":
      return cleanFloat(Math.pow(a, b));
    case "yx":
      return cleanFloat(Math.pow(b, a));
    case "yroot":
      if (b === 0) return NaN;
      if (a < 0 && Math.abs(b % 2) === 1) return cleanFloat(-Math.pow(-a, 1 / b));
      return cleanFloat(Math.pow(a, 1 / b));
    case "logy":
      if (a <= 0 || b <= 0 || b === 1) return NaN;
      return cleanFloat(Math.log(a) / Math.log(b));
  }
}

export function binaryOpSymbol(op: BinaryOp): string {
  switch (op) {
    case "+":
      return "+";
    case "−":
      return "−";
    case "×":
      return "×";
    case "÷":
      return "÷";
    case "pow":
      return "^";
    case "yx":
      return "^";
    case "yroot":
      return "√";
    case "logy":
      return "log";
  }
}

export type UnaryOp =
  | "sq"
  | "cube"
  | "exp"
  | "pow10"
  | "pow2"
  | "inv"
  | "sqrt"
  | "cbrt"
  | "ln"
  | "log10"
  | "log2"
  | "fact"
  | "sin"
  | "cos"
  | "tan"
  | "asin"
  | "acos"
  | "atan"
  | "sinh"
  | "cosh"
  | "tanh"
  | "asinh"
  | "acosh"
  | "atanh";

export function applyUnaryOp(x: number, op: UnaryOp, angle: AngleUnit): number {
  const toRad = (v: number) => (angle === "deg" ? (v * Math.PI) / 180 : v);
  const fromRad = (v: number) => (angle === "deg" ? (v * 180) / Math.PI : v);

  switch (op) {
    case "sq":
      return cleanFloat(x * x);
    case "cube":
      return cleanFloat(x * x * x);
    case "exp":
      return cleanFloat(Math.exp(x));
    case "pow10":
      return cleanFloat(Math.pow(10, x));
    case "pow2":
      return cleanFloat(Math.pow(2, x));
    case "inv":
      return x === 0 ? NaN : cleanFloat(1 / x);
    case "sqrt":
      return x < 0 ? NaN : cleanFloat(Math.sqrt(x));
    case "cbrt":
      return cleanFloat(Math.cbrt(x));
    case "ln":
      return x <= 0 ? NaN : cleanFloat(Math.log(x));
    case "log10":
      return x <= 0 ? NaN : cleanFloat(Math.log10(x));
    case "log2":
      return x <= 0 ? NaN : cleanFloat(Math.log2(x));
    case "fact":
      return cleanFloat(factorial(x));
    case "sin":
      return cleanFloat(Math.sin(toRad(x)));
    case "cos":
      return cleanFloat(Math.cos(toRad(x)));
    case "tan": {
      if (angle === "deg" && Math.abs(((x % 180) + 180) % 180 - 90) < 1e-12) return NaN;
      return cleanFloat(Math.tan(toRad(x)));
    }
    case "asin":
      return cleanFloat(fromRad(Math.asin(x)));
    case "acos":
      return cleanFloat(fromRad(Math.acos(x)));
    case "atan":
      return cleanFloat(fromRad(Math.atan(x)));
    case "sinh":
      return cleanFloat(Math.sinh(x));
    case "cosh":
      return cleanFloat(Math.cosh(x));
    case "tanh":
      return cleanFloat(Math.tanh(x));
    case "asinh":
      return cleanFloat(Math.asinh(x));
    case "acosh":
      return cleanFloat(Math.acosh(x));
    case "atanh":
      return cleanFloat(Math.atanh(x));
  }
}

export function unaryOpLabel(op: UnaryOp, xFormatted: string): string {
  switch (op) {
    case "sq":
      return `(${xFormatted})²`;
    case "cube":
      return `(${xFormatted})³`;
    case "exp":
      return `e^(${xFormatted})`;
    case "pow10":
      return `10^(${xFormatted})`;
    case "pow2":
      return `2^(${xFormatted})`;
    case "inv":
      return `1÷(${xFormatted})`;
    case "sqrt":
      return `√(${xFormatted})`;
    case "cbrt":
      return `∛(${xFormatted})`;
    case "ln":
      return `ln(${xFormatted})`;
    case "log10":
      return `log₁₀(${xFormatted})`;
    case "log2":
      return `log₂(${xFormatted})`;
    case "fact":
      return `(${xFormatted})!`;
    case "sin":
      return `sin(${xFormatted})`;
    case "cos":
      return `cos(${xFormatted})`;
    case "tan":
      return `tan(${xFormatted})`;
    case "asin":
      return `sin⁻¹(${xFormatted})`;
    case "acos":
      return `cos⁻¹(${xFormatted})`;
    case "atan":
      return `tan⁻¹(${xFormatted})`;
    case "sinh":
      return `sinh(${xFormatted})`;
    case "cosh":
      return `cosh(${xFormatted})`;
    case "tanh":
      return `tanh(${xFormatted})`;
    case "asinh":
      return `sinh⁻¹(${xFormatted})`;
    case "acosh":
      return `cosh⁻¹(${xFormatted})`;
    case "atanh":
      return `tanh⁻¹(${xFormatted})`;
  }
}

/** Infix expression token & precedence evaluator for standard algebraic mode */
export type ExprToken =
  | { kind: "num"; value: number; text: string }
  | { kind: "op"; op: BinaryOp }
  | { kind: "lparen" }
  | { kind: "rparen" };

function opPrecedence(op: BinaryOp): number {
  if (op === "+" || op === "−") return 1;
  if (op === "×" || op === "÷") return 2;
  return 3; // pow, yx, yroot, logy
}

function isRightAssociative(op: BinaryOp): boolean {
  return op === "pow" || op === "yx";
}

export function evaluateTokens(tokens: ExprToken[]): number {
  const output: Array<{ kind: "num"; value: number } | { kind: "op"; op: BinaryOp }> = [];
  const ops: Array<{ kind: "op"; op: BinaryOp } | { kind: "lparen" }> = [];

  for (const tok of tokens) {
    if (tok.kind === "num") {
      output.push({ kind: "num", value: tok.value });
    } else if (tok.kind === "lparen") {
      ops.push(tok);
    } else if (tok.kind === "rparen") {
      while (ops.length > 0 && ops[ops.length - 1].kind !== "lparen") {
        const top = ops.pop()!;
        if (top.kind === "op") output.push(top);
      }
      if (ops.length > 0 && ops[ops.length - 1].kind === "lparen") {
        ops.pop();
      }
    } else if (tok.kind === "op") {
      const p1 = opPrecedence(tok.op);
      while (ops.length > 0) {
        const top = ops[ops.length - 1];
        if (top.kind !== "op") break;
        const p2 = opPrecedence(top.op);
        if (p2 > p1 || (p2 === p1 && !isRightAssociative(tok.op))) {
          output.push(ops.pop() as { kind: "op"; op: BinaryOp });
        } else {
          break;
        }
      }
      ops.push(tok);
    }
  }

  while (ops.length > 0) {
    const top = ops.pop()!;
    if (top.kind === "op") output.push(top);
  }

  const stack: number[] = [];
  for (const item of output) {
    if (item.kind === "num") {
      stack.push(item.value);
    } else {
      const b = stack.pop();
      const a = stack.pop();
      if (a === undefined || b === undefined) return NaN;
      stack.push(applyBinaryOp(a, b, item.op));
    }
  }
  return stack.length === 1 ? cleanFloat(stack[0]) : NaN;
}

export function formatTokensPreview(tokens: ExprToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === "num") return t.text;
      if (t.kind === "lparen") return "(";
      if (t.kind === "rparen") return ")";
      return binaryOpSymbol(t.op);
    })
    .join("");
}

/* ============================================================================
   Programmer 64-bit BigInt Helpers
   ============================================================================ */
export function maskWord(val: bigint, bits: ProgWordSize): bigint {
  const mask = (1n << BigInt(bits)) - 1n;
  return val & mask;
}

export function toSignedBigInt(val: bigint, bits: ProgWordSize): bigint {
  const masked = maskWord(val, bits);
  const signBit = 1n << BigInt(bits - 1);
  if (masked >= signBit) {
    return masked - (1n << BigInt(bits));
  }
  return masked;
}

export function formatProgValue(val: bigint, base: ProgBase, bits: ProgWordSize): string {
  const masked = maskWord(val, bits);
  if (base === 10) {
    const signed = toSignedBigInt(masked, bits);
    const neg = signed < 0n;
    const digits = (neg ? -signed : signed).toString(10);
    return (neg ? "−" : "") + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  const raw = masked.toString(base).toUpperCase();
  if (base === 16) {
    return raw.replace(/\B(?=(\w{4})+(?!\w))/g, " ");
  }
  if (base === 2) {
    return raw.replace(/\B(?=(\w{4})+(?!\w))/g, " ");
  }
  if (base === 8) {
    return raw.replace(/\B(?=(\w{3})+(?!\w))/g, " ");
  }
  return raw;
}

/* ============================================================================
   Math Notes Evaluator (Pure Recursive-Descent Parser — NO eval / new Function)
   ============================================================================ */
export interface MathNoteDoc {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export interface MathNoteLineResult {
  raw: string;
  hasEquals: boolean;
  displayResult: string | null;
  numericValue: number | null;
  assignedVar?: string;
  isError?: boolean;
}

type UnitLookup = { catId: string; unitId: string; short: string };

function buildUnitLookupMap(): Map<string, UnitLookup> {
  const map = new Map<string, UnitLookup>();
  for (const cat of UNIT_CATEGORIES) {
    for (const u of cat.units) {
      map.set(u.id.toLowerCase(), { catId: cat.id, unitId: u.id, short: u.short });
      map.set(u.short.toLowerCase(), { catId: cat.id, unitId: u.id, short: u.short });
    }
  }
  // Common convenient aliases
  map.set("đ", { catId: "currency", unitId: "vnd", short: "VND" });
  map.set("vnđ", { catId: "currency", unitId: "vnd", short: "VND" });
  map.set("usd", { catId: "currency", unitId: "usd", short: "USD" });
  map.set("euro", { catId: "currency", unitId: "eur", short: "EUR" });
  map.set("yen", { catId: "currency", unitId: "jpy", short: "JPY" });
  map.set("won", { catId: "currency", unitId: "krw", short: "KRW" });
  map.set("giay", { catId: "time", unitId: "s", short: "giây" });
  map.set("phut", { catId: "time", unitId: "min", short: "phút" });
  map.set("gio", { catId: "time", unitId: "hr", short: "giờ" });
  map.set("ngay", { catId: "time", unitId: "day", short: "ngày" });
  map.set("tuan", { catId: "time", unitId: "wk", short: "tuần" });
  map.set("nam", { catId: "time", unitId: "yr", short: "năm" });
  map.set("sec", { catId: "time", unitId: "s", short: "giây" });
  map.set("h", { catId: "time", unitId: "hr", short: "giờ" });
  map.set("°c", { catId: "temperature", unitId: "c", short: "°C" });
  map.set("°f", { catId: "temperature", unitId: "f", short: "°F" });
  return map;
}

const UNIT_LOOKUP = buildUnitLookupMap();

const MN_FUNCTIONS: Record<string, (x: number, angle: AngleUnit) => number> = {
  sin: (x, a) => applyUnaryOp(x, "sin", a),
  cos: (x, a) => applyUnaryOp(x, "cos", a),
  tan: (x, a) => applyUnaryOp(x, "tan", a),
  asin: (x, a) => applyUnaryOp(x, "asin", a),
  acos: (x, a) => applyUnaryOp(x, "acos", a),
  atan: (x, a) => applyUnaryOp(x, "atan", a),
  sinh: (x, a) => applyUnaryOp(x, "sinh", a),
  cosh: (x, a) => applyUnaryOp(x, "cosh", a),
  tanh: (x, a) => applyUnaryOp(x, "tanh", a),
  sqrt: (x, a) => applyUnaryOp(x, "sqrt", a),
  cbrt: (x, a) => applyUnaryOp(x, "cbrt", a),
  abs: (x) => Math.abs(x),
  ln: (x, a) => applyUnaryOp(x, "ln", a),
  log: (x, a) => applyUnaryOp(x, "log10", a),
  log10: (x, a) => applyUnaryOp(x, "log10", a),
  log2: (x, a) => applyUnaryOp(x, "log2", a),
  exp: (x, a) => applyUnaryOp(x, "exp", a),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
};

interface MnToken {
  kind: "num" | "ident" | "op" | "lparen" | "rparen" | "percent" | "fact";
  text: string;
  numVal?: number;
}

const MN_IDENT_START = /^[\p{L}_π]/u;
const MN_IDENT_PART = /^[\p{L}\p{N}_π]/u;

function tokenizeMathExpr(src: string): MnToken[] | null {
  const out: MnToken[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      out.push({ kind: "lparen", text: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      out.push({ kind: "rparen", text: ")" });
      i++;
      continue;
    }
    if (ch === "%") {
      out.push({ kind: "percent", text: "%" });
      i++;
      continue;
    }
    if (ch === "!") {
      out.push({ kind: "fact", text: "!" });
      i++;
      continue;
    }
    if ("+-−*×/÷^".includes(ch)) {
      const normalized =
        ch === "−" ? "-" : ch === "×" ? "*" : ch === "÷" ? "/" : ch;
      out.push({ kind: "op", text: normalized });
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let sawDot = false;
      let sawDigit = false;
      while (j < src.length) {
        const c = src[j];
        if (/[0-9]/.test(c)) {
          sawDigit = true;
          j++;
        } else if (c === "," && j + 3 < src.length && /[0-9]{3}/.test(src.slice(j + 1, j + 4)) && !sawDot) {
          j++;
        } else if (c === "." && !sawDot) {
          sawDot = true;
          j++;
        } else {
          break;
        }
      }
      if (!sawDigit) return null;
      const numStr = src.slice(i, j).replace(/,/g, "");
      const numVal = Number(numStr);
      if (!Number.isFinite(numVal)) return null;
      out.push({ kind: "num", text: numStr, numVal });
      i = j;
      continue;
    }
    if (ch === "√") {
      out.push({ kind: "ident", text: "sqrt" });
      i++;
      continue;
    }
    if (MN_IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < src.length && MN_IDENT_PART.test(src[j])) j++;
      const word = src.slice(i, j);
      if (word.toLowerCase() === "of") {
        out.push({ kind: "op", text: "*" });
      } else {
        out.push({ kind: "ident", text: word });
      }
      i = j;
      continue;
    }
    return null;
  }
  return out;
}

function parseAndEvalMathExpr(
  rawExpr: string,
  scope: Map<string, number>,
  runningSum: number,
  angle: AngleUnit
): { value: number; hasComplexFeature: boolean; error?: boolean } | null {
  const rawTokens = tokenizeMathExpr(rawExpr);
  if (!rawTokens || rawTokens.length === 0) return null;
  const tokens = rawTokens;

  let pos = 0;
  let hasComplexFeature = false;

  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseExpression(): number {
    let left = parseTerm();
    while (peek()?.kind === "op" && (peek()!.text === "+" || peek()!.text === "-")) {
      const op = next()!.text;
      hasComplexFeature = true;
      const rightStart = pos;
      let right = parseTerm();
      // Handle relative percentage: 200 + 10% -> 220, 200 - 15% -> 170
      // (parsePostfix already divided by 100, so `right` is already 0.10 / 0.15)
      if (tokens[pos - 1]?.kind === "percent" && tokens.slice(rightStart, pos).length === 2) {
        right = left * right;
      }
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function startsImplicitMul(tok: MnToken | undefined): boolean {
    if (!tok) return false;
    return tok.kind === "lparen" || tok.kind === "ident" || tok.kind === "num";
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      const tok = peek();
      if (tok?.kind === "op" && (tok.text === "*" || tok.text === "/")) {
        const op = next()!.text;
        hasComplexFeature = true;
        const right = parsePower();
        left = op === "*" ? left * right : right === 0 ? NaN : left / right;
      } else if (startsImplicitMul(tok)) {
        // Implicit multiplication: 2pi, 3(4+5), 2a
        hasComplexFeature = true;
        const right = parsePower();
        left = left * right;
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek()?.kind === "op" && peek()!.text === "^") {
      next();
      hasComplexFeature = true;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    const tok = peek();
    if (tok?.kind === "op" && (tok.text === "+" || tok.text === "-")) {
      next();
      const v = parseUnary();
      return tok.text === "-" ? -v : v;
    }
    return parsePostfix();
  }

  function parsePostfix(): number {
    let val = parsePrimary();
    while (true) {
      const tok = peek();
      if (tok?.kind === "percent") {
        next();
        hasComplexFeature = true;
        val = val / 100;
      } else if (tok?.kind === "fact") {
        next();
        hasComplexFeature = true;
        val = factorial(val);
      } else {
        break;
      }
    }
    return val;
  }

  function parsePrimary(): number {
    const tok = next();
    if (!tok) return NaN;
    if (tok.kind === "num") return tok.numVal ?? NaN;
    if (tok.kind === "lparen") {
      hasComplexFeature = true;
      const v = parseExpression();
      if (peek()?.kind !== "rparen") return NaN;
      next();
      return v;
    }
    if (tok.kind === "ident") {
      const lower = tok.text.toLowerCase();
      if (lower in MN_FUNCTIONS) {
        hasComplexFeature = true;
        let arg: number;
        if (peek()?.kind === "lparen") {
          next();
          arg = parseExpression();
          if (peek()?.kind !== "rparen") return NaN;
          next();
        } else {
          arg = parseUnary();
        }
        return MN_FUNCTIONS[lower](arg, angle);
      }
      if (lower === "pi" || tok.text === "π") {
        hasComplexFeature = true;
        return Math.PI;
      }
      if (lower === "e") {
        hasComplexFeature = true;
        return Math.E;
      }
      if (lower === "sum" || lower === "tong_cong" || lower === "tổng_cộng") {
        hasComplexFeature = true;
        return runningSum;
      }
      if (scope.has(lower)) {
        hasComplexFeature = true;
        return scope.get(lower)!;
      }
      return NaN;
    }
    return NaN;
  }

  const value = parseExpression();
  if (pos !== tokens.length) return null;
  if (!Number.isFinite(value)) {
    return { value: NaN, hasComplexFeature, error: hasComplexFeature };
  }
  return { value: cleanFloat(value), hasComplexFeature };
}

function tryEvalConversion(
  exprBody: string,
  scope: Map<string, number>,
  runningSum: number,
  angle: AngleUnit,
  liveCurrencyRates?: Record<string, number>
): { value: number; targetShort: string } | null {
  const m = exprBody.match(/^(.+?)\s+([^\s]+)\s+(?:to|->|=>|sang|ra)\s+([^\s]+)$/i);
  if (!m) return null;
  const [, lhsRaw, fromRaw, toRaw] = m;
  const fromU = UNIT_LOOKUP.get(fromRaw.toLowerCase());
  const toU = UNIT_LOOKUP.get(toRaw.toLowerCase());
  if (!fromU || !toU || fromU.catId !== toU.catId) return null;
  const lhs = parseAndEvalMathExpr(lhsRaw.trim(), scope, runningSum, angle);
  if (!lhs || !Number.isFinite(lhs.value)) return null;
  const converted = convertUnitValue(
    lhs.value,
    fromU.catId,
    fromU.unitId,
    toU.unitId,
    liveCurrencyRates
  );
  if (!Number.isFinite(converted)) return null;
  return { value: cleanFloat(converted), targetShort: toU.short };
}

export function evaluateMathNotes(
  content: string,
  angle: AngleUnit,
  liveCurrencyRates?: Record<string, number>
): { lines: MathNoteLineResult[]; vars: Array<{ name: string; value: number; formatted: string }> } {
  const rawLines = content.split("\n");
  const scope = new Map<string, number>();
  const varDisplayNames = new Map<string, string>();
  const lines: MathNoteLineResult[] = [];
  let runningValues: number[] = [];

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      lines.push({ raw, hasEquals: false, displayResult: null, numericValue: null });
      continue;
    }

    // Section divider resets running sum (just like Apple Math Notes horizontal rule)
    if (/^(-{3,}|_{3,})$/.test(trimmed)) {
      runningValues = [];
      lines.push({ raw, hasEquals: false, displayResult: null, numericValue: null });
      continue;
    }

    // Strip optional label prefix before ":" (e.g. "Tiền nhà: 5000000 + 500000 =")
    let work = trimmed;
    const colonIdx = work.indexOf(":");
    if (colonIdx > 0 && !work.slice(0, colonIdx).includes("=")) {
      work = work.slice(colonIdx + 1).trim();
    }

    const hasTrailingEquals = work.endsWith("=");
    if (hasTrailingEquals) {
      work = work.slice(0, -1).trim();
    }

    const runningSum = runningValues.reduce((a, b) => a + b, 0);

    // Variable assignment: varName = expr
    let assignedVar: string | undefined;
    const assignMatch = work.match(/^([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.+)$/u);
    if (assignMatch && !work.includes("==")) {
      assignedVar = assignMatch[1];
      work = assignMatch[2].trim();
    }

    // 1. Try inline unit / currency conversion
    const conv = tryEvalConversion(work, scope, runningSum, angle, liveCurrencyRates);
    if (conv) {
      if (assignedVar) {
        scope.set(assignedVar.toLowerCase(), conv.value);
        varDisplayNames.set(assignedVar.toLowerCase(), assignedVar);
      }
      runningValues.push(conv.value);
      const formatted = `${formatCalcNumber(conv.value)} ${conv.targetShort}`;
      lines.push({
        raw,
        hasEquals: hasTrailingEquals,
        displayResult: hasTrailingEquals ? formatted : `= ${formatted}`,
        numericValue: conv.value,
        assignedVar,
      });
      continue;
    }

    // 2. Try arithmetic / variable / function expression
    const parsed = parseAndEvalMathExpr(work, scope, runningSum, angle);
    if (parsed) {
      if (parsed.error) {
        lines.push({
          raw,
          hasEquals: hasTrailingEquals,
          displayResult: hasTrailingEquals ? "Lỗi" : "= Lỗi",
          numericValue: null,
          assignedVar,
          isError: true,
        });
        continue;
      }

      if (assignedVar) {
        scope.set(assignedVar.toLowerCase(), parsed.value);
        varDisplayNames.set(assignedVar.toLowerCase(), assignedVar);
      }

      const shouldShow =
        hasTrailingEquals ||
        parsed.hasComplexFeature;

      if (shouldShow || assignedVar) {
        runningValues.push(parsed.value);
      }

      if (shouldShow) {
        const formatted = formatCalcNumber(parsed.value);
        lines.push({
          raw,
          hasEquals: hasTrailingEquals,
          displayResult: hasTrailingEquals ? formatted : `= ${formatted}`,
          numericValue: parsed.value,
          assignedVar,
        });
      } else {
        lines.push({
          raw,
          hasEquals: false,
          displayResult: null,
          numericValue: assignedVar ? parsed.value : null,
          assignedVar,
        });
      }
      continue;
    }

    lines.push({ raw, hasEquals: false, displayResult: null, numericValue: null });
  }

  const vars = Array.from(scope.entries()).map(([k, v]) => ({
    name: varDisplayNames.get(k) ?? k,
    value: v,
    formatted: formatCalcNumber(v),
  }));
  return { lines, vars };
}
