import { describe, expect, test } from "bun:test";
import {
  backoffMs, enqueue, isVersionConflict, makeIdempotencyKey, replayQueue,
  type QueuedEntry,
} from "../src/sync";

const entry = (key: string): QueuedEntry => ({
  idempotencyKey: key, action: "saveRecord",
  args: { module: "expenses", title: key, amount: 100 },
  queuedAt: 1, attempts: 0,
});

describe("native offline sync engine", () => {
  test("idempotency keys are stable and unique per sequence", () => {
    expect(makeIdempotencyKey("dev1", 1000, 1)).toBe(makeIdempotencyKey("dev1", 1000, 1));
    expect(makeIdempotencyKey("dev1", 1000, 1)).not.toBe(makeIdempotencyKey("dev1", 1000, 2));
  });

  test("enqueue never duplicates the same idempotency key", () => {
    const q = enqueue(enqueue([], entry("a")), entry("a"));
    expect(q).toHaveLength(1);
  });

  test("replay sends FIFO and counts server duplicates as sent", async () => {
    const order: string[] = [];
    const report = await replayQueue([entry("a"), entry("b")], async (e) => {
      order.push(e.idempotencyKey);
      return { ok: true, duplicate: e.idempotencyKey === "b" };
    });
    expect(order).toEqual(["a", "b"]);
    expect(report.sent).toBe(2);
    expect(report.duplicates).toBe(1);
    expect(report.remaining).toHaveLength(0);
  });

  test("retryable failure stops replay and preserves order + attempts", async () => {
    const report = await replayQueue([entry("a"), entry("b"), entry("c")], async (e) =>
      e.idempotencyKey === "b"
        ? { ok: false, retryable: true, error: "network down" }
        : { ok: true },
    );
    expect(report.sent).toBe(1);
    expect(report.remaining.map((q) => q.idempotencyKey)).toEqual(["b", "c"]);
    expect(report.remaining[0]!.attempts).toBe(1);
    expect(report.remaining[0]!.lastError).toBe("network down");
  });

  test("permanent failure is parked for review, later entries still sync", async () => {
    const report = await replayQueue([entry("a"), entry("b")], async (e) =>
      e.idempotencyKey === "a"
        ? { ok: false, retryable: false, error: "version conflict" }
        : { ok: true },
    );
    expect(report.sent).toBe(1);
    expect(report.failed.map((q) => q.idempotencyKey)).toEqual(["a"]);
    expect(report.remaining).toHaveLength(0);
  });

  test("backoff grows and caps at 5 minutes", () => {
    expect(backoffMs(0)).toBe(2_000);
    expect(backoffMs(3)).toBe(16_000);
    expect(backoffMs(30)).toBe(300_000);
  });

  test("version conflict only when server moved ahead", () => {
    expect(isVersionConflict(2, 3)).toBe(true);
    expect(isVersionConflict(3, 3)).toBe(false);
  });
});
