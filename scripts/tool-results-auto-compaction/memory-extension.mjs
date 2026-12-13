// Loaded explicitly by the benchmark runner; all model and tool payloads are made on demand.
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { writeHeapSnapshot } from "node:v8";
import { registerFixture } from "../coding-agent-benchmark-fixture.mjs";

async function waitForIdleTurn(ctx) {
  await ctx.waitForIdle();
  await setImmediate();
}

export default async function memoryBenchmark(pi) {
  const { PI_MEMORY_BENCHMARK_PI_ROOT: piRoot, PI_MEMORY_BENCHMARK_MANIFEST: manifestPath,
    PI_MEMORY_BENCHMARK_STATE: statePath } = process.env;
  const { estimateTokens, SettingsManager } = await import(pathToFileURL(join(piRoot, "packages/coding-agent/dist/index.js")).href);
  const { scenario, snapshots, gcTrace, postGcEvery, diagnostics } = JSON.parse(readFileSync(manifestPath, "utf8"));
  const outDir = dirname(manifestPath);
  const fixture = await registerFixture(pi, piRoot, scenario);
  const counts = {
    ...(diagnostics && { prompts: 0, turns: 0, toolCalls: 0, compactions: 0, compactionAttempts: 0 }),
    get summaryRequests() { return fixture.summaryRequests; },
    get conversationRequests() { return this.providerRequests - this.summaryRequests; },
    get providerRequests() { return fixture.providerRequests; },
    sessionEntries: 0, snapshots: 0,
    get timestampBoundaryWaits() { return fixture.timestampBoundaryWaits; },
  };
  let writer;
  let postGcWriter;
  let baseline;
  let sequence = 0;
  let currentCompaction;
  let failure;
  let runtime;

  function saveState() {
    writeFileSync(statePath, `${JSON.stringify({ ...runtime, counts, failure })}\n`);
  }

  function fail(error) {
    failure ??= error.message;
    saveState();
    throw error;
  }

  // Do not make these handlers async: sample before formatting, projection, or output allocations.
  function on(name, handler) {
    pi.on(name, (event, ctx) => {
      if (failure) return; // Pi can keep emitting events until the runner closes stdin.
      try { return handler(event, ctx); } catch (error) { fail(error); }
    });
  }

  function sample() {
    const heapBytes = process.memoryUsage().heapUsed;
    return { heapBytes, elapsedMs: performance.now() - baseline };
  }

  function record(event, measurement, fields = {}) {
    writeFileSync(writer, `${JSON.stringify({ seq: ++sequence, event, ...measurement, prompt: fixture.prompt, turn: counts.turns, ...fields })}\n`);
  }

  on("session_start", (_event, ctx) => {
    if (postGcEvery) postGcWriter = openSync(join(outDir, "post-gc.jsonl"), "wx");
    if (diagnostics) {
      writer = openSync(join(outDir, "checkpoints.jsonl"), "wx");
      baseline = performance.now();
    }
    // Trace event timestamps use the hrtime clock, in microseconds.
    const readyUs = gcTrace ? Number(process.hrtime.bigint() / 1_000n) : undefined;
    if (diagnostics) record("ready", sample());
    fixture.sessionId = ctx.sessionManager.getSessionId();
    // Use Pi's resolver rather than copying its token/retry/cache-warming defaults.
    const settings = SettingsManager.inMemory(pi.getSettings());
    runtime = { sessionId: fixture.sessionId, model: ctx.model, activeTools: pi.getActiveTools().sort(), compactionSettings: settings.getCompactionSettings(ctx.model),
      ...(gcTrace ? { gcTrace: { readyUs } } : {}),
      retrySettings: settings.getRetrySettings(), cacheWarming: settings.getCacheWarmingMode(),
      payloadGenerator: "sha256-seeded-xorshift32-printable-ascii-v1", streamChunkTokens: 4, cacheRetention: "none",
      timestampPolicy: "Wait for Date.now() to exceed the last compaction timestamp only on a reproduced boundary" };
  });

  pi.on("session_shutdown", (_event, ctx) => {
    try {
      if (writer !== undefined) closeSync(writer);
      if (postGcWriter !== undefined) closeSync(postGcWriter);
    } finally {
      counts.sessionEntries = ctx.sessionManager.getEntries().length;
      saveState();
    }
  });

  if (postGcEvery) pi.registerCommand("memory-benchmark-post-gc", {
    description: "Measure heap retained after an idle GC",
    async handler(args, ctx) {
      try {
        await waitForIdleTurn(ctx);
        globalThis.gc();
        const heapBytes = process.memoryUsage().heapUsed;
        // Decode the driver's checkpoint only after sampling the heap.
        const { prompt, turn, compactions } = JSON.parse(args);
        writeFileSync(postGcWriter, `${JSON.stringify({ prompt, turn, compactions, heapBytes })}\n`);
      } catch (error) { fail(error); }
    },
  });

  // Even an empty turn_end hook makes Pi build a session preview on every turn.
  if (!diagnostics) {
    pi.on("session_compact", event => fixture.compacted(event.compactionEntry));
    return;
  }

  on("turn_end", (event) => {
    const measurement = sample();
    counts.turns++;
    counts.toolCalls += event.toolResults.length;
    record("turn_end", measurement, { toolResultCount: event.toolResults.length, usageTokens: event.message.usage.totalTokens,
      inputTokens: event.message.usage.input, outputTokens: event.message.usage.output,
      cacheReadTokens: event.message.usage.cacheRead, cacheWriteTokens: event.message.usage.cacheWrite,
      activeMessages: event.context.contextMessages.length });
  });

  on("session_before_compact", (event) => {
    const measurement = sample();
    currentCompaction = { ordinal: ++counts.compactionAttempts, requestsBefore: fixture.summaryRequests };
    record("compaction_start", measurement, { compaction: currentCompaction.ordinal, reason: event.reason,
      tokensBefore: event.preparation.tokensBefore, sessionEntries: event.branchEntries.length });
  });

  on("session_compact", (event, ctx) => {
    const measurement = sample();
    const projection = ctx.sessionManager.buildSessionProjection();
    const estimatedTokens = projection.messages.reduce((total, message) => total + estimateTokens(message), 0);
    counts.compactions++;
    fixture.compacted(event.compactionEntry);
    record("compaction_end", measurement, { compaction: currentCompaction.ordinal, reason: event.reason, outcome: "success",
      summaryRequests: fixture.summaryRequests - currentCompaction.requestsBefore, activeMessages: projection.messages.length, estimatedTokens });
    currentCompaction = undefined;
  });

  on("session_compact_failed", (event) => {
    const measurement = sample();
    record("compaction_end", measurement, { compaction: currentCompaction.ordinal, reason: event.reason,
      outcome: event.aborted ? "aborted" : "failed", summaryRequests: fixture.summaryRequests - currentCompaction.requestsBefore });
    currentCompaction = undefined;
    throw new Error(event.errorMessage ?? "Compaction aborted");
  });

  on("agent_settled", (_event, ctx) => {
    if (++counts.prompts === scenario.promptCount) {
      const measurement = sample();
      counts.sessionEntries = ctx.sessionManager.getEntries().length;
      record("finished", measurement, counts);
    }
  });

  if (!snapshots.length) return;
  pi.registerCommand("memory-benchmark-snapshot", {
    description: "Capture a benchmark heap snapshot while idle (opt-in runs only)",
    async handler(label, ctx) {
      try {
        if (!/^(ready|end|prompt-[1-9]\d*|compaction-[1-9]\d*)$/.test(label)) throw new Error("Invalid snapshot label");
        await waitForIdleTurn(ctx);
        globalThis.gc();
        const path = join(outDir, `${label}.heapsnapshot`);
        writeHeapSnapshot(path);
        writeFileSync(`${path}.json`, `${JSON.stringify({ path, prompt: counts.prompts, turn: counts.turns,
          compaction: counts.compactions, label })}\n`, { flag: "wx" });
        counts.snapshots++;
      } catch (error) { fail(error); }
    },
  });
}
