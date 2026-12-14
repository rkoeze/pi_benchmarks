import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadScenario, root, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { readJson, readPanel, summarizePanel } from "../benchmark-comparison/trials.mjs";
import { inspectProviderImages, prepareWorkloads, verifyImages } from "./images.mjs";
import { comparisonReport, peakRssReport, roundOrder, summarizeTiming } from "./timing.mjs";

const timing = "image-rpc-prompt-timing", peak = "image-rpc-prompt-peak-rss";
const template = name => loadScenario(join(root, `scenarios/${name}.yaml`), "timing");
const installed = existsSync(join(root, "vendor/pi/node_modules/yaml"));
const built = installed && existsSync(join(root, "vendor/pi/packages/coding-agent/dist/cli.js"));
const runner = join(import.meta.dirname, "run.mjs");
const reporter = join(root, "scripts/benchmark-comparison/report.mjs");
const read = path => readFileSync(path, "utf8");
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-image-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("both templates use the same seven inputs and control with three timing rounds and five peak rounds", { skip: !installed }, () => {
  const a = template(timing), b = template(peak);
  for (const scenario of [a, b]) assert.match(scenario.description, /\S/, scenario.name);
  assert.deepEqual([a.name, a.promptCount, a.runs, b.name, b.promptCount, b.runs, b.peakRss], [timing, 20, 3, peak, 1, 5, true]);
  for (const field of ["model", "piVersions", "seed", "imageInputs", "prompt", "finalResponse"]) assert.deepEqual(a[field], b[field]);
  assert.deepEqual(a.model.inputLimits.images.resize, { maxWidth: 1568, maxHeight: 1568, maxBytes: 524288, jpegQuality: 75 });
  const versions = ["fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00", "f4e6b6e9fdf46f4736577f4e216e41ef64a00edf"];
  for (const scenario of [a, b]) {
    for (let round = 0; round < scenario.runs; round++) {
      assert.deepEqual(roundOrder(scenario.piVersions, round), round % 2 ? versions.toReversed() : versions);
    }
  }
  const workloads = prepareWorkloads(a);
  assert.deepEqual(workloads.map(({ scenario: { imageCase: { input } } }) => input && [input.mimeType, input.width, input.height]), [
    ["image/png", 1568, 1568], ["image/png", 1569, 1568], null, ["image/png", 640, 480], ["image/jpeg", 2352, 1560],
    ["image/jpeg", 4704, 3120], ["image/png", 720, 480], ["image/png", 1568, 1568],
  ]);
  for (const { scenario, image } of workloads) {
    const { id, input } = scenario.imageCase;
    assert.equal(scenarioResultsDir(scenario), join(root, `benchmark_results/${timing}-${id}`));
    assert.ok(!scenario.imageInputs);
    if (!input) { assert.equal(image, null); continue; }
    assert.equal(image.data.length, input.base64Length);
    assert.equal(input.sha256.length, 64);
    assert.ok(!JSON.stringify(scenario).includes(image.data));
    if (id === "byte-limit-only" || id === "repeated-downsizing") assert.ok(input.base64Length >= 524288);
  }
  const [, over, control, below] = workloads;
  const observed = inspectProviderImages([below.image]);
  verifyImages(below, observed);
  assert.throws(() => verifyImages(below, inspectProviderImages([])), /Expected 1 image/);
  assert.throws(() => verifyImages(control, observed), /Expected 0 image/);
  assert.throws(() => verifyImages(over, observed), /output width/);
  const changed = { ...observed, output: { ...observed.output, sha256: "changed" } };
  assert.throws(() => verifyImages(below, changed), /Pass-through/);
  assert.throws(() => verifyImages(below, observed, changed), /baseline revision/);
});

test("file cases are relative to the declaring YAML, frozen once and sent without re-encoding", { skip: !installed }, t => {
  const dir = tempDir(t), path = join(dir, "scenario.yaml");
  const s = template(timing);
  mkdirSync(join(dir, "fixtures"));
  const generated = ["png", "jpeg"].map(format => ({ id: format, label: format, generate: { pattern: "noise", width: 16, height: 10, format } }));
  const originals = prepareWorkloads({ ...s, imageInputs: { cases: generated } });
  const cases = generated.map(({ id, label }, i) => {
    const file = `test.${id}`;
    writeFileSync(join(dir, "fixtures", file), originals[i].image.data, "base64");
    return { id, label, file };
  });
  writeFileSync(join(dir, "fixtures/list.yaml"), JSON.stringify(cases));
  const load = inputs => {
    writeFileSync(path, JSON.stringify({ ...s, imageInputs: { placement: "prompt", ...inputs } }));
    return loadScenario(path, "timing");
  };
  const external = prepareWorkloads(load({ casesFile: "./fixtures/list.yaml" }));
  const inline = prepareWorkloads(load({ cases: cases.map(c => ({ ...c, file: `./fixtures/${c.file}` })) }));
  rmSync(join(dir, "fixtures"), { recursive: true });
  assert.deepEqual(external, inline);
  assert.deepEqual(external.map(w => w.image), originals.map(w => w.image));
  for (const inputs of [{}, { cases: [] }, { cases, casesFile: "list.yaml" }, { cases, placement: "tool" },
    { cases: [cases[0], cases[0]] }, { cases: [{ ...cases[0], control: true }] }, { cases: [{ ...cases[0], id: "../escape" }] }]) {
    assert.throws(() => load(inputs));
  }
  writeFileSync(path, JSON.stringify({ ...s, peakRss: true }));
  assert.throws(() => loadScenario(path, "timing"), /one-prompt/);
});

test("peak RSS and session deltas use the configured baseline and the same revision's control, excluding failures", () => {
  const run = (piVersion, n, outcome = "completed") => ({ piVersion, outcome, peakRssKiB: { ready: 10 * 1024, settled: n * 1024 },
    ...summarizeTiming({ elapsedMs: n * 1000, promptMs: [n * 1000] }, 1) });
  const trials = [run("B", 24), run("A", 29), run("A", 25), run("A", 27), run("B", 500, "failed"), run("B", 20)];
  const controls = [run("B", 12), run("A", 11)];
  const report = peakRssReport(["A", "B", "C"], trials, controls);
  assert.ok(report.includes("| B | 2/3 | 10.000 | 22.000 | 20.000–24.000 | -5.000 | 10.000 |"));
  assert.ok(report.includes("| A | 3/3 | 10.000 | 27.000 | 25.000–29.000 | 0.000 | 16.000 |"));
  assert.ok(report.includes("| C | 0/0 | — | — | — | — | — |"));
  assert.equal(report, peakRssReport(["A", "B", "C"], trials.toReversed(), controls.toReversed()));
  assert.ok(comparisonReport(["A", "B"], trials, controls).includes("| B | 2/3 | 22.000 | 20.000–24.000 | -18.5% | 0.0 | 10.000 |"));
});

test("RPC probes, samples and raw peaks survive collection and replay without manifests", { skip: !built }, t => {
  const dir = tempDir(t), sources = {};
  let release;
  for (const name of [timing, peak]) {
    const s = template(name), path = join(dir, `${name}.yaml`);
    delete s.piVersions; // No network or release builds in tests.
    // A skipped fixture must not even be read, and the control need not come first.
    const expected = s.imageInputs.cases.filter(c => c.control || c.id === "below-limit").toReversed();
    s.imageInputs.cases = [...expected, { id: "skip", label: "Skip", file: "./missing.png" }];
    writeFileSync(path, JSON.stringify(s));
    const cli = name === timing ? join(root, "scripts/run.mjs") : runner;
    const log = execFileSync(process.execPath, [cli, "--scenario", path, "--case", "below-limit", "--runs", "1", "--out-dir", dir],
      { encoding: "utf8", timeout: 60000 });
    assert.ok(!existsSync(join(dir, `${name}-skip`)));
    for (const item of expected) {
      const panel = `${name}-${item.id}`, suite = `${panel}/timing`;
      const { trials, settings } = readJson(join(dir, suite, "trials.json"));
      assert.equal(trials.length, 1);
      const [trial] = trials;
      release ??= trial.piVersion;
      sources[panel] = `${suite}/${release}/run-1`;
      const run = join(dir, sources[panel]);
      const m = readJson(join(run, "manifest.json")), samples = readJson(join(run, "timings.json"));
      assert.equal(m.success, true);
      assert.equal(trial.outcome, "completed");
      assert.equal(settings.scenarioPath, path);
      assert.deepEqual(m.model.inputLimits, s.model.inputLimits);
      assert.deepEqual(trial.counts, { prompts: s.promptCount, turns: s.promptCount, toolCalls: 0, compactions: 0 });
      assert.equal(samples.promptMs.length, s.promptCount);
      assert.deepEqual(m.timing, summarizeTiming(samples, s.promptCount));
      assert.equal(trial.imageVerification.imageCount, item.control ? 0 : 1);
      assert.deepEqual(trial.imageVerification.output, settings.workload.imageCase.input);
      assert.deepEqual(trial.peakRssKiB, m.peakRssKiB);
      if (s.peakRss) assert.ok(m.peakRssKiB.ready > 0 && m.peakRssKiB.settled >= m.peakRssKiB.ready);
      else assert.equal(m.peakRssKiB, undefined);
      for (const label of [s.label, item.label]) assert.ok(log.includes(label));
    }
  }
  const batch = { date: "test", releases: [release], sources };
  writeFileSync(join(dir, "benchmark-comparison.json"), JSON.stringify(batch));
  const summaries = () => Object.keys(sources).map(p => read(join(dir, p, "timing/summary.md")));
  const original = summaries();
  execFileSync(process.execPath, [reporter, "--collect", dir]);
  assert.deepEqual(summaries(), original);
  const readme = read(join(dir, "README.md"));
  for (const text of ["Prompt image · peak RSS", "Prompt image · RPC timing without tools", "No image (control)", "Median peak (MiB)", "Δ vs no image (s)"]) {
    assert.ok(readme.includes(text));
  }
  for (const panel of Object.keys(sources)) rmSync(join(dir, panel, "timing", release), { recursive: true });
  execFileSync(process.execPath, [reporter, dir]);
  assert.equal(read(join(dir, "README.md")), readme);
  assert.deepEqual(summaries(), original);

  const panel = `${peak}-below-limit`, data = readPanel(dir, batch, panel);
  const { peakRssKiB } = data.trials[0];
  assert.equal(summarizePanel(data, batch.releases)[0].range.median, peakRssKiB.settled / 1024);
  peakRssKiB.settled = peakRssKiB.ready - 1;
  writeFileSync(join(dir, data.suite, "trials.json"), JSON.stringify(data));
  assert.throws(() => readPanel(dir, batch, panel), /Invalid peak RSS/);
});

test("a failed probe leaves one failed trial, not timings for an invalid workload", { skip: !built }, t => {
  const dir = tempDir(t), s = template(peak), path = join(dir, "bad.yaml");
  delete s.piVersions;
  const item = s.imageInputs.cases.find(c => c.id === "below-limit");
  s.imageInputs.cases = [{ ...item, expect: { width: 1 } }];
  writeFileSync(path, JSON.stringify(s));
  const result = spawnSync(process.execPath, [runner, "--scenario", path, "--out-dir", dir], { encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 1);
  const suite = join(dir, `${peak}-${item.id}/timing`);
  const { trials } = readJson(join(suite, "trials.json"));
  assert.equal(trials.length, 1);
  assert.equal(trials[0].outcome, "failed");
  assert.match(trials[0].failure, /Image verification failed.*output width/);
  assert.equal(trials[0].counts.prompts, 0);
  assert.ok(!existsSync(join(suite, trials[0].piVersion, "run-1/timings.json")));
});
