import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard, Building2, Fuel, Clock, Gauge, Droplets, Cog, Container, Ruler, Truck,
  TrendingDown, Scale, ShoppingCart, Factory, Banknote, Coins, Smartphone, CreditCard, Landmark,
  Users, ReceiptText, FileText, AlertCircle, ShieldAlert, Wallet, PiggyBank, ClipboardList, BookOpen,
  Percent, TrendingUp, CalendarCheck, Newspaper, BarChart3, LineChart, Store, Droplet, MonitorSmartphone,
  Barcode, PackagePlus, IdCard, UserCheck, IndianRupee, CalendarClock, Wrench, Zap, ShieldCheck,
  Sparkles, Siren, ScrollText, SearchCheck, FolderOpen, Upload, Download, Printer, HardDriveDownload,
  RefreshCw, UserCog, History, Bell, Search, Menu, X, Plus, Pencil, Trash2, Moon, Sun, Languages,
  Wifi, WifiOff, ChevronRight, Save, CircleHelp, Cable, Rocket, Activity, type LucideIcon
} from "lucide-react";
import { actionFields } from "./fields";
import type { Actions } from "../../server/src/actions";
import { api, offlineQueueCount, syncOfflineQueue, type ApiResponse } from "./api";
import { endOfflineSessionIfToken } from "./native";
import { Integrations } from "./Integrations";
import { LiveForecourt } from "./LiveForecourt";
import { Onboarding, AccountPanel, DeliveryPanel } from "./Delivery";
import { TallyPanel } from "./Tally";
import { InstallPanel } from "./Install";
import { UpdateBanner } from "./UpdateCheck";
import { NozzleLogo, PumpPowerBrand, PumpPowerWordmark } from "./Brand";
import { WorkflowPanel, serverExport } from "./WorkflowPanel";
const FIELDS = actionFields<typeof Actions>();

type Rec = ApiResponse<typeof api, "getState">["records"][number];
type Preset = "master" | "fuel" | "meter" | "money" | "credit" | "tank" | "tanker" | "tally" | "staff" | "check" | "doc" | "report" | "generic" | "journal";
interface Mod { id: string; n: number; name: string; hindi: string; group: string; icon: LucideIcon; preset: Preset; tools: [string, string, string, string]; }

const G = {
  A: "A · Fuel Operations", B: "B · Cash, Banking & Payments", C: "C · Accounting & Finance",
  D: "D · Analytics", E: "E · Lubricants & Retail", F: "F · Staff & HR",
  G: "G · Machines, Power & Safety", H: "H · Documents & Admin",
};
const M = (n: number, id: string, name: string, hindi: string, group: string, icon: LucideIcon, preset: Preset, tools: [string, string, string, string]): Mod =>
  ({ n, id, name, hindi, group, icon, preset, tools });

export const MODULES: Mod[] = [
  M(1, "dashboard", "Executive Dashboard", "डैशबोर्ड", G.A, LayoutDashboard, "report", ["Fuel sales value", "Litres by product", "Cash short / excess", "KPI overview"]),
  M(2, "branch", "Petrol Pump / Branch", "पंप / शाखा", G.A, Building2, "master", ["Pump registration", "Branch management", "Branch monitoring", "Station settings"]),
  M(3, "products", "Fuel Products & Prices", "ईंधन व कीमत", G.A, Fuel, "fuel", ["Fuel categories", "Product register", "Selling price", "Price history"]),
  M(4, "shift", "Shift Management", "शिफ्ट", G.A, Clock, "staff", ["Shift opening", "Shift closing", "Staff assignment", "Shift reconciliation"]),
  M(5, "meter", "Meter Reading", "मीटर रीडिंग", G.A, Gauge, "meter", ["Opening reading", "Closing reading", "Litres calculation", "Discrepancy check"]),
  M(6, "sales", "Daily Fuel Sales", "रोज़ की बिक्री", G.A, Droplets, "fuel", ["Product-wise entry", "Sales value calc", "Nozzle-wise sales", "Shift-wise report"]),
  M(7, "dispenser", "Dispenser & Nozzle", "डिस्पेंसर / नोज़ल", G.A, Cog, "master", ["Dispenser register", "Nozzle & tank map", "Machine status", "Nozzle performance"]),
  M(8, "tank", "Fuel Tank", "टैंक", G.A, Container, "tank", ["Tank & capacity", "Current stock", "Stock history", "Low-stock alerts"]),
  M(9, "dip", "Tank Dip & Calibration", "डिप / कैलिब्रेशन", G.A, Ruler, "tank", ["Dip entry", "Dip-to-litre", "Physical vs book", "Calibration records"]),
  M(10, "intake", "Fuel Intake", "ईंधन प्राप्ति", G.A, Truck, "tanker", ["Tanker delivery", "Litres received", "Delivery invoice", "Tank allocation"]),
  M(11, "tanker", "Tanker Shortage", "टैंकर कमी", G.A, TrendingDown, "tanker", ["Ordered vs received", "Shortage calc", "Claim document", "Supplier history"]),
  M(12, "stockrecon", "Stock Reconciliation", "स्टॉक मिलान", G.A, Scale, "tank", ["Opening/closing stock", "Gain & loss", "Variance check", "Adjustment approval"]),
  M(13, "ordering", "Fuel Ordering", "ईंधन ऑर्डर", G.A, ShoppingCart, "fuel", ["Reorder suggestion", "Purchase order", "Pending orders", "Delivery tracking"]),
  M(14, "supplier", "Supplier", "सप्लायर", G.A, Factory, "master", ["Supplier register", "Transaction history", "Outstanding balance", "Performance"]),
  M(15, "cash", "Cash Management", "नकद", G.B, Banknote, "money", ["Cash received", "Cash payment", "Cash balance", "Daily cash ledger"]),
  M(16, "cashtally", "Cash Tally", "कैश टैली", G.B, Coins, "tally", ["Denomination count", "Expected vs actual", "Short / excess", "Tally approval"]),
  M(17, "upi", "UPI Payments", "UPI भुगतान", G.B, Smartphone, "money", ["UPI entry", "Statement import", "Matching", "Unmatched detection"]),
  M(18, "digital", "Digital Payments", "डिजिटल भुगतान", G.B, CreditCard, "money", ["Card transactions", "Wallet transactions", "Payment modes", "Settlement recon"]),
  M(19, "bank", "Bank Management", "बैंक", G.B, Landmark, "money", ["Bank accounts", "Deposit / withdrawal", "Statement import", "Bank reconciliation"]),
  M(20, "creditcustomers", "Credit Customers", "उधार ग्राहक", G.B, Users, "credit", ["Customer register", "Profile & history", "Balance monitor", "Account status"]),
  M(21, "creditslips", "Credit Slips", "उधार पर्ची", G.B, ReceiptText, "credit", ["Slip generation", "Vehicle & driver", "Slip printing", "Settlement / cancel"]),
  M(22, "statement", "Party Statement", "पार्टी स्टेटमेंट", G.B, FileText, "credit", ["Party statement", "Date-range statement", "Statement print", "Export / share"]),
  M(23, "outstanding", "Credit Outstanding", "बकाया उधार", G.B, AlertCircle, "credit", ["Total outstanding", "Ageing analysis", "Payment collection", "Reminders"]),
  M(24, "creditlimit", "Credit Limit", "उधार सीमा", G.B, ShieldAlert, "credit", ["Limit setting", "Over-limit check", "Approval workflow", "Restriction"]),
  M(25, "expenses", "Expenses", "खर्च", G.C, Wallet, "money", ["Expense entry", "Categories", "Receipt attach", "Approval & report"]),
  M(26, "pettycash", "Petty Cash", "छोटा खर्च", G.C, PiggyBank, "money", ["Petty allocation", "Voucher", "Reimbursement", "Balance report"]),
  M(27, "purchase", "Purchase & Payables", "खरीद / देय", G.C, ClipboardList, "money", ["Purchase invoice", "Supplier payment", "Payables monitor", "Due-date schedule"]),
  M(28, "accounting", "Accounting", "लेखा", G.C, BookOpen, "journal", ["Chart of accounts", "Journal & ledger", "Trial balance", "Balance sheet"]),
  M(29, "tax", "Tax & GST", "टैक्स / GST", G.C, Percent, "money", ["Tax rules", "Inclusive/exclusive calc", "GST report", "Tax history"]),
  M(30, "profitloss", "Profit & Loss", "लाभ-हानि", G.C, TrendingUp, "report", ["Gross profit", "Net profit", "Product margins", "Monthly / yearly P&L"]),
  M(31, "closing", "Daily Closing", "दिन बंद", G.C, CalendarCheck, "report", ["Verify transactions", "Payment recon", "Closing approval", "Closing history"]),
  M(32, "dailyreport", "Daily Report", "दैनिक रिपोर्ट", G.C, Newspaper, "report", ["Sales report", "Expense summary", "Outstanding summary", "Print day report"]),
  M(33, "analytics", "Sales Analytics", "बिक्री विश्लेषण", G.D, BarChart3, "report", ["Daily litres", "Revenue compare", "Shift compare", "Monthly trends"]),
  M(34, "advancedanalytics", "Advanced Analytics", "एडवांस विश्लेषण", G.D, LineChart, "report", ["Charts", "Date-range analysis", "Branch compare", "Forecast"]),
  M(35, "shop", "Shop Inventory", "दुकान स्टॉक", G.E, Store, "fuel", ["Product register", "Stock quantity", "Reorder alerts", "Stock valuation"]),
  M(36, "lubricants", "Lubricants", "लुब्रिकेंट", G.E, Droplet, "fuel", ["Lube register", "Stock monitor", "Lube billing", "Profitability"]),
  M(37, "pos", "Retail POS", "POS बिलिंग", G.E, MonitorSmartphone, "money", ["POS billing", "Multi-mode checkout", "Return / refund", "Invoice print"]),
  M(38, "barcode", "Barcode", "बारकोड", G.E, Barcode, "doc", ["Barcode generate", "Barcode scan/lookup", "Inventory lookup", "Label print"]),
  M(39, "retailpurchase", "Retail Purchasing", "रिटेल खरीद", G.E, PackagePlus, "money", ["Purchase orders", "Goods receipt", "Damaged / expired", "Supplier recon"]),
  M(40, "staff", "Staff Register", "कर्मचारी", G.F, IdCard, "staff", ["Employee register", "Profiles & documents", "Status management", "Contact directory"]),
  M(41, "attendance", "Staff Attendance", "हाज़िरी", G.F, UserCheck, "staff", ["Daily attendance", "Check-in / out", "Leave / absence", "Attendance report"]),
  M(42, "payroll", "Payroll", "वेतन", G.F, IndianRupee, "staff", ["Salary setting", "Deduction calc", "Payslip", "Payment history"]),
  M(43, "scheduling", "Staff Scheduling", "ड्यूटी रोस्टर", G.F, CalendarClock, "staff", ["Shift scheduling", "Duty roster", "Overtime", "Shift replacement"]),
  M(44, "machines", "Machine Management", "मशीन", G.G, Wrench, "check", ["Equipment register", "Machine status", "Maintenance schedule", "Repair history"]),
  M(45, "power", "Power Management", "बिजली", G.G, Zap, "check", ["Electricity records", "Generator hours", "Generator fuel", "Power expense"]),
  M(46, "safety", "Safety", "सुरक्षा", G.G, ShieldCheck, "check", ["Safety checklist", "Extinguisher check", "Safety equipment", "Emergency contacts"]),
  M(47, "cleanliness", "Cleanliness", "सफाई", G.G, Sparkles, "check", ["Cleaning checklist", "Staff assignment", "Hygiene inspection", "Task completion"]),
  M(48, "incidents", "Incidents", "घटना", G.G, Siren, "check", ["Incident report", "Evidence attach", "Corrective action", "Resolution history"]),
  M(49, "licenses", "Licenses", "लाइसेंस", G.G, ScrollText, "check", ["Licence register", "Document storage", "Expiry monitor", "Renewal reminders"]),
  M(50, "inspections", "Inspections", "निरीक्षण", G.G, SearchCheck, "check", ["Inspection schedule", "Checklist", "Compliance docs", "Findings & actions"]),
  M(51, "documents", "Documents", "दस्तावेज़", G.H, FolderOpen, "doc", ["Upload & organise", "Office/PDF support", "Preview", "Search & versions"]),
  M(52, "import", "Data Import", "डेटा इम्पोर्ट", G.H, Upload, "doc", ["Excel/CSV import", "Column mapping", "Validation errors", "Duplicate check"]),
  M(53, "export", "Data Export", "डेटा एक्सपोर्ट", G.H, Download, "doc", ["Excel/CSV export", "PDF/Word report", "PPT summary", "Custom export"]),
  M(54, "printing", "Printing Center", "प्रिंटिंग", G.H, Printer, "doc", ["Invoice/slip print", "Day report print", "A4 / thermal", "Print preview"]),
  M(55, "backup", "Backup & Recovery", "बैकअप", G.H, HardDriveDownload, "doc", ["Scheduled backup", "Manual backup", "Restore & verify", "Backup history"]),
  M(56, "sync", "Offline Sync", "ऑफ़लाइन सिंक", G.H, RefreshCw, "doc", ["Offline entry", "Auto sync", "Conflict check", "Sync history"]),
  M(57, "users", "Users & Permissions", "यूज़र / अनुमति", G.H, UserCog, "staff", ["User creation", "Role access", "Module permissions", "Sessions"]),
  M(58, "audit", "Audit & Security", "ऑडिट", G.H, History, "doc", ["Audit logs", "Change history", "Security monitor", "Sensitive approval"]),
  M(59, "notifications", "Notifications", "सूचनाएँ", G.H, Bell, "check", ["Low-stock alerts", "Over-limit alerts", "Expiry reminders", "Discrepancy alerts"]),
  M(60, "search", "Universal Search & Help", "खोज / मदद", G.H, Search, "doc", ["Global search Ctrl+K", "Filters & saved search", "Preferences", "Help center"]),
];

// Real Code 39 encoding (9 elements per character, 3 wide) — labels printed
// from this are scannable by standard barcode scanners / USB readers.
const CODE39: Record<string, string> = {
  "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn", "4": "nnnwwnnnw",
  "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw", "8": "wnnwnnwnn", "9": "nnwwnnwnn",
  A: "wnnnnwnnw", B: "nnwnnwnnw", C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn",
  F: "nnwnwwnnn", G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
  K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww", O: "wnnnwnnwn",
  P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn", S: "nnwnnnwwn", T: "nnnnwnwwn",
  U: "wwnnnnnnw", V: "nwwnnnnnw", W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn",
  Z: "nwwnwnnnn", "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "$": "nwnwnwnnn",
  "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn",
};
function code39Bars(raw: string): { x: number; w: number }[] {
  const code = `*${raw.toUpperCase().split("").filter((c) => CODE39[c] && c !== "*").join("")}*`;
  const bars: { x: number; w: number }[] = [];
  let x = 10;
  for (const ch of code) {
    const pattern = CODE39[ch] ?? CODE39["-"]!;
    pattern.split("").forEach((el, i) => {
      const w = el === "w" ? 5 : 2;
      if (i % 2 === 0) bars.push({ x, w });
      x += w;
    });
    x += 2;
  }
  return bars;
}
function code39Svg(raw: string, height = 56): string {
  const bars = code39Bars(raw);
  const width = (bars[bars.length - 1]?.x ?? 0) + 16;
  const rects = bars.map((b) => `<rect x="${b.x}" y="0" width="${b.w}" height="${height}" fill="#000"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${rects}</svg>`;
}
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const num = (n: number) => Math.round(n).toLocaleString("en-IN");
const todayStr = () => new Date().toISOString().slice(0, 10);
const dnum = (r: Rec, k: string) => (typeof r.data[k] === "number" ? (r.data[k] as number) : Number(r.data[k] ?? 0) || 0);
const meterLitres = (r: Rec) => Math.max(0, dnum(r, "closing") - dnum(r, "opening") - dnum(r, "testing"));

function download(name: string, content: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const esc = (v: string | number) => String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const csvCell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
function recordsCsv(rows: Rec[]) {
  const head = ["id", "module", "title", "date", "party", "product", "qty", "amount", "status", "data"];
  return [head.join(","), ...rows.map((r) => [r.id, r.module, r.title, r.date, r.party, r.product, r.qty, r.amount, r.status, JSON.stringify(r.data)].map(csvCell).join(","))].join("\n");
}

// ---- form field presets (extra fields stored in record.data) ----
interface Field { key: string; label: string; type: "text" | "number" | "date"; }
const PRESET_FIELDS: Record<Preset, Field[]> = {
  master: [{ key: "code", label: "Code" , type: "text"}, { key: "phone", label: "Phone", type: "text" }, { key: "balance", label: "Balance ₹", type: "number" }],
  fuel: [{ key: "tank", label: "Tank (exact tank name — stock moves here)", type: "text" }, { key: "price", label: "Price ₹/unit", type: "number" }, { key: "cost", label: "Cost ₹/unit", type: "number" }, { key: "reorder", label: "Reorder level", type: "number" }],
  meter: [{ key: "nozzle", label: "Nozzle", type: "text" }, { key: "opening", label: "Opening meter", type: "number" }, { key: "closing", label: "Closing meter", type: "number" }, { key: "testing", label: "Testing litres", type: "number" }, { key: "price", label: "Price ₹/L", type: "number" }, { key: "cost", label: "Cost ₹/L", type: "number" }],
  money: [{ key: "mode", label: "Mode (Cash/UPI/Card/Bank)", type: "text" }, { key: "ref", label: "Reference no.", type: "text" }, { key: "category", label: "Category", type: "text" }],
  credit: [{ key: "vehicle", label: "Vehicle no.", type: "text" }, { key: "driver", label: "Driver", type: "text" }, { key: "limit", label: "Credit limit ₹", type: "number" }, { key: "phone", label: "Phone", type: "text" }],
  tank: [{ key: "capacity", label: "Capacity (L)", type: "number" }, { key: "dipCm", label: "Dip (cm)", type: "number" }, { key: "bookStock", label: "Book stock (L)", type: "number" }, { key: "physical", label: "Physical stock (L)", type: "number" }, { key: "opening", label: "Opening stock (L)", type: "number" }, { key: "received", label: "Received (L)", type: "number" }, { key: "dispensed", label: "Dispensed (L)", type: "number" }],
  tanker: [{ key: "tank", label: "Tank (exact tank name — stock added here)", type: "text" }, { key: "ordered", label: "Ordered / invoice litres", type: "number" }, { key: "received", label: "Received litres", type: "number" }, { key: "invoice", label: "Invoice no.", type: "text" }, { key: "tanker", label: "Tanker no.", type: "text" }],
  tally: [{ key: "expected", label: "Expected cash ₹", type: "number" }, { key: "n500", label: "₹500 notes", type: "number" }, { key: "n200", label: "₹200 notes", type: "number" }, { key: "n100", label: "₹100 notes", type: "number" }, { key: "n50", label: "₹50 notes", type: "number" }, { key: "n20", label: "₹20 notes", type: "number" }, { key: "n10", label: "₹10 notes", type: "number" }, { key: "coins", label: "Coins ₹", type: "number" }],
  staff: [{ key: "phone", label: "Phone", type: "text" }, { key: "role", label: "Role / shift", type: "text" }, { key: "deductions", label: "Deductions ₹", type: "number" }],
  check: [{ key: "due", label: "Due / expiry date", type: "date" }, { key: "note", label: "Note", type: "text" }],
  doc: [{ key: "type", label: "File type", type: "text" }, { key: "note", label: "Note", type: "text" }],
  report: [{ key: "note", label: "Note", type: "text" }],
  generic: [{ key: "note", label: "Note", type: "text" }],
  journal: [{ key: "debitLedger", label: "Debit ledger (Tally journal)", type: "text" }, { key: "creditLedger", label: "Credit ledger (Tally journal)", type: "text" }, { key: "note", label: "Note", type: "text" }],
};
const MODULE_FIELDS: Record<string, Field[]> = {
  dispenser: [{ key: "nozzle", label: "Nozzle ID (exact Orpak ID)", type: "text" }, { key: "orpakNozzleId", label: "Orpak nozzle ID", type: "text" }, { key: "tank", label: "Mapped tank (exact tank name)", type: "text" }, { key: "code", label: "Dispenser / DU code", type: "text" }],
  sales: [{ key: "nozzle", label: "Nozzle", type: "text" }, { key: "shift", label: "Shift", type: "text" }],
  pos: [{ key: "item", label: "Shop item (exact Shop/Lubricants name — stock deducts)", type: "text" }, { key: "barcode", label: "Barcode", type: "text" }],
  shop: [{ key: "barcode", label: "Barcode", type: "text" }],
  lubricants: [{ key: "barcode", label: "Barcode", type: "text" }],
  attendance: [{ key: "checkIn", label: "Check-in time", type: "text" }, { key: "checkOut", label: "Check-out time", type: "text" }],
  scheduling: [{ key: "overtime", label: "Overtime hours", type: "number" }],
  payroll: [{ key: "salary", label: "Gross salary ₹ (or use Amount)", type: "number" }],
  power: [{ key: "genHours", label: "Generator hours", type: "number" }, { key: "genFuel", label: "Generator fuel (L)", type: "number" }, { key: "units", label: "Electricity units (kWh)", type: "number" }],
  machines: [{ key: "nextService", label: "Next service date", type: "date" }],
  safety: [{ key: "phone", label: "Emergency contact phone", type: "text" }, { key: "equipment", label: "Safety equipment", type: "text" }],
  tank: [{ key: "tankHeightCm", label: "Tank height (cm, for dip→litre)", type: "number" }, { key: "orpakTankId", label: "Orpak/ATG tank ID", type: "text" }],
  dip: [{ key: "tank", label: "Tank (exact tank name)", type: "text" }, { key: "tankHeightCm", label: "Tank height (cm)", type: "number" }, { key: "capacity", label: "Tank capacity (L)", type: "number" }],
  supplier: [{ key: "phone", label: "Phone", type: "text" }],
  staff: [{ key: "joining", label: "Joining date", type: "date" }],
};
const STATUSES = ["Active", "Open", "Closed", "Pending", "Approved", "Paid", "Due", "Overdue", "Matched", "Unmatched", "Settled", "Received", "Working", "Done", "Scheduled", "Expiring", "Valid", "Short", "Excess", "Tallied", "In stock", "Reorder", "Low stock", "OK", "Variance", "Shortage", "Completed", "Printed", "Stored", "Unread", "Resolved", "Planned", "Ordered", "Payable", "Posted", "Filed", "Estimated", "Generated", "Verified", "Present", "Absent", "Leave", "Cancelled"];

interface Draft { id?: number; version?: number; idempotencyKey?: string; originalData?: Record<string, string | number>; title: string; date: string; amount: string; qty: string; status: string; party: string; product: string; data: Record<string, string>; }
const emptyDraft = (): Draft => ({ title: "", date: todayStr(), amount: "", qty: "", status: "Active", party: "", product: "", data: {} });

export function App() {
  const qc = useQueryClient();
  const [activeId, setActiveId] = useState("dashboard");
  const [sidebar, setSidebar] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("pp-theme") ?? "light");
  const [lang, setLang] = useState<"en" | "hi">(() => (localStorage.getItem("pp-lang") as "en" | "hi") ?? "en");
  const [online, setOnline] = useState(navigator.onLine);
  const [palette, setPalette] = useState(false);
  const [paletteQ, setPaletteQ] = useState("");
  const [notice, setNotice] = useState("");
  const [period, setPeriod] = useState(30);
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("pp-admin-token") ?? "");
  const [showAdmin, setShowAdmin] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [accountToken, setAccountToken] = useState(() => localStorage.getItem("pp-account-token") ?? sessionStorage.getItem("pp-account-token") ?? "");
  const [accountUser, setAccountUser] = useState(() => localStorage.getItem("pp-account-user") ?? sessionStorage.getItem("pp-account-user") ?? "");
  const [clearArm, setClearArm] = useState(0);
  const [queueCount, setQueueCount] = useState(0);
  const refreshQueueCount = () => { void offlineQueueCount(accountToken || undefined, adminToken || undefined).then(setQueueCount).catch(() => undefined); };

  const state = useQuery({
    queryKey: ["state", accountToken, adminToken],
    queryFn: async () => {
      const first = await api.getState({ sessionToken: accountToken || undefined, adminToken: adminToken || undefined, cursor: 0, pageSize: 500 });
      if (first.authRequired || first.nextCursor === null) return first;
      const all = [...first.records];
      let cursor: number | null = first.nextCursor;
      while (cursor !== null) {
        const page = await api.getState({ sessionToken: accountToken || undefined, adminToken: adminToken || undefined, cursor, pageSize: 500 });
        all.push(...page.records);
        cursor = page.nextCursor;
      }
      return { ...first, records: all, nextCursor: null };
    },
    refetchInterval: 10000, refetchOnWindowFocus: true,
  });
  const records: Rec[] = state.data?.records ?? [];
  const developer = Boolean(state.data?.developer);
  const developerExpiresAt = state.data?.expiresAt ?? "";
  // Developer staging is always demo-environment, whatever the client's
  // global demo setting says (server enforces the same lock).
  const demoMode = developer || (state.data?.settings ?? {})["demo"] === "on";
  const businessRecords = records.filter((r) => r.environment === (demoMode ? "demo" : "production"));
  const accountRole = state.data?.role ?? "";
  const readPermissions = state.data?.readPermissions ?? [];
  const writePermissions = state.data?.writePermissions ?? [];
  const canReadModule = (id: string) => Boolean(adminToken) || readPermissions.includes(id);
  const canWriteModule = (id: string) => Boolean(adminToken) || writePermissions.includes(id);
  const settings = state.data?.settings ?? {};
  const demo = demoMode;
  const isAdmin = Boolean(adminToken);
  const adminConfigured = state.data?.adminConfigured ?? false;
  const pumpName = settings["pumpName"] ?? "Pump Power";
  const active = MODULES.find((m) => m.id === activeId) ?? MODULES[0]!;
  // Liquid-glass menu + light sunset scroll: dashboard only. The login
  // screen (authRequired) and every other module keep the plain theme.
  const isDashboard = Boolean(state.data && !state.data.authRequired && activeId === "dashboard");
  useEffect(() => {
    const root = document.documentElement;
    if (!isDashboard) { root.style.removeProperty("--pp-sunset"); return; }
    // Three sky bands, each easing from daytime to dusk as the dashboard
    // scrolls. Kept light/subtle so card text stays fully readable.
    const bands: [string, string][] = theme === "dark"
      ? [["#0a1f44", "#1e1b4b"], ["#122448", "#43193d"], ["#1c2f57", "#6d2c10"]]
      : [["#eaf2fe", "#c3cffb"], ["#fef3e2", "#f9c8dd"], ["#fff7ed", "#fdc99a"]];
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const mix = (from: string, to: string, p: number) => {
      const a = rgb(from), b = rgb(to);
      return `rgb(${a.map((v, i) => Math.round(v + ((b[i] ?? v) - v) * p)).join(",")})`;
    };
    let raf = 0;
    const apply = () => {
      raf = 0;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const p = reduced ? 0.3 : Math.min(1, Math.max(0, window.scrollY / max));
      root.style.setProperty("--pp-sunset", p.toFixed(3));
      bands.forEach(([from, to], i) => root.style.setProperty(`--pp-sky-${i}`, mix(from, to, p)));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(apply); };
    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
      root.style.removeProperty("--pp-sunset");
    };
  }, [isDashboard, theme]);

  useEffect(() => { document.documentElement.dataset["theme"] = theme; localStorage.setItem("pp-theme", theme); }, [theme]);
  useEffect(() => { localStorage.setItem("pp-lang", lang); }, [lang]);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); } };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); window.removeEventListener("keydown", key); };
  }, []);
  // Offline queue/cache live in api.ts/native.ts: encrypted and scoped to
  // server+account+branch (BUG-02). No plaintext record cache is kept here.
  useEffect(() => { refreshQueueCount(); }, [accountToken, adminToken, state.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidate = () => qc.invalidateQueries({ queryKey: ["state"] });
  const flash = (msg: string) => { setNotice(msg); setTimeout(() => setNotice(""), 4200); };

  const saveMut = useMutation({
    // api.ts queues offline entries securely (scoped + encrypted) and
    // reports queued:true; server validation errors still throw.
    mutationFn: async (payload: Parameters<typeof api.saveRecord>[0]) =>
      api.saveRecord({ ...payload, adminToken: adminToken || undefined, sessionToken: accountToken || undefined }),
    onSuccess: (r) => { flash((r as { queued?: boolean }).queued ? "Offline — saved in secure queue, will sync when internet returns." : r.duplicate ? "Duplicate prevented — this transaction was already recorded, second copy NOT created." : "Saved ✓"); refreshQueueCount(); invalidate(); },
    onError: (e) => flash(`Save failed: ${e instanceof Error ? e.message : "error"}`),
  });
  const delMut = useMutation({
    mutationFn: (r: Rec) => api.deleteRecord({ id: r.id, version: r.version, adminToken: adminToken || undefined, sessionToken: accountToken || undefined }),
    onSuccess: () => { flash("Deleted (soft delete — version history preserved)"); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Delete failed"),
  });
  const reverseMut = useMutation({
    mutationFn: (r: Rec) => api.reverseRecord({
      id: r.id, reason: "Reversed from module record list",
      adminToken: adminToken || undefined, sessionToken: accountToken || undefined,
    }),
    onSuccess: (r) => { flash(r.message); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Reversal failed"),
  });
  const seedMut = useMutation({
    mutationFn: (force: boolean) => api.seedDemo({ force, adminToken: adminToken || undefined, sessionToken: accountToken || undefined }),
    onSuccess: (r) => { flash(r.seeded ? `Demo data loaded (${r.seeded} records)` : "Data already present"); invalidate(); },
    onError: () => flash("Demo load failed"),
  });
  const clearMut = useMutation({
    mutationFn: () => api.clearAll({ scope: "demo-simulator", adminToken: adminToken || undefined, sessionToken: accountToken || undefined }),
    onSuccess: (r) => { flash(`Demo/simulator data cleared (${r.removed} records). Production data untouched — enter real pump data.`); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Clear failed"),
  });
  const settingMut = useMutation({
    mutationFn: (a: { key: string; value: string }) => api.saveSetting({ ...a, sessionToken: accountToken || undefined, adminToken: adminToken || undefined }),
    onSuccess: () => { flash("Setting saved ✓"); invalidate(); },
    onError: () => flash("Setting save failed"),
  });

  const syncQueue = async () => {
    // Replay removes an entry only after the server acknowledges it
    // (BUG-01); failures stay queued on this device.
    const result = await syncOfflineQueue(accountToken || undefined, adminToken || undefined);
    setQueueCount(result.remaining);
    flash(result.sent && !result.remaining ? `Synced ${result.sent} offline record(s) ✓`
      : result.sent ? `Synced ${result.sent}; ${result.remaining} still queued — ${result.error ?? "check connection"}`
      : result.remaining ? `Nothing synced — ${result.error ?? "check connection"}. Entries stay queued on this device.`
      : "Offline queue is empty — nothing to sync.");
    invalidate();
  };
  useEffect(() => {
    const onOnline = () => { void syncQueue(); };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountToken, adminToken]);

  const requestClear = () => {
    if (adminConfigured && !isAdmin && !developer && accountRole !== "Owner") { setShowAdmin(true); flash("Admin login required to clear data."); return; }
    if (Date.now() - clearArm < 5000) { setClearArm(0); clearMut.mutate(); }
    else { setClearArm(Date.now()); flash("⚠ Tap Clear again within 5 seconds to confirm — demo/simulator data will be removed. Production records are not touched."); }
  };
  const go = (id: string) => {
    if (["devices", "synclog", "nozzlestatus"].includes(id)) { goInner("integrations"); return; }
    if (!canReadModule(id)) { flash(`Your role (${accountRole || "not logged in"}) cannot access this module. Server-side permissions apply to records, search and exports.`); return; }
    goInner(id);
  };
  const goInner = (id: string) => { setActiveId(id); setSidebar(false); setPalette(false); window.scrollTo({ top: 0 }); };
  const byModule = (id: string) => businessRecords.filter((r) => r.module === id);

  // ---- dashboard calculations (real, from records) ----
  const dash = useMemo(() => {
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - (period - 1));
    const cut = cutoff.toISOString().slice(0, 10);
    const inPeriod = (r: Rec) => !r.date || r.date >= cut;
    const meters = byModule("meter").filter(inPeriod);
    let litres = 0, saleValue = 0, margin = 0, costLitres = 0;
    const byProduct = new Map<string, { litres: number; value: number }>();
    const byDay = new Map<string, Map<string, number>>();
    for (const r of meters) {
      const l = meterLitres(r); const price = dnum(r, "price"); const cost = dnum(r, "cost");
      litres += l; saleValue += Math.round(l * price);
      // Honest margin: only litres with a recorded cost contribute. No
      // assumed margin % is ever invented for cost-unknown litres.
      if (cost > 0) { margin += l * (price - cost); costLitres += l; }
      const p = byProduct.get(r.product) ?? { litres: 0, value: 0 };
      p.litres += l; p.value += Math.round(l * price); byProduct.set(r.product, p);
      const day = byDay.get(r.date) ?? new Map<string, number>();
      day.set(r.product, (day.get(r.product) ?? 0) + l); byDay.set(r.date, day);
    }
    const expenses = byModule("expenses").filter(inPeriod).reduce((s, r) => s + r.amount, 0);
    const tally = byModule("cashtally").filter(inPeriod);
    const cashVar = tally.reduce((s, r) => s + (dnum(r, "actual") - dnum(r, "expected")), 0);
    const creditOut = byModule("creditslips").reduce((s, r) => s + r.amount, 0);
    const tankStock = byModule("tank").reduce((s, r) => s + r.qty, 0);
    const tankerShort = byModule("tanker").filter(inPeriod).reduce((s, r) => s + Math.max(0, dnum(r, "ordered") - dnum(r, "received")), 0);
    const partyBalance = new Map<string, number>();
    for (const r of byModule("creditslips")) partyBalance.set(r.party, (partyBalance.get(r.party) ?? 0) + r.amount);
    const overLimit = byModule("creditcustomers").filter((r) => dnum(r, "limit") > 0 && (partyBalance.get(r.title) ?? partyBalance.get(r.party) ?? 0) > dnum(r, "limit")).length;
    const tanksToOrder = byModule("tank").filter((r) => dnum(r, "capacity") > 0 && r.qty / dnum(r, "capacity") < 0.3).length;
    const licDue = byModule("licenses").filter((r) => r.date && r.date <= new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10)).length;
    const upiUnmatched = byModule("upi").filter((r) => r.status.toLowerCase().includes("unmatched")).length;
    const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
    return { litres, saleValue, margin: margin - expenses, marginKnown: costLitres > 0, costLitres, expenses, cashVar, creditOut, tankStock, tankerShort, overLimit, tanksToOrder, licDue, upiUnmatched, byProduct, days, meterCount: meters.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessRecords, period]);

  // Every notification carries a stable key identifying that one alert.
  // The bell badge counts keys this login has not seen yet (seen keys are
  // stored server-side per login + environment); opening Notifications
  // marks the current keys seen, so the count goes to zero, and only a
  // genuinely new key (new alert / new notification record) raises it again.
  const alerts = useMemo(() => {
    const list: { key: string; text: string; module: string; tone: string }[] = [];
    for (const r of byModule("tank")) if (dnum(r, "capacity") && r.qty / dnum(r, "capacity") < 0.3) list.push({ key: `tank-low:${r.id}`, text: `Low stock: ${r.title} — ${num(r.qty)} L left`, module: "tank", tone: "amber" });
    const partyBalance = new Map<string, number>();
    for (const r of byModule("creditslips")) partyBalance.set(r.party, (partyBalance.get(r.party) ?? 0) + r.amount);
    for (const r of byModule("creditcustomers")) {
      const bal = partyBalance.get(r.title) ?? partyBalance.get(r.party) ?? 0;
      if (dnum(r, "limit") && bal > dnum(r, "limit")) list.push({ key: `over-limit:${r.id}`, text: `Over credit limit: ${r.title} — ${inr(bal)} / ${inr(dnum(r, "limit"))}`, module: "creditlimit", tone: "red" });
    }
    for (const r of byModule("licenses")) if (r.date && r.date <= new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10)) list.push({ key: `licence-due:${r.id}:${r.date}`, text: `Licence due: ${r.title} — ${r.date}`, module: "licenses", tone: "amber" });
    for (const r of byModule("shop")) if (r.qty <= dnum(r, "reorder")) list.push({ key: `shop-reorder:${r.id}`, text: `Shop reorder: ${r.title} — ${num(r.qty)} left`, module: "shop", tone: "amber" });
    const unmatchedRows = byModule("upi").filter((r) => r.status.toLowerCase().includes("unmatched"));
    if (unmatchedRows.length) list.push({ key: `upi-unmatched:${Math.max(...unmatchedRows.map((r) => r.id))}`, text: `${unmatchedRows.length} UPI entr${unmatchedRows.length === 1 ? "y" : "ies"} unmatched`, module: "upi", tone: "red" });
    for (const r of byModule("devices")) {
      const seen = String(r.data["lastSeen"] ?? "");
      if (r.status === "Online" && seen && Date.now() - new Date(seen).getTime() > 15 * 60000)
        list.push({ key: `device-stale:${r.id}`, text: `Hardware failure alert: ${r.title} heartbeat stale (${seen.slice(0, 16).replace("T", " ")}) — switch to manual entry`, module: "integrations", tone: "red" });
      if (r.status === "Error") list.push({ key: `device-error:${r.id}`, text: `Hardware error: ${r.title}`, module: "integrations", tone: "red" });
    }
    if (dash.cashVar < 0) list.push({ key: `cash-short:${Math.round(Math.abs(dash.cashVar))}`, text: `Cash short ${inr(Math.abs(dash.cashVar))} in period`, module: "cashtally", tone: "red" });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessRecords, dash.cashVar]);

  // Stored notification messages (system alerts: unverified UPI, settlement
  // variance, hardware, Tally sync failures, demo notices) count towards the
  // same badge as live alerts.
  const notifEnv: "demo" | "production" = demo ? "demo" : "production";
  const seenKeys = state.data?.notificationSeen?.[notifEnv] ?? [];
  const seenSet = useMemo(() => new Set(seenKeys), [seenKeys]);
  const storedNotifications = byModule("notifications")
    .filter((r) => r.status.trim().toLowerCase() === "unread")
    .map((r) => ({ key: `rec:${r.id}`, id: r.id, title: r.title, date: r.date, unread: !seenSet.has(`rec:${r.id}`) }));
  const alertsWithUnread = alerts.map((a) => ({ ...a, unread: !seenSet.has(a.key) }));
  const notificationKeys = [...alerts.map((a) => a.key), ...storedNotifications.map((n) => n.key)];
  const unreadKeys = notificationKeys.filter((k) => !seenSet.has(k));
  const unreadCount = unreadKeys.length;
  // Keys that were new when Notifications was opened this visit: they stay
  // labelled "New" on that page even though the badge has already cleared.
  const [justSeenKeys, setJustSeenKeys] = useState<string[]>([]);
  const markAttemptRef = useRef<{ sig: string; at: number }>({ sig: "", at: 0 });
  const markNotifications = (keys: string[], activeKeys: string[]) => {
    const sig = `${notifEnv}|${keys.join(",")}|${activeKeys.join(",")}`;
    if (markAttemptRef.current.sig === sig && Date.now() - markAttemptRef.current.at < 60000) return;
    markAttemptRef.current = { sig, at: Date.now() };
    // Clear the badge immediately; the server copy is the durable record
    // and the refetch below reconciles it (also on failure).
    qc.setQueryData<ApiResponse<typeof api, "getState">>(["state", accountToken, adminToken], (old) => old ? {
      ...old,
      notificationSeen: {
        ...old.notificationSeen,
        [notifEnv]: [...new Set([...(old.notificationSeen?.[notifEnv] ?? []).filter((k) => activeKeys.includes(k)), ...keys])],
      },
    } : old);
    void api.markNotificationsRead({
      environment: notifEnv, keys, activeKeys,
      sessionToken: accountToken || undefined, adminToken: adminToken || undefined,
    }).then(() => invalidate()).catch((e: unknown) => {
      flash(`Could not mark notifications as seen: ${e instanceof Error ? e.message : "error"}`);
      invalidate();
    });
  };
  const notificationKeysSig = notificationKeys.join("|");
  const unreadKeysSig = unreadKeys.join("|");
  const seenKeysSig = seenKeys.join("|");
  const authRequired = state.data?.authRequired ?? true;
  useEffect(() => {
    if (authRequired) return;
    if (activeId === "notifications") {
      if (unreadKeys.length) {
        setJustSeenKeys((prev) => [...new Set([...prev, ...unreadKeys])]);
        markNotifications(unreadKeys, notificationKeys);
      }
    } else {
      setJustSeenKeys((prev) => (prev.length ? [] : prev));
      // Prune seen keys whose alert has resolved, so if the same alert
      // happens again later it counts as a new notification.
      if (businessRecords.length && seenKeys.some((k) => !notificationKeys.includes(k))) {
        markNotifications([], notificationKeys);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, notificationKeysSig, unreadKeysSig, seenKeysSig, authRequired, notifEnv]);

  const paletteResults = useMemo(() => {
    const q = paletteQ.trim().toLowerCase();
    const mods = MODULES.filter((m) => !q || m.name.toLowerCase().includes(q) || m.hindi.includes(paletteQ) || m.tools.some((t) => t.toLowerCase().includes(q)));
    const recs = q ? businessRecords.filter((r) => `${r.title} ${r.party} ${r.product}`.toLowerCase().includes(q)).slice(0, 8) : [];
    return { mods: mods.slice(0, 12), recs };
  }, [paletteQ, businessRecords]);

  return (
    <div className={`min-h-screen bg-[var(--bg)] text-[var(--text)]${isDashboard ? " pp-dashboard" : ""}`}>
      <div aria-hidden="true" style={{height:"env(safe-area-inset-top, 0px)",background:"var(--navy)"}} />
      {/* top bar */}
      <header className={`no-print sticky top-0 z-30 pt-safe${isDashboard ? " pp-glass-header" : ""}`} style={isDashboard ? undefined : { background: "linear-gradient(90deg,var(--navy),var(--navy2))" }}>
        <div className="flex items-center gap-1.5 px-2 py-2.5 text-white sm:gap-2 sm:px-3">
          <button aria-label="Open modules menu" onClick={() => setSidebar(true)} className="rounded-lg bg-white/10 p-2 lg:hidden"><Menu size={20} /></button>
          <PumpPowerBrand onHome={() => goInner("dashboard")} subtitle={`${pumpName} · 60 modules · 240 tools`} />
          {settings["logoDataUrl"] && <img src={settings["logoDataUrl"]} alt="Pump logo" className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-0.5" />}
          <button aria-label="Universal search Ctrl K" onClick={() => setPalette(true)} className="ml-auto flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-sm text-blue-100">
            <Search size={16} /><span className="hidden sm:inline">Search 240 tools…</span><kbd className="hidden rounded bg-white/15 px-1.5 text-[11px] sm:inline">Ctrl+K</kbd>
          </button>
          <button aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications, no unread"} onClick={() => go("notifications")} className="relative rounded-lg bg-white/10 p-2">
            <Bell size={18} />{unreadCount > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-orange-500 px-1.5 text-[10px] font-bold">{unreadCount > 99 ? "99+" : unreadCount}</span>}
          </button>
          <button aria-label="Toggle Hindi English" onClick={() => setLang(lang === "en" ? "hi" : "en")} className="hidden items-center gap-1 rounded-lg bg-white/10 px-1.5 py-2 text-xs font-bold min-[480px]:flex"><Languages size={15} />{lang === "en" ? "हिंदी" : "EN"}</button>
          <button aria-label="Toggle dark light theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="hidden rounded-lg bg-white/10 p-2 min-[480px]:block">{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>
          <button aria-label="Account login" onClick={() => setShowAccount(true)} className={`flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold ${accountUser ? "bg-blue-500 text-white" : "bg-white/10"}`}>
            <IdCard size={16} /><span className="hidden min-[420px]:inline">{accountUser || "Login"}</span>
          </button>
          <button aria-label="Admin panel login" onClick={() => setShowAdmin(true)} className={`flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold ${isAdmin ? "bg-green-500 text-white" : "bg-white/10"}`}>
            <UserCog size={16} /><span className="hidden min-[420px]:inline">{isAdmin ? "ADMIN ✓" : "Admin"}</span>
          </button>
          <span aria-label={online ? "Online" : "Offline"} className={`hidden items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold sm:flex ${online ? "bg-green-500/20 text-green-300" : "bg-red-500/25 text-red-200"}`}>
            {online ? <Wifi size={13} /> : <WifiOff size={13} />}{online ? "Online" : `Offline${queueCount ? ` · ${queueCount} queued` : ""}`}
          </span>
        </div>
        {demo && (
          <div className="flex flex-wrap items-center gap-2 bg-orange-500 px-3 py-1.5 text-[13px] font-semibold text-white">
            <span>{developer
              ? `DEVELOPER STAGING — demo/simulator data only, client production locked out${developerExpiresAt ? ` · access expires ${new Date(developerExpiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}.`
              : "DEMO MODE — Sample Petrol Pump data (not real). Clear it and enter your real pump data."}</span>
            {(accountToken || adminToken)
              ? <button className="rounded-full bg-white px-3 py-0.5 font-bold text-orange-600" onClick={requestClear}>{developer ? "Clear staging data" : "Clear demo & start real"}</button>
              : <span className="rounded-full bg-white/20 px-3 py-0.5 font-bold">Login as Owner/Admin to clear demo</span>}
          </div>
        )}
      </header>

      <div className="mx-auto flex max-w-[1500px]">
        {/* sidebar */}
        <aside className={`no-print fixed inset-y-0 left-0 z-40 w-72 overflow-y-auto pb-safe transition-transform lg:sticky lg:top-[104px] lg:z-10 lg:h-[calc(100vh-104px)] lg:translate-x-0 ${sidebar ? "translate-x-0" : "-translate-x-full"}${isDashboard ? " pp-liquid-glass" : ""}`} style={isDashboard ? undefined : { background: "var(--navy)" }}>
          <div className="flex items-center justify-between px-3 pb-1 pt-3 text-white">
            <PumpPowerBrand onHome={() => goInner("dashboard")} subtitle="All 60 modules · 240 tools" logoSize={34} wordmarkClassName="text-[19px]" />
            <button aria-label="Close menu" onClick={() => setSidebar(false)} className="rounded-lg bg-white/10 p-1.5 lg:hidden"><X size={18} /></button>
          </div>
          <nav aria-label="Modules" className="px-2 pb-6">
            <button onClick={() => goInner("live")} aria-current={activeId === "live" ? "page" : undefined}
              className={`mt-2 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "live" ? "bg-orange-500 text-white" : "bg-white/10 text-green-300 hover:bg-white/15"}`}>
              <Activity size={16} className="shrink-0" /><span className="flex-1">Live Forecourt</span>
              <span className="rounded-full bg-white/15 px-1.5 text-[10px]">TANKS·DU</span>
            </button>
            <button onClick={() => goInner("integrations")} aria-current={activeId === "integrations" ? "page" : undefined}
              className={`mt-2 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "integrations" ? "bg-orange-500 text-white" : "bg-white/10 text-orange-300 hover:bg-white/15"}`}>
              <Cable size={16} className="shrink-0" /><span className="flex-1">Hardware &amp; Integrations</span>
              <span className="rounded-full bg-white/15 px-1.5 text-[10px]">GVR·Orpak·UPI</span>
            </button>
            <button onClick={() => goInner("tally")} aria-current={activeId === "tally" ? "page" : undefined}
              className={`mt-1.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "tally" ? "bg-orange-500 text-white" : "bg-white/10 text-emerald-300 hover:bg-white/15"}`}>
              <BookOpen size={16} className="shrink-0" /><span className="flex-1">Tally Export &amp; Auto-Sync</span>
              <span className="rounded-full bg-white/15 px-1.5 text-[10px]">XML·Excel</span>
            </button>
            <button onClick={() => goInner("install")} aria-current={activeId === "install" ? "page" : undefined}
              className={`mt-1.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "install" ? "bg-orange-500 text-white" : "bg-white/10 text-blue-100 hover:bg-white/15"}`}>
              <Download size={16} className="shrink-0" /><span className="flex-1">Install App / ऐप इंस्टॉल</span>
            </button>
            <button onClick={() => goInner("onboarding")} aria-current={activeId === "onboarding" ? "page" : undefined}
              className={`mt-1.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "onboarding" ? "bg-orange-500 text-white" : "bg-white/10 text-blue-100 hover:bg-white/15"}`}>
              <Rocket size={16} className="shrink-0" /><span className="flex-1">Setup Wizard / Onboarding</span>
            </button>
            <button onClick={() => goInner("delivery")} aria-current={activeId === "delivery" ? "page" : undefined}
              className={`mt-1.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-[13.5px] font-bold ${activeId === "delivery" ? "bg-orange-500 text-white" : "bg-white/10 text-blue-100 hover:bg-white/15"}`}>
              <CircleHelp size={16} className="shrink-0" /><span className="flex-1">QA, Licensing &amp; Delivery</span>
            </button>
            {Object.values(G).map((group) => (
              <div key={group} className="mt-3">
                <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-blue-300/80">{group}</p>
                {MODULES.filter((m) => m.group === group).map((m) => {
                  const Icon = m.icon; const count = m.id === "notifications" ? unreadCount : byModule(m.id).length;
                  return (
                    <button key={m.id} onClick={() => go(m.id)} aria-current={activeId === m.id ? "page" : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] ${activeId === m.id ? "bg-orange-500 font-bold text-white" : "text-blue-100 hover:bg-white/10"}`}>
                      <Icon size={16} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{String(m.n).padStart(2, "0")} · {lang === "hi" ? m.hindi : m.name}{!canReadModule(m.id) ? " 🔒" : ""}</span>
                      {count > 0 && <span className={`rounded-full px-1.5 text-[10px] font-bold ${activeId === m.id ? "bg-white/25" : "bg-white/10 text-blue-200"}`}>{count}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="mt-4 flex gap-2 px-1">
              <button onClick={() => setLang(lang === "en" ? "hi" : "en")} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/10 px-2 py-2.5 text-[13px] font-bold text-blue-100"><Languages size={15} />{lang === "en" ? "हिंदी" : "English"}</button>
              <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/10 px-2 py-2.5 text-[13px] font-bold text-blue-100">{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}{theme === "dark" ? "Light" : "Dark"}</button>
            </div>
            {!isAdmin && <button onClick={() => { setSidebar(false); setShowAdmin(true); }} className="mt-4 flex w-full items-center gap-2.5 rounded-lg bg-white/10 px-2.5 py-2.5 text-left text-[13.5px] font-bold text-orange-300">
              <UserCog size={16} /> Admin Panel (login)
            </button>}
            {isAdmin && <p className="mt-4 px-2 text-[11px] font-bold uppercase tracking-wider text-green-300">Admin mode ON — all modules visible</p>}
          </nav>
        </aside>
        {sidebar && <button aria-label="Close menu overlay" className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setSidebar(false)} />}

        <main className="min-w-0 flex-1 px-3 pb-24 pt-3 sm:px-5">
          <UpdateBanner />
          {notice && <div role="status" className="no-print mb-3 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-semibold text-white">{notice}</div>}
          {(() => {
            const schedule = settings["backupSchedule"] ?? "off";
            const last = settings["lastBackupAt"] ? new Date(settings["lastBackupAt"]).getTime() : 0;
            const dueMs = schedule === "daily" ? 864e5 : schedule === "weekly" ? 7 * 864e5 : 0;
            const backupDue = dueMs > 0 && Date.now() - last >= dueMs && businessRecords.length > 0;
            if (!backupDue) return null;
            return (
              <div role="alert" className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                <span className="flex-1">Scheduled {schedule} backup is due{last ? ` (last: ${new Date(last).toLocaleString("en-IN")})` : " (no backup recorded yet)"}. One tap downloads the full backup file.</span>
                <button className="rounded-full bg-orange-500 px-4 py-1.5 font-bold text-white" onClick={() => {
                  download(`pumppower-backup-${todayStr()}.json`, JSON.stringify({ app: "Pump Power", exportedAt: new Date().toISOString(), records: businessRecords }, null, 2), "application/json");
                  settingMut.mutate({ key: "lastBackupAt", value: new Date().toISOString() });
                  flash("Scheduled backup downloaded ✓");
                }}>Backup now</button>
                <button className="rounded-full bg-white px-4 py-1.5 font-bold" onClick={() => go("backup")}>Backup settings</button>
              </div>
            );
          })()}
          {state.isPending && <p className="py-16 text-center text-[var(--dim)]">Loading Pump Power…</p>}
          {state.isError && (
            <div className="rounded-2xl bg-[var(--surface)] p-6 text-center">
              <p className="font-bold">Could not load data{online ? "" : " (you are offline)"}.</p>
              <button className="mt-3 rounded-full bg-orange-500 px-5 py-2 font-bold text-white" onClick={() => state.refetch()}>Retry</button>
            </div>
          )}
          {state.data?.authRequired && !["delivery", "install"].includes(activeId) && (
            <div className="mx-auto max-w-md rounded-3xl bg-[var(--surface)] px-5 py-5 text-center shadow-sm sm:p-8">
              <NozzleLogo size={50} className="mx-auto" />
              <p className="mt-1"><PumpPowerWordmark className="text-[27px]" /></p>
              <h1 className="font-cond mt-1 text-2xl font-bold">Login required</h1>
              <p className="mt-2 text-sm text-[var(--dim)]">This pump is protected by owner/employee accounts. Business records are not loaded until you log in with your account (role permissions apply) or the separate Admin login. Developer staging login (QA, Licensing &amp; Delivery) loads demo/simulator data only.</p>
              {!state.data.hasAccounts && (
                <p className="mx-auto mt-3 max-w-md rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-900">
                  First-time setup: the Space owner opens <b>Account login → Register</b> to create the first Owner account
                  (unauthorized registration is blocked server-side), or uses <b>Admin login</b> for first-time admin setup.
                  After login, clear the labelled demo data from the banner and enter real pump data.
                </p>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button onClick={() => setShowAccount(true)} className="rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Account login</button>
                <button onClick={() => setShowAdmin(true)} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Admin login</button>
              </div>
            </div>
          )}
          {state.data && !state.data.hasAccounts && !state.data.authRequired && (
            <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-900">
              <span className="flex-1">No owner account yet — register the owner account to lock this pump behind login + role permissions before client handover.</span>
              <button onClick={() => setShowAccount(true)} className="rounded-full bg-[var(--navy)] px-4 py-1.5 font-bold text-white">Register owner</button>
              <button onClick={() => goInner("onboarding")} className="rounded-full bg-orange-500 px-4 py-1.5 font-bold text-white">Setup Wizard</button>
            </div>
          )}
          {state.data && !state.data.authRequired && activeId === "dashboard" && (
            <><button onClick={() => goInner("integrations")} className="pp-dash-card no-print mb-3 flex w-full flex-wrap items-center gap-2 rounded-2xl bg-[var(--surface)] px-4 py-3 text-left shadow-sm">
              <Cable size={18} className="text-orange-500" />
              <span className="flex-1 text-sm"><b>Hardware &amp; Integrations:</b>{" "}
                {records.some((r) => r.module === "devices" && r.environment === "production" && String(r.data["code"] ?? "") === "ORPAK-01" && r.status === "Online" && Date.now() - new Date(String(r.data["lastSeen"] ?? 0)).getTime() < 5 * 60000)
                  && records.some((r) => ["sales", "dip", "nozzlestatus"].includes(r.module) && r.environment === "production" && String(r.data["source"] ?? "") === "orpak" && Date.now() - new Date(String(r.data["completedAt"] ?? r.data["observedAt"] ?? r.updated_at)).getTime() < 15 * 60000)
                  ? "LIVE — verified Orpak heartbeat and genuine event received"
                  : "ANANT FUEL CENTRE (IOCL 232702) · GVR SIDSMU2T11C2M00 · Orpak 7.56.6.3.1001292 — NOT CONNECTED / NOT LIVE, vendor authorization/API pending; manual mode + isolated simulators. Open for independent service status."}
                {records.some((r) => r.environment === "simulator") ? ` ${records.filter((r) => r.environment === "simulator").length} isolated simulator record(s) present.` : ""}
              </span>
              <ChevronRight size={16} className="text-[var(--dim)]" />
            </button>
            <Dashboard dash={dash} period={period} setPeriod={setPeriod} pumpName={pumpName} demo={demo} go={go}
              alerts={alertsWithUnread} records={businessRecords} settings={settings} online={online}
              onRefresh={() => { void state.refetch(); }} refreshing={state.isFetching}
              lang={lang} onSeed={() => seedMut.mutate(true)} empty={businessRecords.length === 0} /></>
          )}
          {state.data && !state.data.authRequired && activeId === "live" && (
            <LiveForecourt records={records} settings={settings} demo={demo} pumpName={pumpName}
              online={online} go={go} onRefresh={() => { void state.refetch(); }}
              refreshing={state.isFetching} standalone />
          )}
          {state.data && !state.data.authRequired && activeId === "integrations" && (
            <Integrations records={records} settings={settings} adminToken={adminToken} sessionToken={accountToken} isAdmin={isAdmin || accountRole === "Owner" || developer}
              adminConfigured={adminConfigured} flash={flash} invalidate={invalidate} go={go}
              pumpName={pumpName} demo={demo} openAdmin={() => setShowAdmin(true)} />
          )}
          {state.data && !state.data.authRequired && activeId === "tally" && (
            <TallyPanel records={businessRecords} settings={settings} adminToken={adminToken} sessionToken={accountToken} isAdmin={isAdmin}
              flash={flash} invalidate={invalidate} go={go} pumpName={pumpName} demo={demo} openAdmin={() => setShowAdmin(true)} />
          )}
          {state.data && activeId === "install" && (
            <InstallPanel lang={lang} pumpName={pumpName} flash={flash} />
          )}
          {state.data && !state.data.authRequired && activeId === "onboarding" && (
            <Onboarding records={businessRecords} settings={settings} adminToken={adminToken} sessionToken={accountToken} flash={flash}
              invalidate={invalidate} go={go} demo={demo} onClearDemo={requestClear}
              onAccount={(token, user) => { setAccountToken(token); setAccountUser(user); }} />
          )}
          {state.data && activeId === "delivery" && (
            <DeliveryPanel modules={MODULES} records={records} settings={settings} adminToken={adminToken} sessionToken={accountToken} isAdmin={isAdmin || accountRole === "Owner" || developer || Boolean(state.data?.isSpaceOwner)}
              flash={flash} invalidate={invalidate} go={go} openAdmin={() => setShowAdmin(true)} />
          )}
          {state.data && !state.data.authRequired && activeId !== "dashboard" && !["live", "integrations", "onboarding", "delivery", "tally", "install"].includes(activeId) && !canReadModule(activeId) && (
            <div className="mx-auto max-w-md rounded-3xl bg-[var(--surface)] p-8 text-center shadow-sm">
              <UserCog size={40} className="mx-auto text-orange-500" />
              <h1 className="font-cond mt-2 text-2xl font-bold">Access restricted for your role</h1>
              <p className="mt-1 text-sm text-[var(--dim)]">Role {accountRole || "—"} cannot read this module. The server enforces the same permission on records, search, reports and exports.</p>
              <button onClick={() => setShowAdmin(true)} className="mt-4 rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Admin login</button>
            </div>
          )}
          {state.data && !state.data.authRequired && activeId !== "dashboard" && !["live", "integrations", "onboarding", "delivery", "tally", "install"].includes(activeId) && canReadModule(activeId) && (
            <ModuleView key={active.id} mod={active} records={businessRecords} all={businessRecords} lang={lang} go={go}
              canWrite={canWriteModule(active.id)} role={accountRole}
              onSave={async (p) => { try { await saveMut.mutateAsync(p); return true; } catch { return false; } }} saving={saveMut.isPending}
              onDelete={(r) => delMut.mutate(r)} onReverse={(r) => reverseMut.mutate(r)} flash={flash}
              onAccountPanel={() => setShowAccount(true)}
              accountToken={accountToken} adminToken={adminToken}
              settings={settings} onSetting={(k, v) => settingMut.mutate({ key: k, value: v })}
              online={online} queueCount={queueCount} onSync={syncQueue}
              onSeed={() => seedMut.mutate(true)} onClear={requestClear}
              pumpName={pumpName} alerts={alertsWithUnread} storedNotifications={storedNotifications} justSeenKeys={justSeenKeys} dash={dash} invalidate={invalidate} />
          )}
        </main>
      </div>

      {showAccount && (
        <AccountPanel token={accountToken} user={accountUser} adminToken={adminToken} isAdmin={isAdmin}
          onClose={() => setShowAccount(false)} flash={flash} invalidate={invalidate}
          onLogin={(token, user, remember) => {
            setAccountToken(token); setAccountUser(user);
            const store = remember ? localStorage : sessionStorage;
            store.setItem("pp-account-token", token); store.setItem("pp-account-user", user);
          }}
          onLogout={() => {
            void endOfflineSessionIfToken(accountToken);
            setAccountToken(""); setAccountUser(""); setQueueCount(0);
            localStorage.removeItem("pp-account-token"); localStorage.removeItem("pp-account-user");
            sessionStorage.removeItem("pp-account-token"); sessionStorage.removeItem("pp-account-user");
          }} />
      )}
      {showAdmin && (
        <AdminPanel configured={adminConfigured} isAdmin={isAdmin} token={adminToken} go={(id) => { setShowAdmin(false); goInner(id); }}
          onClose={() => setShowAdmin(false)} flash={flash}
          onLogin={(token) => { setAdminToken(token); sessionStorage.setItem("pp-admin-token", token); }}
          onLogout={() => { void endOfflineSessionIfToken(adminToken); setAdminToken(""); sessionStorage.removeItem("pp-admin-token"); setQueueCount(0); setActiveId("dashboard"); }}
          invalidate={invalidate} />
      )}
      {/* Ctrl+K palette */}
      {palette && (
        <div className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-16" role="dialog" aria-label="Universal search">
          <div className="w-full max-w-xl overflow-hidden rounded-2xl bg-[var(--surface)] shadow-2xl">
            <div className="flex items-center gap-2 border-b border-[var(--border)] px-4">
              <Search size={18} className="text-[var(--dim)]" />
              <input autoFocus aria-label="Search modules, tools and records" value={paletteQ} onChange={(e) => setPaletteQ(e.target.value)}
                placeholder="Search 60 modules, 240 tools, customers, slips…" className="w-full bg-transparent py-3.5 outline-none" />
              <button aria-label="Close search" onClick={() => setPalette(false)}><X size={18} /></button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto p-2">
              {[["tally", "Tally Export & Auto-Sync", "Tally XML vouchers · Excel template · ledger mapping · sync queue", BookOpen],
                ["install", "Install App / ऐप इंस्टॉल", "Add to Home Screen · Android · iPhone · Windows · Mac", Download],
                ["live", "Live Forecourt", "Animated tanks · DU/nozzle cards · day sale", Activity],
                ["integrations", "Hardware & Integrations", "GVR · Orpak read-only · UPI QR · gateway", Cable]]
                .filter(([id, name, sub]) => { const q = paletteQ.trim().toLowerCase(); return !q || `${id} ${name} ${sub}`.toLowerCase().includes(q); })
                .map(([id, name, sub, Icon]) => (
                <button key={id as string} onClick={() => goInner(id as string)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--surface2)]">
                  {(() => { const I = Icon as LucideIcon; return <I size={18} className="text-orange-500" />; })()}
                  <span className="flex-1"><span className="block font-semibold">{name as string}</span><span className="block text-xs text-[var(--dim)]">{sub as string}</span></span>
                  <ChevronRight size={16} className="text-[var(--dim)]" />
                </button> ))}
              {paletteResults.mods.map((m) => { const Icon = m.icon; return (
                <button key={m.id} onClick={() => go(m.id)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--surface2)]">
                  <Icon size={18} className="text-orange-500" />
                  <span className="flex-1"><span className="block font-semibold">{m.name}</span><span className="block text-xs text-[var(--dim)]">{m.tools.join(" · ")}</span></span>
                  <ChevronRight size={16} className="text-[var(--dim)]" />
                </button> ); })}
              {paletteResults.recs.map((r) => (
                <button key={r.id} onClick={() => go(r.module)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--surface2)]">
                  <FileText size={18} className="text-[var(--dim)]" />
                  <span className="flex-1"><span className="block font-semibold">{r.title}</span><span className="block text-xs text-[var(--dim)]">{MODULES.find((m) => m.id === r.module)?.name} · {r.date} · {inr(r.amount)}</span></span>
                </button>
              ))}
              {!paletteResults.mods.length && !paletteResults.recs.length && <p className="p-4 text-center text-[var(--dim)]">No match found.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


// ---------------- Dashboard ----------------
type Dash = {
  litres: number; saleValue: number; margin: number; marginKnown: boolean; costLitres: number; expenses: number; cashVar: number;
  creditOut: number; tankStock: number; tankerShort: number; overLimit: number;
  tanksToOrder: number; licDue: number; upiUnmatched: number;
  byProduct: Map<string, { litres: number; value: number }>;
  days: [string, Map<string, number>][]; meterCount: number;
};
const PRODUCT_COLORS: Record<string, string> = { "Petrol (MS)": "#f97316", "Diesel (HSD)": "#0a1f44", "Power Petrol": "#15803d", "CNG": "#0ea5e9" };
const colorFor = (p: string, i: number) => PRODUCT_COLORS[p] ?? ["#f97316", "#0a1f44", "#15803d", "#7c3aed", "#0ea5e9"][i % 5]!;

function Dashboard(props: { dash: Dash; period: number; setPeriod: (n: number) => void; pumpName: string; demo: boolean; go: (id: string) => void; alerts: { key: string; text: string; module: string; tone: string; unread: boolean }[]; records: Rec[]; settings: Record<string, string>; online: boolean; onRefresh: () => void; refreshing: boolean; lang: string; onSeed: () => void; empty: boolean }) {
  const { dash, go } = props;
  const products = [...dash.byProduct.entries()];
  const maxDay = Math.max(1, ...dash.days.map(([, m]) => [...m.values()].reduce((a, b) => a + b, 0)));
  const totalValue = Math.max(1, products.reduce((s, [, v]) => s + v.value, 0));
  let acc = 0;
  const donut = products.map(([name, v], i) => {
    const frac = v.value / totalValue; const start = acc; acc += frac;
    return { name, frac, start, color: colorFor(name, i), value: v.value, litres: v.litres };
  });
  const R = 70, C = 2 * Math.PI * R;
  const kpis: { label: string; hindi: string; value: string; sub: string; tone: string; module: string }[] = [
    { label: "FUEL SOLD (LITRES)", hindi: "बिका ईंधन (लीटर)", value: num(dash.litres), sub: `${dash.meterCount} meter readings`, tone: "#f97316", module: "meter" },
    { label: "FUEL SALE VALUE", hindi: "बिक्री मूल्य", value: inr(dash.saleValue), sub: "Litres × price", tone: "#f97316", module: "sales" },
    { label: "NET MARGIN", hindi: "शुद्ध मार्जिन", value: dash.marginKnown ? inr(dash.margin) : "—", sub: dash.marginKnown ? `After expenses · cost known for ${num(dash.costLitres)} L` : "Enter cost ₹/L in meter reading to see real margin", tone: dash.margin >= 0 ? "#15803d" : "#dc2626", module: "profitloss" },
    { label: "EXPENSES", hindi: "खर्च", value: inr(dash.expenses), sub: "In selected period", tone: "#0a1f44", module: "expenses" },
    { label: "CASH SHORT / EXCESS", hindi: "नकद कम / ज़्यादा", value: (dash.cashVar < 0 ? "−" : "+") + inr(Math.abs(dash.cashVar)), sub: dash.cashVar < 0 ? "Cash short — check tally" : "Cash tallied / excess", tone: dash.cashVar < 0 ? "#dc2626" : "#15803d", module: "cashtally" },
    { label: "CREDIT OUTSTANDING", hindi: "उधार बकाया", value: inr(dash.creditOut), sub: "All parties", tone: "#dc2626", module: "outstanding" },
    { label: "FUEL IN TANKS (LITRES)", hindi: "टैंक में ईंधन", value: num(dash.tankStock), sub: "Current stock", tone: "#0a1f44", module: "tank" },
    { label: "TANKER SHORT / EXCESS", hindi: "टैंकर कमी", value: (dash.tankerShort > 0 ? "−" : "") + num(dash.tankerShort), sub: "Litres short in period", tone: dash.tankerShort > 0 ? "#dc2626" : "#15803d", module: "tanker" },
  ];
  const chips = [
    { n: dash.overLimit, label: "Parties over limit", sub: "Credit limit check", module: "creditlimit" },
    { n: dash.tanksToOrder, label: "Tanks to order", sub: "Fuel order planning", module: "ordering" },
    { n: dash.licDue, label: "Licences due", sub: "Licence dates", module: "licenses" },
    { n: dash.upiUnmatched, label: "UPI entries to match", sub: "UPI & QR collection", module: "upi" },
  ];
  const recent = [...props.records].filter((r) => r.module !== "audit").slice(-8).reverse();

  if (props.empty) return (
    <div className="pp-dashboard-body space-y-3">
      <LiveForecourt records={props.records} settings={props.settings} demo={props.demo} pumpName={props.pumpName}
        online={props.online} go={go} onRefresh={props.onRefresh} refreshing={props.refreshing} />
    <div className="pp-dash-card mx-auto max-w-xl rounded-3xl bg-[var(--surface)] p-8 text-center shadow-sm">
      <NozzleLogo size={64} className="mx-auto" />
      <h1 className="mt-2 text-2xl font-bold">Welcome to <PumpPowerWordmark className="text-[32px]" /></h1>
      <p className="mt-2 text-[var(--dim)]">No data yet. Load the clearly-labelled Sample Petrol Pump demo to see all 60 modules working, or start entering your real pump data from Meter Reading.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button onClick={props.onSeed} className="rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Load demo data</button>
        <button onClick={() => go("branch")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Add my petrol pump</button>
        <button onClick={() => go("meter")} className="rounded-full border border-[var(--border)] px-5 py-2.5 font-bold">Enter meter reading</button>
      </div>
    </div>
    </div>
  );

  return (
    <div className="pp-dashboard-body">
      <section className="pp-sunset-hero relative overflow-hidden rounded-3xl text-white shadow-sm">
        <div aria-hidden="true" className="pp-sunset-sun" />
        <div className="relative z-10 flex flex-wrap items-center gap-3 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-cond text-2xl font-bold leading-tight sm:text-3xl">{props.pumpName}</h1>
            <p className="mt-1 text-sm text-blue-200">Master Dashboard · {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}{props.demo ? " · DEMO" : ""}</p>
          </div>
          <label className="text-sm">Period
            <select aria-label="Dashboard period" value={props.period} onChange={(e) => props.setPeriod(Number(e.target.value))} className="ml-2 rounded-full bg-white px-3 py-2 font-semibold text-slate-900">
              <option value={1}>Today</option><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option>
              <option value={30}>This month (30d)</option><option value={3650}>All time</option>
            </select>
          </label>
          {[["meter", "+ Meter Reading"], ["cashtally", "+ Cash Tally"], ["creditslips", "+ Credit Slip"], ["expenses", "+ Expense"]].map(([id, label]) => (
            <button key={id} onClick={() => go(id!)} className={`rounded-full px-4 py-2 text-sm font-bold ${id === "meter" ? "pp-glass-btn-primary bg-orange-500 text-white" : "pp-glass-btn bg-white text-slate-900"}`}>{label}</button>
          ))}
        </div>
      </section>

      <div className="mt-3">
        <LiveForecourt records={props.records} settings={props.settings} demo={props.demo} pumpName={props.pumpName}
          online={props.online} go={go} onRefresh={props.onRefresh} refreshing={props.refreshing} />
      </div>

      <section aria-label="Key figures" className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {kpis.map((k) => (
          <button key={k.label} onClick={() => go(k.module)} className="rounded-2xl bg-[var(--surface)] p-4 text-left shadow-sm transition hover:shadow">
            <p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">{props.lang === "hi" ? k.hindi : k.label}</p>
            <p className="font-cond mt-1 whitespace-nowrap text-[25px] font-bold leading-none sm:text-[34px]" style={{ color: k.tone }}>{k.value}</p>
            <p className="mt-1 text-xs text-[var(--dim)]">{k.sub}</p>
          </button>
        ))}
      </section>

      <section className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Action alerts">
        {chips.map((c) => (
          <button key={c.label} onClick={() => go(c.module)} className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] p-3.5 text-left shadow-sm">
            <span className={`font-cond rounded-xl px-3 py-1.5 text-2xl font-bold ${c.n > 0 ? "bg-orange-100 text-orange-700" : "bg-green-100 text-green-700"}`}>{c.n}</span>
            <span><span className="block text-sm font-bold leading-tight">{c.label}</span><span className="block text-xs text-[var(--dim)]">{c.sub}</span></span>
          </button>
        ))}
      </section>

      <section className="mt-3 grid gap-3 xl:grid-cols-3">
        <div className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Daily Litres by Product</h2>
            <div className="flex gap-3 text-xs">{products.map(([name], i) => (
              <span key={name} className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colorFor(name, i) }} />{name}</span>))}
            </div>
          </div>
          {dash.days.length ? (
            <div className="mt-4 flex h-52 items-end gap-1.5" role="img" aria-label={`Bar chart of daily litres, last ${dash.days.length} days, peak ${num(maxDay)} litres`}>
              {dash.days.map(([date, m]) => {
                const total = [...m.values()].reduce((a, b) => a + b, 0);
                return (
                  <div key={date} className="group flex min-w-0 flex-1 flex-col items-center gap-1" title={`${date}: ${num(total)} L`}>
                    <span className="text-[10px] font-semibold text-[var(--dim)]">{num(total)}</span>
                    <div className="flex w-full max-w-10 flex-col-reverse overflow-hidden rounded-t-md" style={{ height: `${Math.max(4, (total / maxDay) * 160)}px` }}>
                      {products.map(([name], i) => { const v = m.get(name) ?? 0; return v ? <div key={name} style={{ height: `${(v / total) * 100}%`, background: colorFor(name, i) }} /> : null; })}
                    </div>
                    <span className="text-[10px] text-[var(--dim)]">{date.slice(8)}/{date.slice(5, 7)}</span>
                  </div>
                );
              })}
            </div>
          ) : <p className="py-10 text-center text-[var(--dim)]">No meter readings in this period. <button className="font-bold text-orange-600 underline" onClick={() => go("meter")}>Add meter reading</button></p>}
        </div>

        <div className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <h2 className="font-bold">Sale Share by Product</h2>
          <div className="mt-2 flex items-center gap-4">
            <svg width="170" height="170" viewBox="0 0 170 170" role="img" aria-label="Donut chart of sale share by product" className="shrink-0">
              <circle cx="85" cy="85" r={R} fill="none" stroke="var(--surface2)" strokeWidth="26" />
              {donut.map((d) => (
                <circle key={d.name} cx="85" cy="85" r={R} fill="none" stroke={d.color} strokeWidth="26"
                  strokeDasharray={`${Math.max(0, d.frac * C - 2)} ${C}`} strokeDashoffset={-d.start * C}
                  transform="rotate(-90 85 85)" />
              ))}
              <text x="85" y="82" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--text)">{num(dash.litres)} L</text>
              <text x="85" y="100" textAnchor="middle" fontSize="11" fill="var(--dim)">total sold</text>
            </svg>
            <ul className="min-w-0 flex-1 space-y-2 text-sm">
              {donut.map((d) => (
                <li key={d.name}><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: d.color }} />
                  <b>{d.name}</b><br /><span className="text-[var(--dim)]">{num(d.litres)} L · {inr(d.value)} · {(d.frac * 100).toFixed(1)}%</span></li>
              ))}
              {!donut.length && <li className="text-[var(--dim)]">No sales yet in period.</li>}
            </ul>
          </div>
        </div>
      </section>

      <section className="mt-3 grid gap-3 xl:grid-cols-2">
        <div className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <h2 className="font-bold">Alerts</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {props.alerts.slice(0, 6).map((a) => (
              <li key={a.key}><button onClick={() => go(a.module)} className="w-full rounded-lg bg-[var(--surface2)] px-3 py-2 text-left">
                <span className={a.tone === "red" ? "font-bold text-red-600" : "font-bold text-amber-600"}>●</span> {a.text}
                {a.unread && <span className="ml-2 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">New</span>}</button></li>
            ))}
            {!props.alerts.length && <li className="text-[var(--dim)]">All clear — no alerts.</li>}
          </ul>
        </div>
        <div className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <h2 className="font-bold">Recent Activity</h2>
          <ul className="mt-2 space-y-1.5 text-sm">
            {recent.map((r) => (
              <li key={r.id}><button onClick={() => go(r.module)} className="flex w-full justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--surface2)]">
                <span className="min-w-0 truncate">{r.title}</span><span className="shrink-0 text-[var(--dim)]">{r.date}</span></button></li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

// ---------------- Module view (all 60 modules: add/edit/list/search/export) ----------------
interface SavePayload { id?: number; version?: number; idempotencyKey?: string; originalId?: number; environment?: "production" | "simulator" | "demo"; branchId?: string; module: string; title: string; date: string; amount: number; qty: number; status: string; party: string; product: string; data: Record<string, string | number>; }

function ModuleView(props: {
  mod: Mod; records: Rec[]; all: Rec[]; lang: string; go: (id: string) => void;
  onSave: (p: SavePayload) => Promise<boolean>; saving: boolean; onDelete: (r: Rec) => void; onReverse: (r: Rec) => void;
  canWrite: boolean; role: string; onAccountPanel: () => void; accountToken: string; adminToken: string;
  flash: (m: string) => void; settings: Record<string, string>;
  onSetting: (k: string, v: string) => void; online: boolean; queueCount: number;
  onSync: () => void; onSeed: () => void; onClear: () => void; pumpName: string;
  alerts: { key: string; text: string; module: string; tone: string; unread: boolean }[];
  storedNotifications: { key: string; id: number; title: string; date: string; unread: boolean }[];
  justSeenKeys: string[]; dash: Dash; invalidate: () => void;
}) {
  const { mod } = props;
  const rows = props.records.filter((r) => r.module === mod.id);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState("");
  const [showPrint, setShowPrint] = useState(false);
  const [activeTool, setActiveTool] = useState("");
  const [visibleCount, setVisibleCount] = useState(200);
  const [history, setHistory] = useState<{ title: string; versions: { version: number; action: string; actor: string; created_at: string }[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = rows.filter((r) =>
    (!q || `${r.title} ${r.party} ${r.product} ${r.status} ${JSON.stringify(r.data)}`.toLowerCase().includes(q.toLowerCase())) &&
    (!statusFilter || r.status === statusFilter));
  const totalAmount = filtered.reduce((s, r) => s + r.amount, 0);
  const totalQty = filtered.reduce((s, r) => s + r.qty, 0);
  const fields = [...PRESET_FIELDS[mod.preset], ...(MODULE_FIELDS[mod.id] ?? [])]
    .filter((f, i, arr) => arr.findIndex((x) => x.key === f.key) === i);

  const startAdd = () => {
    if (!props.canWrite) { props.flash(`Role ${props.role || "—"} is read-only for ${mod.name}.`); return; }
    setDraft({ ...emptyDraft(), idempotencyKey: crypto.randomUUID(), originalData: {} });
    setFormError("");
  };
  const startEdit = (r: Rec) => {
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.data)) data[k] = String(v);
    setDraft({ id: r.id, version: r.version, originalData: { ...r.data }, title: r.title, date: r.date || todayStr(), amount: String(r.amount || ""), qty: String(r.qty || ""), status: r.status || "Active", party: r.party, product: r.product, data });
    setFormError("");
  };

  // live calculations inside the form
  const calc = useMemo(() => {
    if (!draft) return null;
    const d = (k: string) => Number(draft.data[k] ?? 0) || 0;
    if (mod.id === "meter") {
      const litres = d("closing") - d("opening") - d("testing");
      return { label: `Litres sold = closing − opening − testing = ${num(Math.max(0, litres))} L · Sale value = ${inr(Math.max(0, litres) * d("price"))}`, qty: Math.max(0, litres), amount: Math.round(Math.max(0, litres) * d("price")), extra: {} as Record<string, number> };
    }
    if (mod.id === "cashtally") {
      const actual = d("n500") * 500 + d("n200") * 200 + d("n100") * 100 + d("n50") * 50 + d("n20") * 20 + d("n10") * 10 + d("coins");
      const variance = actual - d("expected");
      return { label: `Counted cash = ${inr(actual)} · Variance = ${variance < 0 ? "SHORT " + inr(Math.abs(variance)) : variance > 0 ? "EXCESS " + inr(variance) : "TALLIED ✓"}`, qty: 0, amount: variance, extra: { actual } };
    }
    if (mod.id === "tanker" || mod.id === "intake") {
      const short = d("ordered") - d("received");
      return { label: `Shortage = ordered − received = ${num(short)} L${short > 0 ? " (claim from supplier)" : short < 0 ? " (excess)" : " ✓"}`, qty: mod.id === "tanker" ? short : d("received"), amount: Number(draft.amount) || 0, extra: {} };
    }
    if (mod.id === "dip") {
      const dipLitres = d("capacity") > 0 && d("tankHeightCm") > 0 && d("dipCm") > 0
        ? Math.round(d("capacity") * Math.min(1, d("dipCm") / d("tankHeightCm"))) : 0;
      const physical = d("physical") || dipLitres;
      const variance = physical - d("bookStock");
      return { label: `${dipLitres ? `Dip→litre estimate (capacity × dip/height) = ${num(dipLitres)} L · ` : ""}Physical − book stock = ${num(variance)} L ${variance < 0 ? "(loss)" : variance > 0 ? "(gain)" : "✓"}`, qty: physical, amount: 0, extra: dipLitres ? { dipLitres } : {} };
    }
    if (mod.id === "stockrecon") {
      const expected = d("opening") + d("received") - d("dispensed");
      const variance = d("physical") - expected;
      return { label: `Expected closing = opening + received − dispensed = ${num(expected)} L · Gain/loss = ${num(variance)} L`, qty: variance, amount: 0, extra: { expected } };
    }
    if (mod.id === "payroll") {
      const gross = d("salary") || Number(draft.amount) || 0;
      const netPay = gross - d("deductions");
      return { label: `Net pay = gross ${inr(gross)} − deductions ${inr(d("deductions"))} = ${inr(netPay)}`, qty: 0, amount: gross, extra: { netPay } };
    }
    if (mod.id === "pos" || mod.id === "lubricants") {
      const qty = Number(draft.qty) || 0; const price = d("price") || Number(draft.amount) || 0;
      return { label: `Bill total = ${num(qty)} × ${inr(price)} = ${inr(qty * price)} (GST extra if applicable)`, qty, amount: Math.round(qty * price), extra: {} };
    }
    return null;
  }, [draft, mod.id]);

  const submit = () => {
    if (!draft) return;
    if (!draft.title.trim()) { setFormError("Title / name is required — please fill it."); return; }
    if (mod.id === "meter") {
      const opening = Number(draft.data["opening"] ?? 0); const closing = Number(draft.data["closing"] ?? 0);
      if (closing < opening) { setFormError("Closing meter is less than opening meter. Check the reading (or note a meter reset)."); return; }
    }
    const data: Record<string, string | number> = { ...(draft.originalData ?? {}) };
    for (const f of fields) {
      const v = draft.data[f.key];
      if (v === undefined || v === "") { delete data[f.key]; continue; }
      data[f.key] = f.type === "number" ? Number(v) || 0 : v;
    }
    if (draft.data["correctionReason"]) data["correctionReason"] = draft.data["correctionReason"];
    if (calc) for (const [k, v] of Object.entries(calc.extra)) data[k] = v;
    void props.onSave({
      id: draft.id, version: draft.version, idempotencyKey: draft.id ? undefined : draft.idempotencyKey,
      module: mod.id, title: draft.title.trim(), date: draft.date,
      amount: calc && ["meter", "cashtally", "pos"].includes(mod.id) ? calc.amount : Number(draft.amount) || 0,
      qty: calc && ["meter", "tanker", "intake", "dip", "stockrecon"].includes(mod.id) ? calc.qty : Number(draft.qty) || 0,
      status: draft.status, party: draft.party.trim(), product: draft.product.trim(), data,
    }).then((ok) => {
      // Keep the filled form open on failure so no entry is lost.
      if (ok) { setDraft(null); setFormError(""); }
      else setFormError("Save failed — your entries are kept above. Fix the issue shown in the message and Save again.");
    });
  };

  const exportCsv = (all = false) => {
    download(`pumppower-${all ? "all-data" : mod.id}-${todayStr()}.csv`, recordsCsv(all ? props.all : filtered));
    props.flash("CSV exported — opens in Excel ✓");
  };
  const printHtml = () => {
    const body = filtered.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.title)}</td><td>${esc(r.party)}</td><td>${esc(r.product)}</td><td style="text-align:right">${num(r.qty)}</td><td style="text-align:right">${inr(r.amount)}</td><td>${esc(r.status)}</td></tr>`).join("");
    download(`pumppower-${mod.id}-report-${todayStr()}.html`,
      `<!doctype html><html><head><meta charset="utf-8"><title>${mod.name} — ${props.pumpName}</title><style>body{font-family:Arial}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px}th{background:#0a1f44;color:#fff}</style></head><body><h2>${esc(props.pumpName)}</h2><h3>${esc(mod.name)} report · ${todayStr()}</h3><table><tr><th>Date</th><th>Title</th><th>Party</th><th>Product</th><th>Qty</th><th>Amount</th><th>Status</th></tr>${body}</table><p><b>Total qty:</b> ${num(totalQty)} · <b>Total amount:</b> ${inr(totalAmount)}</p><script>window.print()</script></body></html>`,
      "text/html;charset=utf-8");
    props.flash("Printable report downloaded — open it to print / save PDF");
  };

  const toolAction = (tool: string) => {
    setActiveTool(tool);
    const t = tool.toLowerCase();
    if (t.includes("print") || t.includes("payslip") || t.includes("label") || t.includes("invoice print")) { setShowPrint(true); printHtml(); }
    else if (t.includes("export") || t.includes("share")) exportCsv(mod.id === "export");
    else if (t.includes("import")) { if (mod.id === "import") fileRef.current?.click(); else props.go("import"); }
    else if (mod.id === "users") props.onAccountPanel();
    else if (t.includes("backup") || t.includes("restore")) props.go("backup");
    else {
      setQ(""); setStatusFilter("");
      props.flash(`${tool}: workspace opened below with live records, totals and actions.`);
    }
    setTimeout(() => document.getElementById("tool-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  const toolRows = (() => {
    if (!activeTool) return filtered;
    const t = activeTool.toLowerCase();
    if (t.includes("over-limit") || t.includes("over limit")) {
      const balances = new Map<string, number>();
      for (const s of props.all.filter((x) => x.module === "creditslips")) balances.set(s.party, (balances.get(s.party) ?? 0) + s.amount);
      return rows.filter((r) => dnum(r, "limit") > 0 && (balances.get(r.title) ?? balances.get(r.party) ?? 0) > dnum(r, "limit"));
    }
    if (t.includes("unmatched")) return rows.filter((r) => r.status.toLowerCase().includes("unmatched"));
    if (t.includes("low-stock") || t.includes("reorder")) return rows.filter((r) => (dnum(r, "capacity") > 0 && r.qty / dnum(r, "capacity") < 0.3) || (dnum(r, "reorder") > 0 && r.qty <= dnum(r, "reorder")));
    if (t.includes("expiry") || t.includes("due")) return rows.filter((r) => r.date && r.date <= new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10));
    if (t.includes("pending") || t.includes("approval") || t.includes("workflow")) return rows.filter((r) => ["Pending", "Open", "Scheduled", "Ordered", "Payable", "Due"].includes(r.status));
    if (t.includes("shortage") || t.includes("variance") || t.includes("discrepancy")) return rows.filter((r) => ["Short", "Shortage", "Variance"].includes(r.status) || dnum(r, "variance") !== 0);
    return filtered;
  })();
  const toolTotalAmount = toolRows.reduce((sum, r) => sum + r.amount, 0);
  const toolTotalQty = toolRows.reduce((sum, r) => sum + r.qty, 0);
  const listRows = activeTool
    ? toolRows.filter((r) => (!q || `${r.title} ${r.party} ${r.product} ${r.status} ${JSON.stringify(r.data)}`.toLowerCase().includes(q.toLowerCase())) && (!statusFilter || r.status === statusFilter))
    : filtered;

  const Icon = mod.icon;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-2xl bg-[var(--navy)] p-3 text-white"><Icon size={24} /></span>
        <div className="min-w-[210px] flex-1">
          <h1 className="font-cond text-[26px] font-bold leading-tight sm:text-3xl">{String(mod.n).padStart(2, "0")} · {props.lang === "hi" ? mod.hindi : mod.name}</h1>
          <p className="text-sm text-[var(--dim)]">{mod.group} · {rows.length} records · Total {inr(totalAmount)}{totalQty ? ` · Qty ${num(totalQty)}` : ""}</p>
        </div>
        <button onClick={startAdd} disabled={!props.canWrite} className="no-print flex items-center gap-1 rounded-full bg-orange-500 px-4 py-2.5 font-bold text-white disabled:opacity-50"><Plus size={17} /> {props.canWrite ? "Add / नई एंट्री" : `Read-only (${props.role || "role"})`}</button>
        <button onClick={() => exportCsv()} className="no-print flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-bold"><Download size={16} /> Excel/CSV</button>
        <button onClick={printHtml} className="no-print flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-bold"><Printer size={16} /> Print / PDF</button>
      </div>

      <div className="no-print mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="Module tools">
        {mod.tools.map((tool, i) => (
          <button key={tool} onClick={() => toolAction(tool)} className="rounded-xl bg-[var(--surface)] px-3 py-2.5 text-left text-sm font-semibold shadow-sm hover:ring-2 hover:ring-orange-400">
            <span className="mr-1.5 rounded bg-orange-100 px-1.5 text-[11px] font-bold text-orange-700">{(mod.n - 1) * 4 + i + 1}</span>{tool}
          </button>
        ))}
      </div>

      {activeTool && (
        <section id="tool-workspace" className="no-print mt-3 rounded-2xl border-2 border-orange-300 bg-[var(--surface)] p-4 shadow-sm" aria-label={`${activeTool} workspace`}>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="font-bold">{activeTool} — {mod.name}</h2>
              <p className="text-sm text-[var(--dim)]">
                Live workflow on authorized {mod.name} records: {toolRows.length} matching record(s),
                total {inr(toolTotalAmount)}{toolTotalQty ? ` · qty ${num(toolTotalQty)}` : ""}.
                Search/filter below, add or edit records, export or print. Server permissions, duplicate checks,
                version history and audit apply to every save.
              </p>
            </div>
            <button className="rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm font-bold" onClick={() => setActiveTool("")}>Close tool</button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="rounded-full bg-orange-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" disabled={!props.canWrite} onClick={startAdd}>Add record for this tool</button>
            <button className="rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white" onClick={() => {
              download(`pumppower-${mod.id}-${activeTool.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-${todayStr()}.csv`, recordsCsv(toolRows));
              props.flash(`${activeTool} CSV exported (${toolRows.length} records)`);
            }}>Export tool records</button>
            <button className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold" onClick={printHtml}>Print / PDF</button>
            <button className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold" onClick={() => document.getElementById("module-list")?.scrollIntoView({ behavior: "smooth" })}>View matching records</button>
          </div>
          <WorkflowPanel moduleId={mod.id} tool={activeTool} accountToken={props.accountToken} adminToken={props.adminToken} canWrite={props.canWrite} flash={props.flash} onDone={props.invalidate} />
          {toolRows.length > 0 && (
            <ul className="mt-3 grid gap-1.5 text-sm lg:grid-cols-2">
              {toolRows.slice(0, 6).map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
                  <span><b>{r.title}</b> <span className="text-[var(--dim)]">{r.date} · {r.status} · v{r.version}</span></span>
                  <span className="font-bold">{r.amount ? inr(r.amount) : r.qty ? num(r.qty) : "—"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <SpecialPanel {...props} rows={rows} fileRef={fileRef} />

      {draft && (
        <form className="no-print mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <h2 className="font-bold">{draft.id ? "Edit record" : `Add — ${mod.name}`}</h2>
          {formError && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{formError}</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-semibold">Title / Name *
              <input {...FIELDS.saveRecord.title} aria-label="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" placeholder="e.g. Petrol — Nozzle P1" /></label>
            <label className="text-sm font-semibold">Date
              <input aria-label="Date" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
            <label className="text-sm font-semibold">Status
              <select aria-label="Status" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5">
                {STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select></label>
            <label className="text-sm font-semibold">Party / Person / Shift
              <input {...FIELDS.saveRecord.party} aria-label="Party" value={draft.party} onChange={(e) => setDraft({ ...draft, party: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
            <label className="text-sm font-semibold">Product
              <input {...FIELDS.saveRecord.product} aria-label="Product" value={draft.product} onChange={(e) => setDraft({ ...draft, product: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" placeholder="Petrol (MS) / Diesel (HSD)" /></label>
            <label className="text-sm font-semibold">Quantity (litres / units)
              <input {...FIELDS.saveRecord.qty} aria-label="Quantity" type="number" step="any" value={draft.qty} onChange={(e) => setDraft({ ...draft, qty: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
            <label className="text-sm font-semibold">Amount ₹
              <input {...FIELDS.saveRecord.amount} aria-label="Amount in rupees" type="number" step="any" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
            {fields.map((f) => (
              <label key={f.key} className="text-sm font-semibold">{f.label}
                <input aria-label={f.label} type={f.type} step={f.type === "number" ? "any" : undefined}
                  value={draft.data[f.key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, data: { ...draft.data, [f.key]: e.target.value } })}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
            ))}
          </div>
          {draft.id && ["Completed", "Paid", "Settled", "Matched", "Posted", "Closed", "Synced", "Tallied", "Deposited"].includes(draft.status) && (
            <label className="mt-3 block text-sm font-semibold">Correction reason (finalized record — Owner only; otherwise use Reverse)
              <input aria-label="Correction reason" value={draft.data["correctionReason"] ?? ""}
                onChange={(e) => setDraft({ ...draft, data: { ...draft.data, correctionReason: e.target.value } })}
                className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5"
                placeholder="Why is this finalized record being corrected?" /></label>
          )}
          {calc && <p className="mt-3 rounded-xl bg-green-50 px-4 py-2.5 font-semibold text-green-800">{calc.label}</p>}
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={props.saving} className="flex items-center gap-1 rounded-full bg-orange-500 px-6 py-2.5 font-bold text-white disabled:opacity-60"><Save size={16} /> {props.saving ? "Saving…" : "Save"}</button>
            <button type="button" onClick={() => setDraft(null)} className="rounded-full border border-[var(--border)] px-6 py-2.5 font-bold">Cancel</button>
          </div>
        </form>
      )}

      <div id="module-list" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <div className="no-print flex flex-wrap gap-2">
          <label className="flex min-w-52 flex-1 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface2)] px-3">
            <Search size={16} className="text-[var(--dim)]" />
            <input aria-label={`Search ${mod.name}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${mod.name}…`} className="w-full bg-transparent py-2.5 outline-none" />
          </label>
          <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5 font-semibold">
            <option value="">All statuses</option>
            {[...new Set(rows.map((r) => r.status).filter(Boolean))].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        {listRows.length === 0 ? (
          <div className="py-12 text-center">
            <p className="font-bold">No records{rows.length ? " match your search" : " yet in this module"}.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">Tap “Add / नई एंट्री” to create the first entry — totals and dashboard update automatically.</p>
            <button onClick={startAdd} className="mt-4 rounded-full bg-orange-500 px-5 py-2.5 font-bold text-white">Add entry</button>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead><tr className="border-b border-[var(--border)] text-[var(--dim)]">
                <th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Title</th><th className="py-2 pr-2">Party</th>
                <th className="py-2 pr-2">Product</th><th className="py-2 pr-2 text-right">Qty</th><th className="py-2 pr-2 text-right">Amount</th>
                <th className="py-2 pr-2">Status</th><th className="no-print py-2">Actions</th></tr></thead>
              <tbody>
                {listRows.slice().reverse().slice(0, visibleCount).map((r) => (
                  <tr key={r.id} className="border-b border-[var(--border)]/60 align-top">
                    <td className="py-2.5 pr-2 whitespace-nowrap">{r.date || "—"}</td>
                    <td className="py-2.5 pr-2"><b>{r.title}</b>
                      {Object.keys(r.data).length > 0 && <span className="block text-xs text-[var(--dim)]">{Object.entries(r.data).slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(" · ")}</span>}
                      {mod.id === "meter" && <span className="block text-xs font-semibold text-green-700">{num(meterLitres(r))} L × {inr(dnum(r, "price"))} = {inr(meterLitres(r) * dnum(r, "price"))}</span>}
                      {mod.id === "cashtally" && <span className="block text-xs font-semibold">{dnum(r, "actual") - dnum(r, "expected") < 0 ? <span className="text-red-600">SHORT {inr(dnum(r, "expected") - dnum(r, "actual"))}</span> : <span className="text-green-700">Variance {inr(dnum(r, "actual") - dnum(r, "expected"))}</span>}</span>}
                    </td>
                    <td className="py-2.5 pr-2">{r.party || "—"}</td>
                    <td className="py-2.5 pr-2">{r.product || "—"}</td>
                    <td className="py-2.5 pr-2 text-right font-semibold">{r.qty ? num(r.qty) : "—"}</td>
                    <td className="py-2.5 pr-2 text-right font-semibold">{r.amount ? inr(r.amount) : "—"}</td>
                    <td className="py-2.5 pr-2"><span className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-bold">{r.status || "—"}</span></td>
                    <td className="no-print py-2.5 whitespace-nowrap">
                      <button aria-label={`Edit ${r.title}`} disabled={!props.canWrite} onClick={() => startEdit(r)} className="rounded-lg bg-[var(--surface2)] p-2 disabled:opacity-40"><Pencil size={15} /></button>{" "}
                      <button aria-label={`History of ${r.title}`} onClick={async () => {
                        try {
                          const h = await api.recordHistory({ id: r.id, sessionToken: props.accountToken || undefined, adminToken: props.adminToken || undefined });
                          setHistory({ title: r.title, versions: h.versions });
                        } catch (e) { props.flash(e instanceof Error ? e.message : "History unavailable"); }
                      }} className="rounded-lg bg-[var(--surface2)] p-2"><History size={15} /></button>{" "}
                      {r.status !== "Reversed" && r.status !== "Reversal" && r.environment !== "simulator" &&
                        (["Completed", "Paid", "Settled", "Matched", "Posted", "Closed", "Synced", "Tallied", "Deposited", "Received", "Approved", "Filed"].includes(r.status) ||
                         ["upi", "bank", "tallyqueue", "intake"].includes(mod.id)) && (
                        <button aria-label={`Reverse ${r.title}`} onClick={() => props.onReverse(r)} className="rounded-lg bg-amber-100 px-2 py-2 text-xs font-bold text-amber-900">Reverse</button>)}{" "}
                      {!(r.environment === "production" && ["Completed", "Paid", "Settled", "Matched", "Posted", "Closed", "Synced", "Tallied", "Deposited", "Received", "Approved", "Filed"].includes(r.status) &&
                        ["sales", "intake", "meter", "cash", "upi", "digital", "bank", "creditslips", "expenses", "pettycash", "purchase", "accounting", "payroll", "closing", "tallyqueue", "pos"].includes(mod.id)) && (
                        <button aria-label={`Delete ${r.title}`} disabled={!props.canWrite} onClick={() => props.onDelete(r)} className="rounded-lg bg-red-50 p-2 text-red-600 disabled:opacity-40"><Trash2 size={15} /></button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-bold"><td className="py-2.5" colSpan={4}>Total ({listRows.length}{activeTool ? ` · ${activeTool}` : ""})</td>
                <td className="py-2.5 pr-2 text-right">{num(listRows.reduce((sum, r) => sum + r.qty, 0))}</td><td className="py-2.5 pr-2 text-right">{inr(listRows.reduce((sum, r) => sum + r.amount, 0))}</td><td colSpan={2} /></tr></tfoot>
            </table>
          </div>
        )}
        {listRows.length > visibleCount && (
          <button className="no-print mt-3 rounded-full bg-[var(--navy)] px-5 py-2.5 font-bold text-white"
            onClick={() => setVisibleCount((c) => c + 200)}>
            Load more records ({visibleCount} of {listRows.length} shown — nothing is truncated from totals/export)
          </button>
        )}
        {showPrint && <p className="no-print mt-2 text-sm text-[var(--dim)]">Printable report downloaded. Open the file — print dialog opens automatically; choose “Save as PDF” for PDF.</p>}
      </div>
      {history && (
        <div className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-16" role="dialog" aria-label="Record history">
          <div className="w-full max-w-lg rounded-2xl bg-[var(--surface)] p-5 shadow-2xl">
            <div className="flex items-start gap-2">
              <h2 className="flex-1 font-bold">Change history — {history.title}</h2>
              <button aria-label="Close history" onClick={() => setHistory(null)}><X size={18} /></button>
            </div>
            <ul className="mt-3 max-h-[55vh] space-y-1.5 overflow-y-auto text-sm">
              {history.versions.map((v, i) => (
                <li key={i} className="rounded-lg bg-[var(--surface2)] px-3 py-2">
                  <b>v{v.version} · {v.action}</b> by {v.actor || "system"}
                  <span className="block text-xs text-[var(--dim)]">{new Date(v.created_at).toLocaleString("en-IN")}</span>
                </li>
              ))}
              {!history.versions.length && <li className="text-[var(--dim)]">No version snapshots yet (record created before versioning or by import).</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Import parsers: proper CSV (quoted cells) + real .xlsx (zip + sheet XML) ----
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
async function parseXlsx(file: File): Promise<string[][]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // End of central directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a valid .xlsx file");
  const count = view.getUint16(eocd + 10, true);
  let off = view.getUint32(eocd + 16, true);
  const entries = new Map<string, { method: number; compSize: number; localOff: number }>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localOff = view.getUint32(off + 42, true);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nameLen));
    entries.set(name, { method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  const readEntry = async (name: string): Promise<string> => {
    const e = entries.get(name);
    if (!e) return "";
    const nameLen = view.getUint16(e.localOff + 26, true);
    const extraLen = view.getUint16(e.localOff + 28, true);
    const start = e.localOff + 30 + nameLen + extraLen;
    const comp = buf.subarray(start, start + e.compSize);
    if (e.method === 0) return new TextDecoder().decode(comp);
    const stream = new Blob([comp as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  };
  const sharedXml = await readEntry("xl/sharedStrings.xml");
  const shared: string[] = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]!).join("")
      .replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"'));
  const sheetName = [...entries.keys()].find((k) => /^xl\/worksheets\/sheet1\.xml$/.test(k))
    ?? [...entries.keys()].find((k) => /^xl\/worksheets\/.+\.xml$/.test(k)) ?? "";
  const sheetXml = await readEntry(sheetName);
  if (!sheetXml) throw new Error("No worksheet found in .xlsx");
  const colIndex = (ref: string) => {
    let idx = 0;
    for (const ch of ref.replace(/[^A-Z]/gi, "").toUpperCase()) idx = idx * 26 + (ch.charCodeAt(0) - 64);
    return idx - 1;
  };
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const c of rowMatch[1]!.matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = c[1]!, inner = c[2]!;
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1] ?? "";
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
      const inline = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]!).join("");
      const value = type === "s" ? (shared[Number(v)] ?? "") : type === "inlineStr" ? inline : v;
      cells[ref ? colIndex(ref) : cells.length] = value;
    }
    if (cells.some((c) => (c ?? "").trim())) rows.push(cells.map((c) => c ?? ""));
  }
  return rows;
}

// ---------------- Special working panels per module ----------------
function SpecialPanel(props: Parameters<typeof ModuleView>[0] & { rows: Rec[]; fileRef: React.RefObject<HTMLInputElement | null> }) {
  const { mod, all, flash, go } = props;
  const [partySel, setPartySel] = useState("");
  const [stmtFrom, setStmtFrom] = useState("");
  const [stmtTo, setStmtTo] = useState("");
  const [taxAmt, setTaxAmt] = useState("10000");
  const [taxRate, setTaxRate] = useState("18");
  const [barcodeQ, setBarcodeQ] = useState("");
  const [pumpNameInput, setPumpNameInput] = useState(props.pumpName);
  const [importMsg, setImportMsg] = useState("");

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    let imported: SavePayload[] = [];
    let mappingNote = "";
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".json")) {
        const parsed = JSON.parse(await file.text()) as { records?: Rec[] } | Rec[];
        const list = Array.isArray(parsed) ? parsed : parsed.records ?? [];
        imported = list.map((r) => ({ module: r.module, title: r.title, date: r.date ?? "", amount: r.amount ?? 0, qty: r.qty ?? 0, status: r.status ?? "", party: r.party ?? "", product: r.product ?? "", data: r.data ?? {}, originalId: r.id, environment: r.environment as "production" | "simulator" | "demo" | undefined, branchId: r.branch_id }));
        mappingNote = "JSON backup format detected.";
      } else {
        const grid = lower.endsWith(".xlsx") ? await parseXlsx(file) : parseCsv(await file.text());
        if (!grid.length) { setImportMsg("No rows found in file."); return; }
        const head = (grid[0] ?? []).map((h) => h.trim().toLowerCase());
        const idx = (names: string[]) => head.findIndex((h) => names.includes(h));
        const cols = {
          title: idx(["title", "name", "particulars"]), date: idx(["date"]),
          amount: idx(["amount", "value", "total"]), qty: idx(["qty", "quantity", "litres", "liters"]),
          party: idx(["party", "customer", "supplier"]), product: idx(["product", "fuel"]),
          status: idx(["status"]), module: idx(["module"]),
        };
        const mapped = Object.entries(cols).filter(([, i]) => i >= 0).map(([k, i]) => `${k}←"${head[i]}"`);
        mappingNote = `Column mapping: ${mapped.join(", ") || "first column as title (no recognised headers)"}.`;
        let invalid = 0;
        imported = grid.slice(1).map((cells) => {
          const cell = (i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");
          const rawDate = cell(cols.date);
          const excelSerial = /^\d{5}(\.\d+)?$/.test(rawDate) ? Number(rawDate) : 0;
          const date = excelSerial
            ? new Date(Date.UTC(1899, 11, 30) + excelSerial * 864e5).toISOString().slice(0, 10)
            : /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : todayStr();
          const title = cell(cols.title) || (cells[0] ?? "").trim();
          if (!title) invalid++;
          return {
            module: cell(cols.module) || (mod.id === "import" ? "sales" : mod.id),
            title, date,
            amount: Number(cell(cols.amount).replace(/[^0-9.-]/g, "")) || 0,
            qty: Number(cell(cols.qty).replace(/[^0-9.-]/g, "")) || 0,
            party: cell(cols.party), product: cell(cols.product),
            status: cell(cols.status) || "Imported", data: { source: file.name },
          };
        }).filter((r) => r.title.trim());
        if (invalid) mappingNote += ` ${invalid} row(s) skipped: empty title (validation).`;
      }
    } catch (err) {
      setImportMsg(`Could not read this file (${err instanceof Error ? err.message : "parse error"}). Use .xlsx, CSV, or a Pump Power JSON backup.`);
      return;
    }
    if (!imported.length) { setImportMsg(`No valid rows found. ${mappingNote}`); return; }
    let importedCount = 0;
    let skippedCount = 0;
    for (let i = 0; i < imported.length; i += 500) {
      const res = await api.bulkImport({
        records: imported.slice(i, i + 500), replace: false,
        adminToken: props.adminToken || undefined, sessionToken: props.accountToken || undefined,
      });
      importedCount += res.imported;
      skippedCount += res.skippedDuplicates;
    }
    setImportMsg(`Imported ${importedCount} rows ✓${skippedCount ? ` — ${skippedCount} duplicate row(s) skipped (not created again)` : ""}. ${mappingNote}`);
    flash(`Imported ${importedCount} rows${skippedCount ? `, ${skippedCount} duplicates skipped` : ""} ✓`); props.invalidate();
    e.target.value = "";
  };

  const box = "no-print mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm";
  const btn = "rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white";
  const btnOrange = "rounded-full bg-orange-500 px-4 py-2 text-sm font-bold text-white";

  if (mod.id === "documents" || mod.id === "licenses") return (
    <section className={box}>
      <h2 className="font-bold">Document storage — receipts, evidence & compliance files</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Upload a real file (PDF/photo, max 2 MB). It is stored in the app database blob storage, listed below with search, and downloadable by authorized roles only.</p>
      <label className="mt-3 block text-sm font-semibold">Upload document / receipt / evidence
        <input type="file" aria-label="Upload document file" className="mt-1 block w-full text-sm" onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          if (file.size > 2 * 1024 * 1024) { setImportMsg("File is larger than 2 MB. Compress it and retry."); return; }
          const buf = new Uint8Array(await file.arrayBuffer());
          let binary = "";
          for (let i = 0; i < buf.length; i += 8192) binary += String.fromCharCode(...buf.subarray(i, i + 8192));
          try {
            const r = await api.uploadDocument({
              title: file.name.replace(/\.[^.]+$/, ""), fileName: file.name,
              mimeType: file.type || "application/octet-stream", dataBase64: btoa(binary),
              category: mod.id === "licenses" ? "Compliance" : "General",
              sessionToken: props.accountToken || undefined, adminToken: props.adminToken || undefined,
            });
            setImportMsg(r.message); flash(r.message); props.invalidate();
          } catch (err) { setImportMsg(err instanceof Error ? err.message : "Upload failed"); }
          e.target.value = "";
        }} /></label>
      {importMsg && <p role="status" className="mt-2 font-semibold">{importMsg}</p>}
      <ul className="mt-3 space-y-1.5 text-sm">
        {all.filter((r) => r.module === "documents" && r.data["blobKey"]).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
            <span><b>{String(r.data["fileName"] ?? r.title)}</b> <span className="text-[var(--dim)]">{r.party} · {Math.round((Number(r.data["sizeBytes"]) || 0) / 1024)} KB · {r.date}</span></span>
            <button className={btn} onClick={async () => {
              try {
                const d = await api.documentUrl({ id: r.id, sessionToken: props.accountToken || undefined, adminToken: props.adminToken || undefined });
                const a = document.createElement("a"); a.href = d.url; a.download = d.fileName; a.target = "_blank"; a.rel = "noreferrer"; a.click();
              } catch (err) { flash(err instanceof Error ? err.message : "Download failed"); }
            }}>Download / preview</button>
          </li>
        ))}
        {!all.some((r) => r.module === "documents" && r.data["blobKey"]) && <li className="text-[var(--dim)]">No stored files yet.</li>}
      </ul>
    </section>
  );

  if (mod.id === "import") return (
    <section className={box}>
      <h2 className="font-bold">Import Excel / CSV</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Choose a real <b>.xlsx</b> file (first sheet), CSV, or Pump Power JSON backup. Columns recognised: title/name, date, party, product, qty/litres, amount, status, module — the detected column mapping and any validation skips are reported after import. Duplicates are skipped, never created again. Imported rows are historical records — they do not move tank stock (use Fuel Intake / Daily Fuel Sales for live stock).</p>
      <input ref={props.fileRef} type="file" accept=".xlsx,.csv,.json,.txt" aria-label="Choose Excel, CSV or JSON file to import" className="mt-3 block w-full text-sm" onChange={handleImport} />
      {importMsg && <p role="status" className="mt-2 font-semibold">{importMsg}</p>}
      <button className={`${btn} mt-3`} onClick={() => download("pumppower-import-template.csv", "title,date,party,product,qty,amount,status,module\nPetrol sales,2026-12-27,Shift A,Petrol (MS),1180,123310,Closed,sales\n")}>Download import template CSV</button>
    </section>
  );

  if (mod.id === "export" || mod.id === "backup") return (
    <section className={box}>
      <h2 className="font-bold">{mod.id === "backup" ? "Backup & Restore" : "Export all data"}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">{all.length} records stored. Backup file contains every module's data — keep it safe (Drive/pen-drive).</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnOrange} onClick={() => { download(`pumppower-backup-${todayStr()}.json`, JSON.stringify({ app: "Pump Power", exportedAt: new Date().toISOString(), records: all }, null, 2), "application/json"); flash("Backup downloaded ✓"); }}>Download backup (JSON)</button>
        <button className={btn} onClick={() => download(`pumppower-all-${todayStr()}.csv`, recordsCsv(all))}>Export all — Excel/CSV</button>
        <label className="text-sm font-semibold">Custom export module
          <select aria-label="Custom export module" id="custom-export-module" className="ml-2 rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2">
            {[...new Set(all.map((r) => r.module))].sort().map((m) => <option key={m} value={m}>{m} ({all.filter((r) => r.module === m).length})</option>)}
          </select></label>
        <button className={btn} onClick={() => {
          const sel = document.querySelector<HTMLSelectElement>("#custom-export-module")?.value ?? "";
          const rows = all.filter((r) => r.module === sel);
          download(`pumppower-custom-${sel}-${todayStr()}.csv`, recordsCsv(rows));
          flash(`Custom export: ${rows.length} ${sel} records ✓`);
        }}>Export selected module</button>
        <button className={btn} onClick={() => go("dailyreport")}>Day report print / PDF</button>
        <button className={btn} onClick={() => go("statement")}>Party statement print</button>
        <button className={btnOrange} onClick={() => go("tally")}>Tally XML / Excel export &amp; auto-sync</button>
        <button className={btn} onClick={() => go("install")}>Install App (home screen)</button>
        <button className={btn} onClick={() => void serverExport("docx", props.accountToken, props.adminToken).then(() => flash("Word report (.docx) downloaded ✓")).catch((e: Error) => flash(e.message))}>Word report (.docx)</button>
        <button className={btn} onClick={() => void serverExport("pptx", props.accountToken, props.adminToken).then(() => flash("PPT summary (.pptx) downloaded ✓")).catch((e: Error) => flash(e.message))}>PPT summary (.pptx)</button>
        <button className={btn} onClick={() => void serverExport("xlsx", props.accountToken, props.adminToken).then(() => flash("Excel workbook (.xlsx) downloaded ✓")).catch((e: Error) => flash(e.message))}>Excel workbook (.xlsx)</button>
        <button className={btn} onClick={() => void serverExport("pdf", props.accountToken, props.adminToken).then(() => flash("PDF report downloaded ✓")).catch((e: Error) => flash(e.message))}>PDF report</button>
      </div>
      {mod.id === "backup" && (
        <div className="mt-4 rounded-xl bg-[var(--surface2)] p-3">
          <p className="font-bold">Scheduled backup</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Schedule: <b>{props.settings["backupSchedule"] || "off"}</b>
            {props.settings["lastBackupAt"] ? ` · Last backup: ${props.settings["lastBackupAt"]}` : " · No backup recorded yet"}
            . When a scheduled backup is due, Pump Power prompts on open and one tap downloads it (browser apps cannot write files silently in the background).
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {["off", "daily", "weekly"].map((v) => (
              <button key={v} className={props.settings["backupSchedule"] === v ? btnOrange : btn}
                onClick={() => props.onSetting("backupSchedule", v)}>
                {v === "off" ? "Off" : v === "daily" ? "Daily" : "Weekly"}
              </button>
            ))}
            <button className={btn} onClick={() => {
              download(`pumppower-backup-${todayStr()}.json`, JSON.stringify({ app: "Pump Power", exportedAt: new Date().toISOString(), records: all }, null, 2), "application/json");
              props.onSetting("lastBackupAt", new Date().toISOString());
              void props.onSave({ module: "backup", title: `Backup ${todayStr()} (${all.length} records)`, date: todayStr(), amount: 0, qty: all.length, status: "Completed", party: "", product: "", data: { schedule: props.settings["backupSchedule"] || "manual" } });
              flash("Backup downloaded and recorded in backup history ✓");
            }}>Backup now</button>
          </div>
        </div>
      )}
      <label className="mt-4 block text-sm font-semibold">Restore from backup file (adds records; clear first for a clean restore)
        <input type="file" accept=".json,.csv,.xlsx" aria-label="Restore backup file" className="mt-1 block w-full text-sm" onChange={handleImport} /></label>
      {importMsg && <p role="status" className="mt-2 font-semibold">{importMsg}</p>}
      <div className="mt-4 border-t border-[var(--border)] pt-3">
        <p className="text-sm font-bold text-red-600">Danger zone</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="rounded-full border border-red-300 px-4 py-2 text-sm font-bold text-red-600" onClick={props.onClear}>Clear demo/simulator only</button>
          <button className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold" onClick={props.onSeed}>Reload demo data</button>
        </div>
      </div>
    </section>
  );

  if (mod.id === "sync") return (
    <section className={box}>
      <h2 className="font-bold">Offline-first status</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {props.online ? "🟢 Online — entries save to the app database immediately." : "🔴 Offline — entries are queued on this device and sync when internet returns. Meter reading, credit slips, expenses, cash tally and reports keep working."}
      </p>
      <p className="mt-2 font-semibold">Queued offline entries: {props.queueCount}</p>
      <button className={`${btnOrange} mt-3`} onClick={props.onSync} disabled={!props.queueCount}>Sync now</button>
      <h3 className="mt-4 font-bold">Sync history (gateway / integration log)</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {all.filter((r) => r.module === "synclog").slice(-10).reverse().map((r) => (
          <li key={r.id} className="rounded-lg bg-[var(--surface2)] px-3 py-2"><b>{r.title}</b>
            <span className="block text-[var(--dim)]">{String(r.data["detail"] ?? "")} {r.date}</span></li>
        ))}
        {!all.some((r) => r.module === "synclog") && <li className="text-[var(--dim)]">No sync events yet. Offline entries, duplicate blocks, settlements and device events appear here. Edit conflicts are detected by record version — a stale save is rejected with a clear message, never silently overwritten.</li>}
      </ul>
    </section>
  );

  if (mod.id === "notifications") {
    const isNew = (key: string, unread: boolean) => unread || props.justSeenKeys.includes(key);
    const newCount = [...props.alerts.filter((a) => isNew(a.key, a.unread)),
      ...props.storedNotifications.filter((n) => isNew(n.key, n.unread))].length;
    return (
    <section className={box}>
      <h2 className="font-bold">Notifications{newCount ? ` — ${newCount} new` : " — all seen ✓"}</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {newCount
          ? "These notifications are now marked seen for your login — the bell count is zero. A new alert or message will raise it again."
          : "No new notifications. The bell count stays zero until a new alert or message arrives."}
      </p>
      <h3 className="mt-4 font-bold">Live alerts ({props.alerts.length})</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {props.alerts.map((a) => <li key={a.key}><button onClick={() => go(a.module)} className="w-full rounded-lg bg-[var(--surface2)] px-3 py-2 text-left">
          <span className={a.tone === "red" ? "font-bold text-red-600" : "font-bold text-amber-600"}>●</span> {a.text}
          {isNew(a.key, a.unread)
            ? <span className="ml-2 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">New</span>
            : <span className="ml-2 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">Seen</span>}
        </button></li>)}
        {!props.alerts.length && <li className="text-[var(--dim)]">All clear — no live alerts.</li>}
      </ul>
      <h3 className="mt-4 font-bold">Notification messages ({props.storedNotifications.length})</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {props.storedNotifications.map((n) => <li key={n.key} className="rounded-lg bg-[var(--surface2)] px-3 py-2">
          {n.title}
          {isNew(n.key, n.unread)
            ? <span className="ml-2 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white">New</span>
            : <span className="ml-2 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">Seen</span>}
          {n.date && <span className="block text-xs text-[var(--dim)]">{n.date}</span>}
        </li>)}
        {!props.storedNotifications.length && <li className="text-[var(--dim)]">No notification messages.</li>}
      </ul>
    </section>
    );
  }

  if (mod.id === "search") return (
    <section className={box}>
      <h2 className="flex items-center gap-2 font-bold"><CircleHelp size={18} /> Help & about this app</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-[var(--dim)]">
        <li>Press <b>Ctrl+K</b> (or the Search button) to find any of the 60 modules, 240 tools, customers or slips instantly.</li>
        <li>Daily flow: Meter Reading → Cash Tally → Credit Slips → Expenses → Daily Closing → Daily Report print.</li>
        <li>Calculations are automatic: litres = closing − opening − testing; sale value = litres × price; cash variance, tanker shortage, stock gain/loss and credit outstanding update live.</li>
        <li>Offline: entries queue on the device and sync when internet returns (see Offline Sync module).</li>
        <li>Import Excel via CSV, export CSV/Excel, print day report & party statement, take JSON backups regularly.</li>
        <li><b>Honest limitation:</b> Pump Power runs as a Muse Space web app on phone/tablet/computer browsers. A native Windows installer / Android APK / iOS app cannot be produced inside a Space — nothing here is faked as an APK. The same data and modules work in the browser, installable via “Add to Home Screen”.</li>
        <li>Demo data is clearly labelled. Clear it from the orange banner or Backup module before entering real data.</li>
      </ul>
      <h3 className="mt-4 font-bold">Saved searches &amp; preferences (this device)</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">Theme: <b>{localStorage.getItem("pp-theme") ?? "light"}</b> · Language: <b>{localStorage.getItem("pp-lang") === "hi" ? "Hindi" : "English"}</b> — change from the top bar / sidebar; preferences persist on this device.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {(() => {
          let saved: string[] = [];
          try { saved = JSON.parse(localStorage.getItem("pp-saved-searches") ?? "[]") as string[]; } catch { saved = []; }
          return saved.map((q) => (
            <span key={q} className="flex items-center gap-1 rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm font-semibold">
              {q}
              <button aria-label={`Delete saved search ${q}`} onClick={() => {
                localStorage.setItem("pp-saved-searches", JSON.stringify(saved.filter((x) => x !== q)));
                flash(`Saved search "${q}" removed — reopen this module to refresh the list.`);
              }}><X size={13} /></button>
            </span>
          ));
        })()}
        <button className={btn} onClick={() => {
          const term = (document.querySelector<HTMLInputElement>('input[aria-label="Search Universal Search & Help"]')?.value ?? "").trim();
          if (!term) { flash("Type a term in this module's search box first, then save it."); return; }
          let saved: string[] = [];
          try { saved = JSON.parse(localStorage.getItem("pp-saved-searches") ?? "[]") as string[]; } catch { saved = []; }
          if (!saved.includes(term)) saved.push(term);
          localStorage.setItem("pp-saved-searches", JSON.stringify(saved));
          flash(`Saved search "${term}" ✓ (Ctrl+K finds modules/tools/records instantly)`);
        }}>Save current search term</button>
      </div>
    </section>
  );

  if (mod.id === "branch" || mod.id === "users") return (
    <section className={box}>
      <h2 className="font-bold">Station settings</h2>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">Petrol pump name
          <input aria-label="Petrol pump name" value={pumpNameInput} onChange={(e) => setPumpNameInput(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
        <button className={btnOrange} onClick={() => props.onSetting("pumpName", pumpNameInput.trim() || "Pump Power")}>Save pump name</button>
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">Roles: Owner, Branch Manager, Accountant, Cashier, Fuel Operator, Inventory Manager, HR Manager, Auditor. Accounts are provisioned only by Owner/Admin; permissions are enforced server-side on every record, search, report and export.</p>
      <button className={`${btnOrange} mt-3`} onClick={props.onAccountPanel}>Open account provisioning / login</button>
      {mod.id === "branch" && (() => {
        const branches = [...new Set(all.map((r) => r.branch_id || "main"))];
        return (
          <div className="mt-4">
            <h3 className="font-bold">Branch monitoring (live, authorized records)</h3>
            <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
              <thead><tr className="text-[var(--dim)]"><th className="py-1">Branch</th><th className="py-1 text-right">Records</th><th className="py-1 text-right">Sales ₹</th><th className="py-1 text-right">Tank stock L</th><th className="py-1 text-right">Credit out ₹</th></tr></thead>
              <tbody>{branches.map((b) => {
                const rows = all.filter((r) => (r.branch_id || "main") === b);
                return <tr key={b} className="border-t border-[var(--border)]/60"><td className="py-2 font-semibold">{b}</td>
                  <td className="py-2 text-right">{rows.length}</td>
                  <td className="py-2 text-right">{inr(rows.filter((r) => r.module === "sales" && r.status !== "Reversed").reduce((sum, r) => sum + r.amount, 0))}</td>
                  <td className="py-2 text-right">{num(rows.filter((r) => r.module === "tank").reduce((sum, r) => sum + r.qty, 0))}</td>
                  <td className="py-2 text-right">{inr(rows.filter((r) => r.module === "creditslips" && r.status !== "Reversed").reduce((sum, r) => sum + r.amount, 0))}</td></tr>;
              })}</tbody></table></div>
          </div>
        );
      })()}
    </section>
  );

  if (mod.id === "statement" || mod.id === "outstanding" || mod.id === "creditlimit") {
    const slips = all.filter((r) => r.module === "creditslips");
    const parties = [...new Set(slips.map((r) => r.party).filter(Boolean))];
    const party = partySel || parties[0] || "";
    const partyRows = slips.filter((r) => r.party === party && (!stmtFrom || r.date >= stmtFrom) && (!stmtTo || r.date <= stmtTo));
    const balance = partyRows.reduce((s, r) => s + r.amount, 0);
    const customer = all.find((r) => r.module === "creditcustomers" && (r.title === party || r.party === party));
    const limit = customer ? dnum(customer, "limit") : 0;
    return (
      <section className={box}>
        <h2 className="font-bold">Party-wise outstanding (live from credit slips)</h2>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[420px] text-left text-sm">
          <thead><tr className="text-[var(--dim)]"><th className="py-1">Party</th><th className="py-1 text-right">Outstanding</th><th className="py-1 text-right">Limit</th><th className="py-1">Status</th></tr></thead>
          <tbody>{parties.map((p) => {
            const bal = slips.filter((r) => r.party === p).reduce((s, r) => s + r.amount, 0);
            const cust = all.find((r) => r.module === "creditcustomers" && (r.title === p || r.party === p));
            const lim = cust ? dnum(cust, "limit") : 0;
            return <tr key={p} className="border-t border-[var(--border)]/60"><td className="py-2 font-semibold">{p}</td>
              <td className="py-2 text-right font-bold">{inr(bal)}</td><td className="py-2 text-right">{lim ? inr(lim) : "—"}</td>
              <td className="py-2">{lim && bal > lim ? <span className="font-bold text-red-600">OVER LIMIT</span> : <span className="text-green-700">Within limit</span>}</td></tr>;
          })}</tbody></table></div>
        {mod.id === "outstanding" && (() => {
          const now = Date.now();
          const buckets = [0, 0, 0, 0];
          for (const r of slips) {
            if (r.amount <= 0 || !r.date) continue;
            const age = Math.floor((now - new Date(`${r.date}T00:00:00`).getTime()) / 864e5);
            const bucket = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
            buckets[bucket] = (buckets[bucket] ?? 0) + r.amount;
          }
          return (
            <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
              {["0–30 days", "31–60 days", "61–90 days", "90+ days"].map((label, i) => (
                <div key={label} className="rounded-xl bg-[var(--surface2)] p-3">
                  <p className="text-xs font-bold text-[var(--dim)]">Ageing {label}</p>
                  <p className={`font-cond text-2xl font-bold ${i >= 2 && buckets[i] ? "text-red-600" : ""}`}>{inr(buckets[i] ?? 0)}</p>
                </div>
              ))}
            </div>
          );
        })()}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">Statement for party
            <select aria-label="Select party for statement" value={party} onChange={(e) => setPartySel(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5">
              {parties.map((p) => <option key={p}>{p}</option>)}
            </select></label>
          <label className="text-sm font-semibold">From date
            <input aria-label="Statement from date" type="date" value={stmtFrom} onChange={(e) => setStmtFrom(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
          <label className="text-sm font-semibold">To date
            <input aria-label="Statement to date" type="date" value={stmtTo} onChange={(e) => setStmtTo(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
          <button className={btnOrange} onClick={() => {
            const body = partyRows.map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.title)}</td><td>${esc(r.product)}</td><td style="text-align:right">${num(r.qty)}</td><td style="text-align:right">${inr(r.amount)}</td></tr>`).join("");
            download(`statement-${party.replaceAll(" ", "-")}.html`, `<!doctype html><html><head><meta charset="utf-8"><title>Party Statement</title><style>body{font-family:Arial}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px}th{background:#0a1f44;color:#fff}</style></head><body><h2>${esc(props.pumpName)}</h2><h3>Party Statement — ${esc(party)}</h3><p>Credit limit: ${limit ? inr(limit) : "—"} · Date: ${todayStr()}</p><table><tr><th>Date</th><th>Particulars</th><th>Product</th><th>Qty</th><th>Amount</th></tr>${body}</table><p><b>Outstanding balance: ${inr(balance)}</b></p><script>window.print()</script></body></html>`, "text/html;charset=utf-8");
            flash("Party statement downloaded — open to print / PDF");
          }}>Print party statement</button>
          <button className={btn} onClick={() => go("creditslips")}>Collect payment / add slip</button>
        </div>
      </section>
    );
  }

  if (mod.id === "profitloss" || mod.id === "accounting" || mod.id === "analytics" || mod.id === "advancedanalytics" || mod.id === "dailyreport" || mod.id === "closing") {
    const d = props.dash;
    const dailyLitres = new Map<string, number>();
    for (const r of all) {
      if (!r.date || r.status === "Reversed" || r.status === "Reversal") continue;
      if (r.module === "meter") dailyLitres.set(r.date, (dailyLitres.get(r.date) ?? 0) + meterLitres(r));
      else if (r.module === "sales") dailyLitres.set(r.date, (dailyLitres.get(r.date) ?? 0) + Math.abs(r.qty));
    }
    const series = [...dailyLitres.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([, v]) => v);
    const forecast = (() => {
      if (series.length < 3) return 0;
      const n = series.length;
      const meanX = (n - 1) / 2;
      const meanY = series.reduce((a, b) => a + b, 0) / n;
      let numr = 0; let den = 0;
      series.forEach((y, x) => { numr += (x - meanX) * (y - meanY); den += (x - meanX) ** 2; });
      const slope = den ? numr / den : 0;
      const intercept = meanY - slope * meanX;
      let total = 0;
      for (let i = 0; i < 30; i++) total += Math.max(0, intercept + slope * (n + i));
      return Math.round(total);
    })();
    return (
      <section className={box}>
        <h2 className="font-bold">Live summary (from meter readings, expenses, tally & credit)</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Litres sold", num(d.litres) + " L"], ["Sale value", inr(d.saleValue)], ["Expenses", inr(d.expenses)], ["Net margin", inr(d.margin)],
            ["Cash variance", inr(d.cashVar)], ["Credit outstanding", inr(d.creditOut)], ["Fuel in tanks", num(d.tankStock) + " L"], ["Next-30-day forecast (trend)", forecast ? num(forecast) + " L" : "Need 3+ days data"]]
            .map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[var(--surface2)] p-3"><p className="text-xs font-bold text-[var(--dim)]">{label}</p><p className="font-cond text-2xl font-bold">{value}</p></div>
            ))}
        </div>
        {mod.id === "accounting" && (() => {
          const ledgerBalances = new Map<string, { debit: number; credit: number }>();
          for (const r of all.filter((x) => x.module === "accounting" && x.status !== "Reversed")) {
            const amt = Math.abs(r.amount);
            const dr = String(r.data["debitLedger"] ?? "").trim();
            const cr = String(r.data["creditLedger"] ?? "").trim();
            if (dr) { const e = ledgerBalances.get(dr) ?? { debit: 0, credit: 0 }; e.debit += amt; ledgerBalances.set(dr, e); }
            if (cr) { const e = ledgerBalances.get(cr) ?? { debit: 0, credit: 0 }; e.credit += amt; ledgerBalances.set(cr, e); }
          }
          const trialBalance = [...ledgerBalances.entries()].map(([name, v]) => ({ name, ...v, balance: v.debit - v.credit }))
            .sort((x, y) => x.name.localeCompare(y.name));
          const totalDebit = trialBalance.reduce((sum, x) => sum + x.debit, 0);
          const totalCredit = trialBalance.reduce((sum, x) => sum + x.credit, 0);
          return (
            <div className="mt-4">
              <h3 className="font-bold">Trial balance &amp; ledger balances (from journal entries)</h3>
              {trialBalance.length ? (
                <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[460px] text-left text-sm">
                  <thead><tr className="text-[var(--dim)]"><th className="py-1">Ledger (chart of accounts)</th><th className="py-1 text-right">Debit ₹</th><th className="py-1 text-right">Credit ₹</th><th className="py-1 text-right">Balance ₹</th></tr></thead>
                  <tbody>{trialBalance.map((x) => (
                    <tr key={x.name} className="border-t border-[var(--border)]/60"><td className="py-2 font-semibold">{x.name}</td>
                      <td className="py-2 text-right">{inr(x.debit)}</td><td className="py-2 text-right">{inr(x.credit)}</td>
                      <td className="py-2 text-right font-bold">{x.balance >= 0 ? `${inr(x.balance)} Dr` : `${inr(-x.balance)} Cr`}</td></tr>
                  ))}</tbody>
                  <tfoot><tr className="border-t-2 border-[var(--border)] font-bold"><td className="py-2">Total</td>
                    <td className="py-2 text-right">{inr(totalDebit)}</td><td className="py-2 text-right">{inr(totalCredit)}</td>
                    <td className="py-2 text-right">{totalDebit === totalCredit ? <span className="text-green-700">Balanced ✓</span> : <span className="text-red-600">Difference {inr(Math.abs(totalDebit - totalCredit))} — check journals missing a ledger</span>}</td></tr></tfoot>
                </table></div>
              ) : <p className="mt-1 text-sm text-[var(--dim)]">No journal entries with debit/credit ledgers yet. Add a journal entry with both ledgers — trial balance and ledger balances compute here automatically.</p>}
            </div>
          );
        })()}
        {(mod.id === "analytics" || mod.id === "advancedanalytics") && (() => {
          const byShift = new Map<string, number>();
          for (const r of all.filter((x) => x.module === "meter")) {
            const shift = r.party || String(r.data["shift"] ?? "Unassigned");
            byShift.set(shift, (byShift.get(shift) ?? 0) + meterLitres(r));
          }
          const branches = [...new Set(all.map((r) => r.branch_id || "main"))];
          return (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              <div>
                <h3 className="font-bold">Shift compare (meter litres)</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {[...byShift.entries()].sort((x, y) => y[1] - x[1]).map(([shift, litres]) => (
                    <li key={shift} className="flex justify-between rounded-lg bg-[var(--surface2)] px-3 py-2"><span>{shift}</span><b>{num(litres)} L</b></li>
                  ))}
                  {!byShift.size && <li className="text-[var(--dim)]">No meter readings with shift/party yet.</li>}
                </ul>
              </div>
              <div>
                <h3 className="font-bold">Branch compare</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {branches.map((b) => {
                    const rows = all.filter((r) => (r.branch_id || "main") === b);
                    return <li key={b} className="flex justify-between rounded-lg bg-[var(--surface2)] px-3 py-2"><span>{b}</span>
                      <b>{rows.length} records · sales {inr(rows.filter((r) => r.module === "sales" && r.status !== "Reversed").reduce((sum, r) => sum + r.amount, 0))}</b></li>;
                  })}
                </ul>
                <p className="mt-1 text-xs text-[var(--dim)]">Date-range analysis: dashboard period selector (Today/7/14/30 days/All) recomputes every KPI and chart; party statement has its own from–to range.</p>
              </div>
            </div>
          );
        })()}
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btn} onClick={() => go("dashboard")}>Open dashboard charts</button>
          <button className={btn} onClick={() => go("meter")}>Meter readings</button>
          <button className={btn} onClick={() => go("expenses")}>Expenses</button>
        </div>
      </section>
    );
  }

  if (mod.id === "tax") {
    const amt = Number(taxAmt) || 0; const rate = Number(taxRate) || 0;
    const exclusive = amt * rate / 100; const inclusiveBase = amt / (1 + rate / 100);
    return (
      <section className={box}>
        <h2 className="font-bold">GST calculator (shop / lubricants)</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Petrol & diesel are under state VAT (rate differs by state) — GST mainly applies to lubricants, shop items and services. Configure per product in Fuel Products.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <label className="text-sm font-semibold">Amount ₹<input aria-label="Tax amount" type="number" value={taxAmt} onChange={(e) => setTaxAmt(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
          <label className="text-sm font-semibold">GST %<input aria-label="GST rate percent" type="number" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className="mt-1 block rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" /></label>
        </div>
        <p className="mt-3 font-semibold">Tax-exclusive: GST {inr(exclusive)} → total {inr(amt + exclusive)} · Tax-inclusive: base {inr(inclusiveBase)}, GST inside {inr(amt - inclusiveBase)}</p>
        <p className="mt-2 text-sm text-[var(--dim)]">GST/tax report: {all.filter((r) => r.module === "tax").length} tax record(s) totalling {inr(all.filter((r) => r.module === "tax").reduce((sum, r) => sum + r.amount, 0))} — add tax entries below (status Filed when return is filed); tax history is the record list with version trail. Tally export carries GST ledgers for shop/lubricant sales.</p>
        <button className={`${btn} mt-2`} onClick={() => go("tally")}>Tally GST export</button>
      </section>
    );
  }

  if (mod.id === "barcode") {
    const items = all.filter((r) => ["shop", "lubricants"].includes(r.module));
    const found = items.filter((r) => !barcodeQ || `${r.title} ${String(r.data["barcode"] ?? "")}`.toLowerCase().includes(barcodeQ.toLowerCase()));
    return (
      <section className={box}>
        <h2 className="font-bold">Barcode lookup & label</h2>
        <input aria-label="Scan or type barcode" value={barcodeQ} onChange={(e) => setBarcodeQ(e.target.value)} placeholder="Scan / type barcode or product name…" className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5" />
        <button className={`${btnOrange} mt-2`} onClick={async () => {
          const Detector = (window as unknown as { BarcodeDetector?: new () => { detect: (src: ImageBitmap) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
          if (!Detector || !navigator.mediaDevices?.getUserMedia) {
            flash("Camera barcode scanning is not supported in this browser — type or paste the barcode above (USB scanners work as keyboard input).");
            return;
          }
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
            const track = stream.getVideoTracks()[0];
            const capture = new (window as unknown as { ImageCapture: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> } }).ImageCapture(track!);
            const detector = new Detector();
            let foundCode = "";
            for (let i = 0; i < 20 && !foundCode; i++) {
              const frame = await capture.grabFrame();
              const codes = await detector.detect(frame);
              foundCode = codes[0]?.rawValue ?? "";
              if (!foundCode) await new Promise((r) => setTimeout(r, 400));
            }
            stream.getTracks().forEach((t) => t.stop());
            if (foundCode) { setBarcodeQ(foundCode); flash(`Barcode scanned: ${foundCode}`); }
            else flash("No barcode detected — hold the label steady in good light and retry, or type it.");
          } catch { flash("Camera permission denied or unavailable — type the barcode above."); }
        }}>Scan with camera</button>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {found.slice(0, 6).map((r) => {
            const code = String(r.data["barcode"] ?? r.id);
            return <div key={r.id} className="rounded-xl border border-[var(--border)] p-3 text-center">
              <svg role="img" aria-label={`Code 39 barcode ${code}`} className="mx-auto h-12 max-w-full" viewBox={`0 0 ${(code39Bars(code).at(-1)?.x ?? 0) + 16} 48`} preserveAspectRatio="xMidYMid meet">
                {code39Bars(code).map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={48} fill="currentColor" />)}
              </svg>
              <p className="mt-1 text-xs tracking-widest">{code}</p><p className="font-bold">{r.title}</p>
              <p className="text-sm text-[var(--dim)]">{inr(r.amount)} · Stock {num(r.qty)}</p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                <button className={btn} onClick={() => go("pos")}>Bill in POS</button>
                <button className={btnOrange} onClick={() => {
                  download(`label-${code}.html`, `<!doctype html><html><head><meta charset="utf-8"><title>Label ${esc(code)}</title><style>body{font-family:Arial;text-align:center}.label{width:58mm;border:1px solid #999;padding:8px;margin:10px auto}</style></head><body><div class="label"><b>${esc(r.title)}</b><br>${code39Svg(code)}<br><span style="letter-spacing:3px">${esc(code.toUpperCase())}</span><br><b>${inr(r.amount)}</b></div><script>window.print()</script></body></html>`, "text/html;charset=utf-8");
                  flash("Barcode label downloaded — open to print (58mm label / A4)");
                }}>Print label</button>
              </div>
            </div>;
          })}
          {!found.length && <p className="text-[var(--dim)]">No product matches. Add it in Shop Inventory with a barcode.</p>}
        </div>
      </section>
    );
  }

  if (mod.id === "tanker") {
    const rows = all.filter((r) => r.module === "tanker");
    return (
      <section className={box}>
        <h2 className="font-bold">Shortage claims (live)</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          {rows.map((r) => {
            const short = dnum(r, "ordered") - dnum(r, "received");
            return <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
              <span><b>{r.title}</b> — ordered {num(dnum(r, "ordered"))} L, received {num(dnum(r, "received"))} L, <b className={short > 0 ? "text-red-600" : "text-green-700"}>shortage {num(short)} L</b></span>
              {short > 0 && <button className={btnOrange} onClick={() => {
                download(`shortage-claim-${r.id}.html`,
                  `<!doctype html><html><head><meta charset="utf-8"><title>Shortage Claim</title><style>body{font-family:Arial;margin:40px}</style></head><body><h2>${esc(props.pumpName)}</h2><p>Date: ${todayStr()}</p><p>To: ${esc(r.party || "Supplier")}</p><h3>Fuel shortage claim — ${esc(r.title)}</h3><p>Invoice/ordered quantity: <b>${num(dnum(r, "ordered"))} litres</b><br>Received quantity (dip-verified): <b>${num(dnum(r, "received"))} litres</b><br>Shortage: <b>${num(short)} litres</b>${r.data["invoice"] ? `<br>Invoice no: ${esc(String(r.data["invoice"]))}` : ""}${r.data["tanker"] ? `<br>Tanker no: ${esc(String(r.data["tanker"]))}` : ""}</p><p>Please credit the shortage quantity/value against our account.</p><p>For ${esc(props.pumpName)}</p><script>window.print()</script></body></html>`,
                  "text/html;charset=utf-8");
                flash("Shortage claim letter downloaded — open to print / PDF");
              }}>Claim letter</button>}
            </li>;
          })}
          {!rows.length && <li className="text-[var(--dim)]">No tanker shortage records yet. Add ordered vs received litres — shortage computes automatically.</li>}
        </ul>
      </section>
    );
  }

  if (mod.id === "ordering") {
    const tanks = all.filter((r) => r.module === "tank");
    return (
      <section className={box}>
        <h2 className="font-bold">Reorder recommendations (live tank stock)</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          {tanks.map((t) => { const cap = dnum(t, "capacity"); const pct = cap ? Math.round((t.qty / cap) * 100) : 0;
            return <li key={t.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
              <span><b>{t.title}</b> — {num(t.qty)} L ({pct}% full)</span>
              <span className={pct < 30 ? "font-bold text-red-600" : "text-green-700"}>{pct < 30 ? `ORDER NOW ≈ ${num(cap - t.qty)} L` : pct < 55 ? `Order soon ≈ ${num(cap - t.qty)} L` : "Stock healthy"}</span></li>; })}
          {!tanks.length && <li className="text-[var(--dim)]">Add tanks first.</li>}
        </ul>
      </section>
    );
  }

  if (["upi", "dispenser", "tank", "sales", "pos", "dip", "stockrecon", "digital", "bank"].includes(mod.id)) return (
    <section className={box}>
      <h2 className="font-bold">Automation for this module</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {mod.id === "upi" ? "Dynamic QR, verified-webhook ingestion, auto-matching and settlement reconciliation live in Hardware & Integrations. Unverified payments stay Unmatched."
        : mod.id === "dispenser" ? "Gilbarco Veeder-Root 2-nozzle mapping (exact Orpak nozzle IDs) and read-only Orpak transaction acquisition live in Hardware & Integrations."
        : mod.id === "tank" || mod.id === "dip" || mod.id === "stockrecon" ? "Orpak inventory / ATG readings reconcile physical vs calculated stock in Hardware & Integrations; variance alerts appear in Notifications."
        : "Completed Orpak transactions (read-only) deduct mapped tank stock and update sale, meter, dashboard, ledger and reports in one workflow. Manual entry below remains the fallback."}
      </p>
      <button className={`${btnOrange} mt-3`} onClick={() => go("integrations")}>Open Hardware &amp; Integrations</button>
    </section>
  );

  if (mod.id === "printing") return (
    <section className={box}>
      <h2 className="font-bold">Printing center</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Reports download as printable files — open and print on A4, or “Save as PDF”. Thermal: choose your 80mm printer in the print dialog.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btnOrange} onClick={() => go("dailyreport")}>Day report</button>
        <button className={btn} onClick={() => go("statement")}>Party statement</button>
        <button className={btn} onClick={() => go("creditslips")}>Credit slips</button>
        <button className={btn} onClick={() => go("cashtally")}>Cash tally report</button>
        <button className={btn} onClick={() => go("pos")}>POS invoice</button>
        <button className={btnOrange} onClick={() => {
          const slip = [...all].reverse().find((r) => ["creditslips", "pos", "sales"].includes(r.module));
          if (!slip) { flash("No credit slip / POS bill / sale yet to print as thermal receipt."); return; }
          download(`thermal-receipt-${slip.id}.html`,
            `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title><style>@page{size:80mm auto;margin:4mm}body{font-family:monospace;width:72mm;margin:0 auto;text-align:center}table{width:100%;border-collapse:collapse}td{padding:2px 0}.l{text-align:left}.r{text-align:right}</style></head><body><h3>${esc(props.pumpName)}</h3><p>${esc(slip.date)} · #${slip.id}</p><hr><table><tr><td class="l">${esc(slip.title)}</td><td class="r">${num(slip.qty)}</td></tr><tr><td class="l">${esc(slip.product)} ${esc(slip.party)}</td><td class="r">${inr(slip.amount)}</td></tr></table><hr><p><b>Total ${inr(slip.amount)}</b></p><p>Thank you</p><script>window.print()</script></body></html>`,
            "text/html;charset=utf-8");
          flash("80mm thermal receipt downloaded — open and print on thermal printer (or A4)");
        }}>Thermal receipt (80mm)</button>
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">Print preview: every report opens as a printable file first — check it on screen, then print or Save as PDF. A4 is the default; thermal uses 80mm page size.</p>
    </section>
  );

  if (mod.id === "audit") {
    const audits = all.filter((r) => r.module === "audit");
    const failedLogins = audits.filter((r) => /login failed/i.test(r.title)).length;
    const reversals = audits.filter((r) => /reversed/i.test(r.title)).length;
    const corrections = audits.filter((r) => /corrected finalized/i.test(r.title)).length;
    return (
      <section className={box}>
        <h2 className="font-bold">Security monitor</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Audit events", String(audits.length)], ["Failed logins", String(failedLogins)], ["Reversals", String(reversals)], ["Finalized corrections (Owner)", String(corrections)]]
            .map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[var(--surface2)] p-3"><p className="text-xs font-bold text-[var(--dim)]">{label}</p><p className="font-cond text-2xl font-bold">{value}</p></div>
            ))}
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Every create/edit/delete/reverse/login is audit-logged with actor and version history (History button on each record). Finalized financial records can be corrected only by the Owner with a reason — that is the sensitive-approval control; everyone else must reverse.</p>
      </section>
    );
  }

  if (mod.id === "shop" || mod.id === "lubricants") {
    const items = all.filter((r) => r.module === mod.id);
    const valuation = items.reduce((sum, r) => sum + r.qty * (dnum(r, "price") || r.amount), 0);
    const costValue = items.reduce((sum, r) => sum + r.qty * dnum(r, "cost"), 0);
    const reorder = items.filter((r) => dnum(r, "reorder") > 0 && r.qty <= dnum(r, "reorder"));
    return (
      <section className={box}>
        <h2 className="font-bold">Stock valuation &amp; reorder</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Items", String(items.length)], ["Stock value (selling price)", inr(valuation)], ["Stock value (cost)", costValue ? inr(costValue) : "Enter cost"], ["Reorder alerts", String(reorder.length)]]
            .map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[var(--surface2)] p-3"><p className="text-xs font-bold text-[var(--dim)]">{label}</p><p className="font-cond text-2xl font-bold">{value}</p></div>
            ))}
        </div>
        {reorder.length > 0 && <ul className="mt-2 space-y-1 text-sm">{reorder.map((r) => <li key={r.id} className="font-semibold text-red-600">Reorder: {r.title} — {num(r.qty)} left (level {num(dnum(r, "reorder"))})</li>)}</ul>}
        <p className="mt-2 text-sm text-[var(--dim)]">POS billing with the exact item name deducts this stock automatically; reversing the bill restores it.</p>
        <button className={`${btnOrange} mt-2`} onClick={() => go("pos")}>Open POS billing</button>
      </section>
    );
  }

  if (mod.id === "payroll" || mod.id === "attendance" || mod.id === "scheduling" || mod.id === "staff") {
    const payroll = all.filter((r) => r.module === "payroll");
    const netTotal = payroll.reduce((sum, r) => sum + (dnum(r, "netPay") || r.amount - dnum(r, "deductions")), 0);
    const attendance = all.filter((r) => r.module === "attendance");
    const present = attendance.filter((r) => r.status === "Present").length;
    const absent = attendance.filter((r) => r.status === "Absent").length;
    const leave = attendance.filter((r) => r.status === "Leave").length;
    const overtime = all.filter((r) => r.module === "scheduling").reduce((sum, r) => sum + dnum(r, "overtime"), 0);
    return (
      <section className={box}>
        <h2 className="font-bold">Staff summary (live)</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[["Employees", String(all.filter((r) => r.module === "staff").length)],
            ["Payroll net pay total", inr(netTotal)],
            ["Attendance P / A / Leave", `${present} / ${absent} / ${leave}`],
            ["Overtime hours", num(overtime)]]
            .map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[var(--surface2)] p-3"><p className="text-xs font-bold text-[var(--dim)]">{label}</p><p className="font-cond text-2xl font-bold">{value}</p></div>
            ))}
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Payroll form computes net pay = gross − deductions and stores it on the payslip record (Print / PDF from the record list). Attendance check-in/out and scheduling overtime are entered per record.</p>
      </section>
    );
  }

  if (mod.id === "supplier" || mod.id === "purchase" || mod.id === "retailpurchase") {
    const purchases = all.filter((r) => ["purchase", "retailpurchase", "intake"].includes(r.module));
    const byParty = new Map<string, number>();
    for (const r of purchases) if (r.party) byParty.set(r.party, (byParty.get(r.party) ?? 0) + r.amount);
    return (
      <section className={box}>
        <h2 className="font-bold">Supplier transaction history &amp; outstanding (live)</h2>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[380px] text-left text-sm">
          <thead><tr className="text-[var(--dim)]"><th className="py-1">Supplier / party</th><th className="py-1 text-right">Purchase + intake ₹</th></tr></thead>
          <tbody>{[...byParty.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15).map(([party, total]) => (
            <tr key={party} className="border-t border-[var(--border)]/60"><td className="py-2 font-semibold">{party}</td><td className="py-2 text-right font-bold">{inr(total)}</td></tr>
          ))}</tbody></table></div>
        {!byParty.size && <p className="mt-1 text-sm text-[var(--dim)]">No supplier purchases recorded yet. Due-date schedule: set status Payable + date on purchase records; the Pending/approval tool filter lists them.</p>}
      </section>
    );
  }

  if (mod.id === "closing") {
    const today = todayStr();
    const count = (module: string) => all.filter((r) => r.module === module && r.date === today).length;
    const checksList: [string, boolean, string][] = [
      ["Meter readings entered today", count("meter") > 0, "meter"],
      ["Cash tally done today", count("cashtally") > 0, "cashtally"],
      ["Credit slips recorded today", count("creditslips") > 0, "creditslips"],
      ["Expenses recorded today", count("expenses") > 0, "expenses"],
      ["No unmatched UPI pending", !all.some((r) => r.module === "upi" && r.status === "Unmatched"), "upi"],
    ];
    return (
      <section className={box}>
        <h2 className="font-bold">Daily closing checklist — {today}</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          {checksList.map(([label, ok, target]) => (
            <li key={label}><button onClick={() => go(target)} className="flex w-full items-center gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2 text-left">
              <span className={ok ? "font-bold text-green-700" : "font-bold text-red-600"}>{ok ? "✓" : "✗"}</span>{label}</button></li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-[var(--dim)]">Verify transactions and payment reconciliation above, then Add a closing record with status Approved (closing approval) — closing history is the record list below with full version/audit trail.</p>
      </section>
    );
  }

  if (mod.id === "dispenser" || mod.id === "meter") {
    const byNozzle = new Map<string, { litres: number; amount: number }>();
    for (const r of all.filter((x) => x.module === "sales" && x.status !== "Reversed")) {
      const nozzle = String(r.data["nozzle"] ?? "—");
      const e = byNozzle.get(nozzle) ?? { litres: 0, amount: 0 };
      e.litres += Math.abs(r.qty); e.amount += r.amount; byNozzle.set(nozzle, e);
    }
    const meterTotal = all.filter((r) => r.module === "meter").reduce((sum, r) => sum + meterLitres(r), 0);
    const salesTotal = all.filter((r) => r.module === "sales" && r.status !== "Reversed").reduce((sum, r) => sum + Math.abs(r.qty), 0);
    return (
      <section className={box}>
        <h2 className="font-bold">Nozzle performance &amp; discrepancy check (live)</h2>
        <ul className="mt-2 space-y-1.5 text-sm">
          {[...byNozzle.entries()].map(([nozzle, v]) => (
            <li key={nozzle} className="flex justify-between rounded-lg bg-[var(--surface2)] px-3 py-2"><span>Nozzle <b>{nozzle}</b></span><span className="font-bold">{num(v.litres)} L · {inr(v.amount)}</span></li>
          ))}
          {!byNozzle.size && <li className="text-[var(--dim)]">No nozzle-wise sales yet — fill the Nozzle field on Daily Fuel Sales, or connect Orpak (Hardware &amp; Integrations).</li>}
        </ul>
        <p className="mt-2 font-semibold">Meter litres {num(meterTotal)} L vs recorded sales {num(salesTotal)} L — discrepancy {num(Math.abs(meterTotal - salesTotal))} L{Math.abs(meterTotal - salesTotal) > 1 ? " (investigate: testing, credit slips, or missing sale entries)" : " ✓"}</p>
      </section>
    );
  }

  return null;
}

// ---------------- Admin panel (separate login; admin-only modules) ----------------
function AdminPanel(props: {
  configured: boolean; isAdmin: boolean; token: string; go: (id: string) => void;
  onClose: () => void; flash: (m: string) => void; onLogin: (token: string) => void;
  onLogout: () => void; invalidate: () => void;
}) {
  const [adminId, setAdminId] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [setupToken, setSetupToken] = useState(() => localStorage.getItem("pp-setup-token") ?? "");
  const [newId, setNewId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = "mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5";

  const setup = async () => {
    if (!setupToken.trim()) { setError("Enter the server setup token (SETUP_TOKEN) — only the token holder can create the first admin."); return; }
    if (adminId.trim().length < 3) { setError("Admin ID must be at least 3 characters."); return; }
    if (password.length < 8) { setError("Password must be at least 8 characters."); return; }
    if (password !== confirm) { setError("Password and confirm password do not match."); return; }
    setBusy(true); setError("");
    // api.ts sends this as the X-PP-Setup-Token header; the server compares
    // it with its SETUP_TOKEN and only then allows first-time admin setup.
    localStorage.setItem("pp-setup-token", setupToken.trim());
    try {
      const r = await api.setupAdmin({ adminId: adminId.trim(), password });
      props.onLogin(r.token); props.invalidate();
      props.flash("Admin setup complete ✓ You are logged in as admin.");
    } catch (e) { setError(e instanceof Error ? e.message : "Setup failed"); }
    setBusy(false);
  };
  const login = async () => {
    if (!adminId.trim() || !password) { setError("Enter admin ID and password."); return; }
    setBusy(true); setError("");
    try {
      const r = await api.verifyAdmin({ adminId: adminId.trim(), password });
      if (r.ok) { props.onLogin(r.token); props.flash("Welcome, Admin ✓"); }
      else setError("Wrong admin ID or password.");
    } catch (e) { setError(e instanceof Error ? e.message : "Login failed"); }
    setBusy(false);
  };
  const change = async () => {
    if (!newId.trim() && !newPassword) { setError("Enter a new admin ID and/or new password."); return; }
    if (newPassword && newPassword.length < 8) { setError("New password must be at least 8 characters."); return; }
    setBusy(true); setError("");
    try {
      const changed = await api.changeAdmin({ token: props.token, newAdminId: newId.trim() || undefined, newPassword: newPassword || undefined });
      props.onLogin(changed.token);
      props.flash("Admin credentials updated ✓ Use the new ID/password next login.");
      setNewId(""); setNewPassword("");
    } catch (e) { setError(e instanceof Error ? e.message : "Change failed"); }
    setBusy(false);
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3 pt-10" role="dialog" aria-label="Admin panel">
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-[var(--surface)] shadow-2xl">
        <div className="flex items-center gap-3 px-5 py-4 text-white" style={{ background: "linear-gradient(90deg,var(--navy),var(--navy2))" }}>
          <UserCog size={26} className="text-orange-400" />
          <div className="flex-1">
            <h2 className="font-cond text-2xl font-bold leading-none">Admin Panel</h2>
            <p className="text-xs text-blue-200">Separate from operator view · users, settings, backup, audit, licences, data</p>
          </div>
          <button aria-label="Close admin panel" onClick={props.onClose} className="rounded-lg bg-white/10 p-1.5"><X size={18} /></button>
        </div>
        <div className="p-5">
          {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}
          {!props.isAdmin && !props.configured && (
            <div>
              <p className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-800">
                First-time admin setup: paste the server setup token, then create the admin ID & password. Only the setup-token holder can create the first admin. Password is stored hashed — never shown anywhere.
              </p>
              <label className="mt-3 block text-sm font-semibold">Server setup token
                <input aria-label="Server setup token" type="password" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} className={input} autoComplete="off" placeholder="SETUP_TOKEN from the server .env file" />
                <span className="mt-1 block text-xs font-normal text-[var(--dim)]">Stored only in this browser and sent as a header for provisioning. Remove it from the server .env after setup.</span></label>
              <label className="mt-3 block text-sm font-semibold">Admin ID
                <input {...FIELDS.setupAdmin.adminId} aria-label="New admin ID" value={adminId} onChange={(e) => setAdminId(e.target.value)} className={input} autoComplete="username" /></label>
              <label className="mt-3 block text-sm font-semibold">Admin password
                <input {...FIELDS.setupAdmin.password} aria-label="New admin password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} autoComplete="new-password" /></label>
              <label className="mt-3 block text-sm font-semibold">Confirm password
                <input aria-label="Confirm admin password" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} autoComplete="new-password" /></label>
              <button onClick={setup} disabled={busy} className="mt-4 w-full rounded-full bg-orange-500 py-3 font-bold text-white disabled:opacity-60">{busy ? "Setting up…" : "Create admin & login"}</button>
            </div>
          )}
          {!props.isAdmin && props.configured && (
            <div>
              <label className="block text-sm font-semibold">Admin ID
                <input {...FIELDS.verifyAdmin.adminId} aria-label="Admin ID" value={adminId} onChange={(e) => setAdminId(e.target.value)} className={input} autoComplete="username" /></label>
              <label className="mt-3 block text-sm font-semibold">Password
                <input {...FIELDS.verifyAdmin.password} aria-label="Admin password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} autoComplete="current-password"
                  onKeyDown={(e) => { if (e.key === "Enter") void login(); }} /></label>
              <button onClick={login} disabled={busy} className="mt-4 w-full rounded-full bg-orange-500 py-3 font-bold text-white disabled:opacity-60">{busy ? "Checking…" : "Admin login"}</button>
              <p className="mt-2 text-center text-xs text-[var(--dim)]">Operators do not need this — close and use the normal modules.</p>
            </div>
          )}
          {props.isAdmin && (
            <div>
              <p className="rounded-xl bg-green-50 px-3 py-2.5 text-sm font-semibold text-green-800">Admin mode ON — admin-only modules are now visible in the sidebar.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[["users", "Users & Permissions"], ["branch", "Pump / Branch Settings"], ["backup", "Backup & Restore"], ["audit", "Audit & Security"], ["licenses", "Licenses"], ["import", "Data Import"], ["export", "Data Export"], ["sync", "Offline Sync"]].map(([id, label]) => (
                  <button key={id} onClick={() => props.go(id!)} className="rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-left text-sm font-bold hover:ring-2 hover:ring-orange-400">{label}</button>
                ))}
              </div>
              <h3 className="mt-5 font-bold">Change admin ID / password</h3>
              <p className="text-xs text-[var(--dim)]">Use this when the client gives the final admin ID & password.</p>
              <label className="mt-2 block text-sm font-semibold">New admin ID (optional)
                <input {...FIELDS.changeAdmin.newAdminId} aria-label="New admin ID" value={newId} onChange={(e) => setNewId(e.target.value)} className={input} /></label>
              <label className="mt-2 block text-sm font-semibold">New password (optional)
                <input {...FIELDS.changeAdmin.newPassword} aria-label="New admin password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={input} autoComplete="new-password" /></label>
              <button onClick={change} disabled={busy} className="mt-3 w-full rounded-full bg-[var(--navy)] py-2.5 font-bold text-white disabled:opacity-60">Update credentials</button>
              <button onClick={() => { props.onLogout(); props.flash("Admin logged out. Operator view restored."); }} className="mt-2 w-full rounded-full border border-red-300 py-2.5 font-bold text-red-600">Admin logout</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
