// Native (Tauri) integration + secure offline storage for the independent
// client. In a browser this degrades to localStorage; inside the Tauri shell
// it uses app-private native SQLite (tauri-plugin-sql), the app-private
// store (tauri-plugin-store), OS notifications and native file dialogs.
// The frontend actually calls these from api.ts on every request.
//
// BUG-02 fix (2026-12-28): offline cache and queue are scoped to
// server + account + branch, encrypted at rest with a per-scope device key
// (app-private store on native), and readable only with a valid, unexpired
// session token for that exact scope. Account switching makes the previous
// account's data inaccessible; expired sessions lose cached state. Legacy
// unscoped plaintext keys/tables from earlier versions are purged on use.
//
// Offline integrity fix (2026-12-28): unsynchronized transactions are never
// deleted by logout, account switching, session expiry or a server-URL
// change. Logout/expiry purge the cached state and session metadata only;
// the pending queue stays sealed (encrypted, per-scope key) and becomes
// readable/syncable again only after the same server+account+branch logs
// in again. No session, a different account/branch/server, or an expired
// session exposes neither the entries nor their count. All queue/cache
// read-modify-write operations are serialized (in-process chain + Web
// Locks across tabs where available) so concurrent offline saves, sync
// removals and attempt updates cannot overwrite each other.
export const isNative = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

declare global {
  interface Window {
    __PP_NATIVE_CONFIG__?: { native?: boolean; serverUrl?: string };
  }
}

export function serverBase(): string {
  const configured =
    (typeof window !== "undefined" ? window.__PP_NATIVE_CONFIG__?.serverUrl : undefined) ||
    localStorage.getItem("pp-server-url") ||
    "";
  return configured.replace(/\/$/, "");
}

export async function setServerBase(url: string): Promise<void> {
  const clean = url.trim().replace(/\/$/, "");
  const previous = serverBase();
  localStorage.setItem("pp-server-url", clean);
  if (isNative()) {
    try {
      const { load } = await import("@tauri-apps/plugin-store");
      const store = await load("pump-power-settings.json", { autoSave: true });
      await store.set("serverUrl", clean);
    } catch { /* localStorage copy remains */ }
  }
  // Changing server invalidates cached state/session for the old server.
  // Pending queues stay sealed under their old server scope: switching back
  // and logging in as the same account can still sync them; they are never
  // readable or syncable against a different server.
  if (previous && previous !== clean) await purgeAllOfflineData();
}

export async function restoreNativeConfig(): Promise<void> {
  if (!isNative() || localStorage.getItem("pp-server-url")) return;
  try {
    const { load } = await import("@tauri-apps/plugin-store");
    const store = await load("pump-power-settings.json", { autoSave: true });
    const url = await store.get<string>("serverUrl");
    if (url) localStorage.setItem("pp-server-url", url);
    const token = await store.get<string>("sessionToken");
    if (token && !localStorage.getItem("pp-account-token")) {
      localStorage.setItem("pp-account-token", token);
    }
  } catch { /* first launch */ }
}

export async function persistSessionToken(token: string): Promise<void> {
  if (!isNative()) return;
  try {
    const { load } = await import("@tauri-apps/plugin-store");
    const store = await load("pump-power-settings.json", { autoSave: true });
    if (token) await store.set("sessionToken", token);
    else await store.delete("sessionToken");
  } catch { /* web storage fallback already set by the app */ }
}

// ---------- SHA-256 (pure TS; WebCrypto subtle is unavailable on insecure
// LAN origins, and offline storage must still be encrypted there) ----------
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
export function sha256Bytes(data: Uint8Array): Uint8Array {
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const bitLen = data.length * 8;
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  const w = new Uint32Array(64);
  for (let chunk = 0; chunk < padded.length; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(chunk + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + SHA_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}
const enc = new TextEncoder();
const dec = new TextDecoder();
export const sha256Hex = (text: string): string =>
  [...sha256Bytes(enc.encode(text))].map((b) => b.toString(16).padStart(2, "0")).join("");
function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(out);
  else for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}
function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}
// Encrypt-then-MAC: SHA-256 counter-mode keystream + SHA-256 MAC, random IV.
function encryptText(key: Uint8Array, plaintext: string): string {
  const iv = randomBytes(16);
  const data = enc.encode(plaintext);
  const ct = new Uint8Array(data.length);
  for (let block = 0, offset = 0; offset < data.length; block++, offset += 32) {
    const counter = new Uint8Array(4);
    new DataView(counter.buffer).setUint32(0, block);
    const stream = sha256Bytes(concat(key, iv, counter));
    for (let i = 0; i < 32 && offset + i < data.length; i++) ct[offset + i] = data[offset + i]! ^ stream[i]!;
  }
  const mac = sha256Bytes(concat(key, iv, ct));
  return `v2.${b64(iv)}.${b64(mac)}.${b64(ct)}`;
}
function decryptText(key: Uint8Array, payload: string): string | null {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v2") return null;
  try {
    const iv = unb64(parts[1]!), mac = unb64(parts[2]!), ct = unb64(parts[3]!);
    const expected = sha256Bytes(concat(key, iv, ct));
    if (expected.length !== mac.length) return null;
    let diff = 0;
    for (let i = 0; i < mac.length; i++) diff |= expected[i]! ^ mac[i]!;
    if (diff !== 0) return null;
    const data = new Uint8Array(ct.length);
    for (let block = 0, offset = 0; offset < ct.length; block++, offset += 32) {
      const counter = new Uint8Array(4);
      new DataView(counter.buffer).setUint32(0, block);
      const stream = sha256Bytes(concat(key, iv, counter));
      for (let i = 0; i < 32 && offset + i < ct.length; i++) data[offset + i] = ct[offset + i]! ^ stream[i]!;
    }
    return dec.decode(data);
  } catch { return null; }
}

// ---------- Scoped offline session / cache / queue ----------
export interface OfflineScope { server: string; account: string; branch: string }
export interface OfflineSession extends OfflineScope {
  role: string;
  stateUser: string;
  tokenHash: string;
  expiresAtMs: number;
  scopeId: string;
}
export interface QueuedEntry {
  idempotencyKey: string;
  action: string;
  args: Record<string, unknown>;
  queuedAt: number;
  attempts: number;
  lastError?: string;
  scopeId: string;
  server: string;
  account: string;
  branch: string;
}
interface StoredQueuedEntry extends Omit<QueuedEntry, "args"> { argsCipher: string }

const PREFIX = "pp-offline-v2:";
const SESSION_KEY = `${PREFIX}session`;
const LEGACY_KEYS = ["pp-state-cache", "pp-offline-queue", "pp-cache", "pp-queue"];
export const scopeIdOf = (scope: OfflineScope): string =>
  sha256Hex(`${scope.server}\n${scope.account.toLowerCase()}\n${scope.branch}`).slice(0, 32);

let legacyPurged = false;
export function purgeLegacyOfflineData(): void {
  if (legacyPurged) return;
  legacyPurged = true;
  for (const key of LEGACY_KEYS) {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
}

// Key-value backend: native SQLite (app-private) or browser localStorage.
let nativeDbPromise: Promise<import("@tauri-apps/plugin-sql").default> | null = null;
async function nativeDb() {
  if (!nativeDbPromise) {
    nativeDbPromise = (async () => {
      const { default: Database } = await import("@tauri-apps/plugin-sql");
      const db = await Database.load("sqlite:pump-power.db");
      await db.execute("CREATE TABLE IF NOT EXISTS offline_v2 (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      // Purge legacy unscoped plaintext cache/queue tables (BUG-02).
      for (const table of ["offline_queue", "records_cache", "settings_cache"]) {
        try { await db.execute(`DELETE FROM ${table}`); } catch { /* table may not exist */ }
      }
      return db;
    })();
  }
  return nativeDbPromise;
}
async function kvGet(key: string): Promise<string | null> {
  purgeLegacyOfflineData();
  if (isNative()) {
    const db = await nativeDb();
    const rows = await db.select<Array<{ value: string }>>(
      "SELECT value FROM offline_v2 WHERE key = $1", [key]);
    return rows[0]?.value ?? null;
  }
  try { return localStorage.getItem(key); } catch { return null; }
}
async function kvSet(key: string, value: string): Promise<void> {
  purgeLegacyOfflineData();
  if (isNative()) {
    const db = await nativeDb();
    await db.execute("INSERT OR REPLACE INTO offline_v2 (key, value) VALUES ($1,$2)", [key, value]);
    return;
  }
  localStorage.setItem(key, value);
}
async function kvDelete(key: string): Promise<void> {
  if (isNative()) {
    const db = await nativeDb();
    await db.execute("DELETE FROM offline_v2 WHERE key = $1", [key]);
    return;
  }
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
async function kvKeys(): Promise<string[]> {
  if (isNative()) {
    const db = await nativeDb();
    const rows = await db.select<Array<{ key: string }>>("SELECT key FROM offline_v2");
    return rows.map((r) => r.key);
  }
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) keys.push(key);
    }
  } catch { /* ignore */ }
  return keys;
}

// ---------- Atomic offline-storage lock ----------
// Every read-modify-write of the queue/cache/session runs inside this lock,
// so concurrent offline saves (and sync removals racing new saves) are
// applied one at a time against the latest stored value instead of
// overwriting each other from stale snapshots. The in-process promise
// chain serializes this tab/app instance; the Web Locks API, where the
// browser provides it, also serializes across tabs of the same origin.
// The lock is held only for the storage operation itself, never across a
// network request. Callers must not nest locked operations.
let offlineChain: Promise<void> = Promise.resolve();
function withOfflineLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const locks = (globalThis as {
      navigator?: { locks?: { request: (name: string, cb: () => Promise<T>) => Promise<T> } };
    }).navigator?.locks;
    if (locks?.request) return locks.request("pp-offline-v2", fn);
    return fn();
  };
  const result = offlineChain.then(run, run);
  offlineChain = result.then(() => undefined, () => undefined);
  return result;
}

// Per-scope device key: app-private store on native, localStorage in the
// browser. The key is preserved together with a sealed pending queue across
// logout so the same authorized account can sync after logging in again;
// access is gated by the session-scope check in validOfflineSession, and
// the ciphertext keeps transaction contents out of plaintext storage.
async function scopeKey(scopeId: string, create: boolean): Promise<Uint8Array | null> {
  const storeKey = `offlineKey:${scopeId}`;
  if (isNative()) {
    try {
      const { load } = await import("@tauri-apps/plugin-store");
      const store = await load("pump-power-settings.json", { autoSave: true });
      const existing = await store.get<string>(storeKey);
      if (existing) return unb64(existing);
      if (!create) return null;
      const key = randomBytes(32);
      await store.set(storeKey, b64(key));
      return key;
    } catch { /* fall through to kv */ }
  }
  const existing = await kvGet(`${PREFIX}key:${scopeId}`);
  if (existing) return unb64(existing);
  if (!create) return null;
  const key = randomBytes(32);
  await kvSet(`${PREFIX}key:${scopeId}`, b64(key));
  return key;
}
export async function establishOfflineSession(input: {
  account: string; branch: string; role: string; stateUser?: string;
  token: string; expiresAtMs: number;
}): Promise<OfflineSession> {
  purgeLegacyOfflineData();
  const scope: OfflineScope = {
    server: serverBase(), account: input.account.toLowerCase(), branch: input.branch || "main",
  };
  const session: OfflineSession = {
    ...scope,
    role: input.role,
    stateUser: input.stateUser ?? input.account,
    tokenHash: sha256Hex(input.token),
    expiresAtMs: input.expiresAtMs,
    scopeId: scopeIdOf(scope),
  };
  // Key creation + session write are atomic: concurrent logins/saves for
  // the same scope can never generate two different keys, and an existing
  // sealed queue for this scope keeps its original key (create is a no-op
  // when a key already exists), so preserved entries stay decryptable.
  await withOfflineLock(async () => {
    await scopeKey(session.scopeId, true);
    await kvSet(SESSION_KEY, JSON.stringify(session));
  });
  return session;
}

async function readSessionMeta(): Promise<OfflineSession | null> {
  const raw = await kvGet(SESSION_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as OfflineSession; } catch { return null; }
}

/** Valid offline session for this exact token, or null. Expired sessions
 *  lose their cached state immediately. */
export async function validOfflineSession(token: string | undefined): Promise<OfflineSession | null> {
  purgeLegacyOfflineData();
  if (!token) return null;
  const session = await readSessionMeta();
  if (!session) return null;
  if (session.server !== serverBase()) return null;
  if (session.tokenHash !== sha256Hex(token)) return null;
  if (session.expiresAtMs <= Date.now()) {
    await revokeOfflineCache();
    return null;
  }
  return session;
}

/** Server said the session is no longer authorized (or it expired):
 *  cached state and session metadata are purged. The encrypted pending
 *  queue and its key are preserved, sealed to this scope, for the same
 *  account to sync after logging in again. */
export async function revokeOfflineCache(): Promise<void> {
  await withOfflineLock(async () => {
    const session = await readSessionMeta();
    if (session) await kvDelete(`${PREFIX}cache:${session.scopeId}`);
    await kvDelete(SESSION_KEY);
  });
}

/** Logout: purge cached state and session metadata for this scope so no
 *  financial data or role information remains accessible. Unsynchronized
 *  transactions are NOT deleted: the encrypted queue and its per-scope key
 *  stay sealed on the device and become readable/syncable only when the
 *  same server+account+branch logs in again. A different account, or no
 *  login at all, cannot see the entries or even their count. */
export async function endOfflineSession(): Promise<void> {
  await withOfflineLock(async () => {
    const session = await readSessionMeta();
    if (session) await kvDelete(`${PREFIX}cache:${session.scopeId}`);
    await kvDelete(SESSION_KEY);
  });
  await persistSessionToken("");
}

/** End the offline session only if it belongs to this token (admin logout
 *  must not purge a different account's offline scope). */
export async function endOfflineSessionIfToken(token: string): Promise<void> {
  if (!token) return;
  const session = await readSessionMeta();
  if (session && session.tokenHash === sha256Hex(token)) await endOfflineSession();
}

/** Server change: purge every cached state and the session metadata.
 *  Sealed pending queues and their keys are preserved per scope (see
 *  endOfflineSession) — unsynchronized transactions are never deleted by
 *  a configuration change; they sync only after switching back to their
 *  server and logging in as their account. */
export async function purgeAllOfflineData(): Promise<void> {
  await withOfflineLock(async () => {
    for (const key of await kvKeys()) {
      if (key === SESSION_KEY || key.startsWith(`${PREFIX}cache:`)) await kvDelete(key);
    }
  });
  purgeLegacyOfflineData();
}

export async function cacheState(state: unknown, session: OfflineSession, mergeRecords = false): Promise<void> {
  // Merge is a read-modify-write: serialize it so concurrent page loads
  // cannot overwrite each other's merged records.
  await withOfflineLock(async () => {
    const key = await scopeKey(session.scopeId, true);
    if (!key) return;
    let toStore = state;
    if (mergeRecords) {
      const existing = await cachedState<{ records?: Array<Record<string, unknown>> }>(session);
      const incoming = state as { records?: Array<Record<string, unknown>> };
      if (existing?.records && incoming.records) {
        const byId = new Map(existing.records.map((r) => [r["id"], r]));
        for (const r of incoming.records) byId.set(r["id"], r);
        toStore = { ...(state as Record<string, unknown>), records: [...byId.values()] };
      }
    }
    try {
      await kvSet(`${PREFIX}cache:${session.scopeId}`, encryptText(key, JSON.stringify(toStore)));
    } catch { /* quota: cache is best-effort, server stays source of truth */ }
  });
}

export async function cachedState<T>(session: OfflineSession): Promise<T | null> {
  const key = await scopeKey(session.scopeId, false);
  if (!key) return null;
  const raw = await kvGet(`${PREFIX}cache:${session.scopeId}`);
  if (!raw) return null;
  const plain = decryptText(key, raw);
  if (!plain) return null;
  try {
    const state = JSON.parse(plain) as T & { user?: string; branchId?: string; role?: string };
    // Defense in depth: the cached identity must match the session scope.
    if (state.user && state.user.toLowerCase() !== session.stateUser.toLowerCase()) return null;
    if (state.branchId && state.branchId !== session.branch) return null;
    if (state.role && session.role && state.role !== session.role) return null;
    return state;
  } catch { return null; }
}

async function readStoredQueue(scopeId: string): Promise<StoredQueuedEntry[]> {
  const raw = await kvGet(`${PREFIX}queue:${scopeId}`);
  if (!raw) return [];
  try { return JSON.parse(raw) as StoredQueuedEntry[]; } catch { return []; }
}

/** Append one entry atomically. The whole read-check-append-write runs
 *  under the offline lock against the latest stored queue, so any number
 *  of concurrent offline saves are all preserved (previously three
 *  concurrent saves collapsed to one). Re-queueing the same idempotency
 *  key is a no-op, never a duplicate. */
export async function queueOffline(
  entry: Omit<QueuedEntry, "scopeId" | "server" | "account" | "branch">,
  session: OfflineSession,
): Promise<void> {
  await withOfflineLock(async () => {
    const key = await scopeKey(session.scopeId, true);
    if (!key) throw new Error("Offline storage is unavailable on this device; entry NOT queued.");
    const queue = await readStoredQueue(session.scopeId);
    if (queue.some((q) => q.idempotencyKey === entry.idempotencyKey)) return;
    queue.push({
      idempotencyKey: entry.idempotencyKey,
      action: entry.action,
      argsCipher: encryptText(key, JSON.stringify(entry.args)),
      queuedAt: entry.queuedAt,
      attempts: entry.attempts,
      lastError: entry.lastError,
      scopeId: session.scopeId,
      server: session.server,
      account: session.account,
      branch: session.branch,
    });
    await kvSet(`${PREFIX}queue:${session.scopeId}`, JSON.stringify(queue));
  });
}

/** Queued entries for this session's scope only, decrypted. Entries from
 *  another account/branch/server are never returned. */
export async function loadQueue(session: OfflineSession): Promise<QueuedEntry[]> {
  const key = await scopeKey(session.scopeId, false);
  if (!key) return [];
  const stored = await readStoredQueue(session.scopeId);
  const out: Array<{ entry: QueuedEntry; index: number }> = [];
  stored.forEach((entry, index) => {
    if (entry.scopeId !== session.scopeId || entry.server !== session.server ||
        entry.account !== session.account || entry.branch !== session.branch) return;
    const plain = decryptText(key, entry.argsCipher);
    if (!plain) return;
    try {
      out.push({ entry: { ...entry, args: JSON.parse(plain) as Record<string, unknown> }, index });
    } catch { /* corrupted entry is skipped, never sent */ }
  });
  // FIFO: queuedAt order, insertion order breaking same-millisecond ties
  // (concurrent saves routinely share a timestamp).
  return out
    .sort((a, b) => a.entry.queuedAt - b.entry.queuedAt || a.index - b.index)
    .map(({ entry }) => entry);
}

/** Remove exactly one acknowledged entry atomically. Re-reads the latest
 *  queue under the lock, so entries queued while sync was in flight are
 *  preserved and an already-removed entry is never resurrected. */
export async function removeQueued(idempotencyKey: string, session: OfflineSession): Promise<void> {
  await withOfflineLock(async () => {
    const queue = await readStoredQueue(session.scopeId);
    await kvSet(`${PREFIX}queue:${session.scopeId}`,
      JSON.stringify(queue.filter((q) => q.idempotencyKey !== idempotencyKey)));
  });
}

export async function markQueuedAttempt(
  idempotencyKey: string, session: OfflineSession, error: string,
): Promise<void> {
  await withOfflineLock(async () => {
    const queue = await readStoredQueue(session.scopeId);
    for (const entry of queue) {
      if (entry.idempotencyKey === idempotencyKey) {
        entry.attempts += 1;
        entry.lastError = error.slice(0, 300);
      }
    }
    await kvSet(`${PREFIX}queue:${session.scopeId}`, JSON.stringify(queue));
  });
}

export async function queuedCount(session: OfflineSession | null): Promise<number> {
  if (!session) return 0;
  return (await readStoredQueue(session.scopeId)).length;
}

export async function notifyNative(title: string, body: string): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const n = await import("@tauri-apps/plugin-notification");
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    if (!granted) return false;
    n.sendNotification({ title, body });
    return true;
  } catch { return false; }
}

export async function saveFileNative(filename: string, contents: string): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({ defaultPath: filename });
    if (!path) return false;
    await writeTextFile(path, contents);
    return true;
  } catch { return false; }
}

export function printNative(): void {
  window.print();
}
