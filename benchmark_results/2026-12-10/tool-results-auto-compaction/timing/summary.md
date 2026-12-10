# Pi RPC timing: tool-results-auto-compaction

Node v22.23.2; 2000 prompts per fresh session; tool calls per prompt: 1. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 5 | 8.043 | 7.759–8.150 | 0.0% | 497.3 |
| v1.4.0 | 5 | 7.977 | 7.809–8.029 | -0.8% | 501.4 |
| v1.5.0 | 5 | 7.967 | 7.844–8.313 | -0.9% | 502.1 |
| v1.6.0 | 5 | 8.132 | 7.906–8.513 | 1.1% | 491.9 |
| v1.7.0 | 5 | 8.219 | 7.973–8.613 | 2.2% | 486.7 |
| v1.8.0 | 5 | 8.113 | 8.016–8.400 | 0.9% | 493.0 |
| v1.9.0 | 5 | 7.951 | 7.911–8.262 | -1.1% | 503.1 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 3.76 | 6.90 | 1.90 | 2.64 | 6.26 | 7.82 |
| v1.4.0 | 3.71 | 7.18 | 1.88 | 2.64 | 6.28 | 7.90 |
| v1.5.0 | 3.67 | 6.93 | 1.91 | 2.62 | 6.26 | 7.46 |
| v1.6.0 | 3.80 | 7.09 | 1.92 | 2.68 | 6.43 | 7.88 |
| v1.7.0 | 3.79 | 7.07 | 1.94 | 2.70 | 6.34 | 7.77 |
| v1.8.0 | 3.78 | 7.23 | 1.91 | 2.67 | 6.41 | 8.38 |
| v1.9.0 | 3.70 | 7.14 | 1.90 | 2.61 | 6.24 | 7.86 |
