import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadScenario, piTargets, root, runBenchmark } from "../coding-agent-benchmark.mjs";
import { postGcComparisonReport, scorePostGc } from "./post-gc.mjs";

const MiB = 2 ** 20;
const settings = { postGcEvery: 250, scenario: { name: "test", promptCount: 2000, toolCallsPerPrompt: 1, seed: 42 }, counts: { compactions: 0 } };
const row = (prompt, mib) => ({ prompt, turn: prompt * 2, compactions: 0, heapBytes: mib * MiB });
const samples = (start, end) => [250, 500, 750, 1000, 1250, 1500, 1750, 2000].map((prompt, i) => row(prompt, i === 0 ? start : end));
const runner = join(import.meta.dirname, "run.mjs");

test("uses the warm and final post-GC samples, not the raw finish or a fit to the intermediate points", () => {
  assert.deepEqual(scorePostGc(samples(60, 74), settings), {
    baselinePrompt: 250, baselineMiB: 60, finalPrompt: 2000, finalMiB: 74, growthMiBPer1000Prompts: 8,
  });
  for (const every of [2000, 3000]) {
    const score = scorePostGc([row(2000, 74)], { ...settings, postGcEvery: every });
    assert.equal(score.growthMiBPer1000Prompts, null); // No distinct baseline.
    assert.equal(score.finalMiB, 74);
  }
});

test("rejects missing, duplicate, unexpected and miscounted checkpoints", () => {
  const good = samples(60, 74);
  for (const bad of [good.slice(0, -1), [...good, good.at(-1)], good.with(2, good[1]), good.with(2, row(749, 60)),
    good.with(2, { ...good[2], turn: 0 }), good.with(2, { ...good[2], heapBytes: null }),
    good.with(2, { ...good[2], compactions: 1 }), good.with(-1, { ...good.at(-1), compactions: 1 })]) {
    assert.throws(() => scorePostGc(bad, settings), /post-GC/);
  }
});

test("aggregates only successful run scores (not differences of median heaps)", () => {
  const scores = [[60, 74], [90, 83], [100, 135]].map(([start, end]) => scorePostGc(samples(start, end), settings));
  const releases = ["v1", "v2", "v3"];
  const trials = [scores, scores.slice(0, 2), []].flatMap((completed, i) => [
    ...completed.map(score => ({ piVersion: releases[i], outcome: "completed", ...score })),
    { piVersion: releases[i], outcome: "failed", ...scores[0] },
  ]);
  const report = postGcComparisonReport(releases, trials);
  assert.equal(postGcComparisonReport(releases, trials.toReversed()), report);
  assert.ok(report.includes("| v1 | 3/4 | 8.000 | -4.000–20.000 | 83.000 |"));
  assert.ok(report.includes("| v2 | 2/3 | 2.000 | -4.000–8.000 | 78.500 |"));
  assert.ok(report.includes("| v3 | 0/1 | — | — | — |"));
});

test("CLI requires positive integer intervals and run counts", () => {
  for (const flag of ["--post-gc-every", "--runs"]) {
    for (const n of ["0", "1.5"]) {
      const result = spawnSync(process.execPath, [runner, flag, n], { encoding: "utf8" });
      assert.equal(result.status, 1);
      assert.match(result.stderr, new RegExp(`${flag} must be a positive integer`));
    }
  }
});

const built = existsSync(join(root, "vendor/pi/packages/coding-agent/dist/cli.js"));
test("samples only settled prompts 4, 8 and 11 in fresh processes without adding workload events", { skip: !built }, t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-post-gc-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenario = loadScenario(join(root, "scenarios/post-gc-heap-growth.yaml"));
  delete scenario.piVersions;
  scenario.promptCount = 11;
  scenario.runs = 2;
  scenario.postGcEvery = 4;
  scenario.tools.fixture_read.result.bytes = 65536; // Get an actual compaction in this short fixture.
  const path = join(dir, "fixture.yaml");
  writeFileSync(path, JSON.stringify(scenario));
  const args = [runner, "--scenario", path, "--out-dir", dir];
  execFileSync(process.execPath, [...args, "--trace-gc"], { timeout: 30_000 });
  const suite = join(dir, scenario.name, "memory/comparison");
  const trials = [];
  const version = readdirSync(suite).find(name => name.startsWith("v"));
  const ids = new Set();
  for (const run of ["run-1", "run-2"]) {
    const trial = join(suite, version, run);
    const read = file => readFileSync(join(trial, file), "utf8");
    const jsonl = file => read(file).trimEnd().split("\n").map(line => JSON.parse(line));
    const manifest = JSON.parse(read("manifest.json"));
    ids.add(manifest.sessionId);
    assert.equal(manifest.success, true);
    assert.equal(manifest.postGcEvery, 4);
    assert.equal(manifest.diagnostics, true); // GC traces need the per-turn timeline.
    const { prompts, turns, toolCalls, conversationRequests, snapshots } = manifest.counts;
    assert.deepEqual({ prompts, turns, toolCalls, conversationRequests, snapshots }, { prompts: 11, turns: 22, toolCalls: 11, conversationRequests: 22, snapshots: 0 });
    const records = jsonl("checkpoints.jsonl");
    assert.equal(records.at(-1).event, "finished");
    assert.equal(records.at(-1).prompt, 11);
    const compactions = records.filter(r => r.event === "compaction_end" && r.outcome === "success");
    assert.ok(compactions.length > 0);
    const rows = jsonl("post-gc.jsonl");
    assert.deepEqual(rows.map(r => r.prompt), [4, 8, 11]);
    assert.deepEqual(rows.map(r => r.turn), [8, 16, 22]);
    assert.deepEqual(rows.map(r => r.compactions), rows.map(r => compactions.filter(c => c.prompt <= r.prompt).length));
    assert.deepEqual(manifest.postGc, scorePostGc(rows, manifest));
    trials.push({ piVersion: version, outcome: "completed", ...manifest.postGc });
    assert.ok(manifest.gcTrace.files.length > 0);
    for (const file of manifest.gcTrace.files) assert.ok(existsSync(join(trial, file)));
  }
  assert.equal(ids.size, 2);
  assert.equal(readFileSync(join(suite, "summary.md"), "utf8"), postGcComparisonReport([version], trials));
  execFileSync(process.execPath, [...args, "--runs", "1", "--post-gc-every", "6"], { timeout: 30_000 });
  const lean = join(suite + "-run-2", version, "run-1");
  const manifest = JSON.parse(readFileSync(join(lean, "manifest.json"), "utf8"));
  assert.equal(manifest.postGcEvery, 6);
  assert.equal(manifest.diagnostics, false);
  assert.deepEqual(readdirSync(lean).sort(), ["manifest.json", "post-gc.jsonl"]);
  const rows = readFileSync(join(lean, "post-gc.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(rows.map(r => [r.prompt, r.turn]), [[6, 12], [11, 22]]);
  assert.ok(rows.at(-1).compactions > 0);
  assert.equal(rows.at(-1).compactions, manifest.counts.compactions);
  assert.equal(manifest.counts.conversationRequests, 22);
  assert.deepEqual(manifest.postGc, scorePostGc(rows, manifest));

  execFileSync(process.execPath, [...args, "--runs", "1", "--diagnostics"], { timeout: 30_000 });
  const diagnostic = join(suite + "-run-3", version, "run-1");
  assert.equal(JSON.parse(readFileSync(join(diagnostic, "manifest.json"), "utf8")).diagnostics, true);
  const records = readFileSync(join(diagnostic, "checkpoints.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse);
  assert.equal(records.filter(r => r.event === "turn_end").length, 22);
});

test("post-GC runs count RPC events without child workload hooks or trusting worker totals", { skip: !built }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-sampler-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenarioPath = join(root, "scenarios/post-gc-heap-growth.yaml");
  const scenario = loadScenario(scenarioPath);
  delete scenario.piVersions;
  scenario.promptCount = 3;
  scenario.toolCallsPerPrompt = 2;
  const [target] = piTargets(scenario);
  const extensionPath = join(dir, "sampler.mjs");
  writeFileSync(extensionPath, `
    import memory from ${JSON.stringify(join(import.meta.dirname, "memory-extension.mjs"))};
    import { readFileSync, writeFileSync } from "node:fs";
    export default async pi => {
      await memory({ ...pi, on(name, handler) {
        if (["turn_end", "tool_execution_end", "agent_settled", "session_before_compact"].includes(name)) {
          throw new Error("Unexpected workload observer: " + name);
        }
        pi.on(name, handler);
      } });
      pi.on("session_shutdown", () => {
        const path = process.env.PI_MEMORY_BENCHMARK_STATE;
        const state = JSON.parse(readFileSync(path, "utf8"));
        Object.assign(state.counts, { prompts: 0, turns: 0, toolCalls: 0, compactions: 99 });
        writeFileSync(path, JSON.stringify(state));
      });
    };`);
  const manifest = await runBenchmark({ ...target, scenarioPath, scenario, outDir: dir, postGcEvery: 2, extensionPath });
  const { prompts, turns, toolCalls, compactions, providerRequests } = manifest.counts;
  assert.deepEqual({ prompts, turns, toolCalls, compactions, providerRequests },
    { prompts: 3, turns: 9, toolCalls: 6, compactions: 0, providerRequests: 9 });
  const samples = readFileSync(join(dir, "post-gc.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(samples.map(r => [r.prompt, r.turn, r.compactions]), [[2, 6, 0], [3, 9, 0]]);
});

test("a tool error reported over RPC invalidates a sampler-only run", { skip: !built }, async t => {
  const outDir = mkdtempSync(join(tmpdir(), "pi-failed-tool-"));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  const scenarioPath = join(root, "scenarios/post-gc-heap-growth.yaml");
  const scenario = loadScenario(scenarioPath);
  delete scenario.piVersions;
  scenario.promptCount = 1;
  scenario.tools.fixture_read.stringArgs = ["missing_arg"]; // The fixture sends only `path`.
  const [target] = piTargets(scenario);
  const extensionPath = join(import.meta.dirname, "memory-extension.mjs");
  await assert.rejects(runBenchmark({ ...target, scenarioPath, scenario, outDir, postGcEvery: 1, extensionPath }), /Tool fixture_read failed/);
  const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
  assert.equal(manifest.success, false);
  assert.equal(manifest.postGc, undefined);
});

test("lost or duplicated rows invalidate an otherwise finished run", { skip: !built }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-invalid-post-gc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scenarioPath = join(dir, "one-prompt.yaml");
  const scenario = loadScenario(join(root, "scenarios/post-gc-heap-growth.yaml"));
  delete scenario.piVersions;
  scenario.promptCount = 1;
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const [target] = piTargets(scenario);
  for (const copies of [0, 2]) {
    const outDir = join(dir, `copies-${copies}`);
    mkdirSync(outDir);
    const extensionPath = join(outDir, "damage-sample.mjs");
    writeFileSync(extensionPath, `
      import memory from ${JSON.stringify(join(import.meta.dirname, "memory-extension.mjs"))};
      import { readFileSync, writeFileSync } from "node:fs";
      export default async pi => {
        await memory(pi);
        pi.on("session_shutdown", () => {
          const path = ${JSON.stringify(join(outDir, "post-gc.jsonl"))};
          writeFileSync(path, readFileSync(path, "utf8").repeat(${copies}));
        });
      };`);
    await assert.rejects(runBenchmark({ ...target, scenarioPath, scenario, outDir, postGcEvery: 1, extensionPath }),
      new RegExp(`Expected 1 post-GC checkpoints, got ${copies}`));
    const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
    assert.equal(manifest.finished, true);
    assert.equal(manifest.success, false);
    assert.equal(manifest.postGc, undefined);
  }
});
