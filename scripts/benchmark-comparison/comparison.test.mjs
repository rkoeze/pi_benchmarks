import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { collectPanel, panels, readJson, readPanel, summarizePanel } from "./trials.mjs";
import { loadScenario } from "../coding-agent-benchmark.mjs";

const root = resolve(import.meta.dirname, "../.."), reportCli = join(import.meta.dirname, "report.mjs");
const december = join(root, "benchmark_results/2026-12-10");
const read = path => readFileSync(path, "utf8");
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-comparison-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const releases = ["v1.0.0", "v1.1.0", "v1.2.0", "v1.3.0"];
const [a, b, c, d] = releases;
const suites = { "rpc-text": "text/timing", "tool-timing": "tools/timing-run-2", "post-gc": "tools/memory/comparison" };
const batch = { date: "2026-01-01", releases, sources: Object.fromEntries(panels.map(p => [p, `${suites[p]}/${a}/run-1`])) };
function fixture(dir, panel, release, round, changes = {}, suite = suites[panel]) {
  const text = panel === "rpc-text", heap = panel === "post-gc";
  const scenario = { name: text ? "text" : "tools", piVersions: releases, runs: 5, seed: 42,
    promptCount: text ? 100 : heap ? 1200 : 1001, prompt: { bytes: 32 }, finalResponse: { bytes: 256 },
    toolCallsPerPrompt: text ? 0 : 1, compaction: { enabled: !text }, toolCalls: text ? [] : [{ tool: "read" }],
    tools: text ? {} : { read: { result: { bytes: 8192 } } } };
  const manifest = { host: heap ? "heap host" : "timing host", nodeVersion: "v22.1", nodeExecutable: "/bin/node",
    rpcClientRevision: "client", piVersion: release, piRevision: `commit-${release}`, scenario, snapshots: [],
    builtins: [], success: true, counts: { compactions: text ? 0 : round },
    requestedModel: "faux/faux-1", model: { provider: "faux", id: "faux-1", api: `nonce-${round}` },
    measurement: heap ? "memory" : "timing", ...(heap ? { postGcEvery: 125, postGc: { growthMiBPer1000Prompts: round + 0.125, finalMiB: 56.7 } } :
      { timing: { elapsedMs: 78.123456789, firstQuarter: { p50Ms: round + 0.12345 }, lastQuarter: { p50Ms: round + 6.25 } } }), ...changes };
  const path = join(dir, suite, release, `run-${round}`);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "manifest.json"), JSON.stringify(manifest));
  return manifest;
}
const timeout = { success: false, failure: "Timed out waiting for agent_settled", model: undefined, postGc: undefined, timing: undefined };

test("a panel counts matching starts, including timeouts; settings differences and diagnostics are identified, not pooled", t => {
  const dir = tempDir(t), panel = "post-gc";
  const ref = fixture(dir, panel, a, 1);
  for (const round of [2, 3]) fixture(dir, panel, a, round, timeout);
  fixture(dir, panel, a, 4, { scenario: { ...ref.scenario, description: "Updated scenario documentation." } });
  // A YAML interval overridden to the same effective cadence is not a different workload.
  fixture(dir, panel, a, 5, { scenario: { ...ref.scenario, measurement: "memory", postGcEvery: 250 } });
  const variants = [
    ["snapshots", { snapshots: ["prompt:900"] }], ["traceGc", { gcTrace: {} }], ["postGcEvery", { postGcEvery: 250 }],
    ["host", { host: "other host" }], ["nodeVersion", { nodeVersion: "v24" }], ["nodeExecutable", { nodeExecutable: "/other/node" }],
    ["rpcClientRevision", { rpcClientRevision: "other client" }], ["model", { model: { provider: "faux", id: "another-model" } }],
    ["workload", { scenario: { ...ref.scenario, seed: 17 } }],
    ["workload", { scenario: { ...ref.scenario, tools: { read: { result: { bytes: 8000 } } } } }],
  ];
  variants.forEach(([, change], i) => fixture(dir, panel, a, i + 6, change));
  fixture(dir, panel, a, 6, {}, `${suites[panel]}-run-2`);
  fixture(dir, panel, a, 6, {}, `vendored/${suites[panel]}`);
  mkdirSync(join(dir, suites[panel], b, "run-1"), { recursive: true }); // empty, never started
  for (const p of ["rpc-text", "tool-timing"]) fixture(dir, p, a, 1);
  writeFileSync(join(dir, "benchmark-comparison.json"), JSON.stringify(batch));
  const result = spawnSync(process.execPath, [reportCli, "--collect", dir], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Excluded tools\/memory\/comparison\/v1\.0\.0\/run-6: .*prompt:900/);
  const data = readJson(join(dir, suites[panel], "trials.json"));
  assert.ok(read(join(dir, "README.md")).includes(`| ${a} | 3/5 | 4.125 | 1.125–5.125 |`));
  assert.equal(data.suite, suites[panel]);
  assert.deepEqual(data.trials.map(t => t.round), [1, 2, 3, 4, 5]);
  assert.deepEqual(data.trials.map(t => t.completedCompactions), [1, 2, 3, 4, 5]);
  assert.deepEqual(data.trials.slice(1, 3).map(t => [t.outcome, t.failure, t.growthMiBPer1000Prompts, t.finalMiB]),
    Array(2).fill(["failed", timeout.failure, null, null]));
  assert.deepEqual(data.excluded.map(e => [e.run, Object.keys(e.differences)]), variants.map(([key], i) => [`${a}/run-${i + 6}`, [key]]));
  assert.deepEqual(data.excluded.at(-1).differences, { workload: { tools: { read: { result: { bytes: 8000 } } } } });
  const [measured, empty] = summarizePanel(data, releases);
  assert.deepEqual(measured, { release: a, completed: 3, attempts: 5, range: { min: 1.125, median: 4.125, max: 5.125 } });
  assert.deepEqual(empty, { release: b, completed: 0, attempts: 0, range: null });
  assert.throws(() => collectPanel(dir, { ...batch, sources: { [panel]: `${suites[panel]}/${a}/run-6` } }, panel), /reference run/);
});

test("sampler-only post-GC results cannot be pooled with diagnostic or legacy checkpoints", t => {
  const dir = tempDir(t), panel = "post-gc";
  fixture(dir, panel, a, 1, { diagnostics: false });
  fixture(dir, panel, a, 2, { diagnostics: true });
  fixture(dir, panel, a, 3); // Legacy manifests predate the diagnostics flag.
  const data = collectPanel(dir, batch, panel);
  assert.equal(data.settings.diagnostics, false);
  assert.deepEqual(data.trials.map(t => t.round), [1]);
  assert.deepEqual(data.excluded.map(e => e.run), [`${a}/run-2`, `${a}/run-3`]);
  const sources = { [panel]: `${suites[panel]}/${a}/run-2` };
  assert.throws(() => collectPanel(dir, { ...batch, sources }, panel), /wrong profiling settings/);
});

test("report every release, distinguishing failures, absent trials and undefined measurements", t => {
  const dir = tempDir(t);
  writeFileSync(join(dir, "benchmark-comparison.json"), JSON.stringify(batch));
  for (const release of [a, b, d]) fixture(dir, "rpc-text", release, 1);
  for (const release of [a, b]) fixture(dir, "post-gc", release, 1);
  fixture(dir, "post-gc", c, 1, { postGc: { finalMiB: 57, growthMiBPer1000Prompts: null } });
  fixture(dir, "tool-timing", c, 1);
  for (let n = 1; n <= 5; n++) {
    fixture(dir, "tool-timing", a, n, n === 2 || n === 5 ? timeout : {});
    // Measurements from failed validation must not contribute to the medians.
    fixture(dir, "tool-timing", b, n, n === 5 ? { success: false, failure: "Tool count mismatch" } : timeout);
  }
  // This invocation is not the timing-run-2 suite chosen for the tool panel.
  fixture(dir, "tool-timing", b, 1, {}, "tools/timing");
  execFileSync(process.execPath, [reportCli, "--collect", dir]);
  const md = read(join(dir, "README.md"));
  const rows = md.split(/^## /m).slice(1).map(section => section.split("\n").filter(line => line.startsWith("| v")));
  assert.deepEqual(rows, [
    [`| ${a} | 1/1 | 78 | 78–78 |`, `| ${b} | 1/1 | 78 | 78–78 |`, `| ${c} | 0/0 | — | — |`, `| ${d} | 1/1 | 78 | 78–78 |`],
    [`| ${a} | 3/5 | 3.12 | 9.25 |`, `| ${b} | 0/5 | — | — |`, `| ${c} | 1/1 | 1.12 | 7.25 |`, `| ${d} | 0/0 | — | — |`],
    [`| ${a} | 1/1 | 1.125 | 1.125–1.125 |`, `| ${b} | 1/1 | 1.125 | 1.125–1.125 |`, `| ${c} | 1/1 | — | — |`, `| ${d} | 0/0 | — | — |`],
  ]);
  assert.ok(md.includes("First 251 prompts (ms) | Last 251 prompts (ms)"));
  assert.ok(md.includes("from prompt 125 to 1,200"));
  assert.equal(md.match(/Node v22\.1/g).length, 1);
  assert.equal(md.match(/heap host/g).length, 1);
  assert.equal(md.match(/timing host/g).length, 2);
  const timingSummary = read(join(dir, suites["tool-timing"], "summary.md"));
  assert.ok(timingSummary.includes(`| ${b} | 0/5 | — | — | — | — |`));
  assert.ok(timingSummary.includes(`| ${a} | — | — | 3.12 | — | 9.25 | — |`));
  assert.ok(read(join(dir, suites["post-gc"], "summary.md")).includes(`| ${c} | 1/1 | — | — | 57.000 |`));
  const tools = readJson(join(dir, suites["tool-timing"], "trials.json"));
  assert.equal(tools.trials[0].elapsedMs, 78.123456789);
  assert.equal(tools.trials[0].firstQuarter.p50Ms, 1.12345);
  assert.deepEqual(tools.trials.filter(t => t.piVersion === b).map(t => [t.elapsedMs, t.firstQuarter.p50Ms, t.lastQuarter.p50Ms]),
    [...Array(4).fill([null, null, null]), [78.123456789, 5.12345, 11.25]]);
});

test("report inputs must be records from the selected suite, not a summary or a sibling invocation", t => {
  const dir = tempDir(t), panel = "post-gc";
  fixture(dir, panel, a, 1);
  const data = collectPanel(dir, batch, panel);
  writeFileSync(join(dir, suites[panel], "summary.md"), "| Release | Median |\n| v1.0.0 | 1.125 |\n");
  assert.throws(() => readPanel(dir, batch, panel), /summary-only/);
  const path = join(dir, suites[panel], "trials.json");
  writeFileSync(path, JSON.stringify({ ...data, suite: data.suite + "-run-2" }));
  assert.throws(() => readPanel(dir, batch, panel), /selected .* suite/);
  writeFileSync(path, JSON.stringify(data));
  assert.throws(() => readPanel(dir, { ...batch, sources: { [panel]: `${suites[panel]}/${a}/run-2` } }, panel), /settings group/);
  writeFileSync(path, JSON.stringify({ ...data, trials: [...data.trials, ...data.trials] }));
  assert.throws(() => readPanel(dir, batch, panel), /duplicate trial/);
});

test("each published dataset has a matching, runnable scenario definition", {
  skip: !existsSync(join(root, "vendor/pi/node_modules/yaml")),
}, () => {
  const { sources, releases } = readJson(join(december, "benchmark-comparison.json"));
  assert.equal(new Set(panels.map(p => sources[p].split("/")[0])).size, panels.length);
  for (const panel of panels) {
    const suite = dirname(dirname(sources[panel])), [name] = suite.split("/");
    const { settings } = readJson(join(december, suite, "trials.json"));
    const path = join(root, "scenarios", name + ".yaml");
    const { description, piVersions, runs, measurement, postGcEvery = null, ...workload } = loadScenario(path, settings.measurement);
    assert.match(description, /\S/, path);
    assert.equal(workload.name, name);
    assert.deepEqual({ piVersions, runs, measurement, postGcEvery },
      { piVersions: releases, runs: 5, measurement: settings.measurement, postGcEvery: settings.postGcEvery });
    // The post-GC sessions were recorded under the shared tool workload's original name.
    assert.deepEqual({ ...workload, name: settings.workload.name }, settings.workload);
    assert.throws(() => loadScenario(path, measurement === "timing" ? "memory" : "timing"), /does not match/);
  }
});

test("the December 10 batch's 105 published records reproduce the summaries and README without local manifests", t => {
  const dir = tempDir(t), config = "benchmark-comparison.json";
  const published = read(join(december, "README.md"));
  copyFileSync(join(december, config), join(dir, config));
  const { releases, sources } = readJson(join(dir, config));
  assert.deepEqual(releases, ["v1.3.0", "v1.4.0", "v1.5.0", "v1.6.0", "v1.7.0", "v1.8.0", "v1.9.0"]);
  for (const panel of panels) {
    const suite = dirname(dirname(sources[panel])), file = join(suite, "trials.json");
    mkdirSync(join(dir, suite), { recursive: true });
    const data = readJson(join(december, file));
    const { trials, excluded } = data;
    // Trial discovery order must not affect any byte of a published report.
    writeFileSync(join(dir, file), JSON.stringify({ ...data, trials: trials.toReversed() }));
    assert.equal(trials.length, 5 * releases.length);
    assert.deepEqual(excluded, []);
    const groups = new Map(releases.map(v => [v, trials.filter(t => t.piVersion === v)]));
    for (const records of groups.values()) {
      assert.deepEqual(records.map(t => t.round), [1, 2, 3, 4, 5]);
      assert.ok(records.every(t => t.panel === panel && t.outcome === "completed" && t.piRevision.length === 40 && Number.isInteger(t.completedCompactions)));
    }
    for (const name of ["summary.md", "trials.json"]) assert.ok(published.includes(`](${suite}/${name})`));
  }
  execFileSync(process.execPath, [reportCli, dir]);
  for (const source of Object.values(sources)) {
    const file = join(dirname(dirname(source)), "summary.md"), summary = read(join(dir, file));
    assert.equal(summary, read(join(december, file)));
    assert.ok(summary.includes("| v1.9.0 | 5/5 |"));
    assert.ok(summary.split("\n").every(line => line === "" || /^\|.*\|$/.test(line)));
  }
  const md = read(join(dir, "README.md"));
  assert.equal(md, published);
  assert.deepEqual(md.split("\n").filter(line => line.startsWith("| v1.9.0 |")), [
    "| v1.9.0 | 5/5 | 79 | 78–82 |", "| v1.9.0 | 5/5 | 1.90 | 6.24 |", "| v1.9.0 | 5/5 | 9.969 | 9.967–9.980 |",
  ]);
  assert.deepEqual(readdirSync(dir).sort(), ["README.md", config, ...panels.map(p => sources[p].split("/")[0])].sort());
});

test("December 14 image trials reproduce the labeled README and unannotated case summaries", t => {
  const dir = tempDir(t), published = join(root, "benchmark_results/2026-12-14");
  const config = "benchmark-comparison.json";
  copyFileSync(join(published, config), join(dir, config));
  const { releases: [main, pr], sources } = readJson(join(dir, config));
  const suites = Object.values(sources).map(source => dirname(dirname(source)));
  for (const suite of suites) {
    mkdirSync(join(dir, suite), { recursive: true });
    copyFileSync(join(published, suite, "trials.json"), join(dir, suite, "trials.json"));
  }
  execFileSync(process.execPath, [reportCli, dir]);
  const md = read(join(dir, "README.md"));
  assert.equal(md, read(join(published, "README.md")));
  const [intro] = md.split("\n## ");
  assert.ok(intro.includes(`- **main**: \`${main}\`\n- **image encoding PR**: \`${pr}\``));
  assert.deepEqual(md.match(/\b[0-9a-f]{40}\b/g), [main, pr]);
  for (const text of ["| main |", "| image encoding PR |", "Change vs main |", "Δ vs main (MiB) |"]) {
    assert.ok(md.includes(text), text);
  }
  for (const suite of suites) {
    const file = join(suite, "summary.md");
    assert.equal(read(join(dir, file)), read(join(published, file)));
  }
});
