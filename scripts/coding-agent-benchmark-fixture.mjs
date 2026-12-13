// Ordinary timing sessions have no measurement hooks. Image probes are separate processes.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { payload } from "./coding-agent-benchmark-payload.mjs";

export async function registerFixture(pi, piRoot, scenario, inspectPrompt) {
  const { fauxAssistantMessage, fauxProvider, fauxToolCall } =
    await import(pathToFileURL(join(piRoot, "packages/ai/dist/index.js")).href);
  const models = scenario.imageCase ? [{ id: "faux-1", name: "Faux Model", input: ["text", "image"], inputLimits: scenario.model.inputLimits }] : undefined;
  const faux = fauxProvider({ models, tokenSize: { min: 4, max: 4 } });
  let responseInPrompt = 0;
  let toolOrdinal = 0;
  let compactions = 0;
  let lastCompactionTimestamp;
  const fixture = {
    sessionId: undefined, prompt: 0, summaryRequests: 0, timestampBoundaryWaits: 0,
    get providerRequests() { return faux.state.callCount; },
    compacted(entry) {
      compactions++;
      lastCompactionTimestamp = Date.parse(entry.timestamp);
    },
  };
  pi.on("input", () => { fixture.prompt++; responseInPrompt = 0; });

  async function conversationReply() {
    // Pi discards usage at or before the compaction timestamp. Fast faux turns can share that millisecond.
    if (lastCompactionTimestamp !== undefined) {
      if (Date.now() <= lastCompactionTimestamp) {
        fixture.timestampBoundaryWaits++;
        while (Date.now() <= lastCompactionTimestamp) await setTimeout(1);
      }
      lastCompactionTimestamp = undefined;
    }
    const response = responseInPrompt++;
    if (response < scenario.toolCallsPerPrompt) {
      const call = scenario.toolCalls[response % scenario.toolCalls.length];
      const ordinal = (fixture.prompt - 1) * scenario.toolCallsPerPrompt + response + 1;
      const args = Object.fromEntries(Object.entries(call.args).map(([name, spec]) =>
        [name, payload(spec.bytes, scenario.seed, "toolArgument", ordinal, name)]));
      return fauxAssistantMessage(fauxToolCall(call.tool, args, { id: `benchmark-call-${ordinal}` }), { stopReason: "toolUse" });
    }
    return fauxAssistantMessage(payload(scenario.finalResponse.bytes, scenario.seed, "finalResponse", fixture.prompt));
  }

  // Choose a reply; stock faux still estimates usage and streams the deltas.
  function stream(model, context, options) {
    if (options?.sessionId === fixture.sessionId) {
      inspectPrompt?.(context);
      faux.appendResponses([conversationReply]);
    } else {
      fixture.summaryRequests++;
      faux.appendResponses([() => fauxAssistantMessage(
        scenario.compaction.summaryText.replaceAll("{{compaction}}", String(compactions + 1)))]);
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
        return { content: [{ type: "text", text: payload(tool.result.bytes, scenario.seed, "toolResult", ++toolOrdinal) }], details: undefined };
      },
    });
  }

  return fixture;
}

export default async function timingFixture(pi) {
  const { PI_MEMORY_BENCHMARK_PI_ROOT: piRoot, PI_MEMORY_BENCHMARK_MANIFEST: manifestPath } = process.env;
  const statePath = process.env.PI_MEMORY_BENCHMARK_STATE;
  const { scenario, imageProbe } = JSON.parse(readFileSync(manifestPath, "utf8"));
  const inspectPrompt = imageProbe ? context => {
    const user = context.messages.findLast(message => message.role === "user");
    if (!user) throw new Error("No user prompt reached faux");
    const images = Array.isArray(user.content) ? user.content.filter(block => block.type === "image") : [];
    writeFileSync(statePath, JSON.stringify(images), { flag: "wx" });
  } : undefined;
  const fixture = await registerFixture(pi, piRoot, scenario, inspectPrompt);
  if (scenario.peakRss) {
    let ready;
    pi.registerCommand("benchmark-rss-ready", {
      description: "Read the process high-water mark after RPC readiness",
      handler() { ready = process.resourceUsage().maxRSS; },
    });
    pi.on("agent_settled", () => {
      const settled = process.resourceUsage().maxRSS;
      writeFileSync(statePath, JSON.stringify({ ready, settled }), { flag: "wx" });
    });
  }
  pi.on("session_start", (_event, ctx) => { fixture.sessionId = ctx.sessionManager.getSessionId(); });
  pi.on("session_compact", event => { fixture.compacted(event.compactionEntry); });
}
