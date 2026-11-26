#!/usr/bin/env node
// One isolated Pi CLI process, driven over RPC; heap measurements live in the extension.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { payload } from "./coding-agent-memory-payload.mjs";
import { writeMemoryChart } from "./plot-coding-agent-memory.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const piRoot = join(root, "vendor/pi");
const requirePi = createRequire(join(piRoot, "package.json"));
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

async function runRpcScenario(args, options, manifest) {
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

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    scenario: { type: "string" }, "out-dir": { type: "string" }, snapshots: { type: "string" },
    help: { type: "boolean", short: "h" },
  } });
  if (values.help) {
    console.log("Usage: node scripts/benchmark-coding-agent-memory.mjs --scenario <file.yaml> --out-dir <directory>\n" +
      "  --snapshots ready,prompt:10,compaction:1,end   Also force GC and save heap snapshots at these checkpoints\n" +
      "Requires a built vendor/pi checkout. The output directory must be new or empty.");
    return;
  }
  check(values.scenario && values["out-dir"], "--scenario and --out-dir are required");
  const scenarioPath = resolve(values.scenario);
  const scenario = { tools: {}, toolCalls: [], ...requirePi("yaml").parse(readFileSync(scenarioPath, "utf8")) };
  const snapshots = parseSnapshotSelectors(values.snapshots, scenario.promptCount);
  const cliPath = join(piRoot, "packages/coding-agent/dist/cli.js");
  check(existsSync(cliPath), "Build Pi first: cd vendor/pi && npm ci --ignore-scripts && npm run build");
  const outDir = resolve(values["out-dir"]);
  mkdirSync(outDir, { recursive: true });
  check(readdirSync(outDir).length === 0, `Output directory must be empty: ${outDir}`);
  const manifestPath = join(outDir, "manifest.json");
  const manifest = {
    version: 1, scenarioPath, scenario, startedAt: new Date().toISOString(), nodeVersion: process.version,
    piRevision: execFileSync("git", ["-C", piRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    cliPath, builtins, snapshots, success: false,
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
    const args = [
      ...(snapshots.length ? ["--expose-gc"] : []), cliPath, "--mode", "rpc", "--no-session",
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
      PI_MEMORY_BENCHMARK_MANIFEST: manifestPath, PI_MEMORY_BENCHMARK_STATE: statePath,
    };
    for (const key of ["SystemRoot", "WINDIR"]) if (process.env[key]) env[key] = process.env[key];
    await runRpcScenario(args, { cwd: workspace, env }, manifest);
  } catch (caught) {
    error = caught;
  } finally {
    try {
      if (existsSync(statePath)) Object.assign(manifest, JSON.parse(readFileSync(statePath, "utf8")));
      check(manifest.finished && !manifest.failure, manifest.failure ?? "Worker did not finish");
      for (const [key, expected] of Object.entries(manifest.expected)) {
        check(manifest.counts[key] === expected, `Expected ${expected} ${key}, got ${manifest.counts[key]}`);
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
  if (error) throw error;
  try { console.log(writeMemoryChart(outDir)); }
  catch (plotError) { console.warn(`Benchmark completed, but chart generation failed: ${plotError.message}`); }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
