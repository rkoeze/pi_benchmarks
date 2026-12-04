# Pi post-GC heap growth: tool-results-auto-compaction

Node v22.23.2; 2000 prompts per fresh process; seed 42; forced GC every 250 prompts and at the endpoint.
GC trace: off; snapshots: none.

Rates are calculated within each run, from prompt 250 to 2000, in MiB per 1,000 prompts. A single checkpoint has no rate.

| Pi | Successful runs | Median rate | Min–max rate | Median final heap (MiB) |
| --- | ---: | ---: | ---: | ---: |
| v1.8.0-988243f90 | 1/1 | 9.970 | 9.970–9.970 | 56.238 |
