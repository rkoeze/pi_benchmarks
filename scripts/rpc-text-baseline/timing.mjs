import { median, range, trialsByRelease } from "../coding-agent-benchmark-suite.mjs";
export { roundOrder } from "../coding-agent-benchmark-suite.mjs";

function latency(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return { p50Ms: median(sorted), p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

export const quarterSize = promptCount => Math.ceil(promptCount / 4);

// Calculate statistics outside the timed workload. Keep the original prompt order for replay/analysis.
export function summarizeTiming({ elapsedMs, promptMs }, turns) {
  if (!(elapsedMs > 0) || !Number.isFinite(elapsedMs) || !promptMs.length ||
      !promptMs.every(ms => Number.isFinite(ms) && ms >= 0)) throw new Error("Invalid RPC timings");
  const quarter = quarterSize(promptMs.length);
  return {
    elapsedMs, turnsPerSecond: turns * 1000 / elapsedMs,
    prompt: latency(promptMs), firstQuarter: latency(promptMs.slice(0, quarter)), lastQuarter: latency(promptMs.slice(-quarter)),
  };
}

export function comparisonReport(releases, trials) {
  const sessions = [
    `| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs ${releases[0]} | Median turns/s |`,
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  const latencies = [
    "| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  const seconds = ms => (ms / 1000).toFixed(3);
  let baseline;
  for (const { release, started, completed } of trialsByRelease(releases, trials)) {
    const time = range(completed.map(t => t.elapsedMs));
    if (release === releases[0]) baseline = time?.median;
    const change = time && baseline > 0 ? `${((time.median / baseline - 1) * 100).toFixed(1)}%` : "—";
    const med = (field, digits) => range(completed.map(field))?.median.toFixed(digits) ?? "—";
    const spread = time ? `${seconds(time.min)}–${seconds(time.max)}` : "—";
    sessions.push(`| ${release} | ${completed.length}/${started} | ${time ? seconds(time.median) : "—"} | ${spread} | ${change} | ${med(t => t.turnsPerSecond, 1)} |`);
    const cells = ["prompt", "firstQuarter", "lastQuarter"].flatMap(window =>
      ["p50Ms", "p95Ms"].map(key => med(t => t[window]?.[key], 2)));
    latencies.push(`| ${release} | ${cells.join(" | ")} |`);
  }
  return [...sessions, "", ...latencies, ""].join("\n");
}
