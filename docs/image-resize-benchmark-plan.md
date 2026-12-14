# Implementation plan for image workloads in the Pi benchmark suite

Compare the change that skips unused image encodings (`f4e6b6e9f`) with its parent (`fa1dfe547`) on seven image cases. Measure prompt latency and throughput in a 20-prompt session, and peak resident set size (RSS) in a fresh Pi process handling one prompt. Both scenarios attach images directly to RPC prompts. A developer should be able to add an image workload by writing scenario YAML and supplying its images. [Pi change](https://github.com/rkoeze/pi/commit/f4e6b6e9fdf46f4736577f4e216e41ef64a00edf)

## Run and replay the comparison

From the repository root, initialize `vendor/pi` and install its locked dependencies if needed (`git submodule update --init vendor/pi` and `npm ci --ignore-scripts --prefix vendor/pi`). Run the templates sequentially on the same host:

```sh
node scripts/run.mjs --list
out=benchmark_results/$(date -u +%F)
node scripts/run.mjs --scenario image-rpc-prompt-peak-rss --scenario image-rpc-prompt-timing --out-dir "$out"
```

Repeat `--scenario` to run only the named scenarios in order. You can also pass a YAML path with a declared `measurement`. Use `--all` instead to run every scenario, including the text, tool and heap benchmarks. Add `--list` to preview a selection without building Pi. Add `--runs 1` to override the defaults for a single round per selected scenario.

For image scenarios, repeat `--case` to select specific case IDs. The runner includes the no-image control automatically. For example, to compare the pixel boundary without running any other images:

```sh
node scripts/run.mjs --scenario image-rpc-prompt-timing --case at-limit --case one-pixel-over
```

Each case gets a `timing/` suite (`timing-run-2/` on a rerun) with `summary.md` and `trials.json`. Verification uses disposable processes; a failed check records one failed attempt for the affected target without measuring an invalid workload. To add a local image to both templates, add a `file:` entry to [the shared case list](../scenarios/fixtures/image-resize-cases.yaml). The path is relative to that list. Optional `expect` fields assert pass-through, output dimensions or the byte-only JPEG fallback quality.

Select the cases for a dated report in `$out/benchmark-comparison.json`. Use the `<name>-<case-id>` keys in display order, pointing to one reference trial per suite. For example, this selects just the peak-RSS control and one image:

```json
{
  "date": "2026-12-13 UTC",
  "releases": ["fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00", "f4e6b6e9fdf46f4736577f4e216e41ef64a00edf"],
  "sources": {
    "image-rpc-prompt-peak-rss-no-image": "image-rpc-prompt-peak-rss-no-image/timing/fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00/run-1",
    "image-rpc-prompt-peak-rss-one-pixel-over": "image-rpc-prompt-peak-rss-one-pixel-over/timing/fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00/run-1"
  }
}
```

Set `date` to the actual batch date. Include each scenario's control for same-revision deltas. Run `node scripts/benchmark-comparison/report.mjs "$out"` to regenerate the README and summaries from `trials.json` alone. Add `--collect` to rebuild the JSON from the original manifests instead.

## Image scenario filenames and report labels

Give each planned template in `scenarios/` an `image-` filename and use its filename stem as the YAML `name`. Set its `label` to the report heading below so readers can see where the image enters Pi and what the benchmark measures.

| Planned scenario file | Report heading | Existing scenario and image workload |
| --- | --- | --- |
| `image-rpc-prompt-timing.yaml` | Prompt image · RPC timing without tools | Use `rpc-text-baseline`. Attach an image to each of 20 prompts, with tools and compaction off. |
| `image-rpc-prompt-peak-rss.yaml` | Prompt image · peak RSS | Use `rpc-text-baseline` with one prompt per process, tools and compaction off, and normal garbage collection. Attach one prebuilt image and read peak RSS when the prompt settles. |

Give each case its own fresh session so every prompt in that session exercises the same image. Include a no-image control for each scenario and revision, using the same model settings, seed, text payloads and run count. Compare the parent and candidate on the same case. Use each revision’s control to see how much an image adds to its workload. Timing uses three rounds per case and revision; peak RSS uses five. Across eight cases (seven images and one control) and two revisions, that gives **48 timing sessions** (960 prompts) and **80 peak-RSS sessions** (one prompt each), or **128 measured sessions**. [RPC baseline](../scenarios/rpc-text-baseline.yaml)

## Selecting releases and PR commits

Extend the existing `piVersions` scenario field to accept an ordered mix of stable Pi release tags and Git commit SHAs. The first entry is the baseline. To compare a release with a PR, copy the PR’s head commit SHA into the list. For example, the proposed YAML would compare these two targets.

```yaml
piVersions:
  - "v1.9.0"                                    # Release baseline
  - "f4e6b6e9fdf46f4736577f4e216e41ef64a00edf"  # Candidate commit
```

For the image benchmark’s parent-versus-change comparison, use `fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00` as the first entry. Pinning a PR by SHA makes the run reproducible after new commits are pushed. To measure the updated PR, change its entry to the new SHA.

Implement this once in the shared `piTargets` resolver used by the existing benchmark runners. Existing tag-only scenarios keep their current behavior. Omitting `piVersions` still selects the built `vendor/pi` checkout. [Shared target resolver and build helper](../scripts/coding-agent-benchmark.mjs)

- Resolve release tags through the existing tag lookup. Resolve SHAs in `vendor/pi` before building. Accept a short SHA when it identifies one local commit, and use the full SHA for fetching a missing commit from `origin`.
- If the remote cannot supply a pinned SHA directly, identify the missing commit and explain how to fetch the PR head ref (on GitHub, `refs/pull/<number>/head`) or the contributor’s fork branch into `vendor/pi`. Verify that the requested commit is available before timing.
- Build each target at its resolved commit. Use the tag or full SHA as the target label in run directories and trial exports, and record the full resolved SHA as `piRevision` in every manifest. Test tag-only, SHA-only, mixed and omitted inputs, target order, and errors for unknown or ambiguous commits.

## Defining image inputs in YAML

To define another image workload, copy the RPC baseline, give it a distinct name, and declare its model limits and image inputs. The following fragment includes a file-backed case to illustrate how to supply a new image.

```yaml
name: image-rpc-prompt-timing
label: Prompt image · RPC timing without tools
model:
  inputLimits:
    images:
      resize: { maxWidth: 1568, maxHeight: 1568, maxBytes: 524288, jpegQuality: 75 }
imageInputs:
  placement: prompt
  cases:
    - { id: no-image, label: "No image (control)", control: true }
    - id: below-limit
      label: Image pass-through (below limit)
      generate: { pattern: tiles, format: png, width: 640, height: 480 }
    - { id: my-screenshot, label: Local screenshot, file: ./fixtures/my-screenshot.png }
```

Use `placement: prompt` for both templates. Allow `casesFile: ./fixtures/image-resize-cases.yaml` in place of inline `cases` so both templates can reference one YAML list containing the control and seven image definitions below. Resolve image paths relative to the YAML that declares them. Read the file or generate the seeded image once before measurement, then reuse its original bytes.

Register the exact resize block from Pi’s documented vision-model example on the offline `faux/faux-1` model. Both dimensions may reach **1,568 px**, the padded base64 payload must be **under 512 KiB**, and the configured **JPEG quality is 75**. Pass the original image through the RPC prompt so Pi applies the model’s limits during the workload. [Model profile in Pi’s documentation](../vendor/pi/packages/coding-agent/docs/models.md#describe-model-input-and-caching)

| Case label in reports | Proposed input | What it tests |
| --- | --- | --- |
| No image (control) | Text only | Baseline for the same prompt with zero image blocks. |
| Image pass-through (below limit) | 640×480 tiled PNG | Cost of checking and returning an image that already fits. |
| Image pass-through (at pixel limit) | 1568×1568 tiled PNG | Pass-through at the maximum dimensions while comfortably under the byte cap. |
| One pixel over | 1569×1568 tiled PNG | Cost of entering the resize path for one extra column. Use the same tile pattern as the exact-limit control. |
| Moderate downscale | 2352×1560 grainy gradient JPEG | Reduce each dimension by a factor of 1.5 to reach 1568×1040. |
| Large downscale | 4704×3120 grainy gradient JPEG | Reach the same output dimensions from four times as many input pixels as the moderate case. |
| Byte limit only | 720×480 seeded noise PNG | Require a lower JPEG quality while keeping the original dimensions. |
| Repeated downsizing | 1568×1568 seeded noise PNG | At the same dimensions as the exact-limit control, require further pixel reduction after the available JPEG qualities exceed the cap. |

## Measurements

**Harness speed.** Use the existing RPC timer for the 20-prompt image baseline. Prompt latency starts immediately before the driver writes the prompt to Pi and ends at `agent_settled`. Each prompt takes one assistant turn, including Pi’s image handling and the local model response, with tools and compaction off. Report session wall time, turns per second, and per-session prompt p50/p95 for the full run and its first and last quarters. Take medians across three fresh sessions. Each quarter contains only five prompts, so its p95 is the slowest prompt in that quarter. [Timing implementation](../scripts/rpc-text-baseline/timing.mjs)

### Peak resident memory per image

Use a copy of the RPC image scenario with the same model limits, case list and pinned revisions. Apply these YAML overrides to configure the one-prompt run.

```yaml
name: image-rpc-prompt-peak-rss
label: Prompt image · peak RSS
measurement: timing
promptCount: 1
runs: 5
peakRss: true
```

1. **Run one image per process.** Prepare the fixtures outside Pi. For each case, start a fresh Pi process and send one prompt with identical input bytes on both revisions. Use the same text alone for the no-image control. Let garbage collection run normally. Start with the 1568×1568 and 1569×1568 tiled PNGs. One extra column triggers encoding with nearly the same number of decoded pixels. Include the large JPEG and both byte-limit cases in the full seven-case comparison.
2. **Read the peak inside Pi.** When `peakRss` is enabled, have the fixture read `process.resourceUsage().maxRSS` when Pi is ready and again when the prompt settles, before shutdown. The settled reading is the OS-recorded maximum resident memory of the Pi process since launch, including its image worker threads. Keep the ready reading and no-image control alongside it to show when startup sets the peak. Store both raw values in KiB in the trial manifest and in `trials.json`. [Node resource usage](https://nodejs.org/docs/latest-v22.x/api/process.html#processresourceusage)
3. **Compare revisions.** Alternate the parent and candidate order across five paired rounds per case. Convert each settled peak to MiB by dividing by 1,024. In a dedicated peak-RSS table, report each revision’s median peak and min–max range, plus the candidate median minus the parent median in MiB. A negative difference means the candidate used less peak RAM.

## Implementation sequence

1. **Extend prompt input handling.** Teach the scenario loader to read the optional image definitions and expand them into one trial workload per case. Append the case ID to the scenario name for result directories, for example `image-rpc-prompt-timing-below-limit` or `image-rpc-prompt-timing-no-image`. The driver attaches the prebuilt image in the RPC prompt’s `images` field. For the no-image control and existing text scenarios, it sends the usual text prompt. [RPC driver](../scripts/coding-agent-benchmark.mjs)
2. **Verify the workload outside measurement.** In a disposable session, check the active model limits and inspect the newest image reaching the faux provider. Record input and output hashes, MIME types, dimensions and base64 lengths. Check that the two pass-through images preserve their bytes, that the byte-limited cases reach their intended fallback, and that the no-image control delivers zero images. Freeze the inputs and verify the encoding change produces byte-identical outputs on both revisions. Flag an omitted image, a mismatched output or an unsupported profile in the trial record.
3. **Use the existing RPC runner.** Add the two image templates listed above under `scenarios/`, each with its launch command. Run either template with `node scripts/rpc-text-baseline/run.mjs --scenario <template>`. Build targets before measurement, use the same host and Node/Photon versions for the parent and candidate, and use each template’s configured number of fresh sessions per case and revision. Rotate target order each round. Keep the existing `--runs` and `--out-dir` overrides. [Timing runner](../scripts/rpc-text-baseline/run.mjs)
4. **Extend trial records and reports.** Use the existing `timing/` layout for each scenario’s manifests and timing samples. Include ready and settled peak RSS readings for the one-prompt scenario. Record the source YAML, scenario name and label, case ID and label, fixture hash, model limits, revision and prompt count. Use the scenario and case labels in console output, suite summaries and the dated README. Show completed/started trials, the change from the first revision for the same image, and the difference from the no-image control on the same revision. Let each dated batch select its case-specific sources and rebuild the Markdown tables from `trials.json`. [Comparison reporter](../scripts/benchmark-comparison/report.mjs) · [Existing dated report](../benchmark_results/2026-12-10/README.md)

**Acceptance check.** Exercise all seven image cases and the no-image control through both templates. For timing, verify 20 settled prompts and 20 latency samples per run. For peak RSS, verify one settled prompt per process, a positive ready peak, a settled peak at least as high, and a summary reproducible from the saved KiB readings. Confirm zero tool calls and compactions in both scenarios and verify that historical text scenarios still reproduce their reports. Adding a new local PNG or JPEG to a scenario should require only the file and a YAML entry.
