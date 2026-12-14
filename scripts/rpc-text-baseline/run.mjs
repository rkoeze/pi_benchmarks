#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRelease, check, createRunDirectory, loadScenario, piTargets, root, runBenchmark, scenarioResultsDir } from "../coding-agent-benchmark.mjs";
import { positiveInteger, roundOrder, workloadName } from "../coding-agent-benchmark-suite.mjs";
import { collectPanel } from "../benchmark-comparison/trials.mjs";
import { photonVersion, prepareWorkloads, selectImageCases, verifyImages } from "./images.mjs";
import { comparisonReport, imageSummary, peakRssReport, summarizeTiming } from "./timing.mjs";

const defaultScenario = "scenarios/rpc-text-baseline.yaml";

// One disposable session per target. Never inspect provider bytes in a measured session.
async function probe(workload, targets, options, builds) {
  const results = new Map();
  for (const target of targets) {
    let observation;
    try {
      const scenario = { ...workload.scenario, promptCount: 1, peakRss: false };
      const outDir = mkdtempSync(join(builds, "probe-"));
      const manifest = await runBenchmark({ ...options, ...target, ...workload, scenario, outDir, imageProbe: true });
      observation = manifest.imageVerification;
      const baseline = results.get(targets[0]);
      check(!baseline?.failure, "Baseline image verification failed");
      verifyImages(workload, observation, baseline);
      results.set(target, observation);
    } catch (error) {
      results.set(target, { ...observation, failure: `Image verification failed: ${error.message}` });
    }
  }
  return results;
}

async function main() {
  const { values } = parseArgs({ options: {
    scenario: { type: "string" }, case: { type: "string", multiple: true },
    "out-dir": { type: "string" }, runs: { type: "string" },
    help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/rpc-text-baseline/run.mjs [--scenario <file.yaml>] [--case <id>] [--runs N] [--out-dir <results-root>]\n" +
      `Default scenario: ${defaultScenario}. Results go under <results-root>/<scenario-name>[-<case-id>]/timing/.\n` +
      "--case selects an image case (repeatable; the no-image control is included automatically).\n" +
      "--runs overrides the scenario's runs (fresh sessions per version and case; 5 if omitted).");
    return;
  }
  const cliRuns = values.runs === undefined ? undefined : positiveInteger(Number(values.runs), "--runs");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario ?? join(root, defaultScenario));
  const scenario = selectImageCases(loadScenario(scenarioPath, "timing"), values.case);
  const runs = cliRuns ?? positiveInteger(scenario.runs ?? 5, "scenario.runs");
  positiveInteger(scenario.promptCount, "promptCount");
  const outputRoot = resolve(values["out-dir"] ?? join(root, "benchmark_results"));
  const targets = piTargets(scenario);
  const releases = targets.map(t => t.label);
  const workloads = prepareWorkloads(scenario);
  for (const workload of workloads) {
    workload.suiteDir = createRunDirectory(scenarioResultsDir(workload.scenario, outputRoot), "timing");
    for (const target of targets) mkdirSync(join(workload.suiteDir, target.label));
  }
  const builds = mkdtempSync(join(tmpdir(), "pi-timing-builds-"));
  const failures = [];
  try {
    // Finish all builds before taking measurements; reuse the builds, never the Pi process/session.
    for (const target of targets) {
      if (!target.piRoot) {
        const log = join(workloads[0].suiteDir, target.label, "build.log");
        console.log(`Building ${target.label} (${target.piRevision.slice(0, 9)}); see ${log}`);
        target.piRoot = join(builds, target.label);
        buildRelease(target.piRoot, target.piVersion, target.piRevision, log);
      }
      if (scenario.imageInputs) {
        target.photonVersion = photonVersion(target.piRoot);
        check(target.photonVersion === photonVersion(), `Photon version mismatch for ${target.label}`);
      }
    }
    // Keep driver-side JSONL framing fixed across all targets.
    const options = { rpcClientRoot: targets[0].piRoot, rpcClientRevision: targets[0].piRevision, scenarioPath,
      measurement: "timing", extensionPath: join(root, "scripts/coding-agent-benchmark-fixture.mjs"), summarizeTiming };
    const datasets = [];
    for (const workload of workloads) {
      const { suiteDir, scenario: { name, label, imageCase } } = workload;
      const title = imageCase ? `${label ?? name} · ${imageCase.label}` : "Timing";
      if (imageCase) console.log(`Verifying ${title}`);
      const verified = imageCase && await probe(workload, targets, options, builds);
      const trials = [];
      for (let round = 0; round < runs; round++) {
        for (const target of roundOrder(targets, round)) {
          const imageVerification = verified?.get(target);
          // Persist a failed preflight once, without timing an invalid workload.
          if (imageVerification?.failure && round > 0) continue;
          const outDir = join(suiteDir, target.label, `run-${round + 1}`);
          mkdirSync(outDir);
          console.log(`${title} ${target.label}, round ${round + 1}/${runs}`);
          try {
            const manifest = await runBenchmark({ ...options, ...target, ...workload, outDir, imageVerification });
            if (!imageCase) trials.push({ piVersion: target.label, outcome: "completed", ...manifest.timing, peakRssKiB: manifest.peakRssKiB });
          } catch (error) {
            if (!imageCase) throw error;
            console.error(`${outDir}: ${error.message}`);
            failures.push(outDir);
          }
        }
      }
      if (imageCase) {
        const panel = workloadName(workload.scenario);
        const source = relative(outputRoot, join(suiteDir, releases[0], "run-1"));
        const data = collectPanel(outputRoot, { releases, sources: { [panel]: source } }, panel);
        writeFileSync(join(suiteDir, "trials.json"), `${JSON.stringify(data, null, 2)}\n`, { flag: "wx" });
        datasets.push(data);
      } else {
        const report = scenario.peakRss ? peakRssReport : comparisonReport;
        writeSummary(suiteDir, report(releases, trials));
      }
    }
    for (const data of datasets) writeSummary(join(outputRoot, data.suite), imageSummary(data, releases, datasets));
  } finally { rmSync(builds, { recursive: true, force: true }); }
  check(!failures.length, `Failed image trials: ${failures.join("; ")}`);
}

function writeSummary(suiteDir, report) {
  const path = join(suiteDir, "summary.md");
  writeFileSync(path, report, { flag: "wx" });
  console.log(`\n${report}\n${path}`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
