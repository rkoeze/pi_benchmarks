#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark } from "./coding-agent-benchmark.mjs";
import { comparisonReport, roundOrder } from "./coding-agent-timing.mjs";

async function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: "string" }, "out-dir": { type: "string" }, runs: { type: "string", default: "5" },
    help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/benchmark-coding-agent-timing.mjs [--scenario <file.yaml>] [--runs N] [--out-dir <parent>]\n" +
      "Time Pi RPC prompts without heap instrumentation. Defaults: tool-results-auto-compaction.yaml,\n" +
      "5 fresh sessions per version, results under benchmark_results/timing/.");
    return;
  }
  const runs = Number(values.runs);
  check(Number.isSafeInteger(runs) && runs >= 1, "--runs must be a positive integer");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario ?? join(root, "scenarios/tool-results-auto-compaction.yaml"));
  const scenario = loadScenario(scenarioPath);
  check(Number.isSafeInteger(scenario.promptCount) && scenario.promptCount > 0, "promptCount must be a positive integer");
  const targets = piTargets(scenario);
  const resultsDir = resolve(values["out-dir"] ?? join(root, "benchmark_results/timing"));
  const suiteDir = createRunDirectory(resultsDir, basename(scenarioPath, extname(scenarioPath)));
  const builds = mkdtempSync(join(tmpdir(), "pi-timing-builds-"));
  try {
    // Finish all builds before taking measurements; reuse the builds, never the Pi process/session.
    for (const target of targets) {
      const dir = join(suiteDir, target.label);
      mkdirSync(dir);
      if (!target.piRoot) {
        console.log(`Building ${target.label} (${target.piRevision.slice(0, 9)}); see ${dir}/build.log`);
        target.piRoot = join(builds, target.label);
        buildRelease(target.piRoot, target.piVersion, target.piRevision, join(dir, "build.log"));
      }
    }
    // Keep driver-side JSONL framing fixed even if the implementation changed between Pi tags.
    const rpcClient = { rpcClientRoot: targets[0].piRoot, rpcClientRevision: targets[0].piRevision };
    const groups = new Map(targets.map(target => [target.label, []]));
    for (let round = 0; round < runs; round++) {
      for (const target of roundOrder(targets, round)) {
        const outDir = join(suiteDir, target.label, `run-${round + 1}`);
        mkdirSync(outDir);
        console.log(`Timing ${target.label}, round ${round + 1}/${runs}`);
        const { timing } = await runBenchmark({ ...target, ...rpcClient, scenarioPath, scenario, outDir, measurement: "timing" });
        groups.get(target.label).push(timing);
      }
    }
    const report = comparisonReport(scenario, groups);
    const path = join(suiteDir, "summary.md");
    writeFileSync(path, report, { flag: "wx" });
    console.log(`\n${report}\n${path}`);
  } finally { rmSync(builds, { recursive: true, force: true }); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
