import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadScenario, root } from "./coding-agent-benchmark.mjs";
import { comparisonReport, roundOrder, summarizeTiming } from "./coding-agent-timing.mjs";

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
  const run = ms => summarizeTiming({ promptMs: [ms], elapsedMs: ms }, 2);
  const report = comparisonReport({ name: "test", promptCount: 1, toolCallsPerPrompt: 1 },
    new Map([["v1", [run(1000), run(2000), run(11000)]], ["v2", [run(1500)]]]));
  assert.match(report, /v1 \| 3 \| 2\.000 \| 1\.000–11\.000 \| 0\.0%/);
  assert.match(report, /v2 \| 1 \| 1\.500 \| 1\.500–1\.500 \| -25\.0%/);
});

test("timing CLI rejects profiling options and invalid trial counts", () => {
  for (const [args, message] of [[["--trace-gc"], /Unknown option/], [["--snapshots", "end"], /Unknown option/],
    [["--runs", "0"], /positive integer/]]) {
    const result = spawnSync(process.execPath, [join(root, "scripts/benchmark-coding-agent-timing.mjs"), ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});

const built = existsSync(join(root, "vendor/pi/packages/coding-agent/dist/cli.js"));
test("timing and memory drivers complete the same compacting workload with separate artifacts", { skip: !built }, t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-timing-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = loadScenario(join(root, "scenarios/tool-results-auto-compaction.yaml"));
  delete scenario.piVersions; // Only use the built checkout. Never fetch/build releases in tests.
  scenario.promptCount = 60;
  const path = join(dir, "smoke.yaml");
  writeFileSync(path, JSON.stringify(scenario));
  const readJson = path => JSON.parse(readFileSync(path, "utf8"));
  const launch = (mode, ...args) => execFileSync(process.execPath, [join(root, `scripts/benchmark-coding-agent-${mode}.mjs`),
    "--scenario", path, "--out-dir", join(dir, mode), ...args], { timeout: 30_000 });
  launch("timing", "--runs", "2");
  const suite = join(dir, "timing/smoke");
  const version = readdirSync(suite).find(name => name.startsWith("v"));
  assert.ok(existsSync(join(suite, "summary.md")));
  for (const run of ["run-1", "run-2"]) {
    const trial = join(suite, version, run);
    assert.deepEqual(readdirSync(trial).sort(), ["manifest.json", "timings.json"]);
    const m = readJson(join(trial, "manifest.json"));
    assert.equal(m.success, true);
    assert.equal(m.measurement, "timing");
    assert.equal(m.rpcClientRevision, m.piRevision);
    assert.equal(m.gcTrace, undefined);
    assert.deepEqual(m.snapshots, []);
    assert.deepEqual(m.counts, { prompts: 60, turns: 120, toolCalls: 60, compactions: 1 });
    const timing = readJson(join(trial, "timings.json"));
    assert.equal(timing.promptMs.length, 60);
    assert.ok(timing.elapsedMs >= timing.promptMs.reduce((a, b) => a + b, 0));
    assert.deepEqual(m.timing, summarizeTiming(timing, 120));
  }
  launch("memory", "--trace-gc");
  const memory = join(dir, "memory", version);
  const m = readJson(join(memory, "manifest.json"));
  assert.equal(m.success, true);
  assert.equal(m.counts.compactions, 1);
  assert.equal(m.counts.summaryRequests, 2);
  assert.equal(m.counts.providerRequests, 122);
  const records = readFileSync(join(memory, "checkpoints.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(records.filter(r => r.event === "turn_end").length, 120);
  assert.equal(records.find(r => r.event === "compaction_end").summaryRequests, 2);
  assert.ok(existsSync(join(memory, "memory.html")));
  assert.ok(!existsSync(join(memory, "timings.json")));
});
