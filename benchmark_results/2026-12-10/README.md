# Pi release comparison

2026-12-10 UTC · Roberts-MBP-2 · Darwin 25.6.0 arm64 (Apple M2 Pro) · Node v22.23.2 · faux/faux-1

## RPC text baseline

100 text-only prompts. Session time is measured from the first RPC write to the final `agent_settled`.

| Pi | Completed / started | Median session (ms) | Min–max (ms) |
| --- | ---: | ---: | ---: |
| v1.3.0 | 5/5 | 81 | 79–93 |
| v1.4.0 | 5/5 | 79 | 77–80 |
| v1.5.0 | 5/5 | 78 | 78–82 |
| v1.6.0 | 5/5 | 80 | 78–81 |
| v1.7.0 | 5/5 | 79 | 77–80 |
| v1.8.0 | 5/5 | 79 | 79–80 |
| v1.9.0 | 5/5 | 79 | 78–82 |

[Full summary](rpc-text-baseline/timing/summary.md) · [Trials (JSON)](rpc-text-baseline/timing/trials.json)

## Tool timing with auto-compaction

2,000 prompts, 1 tool call per prompt (8,192 bytes per result). For each quarter, the table reports the median across sessions of the median prompt latency.

| Pi | Completed / started | First 500 prompts (ms) | Last 500 prompts (ms) |
| --- | ---: | ---: | ---: |
| v1.3.0 | 5/5 | 1.90 | 6.26 |
| v1.4.0 | 5/5 | 1.88 | 6.28 |
| v1.5.0 | 5/5 | 1.91 | 6.26 |
| v1.6.0 | 5/5 | 1.92 | 6.43 |
| v1.7.0 | 5/5 | 1.94 | 6.34 |
| v1.8.0 | 5/5 | 1.91 | 6.41 |
| v1.9.0 | 5/5 | 1.90 | 6.24 |

[Full summary](tool-results-auto-compaction/timing/summary.md) · [Trials (JSON)](tool-results-auto-compaction/timing/trials.json)

## Post-GC heap growth

Forced GC every 250 prompts and at the endpoint. Growth is measured from prompt 250 to 2,000 in MiB per 1,000 prompts.

| Pi | Completed / started | Median growth | Min–max growth |
| --- | ---: | ---: | ---: |
| v1.3.0 | 5/5 | 9.698 | 9.697–9.724 |
| v1.4.0 | 5/5 | 9.688 | 9.678–9.701 |
| v1.5.0 | 5/5 | 9.977 | 9.968–9.980 |
| v1.6.0 | 5/5 | 9.968 | 9.953–9.973 |
| v1.7.0 | 5/5 | 9.959 | 9.957–9.965 |
| v1.8.0 | 5/5 | 9.966 | 9.964–9.974 |
| v1.9.0 | 5/5 | 9.969 | 9.967–9.980 |

[Full summary](post-gc-heap-growth/memory/comparison/summary.md) · [Trials (JSON)](post-gc-heap-growth/memory/comparison/trials.json)
