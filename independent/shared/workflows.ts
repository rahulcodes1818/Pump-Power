// Dedicated business workflows for all 240 tools (60 modules × 4).
// Every tool maps to a named engine with its own input fields and real
// computation over the caller's authorized records — not a generic CRUD
// form. Money math is integer paise; fuel quantity is integer millilitres.
// The server executes these (server/src/app.ts) and saves the result as an
// audited record in the tool's module; the client renders the same fields.
//
// BUG-03/BUG-04 fix + 170-generic-workflow review (2026-12-28): the shared
// "aggregate" and "register" engines are module-scoped. An aggregate only
// ever sums records from its own module (or the explicit source module in
// AGGREGATE_SOURCE, e.g. dashboard fuel sales -> sales records only), never
// unrelated modules. Totals are signed and reversal-aware: a Reversed
// original (+amount) and its Reversal entry (-amount) cancel out, cancelled
// records are excluded, and prior workflow *summary* records are excluded so
// running a report twice cannot double-count itself. Tools whose advertised
// result is not a plain module total (fuel sales value, litres by product,
// KPI overview, credit outstanding, party balance, P&L, daily litres, cash
// balance, supplier balance, GST report, stock valuation, credit/supplier/
// cash/petty payments) map to dedicated engines below. Shared logic is kept
// only where it produces the correct business result: register = save an
// entry in that module; aggregate = signed total of that module's records.
import { MODULES } from "./modules.ts";

export interface WorkflowField {
  key: string; label: string; type: "number" | "text" | "date" | "select";
  required?: boolean; options?: string[]; placeholder?: string;
}
export interface WorkflowRecord {
  id: number; module: string; title: string; date: string; amount: number;
  qty: number; status: string; party: string; product: string;
  data: Record<string, string | number>;
  branch_id?: string; environment?: string;
}
export interface WorkflowContext { module: string; tool: string }
export interface WorkflowResult {
  title: string; amount: number; qty: number; status: string;
  summary: string; data: Record<string, string | number>;
}
export interface WorkflowDef {
  module: string; tool: string; engine: string; fields: WorkflowField[];
  run: (input: Record<string, string>, records: WorkflowRecord[]) => WorkflowResult;
}
// Engine implementations additionally receive the tool context so shared
// engines stay scoped to the tool's own module.
type EngineRun = (input: Record<string, string>, records: WorkflowRecord[], ctx: WorkflowContext) => WorkflowResult;

const num = (input: Record<string, string>, key: string, fallback = 0): number => {
  const v = Number(input[key]);
  return Number.isFinite(v) ? v : fallback;
};
const paise = (rupees: number): number => Math.round(rupees * 100);
const rupees = (p: number): number => p / 100;
const inr = (p: number): string => "₹" + (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 });
const F = (key: string, label: string, type: WorkflowField["type"] = "number", required = true, options?: string[]): WorkflowField =>
  ({ key, label, type, required, options });

type Engine = { fields: WorkflowField[]; run: EngineRun };

// ---- Reversal-aware, module-scoped record selection (BUG-03/BUG-04) ----
// A record counts toward a total unless it was cancelled/voided. Reversed
// originals and their Reversal entries BOTH count with their signed amounts
// so they cancel exactly (excluding either one alone was BUG-04). Records
// produced by summary/report workflows are excluded so a report never counts
// its own previous output.
const SUMMARY_ENGINES = new Set([
  "aggregate", "fuelSales", "litresByProduct", "kpi", "outstanding",
  "partyBalance", "pnl", "dailyLitres", "cashBalance", "supplierBalance",
  "gstReport", "valuation", "ageing", "forecast", "lowStock", "bankRecon",
  "matchPayments", "trialBalance",
]);
const EXCLUDED_STATUSES = new Set(["cancelled", "canceled", "void", "deleted"]);
export function isCountedRecord(r: WorkflowRecord): boolean {
  if (EXCLUDED_STATUSES.has(r.status.trim().toLowerCase())) return false;
  const engine = String(r.data?.["engine"] ?? "");
  if (SUMMARY_ENGINES.has(engine)) return false;
  return true;
}
function counted(records: WorkflowRecord[], modules: string[]): WorkflowRecord[] {
  return records.filter((r) => modules.includes(r.module) && isCountedRecord(r));
}
function filterRows(rows: WorkflowRecord[], input: Record<string, string>): WorkflowRecord[] {
  const party = (input["party"] ?? "").trim().toLowerCase();
  const status = (input["status"] ?? "").trim().toLowerCase();
  return rows.filter((r) =>
    (!party || r.party.toLowerCase().includes(party) || r.title.toLowerCase().includes(party)) &&
    (!status || r.status.toLowerCase() === status) &&
    (!input["from"] || r.date >= input["from"]) && (!input["to"] || r.date <= input["to"]));
}
const sumPaise = (rows: WorkflowRecord[]): number => rows.reduce((a, r) => a + paise(r.amount), 0);
const sumMilli = (rows: WorkflowRecord[]): number => rows.reduce((a, r) => a + Math.round(r.qty * 1000), 0);
// Net credit outstanding for one party (or all parties when blank): signed
// sum of every counted credit slip. Reversed +950 and Reversal -950 net to
// zero; a Settlement entry (-payment) reduces the balance.
export function creditOutstandingPaise(records: WorkflowRecord[], party = ""): number {
  const p = party.trim().toLowerCase();
  return sumPaise(counted(records, ["creditslips"]).filter((r) => !p || r.party.toLowerCase() === p));
}
function breakdown(rows: WorkflowRecord[], key: (r: WorkflowRecord) => string, value: (r: WorkflowRecord) => number, format: (n: number) => string): string {
  const by = new Map<string, number>();
  for (const r of rows) by.set(key(r) || "—", (by.get(key(r) || "—") ?? 0) + value(r));
  return [...by.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8)
    .map(([k, v]) => `${k} ${format(v)}`).join("; ");
}
// Aggregate tools whose correct source is a different module than the tool's
// own. Everything not listed aggregates its own module only.
const AGGREGATE_SOURCE: Record<string, string> = {
  "dashboard:Fuel sales value": "sales",
  "dashboard:Litres by product": "sales",
  "dailyreport:Sales report": "sales",
  "dailyreport:Expense summary": "expenses",
  "dailyreport:Outstanding summary": "creditslips",
  "analytics:Revenue compare": "sales",
  "analytics:Shift compare": "sales",
  "analytics:Monthly trends": "sales",
  "advancedanalytics:Charts": "sales",
  "advancedanalytics:Date-range analysis": "sales",
  "advancedanalytics:Branch compare": "sales",
  "supplier:Transaction history": "purchase",
  "supplier:Performance": "purchase",
  "creditcustomers:Profile & history": "creditslips",
  "creditcustomers:Balance monitor": "creditslips",
  "creditcustomers:Account status": "creditslips",
  "statement:Party statement": "creditslips",
  "statement:Date-range statement": "creditslips",
  "statement:Statement print": "creditslips",
  "statement:Export / share": "creditslips",
  "outstanding:Total outstanding": "creditslips",
  "outstanding:Payment collection": "creditslips",
  "outstanding:Reminders": "creditslips",
};

const ENGINES: Record<string, Engine> = {
  aggregate: {
    fields: [F("party", "Party / filter (blank = all)", "text", false), F("status", "Status filter (blank = all)", "text", false),
      F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records, ctx) => {
      // Module-scoped (BUG-03): only the tool's own module — or its explicit
      // source module — is summed, signed and reversal-aware. Unrelated
      // modules (expenses, payroll, bank, …) can never leak into the total.
      const source = AGGREGATE_SOURCE[`${ctx.module}:${ctx.tool}`] ?? ctx.module;
      const rows = filterRows(counted(records, [source]), input);
      const totalPaise = sumPaise(rows);
      const totalQty = sumMilli(rows) / 1000;
      const byProduct = breakdown(rows.filter((r) => r.product), (r) => r.product, (r) => paise(r.amount), inr);
      return { title: `${ctx.tool} — ${rows.length} ${source} records`, amount: rupees(totalPaise), qty: totalQty, status: "Generated",
        summary: `${rows.length} ${source} record(s), net total ${inr(totalPaise)}${totalQty ? `, qty ${totalQty.toLocaleString("en-IN")}` : ""}${byProduct ? ` (${byProduct})` : ""}. Reversals net against originals; cancelled records excluded.`,
        data: { records: rows.length, totalPaise, totalQtyMilli: sumMilli(rows), sourceModule: source } };
    },
  },
  fuelSales: {
    fields: [F("party", "Party / filter (blank = all)", "text", false), F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      // BUG-03: fuel sales value is sales-module records only — expenses,
      // payroll and bank entries are never part of fuel sales.
      const rows = filterRows(counted(records, ["sales"]), input);
      const totalPaise = sumPaise(rows);
      const litres = sumMilli(rows) / 1000;
      const byProduct = breakdown(rows, (r) => r.product || "Fuel", (r) => paise(r.amount), inr);
      return { title: `Fuel sales value ${inr(totalPaise)}`, amount: rupees(totalPaise), qty: litres, status: "Generated",
        summary: `Fuel sales ${inr(totalPaise)} from ${rows.length} sales record(s), ${litres.toLocaleString("en-IN")} L${byProduct ? ` (${byProduct})` : ""}. Only Daily Fuel Sales records counted; reversals netted.`,
        data: { records: rows.length, totalPaise, litresMilli: sumMilli(rows), sourceModule: "sales" } };
    },
  },
  litresByProduct: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const rows = filterRows(counted(records, ["sales"]), input);
      const litres = sumMilli(rows) / 1000;
      const byProduct = breakdown(rows, (r) => r.product || "Fuel", (r) => Math.round(r.qty * 1000), (ml) => `${(ml / 1000).toLocaleString("en-IN")} L`);
      return { title: `Litres by product — ${litres.toLocaleString("en-IN")} L`, amount: rupees(sumPaise(rows)), qty: litres, status: "Generated",
        summary: rows.length ? `${litres.toLocaleString("en-IN")} L sold: ${byProduct}.` : "No fuel sales records in this period yet.",
        data: { records: rows.length, litresMilli: sumMilli(rows), totalPaise: sumPaise(rows), sourceModule: "sales" } };
    },
  },
  kpi: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const sales = filterRows(counted(records, ["sales"]), input);
      const expenses = filterRows(counted(records, ["expenses"]), input);
      const salesPaise = sumPaise(sales), expensePaise = sumPaise(expenses);
      const outstanding = creditOutstandingPaise(records);
      const litres = sumMilli(sales) / 1000;
      return { title: "KPI overview", amount: rupees(salesPaise), qty: litres, status: "Generated",
        summary: `Fuel sales ${inr(salesPaise)} (${litres.toLocaleString("en-IN")} L, ${sales.length} records) · Expenses ${inr(expensePaise)} · Credit outstanding ${inr(outstanding)} (all parties, reversal-aware). Each figure from its own module only.`,
        data: { salesPaise, litresMilli: sumMilli(sales), expensePaise, outstandingPaise: outstanding } };
    },
  },
  outstanding: {
    fields: [F("party", "Credit customer (blank = all parties)", "text", false)],
    run: (input, records) => {
      const party = (input["party"] ?? "").trim();
      const slips = counted(records, ["creditslips"])
        .filter((r) => !party || r.party.toLowerCase() === party.toLowerCase());
      const total = sumPaise(slips);
      const byParty = breakdown(slips, (r) => r.party || "—", (r) => paise(r.amount), inr);
      return { title: `Credit outstanding ${inr(total)}`, amount: rupees(total), qty: slips.length,
        status: total > 0 ? "Due" : "Settled",
        summary: `Outstanding ${inr(total)}${party ? ` for ${party}` : " across all parties"} from ${slips.length} credit slip entr${slips.length === 1 ? "y" : "ies"}${byParty && !party ? ` (${byParty})` : ""}. Reversed slips and settlements net to the true balance.`,
        data: { party, outstandingPaise: total, entries: slips.length, sourceModule: "creditslips" } };
    },
  },
  partyBalance: {
    fields: [F("party", "Party / credit customer", "text"), F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const party = (input["party"] ?? "").trim();
      const slips = filterRows(counted(records, ["creditslips"])
        .filter((r) => r.party.toLowerCase() === party.toLowerCase()), { ...input, party: "" });
      const balance = sumPaise(slips);
      return { title: `Statement — ${party}`, amount: rupees(balance), qty: slips.length,
        status: balance > 0 ? "Due" : "Settled",
        summary: `${party}: ${slips.length} credit entr${slips.length === 1 ? "y" : "ies"} in period, net balance ${inr(balance)} (slips minus settlements/reversals).`,
        data: { party, balancePaise: balance, entries: slips.length, sourceModule: "creditslips" } };
    },
  },
  settlement: {
    fields: [F("party", "Credit customer", "text"), F("amount", "Payment received ₹")],
    run: (input, records) => {
      const party = (input["party"] ?? "").trim();
      const received = paise(num(input, "amount"));
      if (received <= 0) throw new Error("Enter the payment amount received (more than ₹0).");
      const before = creditOutstandingPaise(records, party);
      if (received > before) throw new Error(`Payment ${inr(received)} exceeds ${party}'s outstanding ${inr(before)}. Record only the amount due, or check the party name.`);
      const after = before - received;
      return { title: `Credit settlement — ${party}`, amount: rupees(-received), qty: 0,
        status: after === 0 ? "Settled" : "Part-paid",
        summary: `${party} paid ${inr(received)}: outstanding ${inr(before)} → ${inr(after)}.`,
        data: { party, receivedPaise: received, outstandingBeforePaise: before, outstandingAfterPaise: after } };
    },
  },
  paymentOut: {
    // Cash payment / supplier payment / petty voucher: money going out is a
    // negative ledger entry in that module, never a positive total increase.
    fields: [F("party", "Paid to", "text"), F("amount", "Amount paid ₹"), F("detail", "Detail", "text", false)],
    run: (input, _records, ctx) => {
      const paid = paise(num(input, "amount"));
      if (paid <= 0) throw new Error("Enter the amount paid (more than ₹0).");
      return { title: `${ctx.tool} — ${input["party"]}`, amount: rupees(-paid), qty: 0, status: "Paid",
        summary: `Paid ${inr(paid)} to ${input["party"]}${input["detail"] ? ` (${input["detail"]})` : ""} from ${ctx.module}.`,
        data: { party: input["party"] ?? "", paidPaise: paid, detail: input["detail"] ?? "" } };
    },
  },
  cashBalance: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records, ctx) => {
      const source = ctx.module === "pettycash" ? "pettycash" : "cash";
      const rows = filterRows(counted(records, [source]), input);
      const received = sumPaise(rows.filter((r) => r.amount > 0));
      const paid = -sumPaise(rows.filter((r) => r.amount < 0));
      const balance = received - paid;
      return { title: `Cash balance ${inr(balance)}`, amount: rupees(balance), qty: rows.length, status: "Generated",
        summary: `Cash received ${inr(received)} − cash paid ${inr(paid)} = balance ${inr(balance)} (${rows.length} ${source} entries, reversals netted).`,
        data: { receivedPaise: received, paidPaise: paid, balancePaise: balance, sourceModule: source } };
    },
  },
  supplierBalance: {
    fields: [F("party", "Supplier (blank = all suppliers)", "text", false)],
    run: (input, records) => {
      const party = (input["party"] ?? "").trim();
      const rows = counted(records, ["purchase"])
        .filter((r) => !party || r.party.toLowerCase() === party.toLowerCase());
      const payable = sumPaise(rows);
      const byParty = breakdown(rows, (r) => r.party || "—", (r) => paise(r.amount), inr);
      return { title: `Supplier outstanding ${inr(payable)}`, amount: rupees(payable), qty: rows.length,
        status: payable > 0 ? "Payable" : "Settled",
        summary: `Payable ${inr(payable)}${party ? ` to ${party}` : " to all suppliers"} (purchase invoices minus supplier payments, ${rows.length} entries${byParty && !party ? `; ${byParty}` : ""}).`,
        data: { party, payablePaise: payable, entries: rows.length, sourceModule: "purchase" } };
    },
  },
  pnl: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const revenue = sumPaise(filterRows(counted(records, ["sales", "pos", "lubricants"]), input));
      const expenses = sumPaise(filterRows(counted(records, ["expenses", "pettycash", "power"]), input));
      const payroll = sumPaise(filterRows(counted(records, ["payroll"]), input));
      const purchases = sumPaise(filterRows(counted(records, ["purchase"]), input));
      const net = revenue - expenses - payroll - purchases;
      return { title: `Profit & loss ${inr(net)}`, amount: rupees(net), qty: 0, status: net >= 0 ? "Profit" : "Loss",
        summary: `Revenue (fuel + POS + lubricants) ${inr(revenue)} − purchases ${inr(purchases)} − expenses ${inr(expenses)} − payroll ${inr(payroll)} = ${net >= 0 ? "profit" : "loss"} ${inr(Math.abs(net))}. Each line from its own module, reversals netted.`,
        data: { revenuePaise: revenue, purchasePaise: purchases, expensePaise: expenses, payrollPaise: payroll, netPaise: net } };
    },
  },
  dailyLitres: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const rows = filterRows(counted(records, ["sales"]), input);
      const litres = sumMilli(rows) / 1000;
      const byDate = breakdown(rows, (r) => r.date || "—", (r) => Math.round(r.qty * 1000), (ml) => `${(ml / 1000).toLocaleString("en-IN")} L`);
      return { title: `Daily litres — ${litres.toLocaleString("en-IN")} L`, amount: rupees(sumPaise(rows)), qty: litres, status: "Generated",
        summary: rows.length ? `${litres.toLocaleString("en-IN")} L total: ${byDate}.` : "No fuel sales records in this period yet.",
        data: { litresMilli: sumMilli(rows), totalPaise: sumPaise(rows), sourceModule: "sales" } };
    },
  },
  gstReport: {
    fields: [F("from", "From date", "date", false), F("to", "To date", "date", false)],
    run: (input, records) => {
      const rows = filterRows(counted(records, ["tax"]), input);
      const gst = rows.reduce((a, r) => a + Number(r.data["gstPaise"] ?? 0), 0);
      const taxable = rows.reduce((a, r) => a + Number(r.data["taxablePaise"] ?? 0), 0);
      return { title: `GST report — ${inr(gst)}`, amount: rupees(gst), qty: rows.length, status: "Generated",
        summary: rows.length
          ? `Taxable ${inr(taxable)}, GST ${inr(gst)} (CGST ${inr(Math.round(gst / 2))} + SGST ${inr(gst - Math.round(gst / 2))}) from ${rows.length} tax calculation(s).`
          : "No GST calculations recorded yet — run Inclusive/exclusive calc first.",
        data: { taxablePaise: taxable, gstPaise: gst, entries: rows.length, sourceModule: "tax" } };
    },
  },
  valuation: {
    fields: [],
    run: (_input, records, ctx) => {
      const rows = counted(records, [ctx.module]);
      const value = rows.reduce((a, r) => a + Math.round(paise(r.amount) * r.qty), 0);
      const units = sumMilli(rows) / 1000;
      return { title: `Stock valuation ${inr(value)}`, amount: rupees(value), qty: units, status: "Generated",
        summary: `${rows.length} item(s), ${units.toLocaleString("en-IN")} units in stock, valued at ${inr(value)} (price × quantity per item).`,
        data: { items: rows.length, unitsMilli: sumMilli(rows), valuePaise: value, sourceModule: ctx.module } };
    },
  },
  variance: {
    fields: [F("expected", "Expected ₹"), F("actual", "Actual ₹"), F("note", "Note", "text", false)],
    run: (input) => {
      const exp = paise(num(input, "expected")), act = paise(num(input, "actual"));
      const diff = act - exp;
      const status = diff === 0 ? "Tallied" : diff < 0 ? "Short" : "Excess";
      return { title: `Variance check — ${status}`, amount: rupees(diff), qty: 0, status,
        summary: `Expected ${inr(exp)}, actual ${inr(act)} → ${status.toLowerCase()} by ${inr(Math.abs(diff))}.`,
        data: { expectedPaise: exp, actualPaise: act, variancePaise: diff, note: input["note"] ?? "" } };
    },
  },
  denomination: {
    fields: [F("n500", "₹500 notes", "number", false), F("n200", "₹200 notes", "number", false), F("n100", "₹100 notes", "number", false),
      F("n50", "₹50 notes", "number", false), F("n20", "₹20 notes", "number", false), F("n10", "₹10 notes", "number", false),
      F("coins", "Coins ₹", "number", false), F("expected", "Expected cash ₹")],
    run: (input) => {
      const total = paise(num(input, "n500") * 500 + num(input, "n200") * 200 + num(input, "n100") * 100 +
        num(input, "n50") * 50 + num(input, "n20") * 20 + num(input, "n10") * 10 + num(input, "coins"));
      const exp = paise(num(input, "expected"));
      const diff = total - exp;
      const status = diff === 0 ? "Tallied" : diff < 0 ? "Short" : "Excess";
      return { title: `Cash tally — ${status}`, amount: rupees(total), qty: 0, status,
        summary: `Counted ${inr(total)} against expected ${inr(exp)} → ${status.toLowerCase()} ${inr(Math.abs(diff))}.`,
        data: { countedPaise: total, expectedPaise: exp, variancePaise: diff } };
    },
  },
  meter: {
    fields: [F("opening", "Opening reading (L)"), F("closing", "Closing reading (L)"), F("testing", "Testing / calibration (L)", "number", false), F("rate", "Rate ₹/L")],
    run: (input) => {
      const litresMilli = Math.round((num(input, "closing") - num(input, "opening") - num(input, "testing")) * 1000);
      if (litresMilli < 0) throw new Error("Closing reading is less than opening + testing. Check the meter readings.");
      const amountPaise = Math.round((litresMilli * paise(num(input, "rate"))) / 1000);
      return { title: `Meter sale ${(litresMilli / 1000).toLocaleString("en-IN")} L`, amount: rupees(amountPaise), qty: litresMilli / 1000, status: "Closed",
        summary: `${(litresMilli / 1000).toLocaleString("en-IN")} L × ₹${num(input, "rate")} = ${inr(amountPaise)}.`,
        data: { opening: num(input, "opening"), closing: num(input, "closing"), testing: num(input, "testing"), litresMilli, amountPaise } };
    },
  },
  payroll: {
    fields: [F("employee", "Employee", "text"), F("basic", "Basic salary ₹/month"), F("allowances", "Allowances ₹", "number", false),
      F("deductions", "Other deductions ₹", "number", false), F("pfPercent", "PF % of basic", "number", false),
      F("esiPercent", "ESI % of gross", "number", false), F("absentDays", "Absent days", "number", false), F("daysInMonth", "Days in month")],
    run: (input) => {
      const basic = paise(num(input, "basic")), allow = paise(num(input, "allowances"));
      const days = Math.max(1, num(input, "daysInMonth", 30));
      const absent = Math.min(days, Math.max(0, num(input, "absentDays")));
      const grossFull = basic + allow;
      const gross = Math.round((grossFull * (days - absent)) / days);
      const pf = Math.round((Math.round((basic * (days - absent)) / days) * num(input, "pfPercent")) / 100);
      const esi = Math.round((gross * num(input, "esiPercent")) / 100);
      const other = paise(num(input, "deductions"));
      const net = gross - pf - esi - other;
      if (net < 0) throw new Error("Deductions exceed gross pay. Check PF/ESI/other deductions.");
      return { title: `Payroll — ${input["employee"]}`, amount: rupees(net), qty: days - absent, status: "Approved",
        summary: `${input["employee"]}: gross ${inr(gross)} − PF ${inr(pf)} − ESI ${inr(esi)} − other ${inr(other)} = net pay ${inr(net)} (${days - absent}/${days} days).`,
        data: { employee: input["employee"] ?? "", grossPaise: gross, pfPaise: pf, esiPaise: esi, otherPaise: other, netPaise: net, payableDays: days - absent } };
    },
  },
  creditLimit: {
    fields: [F("party", "Credit customer", "text"), F("limit", "Credit limit ₹"), F("requested", "New credit requested ₹")],
    run: (input, records) => {
      // BUG-04: outstanding is the signed net of all counted slips — a
      // Reversed original (+950) and its Reversal entry (-950) cancel to 0.
      // Excluding the reversal (old behaviour) left a phantom ₹950 balance.
      const outstanding = creditOutstandingPaise(records, input["party"] ?? "");
      const limit = paise(num(input, "limit")), requested = paise(num(input, "requested"));
      const after = outstanding + requested;
      const allowed = after <= limit;
      return { title: `Credit check — ${input["party"]}`, amount: rupees(after), qty: 0, status: allowed ? "Approved" : "Restricted",
        summary: allowed
          ? `Outstanding ${inr(outstanding)} + requested ${inr(requested)} = ${inr(after)} within limit ${inr(limit)}. Credit allowed.`
          : `Outstanding ${inr(outstanding)} + requested ${inr(requested)} = ${inr(after)} exceeds limit ${inr(limit)} by ${inr(after - limit)}. Credit restricted until payment/approval.`,
        data: { party: input["party"] ?? "", outstandingPaise: outstanding, limitPaise: limit, requestedPaise: requested, allowed: allowed ? 1 : 0 } };
    },
  },
  reorder: {
    fields: [F("product", "Product", "text"), F("currentStock", "Current stock (L)"), F("capacity", "Tank capacity (L)"),
      F("dailySale", "Average daily sale (L)"), F("leadDays", "Supplier lead time (days)"), F("safetyDays", "Safety stock (days)", "number", false)],
    run: (input) => {
      const stock = num(input, "currentStock"), capacity = num(input, "capacity");
      const daily = Math.max(0.001, num(input, "dailySale"));
      const reorderPoint = daily * (num(input, "leadDays") + num(input, "safetyDays", 2));
      const ullage = Math.max(0, capacity - stock);
      const suggested = Math.max(0, Math.min(ullage, reorderPoint + daily * 7 - stock));
      const cover = stock / daily;
      const status = stock <= reorderPoint ? "Order now" : "OK";
      return { title: `Reorder check — ${input["product"]}`, amount: 0, qty: Math.round(suggested), status,
        summary: `${input["product"]}: stock ${stock.toLocaleString("en-IN")} L covers ${cover.toFixed(1)} days; reorder point ${Math.round(reorderPoint).toLocaleString("en-IN")} L; suggested order ${Math.round(suggested).toLocaleString("en-IN")} L (ullage ${Math.round(ullage).toLocaleString("en-IN")} L).`,
        data: { product: input["product"] ?? "", reorderPointLitres: Math.round(reorderPoint), suggestedLitres: Math.round(suggested), daysCover: Math.round(cover * 10) / 10 } };
    },
  },
  purchaseOrder: {
    fields: [F("supplier", "Supplier", "text"), F("product", "Product", "text"), F("qty", "Quantity (L / units)"), F("rate", "Rate ₹")],
    run: (input, records) => {
      const qtyMilli = Math.round(num(input, "qty") * 1000);
      const amountPaise = Math.round((qtyMilli * paise(num(input, "rate"))) / 1000);
      const seq = records.filter((r) => r.module === "ordering" || r.module === "retailpurchase").length + 1;
      const po = `PO-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${String(seq).padStart(3, "0")}`;
      return { title: `${po} — ${input["product"]} from ${input["supplier"]}`, amount: rupees(amountPaise), qty: num(input, "qty"), status: "Pending",
        summary: `Purchase order ${po}: ${num(input, "qty").toLocaleString("en-IN")} × ₹${num(input, "rate")} = ${inr(amountPaise)}, status Pending until delivery is recorded.`,
        data: { poNumber: po, supplier: input["supplier"] ?? "", product: input["product"] ?? "", amountPaise } };
    },
  },
  stockRecon: {
    fields: [F("tank", "Tank / product", "text"), F("bookStock", "Book stock (L)"), F("physicalStock", "Physical stock (L)"), F("tolerancePercent", "Tolerance %", "number", false)],
    run: (input) => {
      const book = Math.round(num(input, "bookStock") * 1000), physical = Math.round(num(input, "physicalStock") * 1000);
      const variance = physical - book;
      const pct = book ? Math.abs(variance / book) * 100 : 0;
      const tol = num(input, "tolerancePercent", 0.5);
      const status = pct <= tol ? "Within tolerance" : variance < 0 ? "Shortage — investigate" : "Gain — investigate";
      return { title: `Stock reconciliation — ${input["tank"]}`, amount: 0, qty: variance / 1000, status,
        summary: `${input["tank"]}: book ${(book / 1000).toLocaleString("en-IN")} L vs physical ${(physical / 1000).toLocaleString("en-IN")} L → variance ${(variance / 1000).toLocaleString("en-IN")} L (${pct.toFixed(2)}%). ${status}.`,
        data: { tank: input["tank"] ?? "", bookMilli: book, physicalMilli: physical, varianceMilli: variance, variancePercent: Math.round(pct * 100) / 100 } };
    },
  },
  bankRecon: {
    fields: [F("statementBalance", "Bank statement balance ₹"), F("bookBalance", "Book balance ₹")],
    run: (input, records) => {
      const stmt = paise(num(input, "statementBalance")), book = paise(num(input, "bookBalance"));
      const diff = stmt - book;
      const unmatched = counted(records, ["upi", "digital", "bank"]).filter((r) =>
        ["unmatched", "pending"].includes(r.status.toLowerCase()));
      const status = diff === 0 && unmatched.length === 0 ? "Reconciled" : "Differences pending";
      return { title: "Bank reconciliation", amount: rupees(diff), qty: unmatched.length, status,
        summary: `Statement ${inr(stmt)} vs book ${inr(book)} → difference ${inr(diff)}; ${unmatched.length} unmatched UPI/card/bank entr${unmatched.length === 1 ? "y" : "ies"} to clear.`,
        data: { statementPaise: stmt, bookPaise: book, differencePaise: diff, unmatchedCount: unmatched.length } };
    },
  },
  matchPayments: {
    fields: [],
    run: (_input, records) => {
      const bank = counted(records, ["bank"]);
      const digital = counted(records, ["upi", "digital"]);
      const bankAmounts = new Map<number, number>();
      for (const b of bank) bankAmounts.set(paise(b.amount), (bankAmounts.get(paise(b.amount)) ?? 0) + 1);
      let matched = 0; const unmatchedTitles: string[] = [];
      for (const d of digital) {
        const key = paise(d.amount);
        if ((bankAmounts.get(key) ?? 0) > 0) { matched++; bankAmounts.set(key, (bankAmounts.get(key) ?? 1) - 1); }
        else unmatchedTitles.push(d.title);
      }
      return { title: "Payment matching run", amount: 0, qty: matched, status: unmatchedTitles.length ? "Unmatched found" : "All matched",
        summary: `${matched}/${digital.length} UPI/card entries matched a bank entry of the same amount; ${unmatchedTitles.length} unmatched${unmatchedTitles.length ? `: ${unmatchedTitles.slice(0, 5).join("; ")}` : ""}.`,
        data: { matched, unmatched: unmatchedTitles.length, unmatchedList: unmatchedTitles.slice(0, 20).join(" | ") } };
    },
  },
  gst: {
    fields: [F("amount", "Amount ₹"), F("ratePercent", "GST rate %"), F("mode", "Amount is", "select", true, ["GST inclusive", "GST exclusive"])],
    run: (input) => {
      const amount = paise(num(input, "amount")), rate = num(input, "ratePercent");
      const taxable = input["mode"] === "GST inclusive" ? Math.round((amount * 100) / (100 + rate)) : amount;
      const gst = input["mode"] === "GST inclusive" ? amount - taxable : Math.round((amount * rate) / 100);
      const total = taxable + gst;
      return { title: `GST ${rate}% calculation`, amount: rupees(total), qty: 0, status: "Calculated",
        summary: `Taxable ${inr(taxable)} + GST ${rate}% ${inr(gst)} (CGST ${inr(Math.round(gst / 2))} + SGST ${inr(gst - Math.round(gst / 2))}) = ${inr(total)}.`,
        data: { taxablePaise: taxable, gstPaise: gst, cgstPaise: Math.round(gst / 2), sgstPaise: gst - Math.round(gst / 2), totalPaise: total } };
    },
  },
  margin: {
    fields: [F("revenue", "Revenue ₹"), F("cost", "Cost ₹"), F("expenses", "Expenses ₹", "number", false)],
    run: (input) => {
      const rev = paise(num(input, "revenue")), cost = paise(num(input, "cost")), exp = paise(num(input, "expenses"));
      const gross = rev - cost, net = gross - exp;
      const marginPct = rev ? (gross / rev) * 100 : 0;
      return { title: "Profit calculation", amount: rupees(net), qty: 0, status: net >= 0 ? "Profit" : "Loss",
        summary: `Revenue ${inr(rev)} − cost ${inr(cost)} = gross ${inr(gross)} (${marginPct.toFixed(2)}% margin); after expenses ${inr(exp)} net ${inr(net)}.`,
        data: { revenuePaise: rev, costPaise: cost, grossPaise: gross, netPaise: net, marginPercent: Math.round(marginPct * 100) / 100 } };
    },
  },
  trialBalance: {
    fields: [F("totalDebit", "Total debit ₹"), F("totalCredit", "Total credit ₹")],
    run: (input, records) => {
      const debit = paise(num(input, "totalDebit")) || counted(records, ["accounting"]).reduce((a, r) => a + Math.max(0, paise(r.amount)), 0);
      const credit = paise(num(input, "totalCredit")) || counted(records, ["accounting"]).reduce((a, r) => a + Math.max(0, -paise(r.amount)), 0);
      const diff = debit - credit;
      return { title: "Trial balance check", amount: rupees(diff), qty: 0, status: diff === 0 ? "Balanced" : "Not balanced",
        summary: `Debit ${inr(debit)} vs credit ${inr(credit)} → ${diff === 0 ? "balanced" : `difference ${inr(diff)} to investigate`}.`,
        data: { debitPaise: debit, creditPaise: credit, differencePaise: diff } };
    },
  },
  dip: {
    fields: [F("tank", "Tank", "text"), F("dipCm", "Dip reading (cm)"), F("litresPerCm", "Calibration litres per cm"), F("bookStock", "Book stock (L)")],
    run: (input) => {
      const physicalMilli = Math.round(num(input, "dipCm") * num(input, "litresPerCm") * 1000);
      const bookMilli = Math.round(num(input, "bookStock") * 1000);
      const variance = physicalMilli - bookMilli;
      return { title: `Dip — ${input["tank"]}`, amount: 0, qty: physicalMilli / 1000, status: Math.abs(variance) <= bookMilli * 0.005 ? "OK" : "Variance",
        summary: `${input["tank"]}: dip ${num(input, "dipCm")} cm × ${num(input, "litresPerCm")} L/cm = ${(physicalMilli / 1000).toLocaleString("en-IN")} L physical vs book ${(bookMilli / 1000).toLocaleString("en-IN")} L → variance ${(variance / 1000).toLocaleString("en-IN")} L.`,
        data: { tank: input["tank"] ?? "", dipCm: num(input, "dipCm"), physicalMilli, bookMilli, varianceMilli: variance } };
    },
  },
  tankerShortage: {
    fields: [F("supplier", "Supplier", "text"), F("ordered", "Ordered (L)"), F("received", "Received (L)"), F("rate", "Rate ₹/L")],
    run: (input) => {
      const shortageMilli = Math.round((num(input, "ordered") - num(input, "received")) * 1000);
      const claim = Math.round((Math.max(0, shortageMilli) * paise(num(input, "rate"))) / 1000);
      return { title: `Tanker shortage — ${input["supplier"]}`, amount: rupees(claim), qty: shortageMilli / 1000,
        status: shortageMilli > 0 ? "Claim due" : "No shortage",
        summary: `Ordered ${num(input, "ordered").toLocaleString("en-IN")} L, received ${num(input, "received").toLocaleString("en-IN")} L → shortage ${(shortageMilli / 1000).toLocaleString("en-IN")} L, claim value ${inr(claim)}.`,
        data: { supplier: input["supplier"] ?? "", shortageMilli, claimPaise: claim } };
    },
  },
  ageing: {
    fields: [F("asOf", "As-of date", "date", false)],
    run: (input, records) => {
      const asOf = input["asOf"] ? new Date(`${input["asOf"]}T00:00:00`) : new Date();
      const buckets = [0, 0, 0, 0];
      // Age only open positive slips; settlements/reversals (negative
      // entries) then clear the oldest buckets first, so a reversed slip
      // never ages as if still due (BUG-04).
      const slips = counted(records, ["creditslips"]);
      const parties = new Map<string, WorkflowRecord[]>();
      for (const r of slips) parties.set(r.party, [...(parties.get(r.party) ?? []), r]);
      for (const rows of parties.values()) {
        const partyBuckets = [0, 0, 0, 0];
        for (const r of rows.filter((x) => x.amount > 0 && !["settled", "reversed"].includes(x.status.toLowerCase()))) {
          const age = Math.max(0, Math.floor((asOf.getTime() - new Date(`${r.date}T00:00:00`).getTime()) / 86400000));
          const idx = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
          partyBuckets[idx] = (partyBuckets[idx] ?? 0) + paise(r.amount);
        }
        // Payments/settlements already received clear the oldest buckets;
        // the party's aged total always equals its true net outstanding.
        let excess = partyBuckets.reduce((a, b) => a + b, 0) - Math.max(0, sumPaise(rows));
        for (let i = 3; i >= 0 && excess > 0; i--) {
          const take = Math.min(partyBuckets[i] ?? 0, excess);
          partyBuckets[i] = (partyBuckets[i] ?? 0) - take;
          excess -= take;
        }
        partyBuckets.forEach((v, i) => { buckets[i] = (buckets[i] ?? 0) + v; });
      }
      const total = buckets.reduce((a, b) => a + b, 0);
      return { title: "Credit ageing analysis", amount: rupees(total), qty: 0, status: "Generated",
        summary: `Outstanding ${inr(total)} — 0–30d ${inr(buckets[0] ?? 0)}, 31–60d ${inr(buckets[1] ?? 0)}, 61–90d ${inr(buckets[2] ?? 0)}, 90d+ ${inr(buckets[3] ?? 0)}.`,
        data: { bucket0_30Paise: buckets[0] ?? 0, bucket31_60Paise: buckets[1] ?? 0, bucket61_90Paise: buckets[2] ?? 0, bucket90PlusPaise: buckets[3] ?? 0, totalPaise: total } };
    },
  },
  attendance: {
    fields: [F("employee", "Employee", "text"), F("presentDays", "Present days"), F("absentDays", "Absent days", "number", false),
      F("leaveDays", "Paid leave days", "number", false), F("overtimeHours", "Overtime hours", "number", false), F("overtimeRate", "Overtime ₹/hour", "number", false)],
    run: (input) => {
      const payable = num(input, "presentDays") + num(input, "leaveDays");
      const otPaise = Math.round(num(input, "overtimeHours") * paise(num(input, "overtimeRate")));
      return { title: `Attendance — ${input["employee"]}`, amount: rupees(otPaise), qty: payable, status: "Recorded",
        summary: `${input["employee"]}: ${payable} payable days (${num(input, "presentDays")} present + ${num(input, "leaveDays")} leave, ${num(input, "absentDays")} absent); overtime ${num(input, "overtimeHours")} h = ${inr(otPaise)}.`,
        data: { employee: input["employee"] ?? "", payableDays: payable, overtimePaise: otPaise } };
    },
  },
  inspection: {
    fields: [F("area", "Area / equipment", "text"), F("findings", "Findings (one per line)", "text"), F("critical", "Critical findings", "number", false), F("dueDays", "Corrective action due in (days)")],
    run: (input) => {
      const findings = (input["findings"] ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
      const critical = num(input, "critical");
      const due = new Date(Date.now() + num(input, "dueDays", 7) * 86400000).toISOString().slice(0, 10);
      const status = critical > 0 ? "Critical — action required" : findings.length ? "Findings open" : "Compliant";
      return { title: `Inspection — ${input["area"]}`, amount: 0, qty: findings.length, status,
        summary: `${input["area"]}: ${findings.length} finding(s), ${critical} critical. Corrective actions due by ${due}. Status: ${status}.`,
        data: { area: input["area"] ?? "", findings: findings.join(" | "), critical, dueDate: due } };
    },
  },
  expiry: {
    fields: [F("name", "Licence / document", "text"), F("expiryDate", "Expiry date", "date")],
    run: (input) => {
      const days = Math.ceil((new Date(`${input["expiryDate"]}T00:00:00`).getTime() - Date.now()) / 86400000);
      const status = days < 0 ? "Expired" : days <= 30 ? "Renew now" : days <= 90 ? "Renew soon" : "Valid";
      return { title: `Expiry check — ${input["name"]}`, amount: 0, qty: days, status,
        summary: `${input["name"]} expires ${input["expiryDate"]} (${days} days) → ${status}.`,
        data: { name: input["name"] ?? "", expiryDate: input["expiryDate"] ?? "", daysLeft: days } };
    },
  },
  pos: {
    fields: [F("itemsTotal", "Items total ₹"), F("discountPercent", "Discount %", "number", false), F("taxPercent", "Tax %", "number", false), F("paid", "Amount paid ₹")],
    run: (input) => {
      const subtotal = paise(num(input, "itemsTotal"));
      const discount = Math.round((subtotal * num(input, "discountPercent")) / 100);
      const taxable = subtotal - discount;
      const tax = Math.round((taxable * num(input, "taxPercent")) / 100);
      const payable = taxable + tax;
      const paid = paise(num(input, "paid"));
      const change = paid - payable;
      if (change < 0) throw new Error(`Paid ${inr(paid)} is less than payable ${inr(payable)}.`);
      return { title: "POS checkout", amount: rupees(payable), qty: 1, status: "Paid",
        summary: `Subtotal ${inr(subtotal)} − discount ${inr(discount)} + tax ${inr(tax)} = payable ${inr(payable)}; paid ${inr(paid)}, change ${inr(change)}.`,
        data: { subtotalPaise: subtotal, discountPaise: discount, taxPaise: tax, payablePaise: payable, changePaise: change } };
    },
  },
  barcode: {
    fields: [F("code", "Barcode / SKU", "text")],
    run: (input, records) => {
      const code = (input["code"] ?? "").trim().toUpperCase();
      if (!/^[0-9A-Z\-.$/+% ]+$/.test(code)) throw new Error("Code 39 barcodes allow A–Z, 0–9 and - . $ / + % space only.");
      const found = counted(records, ["shop", "lubricants", "barcode"]).find((r) => JSON.stringify(r.data).toUpperCase().includes(code) || r.title.toUpperCase().includes(code));
      return { title: `Barcode ${code}`, amount: found?.amount ?? 0, qty: found?.qty ?? 0, status: found ? "Found" : "Not in inventory",
        summary: found ? `${code} → ${found.title} (${found.module}), stock ${found.qty}, price ₹${found.amount}.` : `${code} is a valid Code 39 label but no inventory record matches it yet.`,
        data: { code, matchedRecordId: found?.id ?? 0 } };
    },
  },
  checklist: {
    fields: [F("area", "Area / checklist", "text"), F("totalItems", "Total items"), F("doneItems", "Items completed")],
    run: (input) => {
      const total = Math.max(1, num(input, "totalItems")), done = Math.min(total, Math.max(0, num(input, "doneItems")));
      const pct = Math.round((done / total) * 100);
      return { title: `Checklist — ${input["area"]}`, amount: 0, qty: pct, status: pct === 100 ? "Completed" : "In progress",
        summary: `${input["area"]}: ${done}/${total} items done (${pct}%).`,
        data: { area: input["area"] ?? "", totalItems: total, doneItems: done, percent: pct } };
    },
  },
  register: {
    fields: [F("name", "Name / title", "text"), F("detail", "Detail", "text", false), F("amount", "Amount ₹", "number", false), F("qty", "Quantity", "number", false),
      F("status", "Status", "select", false, ["Active", "Pending", "Approved", "Completed", "Inactive"])],
    run: (input, _records, ctx) => {
      const name = (input["name"] ?? "").trim();
      if (!name) throw new Error(`"Name / title" is required for ${ctx.tool}.`);
      if (input["amount"] && !Number.isFinite(Number(input["amount"]))) throw new Error(`"Amount ₹" must be a number for ${ctx.tool}.`);
      if (input["qty"] && !Number.isFinite(Number(input["qty"]))) throw new Error(`"Quantity" must be a number for ${ctx.tool}.`);
      return {
        title: name, amount: rupees(paise(num(input, "amount"))), qty: num(input, "qty"), status: input["status"] || "Active",
        summary: `${name} saved in ${ctx.module}${input["detail"] ? ` — ${input["detail"]}` : ""} (status ${input["status"] || "Active"}).`,
        data: { detail: input["detail"] ?? "" },
      };
    },
  },
  forecast: {
    fields: [F("days", "Forecast days ahead")],
    run: (input, records) => {
      const sales = counted(records, ["sales"]);
      const byDate = new Map<string, number>();
      for (const r of sales) byDate.set(r.date, (byDate.get(r.date) ?? 0) + r.qty);
      const days = [...byDate.values()];
      const avg = days.length ? days.reduce((a, b) => a + b, 0) / days.length : 0;
      const horizon = Math.max(1, num(input, "days", 7));
      const projected = Math.round(avg * horizon);
      return { title: `Sales forecast — ${horizon} days`, amount: 0, qty: projected, status: "Generated",
        summary: days.length
          ? `Average ${Math.round(avg).toLocaleString("en-IN")} L/day over ${days.length} recorded day(s) → projected ${projected.toLocaleString("en-IN")} L for next ${horizon} days.`
          : "No daily sales records yet — record Daily Fuel Sales first; forecast needs real history.",
        data: { avgLitresPerDay: Math.round(avg), horizonDays: horizon, projectedLitres: projected, basedOnDays: days.length } };
    },
  },
  lowStock: {
    fields: [F("thresholdPercent", "Alert below % of capacity", "number", false)],
    run: (input, records, ctx): WorkflowResult => {
      const threshold = num(input, "thresholdPercent", 25);
      if (ctx.module === "shop") {
        const items = counted(records, ["shop"]);
        const low = items.filter((r) => r.qty <= Number(r.data["reorderLevel"] ?? r.data["reorder"] ?? 5));
        return { title: "Shop reorder check", amount: 0, qty: low.length, status: low.length ? "Low stock" : "OK",
          summary: low.length
            ? `${low.length} shop item(s) at/below reorder level: ${low.map((r) => `${r.title} ${r.qty}`).join("; ")}.`
            : `All ${items.length} shop item(s) above reorder level.`,
          data: { lowItems: low.map((r) => r.title).join(" | "), thresholdPercent: threshold } };
      }
      const tanks = counted(records, ["tank"]);
      const low = tanks.filter((r) => {
        const cap = Number(r.data["capacity"] ?? 0);
        return cap > 0 && (r.qty / cap) * 100 < threshold;
      });
      return { title: "Low-stock check", amount: 0, qty: low.length, status: low.length ? "Low stock" : "OK",
        summary: low.length
          ? `${low.length} tank(s) below ${threshold}%: ${low.map((r) => `${r.title} ${r.qty.toLocaleString("en-IN")} L`).join("; ")}.`
          : `All ${tanks.length} tank(s) at or above ${threshold}% of capacity.`,
        data: { lowTanks: low.map((r) => r.title).join(" | "), thresholdPercent: threshold } };
    },
  },
};

// Explicit engine per tool. Keyword rules assign the rest; the registry
// test proves all 240 resolve to a real engine with fields + computation.
const OVERRIDES: Record<string, string> = {
  "payroll:Deduction calc": "payroll", "payroll:Payslip": "payroll", "payroll:Salary setting": "payroll",
  "creditlimit:Limit setting": "creditLimit", "creditlimit:Over-limit check": "creditLimit",
  "creditlimit:Approval workflow": "creditLimit", "creditlimit:Restriction": "creditLimit",
  "ordering:Reorder suggestion": "reorder", "ordering:Purchase order": "purchaseOrder",
  "retailpurchase:Purchase orders": "purchaseOrder",
  "stockrecon:Gain & loss": "stockRecon", "stockrecon:Variance check": "stockRecon",
  "stockrecon:Opening/closing stock": "stockRecon", "stockrecon:Adjustment approval": "stockRecon",
  "bank:Bank reconciliation": "bankRecon", "digital:Settlement recon": "bankRecon",
  "upi:Matching": "matchPayments", "upi:Unmatched detection": "matchPayments",
  "meter:Litres calculation": "meter", "meter:Discrepancy check": "variance",
  "meter:Opening reading": "register", "meter:Closing reading": "register",
  "cashtally:Denomination count": "denomination", "cashtally:Expected vs actual": "variance",
  "cashtally:Short / excess": "variance", "cashtally:Tally approval": "denomination",
  "tax:Inclusive/exclusive calc": "gst", "tax:Tax rules": "register", "tax:Tax history": "aggregate",
  "profitloss:Gross profit": "margin", "profitloss:Net profit": "margin", "profitloss:Product margins": "margin",
  "accounting:Trial balance": "trialBalance", "accounting:Balance sheet": "trialBalance",
  "dip:Dip entry": "dip", "dip:Dip-to-litre": "dip", "dip:Physical vs book": "stockRecon",
  "tanker:Shortage calc": "tankerShortage", "tanker:Ordered vs received": "tankerShortage", "tanker:Claim document": "tankerShortage",
  "outstanding:Ageing analysis": "ageing",
  "attendance:Attendance report": "attendance", "attendance:Daily attendance": "attendance",
  "attendance:Check-in / out": "attendance", "attendance:Leave / absence": "attendance",
  "inspections:Findings & actions": "inspection", "inspections:Checklist": "checklist",
  "licenses:Expiry monitor": "expiry", "licenses:Renewal reminders": "expiry",
  "pos:POS billing": "pos", "pos:Multi-mode checkout": "pos", "pos:Return / refund": "variance",
  "barcode:Barcode generate": "barcode", "barcode:Barcode scan/lookup": "barcode",
  "barcode:Inventory lookup": "barcode", "barcode:Label print": "barcode",
  "advancedanalytics:Forecast": "forecast", "tank:Low-stock alerts": "lowStock",
  "shop:Reorder alerts": "lowStock", "notifications:Low-stock alerts": "lowStock",
  "notifications:Over-limit alerts": "ageing", "notifications:Expiry reminders": "expiry",
  "notifications:Discrepancy alerts": "variance",
  "safety:Safety checklist": "checklist", "cleanliness:Cleaning checklist": "checklist",
  "cleanliness:Hygiene inspection": "inspection", "safety:Extinguisher check": "expiry",
  "closing:Payment recon": "bankRecon", "closing:Verify transactions": "matchPayments",
  "sales:Sales value calc": "meter",
  // 170-generic review: tools whose correct result is not a plain module
  // total get dedicated engines; entry tools that keyword rules sent to
  // aggregate are registers; money-out tools record negative ledger entries.
  "dashboard:Fuel sales value": "fuelSales",
  "dashboard:Litres by product": "litresByProduct",
  "dashboard:KPI overview": "kpi",
  "dashboard:Cash short / excess": "variance",
  "dailyreport:Sales report": "fuelSales",
  "dailyreport:Outstanding summary": "outstanding",
  "dailyreport:Print day report": "kpi",
  "analytics:Daily litres": "dailyLitres",
  "outstanding:Total outstanding": "outstanding",
  "outstanding:Payment collection": "settlement",
  "outstanding:Reminders": "outstanding",
  "creditslips:Settlement / cancel": "settlement",
  "creditcustomers:Balance monitor": "partyBalance",
  "creditcustomers:Profile & history": "partyBalance",
  "creditcustomers:Account status": "partyBalance",
  "statement:Party statement": "partyBalance",
  "statement:Date-range statement": "partyBalance",
  "statement:Statement print": "partyBalance",
  "statement:Export / share": "partyBalance",
  "supplier:Outstanding balance": "supplierBalance",
  "purchase:Supplier payment": "paymentOut",
  "purchase:Payables monitor": "supplierBalance",
  "cash:Cash payment": "paymentOut",
  "cash:Cash balance": "cashBalance",
  "cash:Daily cash ledger": "cashBalance",
  "pettycash:Petty allocation": "register",
  "pettycash:Voucher": "paymentOut",
  "pettycash:Reimbursement": "paymentOut",
  "pettycash:Balance report": "cashBalance",
  "profitloss:Monthly / yearly P&L": "pnl",
  "tax:GST report": "gstReport",
  "shop:Stock valuation": "valuation",
  "lubricants:Profitability": "margin",
  "shift:Staff assignment": "register",
  "cleanliness:Staff assignment": "register",
  "scheduling:Duty roster": "register",
  "scheduling:Shift replacement": "register",
  "scheduling:Overtime": "register",
  "machines:Maintenance schedule": "register",
  "incidents:Incident report": "register",
  "inspections:Inspection schedule": "register",
  "documents:Upload & organise": "register",
};

function engineFor(moduleId: string, tool: string): string {
  const override = OVERRIDES[`${moduleId}:${tool}`];
  if (override) return override;
  const t = tool.toLowerCase();
  if (/recon|matching|unmatched/.test(t)) return "bankRecon";
  if (/variance|short|excess|discrepancy/.test(t)) return "variance";
  if (/checklist|completion/.test(t)) return "checklist";
  if (/expiry|renewal/.test(t)) return "expiry";
  if (/forecast/.test(t)) return "forecast";
  if (/report|summary|history|analysis|compare|trends|overview|monitor|balance|outstanding|performance|valuation|ageing|ledger|statement|charts|kpi|value|litres by|alerts|reminders|search|filters|preferences|help|sessions|logs|tracking|pending|status|records|export|print|preview|support|versions|mapping|errors|duplicate|sync|conflict|backup|restore|import|share|collection|approval|schedule|roster|assignment|replacement|overtime|contacts|directory|documents|organise|upload|generate|reimbursement|allocation|voucher|categories|modes|accounts|history/.test(t)) return "aggregate";
  return "register";
}

export const WORKFLOWS: WorkflowDef[] = MODULES.flatMap((m) =>
  m.tools.map((tool) => {
    const engine = engineFor(m.id, tool);
    const def = ENGINES[engine] ?? ENGINES["register"]!;
    const ctx: WorkflowContext = { module: m.id, tool };
    return { module: m.id, tool, engine, fields: def.fields,
      run: (input: Record<string, string>, records: WorkflowRecord[]) => def.run(input, records, ctx) };
  }),
);

export function findWorkflow(moduleId: string, tool: string): WorkflowDef | undefined {
  return WORKFLOWS.find((w) => w.module === moduleId && w.tool === tool);
}
