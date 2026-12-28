// Full test entry point: npm test
// Runs the executable QA harness (822 checks), BUG-01..BUG-05 regression
// tests, plus native offline-sync logic tests. Exits non-zero on failure.
import { runQa516 } from "./qa516.ts";
import { runRegression } from "./regression-bugs.ts";
// Native sync engine is pure logic shared with the Tauri apps.
import { backoffMs, enqueue, isVersionConflict, makeIdempotencyKey, replayQueue } from "../../native/src/sync.ts";

let failures = 0;
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? "PASS" : "FAIL"} native-sync: ${name}`);
  if (!ok) failures++;
};

const key = makeIdempotencyKey("device1", 1700000000000, 7);
check("idempotency key stable format", key.startsWith("native:device1:"));
check("enqueue dedupes by key", enqueue(enqueue([], { idempotencyKey: key, action: "saveRecord", args: {}, queuedAt: 1, attempts: 0 }),
  { idempotencyKey: key, action: "saveRecord", args: {}, queuedAt: 2, attempts: 0 }).length === 1);
check("backoff caps at 5 minutes", backoffMs(20) === 300000);
check("version conflict detection", isVersionConflict(2, 3) && !isVersionConflict(3, 3));
const report = await replayQueue(
  [
    { idempotencyKey: "a", action: "saveRecord", args: {}, queuedAt: 1, attempts: 0 },
    { idempotencyKey: "b", action: "saveRecord", args: {}, queuedAt: 2, attempts: 0 },
    { idempotencyKey: "c", action: "saveRecord", args: {}, queuedAt: 3, attempts: 0 },
  ],
  async (entry: { idempotencyKey: string }) =>
    entry.idempotencyKey === "b"
      ? { ok: false as const, retryable: true, error: "network down" }
      : { ok: true as const },
);
check("replay stops at retryable failure, order preserved",
  report.sent === 1 && report.remaining.length === 2 && report.remaining[0]?.idempotencyKey === "b");

const regression = await runRegression();
const qa = await runQa516();
if (qa.failed || failures || regression.failed) {
  console.error(`TESTS FAILED: qa ${qa.failed} failure(s), regression ${regression.failed} failure(s), native-sync ${failures} failure(s)`);
  process.exit(1);
}
console.log(`ALL TESTS PASSED: ${qa.passed}/${qa.total} QA checks + ${regression.passed}/${regression.total} regression checks + native-sync checks.`);
