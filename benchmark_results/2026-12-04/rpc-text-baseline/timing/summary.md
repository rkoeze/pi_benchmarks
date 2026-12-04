# Pi RPC timing: rpc-text-baseline

Node v22.23.2; 100 prompts per fresh session; tool calls per prompt: 0. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 5 | 0.080 | 0.078–0.084 | 0.0% | 1255.9 |
| v1.4.0 | 5 | 0.078 | 0.077–0.084 | -2.5% | 1287.7 |
| v1.5.0 | 5 | 0.079 | 0.079–0.083 | -0.7% | 1264.3 |
| v1.6.0 | 5 | 0.079 | 0.078–0.081 | -0.3% | 1260.0 |
| v1.7.0 | 5 | 0.080 | 0.079–0.083 | 0.8% | 1246.5 |
| v1.8.0 | 5 | 0.079 | 0.078–0.081 | -1.0% | 1268.6 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 0.71 | 1.11 | 0.58 | 1.85 | 0.76 | 1.07 |
| v1.4.0 | 0.71 | 1.12 | 0.59 | 1.46 | 0.76 | 0.93 |
| v1.5.0 | 0.72 | 1.13 | 0.61 | 1.87 | 0.76 | 1.20 |
| v1.6.0 | 0.72 | 1.12 | 0.61 | 1.36 | 0.76 | 1.06 |
| v1.7.0 | 0.73 | 1.15 | 0.63 | 1.73 | 0.77 | 1.02 |
| v1.8.0 | 0.71 | 1.06 | 0.62 | 1.24 | 0.75 | 1.03 |
