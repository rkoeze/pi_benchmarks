import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadScenario, root, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { comparisonReport, roundOrder, summarizeTiming } from "./timing.mjs";

const timingRunner = join(import.meta.dirname, "run.mjs");
const memoryRunner = join(root, "scripts/tool-results-auto-compaction/run.mjs");

test("latency uses prompt order for quarters and wall time, not summed latency, for throughput", () => {
  const promptMs = [20, 10, 12, 14, 16, 18, 24, 22];
  const stats = summarizeTiming({ promptMs, elapsedMs: 160 }, 16);
  assert.deepEqual(stats, {
    elapsedMs: 160, turnsPerSecond: 100, prompt: { p50Ms: 17, p95Ms: 24 },
    firstQuarter: { p50Ms: 15, p95Ms: 20 }, lastQuarter: { p50Ms: 23, p95Ms: 24 },
  });
  assert.deepEqual(promptMs, [20, 10, 12, 14, 16, 18, 24, 22]);
  assert.throws(() => summarizeTiming({ promptMs: [], elapsedMs: 100 }, 0), /Invalid/);
  assert.deepEqual(summarizeTiming({ promptMs: [2], elapsedMs: 2 }, 1).lastQuarter, { p50Ms: 2, p95Ms: 2 });
});

test("rotates versions and reports median session time, spread and change against the first version", () => {
  const targets = ["v1", "v2", "v3"];
  assert.deepEqual([0, 1, 2, 3].map(i => roundOrder(targets, i)), [targets, ["v2", "v3", "v1"], ["v3", "v1", "v2"], targets]);
  const run = (piVersion, ms, outcome = "completed") => ({
    piVersion, outcome, ...summarizeTiming({ promptMs: [ms], elapsedMs: ms }, 2),
  });
  const trials = [run("v2", 1500), run("v1", 1000), run("v1", 2000), run("v1", 11000), run("v2", 9000, "failed")];
  const report = comparisonReport(targets, trials);
  assert.equal(comparisonReport(targets, trials.toReversed()), report);
  assert.ok(report.includes("| v1 | 3/3 | 2.000 | 1.000–11.000 | 0.0% |"));
  assert.ok(report.includes("| v2 | 1/2 | 1.500 | 1.500–1.500 | -25.0% |"));
  assert.ok(report.includes("| v3 | 0/0 | — | — | — | — |"));
  // No timings for the configured baseline: don't silently switch the comparison to another release.
  assert.ok(comparisonReport(["v3", "v1", "v2"], trials).includes("| v1 | 3/3 | 2.000 | 1.000–11.000 | — |"));
});

test("timing CLI rejects profiling options and invalid trial counts", () => {
  for (const [args, message] of [[["--trace-gc"], /Unknown option/], [["--post-gc-every", "4"], /Unknown option/], [["--snapshots", "end"], /Unknown option/],
    [["--runs", "0"], /positive integer/]]) {
    const result = spawnSync(process.execPath, [timingRunner, ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

test("result names stay within the results root", () => {
  assert.equal(scenarioResultsDir({ name: "custom" }), join(root, "benchmark_results/custom"));
  for (const name of ["", ".", "..", "../escape", "two/levels"]) {
    assert.throws(() => scenarioResultsDir({ name }), /scenario.name/);
  }
});

function launch(runner, scenarioPath, outDir, ...args) {
  execFileSync(process.execPath, [runner,
    "--scenario", scenarioPath, "--out-dir", outDir, ...args], { timeout: 30_000 });
}

const built = existsSync(join(root, "vendor/pi/packages/coding-agent/dist/cli.js"));
test("the RPC text scenario controls repetitions without tools or compactions", { skip: !built }, t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-text-timing-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filename = "rpc-text-baseline.yaml";
  const scenario = loadScenario(join(root, "scenarios", filename));
  delete scenario.piVersions; // Exercise the fixture without building or fetching any tags.
  scenario.runs = 2;
  const path = join(dir, filename);
  writeFileSync(path, JSON.stringify(scenario));
  launch(timingRunner, path, dir);
  const suite = join(dir, "rpc-text-baseline/timing");
  const version = readdirSync(suite).find(name => name.startsWith("v"));
  const trials = readdirSync(join(suite, version)).sort();
  assert.deepEqual(trials, ["run-1", "run-2"]);
  const records = trials.map(trial => {
    const manifest = JSON.parse(readFileSync(join(suite, version, trial, "manifest.json"), "utf8"));
    assert.equal(manifest.success, true);
    assert.deepEqual(manifest.counts, { prompts: scenario.promptCount, turns: scenario.promptCount, toolCalls: 0, compactions: 0 });
    return { piVersion: version, outcome: "completed", ...manifest.timing };
  });
  assert.equal(readFileSync(join(suite, "summary.md"), "utf8"), comparisonReport([version], records));
  launch(timingRunner, path, dir, "--runs", "1");
  assert.ok(existsSync(join(dir, "rpc-text-baseline/timing-run-2/summary.md")));
});

test("timing and memory drivers complete the same compacting workload with separate artifacts", { skip: !built }, t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-timing-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = loadScenario(join(root, "scenarios/tool-results-auto-compaction.yaml"));
  delete scenario.measurement; // Untyped custom workloads can still be used with either driver.
  delete scenario.piVersions; // Only use the built checkout. Never fetch/build releases in tests.
  scenario.promptCount = 60;
  scenario.runs = 1; // An explicit --runs still takes precedence.
  const path = join(dir, "smoke.yaml");
  writeFileSync(path, JSON.stringify(scenario));
  const readJson = path => JSON.parse(readFileSync(path, "utf8"));
  // Both runners use the YAML name, not the smoke.yaml filename or the runner's own directory.
  launch(timingRunner, path, dir, "--runs", "2");
  const suite = join(dir, "tool-results-auto-compaction/timing");
  const version = readdirSync(suite).find(name => name.startsWith("v"));
  assert.ok(existsSync(join(suite, "summary.md")));
  for (const run of ["run-1", "run-2"]) {
    const trial = join(suite, version, run);
    assert.deepEqual(readdirSync(trial).sort(), ["manifest.json", "timings.json"]);
    const m = readJson(join(trial, "manifest.json"));
    assert.equal(m.success, true);
    assert.equal(m.measurement, "timing");
    assert.ok(m.host);
    assert.equal(m.nodeExecutable, process.execPath);
    assert.equal(m.requestedModel, "faux/faux-1");
    assert.equal(m.rpcClientRevision, m.piRevision);
    assert.equal(m.gcTrace, undefined);
    assert.deepEqual(m.snapshots, []);
    assert.deepEqual(m.counts, { prompts: 60, turns: 120, toolCalls: 60, compactions: 1 });
    const timing = readJson(join(trial, "timings.json"));
    assert.equal(timing.promptMs.length, 60);
    assert.ok(timing.elapsedMs >= timing.promptMs.reduce((a, b) => a + b, 0));
    assert.deepEqual(m.timing, summarizeTiming(timing, 120));
  }
  launch(memoryRunner, path, dir, "--trace-gc");
  const memory = join(dir, "tool-results-auto-compaction/memory", version);
  const m = readJson(join(memory, "manifest.json"));
  assert.equal(m.success, true);
  assert.equal(m.counts.compactions, 1);
  assert.equal(m.counts.summaryRequests, 2);
  assert.equal(m.counts.providerRequests, 122);
  const records = readFileSync(join(memory, "checkpoints.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(records.filter(r => r.event === "turn_end").length, 120);
  assert.equal(records.find(r => r.event === "compaction_end").summaryRequests, 2);
  assert.ok(!existsSync(join(memory, "timings.json")));
  assert.equal(m.postGcEvery, undefined);
  assert.ok(!existsSync(join(memory, "post-gc.jsonl")));
});
