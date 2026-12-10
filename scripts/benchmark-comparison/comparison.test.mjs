import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { collectPanel, panels, readJson, readPanel, summarizePanel } from "./trials.mjs";
import { loadScenario } from "../coding-agent-benchmark.mjs";
import { comparisonReport } from "../rpc-text-baseline/timing.mjs";
import { postGcComparisonReport } from "../tool-results-auto-compaction/post-gc.mjs";

const root = resolve(import.meta.dirname, "../.."), plot = join(root, "scripts/plot-benchmark-comparison.mjs");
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

// The readout and marks for one release (not the neighbouring releases that share its panel).
function marks(svg, panel, release) {
  const content = svg.split(`<g id="${panel}"`)[1].split('<g id="')[0];
  return content.split(`<g><title>${release}: `)[1].split("</g>")[0];
}

test("a panel counts matching starts, including timeouts; settings differences and diagnostics are identified, not pooled", t => {
  const dir = tempDir(t), panel = "post-gc";
  const ref = fixture(dir, panel, a, 1);
  for (const round of [2, 3]) fixture(dir, panel, a, round, timeout);
  fixture(dir, panel, a, 4);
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
  const result = spawnSync(process.execPath, [plot, "--collect", dir], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Excluded tools\/memory\/comparison\/v1\.0\.0\/run-6: .*prompt:900/);
  const data = readJson(join(dir, suites[panel], "trials.json"));
  assert.match(marks(read(join(dir, "benchmark-comparison.svg")), panel, a), /4\.125 .*min–max 1\.125–5\.125\); 3\/5 completed/);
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

test("render independent panels on all batch releases, with gaps for failed, absent or undefined measurements", t => {
  const dir = tempDir(t);
  writeFileSync(join(dir, "benchmark-comparison.json"), JSON.stringify(batch));
  for (const release of [a, b, d]) fixture(dir, "rpc-text", release, 1); // no line across c
  for (const release of [a, b]) fixture(dir, "post-gc", release, 1);
  fixture(dir, "post-gc", c, 1, { postGc: { finalMiB: 57, growthMiBPer1000Prompts: null } });
  fixture(dir, "tool-timing", c, 1);
  for (let n = 1; n <= 5; n++) {
    fixture(dir, "tool-timing", a, n, n === 2 || n === 5 ? timeout : {});
    // A post-measurement validation failure can have saved values. They still must not produce bars.
    fixture(dir, "tool-timing", b, n, n === 5 ? { success: false, failure: "Tool count mismatch" } : timeout);
  }
  // This invocation is not the timing-run-2 suite chosen for the tool panel.
  fixture(dir, "tool-timing", b, 1, {}, "tools/timing");
  execFileSync(process.execPath, [plot, "--collect", dir]);
  const svg = read(join(dir, "benchmark-comparison.svg"));
  for (const panel of panels) for (const release of releases) assert.ok(marks(svg, panel, release).includes(`>${release}</text>`));
  assert.match(marks(svg, "tool-timing", a), /First 251: 3\.12 ms; Last 251: 9\.25 ms; 3\/5 completed/);
  assert.match(marks(svg, "tool-timing", a), /<rect class="early"/);
  assert.match(marks(svg, "tool-timing", a), /<rect class="late"/);
  assert.match(marks(svg, "tool-timing", b), /0\/5 completed/);
  assert.match(marks(svg, "tool-timing", d), /0\/0 completed/);
  assert.doesNotMatch(marks(svg, "tool-timing", b), /<rect/);
  assert.match(marks(svg, "rpc-text", b), /1\/1 completed[\s\S]*class="whisker"/);
  assert.match(marks(svg, "post-gc", b), /1\/1 completed[\s\S]*class="whisker"/);
  assert.match(marks(svg, "post-gc", c), /1\/1 completed/);
  assert.doesNotMatch(marks(svg, "post-gc", c), /class="dot"/);
  assert.match(svg, /class="series" d="M[^M]+L[^M]+M/);
  assert.match(svg, /GC every 125 prompts · 125–1,200/);
  assert.equal(svg.match(/Node v22\.1/g).length, 1); // shared metadata once; differing hosts on their panels
  assert.equal(svg.match(/>heap host</g).length, 1);
  assert.equal(svg.match(/>timing host</g).length, 2);
  const tools = readJson(join(dir, suites["tool-timing"], "trials.json"));
  assert.equal(tools.trials[0].elapsedMs, 78.123456789);
  assert.equal(tools.trials[0].firstQuarter.p50Ms, 1.12345);
  assert.deepEqual(tools.trials.filter(t => t.piVersion === b).map(t => [t.elapsedMs, t.firstQuarter.p50Ms, t.lastQuarter.p50Ms]),
    [...Array(4).fill([null, null, null]), [78.123456789, 5.12345, 11.25]]);
});

test("render inputs must be records from the selected suite, not a summary or a sibling invocation", t => {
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

test("each published chart has a matching, runnable scenario definition", {
  skip: !existsSync(join(root, "vendor/pi/node_modules/yaml")),
}, () => {
  const { sources, releases } = readJson(join(december, "benchmark-comparison.json"));
  assert.equal(new Set(panels.map(p => sources[p].split("/")[0])).size, panels.length);
  for (const panel of panels) {
    const suite = dirname(dirname(sources[panel])), [name] = suite.split("/");
    const { settings } = readJson(join(december, suite, "trials.json"));
    const path = join(root, "scenarios", name + ".yaml");
    const { piVersions, runs, measurement, postGcEvery = null, ...workload } = loadScenario(path, settings.measurement);
    assert.equal(workload.name, name);
    assert.deepEqual({ piVersions, runs, measurement, postGcEvery },
      { piVersions: releases, runs: 5, measurement: settings.measurement, postGcEvery: settings.postGcEvery });
    // The post-GC sessions were recorded under the shared tool workload's original name.
    assert.deepEqual({ ...workload, name: settings.workload.name }, settings.workload);
    assert.throws(() => loadScenario(path, measurement === "timing" ? "memory" : "timing"), /does not match/);
  }
});

test("the December 10 batch's 105 published records reproduce all three tables and the SVG without local manifests", t => {
  const dir = tempDir(t), config = "benchmark-comparison.json";
  assert.match(read(join(december, "README.md")).trim(), /^!\[[^\]\n]+\]\(benchmark-comparison\.svg\)$/);
  const publishedSvg = read(join(december, "benchmark-comparison.svg"));
  copyFileSync(join(december, config), join(dir, config));
  const { releases, sources } = readJson(join(dir, config));
  assert.deepEqual(releases, ["v1.3.0", "v1.4.0", "v1.5.0", "v1.6.0", "v1.7.0", "v1.8.0", "v1.9.0"]);
  const tableLines = s => s.split("\n").filter(line => line.startsWith("|"));
  for (const panel of panels) {
    const suite = dirname(dirname(sources[panel])), file = join(suite, "trials.json");
    mkdirSync(join(dir, suite), { recursive: true });
    copyFileSync(join(december, file), join(dir, file));
    const { settings, trials, excluded } = readJson(join(dir, file));
    assert.equal(trials.length, 5 * releases.length);
    assert.deepEqual(excluded, []);
    const groups = new Map(releases.map(v => [v, trials.filter(t => t.piVersion === v)]));
    for (const records of groups.values()) {
      assert.deepEqual(records.map(t => t.round), [1, 2, 3, 4, 5]);
      assert.ok(records.every(t => t.panel === panel && t.outcome === "completed" && t.piRevision.length === 40 && Number.isInteger(t.completedCompactions)));
    }
    const report = panel === "post-gc" ? postGcComparisonReport({ ...settings, scenario: settings.workload, runs: 5 }, groups) :
      comparisonReport(settings.workload, groups);
    assert.deepEqual(tableLines(report), tableLines(read(join(december, suite, "summary.md"))));
    for (const name of ["summary.md", "trials.json"]) assert.ok(publishedSvg.includes(`href="${suite}/${name}"`));
  }
  execFileSync(process.execPath, [plot, dir]);
  const svg = read(join(dir, "benchmark-comparison.svg"));
  assert.equal(svg, publishedSvg);
  const rows = [...svg.matchAll(/<g id="([^"]+)" transform="translate\((\d+) (\d+)\)"/g)];
  assert.deepEqual(rows.map(r => r[1]), panels);
  const cardHeight = Number(svg.match(/<rect class="card"[^>]+height="([\d.]+)"/)[1]);
  rows.slice(1).forEach((row, i) => {
    assert.equal(row[2], rows[0][2]); // same left edge
    assert.ok(Number(row[3]) >= Number(rows[i][3]) + cardHeight); // separate, non-overlapping rows
  });
  assert.match(marks(svg, "rpc-text", "v1.9.0"), /79 ms \(min–max 78–82\); 5\/5 completed/);
  assert.match(marks(svg, "tool-timing", "v1.9.0"), /First 500: 1\.90 ms; Last 500: 6\.24 ms; 5\/5 completed/);
  assert.match(marks(svg, "post-gc", "v1.9.0"), /9\.969 MiB per 1,000 prompts \(min–max 9\.967–9\.980\); 5\/5 completed/);
});
