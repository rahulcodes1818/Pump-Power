// Pump Power native offline sync engine (pure logic, no platform imports).
//
// The native apps reuse the exact server action contract of the frozen web
// app (saveRecord / listRecords / ... with idempotencyKey + version checks).
// Entries created offline are queued locally (SQLite, see offline-db.ts) with
// a client-generated idempotency key; on reconnect they replay in order.
// The server's unique idempotency index makes replay safe: a retried entry
// returns duplicate=true instead of creating a second record. Edit conflicts
// are detected by record version and surfaced, never silently overwritten —
// same rule as the web app.

export interface QueuedEntry {
  /** Client-generated, stable across retries. Sent as idempotencyKey. */
  idempotencyKey: string;
  /** Server action name, e.g. "saveRecord". */
  action: string;
  args: Record<string, unknown>;
  /** Epoch ms when queued on device. */
  queuedAt: number;
  attempts: number;
  lastError?: string;
}

export type SendResult =
  | { ok: true; duplicate?: boolean }
  | { ok: false; retryable: boolean; error: string };

export type Sender = (entry: QueuedEntry) => Promise<SendResult>;

export interface SyncReport {
  sent: number;
  duplicates: number;
  failed: QueuedEntry[];
  remaining: QueuedEntry[];
}

export function makeIdempotencyKey(deviceId: string, now: number, seq: number): string {
  return `native:${deviceId}:${now.toString(36)}:${seq.toString(36)}`;
}

/** Exponential backoff capped at 5 minutes: 2s, 4s, 8s ... 300s. */
export function backoffMs(attempts: number): number {
  return Math.min(300_000, 2_000 * 2 ** Math.max(0, attempts));
}

export function enqueue(queue: QueuedEntry[], entry: QueuedEntry): QueuedEntry[] {
  if (queue.some((q) => q.idempotencyKey === entry.idempotencyKey)) return queue;
  return [...queue, entry];
}

/**
 * Replay the queue in FIFO order. Stops at the first retryable failure
 * (network down) so ordering of financial entries is preserved; permanent
 * failures (validation/conflict) are moved to `failed` for user review and
 * replay continues past them.
 */
export async function replayQueue(queue: QueuedEntry[], send: Sender): Promise<SyncReport> {
  const report: SyncReport = { sent: 0, duplicates: 0, failed: [], remaining: [] };
  for (let i = 0; i < queue.length; i++) {
    const entry = queue[i]!;
    const res = await send(entry);
    if (res.ok) {
      report.sent++;
      if (res.duplicate) report.duplicates++;
    } else if (res.retryable) {
      report.remaining = queue.slice(i).map((q, j) =>
        j === 0 ? { ...q, attempts: q.attempts + 1, lastError: res.error } : q,
      );
      return report;
    } else {
      report.failed.push({ ...entry, attempts: entry.attempts + 1, lastError: res.error });
    }
  }
  return report;
}

/** A save is a conflict when the server version moved past what we edited. */
export function isVersionConflict(localVersion: number, serverVersion: number): boolean {
  return serverVersion > localVersion;
}
