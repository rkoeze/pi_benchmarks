// Validate and score the samples outside the measured process, before accepting a run.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { median, positiveInteger } from "../coding-agent-benchmark-suite.mjs";

const MiB = 2 ** 20;

export function scorePostGc(samples, { scenario, postGcEvery, counts }) {
  const prompts = positiveInteger(scenario.promptCount, "promptCount");
  const every = positiveInteger(postGcEvery, "postGcEvery");
  const expected = Math.ceil(prompts / every);
  if (samples.length !== expected) throw new Error(`Expected ${expected} post-GC checkpoints, got ${samples.length}`);
  let compactions = 0;
  for (const [index, sample] of samples.entries()) {
    const prompt = Math.min((index + 1) * every, prompts);
    if (sample.prompt !== prompt) throw new Error(`Expected post-GC checkpoint at prompt ${prompt}, got ${sample.prompt}`);
    if (sample.turn !== prompt * (1 + scenario.toolCallsPerPrompt) || !Number.isSafeInteger(sample.heapBytes) || sample.heapBytes <= 0 ||
        !Number.isSafeInteger(sample.compactions) || sample.compactions < compactions) {
      throw new Error(`Invalid post-GC sample at prompt ${prompt}`);
    }
    compactions = sample.compactions;
  }
  if (compactions !== counts.compactions) throw new Error("Final post-GC compaction count does not match the workload");
  const baseline = samples[0], final = samples.at(-1);
  const span = final.prompt - baseline.prompt;
  return {
    baselinePrompt: baseline.prompt, baselineMiB: baseline.heapBytes / MiB,
    finalPrompt: final.prompt, finalMiB: final.heapBytes / MiB,
    growthMiBPer1000Prompts: span ? (final.heapBytes - baseline.heapBytes) / MiB * 1000 / span : null,
  };
}

export function readPostGc(dir, manifest) {
  const lines = readFileSync(join(dir, "post-gc.jsonl"), "utf8").trimEnd();
  const samples = lines ? lines.split("\n").map(line => JSON.parse(line)) : [];
  return { samples, score: scorePostGc(samples, manifest) };
}

export function postGcComparisonReport({ scenario, postGcEvery, runs, traceGc, snapshots }, groups) {
  const lines = [
    `# Pi post-GC heap growth: ${scenario.name}`, "",
    `Node ${process.version}; ${scenario.promptCount} prompts per fresh process; seed ${scenario.seed}; forced GC every ${postGcEvery} prompts and at the endpoint.`,
    `GC trace: ${traceGc ? "on" : "off"}; snapshots: ${snapshots.join(", ") || "none"}.`, "",
    `Rates are calculated within each run, from prompt ${Math.min(scenario.promptCount, postGcEvery)} to ${scenario.promptCount}, in MiB per 1,000 prompts. A single checkpoint has no rate.`, "",
    "| Pi | Successful runs | Median rate | Min–max rate | Median final heap (MiB) |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const [label, scores] of groups) {
    const rates = scores.map(s => s.growthMiBPer1000Prompts).filter(rate => rate !== null).sort((a, b) => a - b);
    const heaps = scores.map(s => s.finalMiB).sort((a, b) => a - b);
    const med = sorted => sorted.length ? median(sorted).toFixed(3) : "—";
    const range = rates.length ? `${rates[0].toFixed(3)}–${rates.at(-1).toFixed(3)}` : "—";
    lines.push(`| ${label} | ${scores.length}/${runs} | ${med(rates)} | ${range} | ${med(heaps)} |`);
  }
  return [...lines, ""].join("\n");
}
