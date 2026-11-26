# Pi coding agent memory benchmark plan

Run hundreds or thousands of model turns in one Pi coding-agent session. Use a YAML scenario to drive a fake streaming model and canned tools through Pi’s normal session and compaction paths. Record one small heap checkpoint per completed model turn and two per compaction. Use heap snapshots to investigate growth that repeats across runs.

## Implementation scope

Keep the implementation to a small runner, one Pi extension, and one example YAML fixture. Reuse Pi’s CLI, RPC protocol, faux provider, and extension hooks. Prefer fewer lines of straightforward code. Add a helper or configuration option only when the workload, measurement, or output needs it. Each invocation runs one scenario in one Pi process.

## Runner

- Add `scripts/benchmark-coding-agent-memory.mjs` and put the example YAML under `scenarios/`. Launch the pinned Pi build with `--mode rpc --no-session`, following the startup profiler’s RPC path. The runner drives prompts over RPC, and the extension samples heap inside the Pi process. Measurements include the CLI’s RPC event serialization. [Startup profiler](../vendor/pi/scripts/profile-coding-agent-node.mjs#L350) · [RPC event output](../vendor/pi/packages/coding-agent/src/modes/rpc/rpc-mode.ts#L330)
- Give the child a temporary home, an empty workspace as its working directory, a temporary `PI_CODING_AGENT_DIR`, `PI_OFFLINE=1`, and `PI_SKIP_VERSION_CHECK=1`. Use a controlled environment to keep caller configuration and provider credentials out of the run. Write only `compaction.enabled` to the temporary agent directory’s `settings.json`. Let Pi use its normal file-backed credential store, which starts empty. `--no-session` keeps one in-memory session for the run. Pi supplies its default compaction budgets, system prompt, retry policy, and cache-warming mode. [CLI session setup](../vendor/pi/packages/coding-agent/src/main.ts#L400) · [Credential storage](../vendor/pi/packages/coding-agent/src/core/model-runtime.ts#L218)
- Disable local discovery with `--no-extensions --no-skills --no-prompt-templates --no-themes --no-context-files`. Explicitly load the shipped built-ins through `-e builtin:<name>` and the benchmark extension through `-e <path>`. Pass the parsed scenario and output paths to the extension. Select `--model faux/faux-1` and allowlist the canned tools with `--tools`, or use `--no-tools` for a text-only run. Record the model and active tools in the manifest. [CLI flags](../vendor/pi/packages/coding-agent/src/cli/args.ts#L318) · [Built-in extensions](../vendor/pi/packages/coding-agent/src/extensions/index.ts#L7)
- Use `get_state` to verify readiness, the selected model, and the compaction setting. For each prompt, require a successful `started` response and an `agent_settled` event with `aborted: false` before sending the next. Drain stdout continuously and retain only scalar counters and status. Close stdin after the last prompt settles and any requested snapshots finish, then check the child’s exit status. Count model turns across the session and compaction summary requests separately. [RPC run lifecycle](../vendor/pi/packages/coding-agent/docs/rpc.md#L58)

Proposed invocation from the repository root:

```sh
node scripts/benchmark-coding-agent-memory.mjs \
  --scenario scenarios/tool-results-auto-compaction.yaml \
  --out-dir benchmark-results/tool-results-auto
```

## YAML scenario

```yaml
version: 1
name: tool-results-auto-compaction
promptCount: 500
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

- `promptCount` sets the number of user prompts. `toolCallsPerPrompt` sets how many tool calls Pi processes before the final text response to each prompt. Start at the first `toolCalls` template for each prompt and cycle through the list in order until the configured count is reached. Set `toolCallsPerPrompt: 0` for a text-only workload, with `toolCalls` and `tools` optional in that case.
- The expected totals are `promptCount × toolCallsPerPrompt` tool calls and `promptCount × (toolCallsPerPrompt + 1)` completed conversation model turns. The example runs 500 prompts, 500 tool calls, and 1,000 model turns. Changing `toolCallsPerPrompt` to `3` gives 1,500 tool calls and 2,000 model turns with the same 500 prompts. Pi determines when to compact.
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

Write the trace and run manifest to the given output directory. Include the scenario, Pi revision, Node version, final counts, and success or failure in the manifest. In the runner, compare the final prompt, turn, and tool-call counts to the requested workload before declaring success. Always report the number of completed compactions, including zero. A run that completes its workload with zero compactions is valid and has no compaction markers in the trace. Leave forced garbage collection and snapshots off for the ordinary run.

## Heap snapshots

Start with `checkpoints.jsonl` to see how heap usage changes across turns. To inspect which objects remain, repeat the scenario in a fresh output directory with `--snapshots`, for example `--snapshots ready,prompt:100,end`. This still produces the numeric trace, but forcing GC and writing the full object graph perturb both heap and timing. The runner enables `--expose-gc` on the Pi child only for these runs. Use a benchmark extension command over RPC to capture at ready, after selected prompts settle, after the prompt containing a selected compaction settles, or at the end of the run. Wait for the command to finish before sending the next prompt or closing stdin. In the child, wait for idle, yield to the event loop, collect garbage, then write a `.heapsnapshot` with `node:v8.writeHeapSnapshot()`. Save the prompt, turn, and compaction ordinals with each snapshot. [RPC command handling](../vendor/pi/packages/coding-agent/docs/rpc.md#L58) · [Pi’s retained-heap helper](../vendor/pi/packages/durable/test/heap-retained.ts)

## Acceptance

Run the example 500-prompt fixture once in a single Pi CLI process in RPC mode. The run completes successfully and writes its checkpoint trace and run manifest.
