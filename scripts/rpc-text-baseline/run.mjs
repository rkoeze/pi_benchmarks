#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { comparisonReport, roundOrder, summarizeTiming } from "./timing.mjs";

const defaultScenario = "scenarios/rpc-text-baseline.yaml";

function positiveRunCount(value, source) {
  check(Number.isSafeInteger(value) && value > 0, `${source} must be a positive integer`);
  return value;
}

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
  const cliRuns = values.runs === undefined ? undefined : positiveRunCount(Number(values.runs), "--runs");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario ?? join(root, defaultScenario));
  const scenario = loadScenario(scenarioPath);
  const { runs: scenarioRuns = 5 } = scenario;
  const runs = cliRuns ?? positiveRunCount(scenarioRuns, "scenario.runs");
  check(Number.isSafeInteger(scenario.promptCount) && scenario.promptCount > 0, "promptCount must be a positive integer");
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
    const groups = new Map(targets.map(target => [target.label, []]));
    for (let round = 0; round < runs; round++) {
      for (const target of roundOrder(targets, round)) {
        const outDir = join(suiteDir, target.label, `run-${round + 1}`);
        mkdirSync(outDir);
        console.log(`Timing ${target.label}, round ${round + 1}/${runs}`);
        const { timing } = await runBenchmark({ ...target, ...rpcClient, scenarioPath, scenario, outDir, measurement: "timing",
          extensionPath: join(root, "scripts/coding-agent-benchmark-fixture.mjs"), summarizeTiming });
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
