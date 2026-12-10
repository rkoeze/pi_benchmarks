# Pi benchmarks

Choose a scenario and run its command from the repository root. The guides cover dependencies, options, and metrics.

| Scenario | Command | Guide | Results |
| --- | --- | --- | --- |
| [RPC text baseline](scenarios/rpc-text-baseline.yaml) | `node scripts/rpc-text-baseline/run.mjs` | [RPC timing](docs/pi-coding-agent-timing-benchmark.md) | [rpc-text-baseline/](benchmark_results/rpc-text-baseline/) |
| [Tool results with auto-compaction](scenarios/tool-results-auto-compaction.yaml) | `node scripts/tool-results-auto-compaction/run.mjs` | [Heap and GC](docs/pi-coding-agent-memory-benchmark-plan.md) | [tool-results-auto-compaction/](benchmark_results/tool-results-auto-compaction/) |

[Latest complete results: v1.3.0–v1.9.0, 2026-12-10 UTC](benchmark_results/2026-12-10/README.md) · [December 4 comparison](benchmark_results/2026-12-04/README.md) · [Benchmark wiki](https://github.com/rkoeze/pi_benchmarks/wiki)

Regenerate the [three-panel figure](benchmark_results/2026-12-10/benchmark-comparison.svg) without Pi:

```sh
node scripts/plot-benchmark-comparison.mjs benchmark_results/2026-12-10
```

See [publishing a benchmark comparison](docs/benchmark-comparison.md) to select suites and export trial records for a new batch.

Scenario-specific scripts and tests live in `scripts/<scenario-name>/`. The RPC driver, faux workload fixture, and payload generator are shared in `scripts/`.

Both runners accept `--scenario <file.yaml>`. Results are grouped by the selected workload: `benchmark_results/<scenario-name>/memory/` or `timing/`. `--out-dir` changes the results root, not this layout.

To compare retained heap across fresh Pi processes, run:

```sh
node scripts/tool-results-auto-compaction/run.mjs --post-gc-every 250 --runs 5
```

The [post-GC guide](docs/pi-coding-agent-memory-benchmark-plan.md#post-gc-heap-growth) explains the per-run score and version ranges. Without `--post-gc-every` or snapshots, the benchmark does not force GC.

Run the tests with `node --test 'scripts/**/*.test.mjs'`.
