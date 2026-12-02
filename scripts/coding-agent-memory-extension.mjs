// Loaded explicitly by the benchmark runner; all model and tool payloads are made on demand.
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout, setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { writeHeapSnapshot } from "node:v8";
import { payload } from "./coding-agent-memory-payload.mjs";

export default async function memoryBenchmark(pi) {
  const { PI_MEMORY_BENCHMARK_PI_ROOT: piRoot, PI_MEMORY_BENCHMARK_MANIFEST: manifestPath,
    PI_MEMORY_BENCHMARK_STATE: statePath } = process.env;
  const [{ fauxAssistantMessage, fauxProvider, fauxToolCall }, { estimateTokens, SettingsManager }] = await Promise.all([
    import(pathToFileURL(join(piRoot, "packages/ai/dist/index.js")).href),
    import(pathToFileURL(join(piRoot, "packages/coding-agent/dist/index.js")).href),
  ]);
  const { scenario, snapshots, gcTrace } = JSON.parse(readFileSync(manifestPath, "utf8"));
  const outDir = dirname(manifestPath);
  const faux = fauxProvider({ tokenSize: { min: 4, max: 4 } });
  const counts = {
    prompts: 0, turns: 0, toolCalls: 0, compactions: 0, compactionAttempts: 0, summaryRequests: 0,
    get conversationRequests() { return this.providerRequests - this.summaryRequests; },
    get providerRequests() { return faux.state.callCount; },
    sessionEntries: 0, snapshots: 0, timestampBoundaryWaits: 0,
  };
  let writer;
  let baseline;
  let sequence = 0;
  let sessionId;
  let prompt = 0;
  let responseInPrompt = 0;
  let currentCompaction;
  let lastCompactionTimestamp;
  let finished = false;
  let failure;
  let runtime;

  function saveState() {
    writeFileSync(statePath, `${JSON.stringify({ ...runtime, counts, finished, failure })}\n`);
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
    writeFileSync(writer, `${JSON.stringify({ seq: ++sequence, event, ...measurement, prompt, turn: counts.turns, ...fields })}\n`);
  }

  async function conversationReply() {
    // Pi discards usage at or before the compaction timestamp. Fast faux turns can share that millisecond.
    if (lastCompactionTimestamp !== undefined) {
      if (Date.now() <= lastCompactionTimestamp) {
        counts.timestampBoundaryWaits++;
        while (Date.now() <= lastCompactionTimestamp) await setTimeout(1);
      }
      lastCompactionTimestamp = undefined;
    }
    const response = responseInPrompt++;
    if (response < scenario.toolCallsPerPrompt) {
      const call = scenario.toolCalls[response % scenario.toolCalls.length];
      const ordinal = (prompt - 1) * scenario.toolCallsPerPrompt + response + 1;
      const args = Object.fromEntries(Object.entries(call.args).map(([name, spec]) =>
        [name, payload(spec.bytes, scenario.seed, "toolArgument", ordinal, name)]));
      return fauxAssistantMessage(fauxToolCall(call.tool, args, { id: `benchmark-call-${ordinal}` }), { stopReason: "toolUse" });
    }
    return fauxAssistantMessage(payload(scenario.finalResponse.bytes, scenario.seed, "finalResponse", prompt));
  }

  // Choose a reply; stock faux still estimates usage and streams the deltas.
  function stream(model, context, options) {
    if (options?.sessionId === sessionId) {
      faux.appendResponses([conversationReply]);
    } else {
      currentCompaction.requests++;
      counts.summaryRequests++;
      faux.appendResponses([() => fauxAssistantMessage(
        scenario.compaction.summaryText.replaceAll("{{compaction}}", String(currentCompaction.ordinal)))]);
    }
    return faux.provider.streamSimple(model, context, { ...options, cacheRetention: "none" });
  }
  pi.registerProvider({ ...faux.provider, stream, streamSimple: stream });

  for (const [name, tool] of Object.entries(scenario.tools)) {
    pi.registerTool({
      name, label: name, description: tool.description,
      parameters: { type: "object", properties: Object.fromEntries(tool.stringArgs.map((arg) => [arg, { type: "string" }])),
        required: tool.stringArgs, additionalProperties: false },
      async execute() {
        return { content: [{ type: "text", text: payload(tool.result.bytes, scenario.seed, "toolResult", counts.toolCalls + 1) }], details: undefined };
      },
    });
  }

  on("session_start", (_event, ctx) => {
    writer = openSync(join(outDir, "checkpoints.jsonl"), "wx");
    baseline = performance.now();
    // Trace event timestamps use the hrtime clock, in microseconds.
    const readyUs = gcTrace ? Number(process.hrtime.bigint() / 1_000n) : undefined;
    const measurement = sample();
    sessionId = ctx.sessionManager.getSessionId();
    // Use Pi's resolver rather than copying its token/retry/cache-warming defaults.
    const settings = SettingsManager.inMemory(pi.getSettings());
    runtime = { sessionId, model: ctx.model, activeTools: pi.getActiveTools().sort(), compactionSettings: settings.getCompactionSettings(ctx.model),
      ...(gcTrace ? { gcTrace: { readyUs } } : {}),
      retrySettings: settings.getRetrySettings(), cacheWarming: settings.getCacheWarmingMode(),
      payloadGenerator: "sha256-seeded-xorshift32-printable-ascii-v1", streamChunkTokens: 4, cacheRetention: "none",
      timestampPolicy: "Wait for Date.now() to exceed the last compaction timestamp only on a reproduced boundary" };
    record("ready", measurement);
    saveState();
  });

  on("input", () => {
    prompt++;
    responseInPrompt = 0;
  });

  on("tool_execution_end", (event) => {
    if (event.isError) throw new Error(`Tool ${event.toolName} failed: ${event.result.content[0]?.text ?? "unknown error"}`);
    counts.toolCalls++;
  });

  on("turn_end", (event) => {
    const measurement = sample();
    if (event.outcome !== "completed" || !["stop", "toolUse"].includes(event.message.stopReason)) {
      throw new Error(event.message.errorMessage ?? `Turn ended with ${event.message.stopReason} (${event.outcome})`);
    }
    counts.turns++;
    record("turn_end", measurement, { toolResultCount: event.toolResults.length, usageTokens: event.message.usage.totalTokens,
      inputTokens: event.message.usage.input, outputTokens: event.message.usage.output,
      cacheReadTokens: event.message.usage.cacheRead, cacheWriteTokens: event.message.usage.cacheWrite,
      activeMessages: event.context.contextMessages.length });
  });

  on("session_before_compact", (event) => {
    const measurement = sample();
    currentCompaction = { ordinal: ++counts.compactionAttempts, requests: 0 };
    record("compaction_start", measurement, { compaction: currentCompaction.ordinal, reason: event.reason,
      tokensBefore: event.preparation.tokensBefore, sessionEntries: event.branchEntries.length });
  });

  on("session_compact", (event, ctx) => {
    const measurement = sample();
    const projection = ctx.sessionManager.buildSessionProjection();
    const estimatedTokens = projection.messages.reduce((total, message) => total + estimateTokens(message), 0);
    counts.compactions++;
    lastCompactionTimestamp = Date.parse(event.compactionEntry.timestamp);
    record("compaction_end", measurement, { compaction: currentCompaction.ordinal, reason: event.reason, outcome: "success",
      summaryRequests: currentCompaction.requests, activeMessages: projection.messages.length, estimatedTokens });
    currentCompaction = undefined;
  });

  on("session_compact_failed", (event) => {
    const measurement = sample();
    record("compaction_end", measurement, { compaction: currentCompaction.ordinal, reason: event.reason,
      outcome: event.aborted ? "aborted" : "failed", summaryRequests: currentCompaction.requests });
    currentCompaction = undefined;
    throw new Error(event.errorMessage ?? "Compaction aborted");
  });

  on("agent_settled", (event, ctx) => {
    const measurement = prompt === scenario.promptCount ? sample() : undefined;
    if (event.aborted) throw new Error(`Prompt ${prompt} aborted`);
    if (++counts.prompts === scenario.promptCount) {
      counts.sessionEntries = ctx.sessionManager.getEntries().length;
      record("finished", measurement, counts);
      finished = true;
      saveState();
    }
  });

  pi.on("session_shutdown", (_event, ctx) => {
    try { if (writer !== undefined) closeSync(writer); }
    finally {
      if (!finished) counts.sessionEntries = ctx.sessionManager.getEntries().length;
      saveState();
    }
  });

  if (!snapshots.length) return;
  pi.registerCommand("memory-benchmark-snapshot", {
    description: "Capture a benchmark heap snapshot while idle (opt-in runs only)",
    async handler(label, ctx) {
      try {
        if (!/^(ready|end|prompt-[1-9]\d*|compaction-[1-9]\d*)$/.test(label)) throw new Error("Invalid snapshot label");
        await ctx.waitForIdle();
        await setImmediate();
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
