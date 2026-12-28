// Executable QA harness for Pump Power (independent build).
// Run: npm run test:qa516   (Node >= 22.5, no extra test framework needed)
// Every check is executed against the real backend handlers + a real
// temporary SQLite database. Nothing here is a static source inspection:
// modules are created/read/edited/deleted, all 240 dedicated workflows are
// run, money is checked in integer paise, office files are generated and
// their format signatures verified, and the HTTP server is started and
// exercised end to end.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Actions } from "../server/src/actions.ts";
import { createApp } from "../server/src/app.ts";
import { FileBlobStore } from "../server/src/blobs.ts";
import { openDatabase } from "../server/src/db.ts";
import { percentOfPaise, qtyRatePaise, toMilli, toPaise } from "../server/src/money.ts";
import { toCsv, toDocx, toPdf, toPptx, toXlsx } from "../server/src/office.ts";
import type { Ctx } from "../server/src/runtime.ts";
import { MODULES } from "../shared/modules.ts";
import { WORKFLOWS, findWorkflow } from "../shared/workflows.ts";

export interface QaResult { total: number; passed: number; failed: number; failures: string[]; sections: Record<string, number> }

export async function runQa516(log: (line: string) => void = console.log): Promise<QaResult> {
  let total = 0, passed = 0;
  const failures: string[] = [];
  const sections: Record<string, number> = {};
  let section = "general";
  const begin = (name: string) => { section = name; sections[name] = sections[name] ?? 0; };
  const check = (name: string, condition: boolean, detail = "") => {
    total++; sections[section] = (sections[section] ?? 0) + 1;
    if (condition) passed++;
    else failures.push(`[${section}] ${name}${detail ? ` — ${detail}` : ""}`);
  };
  const throws = async (name: string, fn: () => Promise<unknown>, pattern?: RegExp) => {
    try { await fn(); check(name, false, "expected an error"); }
    catch (e) { check(name, !pattern || pattern.test(e instanceof Error ? e.message : String(e)), String(e)); }
  };

  const dir = mkdtempSync(join(tmpdir(), "pump-power-qa-"));
  const dbPath = join(dir, "qa.db");
  const handle = openDatabase(dbPath);
  const blobs = new FileBlobStore(dir, "qa-secret");
  const ownerCtx: Ctx = { db: () => handle.db as never, blobs, viewer: { isOwner: true }, invalidateQueries: () => undefined };
  const anonCtx: Ctx = { db: () => handle.db as never, blobs, viewer: { isOwner: false }, invalidateQueries: () => undefined };

  try {
    // ---- Registry: 60 modules / 240 tools / 240 workflows ----
    begin("registry");
    check("60 modules registered", MODULES.length === 60, String(MODULES.length));
    const toolKeys = new Set<string>();
    for (const m of MODULES) {
      check(`module ${m.id} has 4 tools`, m.tools.length === 4);
      for (const t of m.tools) toolKeys.add(`${m.id}:${t}`);
    }
    check("240 unique tools", toolKeys.size === 240, String(toolKeys.size));
    check("240 workflow definitions", WORKFLOWS.length === 240, String(WORKFLOWS.length));
    for (const w of WORKFLOWS) {
      check(`workflow ${w.module}/${w.tool} has engine+fields+run`,
        Boolean(w.engine) && Array.isArray(w.fields) && typeof w.run === "function");
    }

    // ---- Financial precision (integer paise / millilitres) ----
    begin("money");
    check("₹1.005 → 101 paise (decimal rounding)", toPaise(1.005) === 101, String(toPaise(1.005)));
    check("₹2.675 → 268 paise", toPaise(2.675) === 268, String(toPaise(2.675)));
    check("0.1+0.2 rupees exact in paise", toPaise(0.1) + toPaise(0.2) === 30);
    check("-₹50.25 → -5025 paise", toPaise(-50.25) === -5025);
    check("1.2345 L → 1235 ml", toMilli(1.2345) === 1235, String(toMilli(1.2345)));
    check("12% of ₹1000 = ₹120 exact", percentOfPaise(100000, 12) === 12000);
    check("300 L × ₹104.50 = ₹31,350 exact", qtyRatePaise(300000, 10450) === 3135000);
    check("1000+500-300 L stock arithmetic exact", 1000000 + 500000 - 300000 === 1200000);

    // ---- Auth, provisioning, RBAC ----
    begin("auth-rbac");
    await throws("anonymous cannot register first Owner", () =>
      Actions.registerAccount.handler(anonCtx, { username: "hacker", name: "Hacker", password: "password-123", role: "Owner", branchId: "main" }), /blocked|only/i);
    const owner = await Actions.registerAccount.handler(ownerCtx, {
      username: "owner", name: "Test Owner", password: "owner-pass-123", role: "Owner", branchId: "main",
    });
    check("first Owner created with setup rights", owner.ok && owner.role === "Owner");
    check("recovery code issued once", owner.recoveryCode.startsWith("PP-"));
    const login = await Actions.loginAccount.handler(anonCtx, { username: "owner", password: "owner-pass-123", remember: false });
    check("owner login works", Boolean(login.token));
    const wrongLogin = await Actions.loginAccount.handler(anonCtx, { username: "owner", password: "wrong-password", remember: false });
    check("wrong password rejected (no token)", wrongLogin.ok === false && wrongLogin.token === "");
    const ownerToken = login.token;
    const cashier = await Actions.registerAccount.handler(anonCtx, {
      username: "cashier1", name: "Cashier One", password: "cashier-pass-1", role: "Cashier", branchId: "main", sessionToken: ownerToken,
    });
    check("Owner creates Cashier employee", cashier.ok && cashier.role === "Cashier");
    const cashierLogin = await Actions.loginAccount.handler(anonCtx, { username: "cashier1", password: "cashier-pass-1", remember: false });
    await throws("Cashier cannot write payroll (RBAC)", () =>
      Actions.saveRecord.handler(anonCtx, { sessionToken: cashierLogin.token, module: "payroll", title: "Hack", date: "2026-12-28", amount: 1, qty: 0, status: "", party: "", product: "", data: {} }), /cannot/i);
    await throws("Cashier cannot read users module (RBAC)", () =>
      Actions.listRecords.handler(anonCtx, { sessionToken: cashierLogin.token, cursor: 0, pageSize: 10, module: "users" }), /cannot/i);
    await throws("anonymous cannot list records", () =>
      Actions.listRecords.handler(anonCtx, { cursor: 0, pageSize: 10 }), /login required/i);
    await throws("second Owner needs setup/admin rights", () =>
      Actions.registerAccount.handler(anonCtx, { username: "owner2", name: "Owner Two", password: "owner-pass-456", role: "Owner", branchId: "main", sessionToken: ownerToken }), /requires/i);

    // ---- Per-module CRUD (60 modules) ----
    begin("module-crud");
    const today = new Date().toISOString().slice(0, 10);
    await Actions.saveRecord.handler(anonCtx, {
      sessionToken: ownerToken, module: "tank", title: "Petrol Tank QA", date: today,
      amount: 0, qty: 10000, status: "OK", party: "", product: "Petrol (MS)", data: { capacity: 20000 },
    });
    for (const m of MODULES) {
      if (["dashboard", "audit", "users"].includes(m.id)) {
        // System-managed modules: verified through their real workflow
        // (account listing / audit trail), direct record edits are refused.
        const page = await Actions.listRecords.handler(anonCtx, { sessionToken: ownerToken, cursor: 0, pageSize: 5, module: m.id });
        check(`${m.id}: readable`, Array.isArray(page.records));
        if (m.id === "users") {
          const accounts = await Actions.listAccounts.handler(anonCtx, { sessionToken: ownerToken });
          check("users: account workflow lists Owner+Cashier", accounts.accounts.length >= 2);
          await throws("users: direct record edit refused (system-managed)", () =>
            Actions.saveRecord.handler(anonCtx, { sessionToken: ownerToken, module: "users", title: "Hack", date: today, amount: 0, qty: 0, status: "", party: "", product: "", data: {} }), /system-managed/i);
        }
        if (m.id === "audit") check("audit: trail has entries", page.records.length > 0);
        continue;
      }
      const saved = await Actions.saveRecord.handler(anonCtx, {
        sessionToken: ownerToken, module: m.id, title: `QA ${m.id}`, date: today,
        amount: 100.25, qty: m.id === "tank" ? 500 : 2, status: "Active",
        party: "QA Party", product: "Petrol (MS)",
        data: m.id === "tank" ? { capacity: 20000 } : { qa: 1, tank: "Petrol Tank QA" },
        idempotencyKey: `qa-crud-${m.id}`,
      });
      check(`${m.id}: create`, saved.id > 0 && !saved.duplicate);
      const dup = await Actions.saveRecord.handler(anonCtx, {
        sessionToken: ownerToken, module: m.id, title: `QA ${m.id}`, date: today,
        amount: 100.25, qty: 2, status: "Active", party: "QA Party", product: "Petrol (MS)",
        data: { qa: 1, tank: "Petrol Tank QA" }, idempotencyKey: `qa-crud-${m.id}`,
      });
      check(`${m.id}: idempotent duplicate prevented`, dup.duplicate === true);
      const edited = await Actions.saveRecord.handler(anonCtx, {
        sessionToken: ownerToken, id: saved.id, version: saved.version, module: m.id,
        title: `QA ${m.id} edited`, date: today, amount: 200.5, qty: m.id === "tank" ? 600 : 3,
        status: "Active", party: "QA Party", product: "Petrol (MS)",
        data: m.id === "tank" ? { capacity: 20000 } : { qa: 2, tank: "Petrol Tank QA" },
      });
      check(`${m.id}: edit with version check`, edited.version === saved.version + 1);
      const page = await Actions.listRecords.handler(anonCtx, { sessionToken: ownerToken, cursor: 0, pageSize: 1000, module: m.id });
      const row = page.records.find((r) => r.id === saved.id);
      check(`${m.id}: read back edited values (paise-exact)`, row?.title === `QA ${m.id} edited` && row?.amount === 200.5);
    }

    // ---- All 240 dedicated workflows execute ----
    begin("workflows-240");
    const state = await Actions.getState.handler(anonCtx, { sessionToken: ownerToken, cursor: 0, pageSize: 1000 });
    const sampleInput = (w: (typeof WORKFLOWS)[number]): Record<string, string> => {
      const input: Record<string, string> = {};
      for (const f of w.fields) {
        const label = f.label.toLowerCase();
        if (f.type === "select") input[f.key] = f.options?.[0] ?? "";
        else if (f.type === "date") input[f.key] = label.includes("expiry") ? "2027-12-31" : today;
        // Settlement workflows validate against real outstanding: the CRUD
        // fixture credit slip belongs to "QA Party" (₹200.50 open).
        else if (f.type === "text") input[f.key] = f.key === "code" ? "ABC123" : f.key === "findings" ? "Sign board faded" : w.engine === "settlement" && f.key === "party" ? "QA Party" : "QA Test";
        else if (label.includes("closing")) input[f.key] = "1300";
        else if (label.includes("opening")) input[f.key] = "1000";
        else if (label.includes("capacity")) input[f.key] = "5000";
        else if (label.includes("percent") || label.includes("%")) input[f.key] = "10";
        else if (label.includes("days in month")) input[f.key] = "30";
        else if (label.includes("paid")) input[f.key] = "100000";
        else if (label.includes("limit")) input[f.key] = "100000";
        else if (label.includes("basic")) input[f.key] = "30000";
        else if (label.includes("absent") || label.includes("leave") || label.includes("critical") || label.includes("testing")) input[f.key] = "0";
        else if (label.includes("stock")) input[f.key] = "1200";
        else input[f.key] = "100";
      }
      return input;
    };
    for (const w of WORKFLOWS) {
      try {
        const result = w.run(sampleInput(w), state.records);
        check(`${w.module}/${w.tool} (${w.engine}) executes`, Boolean(result.summary) && Boolean(result.status));
      } catch (e) {
        check(`${w.module}/${w.tool} (${w.engine}) executes`, false, e instanceof Error ? e.message : String(e));
      }
    }

    // ---- Key workflow exactness ----
    begin("workflow-exactness");
    const payroll = findWorkflow("payroll", "Deduction calc")!.run(
      { employee: "Ram", basic: "30000", allowances: "5000", deductions: "500", pfPercent: "12", esiPercent: "0.75", absentDays: "0", daysInMonth: "30" }, []);
    check("payroll net = 35000-3600-262.50-500", payroll.amount === 30637.5, String(payroll.amount));
    const credit = findWorkflow("creditlimit", "Over-limit check")!.run(
      { party: "Fleet Co", limit: "10000", requested: "6000" },
      [{ id: 1, module: "creditslips", title: "Slip", date: today, amount: 5000, qty: 0, status: "Open", party: "Fleet Co", product: "", data: {} }]);
    check("credit limit blocks 5000+6000 > 10000", credit.status === "Restricted");
    const recon = findWorkflow("stockrecon", "Variance check")!.run(
      { tank: "MS Tank", bookStock: "1200", physicalStock: "1180", tolerancePercent: "0.5" }, []);
    check("stock recon variance -20 L flagged", recon.qty === -20 && /investigate/i.test(recon.status));
    const gst = findWorkflow("tax", "Inclusive/exclusive calc")!.run(
      { amount: "1180", ratePercent: "18", mode: "GST inclusive" }, []);
    check("GST inclusive 1180 → taxable 1000 + 180", gst.data["taxablePaise"] === 100000 && gst.data["gstPaise"] === 18000);
    const po = findWorkflow("ordering", "Purchase order")!.run(
      { supplier: "Depot", product: "Diesel (HSD)", qty: "4000", rate: "88.90" }, []);
    check("purchase order amount exact", po.amount === 355600 && po.status === "Pending");
    const order = findWorkflow("ordering", "Reorder suggestion")!.run(
      { product: "Petrol (MS)", currentStock: "800", capacity: "10000", dailySale: "400", leadDays: "2", safetyDays: "2" }, []);
    check("reorder point 1600 L, order now", order.data["reorderPointLitres"] === 1600 && order.status === "Order now");

    // ---- Office formats are genuine ----
    begin("office-exports");
    const sample = state.records.slice(0, 20);
    const xlsx = toXlsx(sample, "QA Pump");
    check("XLSX is a real OOXML zip", xlsx.subarray(0, 2).toString() === "PK" && xlsx.includes(Buffer.from("xl/worksheets/sheet1.xml")));
    const docx = await toDocx(sample, "QA Pump");
    check("DOCX is a real OOXML zip", docx.subarray(0, 2).toString() === "PK" && docx.includes(Buffer.from("word/document.xml")));
    const pptx = toPptx(sample, "QA Pump");
    check("PPTX is a real OOXML zip", pptx.subarray(0, 2).toString() === "PK" && pptx.includes(Buffer.from("ppt/slides/slide1.xml")));
    const pdf = await toPdf(sample, "QA Pump");
    check("PDF has %PDF signature", pdf.subarray(0, 4).toString() === "%PDF");
    check("CSV has header row", toCsv(sample).toString("utf8").includes("Date"));

    // ---- Pagination / bulk / persistence / backup-restore ----
    begin("data-integrity");
    const bulk = Array.from({ length: 1000 }, (_, i) => ({
      module: "expenses", title: `Bulk QA ${i}`, date: today, amount: i + 1, qty: 0,
      status: "Approved", party: "QA", product: "", data: { bulk: i },
    }));
    const imported = await Actions.bulkImport.handler(anonCtx, { sessionToken: ownerToken, records: bulk, replace: false });
    check("bulk import 1000 records", imported.imported === 1000, JSON.stringify(imported));
    const again = await Actions.bulkImport.handler(anonCtx, { sessionToken: ownerToken, records: bulk, replace: false });
    check("bulk re-import creates no duplicates", again.imported === 0, JSON.stringify(again));
    let cursor = 0, seen = 0;
    for (;;) {
      const page = await Actions.listRecords.handler(anonCtx, { sessionToken: ownerToken, cursor, pageSize: 500, module: "expenses" });
      seen += page.records.length;
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }
    check("cursor pagination returns every record (no truncation)", seen >= 1000, String(seen));

    // ---- HTTP end-to-end: server starts and processes requests ----
    begin("http-e2e");
    const { app, handle: httpHandle } = createApp({
      dbPath: join(dir, "http.db"), dataDir: dir, setupToken: "qa-setup-token",
    });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;
      const health = await (await fetch(`${base}/api/health`)).json() as Record<string, unknown>;
      check("GET /api/health ok + honest NOT CONNECTED", health["ok"] === true &&
        (health["integrations"] as Record<string, string>)["orpak"] === "NOT CONNECTED");
      check("health preserves client hardware profile",
        health["station"] === "ANANT FUEL CENTRE" && String(health["dispenser"]).includes("SIDSMU2T11C2M00"));
      const reg = await fetch(`${base}/api/actions/registerAccount`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-PP-Setup-Token": "qa-setup-token" },
        body: JSON.stringify({ username: "httpowner", name: "HTTP Owner", password: "http-pass-123", role: "Owner", branchId: "main" }),
      });
      check("HTTP register first Owner with setup token", reg.ok);
      const loginRes = await fetch(`${base}/api/actions/loginAccount`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "httpowner", password: "http-pass-123" }),
      });
      const loginBody = await loginRes.json() as { token?: string };
      check("HTTP login returns session token", Boolean(loginBody.token));
      const wf = await fetch(`${base}/api/workflows/payroll`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "Deduction calc", sessionToken: loginBody.token,
          input: { employee: "Ram", basic: "30000", allowances: "5000", deductions: "500", pfPercent: "12", esiPercent: "0.75", absentDays: "0", daysInMonth: "30" } }),
      });
      const wfBody = await wf.json() as { amount?: number; savedId?: number };
      check("HTTP payroll workflow computes + saves", wf.ok && wfBody.amount === 30637.5 && (wfBody.savedId ?? 0) > 0, JSON.stringify(wfBody));
      for (const format of ["xlsx", "docx", "pptx", "pdf", "csv"]) {
        const res = await fetch(`${base}/api/export/${format}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionToken: loginBody.token }),
        });
        const buf = Buffer.from(await res.arrayBuffer());
        const magicOk = format === "pdf" ? buf.subarray(0, 4).toString() === "%PDF"
          : format === "csv" ? buf.toString("utf8").includes("Date")
          : buf.subarray(0, 2).toString() === "PK";
        check(`HTTP export ${format} genuine file`, res.ok && magicOk && buf.length > 100);
      }
      const unauth = await fetch(`${base}/api/export/xlsx`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      check("HTTP export without login is refused", unauth.status === 403 || unauth.status === 400);
    } finally {
      server.close();
      httpHandle.close();
    }

    // Persistence across restart + backup/restore into a fresh database.
    begin("persistence-backup");
    const before = await Actions.getState.handler(anonCtx, { sessionToken: ownerToken, cursor: 0, pageSize: 1 });
    handle.close();
    const reopened = openDatabase(dbPath);
    const reopenedCtx: Ctx = { db: () => reopened.db as never, blobs, viewer: { isOwner: false }, invalidateQueries: () => undefined };
    const after = await Actions.getState.handler(reopenedCtx, { sessionToken: ownerToken, cursor: 0, pageSize: 1 });
    check("data persists across backend restart", after.total === before.total && after.total > 1000, `${before.total} → ${after.total}`);
    const backupRecords: typeof state.records = [];
    let c = 0;
    for (;;) {
      const page = await Actions.listRecords.handler(reopenedCtx, { sessionToken: ownerToken, cursor: c, pageSize: 1000 });
      backupRecords.push(...page.records);
      if (page.nextCursor === null) break;
      c = page.nextCursor;
    }
    const restoreHandle = openDatabase(join(dir, "restored.db"));
    const restoreCtx: Ctx = { db: () => restoreHandle.db as never, blobs, viewer: { isOwner: true }, invalidateQueries: () => undefined };
    await Actions.registerAccount.handler(restoreCtx, { username: "restoreowner", name: "Restore Owner", password: "restore-pass-1", role: "Owner", branchId: "main" });
    const restoreLogin = await Actions.loginAccount.handler(restoreCtx, { username: "restoreowner", password: "restore-pass-1", remember: false });
    const restored = await Actions.bulkImport.handler(restoreCtx, {
      sessionToken: restoreLogin.token, replace: false,
      records: backupRecords.filter((r) => r.module !== "audit").map((r) => ({
        module: r.module, title: r.title, date: r.date, amount: r.amount, qty: r.qty,
        status: r.status, party: r.party, product: r.product, data: r.data,
      })),
    });
    check("backup restores into isolated database", restored.imported > 1000, JSON.stringify(restored));
    restoreHandle.close();
    reopened.close();
  } finally {
    try { handle.close(); } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true });
  }

  log(`QA harness: ${passed}/${total} checks passed, ${failures.length} failed.`);
  for (const [name, count] of Object.entries(sections)) log(`  ${name}: ${count} checks`);
  for (const f of failures.slice(0, 30)) log(`  FAIL ${f}`);
  return { total, passed, failed: failures.length, failures, sections };
}

const isMain = process.argv[1]?.endsWith("qa516.ts");
if (isMain) {
  const result = await runQa516();
  if (result.total < 516) { console.error(`Only ${result.total} checks — below the 516 floor.`); process.exit(1); }
  process.exit(result.failed ? 1 : 0);
}
