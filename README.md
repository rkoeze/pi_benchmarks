# Pi benchmarks

Choose a scenario and run its command from the repository root. The guides cover dependencies, options, and metrics.

| Scenario | Command | Guide | Results |
| --- | --- | --- | --- |
| [RPC text baseline](scenarios/rpc-text-baseline.yaml) | `node scripts/rpc-text-baseline/run.mjs` | [RPC timing](docs/pi-coding-agent-timing-benchmark.md) | [rpc-text-baseline/](benchmark_results/rpc-text-baseline/) |
| [Tool results with auto-compaction](scenarios/tool-results-auto-compaction.yaml) | `node scripts/tool-results-auto-compaction/run.mjs` | [Heap and GC](docs/pi-coding-agent-memory-benchmark-plan.md) | [tool-results-auto-compaction/](benchmark_results/tool-results-auto-compaction/) |

Scenario-specific scripts and tests live in `scripts/<scenario-name>/`. The RPC driver, faux workload fixture, and payload generator are shared in `scripts/`.

Both runners accept `--scenario <file.yaml>`. Results are grouped by the selected workload: `benchmark_results/<scenario-name>/memory/` or `timing/`. `--out-dir` changes the results root, not this layout.

Run the tests with `node --test 'scripts/**/*.test.mjs'`.
