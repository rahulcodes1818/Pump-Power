// Typed REST client for the independent Pump Power backend.
// Same call shape the UI already uses (api.saveRecord(args) etc.), but every
// call is a plain fetch to POST /api/actions/:name on your own server.
//
// Offline (BUG-01/BUG-02 fix + offline integrity fix, 2026-12-28):
// - New mutations made offline are queued (encrypted, scoped to
//   server+account+branch) and reported as queued, never as server-saved.
//   Queue persistence is atomic under a storage lock, so concurrent
//   offline saves are all preserved.
// - Synchronization replay is a separate path (sendActionDirect) that NEVER
//   falls back to queueing, and concurrent sync runs are serialized. An
//   entry is removed only after a valid, schema-verified server
//   acknowledgement for that exact action: HTTP 200 with HTML, empty,
//   non-JSON, wrong-shape, ok:false, error or locally-queued content is
//   NOT an acknowledgement and the entry stays queued.
// - Cached state is served offline only to a valid, unexpired session token
//   for the exact server/account/branch scope that cached it. No token,
//   wrong account, wrong branch, wrong server, expired session or logout
//   means no cached financial data and no Owner role information.
// - Logout, account switching and session expiry never delete pending
//   transactions: the encrypted queue stays sealed to its scope and syncs
//   only after the same account logs in again on the same server/branch.
type ActionsMap = typeof import("../../server/src/actions").Actions;
import {
  cacheState, cachedState, endOfflineSessionIfToken, establishOfflineSession,
  loadQueue, markQueuedAttempt, persistSessionToken, purgeLegacyOfflineData,
  queueOffline, queuedCount, removeQueued, revokeOfflineCache, serverBase,
  validOfflineSession, type OfflineSession,
} from "./native.ts";

type ActionName = keyof ActionsMap;
import type { z } from "zod";
type Args<K extends ActionName> = z.input<ActionsMap[K]["request"]>;
type Result<K extends ActionName> = Awaited<ReturnType<ActionsMap[K]["handler"]>>;
export type ApiResponse<_T, K> = K extends ActionName ? Result<K> : never;

const QUEUEABLE = new Set(["saveRecord", "deleteRecord", "reverseRecord", "bulkImport", "saveSetting"]);
const DAY_MS = 24 * 3600e3;

purgeLegacyOfflineData();

function tokenOf(args: Record<string, unknown>): string {
  return String(args["sessionToken"] ?? args["adminToken"] ?? args["token"] ?? "");
}

/** The response cannot be trusted as a server acknowledgement: non-JSON,
 *  empty, HTML (e.g. a captive portal / proxy page with HTTP 200), a JSON
 *  value that is not an object, or a body that fails the action's response
 *  schema. Delivery is uncertain — the entry must stay queued. */
class InvalidServerResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidServerResponseError";
  }
}
const invalidAck = (detail: string) => new InvalidServerResponseError(
  `Invalid response from server (${detail}). The entry was NOT confirmed by the server and stays queued; check the server URL / connection and sync again.`);

/** Direct server call with NO offline fallback. Throws on network failure,
 *  on any non-2xx server response, and on any 2xx response that is not a
 *  JSON object. This is the only path sync replay uses, so a queued entry
 *  survives until the server genuinely accepts it. */
async function sendActionDirect<K extends ActionName>(name: K, args: Args<K>): Promise<Result<K>> {
  const setupToken = localStorage.getItem("pp-setup-token") ?? "";
  const response = await fetch(`${serverBase()}/api/actions/${String(name)}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(setupToken ? { "X-PP-Setup-Token": setupToken } : {}),
    },
    body: JSON.stringify(args ?? {}),
  });
  const contentType = response.headers?.get?.("content-type") ?? "";
  let data: unknown;
  let parsed = true;
  if (typeof response.text === "function") {
    const text = await response.text();
    try { data = JSON.parse(text) as unknown; } catch { parsed = false; }
  } else {
    try { data = await response.json() as unknown; } catch { parsed = false; }
  }
  const body = parsed && data !== null && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : null;
  if (!response.ok) {
    // A JSON error body is a definite server rejection. Anything else
    // (proxy/gateway HTML, 5xx) leaves delivery uncertain.
    if (body && typeof body["error"] === "string" && body["error"] && response.status < 500) {
      throw new Error(body["error"]);
    }
    if (response.status >= 500 || !body) throw invalidAck(`HTTP ${response.status}, no valid JSON acknowledgement`);
    throw new Error(`Server error (${response.status})`);
  }
  if (!body) throw invalidAck(`HTTP ${response.status}, body is not a JSON object`);
  if (contentType && !/application\/(json|[^;]*\+json)/i.test(contentType)) {
    throw invalidAck(`HTTP ${response.status}, content-type ${contentType.split(";")[0]}`);
  }
  return body as Result<K>;
}

const isIntAtLeast = (value: unknown, min: number): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= min;

/** Schema-verified acknowledgement for a queueable mutation, matching the
 *  server's declared response schema for that action. Anything else —
 *  including a locally-queued response, ok:false, an error field, a zero
 *  record id, or counts that do not cover the submitted batch — is not an
 *  acknowledgement and the entry must remain queued. */
function assertQueueableAck(
  action: string, args: Record<string, unknown>, data: Record<string, unknown>,
): void {
  if (data["queued"] === true) throw invalidAck("locally queued response, not a server acknowledgement");
  if (typeof data["error"] === "string" && data["error"]) throw invalidAck(`server returned an error with HTTP 200: ${data["error"]}`);
  switch (action) {
    case "saveRecord":
      if (!isIntAtLeast(data["id"], 1) || typeof data["duplicate"] !== "boolean" ||
          !isIntAtLeast(data["version"], 1)) {
        throw invalidAck("saveRecord acknowledgement must carry a positive record id, duplicate flag and version");
      }
      return;
    case "deleteRecord":
    case "saveSetting":
      if (data["ok"] !== true) throw invalidAck(`${action} acknowledgement must be ok:true`);
      return;
    case "reverseRecord":
      if (data["ok"] !== true || !isIntAtLeast(data["reversalId"], 1) ||
          typeof data["message"] !== "string") {
        throw invalidAck("reverseRecord acknowledgement must carry ok:true, a positive reversalId and a message");
      }
      return;
    case "bulkImport": {
      const submitted = Array.isArray(args["records"]) ? args["records"].length : -1;
      if (!isIntAtLeast(data["imported"], 0) || !isIntAtLeast(data["skippedDuplicates"], 0) ||
          submitted < 0 ||
          (data["imported"] as number) + (data["skippedDuplicates"] as number) !== submitted) {
        throw invalidAck("bulkImport acknowledgement counts do not cover the submitted batch");
      }
      return;
    }
    default:
      throw invalidAck(`unknown queued action ${action} can never be acknowledged`);
  }
}

/** Minimal shape check before trusting/caching a getState response, so a
 *  captive-portal or otherwise invalid 200 can neither be rendered as
 *  state nor revoke the genuine cached state. */
function assertStateShape(data: Record<string, unknown>): void {
  if (!Array.isArray(data["records"]) ||
      data["settings"] === null || typeof data["settings"] !== "object" ||
      typeof data["authRequired"] !== "boolean" ||
      typeof data["role"] !== "string" || typeof data["user"] !== "string" ||
      typeof data["total"] !== "number") {
    throw invalidAck("getState response does not match the expected state shape");
  }
}

function authRequiredState(pageSize: number): Record<string, unknown> {
  return {
    records: [], settings: { pumpName: "Pump Power", demo: "", authRequired: "1" },
    adminConfigured: false, authRequired: true, hasAccounts: true,
    total: 0, nextCursor: null, pageSize, role: "", user: "", branchId: "",
    developer: false, expiresAt: "", isSpaceOwner: false,
    readPermissions: [], writePermissions: [],
    notificationSeen: { demo: [], production: [] },
  };
}

async function noteLogin(name: string, args: Record<string, unknown>, data: Record<string, unknown>): Promise<void> {
  if (name === "loginAccount" && data["ok"] === true && typeof data["token"] === "string" && data["token"]) {
    const remember = args["remember"] === true;
    let expiresAtMs = Date.now() + (remember ? 30 : 1) * DAY_MS;
    const developerExpiry = typeof data["expiresAt"] === "string" && data["expiresAt"]
      ? new Date(data["expiresAt"]).getTime() : 0;
    if (developerExpiry) expiresAtMs = Math.min(expiresAtMs, developerExpiry);
    await establishOfflineSession({
      account: String(args["username"] ?? ""),
      branch: String(data["branchId"] ?? "main"),
      role: String(data["role"] ?? ""),
      stateUser: String(args["username"] ?? ""),
      token: data["token"],
      expiresAtMs,
    });
    await persistSessionToken(data["token"]);
  }
  if ((name === "verifyAdmin" || name === "changeAdmin") &&
      data["ok"] === true && typeof data["token"] === "string" && data["token"]) {
    const adminId = String(args["adminId"] ?? args["newAdminId"] ?? "admin");
    await establishOfflineSession({
      account: `admin:${adminId}`,
      branch: "all",
      role: "Owner",
      stateUser: adminId,
      token: data["token"],
      expiresAtMs: Date.now() + 12 * 3600e3,
    });
  }
}

async function noteGetState(args: Record<string, unknown>, data: Record<string, unknown>): Promise<void> {
  const token = tokenOf(args);
  if (data["authRequired"] === true || !data["role"]) {
    // Server no longer authorizes this token: its cached state is revoked
    // (only when the token matches the stored session scope).
    if (token && await validOfflineSession(token)) await revokeOfflineCache();
    return;
  }
  if (!token) return;
  const existing = await validOfflineSession(token);
  const session = existing ?? await establishOfflineSession({
    account: String(data["user"] ?? ""),
    branch: String(data["branchId"] ?? "main"),
    role: String(data["role"] ?? ""),
    stateUser: String(data["user"] ?? ""),
    token,
    // Session age unknown after an app restart; cap offline access at 24h
    // from this verified online response (developer expiry caps further).
    expiresAtMs: Math.min(
      Date.now() + DAY_MS,
      typeof data["expiresAt"] === "string" && data["expiresAt"]
        ? new Date(data["expiresAt"]).getTime() : Number.POSITIVE_INFINITY,
    ),
  });
  await cacheState(data, session, Number(args["cursor"] ?? 0) > 0);
}

async function postAction<K extends ActionName>(name: K, args: Args<K>): Promise<Result<K>> {
  let record = (args ?? {}) as Record<string, unknown>;
  // Give every new saveRecord an idempotency key BEFORE the first attempt,
  // so if the acknowledgement is lost/invalid and the entry is queued for
  // replay, the server dedupes it instead of recording it twice.
  if (name === "saveRecord" && !record["idempotencyKey"]) {
    const unique = globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}:${Math.random().toString(36).slice(2)}`;
    record = { ...record, idempotencyKey: `offline:${unique}` };
    args = record as Args<K>;
  }
  let data: Record<string, unknown>;
  try {
    data = await sendActionDirect(name, args) as Record<string, unknown>;
    // A 200 that fails the action's response schema is not a success:
    // queueable mutations fall through to the offline queue below, and an
    // invalid getState falls back to the authorized cache instead of
    // revoking or replacing it.
    if (QUEUEABLE.has(String(name))) assertQueueableAck(String(name), record, data);
    if (name === "getState") assertStateShape(data);
  } catch (error) {
    const isNetwork = error instanceof TypeError ||
      error instanceof InvalidServerResponseError ||
      (error instanceof Error && /fetch|network|load failed/i.test(error.message));
    if (!isNetwork) throw error;
    // ---- Offline path (new work only; sync replay never comes here) ----
    if (name === "logoutAccount") {
      // Local logout always works offline: purge cache/session/token.
      // Pending transactions stay sealed for the same account (never
      // deleted, never exposed to whoever logs in next).
      await endOfflineSessionIfToken(tokenOf(record));
      return { ok: true } as Result<K>;
    }
    const session = await validOfflineSession(tokenOf(record));
    if (QUEUEABLE.has(String(name))) {
      if (!session) {
        throw new Error("Login required: offline entries are accepted only for a valid logged-in session on this server. Log in while online, then retry — entry NOT queued.");
      }
      const key = String(record["idempotencyKey"] ??
        `offline:${session.scopeId}:${Date.now()}:${Math.random().toString(36).slice(2)}`);
      await queueOffline({
        idempotencyKey: key, action: String(name),
        args: { ...record, idempotencyKey: key }, queuedAt: Date.now(), attempts: 0,
      }, session);
      return { id: 0, duplicate: false, version: 1, ok: true, queued: true } as Result<K>;
    }
    if (name === "getState") {
      if (session) {
        const cached = await cachedState<Result<K>>(session);
        if (cached) return cached;
      }
      // No valid session for this scope: login screen, zero records/role.
      return authRequiredState(Number(record["pageSize"] ?? 500)) as Result<K>;
    }
    throw new Error("Cannot reach the Pump Power server. Check the server URL / internet and try again.");
  }
  if (name === "logoutAccount") await endOfflineSessionIfToken(tokenOf(record));
  else await noteLogin(String(name), record, data);
  if (name === "getState") await noteGetState(record, data);
  return data as Result<K>;
}

/** Replay queued offline mutations in order for the current session scope.
 *  Uses the direct path only: an entry is removed solely after a valid,
 *  schema-verified server acknowledgement for that action. Network
 *  failure, server rejection, or an invalid/non-JSON/wrong-shape HTTP 200
 *  keeps the entry (and every entry after it) queued. Concurrent sync
 *  calls are serialized — a second caller waits, then replays whatever
 *  remains — so the same entry can never be sent twice by racing syncs,
 *  and entries queued during a sync are preserved for the next run. */
let syncChain: Promise<void> = Promise.resolve();
export function syncOfflineQueue(
  sessionToken?: string, adminToken?: string,
): Promise<{ sent: number; remaining: number; error?: string }> {
  const run = () => syncOfflineQueueOnce(sessionToken, adminToken);
  const result = syncChain.then(run, run);
  syncChain = result.then(() => undefined, () => undefined);
  return result;
}

async function syncOfflineQueueOnce(
  sessionToken?: string, adminToken?: string,
): Promise<{ sent: number; remaining: number; error?: string }> {
  const token = sessionToken || adminToken ||
    localStorage.getItem("pp-account-token") || sessionStorage.getItem("pp-account-token") ||
    sessionStorage.getItem("pp-admin-token") || "";
  const session: OfflineSession | null = await validOfflineSession(token);
  if (!session) return { sent: 0, remaining: 0, error: "Login required to sync offline entries." };
  const queue = await loadQueue(session);
  let sent = 0;
  for (const entry of queue) {
    // Replay under the current verified session for the same scope; the
    // queued args keep their original idempotency key for dedupe.
    const replayArgs: Record<string, unknown> = { ...entry.args };
    if (session.account.startsWith("admin:")) {
      replayArgs["adminToken"] = token;
      delete replayArgs["sessionToken"];
    } else {
      replayArgs["sessionToken"] = token;
      delete replayArgs["adminToken"];
    }
    try {
      const ack = await sendActionDirect(entry.action as ActionName, replayArgs as Args<ActionName>) as Record<string, unknown>;
      // HTTP 200 alone proves nothing: only a schema-verified
      // acknowledgement for this action allows removing the entry.
      assertQueueableAck(entry.action, entry.args, ack);
    } catch (error) {
      const message = error instanceof Error ? error.message : "sync failed";
      await markQueuedAttempt(entry.idempotencyKey, session, message);
      return { sent, remaining: await queuedCount(session), error: message };
    }
    await removeQueued(entry.idempotencyKey, session);
    sent++;
  }
  return { sent, remaining: await queuedCount(session) };
}

export async function offlineQueueCount(sessionToken?: string, adminToken?: string): Promise<number> {
  const token = sessionToken || adminToken ||
    localStorage.getItem("pp-account-token") || sessionStorage.getItem("pp-account-token") ||
    sessionStorage.getItem("pp-admin-token") || "";
  const session = await validOfflineSession(token);
  return queuedCount(session);
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { void syncOfflineQueue(); });
}

export type ApiClient = { [K in ActionName]: (args: Args<K>) => Promise<Result<K>> };
export const api: ApiClient = new Proxy({} as ApiClient, {
  get: (_target, prop: string) => (args: unknown) => postAction(prop as ActionName, args as Args<ActionName>),
});
