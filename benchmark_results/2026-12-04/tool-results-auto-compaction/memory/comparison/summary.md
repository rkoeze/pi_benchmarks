# Pi post-GC heap growth: tool-results-auto-compaction

Node v22.23.2; 2000 prompts per fresh process; seed 42; forced GC every 250 prompts and at the endpoint.
GC trace: off; snapshots: none.

Rates are calculated within each run, from prompt 250 to 2000, in MiB per 1,000 prompts. A single checkpoint has no rate.

| Pi | Successful runs | Median rate | Min–max rate | Median final heap (MiB) |
| --- | ---: | ---: | ---: | ---: |
| v1.3.0 | 5/5 | 9.697 | 9.695–9.699 | 54.622 |
| v1.4.0 | 5/5 | 9.705 | 9.689–9.706 | 54.951 |
| v1.5.0 | 5/5 | 9.974 | 9.959–9.979 | 55.453 |
| v1.6.0 | 5/5 | 9.972 | 9.968–9.974 | 56.250 |
| v1.7.0 | 5/5 | 9.961 | 9.957–9.969 | 56.434 |
| v1.8.0 | 5/5 | 9.964 | 9.959–9.976 | 56.600 |
