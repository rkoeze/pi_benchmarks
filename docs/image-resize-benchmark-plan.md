# Pi image resize benchmark implementation plan

Measure how much time Pi saves per image when it skips unused encodings, and whether images that already fit incur any extra cost. Compare the change (`f4e6b6e9f`) with its parent (`fa1dfe547`). The hypothesis is that skipping encodings helps most when the first PNG or JPEG fits. A tight byte limit can force Pi to try several encodings anyway. [Pi change](https://github.com/rkoeze/pi/commit/f4e6b6e9fdf46f4736577f4e216e41ef64a00edf)

## Selecting releases and PR commits

Extend the existing `piVersions` scenario field to accept an ordered mix of stable Pi release tags and Git commit SHAs. The first entry is the baseline. To compare a release with a PR, copy the PR’s head commit SHA into the list. For example, the proposed YAML would compare these two targets.

```yaml
piVersions:
  - "v1.9.0"                                    # Release baseline
  - "f4e6b6e9fdf46f4736577f4e216e41ef64a00edf"  # Candidate commit
```

For the image benchmark’s parent-versus-change comparison, use `fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00` as the first entry. Pinning a PR by SHA makes the run reproducible after new commits are pushed. To measure the updated PR, change its entry to the new SHA.

Implement this once in the shared `piTargets` resolver so the image, RPC timing and memory runners all support it. Existing tag-only scenarios keep their current behavior. Omitting `piVersions` still selects the built `vendor/pi` checkout. [Shared target resolver and build helper](../scripts/coding-agent-benchmark.mjs)

- Resolve release tags through the existing tag lookup. Resolve SHAs in `vendor/pi` before building. Accept a short SHA when it identifies one local commit, and use the full SHA for fetching a missing commit from `origin`.
- If the remote cannot supply a pinned SHA directly, identify the missing commit and explain how to fetch the PR head ref (on GitHub, `refs/pull/<number>/head`) or the contributor’s fork branch into `vendor/pi`. Verify that the requested commit is available before timing.
- Build each target at its resolved commit. Use the tag or full SHA as the target label in run directories and trial exports, and record the full resolved SHA as `piRevision` in every manifest. Test tag-only, SHA-only, mixed and omitted inputs, target order, and errors for unknown or ambiguous commits.

## Proposed workload

Use one fixed `inputLimits.images.resize` profile for every case. Pi’s example vision model allows up to **1,568 × 1,568 pixels**, requires the padded base64 payload to be **under 512 KiB**, and sets **JPEG quality to 75**. Supply these limits directly to Pi so the comparison can run offline. [Model profile in Pi’s documentation](../vendor/pi/packages/coding-agent/docs/models.md#describe-model-input-and-caching)

| Case | Proposed input | What it tests |
| --- | --- | --- |
| Below the limit | 640×480 tiled PNG | Cost of checking and returning an image that already fits. |
| Exactly at the limit | 1568×1568 tiled PNG | Pass-through at the maximum dimensions while comfortably under the byte cap. |
| One pixel over | 1569×1568 tiled PNG | Cost of entering the resize path for one extra column. Use the same tile pattern as the exact-limit control. |
| Moderate downscale | 2352×1560 grainy gradient JPEG | Reduce each dimension by a factor of 1.5 to reach 1568×1040. |
| Large downscale | 4704×3120 grainy gradient JPEG | Reach the same output dimensions from four times as many input pixels as the moderate case. |
| Byte limit only | 720×480 seeded noise PNG | Require a lower JPEG quality while keeping the original dimensions. |
| Repeated downsizing | 1568×1568 seeded noise PNG | At the same dimensions as the exact-limit control, require further pixel reduction after the available JPEG qualities exceed the cap. |

## Repository structure

Use the existing RPC text timing benchmark as the implementation template. Follow its scenario format, command-line interface, trial lifecycle and report layout. The image-specific work is generating fixtures, timing Pi’s resize call and checking the returned images. [Reference scenario](../scenarios/rpc-text-baseline.yaml) · [Reference runner](../scripts/rpc-text-baseline/run.mjs) · [Timing tests](../scripts/rpc-text-baseline/timing.test.mjs)

| Part | Planned location and behavior |
| --- | --- |
| Scenario | `scenarios/image-resize.yaml` defines the schema version, scenario name, timing measurement, seed, run count, model profile and image cases. Include the launch command at the top. Pin the parent and candidate in that order in `piVersions`. |
| Runner | `scripts/image-resize/run.mjs` defaults to the image scenario and supports the standard `--scenario`, `--runs`, `--out-dir` and `--help` flags. Reuse the shared scenario loader, run-directory helpers and trial ordering. Keep image generation alongside the runner. |
| Scoring and tests | Keep timing summaries in `scripts/image-resize/timing.mjs` and test them alongside the runner in `timing.test.mjs`. Cover the median and p95 calculations, failure counts and a one-round run through the normal entry point. |
| Trial records | Under `<results-root>/image-resize/timing/<target>/run-N/`, write `manifest.json` for the effective scenario, revision, environment and outcome, and `timings.json` for per-image samples. Use the shared numbered directory convention for repeat invocations. |
| Published results | Use `benchmark_results/YYYY-MM-DD/image-resize/timing/` for `trials.json` and `summary.md`. Let the dated batch select the image comparison and generate its README links from that selection. The report should regenerate from saved trials alone. |

The shared helpers already handle validated result paths, numbered runs, revision order and medians. The dated comparison reporter currently handles three named panels. Add an image panel for batches that select it, with image-specific fields for input and output dimensions, payload size and latency. [Run helpers](../scripts/coding-agent-benchmark.mjs) · [Suite helpers](../scripts/coding-agent-benchmark-suite.mjs) · [Comparison reporter](../scripts/benchmark-comparison/report.mjs) · [Example dated report](../benchmark_results/2026-12-10/README.md)

## Implementation sequence

1. **Prepare the inputs.** Load the scenario and build both revisions before timing. Use the same Node and Photon versions. Generate valid PNGs and JPEGs from the scenario seed once per comparison and give both revisions the same bytes.
2. **Verify the cases before timing.** On the parent revision, record each output’s dimensions, format, padded base64 length, resize flag and content hash. Check that the two controls preserve the input bytes. For the byte-limited cases, inspect candidate sizes outside the timed run and adjust the fixture texture if needed to reach the intended path. Freeze the fixtures before comparing revisions.
3. **Measure Pi’s resize call.** Start a monotonic timer immediately before passing the in-memory image and limits to `resizeImage`. Stop when the call resolves. This includes worker startup, image transfer, decoding, resizing, encoding and worker teardown. Fixture generation, disk access for fixtures, output validation and model inference fall outside the interval.
4. **Pair the trials.** Run one untimed warm-up per case and revision, then 20 measured rounds on the same machine. In each round, run each revision in a fresh process with the same case order. Alternate which revision goes first and rotate the starting case across rounds. Record a failed worker call or output mismatch in the trial manifest.
5. **Report the comparison.** Show completed and started trials for each revision and calculate latency from completed, comparable trials. For each case, show input and output dimensions, payload size, median and p95 milliseconds per image, and the absolute and percentage change in median time from the first configured target. Retain image hashes with the trial records.

The benchmark will be ready to use when each case demonstrably exercises its intended path, both revisions return byte-identical images within the limits, and the summary can be reproduced from the saved trials. Report the pass-through controls separately so an improvement on large images cannot hide a regression on small ones.
