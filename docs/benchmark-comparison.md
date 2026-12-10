# Publishing a release comparison

From a clean checkout, Node alone can regenerate the [December 10 figure](../benchmark_results/2026-12-10/benchmark-comparison.svg):

```sh
node scripts/plot-benchmark-comparison.mjs benchmark_results/2026-12-10
```

The plotter reads the ordered release list and the three `*-trials.json` files, not the installed Pi, local run directories or rounded Markdown tables. Each panel keeps its own vertical scale, completion counts and link to its data. The [dated report](../benchmark_results/2026-12-10/README.md) links the corresponding numerical summaries.

## Select a new batch

1. Measure the [two timing workloads](pi-coding-agent-timing-benchmark.md) and the [post-GC tool workload](pi-coding-agent-memory-benchmark-plan.md#post-gc-heap-growth) under the same dated results root. Use a fresh process per trial. Do not request tracing or snapshots for these suites.
2. Copy [`benchmark-comparison.json`](../benchmark_results/2026-12-10/benchmark-comparison.json) into that root. Set the date and **all** target release tags in display order, including any with no measurements. The manifests identify the host and Node executable at launch. Only the [December 4 batch](../benchmark_results/2026-12-04/benchmark-comparison.json) needs `legacyHost` from its report, because those manifests predate host recording.
3. Set each `sources` entry to a reference trial directory, relative to the batch root: `<exact-suite>/<release>/run-N`. This selects both the suite invocation (e.g. `timing-run-2`, **not** all `timing*`) and the settings to match. Choose an unprofiled text timing trial, an unprofiled compacting tool timing trial and an untraced post-GC tool trial with an empty snapshot list. The reference selects settings, not a representative measurement.
4. Export while the original manifests are still available:

   ```sh
   node scripts/plot-benchmark-comparison.mjs --collect benchmark_results/<date>
   ```

   This writes the three trial files and renders the SVG. Check exclusions before publishing. For a different settings group select a reference from that group and publish a separate comparison; do not combine the records.

## What the records mean

Each file names one suite directory and records the shared host, Node runtime, RPC client revision, provider/model, workload (including seed and all payload templates), built-ins and profiling settings. The collector checks those fields before aggregation. Runs with different settings are listed separately in `excluded` with their relative directory and differing values. Sibling invocations, build logs, diagnostic directories and the vendored checkout are not trial sources.

A release's denominator is its matching **start manifests**, not the planned number of rounds. The numerator counts completed trials, even if a particular metric is undefined (e.g. a single GC sample cannot yield a growth rate). Every eligible record has a release, revision, round, outcome, completed compactions and failure reason when available. Compactions are an outcome, **not** an eligibility filter. Only completed trials with a defined value contribute to that metric. Nulls appear as gaps, never zeros.

- **Text:** median session elapsed milliseconds, first prompt write to final settle. Whiskers are the fastest and slowest completed sessions.
- **Tool timing:** median across sessions of each session's first- and last-quarter p50. Each quarter contains `ceil(promptCount / 4)` prompts at its respective end of that panel's workload.
- **Heap:** median and observed range of per-session post-GC growth rates (endpoint change in MiB × 1,000 / prompt span). Sampling starts at the first interval or the final prompt, whichever comes first, and includes the final prompt. The records also retain the final post-GC MiB.

All measurements come from the manifests' precomputed `timing` or `postGc` statistics, at their original precision. Only display values are rounded. The text timing summary reports session time in **seconds to three decimal places**, i.e. whole milliseconds on the chart. For historical batches without original trials, keep the published table at its original precision and label it **summary-only**. Do not reconstruct attempts from medians, ranges or chart coordinates.

## Repository and wiki

Publish the dated README, batch selection, three trial JSON files, three numerical summaries and `benchmark-comparison.svg` together. Raw manifests, timing arrays, checkpoints, traces, snapshots and build logs stay local. If a new README or summary is ignored, stage just that report with `git add -f <path>`.

In the [wiki](https://github.com/rkoeze/pi_benchmarks/wiki) checkout, copy the **same SVG** and its three sibling `*-trials.json` files into `images/<date>/` (preserve the relative data links). Embed `![Text time, early/late tool latency and post-GC growth by Pi release](images/<date>/benchmark-comparison.svg)` on the batch page. Caption it with the date and link the three JSON files and the three dated repository summaries below the image: embedded SVG links are not interactive in every viewer. Link the batch page from the wiki home, rather than publishing a per-release gallery.

For a GC or compaction timeline, run `node scripts/tool-results-auto-compaction/plot-memory.mjs <single-run-directory>` on the original checkpoints. This is optional and not part of release report generation.
