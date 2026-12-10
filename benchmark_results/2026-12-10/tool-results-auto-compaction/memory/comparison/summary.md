# Pi post-GC heap growth: tool-results-auto-compaction

Node v22.23.2; 2000 prompts per fresh process; seed 42; forced GC every 250 prompts and at the endpoint.
GC trace: off; snapshots: none.

Rates are calculated within each run, from prompt 250 to 2000, in MiB per 1,000 prompts. A single checkpoint has no rate.

| Pi | Successful runs | Median rate | Min–max rate | Median final heap (MiB) |
| --- | ---: | ---: | ---: | ---: |
| v1.3.0 | 5/5 | 9.698 | 9.697–9.724 | 54.683 |
| v1.4.0 | 5/5 | 9.688 | 9.678–9.701 | 54.969 |
| v1.5.0 | 5/5 | 9.977 | 9.968–9.980 | 55.498 |
| v1.6.0 | 5/5 | 9.968 | 9.953–9.973 | 56.290 |
| v1.7.0 | 5/5 | 9.959 | 9.957–9.965 | 56.473 |
| v1.8.0 | 5/5 | 9.966 | 9.964–9.974 | 56.650 |
| v1.9.0 | 5/5 | 9.969 | 9.967–9.980 | 56.814 |
