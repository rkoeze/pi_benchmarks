// Validate and score the samples outside the measured process, before accepting a run.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { positiveInteger, range, trialsByRelease } from "../coding-agent-benchmark-suite.mjs";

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

export function postGcComparisonReport(releases, trials) {
  const lines = [
    "| Pi | Completed / started | Median growth (MiB/1,000 prompts) | Min–max growth (MiB/1,000 prompts) | Median final heap (MiB) |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const { release, started, completed } of trialsByRelease(releases, trials)) {
    const growth = range(completed.map(t => t.growthMiBPer1000Prompts));
    const heap = range(completed.map(t => t.finalMiB));
    const spread = growth ? `${growth.min.toFixed(3)}–${growth.max.toFixed(3)}` : "—";
    lines.push(`| ${release} | ${completed.length}/${started} | ${growth?.median.toFixed(3) ?? "—"} | ${spread} | ${heap?.median.toFixed(3) ?? "—"} |`);
  }
  return [...lines, ""].join("\n");
}
