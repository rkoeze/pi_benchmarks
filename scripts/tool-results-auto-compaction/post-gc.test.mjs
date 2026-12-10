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
  const groups = new Map([["v1", scores], ["v2", scores.slice(0, 2)], ["v3", []]]);
  const report = postGcComparisonReport({ ...settings, runs: 5, snapshots: [] }, groups);
  assert.match(report, /v1 \| 3\/5 \| 8\.000 \| -4\.000–20\.000 \| 83\.000/);
  assert.match(report, /v2 \| 2\/5 \| 2\.000 \| -4\.000–8\.000 \| 78\.500/);
  assert.match(report, /v3 \| 0\/5 \| — \| — \| —/);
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
  assert.match(readFileSync(join(suite, "summary.md"), "utf8"), /\| 2\/2 \|/);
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
    assert.ok(!existsSync(join(trial, "memory.svg")));
    assert.ok(!existsSync(join(trial, "memory.html")));
    execFileSync(process.execPath, [join(import.meta.dirname, "plot-memory.mjs"), trial]);
    const svg = read("memory.svg");
    assert.ok(read("memory.html").includes(svg));
    assert.match(svg, /Forced GC for post-GC sampling affects peaks and GC timing/);
    const panel = svg.split('<g id="post-gc">')[1];
    assert.match(panel, /Completed prompts/);
    assert.match(panel, /MiB per 1,000 prompts · Final post-GC heap:/);
    for (const r of rows) assert.ok(panel.includes(`<title>Prompt ${r.prompt} · turn ${r.turn}`));
    for (const c of compactions) assert.ok(panel.includes(`<title>Compaction ${c.compaction} · prompt ${c.prompt}</title>`));
  }
  assert.equal(ids.size, 2);
  execFileSync(process.execPath, [...args, "--runs", "1", "--post-gc-every", "6"], { timeout: 30_000 });
  const override = join(suite + "-run-2", version, "run-1", "manifest.json");
  assert.equal(JSON.parse(readFileSync(override, "utf8")).postGcEvery, 6);
});

test("lost or duplicated rows invalidate an otherwise finished run, not just its plot", { skip: !built }, async t => {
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
