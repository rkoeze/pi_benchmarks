# Pi RPC timing: rpc-text-baseline

Node v22.23.2; 100 prompts per fresh session; tool calls per prompt: 0. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 5 | 0.081 | 0.079–0.093 | 0.0% | 1241.1 |
| v1.4.0 | 5 | 0.079 | 0.077–0.080 | -1.3% | 1258.0 |
| v1.5.0 | 5 | 0.078 | 0.078–0.082 | -2.8% | 1276.3 |
| v1.6.0 | 5 | 0.080 | 0.078–0.081 | -0.8% | 1250.6 |
| v1.7.0 | 5 | 0.079 | 0.077–0.080 | -2.3% | 1269.8 |
| v1.8.0 | 5 | 0.079 | 0.079–0.080 | -1.5% | 1260.0 |
| v1.9.0 | 5 | 0.079 | 0.078–0.082 | -1.6% | 1261.1 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 0.72 | 1.13 | 0.61 | 2.13 | 0.75 | 1.08 |
| v1.4.0 | 0.70 | 1.15 | 0.60 | 1.54 | 0.74 | 0.90 |
| v1.5.0 | 0.71 | 1.12 | 0.62 | 2.13 | 0.75 | 1.12 |
| v1.6.0 | 0.71 | 1.15 | 0.61 | 1.65 | 0.74 | 1.05 |
| v1.7.0 | 0.71 | 1.16 | 0.60 | 1.60 | 0.75 | 1.01 |
| v1.8.0 | 0.72 | 1.07 | 0.63 | 1.23 | 0.76 | 0.98 |
| v1.9.0 | 0.71 | 1.12 | 0.64 | 1.25 | 0.76 | 1.01 |
