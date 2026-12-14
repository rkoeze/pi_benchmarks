import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadScenario, root } from "./coding-agent-benchmark.mjs";

const runner = join(import.meta.dirname, "run.mjs");
const installed = existsSync(join(root, "vendor/pi/node_modules/yaml"));
const built = installed && existsSync(join(root, "vendor/pi/packages/coding-agent/dist/cli.js"));
const run = (...args) => execFileSync(process.execPath, [runner, ...args], { encoding: "utf8", timeout: 30000 });

test("list discovers scenarios, not fixtures, and previews selected cases with their control", { skip: !installed }, () => {
  const all = run("--list");
  for (const name of ["rpc-text-baseline", "post-gc-heap-growth", "tool-results-auto-compaction", "image-rpc-prompt-timing", "image-rpc-prompt-peak-rss"]) {
    assert.ok(all.includes(`${name}:`));
  }
  assert.doesNotMatch(all, /image-resize-cases/);
  assert.match(all, /image-rpc-prompt-timing: 48 sessions × 20 prompts/);
  assert.match(all, /image-rpc-prompt-peak-rss: 80 sessions × 1 prompt/);
  const preview = run("--list", "--scenario", "image-rpc-prompt-timing", "--scenario", "image-rpc-prompt-peak-rss",
    "--case", "one-pixel-over", "--case", "at-limit");
  assert.deepEqual(preview.match(/^image-.*?:/gm), ["image-rpc-prompt-timing:", "image-rpc-prompt-peak-rss:"]);
  assert.deepEqual(preview.match(/Cases:.*/g), Array(2).fill("Cases: at-limit, one-pixel-over, no-image"));
  assert.match(preview, /image-rpc-prompt-timing: 18 sessions × 20 prompts/);
  assert.doesNotMatch(preview, /rpc-text-baseline|post-gc-heap-growth|tool-results-auto-compaction/);
});

test("invalid selections fail before any runner starts", { skip: !installed }, () => {
  const timing = ["--scenario", "image-rpc-prompt-timing"];
  for (const [args, error] of [
    [[], /Usage/], [[...timing, "--all"], /not both/], [[...timing, ...timing], /Duplicate scenario/],
    [[...timing, "--scenario", "missing"], /Unknown scenario/], [[...timing, "--case", "missing"], /Unknown image case/],
    [["--scenario", "rpc-text-baseline", "--case", "at-limit"], /requires an image scenario/],
  ]) {
    const result = spawnSync(process.execPath, [runner, ...args], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.doesNotMatch(result.stdout, /Running |Building /);
  }
});

test("selected YAML files run in request order with the right drivers and overrides", { skip: !built }, t => {
  const dir = mkdtempSync(join(tmpdir(), "pi-selected-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = [];
  for (const name of ["rpc-text-baseline", "post-gc-heap-growth"]) {
    const s = loadScenario(join(root, "scenarios", `${name}.yaml`));
    delete s.piVersions; // Test against the built checkout, without fetching or building releases.
    s.promptCount = 2;
    const path = join(dir, `${name}.yaml`);
    writeFileSync(path, JSON.stringify(s));
    args.push("--scenario", path);
  }
  const out = join(dir, "out");
  const log = run(...args, "--runs", "1", "--out-dir", out);
  assert.deepEqual(log.match(/^Running .*/gm), ["Running rpc-text-baseline", "Running post-gc-heap-growth"]);
  assert.deepEqual(readdirSync(out).sort(), ["post-gc-heap-growth", "rpc-text-baseline"]);
  for (const suite of ["rpc-text-baseline/timing", "post-gc-heap-growth/memory/comparison"]) {
    const path = join(out, suite);
    assert.ok(existsSync(join(path, "summary.md")));
    const version = readdirSync(path).find(entry => entry.startsWith("v"));
    assert.deepEqual(readdirSync(join(path, version)), ["run-1"]);
  }
});
