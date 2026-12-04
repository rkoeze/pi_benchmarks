# Pi coding agent memory benchmark plan

Run hundreds or thousands of model turns in one Pi coding-agent session. Use a YAML scenario to drive a fake streaming model and canned tools through Pi’s normal session and compaction paths. Record one small heap checkpoint per completed model turn and two per compaction. Use GC traces to identify collections and heap snapshots to investigate growth that repeats across runs.

## Implementation scope

The [memory runner](../scripts/tool-results-auto-compaction/run.mjs) uses the [shared RPC driver](../scripts/coding-agent-benchmark.mjs) to drive one fresh Pi process per trial, with the same [workload fixture](../scripts/coding-agent-benchmark-fixture.mjs) for each. The [memory extension](../scripts/tool-results-auto-compaction/memory-extension.mjs) measures that workload inside Pi. To compare speed without heap instrumentation, use the [separate timing benchmark](pi-coding-agent-timing-benchmark.md). Both use the same [seeded payload generator](../scripts/coding-agent-benchmark-payload.mjs); a separate [plotter](../scripts/tool-results-auto-compaction/plot-memory.mjs) reads the saved results. Reuse Pi’s CLI, RPC protocol, faux provider, and extension hooks rather than modifying Pi.

## Runner

- Launch the built CLI from `vendor/pi` with `--mode rpc --no-session`, following the startup profiler’s RPC path. The runner drives prompts over RPC, and the extension samples heap inside the Pi process. Measurements include the CLI’s RPC event serialization. [Startup profiler](../vendor/pi/scripts/profile-coding-agent-node.mjs#L350) · [RPC event output](../vendor/pi/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L330)
- Give the child a temporary home, an empty workspace as its working directory, a temporary `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1`, and `PI_SKIP_VERSION_CHECK=1`. Use a controlled environment to keep caller configuration and provider credentials out of the run. Write only `compaction.enabled` to the temporary agent directory’s `settings.json`. Let Pi use its normal file-backed credential store, which starts empty. `--no-session` keeps one in-memory session for the run. Pi supplies its default compaction budgets, system prompt, retry policy, and cache-warming mode. [CLI session setup](../vendor/pi/packages/coding-agent/src/main.ts#L400) · [Credential storage](../vendor/pi/packages/coding-agent/src/core/model-runtime.ts#L218)
- Disable local discovery with `--no-extensions --no-skills --no-prompt-templates --no-themes --no-context-files`. Explicitly load the shipped built-ins through `-e builtin:<name>` and the benchmark extension through `-e <path>`. Before launch, the runner writes `manifest.json`. The extension reads the scenario and snapshot selectors from that file via `PI_MEMORY_BENCHMARK_MANIFEST`. Select `--model faux/faux-1` and allowlist the canned tools with `--tools`, or use `--no-tools` for a text-only run. Record the model and active tools in the manifest. [CLI flags](../vendor/pi/packages/coding-agent/src/cli/args.ts#L318) · [Built-in extensions](../vendor/pi/packages/coding-agent/src/extensions/index.ts#L7)
- Use `get_state` to verify readiness, the selected model, and the compaction setting. For each prompt, require a successful `started` response and an `agent_settled` event with `aborted: false` before sending the next. Drain stdout continuously and retain only scalar counters and status. Close stdin after the last prompt settles and any requested post-GC measurements or snapshots finish, then check the child’s exit status. Count model turns across the session and compaction summary requests separately. [RPC run lifecycle](../vendor/pi/packages/coding-agent/docs/rpc.md#L58)

From the repository root, initialize the submodule and install its dependencies so the runner can read YAML:

```sh
git submodule update --init vendor/pi
(cd vendor/pi && npm ci --ignore-scripts)
```

With `piVersions` set, the runner fetches any missing release tags from Pi’s `origin`, then installs and builds each tag in a disposable checkout. Builds need network access; the measured Pi processes use the offline faux provider. The runner tests the versions in order without changing the submodule pin. Omit `piVersions` to test only `vendor/pi`: build it with `(cd vendor/pi && npm run build)` before the first run and whenever the pin changes. That single-checkout mode records Git `HEAD` but cannot verify that the compiled CLI matches it.

Run the [tool/compaction fixture](../scenarios/tool-results-auto-compaction.yaml) from the repository root (or select another YAML with `--scenario`):

```sh
node scripts/tool-results-auto-compaction/run.mjs
```

Ordinary single runs go under `benchmark_results/<scenario-name>/memory/<release>/`, for example `benchmark_results/tool-results-auto-compaction/memory/v1.7.0/`. A repeat run gets a suffix like `v1.7.0-run-2/` so it does not overwrite earlier results. When benchmarking the vendored checkout instead of a release, the name includes its package version and commit (e.g. `v1.7.0-c61040c27/`). Release builds write `build.log` inside their run folder. Use `--out-dir <results-root>` to replace `benchmark_results/` while retaining the scenario and measurement subfolders. If one release fails, the runner keeps earlier results, tries the remaining releases, and exits nonzero.

## YAML scenario

```yaml
version: 1
name: tool-results-auto-compaction
piVersions: [v1.3.0, v1.4.0, v1.5.0, v1.6.0, v1.7.0, v1.8.0]
promptCount: 2000
toolCallsPerPrompt: 1
seed: 42

prompt: { bytes: 32 }
finalResponse:
  bytes: 256
toolCalls:
  - tool: fixture_read
    args:
      path: { bytes: 64 }

tools:
  fixture_read:
    description: "Return synthetic file contents."
    stringArgs: [path]
    result:
      bytes: 8192

compaction:
  enabled: true
  summaryText: "Fixture inspection through compaction {{compaction}}."
```

- The YAML `name` is the results folder name. Use a directory-safe identifier such as `tool-results-auto-compaction`; if omitted, the YAML filename stem is used.
- `piVersions` is an optional nonempty list of distinct stable release tags. The example selects the first release of each of six minor lines (`v1.3.0` through `v1.8.0`); use exact patch tags if you want different releases.
- `promptCount` sets the number of user prompts. `toolCallsPerPrompt` sets how many tool calls Pi processes before the final text response to each prompt. Start at the first `toolCalls` template for each prompt and cycle through the list in order until the configured count is reached. Set `toolCallsPerPrompt: 0` for a text-only workload, with `toolCalls` and `tools` optional in that case.
- The expected totals are `promptCount × toolCallsPerPrompt` tool calls and `promptCount × (toolCallsPerPrompt + 1)` completed conversation model turns. The example runs 2,000 prompts, 2,000 tool calls, and 4,000 model turns. Changing `toolCallsPerPrompt` to `3` gives 6,000 tool calls and 8,000 model turns with the same 2,000 prompts. Pi determines when to compact.
- Treat fixtures as trusted data. Parse them with the pinned Pi checkout’s `yaml` dependency, without a separate schema validator. Default omitted `tools` and `toolCalls` to `{}` and `[]`. `stringArgs` defines the Pi tool’s parameters; `{{compaction}}` in summary text expands to the 1-based compaction ordinal.
- Generate each user prompt, final reply, tool-call string argument, and tool result as printable ASCII of exactly the configured byte length. For a tool argument, `bytes` measures the value alone before Pi wraps it in the structured call. Seed each payload by scenario seed, payload kind, 1-based prompt or session-wide call ordinal, and argument name where applicable. The runner generates each prompt just before sending it over RPC; the extension generates replies, arguments, call IDs, and results on demand. Canned tools return Pi text content and perform no file, shell, or network operations.

## Fake provider and compaction

1. At extension load, register Pi’s `fauxProvider()` with `pi.registerProvider()` and register the canned tools with `pi.registerTool()`. Use the fake model’s default limits and normal streamed replies with fixed chunk sizes and no artificial token pacing. Wrap `stream` and `streamSimple` to enqueue a freshly constructed reply per request. Return one tool call per assistant response until the configured count is reached, then the final text reply. Set `cacheRetention: "none"` inside the fake provider adapter to avoid retaining a rendered copy of the transcript. Pi still evaluates its normal cache-warming policy, and the stock fake model supplies no cache lifetime. The fake provider’s size-based usage estimate drives the threshold and allocates temporary strings that contribute to raw heap measurements. [Extension API](../vendor/pi/packages/coding-agent/docs/extensions.md#piregisterprovidername-config) · [Faux model defaults](../vendor/pi/packages/ai/src/providers/faux.ts#L485) · [Faux provider usage estimate](../vendor/pi/packages/ai/src/providers/faux.ts#L246) · [Cache-warming eligibility](../vendor/pi/packages/ai/src/cache-warming.ts#L51)
2. Use the Pi session ID to recognize conversation requests. During an active compaction, accept summary requests with the separate routing ID that Pi assigns. Serve the configured summary through the same provider and keep the conversation response cursor unchanged. A split-turn compaction can make two summary calls, so count provider requests and completed compactions independently. [SDK request routing](../vendor/pi/packages/coding-agent/src/core/sdk.ts#L412) · [Summary routing and split turns](../vendor/pi/packages/coding-agent/src/core/compaction/compaction.ts#L618) · [Split-turn compaction](../vendor/pi/packages/coding-agent/src/core/compaction/compaction.ts#L976)
3. Let Pi resolve `reserveTokens` and `keepRecentTokens` from its defaults. The pinned checkout reserves 16,384 tokens and aims to keep 20,000 recent tokens. With the built-in faux model’s 128,000-token context window, threshold compaction can start once usage exceeds 111,616 tokens. Record the resolved model limits and compaction settings in the run manifest. Generate assistant timestamps on demand. Check for a same-millisecond boundary in fast runs since Pi treats assistant timestamps at or before the latest compaction as stale. If reproduced, wait for the clock to advance before stamping the first conversation response after that compaction and record that timing choice. [Compaction defaults](../vendor/pi/packages/coding-agent/src/core/settings-defaults.ts#L9) · [Threshold logic](../vendor/pi/packages/coding-agent/src/core/compaction/compaction.ts#L265) · [Stale usage check](../vendor/pi/packages/coding-agent/src/core/agent-session.ts#L3122)

## Numeric checkpoints

Use synchronous extension hooks to sample `process.memoryUsage().heapUsed` in bytes and `performance.now()` relative to the ready baseline. Take the sample before formatting or writing one scalar JSONL record to a pre-opened file separate from RPC stdout. Keep only counters and the current compaction ordinal. Registering a `turn_end` hook makes Pi build a context preview. Read the active message count from that preview. Read the session entry count at compaction start from the supplied branch and at run end from the session manager. After taking the successful compaction-end heap sample, use one context projection for the active message count and estimated token count. [Turn-end hook](../vendor/pi/packages/coding-agent/docs/extensions.md#L715) · [Compaction hooks](../vendor/pi/packages/coding-agent/docs/extensions.md#session_before_compact--session_compact)

| Checkpoint | When to sample | Additional fields |
| --- | --- | --- |
| `ready` | At extension `session_start`, before the first prompt | Turn and prompt ordinal `0` |
| `turn_end` | On extension `turn_end`, after Pi appends the assistant message and tool results | Prompt and turn ordinals, tool-result count, reported usage tokens, active message count |
| `compaction_start` | On `session_before_compact`, after automatic compaction preparation | Compaction ordinal, reason, last completed turn, `tokensBefore`, session entry count |
| `compaction_end` | On `session_compact` or `session_compact_failed` | Matching ordinal, reason, outcome, summary request count, post-compaction active message count and estimated tokens on success |
| `finished` | On the last prompt’s `agent_settled`, before shutdown | Final prompt, turn, tool, compaction, and session entry counts |

Every row includes the event sequence number, elapsed milliseconds, and heap bytes. A compaction can occur between two responses to one prompt, so use the event sequence to establish ordering. Heap reads do not force garbage collection, so they include temporary allocations. The compaction interval excludes automatic preparation. Count successful `stop` and `toolUse` turns. Treat unexpected stops, tool or compaction errors, extension errors, missing event pairs, and write failures as run failures. Preserve partial output and close the writer on `session_shutdown`. [Automatic compaction events](../vendor/pi/packages/coding-agent/src/core/agent-session.ts#L3280) · [Extension shutdown hook](../vendor/pi/packages/coding-agent/docs/extensions.md#session_shutdown)

The extension writes its counts and runtime settings to a temporary `worker.json` via `PI_MEMORY_BENCHMARK_STATE`. After Pi exits, the runner merges that state into `manifest.json`, checks prompt, turn, and tool-call totals against the requested workload, and records success or failure alongside the scenario, Pi revision, and Node version. Zero completed compactions is valid. Ordinary runs do not force GC or take snapshots.

After each successful run, the runner writes `memory.svg` and a self-contained `memory.html` with the same chart and a table of completed compactions. The chart plots heap usage (MiB) and `activeMessages` by completed model turn, marking each successful compaction. `activeMessages` counts messages in the model’s current context, not the full in-memory transcript: older tool results can remain in memory after compaction. Use `node scripts/tool-results-auto-compaction/plot-memory.mjs <results-directory>` to regenerate both files without rerunning Pi. Point it at a single run’s directory (e.g. `benchmark_results/tool-results-auto-compaction/memory/v1.7.0/`), or pass `--html` to regenerate just the HTML.

Only publish selected runs. `benchmark_results/` is ignored by default; to keep a report in Git, explicitly stage its `memory.html` and `memory.svg` with `git add -f`. Keep manifests, raw checkpoints, build logs, GC traces, and heap snapshots local.

Publish reports directly in the [GitHub Wiki](https://github.com/rkoeze/pi_benchmarks/wiki). In the `pi_benchmarks.wiki.git` checkout, put the SVG in a unique run folder under `images/` and embed it on the report page with a relative link, such as `![Heap and active context by model turn](images/<run>/memory.svg)`. Copy the completed compactions table from `memory.html` into the wiki page as Markdown. Keep separate links on the wiki homepage for the heap usage reports and the RPC timing comparison.

## Post-GC heap growth

To compare the heap remaining after GC rather than a heap peak that depends on when V8 last collected, opt in to fixed-prompt sampling:

```sh
node scripts/tool-results-auto-compaction/run.mjs --post-gc-every 250 --runs 5
```

For the 2,000-prompt workload this measures prompts 250, 500, …, 2,000. The driver waits for each selected prompt to settle and sends a handled extension command, not another conversation turn. Inside Pi the command waits for idle, yields one event-loop turn, forces GC, and immediately reads `process.memoryUsage().heapUsed`. It writes one row to `post-gc.jsonl`: `prompt` (completed prompts), `turn`, `compactions` (successful completions), and `heapBytes`. The final prompt is always sampled exactly once, even off-interval, **after** the ordinary `finished` event. This does not write heap snapshots. If a snapshot is requested at the same prompt, the numeric sample is taken first.

The first checkpoint is a warm baseline. The run score in `manifest.json` (`postGc`) is:

```text
growth in MiB per 1,000 prompts = (final heapBytes − baseline heapBytes) / 2^20
                                  × 1,000 / (final prompt − baseline prompt)
```

For example, 60 MiB at prompt 250 and 74 MiB at prompt 2,000 give 8 MiB per 1,000 prompts. If the interval spans the whole workload, only the final heap is available; the rate is undefined, not zero. Missing, duplicate or out-of-order checkpoints invalidate the run before scoring. The SVG and HTML show the rate and final post-GC MiB together and plot **all samples by completed prompt**, with guides at the actual compaction prompts. A slope summarizes the endpoints, not whether growth was steady or happened in one jump.

Release builds finish before measurement and are reused across rounds. Each trial gets a new Pi process, home, workspace and session. Version order rotates each round. Compare only runs from the same suite: same Node executable, driver-side RPC client, workload, seed, checkpoint interval and other profiling settings. Forced GC changes the sampled peaks and GC timing; do not compare them directly to an ordinary run.

Post-GC and multi-run suites live in `benchmark_results/<scenario-name>/memory/comparison/` (then `comparison-run-2/`, etc.). Each release has one build log and a `run-N/` folder per trial. The post-GC `summary.md` reports **the median and min–max of the per-run rates**, median final post-GC MiB, and successful/requested runs for each version. Failed trials are excluded, not scored as zero; the suite still exits nonzero. `--runs` overrides the scenario's optional `runs` (memory default: one); it can also repeat ordinary measurements without requesting a post-GC score.

The [full v1.3.0–v1.8.0 comparison](../benchmark_results/2026-12-04/tool-results-auto-compaction/memory/comparison/summary.md) ran five rounds per release. The [run index](../benchmark_results/2026-12-04/README.md) links the ordinary, traced and median-rate post-GC charts separately. The earlier two-release pilot below is a different batch.

### v1.6.0 and v1.7.0 pilot

The pilot changed only `piVersions` to `[v1.6.0, v1.7.0]` in a copy of the tool/compaction scenario (select the copy with `--scenario`). Node v22.23.2, seed 42, five rounds, interval 250; no trace or snapshots. Each of the ten processes completed 2,000 prompts, 4,000 turns, 2,000 tool calls and 46 compactions, with all eight post-GC samples.

| Pi (revision) | Successful runs | Median MiB/1,000 prompts | Min–max MiB/1,000 prompts | Median final heap (MiB) |
| --- | ---: | ---: | ---: | ---: |
| v1.6.0 (`faac58588`) | 5/5 | 9.9707 | 9.9663–9.9715 | 56.251 |
| v1.7.0 (`fb0fe8235`) | 5/5 | 9.9633 | 9.9516–9.9732 | 56.438 |

The v1.7.0 median was **0.0074 MiB per 1,000 prompts lower**. The observed range widths, calculated before rounding, were **0.0053** for v1.6.0 and **0.0216** for v1.7.0. The latter spans the entire v1.6.0 range: this workload does not show a clear separation in post-GC growth across these five runs per release.

## GC tracing

Add `--trace-gc` to capture V8 collections in the same run as the heap checkpoints, without forcing GC:

```sh
node scripts/tool-results-auto-compaction/run.mjs --trace-gc
```

Each version uses its regular run directory (e.g. `benchmark_results/tool-results-auto-compaction/memory/v1.7.0/`). `gc-trace.1.json` and any rotated trace files sit beside `checkpoints.jsonl`, `manifest.json`, and the reports. Repeat runs still get suffixed directories rather than overwriting results. These are [Node trace events](https://nodejs.org/docs/latest-v22.x/api/tracing.html), written to disk so RPC stdout stays JSONL. Look for `MinorGC` and `MajorGC`: begin events (`ph: "B"`) include `args.usedHeapSizeBefore` and the reported reason (`args.type`); end events (`ph: "E"`) include `args.usedHeapSizeAfter`. Heap sizes are bytes. The trace also includes startup, shutdown, and other V8 activity.

The plotter pairs V8's begin/end events on Pi's JavaScript main thread and counts only collections completed wholly between ready and finish. It uses `gcTrace.readyUs` from `manifest.json` to convert V8 timestamps to checkpoint `elapsedMs` and places each collection at the turn of the next checkpoint. The SVG marks major collections in purple, separately from Pi compaction, and groups minor collections into turn intervals. The self-contained HTML includes both kinds' times, reported reasons, durations, and heap sizes before and after. Regenerate both from the same run directory as usual.

Tracing adds overhead and can shift GC timing, so compare traced runs with other traced runs. If you also request `--snapshots` or `--post-gc-every`, the trace includes forced collections. The chart's trace window still ends at `finished`, before the final idle measurement.

## Heap snapshots

To compare live objects after the first compaction and at the end of the fixture, repeat it with `--snapshots compaction:1,end`. Selectors are `ready`, `prompt:N`, `compaction:N`, and `end`. A `compaction:N` snapshot is taken after the prompt containing that compaction settles, not inside compaction. A requested selector that is never reached fails the run.

Only snapshots and post-GC sampling enable `--expose-gc` in the Pi child. At each selected point the runner sends an extension command over RPC and waits for it to finish. The child waits for idle, yields to the event loop, forces GC, and writes a `.heapsnapshot` with `node:v8.writeHeapSnapshot()`. Its `.heapsnapshot.json` sidecar records the prompt, turn, and compaction ordinals. Snapshot runs still write `checkpoints.jsonl`, but collecting garbage and writing snapshots affect both heap usage and timing. [RPC command handling](../vendor/pi/packages/coding-agent/docs/rpc.md#L58) · [Pi’s retained-heap helper](../vendor/pi/packages/durable/test/heap-retained.ts)

## Acceptance

Run the example fixture in a fresh Pi CLI process in RPC mode for each version. For each run, Pi must exit cleanly, `checkpoints.jsonl` must reach `finished`, and `manifest.json` must report success with 2,000 settled prompts, 4,000 completed turns, and 2,000 tool calls. Report rendering failures produce a warning without invalidating the measurements.
