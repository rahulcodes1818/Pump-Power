// Local SQLite database for the native apps (tauri-plugin-sql).
// Mirrors the server schema (server/src/schema.ts: records / settings) so
// cached data and the offline queue use the exact same shapes the existing
// server actions accept. Offline entries replay through sync.ts with
// idempotency keys; the server remains the source of truth.

import Database from "@tauri-apps/plugin-sql";
import type { QueuedEntry } from "./sync";

let db: Database | null = null;

export async function openDb(): Promise<Database> {
  if (db) return db;
  db = await Database.load("sqlite:pump-power.db");
  await db.execute(`CREATE TABLE IF NOT EXISTS records_cache (
    id INTEGER PRIMARY KEY, module TEXT NOT NULL, title TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '', amount REAL NOT NULL DEFAULT 0, amount_paise INTEGER NOT NULL DEFAULT 0,
    qty REAL NOT NULL DEFAULT 0, qty_milli INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT '',
    party TEXT NOT NULL DEFAULT '', product TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}', environment TEXT NOT NULL DEFAULT 'production',
    branch_id TEXT NOT NULL DEFAULT 'main', version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0)`);
  await db.execute(`CREATE TABLE IF NOT EXISTS offline_queue (
    idempotency_key TEXT PRIMARY KEY, action TEXT NOT NULL, args TEXT NOT NULL,
    queued_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '')`);
  await db.execute(`CREATE TABLE IF NOT EXISTS settings_cache (
    key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  return db;
}

export async function queueEntry(entry: QueuedEntry): Promise<void> {
  const d = await openDb();
  await d.execute(
    `INSERT OR IGNORE INTO offline_queue
     (idempotency_key, action, args, queued_at, attempts, last_error)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.idempotencyKey, entry.action, JSON.stringify(entry.args),
     entry.queuedAt, entry.attempts, entry.lastError ?? ""],
  );
}

export async function loadQueue(): Promise<QueuedEntry[]> {
  const d = await openDb();
  const rows = await d.select<Array<{
    idempotency_key: string; action: string; args: string;
    queued_at: number; attempts: number; last_error: string;
  }>>("SELECT * FROM offline_queue ORDER BY queued_at ASC");
  return rows.map((r) => ({
    idempotencyKey: r.idempotency_key, action: r.action,
    args: JSON.parse(r.args) as Record<string, unknown>,
    queuedAt: r.queued_at, attempts: r.attempts,
    lastError: r.last_error || undefined,
  }));
}

export async function removeQueued(idempotencyKey: string): Promise<void> {
  const d = await openDb();
  await d.execute("DELETE FROM offline_queue WHERE idempotency_key = $1", [idempotencyKey]);
}
