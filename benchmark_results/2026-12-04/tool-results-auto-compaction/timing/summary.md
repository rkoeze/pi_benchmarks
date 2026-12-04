# Pi RPC timing: tool-results-auto-compaction

Node v22.23.2; 2000 prompts per fresh session; tool calls per prompt: 1. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 5 | 8.061 | 7.994–8.278 | 0.0% | 496.2 |
| v1.4.0 | 5 | 8.059 | 7.979–8.449 | -0.0% | 496.3 |
| v1.5.0 | 5 | 8.345 | 7.988–8.364 | 3.5% | 479.3 |
| v1.6.0 | 5 | 8.108 | 8.081–8.355 | 0.6% | 493.4 |
| v1.7.0 | 5 | 8.024 | 8.001–8.615 | -0.5% | 498.5 |
| v1.8.0 | 5 | 8.090 | 8.017–8.235 | 0.4% | 494.4 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 3.80 | 7.13 | 1.90 | 2.66 | 6.38 | 7.82 |
| v1.4.0 | 3.74 | 7.11 | 1.90 | 2.69 | 6.34 | 8.06 |
| v1.5.0 | 3.93 | 7.14 | 2.00 | 2.85 | 6.34 | 8.18 |
| v1.6.0 | 3.77 | 7.26 | 1.94 | 2.72 | 6.46 | 8.18 |
| v1.7.0 | 3.76 | 7.08 | 1.93 | 2.66 | 6.32 | 8.42 |
| v1.8.0 | 3.76 | 7.04 | 1.91 | 2.62 | 6.36 | 7.61 |
