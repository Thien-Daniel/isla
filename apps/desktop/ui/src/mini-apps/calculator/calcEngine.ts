/*
 * iSla Calculator Core Engine (100% Clean-Room MIT)
 * Supports Basic, Scientific, RPN Stack, Programmer (64-bit BigInt), and Unit Conversion.
 */

export type CalcMode = "basic" | "scientific" | "programmer";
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
    id: "currency",
    name: "Tiền tệ",
    defaultFrom: "usd",
    defaultTo: "vnd",
    units: [
      linearUnit("usd", "USD", "Đô la Mỹ", 1),
      linearUnit("vnd", "VND", "Đồng Việt Nam", 1 / 25450),
      linearUnit("eur", "EUR", "Euro", 1.08),
      linearUnit("jpy", "JPY", "Yên Nhật", 1 / 154),
      linearUnit("gbp", "GBP", "Bảng Anh", 1.27),
      linearUnit("krw", "KRW", "Won Hàn Quốc", 1 / 1385),
      linearUnit("cny", "CNY", "Nhân dân tệ", 1 / 7.24),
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

export function convertUnitValue(
  value: number,
  categoryId: string,
  fromUnitId: string,
  toUnitId: string
): number {
  if (!Number.isFinite(value)) return NaN;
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
