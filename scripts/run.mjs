#!/usr/bin/env node
// Select workloads here; each existing runner owns its builds, measurements and results.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { check, loadScenario, root, scenarioResultsDir } from "./coding-agent-benchmark.mjs";
import { positiveInteger } from "./coding-agent-benchmark-suite.mjs";
import { selectImageCases } from "./rpc-text-baseline/images.mjs";

const usage = `Usage: node scripts/run.mjs --list
       node scripts/run.mjs (--scenario <name|file.yaml> ... | --all) [--case <id> ...] [--runs N] [--out-dir <dir>]

Repeat --scenario to run selected scenarios in order. --all runs every scenario in scenarios/.
Repeat --case to limit image scenarios to specific cases plus their no-image control.
Use --list alone or with a selection to preview without building or running Pi.`;

function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: "string", multiple: true }, case: { type: "string", multiple: true },
    list: { type: "boolean" }, all: { type: "boolean" }, help: { type: "boolean", short: "h" },
    runs: { type: "string" }, "out-dir": { type: "string" },
  } });
  if (values.help) return console.log(usage);
  check(values.list || values.all || values.scenario, usage);
  check(!(values.all && values.scenario), "Choose --all or --scenario, not both");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const overrides = [];
  const runs = values.runs === undefined ? undefined : positiveInteger(Number(values.runs), "--runs");
  if (runs) overrides.push("--runs", values.runs);
  if (values["out-dir"]) overrides.push("--out-dir", values["out-dir"]);
  for (const id of values.case ?? []) overrides.push("--case", id);

  const dir = join(root, "scenarios");
  const files = readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.ya?ml$/.test(entry.name)).map(entry => entry.name).sort();
  const catalog = new Map(files.map(file => [basename(file, extname(file)), join(dir, file)]));
  const names = values.scenario ?? [...catalog.keys()];
  const seen = new Set();
  // Validate the whole selection before starting the first potentially expensive build.
  const jobs = names.map(name => {
    const path = catalog.get(name) ?? (/\.ya?ml$/.test(name) ? resolve(name) : undefined);
    check(path, `Unknown scenario '${name}'. Use --list to see available scenarios.`);
    const scenario = selectImageCases(loadScenario(path), values.case);
    check(["timing", "memory"].includes(scenario.measurement), `${path}: declare measurement: timing or memory`);
    scenarioResultsDir(scenario);
    positiveInteger(scenario.promptCount, `${path}: promptCount`);
    if (!runs && scenario.runs !== undefined) positiveInteger(scenario.runs, `${path}: runs`);
    check(!seen.has(scenario.name), `Duplicate scenario '${scenario.name}'`);
    seen.add(scenario.name);
    const runner = scenario.measurement === "memory" ? "tool-results-auto-compaction" : "rpc-text-baseline";
    return { path, scenario, runner: join(import.meta.dirname, runner, "run.mjs") };
  });

  for (const { path, scenario, runner } of jobs) {
    if (values.list) {
      const repetitions = runs ?? scenario.runs ?? (scenario.measurement === "memory" ? 1 : 5);
      const sessions = repetitions * (scenario.piVersions?.length ?? 1) * (scenario.imageInputs?.cases.length ?? 1);
      console.log(`${scenario.name}: ${sessions} session${sessions === 1 ? "" : "s"} × ${scenario.promptCount} prompt${scenario.promptCount === 1 ? "" : "s"}`);
      if (scenario.description) console.log(`  ${scenario.description}`);
      if (scenario.imageInputs) console.log(`  Cases: ${scenario.imageInputs.cases.map(c => c.id).join(", ")}`);
      continue;
    }
    console.log(`Running ${scenario.name}`);
    const child = spawnSync(process.execPath, [runner, "--scenario", path, ...overrides], { stdio: "inherit" });
    if (child.error) throw child.error;
    if (child.status !== 0) {
      process.exitCode = child.status ?? 1;
      return;
    }
  }
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
