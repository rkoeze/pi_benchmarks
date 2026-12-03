// Read the main isolate's completed collections; the trace files also contain startup and worker activity.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function readGcCollections(dir, { files, readyUs }, checkpoints) {
  if (!Number.isSafeInteger(readyUs) || !Array.isArray(files) || !files.length ||
      new Set(files).size !== files.length || !files.every(file => /^gc-trace\.\d+\.json$/.test(file))) {
    throw new Error("Invalid GC trace manifest");
  }
  const threadKey = event => `${event.pid}:${event.tid}`;
  const mainThreads = new Set();
  const events = [];
  for (const file of files) {
    const { traceEvents } = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (!Array.isArray(traceEvents)) throw new Error(`Missing trace events in ${file}`);
    for (const event of traceEvents) {
      if (event.ph === "M" && event.name === "thread_name" && event.args?.name === "JavaScriptMainThread") {
        mainThreads.add(threadKey(event));
      } else if ((event.name === "MinorGC" || event.name === "MajorGC") && (event.ph === "B" || event.ph === "E")) {
        events.push(event);
      }
    }
  }
  if (mainThreads.size !== 1) throw new Error("Expected one JavaScript main thread in the GC trace");

  const starts = { minor: [], major: [] };
  const collections = { minor: [], major: [] };
  const finishedMs = checkpoints.at(-1).elapsedMs;
  let next = 0;
  for (const event of events.sort((a, b) => a.ts - b.ts)) {
    if (!mainThreads.has(threadKey(event))) continue;
    const kind = event.name === "MinorGC" ? "minor" : "major";
    if (event.ph === "B") {
      starts[kind].push(event);
      continue;
    }
    const start = starts[kind].pop();
    const elapsedMs = (event.ts - readyUs) / 1000;
    if (!start || start.ts < readyUs || elapsedMs > finishedMs) continue;
    const before = start.args?.usedHeapSizeBefore;
    const after = event.args?.usedHeapSizeAfter;
    if (!Number.isFinite(before) || !Number.isFinite(after)) throw new Error("Missing heap sizes in V8 GC event");
    while (checkpoints[next].elapsedMs < elapsedMs) next++;
    collections[kind].push({
      turn: checkpoints[next].turn,
      elapsedMs,
      durationMs: (event.ts - start.ts) / 1000,
      reason: start.args.type ?? "Not reported",
      before,
      after,
    });
  }
  return collections;
}
