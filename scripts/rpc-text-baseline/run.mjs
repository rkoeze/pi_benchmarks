#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { positiveInteger, roundOrder } from "../coding-agent-benchmark-suite.mjs";
import { comparisonReport, summarizeTiming } from "./timing.mjs";

const defaultScenario = "scenarios/rpc-text-baseline.yaml";

async function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: "string" }, "out-dir": { type: "string" }, runs: { type: "string" },
    help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/rpc-text-baseline/run.mjs [--scenario <file.yaml>] [--runs N] [--out-dir <results-root>]\n" +
      `Default scenario: ${defaultScenario}. Results go under <results-root>/<scenario-name>/timing/.\n` +
      "--runs overrides the scenario's runs (fresh sessions per version; 5 if omitted).");
    return;
  }
  const cliRuns = values.runs === undefined ? undefined : positiveInteger(Number(values.runs), "--runs");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario ?? join(root, defaultScenario));
  const scenario = loadScenario(scenarioPath, "timing");
  const { runs: scenarioRuns = 5 } = scenario;
  const runs = cliRuns ?? positiveInteger(scenarioRuns, "scenario.runs");
  positiveInteger(scenario.promptCount, "promptCount");
  const resultsDir = scenarioResultsDir(scenario, values["out-dir"]);
  const targets = piTargets(scenario);
  const suiteDir = createRunDirectory(resultsDir, "timing");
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
    const trials = [];
    for (let round = 0; round < runs; round++) {
      for (const target of roundOrder(targets, round)) {
        const outDir = join(suiteDir, target.label, `run-${round + 1}`);
        mkdirSync(outDir);
        console.log(`Timing ${target.label}, round ${round + 1}/${runs}`);
        const { timing } = await runBenchmark({ ...target, ...rpcClient, scenarioPath, scenario, outDir, measurement: "timing",
          extensionPath: join(root, "scripts/coding-agent-benchmark-fixture.mjs"), summarizeTiming });
        trials.push({ piVersion: target.label, outcome: "completed", ...timing });
      }
    }
    const report = comparisonReport(targets.map(t => t.label), trials);
    const path = join(suiteDir, "summary.md");
    writeFileSync(path, report, { flag: "wx" });
    console.log(`\n${report}\n${path}`);
  } finally { rmSync(builds, { recursive: true, force: true }); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
