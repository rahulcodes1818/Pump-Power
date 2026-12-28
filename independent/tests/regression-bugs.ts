// Executable regression tests for BUG-01..BUG-05 (2026-12-28 independent
// testing), the three offline transaction-integrity defects found after
// the 880-check pass (logout deleting unsynced transactions, sync
// accepting invalid/non-JSON HTTP 200 acknowledgements, concurrent
// offline saves collapsing to one queued entry — plus restart, session
// expiration, reconnect and repeated/concurrent sync with multiple
// pending transactions), and business-value checks for the 170 generic
// workflows.
// Run: node tests/regression-bugs.ts   (also part of npm test via run-all.ts)
// The real client api.ts/native.ts run against stubbed fetch/localStorage;
// workflows run directly from shared/workflows.ts. No static inspection
// except BUG-05's start-script assertion (build/start itself is verified by
// npm run build && npm start).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WORKFLOWS, findWorkflow, type WorkflowRecord } from "../shared/workflows.ts";

export interface RegressionResult { total: number; passed: number; failed: number; failures: string[] }

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number { return this.map.size; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void { this.map.set(k, String(v)); }
  removeItem(k: string): void { this.map.delete(k); }
  dump(): string { return [...this.map.values()].join("\n"); }
  keys(): string[] { return [...this.map.keys()]; }
}

export async function runRegression(log: (line: string) => void = console.log): Promise<RegressionResult> {
  let total = 0, passed = 0;
  const failures: string[] = [];
  const check = (name: string, condition: boolean, detail = "") => {
    total++;
    if (condition) { passed++; log(`PASS regression: ${name}`); }
    else { failures.push(`${name}${detail ? ` — ${detail}` : ""}`); log(`FAIL regression: ${name}${detail ? ` — ${detail}` : ""}`); }
  };

  // ---------- Browser stubs + programmable fake server ----------
  const local = new MemoryStorage();
  const session = new MemoryStorage();
  local.setItem("pp-server-url", "https://pump.example.com");
  // Legacy unscoped plaintext data from the vulnerable version.
  local.setItem("pp-state-cache", JSON.stringify({ records: [{ title: "LEGACY-SECRET" }], role: "Owner" }));
  local.setItem("pp-offline-queue", "[]");
  local.setItem("pp-cache", "[]");
  local.setItem("pp-queue", "[]");
  const g = globalThis as Record<string, unknown>;
  const savedGlobals = {
    localStorage: g["localStorage"], sessionStorage: g["sessionStorage"],
    window: g["window"], fetch: g["fetch"],
  };
  g["localStorage"] = local;
  g["sessionStorage"] = session;
  g["window"] = { addEventListener: () => undefined };

  let online = true;
  let saveShouldFail = false;
  // Invalid-acknowledgement modes for queueable mutations: the fake server
  // answers HTTP 200 with content that must never count as acceptance, and
  // does not record the transaction.
  let ackMode: "ok" | "html" | "empty" | "invalid-json" | "wrong-shape" |
    "ok-false" | "error-200" | "queued-ack" | "id-zero" | "array" = "ok";
  const serverReceived: Array<Record<string, unknown>> = [];
  const receivedActions: string[] = [];
  const users: Record<string, { token: string; role: string; branchId: string; title: string }> = {
    owner: { token: "owner-token-1", role: "Owner", branchId: "all", title: "OWNER-SECRET-RECORD" },
    cashier1: { token: "cashier-token-1", role: "Cashier", branchId: "main", title: "CASHIER-RECORD" },
  };
  const stateFor = (token: string) => {
    const entry = Object.entries(users).find(([, u]) => u.token === token);
    if (!entry) return null;
    const [username, u] = entry;
    return {
      records: [{ id: 1, module: "sales", title: u.title, date: "2026-12-28", amount: 900, qty: 9,
        status: "Closed", party: "", product: "Petrol (MS)", data: {}, environment: "production",
        branch_id: u.branchId, version: 1 }],
      settings: { pumpName: "Test Pump" }, adminConfigured: true, authRequired: false,
      hasAccounts: true, total: 1, nextCursor: null, pageSize: 500,
      role: u.role, user: username, branchId: u.branchId, developer: false, expiresAt: "",
      isSpaceOwner: false, readPermissions: ["sales"], writePermissions: ["sales"],
      notificationSeen: { demo: [], production: [] },
    };
  };
  g["fetch"] = async (url: string, init: { body?: string }) => {
    if (!online) throw new TypeError("fetch failed");
    const name = String(url).split("/api/actions/")[1] ?? "";
    const args = JSON.parse(init.body ?? "{}") as Record<string, unknown>;
    const reply = (body: unknown, ok = true, status = 200) => ({
      ok, status,
      headers: { get: (h: string) => h.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null },
      text: async () => JSON.stringify(body),
      json: async () => body,
    });
    const badAck = () => {
      const raw = (text: string, contentType: string) => ({
        ok: true, status: 200,
        headers: { get: (h: string) => h.toLowerCase() === "content-type" ? contentType : null },
        text: async () => text,
        json: async () => { throw new SyntaxError("not json"); },
      });
      switch (ackMode) {
        case "html": return raw("<html><body>Captive portal — sign in to Wi-Fi</body></html>", "text/html");
        case "empty": return raw("", "application/json");
        case "invalid-json": return raw("{not json", "application/json");
        case "array": return reply([1, 2, 3]);
        case "wrong-shape": return reply({ hello: "world" });
        case "ok-false": return reply({ ok: false });
        case "error-200": return reply({ error: "not actually saved" });
        case "queued-ack": return reply({ id: 0, duplicate: false, version: 1, ok: true, queued: true });
        case "id-zero": return reply({ id: 0, duplicate: false, version: 1 });
        default: return reply({ ok: true });
      }
    };
    if (name === "loginAccount") {
      const u = users[String(args["username"])];
      if (!u) return reply({ ok: false, token: "", role: "", name: "", branchId: "", developer: false, expiresAt: "" });
      return reply({ ok: true, token: u.token, role: u.role, name: String(args["username"]), branchId: u.branchId, developer: false, expiresAt: "" });
    }
    if (name === "getState") {
      const state = stateFor(String(args["sessionToken"] ?? args["adminToken"] ?? ""));
      return reply(state ?? { records: [], settings: {}, adminConfigured: true, authRequired: true,
        hasAccounts: true, total: 0, nextCursor: null, pageSize: 500, role: "", user: "", branchId: "",
        developer: false, expiresAt: "", isSpaceOwner: false, readPermissions: [], writePermissions: [],
        notificationSeen: { demo: [], production: [] } });
    }
    if (name === "saveRecord") {
      if (saveShouldFail) return reply({ error: "Server validation failed (test)" }, false, 400);
      if (ackMode !== "ok") return badAck();
      serverReceived.push(args);
      receivedActions.push(name);
      return reply({ id: serverReceived.length, duplicate: false, version: 1 });
    }
    if (["deleteRecord", "reverseRecord", "bulkImport", "saveSetting"].includes(name)) {
      if (ackMode !== "ok") return badAck();
      receivedActions.push(name);
      if (name === "reverseRecord") return reply({ ok: true, reversalId: 99, message: "Reversed" });
      if (name === "bulkImport") {
        const n = Array.isArray(args["records"]) ? args["records"].length : 0;
        return reply({ imported: n, skippedDuplicates: 0 });
      }
      return reply({ ok: true });
    }
    if (name === "logoutAccount") return reply({ ok: true });
    return reply({ ok: true });
  };

  const { api, syncOfflineQueue, offlineQueueCount } = await import("../client/src/api.ts");
  const native = await import("../client/src/native.ts");

  check("legacy unscoped plaintext cache/queue purged on load",
    local.getItem("pp-state-cache") === null && local.getItem("pp-cache") === null &&
    local.getItem("pp-queue") === null && local.getItem("pp-offline-queue") === null);
  check("sha256 known vector", native.sha256Hex("abc") ===
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

  // ---------- BUG-01: offline transaction loss ----------
  const login = await api.loginAccount({ username: "owner", password: "x", remember: false });
  check("BUG-01 setup: owner login", login.ok && Boolean(login.token));
  const ownerState = await api.getState({ sessionToken: login.token, cursor: 0, pageSize: 500 });
  check("BUG-01 setup: owner state cached online", ownerState.records.length === 1);
  check("BUG-02: cached records encrypted at rest (no plaintext title)",
    !local.dump().includes("OWNER-SECRET-RECORD"));

  online = false;
  const queued = await api.saveRecord({
    sessionToken: login.token, module: "sales", title: "Offline sale", date: "2026-12-28",
    amount: 900, qty: 9, status: "Closed", party: "", product: "Petrol (MS)", data: {},
  }) as { queued?: boolean };
  check("BUG-01: offline save reported queued, not server-saved", queued.queued === true);
  check("BUG-01: entry present in offline queue", await offlineQueueCount(login.token) === 1);
  const failedSync = await syncOfflineQueue(login.token);
  check("BUG-01: sync while backend unreachable sends 0, keeps 1 queued",
    failedSync.sent === 0 && failedSync.remaining === 1, JSON.stringify(failedSync));
  check("BUG-01: transaction still queued after failed sync (not lost)",
    await offlineQueueCount(login.token) === 1 && serverReceived.length === 0);
  const failedSync2 = await syncOfflineQueue(login.token);
  check("BUG-01: repeated failed sync still keeps entry",
    failedSync2.sent === 0 && failedSync2.remaining === 1 && serverReceived.length === 0);

  online = true;
  saveShouldFail = true;
  const rejectedSync = await syncOfflineQueue(login.token);
  check("BUG-01: server rejection keeps entry queued",
    rejectedSync.sent === 0 && rejectedSync.remaining === 1 && serverReceived.length === 0);
  saveShouldFail = false;
  const goodSync = await syncOfflineQueue(login.token);
  check("BUG-01: sync after reconnect sends exactly 1, queue empty",
    goodSync.sent === 1 && goodSync.remaining === 0 && serverReceived.length === 1,
    JSON.stringify(goodSync));
  check("BUG-01: server received the offline transaction with idempotency key",
    serverReceived[0]?.["title"] === "Offline sale" && Boolean(serverReceived[0]?.["idempotencyKey"]));
  const emptySync = await syncOfflineQueue(login.token);
  check("BUG-01: second sync sends nothing (no duplicate)",
    emptySync.sent === 0 && serverReceived.length === 1);

  // ---------- BUG-02: offline authorization ----------
  online = false;
  const noToken = await api.getState({ cursor: 0, pageSize: 500 });
  check("BUG-02: offline getState without token returns no records/role",
    noToken.authRequired === true && noToken.records.length === 0 && noToken.role === "");
  const wrongToken = await api.getState({ sessionToken: "forged-token", cursor: 0, pageSize: 500 });
  check("BUG-02: offline getState with wrong token returns no records/role",
    wrongToken.authRequired === true && wrongToken.records.length === 0 && wrongToken.role === "");
  const ownerOffline = await api.getState({ sessionToken: login.token, cursor: 0, pageSize: 500 });
  check("BUG-02: valid owner token still gets its own cached state offline",
    ownerOffline.role === "Owner" && ownerOffline.records[0]?.title === "OWNER-SECRET-RECORD");
  let unauthorizedQueued = false;
  try {
    await api.saveRecord({ module: "sales", title: "No auth", date: "2026-12-28", amount: 1, qty: 1,
      status: "", party: "", product: "", data: {} });
  } catch { unauthorizedQueued = true; }
  check("BUG-02: offline write without valid session is refused, not queued", unauthorizedQueued);

  // Account switching: cashier logs in; owner's cache/queue are inaccessible.
  online = true;
  const cashierLogin = await api.loginAccount({ username: "cashier1", password: "x", remember: false });
  await api.getState({ sessionToken: cashierLogin.token, cursor: 0, pageSize: 500 });
  online = false;
  const ownerAfterSwitch = await api.getState({ sessionToken: login.token, cursor: 0, pageSize: 500 });
  check("BUG-02: after account switch, previous Owner cache inaccessible",
    ownerAfterSwitch.authRequired === true && ownerAfterSwitch.records.length === 0 && ownerAfterSwitch.role === "");
  const cashierOffline = await api.getState({ sessionToken: cashierLogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: cashier sees only cashier cached state",
    cashierOffline.role === "Cashier" && cashierOffline.records[0]?.title === "CASHIER-RECORD");
  check("BUG-02: cashier queue count does not include owner entries",
    await offlineQueueCount(cashierLogin.token) === 0);

  // Branch mismatch: tamper session branch; cached identity must not match.
  const metaRaw = local.getItem("pp-offline-v2:session");
  const meta = JSON.parse(metaRaw ?? "{}") as Record<string, unknown>;
  local.setItem("pp-offline-v2:session", JSON.stringify({ ...meta, branch: "other-branch" }));
  const branchMismatch = await api.getState({ sessionToken: cashierLogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: branch mismatch returns no cached records",
    branchMismatch.authRequired === true && branchMismatch.records.length === 0);
  local.setItem("pp-offline-v2:session", metaRaw ?? "");

  // Server mismatch.
  local.setItem("pp-server-url", "https://other.example.com");
  const serverMismatch = await api.getState({ sessionToken: cashierLogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: server mismatch returns no cached records",
    serverMismatch.authRequired === true && serverMismatch.records.length === 0);
  local.setItem("pp-server-url", "https://pump.example.com");

  // Logout while offline purges cache + session, but must NOT delete the
  // unsynchronized transaction (offline integrity defect 1): it stays
  // sealed/encrypted and inaccessible until the same account logs in again.
  await api.saveRecord({ sessionToken: cashierLogin.token, module: "sales", title: "Cashier offline",
    date: "2026-12-28", amount: 100, qty: 1, status: "Closed", party: "", product: "Petrol (MS)", data: {} });
  check("BUG-02 setup: cashier offline entry queued", await offlineQueueCount(cashierLogin.token) === 1);
  await api.logoutAccount({ token: cashierLogin.token });
  const afterLogout = await api.getState({ sessionToken: cashierLogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: after logout, cached state inaccessible offline",
    afterLogout.authRequired === true && afterLogout.records.length === 0 && afterLogout.role === "");
  check("OFFLINE-1: after logout, pending queue is not exposed (count hidden)",
    await offlineQueueCount(cashierLogin.token) === 0);
  const logoutSync = await syncOfflineQueue(cashierLogin.token);
  check("OFFLINE-1: after logout, sync without login sends nothing",
    logoutSync.sent === 0 && Boolean(logoutSync.error));
  check("OFFLINE-1: unsynced transaction preserved encrypted across logout",
    local.keys().some((k) => k.startsWith("pp-offline-v2:queue:")) &&
    !local.dump().includes("Cashier offline"));
  check("BUG-02: after logout, no plaintext records remain in storage",
    !local.dump().includes("CASHIER-RECORD"));

  // Expired session loses cached state.
  online = true;
  const relogin = await api.loginAccount({ username: "owner", password: "x", remember: false });
  await api.getState({ sessionToken: relogin.token, cursor: 0, pageSize: 500 });
  const meta2 = JSON.parse(local.getItem("pp-offline-v2:session") ?? "{}") as Record<string, unknown>;
  local.setItem("pp-offline-v2:session", JSON.stringify({ ...meta2, expiresAtMs: Date.now() - 1000 }));
  online = false;
  const expired = await api.getState({ sessionToken: relogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: expired session returns no cached records/role",
    expired.authRequired === true && expired.records.length === 0 && expired.role === "");
  const expiredAgain = await api.getState({ sessionToken: relogin.token, cursor: 0, pageSize: 500 });
  check("BUG-02: expired cache stays purged", expiredAgain.records.length === 0);

  // ---------- OFFLINE-1: logout / account change / authorized re-login ----------
  // A different account logging in must neither see nor sync the cashier's
  // preserved entry; the cashier logging in again must recover and sync it.
  online = true;
  const ownerAgain = await api.loginAccount({ username: "owner", password: "x", remember: false });
  await api.getState({ sessionToken: ownerAgain.token, cursor: 0, pageSize: 500 });
  check("OFFLINE-1: different account cannot see preserved queue",
    await offlineQueueCount(ownerAgain.token) === 0);
  const receivedBeforeForeignSync = serverReceived.length;
  const foreignSync = await syncOfflineQueue(ownerAgain.token);
  check("OFFLINE-1: different account sync sends none of the preserved entries",
    foreignSync.sent === 0 && serverReceived.length === receivedBeforeForeignSync);
  const cashierAgain = await api.loginAccount({ username: "cashier1", password: "x", remember: false });
  check("OFFLINE-1: same account re-login recovers preserved queue",
    await offlineQueueCount(cashierAgain.token) === 1);
  const recoveredSync = await syncOfflineQueue(cashierAgain.token);
  check("OFFLINE-1: recovered transaction syncs exactly once after re-login",
    recoveredSync.sent === 1 && recoveredSync.remaining === 0 &&
    serverReceived.filter((r) => r["title"] === "Cashier offline").length === 1,
    JSON.stringify(recoveredSync));
  const recoveredSync2 = await syncOfflineQueue(cashierAgain.token);
  check("OFFLINE-1: repeated sync after recovery sends no duplicate",
    recoveredSync2.sent === 0 &&
    serverReceived.filter((r) => r["title"] === "Cashier offline").length === 1);

  // Online logout with pending entries (not just offline logout).
  const ownerLogin2 = await api.loginAccount({ username: "owner", password: "x", remember: false });
  await api.getState({ sessionToken: ownerLogin2.token, cursor: 0, pageSize: 500 });
  online = false;
  await api.saveRecord({ sessionToken: ownerLogin2.token, module: "sales", title: "Owner pending at logout",
    date: "2026-12-28", amount: 200, qty: 2, status: "Closed", party: "", product: "Petrol (MS)", data: {} });
  online = true;
  await api.logoutAccount({ token: ownerLogin2.token });
  check("OFFLINE-1: online logout preserves pending entry, exposes nothing",
    await offlineQueueCount(ownerLogin2.token) === 0 &&
    !local.dump().includes("Owner pending at logout"));
  const ownerLogin3 = await api.loginAccount({ username: "owner", password: "x", remember: false });
  check("OFFLINE-1: owner re-login recovers entry preserved across online logout",
    await offlineQueueCount(ownerLogin3.token) === 1);
  const ownerRecovered = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-1: entry preserved across online logout syncs once",
    ownerRecovered.sent === 1 &&
    serverReceived.filter((r) => r["title"] === "Owner pending at logout").length === 1);

  // ---------- OFFLINE-3: concurrent offline saves ----------
  await api.getState({ sessionToken: ownerLogin3.token, cursor: 0, pageSize: 500 });
  online = false;
  const concurrent = await Promise.all([1, 2, 3].map((n) => api.saveRecord({
    sessionToken: ownerLogin3.token, module: "sales", title: `Concurrent sale ${n}`,
    date: "2026-12-28", amount: n * 100, qty: n, status: "Closed", party: "",
    product: "Petrol (MS)", data: {},
  }) as Promise<{ queued?: boolean }>));
  check("OFFLINE-3: three concurrent offline saves all reported queued",
    concurrent.every((r) => r.queued === true));
  check("OFFLINE-3: three concurrent offline saves all queued (not one)",
    await offlineQueueCount(ownerLogin3.token) === 3);
  check("OFFLINE-3: concurrent entries encrypted at rest",
    !local.dump().includes("Concurrent sale"));
  const concurrentSyncs = await Promise.all([
    syncOfflineQueue(ownerLogin3.token), syncOfflineQueue(ownerLogin3.token),
    syncOfflineQueue(ownerLogin3.token),
  ]);
  check("OFFLINE-3: concurrent sync while offline sends nothing, loses nothing",
    concurrentSyncs.every((r) => r.sent === 0) &&
    await offlineQueueCount(ownerLogin3.token) === 3);
  online = true;
  const reconnectSyncs = await Promise.all([
    syncOfflineQueue(ownerLogin3.token), syncOfflineQueue(ownerLogin3.token),
    syncOfflineQueue(ownerLogin3.token),
  ]);
  check("OFFLINE-3: concurrent sync after reconnect sends each entry once",
    reconnectSyncs.reduce((a, r) => a + r.sent, 0) === 3 &&
    [1, 2, 3].every((n) =>
      serverReceived.filter((r) => r["title"] === `Concurrent sale ${n}`).length === 1),
    JSON.stringify(reconnectSyncs));
  check("OFFLINE-3: queue empty after reconnect sync, order preserved",
    await offlineQueueCount(ownerLogin3.token) === 0 &&
    serverReceived.slice(-3).map((r) => r["title"]).join(",") ===
      "Concurrent sale 1,Concurrent sale 2,Concurrent sale 3");
  const repeatSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-3: repeated sync sends no duplicates",
    repeatSync.sent === 0 && repeatSync.remaining === 0);

  // Atomic queue persistence at the storage layer: concurrent appends,
  // removals and attempt-marks must not overwrite each other.
  const ownerSession = await native.validOfflineSession(ownerLogin3.token);
  check("OFFLINE-3 setup: valid offline session for storage race test", Boolean(ownerSession));
  if (ownerSession) {
    await Promise.all(Array.from({ length: 10 }, (_, i) => native.queueOffline({
      idempotencyKey: `race-${i}`, action: "saveRecord",
      args: { title: `Race ${i}` }, queuedAt: Date.now(), attempts: 0,
    }, ownerSession)));
    check("OFFLINE-3: ten concurrent queue appends all preserved",
      await offlineQueueCount(ownerLogin3.token) === 10);
    await Promise.all([
      native.removeQueued("race-0", ownerSession),
      native.removeQueued("race-1", ownerSession),
      native.markQueuedAttempt("race-2", ownerSession, "test failure"),
      native.queueOffline({ idempotencyKey: "race-10", action: "saveRecord",
        args: { title: "Race 10" }, queuedAt: Date.now(), attempts: 0 }, ownerSession),
      native.queueOffline({ idempotencyKey: "race-11", action: "saveRecord",
        args: { title: "Race 11" }, queuedAt: Date.now(), attempts: 0 }, ownerSession),
    ]);
    const raceQueue = await native.loadQueue(ownerSession);
    check("OFFLINE-3: concurrent remove/mark/append loses and resurrects nothing",
      raceQueue.length === 10 &&
      !raceQueue.some((e) => e.idempotencyKey === "race-0" || e.idempotencyKey === "race-1") &&
      raceQueue.some((e) => e.idempotencyKey === "race-10") &&
      raceQueue.some((e) => e.idempotencyKey === "race-11") &&
      raceQueue.find((e) => e.idempotencyKey === "race-2")?.attempts === 1,
      raceQueue.map((e) => e.idempotencyKey).join(","));
    // Clean the synthetic race entries back out through the same atomic path.
    await Promise.all(raceQueue.map((e) => native.removeQueued(e.idempotencyKey, ownerSession)));
    check("OFFLINE-3: concurrent removals clear exactly the race entries",
      await offlineQueueCount(ownerLogin3.token) === 0);
  }

  // ---------- OFFLINE-2: invalid / non-JSON HTTP 200 acknowledgements ----------
  online = false;
  await api.saveRecord({ sessionToken: ownerLogin3.token, module: "sales", title: "Ack test sale",
    date: "2026-12-28", amount: 300, qty: 3, status: "Closed", party: "", product: "Petrol (MS)", data: {} });
  check("OFFLINE-2 setup: entry queued for acknowledgement tests",
    await offlineQueueCount(ownerLogin3.token) === 1);
  online = true;
  const receivedBeforeAckTests = serverReceived.length;
  for (const mode of ["html", "empty", "invalid-json", "array", "wrong-shape",
    "ok-false", "error-200", "queued-ack", "id-zero"] as const) {
    ackMode = mode;
    const result = await syncOfflineQueue(ownerLogin3.token);
    check(`OFFLINE-2: HTTP 200 ${mode} is not an acknowledgement, entry stays queued`,
      result.sent === 0 && result.remaining === 1 &&
      serverReceived.length === receivedBeforeAckTests, JSON.stringify(result));
  }
  ackMode = "ok";
  const ackSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-2: valid schema acknowledgement finally syncs the entry once",
    ackSync.sent === 1 && ackSync.remaining === 0 &&
    serverReceived.filter((r) => r["title"] === "Ack test sale").length === 1);
  // A new online save answered with invalid content is queued, not lost
  // and not reported as server-saved.
  ackMode = "html";
  const uncertainSave = await api.saveRecord({
    sessionToken: ownerLogin3.token, module: "sales", title: "Uncertain ack sale",
    date: "2026-12-28", amount: 400, qty: 4, status: "Closed", party: "",
    product: "Petrol (MS)", data: {},
  }) as { queued?: boolean };
  check("OFFLINE-2: online save with HTML 200 is queued, not reported saved",
    uncertainSave.queued === true && await offlineQueueCount(ownerLogin3.token) === 1);
  ackMode = "ok";
  const uncertainSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-2: uncertain-ack entry syncs once with a valid acknowledgement",
    uncertainSync.sent === 1 &&
    serverReceived.filter((r) => r["title"] === "Uncertain ack sale").length === 1);

  // Every queueable action type requires its own schema-verified ack.
  online = false;
  await api.deleteRecord({ sessionToken: ownerLogin3.token, id: 42, version: 1 });
  await api.reverseRecord({ sessionToken: ownerLogin3.token, id: 43, reason: "test reversal" });
  await api.saveSetting({ sessionToken: ownerLogin3.token, key: "theme", value: "dark" });
  await api.bulkImport({ sessionToken: ownerLogin3.token, replace: false, records: [{
    module: "sales", title: "Bulk offline", date: "2026-12-28", amount: 100, qty: 1,
    status: "Closed", party: "", product: "Petrol (MS)", data: {},
  }] });
  check("OFFLINE-2 setup: delete/reverse/setting/bulk entries queued",
    await offlineQueueCount(ownerLogin3.token) === 4);
  online = true;
  ackMode = "wrong-shape";
  const wrongShapeSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-2: wrong-shape ack keeps all four action types queued",
    wrongShapeSync.sent === 0 && wrongShapeSync.remaining === 4);
  ackMode = "ok";
  const actionsBefore = receivedActions.length;
  const allTypesSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE-2: valid acks sync delete/reverse/setting/bulk in order",
    allTypesSync.sent === 4 && allTypesSync.remaining === 0 &&
    receivedActions.slice(actionsBefore).join(",") ===
      "deleteRecord,reverseRecord,saveSetting,bulkImport",
    receivedActions.slice(actionsBefore).join(","));

  // ---------- Restart + session expiration with pending transactions ----------
  online = false;
  await Promise.all([1, 2].map((n) => api.saveRecord({
    sessionToken: ownerLogin3.token, module: "sales", title: `Restart sale ${n}`,
    date: "2026-12-28", amount: n * 50, qty: n, status: "Closed", party: "",
    product: "Petrol (MS)", data: {},
  })));
  check("OFFLINE restart setup: two pending entries before restart",
    await offlineQueueCount(ownerLogin3.token) === 2);
  // Simulate an application restart: a fresh api module instance whose only
  // knowledge of the queue is what survived in device storage.
  const restartSpec = "../client/src/api.ts?restart=offline-integrity";
  const restarted = await import(restartSpec) as typeof import("../client/src/api.ts");
  check("OFFLINE restart: pending entries survive restart in storage",
    await restarted.offlineQueueCount(ownerLogin3.token) === 2);
  const restartOfflineSync = await restarted.syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE restart: sync while still offline after restart loses nothing",
    restartOfflineSync.sent === 0 && restartOfflineSync.remaining === 2);
  // Session expires while entries are pending: no exposure, no deletion.
  const meta3 = JSON.parse(local.getItem("pp-offline-v2:session") ?? "{}") as Record<string, unknown>;
  local.setItem("pp-offline-v2:session", JSON.stringify({ ...meta3, expiresAtMs: Date.now() - 1000 }));
  const expiredPendingState = await api.getState({ sessionToken: ownerLogin3.token, cursor: 0, pageSize: 500 });
  check("OFFLINE expiry: expired session exposes no cached records/role",
    expiredPendingState.authRequired === true && expiredPendingState.records.length === 0 &&
    expiredPendingState.role === "");
  check("OFFLINE expiry: expired session exposes no pending count",
    await offlineQueueCount(ownerLogin3.token) === 0);
  const expiredSync = await syncOfflineQueue(ownerLogin3.token);
  check("OFFLINE expiry: expired session cannot sync pending entries",
    expiredSync.sent === 0 && Boolean(expiredSync.error));
  online = true;
  const ownerLogin4 = await api.loginAccount({ username: "owner", password: "x", remember: false });
  check("OFFLINE expiry: pending entries preserved across expiration + re-login",
    await offlineQueueCount(ownerLogin4.token) === 2);
  const finalSyncs = await Promise.all([
    syncOfflineQueue(ownerLogin4.token), syncOfflineQueue(ownerLogin4.token),
  ]);
  const finalRepeat = await syncOfflineQueue(ownerLogin4.token);
  check("OFFLINE reconnect: multiple pending entries sync once, repeats send nothing",
    finalSyncs.reduce((a, r) => a + r.sent, 0) === 2 && finalRepeat.sent === 0 &&
    finalRepeat.remaining === 0 &&
    [1, 2].every((n) =>
      serverReceived.filter((r) => r["title"] === `Restart sale ${n}`).length === 1));

  // ---------- BUG-03: fuel sales aggregation ----------
  const R = (id: number, module: string, amount: number, status = "Active", party = "",
    product = "", qty = 0, data: Record<string, string | number> = {}): WorkflowRecord =>
    ({ id, module, title: `${module}-${id}`, date: "2026-12-28", amount, qty, status, party, product, data });
  const bug03 = [R(1, "sales", 900, "Closed", "", "Petrol (MS)", 9),
    R(2, "expenses", 200), R(3, "payroll", 500), R(4, "bank", 1000)];
  const fuelSales = findWorkflow("dashboard", "Fuel sales value")!.run({}, bug03);
  check("BUG-03: fuel sales = ₹900 (not ₹2,600)", fuelSales.amount === 900, String(fuelSales.amount));
  check("BUG-03: expenses aggregate = ₹200 only",
    findWorkflow("dailyreport", "Expense summary")!.run({}, bug03).amount === 200);
  check("BUG-03: sales report aggregate = ₹900 only",
    findWorkflow("sales", "Shift-wise report")!.run({}, bug03).amount === 900);
  const withSummary = [...bug03,
    R(5, "dashboard", 900, "Generated", "", "", 9, { engine: "fuelSales", tool: "Fuel sales value" }),
    R(6, "sales", 900, "Generated", "", "", 9, { engine: "aggregate", tool: "Shift-wise report" }),
    R(7, "sales", 5000, "Cancelled", "", "Petrol (MS)", 50)];
  check("BUG-03: prior summary + cancelled records never double-count",
    findWorkflow("dashboard", "Fuel sales value")!.run({}, withSummary).amount === 900);
  const reversedSale = [...bug03, R(8, "sales", 300, "Reversed", "", "Diesel (HSD)", 3),
    R(9, "sales", -300, "Reversal", "", "Diesel (HSD)", -3)];
  check("BUG-03: reversed sale nets to zero",
    findWorkflow("dashboard", "Fuel sales value")!.run({}, reversedSale).amount === 900);

  // ---------- BUG-04: credit outstanding after reversal ----------
  const slips = [R(1, "creditslips", 950, "Reversed", "Fleet Co"),
    R(2, "creditslips", -950, "Reversal", "Fleet Co")];
  const credit = findWorkflow("creditlimit", "Over-limit check")!
    .run({ party: "Fleet Co", limit: "1000", requested: "100" }, slips);
  check("BUG-04: outstanding ₹0 after reversal", credit.data["outstandingPaise"] === 0,
    JSON.stringify(credit.data));
  check("BUG-04: new ₹100 request approved within ₹1,000 limit", credit.status === "Approved");
  check("BUG-04: total outstanding workflow = ₹0",
    findWorkflow("outstanding", "Total outstanding")!.run({ party: "Fleet Co" }, slips).amount === 0);
  check("BUG-04: ageing total = ₹0 after reversal",
    findWorkflow("outstanding", "Ageing analysis")!.run({ asOf: "2026-12-28" }, slips).amount === 0);
  const openSlip = [R(1, "creditslips", 950, "Open", "Fleet Co")];
  check("BUG-04: genuine outstanding still restricts over-limit",
    findWorkflow("creditlimit", "Over-limit check")!
      .run({ party: "Fleet Co", limit: "1000", requested: "100" }, openSlip).status === "Restricted");
  const settlement = findWorkflow("creditslips", "Settlement / cancel")!
    .run({ party: "Fleet Co", amount: "950" }, openSlip);
  check("BUG-04: settlement records -₹950 and clears outstanding",
    settlement.amount === -950 && settlement.data["outstandingAfterPaise"] === 0);
  let overpayThrew = false;
  try {
    findWorkflow("outstanding", "Payment collection")!.run({ party: "Fleet Co", amount: "100" }, slips);
  } catch { overpayThrew = true; }
  check("BUG-04: collecting against ₹0 outstanding is rejected", overpayThrew);

  // ---------- Generic workflow business values (170 review) ----------
  const mixed = [
    R(1, "sales", 900, "Closed", "QA Test", "Petrol (MS)", 9),
    R(2, "sales", 600, "Closed", "QA Test", "Diesel (HSD)", 6),
    R(3, "expenses", 200), R(4, "payroll", 500), R(5, "bank", 1000),
    R(6, "cash", 5000), R(7, "cash", -1200, "Paid"),
    R(8, "purchase", 4000, "Active", "Depot"), R(9, "purchase", -1500, "Paid", "Depot"),
    R(10, "creditslips", 100000, "Open", "QA Test"),
    R(11, "tax", 1180, "Calculated", "", "", 0, { taxablePaise: 100000, gstPaise: 18000 }),
    R(12, "shop", 250, "Active", "", "", 4),
    R(13, "pos", 300, "Paid"),
  ];
  check("generic: litres by product totals sales litres only",
    findWorkflow("dashboard", "Litres by product")!.run({}, mixed).qty === 15);
  const kpi = findWorkflow("dashboard", "KPI overview")!.run({}, mixed);
  check("generic: KPI sales/expenses/outstanding each from own module",
    kpi.data["salesPaise"] === 150000 && kpi.data["expensePaise"] === 20000 &&
    kpi.data["outstandingPaise"] === 10000000, JSON.stringify(kpi.data));
  check("generic: cash balance = received - paid",
    findWorkflow("cash", "Cash balance")!.run({}, mixed).amount === 3800);
  check("generic: supplier outstanding = invoices - payments",
    findWorkflow("supplier", "Outstanding balance")!.run({ party: "Depot" }, mixed).amount === 2500);
  check("generic: party statement balance from credit slips",
    findWorkflow("statement", "Party statement")!.run({ party: "QA Test" }, mixed).amount === 100000);
  check("generic: GST report sums GST component, not invoice total",
    findWorkflow("tax", "GST report")!.run({}, mixed).amount === 180);
  check("generic: shop valuation = price x quantity",
    findWorkflow("shop", "Stock valuation")!.run({}, mixed).amount === 1000);
  check("generic: daily litres from sales only",
    findWorkflow("analytics", "Daily litres")!.run({}, mixed).qty === 15);
  const pnl = findWorkflow("profitloss", "Monthly / yearly P&L")!.run({}, mixed);
  check("generic: P&L revenue/costs from correct modules",
    pnl.data["revenuePaise"] === 180000 && pnl.data["netPaise"] === 180000 - 250000 - 20000 - 50000,
    JSON.stringify(pnl.data));
  check("generic: cash payment records negative ledger entry",
    findWorkflow("cash", "Cash payment")!.run({ party: "Vendor", amount: "700" }, mixed).amount === -700);
  check("generic: supplier payment records negative ledger entry",
    findWorkflow("purchase", "Supplier payment")!.run({ party: "Depot", amount: "700" }, mixed).amount === -700);
  check("generic: petty voucher records negative ledger entry",
    findWorkflow("pettycash", "Voucher")!.run({ party: "Staff", amount: "50" }, mixed).amount === -50);
  let registerThrew = false;
  try { findWorkflow("expenses", "Expense entry")!.run({ name: "  " }, mixed); } catch { registerThrew = true; }
  check("generic: register rejects blank name", registerThrew);
  const genericCount = WORKFLOWS.filter((w) => ["register", "aggregate"].includes(w.engine)).length;
  check("generic: shared engines reduced and module-scoped (139 of 240)",
    genericCount === 139, String(genericCount));

  // Every one of the 240 workflows executes with a business result.
  const today = "2026-12-28";
  const sampleInput = (w: (typeof WORKFLOWS)[number]): Record<string, string> => {
    const input: Record<string, string> = {};
    for (const f of w.fields) {
      const label = f.label.toLowerCase();
      if (f.type === "select") input[f.key] = f.options?.[0] ?? "";
      else if (f.type === "date") input[f.key] = label.includes("expiry") ? "2027-12-31" : today;
      else if (f.type === "text") input[f.key] = f.key === "code" ? "ABC123" : f.key === "findings" ? "Sign board faded" : "QA Test";
      else if (label.includes("closing")) input[f.key] = "1300";
      else if (label.includes("opening")) input[f.key] = "1000";
      else if (label.includes("capacity")) input[f.key] = "5000";
      else if (label.includes("percent") || label.includes("%")) input[f.key] = "10";
      else if (label.includes("days in month")) input[f.key] = "30";
      else if (label.includes("paid")) input[f.key] = "100000";
      else if (label.includes("limit")) input[f.key] = "1000000";
      else if (label.includes("basic")) input[f.key] = "30000";
      else if (label.includes("absent") || label.includes("leave") || label.includes("critical") || label.includes("testing")) input[f.key] = "0";
      else if (label.includes("stock")) input[f.key] = "1200";
      else input[f.key] = "100";
    }
    return input;
  };
  let executed = 0;
  for (const w of WORKFLOWS) {
    try {
      const result = w.run(sampleInput(w), mixed);
      if (result.summary && result.status && Number.isFinite(result.amount)) executed++;
    } catch { /* counted below */ }
  }
  check("generic: all 240 workflows execute with finite business result",
    executed === 240, `${executed}/240`);

  // ---------- BUG-05: production startup path ----------
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as
    { scripts: Record<string, string> };
  const tsconfig = JSON.parse(readFileSync(join(here, "..", "tsconfig.server.json"), "utf8")) as
    { compilerOptions: { outDir: string; rootDir: string } };
  check("BUG-05: npm start points at compiled entry server/dist/server/src/index.js",
    pkg.scripts["start"] === "node server/dist/server/src/index.js", pkg.scripts["start"]);
  check("BUG-05: tsconfig outDir/rootDir produce that path",
    tsconfig.compilerOptions.outDir === "server/dist" && tsconfig.compilerOptions.rootDir === ".");

  // Restore globals so the QA harness (real HTTP fetch) is unaffected.
  for (const [key, value] of Object.entries(savedGlobals)) {
    if (value === undefined) delete g[key];
    else g[key] = value;
  }
  return { total, passed, failed: total - passed, failures };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await runRegression();
  console.log(`Regression: ${result.passed}/${result.total} checks passed.`);
  if (result.failed) {
    console.error(result.failures.join("\n"));
    process.exit(1);
  }
}
