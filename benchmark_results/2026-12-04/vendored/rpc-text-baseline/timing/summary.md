# Pi RPC timing: rpc-text-baseline

Node v22.23.2; 100 prompts per fresh session; tool calls per prompt: 0. Offline faux model, no heap profiling.

Session time spans the first prompt write to the final agent_settled in the driver (no startup, build, or shutdown).
Change is relative to the first listed release; negative means faster.

| Pi | Runs | Median session (s) | Min–max (s) | Change | Turns/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.8.0-988243f90 | 5 | 0.083 | 0.081–0.084 | 0.0% | 1200.8 |

Prompt latency in ms (RPC write → agent_settled). Each column is the median of the per-session statistic.

| Pi | p50 | p95 | First quarter p50 | First quarter p95 | Last quarter p50 | Last quarter p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1.8.0-988243f90 | 0.73 | 1.22 | 0.67 | 1.32 | 0.76 | 1.34 |
