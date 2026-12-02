#!/usr/bin/env node
// One isolated Pi CLI process, driven over RPC; heap measurements live in the extension.
import { spawn, execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { payload } from "./coding-agent-memory-payload.mjs";
import { writeMemoryReports } from "./plot-coding-agent-memory.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vendoredPi = join(root, "vendor/pi");
const requireVendoredPi = createRequire(join(vendoredPi, "package.json"));
const builtins = ["llama.cpp", "codemode", "tool-search", "mcp"];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Parse the --snapshots list of idle checkpoints, e.g. ready,prompt:10,end.
function parseSnapshotSelectors(value, promptCount) {
  if (value === undefined) return [];
  const selectors = value.split(",");
  check(new Set(selectors).size === selectors.length, "Duplicate snapshot selector");
  for (const selector of selectors) {
    check(/^(ready|end|prompt:[1-9]\d*|compaction:[1-9]\d*)$/.test(selector), `Invalid snapshot selector: ${selector}`);
    if (selector.includes(":")) {
      const [kind, ordinal] = selector.split(":");
      check(Number.isSafeInteger(Number(ordinal)), `Invalid snapshot ordinal: ${selector}`);
      check(kind !== "prompt" || Number(ordinal) <= promptCount, `Snapshot prompt exceeds promptCount: ${selector}`);
    }
  }
  return selectors;
}

async function runRpcScenario(args, options, manifest, requirePi) {
  const { attachJsonlLineReader, serializeJsonLine } = requirePi("./packages/coding-agent/dist/modes/rpc/jsonl.js");
  const child = spawn(process.execPath, args, { ...options, stdio: ["pipe", "pipe", "inherit"] });
  const { scenario, snapshots } = manifest;
  let pending;
  let failure;
  let killTimer;
  let closing = false;
  let activeCompaction;
  let completedCompactions = 0;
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
        complete();
      } else if (event.type === "extension_error") {
        throw new Error(`Extension error (${event.event}): ${event.error}`);
      } else if (event.type === "compaction_start") {
        check(!activeCompaction, "Unpaired compaction_start");
        activeCompaction = event.reason;
      } else if (event.type === "compaction_end") {
        check(activeCompaction && activeCompaction === event.reason, "Unpaired compaction_end");
        check(event.aborted === false && !event.errorMessage && event.result, event.errorMessage ?? "Compaction failed");
        activeCompaction = undefined;
        completedCompactions++;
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
        child.stdin.write(serializeJsonLine({ id, ...command }));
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
    await snapshot("ready");
    for (let prompt = 1; prompt <= scenario.promptCount; prompt++) {
      const compactionsBefore = completedCompactions;
      const message = payload(scenario.prompt.bytes, scenario.seed, "prompt", prompt);
      await sendRpcCommand({ type: "prompt", message }, "started");
      await snapshot(`prompt:${prompt}`);
      for (let ordinal = compactionsBefore + 1; ordinal <= completedCompactions; ordinal++) {
        await snapshot(`compaction:${ordinal}`);
      }
    }
    await snapshot("end");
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
}

function createRunDirectory(resultsDir, name) {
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

async function runBenchmark({ piRoot, piVersion, piRevision = piHead(piRoot), outDir, scenarioPath, scenario, snapshots, traceGc }) {
  const cliPath = join(piRoot, "packages/coding-agent/dist/cli.js");
  check(existsSync(cliPath), "Build Pi first: cd vendor/pi && npm ci --ignore-scripts && npm run build");
  const requirePi = createRequire(join(piRoot, "package.json"));
  const manifestPath = join(outDir, "manifest.json");
  const manifest = {
    version: 1, scenarioPath, scenario, startedAt: new Date().toISOString(), nodeVersion: process.version,
    piVersion, piRevision,
    cliPath, builtins, snapshots, ...(traceGc ? { gcTrace: {} } : {}), success: false,
    expected: { prompts: scenario.promptCount, turns: scenario.promptCount * (scenario.toolCallsPerPrompt + 1),
      toolCalls: scenario.promptCount * scenario.toolCallsPerPrompt },
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  const temporary = mkdtempSync(join(tmpdir(), "pi-memory-benchmark-"));
  const statePath = join(temporary, "worker.json");
  let error;
  try {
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
      ...(snapshots.length ? ["--expose-gc"] : []), ...traceFlags, cliPath, "--mode", "rpc", "--no-session",
      "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
      ...builtins.flatMap((name) => ["-e", `builtin:${name}`]),
      "-e", join(root, "scripts/coding-agent-memory-extension.mjs"), "--model", "faux/faux-1",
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
    await runRpcScenario(args, { cwd: workspace, env }, manifest, requirePi);
  } catch (caught) {
    error = caught;
  } finally {
    try {
      if (existsSync(statePath)) Object.assign(manifest, JSON.parse(readFileSync(statePath, "utf8")));
      if (traceGc) {
        manifest.gcTrace.files = readdirSync(outDir).filter(name => /^gc-trace\.\d+\.json$/.test(name))
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      }
      check(manifest.finished && !manifest.failure, manifest.failure ?? "Worker did not finish");
      for (const [key, expected] of Object.entries(manifest.expected)) {
        check(manifest.counts[key] === expected, `Expected ${expected} ${key}, got ${manifest.counts[key]}`);
      }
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
  console.log(`${manifest.success ? "Completed" : "Failed"}: ${prompts} prompts, ${turns} turns, ` +
    `${toolCalls} tool calls, ${compactions} completed compactions\n${manifestPath}`);
  for (const file of manifest.gcTrace?.files ?? []) console.log(join(outDir, file));
  if (error) throw error;
  try { console.log(writeMemoryReports(outDir).join("\n")); }
  catch (plotError) { console.warn(`Benchmark completed, but report generation failed: ${plotError.message}`); }
}

function releaseRevisions(versions) {
  const git = (args, options) => execFileSync("git", ["-C", vendoredPi, ...args], options);
  const installed = new Set(git(["tag", "--list", ...versions], { encoding: "utf8" }).trim().split("\n"));
  const missing = versions.filter(version => !installed.has(version));
  if (missing.length) {
    git(["fetch", "--no-tags", "origin", ...missing.map(version => `refs/tags/${version}:refs/tags/${version}`)], { stdio: "inherit" });
  }
  return versions.map(version => [version, git(["rev-parse", "--verify", `refs/tags/${version}^{commit}`], { encoding: "utf8" }).trim()]);
}

function buildRelease(piRoot, piVersion, revision, logPath) {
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

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    scenario: { type: "string" }, "out-dir": { type: "string" }, snapshots: { type: "string" },
    "trace-gc": { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/benchmark-coding-agent-memory.mjs --scenario <file.yaml> [--out-dir <directory>]\n" +
      "  --trace-gc   Write V8 GC trace events to gc-trace.*.json without forcing GC\n" +
      "  --snapshots ready,prompt:10,compaction:1,end   Also force GC and save heap snapshots at these checkpoints\n" +
      "Set piVersions to a list of release tags, or omit it to use the built vendor/pi checkout.\n" +
      "Runs go in version-named folders under benchmark_results/ by default.");
    return;
  }
  check(values.scenario, "--scenario is required");
  check(values["out-dir"] !== "", "--out-dir must not be empty");
  const scenarioPath = resolve(values.scenario);
  const scenario = { tools: {}, toolCalls: [], ...requireVendoredPi("yaml").parse(readFileSync(scenarioPath, "utf8")) };
  const resultsDir = values["out-dir"] === undefined ? join(root, "benchmark_results") : resolve(values["out-dir"]);
  const snapshots = parseSnapshotSelectors(values.snapshots, scenario.promptCount);
  const traceGc = values["trace-gc"] ?? false;
  check(!traceGc || !/\$\{(?:pid|rotation)\}/.test(resultsDir), "GC trace output directory cannot contain ${pid} or ${rotation}");
  const options = { scenarioPath, scenario, snapshots, traceGc };
  const versions = scenario.piVersions;
  if (versions === undefined) {
    const piRevision = piHead(vendoredPi);
    const { version } = requireVendoredPi("./packages/coding-agent/package.json");
    const versionLabel = typeof version === "string" && /^[0-9A-Za-z.+-]+$/.test(version) ? `v${version}` : "pi";
    const outDir = createRunDirectory(resultsDir, `${versionLabel}-${piRevision.slice(0, 9)}`);
    await runBenchmark({ ...options, piRoot: vendoredPi, piRevision, outDir });
    return;
  }
  check(Array.isArray(versions) && versions.length > 0 && versions.every(version =>
    typeof version === "string" && /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)),
    "piVersions must be a non-empty list of stable release tags (e.g. v1.7.0)");
  check(new Set(versions).size === versions.length, "Duplicate tag in piVersions");
  const failures = [];
  for (const [piVersion, revision] of releaseRevisions(versions)) {
    const outDir = createRunDirectory(resultsDir, piVersion);
    const piRoot = mkdtempSync(join(tmpdir(), "pi-benchmark-build-"));
    console.log(`Benchmarking ${piVersion} (${revision.slice(0, 9)}) in ${outDir}`);
    try {
      buildRelease(piRoot, piVersion, revision, join(outDir, "build.log"));
      await runBenchmark({ ...options, piRoot, piVersion, outDir });
    } catch (error) {
      failures.push(piVersion);
      console.error(`${piVersion}: ${error.message}`);
    } finally { rmSync(piRoot, { recursive: true, force: true }); }
  }
  check(failures.length === 0, `Failed Pi versions: ${failures.join(", ")}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
