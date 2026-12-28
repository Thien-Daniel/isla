import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AngleUnit,
  BinaryOp,
  CalcMode,
  CurrencyRatesState,
  ExprToken,
  HistoryEntry,
  MathNoteDoc,
  ProgBase,
  ProgWordSize,
  UNIT_CATEGORIES,
  UnaryOp,
  applyBinaryOp,
  applyUnaryOp,
  binaryOpSymbol,
  cleanFloat,
  convertUnitValue,
  evaluateMathNotes,
  evaluateTokens,
  fetchLiveCurrencyRates,
  formatBuffer,
  formatCalcNumber,
  formatProgValue,
  formatTokensPreview,
  loadCachedCurrencyRates,
  maskWord,
  toSignedBigInt,
  unaryOpLabel,
} from "./calcEngine";
import { tr } from "../../i18n";
import { scheduleMiniAppReveal } from "../miniAppReady";
import "./calculator.css";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const STORAGE_HISTORY = "isla.calc.history.v1";
const STORAGE_PREFS = "isla.calc.prefs.v1";
const STORAGE_MATH_NOTES = "isla.calc.math_notes.v1";

const DEFAULT_MATH_NOTE_BODY = `gia = 50000
so_luong = 3
Tiền hàng: gia * so_luong =
Giảm giá 15%: gia * so_luong - 15% =
100 USD to VND =
15 km -> mi =
sum =`;

function loadMathNotes(): MathNoteDoc[] {
  try {
    const raw = localStorage.getItem(STORAGE_MATH_NOTES);
    if (raw) {
      const parsed = JSON.parse(raw) as MathNoteDoc[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [
    {
      id: `mn-${Date.now()}`,
      title: "Bảng tính nhanh",
      content: DEFAULT_MATH_NOTE_BODY,
      updatedAt: Date.now(),
    },
  ];
}

interface CalcPrefs {
  mode: CalcMode;
  rpnMode: boolean;
  convertMode: boolean;
  sidebarOpen: boolean;
  angleUnit: AngleUnit;
  catId: string;
  fromUnit: string;
  toUnit: string;
}

function loadPrefs(): CalcPrefs {
  const defaults: CalcPrefs = {
    mode: "basic",
    rpnMode: false,
    convertMode: false,
    sidebarOpen: false,
    angleUnit: "deg",
    catId: "currency",
    fromUnit: "usd",
    toUnit: "vnd",
  };
  try {
    const raw = localStorage.getItem(STORAGE_PREFS);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<CalcPrefs>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

/* ============================================================================
   1:1 macOS Liquid Glass Vector Icons (Clean-Room Original SVGs)
   ============================================================================ */
function SidebarToggleIcon() {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="16" height="12" rx="2.6" stroke="currentColor" stroke-width="1.35" />
      <line x1="6.3" y1="1.3" x2="6.3" y2="12.7" stroke="currentColor" stroke-width="1.3" />
      <line x1="2.9" y1="4.4" x2="4.6" y2="4.4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
      <line x1="2.9" y1="7" x2="4.6" y2="7" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
      <line x1="2.9" y1="9.6" x2="4.6" y2="9.6" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
    </svg>
  );
}

function MiniCalculatorIcon() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="1" width="11" height="14" rx="2.3" fill="currentColor" />
      <rect x="3.2" y="2.6" width="7.6" height="3.1" rx="0.8" fill="#1f2224" />
      <circle cx="4.2" cy="8.1" r="0.85" fill="#1f2224" />
      <circle cx="7" cy="8.1" r="0.85" fill="#1f2224" />
      <circle cx="9.8" cy="8.1" r="0.85" fill="#1f2224" />
      <circle cx="4.2" cy="10.4" r="0.85" fill="#1f2224" />
      <circle cx="7" cy="10.4" r="0.85" fill="#1f2224" />
      <circle cx="9.8" cy="10.4" r="0.85" fill="#1f2224" />
      <circle cx="4.2" cy="12.7" r="0.85" fill="#1f2224" />
      <circle cx="7" cy="12.7" r="0.85" fill="#1f2224" />
      <circle cx="9.8" cy="12.7" r="0.85" fill="#1f2224" />
    </svg>
  );
}

function BackspaceKeyIcon() {
  return (
    <svg width="22" height="16" viewBox="0 0 24 18" fill="none" aria-hidden="true">
      <path
        d="M8.4 2.2H19.8C21.015 2.2 22 3.185 22 4.4V13.6C22 14.815 21.015 15.8 19.8 15.8H8.4C7.72 15.8 7.08 15.485 6.66 14.95L2.48 9.62C2.17 9.255 2.17 8.745 2.48 8.38L6.66 3.05C7.08 2.515 7.72 2.2 8.4 2.2Z"
        stroke="currentColor"
        stroke-width="1.55"
        stroke-linejoin="round"
      />
      <path
        d="M11.6 6.4L16.8 11.6M16.8 6.4L11.6 11.6"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
      />
    </svg>
  );
}

function PlusMinusKeyIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 22 22" fill="none" aria-hidden="true">
      {/* Upper-left plus */}
      <path d="M5.5 4.2V9.8M2.7 7H8.3" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" />
      {/* Diagonal slash */}
      <path d="M15.4 4.8L6.6 17.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" />
      {/* Lower-right minus */}
      <path d="M13.5 16.4H19.1" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" />
    </svg>
  );
}

function SwapArrowsIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M4.5 11.5V2.5M4.5 2.5L2.2 4.8M4.5 2.5L6.8 4.8"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M9.5 2.5V11.5M9.5 11.5L7.2 9.2M9.5 11.5L11.8 9.2"
        stroke="currentColor"
        stroke-width="1.35"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M2.5 7.4L5.6 10.5L11.5 3.6"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M3 4.5L6 7.5L9 4.5"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

/* ============================================================================
   Main Calculator Application
   ============================================================================ */
export function CalculatorApp() {
  const initialPrefs = loadPrefs();

  const [mode, setMode] = createSignal<CalcMode>(initialPrefs.mode);
  const [rpnMode, setRpnMode] = createSignal<boolean>(initialPrefs.rpnMode);
  const [convertMode, setConvertMode] = createSignal<boolean>(initialPrefs.convertMode);
  const [sidebarOpen, setSidebarOpen] = createSignal<boolean>(initialPrefs.sidebarOpen);
  const [sidebarVisualOpen, setSidebarVisualOpen] = createSignal<boolean>(initialPrefs.sidebarOpen);
  const [windowHasSidebarSpace, setWindowHasSidebarSpace] = createSignal<boolean>(
    initialPrefs.sidebarOpen
  );
  const [angleUnit, setAngleUnit] = createSignal<AngleUnit>(initialPrefs.angleUnit);
  const [secondFn, setSecondFn] = createSignal<boolean>(false);

  let stageRef: HTMLDivElement | undefined;
  let sidebarCloseTimer: number | undefined;

  // Popovers
  const [menuOpen, setMenuOpen] = createSignal<boolean>(false);
  const [pickerOpen, setPickerOpen] = createSignal<null | "cat" | "from" | "to">(null);

  // History
  const [history, setHistory] = createSignal<HistoryEntry[]>(loadHistory());

  // Standard / Scientific / RPN State
  const [buffer, setBuffer] = createSignal<string>("0");
  const [freshEntry, setFreshEntry] = createSignal<boolean>(true);
  const [tokens, setTokens] = createSignal<ExprToken[]>([]);
  const [lastExpr, setLastExpr] = createSignal<string>("");
  const [rpnStack, setRpnStack] = createSignal<number[]>([]);
  const [memory, setMemory] = createSignal<number>(0);
  const [hasError, setHasError] = createSignal<boolean>(false);

  // Unit Converter State
  const [catId, setCatId] = createSignal<string>(initialPrefs.catId);
  const [fromUnitId, setFromUnitId] = createSignal<string>(initialPrefs.fromUnit);
  const [toUnitId, setToUnitId] = createSignal<string>(initialPrefs.toUnit);
  const [activeConvertRow, setActiveConvertRow] = createSignal<"from" | "to">("from");
  const [currencyState, setCurrencyState] = createSignal<CurrencyRatesState>(
    loadCachedCurrencyRates()
  );

  // Math Notes State
  const [mathNotes, setMathNotes] = createSignal<MathNoteDoc[]>(loadMathNotes());
  const [activeMathNoteId, setActiveMathNoteId] = createSignal<string>(mathNotes()[0]?.id ?? "");
  const [mnCopyToast, setMnCopyToast] = createSignal<boolean>(false);
  let mnTextareaRef: HTMLTextAreaElement | undefined;
  let mnMirrorRef: HTMLDivElement | undefined;
  let mnToastTimer: number | undefined;

  const activeMathNote = createMemo<MathNoteDoc | null>(
    () => mathNotes().find((n) => n.id === activeMathNoteId()) ?? mathNotes()[0] ?? null
  );

  const mathEval = createMemo(() => {
    const doc = activeMathNote();
    if (!doc) return { lines: [], vars: [] };
    return evaluateMathNotes(doc.content, angleUnit(), currencyState().rates);
  });

  function persistMathNotes(next: MathNoteDoc[]) {
    setMathNotes(next);
    try {
      localStorage.setItem(STORAGE_MATH_NOTES, JSON.stringify(next));
    } catch {}
  }

  function createNewMathNote() {
    const item: MathNoteDoc = {
      id: `mn-${Date.now()}`,
      title: `Ghi chú ${mathNotes().length + 1}`,
      content: "",
      updatedAt: Date.now(),
    };
    persistMathNotes([item, ...mathNotes()]);
    setActiveMathNoteId(item.id);
    requestAnimationFrame(() => mnTextareaRef?.focus());
  }

  function updateActiveMathNote(patch: Partial<MathNoteDoc>) {
    const cur = activeMathNote();
    if (!cur) return;
    persistMathNotes(
      mathNotes().map((n) => (n.id === cur.id ? { ...n, ...patch, updatedAt: Date.now() } : n))
    );
  }

  function deleteMathNote(id: string, e: MouseEvent) {
    e.stopPropagation();
    const next = mathNotes().filter((n) => n.id !== id);
    if (next.length === 0) {
      const fresh: MathNoteDoc = {
        id: `mn-${Date.now()}`,
        title: "Bảng tính nhanh",
        content: "",
        updatedAt: Date.now(),
      };
      persistMathNotes([fresh]);
      setActiveMathNoteId(fresh.id);
      return;
    }
    persistMathNotes(next);
    if (activeMathNoteId() === id) setActiveMathNoteId(next[0].id);
  }

  function copyMathNoteWithResults() {
    const doc = activeMathNote();
    if (!doc) return;
    const text = mathEval()
      .lines.map((l) => {
        if (!l.displayResult) return l.raw;
        return `${l.raw} ${l.displayResult}`;
      })
      .join("\n");
    void navigator.clipboard?.writeText(`${doc.title}\n${text}`).catch(() => {});
    window.clearTimeout(mnToastTimer);
    setMnCopyToast(true);
    mnToastTimer = window.setTimeout(() => setMnCopyToast(false), 1600);
  }

  function syncMathNoteScroll() {
    if (mnMirrorRef && mnTextareaRef) {
      mnMirrorRef.scrollTop = mnTextareaRef.scrollTop;
      mnMirrorRef.scrollLeft = mnTextareaRef.scrollLeft;
    }
  }

  // Programmer 64-bit BigInt State
  const [progBase, setProgBase] = createSignal<ProgBase>(10);
  const [progBits, setProgBits] = createSignal<ProgWordSize>(64);
  const [progVal, setProgVal] = createSignal<bigint>(0n);
  const [progAcc, setProgAcc] = createSignal<bigint | null>(null);
  const [progOp, setProgOp] = createSignal<string | null>(null);
  const [progFresh, setProgFresh] = createSignal<boolean>(true);

  const isWide = createMemo(
    () => mode() === "scientific" || mode() === "programmer" || mode() === "math_notes"
  );

  // Persist user prefs
  createEffect(() => {
    const prefs: CalcPrefs = {
      mode: mode(),
      rpnMode: rpnMode(),
      convertMode: convertMode(),
      sidebarOpen: sidebarOpen(),
      angleUnit: angleUnit(),
      catId: catId(),
      fromUnit: fromUnitId(),
      toUnit: toUnitId(),
    };
    try {
      localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs));
    } catch {}
  });

  let lastSentSizeKey = "244x440";
  let isInitialSizeSync = true;
  let initialResizePromise: Promise<void> = Promise.resolve();

  function requestWindowSize(w: number, h: number, shiftX = 0): Promise<void> {
    const key = `${w}x${h}`;
    if (!IS_TAURI || key === lastSentSizeKey) return Promise.resolve();
    lastSentSizeKey = key;
    return invoke("resize_mini_window", { width: w, height: h, shiftX })
      .then(() => {})
      .catch(() => {});
  }

  // Expand sidebar to the LEFT: shift window left by 218px while .calc-main stays pinned on the right!
  function toggleSidebar(next?: boolean) {
    const target = next ?? !sidebarOpen();
    if (target === sidebarOpen()) return;
    window.clearTimeout(sidebarCloseTimer);
    setSidebarOpen(target);
    const convActive =
      convertMode() && mode() !== "programmer" && mode() !== "math_notes";

    if (target) {
      const [w, h] = computeWindowSize(mode(), true, convActive);
      setWindowHasSidebarSpace(true);
      void requestWindowSize(w, h, -218).finally(() => {
        requestAnimationFrame(() => setSidebarVisualOpen(true));
      });
    } else {
      setSidebarVisualOpen(false);
      sidebarCloseTimer = window.setTimeout(() => {
        const [w, h] = computeWindowSize(mode(), false, convActive);
        void requestWindowSize(w, h, 218);
        setWindowHasSidebarSpace(false);
      }, 235);
    }
  }

  function computeWindowSize(m: CalcMode, sb: boolean, conv: boolean): [number, number] {
    const sidebarW = sb ? 218 : 0;
    if (m === "programmer") {
      return [520 + sidebarW, 494];
    }
    if (m === "math_notes") {
      return [540 + sidebarW, 520];
    }
    const baseW = m === "scientific" ? 580 : 244;
    const baseH = conv ? 464 : 440;
    return [baseW + sidebarW, baseH];
  }

  createEffect(() => {
    const m = mode();
    const sb = windowHasSidebarSpace();
    const conv = convertMode() && m !== "programmer" && m !== "math_notes";
    const [w, h] = computeWindowSize(m, sb, conv);
    if (isInitialSizeSync) {
      isInitialSizeSync = false;
      if (w !== 244 || h !== 440) {
        const shiftX = Math.round((244 - w) / 2);
        initialResizePromise = requestWindowSize(w, h, shiftX);
      }
      return;
    }
    void requestWindowSize(w, h, 0);
  });

  function pushHistory(expr: string, rawValue: number) {
    if (!Number.isFinite(rawValue)) return;
    const formatted = formatCalcNumber(rawValue);
    const entry: HistoryEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      expr,
      result: formatted,
      rawValue,
      timestamp: Date.now(),
    };
    const next = [entry, ...history()].slice(0, 60);
    setHistory(next);
    try {
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(next));
    } catch {}
  }

  function clearHistory() {
    setHistory([]);
    try {
      localStorage.removeItem(STORAGE_HISTORY);
    } catch {}
  }

  function currentNumber(): number {
    if (hasError()) return 0;
    const n = Number(buffer());
    return Number.isFinite(n) ? n : 0;
  }

  function setNumericResult(val: number) {
    if (!Number.isFinite(val)) {
      setHasError(true);
      setBuffer("Không xác định");
      setFreshEntry(true);
      return;
    }
    const clean = cleanFloat(val);
    setHasError(false);
    setBuffer(String(clean));
    setFreshEntry(true);
  }

  /* ==========================================================================
     Standard, Scientific & RPN Input Handlers
     ========================================================================== */
  function handleClearAll() {
    setBuffer("0");
    setFreshEntry(true);
    setTokens([]);
    setLastExpr("");
    setHasError(false);
    if (rpnMode()) {
      setRpnStack([]);
    }
  }

  function handleBackspace() {
    if (hasError()) {
      handleClearAll();
      return;
    }
    if (freshEntry()) {
      setBuffer("0");
      return;
    }
    const cur = buffer();
    if (cur.length <= 1 || (cur.length === 2 && cur.startsWith("-"))) {
      setBuffer("0");
      setFreshEntry(true);
    } else {
      setBuffer(cur.slice(0, -1));
    }
  }

  function handleDigit(d: string) {
    if (hasError()) {
      setHasError(false);
      setTokens([]);
      setLastExpr("");
      setBuffer(d === "." ? "0." : d);
      setFreshEntry(false);
      return;
    }

    if (freshEntry()) {
      if (tokens().length === 0) setLastExpr("");
      setBuffer(d === "." ? "0." : d);
      setFreshEntry(false);
      return;
    }

    const cur = buffer();
    if (d === ".") {
      if (cur.includes(".") || cur.includes("e")) return;
      setBuffer(cur + ".");
      return;
    }
    if (cur.replace(/[^0-9]/g, "").length >= 15) return;
    if (cur === "0") {
      setBuffer(d);
    } else if (cur === "-0") {
      setBuffer("-" + d);
    } else {
      setBuffer(cur + d);
    }
  }

  function handleEE() {
    if (hasError()) return;
    const cur = buffer();
    if (cur.includes("e")) return;
    setBuffer(cur + "e");
    setFreshEntry(false);
  }

  function handleToggleSign() {
    if (hasError()) return;
    const cur = buffer();
    if (cur.includes("e")) {
      const [m, exp] = cur.split("e");
      if (exp.startsWith("-")) {
        setBuffer(`${m}e${exp.slice(1)}`);
      } else {
        setBuffer(`${m}e-${exp}`);
      }
      return;
    }
    if (cur === "0") return;
    if (cur.startsWith("-")) {
      setBuffer(cur.slice(1));
    } else {
      setBuffer("-" + cur);
    }
  }

  function handlePercent() {
    if (hasError()) return;
    const val = currentNumber();
    if (!rpnMode()) {
      const toks = tokens();
      const lastTok = toks[toks.length - 1];
      if (lastTok && lastTok.kind === "op" && (lastTok.op === "+" || lastTok.op === "−")) {
        // Compute relative percentage of running base (e.g. 200 + 10% -> 20)
        const prefixVal = evaluateTokens(toks.slice(0, -1));
        if (Number.isFinite(prefixVal)) {
          setNumericResult((prefixVal * val) / 100);
          setFreshEntry(false);
          return;
        }
      }
    }
    setNumericResult(val / 100);
    setFreshEntry(false);
  }

  function handleConstant(val: number) {
    setHasError(false);
    setBuffer(String(cleanFloat(val)));
    setFreshEntry(false);
  }

  function handleUnary(op: UnaryOp) {
    if (hasError()) return;
    const x = currentNumber();
    const res = applyUnaryOp(x, op, angleUnit());
    const label = unaryOpLabel(op, formatCalcNumber(x));
    setNumericResult(res);
    if (tokens().length === 0 && !rpnMode()) {
      setLastExpr(label);
    }
    if (Number.isFinite(res)) {
      pushHistory(label, res);
    }
  }

  function handleBinaryOp(op: BinaryOp) {
    if (hasError()) return;

    if (rpnMode()) {
      const stack = rpnStack();
      const x = currentNumber();
      if (stack.length === 0) return;
      const y = stack[stack.length - 1];
      const nextStack = stack.slice(0, -1);
      const res = applyBinaryOp(y, x, op);
      setRpnStack(nextStack);
      setNumericResult(res);
      const exprText = `${formatCalcNumber(y)}${binaryOpSymbol(op)}${formatCalcNumber(x)}`;
      setLastExpr(exprText);
      if (Number.isFinite(res)) pushHistory(exprText, res);
      return;
    }

    const toks = [...tokens()];
    if (freshEntry() && toks.length > 0 && toks[toks.length - 1].kind === "op") {
      toks[toks.length - 1] = { kind: "op", op };
      setTokens(toks);
      return;
    }

    const cur = currentNumber();
    if (toks.length === 0 || toks[toks.length - 1].kind !== "rparen") {
      toks.push({ kind: "num", value: cur, text: formatCalcNumber(cur) });
    }
    toks.push({ kind: "op", op });
    setTokens(toks);
    setFreshEntry(true);
  }

  function handleParen(kind: "lparen" | "rparen") {
    if (rpnMode()) return;
    if (hasError()) handleClearAll();
    const toks = [...tokens()];
    if (kind === "lparen") {
      if (!freshEntry()) {
        const cur = currentNumber();
        toks.push({ kind: "num", value: cur, text: formatCalcNumber(cur) });
        toks.push({ kind: "op", op: "×" });
      } else if (toks.length > 0 && toks[toks.length - 1].kind === "rparen") {
        toks.push({ kind: "op", op: "×" });
      }
      toks.push({ kind: "lparen" });
      setTokens(toks);
      setFreshEntry(true);
    } else {
      const opens = toks.filter((t) => t.kind === "lparen").length;
      const closes = toks.filter((t) => t.kind === "rparen").length;
      if (opens <= closes) return;
      if (toks.length === 0 || toks[toks.length - 1].kind !== "rparen") {
        const cur = currentNumber();
        toks.push({ kind: "num", value: cur, text: formatCalcNumber(cur) });
      }
      toks.push({ kind: "rparen" });
      setTokens(toks);
      setFreshEntry(true);
    }
  }

  function handleEqualsOrEnter() {
    if (hasError()) {
      handleClearAll();
      return;
    }

    if (rpnMode()) {
      const x = currentNumber();
      setRpnStack([...rpnStack(), x].slice(-8));
      setBuffer(String(cleanFloat(x)));
      setFreshEntry(true);
      return;
    }

    const toks = [...tokens()];
    if (toks.length === 0) return;

    const last = toks[toks.length - 1];
    if (last.kind === "op" || last.kind === "lparen") {
      const cur = currentNumber();
      toks.push({ kind: "num", value: cur, text: formatCalcNumber(cur) });
    }

    // Auto-close unmatched parentheses
    const opens = toks.filter((t) => t.kind === "lparen").length;
    const closes = toks.filter((t) => t.kind === "rparen").length;
    for (let i = 0; i < opens - closes; i++) {
      toks.push({ kind: "rparen" });
    }

    const exprStr = formatTokensPreview(toks);
    const res = evaluateTokens(toks);
    setTokens([]);
    setLastExpr(exprStr);
    setNumericResult(res);
    if (Number.isFinite(res)) {
      pushHistory(exprStr, res);
    }
  }

  function handleRpnSwap() {
    const stack = rpnStack();
    if (stack.length === 0) return;
    const y = stack[stack.length - 1];
    const x = currentNumber();
    setRpnStack([...stack.slice(0, -1), x]);
    setBuffer(String(cleanFloat(y)));
    setFreshEntry(true);
  }

  function handleRpnRollDown() {
    const stack = rpnStack();
    if (stack.length === 0) return;
    const x = currentNumber();
    const y = stack[stack.length - 1];
    setRpnStack([x, ...stack.slice(0, -1)]);
    setBuffer(String(cleanFloat(y)));
    setFreshEntry(true);
  }

  function handleMemory(action: "mc" | "m+" | "m-" | "mr") {
    if (action === "mc") {
      setMemory(0);
    } else if (action === "m+") {
      setMemory(cleanFloat(memory() + currentNumber()));
      setFreshEntry(true);
    } else if (action === "m-") {
      setMemory(cleanFloat(memory() - currentNumber()));
      setFreshEntry(true);
    } else if (action === "mr") {
      setHasError(false);
      setBuffer(String(cleanFloat(memory())));
      setFreshEntry(false);
    }
  }

  /* ==========================================================================
     Unit Converter Helpers
     ========================================================================== */
  const currentCategory = createMemo(
    () => UNIT_CATEGORIES.find((c) => c.id === catId()) ?? UNIT_CATEGORIES[0]
  );

  const fromUnitDef = createMemo(
    () =>
      currentCategory().units.find((u) => u.id === fromUnitId()) ?? currentCategory().units[0]
  );

  const toUnitDef = createMemo(
    () =>
      currentCategory().units.find((u) => u.id === toUnitId()) ??
      currentCategory().units[1] ??
      currentCategory().units[0]
  );

  const activeInputText = createMemo(() =>
    hasError() ? "Không xác định" : formatBuffer(buffer())
  );

  const convertedOutputText = createMemo(() => {
    if (hasError()) return "Không xác định";
    const srcVal = currentNumber();
    const fx = currencyState().rates;
    const converted =
      activeConvertRow() === "from"
        ? convertUnitValue(srcVal, catId(), fromUnitDef().id, toUnitDef().id, fx)
        : convertUnitValue(srcVal, catId(), toUnitDef().id, fromUnitDef().id, fx);
    return formatCalcNumber(converted, 10);
  });

  const currencyRateLabel = createMemo(() => {
    if (catId() !== "currency") return "";
    const unitRate = convertUnitValue(
      1,
      "currency",
      fromUnitDef().id,
      toUnitDef().id,
      currencyState().rates
    );
    if (!Number.isFinite(unitRate)) return "";
    return `1 ${fromUnitDef().short} ≈ ${formatCalcNumber(unitRate, 6)} ${toUnitDef().short}`;
  });

  function selectCategory(id: string) {
    const cat = UNIT_CATEGORIES.find((c) => c.id === id);
    if (!cat) return;
    setCatId(cat.id);
    setFromUnitId(cat.defaultFrom);
    setToUnitId(cat.defaultTo);
    setPickerOpen(null);
  }

  function swapConvertUnits() {
    const oldFrom = fromUnitId();
    const oldTo = toUnitId();
    setFromUnitId(oldTo);
    setToUnitId(oldFrom);
  }

  function focusConvertRow(row: "from" | "to") {
    if (activeConvertRow() === row) return;
    const srcVal = currentNumber();
    const fx = currencyState().rates;
    const converted =
      activeConvertRow() === "from"
        ? convertUnitValue(srcVal, catId(), fromUnitDef().id, toUnitDef().id, fx)
        : convertUnitValue(srcVal, catId(), toUnitDef().id, fromUnitDef().id, fx);
    setActiveConvertRow(row);
    if (Number.isFinite(converted)) {
      setBuffer(String(cleanFloat(converted)));
      setFreshEntry(true);
    }
  }

  /* ==========================================================================
     Programmer Mode Handlers (64-bit BigInt)
     ========================================================================== */
  function progDigit(ch: string) {
    const d = parseInt(ch, 16);
    if (Number.isNaN(d) || d >= progBase()) return;
    const baseBig = BigInt(progBase());
    const next = progFresh() ? BigInt(d) : progVal() * baseBig + BigInt(d);
    setProgVal(maskWord(next, progBits()));
    setProgFresh(false);
  }

  function progBackspace() {
    if (progFresh()) {
      setProgVal(0n);
      return;
    }
    const baseBig = BigInt(progBase());
    setProgVal(maskWord(progVal() / baseBig, progBits()));
  }

  function progClear() {
    setProgVal(0n);
    setProgAcc(null);
    setProgOp(null);
    setProgFresh(true);
  }

  function progApplyBin(a: bigint, b: bigint, op: string): bigint {
    const bits = progBits();
    const sa = toSignedBigInt(a, bits);
    const sb = toSignedBigInt(b, bits);
    switch (op) {
      case "+":
        return maskWord(sa + sb, bits);
      case "−":
        return maskWord(sa - sb, bits);
      case "×":
        return maskWord(sa * sb, bits);
      case "÷":
        return sb === 0n ? 0n : maskWord(sa / sb, bits);
      case "AND":
        return maskWord(a & b, bits);
      case "OR":
        return maskWord(a | b, bits);
      case "XOR":
        return maskWord(a ^ b, bits);
      case "<<":
        return maskWord(a << (b & 63n), bits);
      case ">>":
        return maskWord(a >> (b & 63n), bits);
      default:
        return b;
    }
  }

  function progChooseOp(op: string) {
    if (progAcc() !== null && progOp() && !progFresh()) {
      const res = progApplyBin(progAcc()!, progVal(), progOp()!);
      setProgVal(res);
      setProgAcc(res);
    } else {
      setProgAcc(progVal());
    }
    setProgOp(op);
    setProgFresh(true);
  }

  function progEquals() {
    if (progAcc() === null || !progOp()) return;
    const res = progApplyBin(progAcc()!, progVal(), progOp()!);
    setProgVal(res);
    setProgAcc(null);
    setProgOp(null);
    setProgFresh(true);
  }

  function progUnary(kind: "NOT" | "2S" | "ROL" | "ROR" | "SHL1" | "SHR1" | "FF" | "00") {
    const bits = progBits();
    const cur = maskWord(progVal(), bits);
    const bBig = BigInt(bits);
    if (kind === "NOT") setProgVal(maskWord(~cur, bits));
    else if (kind === "2S") setProgVal(maskWord(~cur + 1n, bits));
    else if (kind === "SHL1") setProgVal(maskWord(cur << 1n, bits));
    else if (kind === "SHR1") setProgVal(maskWord(cur >> 1n, bits));
    else if (kind === "ROL") {
      const msb = (cur >> (bBig - 1n)) & 1n;
      setProgVal(maskWord((cur << 1n) | msb, bits));
    } else if (kind === "ROR") {
      const lsb = cur & 1n;
      setProgVal(maskWord((cur >> 1n) | (lsb << (bBig - 1n)), bits));
    } else if (kind === "FF") {
      setProgVal(maskWord((cur << 8n) | 0xffn, bits));
    } else if (kind === "00") {
      setProgVal(maskWord(cur << 8n, bits));
    }
    setProgFresh(true);
  }

  function toggleProgBit(bitIndex: number) {
    const mask = 1n << BigInt(bitIndex);
    setProgVal(maskWord(progVal() ^ mask, progBits()));
    setProgFresh(true);
  }

  /* ==========================================================================
     Window Controls & Keyboard Shortcuts
     ========================================================================== */
  function closeWin() {
    if (IS_TAURI) void getCurrentWindow().close();
    else window.location.hash = "#notch";
  }

  function minWin() {
    if (IS_TAURI) void getCurrentWindow().minimize();
  }

  function startDrag(e: MouseEvent) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    if (el.closest("button") || el.closest(".calc-traffic")) return;
    if (IS_TAURI) void getCurrentWindow().startDragging();
  }

  function switchMode(next: CalcMode) {
    setMode(next);
    if (next === "programmer" || next === "math_notes") {
      setConvertMode(false);
    }
    setMenuOpen(false);
  }

  function toggleRpn() {
    const next = !rpnMode();
    setRpnMode(next);
    setTokens([]);
    setRpnStack([]);
    setLastExpr("");
    setMenuOpen(false);
  }

  function toggleConvert() {
    if (mode() === "programmer" || mode() === "math_notes") return;
    setConvertMode(!convertMode());
    setMenuOpen(false);
  }

  onMount(() => {
    document.title = "Máy tính";
    stageRef?.focus();
    void initialResizePromise.finally(() => scheduleMiniAppReveal());
    void fetchLiveCurrencyRates().then((next) => setCurrencyState(next));

    const extractDigit = (e: KeyboardEvent): string | null => {
      if (e.ctrlKey || e.metaKey || e.altKey) return null;
      if (/^[0-9]$/.test(e.key)) return e.key;
      // Support physical Digit/Numpad keys even when Vietnamese keyboard layout (ă/â/ê/ô/đ) is active!
      if (!e.shiftKey && /^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
      if (/^Numpad[0-9]$/.test(e.code)) return e.code.slice(6);
      return null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;

      // Mode & View Shortcuts matching Image 1
      if (ctrl && (e.key === "1" || e.code === "Digit1")) {
        e.preventDefault();
        switchMode("basic");
        return;
      }
      if (ctrl && (e.key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        switchMode("scientific");
        return;
      }
      if (ctrl && (e.key === "3" || e.code === "Digit3")) {
        e.preventDefault();
        switchMode("programmer");
        return;
      }
      if (ctrl && (e.key === "4" || e.code === "Digit4")) {
        e.preventDefault();
        switchMode("math_notes");
        return;
      }
      if (ctrl && (e.key === "h" || e.key === "H" || e.code === "KeyH")) {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      // Let native typing & Vietnamese IME work freely in Math Notes / inputs
      const targetEl = e.target as HTMLElement | null;
      const isEditable =
        mode() === "math_notes" ||
        targetEl?.tagName === "INPUT" ||
        targetEl?.tagName === "TEXTAREA";
      if (isEditable) {
        if (e.key === "Escape" && (menuOpen() || pickerOpen())) {
          e.preventDefault();
          setMenuOpen(false);
          setPickerOpen(null);
        }
        return;
      }

      if (ctrl && (e.key === "r" || e.key === "R" || e.code === "KeyR")) {
        e.preventDefault();
        if (mode() !== "programmer") toggleRpn();
        return;
      }
      if (ctrl && (e.key === "c" || e.key === "C" || e.code === "KeyC")) {
        e.preventDefault();
        const text =
          mode() === "programmer"
            ? formatProgValue(progVal(), progBase(), progBits())
            : formatBuffer(buffer()).replace(/−/g, "-").replace(/,/g, "");
        void navigator.clipboard?.writeText(text).catch(() => {});
        return;
      }
      if (ctrl && (e.key === "v" || e.key === "V" || e.code === "KeyV")) {
        e.preventDefault();
        void navigator.clipboard
          ?.readText()
          .then((txt) => {
            const cleaned = txt.trim().replace(/,/g, "").replace(/−/g, "-");
            const num = Number(cleaned);
            if (Number.isFinite(num) && mode() !== "programmer") {
              setNumericResult(num);
              setFreshEntry(false);
            }
          })
          .catch(() => {});
        return;
      }

      if (e.key === "Escape" || e.key === "Delete") {
        e.preventDefault();
        if (menuOpen() || pickerOpen()) {
          setMenuOpen(false);
          setPickerOpen(null);
          return;
        }
        if (mode() === "programmer") progClear();
        else handleClearAll();
        return;
      }

      const digit = extractDigit(e);

      if (mode() === "programmer") {
        if (digit !== null) {
          e.preventDefault();
          progDigit(digit);
        } else if (!ctrl && /^[a-fA-F]$/.test(e.key)) {
          e.preventDefault();
          progDigit(e.key.toUpperCase());
        } else if (e.key === "Backspace") {
          e.preventDefault();
          progBackspace();
        } else if (e.key === "+" || e.code === "NumpadAdd") {
          e.preventDefault();
          progChooseOp("+");
        } else if (e.key === "-" || e.code === "NumpadSubtract") {
          e.preventDefault();
          progChooseOp("−");
        } else if (e.key === "*" || e.code === "NumpadMultiply") {
          e.preventDefault();
          progChooseOp("×");
        } else if (e.key === "/" || e.code === "NumpadDivide") {
          e.preventDefault();
          progChooseOp("÷");
        } else if (e.key === "Enter" || e.code === "NumpadEnter" || e.key === "=") {
          e.preventDefault();
          progEquals();
        }
        return;
      }

      if (digit !== null) {
        e.preventDefault();
        handleDigit(digit);
      } else if (e.key === "." || e.key === "," || e.code === "NumpadDecimal") {
        e.preventDefault();
        handleDigit(".");
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === "+" || e.code === "NumpadAdd") {
        e.preventDefault();
        handleBinaryOp("+");
      } else if (e.key === "-" || e.code === "NumpadSubtract") {
        e.preventDefault();
        handleBinaryOp("−");
      } else if (e.key === "*" || e.code === "NumpadMultiply") {
        e.preventDefault();
        handleBinaryOp("×");
      } else if (e.key === "/" || e.code === "NumpadDivide") {
        e.preventDefault();
        handleBinaryOp("÷");
      } else if (e.key === "%") {
        e.preventDefault();
        handlePercent();
      } else if (e.key === "^") {
        e.preventDefault();
        handleBinaryOp("pow");
      } else if (e.key === "(") {
        e.preventDefault();
        handleParen("lparen");
      } else if (e.key === ")") {
        e.preventDefault();
        handleParen("rparen");
      } else if (e.key === "Enter" || e.code === "NumpadEnter" || e.key === "=") {
        e.preventDefault();
        handleEqualsOrEnter();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => {
      window.clearTimeout(sidebarCloseTimer);
      window.clearTimeout(mnToastTimer);
      window.removeEventListener("keydown", onKeyDown, true);
    });
  });

  // Display text & responsive font size classes
  const displayText = createMemo(() => (hasError() ? "Không xác định" : formatBuffer(buffer())));

  const exprPreview = createMemo(() => {
    if (rpnMode()) return "";
    if (tokens().length > 0) return formatTokensPreview(tokens());
    return lastExpr();
  });

  const mainValSizeClass = createMemo(() => {
    const len = displayText().length;
    if (mode() === "scientific") {
      if (len > 22) return "size-xs";
      if (len > 16) return "size-sm";
      return "";
    }
    if (len > 15) return "size-xs";
    if (len > 11) return "size-sm";
    if (len > 8) return "size-md";
    return "";
  });

  function convertSizeClass(txt: string): string {
    if (mode() === "scientific") {
      return txt.length > 18 ? "size-xs" : txt.length > 13 ? "size-sm" : "";
    }
    return txt.length > 11 ? "size-xs" : txt.length > 8 ? "size-sm" : "";
  }

  const activePendingOp = createMemo<BinaryOp | null>(() => {
    if (rpnMode() || !freshEntry()) return null;
    const toks = tokens();
    const last = toks[toks.length - 1];
    return last && last.kind === "op" ? last.op : null;
  });

  function TrafficLights() {
    return (
      <div class="calc-traffic-pinned">
        <button class="mac-dot close" title="Đóng" onClick={closeWin} />
        <button class="mac-dot min" title="Thu nhỏ" onClick={minWin} />
        <span class="mac-dot disabled" aria-hidden="true" />
      </div>
    );
  }

  const progBitCount = createMemo(() => progBits());
  const progNibbles = createMemo(() => {
    const total = progBitCount();
    const nibbles: number[] = [];
    for (let high = total - 4; high >= 0; high -= 4) {
      nibbles.push(high);
    }
    return nibbles;
  });

  return (
    <div
      ref={stageRef}
      tabIndex={0}
      class="calc-stage"
      onMouseDown={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest("input") || t.closest("textarea")) return;
        // Prevent buttons from stealing focus while keeping keyboard input active
        if (t.closest("button")) {
          e.preventDefault();
        }
        if (mode() !== "math_notes") stageRef?.focus();
      }}
    >
      <div
        class={`calc-shell ${isWide() ? "is-wide" : ""} ${
          mode() === "scientific" ? "is-scientific" : ""
        } ${mode() === "programmer" ? "is-programmer" : ""} ${
          mode() === "math_notes" ? "is-math-notes" : ""
        } ${sidebarVisualOpen() ? "has-sidebar" : ""}`}
      >
        <TrafficLights />

        {/* Left History Sidebar (Smooth flicker-free panel with top-right collapse button) */}
        <aside class={`calc-sidebar ${sidebarVisualOpen() ? "is-open" : ""}`}>
          <div class="calc-sidebar-inner">
            <div class="calc-sidebar-drag" onMouseDown={startDrag}>
              <button
                class="calc-glass-icon-btn is-active"
                title="Thu gọn lịch sử (Ctrl+H)"
                onClick={() => toggleSidebar(false)}
              >
                <SidebarToggleIcon />
              </button>
            </div>
            <Show
              when={mode() === "math_notes"}
              fallback={
                <>
                  <div class="calc-history-list">
                    <Show
                      when={history().length > 0}
                      fallback={
                        <div class="calc-history-empty">{tr("Chưa có lịch sử", "No History")}</div>
                      }
                    >
                      <For each={history()}>
                        {(item) => (
                          <button
                            class="calc-history-item"
                            onClick={() => {
                              if (mode() === "programmer") {
                                setProgVal(maskWord(BigInt(Math.trunc(item.rawValue)), progBits()));
                                setProgFresh(true);
                              } else {
                                setNumericResult(item.rawValue);
                                setLastExpr(item.expr);
                              }
                            }}
                          >
                            <span class="calc-history-expr">{item.expr}</span>
                            <span class="calc-history-res">{item.result}</span>
                          </button>
                        )}
                      </For>
                    </Show>
                  </div>
                  <Show when={history().length > 0}>
                    <div class="calc-sidebar-footer">
                      <button class="calc-clear-history-btn" onClick={clearHistory}>
                        {tr("Xóa lịch sử", "Clear History")}
                      </button>
                    </div>
                  </Show>
                </>
              }
            >
              <div class="mn-sidebar-list">
                <For each={mathNotes()}>
                  {(doc) => (
                    <button
                      class={`mn-sidebar-item ${activeMathNote()?.id === doc.id ? "is-active" : ""}`}
                      onClick={() => setActiveMathNoteId(doc.id)}
                    >
                      <span class="mn-sidebar-title">{doc.title.trim() || "Ghi chú mới"}</span>
                      <span
                        class="mn-sidebar-del"
                        title="Xóa ghi chú"
                        onClick={(e) => deleteMathNote(doc.id, e)}
                      >
                        ×
                      </span>
                    </button>
                  )}
                </For>
              </div>
              <div class="mn-sidebar-footer">
                <button class="calc-clear-history-btn" onClick={createNewMathNote}>
                  + {tr("Ghi chú mới", "New Note")}
                </button>
              </div>
            </Show>
          </div>
        </aside>

        {/* Right Main Calculator Pane */}
        <div class="calc-main">
          {/* Top Toolbar (Sidebar Open button ONLY when sidebar is closed + Mode Button) */}
          <header class="calc-toolbar" onMouseDown={startDrag}>
            <Show when={!sidebarOpen()}>
              <button
                class="calc-glass-icon-btn calc-sidebar-btn"
                title="Mở lịch sử (Ctrl+H)"
                onClick={() => toggleSidebar(true)}
              >
                <SidebarToggleIcon />
              </button>
            </Show>

          <button
            class={`calc-glass-icon-btn calc-mode-btn ${menuOpen() ? "is-active" : ""}`}
            title="Chế độ máy tính"
            onClick={() => {
              setPickerOpen(null);
              setMenuOpen(!menuOpen());
            }}
          >
            <MiniCalculatorIcon />
          </button>
        </header>

        {/* Liquid Glass Mode Popover Menu (Image 1 1:1) */}
        <Show when={menuOpen() || pickerOpen() !== null}>
          <div
            class="calc-popover-backdrop"
            onClick={() => {
              setMenuOpen(false);
              setPickerOpen(null);
            }}
          />
        </Show>

        <Show when={menuOpen()}>
          <div class="calc-mode-menu" role="menu">
            <button class="calc-menu-item" onClick={() => switchMode("basic")}>
              <span class="calc-menu-check">
                <Show when={mode() === "basic"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Cơ bản", "Basic")}</span>
              <span class="calc-menu-shortcut">Ctrl+1</span>
            </button>

            <button class="calc-menu-item" onClick={() => switchMode("scientific")}>
              <span class="calc-menu-check">
                <Show when={mode() === "scientific"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Khoa học", "Scientific")}</span>
              <span class="calc-menu-shortcut">Ctrl+2</span>
            </button>

            <button class="calc-menu-item" onClick={() => switchMode("programmer")}>
              <span class="calc-menu-check">
                <Show when={mode() === "programmer"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Lập trình viên", "Programmer")}</span>
              <span class="calc-menu-shortcut">Ctrl+3</span>
            </button>

            <div class="calc-menu-divider" />

            <button
              class="calc-menu-item"
              disabled={mode() === "programmer" || mode() === "math_notes"}
              onClick={toggleConvert}
            >
              <span class="calc-menu-check">
                <Show when={convertMode() && mode() !== "programmer" && mode() !== "math_notes"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Chuyển đổi", "Convert")}</span>
            </button>

            <button
              class="calc-menu-item"
              disabled={mode() === "programmer" || mode() === "math_notes"}
              onClick={toggleRpn}
            >
              <span class="calc-menu-check">
                <Show when={rpnMode() && mode() !== "programmer" && mode() !== "math_notes"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Chế độ RPN", "RPN Mode")}</span>
              <span class="calc-menu-shortcut">Ctrl+R</span>
            </button>

            <div class="calc-menu-divider" />

            <button class="calc-menu-item" onClick={() => switchMode("math_notes")}>
              <span class="calc-menu-check">
                <Show when={mode() === "math_notes"}>
                  <CheckIcon />
                </Show>
              </span>
              <span class="calc-menu-label">{tr("Ghi chú toán học", "Math Notes")}</span>
              <span class="calc-menu-shortcut">Ctrl+4</span>
            </button>
          </div>
        </Show>

        {/* ===================== PROGRAMMER VIEW ===================== */}
        <Show when={mode() === "programmer"}>
          <div class="prog-display">
            <div class="prog-meta-bar">
              <div class="prog-word-pills">
                <For each={[64, 32, 16, 8] as ProgWordSize[]}>
                  {(bits) => (
                    <button
                      class={`prog-pill ${progBits() === bits ? "is-active" : ""}`}
                      onClick={() => {
                        setProgBits(bits);
                        setProgVal(maskWord(progVal(), bits));
                      }}
                    >
                      {bits}-bit
                    </button>
                  )}
                </For>
              </div>
              <Show when={progOp()}>
                <span style={{ "font-size": "11.5px", color: "#ffb340" }}>
                  {formatProgValue(progAcc() ?? 0n, progBase(), progBits())} {progOp()}
                </span>
              </Show>
            </div>

            <div class="prog-main-val">
              {formatProgValue(progVal(), progBase(), progBits())}
            </div>

            <div class="prog-base-rows">
              <For
                each={[
                  { base: 16 as ProgBase, tag: "HEX" },
                  { base: 10 as ProgBase, tag: "DEC" },
                  { base: 8 as ProgBase, tag: "OCT" },
                  { base: 2 as ProgBase, tag: "BIN" },
                ]}
              >
                {(row) => (
                  <button
                    class={`prog-base-row ${progBase() === row.base ? "is-active" : ""}`}
                    onClick={() => {
                      setProgBase(row.base);
                      setProgFresh(true);
                    }}
                  >
                    <span class="prog-base-tag">{row.tag}</span>
                    <span class="prog-base-val">
                      {formatProgValue(progVal(), row.base, progBits())}
                    </span>
                  </button>
                )}
              </For>
            </div>

            {/* Interactive binary bit strip (lower 32 bits or selected word size) */}
            <div class="prog-bits-strip">
              <For each={progNibbles().slice(-8)}>
                {(startBit) => (
                  <div class="prog-nibble">
                    <div class="prog-nibble-bits">
                      <For each={[3, 2, 1, 0]}>
                        {(offset) => {
                          const idx = startBit + offset;
                          const isOne = () => ((progVal() >> BigInt(idx)) & 1n) === 1n;
                          return (
                            <button
                              class={`prog-bit-btn ${isOne() ? "is-one" : ""}`}
                              onClick={() => toggleProgBit(idx)}
                            >
                              {isOne() ? "1" : "0"}
                            </button>
                          );
                        }}
                      </For>
                    </div>
                    <span class="prog-nibble-idx">{startBit}</span>
                  </div>
                )}
              </For>
            </div>
          </div>

          <div class="prog-keypad">
            {/* Row 1 */}
            <button class="prog-key is-bit" onClick={() => progChooseOp("AND")}>AND</button>
            <button class="prog-key is-bit" onClick={() => progChooseOp("OR")}>OR</button>
            <button class="prog-key is-bit" onClick={() => progChooseOp("XOR")}>XOR</button>
            <button class="prog-key is-bit" onClick={() => progUnary("NOT")}>NOT</button>
            <button class="prog-key is-fn" onClick={progBackspace}>
              <BackspaceKeyIcon />
            </button>
            <button class="prog-key is-fn" onClick={progClear}>AC</button>
            <button class="prog-key is-bit" onClick={() => progUnary("2S")}>2&apos;s</button>
            <button class="prog-key is-op" onClick={() => progChooseOp("÷")}>÷</button>

            {/* Row 2 */}
            <button class="prog-key is-bit" onClick={() => progChooseOp("<<")}>&lt;&lt;</button>
            <button class="prog-key is-bit" onClick={() => progChooseOp(">>")}>&gt;&gt;</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("D")}>D</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("E")}>E</button>
            <button class="prog-key" disabled={progBase() < 10} onClick={() => progDigit("7")}>7</button>
            <button class="prog-key" disabled={progBase() < 10} onClick={() => progDigit("8")}>8</button>
            <button class="prog-key" disabled={progBase() < 10} onClick={() => progDigit("9")}>9</button>
            <button class="prog-key is-op" onClick={() => progChooseOp("×")}>×</button>

            {/* Row 3 */}
            <button class="prog-key is-bit" onClick={() => progUnary("ROL")}>RoL</button>
            <button class="prog-key is-bit" onClick={() => progUnary("ROR")}>RoR</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("A")}>A</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("B")}>B</button>
            <button class="prog-key" disabled={progBase() < 8} onClick={() => progDigit("4")}>4</button>
            <button class="prog-key" disabled={progBase() < 8} onClick={() => progDigit("5")}>5</button>
            <button class="prog-key" disabled={progBase() < 8} onClick={() => progDigit("6")}>6</button>
            <button class="prog-key is-op" onClick={() => progChooseOp("−")}>−</button>

            {/* Row 4 */}
            <button class="prog-key is-bit" onClick={() => progUnary("SHL1")}>x≪1</button>
            <button class="prog-key is-bit" onClick={() => progUnary("SHR1")}>x≫1</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("C")}>C</button>
            <button class="prog-key" disabled={progBase() < 16} onClick={() => progDigit("F")}>F</button>
            <button class="prog-key" onClick={() => progDigit("1")}>1</button>
            <button class="prog-key" disabled={progBase() < 8} onClick={() => progDigit("2")}>2</button>
            <button class="prog-key" disabled={progBase() < 8} onClick={() => progDigit("3")}>3</button>
            <button class="prog-key is-op" onClick={() => progChooseOp("+")}>+</button>

            {/* Row 5 */}
            <button class="prog-key is-bit" onClick={() => progUnary("FF")}>FF</button>
            <button class="prog-key is-bit" onClick={() => progUnary("00")}>00</button>
            <button class="prog-key" style={{ "grid-column": "span 5" }} onClick={() => progDigit("0")}>
              0
            </button>
            <button class="prog-key is-op" onClick={progEquals}>=</button>
          </div>
        </Show>

        {/* ===================== MATH NOTES VIEW ===================== */}
        <Show when={mode() === "math_notes" && activeMathNote()}>
          {(doc) => (
            <div class="mn-pane">
              <div class="mn-header">
                <input
                  class="mn-title-input"
                  value={doc().title}
                  placeholder="Tiêu đề bảng tính..."
                  onInput={(e) => updateActiveMathNote({ title: e.currentTarget.value })}
                />
                <div class="mn-header-actions">
                  <button class="mn-tool-btn" onClick={copyMathNoteWithResults}>
                    {mnCopyToast() ? "Đã chép ✓" : "Chép kết quả"}
                  </button>
                  <button
                    class="mn-tool-btn"
                    onClick={() => updateActiveMathNote({ content: "" })}
                  >
                    Xóa trắng
                  </button>
                  <button class="mn-tool-btn is-accent" onClick={createNewMathNote}>
                    + Mới
                  </button>
                </div>
              </div>

              <div class="mn-editor-wrap">
                <div class="mn-mirror" ref={mnMirrorRef} aria-hidden="true">
                  <For each={mathEval().lines}>
                    {(line) => (
                      <div class="mn-mirror-line">
                        <span class="mn-mirror-raw">{line.raw || " "}</span>
                        <Show when={line.displayResult}>
                          <span class={`mn-ans ${line.isError ? "is-err" : ""}`}>
                            {` ${line.displayResult}`}
                          </span>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
                <textarea
                  ref={mnTextareaRef}
                  class="mn-textarea"
                  spellcheck={false}
                  placeholder="Nhập phép toán, biến (x = 5), phần trăm (200 - 15%), chuyển đổi (100 USD to VND), hoặc sum ="
                  value={doc().content}
                  onInput={(e) => {
                    updateActiveMathNote({ content: e.currentTarget.value });
                    syncMathNoteScroll();
                  }}
                  onScroll={syncMathNoteScroll}
                />
              </div>

              <div class="mn-footer">
                <div class="mn-vars">
                  <Show
                    when={mathEval().vars.length > 0}
                    fallback={
                      <span class="mn-hint">
                        Hỗ trợ: <code>x = 10</code>, <code>100 USD to VND</code>, <code>200 + 15%</code>, <code>sum</code>, <code>sqrt(9)</code>
                      </span>
                    }
                  >
                    <For each={mathEval().vars.slice(0, 6)}>
                      {(v) => (
                        <span class="mn-var-chip">
                          {v.name} = {v.formatted}
                        </span>
                      )}
                    </For>
                  </Show>
                </div>
                <span class="mn-fx-tag">
                  {currencyState().isLive ? "Tỷ giá trực tuyến" : "Tỷ giá mặc định"}
                </span>
              </div>
            </div>
          )}
        </Show>

        {/* ===================== BASIC & SCIENTIFIC VIEW ===================== */}
        <Show when={mode() !== "programmer" && mode() !== "math_notes"}>
          {/* Display: Convert Mode vs Standard/RPN Mode */}
          <Show
            when={convertMode()}
            fallback={
              <div class="calc-display">
                <Show when={mode() === "scientific" && angleUnit() === "rad"}>
                  <span class="calc-rad-badge">Rad</span>
                </Show>

                <Show when={rpnMode() && rpnStack().length > 0}>
                  <div class="calc-rpn-stack">
                    <For each={rpnStack().slice(-2)}>
                      {(stackVal) => (
                        <div class="calc-rpn-row">{formatCalcNumber(stackVal)}</div>
                      )}
                    </For>
                  </div>
                </Show>

                <Show when={!rpnMode() && exprPreview().length > 0}>
                  <div class="calc-expr-line">{exprPreview()}</div>
                </Show>

                <div class={`calc-main-val ${mainValSizeClass()}`}>{displayText()}</div>
              </div>
            }
          >
            {/* 1:1 Unit Converter Header (Images 3 & 4) */}
            <div class="calc-convert-area">
              <div class="calc-convert-cat-row">
                <button
                  class="calc-cat-btn"
                  onClick={() => setPickerOpen(pickerOpen() === "cat" ? null : "cat")}
                >
                  <span>{currentCategory().name}</span>
                  <ChevronDownIcon />
                </button>
                <Show
                  when={catId() === "currency" && currencyRateLabel()}
                  fallback={
                    <Show when={mode() === "scientific" && angleUnit() === "rad"}>
                      <span style={{ "font-size": "11.5px", color: "rgba(235,235,245,0.45)" }}>
                        Rad
                      </span>
                    </Show>
                  }
                >
                  <span
                    class="calc-rate-badge"
                    title={currencyState().isLive ? "Tỷ giá trực tuyến" : "Tỷ giá tham khảo mặc định"}
                  >
                    {currencyRateLabel()}
                  </span>
                </Show>

                {/* Category Picker Dropdown */}
                <Show when={pickerOpen() === "cat"}>
                  <div class="calc-picker-menu">
                    <For each={UNIT_CATEGORIES}>
                      {(cat) => (
                        <button
                          class={`calc-picker-item ${cat.id === catId() ? "is-selected" : ""}`}
                          onClick={() => selectCategory(cat.id)}
                        >
                          <span>{cat.name}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              {/* Row 1: From Unit */}
              <div
                class={`calc-convert-line ${activeConvertRow() === "from" ? "is-active" : ""}`}
                onClick={() => focusConvertRow("from")}
              >
                <span
                  class={`calc-convert-num ${convertSizeClass(
                    activeConvertRow() === "from" ? activeInputText() : convertedOutputText()
                  )}`}
                >
                  {activeConvertRow() === "from" ? activeInputText() : convertedOutputText()}
                </span>
                <button
                  class="calc-unit-pill"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickerOpen(pickerOpen() === "from" ? null : "from");
                  }}
                >
                  <span>{fromUnitDef().short}</span>
                  <ChevronDownIcon />
                </button>
              </div>

              {/* Middle Divider with ↑↓ Swap Button */}
              <div class="calc-convert-mid">
                <button
                  class="calc-swap-btn"
                  title="Hoán đổi đơn vị"
                  onClick={swapConvertUnits}
                >
                  <SwapArrowsIcon />
                </button>
                <div class="calc-convert-hr" />
              </div>

              {/* Row 2: To Unit */}
              <div
                class={`calc-convert-line ${activeConvertRow() === "to" ? "is-active" : ""}`}
                onClick={() => focusConvertRow("to")}
              >
                <span
                  class={`calc-convert-num ${convertSizeClass(
                    activeConvertRow() === "to" ? activeInputText() : convertedOutputText()
                  )}`}
                >
                  {activeConvertRow() === "to" ? activeInputText() : convertedOutputText()}
                </span>
                <button
                  class="calc-unit-pill"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickerOpen(pickerOpen() === "to" ? null : "to");
                  }}
                >
                  <span>{toUnitDef().short}</span>
                  <ChevronDownIcon />
                </button>
              </div>

              {/* Unit Picker Dropdown (From / To) */}
              <Show when={pickerOpen() === "from" || pickerOpen() === "to"}>
                <div class="calc-picker-menu align-right" style={{ top: pickerOpen() === "from" ? "58px" : "106px" }}>
                  <For each={currentCategory().units}>
                    {(u) => {
                      const isSel = () =>
                        pickerOpen() === "from"
                          ? u.id === fromUnitDef().id
                          : u.id === toUnitDef().id;
                      return (
                        <button
                          class={`calc-picker-item ${isSel() ? "is-selected" : ""}`}
                          onClick={() => {
                            if (pickerOpen() === "from") setFromUnitId(u.id);
                            else setToUnitId(u.id);
                            setPickerOpen(null);
                          }}
                        >
                          <span>{u.name}</span>
                          <span class="calc-picker-sub">{u.short}</span>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          {/* Circular Liquid Glass Keypad: Basic (4x5) or Scientific (10x5) */}
          <div class="calc-pad-wrap">
            <div class={`calc-keypad ${mode() === "scientific" ? "cols-10" : "cols-4"}`}>
              {/* ==================== ROW 1 ==================== */}
              <Show when={mode() === "scientific"}>
                <Show
                  when={rpnMode()}
                  fallback={
                    <>
                      <button class="calc-key is-sci" onClick={() => handleParen("lparen")}>
                        (
                      </button>
                      <button class="calc-key is-sci" onClick={() => handleParen("rparen")}>
                        )
                      </button>
                    </>
                  }
                >
                  <button class="calc-key is-sci" onClick={handleRpnSwap}>
                    x⇄y
                  </button>
                  <button class="calc-key is-sci" onClick={handleRpnRollDown}>
                    R↓
                  </button>
                </Show>
                <button class="calc-key is-sci" onClick={() => handleMemory("mc")}>
                  mc
                </button>
                <button class="calc-key is-sci" onClick={() => handleMemory("m+")}>
                  m+
                </button>
                <button class="calc-key is-sci" onClick={() => handleMemory("m-")}>
                  m-
                </button>
                <button
                  class={`calc-key is-sci ${memory() !== 0 ? "has-mem" : ""}`}
                  onClick={() => handleMemory("mr")}
                >
                  mr
                </button>
              </Show>

              <button class="calc-key is-fn" title="Xóa lùi" onClick={handleBackspace}>
                <BackspaceKeyIcon />
              </button>
              <button class="calc-key is-fn" onClick={handleClearAll}>
                AC
              </button>
              <button class="calc-key is-fn" onClick={handlePercent}>
                %
              </button>
              <button
                class={`calc-key is-op ${activePendingOp() === "÷" ? "is-op-active" : ""}`}
                onClick={() => handleBinaryOp("÷")}
              >
                ÷
              </button>

              {/* ==================== ROW 2 ==================== */}
              <Show when={mode() === "scientific"}>
                <button
                  class={`calc-key is-sci ${secondFn() ? "is-toggled" : ""}`}
                  onClick={() => setSecondFn(!secondFn())}
                >
                  2<sup>nd</sup>
                </button>
                <button class="calc-key is-sci" onClick={() => handleUnary("sq")}>
                  x<sup>2</sup>
                </button>
                <button class="calc-key is-sci" onClick={() => handleUnary("cube")}>
                  x<sup>3</sup>
                </button>
                <button class="calc-key is-sci" onClick={() => handleBinaryOp("pow")}>
                  x<sup>y</sup>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() =>
                    secondFn() ? handleBinaryOp("yx") : handleUnary("exp")
                  }
                >
                  <Show when={secondFn()} fallback={<>e<sup>x</sup></>}>
                    y<sup>x</sup>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "pow2" : "pow10")}
                >
                  <Show when={secondFn()} fallback={<>10<sup>x</sup></>}>
                    2<sup>x</sup>
                  </Show>
                </button>
              </Show>

              <button class="calc-key" onClick={() => handleDigit("7")}>7</button>
              <button class="calc-key" onClick={() => handleDigit("8")}>8</button>
              <button class="calc-key" onClick={() => handleDigit("9")}>9</button>
              <button
                class={`calc-key is-op ${activePendingOp() === "×" ? "is-op-active" : ""}`}
                onClick={() => handleBinaryOp("×")}
              >
                ×
              </button>

              {/* ==================== ROW 3 ==================== */}
              <Show when={mode() === "scientific"}>
                <button class="calc-key is-sci" onClick={() => handleUnary("inv")}>
                  <sup>1</sup>/<sub>x</sub>
                </button>
                <button class="calc-key is-sci" onClick={() => handleUnary("sqrt")}>
                  <sup>2</sup>√x
                </button>
                <button class="calc-key is-sci" onClick={() => handleUnary("cbrt")}>
                  <sup>3</sup>√x
                </button>
                <button class="calc-key is-sci" onClick={() => handleBinaryOp("yroot")}>
                  <sup>y</sup>√x
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() =>
                    secondFn() ? handleBinaryOp("logy") : handleUnary("ln")
                  }
                >
                  <Show when={secondFn()} fallback="ln">
                    log<sub>y</sub>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "log2" : "log10")}
                >
                  <Show when={secondFn()} fallback={<>log<sub>10</sub></>}>
                    log<sub>2</sub>
                  </Show>
                </button>
              </Show>

              <button class="calc-key" onClick={() => handleDigit("4")}>4</button>
              <button class="calc-key" onClick={() => handleDigit("5")}>5</button>
              <button class="calc-key" onClick={() => handleDigit("6")}>6</button>
              <button
                class={`calc-key is-op ${activePendingOp() === "−" ? "is-op-active" : ""}`}
                onClick={() => handleBinaryOp("−")}
              >
                −
              </button>

              {/* ==================== ROW 4 ==================== */}
              <Show when={mode() === "scientific"}>
                <button class="calc-key is-sci" onClick={() => handleUnary("fact")}>
                  x!
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "asin" : "sin")}
                >
                  <Show when={secondFn()} fallback="sin">
                    sin<sup>-1</sup>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "acos" : "cos")}
                >
                  <Show when={secondFn()} fallback="cos">
                    cos<sup>-1</sup>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "atan" : "tan")}
                >
                  <Show when={secondFn()} fallback="tan">
                    tan<sup>-1</sup>
                  </Show>
                </button>
                <button class="calc-key is-sci" onClick={() => handleConstant(Math.E)}>
                  <span class="is-italic">e</span>
                </button>
                <button class="calc-key is-sci" onClick={handleEE}>
                  EE
                </button>
              </Show>

              <button class="calc-key" onClick={() => handleDigit("1")}>1</button>
              <button class="calc-key" onClick={() => handleDigit("2")}>2</button>
              <button class="calc-key" onClick={() => handleDigit("3")}>3</button>
              <button
                class={`calc-key is-op ${activePendingOp() === "+" ? "is-op-active" : ""}`}
                onClick={() => handleBinaryOp("+")}
              >
                +
              </button>

              {/* ==================== ROW 5 ==================== */}
              <Show when={mode() === "scientific"}>
                <button class="calc-key is-sci" onClick={() => handleConstant(Math.random())}>
                  Rand
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "asinh" : "sinh")}
                >
                  <Show when={secondFn()} fallback="sinh">
                    sinh<sup>-1</sup>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "acosh" : "cosh")}
                >
                  <Show when={secondFn()} fallback="cosh">
                    cosh<sup>-1</sup>
                  </Show>
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => handleUnary(secondFn() ? "atanh" : "tanh")}
                >
                  <Show when={secondFn()} fallback="tanh">
                    tanh<sup>-1</sup>
                  </Show>
                </button>
                <button class="calc-key is-sci" onClick={() => handleConstant(Math.PI)}>
                  π
                </button>
                <button
                  class="calc-key is-sci"
                  onClick={() => setAngleUnit(angleUnit() === "deg" ? "rad" : "deg")}
                >
                  {angleUnit() === "deg" ? "Rad" : "Deg"}
                </button>
              </Show>

              <button class="calc-key" title="Đổi dấu" onClick={handleToggleSign}>
                <PlusMinusKeyIcon />
              </button>
              <button class="calc-key" onClick={() => handleDigit("0")}>0</button>
              <button class="calc-key" onClick={() => handleDigit(".")}>.</button>
              <button
                class={`calc-key is-op ${rpnMode() ? "is-enter" : ""}`}
                onClick={handleEqualsOrEnter}
              >
                {rpnMode() ? "enter" : "="}
              </button>
            </div>
          </div>
        </Show>
      </div>
      </div>
    </div>
  );
}
