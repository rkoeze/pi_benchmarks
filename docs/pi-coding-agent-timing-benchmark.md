# Comparing Pi RPC speed across releases

[Published v1.3.0–v1.7.0 comparison (wiki)](https://github.com/rkoeze/pi_benchmarks/wiki/Pi-RPC-Timing-Comparison) · [Recorded timing summary](../benchmark_results/timing/tool-results-auto-compaction/summary.md)

Run this on a quiet machine from the repository root:

```sh
git submodule update --init vendor/pi
(cd vendor/pi && npm ci --ignore-scripts)
node scripts/benchmark-coding-agent-timing.mjs
```

The [timing runner](../scripts/benchmark-coding-agent-timing.mjs) reuses the [memory benchmark's scenario](../scenarios/tool-results-auto-compaction.yaml) rather than maintaining two copies of the workload. Each session sends 2,000 prompts with one 8 KiB synthetic tool result per prompt and automatic compaction. This measures **Pi's end-to-end RPC performance**, including its stock streaming faux provider, tool execution, compactions, and RPC event traffic. It does not measure real model inference, network latency, or CLI startup.

The default is five rounds across v1.3.0 through v1.7.0 (25 sessions). To change the workload, versions, number of rounds, or output location:

```sh
node scripts/benchmark-coding-agent-timing.mjs \
  --scenario scenarios/tool-results-auto-compaction.yaml --runs 5 --out-dir benchmark_results/timing
```

- Release tags are built **once** in temporary checkouts before timing starts. Builds may need the network; measured sessions are offline. To test only a built `vendor/pi`, omit `piVersions` from a copy of the YAML and run `(cd vendor/pi && npm run build)` first.
- Each trial uses a fresh Pi process, temporary home/workspace and empty in-memory session. Rounds run sequentially; the starting version rotates each round. With five rounds and five releases, each release occupies each position once. The driver uses the **first listed version's RPC JSONL reader/writer for every trial** so changes to client code don't skew the comparison.
- Only the [workload fixture](../scripts/coding-agent-benchmark-fixture.mjs) is loaded alongside Pi's built-ins. No benchmark `turn_end` hook, heap samples, checkpoint writes, GC tracing, or snapshots. Normal V8 GC is still part of runtime. The driver verifies successful turns, tool calls, compactions, settled prompts, and a clean exit using the RPC events it already receives.

## Metrics and output

After verifying readiness, the driver takes a monotonic timestamp just before each serialized prompt is written to stdin and another when it receives the corresponding `agent_settled`. Prompt latency includes all work in between, not just the first reply or a single model turn. Session elapsed time runs from the **first write to the last settle**, including the driver gaps between prompts. Builds, process startup/readiness, shutdown, and result writing are excluded.

Results go to `benchmark_results/timing/<scenario-file-stem>/`; a repeat invocation gets a `-run-N` suffix instead of overwriting an earlier suite.

| File | Contents |
| --- | --- |
| `summary.md` | Median session time and observed range per release, change versus the first version, completed turns/s, and prompt p50/p95 for the whole session and its first/last quarters. |
| `<version>/run-N/manifest.json` | Scenario, exact Pi and RPC client revisions, Node version, validated workload counts, and timing statistics for that trial. |
| `<version>/run-N/timings.json` | `elapsedMs` and an ordered `promptMs` array (index 0 = prompt 1), written once after the process exits. |
| `<version>/build.log` | Release build log, outside the timed workload. |

Quarters are by prompt ordinal (first/last `ceil(promptCount / 4)` prompts), not wall time. p50 is the median, and p95 uses nearest rank. The comparison takes the **median of the per-session statistics**, rather than treating thousands of prompts in one growing session as independent trials. Compare the between-run spread before interpreting a small percentage difference as a release effect. A failed suite exits nonzero and doesn't publish a comparison over partial results.
