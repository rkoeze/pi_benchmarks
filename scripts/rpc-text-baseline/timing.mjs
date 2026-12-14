import { isDeepStrictEqual } from "node:util";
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

function controlMedians(releases, trials, metric) {
  return new Map(trialsByRelease(releases, trials).map(({ release, completed }) =>
    [release, range(completed.map(metric))?.median]));
}

function difference(value, reference, scale = 1) {
  return value == null || reference == null ? "—" : ((value - reference) / scale).toFixed(3);
}

export function comparisonReport(releases, trials, controlTrials, display = String) {
  const controls = controlTrials && controlMedians(releases, controlTrials, t => t.elapsedMs);
  const sessions = [
    `| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs ${display(releases[0])} | Median turns/s |` +
      (controls ? " Δ vs no image (s) |" : ""),
    "| --- | ---: | ---: | ---: | ---: | ---: |" + (controls ? " ---: |" : ""),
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
    const delta = controls ? ` ${difference(time?.median, controls.get(release), 1000)} |` : "";
    sessions.push(`| ${display(release)} | ${completed.length}/${started} | ${time ? seconds(time.median) : "—"} | ${spread} | ${change} | ${med(t => t.turnsPerSecond, 1)} |${delta}`);
    const cells = ["prompt", "firstQuarter", "lastQuarter"].flatMap(window =>
      ["p50Ms", "p95Ms"].map(key => med(t => t[window]?.[key], 2)));
    latencies.push(`| ${display(release)} | ${cells.join(" | ")} |`);
  }
  return [...sessions, "", ...latencies, ""].join("\n");
}

export function peakRssReport(releases, trials, controlTrials = [], display = String) {
  const settled = t => t.peakRssKiB.settled / 1024;
  const controls = controlMedians(releases, controlTrials, settled);
  const rows = [
    `| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs ${display(releases[0])} (MiB) | Δ vs no image (MiB) |`,
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  let baseline;
  for (const { release, started, completed } of trialsByRelease(releases, trials)) {
    const ready = range(completed.map(t => t.peakRssKiB.ready / 1024));
    const peak = range(completed.map(settled));
    if (release === releases[0]) baseline = peak?.median;
    const spread = peak ? `${peak.min.toFixed(3)}–${peak.max.toFixed(3)}` : "—";
    rows.push(`| ${display(release)} | ${completed.length}/${started} | ${ready?.median.toFixed(3) ?? "—"} | ${peak?.median.toFixed(3) ?? "—"} | ` +
      `${spread} | ${difference(peak?.median, baseline)} | ${difference(peak?.median, controls.get(release))} |`);
  }
  return [...rows, ""].join("\n");
}

// Select the control from the same scenario and environment, independent of batch ordering.
export function imageTables(data, releases, datasets, display) {
  const { workload } = data.settings;
  const controls = datasets.filter(({ settings: { workload: w } }) => w.name === workload.name && w.imageCase?.control);
  const [control] = controls;
  if (control) {
    const withoutImage = ({ workload: { imageCase, ...workload }, ...settings }) => ({ ...settings, workload });
    if (controls.length > 1 || !isDeepStrictEqual(withoutImage(control.settings), withoutImage(data.settings))) {
      throw new Error(`${data.panel}: incompatible no-image control`);
    }
  }
  const report = workload.peakRss ? peakRssReport : comparisonReport;
  return report(releases, data.trials, control?.trials ?? [], display);
}

export function imageSummary(data, releases, datasets) {
  const { name, label, imageCase } = data.settings.workload;
  return `## ${label ?? name}\n\n### ${imageCase.label}\n\n${imageTables(data, releases, datasets)}`;
}
