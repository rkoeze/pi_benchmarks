# Pi release comparison: v1.3.0–v1.9.0

![Seven Pi releases compared on text session time, first- and last-quarter tool latency, and post-GC heap growth. Text and heap whiskers span the observed sessions.](benchmark-comparison.svg)

*December 10, 2026 UTC · macOS 26.6.2 arm64 (Apple M2 Pro) · Node v22.23.2 · offline `faux/faux-1` · seed 42.*

| Panel | Numerical summary | Eligible attempts |
| --- | --- | --- |
| 100-prompt RPC text session, first write to final settle | [Text timing](rpc-text-baseline/timing/summary.md) | [Text trials (JSON)](rpc-text-trials.json) |
| First and last 500 of 2,000 tool prompts, one 8 KiB result per prompt | [Tool timing](tool-results-auto-compaction/timing/summary.md) | [Tool timing trials (JSON)](tool-timing-trials.json) |
| Post-GC growth, sampled at prompts 250, 500, …, 2,000 | [Heap growth and final heap](tool-results-auto-compaction/memory/comparison/summary.md) | [Heap trials (JSON)](post-gc-trials.json) |

All **105/105 sessions completed**, with 46 compactions in every tool session. For v1.9.0, the median text session was **79 ms** (78–82 ms). Early and late tool prompts took **1.90 ms** and **6.24 ms** respectively at the median. Post-GC growth was **9.969 MiB per 1,000 prompts**; the observed range (9.967–9.980) overlaps v1.8.0’s (9.964–9.974).

The new target is [the v1.9.0 tag, `1a6ac0bd5`](https://github.com/earendil-works/pi/tree/1a6ac0bd5f435e21e35f1f9314ac24765664820d). All seven releases are measured anew in each suite, with five rounds in rotating order and a fresh Pi process per trial. The timing suites do not profile heap. The heap suite uses forced GC every 250 prompts, without tracing or snapshots. Neither the vendored checkout nor trials from the [December 4 comparison](../2026-12-04/README.md) are included.

Regenerate the figure from the published records alone:

```sh
node scripts/plot-benchmark-comparison.mjs benchmark_results/2026-12-10
```

To measure another batch, use an empty results root and [select the suites](../../docs/benchmark-comparison.md) before collecting their trials:

```sh
out=benchmark_results/repeat
node scripts/rpc-text-baseline/run.mjs --out-dir "$out"
node scripts/rpc-text-baseline/run.mjs --scenario scenarios/tool-results-auto-compaction.yaml --runs 5 --out-dir "$out"
node scripts/tool-results-auto-compaction/run.mjs --post-gc-every 250 --runs 5 --out-dir "$out"
```
