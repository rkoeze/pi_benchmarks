#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { positiveInteger, roundOrder } from "../coding-agent-benchmark-suite.mjs";
import { postGcComparisonReport } from "./post-gc.mjs";

const defaultScenario = "scenarios/post-gc-heap-growth.yaml";

// Parse the --snapshots list of idle checkpoints, e.g. ready,prompt:10,end.
function parseSnapshotSelectors(value, promptCount) {
  if (value === undefined) return [];
  const selectors = value.split(",");
  check(new Set(selectors).size === selectors.length, "Duplicate snapshot selector");
  for (const selector of selectors) {
    check(/^(ready|end|prompt:[1-9]\d*|compaction:[1-9]\d*)$/.test(selector), `Invalid snapshot selector: ${selector}`);
    if (selector.includes(":")) {
      const [kind, ordinal] = selector.split(":");
      check(Number.isSafeInteger(Number(ordinal)), `Invalid snapshot ordinal: ${selector}`);
      check(kind !== "prompt" || Number(ordinal) <= promptCount, `Snapshot prompt exceeds promptCount: ${selector}`);
    }
  }
  return selectors;
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    scenario: { type: "string" }, "out-dir": { type: "string" }, snapshots: { type: "string" },
    "trace-gc": { type: "boolean" }, diagnostics: { type: "boolean" }, "post-gc-every": { type: "string" }, runs: { type: "string" },
    help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/tool-results-auto-compaction/run.mjs [--scenario <file.yaml>] [--out-dir <results-root>]\n" +
      `Default scenario: ${defaultScenario}.\n` +
      "  --post-gc-every N   Measure post-GC heap every N settled prompts and at the final prompt (overrides scenario.postGcEvery)\n" +
      "  --runs N     Fresh processes per version, in rotating order (overrides scenario.runs; default 1)\n" +
      "  --diagnostics  Add per-turn and compaction checkpoints to post-GC runs (affects heap measurements)\n" +
      "                 Enabled automatically for traces, snapshots and runs without post-GC sampling.\n" +
      "  --trace-gc   Write V8 GC trace events to gc-trace.*.json (does not itself force GC)\n" +
      "  --snapshots ready,prompt:10,compaction:1,end   Also force GC and save heap snapshots at these checkpoints\n" +
      "Set piVersions to a list of release tags and/or commit SHAs, or omit it to use the built vendor/pi checkout.\n" +
      "Runs go under <results-root>/<scenario-name>/memory/. Post-GC and multi-run suites go in comparison*/<version>/run-N/.");
    return;
  }
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const cliRuns = values.runs === undefined ? undefined : positiveInteger(Number(values.runs), "--runs");
  const cliPostGcEvery = values["post-gc-every"] === undefined ? undefined : positiveInteger(Number(values["post-gc-every"]), "--post-gc-every");
  const scenarioPath = resolve(values.scenario ?? join(root, defaultScenario));
  const scenario = loadScenario(scenarioPath, "memory");
  const postGcEvery = cliPostGcEvery ?? scenario.postGcEvery;
  positiveInteger(scenario.promptCount, "promptCount");
  const runs = cliRuns ?? positiveInteger(scenario.runs ?? 1, "scenario.runs");
  const resultsDir = join(scenarioResultsDir(scenario, values["out-dir"]), "memory");
  const snapshots = parseSnapshotSelectors(values.snapshots, scenario.promptCount);
  const traceGc = values["trace-gc"] ?? false;
  check(!traceGc || !/\$\{(?:pid|rotation)\}/.test(resultsDir), "GC trace output directory cannot contain ${pid} or ${rotation}");
  const options = { scenarioPath, scenario, snapshots, traceGc, postGcEvery, diagnostics: values.diagnostics,
    extensionPath: join(import.meta.dirname, "memory-extension.mjs") };
  const targets = piTargets(scenario);
  const suite = postGcEvery || runs > 1 ? createRunDirectory(resultsDir, "comparison") : undefined;
  const builds = mkdtempSync(join(tmpdir(), "pi-memory-builds-"));
  const ready = [];
  const trials = [];
  const failures = [];
  function failed(label, error) {
    failures.push(label);
    console.error(`${label}: ${error.message}`);
  }
  try {
    for (const target of targets) {
      const dir = createRunDirectory(suite ?? resultsDir, target.label);
      const piRoot = target.piRoot ?? join(builds, target.label);
      try {
        if (!target.piRoot) {
          console.log(`Building ${target.label} (${target.piRevision.slice(0, 9)}); see ${dir}/build.log`);
          buildRelease(piRoot, target.piVersion, target.piRevision, join(dir, "build.log"));
        }
        ready.push({ ...target, dir, piRoot });
      } catch (error) { failed(`${target.label} build`, error); }
    }
    for (let round = 0; ready.length && round < runs; round++) {
      for (const target of roundOrder(ready, round)) {
        const outDir = suite ? join(target.dir, `run-${round + 1}`) : target.dir;
        if (suite) mkdirSync(outDir);
        const label = `${target.label}, round ${round + 1}/${runs}`;
        console.log(`Benchmarking ${label} in ${outDir}`);
        try {
          const manifest = await runBenchmark({ ...target, ...options, outDir,
            rpcClientRoot: ready[0].piRoot, rpcClientRevision: ready[0].piRevision });
          if (postGcEvery) trials.push({ piVersion: target.label, outcome: "completed", ...manifest.postGc });
        } catch (error) {
          // As in the saved trial export, a manifest marks a start; a build failure does not.
          if (postGcEvery && existsSync(join(outDir, "manifest.json"))) trials.push({ piVersion: target.label, outcome: "failed" });
          failed(label, error);
        }
      }
    }
    if (postGcEvery) {
      const report = postGcComparisonReport(targets.map(t => t.label), trials);
      const path = join(suite, "summary.md");
      writeFileSync(path, report, { flag: "wx" });
      console.log(`\n${report}\n${path}`);
    }
  } finally { rmSync(builds, { recursive: true, force: true }); }
  check(failures.length === 0, `Failed benchmarks: ${failures.join("; ")}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
