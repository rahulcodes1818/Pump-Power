import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Cable, CircleCheck, Clock, Droplets, Fuel, Gauge, Lock,
  RefreshCw, TriangleAlert, Wifi, WifiOff,
} from "lucide-react";
import type { ApiResponse } from "./api";
import type { api } from "./api";

type Rec = ApiResponse<typeof api, "getState">["records"][number];

/* Live Forecourt — original Pump Power design inspired by the client's
   IndianOil Vishleshan reference layout (tank cards + DU/nozzle cards).
   Honesty rules enforced here:
   - Tank levels, day sales, last sale and trends come only from recorded
     tank / sales / meter / dip records.
   - "COMMUNICATING / ACTIVE / FUELING / IDLE" are shown only from fresh,
     non-simulator device heartbeats or nozzle-status events. Without a
     verified Orpak connection the UI says NOT CONNECTED / NO LIVE EVENT.
   - Simulator events are always labelled SIMULATOR and excluded from
     day-sale / last-sale production figures.
   - Demo mode is labelled DEMO everywhere sample values are visualised. */

const dstr = (r: Rec, k: string) => String(r.data[k] ?? "");
const dnum = (r: Rec, k: string) => Number(r.data[k] ?? 0) || 0;
const isSim = (r: Rec) => r.environment === "simulator" || dnum(r, "simulated") === 1;
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const inr2 = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number) => Math.round(n).toLocaleString("en-IN");
const num2 = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function fmtWhen(value: string, fallbackDate = ""): string {
  if (value) {
    const hasTz = /Z$|[+-]\d{2}:?\d{2}$/.test(value);
    if (value.includes("T") && hasTz) {
      const d = new Date(value);
      if (!Number.isNaN(d.getTime())) {
        return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(d) + " IST";
      }
    }
    if (value.includes("T")) {
      const [date = "", time = ""] = value.split("T");
      return `${date} · ${time.slice(0, 5)} (as reported)`;
    }
    return value;
  }
  return fallbackDate || "—";
}
function ageMs(value: string): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : Date.now() - t;
}
function ageLabel(value: string): string {
  const age = ageMs(value);
  if (age === null) return "never";
  const mins = Math.round(age / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

export function productCode(product: string): string {
  const p = product.toLowerCase();
  if (p.includes("power")) return "POWER";
  if (p.includes("diesel") || p.includes("hsd")) return "HSD";
  if (p.includes("petrol") || p.includes("ms")) return "MS";
  if (p.includes("cng")) return "CNG";
  return product ? product.slice(0, 8).toUpperCase() : "—";
}
function productPalette(product: string): { main: string; light: string; deep: string; soft: string } {
  const code = productCode(product);
  if (code === "HSD") return { main: "#2563eb", light: "#7db4ff", deep: "#123a8f", soft: "#dbeafe" };
  if (code === "POWER") return { main: "#16a34a", light: "#6ee7a0", deep: "#14532d", soft: "#dcfce7" };
  if (code === "CNG") return { main: "#0284c7", light: "#7dd3fc", deep: "#075985", soft: "#e0f2fe" };
  return { main: "#f97316", light: "#ffb37d", deep: "#c2410c", soft: "#ffedd5" }; // MS petrol — Pump Power orange
}

/* Smoothly animates toward a new *recorded* value when fresh data arrives. */
function AnimatedNumber({ value, format }: { value: number; format: (n: number) => string }) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    if (from === value) { setDisplay(value); return; }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      fromRef.current = value; setDisplay(value); return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 750);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = from + (value - from) * eased;
      setDisplay(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); fromRef.current = value; };
  }, [value]);
  return <>{format(display)}</>;
}

type Tone = "green" | "amber" | "red" | "grey" | "blue";
const TONE: Record<Tone, string> = {
  green: "bg-green-600 text-white",
  amber: "bg-amber-500 text-white",
  red: "bg-red-600 text-white",
  grey: "bg-slate-500 text-white",
  blue: "bg-blue-600 text-white",
};
function Pill({ tone, children, pulse = false }: { tone: Tone; children: React.ReactNode; pulse?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold tracking-wide ${TONE[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-white ${pulse ? "pp-live-dot" : ""}`} aria-hidden />
      {children}
    </span>
  );
}

/* ---------- Animated horizontal tank (original Pump Power illustration) ---------- */
function TankVisual({ pct, product, low, label }: { pct: number | null; product: string; low: boolean; label: string }) {
  const pal = productPalette(product);
  const clamped = pct === null ? 0 : Math.max(0, Math.min(100, pct));
  const top = 34, height = 104;
  const surfaceY = top + height * (1 - clamped / 100);
  const uid = useRef(`tank-${Math.random().toString(36).slice(2, 8)}`).current;
  // Wave path repeated every 160px so the drift loop is seamless.
  const wave = "M-160 0 Q -120 -7 -80 0 T 0 0 T 160 0 T 320 0 T 480 0 T 640 0 L 640 130 L -160 130 Z";
  return (
    <svg viewBox="0 0 340 196" className="w-full" role="img"
      aria-label={pct === null ? `${label}: capacity not set` : `${label}: ${Math.round(clamped)} percent full`}>
      <defs>
        <clipPath id={`${uid}-clip`}><rect x="24" y={top} width="292" height={height} rx="52" /></clipPath>
        <linearGradient id={`${uid}-liquid`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.light} />
          <stop offset="38%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </linearGradient>
        <linearGradient id={`${uid}-steel`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#dbe4f0" />
          <stop offset="100%" stopColor="#aebfd6" />
        </linearGradient>
      </defs>
      <ellipse cx="170" cy="182" rx="128" ry="8" fill="#0a1f44" opacity="0.14" />
      {/* legs */}
      <path d="M74 132 L62 176 L94 176 L96 136 Z" fill="#334155" />
      <path d="M244 136 L246 176 L278 176 L266 132 Z" fill="#334155" />
      <rect x="54" y="174" width="48" height="6" rx="3" fill="#1e293b" />
      <rect x="238" y="174" width="48" height="6" rx="3" fill="#1e293b" />
      {/* shell */}
      <rect x="24" y={top} width="292" height={height} rx="52" fill={`url(#${uid}-steel)`}
        stroke={low ? "#dc2626" : "#94a3b8"} strokeWidth={low ? 3 : 1.6} className={low ? "pp-tank-alarm" : ""} />
      <g clipPath={`url(#${uid}-clip)`}>
        {pct !== null && clamped > 0 && (
          <g className="pp-liquid" style={{ transform: `translateY(${surfaceY}px)` }}>
            <g className="pp-wave">
              <path d={wave} fill={`url(#${uid}-liquid)`} opacity="0.96" />
              <path d={wave} fill="#ffffff" opacity="0.22" transform="translate(-80 -3)" />
            </g>
            {/* rising bubbles — decoration only, level itself is recorded data */}
            {[70, 130, 205, 268].map((x, i) => (
              <circle key={x} cx={x} cy={118 - i * 9} r={3 + (i % 3)} fill="#ffffff" opacity="0.35" className="pp-bubble" style={{ animationDelay: `${i * 0.9}s` }} />
            ))}
          </g>
        )}
        {/* gauge ticks 25/50/75 */}
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f}>
            <line x1="24" x2="316" y1={top + height * (1 - f)} y2={top + height * (1 - f)} stroke="#0a1f44" strokeOpacity="0.16" strokeDasharray="4 5" />
            <text x="308" y={top + height * (1 - f) - 3} textAnchor="end" fontSize="9" fontWeight="700" fill="#475569">{f * 100}%</text>
          </g>
        ))}
        <ellipse cx="128" cy="56" rx="92" ry="13" fill="#ffffff" opacity="0.5" />
        <rect x="160" y={top} width="7" height={height} fill="#0a1f44" opacity="0.08" />
        <rect x="238" y={top} width="7" height={height} fill="#0a1f44" opacity="0.08" />
      </g>
      {/* filler neck + gauge */}
      <rect x="152" y="18" width="36" height="18" rx="5" fill="#475569" />
      <rect x="146" y="12" width="48" height="10" rx="5" fill="#1e293b" />
      <circle cx="292" cy="30" r="11" fill="#ffffff" stroke="#64748b" strokeWidth="2" />
      <line x1="292" y1="30" x2={292 + 7 * Math.cos(Math.PI * (0.85 - clamped / 100 * 0.7))} y2={30 - 7 * Math.sin(Math.PI * (0.85 - clamped / 100 * 0.7))} stroke={pal.deep} strokeWidth="2.4" strokeLinecap="round" />
      <text x="170" y="92" textAnchor="middle" fontSize="26" fontWeight="800" fill={clamped > 42 ? "#ffffff" : "#0a1f44"}
        style={{ fontFamily: "'Barlow Condensed',sans-serif", textShadow: "0 1px 4px rgba(0,0,0,.25)" }}>
        {pct === null ? "—" : `${clamped.toFixed(clamped % 1 ? 1 : 0)}%`}
      </text>
    </svg>
  );
}

/* ---------- Nozzle illustration; stream animates only on a fresh fueling event ---------- */
function NozzleVisual({ product, fueling, idle }: { product: string; fueling: boolean; idle: boolean }) {
  const pal = productPalette(product);
  const body = fueling || idle ? pal.main : "#64748b";
  const deep = fueling || idle ? pal.deep : "#334155";
  return (
    <svg viewBox="0 0 200 168" className="mx-auto w-full max-w-[190px]" role="img"
      aria-label={fueling ? "Nozzle actively fueling" : idle ? "Nozzle idle" : "Nozzle, live status unknown"}>
      <defs>
        <linearGradient id={`nz-${productCode(product)}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={fueling || idle ? pal.light : "#94a3b8"} />
          <stop offset="100%" stopColor={body} />
        </linearGradient>
      </defs>
      {fueling && <circle cx="100" cy="82" r="66" fill={pal.main} opacity="0.10" className="pp-glow" />}
      {/* hose */}
      <path d="M28 8 C 20 62, 52 84, 84 88" fill="none" stroke="#1e293b" strokeWidth="9" strokeLinecap="round" />
      <path d="M28 8 C 20 62, 52 84, 84 88" fill="none" stroke={fueling ? pal.light : "#475569"} strokeWidth="3.4"
        strokeLinecap="round" className={fueling ? "pp-flow" : ""} strokeDasharray={fueling ? undefined : "2 7"} />
      <g className={fueling ? "pp-nozzle-live" : ""}>
        {/* grip */}
        <path d="M84 82 L104 78 L118 128 Q120 140 108 141 L96 141 Q87 141 85 132 Z" fill={deep} />
        <path d="M92 96 L106 93 L112 124 L98 126 Z" fill="#0f172a" opacity="0.35" />
        {/* body */}
        <path d="M72 66 Q74 52 92 50 L126 46 Q140 45 146 56 L152 68 Q154 76 144 78 L92 84 Q72 84 72 66 Z" fill={`url(#nz-${productCode(product)})`} />
        {/* trigger guard */}
        <path d="M104 84 Q122 88 120 104 Q112 110 104 100" fill="none" stroke="#1e293b" strokeWidth="5" strokeLinecap="round" />
        {/* spout */}
        <path d="M142 52 L182 24 Q190 19 193 27 L194 34 Q194 40 187 43 L152 66 Z" fill="#334155" />
        <path d="M150 58 L186 33" stroke="#94a3b8" strokeWidth="4" strokeLinecap="round" />
        <circle cx="96" cy="64" r="7" fill="#ffffff" opacity="0.9" />
        <circle cx="96" cy="64" r="3.4" fill={deep} />
      </g>
      {fueling ? (
        <g stroke={pal.main} strokeWidth="3.4" strokeLinecap="round" className="pp-stream">
          <line x1="190" y1="46" x2="190" y2="118" />
          <line x1="181" y1="52" x2="181" y2="112" opacity="0.55" />
        </g>
      ) : (
        <g fill={idle ? pal.main : "#94a3b8"} opacity={idle ? 0.85 : 0.5}>
          <path d="M190 56 q6 9 0 14 q-6 -5 0 -14" />
        </g>
      )}
      <ellipse cx="104" cy="156" rx="62" ry="6" fill="#0a1f44" opacity="0.13" />
    </svg>
  );
}

interface NozzleInfo {
  key: string; id: string; duKey: string; product: string; code: string;
  tankTitle: string; mapped: boolean; price: number;
  preset: "preset" | "non-preset" | "unknown"; presetAmount: number; presetLitres: number;
  statusKind: "fueling" | "idle" | "unknown" | "stale" | "sim-fueling" | "sim-idle";
  statusLabel: string; statusTone: Tone; statusWhen: string;
  currentLitres: number | null; currentAmount: number | null;
  dayLitres: number; dayAmount: number; daySource: string;
  lastAmount: number | null; lastLitres: number | null; lastWhen: string; lastSource: string;
  trend: { date: string; litres: number }[];
  txns: Rec[]; issues: string[];
}
interface DuInfo {
  key: string; title: string; make: string; model: string;
  statusLabel: string; statusTone: Tone; nozzles: NozzleInfo[];
}

export function LiveForecourt(props: {
  records: Rec[]; settings: Record<string, string>; demo: boolean; pumpName: string;
  online: boolean; go: (id: string) => void; onRefresh: () => void; refreshing: boolean;
  standalone?: boolean;
}) {
  const { records, settings, demo, go } = props;
  const [filter, setFilter] = useState<"all" | "MS" | "HSD" | "fueling" | "issues">("all");
  const [selectedKey, setSelectedKey] = useState("");
  const [tick, setTick] = useState(0);
  const detailRef = useRef<HTMLDivElement>(null);

  // Re-render ages/freshness every 20s; values themselves refresh via polling in App.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 20000);
    return () => clearInterval(t);
  }, []);
  void tick;

  const today = istToday();
  const model = useMemo(() => {
    const businessEnv = demo ? "demo" : "production";
    const business = records.filter((r) => r.environment === businessEnv);
    const tanks = business.filter((r) => r.module === "tank");
    const dips = records.filter((r) => r.module === "dip" && (r.environment === businessEnv || r.environment === "simulator"));
    const devices = records.filter((r) => r.module === "devices");
    const dispensers = business.filter((r) => r.module === "dispenser");
    const nozzleOf = (r: Rec) => {
      const fromTitle = /Nozzle\s+([^\s(]+)/i.exec(r.title)?.[1];
      return fromTitle || dstr(r, "nozzle");
    };
    const salesTxns = business.filter((r) => r.module === "sales" && nozzleOf(r));
    const meterRows = business.filter((r) => r.module === "meter" && nozzleOf(r));
    const statusRows = records.filter((r) => r.module === "nozzlestatus" && nozzleOf(r) && (r.environment === businessEnv || r.environment === "simulator"));
    const priceFor = (product: string) => {
      const row = business.find((r) => r.module === "products" && r.product === product && r.status === "Active");
      return row ? dnum(row, "price") || row.amount : 0;
    };
    const meterLitres = (r: Rec) => (r.qty > 0 ? r.qty : Math.max(0, dnum(r, "closing") - dnum(r, "opening") - dnum(r, "testing")));

    const deviceFresh = (match: (r: Rec) => boolean) =>
      devices.some((r) => match(r) && r.environment === "production" && !isSim(r) && r.status === "Online" && (ageMs(dstr(r, "lastSeen")) ?? Infinity) <= 5 * 60000);
    const orpakHeartbeat = deviceFresh((r) => dstr(r, "code") === "ORPAK-01");
    const freshOrpakEvent = [...salesTxns, ...statusRows].some((r) =>
      r.environment === "production" && ["orpak", "fcc"].includes(dstr(r, "source"))
      && (ageMs(dstr(r, "completedAt") || dstr(r, "observedAt") || r.updated_at) ?? Infinity) <= 15 * 60000);
    const orpakLive = orpakHeartbeat && freshOrpakEvent;
    const atgLive = deviceFresh((r) => dstr(r, "code") === "ATG-01")
      || dips.some((r) => r.environment === "production" && ["atg", "orpak"].includes(dstr(r, "source"))
        && (ageMs(dstr(r, "observedAt") || r.updated_at) ?? Infinity) <= 15 * 60000);
    const anySimStatus = statusRows.some((r) => isSim(r) && (ageMs(dstr(r, "observedAt") || r.updated_at) ?? Infinity) <= 10 * 60000);

    // ---- nozzle universe: settings (exact Orpak IDs) + dispenser register + recorded events ----
    interface Seed { id: string; duKey: string; duTitle: string; make: string; model: string; productHint: string; tankHint: string; presetHint: string; }
    const seeds: Seed[] = [];
    const seen = new Set<string>();
    const addSeed = (s: Seed) => { if (s.id && !seen.has(s.id)) { seen.add(s.id); seeds.push(s); } };
    dispensers.forEach((d, di) => {
      const ids = [dstr(d, "orpakNozzleIds"), dstr(d, "nozzles"), dstr(d, "orpakNozzleId"), dstr(d, "nozzle")]
        .join(",").split(",").map((x) => x.trim()).filter(Boolean);
      const unique = [...new Set(ids)];
      (unique.length ? unique : [""]).forEach((id) => addSeed({
        id, duKey: `du-${d.id}`, duTitle: dstr(d, "du") || dstr(d, "duId") || `DU-${di + 1}`,
        make: dstr(d, "make") || settings["hwDispenserMake"] || "Gilbarco Veeder-Root (GVR)",
        model: dstr(d, "model"),
        productHint: d.product, tankHint: dstr(d, `tank_${id}`) || dstr(d, "tank"),
        presetHint: dstr(d, `preset_${id}`) || dstr(d, "presetMode"),
      }));
    });
    [[settings["nozzle1Id"] ?? "", settings["nozzle1Product"] ?? ""], [settings["nozzle2Id"] ?? "", settings["nozzle2Product"] ?? ""]]
      .forEach(([id = "", product = ""]) => { if (id) addSeed({ id, duKey: "du-gvr", duTitle: "DU-1", make: settings["hwDispenserMake"] || "Gilbarco Veeder-Root (GVR)", model: settings["hwDispenserModel"] || "SIDSMU2T11C2M00", productHint: product, tankHint: "", presetHint: "" }); });
    [...salesTxns, ...meterRows, ...statusRows].forEach((r) => addSeed({
      id: nozzleOf(r), duKey: "du-recorded", duTitle: "Recorded nozzles",
      make: settings["hwDispenserMake"] || "Gilbarco Veeder-Root (GVR)", model: "",
      productHint: r.product, tankHint: dstr(r, "tank"), presetHint: "",
    }));

    const nozzles: NozzleInfo[] = seeds.map((seed, idx) => {
      const mySales = salesTxns.filter((r) => nozzleOf(r) === seed.id && !isSim(r));
      const myMeter = meterRows.filter((r) => nozzleOf(r) === seed.id && !isSim(r));
      const myStatus = statusRows.filter((r) => nozzleOf(r) === seed.id)
        .sort((a, b) => (dstr(b, "observedAt") || b.updated_at).localeCompare(dstr(a, "observedAt") || a.updated_at))[0];
      const litresByProduct = new Map<string, number>();
      mySales.forEach((r) => { if (r.product) litresByProduct.set(r.product, (litresByProduct.get(r.product) ?? 0) + r.qty); });
      myMeter.forEach((r) => { if (r.product) litresByProduct.set(r.product, (litresByProduct.get(r.product) ?? 0) + meterLitres(r)); });
      const majorityProduct = [...litresByProduct.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      const product = seed.productHint || majorityProduct || (myStatus ? dstr(myStatus, "product") : "") || "";
      const inProduct = (r: Rec) => !product || !r.product || r.product === product;
      const scopedSales = mySales.filter(inProduct);
      const scopedMeter = myMeter.filter(inProduct);
      const otherToday = [...mySales, ...myMeter].filter((r) => r.date === today && !inProduct(r));
      const latestSale = [...scopedSales].sort((a, b) => (dstr(b, "completedAt") || b.updated_at).localeCompare(dstr(a, "completedAt") || a.updated_at) || b.id - a.id)[0];
      const code = productCode(product);
      const tankByHint = tanks.find((t) => t.title === seed.tankHint);
      const mappedTank = tankByHint && (!product || tankByHint.product === product) ? tankByHint : undefined;
      const issues: string[] = [];
      if (!mappedTank) issues.push("Tank mapping pending — no fallback tank is used");
      if (!product) issues.push("Product not mapped");
      if (otherToday.length) issues.push(`${num(otherToday.reduce((sum, r) => sum + (r.module === "meter" ? meterLitres(r) : r.qty), 0))} L of another product also recorded on this nozzle today — check nozzle/product mapping`);

      const todaySales = scopedSales.filter((r) => r.date === today);
      const todayMeter = scopedMeter.filter((r) => r.date === today);
      const txnLitres = todaySales.reduce((s, r) => s + r.qty, 0);
      const meterDayLitres = todayMeter.reduce((s, r) => s + meterLitres(r), 0);
      const useMeterDay = meterDayLitres > txnLitres;
      const dayLitres = useMeterDay ? meterDayLitres : txnLitres;
      const dayAmount = useMeterDay ? todayMeter.reduce((s, r) => s + r.amount, 0) : todaySales.reduce((s, r) => s + r.amount, 0);
      const daySource = useMeterDay
        ? `from today's meter reading${todaySales.length ? ` · ${todaySales.length} transaction(s) recorded` : ""}`
        : todaySales.length ? `${todaySales.length} recorded transaction(s) today` : "no sale recorded today";

      // preset / non-preset: only from a reported event or register; demo alternates as labelled sample
      const rawPreset = (myStatus ? dstr(myStatus, "presetMode") : "") || (latestSale ? dstr(latestSale, "presetMode") : "") || seed.presetHint;
      let preset: NozzleInfo["preset"] = /non/i.test(rawPreset) ? "non-preset" : /preset/i.test(rawPreset) ? "preset" : "unknown";
      if (preset === "unknown" && demo) preset = idx % 2 === 0 ? "non-preset" : "preset";

      // live status: fresh verified event only
      let statusKind: NozzleInfo["statusKind"] = "unknown";
      let statusLabel = demo ? "IDLE · DEMO" : "NO LIVE EVENT";
      let statusTone: Tone = demo ? "green" : "grey";
      let statusWhen = "";
      let currentLitres: number | null = null;
      let currentAmount: number | null = null;
      if (myStatus) {
        const when = dstr(myStatus, "observedAt") || myStatus.updated_at;
        const age = ageMs(when) ?? Infinity;
        const st = (dstr(myStatus, "fuelingStatus") || myStatus.status).toLowerCase();
        const fueling = /fuel|active|dispensing/.test(st);
        statusWhen = fmtWhen(when);
        if (isSim(myStatus)) {
          if (age <= 10 * 60000) {
            statusKind = fueling ? "sim-fueling" : "sim-idle";
            statusLabel = fueling ? "FUELING · SIMULATOR" : "IDLE · SIMULATOR";
            statusTone = "amber";
            if (fueling) { currentLitres = dnum(myStatus, "currentLitres"); currentAmount = dnum(myStatus, "currentAmount"); }
          }
        } else if (fueling && age <= 2 * 60000) {
          statusKind = "fueling"; statusLabel = "FUELING"; statusTone = "green";
          currentLitres = dnum(myStatus, "currentLitres"); currentAmount = dnum(myStatus, "currentAmount");
        } else if (!fueling && age <= 10 * 60000) {
          statusKind = "idle"; statusLabel = "IDLE"; statusTone = "green";
        } else {
          statusKind = "stale"; statusLabel = "STATUS STALE"; statusTone = "amber";
          issues.push(`Last nozzle status ${ageLabel(when)} — check Orpak/gateway`);
        }
      } else if (!demo && orpakLive) {
        statusLabel = "IDLE"; statusTone = "green"; statusKind = "idle";
        statusWhen = "Orpak communicating, no fueling event";
      }
      if (!demo && !orpakLive && statusKind === "unknown") issues.push("Orpak not connected — live status unavailable");

      const trend: { date: string; litres: number }[] = [];
      for (let back = 6; back >= 0; back--) {
        const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - back);
        const ds = d.toISOString().slice(0, 10);
        const s = scopedSales.filter((r) => r.date === ds);
        const txnDay = s.reduce((x, r) => x + r.qty, 0);
        const meterDay = scopedMeter.filter((r) => r.date === ds).reduce((x, r) => x + meterLitres(r), 0);
        trend.push({ date: ds, litres: Math.max(txnDay, meterDay) });
      }
      const txns = [...salesTxns.filter((r) => nozzleOf(r) === seed.id)]
        .sort((a, b) => (dstr(b, "completedAt") || b.updated_at).localeCompare(dstr(a, "completedAt") || a.updated_at) || b.id - a.id).slice(0, 6);

      return {
        key: `${seed.duKey}:${seed.id}`, id: seed.id, duKey: seed.duKey, product, code,
        tankTitle: mappedTank?.title ?? "", mapped: Boolean(mappedTank), price: priceFor(product),
        preset,
        presetAmount: (myStatus ? dnum(myStatus, "presetAmount") : 0) || (latestSale ? dnum(latestSale, "presetAmount") : 0),
        presetLitres: (myStatus ? dnum(myStatus, "presetLitres") : 0) || (latestSale ? dnum(latestSale, "presetLitres") : 0),
        statusKind, statusLabel, statusTone, statusWhen, currentLitres, currentAmount,
        dayLitres, dayAmount, daySource,
        lastAmount: latestSale ? latestSale.amount : null,
        lastLitres: latestSale ? latestSale.qty : null,
        lastWhen: latestSale ? fmtWhen(dstr(latestSale, "completedAt") || latestSale.updated_at, latestSale.date)
          : "No transaction event recorded",
        lastSource: latestSale ? (dstr(latestSale, "source") || "recorded") : "day total is meter-based",
        trend, txns, issues,
      };
    });

    const dus: DuInfo[] = [];
    for (const seed of seeds) {
      if (!dus.some((d) => d.key === seed.duKey)) {
        dus.push({
          key: seed.duKey, title: seed.duTitle, make: seed.make, model: seed.model,
          statusLabel: orpakLive ? "ACTIVE" : anySimStatus ? "SIMULATOR" : demo ? "ACTIVE · DEMO" : "NOT CONNECTED",
          statusTone: orpakLive ? "green" : anySimStatus ? "amber" : demo ? "green" : "red",
          nozzles: [],
        });
      }
    }
    for (const n of nozzles) dus.find((d) => d.key === n.duKey)?.nozzles.push(n);

    // ---- tanks with latest physical reading ----
    const tankInfos = tanks.map((t) => {
      const cap = dnum(t, "capacity");
      const myDips = dips.filter((r) => r.title.includes(t.title) || dstr(r, "tank") === t.title)
        .sort((a, b) => (dstr(b, "observedAt") || b.updated_at).localeCompare(dstr(a, "observedAt") || a.updated_at) || b.id - a.id);
      const latestDip = myDips[0];
      const physical = latestDip ? dnum(latestDip, "physical") || latestDip.qty : null;
      const dipSource = latestDip ? dstr(latestDip, "source") : "";
      const communicating = atgLive && ["orpak", "atg"].includes(dipSource) && latestDip?.environment === "production";
      return {
        rec: t, cap, pct: cap > 0 ? (t.qty / cap) * 100 : null,
        ullage: cap > 0 ? Math.max(0, cap - t.qty) : null,
        physical, variance: physical === null ? null : physical - t.qty,
        dipSource, dipWhen: latestDip ? (dstr(latestDip, "observedAt") ? fmtWhen(dstr(latestDip, "observedAt")) : `${latestDip.date || "date not recorded"} · time not recorded`) : "",
        temperature: latestDip ? dstr(latestDip, "temperatureC") : "",
        water: latestDip ? dnum(latestDip, "waterLitres") : 0,
        communicating,
        history: [...myDips].reverse().slice(-8).map((r) => dnum(r, "physical") || r.qty),
        low: cap > 0 && t.qty / cap < 0.3,
      };
    });

    const alarms: { text: string; module: string }[] = [];
    tankInfos.forEach((t) => {
      if (t.low) alarms.push({ text: `Low stock ${t.rec.title}: ${num(t.rec.qty)} L`, module: "tank" });
      if (t.rec.qty < 0) alarms.push({ text: `Negative stock ${t.rec.title}`, module: "tank" });
      if (t.cap > 0 && t.rec.qty > t.cap) alarms.push({ text: `Over capacity ${t.rec.title}`, module: "tank" });
    });
    devices.forEach((r) => {
      if (r.environment !== "production" || isSim(r)) return;
      if (r.status === "Error") alarms.push({ text: `Device error: ${r.title}`, module: "integrations" });
      if (r.status === "Online" && (ageMs(dstr(r, "lastSeen")) ?? Infinity) > 15 * 60000)
        alarms.push({ text: `Heartbeat stale: ${r.title} (${ageLabel(dstr(r, "lastSeen"))})`, module: "integrations" });
    });
    const unmatched = business.filter((r) => r.module === "upi" && r.status === "Unmatched" && !isSim(r)).length;
    if (unmatched) alarms.push({ text: `${unmatched} UPI entr${unmatched === 1 ? "y" : "ies"} unmatched`, module: "upi" });
    nozzles.forEach((n) => { if (!n.mapped) alarms.push({ text: `Nozzle ${n.id} tank mapping pending`, module: "integrations" }); });

    const autoToday = salesTxns.filter((r) => r.date === today && !isSim(r) && ["orpak", "fcc", "gateway"].includes(dstr(r, "source")));
    const manualToday = salesTxns.filter((r) => r.date === today && !isSim(r) && dstr(r, "source") === "manual");
    const meterToday = meterRows.filter((r) => r.date === today && !isSim(r));
    const stockByProduct = new Map<string, number>();
    tanks.forEach((t) => stockByProduct.set(t.product || "Other", (stockByProduct.get(t.product || "Other") ?? 0) + t.qty));

    return {
      tanks: tankInfos, dus, nozzles, alarms, orpakLive, atgLive, anySimStatus,
      autoToday, manualToday, meterToday, stockByProduct,
      totalStock: tanks.reduce((s, t) => s + t.qty, 0),
      totalUllage: tankInfos.reduce((s, t) => s + (t.ullage ?? 0), 0),
      totalCap: tankInfos.reduce((s, t) => s + t.cap, 0),
      priceFor,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, settings, demo, today, tick]);

  const filteredNozzles = model.nozzles.filter((n) =>
    filter === "all" ? true
    : filter === "fueling" ? n.statusKind === "fueling" || n.statusKind === "sim-fueling"
    : filter === "issues" ? n.issues.length > 0
    : n.code === filter);
  const selected = model.nozzles.find((n) => n.key === selectedKey) ?? filteredNozzles[0] ?? model.nozzles[0];
  const overallTone: Tone = model.orpakLive ? "green" : model.anySimStatus ? "amber" : demo ? "amber" : "red";
  const overallLabel = model.orpakLive ? "ORPAK CONNECTED · LIVE"
    : model.anySimStatus ? "SIMULATOR EVENT — TEST ONLY"
    : demo ? "DEMO DATA — ORPAK NOT CONNECTED"
    : "ORPAK NOT CONNECTED — MANUAL MODE";
  const orpakVersion = settings["orpakVersion"] || "";
  const maxDay = Math.max(1, ...model.nozzles.map((n) => n.dayLitres));
  const maxTrend = Math.max(1, ...(selected?.trend.map((t) => t.litres) ?? [1]));

  const selectNozzle = (key: string) => {
    setSelectedKey(key);
    if (window.innerWidth < 1024) setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <section aria-label="Live forecourt monitoring" className="pp-card-in">
      {/* Header */}
      <div className="overflow-hidden rounded-3xl text-white shadow-sm" style={{ background: "linear-gradient(120deg,var(--navy) 52%,#173a75 82%,#7c2d12)" }}>
        <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
          <span className="rounded-2xl bg-white/10 p-2.5"><Activity size={24} className="text-orange-400" /></span>
          <div className="min-w-[200px] flex-1">
            <h2 className="font-cond text-2xl font-bold leading-tight sm:text-3xl">Live Forecourt</h2>
            <p className="text-sm text-blue-200">
              {demo ? "DEMO sample pump shown below · " : `${props.pumpName} · `}
              {settings["stationName"] || "ANANT FUEL CENTRE"} · {settings["oilCompany"] || "IndianOil (IOCL)"} {settings["stationId"] || "232702"} · GVR {settings["hwDispenserModel"] || "SIDSMU2T11C2M00"} · {settings["hwNozzleCount"] || "2"} nozzles · Orpak {orpakVersion || "7.56.6.3.1001292"} read-only
              {" "}· ATG available
            </p>
          </div>
          <Pill tone={overallTone} pulse={model.orpakLive}>{overallLabel}</Pill>
          <button onClick={props.onRefresh} disabled={props.refreshing}
            className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-sm font-bold text-slate-900 disabled:opacity-60">
            <RefreshCw size={15} className={props.refreshing ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
        <p className="px-4 pb-3 text-xs text-blue-200/90 sm:px-5">
          Auto-refresh every 10 seconds. Levels, day sales and last transactions are recorded data;
          fueling/idle/communicating appear only from verified Orpak/gateway events — never simulated production values.
          {!props.online && " You are offline: showing last loaded records."}
        </p>
      </div>

      {/* Summary strip — mirrors reference top cards, original styling */}
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {(["Petrol (MS)", "Diesel (HSD)"] as const).map((product) => {
          const pal = productPalette(product);
          const stock = model.stockByProduct.get(product) ?? 0;
          const price = model.priceFor(product);
          return (
            <button key={product} onClick={() => go("tank")} className="rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm transition hover:shadow">
              <p className="flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide text-[var(--dim)]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: pal.main }} />{productCode(product)} · {product}
              </p>
              <p className="font-cond mt-1 text-[26px] font-bold leading-none" style={{ color: pal.deep }}>
                {price ? inr2(price) : "Price —"}<span className="text-sm text-[var(--dim)]"> /L</span>
              </p>
              <p className="mt-1 text-sm font-semibold"><AnimatedNumber value={stock} format={num} /> L in tanks</p>
            </button>
          );
        })}
        <button onClick={() => go("sales")} className="rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm">
          <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">AUTO TXN TODAY (ORPAK)</p>
          <p className="font-cond mt-1 text-[26px] font-bold leading-none text-green-700">{model.autoToday.length}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{inr(model.autoToday.reduce((s, r) => s + r.amount, 0))} · verified events</p>
        </button>
        <button onClick={() => go("meter")} className="rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm">
          <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">MANUAL / METER TODAY</p>
          <p className="font-cond mt-1 text-[26px] font-bold leading-none">{model.manualToday.length + model.meterToday.length}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{model.manualToday.length} manual sale(s) · {model.meterToday.length} meter reading(s)</p>
        </button>
        <button onClick={() => go("tank")} className="rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm">
          <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">TOTAL STOCK / ULLAGE</p>
          <p className="font-cond mt-1 text-[26px] font-bold leading-none"><AnimatedNumber value={model.totalStock} format={num} /> L</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Ullage {num(model.totalUllage)} L of {num(model.totalCap)} L capacity</p>
        </button>
        <button onClick={() => go("notifications")} className="rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm">
          <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">OPERATIONAL ALERTS</p>
          <p className={`font-cond mt-1 text-[26px] font-bold leading-none ${model.alarms.length ? "text-red-600" : "text-green-700"}`}>{model.alarms.length}</p>
          <p className="mt-1 line-clamp-2 text-sm text-[var(--dim)]">{model.alarms[0]?.text ?? "All clear"}</p>
        </button>
      </div>

      {/* Inventory mix bar */}
      {model.totalCap > 0 && (
        <div className="mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Inventory mix — stock vs ullage</h3>
            <div className="flex flex-wrap gap-3 text-xs font-semibold">
              {[...model.stockByProduct.entries()].map(([product, stock]) => (
                <span key={product} className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: productPalette(product).main }} />{product} {num(stock)} L
                </span>
              ))}
              <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />Ullage {num(model.totalUllage)} L</span>
            </div>
          </div>
          <div className="mt-3 flex h-5 overflow-hidden rounded-full bg-slate-200" role="img"
            aria-label={`Inventory mix: ${[...model.stockByProduct.entries()].map(([p, s]) => `${p} ${num(s)} litres`).join(", ")}, ullage ${num(model.totalUllage)} litres`}>
            {[...model.stockByProduct.entries()].map(([product, stock]) => (
              <div key={product} className="pp-bar h-full" style={{ width: `${model.totalCap ? (stock / model.totalCap) * 100 : 0}%`, background: `linear-gradient(90deg,${productPalette(product).light},${productPalette(product).main})` }} />
            ))}
          </div>
        </div>
      )}

      {/* Tanks */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <h3 className="font-cond text-xl font-bold">Fuel Tanks</h3>
        <span className="text-sm text-[var(--dim)]">Capacity · stock · ullage{demo ? " · DEMO sample stock" : ""}</span>
        <button onClick={() => go("dip")} className="ml-auto rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-sm font-bold">Dip / ATG readings</button>
      </div>
      {model.tanks.length === 0 ? (
        <div className="mt-3 rounded-3xl bg-[var(--surface)] p-8 text-center shadow-sm">
          <Droplets size={40} className="mx-auto text-orange-500" />
          <p className="mt-2 font-bold">No tanks registered yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--dim)]">Add each tank with product, capacity and opening stock. The animated level, ullage and low-stock alerts then run from your recorded stock and ATG/dip readings.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button onClick={() => go("tank")} className="rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Add tank</button>
            <button onClick={() => go("onboarding")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Setup wizard</button>
            <button onClick={() => go("integrations")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Orpak / ATG integration</button>
          </div>
        </div>
      ) : (
        <div className={`mt-3 grid gap-3 md:grid-cols-2 ${model.tanks.length >= 3 ? "xl:grid-cols-3" : "xl:grid-cols-2"}`}>
          {model.tanks.map((t, i) => {
            const pal = productPalette(t.rec.product);
            const statusPill = t.communicating
              ? <Pill tone="green" pulse>COMMUNICATING</Pill>
              : demo ? <Pill tone="amber">DEMO STOCK</Pill>
              : <Pill tone="grey">MANUAL / BOOK STOCK</Pill>;
            const sparkMax = Math.max(1, ...t.history);
            const sparkPts = t.history.map((v, j) => `${(j / Math.max(1, t.history.length - 1)) * 100},${26 - (v / sparkMax) * 22}`).join(" ");
            return (
              <article key={t.rec.id} className="pp-card-in overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]" style={{ animationDelay: `${i * 70}ms` }}>
                <div className="flex items-start gap-2 px-4 pt-3.5">
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate font-bold">{t.rec.title}</h4>
                    <p className="text-sm font-semibold" style={{ color: pal.deep }}>
                      {t.rec.product || "Product not set"} · {productCode(t.rec.product)}
                      {model.priceFor(t.rec.product) ? ` · ${inr2(model.priceFor(t.rec.product))}/L` : ""}
                    </p>
                  </div>
                  {statusPill}
                </div>
                <button onClick={() => go("tank")} aria-label={`Open tank ${t.rec.title}`} className="block w-full px-3">
                  <TankVisual pct={t.pct} product={t.rec.product} low={t.low} label={t.rec.title} />
                </button>
                <div className="grid grid-cols-3 divide-x divide-[var(--border)] border-t border-[var(--border)] text-center">
                  <div className="px-2 py-3">
                    <p className="flex items-center justify-center gap-1 text-[11px] font-extrabold tracking-wide text-[var(--dim)]"><Droplets size={12} style={{ color: pal.main }} />VOLUME</p>
                    <p className="font-cond text-[22px] font-bold leading-tight"><AnimatedNumber value={t.rec.qty} format={num} /> L</p>
                  </div>
                  <div className="px-2 py-3">
                    <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">CAPACITY</p>
                    <p className="font-cond text-[22px] font-bold leading-tight">{t.cap ? `${num(t.cap)} L` : "Not set"}</p>
                  </div>
                  <div className="px-2 py-3">
                    <p className="text-[11px] font-extrabold tracking-wide text-[var(--dim)]">ULLAGE</p>
                    <p className="font-cond text-[22px] font-bold leading-tight">{t.ullage === null ? "—" : `${num(t.ullage)} L`}</p>
                  </div>
                </div>
                <div className="space-y-1 px-4 pb-4 text-[13px] text-[var(--dim)]">
                  {t.low && <p className="flex items-center gap-1.5 font-bold text-red-600"><TriangleAlert size={15} /> Low stock — plan tanker order ({num(t.ullage ?? 0)} L ullage available)</p>}
                  {t.physical !== null ? (
                    <p>
                      Physical ({t.dipSource === "orpak" ? "Orpak inventory" : t.dipSource === "atg" ? "ATG" : t.dipSource === "manual" ? "manual dip" : "dip"}): <b className="text-[var(--text)]">{num(t.physical)} L</b>
                      {t.variance !== null && <> · variance <b className={Math.abs(t.variance) > Math.max(20, t.rec.qty * 0.005) ? "text-red-600" : "text-green-700"}>{t.variance > 0 ? "+" : ""}{num(t.variance)} L</b></>}
                      {t.temperature ? ` · ${t.temperature}°C` : ""}{t.water > 0 ? ` · water ${num(t.water)} L` : ""}
                      <span className="block text-xs">Reading: {t.dipWhen}</span>
                    </p>
                  ) : <p>No ATG/dip physical reading recorded yet — showing calculated book stock.</p>}
                  {t.history.length >= 2 && (
                    <div className="flex items-center gap-2 pt-1">
                      <span className="text-xs font-bold">Physical trend</span>
                      <svg viewBox="0 0 100 30" className="h-7 w-28" role="img" aria-label={`Physical stock trend for ${t.rec.title}, latest ${num(t.history[t.history.length - 1] ?? 0)} litres`}>
                        <polyline points={sparkPts} fill="none" stroke={pal.main} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
                      </svg>
                      <span className="text-xs">{num(t.history[0] ?? 0)} → {num(t.history[t.history.length - 1] ?? 0)} L</span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Dispensers / nozzles */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <h3 className="font-cond text-xl font-bold">Dispensers &amp; Nozzles</h3>
        <span className="flex items-center gap-1 text-sm text-[var(--dim)]"><Lock size={13} /> Read-only via Orpak — Pump Power never controls dispensing</span>
        {demo && model.nozzles.length !== 2 && (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-extrabold text-amber-800">
            DEMO SAMPLE: {model.nozzles.length} nozzle cards · client site = 1 GVR DU, 2 nozzles
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5" role="group" aria-label="Filter nozzles">
          {([["all", "All"], ["MS", "MS Petrol"], ["HSD", "HSD Diesel"], ["fueling", "Fueling"], ["issues", "Issues"]] as const).map(([key, label]) => (
            <button key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}
              className={`rounded-full px-3 py-1.5 text-[13px] font-bold ${filter === key ? "bg-[var(--navy)] text-white" : "bg-[var(--surface)] ring-1 ring-[var(--border)]"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {model.nozzles.length === 0 ? (
        <div className="mt-3 rounded-3xl bg-[var(--surface)] p-8 text-center shadow-sm">
          <Fuel size={40} className="mx-auto text-orange-500" />
          <p className="mt-2 font-bold">No dispensers / nozzles mapped yet</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-[var(--dim)]">
            Client hardware is confirmed: ANANT FUEL CENTRE (IOCL Station ID 232702), GVR SIDSMU2T11C2M00, 2 nozzles, Orpak 7.56.6.3.1001292 (DB 1347, Phase 7 Retail), ATG available, IOCL Vishleshan portal — NOT CONNECTED until vendor authorization/API access granted.
            Record the exact Orpak nozzle IDs, product and tank for both nozzles — cards, day sale and last transaction then populate from recorded events.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button onClick={() => go("integrations")} className="rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Map Orpak nozzles</button>
            <button onClick={() => go("dispenser")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Dispenser register</button>
            <button onClick={() => go("meter")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Manual meter entry</button>
          </div>
        </div>
      ) : filteredNozzles.length === 0 ? (
        <p className="mt-3 rounded-2xl bg-[var(--surface)] p-6 text-center font-semibold text-[var(--dim)]">
          No nozzle matches this filter{filter === "fueling" ? " — no verified fueling event right now" : ""}.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {model.dus.filter((du) => du.nozzles.some((n) => filteredNozzles.includes(n))).map((du) => (
            <section key={du.key} aria-label={`Dispenser ${du.title}`}
              className="overflow-hidden rounded-3xl bg-[var(--surface)] shadow-sm ring-1 ring-[var(--border)]">
              <div className="flex flex-wrap items-center gap-2 border-b-4 px-4 py-3" style={{ borderColor: du.statusTone === "green" ? "#16a34a" : du.statusTone === "amber" ? "#f59e0b" : "#dc2626" }}>
                <span className="rounded-xl bg-[var(--navy)] p-2 text-white"><Fuel size={19} /></span>
                <div className="min-w-[150px] flex-1">
                  <h4 className="font-cond text-[22px] font-bold leading-none">{du.title}</h4>
                  <p className="text-[13px] leading-snug text-[var(--dim)]">Make: {du.make}{du.model ? ` · Model: ${du.model}` : ""} · {du.nozzles.length} nozzle(s)</p>
                </div>
                <Pill tone={du.statusTone} pulse={du.statusTone === "green"}>{du.statusLabel}</Pill>
                {model.orpakLive
                  ? <span className="flex items-center gap-1 text-[13px] font-bold text-green-700"><Wifi size={15} /> Communicating</span>
                  : <span className="flex items-center gap-1 text-[13px] font-bold text-[var(--dim)]"><WifiOff size={15} /> {demo ? "Demo — not connected" : "Not connected"}</span>}
              </div>
              <div className="grid gap-3 p-3 sm:grid-cols-2">
                {du.nozzles.filter((n) => filteredNozzles.includes(n)).map((n, i) => {
                  const pal = productPalette(n.product);
                  const fueling = n.statusKind === "fueling" || n.statusKind === "sim-fueling";
                  const idle = n.statusKind === "idle" || n.statusKind === "sim-idle" || (demo && n.statusKind === "unknown");
                  const isSelected = selected?.key === n.key;
                  return (
                    <article key={n.key}
                      className={`pp-card-in relative overflow-hidden rounded-3xl ring-2 transition ${isSelected ? "ring-orange-500" : "ring-[var(--border)]"} ${fueling ? "pp-fueling-card" : ""}`}
                      style={{ background: `linear-gradient(165deg, ${pal.soft} 0%, var(--surface) 58%)`, animationDelay: `${i * 80}ms` }}>
                      <button onClick={() => selectNozzle(n.key)} aria-expanded={isSelected}
                        aria-label={`Select nozzle ${n.id} ${n.product} details`}
                        className="block w-full p-4 text-left">
                        <span className="flex items-center gap-2">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white" style={{ background: pal.main }}>
                            {n.id.replace(/\D/g, "") || n.id.slice(0, 2)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-lg font-extrabold leading-tight">Nozzle {n.id} · {n.code}</span>
                            <span className="block break-words text-[13px] text-[var(--dim)]">{n.product || "Product not mapped"}{n.price ? ` · ${inr2(n.price)}/L` : ""}</span>
                          </span>
                          {n.preset === "unknown"
                            ? <span className="rounded-full bg-slate-200 px-2.5 py-1 text-[11px] font-extrabold text-slate-600">MODE NOT REPORTED</span>
                            : <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${n.preset === "preset" ? "bg-amber-400 text-amber-950" : "bg-[var(--navy)] text-white"}`}>
                                {n.preset === "preset" ? "PRESET" : "NON-PRESET"}{demo ? " · DEMO" : ""}
                              </span>}
                        </span>
                        <NozzleVisual product={n.product} fueling={fueling} idle={idle} />
                        <span className="flex justify-center"><Pill tone={n.statusTone} pulse={fueling}>{n.statusLabel}</Pill></span>
                        {fueling && n.currentLitres !== null && (
                          <span className="mt-3 grid grid-cols-2 gap-2 text-center">
                            <span className="rounded-2xl bg-[var(--navy)] px-2 py-2.5 text-white">
                              <span className="block text-[10px] font-extrabold tracking-widest text-blue-300">LIVE QUANTITY</span>
                              <span className="font-cond block text-[26px] font-bold leading-tight"><AnimatedNumber value={n.currentLitres} format={num2} /> L</span>
                            </span>
                            <span className="rounded-2xl bg-orange-500 px-2 py-2.5 text-white">
                              <span className="block text-[10px] font-extrabold tracking-widest text-orange-100">LIVE AMOUNT</span>
                              <span className="font-cond block text-[26px] font-bold leading-tight"><AnimatedNumber value={n.currentAmount ?? 0} format={(v) => inr(v)} /></span>
                            </span>
                          </span>
                        )}
                        {(n.presetAmount > 0 || n.presetLitres > 0) && (
                          <span className="mt-2 block text-center text-[13px] font-bold text-amber-700">
                            Preset target: {n.presetAmount > 0 ? inr(n.presetAmount) : ""}{n.presetAmount > 0 && n.presetLitres > 0 ? " · " : ""}{n.presetLitres > 0 ? `${num2(n.presetLitres)} L` : ""}
                          </span>
                        )}
                        <span className="mt-3 block space-y-1.5 border-t border-[var(--border)] pt-3 text-sm">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="font-bold tracking-wide text-[var(--dim)]">DAY SALE</span>
                            <span className="font-cond text-[22px] font-bold leading-none" style={{ color: pal.deep }}>
                              <AnimatedNumber value={n.dayLitres} format={num2} /> L
                            </span>
                          </span>
                          <span className="block text-right text-xs text-[var(--dim)]">{inr(n.dayAmount)} · {n.daySource}</span>
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="font-bold tracking-wide text-[var(--dim)]">LAST SALE</span>
                            <span className="font-cond text-[22px] font-bold leading-none">{n.lastAmount === null ? "—" : inr(n.lastAmount)}</span>
                          </span>
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="font-bold tracking-wide text-[var(--dim)]">LAST TXN</span>
                            <span className="text-right font-semibold">{n.lastWhen}</span>
                          </span>
                          <span className="block text-right text-xs text-[var(--dim)]">
                            {n.lastLitres !== null ? `${num2(n.lastLitres)} L · ` : ""}source: {n.lastSource}
                            {n.statusWhen ? ` · status ${n.statusWhen}` : ""}
                          </span>
                          <span className="block pt-1">
                            <span className="mb-1 flex justify-between text-xs font-bold text-[var(--dim)]"><span>Day sale vs busiest nozzle</span><span>{Math.round((n.dayLitres / maxDay) * 100)}%</span></span>
                            <span className="block h-2 overflow-hidden rounded-full bg-slate-200">
                              <span className="pp-bar block h-full rounded-full" style={{ width: `${(n.dayLitres / maxDay) * 100}%`, background: `linear-gradient(90deg,${pal.light},${pal.main})` }} />
                            </span>
                          </span>
                          {n.issues.length > 0 && (
                            <span className="block rounded-xl bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-800">
                              {n.issues.map((issue) => <span key={issue} className="flex items-start gap-1.5"><TriangleAlert size={14} className="mt-0.5 shrink-0" />{issue}</span>)}
                            </span>
                          )}
                        </span>
                      </button>
                      <div className="flex gap-2 px-4 pb-4">
                        <button onClick={() => selectNozzle(n.key)} className="flex-1 rounded-full bg-[var(--navy)] px-3 py-2 text-sm font-bold text-white">
                          {isSelected ? "Details below ↓" : "Nozzle details"}
                        </button>
                        <button onClick={() => go(n.mapped ? "sales" : "integrations")} className="flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold">
                          {n.mapped ? `Tank: ${n.tankTitle}` : "Fix tank mapping"}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Selected nozzle detail: trend + latest transactions */}
      {selected && (
        <div ref={detailRef} className="mt-3 scroll-mt-28 rounded-3xl bg-[var(--surface)] p-4 shadow-sm ring-1 ring-[var(--border)]">
          <div className="flex flex-wrap items-center gap-2">
            <Gauge size={19} className="text-orange-500" />
            <h4 className="font-cond text-xl font-bold">Nozzle {selected.id} · {selected.code} — sales &amp; latest transactions</h4>
            <Pill tone={selected.statusTone} pulse={selected.statusKind === "fueling"}>{selected.statusLabel}</Pill>
            <span className="text-sm text-[var(--dim)]">{selected.product || "Product not mapped"}{selected.tankTitle ? ` · ${selected.tankTitle}` : " · tank mapping pending"}</span>
            <button onClick={() => go("sales")} className="ml-auto rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm font-bold">All fuel sales</button>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-sm font-bold">Last 7 days — litres sold</p>
              <div className="mt-3 flex h-36 items-end gap-2" role="img"
                aria-label={`7 day litres for nozzle ${selected.id}: ${selected.trend.map((t) => `${t.date} ${num(t.litres)} litres`).join(", ")}`}>
                {selected.trend.map((t) => (
                  <div key={t.date} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${t.date}: ${num2(t.litres)} L`}>
                    <span className="text-[10px] font-bold text-[var(--dim)]">{num(t.litres)}</span>
                    <div className="pp-bar w-full max-w-10 rounded-t-lg"
                      style={{ height: `${Math.max(3, (t.litres / maxTrend) * 96)}px`, background: `linear-gradient(180deg,${productPalette(selected.product).light},${productPalette(selected.product).main})` }} />
                    <span className="text-[10px] text-[var(--dim)]">{t.date.slice(8)}/{t.date.slice(5, 7)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">From recorded transactions; meter readings used on days without transaction events (never double-counted).</p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl bg-[var(--surface2)] p-3"><p className="text-[11px] font-extrabold text-[var(--dim)]">DAY SALE</p><p className="font-cond text-xl font-bold">{num2(selected.dayLitres)} L</p></div>
                <div className="rounded-2xl bg-[var(--surface2)] p-3"><p className="text-[11px] font-extrabold text-[var(--dim)]">DAY AMOUNT</p><p className="font-cond text-xl font-bold">{inr(selected.dayAmount)}</p></div>
                <div className="rounded-2xl bg-[var(--surface2)] p-3"><p className="text-[11px] font-extrabold text-[var(--dim)]">7-DAY TOTAL</p><p className="font-cond text-xl font-bold">{num(selected.trend.reduce((s, t) => s + t.litres, 0))} L</p></div>
              </div>
            </div>
            <div>
              <p className="flex items-center gap-1.5 text-sm font-bold"><Clock size={15} /> Latest transactions</p>
              {selected.txns.length === 0 ? (
                <p className="mt-3 rounded-2xl bg-[var(--surface2)] p-4 text-sm text-[var(--dim)]">
                  No transaction events recorded for this nozzle yet — the day total above is meter-based, so there is no last-sale figure to show.
                  {" "}Completed Orpak transactions will appear here automatically after vendor-authorized integration; manual sales can be recorded in Hardware &amp; Integrations.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-[var(--border)]">
                  {selected.txns.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ background: productPalette(r.product).soft }}>
                        <Fuel size={16} style={{ color: productPalette(r.product).deep }} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">
                          {num2(r.qty)} L · {inr(r.amount)}
                          {isSim(r) && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-800">SIMULATOR</span>}
                          {dstr(r, "presetMode") && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-600">{dstr(r, "presetMode").toUpperCase()}</span>}
                        </span>
                        <span className="block truncate text-xs text-[var(--dim)]">
                          {fmtWhen(dstr(r, "completedAt") || r.updated_at, r.date)} · {dstr(r, "source") || "recorded"}
                          {dstr(r, "paymentMode") ? ` · ${dstr(r, "paymentMode")}` : ""}
                          {dstr(r, "vehicle") ? ` · ${dstr(r, "vehicle")}` : ""}
                          {dstr(r, "externalId") ? ` · ${dstr(r, "externalId")}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs font-semibold text-[var(--dim)]">
                        {dnum(r, "price") ? `${inr2(dnum(r, "price"))}/L` : ""}
                        {dstr(r, "meterAfter") ? <span className="block">meter {dstr(r, "meterAfter")}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {!model.orpakLive && (
                <p className="mt-3 flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-[13px] font-semibold text-amber-900">
                  <Cable size={16} className="mt-0.5 shrink-0" />
                  <span>
                    Orpak live feed is NOT CONNECTED yet — vendor authorization/API access pending for Orpak {orpakVersion || "7.56.6.3.1001292"}.
                    Vendor authorization + interface licence + local gateway will switch this card to verified live fueling —
                    until then it shows recorded/manual data only.
                    <button onClick={() => go("integrations")} className="ml-1 font-extrabold underline">Open integration checklist</button>
                  </span>
                </p>
              )}
              {model.orpakLive && (
                <p className="mt-3 flex items-center gap-2 rounded-2xl bg-green-50 px-3.5 py-2.5 text-[13px] font-semibold text-green-900">
                  <CircleCheck size={16} /> Orpak communicating — completed transactions and nozzle status update automatically.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {props.standalone && (
        <p className="mt-3 text-center text-xs text-[var(--dim)]">
          Pump Power live monitoring · GVR dispensers · Orpak automation (read-only) · ATG available
        </p>
      )}
    </section>
  );
}
