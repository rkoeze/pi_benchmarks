# Pi RPC timing: tool-results-auto-compaction

**Summary-only (earlier batch).** Values retain their published precision; no trial records are published with this table.

Node v22.23.2; 2000 prompts per fresh session; tool calls per prompt: 1. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 5 | 7.893 | 7.876–8.006 | 0.0% | 506.7 |
| v1.4.0 | 5 | 8.005 | 7.865–8.063 | 1.4% | 499.7 |
| v1.5.0 | 5 | 7.947 | 7.919–8.275 | 0.7% | 503.3 |
| v1.6.0 | 5 | 8.024 | 7.936–8.314 | 1.7% | 498.5 |
| v1.7.0 | 5 | 8.191 | 7.944–8.329 | 3.8% | 488.3 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 3.69 | 6.89 | 1.91 | 2.64 | 6.24 | 7.41 |
| v1.4.0 | 3.72 | 6.96 | 1.91 | 2.70 | 6.29 | 7.54 |
| v1.5.0 | 3.74 | 7.08 | 1.90 | 2.62 | 6.31 | 7.76 |
| v1.6.0 | 3.77 | 6.97 | 1.93 | 2.62 | 6.34 | 7.48 |
| v1.7.0 | 3.83 | 7.05 | 1.93 | 2.71 | 6.34 | 7.64 |
