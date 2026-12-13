// Shared build, isolation, and RPC lifecycle for memory and timing benchmarks.
import { spawn, execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, hostname, release, tmpdir, type } from "node:os";
import { basename, delimiter, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { inspectProviderImages, loadImageCases } from "./rpc-text-baseline/images.mjs";
import { payload } from "./coding-agent-benchmark-payload.mjs";
import { checkPeakRss, positiveInteger, workloadName } from "./coding-agent-benchmark-suite.mjs";
import { readPostGc } from "./tool-results-auto-compaction/post-gc.mjs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vendoredPi = join(root, "vendor/pi");
const requireVendoredPi = createRequire(join(vendoredPi, "package.json"));
const builtins = ["llama.cpp", "codemode", "tool-search", "mcp"];

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function loadScenario(scenarioPath, runnerMeasurement) {
  const name = basename(scenarioPath, extname(scenarioPath));
  const scenario = { name, tools: {}, toolCalls: [], ...requireVendoredPi("yaml").parse(readFileSync(scenarioPath, "utf8")) };
  check(!runnerMeasurement || scenario.measurement === undefined || scenario.measurement === runnerMeasurement,
    `${scenarioPath}: declared measurement '${scenario.measurement}' does not match the ${runnerMeasurement} runner`);
  if (scenario.postGcEvery !== undefined) {
    check((scenario.measurement ?? runnerMeasurement) !== "timing", "Timing scenarios cannot set postGcEvery");
    positiveInteger(scenario.postGcEvery, "scenario.postGcEvery");
  }
  if (scenario.imageInputs !== undefined) {
    check((scenario.measurement ?? runnerMeasurement) !== "memory", "Image inputs require the timing runner");
    scenario.imageInputs = { placement: "prompt", cases: loadImageCases(scenario, scenarioPath) };
  }
  if (scenario.peakRss !== undefined) {
    check(typeof scenario.peakRss === "boolean", "peakRss must be a boolean");
    check(!scenario.peakRss || ((scenario.measurement ?? runnerMeasurement) !== "memory" && scenario.promptCount === 1),
      "peakRss requires a one-prompt timing scenario");
  }
  return scenario;
}

// The scenario, not the choice of runner, owns the result directory.
export function scenarioResultsDir(scenario, outputRoot = join(root, "benchmark_results")) {
  const name = workloadName(scenario);
  check(typeof scenario.name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name),
    "scenario.name must be a directory-safe identifier (letters, digits, '.', '_' or '-')");
  return resolve(outputRoot, name);
}

async function runRpcScenario(args, options, manifest, requireClient, image) {
  const { attachJsonlLineReader, serializeJsonLine } = requireClient("./packages/coding-agent/dist/modes/rpc/jsonl.js");
  const child = spawn(process.execPath, args, { ...options, stdio: ["pipe", "pipe", "inherit"] });
  const { scenario, snapshots, postGcEvery } = manifest;
  const timing = manifest.measurement === "timing" && !manifest.imageProbe ? { elapsedMs: 0, promptMs: [] } : undefined;
  // Count the events Pi already sends, without installing workload observers in the child.
  const counts = { prompts: 0, turns: 0, toolCalls: 0, compactions: 0 };
  if (!timing) counts.compactionAttempts = 0;
  manifest.counts = counts;
  let firstSentAt;
  let pending;
  let failure;
  let killTimer;
  let closing = false;
  let activeCompaction;
  let requestId = 0;

  function complete(data) {
    pending.resolve(data);
    pending = undefined;
  }
  function fail(error) {
    if (failure) return;
    failure = error;
    pending?.reject(error);
    killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  }
  const exited = new Promise((resolveExit) => {
    child.once("error", fail);
    child.once("close", (code, signal) => {
      manifest.exit = { code, signal };
      if (!closing) fail(new Error(`Pi exited unexpectedly (code=${code}, signal=${signal})`));
      resolveExit();
    });
  });
  child.stdin.on("error", fail);
  child.stdout.on("error", fail);
  attachJsonlLineReader(child.stdout, (line) => {
    try {
      // Pi flushes an unterminated tail from its end handler; RPC records must end in LF.
      check(!child.stdout.readableEnded, "Unterminated RPC stdout record");
      const event = JSON.parse(line);
      if (event.type === "response") {
        check(pending && !pending.started && event.id === pending.id && event.command === pending.type, "Unexpected RPC response");
        check(event.success === true, event.error ?? "RPC command failed");
        const { disposition } = pending;
        check(!disposition || event.data?.disposition === disposition, `Expected '${disposition}' prompt, got '${event.data?.disposition}'`);
        if (disposition === "started") {
          pending.started = true;
          pending.timer.refresh();
        } else complete(event.data);
      } else if (event.type === "agent_settled") {
        check(!event.aborted, "Agent aborted");
        check(!activeCompaction && pending?.started, "Unexpected agent_settled");
        if (timing) {
          const settledAt = performance.now();
          timing.promptMs.push(settledAt - pending.sentAt);
          timing.elapsedMs = settledAt - firstSentAt;
        }
        counts.prompts++;
        if (counts.toolCalls !== counts.prompts * scenario.toolCallsPerPrompt || counts.turns !== counts.prompts + counts.toolCalls) {
          throw new Error(`Unexpected workload at prompt ${counts.prompts}: ${counts.turns} turns, ${counts.toolCalls} tool calls`);
        }
        complete();
      } else if (event.type === "turn_end") {
        check(event.message?.role === "assistant" && ["stop", "toolUse"].includes(event.message.stopReason),
          event.message?.errorMessage ?? "Unexpected turn outcome");
        counts.turns++;
      } else if (event.type === "tool_execution_end") {
        check(event.isError === false, `Tool ${event.toolName} failed`);
        counts.toolCalls++;
      } else if (event.type === "extension_error") {
        throw new Error(`Extension error (${event.event}): ${event.error}`);
      } else if (event.type === "compaction_start") {
        check(!activeCompaction, "Unpaired compaction_start");
        activeCompaction = event.reason;
        if (!timing) counts.compactionAttempts++;
      } else if (event.type === "compaction_end") {
        check(activeCompaction && activeCompaction === event.reason, "Unpaired compaction_end");
        check(event.aborted === false && !event.errorMessage && event.result, event.errorMessage ?? "Compaction failed");
        activeCompaction = undefined;
        counts.compactions++;
      } else if (event.type.startsWith("auto_retry_") || event.type.startsWith("summarization_retry_")) {
        throw new Error(`Unexpected retry: ${event.type}`);
      } else if (event.type === "extension_ui_request") {
        check(event.method === "notify" && event.notifyType !== "error", `Unexpected extension UI: ${event.message ?? event.method}`);
      }
    } catch (error) { fail(error); }
  });

  async function sendRpcCommand(command, disposition) {
    if (failure) throw failure;
    const id = String(++requestId);
    const timer = setTimeout(() => fail(new Error(`Timed out waiting for ${pending.started ? "agent_settled" : command.type}`)), 120_000);
    try {
      return await new Promise((resolve, reject) => {
        pending = { id, type: command.type, disposition, started: false, resolve, reject, timer };
        const line = serializeJsonLine({ id, ...command });
        if (timing && disposition === "started") {
          pending.sentAt = performance.now();
          firstSentAt ??= pending.sentAt;
        }
        child.stdin.write(line);
      });
    } finally { clearTimeout(timer); pending = undefined; }
  }

  const remaining = new Set(snapshots);
  async function snapshot(selector) {
    if (!remaining.has(selector)) return;
    await sendRpcCommand({ type: "prompt", message: `/memory-benchmark-snapshot ${selector.replace(":", "-")}` }, "handled");
    remaining.delete(selector);
  }

  try {
    const state = await sendRpcCommand({ type: "get_state" });
    check(state?.model?.provider === "faux" && state.model.id === "faux-1", "Pi did not select faux/faux-1");
    check(state.isStreaming === false && state.isCompacting === false && state.pendingMessageCount === 0,
      "Pi is not ready and idle");
    check(state.autoCompactionEnabled === scenario.compaction.enabled && !state.sessionFile, "Unexpected session settings");
    if (manifest.measurement === "timing") manifest.model = state.model;
    if (scenario.imageCase) {
      check(state.model.input?.includes("image") && isDeepStrictEqual(state.model.inputLimits, scenario.model.inputLimits),
        "Pi does not support the requested image model profile");
    }
    if (scenario.peakRss) await sendRpcCommand({ type: "prompt", message: "/benchmark-rss-ready" }, "handled");
    if (remaining.size) await snapshot("ready");
    for (let prompt = 1; prompt <= scenario.promptCount; prompt++) {
      const compactionsBefore = counts.compactions;
      const message = payload(scenario.prompt.bytes, scenario.seed, "prompt", prompt);
      await sendRpcCommand({ type: "prompt", message, ...(image && { images: [image] }) }, "started");
      // A started prompt completes on agent_settled. Measure before any snapshot at the same prompt.
      if (postGcEvery && (prompt % postGcEvery === 0 || prompt === scenario.promptCount)) {
        const checkpoint = { prompt: counts.prompts, turn: counts.turns, compactions: counts.compactions };
        await sendRpcCommand({ type: "prompt", message: `/memory-benchmark-post-gc ${JSON.stringify(checkpoint)}` }, "handled");
      }
      if (remaining.size) {
        await snapshot(`prompt:${prompt}`);
        for (let ordinal = compactionsBefore + 1; ordinal <= counts.compactions; ordinal++) {
          await snapshot(`compaction:${ordinal}`);
        }
      }
    }
    if (remaining.size) await snapshot("end");
    check(remaining.size === 0, `Snapshot checkpoints never reached: ${[...remaining].join(", ")}`);
  } catch (error) { fail(error); }

  closing = true;
  child.stdin.end();
  const shutdownTimer = setTimeout(() => fail(new Error("Timed out waiting for Pi shutdown")), 120_000);
  await exited;
  clearTimeout(shutdownTimer);
  clearTimeout(killTimer);
  if (failure) throw failure;
  check(manifest.exit.code === 0 && !manifest.exit.signal, `Pi failed to exit cleanly: ${JSON.stringify(manifest.exit)}`);
  manifest.finished = true;
  return timing;
}

export function createRunDirectory(resultsDir, name) {
  mkdirSync(resultsDir, { recursive: true });
  for (let n = 1; ; n++) {
    const outDir = join(resultsDir, n === 1 ? name : `${name}-run-${n}`);
    try {
      mkdirSync(outDir);
      return outDir;
    } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
}

function piHead(piRoot) {
  return execFileSync("git", ["-C", piRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

export async function runBenchmark({ piRoot, piVersion, piRevision, outDir, scenarioPath, scenario, extensionPath, summarizeTiming,
  measurement = "memory", snapshots = [], traceGc = false, diagnostics = false, postGcEvery,
  rpcClientRoot = piRoot, rpcClientRevision = piRevision, image, photonVersion, imageProbe = false, imageVerification }) {
  const timingOnly = measurement === "timing";
  check(!timingOnly || (!snapshots.length && !traceGc && !diagnostics && postGcEvery === undefined), "Timing runs cannot collect heap profiles");
  const cliPath = join(piRoot, "packages/coding-agent/dist/cli.js");
  check(existsSync(cliPath), "Build Pi first: cd vendor/pi && npm ci --ignore-scripts && npm run build");
  const requireClient = createRequire(join(rpcClientRoot, "package.json"));
  const manifestPath = join(outDir, "manifest.json");
  const manifest = {
    version: 1, scenarioPath, scenario, startedAt: new Date().toISOString(), nodeVersion: process.version,
    host: `${hostname()} · ${type()} ${release()} ${process.arch} (${cpus()[0]?.model ?? "unknown CPU"})`,
    nodeExecutable: process.execPath, requestedModel: "faux/faux-1",
    piVersion, piRevision, rpcClientRevision, measurement, postGcEvery, photonVersion, imageVerification,
    ...(imageProbe && { imageProbe }),
    ...(!timingOnly && { diagnostics: diagnostics || !postGcEvery || traceGc || snapshots.length > 0 }),
    cliPath, builtins, snapshots, ...(traceGc ? { gcTrace: {} } : {}), success: false,
    expected: { prompts: scenario.promptCount, turns: scenario.promptCount * (scenario.toolCallsPerPrompt + 1),
      toolCalls: scenario.promptCount * scenario.toolCallsPerPrompt, ...(!scenario.compaction.enabled && { compactions: 0 }) },
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  const temporary = mkdtempSync(join(tmpdir(), "pi-benchmark-"));
  const statePath = join(temporary, "worker.json");
  let error;
  try {
    if (imageVerification?.failure) throw new Error(imageVerification.failure);
    const home = join(temporary, "home");
    const workspace = join(temporary, "workspace");
    const agentDir = join(temporary, "agent");
    const tempDir = join(temporary, "tmp");
    for (const path of [home, workspace, agentDir, tempDir]) mkdirSync(path);
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ compaction: { enabled: scenario.compaction.enabled } }));
    // Node trace events go to a file; V8's --trace-gc would write into the RPC stdout stream.
    const traceFlags = traceGc ? [
      "--trace-events-enabled", "--trace-event-categories=v8",
      "--trace-event-file-pattern=" + join(outDir, "gc-trace.${rotation}.json"),
    ] : [];
    const args = [
      ...(snapshots.length || postGcEvery ? ["--expose-gc"] : []), ...traceFlags, cliPath, "--mode", "rpc", "--no-session",
      "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
      ...builtins.flatMap((name) => ["-e", `builtin:${name}`]),
      "-e", extensionPath,
      "--model", manifest.requestedModel,
      ...(scenario.toolCallsPerPrompt ? ["--tools", Object.keys(scenario.tools).join(",")] : ["--no-tools"]),
    ];
    const env = {
      PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
      HOME: home, USERPROFILE: home, TMPDIR: tempDir, TMP: tempDir, TEMP: tempDir,
      XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
      PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1",
      PI_MEMORY_BENCHMARK_PI_ROOT: piRoot, PI_MEMORY_BENCHMARK_MANIFEST: manifestPath, PI_MEMORY_BENCHMARK_STATE: statePath,
    };
    for (const key of ["SystemRoot", "WINDIR"]) if (process.env[key]) env[key] = process.env[key];
    const timing = await runRpcScenario(args, { cwd: workspace, env }, manifest, requireClient, image);
    if (imageProbe) manifest.imageVerification = inspectProviderImages(JSON.parse(readFileSync(statePath, "utf8")));
    if (scenario.peakRss) {
      manifest.peakRssKiB = JSON.parse(readFileSync(statePath, "utf8"));
      checkPeakRss(manifest.peakRssKiB);
    }
    if (timing) {
      check(timing.promptMs.length === scenario.promptCount, "Missing prompt timing samples");
      manifest.timing = summarizeTiming(timing, manifest.counts.turns);
      writeFileSync(join(outDir, "timings.json"), `${JSON.stringify(timing)}\n`, { flag: "wx" });
    }
  } catch (caught) {
    error = caught;
  } finally {
    try {
      if (!timingOnly) {
        const { counts, ...worker } = JSON.parse(readFileSync(statePath, "utf8"));
        Object.assign(manifest, worker);
        // Worker metadata supplements, but never replaces, the RPC workload counts.
        manifest.counts = { ...counts, ...manifest.counts };
      }
      if (traceGc) {
        manifest.gcTrace.files = readdirSync(outDir).filter(name => /^gc-trace\.\d+\.json$/.test(name))
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      }
      check(manifest.finished && !manifest.failure, manifest.failure ?? "Worker did not finish");
      for (const [key, expected] of Object.entries(manifest.expected)) {
        check(manifest.counts[key] === expected, `Expected ${expected} ${key}, got ${manifest.counts[key]}`);
      }
      if (postGcEvery !== undefined) manifest.postGc = readPostGc(outDir, manifest).score;
      if (traceGc) {
        check(manifest.gcTrace.files.length > 0, "Missing V8 trace output");
        check(Number.isSafeInteger(manifest.gcTrace.readyUs), "Missing V8 trace clock baseline");
      }
    } catch (caught) {
      error ??= caught;
    }
    manifest.counts ??= { prompts: 0, turns: 0, toolCalls: 0, compactions: 0 };
    manifest.success = !error;
    if (error) manifest.failure = error.message;
    manifest.endedAt = new Date().toISOString();
    try { writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`); }
    finally { rmSync(temporary, { recursive: true, force: true }); }
  }
  const { prompts, turns, toolCalls, compactions } = manifest.counts;
  if (!imageProbe) console.log(`${manifest.success ? "Completed" : "Failed"}: ${prompts} prompts, ${turns} turns, ` +
    `${toolCalls} tool calls, ${compactions} completed compactions\n${manifestPath}`);
  for (const file of manifest.gcTrace?.files ?? []) console.log(join(outDir, file));
  if (error) throw error;
  return manifest;
}

function releaseRevisions(versions, git) {
  if (!versions.length) return [];
  const installed = new Set(git(["tag", "--list", ...versions], { encoding: "utf8" }).trim().split("\n"));
  const missing = versions.filter(version => !installed.has(version));
  if (missing.length) {
    git(["fetch", "--no-tags", "origin", ...missing.map(version => `refs/tags/${version}:refs/tags/${version}`)], { stdio: "inherit" });
  }
  return versions.map(version => [version, git(["rev-parse", "--verify", `refs/tags/${version}^{commit}`], { encoding: "utf8" }).trim()]);
}

function commitRevision(sha, git) {
  // Match objects, not branches or tags with hex names. Ignore non-commit prefix collisions.
  const lookup = () => {
    const matches = git(["rev-parse", `--disambiguate=${sha}`], { encoding: "utf8" }).trim();
    if (!matches) return [];
    return git(["cat-file", "--batch-check"], { input: matches + "\n", encoding: "utf8" })
      .split("\n").filter(line => line.includes(" commit ")).map(line => line.split(" ")[0]);
  };
  let commits = lookup();
  check(commits.length <= 1, `Ambiguous commit ${sha} in vendor/pi; specify the full SHA`);
  if (!commits.length && sha.length === 40) {
    try { git(["fetch", "--no-tags", "origin", sha], { stdio: "pipe" }); }
    catch { /* Check availability below and give actionable instructions for fork commits. */ }
    commits = lookup();
  }
  const hint = sha.length === 40 ? "Could not fetch the commit from origin." : "Supply the full SHA to fetch from origin.";
  check(commits.length === 1, `Unknown commit ${sha} in vendor/pi. ${hint} Try ` +
    '"git -C vendor/pi fetch origin refs/pull/<number>/head" or "git -C vendor/pi fetch <fork-url> <branch>" and retry.');
  return commits[0];
}

export function buildRelease(piRoot, piVersion, revision, logPath) {
  const log = openSync(logPath, "wx");
  const stdio = ["ignore", log, log];
  try {
    writeFileSync(log, `Pi ${piVersion} (${revision})\n`);
    execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", vendoredPi, piRoot], { stdio });
    execFileSync("git", ["checkout", "--quiet", "--detach", revision], { cwd: piRoot, stdio });
    execFileSync("npm", ["ci", "--ignore-scripts", "--no-fund", "--no-audit"], { cwd: piRoot, stdio });
    execFileSync("npm", ["run", "build"], { cwd: piRoot, stdio });
  } catch (error) {
    throw new Error(`${error.message}; see ${logPath}`, { cause: error });
  } finally { closeSync(log); }
}

// A local checkout is already built; pinned tags and commits are built once by the caller.
export function piTargets(scenario, checkout = vendoredPi) {
  const versions = scenario.piVersions;
  if (versions === undefined) {
    const piRevision = piHead(checkout);
    const { version } = JSON.parse(readFileSync(join(checkout, "packages/coding-agent/package.json"), "utf8"));
    const versionLabel = typeof version === "string" && /^[0-9A-Za-z.+-]+$/.test(version) ? `v${version}` : "pi";
    const label = `${versionLabel}-${piRevision.slice(0, 9)}`;
    return [{ label, piVersion: label, piRevision, piRoot: checkout }];
  }
  check(Array.isArray(versions) && versions.length > 0 && versions.every(version =>
    typeof version === "string" && /^(?:v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)|[a-fA-F0-9]{4,40})$/.test(version)),
    "piVersions must be a non-empty list of stable release tags (e.g. v1.7.0) or commit SHAs");
  check(new Set(versions).size === versions.length, "Duplicate target in piVersions");
  const git = (args, options) => execFileSync("git", ["-C", checkout, ...args], options);
  const tags = new Map(releaseRevisions(versions.filter(v => v.startsWith("v")), git));
  const targets = versions.map(version => {
    const piRevision = tags.get(version) ?? commitRevision(version.toLowerCase(), git);
    const label = tags.has(version) ? version : piRevision;
    return { label, piVersion: label, piRevision };
  });
  check(new Set(targets.map(t => t.label)).size === targets.length, "Duplicate resolved target in piVersions");
  return targets;
}
