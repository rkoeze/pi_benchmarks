// Export only comparable, started attempts. No Pi checkout (or raw prompt/heap samples) is needed.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkPeakRss, range, trialsByRelease, workloadName } from "../coding-agent-benchmark-suite.mjs";

export const panels = ["rpc-text", "tool-timing", "post-gc"];
export const readJson = path => JSON.parse(readFileSync(path, "utf8"));

function modelId({ model, requestedModel }) {
  // A failure before readiness has a requested model but no resolved model.
  if (model == null) return requestedModel ?? null;
  if (typeof model === "string") return model;
  // The faux API registration ID is a per-process nonce, not the model identity.
  return model.provider && model.id ? `${model.provider}/${model.id}` : null;
}

function settingsOf(m, legacyHost) {
  // Keep suite defaults out of the workload; the manifest records the effective measurement settings.
  const { piVersions, runs, measurement, postGcEvery, ...workload } = m.scenario;
  return {
    host: m.host ?? legacyHost ?? null, nodeVersion: m.nodeVersion, nodeExecutable: m.nodeExecutable ?? null,
    rpcClientRevision: m.rpcClientRevision, model: modelId(m),
    workload, builtins: m.builtins, measurement: m.measurement,
    ...(workload.imageCase && { scenarioPath: m.scenarioPath, photonVersion: m.photonVersion }),
    // Historical runs always collected turn checkpoints. Keep them separate from sampler-only runs.
    ...(m.diagnostics !== undefined && { diagnostics: m.diagnostics }),
    postGcEvery: m.postGcEvery ?? null, traceGc: Boolean(m.gcTrace), snapshots: m.snapshots,
  };
}

function checkSettings(panel, s, source) {
  const w = s.workload;
  const heap = panel === "post-gc", image = w.imageCase;
  const noTools = panel === "rpc-text" || Boolean(image);
  if (image) {
    if (panel !== workloadName(w) || !s.scenarioPath || !s.photonVersion || !w.model?.inputLimits?.images?.resize ||
        (w.peakRss && w.promptCount !== 1) || (!image.control && !image.input?.sha256)) {
      throw new Error(`${source}: invalid image settings for ${panel}`);
    }
  } else if (!panels.includes(panel)) throw new Error(`${source}: unknown panel ${panel}`);
  for (const key of ["host", "nodeVersion", "rpcClientRevision", "model"]) {
    if (typeof s[key] !== "string" || !s[key]) throw new Error(`${source}: missing ${key}`);
  }
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const callsMatch = noTools ? w.toolCallsPerPrompt === 0 : positive(w.toolCallsPerPrompt);
  const intervalMatches = heap ? positive(s.postGcEvery) : s.postGcEvery === null;
  if (!positive(w.promptCount) || !callsMatch || w.compaction?.enabled !== !noTools) {
    throw new Error(`${source}: reference run has the wrong workload for ${panel}`);
  }
  if (s.measurement !== (heap ? "memory" : "timing") || !intervalMatches ||
      s.diagnostics || s.traceGc || !Array.isArray(s.snapshots) || s.snapshots.length !== 0) {
    throw new Error(`${source}: reference run has the wrong profiling settings for ${panel}`);
  }
}

// Report the differing fields (e.g. workload.tools.read.result.bytes), not another copy of the scenario.
function settingsDifferences(expected, actual) {
  const changes = {};
  for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    const a = expected[key], b = actual[key];
    if (isDeepStrictEqual(a, b)) continue;
    const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
    changes[key] = object(a) && object(b) ? settingsDifferences(a, b) : b ?? null;
  }
  return changes;
}

function record(panel, m, round) {
  const trial = {
    panel, piVersion: m.piVersion, piRevision: m.piRevision, round,
    outcome: m.success === true ? "completed" : m.endedAt || m.failure ? "failed" : "incomplete",
    failure: m.failure ?? null, completedCompactions: m.counts?.compactions ?? null,
    ...(m.scenario.imageCase && { imageVerification: m.imageVerification, counts: m.counts }),
    ...(m.scenario.peakRss && { peakRssKiB: m.peakRssKiB ?? null }),
  };
  if (panel === "post-gc") return { ...trial,
    growthMiBPer1000Prompts: m.postGc?.growthMiBPer1000Prompts ?? null, finalMiB: m.postGc?.finalMiB ?? null,
  };
  // Preserve the already-scored windows (and the other timing-summary columns), without rounding.
  const t = m.timing;
  const window = w => ({ p50Ms: w?.p50Ms ?? null, p95Ms: w?.p95Ms ?? null });
  return { ...trial, elapsedMs: t?.elapsedMs ?? null, turnsPerSecond: t?.turnsPerSecond ?? null,
    prompt: window(t?.prompt), firstQuarter: window(t?.firstQuarter), lastQuarter: window(t?.lastQuarter) };
}

export function collectPanel(dir, batch, panel) {
  // Pick a settings group explicitly, never by newest invocation, majority, success, or filesystem order.
  const source = batch.sources[panel];
  const suite = dirname(dirname(source));
  const reference = readJson(join(dir, source, "manifest.json"));
  if (!batch.releases.includes(reference.piVersion) || basename(dirname(source)) !== reference.piVersion || !/^run-[1-9]\d*$/.test(basename(source))) {
    throw new Error(`${source}: expected a release trial in the selected suite`);
  }
  const settings = settingsOf(reference, batch.legacyHost);
  checkSettings(panel, settings, source);
  const trials = [], excluded = [];
  for (const release of batch.releases) {
    const releaseDir = join(dir, suite, release);
    if (!existsSync(releaseDir)) continue;
    const rounds = readdirSync(releaseDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && /^run-[1-9]\d*$/.test(d.name))
      .map(d => Number(d.name.slice(4))).sort((a, b) => a - b);
    let revision;
    for (const round of rounds) {
      const run = `${release}/run-${round}`;
      const path = join(dir, suite, run, "manifest.json");
      if (!existsSync(path)) continue; // No start manifest, e.g. a build-only directory.
      const m = readJson(path);
      const differences = settingsDifferences(settings, settingsOf(m, batch.legacyHost));
      if (Object.keys(differences).length) {
        excluded.push({ run, differences }); // Kept outside the trial records and their denominator.
        continue;
      }
      if (m.piVersion !== release || !m.piRevision || (revision && revision !== m.piRevision)) {
        throw new Error(`${path}: inconsistent Pi release or revision for ${release}`);
      }
      revision = m.piRevision;
      trials.push(record(panel, m, round));
    }
  }
  return validatePanel({ panel, suite, settings, trials, excluded });
}

export function readPanel(dir, batch, panel) {
  const source = batch.sources[panel], suite = dirname(dirname(source));
  const path = join(dir, suite, "trials.json");
  if (!existsSync(path)) throw new Error(`Missing ${path}. Collect from original trial manifests; summary-only tables are not trial records.`);
  const data = readJson(path);
  if (data.panel !== panel || data.suite !== suite) {
    throw new Error(`${path}: does not match the selected ${panel} suite. Re-export the original trials with --collect.`);
  }
  checkSettings(panel, data.settings, path);
  const seen = new Set();
  for (const t of data.trials) {
    const run = `${t.piVersion}/run-${t.round}`;
    if (t.panel !== panel || !batch.releases.includes(t.piVersion) || seen.has(run)) throw new Error(`${path}: unexpected or duplicate trial ${run}`);
    seen.add(run);
  }
  const selectedRun = `${basename(dirname(source))}/${basename(source)}`;
  if (seen.size && !seen.has(selectedRun)) throw new Error(`${path}: selected reference ${source} is not in this settings group. Re-export with --collect.`);
  return validatePanel(data);
}

function validatePanel(data) {
  const { imageCase, promptCount, peakRss } = data.settings.workload;
  if (!imageCase) return data;
  let reference;
  for (const trial of data.trials) {
    if (trial.outcome !== "completed") continue;
    const { counts, imageVerification: verified } = trial;
    if (counts?.prompts !== promptCount || counts.turns !== promptCount || counts.toolCalls !== 0 || counts.compactions !== 0 ||
        verified?.failure || verified?.imageCount !== (imageCase.control ? 0 : 1) ||
        (imageCase.control ? verified.output !== null : !verified.output?.sha256) ||
        (reference && !isDeepStrictEqual(verified, reference))) {
      throw new Error(`${data.panel}: invalid or mismatched image trial ${trial.piVersion}/run-${trial.round}`);
    }
    reference ??= verified;
    if (peakRss) checkPeakRss(trial.peakRssKiB);
  }
  return data;
}

export function summarizePanel({ panel, trials, settings }, releases) {
  return trialsByRelease(releases, trials).map(({ release, started, completed }) => {
    const counts = { release, completed: completed.length, attempts: started };
    if (panel === "tool-timing") return { ...counts,
      first: range(completed.map(t => t.firstQuarter?.p50Ms))?.median ?? null,
      last: range(completed.map(t => t.lastQuarter?.p50Ms))?.median ?? null,
    };
    const metric = panel === "post-gc" ? t => t.growthMiBPer1000Prompts :
      settings?.workload.peakRss ? t => t.peakRssKiB.settled / 1024 : t => t.elapsedMs;
    return { ...counts, range: range(completed.map(metric)) };
  });
}
