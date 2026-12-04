# Pi benchmark refresh: v1.3.0–v1.8.0

2026-12-04 UTC · Node v22.23.2 · macOS 26.6.2 arm64 (Apple M2 Pro) · seed 42

Each release label is a build of that exact tag. The updated vendored checkout ([`988243f90`](https://github.com/earendil-works/pi/tree/988243f90bcb42f3349bbcc48626c5adf2cc2bd7)) was built and checked separately; it is **not** the v1.8.0 release ([`867444aa6`](https://github.com/earendil-works/pi/tree/867444aa64f64a5dd69efe74a620530fa5fd37ea)).

| Workload | Measurement | Successful release sessions | Results |
| --- | --- | ---: | --- |
| RPC text (100 prompts, no tools) | Timing only | 30/30 | [Session and prompt timings](rpc-text-baseline/timing/summary.md) |
| Tool results with auto-compaction (2,000 prompts) | Timing only | 30/30 | [Session and prompt timings](tool-results-auto-compaction/timing/summary.md) |
| Tool results with auto-compaction | Ordinary heap sampling, no tracing or forced GC | 6/6 | Charts below |
| Tool results with auto-compaction | V8 trace, no forced GC | 6/6 | Charts and GC tables below |
| Tool results with auto-compaction | Forced GC every 250 prompts, no tracing | 30/30 | [Per-release retained growth and final heap](tool-results-auto-compaction/memory/comparison/summary.md) |

Trials ran sequentially in fresh Pi processes. Five-round suites rotated the release order. Builds and shutdown are excluded from RPC timings. All tool sessions completed 4,000 model turns and 2,000 tool calls, each returning an 8 KiB result. Do not mix timing-only, traced, ordinary, and forced-GC measurements.

## Memory reports

The SVG opens as a chart. Download the self-contained HTML to view its event tables locally. The representative post-GC chart is the actual run with the median growth rate, not an averaged curve.

| Release (Pi revision) | Ordinary heap | Heap with V8 trace | Post-GC heap (median-rate run) |
| --- | --- | --- | --- |
| v1.3.0 ([`71023aec1`](https://github.com/earendil-works/pi/tree/71023aec1546d6d677a65669c5665c0927ce0dd0)) | [SVG](tool-results-auto-compaction/memory/v1.3.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.3.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.3.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.3.0/memory.html) | Round 5: [SVG](tool-results-auto-compaction/memory/comparison/v1.3.0/run-5/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.3.0/run-5/memory.html) |
| v1.4.0 ([`4a080252f`](https://github.com/earendil-works/pi/tree/4a080252f06caf63a525d7873c5d94d3c23887e0)) | [SVG](tool-results-auto-compaction/memory/v1.4.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.4.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.4.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.4.0/memory.html) | Round 1: [SVG](tool-results-auto-compaction/memory/comparison/v1.4.0/run-1/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.4.0/run-1/memory.html) |
| v1.5.0 ([`f9a263655`](https://github.com/earendil-works/pi/tree/f9a26365568127461c47a07a37dcb42c140a3ac5)) | [SVG](tool-results-auto-compaction/memory/v1.5.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.5.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.5.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.5.0/memory.html) | Round 4: [SVG](tool-results-auto-compaction/memory/comparison/v1.5.0/run-4/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.5.0/run-4/memory.html) |
| v1.6.0 ([`faac58588`](https://github.com/earendil-works/pi/tree/faac585884ae2c013a6b1400f3e9e77f10b34bac)) | [SVG](tool-results-auto-compaction/memory/v1.6.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.6.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.6.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.6.0/memory.html) | Round 5: [SVG](tool-results-auto-compaction/memory/comparison/v1.6.0/run-5/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.6.0/run-5/memory.html) |
| v1.7.0 ([`fb0fe8235`](https://github.com/earendil-works/pi/tree/fb0fe823539f6d04850f6e34748c01f01f212e1f)) | [SVG](tool-results-auto-compaction/memory/v1.7.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.7.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.7.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.7.0/memory.html) | Round 3: [SVG](tool-results-auto-compaction/memory/comparison/v1.7.0/run-3/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.7.0/run-3/memory.html) |
| v1.8.0 ([`867444aa6`](https://github.com/earendil-works/pi/tree/867444aa64f64a5dd69efe74a620530fa5fd37ea)) | [SVG](tool-results-auto-compaction/memory/v1.8.0-run-2/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.8.0-run-2/memory.html) | [SVG](tool-results-auto-compaction/memory/v1.8.0/memory.svg) / [HTML](tool-results-auto-compaction/memory/v1.8.0/memory.html) | Round 3: [SVG](tool-results-auto-compaction/memory/comparison/v1.8.0/run-3/memory.svg) / [HTML](tool-results-auto-compaction/memory/comparison/v1.8.0/run-3/memory.html) |

## Individual post-GC scores

Each cell is **growth in MiB per 1,000 prompts / post-GC MiB at prompt 2,000**. Growth uses the two endpoints of that process (prompt 250 to prompt 2,000); all eight checkpoints were validated. Medians and ranges use unrounded run scores.

| Pi | Round 1 | Round 2 | Round 3 | Round 4 | Round 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| v1.3.0 | 9.6953 / 54.613 | 9.6992 / 54.626 | 9.6964 / 54.616 | 9.6992 / 54.628 | 9.6969 / 54.622 |
| v1.4.0 | 9.7051 / 54.951 | 9.7017 / 54.957 | 9.7052 / 54.946 | 9.7061 / 54.969 | 9.6887 / 54.920 |
| v1.5.0 | 9.9594 / 55.431 | 9.9779 / 55.460 | 9.9789 / 55.466 | 9.9743 / 55.453 | 9.9621 / 55.441 |
| v1.6.0 | 9.9692 / 56.250 | 9.9722 / 56.247 | 9.9738 / 56.265 | 9.9680 / 56.246 | 9.9720 / 56.254 |
| v1.7.0 | 9.9574 / 56.430 | 9.9689 / 56.450 | 9.9608 / 56.434 | 9.9611 / 56.423 | 9.9578 / 56.435 |
| v1.8.0 | 9.9759 / 56.619 | 9.9586 / 56.590 | 9.9640 / 56.600 | 9.9647 / 56.604 | 9.9611 / 56.593 |

## Vendored checkout checks

On [`988243f90`](https://github.com/earendil-works/pi/tree/988243f90bcb42f3349bbcc48626c5adf2cc2bd7), [five text timing sessions](vendored/rpc-text-baseline/timing/summary.md) and [one full post-GC tool session](vendored/tool-results-auto-compaction/memory/comparison/summary.md) also passed. These six sessions are not pooled with the 102 release sessions. The vendored install warned about Node 26 requirements for the unused P3/P4 apps; the coding-agent package supports Node 22.19 or newer. Its build and all 14 benchmark tests passed.

## Reproduce

From the repository root with the [memory](../../docs/pi-coding-agent-memory-benchmark-plan.md) and [timing](../../docs/pi-coding-agent-timing-benchmark.md) prerequisites installed, choose an empty results root. Both checked-in scenarios select the first stable tag from each minor line, v1.3.0 through v1.8.0.

```sh
out=benchmark_results/repeat
node scripts/rpc-text-baseline/run.mjs --out-dir "$out"
node scripts/tool-results-auto-compaction/run.mjs --trace-gc --out-dir "$out"
node scripts/rpc-text-baseline/run.mjs --scenario scenarios/tool-results-auto-compaction.yaml --runs 5 --out-dir "$out"
node scripts/tool-results-auto-compaction/run.mjs --post-gc-every 250 --runs 5 --out-dir "$out"
node scripts/tool-results-auto-compaction/run.mjs --out-dir "$out"
```

For the separate checkout checks, omit `piVersions` in copies of the two YAML files and select them with `--scenario`. Use the default five text timing runs and `--post-gc-every 250 --runs 1` for the tool session. Raw checkpoints, timing samples, traces, manifests and build logs remain local.
