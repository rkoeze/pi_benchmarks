# Comparing Pi RPC speed across releases

[Text baseline summary](../benchmark_results/2026-12-10/rpc-text-baseline/timing/summary.md) · [Tool/compaction summary](../benchmark_results/2026-12-10/tool-results-auto-compaction/timing/summary.md) · [Earlier v1.3.0–v1.8.0 comparison (wiki)](https://github.com/rkoeze/pi_benchmarks/wiki/Pi-RPC-Timing-Comparison)

![Release comparison of text session time, first/last-quarter tool latency and post-GC heap growth](../benchmark_results/2026-12-10/benchmark-comparison.svg)

[December 10 report and trial records](../benchmark_results/2026-12-10/README.md) · [Regenerate the figure or publish it to the wiki](benchmark-comparison.md)

Run this on a quiet machine from the repository root:

```sh
git submodule update --init vendor/pi
(cd vendor/pi && npm ci --ignore-scripts)
node scripts/rpc-text-baseline/run.mjs
```

The [timing runner](../scripts/rpc-text-baseline/run.mjs) defaults to [`rpc-text-baseline.yaml`](../scenarios/rpc-text-baseline.yaml): 100 sequential 32-byte prompts, each with a 256-byte streamed reply, no tools, and no compaction. This measures **Pi's end-to-end RPC performance** with its offline faux provider, not real model inference, network latency, or CLI startup.

Edit the timing YAML to change releases, prompt count, payload sizes, seed, or `runs` (fresh sessions per version). It does not inherit settings from the [heap workload](../scenarios/tool-results-auto-compaction.yaml). The baseline specifies five runs per release, v1.3.0 through v1.9.0. `--runs N` overrides the selected YAML; scenarios without a `runs` field still default to five.

The comparison uses a separate suite for each timing workload. To run the long tool/compaction workload (2,000 prompts, one 8 KiB tool result per prompt, automatic compaction) instead of the text baseline:

```sh
node scripts/rpc-text-baseline/run.mjs \
  --scenario scenarios/tool-results-auto-compaction.yaml --runs 5
```

- Release tags are built **once** in temporary checkouts before timing starts. Builds may need the network; measured sessions are offline. To test only a built `vendor/pi`, omit `piVersions` from a copy of the YAML and run `(cd vendor/pi && npm run build)` first.
- Each trial uses a fresh Pi process, temporary home/workspace and empty in-memory session. Rounds run sequentially; the starting version rotates each round. With five rounds and seven releases, each release occupies five different positions. The driver uses the **first listed version's RPC JSONL reader/writer for every trial** so changes to client code don't skew the comparison.
- Only the [workload fixture](../scripts/coding-agent-benchmark-fixture.mjs) is loaded alongside Pi's built-ins. No benchmark `turn_end` hook, heap samples, checkpoint writes, GC tracing, or snapshots. Normal V8 GC is still part of runtime. The driver verifies successful turns, tool calls, compactions, settled prompts, and a clean exit using the RPC events it already receives.

## Metrics and output

After verifying readiness, the driver takes a monotonic timestamp just before each serialized prompt is written to stdin and another when it receives the corresponding `agent_settled`. Prompt latency includes all work in between, not just the first reply or a single model turn. Session elapsed time runs from the **first write to the last settle**, including the driver gaps between prompts. Builds, process startup/readiness, shutdown, and result writing are excluded.

Results go to `benchmark_results/<scenario-name>/timing/` (`benchmark_results/rpc-text-baseline/timing/` by default). The selected YAML’s `name` determines the folder, not the runner or filename; if omitted, the filename stem is used. A repeat invocation creates `timing-run-2/`, `timing-run-3/`, etc. **inside the same scenario folder**. `--out-dir <results-root>` replaces only `benchmark_results/`. Compare releases within the same workload.

| File | Contents |
| --- | --- |
| `summary.md` | Median session time and observed range per release, change versus the first version, completed turns/s, and prompt p50/p95 for the whole session and its first/last quarters. |
| `<version>/run-N/manifest.json` | Scenario, exact Pi and RPC client revisions, host and Node runtime, validated workload counts, and timing statistics for that trial. |
| `<version>/run-N/timings.json` | `elapsedMs` and an ordered `promptMs` array (index 0 = prompt 1), written once after the process exits. |
| `<version>/build.log` | Release build log, outside the timed workload. |

Quarters are by prompt ordinal (first/last `ceil(promptCount / 4)` prompts), not wall time. p50 is the median, and p95 uses nearest rank. The comparison takes the **median of the per-session statistics**, rather than treating thousands of prompts in one growing session as independent trials. Compare the between-run spread before interpreting a small percentage difference as a release effect. The timing runner stops on failure and may not write its summary table. The release figure still counts every matching start manifest, not the requested number of rounds; failures never contribute a timing value to a median.
