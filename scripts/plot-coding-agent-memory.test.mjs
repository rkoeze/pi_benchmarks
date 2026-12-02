import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readGcCollections } from "./coding-agent-memory-gc.mjs";
import { writeMemoryReports } from "./plot-coding-agent-memory.mjs";

const MiB = 2 ** 20;
const readyUs = 1_000_000;
const files = ["gc-trace.1.json", "gc-trace.2.json"];
const checkpoints = [
  { event: "ready", elapsedMs: 0, turn: 0, heapBytes: 64 * MiB },
  { event: "turn_end", elapsedMs: 10, turn: 1, heapBytes: 68 * MiB, activeMessages: 5 },
  { event: "compaction_start", elapsedMs: 14, turn: 1, heapBytes: 67 * MiB },
  { event: "compaction_end", elapsedMs: 16, turn: 1, heapBytes: 49 * MiB, activeMessages: 2,
    prompt: 1, compaction: 1, outcome: "success", reason: "threshold" },
  { event: "turn_end", elapsedMs: 20, turn: 2, heapBytes: 54 * MiB, activeMessages: 4 },
  { event: "finished", elapsedMs: 25, turn: 2, heapBytes: 52 * MiB, prompts: 1, turns: 2, toolCalls: 1 },
];

function fixture(t, gcTrace) {
  const dir = mkdtempSync(join(tmpdir(), "pi-memory-report-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    success: true, nodeVersion: process.version, piRevision: "1234567890", snapshots: [], scenario: { name: "fixture" }, gcTrace,
  }));
  writeFileSync(join(dir, "checkpoints.jsonl"), checkpoints.map(row => JSON.stringify(row)).join("\n"));
  return dir;
}

function gcPair(name, startMs, finishMs, type = "allocation failure", tid = 7) {
  return [
    { name, pid: 11, tid, ph: "B", ts: readyUs + startMs * 1000, args: { type, usedHeapSizeBefore: 64 * MiB } },
    { name, pid: 11, tid, ph: "E", ts: readyUs + finishMs * 1000, args: { usedHeapSizeAfter: 48 * MiB } },
  ];
}

test("pairs rotated trace events and renders only complete main-isolate collections within the run", t => {
  const trace = { readyUs, files };
  const dir = fixture(t, trace);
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

  const [svgPath, htmlPath] = writeMemoryReports(dir);
  const svg = readFileSync(svgPath, "utf8");
  const html = readFileSync(htmlPath, "utf8");
  assert.match(svg, /Major GC \(1\)/);
  assert.match(svg, /Major GC · next checkpoint at turn 1 · 64\.0 MiB → 48\.0 MiB · task &lt;guard&gt; &amp; check/);
  assert.match(svg, /Minor collections · 2 total · up to 1 turn per bar/);
  assert.ok(html.includes(`<figure>${svg}</figure>`));
  assert.match(html, /<h3 id="major-gc">1 major collection<\/h3>/);
  assert.match(html, /<summary id="minor-gc">2 minor collections<\/summary>/);
  assert.match(html, /<td>15\.00<\/td><td>1<\/td><td>3\.00<\/td><td>task &lt;guard&gt; &amp; check<\/td>/);
  assert.match(html, /<h2 id="compactions">Completed compactions<\/h2>/);
  assert.doesNotMatch(html, /gc-trace\.[12]\.json|<guard>|>worker</);
});

test("an untraced run still renders both formats, and --html can render alone", t => {
  const dir = fixture(t);
  const [svgPath, htmlPath] = writeMemoryReports(dir);
  assert.match(readFileSync(svgPath, "utf8"), /viewBox="0 0 1120 640"/);
  assert.doesNotMatch(readFileSync(svgPath, "utf8"), /Major GC|Minor collections/);
  rmSync(svgPath);
  assert.deepEqual(writeMemoryReports(dir, { htmlOnly: true }), [htmlPath]);
  assert.doesNotMatch(readFileSync(htmlPath, "utf8"), /V8 garbage collection/);
  assert.ok(!existsSync(svgPath));
});
