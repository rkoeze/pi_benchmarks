#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark } from "./coding-agent-benchmark.mjs";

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
    "trace-gc": { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/benchmark-coding-agent-memory.mjs --scenario <file.yaml> [--out-dir <directory>]\n" +
      "  --trace-gc   Write V8 GC trace events to gc-trace.*.json without forcing GC\n" +
      "  --snapshots ready,prompt:10,compaction:1,end   Also force GC and save heap snapshots at these checkpoints\n" +
      "Set piVersions to a list of release tags, or omit it to use the built vendor/pi checkout.\n" +
      "Runs go in version-named folders under benchmark_results/ by default.");
    return;
  }
  check(values.scenario, "--scenario is required");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario);
  const scenario = loadScenario(scenarioPath);
  const resultsDir = values["out-dir"] === undefined ? join(root, "benchmark_results") : resolve(values["out-dir"]);
  const snapshots = parseSnapshotSelectors(values.snapshots, scenario.promptCount);
  const traceGc = values["trace-gc"] ?? false;
  check(!traceGc || !/\$\{(?:pid|rotation)\}/.test(resultsDir), "GC trace output directory cannot contain ${pid} or ${rotation}");
  const options = { scenarioPath, scenario, snapshots, traceGc };
  const failures = [];
  for (const { label, piVersion, piRevision, piRoot: checkout } of piTargets(scenario)) {
    const outDir = createRunDirectory(resultsDir, label);
    const piRoot = checkout ?? mkdtempSync(join(tmpdir(), "pi-benchmark-build-"));
    console.log(`Benchmarking ${label} (${piRevision.slice(0, 9)}) in ${outDir}`);
    try {
      if (!checkout) buildRelease(piRoot, piVersion, piRevision, join(outDir, "build.log"));
      await runBenchmark({ ...options, piRoot, piVersion, piRevision, outDir });
    } catch (error) {
      failures.push(label);
      console.error(`${label}: ${error.message}`);
    } finally { if (!checkout) rmSync(piRoot, { recursive: true, force: true }); }
  }
  check(failures.length === 0, `Failed Pi versions: ${failures.join(", ")}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
