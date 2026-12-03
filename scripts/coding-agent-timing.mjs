function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function latency(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return { p50Ms: median(sorted), p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

// Calculate statistics outside the timed workload. Keep the original prompt order for replay/analysis.
export function summarizeTiming({ elapsedMs, promptMs }, turns) {
  if (!(elapsedMs > 0) || !Number.isFinite(elapsedMs) || !promptMs.length ||
      !promptMs.every(ms => Number.isFinite(ms) && ms >= 0)) throw new Error("Invalid RPC timings");
  const quarter = Math.ceil(promptMs.length / 4);
  return {
    elapsedMs, turnsPerSecond: turns * 1000 / elapsedMs,
    prompt: latency(promptMs), firstQuarter: latency(promptMs.slice(0, quarter)), lastQuarter: latency(promptMs.slice(-quarter)),
  };
}

// Rotate the starting version each round so one release doesn't always get the cold/last slot.
export function roundOrder(targets, round) {
  const offset = round % targets.length;
  return [...targets.slice(offset), ...targets.slice(0, offset)];
}

export function comparisonReport(scenario, groups) {
  const lines = [
    `# Pi RPC timing: ${scenario.name}`, "",
    `Node ${process.version}; ${scenario.promptCount} prompts per fresh session; tool calls per prompt: ${scenario.toolCallsPerPrompt}. Offline faux model, no heap profiling.`, "",
    "Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).",
    "Change is relative to the first listed release; negative means faster.", "",
    "| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  const latencies = [
    "", "Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.", "",
    "| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  let baseline;
  for (const [label, runs] of groups) {
    const med = f => median(runs.map(f).sort((a, b) => a - b));
    const times = runs.map(r => r.elapsedMs / 1000).sort((a, b) => a - b);
    const seconds = median(times);
    baseline ??= seconds;
    const change = ((seconds / baseline - 1) * 100).toFixed(1);
    lines.push(`| ${label} | ${runs.length} | ${seconds.toFixed(3)} | ${times[0].toFixed(3)}–${times.at(-1).toFixed(3)} | ${change}% | ${med(r => r.turnsPerSecond).toFixed(1)} |`);
    const cells = ["prompt", "firstQuarter", "lastQuarter"].flatMap(window =>
      ["p50Ms", "p95Ms"].map(key => med(r => r[window][key]).toFixed(2)));
    latencies.push(`| ${label} | ${cells.join(" | ")} |`);
  }
  return [...lines, ...latencies, ""].join("\n");
}
