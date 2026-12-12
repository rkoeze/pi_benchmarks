import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readGcCollections } from "./gc.mjs";

const MiB = 2 ** 20;
const readyUs = 1_000_000;
const files = ["gc-trace.1.json", "gc-trace.2.json"];
const checkpoints = [
  { elapsedMs: 0, turn: 0 }, { elapsedMs: 10, turn: 1 }, { elapsedMs: 16, turn: 1 },
  { elapsedMs: 20, turn: 2 }, { elapsedMs: 25, turn: 2 },
];

function gcPair(name, startMs, finishMs, type = "allocation failure", tid = 7) {
  return [
    { name, pid: 11, tid, ph: "B", ts: readyUs + startMs * 1000, args: { type, usedHeapSizeBefore: 64 * MiB } },
    { name, pid: 11, tid, ph: "E", ts: readyUs + finishMs * 1000, args: { usedHeapSizeAfter: 48 * MiB } },
  ];
}

test("pairs rotated trace events and counts only complete main-isolate collections within the run", t => {
  const trace = { readyUs, files };
  const dir = mkdtempSync(join(tmpdir(), "pi-gc-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [majorStart, majorEnd] = gcPair("MajorGC", 12, 15, "task <guard> & check");
  const first = [
    { name: "thread_name", pid: 11, tid: 7, ph: "M", args: { name: "JavaScriptMainThread" } },
    ...gcPair("MinorGC", -5, -3), // Startup.
    ...gcPair("MinorGC", -1, 0.1), // Crosses ready.
    ...gcPair("MinorGC", 1, 2),
    ...gcPair("MajorGC", 4, 6, "worker", 8),
    majorStart,
  ];
  const second = [majorEnd, ...gcPair("MinorGC", 22, 24), ...gcPair("MajorGC", 24.5, 26)];
  for (const [index, traceEvents] of [first, second].entries()) {
    writeFileSync(join(dir, files[index]), JSON.stringify({ traceEvents }));
  }

  const gc = readGcCollections(dir, trace, checkpoints);
  assert.deepEqual(gc.major, [{ turn: 1, elapsedMs: 15, durationMs: 3, reason: "task <guard> & check", before: 64 * MiB, after: 48 * MiB }]);
  assert.deepEqual(gc.minor.map(r => [r.turn, r.elapsedMs]), [[1, 2], [2, 24]]);
});
