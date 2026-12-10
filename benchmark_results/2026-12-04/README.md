# Pi benchmark refresh: v1.3.0–v1.8.0

![Pi v1.3.0–v1.8.0: text session medians stay near 79 ms, late tool prompts take longer than early prompts, and post-GC growth steps up at v1.5.0. Whiskers span the observed runs.](benchmark-comparison.svg)

*2026-12-04 UTC · macOS 26.6.2 arm64 (Apple M2 Pro) · seed 42. Each panel compares five fresh sessions per release.*

| Panel | Numerical summary | Trial records |
| --- | --- | --- |
| RPC text baseline | [Session and prompt timings](rpc-text-baseline/timing/summary.md) | [Text timing JSON](rpc-text-trials.json) |
| Tool session with auto-compaction | [Session and prompt timings](tool-results-auto-compaction/timing/summary.md) | [Tool timing JSON](tool-timing-trials.json) |
| Post-GC heap growth | [Growth rates and final heap](tool-results-auto-compaction/memory/comparison/summary.md) | [Post-GC JSON](post-gc-trials.json) |

Trials ran sequentially, rotating release order each round. Text timing spans the first prompt write to the final `agent_settled` for 100 prompts. Tool timing compares the first and last 500 prompt latencies (p50 within each session, then median across sessions). Each 2,000-prompt tool session completed 4,000 turns and 2,000 tool calls with 8 KiB results. The heap panel uses separate sessions with forced GC every 250 prompts, no tracing and no snapshots.

The three selected suites account for 90 release sessions. Six ordinary heap sessions and six V8-traced sessions also completed; neither diagnostic suite is included in the figure or its counts. Each release label is a build of that exact tag; revisions and completed compaction counts are in the trial records.

## Individual post-GC scores

Each cell is **growth in MiB per 1,000 prompts / post-GC MiB at prompt 2,000**. Growth uses the two endpoints of that process (prompt 250 to prompt 2,000); all eight checkpoints were validated. Medians and ranges use unrounded run scores.

| Pi | Round 1 | Round 2 | Round 3 | Round 4 | Round 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 9.6953 / 54.613 | 9.6992 / 54.626 | 9.6964 / 54.616 | 9.6992 / 54.628 | 9.6969 / 54.622 |
| v1.4.0 | 9.7051 / 54.951 | 9.7017 / 54.957 | 9.7052 / 54.946 | 9.7061 / 54.969 | 9.6887 / 54.920 |
| v1.5.0 | 9.9594 / 55.431 | 9.9779 / 55.460 | 9.9789 / 55.466 | 9.9743 / 55.453 | 9.9621 / 55.441 |
| v1.6.0 | 9.9692 / 56.250 | 9.9722 / 56.247 | 9.9738 / 56.265 | 9.9680 / 56.246 | 9.9720 / 56.254 |
| v1.7.0 | 9.9574 / 56.430 | 9.9689 / 56.450 | 9.9608 / 56.434 | 9.9611 / 56.423 | 9.9578 / 56.435 |
| v1.8.0 | 9.9759 / 56.619 | 9.9586 / 56.590 | 9.9640 / 56.600 | 9.9647 / 56.604 | 9.9611 / 56.593 |

## Vendored checkout checks

On [`988243f90`](https://github.com/earendil-works/pi/tree/988243f90bcb42f3349bbcc48626c5adf2cc2bd7), [five text timing sessions](vendored/rpc-text-baseline/timing/summary.md) and [one full post-GC tool session](vendored/tool-results-auto-compaction/memory/comparison/summary.md) also passed. This checkout is not the v1.8.0 release ([`867444aa6`](https://github.com/earendil-works/pi/tree/867444aa64f64a5dd69efe74a620530fa5fd37ea)); its six sessions are not pooled with the 102 release sessions. The vendored install warned about Node 26 requirements for the unused P3/P4 apps; the coding-agent package supports Node 22.19 or newer. Its build and all 14 benchmark tests passed.

## Reproduce

Regenerate the figure from the three published JSON files and [batch selection](benchmark-comparison.json), without installing or running Pi:

```sh
node scripts/plot-benchmark-comparison.mjs benchmark_results/2026-12-04
```

To measure a new batch instead, install the [memory](../../docs/pi-coding-agent-memory-benchmark-plan.md) and [timing](../../docs/pi-coding-agent-timing-benchmark.md) prerequisites. Run these commands from the repository root with an empty results directory. The commands below measure the current release list. To repeat the December 4 selection exactly, use `--scenario` with copies of both YAML files whose `piVersions` end at v1.8.0.

```sh
out=benchmark_results/repeat
node scripts/rpc-text-baseline/run.mjs --out-dir "$out"
node scripts/rpc-text-baseline/run.mjs --scenario scenarios/tool-results-auto-compaction.yaml --runs 5 --out-dir "$out"
node scripts/tool-results-auto-compaction/run.mjs --post-gc-every 250 --runs 5 --out-dir "$out"
```

[Select the suites and export their trial records](../../docs/benchmark-comparison.md) before publishing the new figure. Ordinary or traced timelines are optional diagnostics, not release panels.

For the separate checkout checks, omit `piVersions` in copies of the two YAML files and select them with `--scenario`. Use the default five text timing runs and `--post-gc-every 250 --runs 1` for the tool session. Raw checkpoints, timing samples, traces, manifests and build logs remain local.
