// SQLite via Node's built-in node:sqlite (Node >= 22.5, no native build
// step on Windows/macOS/Linux) + Drizzle ORM (sqlite-proxy driver).
// Batch writes run inside a real BEGIN IMMEDIATE / COMMIT transaction, so
// sale + meter + tank deduction + audit stay atomic exactly as before.
import { DatabaseSync } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.ts";

export interface DbHandle {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SqliteRemoteDatabase<any>;
  sqlite: DatabaseSync;
  close(): void;
}

type Param = string | number | bigint | Uint8Array | null;
function normalizeParams(params: unknown[]): Param[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (p instanceof Date) return p.getTime();
    return p as Param;
  });
}

export function openDatabase(dbPath: string): DbHandle {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

  const runOne = (sql: string, params: unknown[], method: string): { rows: unknown[] } => {
    const stmt = sqlite.prepare(sql);
    const bound = normalizeParams(params);
    if (method === "run") {
      stmt.run(...bound);
      return { rows: [] };
    }
    stmt.setReturnArrays(true);
    if (method === "get") {
      const row = stmt.get(...bound) as unknown[] | undefined;
      return { rows: row ?? [] };
    }
    return { rows: stmt.all(...bound) as unknown as unknown[][] };
  };

  const db = drizzle(
    async (sql, params, method) => runOne(sql, params, method) as { rows: never[] },
    async (batch) => {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = batch.map((q) => runOne(q.sql, q.params, q.method));
        sqlite.exec("COMMIT");
        return results as { rows: never[] }[];
      } catch (e) {
        try { sqlite.exec("ROLLBACK"); } catch { /* already rolled back */ }
        throw e;
      }
    },
    { schema },
  );

  runMigrations(sqlite);
  return { db, sqlite, close: () => sqlite.close() };
}

function migrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "drizzle"),       // server/src -> independent/drizzle (tsx/node strip-types)
    join(here, "..", "..", "..", "drizzle"), // server/dist -> independent/drizzle (tsc build)
    join(process.cwd(), "drizzle"),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error("drizzle/ migrations folder not found. Run from the independent/ project root.");
}

export function runMigrations(sqlite: DatabaseSync): string[] {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS __migrations (
    name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  const applied = new Set(
    (sqlite.prepare("SELECT name FROM __migrations").all() as { name: string }[]).map((r) => r.name),
  );
  const dir = migrationsDir();
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(dir, file), "utf8");
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      for (const stmt of sql.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) sqlite.exec(trimmed);
      }
      sqlite.prepare("INSERT INTO __migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
      sqlite.exec("COMMIT");
      done.push(file);
    } catch (e) {
      try { sqlite.exec("ROLLBACK"); } catch { /* noop */ }
      throw new Error(`Migration ${file} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return done;
}
