import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import {
  Cable, Fuel, Gauge, Smartphone, ShieldCheck, Activity, Server, QrCode,
  ClipboardCheck, ScrollText, TriangleAlert, CircleCheck, RefreshCw, Plus, Trash2,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import { actionFields } from "./fields";
import type { Actions } from "../../server/src/actions";
const FIELDS = actionFields<typeof Actions>();

type Rec = ApiResponse<typeof api, "getState">["records"][number];
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const num = (n: number) => Math.round(n).toLocaleString("en-IN");
const dstr = (r: Rec, k: string) => String(r.data[k] ?? "");
const dnum = (r: Rec, k: string) => Number(r.data[k] ?? 0) || 0;
const isSim = (r: Rec) => r.environment === "simulator" || dnum(r, "simulated") === 1;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.toUpperCase();

const ADAPTERS = [
  { name: "Orpak 7.56.6.3.1001292 — PRIMARY (existing system, stays in place)", detail: "ANANT FUEL CENTRE (IndianOil IOCL, Station ID 232702, DB 1347, Phase 7 Retail). Authorized READ-ONLY integration only, via the vendor-supported third-party BOS/POS-style interface or ForeNet/head-office export for this exact build — whichever GVR/Orpak confirms in writing with licence + documentation. No public API specification exists for this version, so no endpoint/protocol is assumed. NOT CONNECTED until vendor authorization + API access are granted." },
  { name: "GVR dispenser SIDSMU2T11C2M00 — 2 nozzles (via Orpak only)", detail: "Pump Power never talks to the GVR dispenser directly and never modifies firmware, calibration, safety interlocks or hardware controls. Completed-transaction events arrive through Orpak: nozzle ID, product, litres, amount, meter before/after, timestamp, Orpak transaction ID. Each event auto-deducts the mapped tank." },
  { name: "IOCL Vishleshan — existing monitoring portal (reference only)", detail: "Vishleshan is IOCL's cloud analytics/monitoring portal for the outlet. No public dealer API was found; Pump Power must not scrape the portal or reuse dealer login credentials. Use it to cross-check totals during supervised testing. Any Vishleshan data feed needs IOCL approval through the dealer/IOCL channel." },
  { name: "Tank inventory via Orpak / ATG", detail: "Available inventory from Orpak (and its TLG/ATG where fitted): physical litres, dip, temperature, ullage. Physical vs calculated variance alerts; stock is never silently overwritten." },
  { name: "Secure local integration gateway", detail: "Small service on the pump LAN (counter PC / mini-PC) that talks to FCC/ATG on the local network, buffers events offline, and forwards normalised events to Pump Power with the gateway token. Duplicate external IDs are rejected server-side." },
  { name: "Merchant UPI provider", detail: "Provider API + signature-verified webhooks (e.g. bank/PSP aggregator). Webhook signature verification happens at provider/gateway; only verified payments enter the ledger as matched. Unverified payments stay Unmatched." },
  { name: "Dynamic UPI QR", detail: "Standard NPCI UPI intent (upi://pay) generated locally with amount + transaction reference. Scanning pays the merchant VPA; confirmation still requires provider verification." },
  { name: "POS / card terminal", detail: "Payment classification (Cash/UPI/Card/Credit/Wallet) on every sale; card/wallet settlements reconcile in Digital Payments + Bank modules." },
  { name: "Manual fallback", detail: "Every automation has a manual path: meter reading, manual dip, manual UPI verification, cash tally. Manual mode works fully offline with queued sync." },
];

const CHECKLIST: [string, string][] = [
  ["orpak-version", "DONE: exact version confirmed from site screenshot — Orpak 7.56.6.3.1001292, DB 1347, Phase 7 Retail, Station 232702 ANANT FUEL CENTRE (dealer to confirm product name: SiteOmat / SiteOmat360 / ForeSite for this build)"],
  ["iocl-approval", "IOCL approval obtained if outlet/dealer agreement requires it for third-party read-only data access (Vishleshan remains IOCL portal; no scraping, no shared dealer credentials)"],
  ["vishleshan-recon", "Supervised test reconciled against IOCL Vishleshan + physical meter/dip before go-live"],
  ["orpak-interface", "GVR/Orpak dealer confirms in writing the supported third-party interface for that version (API / TPI / BOS-POS / ForeNet export) + official documentation supplied"],
  ["orpak-license", "Interface licence/module purchased or confirmed included; licence terms allow third-party read-only access to transactions, meters and inventory"],
  ["orpak-auth", "Written vendor/dealer authorization for Pump Power read-only integration; oil-company approval obtained if the outlet agreement requires it"],
  ["orpak-fields", "Vendor confirms available fields: Orpak txn ID, nozzle ID, product, litres, amount, unit price, meter before/after, timestamp, shift/attendant, tank inventory"],
  ["network", "Network ready: Orpak PC/server on site LAN, static IP or reservation, gateway PC on same LAN/VLAN, outbound HTTPS allowed, no inbound port opened to the dispenser"],
  ["gateway-pc", "Local gateway PC/mini-PC on pump LAN with UPS; Orpak-side configuration done only by authorised GVR/Orpak technician"],
  ["mapping", "Both GVR nozzles mapped: exact Orpak nozzle ID -> product -> tank, verified against physical layout and a test dispense"],
  ["readonly", "Read-only scope verified: Pump Power cannot start/stop dispensing, change price/calibration, or touch firmware, ESD, interlocks or safety systems"],
  ["safety", "No interference with dispenser controls or safety systems; Orpak remains the controlling automation system"],
  ["merchant", "Merchant UPI account + provider API keys/webhook secret obtained from bank/PSP (never shared in chat)"],
  ["webhook", "Provider webhook endpoint + signature verification tested in provider sandbox"],
  ["settlement", "Bank settlement account + statement format confirmed for auto-reconciliation"],
  ["offline", "Offline buffering tested: gateway queues events during internet loss and replays without duplicates"],
  ["sim-purge", "Simulator data purged and opening stock verified by physical dip before go-live"],
  ["training", "Operators trained on manual fallback (meter, dip, tally) for hardware failure"],
  ["support", "Vendor support contacts + escalation for FCC/ATG failure recorded"],
];

export function Integrations(props: {
  records: Rec[]; settings: Record<string, string>; adminToken: string; sessionToken: string; isAdmin: boolean;
  adminConfigured: boolean; flash: (m: string) => void; invalidate: () => void;
  go: (id: string) => void; pumpName: string; demo: boolean; openAdmin: () => void;
}) {
  const { records, settings, flash, invalidate } = props;
  const adminToken = props.adminToken || undefined;
  const sessionToken = props.sessionToken || undefined;
  const tokens = { adminToken, sessionToken };
  const diag = useQuery({ queryKey: ["diag", adminToken, sessionToken], queryFn: () => api.integrationDiagnostics(tokens) });
  const validate = useQuery({ queryKey: ["orpak-validate", adminToken, sessionToken], queryFn: () => api.validateOrpakMapping(tokens), enabled: false });
  const businessEnv = props.demo ? "demo" : "production";
  const business = records.filter((r) => r.environment === businessEnv);
  const devices = records.filter((r) => r.module === "devices");
  const dispensers = business.filter((r) => r.module === "dispenser");
  const tanks = business.filter((r) => r.module === "tank");
  const products = [...new Set(business.filter((r) => r.module === "products" && r.status === "Active").map((r) => r.product).filter(Boolean))];
  const syncLogs = records.filter((r) => r.module === "synclog").slice(-15).reverse();
  const simCount = records.filter((r) => r.environment === "simulator").length;
  const today = new Date().toISOString().slice(0, 10);
  const simSalesToday = records.filter((r) => r.module === "sales" && r.date === today && r.environment === "simulator");
  const upiToday = business.filter((r) => r.module === "upi" && r.date === today);
  const unmatched = business.filter((r) => r.module === "upi" && r.status === "Unmatched");

  const [cfg, setCfg] = useState<Record<string, string>>({});
  const cfgVal = (k: string, dflt = "") => cfg[k] ?? settings[k] ?? dflt;
  const checklist = useMemo(() => {
    try { return JSON.parse(settings["readinessChecklist"] ?? "{}") as Record<string, boolean>; } catch { return {}; }
  }, [settings]);
  const [checkDraft, setCheckDraft] = useState<Record<string, boolean> | null>(null);
  const checks = checkDraft ?? checklist;
  const doneCount = CHECKLIST.filter(([k]) => checks[k]).length;

  // forms
  const [simNozzle, setSimNozzle] = useState(settings["nozzle1Id"] || "P1");
  const [simProduct, setSimProduct] = useState(products[0] ?? "Petrol (MS)");
  const [simLitres, setSimLitres] = useState("10");
  const [simPay, setSimPay] = useState<"Cash" | "UPI" | "Card" | "Credit" | "Wallet">("UPI");
  const [simTank, setSimTank] = useState("");
  const [simPreset, setSimPreset] = useState<"preset" | "non-preset" | "unknown">("non-preset");
  const [manualMode, setManualMode] = useState(false);
  const [atgTank, setAtgTank] = useState("");
  const [atgLitres, setAtgLitres] = useState("");
  const [upiAmount, setUpiAmount] = useState("500");
  const [upiRef, setUpiRef] = useState(() => uid("UPI"));
  const [settleId, setSettleId] = useState("");
  const [settleTotal, setSettleTotal] = useState("");
  const [gatewayTokenShown, setGatewayTokenShown] = useState("");
  const [devName, setDevName] = useState("");
  const [devCode, setDevCode] = useState("");
  const [devKind, setDevKind] = useState("Orpak");
  const [mapNozzle, setMapNozzle] = useState("");
  const [mapTank, setMapTank] = useState("");
  const [mapDispenser, setMapDispenser] = useState("");

  const mut = <T,>(fn: (a: T) => Promise<{ message?: string }>, ok?: string) => ({
    mutationFn: fn,
    onSuccess: (r: { message?: string }) => { flash(r.message ?? ok ?? "Done ✓"); invalidate(); diag.refetch(); },
    onError: (e: unknown) => flash(e instanceof Error ? e.message : "Failed"),
  });
  const dispenserMut = useMutation(mut((a: Parameters<typeof api.ingestDispenserTransaction>[0]) => api.ingestDispenserTransaction(a)));
  const nozzleStatusMut = useMutation(mut((a: Parameters<typeof api.ingestNozzleStatus>[0]) => api.ingestNozzleStatus(a)));
  const atgMut = useMutation(mut((a: Parameters<typeof api.ingestAtgReading>[0]) => api.ingestAtgReading(a)));
  const upiMut = useMutation(mut((a: Parameters<typeof api.ingestUpiPayment>[0]) => api.ingestUpiPayment(a)));
  const settleMut = useMutation(mut((a: Parameters<typeof api.ingestSettlement>[0]) => api.ingestSettlement(a)));
  const heartbeatMut = useMutation(mut((a: Parameters<typeof api.deviceHeartbeat>[0]) => api.deviceHeartbeat(a)));
  const configMut = useMutation({
    mutationFn: (values: Record<string, string>) => api.saveIntegrationConfig({ values, ...tokens }),
    onSuccess: () => { flash("Integration configuration saved ✓"); setCfg({}); setCheckDraft(null); invalidate(); diag.refetch(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Save failed — admin login may be required"),
  });
  const tokenMut = useMutation({
    mutationFn: () => api.generateGatewayToken(tokens),
    onSuccess: (r) => { setGatewayTokenShown(r.token); flash("Gateway token generated — copy it now, it is shown only once."); diag.refetch(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Failed"),
  });
  const purgeMut = useMutation({
    mutationFn: () => api.purgeSimulator(tokens),
    onSuccess: (r) => { flash(`Simulator purged: ${r.removed} isolated records removed. Production stock/balances were never touched, so no restore was needed.`); invalidate(); diag.refetch(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Purge failed"),
  });
  const saveRecMut = useMutation({
    mutationFn: (a: Parameters<typeof api.saveRecord>[0]) => api.saveRecord({ ...a, ...tokens }),
    onSuccess: () => { flash("Saved ✓"); invalidate(); diag.refetch(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Save failed"),
  });
  const delMut = useMutation({
    mutationFn: (id: number) => api.deleteRecord({ id, version: records.find((r) => r.id === id)?.version, ...tokens }),
    onSuccess: () => { flash("Deleted"); invalidate(); },
    onError: () => flash("Delete failed"),
  });

  const merchantVpa = cfgVal("merchantVpa");
  const merchantName = cfgVal("merchantName", props.pumpName);
  const qrAmount = Number(upiAmount) || 0;
  const upiIntent = merchantVpa
    ? `upi://pay?pa=${encodeURIComponent(merchantVpa)}&pn=${encodeURIComponent(merchantName)}&am=${qrAmount.toFixed(2)}&cu=INR&tr=${encodeURIComponent(upiRef)}&tn=${encodeURIComponent("Fuel payment " + upiRef)}`
    : "";
  const status = diag.data?.status ?? "Checking…";
  const orpakService = diag.data?.services.find((x) => x.id === "orpak");
  const live = Boolean(orpakService?.live);
  const box = "mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm";
  const btn = "rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
  const btnOrange = "rounded-full bg-orange-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
  const input = "mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5";
  const simBadge = <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-800">SIMULATOR — TEST ONLY</span>;
  const orpakSales = business.filter((r) => r.module === "sales" && r.environment === "production" && dstr(r, "source") === "orpak");
  const orpakInventory = business.filter((r) => r.module === "dip" && r.environment === "production" && dstr(r, "source") === "orpak");
  const vendorAsk = [
    "To: Gilbarco Veeder-Root / Orpak authorised dealer (copy: IOCL dealer support if required) — Pump Power read-only integration request",
    "",
    "Client-confirmed site details:",
    "- Oil company: IndianOil (IOCL)",
    "- Station: ANANT FUEL CENTRE, Station ID: 232702",
    "- Dispenser: GVR, model SIDSMU2T11C2M00, 2 nozzles",
    "- Automation: Orpak, software version 7.56.6.3.1001292, DB identifier 1347, Phase 7 Retail",
    "- Automatic tank monitoring: Available",
    "- Existing monitoring portal: IOCL Vishleshan",
    "",
    "We request authorized READ-ONLY access only. Orpak will remain the controlling automation system.",
    "Pump Power will not modify dispenser firmware, calibration, prices, safety interlocks or hardware controls,",
    "and will not scrape IOCL Vishleshan or use dealer portal credentials.",
    "",
    "Please confirm in writing for Orpak version 7.56.6.3.1001292 (DB 1347, Phase 7 Retail):",
    "1. Exact installed product name for this build (SiteOmat / SiteOmat360 / ForeSite / other).",
    "2. Supported third-party interface for this version (third-party BOS/POS interface / API / ForeNet or head-office export / vendor file export), with official documentation. Is a read-only mode supported?",
    "3. Licence/module required, cost and terms for third-party read-only access; any IOCL approval required.",
    "4. Data available: completed transaction ID, dispenser/nozzle ID, product, litres, amount, unit price, meter/totalizer before/after, date-time, shift/attendant, payment mode, preset/non-preset, and tank inventory (litres, dip, temperature, ullage) from ATG.",
    "5. Network requirements: site LAN connection point, IP/port, protocol, firewall rules, read-only user/role setup, and whether a local gateway PC on the same LAN is supported. No inbound internet exposure of Orpak is acceptable.",
    "6. Test/sandbox or supervised site test procedure (reconciled against Vishleshan + meter/dip), and support contact.",
  ].join("\n");

  const deviceAge = (r: Rec) => {
    const seen = dstr(r, "lastSeen");
    if (!seen) return "never";
    const mins = Math.round((Date.now() - new Date(seen).getTime()) / 60000);
    return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-2xl bg-[var(--navy)] p-3 text-white"><Cable size={24} /></span>
        <div className="min-w-[220px] flex-1">
          <h1 className="font-cond text-[26px] font-bold leading-tight sm:text-3xl">Hardware &amp; Integrations</h1>
          <p className="text-sm text-[var(--dim)]">ANANT FUEL CENTRE · IndianOil (IOCL) Station ID 232702 · GVR SIDSMU2T11C2M00 (2 nozzles) · Orpak 7.56.6.3.1001292 read-only · local gateway · merchant UPI</p>
        </div>
        <button className={btn} onClick={() => diag.refetch()}><RefreshCw size={15} className="mr-1 inline" />Refresh status</button>
      </div>

      {/* Actual operational status — never faked */}
      <section className={`mt-3 rounded-2xl p-4 shadow-sm ${live ? "bg-green-50 text-green-900" : "bg-amber-50 text-amber-900"}`} role="status">
        <p className="flex items-center gap-2 font-bold">
          {live ? <CircleCheck size={20} /> : <TriangleAlert size={20} />}
          Actual operational status: {status}
        </p>
        <p className="mt-1 text-sm">
          {live
            ? "Orpak heartbeat and a genuine fresh Orpak event were both verified. LIVE is shown only for that service."
            : "NOT CONNECTED: Orpak 7.56.6.3.1001292 at ANANT FUEL CENTRE (IOCL Station ID 232702) is not connected to Pump Power yet, and no merchant webhook has been verified. Nothing here pretends otherwise: automatic mode activates only after GVR/Orpak vendor authorization, interface licensing, and the local gateway forwarding real Orpak events with its token. Until then, manual entry is fully functional and simulators below are clearly labelled test tools."}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center lg:grid-cols-4">
          {[
            [`${orpakSales.length}`, "Orpak transactions received (real, all time)"],
            [`${orpakInventory.length} · ${simSalesToday.length}`, "Orpak inventory readings · simulator sales today (test)"],
            [`${upiToday.filter((r) => dnum(r, "verified") === 1).length} / ${upiToday.length}`, "verified UPI today"],
            [`${unmatched.length}`, "unmatched UPI to reconcile"],
          ].map(([v, l]) => (
            <div key={l} className="rounded-xl bg-white/70 p-3"><p className="font-cond text-2xl font-bold">{v}</p><p className="text-xs">{l}</p></div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {(diag.data?.services ?? []).map((svc) => (
            <article key={svc.id} className="rounded-xl bg-white/75 p-3 text-left">
              <p className="flex flex-wrap items-center gap-2 font-bold">{svc.name}
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${svc.state === "CONNECTED" ? "bg-green-100 text-green-800" : svc.state === "DEGRADED" || svc.state === "CONNECTING" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800"}`}>{svc.state}</span>
                {svc.live && <span className="rounded-full bg-green-600 px-2 py-0.5 text-[11px] text-white">LIVE</span>}
              </p>
              <p className="mt-1 text-xs">{svc.detail}</p>
              <p className="mt-1 text-[11px] opacity-80">Source: {svc.source}</p>
              <p className="text-[11px] opacity-80">Last heartbeat: {svc.lastHeartbeatAt ? svc.lastHeartbeatAt.slice(0, 19).replace("T", " ") + " UTC" : "never"} · Last sync: {svc.lastSyncAt ? svc.lastSyncAt.slice(0, 19).replace("T", " ") + " UTC" : "never"}</p>
              {svc.lastError && <p className="text-[11px] font-semibold text-red-700">Last error: {svc.lastError}</p>}
            </article>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btn} disabled={validate.isFetching} onClick={() => validate.refetch()}>
            {validate.isFetching ? "Validating…" : "Validate Orpak mapping / readiness"}</button>
          <span className="self-center text-xs font-semibold">Tally connection never marks Orpak, IOCL, Razorpay, ATG or dispenser connected.</span>
        </div>
        {validate.data && (
          <div className="mt-3 rounded-xl bg-white/75 p-3 text-sm">
            <p className="font-bold">{validate.data.ready ? "Mapping ready for vendor gateway testing" : "Not ready — external/mapping items remain"}</p>
            <p className="mt-1">{validate.data.adapterContract}</p>
            {validate.data.missing.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{validate.data.missing.map((m) => <li key={m}>{m}</li>)}</ul>}
            {validate.data.nozzles.length > 0 && <ul className="mt-2 space-y-1">{validate.data.nozzles.map((n) => <li key={n.nozzle}><b>{n.nozzle}</b> → {n.product || "product missing"} → {n.tank || "tank missing"} {n.mapped ? "✓" : `(${n.detail})`}</li>)}</ul>}
          </div>
        )}
        {simCount > 0 && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
            {simCount} simulator record(s) present — excluded from “real” counts above and labelled everywhere.
            <button className="rounded-full bg-red-600 px-3 py-1 text-white" onClick={() => purgeMut.mutate()} disabled={purgeMut.isPending}>
              <Trash2 size={14} className="mr-1 inline" />Purge simulator data &amp; restore stock
            </button>
          </p>
        )}
      </section>

      {/* Confirmed client hardware profile */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Fuel size={18} className="text-orange-500" /> Client-confirmed station &amp; automation profile (2026-12-28)</h2>
        <div className="mt-3 grid gap-2 text-center sm:grid-cols-2 lg:grid-cols-4">
          {[
            [cfgVal("stationName", "ANANT FUEL CENTRE"), `${cfgVal("oilCompany", "IndianOil (IOCL)")} · Station ID ${cfgVal("stationId", "232702")}`],
            [`GVR ${cfgVal("hwDispenserModel", "SIDSMU2T11C2M00")}`, "Dispenser make GVR · 2 nozzles · exact Orpak nozzle IDs below"],
            [`Orpak ${cfgVal("orpakVersion", "7.56.6.3.1001292")}`, `DB identifier ${cfgVal("orpakDbId", "1347")} · Phase ${cfgVal("orpakPhase", "7 Retail")} · stays in place`],
            ["ATG available · IOCL Vishleshan", "Automatic tank monitoring available · existing monitoring portal"],
          ].map(([v, l]) => (
            <div key={l} className="rounded-xl bg-[var(--navy)] p-3 text-white"><p className="font-cond text-lg font-bold leading-snug">{v}</p><p className="text-xs opacity-80">{l}</p></div>
          ))}
        </div>
        <p className="mt-2 text-sm font-semibold text-amber-700">Connection status: NOT CONNECTED — profile configured only. Live data starts only after GVR/Orpak vendor authorization, interface licence/API access, IOCL approval if required, and the local gateway forwarding real Orpak events.</p>
        <p className="mt-3 text-sm">
          <b>Integration priority:</b> authorized <b>read-only</b> retrieval from the existing Orpak system — completed dispensing
          transactions, nozzle identifiers, fuel quantities, transaction amounts, meter readings and available inventory.
          Pump Power does <b>not</b> control dispensing and must never modify dispenser firmware, calibration, safety
          interlocks or hardware controls. There is no direct Pump Power → dispenser connection.
        </p>
        <div className="mt-3 grid gap-2 text-sm lg:grid-cols-5">
          {[
            ["1 · GVR dispenser", "2 nozzles dispense as today. No change, no new wiring by Pump Power."],
            ["2 · Orpak automation", "Existing SiteOmat / ForeSite system keeps full control and records every transaction."],
            ["3 · Authorized interface", "Vendor-supported third-party interface for the installed Orpak version + licence. Read-only."],
            ["4 · Local gateway", "Secure service on site LAN: reads Orpak events, buffers offline, de-duplicates, forwards with gateway token."],
            ["5 · Pump Power", "Sale + meter + tank deduction + dashboard + reports update automatically. Manual fallback always available."],
          ].map(([t, d]) => (
            <div key={t} className="rounded-xl bg-[var(--surface2)] px-3 py-2.5"><b>{t}</b><p className="mt-0.5 text-[var(--dim)]">{d}</p></div>
          ))}
        </div>
        <h3 className="mt-4 font-bold">Compatible authorized interface for Orpak 7.56.6.3.1001292 (investigation result)</h3>
        <ul className="mt-1.5 list-disc space-y-1.5 pl-5 text-sm">
          <li><b>First route — vendor third-party BOS/POS interface:</b> official Gilbarco Veeder-Root India documentation describes SiteOmat360 (part of Orpak ForeSite) as integrated with Orpak and third-party BOS/POS, managing dispensers/tanks and recording every transaction, interfacing with TLG/ATG and connecting to head-office systems. For this site's build (7.56.6.3.1001292, DB 1347, Phase 7 Retail) the dealer must confirm the exact product name and whether that third-party interface is licensed/available read-only.{" "}
            <a className="font-bold text-orange-600 underline" href="https://www.gilbarco.in/our-solutions/automation/siteomat360" target="_blank" rel="noreferrer">Official GVR India — SiteOmat360</a></li>
          <li><b>Second route — ForeNet / head-office export:</b> SiteOmat360 is seamlessly integrated with ForeNet head-office software; if a site-level feed is not licensed for this IOCL Phase 7 Retail build, a ForeNet/head-office or vendor file export may be the supported route — dealer to confirm it carries completed transactions + totalizers + ATG inventory at usable frequency.</li>
          <li><b>IOCL Vishleshan:</b> IOCL's cloud analytics/monitoring portal for retail outlets. No public dealer API was found, so Vishleshan is a cross-check/reference only — never scraped, and dealer portal credentials are never reused by Pump Power. Any Vishleshan feed requires IOCL approval.</li>
          <li><b>Exact-version caveat:</b> no public API/interface specification for 7.56.6.3.1001292 was found. Pump Power therefore assumes no endpoint, port, protocol or file format; the gateway adapter is built only from official vendor documentation supplied after authorization. Pump Power's side is ready: gateway forwards normalized events (transaction, nozzle status, ATG inventory, heartbeat) with external-ID duplicate prevention.</li>
          <li><b>Not acceptable:</b> scraping the Orpak database or Vishleshan portal, sharing Orpak/dealer admin passwords, exposing Orpak to the internet, unofficial protocol hacks, or any write/control path to the dispenser. If no read-only interface is offered for this build, manual meter/dip entry remains the honest fallback.</li>
        </ul>
        <h3 className="mt-4 font-bold">Required before live connection</h3>
        <div className="mt-1.5 grid gap-2 text-sm lg:grid-cols-2">
          <div className="rounded-xl bg-[var(--surface2)] px-3 py-2.5"><b>API access &amp; licensing</b><p className="mt-0.5 text-[var(--dim)]">Installed Orpak product + exact version; vendor third-party interface licence/module; official interface documentation; test procedure. Credentials are entered only in the local gateway, never shared in chat or stored in this page.</p></div>
          <div className="rounded-xl bg-[var(--surface2)] px-3 py-2.5"><b>Permissions &amp; authorization</b><p className="mt-0.5 text-[var(--dim)]">Written GVR/Orpak dealer authorization for read-only third-party access on Station ID 232702; IOCL approval if the outlet/dealer agreement requires it; dedicated read-only interface user/role (never dealer admin/Vishleshan credentials); Orpak-side setup only by an authorised technician.</p></div>
          <div className="rounded-xl bg-[var(--surface2)] px-3 py-2.5"><b>Network configuration</b><p className="mt-0.5 text-[var(--dim)]">Orpak PC/server reachable on site LAN; static IP/reservation; gateway PC/mini-PC with UPS on same LAN/VLAN; outbound HTTPS from gateway; no inbound internet port to Orpak or the dispenser; firewall rules agreed with vendor.</p></div>
          <div className="rounded-xl bg-[var(--surface2)] px-3 py-2.5"><b>Site data to record</b><p className="mt-0.5 text-[var(--dim)]">Exact Orpak nozzle ID, product and tank for each of the 2 nozzles; tank IDs; whether meter before/after and inventory fields are exposed; shift/attendant mapping.</p></div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnOrange} disabled={configMut.isPending} onClick={() => configMut.mutate({
            oilCompany: "IndianOil (IOCL)", stationName: "ANANT FUEL CENTRE", stationId: "232702",
            hwDispenserMake: "Gilbarco Veeder-Root (GVR)", hwDispenserModel: "SIDSMU2T11C2M00",
            hwNozzleCount: "2", hwAutomation: "Orpak", orpakVersion: "7.56.6.3.1001292",
            orpakDbId: "1347", orpakPhase: "7 Retail", atgAvailable: "available",
            monitoringPortal: "IOCL Vishleshan",
            hardwareVendor: "IndianOil (IOCL) ANANT FUEL CENTRE (Station ID 232702): GVR SIDSMU2T11C2M00, 2 nozzles, Orpak 7.56.6.3.1001292 (DB 1347, Phase 7 Retail), ATG available, IOCL Vishleshan — read-only, NOT CONNECTED until vendor authorization/API access granted",
            ...cfg,
          })}>Save confirmed ANANT FUEL CENTRE profile</button>
          <button className={btn} onClick={async () => {
            try { await navigator.clipboard.writeText(vendorAsk); flash("Vendor request copied — send it to the GVR/Orpak dealer."); }
            catch { flash("Copy blocked by browser — select the text below and copy manually."); }
          }}>Copy vendor authorization request</button>
        </div>
        <label className="mt-3 block text-sm font-semibold">Vendor authorization request (send to GVR / Orpak dealer)
          <textarea aria-label="Vendor authorization request" readOnly rows={10} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5 font-mono text-xs" value={vendorAsk} />
        </label>
      </section>

      {/* Modes + config */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Server size={18} className="text-orange-500" /> Operating mode &amp; connection configuration</h2>
        {props.adminConfigured && !props.isAdmin && (
          <p className="mt-2 rounded-xl bg-[var(--surface2)] px-3 py-2 text-sm">Configuration changes need admin login. <button className="font-bold text-orange-600 underline" onClick={props.openAdmin}>Admin login</button></p>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm font-semibold">Fuel sales mode
            <select aria-label="Fuel sales mode" className={input} value={cfgVal("intModeFuel", "manual")} onChange={(e) => setCfg({ ...cfg, intModeFuel: e.target.value })}>
              <option value="manual">Manual (meter reading)</option>
              <option value="auto">Automatic (Orpak read-only via gateway) + manual fallback</option>
              <option value="simulator">Simulator (testing only)</option>
            </select></label>
          <label className="text-sm font-semibold">Payments mode
            <select aria-label="Payments mode" className={input} value={cfgVal("intModePay", "manual")} onChange={(e) => setCfg({ ...cfg, intModePay: e.target.value })}>
              <option value="manual">Manual verification</option>
              <option value="auto">Automatic (verified provider webhooks) + manual fallback</option>
              <option value="simulator">Simulator (testing only)</option>
            </select></label>
          <label className="text-sm font-semibold">Stock variance alert threshold %
            <input aria-label="Variance threshold percent" type="number" step="0.1" className={input} value={cfgVal("varianceThresholdPct", "0.5")} onChange={(e) => setCfg({ ...cfg, varianceThresholdPct: e.target.value })} /></label>
          <label className="text-sm font-semibold">Merchant UPI VPA (for dynamic QR)
            <input aria-label="Merchant UPI VPA" className={input} placeholder="yourpump@okhdfcbank" value={cfgVal("merchantVpa")} onChange={(e) => setCfg({ ...cfg, merchantVpa: e.target.value })} /></label>
          <label className="text-sm font-semibold">Merchant display name
            <input aria-label="Merchant display name" className={input} value={cfgVal("merchantName", props.pumpName)} onChange={(e) => setCfg({ ...cfg, merchantName: e.target.value })} /></label>
          <label className="text-sm font-semibold">UPI provider / bank aggregator
            <input aria-label="UPI provider" className={input} placeholder="e.g. HDFC SmartHub / Razorpay / Paytm PG" value={cfgVal("upiProvider")} onChange={(e) => setCfg({ ...cfg, upiProvider: e.target.value })} /></label>
          <label className="text-sm font-semibold">Gateway location / LAN address (note only)
            <input aria-label="Gateway LAN address note" className={input} placeholder="e.g. Counter PC 192.168.1.50" value={cfgVal("gatewayNote")} onChange={(e) => setCfg({ ...cfg, gatewayNote: e.target.value })} /></label>
          <label className="text-sm font-semibold">Oil company
            <input aria-label="Oil company" className={input} value={cfgVal("oilCompany", "IndianOil (IOCL)")} onChange={(e) => setCfg({ ...cfg, oilCompany: e.target.value })} /></label>
          <label className="text-sm font-semibold">Station name
            <input aria-label="Station name" className={input} value={cfgVal("stationName", "ANANT FUEL CENTRE")} onChange={(e) => setCfg({ ...cfg, stationName: e.target.value })} /></label>
          <label className="text-sm font-semibold">Station ID
            <input aria-label="Station ID" className={input} value={cfgVal("stationId", "232702")} onChange={(e) => setCfg({ ...cfg, stationId: e.target.value })} /></label>
          <label className="text-sm font-semibold">Dispenser model
            <input aria-label="Dispenser model" className={input} value={cfgVal("hwDispenserModel", "SIDSMU2T11C2M00")} onChange={(e) => setCfg({ ...cfg, hwDispenserModel: e.target.value })} /></label>
          <label className="text-sm font-semibold">Orpak DB identifier
            <input aria-label="Orpak DB identifier" className={input} value={cfgVal("orpakDbId", "1347")} onChange={(e) => setCfg({ ...cfg, orpakDbId: e.target.value })} /></label>
          <label className="text-sm font-semibold">Phase
            <input aria-label="Automation phase" className={input} value={cfgVal("orpakPhase", "7 Retail")} onChange={(e) => setCfg({ ...cfg, orpakPhase: e.target.value })} /></label>
          <label className="text-sm font-semibold">Existing monitoring portal
            <input aria-label="Monitoring portal" className={input} value={cfgVal("monitoringPortal", "IOCL Vishleshan")} onChange={(e) => setCfg({ ...cfg, monitoringPortal: e.target.value })} /></label>
          <label className="text-sm font-semibold">Dispenser manufacturer
            <input aria-label="Dispenser manufacturer" className={input} value={cfgVal("hwDispenserMake", "Gilbarco Veeder-Root (GVR)")} onChange={(e) => setCfg({ ...cfg, hwDispenserMake: e.target.value })} /></label>
          <label className="text-sm font-semibold">Nozzle count
            <select aria-label="Nozzle count" className={input} value={cfgVal("hwNozzleCount", "2")} onChange={(e) => setCfg({ ...cfg, hwNozzleCount: e.target.value })}>
              <option value="2">2 nozzles (confirmed)</option><option value="1">1</option><option value="3">3</option><option value="4">4</option>
            </select></label>
          <label className="text-sm font-semibold">Existing automation
            <input aria-label="Existing automation" className={input} value={cfgVal("hwAutomation", "Orpak")} onChange={(e) => setCfg({ ...cfg, hwAutomation: e.target.value })} /></label>
          <label className="text-sm font-semibold">Orpak product (installed)
            <select aria-label="Orpak product" className={input} value={cfgVal("orpakProduct")} onChange={(e) => setCfg({ ...cfg, orpakProduct: e.target.value })}>
              <option value="">Product name to confirm by dealer (version 7.56.6.3.1001292 confirmed)</option>
              {["SiteOmat", "SiteOmat360", "ForeSite", "ForeHB", "Other Orpak"].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label className="text-sm font-semibold">Orpak software version (client-confirmed)
            <input aria-label="Orpak version" className={input} value={cfgVal("orpakVersion", "7.56.6.3.1001292")} onChange={(e) => setCfg({ ...cfg, orpakVersion: e.target.value })} /></label>
          <label className="text-sm font-semibold">Automatic tank monitoring (ATG)
            <select aria-label="ATG availability" className={input} value={cfgVal("atgAvailable", "available")} onChange={(e) => setCfg({ ...cfg, atgAvailable: e.target.value })}>
              <option value="available">Available at site (client-confirmed) — connection pending authorization</option>
              <option value="unknown">Not confirmed</option>
              <option value="not-available">Not available — manual dip only</option>
            </select></label>
          <label className="text-sm font-semibold">Orpak interface route
            <select aria-label="Orpak interface route" className={input} value={cfgVal("orpakInterface", "unknown")} onChange={(e) => setCfg({ ...cfg, orpakInterface: e.target.value })}>
              <option value="unknown">Not confirmed — vendor to advise</option>
              <option>Vendor third-party API (read-only)</option>
              <option>Third-party BOS/POS interface (read-only)</option>
              <option>ForeNet / head-office export (read-only)</option>
              <option>Vendor file export / drop folder (read-only)</option>
              <option>No supported interface — manual fallback</option>
            </select></label>
          <label className="text-sm font-semibold">Interface licence / module
            <input aria-label="Orpak interface licence" className={input} placeholder="Licence name / status from dealer" value={cfgVal("orpakLicense")} onChange={(e) => setCfg({ ...cfg, orpakLicense: e.target.value })} /></label>
          <label className="text-sm font-semibold">Vendor authorization
            <select aria-label="Vendor authorization status" className={input} value={cfgVal("orpakAuthorization", "pending")} onChange={(e) => setCfg({ ...cfg, orpakAuthorization: e.target.value })}>
              <option value="pending">Pending — not authorized yet</option>
              <option value="requested">Requested from dealer</option>
              <option value="authorized">Authorized in writing</option>
              <option value="refused">Refused / not available</option>
            </select></label>
          <label className="text-sm font-semibold">Network note (LAN / IP / VLAN)
            <input aria-label="Orpak network note" className={input} placeholder="e.g. Orpak PC 192.168.1.10, gateway same LAN" value={cfgVal("orpakNetwork")} onChange={(e) => setCfg({ ...cfg, orpakNetwork: e.target.value })} /></label>
          <label className="text-sm font-semibold">Nozzle 1 — Orpak nozzle ID
            <input aria-label="Nozzle 1 Orpak ID" className={input} placeholder="Exact ID as shown in Orpak" value={cfgVal("nozzle1Id")} onChange={(e) => setCfg({ ...cfg, nozzle1Id: e.target.value })} /></label>
          <label className="text-sm font-semibold">Nozzle 1 — product
            <select aria-label="Nozzle 1 product" className={input} value={cfgVal("nozzle1Product")} onChange={(e) => setCfg({ ...cfg, nozzle1Product: e.target.value })}>
              <option value="">Select…</option>{products.map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label className="text-sm font-semibold">Nozzle 2 — Orpak nozzle ID
            <input aria-label="Nozzle 2 Orpak ID" className={input} placeholder="Exact ID as shown in Orpak" value={cfgVal("nozzle2Id")} onChange={(e) => setCfg({ ...cfg, nozzle2Id: e.target.value })} /></label>
          <label className="text-sm font-semibold">Nozzle 2 — product
            <select aria-label="Nozzle 2 product" className={input} value={cfgVal("nozzle2Product")} onChange={(e) => setCfg({ ...cfg, nozzle2Product: e.target.value })}>
              <option value="">Select…</option>{products.map((x) => <option key={x}>{x}</option>)}
            </select></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnOrange} disabled={configMut.isPending || !Object.keys(cfg).length} onClick={() => configMut.mutate(cfg)}>Save configuration</button>
          <button className={btn} disabled={tokenMut.isPending} onClick={() => tokenMut.mutate()}>Generate / rotate gateway token</button>
        </div>
        {gatewayTokenShown && (
          <p className="mt-3 break-all rounded-xl bg-[var(--navy)] px-4 py-3 font-mono text-sm text-white">
            Gateway token (shown once — put it in the local gateway config, never share publicly):<br />{gatewayTokenShown}
          </p>
        )}
        <p className="mt-2 text-sm text-[var(--dim)]">
          Gateway contract: the local gateway reads Orpak through the authorized interface and forwards normalised events to Pump Power actions
          <b> ingestDispenserTransaction</b> (source <b>orpak</b>: externalId = Orpak transaction ID, nozzle = Orpak nozzle ID, litres, amount, meterBefore/meterAfter, completedAt, presetMode preset/non-preset + presetAmount/presetLitres when reported),
          <b> ingestNozzleStatus</b> (source <b>orpak</b>: nozzle, fuelingStatus idle/fueling, presetMode, currentLitres, currentAmount, observedAt — drives the Live Forecourt fueling animation; state only, never deducts stock),
          <b> ingestAtgReading</b> (source <b>orpak</b>: tankExternalId, physicalLitres, dip, temperature, ullage), <b>ingestUpiPayment</b>, <b>deviceHeartbeat</b> (device ORPAK-01) with this token.
          Orpak-reported amount is authoritative; a mismatch against configured price is flagged, never silently corrected.
          Every event needs a unique external ID — duplicates are rejected and logged, so offline replay is safe. The gateway has no write/control path back to Orpak or the dispenser.
          Provider webhook signatures must be verified by the provider/gateway before forwarding; unverified payments are held Unmatched.
        </p>
      </section>

      {/* Devices */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Activity size={18} className="text-orange-500" /> Device registry &amp; connectivity monitoring</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b border-[var(--border)] text-[var(--dim)]"><th className="py-2">Device</th><th>Code</th><th>Adapter</th><th>Endpoint</th><th>Status</th><th>Last heartbeat</th><th className="no-print">Test</th></tr></thead>
            <tbody>
              {devices.map((r) => (
                <tr key={r.id} className="border-b border-[var(--border)]/60">
                  <td className="py-2.5 pr-2"><b>{r.title}</b> {isSim(r) && simBadge}<span className="block text-xs text-[var(--dim)]">{dstr(r, "kind")}</span></td>
                  <td className="py-2.5 pr-2 font-mono text-xs">{dstr(r, "code")}</td>
                  <td className="py-2.5 pr-2">{dstr(r, "adapter") || "—"}</td>
                  <td className="py-2.5 pr-2">{dstr(r, "endpoint") || "—"}</td>
                  <td className="py-2.5 pr-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.status === "Online" ? "bg-green-100 text-green-800" : r.status === "Simulator" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700"}`}>{r.status}</span></td>
                  <td className="py-2.5 pr-2">{deviceAge(r)}</td>
                  <td className="no-print py-2.5 whitespace-nowrap">
                    <button className="rounded-lg bg-[var(--surface2)] px-2.5 py-1.5 text-xs font-bold" aria-label={`Simulator heartbeat ${r.title}`}
                      onClick={() => heartbeatMut.mutate({ deviceCode: dstr(r, "code"), status: "Simulator", detail: "Manual simulator heartbeat from Integrations page", simulated: true })}>
                      Simulator heartbeat
                    </button>{" "}
                    <button className="rounded-lg bg-red-50 p-1.5 text-red-600" aria-label={`Delete device ${r.title}`} onClick={() => delMut.mutate(r.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {!devices.length && <tr><td colSpan={7} className="py-6 text-center text-[var(--dim)]">No devices registered yet. Add Orpak (ORPAK-01), the GVR dispenser and the gateway below — they start as “Not connected” until a real gateway heartbeat arrives.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <label className="text-sm font-semibold">Device name<input {...FIELDS.saveRecord.title} aria-label="New device name" className={input} value={devName} onChange={(e) => setDevName(e.target.value)} placeholder="Orpak automation (existing)" /></label>
          <label className="text-sm font-semibold">Device code<input aria-label="New device code" className={input} value={devCode} onChange={(e) => setDevCode(e.target.value)} placeholder="ORPAK-01" /></label>
          <label className="text-sm font-semibold">Kind
            <select aria-label="New device kind" className={input} value={devKind} onChange={(e) => setDevKind(e.target.value)}>
              {["Orpak", "FCC", "ATG", "Gateway", "Dispenser", "POS", "Printer", "Simulator"].map((k) => <option key={k}>{k}</option>)}
            </select></label>
          <div className="flex items-end">
            <button className={btnOrange} disabled={!devName.trim() || !devCode.trim()} onClick={() => {
              saveRecMut.mutate({ module: "devices", title: devName.trim(), date: today, amount: 0, qty: 0, status: devKind === "Simulator" ? "Simulator" : "Not connected", party: "", product: "",
                data: { code: devCode.trim().toUpperCase(), kind: devKind, adapter: devKind === "Simulator" ? "Built-in labelled simulator" : "Vendor-approved interface via gateway (not configured)", endpoint: "Pump LAN via gateway", lastSeen: "", simulated: devKind === "Simulator" ? 1 : 0 } });
              setDevName(""); setDevCode("");
            }}><Plus size={15} className="mr-1 inline" />Register device</button>
          </div>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Connectivity rule: a device counts as live only with a gateway-authenticated heartbeat in the last 5 minutes. Stale/failed devices raise notifications; operators switch to manual meter/dip entry — dispensing and safety systems are never touched by this app.</p>
      </section>

      {/* Nozzle mapping */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Fuel size={18} className="text-orange-500" /> Nozzle-to-tank mapping — GVR 2 nozzles via Orpak IDs</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Use the exact nozzle identifiers shown in Orpak for both nozzles ({cfgVal("nozzle1Id") || "nozzle 1 ID pending"} · {cfgVal("nozzle2Id") || "nozzle 2 ID pending"}). An Orpak transaction whose nozzle ID is unmapped is recorded and alerted, but no tank is deducted until mapping is fixed.</p>
        <ul className="mt-2 space-y-1.5 text-sm">
          {dispensers.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
              <span><b>{r.title}</b> · nozzles {dstr(r, "nozzles") || dstr(r, "nozzle") || "—"}</span>
              <span className={dstr(r, "tank") ? "font-semibold text-green-700" : "font-bold text-red-600"}>{dstr(r, "tank") ? `→ ${dstr(r, "tank")}` : "UNMAPPED — sales will not deduct stock"}</span>
            </li>
          ))}
          {!dispensers.length && <li className="text-[var(--dim)]">No dispensers registered. Add them in Dispenser &amp; Nozzle module first.</li>}
        </ul>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <label className="text-sm font-semibold">Dispenser
            <select aria-label="Mapping dispenser" className={input} value={mapDispenser} onChange={(e) => setMapDispenser(e.target.value)}>
              <option value="">Select…</option>{dispensers.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select></label>
          <label className="text-sm font-semibold">Orpak nozzle ID<input aria-label="Mapping nozzle code" className={input} value={mapNozzle} onChange={(e) => setMapNozzle(e.target.value)} placeholder="Exact Orpak nozzle ID" /></label>
          <label className="text-sm font-semibold">Tank
            <select aria-label="Mapping tank" className={input} value={mapTank} onChange={(e) => setMapTank(e.target.value)}>
              <option value="">Select…</option>{tanks.map((r) => <option key={r.id} value={r.title}>{r.title} ({r.product})</option>)}
            </select></label>
          <div className="flex items-end">
            <button className={btnOrange} disabled={!mapDispenser || !mapNozzle.trim() || !mapTank} onClick={() => {
              const r = dispensers.find((x) => String(x.id) === mapDispenser);
              if (!r) return;
              const tank = tanks.find((x) => x.title === mapTank);
              saveRecMut.mutate({ id: r.id, version: r.version, module: "dispenser", title: r.title, date: r.date, amount: r.amount, qty: r.qty, status: r.status, party: r.party,
                product: tank?.product || r.product,
                data: { ...r.data, nozzle: mapNozzle.trim(), orpakNozzleId: mapNozzle.trim(), tank: mapTank, product: tank?.product || r.product,
                  [`tank_${mapNozzle.trim()}`]: mapTank, [`product_${mapNozzle.trim()}`]: tank?.product || r.product } });
            }}>Save mapping</button>
          </div>
        </div>
      </section>

      {/* Dispenser transaction: simulator + manual */}
      <section className={box}>
        <h2 className="flex flex-wrap items-center gap-2 font-bold"><Gauge size={18} className="text-orange-500" /> Dispenser transaction acquisition
          {manualMode ? <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-bold text-blue-800">MANUAL FALLBACK — REAL ENTRY</span> : simBadge}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {manualMode
            ? "Manual fallback: operator records a completed sale; stock deducts from the mapped tank exactly like an FCC event."
            : "Simulator is isolated: duplicate check and labelled test records only. It never deducts production/demo tank stock or changes production balances, and is NOT a real dispenser connection."}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <label className="text-sm font-semibold">Nozzle<input {...FIELDS.ingestDispenserTransaction.nozzle} aria-label="Transaction nozzle" className={input} value={simNozzle} onChange={(e) => setSimNozzle(e.target.value)} /></label>
          <label className="text-sm font-semibold">Product
            <select aria-label="Transaction product" className={input} value={simProduct} onChange={(e) => setSimProduct(e.target.value)}>
              {(products.length ? products : ["Petrol (MS)", "Diesel (HSD)", "Power Petrol"]).map((p) => <option key={p}>{p}</option>)}
            </select></label>
          <label className="text-sm font-semibold">Litres<input {...FIELDS.ingestDispenserTransaction.litres} aria-label="Transaction litres" type="number" step="0.01" className={input} value={simLitres} onChange={(e) => setSimLitres(e.target.value)} /></label>
          <label className="text-sm font-semibold">Exact mapped tank
            <select aria-label="Transaction tank" className={input} value={simTank} onChange={(e) => setSimTank(e.target.value)}>
              <option value="">Use dispenser-register mapping</option>
              {tanks.map((r) => <option key={r.id} value={r.title}>{r.title} ({r.product})</option>)}
            </select></label>
          <label className="text-sm font-semibold">Payment classification
            <select aria-label="Transaction payment mode" className={input} value={simPay} onChange={(e) => setSimPay(e.target.value as typeof simPay)}>
              {["Cash", "UPI", "Card", "Credit", "Wallet"].map((p) => <option key={p}>{p}</option>)}
            </select></label>
          <label className="text-sm font-semibold">Preset mode
            <select aria-label="Transaction preset mode" className={input} value={simPreset} onChange={(e) => setSimPreset(e.target.value as typeof simPreset)}>
              <option value="non-preset">Non-preset</option>
              <option value="preset">Preset</option>
              <option value="unknown">Not reported</option>
            </select></label>
          <div className="flex items-end gap-2">
            <button className={btnOrange} disabled={dispenserMut.isPending || !(Number(simLitres) > 0)} onClick={() => dispenserMut.mutate({
              externalId: uid(manualMode ? "MAN" : "SIM-TXN"), nozzle: simNozzle.trim() || "P1", product: simProduct,
              litres: Number(simLitres), paymentMode: simPay, vehicle: "", presetMode: simPreset,
              source: manualMode ? "manual" : "simulator", simulated: !manualMode, tankTitle: simTank || undefined, stationId: settings["stationId"] || "232702", ...tokens,
            })}>{manualMode ? "Record manual sale" : "Run simulator sale"}</button>
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" aria-label="Manual entry mode" checked={manualMode} onChange={(e) => setManualMode(e.target.checked)} />
          Manual fallback mode (real operator entry — use when hardware is down)
        </label>
        <p className="mt-1 text-sm text-[var(--dim)]">Price is taken from Fuel Products. Manual production sales deduct only the exact mapped tank atomically; invalid/missing nozzle-product-tank mapping is rejected with no fallback. Simulator sales never deduct stock. Same external ID never deducts twice.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-3.5 py-3">
          <span className="text-sm font-bold text-amber-900">Live Forecourt animation test {simBadge}</span>
          <button className={btn} disabled={nozzleStatusMut.isPending || !(Number(simLitres) > 0)} onClick={() => {
            const priceRow = business.find((r) => r.module === "products" && r.product === simProduct && r.status === "Active");
            const price = priceRow ? dnum(priceRow, "price") || priceRow.amount : 0;
            nozzleStatusMut.mutate({
              nozzle: simNozzle.trim() || "P1", product: simProduct, fuelingStatus: "fueling",
              presetMode: simPreset, currentLitres: Number(simLitres),
              currentAmount: Math.round(Number(simLitres) * price * 100) / 100,
              source: "simulator", simulated: true, ...tokens,
            });
          }}>Simulator: nozzle fueling</button>
          <button className={btn} disabled={nozzleStatusMut.isPending} onClick={() => nozzleStatusMut.mutate({
            nozzle: simNozzle.trim() || "P1", product: simProduct, fuelingStatus: "idle",
            presetMode: simPreset, currentLitres: 0, currentAmount: 0,
            source: "simulator", simulated: true, ...tokens,
          })}>Simulator: nozzle idle</button>
          <span className="text-[13px] text-amber-900">Then open Live Forecourt — card shows FUELING · SIMULATOR with live quantity/amount. Purge simulator data to remove. Real fueling appears only from verified Orpak events.</span>
        </div>
      </section>

      {/* ATG */}
      <section className={box}>
        <h2 className="flex flex-wrap items-center gap-2 font-bold"><Gauge size={18} className="text-orange-500" /> Orpak inventory / ATG physical stock reconciliation {simBadge}</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <label className="text-sm font-semibold">Tank
            <select aria-label="ATG tank" className={input} value={atgTank} onChange={(e) => setAtgTank(e.target.value)}>
              <option value="">Select…</option>{tanks.map((r) => <option key={r.id} value={r.title}>{r.title} — calculated {num(r.qty)} L</option>)}
            </select></label>
          <label className="text-sm font-semibold">Physical litres (ATG/dip)<input {...FIELDS.ingestAtgReading.physicalLitres} aria-label="ATG physical litres" type="number" step="0.01" className={input} value={atgLitres} onChange={(e) => setAtgLitres(e.target.value)} /></label>
          <div className="flex items-end gap-2">
            <button className={btnOrange} disabled={atgMut.isPending || !atgTank || atgLitres === ""} onClick={() => atgMut.mutate({
              externalId: uid("SIM-ATG"), tankTitle: atgTank, physicalLitres: Number(atgLitres), dipCm: 0,
              applyPhysical: false, source: "simulator", simulated: true, ...tokens,
            })}>Run simulator ATG reading</button>
            <button className={btn} disabled={atgMut.isPending || !atgTank || atgLitres === ""} onClick={() => atgMut.mutate({
              externalId: uid("DIP"), tankTitle: atgTank, physicalLitres: Number(atgLitres), dipCm: 0,
              applyPhysical: false, source: "manual", simulated: false, ...tokens,
            })}>Record manual dip (real)</button>
          </div>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Variance beyond {cfgVal("varianceThresholdPct", "0.5")}% raises an alert and a stock-reconciliation record. Calculated stock is never overwritten automatically — adjustment needs admin approval in Stock Reconciliation.</p>
      </section>

      {/* UPI QR + payments */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Smartphone size={18} className="text-orange-500" /> Merchant UPI, dynamic QR &amp; reconciliation</h2>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm font-semibold">Amount ₹<input {...FIELDS.ingestUpiPayment.amount} aria-label="UPI QR amount" type="number" step="0.01" className={input} value={upiAmount} onChange={(e) => setUpiAmount(e.target.value)} /></label>
              <label className="text-sm font-semibold">Transaction reference
                <span className="mt-1 flex gap-1">
                  <input {...FIELDS.ingestUpiPayment.txnRef} aria-label="UPI transaction reference" className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" value={upiRef} onChange={(e) => setUpiRef(e.target.value)} />
                  <button className="rounded-xl bg-[var(--surface2)] px-3 font-bold" aria-label="New UPI reference" onClick={() => setUpiRef(uid("UPI"))}>New</button>
                </span></label>
            </div>
            {upiIntent ? (
              <div className="mt-3 flex items-start gap-4">
                <div className="rounded-2xl bg-white p-3 shadow-sm">
                  <QRCodeSVG value={upiIntent} size={168} aria-label={`Dynamic UPI QR for ${inr(qrAmount)} to ${merchantVpa}`} />
                </div>
                <div className="min-w-0 text-sm">
                  <p className="font-bold">{merchantName}</p>
                  <p>{merchantVpa} · {inr(qrAmount)}</p>
                  <p className="mt-1 break-all text-xs text-[var(--dim)]">{upiIntent}</p>
                  <p className="mt-2 text-[var(--dim)]">Customer scans &amp; pays in any UPI app. Payment counts as received only after provider webhook/statement verification — the QR itself is not a confirmation.</p>
                </div>
              </div>
            ) : (
              <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-800">
                <QrCode size={16} className="mr-1 inline" />Set the merchant UPI VPA in configuration above to enable real dynamic QR generation. No placeholder QR is shown.
              </p>
            )}
          </div>
          <div>
            <p className="flex flex-wrap items-center gap-2 font-bold">Payment ingestion {simBadge}</p>
            <p className="mt-1 text-sm text-[var(--dim)]">Simulator payment exercises matching/ledger flow as test data. A real verified payment arrives only via provider webhook → gateway (signature-verified) or explicit manual verification against the provider statement.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button className={btnOrange} disabled={upiMut.isPending || !(qrAmount > 0)} onClick={() => upiMut.mutate({
                txnRef: uid("SIM-UPI"), amount: qrAmount, provider: cfgVal("upiProvider", "Simulator"), payerVpa: "",
                paymentStatus: "success", verified: false, verification: "simulator", source: "simulator", simulated: true, ...tokens,
              })}>Run simulator UPI payment {inr(qrAmount)}</button>
              <button className={btn} disabled={upiMut.isPending || !(qrAmount > 0)} onClick={() => upiMut.mutate({
                txnRef: upiRef, amount: qrAmount, provider: cfgVal("upiProvider"), payerVpa: "",
                paymentStatus: "success", verified: true, verification: "manual", source: "manual", simulated: false, ...tokens,
              })}>Manual verify received (real)</button>
              <button className={btn} onClick={() => props.go("upi")}>Open UPI ledger</button>
            </div>
            <p className="mt-4 font-bold">Bank settlement reconciliation</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <label className="text-sm font-semibold">Settlement ID<input {...FIELDS.ingestSettlement.settlementId} aria-label="Settlement ID" className={input} value={settleId} onChange={(e) => setSettleId(e.target.value)} placeholder="STL-2026-001" /></label>
              <label className="text-sm font-semibold">Bank credit ₹<input {...FIELDS.ingestSettlement.totalAmount} aria-label="Settlement total" type="number" step="0.01" className={input} value={settleTotal} onChange={(e) => setSettleTotal(e.target.value)} /></label>
              <div className="flex items-end">
                <button className={btn} disabled={settleMut.isPending || !settleId.trim() || settleTotal === ""} onClick={() => settleMut.mutate({
                  settlementId: settleId.trim(), provider: cfgVal("upiProvider"), totalAmount: Number(settleTotal),
                  txnRefs: business.filter((r) => r.module === "upi" && !dnum(r, "settled") && r.status === "Matched").map((r) => dstr(r, "ref")),
                  bankAccount: "", simulated: false, ...tokens,
                })}>Reconcile settlement</button>
              </div>
            </div>
            <p className="mt-1 text-sm text-[var(--dim)]">Matches all currently Matched, unsettled UPI entries against the bank credit; any variance is flagged, never hidden.</p>
          </div>
        </div>
      </section>

      {/* Diagnostics */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={18} className="text-orange-500" /> Diagnostics</h2>
        {diag.isPending && <p className="mt-2 text-[var(--dim)]">Running checks…</p>}
        <ul className="mt-2 grid gap-2 lg:grid-cols-2">
          {(diag.data?.checks ?? []).map((c) => (
            <li key={c.name} className="flex gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm">
              <span className={c.ok ? "font-bold text-green-600" : "font-bold text-amber-600"}>{c.ok ? "✓" : "!"}</span>
              <span><b>{c.name}</b><span className="block text-[var(--dim)]">{c.detail}</span></span>
            </li>
          ))}
        </ul>
      </section>

      {/* Adapters */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><Cable size={18} className="text-orange-500" /> Supported adapters &amp; safety boundary</h2>
        <div className="mt-2 grid gap-2 lg:grid-cols-2">
          {ADAPTERS.map((a) => (
            <div key={a.name} className="rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm"><b>{a.name}</b><p className="mt-0.5 text-[var(--dim)]">{a.detail}</p></div>
          ))}
        </div>
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-800">
          Safety: Pump Power is read-only toward Orpak and the GVR dispenser. It never starts/stops dispensing, never changes firmware, calibration or prices, never bypasses manufacturer safeguards, ESD or interlocks, and must be connected only through the vendor-authorized Orpak interface configured by authorised technicians. Orpak remains the controlling automation system.
        </p>
      </section>

      {/* Readiness checklist */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><ClipboardCheck size={18} className="text-orange-500" /> Integration readiness checklist — {doneCount}/{CHECKLIST.length}</h2>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--surface2)]">
          <div className="h-full rounded-full bg-green-600 transition-all" style={{ width: `${(doneCount / CHECKLIST.length) * 100}%` }} />
        </div>
        <ul className="mt-3 space-y-1.5 text-sm">
          {CHECKLIST.map(([key, label]) => (
            <li key={key}>
              <label className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface2)]">
                <input type="checkbox" aria-label="Readiness checklist item" className="mt-0.5" checked={Boolean(checks[key])}
                  onChange={(e) => setCheckDraft({ ...checks, [key]: e.target.checked })} />
                <span className={checks[key] ? "text-[var(--dim)] line-through" : ""}>{label}</span>
              </label>
            </li>
          ))}
        </ul>
        <button className={`${btnOrange} mt-3`} disabled={configMut.isPending || !checkDraft}
          onClick={() => configMut.mutate({ readinessChecklist: JSON.stringify(checks) })}>Save checklist</button>
      </section>

      {/* Sync logs */}
      <section className={box}>
        <h2 className="flex items-center gap-2 font-bold"><ScrollText size={18} className="text-orange-500" /> Synchronization logs</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          {syncLogs.map((r) => (
            <li key={r.id} className="rounded-lg bg-[var(--surface2)] px-3 py-2">
              <b>{r.title}</b> <span className="text-xs text-[var(--dim)]">{dstr(r, "at").slice(0, 19).replace("T", " ")}</span>
              <span className="block text-[var(--dim)]">{dstr(r, "detail")}</span>
            </li>
          ))}
          {!syncLogs.length && <li className="text-[var(--dim)]">No integration events yet. Simulator/manual events, duplicate blocks, heartbeats and settlements will appear here. Offline device events buffer at the gateway and in the app queue (Offline Sync module) and replay with duplicate protection.</li>}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btn} onClick={() => props.go("sync")}>Offline sync &amp; queue</button>
          <button className={btn} onClick={() => props.go("notifications")}>Alerts &amp; notifications</button>
          <button className={btn} onClick={() => props.go("audit")}>Audit log</button>
          <button className={btn} onClick={() => props.go("dashboard")}>Dashboard</button>
        </div>
      </section>
    </div>
  );
}
