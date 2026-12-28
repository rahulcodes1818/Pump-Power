import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  BookOpen, Download, FileSpreadsheet, RefreshCw, TriangleAlert, CircleCheck,
  Cable, History, ListChecks, Settings2, Send, Trash2, Info,
} from "lucide-react";
import { api, type ApiResponse } from "./api";

type Rec = ApiResponse<typeof api, "getState">["records"][number];
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const r2 = (n: number) => Math.round(n * 100) / 100;
const dstr = (r: Rec, k: string) => String(r.data[k] ?? "");
const dnum = (r: Rec, k: string) => Number(r.data[k] ?? 0) || 0;
const isSim = (r: Rec) => dnum(r, "simulated") === 1 || r.title.startsWith("[SIMULATOR]");
const todayStr = () => new Date().toISOString().slice(0, 10);
const shiftDay = (base: string, days: number) => {
  const d = new Date(`${base}T00:00:00`); d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const xesc = (v: string | number) => String(v)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");

// ---------------- Ledger mapping ----------------
export interface TallyMapping {
  company: string; cash: string; bank: string; upi: string; card: string;
  salesPetrol: string; salesDiesel: string; salesOther: string; shopSales: string;
  fuelPurchase: string; salary: string; cashShortage: string; cashExcess: string;
  journalContra: string; expenseDefault: string;
}
const DEFAULT_MAPPING: TallyMapping = {
  company: "", cash: "Cash", bank: "Bank", upi: "UPI / Online Collection", card: "Card Collection",
  salesPetrol: "Sales — Petrol (MS)", salesDiesel: "Sales — Diesel (HSD)",
  salesOther: "Sales — Other Fuel", shopSales: "Sales — Shop & Lubricants",
  fuelPurchase: "Fuel Purchase", salary: "Salary & Wages",
  cashShortage: "Cash Shortage", cashExcess: "Cash Excess",
  journalContra: "Suspense Account", expenseDefault: "General Expenses",
};
const MAPPING_FIELDS: { key: keyof TallyMapping; label: string; hint: string }[] = [
  { key: "company", label: "Tally company name (exact, as in Tally Prime)", hint: "Leave blank to import into whichever company is open in Tally." },
  { key: "cash", label: "Cash ledger", hint: "Tally default: Cash" },
  { key: "bank", label: "Bank ledger", hint: "Your bank account ledger name in Tally" },
  { key: "upi", label: "UPI collection ledger", hint: "Where UPI receipts are debited (often the bank ledger itself)" },
  { key: "card", label: "Card collection ledger", hint: "Card/wallet settlements" },
  { key: "salesPetrol", label: "Sales ledger — Petrol (MS)", hint: "" },
  { key: "salesDiesel", label: "Sales ledger — Diesel (HSD)", hint: "" },
  { key: "salesOther", label: "Sales ledger — Power / other fuel", hint: "" },
  { key: "shopSales", label: "Sales ledger — Shop & lubricants (POS)", hint: "" },
  { key: "fuelPurchase", label: "Fuel purchase ledger", hint: "" },
  { key: "salary", label: "Salary ledger (payroll payments)", hint: "" },
  { key: "cashShortage", label: "Cash shortage ledger (journal)", hint: "" },
  { key: "cashExcess", label: "Cash excess ledger (journal)", hint: "" },
  { key: "journalContra", label: "Suspense / journal contra ledger", hint: "Used when collections exceed recorded sales — accountant clears it" },
  { key: "expenseDefault", label: "Default expense ledger", hint: "Expense category becomes its own ledger when set on the expense" },
];

// ---------------- Voucher model ----------------
export interface VEntry { ledger: string; debit: number; credit: number }
export interface Voucher {
  guid: string; type: string; number: string; date: string; party: string;
  narration: string; sourceRef: string; entries: VEntry[]; amount: number;
}
export type VoucherKind = "sales" | "creditslips" | "receipts" | "payments" | "purchase" | "journal" | "contra";
const KIND_LABELS: { key: VoucherKind; label: string }[] = [
  { key: "sales", label: "Sales (daily fuel + POS)" },
  { key: "creditslips", label: "Credit slips (separate sales vouchers)" },
  { key: "receipts", label: "Receipts (credit collections)" },
  { key: "payments", label: "Payments (expenses, salary, supplier)" },
  { key: "purchase", label: "Purchase (fuel invoices)" },
  { key: "journal", label: "Journal (cash short/excess, journal entries)" },
  { key: "contra", label: "Contra (cash deposited in bank)" },
];

function salesLedgerFor(product: string, m: TallyMapping): string {
  const p = product.toLowerCase();
  if (p.includes("power") || p.includes("premium") || p.includes("xp")) return m.salesOther;
  if (p.includes("diesel") || p.includes("hsd")) return m.salesDiesel;
  if (p.includes("petrol") || p.includes("ms")) return m.salesPetrol;
  return m.salesOther;
}
function modeLedger(mode: string, m: TallyMapping): string {
  const s = mode.toLowerCase();
  if (s.includes("upi") || s.includes("online") || s.includes("qr")) return m.upi;
  if (s.includes("card") || s.includes("wallet") || s.includes("pos")) return m.card;
  if (s.includes("bank") || s.includes("transfer") || s.includes("neft") || s.includes("rtgs") || s.includes("imps") || s.includes("cheque")) return m.bank;
  return m.cash;
}
const entry = (ledger: string, debit: number, credit: number): VEntry => ({ ledger, debit: r2(debit), credit: r2(credit) });

export function buildVouchers(
  records: Rec[], m: TallyMapping,
  opts: { from: string; to: string; kinds: Set<VoucherKind> },
): { vouchers: Voucher[]; warnings: string[] } {
  const warnings: string[] = [];
  const vouchers: Voucher[] = [];
  const inRange = (r: Rec) => Boolean(r.date) && r.date >= opts.from && r.date <= opts.to && !isSim(r);
  const byModule = (id: string) => records.filter((r) => r.module === id && inRange(r));
  const creditSeparate = opts.kinds.has("creditslips");
  const slips = byModule("creditslips").filter((r) => r.amount > 0 && r.status !== "Cancelled");
  const slipByDate = new Map<string, Rec[]>();
  for (const s of slips) slipByDate.set(s.date, [...(slipByDate.get(s.date) ?? []), s]);

  // ---- Daily fuel sales from meter readings (authoritative; sales-module
  // summaries of the same day are NOT also exported — that would double-count).
  if (opts.kinds.has("sales")) {
    const meters = byModule("meter");
    const byDate = new Map<string, Rec[]>();
    for (const r of meters) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r]);
    const dates = [...byDate.keys()].sort();
    if (!dates.length) {
      const salesRows = byModule("sales").filter((r) => r.amount > 0);
      if (salesRows.length) warnings.push("No meter readings in this range — daily sales vouchers were built from Daily Fuel Sales entries instead. Enter meter readings for product-wise accuracy.");
      const sByDate = new Map<string, Rec[]>();
      for (const r of salesRows) sByDate.set(r.date, [...(sByDate.get(r.date) ?? []), r]);
      for (const date of [...sByDate.keys()].sort()) {
        const rows = sByDate.get(date) ?? [];
        const summary = rows.filter((r) => !r.product);
        const use = summary.length ? summary : rows;
        const credits = new Map<string, number>();
        for (const r of use) credits.set(salesLedgerFor(r.product, m), r2((credits.get(salesLedgerFor(r.product, m)) ?? 0) + r.amount));
        pushDailySales(date, credits, "");
      }
    }
    for (const date of dates) {
      const rows = byDate.get(date) ?? [];
      const credits = new Map<string, number>();
      const litresNote: string[] = [];
      for (const r of rows) {
        const litres = r.qty || Math.max(0, dnum(r, "closing") - dnum(r, "opening") - dnum(r, "testing"));
        const amount = r.amount > 0 ? r.amount : r2(litres * dnum(r, "price"));
        if (amount <= 0) continue;
        const ledger = salesLedgerFor(r.product, m);
        credits.set(ledger, r2((credits.get(ledger) ?? 0) + amount));
        litresNote.push(`${r.product} ${Math.round(litres).toLocaleString("en-IN")} L`);
      }
      pushDailySales(date, credits, litresNote.join(", "));
    }
    function pushDailySales(date: string, creditsIn: Map<string, number>, note: string) {
      const credits = new Map(creditsIn);
      const daySlips = slipByDate.get(date) ?? [];
      if (creditSeparate) {
        // Credit portion is exported as its own slip vouchers; remove it from
        // the daily voucher so the same sale is never counted twice.
        for (const s of daySlips) {
          const ledger = salesLedgerFor(s.product, m);
          const left = r2((credits.get(ledger) ?? 0) - s.amount);
          if (left < 0) warnings.push(`${date}: credit slips (${inr(s.amount)}) exceed recorded ${s.product || "fuel"} sales — check meter/slip entries. Daily voucher reduced to zero for that product.`);
          credits.set(ledger, Math.max(0, left));
        }
      }
      const creditTotal = r2([...credits.values()].reduce((a, b) => a + b, 0));
      if (creditTotal <= 0) return;
      const upiAmt = r2(byModule("upi").filter((r) => r.date === date && ["Matched", "Settled"].includes(r.status)).reduce((s, r) => s + r.amount, 0));
      const cardAmt = r2(byModule("digital").filter((r) => r.date === date && ["Settled", "Matched", "Paid"].includes(r.status)).reduce((s, r) => s + r.amount, 0));
      const entries: VEntry[] = [];
      let allocated = 0;
      if (upiAmt > 0) { entries.push(entry(m.upi, upiAmt, 0)); allocated = r2(allocated + upiAmt); }
      if (cardAmt > 0) { entries.push(entry(m.card, cardAmt, 0)); allocated = r2(allocated + cardAmt); }
      if (!creditSeparate) {
        const partyTotals = new Map<string, number>();
        for (const s of daySlips) partyTotals.set(s.party || "Credit Customer", r2((partyTotals.get(s.party || "Credit Customer") ?? 0) + s.amount));
        for (const [party, amt] of partyTotals) { entries.push(entry(party, amt, 0)); allocated = r2(allocated + amt); }
      }
      const cashDr = r2(creditTotal - allocated);
      if (cashDr > 0) entries.unshift(entry(m.cash, cashDr, 0));
      if (cashDr < 0) {
        warnings.push(`${date}: UPI/card/credit collections (${inr(allocated)}) exceed recorded sales (${inr(creditTotal)}) by ${inr(-cashDr)} — excess parked in ${m.journalContra} for the accountant to clear.`);
        entries.push(entry(m.journalContra, 0, -cashDr));
      }
      for (const [ledger, amt] of credits) if (amt > 0) entries.push(entry(ledger, 0, amt));
      vouchers.push({
        guid: `pp-sales-${date.replaceAll("-", "")}`, type: "Sales",
        number: `PP-S-${date.replaceAll("-", "")}`, date, party: m.cash,
        narration: `Daily fuel sales ${date}${note ? ` — ${note}` : ""} (Pump Power)`,
        sourceRef: `meter:${date}`, entries, amount: creditTotal,
      });
    }
    // POS / shop sales, one voucher each
    for (const r of byModule("pos").filter((x) => x.amount > 0 && x.status !== "Cancelled")) {
      vouchers.push({
        guid: `pp-pos-${r.id}`, type: "Sales", number: `PP-POS-${r.id}`, date: r.date,
        party: modeLedger(dstr(r, "mode"), m), narration: `${r.title} (Pump Power POS)`,
        sourceRef: `pos:${r.id}`, amount: r2(r.amount),
        entries: [entry(modeLedger(dstr(r, "mode"), m), r.amount, 0), entry(m.shopSales, 0, r.amount)],
      });
    }
  }

  // ---- Credit slips as separate Sales vouchers (Dr party / Cr sales)
  if (creditSeparate) {
    for (const s of slips) {
      const party = s.party || "Credit Customer";
      vouchers.push({
        guid: `pp-creditslip-${s.id}`, type: "Sales", number: `PP-CS-${s.id}`, date: s.date,
        party, narration: `Credit slip — ${s.title}${dstr(s, "vehicle") ? `, vehicle ${dstr(s, "vehicle")}` : ""}${dstr(s, "driver") ? `, driver ${dstr(s, "driver")}` : ""} (Pump Power)`,
        sourceRef: `creditslips:${s.id}`, amount: r2(s.amount),
        entries: [entry(party, s.amount, 0), entry(salesLedgerFor(s.product, m), 0, s.amount)],
      });
    }
  }

  // ---- Receipts: credit collections (negative credit-slip payment rows)
  if (opts.kinds.has("receipts")) {
    for (const r of byModule("creditslips").filter((x) => x.amount < 0)) {
      const amt = r2(-r.amount); const party = r.party || "Credit Customer";
      const dr = modeLedger(dstr(r, "mode") || "Bank transfer", m);
      vouchers.push({
        guid: `pp-receipt-${r.id}`, type: "Receipt", number: `PP-R-${r.id}`, date: r.date,
        party, narration: `Credit payment received — ${party} (Pump Power)`,
        sourceRef: `creditslips:${r.id}`, amount: amt,
        entries: [entry(dr, amt, 0), entry(party, 0, amt)],
      });
    }
    for (const r of byModule("cash").filter((x) => x.amount > 0 && x.status === "Received" && !x.title.toLowerCase().startsWith("cash received"))) {
      const cr = r.party || m.journalContra;
      vouchers.push({
        guid: `pp-cashreceipt-${r.id}`, type: "Receipt", number: `PP-RC-${r.id}`, date: r.date,
        party: cr, narration: `${r.title} (Pump Power)`, sourceRef: `cash:${r.id}`,
        amount: r2(r.amount), entries: [entry(m.cash, r.amount, 0), entry(cr, 0, r.amount)],
      });
    }
  }

  // ---- Payments: expenses, petty cash, salary, supplier payments
  if (opts.kinds.has("payments")) {
    for (const r of byModule("expenses").filter((x) => x.amount > 0 && x.status !== "Cancelled")) {
      const cat = dstr(r, "category").trim();
      const dr = cat ? `${cat} Expenses` : m.expenseDefault;
      const cr = modeLedger(dstr(r, "mode") || (r.party.toLowerCase().includes("bank") ? "Bank" : "Cash"), m);
      vouchers.push({
        guid: `pp-expense-${r.id}`, type: "Payment", number: `PP-E-${r.id}`, date: r.date,
        party: cr, narration: `${r.title}${cat ? ` (${cat})` : ""} (Pump Power expense)`,
        sourceRef: `expenses:${r.id}`, amount: r2(r.amount),
        entries: [entry(dr, r.amount, 0), entry(cr, 0, r.amount)],
      });
    }
    for (const r of byModule("pettycash").filter((x) => x.amount > 0 && !x.title.toLowerCase().includes("float") && x.status !== "Active")) {
      vouchers.push({
        guid: `pp-petty-${r.id}`, type: "Payment", number: `PP-PC-${r.id}`, date: r.date,
        party: m.cash, narration: `${r.title} (Pump Power petty cash)`, sourceRef: `pettycash:${r.id}`,
        amount: r2(r.amount), entries: [entry(m.expenseDefault, r.amount, 0), entry(m.cash, 0, r.amount)],
      });
    }
    for (const r of byModule("payroll").filter((x) => x.amount > 0 && x.status === "Paid")) {
      const net = r2(r.amount - dnum(r, "deductions"));
      if (net <= 0) continue;
      const cr = modeLedger(dstr(r, "mode") || "Cash", m);
      vouchers.push({
        guid: `pp-salary-${r.id}`, type: "Payment", number: `PP-SAL-${r.id}`, date: r.date,
        party: cr, narration: `Salary — ${r.party || r.title}${dnum(r, "deductions") ? ` (after deductions ${inr(dnum(r, "deductions"))})` : ""} (Pump Power)`,
        sourceRef: `payroll:${r.id}`, amount: net,
        entries: [entry(m.salary, net, 0), entry(cr, 0, net)],
      });
    }
    for (const r of byModule("purchase").filter((x) => x.amount > 0 && x.status === "Paid")) {
      const party = r.party || "Fuel Supplier";
      vouchers.push({
        guid: `pp-supplierpay-${r.id}`, type: "Payment", number: `PP-SP-${r.id}`, date: r.date,
        party, narration: `Supplier payment — ${r.title} (Pump Power)`, sourceRef: `purchase:${r.id}`,
        amount: r2(r.amount), entries: [entry(party, r.amount, 0), entry(m.bank, 0, r.amount)],
      });
    }
  }

  // ---- Purchase invoices
  if (opts.kinds.has("purchase")) {
    for (const r of byModule("purchase").filter((x) => x.amount > 0 && x.status !== "Cancelled")) {
      const party = r.party || "Fuel Supplier";
      vouchers.push({
        guid: `pp-purchase-${r.id}`, type: "Purchase", number: `PP-P-${r.id}`, date: r.date,
        party, narration: `${r.title} (Pump Power)`, sourceRef: `purchase:${r.id}`,
        amount: r2(r.amount), entries: [entry(m.fuelPurchase, r.amount, 0), entry(party, 0, r.amount)],
      });
    }
  }

  // ---- Journal: cash short/excess + explicit journal entries only.
  // Accounting summary rows without explicit debit/credit ledgers are skipped
  // on purpose: exporting them would double-count sales/purchase.
  if (opts.kinds.has("journal")) {
    for (const r of byModule("cashtally")) {
      const variance = dnum(r, "actual") || dnum(r, "expected") ? r2(dnum(r, "actual") - dnum(r, "expected")) : r2(r.amount);
      if (Math.abs(variance) < 1) continue;
      const amt = Math.abs(variance);
      vouchers.push({
        guid: `pp-cashvar-${r.id}`, type: "Journal", number: `PP-J-CT-${r.id}`, date: r.date,
        party: m.cash, narration: `Cash ${variance < 0 ? "shortage" : "excess"} as per cash tally ${r.date} (Pump Power)`,
        sourceRef: `cashtally:${r.id}`, amount: amt,
        entries: variance < 0
          ? [entry(m.cashShortage, amt, 0), entry(m.cash, 0, amt)]
          : [entry(m.cash, amt, 0), entry(m.cashExcess, 0, amt)],
      });
    }
    let skippedJournals = 0;
    for (const r of byModule("accounting").filter((x) => x.amount !== 0)) {
      const dr = dstr(r, "debitLedger").trim(); const cr = dstr(r, "creditLedger").trim();
      if (!dr || !cr) { skippedJournals++; continue; }
      const amt = Math.abs(r2(r.amount));
      vouchers.push({
        guid: `pp-journal-${r.id}`, type: "Journal", number: `PP-J-${r.id}`, date: r.date,
        party: dr, narration: `${r.title} (Pump Power journal)`, sourceRef: `accounting:${r.id}`,
        amount: amt, entries: [entry(dr, amt, 0), entry(cr, 0, amt)],
      });
    }
    if (skippedJournals) warnings.push(`${skippedJournals} Accounting row(s) skipped: journal vouchers need explicit Debit Ledger + Credit Ledger (set them in Accounting module). Summary rows are never exported — they would double-count sales/purchase.`);
  }

  // ---- Contra: cash deposited in bank
  if (opts.kinds.has("contra")) {
    for (const r of byModule("bank").filter((x) => x.amount > 0 && (x.status === "Deposited" || x.title.toLowerCase().includes("deposit")))) {
      vouchers.push({
        guid: `pp-contra-${r.id}`, type: "Contra", number: `PP-CT-${r.id}`, date: r.date,
        party: m.bank, narration: `${r.title} — cash deposited in bank (Pump Power)`,
        sourceRef: `bank:${r.id}`, amount: r2(r.amount),
        entries: [entry(m.bank, r.amount, 0), entry(m.cash, 0, r.amount)],
      });
    }
  }

  // Balance check — a voucher that does not balance must never reach Tally.
  const balanced: Voucher[] = [];
  for (const v of vouchers) {
    const dr = r2(v.entries.reduce((s, e) => s + e.debit, 0));
    const cr = r2(v.entries.reduce((s, e) => s + e.credit, 0));
    if (Math.abs(dr - cr) > 0.01) warnings.push(`Voucher ${v.number} does not balance (Dr ${inr(dr)} vs Cr ${inr(cr)}) — excluded from export. Fix the source entry.`);
    else if (dr > 0) balanced.push(v);
  }
  balanced.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  return { vouchers: balanced, warnings };
}

// ---------------- Tally XML ----------------
function voucherXml(v: Voucher): string {
  const ymd = v.date.replaceAll("-", "");
  const lines = v.entries.map((e) => {
    const isDebit = e.debit > 0;
    const amt = isDebit ? -e.debit : e.credit;
    return `        <ALLLEDGERENTRIES.LIST>\n          <LEDGERNAME>${xesc(e.ledger)}</LEDGERNAME>\n          <ISDEEMEDPOSITIVE>${isDebit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>\n          <AMOUNT>${amt.toFixed(2)}</AMOUNT>\n        </ALLLEDGERENTRIES.LIST>`;
  }).join("\n");
  return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">\n      <VOUCHER REMOTEID="${xesc(v.guid)}" VCHTYPE="${xesc(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">\n        <DATE>${ymd}</DATE>\n        <GUID>${xesc(v.guid)}</GUID>\n        <NARRATION>${xesc(v.narration)}</NARRATION>\n        <VOUCHERTYPENAME>${xesc(v.type)}</VOUCHERTYPENAME>\n        <VOUCHERNUMBER>${xesc(v.number)}</VOUCHERNUMBER>\n        <PARTYLEDGERNAME>${xesc(v.party)}</PARTYLEDGERNAME>\n        <EFFECTIVEDATE>${ymd}</EFFECTIVEDATE>\n${lines}\n      </VOUCHER>\n    </TALLYMESSAGE>`;
}
export function tallyEnvelope(vouchers: Voucher[], company: string): string {
  const companyVar = company.trim()
    ? `\n        <STATICVARIABLES>\n          <SVCURRENTCOMPANY>${xesc(company.trim())}</SVCURRENTCOMPANY>\n        </STATICVARIABLES>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>\n  <HEADER>\n    <TALLYREQUEST>Import Data</TALLYREQUEST>\n  </HEADER>\n  <BODY>\n    <IMPORTDATA>\n      <REQUESTDESC>\n        <REPORTNAME>Vouchers</REPORTNAME>${companyVar}\n      </REQUESTDESC>\n      <REQUESTDATA>\n${vouchers.map(voucherXml).join("\n")}\n      </REQUESTDATA>\n    </IMPORTDATA>\n  </BODY>\n</ENVELOPE>\n`;
}
export function tallyMastersXml(ledgers: { name: string; parent: string }[], company: string): string {
  const companyVar = company.trim()
    ? `\n        <STATICVARIABLES>\n          <SVCURRENTCOMPANY>${xesc(company.trim())}</SVCURRENTCOMPANY>\n        </STATICVARIABLES>`
    : "";
  const msgs = ledgers.map((l) =>
    `    <TALLYMESSAGE xmlns:UDF="TallyUDF">\n      <LEDGER NAME="${xesc(l.name)}" ACTION="Create">\n        <NAME>${xesc(l.name)}</NAME>\n        <PARENT>${xesc(l.parent)}</PARENT>\n      </LEDGER>\n    </TALLYMESSAGE>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>\n  <HEADER>\n    <TALLYREQUEST>Import Data</TALLYREQUEST>\n  </HEADER>\n  <BODY>\n    <IMPORTDATA>\n      <REQUESTDESC>\n        <REPORTNAME>All Masters</REPORTNAME>${companyVar}\n      </REQUESTDESC>\n      <REQUESTDATA>\n${msgs}\n      </REQUESTDATA>\n    </IMPORTDATA>\n  </BODY>\n</ENVELOPE>\n`;
}
function ledgerMasters(records: Rec[], m: TallyMapping, vouchers: Voucher[]): { name: string; parent: string }[] {
  const map = new Map<string, string>();
  const add = (name: string, parent: string) => { if (name.trim() && !map.has(name.trim())) map.set(name.trim(), parent); };
  add(m.cash, "Cash-in-Hand"); add(m.bank, "Bank Accounts"); add(m.upi, "Bank Accounts"); add(m.card, "Bank Accounts");
  add(m.salesPetrol, "Sales Accounts"); add(m.salesDiesel, "Sales Accounts");
  add(m.salesOther, "Sales Accounts"); add(m.shopSales, "Sales Accounts");
  add(m.fuelPurchase, "Purchase Accounts"); add(m.salary, "Indirect Expenses");
  add(m.cashShortage, "Indirect Expenses"); add(m.cashExcess, "Indirect Income");
  add(m.journalContra, "Suspense A/c"); add(m.expenseDefault, "Indirect Expenses");
  for (const r of records.filter((x) => x.module === "creditcustomers" && !isSim(x))) add(r.title, "Sundry Debtors");
  for (const r of records.filter((x) => x.module === "supplier" && !isSim(x))) add(r.title, "Sundry Creditors");
  for (const v of vouchers) for (const e of v.entries) {
    if (!map.has(e.ledger)) {
      const parent = v.type === "Sales" && e.credit > 0 ? "Sales Accounts"
        : e.ledger.toLowerCase().includes("expense") ? "Indirect Expenses"
        : v.type === "Purchase" && e.credit > 0 ? "Sundry Creditors"
        : "Sundry Debtors";
      add(e.ledger, parent);
    }
  }
  return [...map.entries()].map(([name, parent]) => ({ name, parent })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------- Excel (SpreadsheetML .xls, opens in Excel) ----------------
function sheetXml(name: string, rows: (string | number)[][]): string {
  const body = rows.map((row) => `    <Row>${row.map((c) =>
    typeof c === "number"
      ? `<Cell><Data ss:Type="Number">${c}</Data></Cell>`
      : `<Cell><Data ss:Type="String">${xesc(c)}</Data></Cell>`).join("")}</Row>`).join("\n");
  return `  <Worksheet ss:Name="${xesc(name)}">\n    <Table>\n${body}\n    </Table>\n  </Worksheet>`;
}
function excelFile(sheets: { name: string; rows: (string | number)[][] }[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n${sheets.map((s) => sheetXml(s.name, s.rows)).join("\n")}\n</Workbook>\n`;
}
const EXCEL_HEAD = ["Date", "Voucher Type Name", "Voucher Number", "Party Ledger Name", "Ledger Name", "Debit Amount", "Credit Amount", "Narration", "Pump Power GUID"];
function excelRows(vouchers: Voucher[]): (string | number)[][] {
  const rows: (string | number)[][] = [EXCEL_HEAD];
  for (const v of vouchers) for (const e of v.entries) {
    rows.push([v.date, v.type, v.number, v.party, e.ledger, e.debit || "", e.credit || "", v.narration, v.guid]);
  }
  return rows;
}
const EXCEL_INSTRUCTIONS: (string | number)[][] = [
  ["Tally Prime Excel import — Pump Power"],
  ["1. Open Tally Prime and open the correct company."],
  ["2. Gateway of Tally > Import Data > Vouchers > Excel."],
  ["3. Select this file, sheet 'Vouchers'. Map columns: Date, Voucher Type Name, Voucher Number, Party Ledger Name, Ledger Name, Debit Amount, Credit Amount, Narration."],
  ["4. Rows with the same Date + Voucher Type + Voucher Number form ONE voucher (one row per ledger entry)."],
  ["5. Ledgers must already exist in Tally, or import the Ledger Masters XML from Pump Power first (Import Data > Masters)."],
  ["6. Do NOT import the same file twice — that creates duplicate vouchers in Tally. Pump Power GUID column identifies each voucher; keep export history to avoid re-importing a range."],
  ["7. Take a Tally backup before every import."],
];

// ---------------- Local gateway agent script (runs on client PC) ----------------
function gatewayScript(host: string, port: number, company: string): string {
  return `// Pump Power -> Tally Prime local gateway agent (Node.js 18+, no packages)
// ---------------------------------------------------------------------------
// Runs on the SAME computer as Tally Prime (or same LAN). It pulls queued
// vouchers from Pump Power, pushes each one to Tally's XML HTTP interface,
// and reports Tally's real result back. Nothing is marked synced unless
// Tally itself accepts the voucher.
//
// Setup:
//  1. Install Node.js 18+ on the Tally computer.
//  2. In Tally Prime: F1 (Help) > Settings > Connectivity > Client/Server
//     configuration: set "TallyPrime acts as" = Server, Port = ${port}.
//     (Menu names vary slightly by Tally Prime release; ODBC is for reading
//     data OUT of Tally — voucher push uses this XML server.)
//  3. Generate the gateway token in Pump Power > Hardware & Integrations.
//  4. Set environment variables and run:  node pumppower-tally-gateway.mjs
//       PP_ACTIONS_URL   Pump Power actions endpoint (from your provider)
//       PP_GATEWAY_TOKEN token from step 3
//       TALLY_HOST       default ${host}
//       TALLY_PORT       default ${port}
//       TALLY_COMPANY    default "${company || "(company set in Pump Power)"}"
//       POLL_SECONDS     default 60
//  5. Keep this window/service running while Tally is open. Use Windows
//     Task Scheduler / NSSM to run it as a service if desired.
const PP_URL = process.env.PP_ACTIONS_URL || "";
const TOKEN = process.env.PP_GATEWAY_TOKEN || "";
const TALLY_HOST = process.env.TALLY_HOST || "${host}";
const TALLY_PORT = Number(process.env.TALLY_PORT || ${port});
const POLL = Math.max(15, Number(process.env.POLL_SECONDS || 60)) * 1000;
if (!PP_URL || !TOKEN) { console.error("Set PP_ACTIONS_URL and PP_GATEWAY_TOKEN first."); process.exit(1); }

async function pp(action, args) {
  const res = await fetch(PP_URL, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args: { ...args, gatewayToken: TOKEN } }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(action + " failed: " + JSON.stringify(body).slice(0, 300));
  return body.data ?? body;
}
async function tallyPost(xml) {
  const res = await fetch("http://" + TALLY_HOST + ":" + TALLY_PORT, {
    method: "POST", headers: { "content-type": "text/xml;charset=utf-8" }, body: xml,
    signal: AbortSignal.timeout(20000),
  });
  return await res.text();
}
function tallyResult(text) {
  const grab = (tag) => { const m = text.match(new RegExp("<" + tag + ">([^<]*)</" + tag + ">", "i")); return m ? m[1].trim() : ""; };
  const created = Number(grab("CREATED") || 0), altered = Number(grab("ALTERED") || 0);
  const exceptions = Number(grab("EXCEPTIONS") || 0);
  const lineError = grab("LINEERROR");
  if ((created + altered) > 0 && exceptions === 0) return { ok: true, message: "Tally created " + created + ", altered " + altered };
  return { ok: false, message: lineError || ("Tally exceptions=" + exceptions + " created=" + created + " altered=" + altered) };
}
async function probeTally() {
  try {
    const xml = '<?xml version="1.0"?><ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>List of Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="List of Companies"><TYPE>Company</TYPE><FETCH>Name</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>';
    const text = await tallyPost(xml);
    const m = text.match(/<NAME>([^<]+)<\\/NAME>/i);
    return { reachable: /ENVELOPE|COMPANY/i.test(text), company: m ? m[1].trim() : "" };
  } catch { return { reachable: false, company: "" }; }
}
async function cycle() {
  const probe = await probeTally();
  const hb = await pp("tallyGatewayHeartbeat", { tallyReachable: probe.reachable, company: probe.company,
    detail: probe.reachable ? "Tally XML server responded on " + TALLY_HOST + ":" + TALLY_PORT : "Tally XML server not reachable on " + TALLY_HOST + ":" + TALLY_PORT });
  console.log(new Date().toISOString(), "heartbeat tallyReachable=" + probe.reachable, "queued=" + hb.queued, "enabled=" + hb.enabled);
  if (!probe.reachable || !hb.enabled) return;
  const pull = await pp("tallySyncPull", { limit: 50 });
  if (!pull.vouchers.length) return;
  const results = [];
  for (const v of pull.vouchers) {
    try {
      const text = await tallyPost(v.xml);
      const r = tallyResult(text);
      results.push({ guid: v.guid, ok: r.ok, message: r.message, tallyVoucherId: "" });
      console.log(" ", v.voucherType, v.voucherNumber, r.ok ? "SYNCED" : "FAILED: " + r.message);
    } catch (e) {
      results.push({ guid: v.guid, ok: false, message: "Gateway could not reach Tally: " + e.message, tallyVoucherId: "" });
    }
  }
  await pp("tallySyncAck", { results });
}
console.log("Pump Power Tally gateway started. Tally at " + TALLY_HOST + ":" + TALLY_PORT + ", poll " + POLL / 1000 + "s");
for (;;) { try { await cycle(); } catch (e) { console.error(new Date().toISOString(), e.message); } await new Promise((r) => setTimeout(r, POLL)); }
`;
}

// ---------------- Page ----------------
const input = "mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5";
const btn = "rounded-full bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";
const btnOrange = "rounded-full bg-orange-500 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50";
const box = "mt-3 rounded-2xl bg-[var(--surface)] p-4 shadow-sm";

export function TallyPanel(props: {
  records: Rec[]; settings: Record<string, string>;
  adminToken: string; sessionToken: string; isAdmin: boolean;
  flash: (m: string) => void; invalidate: () => void;
  go: (id: string) => void; pumpName: string; demo: boolean; openAdmin: () => void;
}) {
  const { records, settings, flash, invalidate } = props;
  const tokens = { sessionToken: props.sessionToken || undefined, adminToken: props.adminToken || undefined };
  const savedMapping = useMemo<TallyMapping>(() => {
    try { return { ...DEFAULT_MAPPING, ...(JSON.parse(settings["tallyMapping"] ?? "{}") as Partial<TallyMapping>) }; }
    catch { return DEFAULT_MAPPING; }
  }, [settings]);
  const [mapDraft, setMapDraft] = useState<TallyMapping | null>(null);
  const mapping = mapDraft ?? savedMapping;

  const [from, setFrom] = useState(() => shiftDay(todayStr(), -29));
  const [to, setTo] = useState(todayStr());
  const [kinds, setKinds] = useState<Set<VoucherKind>>(() => new Set(KIND_LABELS.map((k) => k.key)));
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [showMapping, setShowMapping] = useState(false);

  // sync settings draft
  const [syncDraft, setSyncDraft] = useState<Record<string, string>>({});
  const syncVal = (k: string, dflt = "") => syncDraft[k] ?? settings[k] ?? dflt;

  const { vouchers, warnings } = useMemo(
    () => buildVouchers(records, mapping, { from, to, kinds }),
    [records, mapping, from, to, kinds],
  );
  const selected = vouchers.filter((v) => !deselected.has(v.guid));
  const queue = records.filter((r) => r.module === "tallyqueue");
  const queueByGuid = useMemo(() => new Map(queue.map((r) => [dstr(r, "guid"), r])), [queue]);
  const history = records.filter((r) => r.module === "tallyexports").slice().reverse();
  const masters = useMemo(() => ledgerMasters(records, mapping, vouchers), [records, mapping, vouchers]);

  const lastSeen = settings["tallyGatewayLastSeen"] ?? "";
  const heartbeatFresh = Boolean(lastSeen) && Date.now() - new Date(lastSeen).getTime() < 5 * 60000;
  const tallyReachable = settings["tallyReachable"] === "1";
  const syncConfigured = settings["tallySyncEnabled"] === "1" || Boolean(settings["tallyCompany"] || mapping.company);
  const lastSyncAt = queue.filter((r) => r.status === "Synced")
    .map((r) => dstr(r, "syncedAt") || r.updated_at).sort().at(-1) ?? "";
  const tallyLive = syncStatusConnected(heartbeatFresh, tallyReachable)
    && Boolean(lastSyncAt) && Date.now() - new Date(lastSyncAt).getTime() < 24 * 3600000;
  function syncStatusConnected(fresh: boolean, reachable: boolean) { return fresh && reachable; }
  const syncStatus = !syncConfigured ? "NOT CONFIGURED"
    : heartbeatFresh && tallyReachable ? "CONNECTED"
    : heartbeatFresh ? "DEGRADED"
    : lastSeen ? "OFFLINE" : "NOT CONNECTED";
  const queuedCount = queue.filter((r) => r.status === "Queued").length;
  const failedCount = queue.filter((r) => r.status === "Failed").length;
  const conflictCount = queue.filter((r) => r.status === "Conflict").length;
  const syncedCount = queue.filter((r) => r.status === "Synced").length;

  const saveSetting = useMutation({
    mutationFn: async (pairs: [string, string][]) => {
      for (const [key, value] of pairs) await api.saveSetting({ key, value, ...tokens });
    },
    onSuccess: () => { flash("Tally settings saved ✓"); setMapDraft(null); setSyncDraft({}); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Save failed — login may be required"),
  });
  const recordExport = useMutation({
    mutationFn: (a: Parameters<typeof api.recordTallyExport>[0]) => api.recordTallyExport(a),
    onSuccess: () => invalidate(),
    onError: (e) => flash(`File downloaded, but history could not be recorded: ${e instanceof Error ? e.message : "error"}`),
  });
  const queueMut = useMutation({
    mutationFn: (list: Voucher[]) => api.queueTallyVouchers({
      vouchers: list.map((v) => ({
        guid: v.guid, voucherType: v.type, voucherNumber: v.number, date: v.date,
        amount: v.amount, party: v.party, narration: v.narration, sourceRef: v.sourceRef,
        xml: tallyEnvelope([v], mapping.company),
      })), demo: props.demo, ...tokens,
    }),
    onSuccess: (r) => { flash(r.message); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Queue failed"),
  });
  const retryMut = useMutation({
    mutationFn: (a: { ids: number[]; asNew: boolean }) => api.retryTallyQueue({ ...a, ...tokens }),
    onSuccess: (r) => { flash(r.message); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Retry failed"),
  });
  const deleteMut = useMutation({
    mutationFn: (id: number) => api.deleteRecord({ id, version: queue.find((r) => r.id === id)?.version, ...tokens }),
    onSuccess: () => { flash("Removed from Tally queue"); invalidate(); },
    onError: (e) => flash(e instanceof Error ? e.message : "Delete failed"),
  });

  // Automatic queueing: when enabled, completed days (up to yesterday) are
  // queued automatically once per visit — no button press needed. GUID
  // dedupe makes repeats safe; changed-after-sync becomes a Conflict.
  const autoQueuedRef = useRef(false);
  useEffect(() => {
    if (autoQueuedRef.current) return;
    if (settings["tallyAutoQueue"] !== "1" || settings["tallySyncEnabled"] !== "1") return;
    if (!records.length) return;
    autoQueuedRef.current = true;
    const yesterday = shiftDay(todayStr(), -1);
    const last = settings["tallyLastAutoQueue"] ?? "";
    const start = last && last < yesterday ? shiftDay(last, 1) : yesterday;
    if (start > yesterday) return;
    const { vouchers: auto } = buildVouchers(records, savedMapping, {
      from: start, to: yesterday, kinds: new Set(KIND_LABELS.map((k) => k.key)),
    });
    void (async () => {
      if (auto.length) {
        const r = await api.queueTallyVouchers({
          vouchers: auto.map((v) => ({
            guid: v.guid, voucherType: v.type, voucherNumber: v.number, date: v.date,
            amount: v.amount, party: v.party, narration: v.narration, sourceRef: v.sourceRef,
            xml: tallyEnvelope([v], savedMapping.company),
          })), demo: props.demo, ...tokens,
        }).catch(() => null);
        if (r) flash(`Auto-queue: ${r.message}`);
      }
      await api.saveSetting({ key: "tallyLastAutoQueue", value: yesterday, ...tokens }).catch(() => undefined);
      invalidate();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records.length, settings["tallyAutoQueue"], settings["tallySyncEnabled"]]);

  const filePrefix = props.demo ? "DEMO-" : "";
  const exportXml = () => {
    if (!selected.length) { flash("No vouchers selected — adjust date range / types first."); return; }
    const filename = `${filePrefix}pumppower-tally-vouchers-${from}-to-${to}.xml`;
    download(filename, tallyEnvelope(selected, mapping.company), "application/xml;charset=utf-8");
    recordExport.mutate({
      format: "xml-vouchers", filename, fromDate: from, toDate: to,
      voucherTypes: [...new Set(selected.map((v) => v.type))].join(", "),
      voucherCount: selected.length,
      totalAmount: r2(selected.reduce((s, v) => s + v.amount, 0)), demo: props.demo, ...tokens,
    });
    flash(`Tally XML downloaded (${selected.length} vouchers) — import in Tally Prime: Gateway > Import Data > Vouchers.`);
  };
  const exportMasters = () => {
    const filename = `${filePrefix}pumppower-tally-ledgers.xml`;
    download(filename, tallyMastersXml(masters, mapping.company), "application/xml;charset=utf-8");
    recordExport.mutate({
      format: "xml-masters", filename, fromDate: from, toDate: to, voucherTypes: "Ledger masters",
      voucherCount: masters.length, totalAmount: 0, demo: props.demo, ...tokens,
    });
    flash(`Ledger masters XML downloaded (${masters.length} ledgers) — import once in Tally: Import Data > Masters, before vouchers.`);
  };
  const exportExcel = () => {
    if (!selected.length) { flash("No vouchers selected — adjust date range / types first."); return; }
    const filename = `${filePrefix}pumppower-tally-vouchers-${from}-to-${to}.xls`;
    download(filename, excelFile([
      { name: "Vouchers", rows: excelRows(selected) },
      { name: "Instructions", rows: EXCEL_INSTRUCTIONS },
      { name: "Ledger Mapping", rows: [["Pump Power", "Tally ledger"], ...MAPPING_FIELDS.map((f) => [f.label, mapping[f.key]])] },
    ]), "application/vnd.ms-excel;charset=utf-8");
    recordExport.mutate({
      format: "excel", filename, fromDate: from, toDate: to,
      voucherTypes: [...new Set(selected.map((v) => v.type))].join(", "),
      voucherCount: selected.length,
      totalAmount: r2(selected.reduce((s, v) => s + v.amount, 0)), demo: props.demo, ...tokens,
    });
    flash(`Tally Excel file downloaded (${selected.length} vouchers, one row per ledger entry).`);
  };
  const exportTemplate = () => {
    const filename = "pumppower-tally-excel-template.xls";
    download(filename, excelFile([
      { name: "Vouchers", rows: [EXCEL_HEAD,
        ["2026-12-27", "Sales", "PP-S-20261227", mapping.cash, mapping.cash, 100000, "", "EXAMPLE row — delete before import", "example-1"],
        ["2026-12-27", "Sales", "PP-S-20261227", mapping.cash, mapping.salesPetrol, "", 60000, "EXAMPLE row — same voucher number = same voucher", "example-1"],
        ["2026-12-27", "Sales", "PP-S-20261227", mapping.cash, mapping.salesDiesel, "", 40000, "EXAMPLE row — debit total must equal credit total", "example-1"],
      ] },
      { name: "Instructions", rows: EXCEL_INSTRUCTIONS },
      { name: "Ledger Mapping", rows: [["Pump Power", "Tally ledger"], ...MAPPING_FIELDS.map((f) => [f.label, mapping[f.key]])] },
    ]), "application/vnd.ms-excel;charset=utf-8");
    recordExport.mutate({
      format: "excel-template", filename, fromDate: "", toDate: "", voucherTypes: "Template",
      voucherCount: 0, totalAmount: 0, demo: false, ...tokens,
    });
    flash("Blank Tally Excel template downloaded (with 3 clearly-marked EXAMPLE rows to delete).");
  };

  const preset = (label: string, f: string, t: string) => (
    <button key={label} className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-3 py-1.5 text-[13px] font-bold"
      onClick={() => { setFrom(f); setTo(t); setDeselected(new Set()); }}>{label}</button>
  );
  const now = new Date();
  const monthStart = `${now.toISOString().slice(0, 7)}-01`;
  const lastMonthEnd = shiftDay(monthStart, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-2xl bg-[var(--navy)] p-3 text-white"><BookOpen size={24} /></span>
        <div className="min-w-[220px] flex-1">
          <h1 className="font-cond text-[26px] font-bold leading-tight sm:text-3xl">Tally Export &amp; Auto-Sync</h1>
          <p className="text-sm text-[var(--dim)]">{props.pumpName} · Sales, receipts, payments, expenses, credit slips, journal — for Tally Prime</p>
        </div>
        <span className={`rounded-full px-3 py-1.5 text-[13px] font-bold ${syncStatus === "CONNECTED" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-700"}`}>
          Auto-sync: {syncStatus}
        </span>
      </div>

      {props.demo && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-orange-100 px-4 py-3 text-sm font-semibold text-orange-900">
          <TriangleAlert size={18} className="mt-0.5 shrink-0" />
          <span>DEMO MODE: vouchers below are built from Sample Petrol Pump demo data. Files are named DEMO-… — do not import them into the client&apos;s real Tally company. Clear demo data and enter real entries first.</span>
        </div>
      )}

      <section className={box} aria-label="What works now">
        <h2 className="flex items-center gap-2 font-bold"><Info size={17} className="text-orange-500" /> Sach / Honest status — kya abhi kaam karta hai</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">
          <li><b>File export works now:</b> Tally XML vouchers + ledger masters + Excel file download from this page; accountant imports them directly in Tally Prime (Gateway of Tally → Import Data). No internet or Tally connection needed for this.</li>
          <li><b>Auto-sync is NOT faked:</b> it activates only when (1) Tally Prime is running on the client computer with its XML server enabled (default port 9000), and (2) the Pump Power local gateway agent on that computer is connected with the gateway token. Until a real gateway heartbeat reports Tally reachable, status stays <b>NOT CONNECTED / DEGRADED / OFFLINE</b> as applicable and no voucher is marked synced.</li>
          <li><b>No duplicates:</b> every voucher has a fixed GUID from its source entry. The sync queue blocks a second copy, Tally treats a repeated GUID as the same voucher, and simulator entries are never exported. Do not import the same XML/Excel file twice in Tally — check Export History below.</li>
          <li>Note: Tally&apos;s ODBC is for reading data <i>out</i> of Tally; pushing vouchers <i>in</i> uses Tally&apos;s XML HTTP interface (port 9000) via the gateway agent.</li>
        </ul>
      </section>

      <section className={box} aria-label="Export builder">
        <h2 className="flex items-center gap-2 font-bold"><ListChecks size={17} className="text-orange-500" /> 1 · Date range &amp; voucher types</h2>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          {preset("Today", todayStr(), todayStr())}
          {preset("Last 7 days", shiftDay(todayStr(), -6), todayStr())}
          {preset("Last 30 days", shiftDay(todayStr(), -29), todayStr())}
          {preset("This month", monthStart, todayStr())}
          {preset("Last month", lastMonthStart, lastMonthEnd)}
          <label className="text-sm font-semibold">From
            <input aria-label="Export from date" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setDeselected(new Set()); }} className={input} /></label>
          <label className="text-sm font-semibold">To
            <input aria-label="Export to date" type="date" value={to} onChange={(e) => { setTo(e.target.value); setDeselected(new Set()); }} className={input} /></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {KIND_LABELS.map((k) => (
            <label key={k.key} className="flex items-center gap-1.5 rounded-full bg-[var(--surface2)] px-3 py-1.5 text-[13px] font-semibold">
              <input type="checkbox" aria-label={`Include ${k.label}`} checked={kinds.has(k.key)}
                onChange={(e) => { const next = new Set(kinds); if (e.target.checked) next.add(k.key); else next.delete(k.key); setKinds(next); setDeselected(new Set()); }} />
              {k.label}
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Daily sales come from meter readings (product-wise), split Dr Cash / UPI / Card / credit parties. Credit slips are separate vouchers and are removed from the daily total — same sale is never counted twice. Unmatched UPI is not treated as received.
        </p>
      </section>

      <section className={box} aria-label="Voucher preview">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 font-bold">2 · Preview before export — {selected.length} of {vouchers.length} voucher(s), {inr(selected.reduce((s, v) => s + v.amount, 0))}</h2>
          <button className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[13px] font-bold" onClick={() => setDeselected(new Set())}>Select all</button>
          <button className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[13px] font-bold" onClick={() => setDeselected(new Set(vouchers.map((v) => v.guid)))}>Select none</button>
        </div>
        {warnings.length > 0 && (
          <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">
            {warnings.map((w) => <p key={w} className="flex items-start gap-1.5"><TriangleAlert size={15} className="mt-0.5 shrink-0" />{w}</p>)}
          </div>
        )}
        {!vouchers.length && (
          <p className="mt-3 text-sm text-[var(--dim)]">No vouchers in this range. Enter meter readings, credit slips, expenses or payments for these dates (or widen the range), then preview again. Nothing is invented to fill this list.</p>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b border-[var(--border)] text-[var(--dim)]">
              <th className="py-2 pr-2">Use</th><th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Voucher</th>
              <th className="py-2 pr-2">Ledger entries (Dr / Cr)</th><th className="py-2 pr-2 text-right">Amount</th><th className="py-2">Sync state</th>
            </tr></thead>
            <tbody>
              {vouchers.map((v) => {
                const q = queueByGuid.get(v.guid);
                return (
                  <tr key={v.guid} className="border-b border-[var(--border)] align-top">
                    <td className="py-2 pr-2">
                      <input type="checkbox" aria-label={`Include voucher ${v.number}`} checked={!deselected.has(v.guid)}
                        onChange={(e) => { const next = new Set(deselected); if (e.target.checked) next.delete(v.guid); else next.add(v.guid); setDeselected(next); }} />
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2">{v.date}</td>
                    <td className="py-2 pr-2"><b>{v.type}</b><br /><span className="text-[var(--dim)]">{v.number}</span></td>
                    <td className="py-2 pr-2">
                      {v.entries.map((e, i) => (
                        <span key={i} className="block">{e.debit > 0 ? "Dr" : "Cr"} {e.ledger} — {inr(e.debit || e.credit)}</span>
                      ))}
                      <span className="block text-xs text-[var(--dim)]">{v.narration}</span>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2 text-right font-bold">{inr(v.amount)}</td>
                    <td className="py-2">
                      {q ? <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${q.status === "Synced" ? "bg-green-100 text-green-800" : q.status === "Failed" || q.status === "Conflict" ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-800"}`}>{q.status}</span>
                        : <span className="text-xs text-[var(--dim)]">Not queued</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={btnOrange} onClick={exportXml} disabled={!selected.length}><Download size={15} className="mr-1 inline" />Download Tally XML vouchers</button>
          <button className={btn} onClick={exportMasters}><Download size={15} className="mr-1 inline" />Download ledger masters XML ({masters.length})</button>
          <button className={btn} onClick={exportExcel} disabled={!selected.length}><FileSpreadsheet size={15} className="mr-1 inline" />Download Excel for Tally import</button>
          <button className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold" onClick={exportTemplate}><FileSpreadsheet size={15} className="mr-1 inline" />Blank Excel template</button>
          <button className="rounded-full bg-green-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
            disabled={!selected.length || queueMut.isPending} onClick={() => queueMut.mutate(selected)}>
            <Send size={15} className="mr-1 inline" />{queueMut.isPending ? "Queueing…" : "Queue selected for auto-sync"}
          </button>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Import order in Tally Prime: first Ledger Masters XML once (Import Data → Masters), then Vouchers XML (Import Data → Vouchers). Take a Tally backup before importing. Queueing only stores vouchers here — they reach Tally only through the connected gateway agent below.
        </p>
      </section>

      <section className={box} aria-label="Ledger mapping">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex flex-1 items-center gap-2 font-bold"><Settings2 size={17} className="text-orange-500" /> 3 · Ledger mapping (Pump Power → Tally ledger names)</h2>
          <button className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[13px] font-bold" onClick={() => setShowMapping(!showMapping)}>
            {showMapping ? "Hide mapping" : "Show / edit mapping"}
          </button>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">Credit customers use their exact party name as the Tally ledger (Sundry Debtors); suppliers likewise (Sundry Creditors); expense category becomes “&lt;Category&gt; Expenses”. Match these names to the accountant&apos;s Tally chart of accounts.</p>
        {showMapping && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {MAPPING_FIELDS.map((f) => (
                <label key={f.key} className="text-sm font-semibold">{f.label}
                  <input aria-label={f.label} className={input} value={mapping[f.key]}
                    onChange={(e) => setMapDraft({ ...mapping, [f.key]: e.target.value })} />
                  {f.hint && <span className="mt-0.5 block text-xs font-normal text-[var(--dim)]">{f.hint}</span>}
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={btnOrange} disabled={!mapDraft || saveSetting.isPending}
                onClick={() => saveSetting.mutate([["tallyMapping", JSON.stringify(mapping)]])}>
                {saveSetting.isPending ? "Saving…" : "Save ledger mapping"}
              </button>
              <button className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold"
                onClick={() => setMapDraft({ ...DEFAULT_MAPPING, company: mapping.company })}>Reset to defaults</button>
            </div>
          </>
        )}
      </section>

      <section className={box} aria-label="Auto-sync settings and queue">
        <h2 className="flex items-center gap-2 font-bold"><Cable size={17} className="text-orange-500" /> 4 · Auto-sync (local gateway on client computer)</h2>
        <div className={`mt-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${syncStatus === "CONNECTED" ? "bg-green-50 text-green-900" : "bg-red-50 text-red-800"}`}>
          {syncStatus === "CONNECTED"
            ? `CONNECTED${tallyLive ? " · LIVE" : ""} — gateway heartbeat ${lastSeen.slice(0, 16).replace("T", " ")} UTC, Tally company “${settings["tallyCompanySeen"] || mapping.company || "—"}” reachable${lastSyncAt ? `; last successful sync ${lastSyncAt.slice(0, 16).replace("T", " ")} UTC` : "; no successful sync yet, so not LIVE"}. Queued vouchers will be pushed automatically by the gateway.`
              : syncStatus === "DEGRADED"
              ? `DEGRADED — gateway heartbeat is fresh (${lastSeen.slice(0, 16).replace("T", " ")} UTC) but Tally Prime is not reachable. Check Tally XML interface/company; file export still works.`
              : syncStatus === "OFFLINE"
              ? `OFFLINE — last gateway heartbeat ${lastSeen.slice(0, 16).replace("T", " ")} UTC is stale. Start the gateway agent on the client PC; file export still works.`
              : syncStatus === "NOT CONFIGURED"
              ? "NOT CONFIGURED — set Tally company/sync settings and install the gateway agent. File export works meanwhile."
              : "NOT CONNECTED — no gateway heartbeat received. Auto-sync activates only when Tally Prime is running on the client computer with its XML server enabled AND the Pump Power gateway agent below is running there with the gateway token. File export above works meanwhile."}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm font-semibold">Tally host (client PC / LAN IP)
            <input aria-label="Tally host" className={input} value={syncVal("tallyHost", "localhost")}
              onChange={(e) => setSyncDraft({ ...syncDraft, tallyHost: e.target.value })} /></label>
          <label className="text-sm font-semibold">Tally XML port
            <input aria-label="Tally port" className={input} inputMode="numeric" value={syncVal("tallyPort", "9000")}
              onChange={(e) => setSyncDraft({ ...syncDraft, tallyPort: e.target.value.replace(/[^0-9]/g, "") })} /></label>
          <label className="text-sm font-semibold">Schedule (gateway polling)
            <select aria-label="Tally sync schedule" className={input} value={syncVal("tallySchedule", "manual")}
              onChange={(e) => setSyncDraft({ ...syncDraft, tallySchedule: e.target.value })}>
              <option value="manual">Manual — queue from this page, gateway pushes</option>
              <option value="hourly">Hourly auto-queue + gateway push</option>
              <option value="daily">Daily auto-queue (completed days) + gateway push</option>
            </select></label>
          <label className="flex items-center gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm font-semibold">
            <input type="checkbox" aria-label="Enable Tally auto-sync" checked={syncVal("tallySyncEnabled") === "1"}
              onChange={(e) => setSyncDraft({ ...syncDraft, tallySyncEnabled: e.target.checked ? "1" : "0" })} />
            Auto-sync enabled (gateway may pull queue)
          </label>
          <label className="flex items-center gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm font-semibold">
            <input type="checkbox" aria-label="Auto-queue completed days" checked={syncVal("tallyAutoQueue") === "1"}
              onChange={(e) => setSyncDraft({ ...syncDraft, tallyAutoQueue: e.target.checked ? "1" : "0" })} />
            Auto-queue completed days automatically
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btnOrange} disabled={!Object.keys(syncDraft).length || saveSetting.isPending}
            onClick={() => saveSetting.mutate(Object.entries(syncDraft))}>
            {saveSetting.isPending ? "Saving…" : "Save sync settings"}
          </button>
          <button className={btn} onClick={() => download("pumppower-tally-gateway.mjs",
            gatewayScript(syncVal("tallyHost", "localhost") || "localhost", Number(syncVal("tallyPort", "9000")) || 9000, mapping.company),
            "text/javascript;charset=utf-8")}>
            <Download size={15} className="mr-1 inline" />Download gateway agent (Node.js)
          </button>
          <button className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold" onClick={() => props.go("integrations")}>
            Generate gateway token (Hardware &amp; Integrations)
          </button>
          <button className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold" onClick={invalidate}>
            <RefreshCw size={15} className="mr-1 inline" />Refresh status
          </button>
        </div>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-[var(--dim)]">
          <li>On the client computer: open Tally Prime, open the company, enable the XML server (F1 → Settings → Connectivity → Client/Server: “TallyPrime acts as” = Server, port {syncVal("tallyPort", "9000")}).</li>
          <li>Import Ledger Masters XML once so every mapped ledger exists.</li>
          <li>Install Node.js 18+, download the gateway agent above, set PP_ACTIONS_URL + PP_GATEWAY_TOKEN (token from Hardware &amp; Integrations), run <code>node pumppower-tally-gateway.mjs</code>.</li>
          <li>Status above turns CONNECTED only after the agent&apos;s real heartbeat confirms Tally responded. Then queued vouchers push automatically; failures show Tally&apos;s exact error with retry.</li>
        </ol>

        <h3 className="mt-5 font-bold">Sync queue — {queuedCount} queued · {syncedCount} synced · {failedCount} failed · {conflictCount} conflict</h3>
        {!queue.length && <p className="mt-1 text-sm text-[var(--dim)]">Queue is empty. Select vouchers in Preview and “Queue selected for auto-sync”, or enable auto-queue for completed days.</p>}
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b border-[var(--border)] text-[var(--dim)]">
              <th className="py-2 pr-2">Voucher</th><th className="py-2 pr-2">Date</th><th className="py-2 pr-2 text-right">Amount</th>
              <th className="py-2 pr-2">Status</th><th className="py-2 pr-2">Attempts / Tally message</th><th className="py-2">Action</th>
            </tr></thead>
            <tbody>
              {queue.slice().reverse().slice(0, 100).map((r) => (
                <tr key={r.id} className="border-b border-[var(--border)] align-top">
                  <td className="py-2 pr-2"><b>{r.title}</b><br /><span className="text-xs text-[var(--dim)]">{dstr(r, "guid")}</span></td>
                  <td className="whitespace-nowrap py-2 pr-2">{r.date}</td>
                  <td className="whitespace-nowrap py-2 pr-2 text-right font-bold">{inr(r.amount)}</td>
                  <td className="py-2 pr-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.status === "Synced" ? "bg-green-100 text-green-800" : r.status === "Failed" || r.status === "Conflict" ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-800"}`}>{r.status}</span>
                    {r.status === "Synced" && dstr(r, "syncedAt") && <span className="block text-xs text-[var(--dim)]">{dstr(r, "syncedAt").slice(0, 16).replace("T", " ")} UTC</span>}
                  </td>
                  <td className="py-2 pr-2 text-xs">
                    Attempts: {dnum(r, "attempts")}
                    {dstr(r, "lastError") && <span className="block font-semibold text-red-700">{dstr(r, "lastError")}</span>}
                    {dstr(r, "tallyMessage") && <span className="block text-[var(--dim)]">{dstr(r, "tallyMessage")}</span>}
                    {dstr(r, "conflictResolved") && <span className="block text-[var(--dim)]">{dstr(r, "conflictResolved")}</span>}
                  </td>
                  <td className="whitespace-nowrap py-2">
                    {r.status === "Failed" && (
                      <button className="mr-1 rounded-full bg-orange-500 px-3 py-1.5 text-xs font-bold text-white"
                        disabled={retryMut.isPending} onClick={() => retryMut.mutate({ ids: [r.id], asNew: false })}>Retry</button>
                    )}
                    {r.status === "Conflict" && (
                      <>
                        <button className="mr-1 rounded-full bg-orange-500 px-3 py-1.5 text-xs font-bold text-white"
                          disabled={retryMut.isPending} onClick={() => retryMut.mutate({ ids: [r.id], asNew: true })}>Re-queue as new number</button>
                        <button className="mr-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
                          disabled={retryMut.isPending} onClick={() => retryMut.mutate({ ids: [r.id], asNew: false })}>Keep Tally version</button>
                      </>
                    )}
                    {(r.status === "Queued" || r.status === "Failed") && (
                      <button aria-label={`Remove ${r.title} from queue`} className="rounded-lg bg-red-50 p-2 text-red-600"
                        disabled={deleteMut.isPending} onClick={() => deleteMut.mutate(r.id)}><Trash2 size={14} /></button>
                    )}
                    {r.status === "Synced" && <CircleCheck size={16} className="text-green-600" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {failedCount > 0 && (
          <button className={`${btnOrange} mt-3`} disabled={retryMut.isPending}
            onClick={() => retryMut.mutate({ ids: queue.filter((r) => r.status === "Failed").map((r) => r.id), asNew: false })}>
            <RefreshCw size={15} className="mr-1 inline" />Retry all failed ({failedCount})
          </button>
        )}
      </section>

      <section className={box} aria-label="Export history">
        <h2 className="flex items-center gap-2 font-bold"><History size={17} className="text-orange-500" /> Export history / audit</h2>
        {!history.length && <p className="mt-1 text-sm text-[var(--dim)]">No Tally exports yet. Every XML/Excel download is recorded here so the same range is never imported twice by mistake.</p>}
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b border-[var(--border)] text-[var(--dim)]">
              <th className="py-2 pr-2">Exported</th><th className="py-2 pr-2">File</th><th className="py-2 pr-2">Range</th>
              <th className="py-2 pr-2">Types</th><th className="py-2 pr-2 text-right">Vouchers</th><th className="py-2 text-right">Total</th>
            </tr></thead>
            <tbody>
              {history.slice(0, 50).map((r) => (
                <tr key={r.id} className="border-b border-[var(--border)]">
                  <td className="whitespace-nowrap py-2 pr-2">{dstr(r, "exportedAt").slice(0, 16).replace("T", " ") || r.date}</td>
                  <td className="py-2 pr-2"><b>{dstr(r, "filename") || r.title}</b><br /><span className="text-xs text-[var(--dim)]">{dstr(r, "format")}{dnum(r, "demo") ? " · DEMO" : ""}</span></td>
                  <td className="whitespace-nowrap py-2 pr-2">{dstr(r, "fromDate") || "—"} → {dstr(r, "toDate") || "—"}</td>
                  <td className="py-2 pr-2">{dstr(r, "voucherTypes")}</td>
                  <td className="py-2 pr-2 text-right">{r.qty}</td>
                  <td className="py-2 text-right font-bold">{inr(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
