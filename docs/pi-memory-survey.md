# Where else Pi spends memory: pasting, editing, exporting, and summarizing

**For interactive use, start with paste handling.** A 2 MiB paste made the editor allocate character arrays just to discard control characters. Removing those arrays saved ~102 MiB of peak process memory on this fixture. **For saved sessions, the largest peak was HTML export.** Changing just the order of template substitutions helped; writing the embedded transcript incrementally helped more. Neither fix requires dropping history or changing what the model sees.

This follows the `pi-performance` notes `our3`, `zxmk`, `wzvm`, and `hb02`. Those covered image encoding, Bash output, session-ID lookup, projections, turn-end previews, event dispatch, and inactive tool bodies on `f17b36ac6`. This survey measures different paths on the repository's pin, **Pi 1.7.0 `b9aae3596`, Node v22.23.2, macOS arm64**. The experiments are not shipped runtime changes.

## Results (medians of five fresh processes per variant)

| Workload and one change relative to stock | Peak RSS, MiB | Operation, ms | Sampled JS allocations, MiB |
|---|---:|---:|---:|
| Paste 2 MiB once: filter without character arrays | 164.4 → **62.4** | 75.0 → **2.1** | 135.7 → **2.1** |
| Paste 512 KiB, then type 64 spaces: share immutable text in undo snapshots | 98.6 → 85.3 | 26.7 → 23.3 | 67.2 → 34.9 |
| Eight exact replacements in a 4.46 MiB file: normalize once for duplicate checks | 193.7 → **145.0** | 144.7 → **63.3** | 169.4 → **56.9** |
| Same file, **one** replacement (control) | 127.3 → 127.6 | 28.9 → 28.7 | 25.2 → 25.3 |
| Export 24.67 MiB JSONL: insert the session data **last** | 453.5 → **321.5** | 183.7 → 141.1 | 341.5 → 144.7 |
| Same export: write the embedded data **incrementally** | 453.5 → **143.9** | 183.7 → **115.4** | 341.5 → 137.1 |
| Format 64 summary inputs, **eight** text blocks per tool result: collect only the prefix | 66.2 → 66.0 | 3.84 → 3.13 | 32.4 → **14.4** |
| Same text, **one** block per result (control) | 65.1 → 65.0 | 2.01 → 1.98 | 7.9 → 7.5 |

Peak RSS is the process high-water mark through the operation. Allocations are cumulative estimates from **separate** Inspector runs, not live bytes. The standout **retained-heap** result was undo: measured above each worker's idle baseline after GC, the active draft added **32.69 → 0.68 MiB**. These rows are not additive, nor estimates of savings per ordinary agent turn.

## What to change, and what must stay the same

### 1. Stop expanding a paste into an array of characters

[`Editor.handlePaste`](../vendor/pi/packages/tui/src/components/editor.ts#L1235) already decodes terminal control-key sequences and normalizes line endings and tabs. It then does `split("").filter(...).join("")` before deciding whether to display a paste marker. Replace **only** that filter with removal of code units `0x00–0x09` and `0x0b–0x1f`. This preserves the old predicate, including LF, DEL and UTF-16 surrogate halves. It does not change which pastes get markers.

The large fixture was printable ASCII, in one bracketed paste, with no later edits. A separate check covered every C0 control, a terminal-encoded newline, tabs, CRLF, Unicode, a lone surrogate, and insertion of a path after a word. Test split terminal input and many short lines next: the later `split("\n")` for the marker's line count is **still there**. Also check a small paste sliced out of a large input buffer; avoiding a copy can extend the lifetime of the backing string.

### 2. Give editor undo snapshots their own containers, not their own paste bodies

[`pushUndoSnapshot`](../vendor/pi/packages/tui/src/components/editor.ts#L2091) passes the editor state and the entire paste registry to a [generic `structuredClone` stack](../vendor/pi/packages/tui/src/undo-stack.ts#L7). A marker may occupy only a few terminal cells while every undo point gets another copy of its payload. On this Node build the ~32 MiB difference is consistent with **64 × 512 KiB**.

For this editor's snapshot type only, copy the cursor scalars, the lines array and the `Map`; share their immutable **string values**. Do not borrow the mutable map/array or weaken `UndoStack` for other callers. The probe undid every step back through the original paste, checked cursor and expanded text, deleted/restored a marker, reset/restored a multiline draft, then submitted and checked that undo was empty. After unwinding and clearing, both processes came back to within 0.3 MiB of baseline. This is expensive **live draft history**, not evidence of a leak after submission. Test multiple marker renumberings, history navigation, and a long draft made of distinct edits before adopting it. A byte cap that discards undo steps is a separate, user-visible policy; it wasn't necessary for this win.

### 3. Reuse the file's fuzzy spelling within one batch edit

The [edit matcher](../vendor/pi/packages/coding-agent/src/core/tools/edit-diff.ts#L343) checks uniqueness in **fuzzy-normalized** text even for exact matches. [`countOccurrences`](../vendor/pi/packages/coding-agent/src/core/tools/edit-diff.ts#L290) normalizes the entire comparison file per edit: NFKC, split/trim/join lines, then punctuation and space substitutions. The prototype lazily computes that string **once per `applyEditsToNormalizedContent` call** for duplicate checks. It doesn't cache across calls, change how matches are found, or replace the already-windowed diff. The one-edit control has no normalization to reuse and shows no reliable win.

The test used the real edit tool on a 120,000-line file. File bytes, returned display diff, unified patch and first changed line matched. Additional cases covered mixed endings/BOM, exact plus fuzzy edits, a fuzzy-equivalent duplicate of an exact hit, three duplicates, overlap, empty/missing/whitespace text, and a no-op; rejected edits left the file untouched. Next check preview plus execute in the TUI, and batches dominated by *fuzzy* matches: the initial search and line-widening passes still do their own work. Never cache by pathname alone; an intervening write would make offsets unsafe.

### 4. Keep the large transcript out of HTML template processing

[Both exporters](../vendor/pi/packages/coding-agent/src/core/export-html/index.ts#L143) build a session object, stringify the whole object, make a UTF-8 buffer and a base64 string, substitute it into the template, then write one HTML string. In stock Pi there are still three library placeholders to replace **after** inserting the large string.

- **Small patch:** expand the CSS, viewer and libraries first; substitute base64 last. Keep replacement callbacks so literal dollar signs in the embedded scripts survive. This alone reduced peak RSS by at least **124 MiB in every pair**.
- **Larger patch:** write the fixed prefix, then JSON encoded to base64 in batches, then the suffix. Serialize whole entries in order, omit absent optional fields as before, and carry **0–2 UTF-8 bytes** between base64 batches (padding each entry separately breaks the payload). This saved at least **306 MiB in every pair**; stock's peak varied from 449 to 520 MiB. It still opens the same `SessionManager` and retains its entries. Memory for one huge entry, a large pre-rendered tools object, and the browser's [decode/parse](../vendor/pi/packages/coding-agent/src/core/export-html/template.js#L8) is not fixed by streaming the writer.

The timed standalone export included opening the transcript: 768 entries with 32 KiB of text apiece and forks. The complete HTML matched stock byte for byte (SHA-256). A second, small `exportSessionToHtml` case included tool renderers, system prompt, Unicode, escape sequences and template-like text. The writer prototype handles **new regular files only**. Before shipping, test empty/legacy files, image-heavy or single-giant-entry sessions, existing destinations, serialization and disk-write failures. Decide how to preserve the prior destination and its intended permissions/symlink behavior on failure. If the one-line reorder meets the memory target, stop there.

### 5. Truncate multi-block tool results *before* joining them for summaries

[`serializeConversation`](../vendor/pi/packages/coding-agent/src/core/compaction/utils.ts#L121) joins all tool text blocks without a separator and **then** truncates at 2,000 UTF-16 code units. Walk the text blocks once, counting all lengths for the notice and collecting at most 2,001 units. The extra unit lets `sliceHead` detect a surrogate pair across the cut, even when its halves are in different blocks. Preserve stock's omission count and skip non-text blocks. This changes neither the persisted tool result nor the summary prompt.

Each replay formatted 48 × 8 KiB results (384 KiB input) 64 times. With eight blocks per result, this cut sampled allocations and halved the median GC count (10 → 5), **not** peak RAM in any meaningful way. With one block there was little difference. The full output matched across both shapes, with extra checks for empty/image-only results and Unicode boundaries. Prioritize this only if multi-block results, e.g. from extensions or MCP, occur often in real compactions. Count blocks and bytes, not their contents, then run a full RPC compaction comparison before changing core.

## Where to look next (not measured savings)

| Symptom | Mechanism and discriminating test |
|---|---|
| Idle memory between calls to a real provider | The [cache warmer](../vendor/pi/packages/coding-agent/src/core/cache-warmer.ts#L131) can keep the eligible request context/options to replay it; `clearRun` drops the run and cancels the timer. The faux fixture has no eligible cache lifetime. Compare settled post-GC heap with `cacheWarming: "idle"` vs `"streaming"` on the same cache-eligible workload. Measure cache cost/latency too. References can share data with the live transcript; don't count the logical request length as extra heap. |
| Memory spikes during calls where only the final answer is needed | [`EventStream.push`](../vendor/pi/packages/ai/src/utils/event-stream.ts#L43) queues events with no waiting consumer; [`completeSummarization`](../vendor/pi/packages/coding-agent/src/core/compaction/compaction.ts#L619) can await `.result()` alone. Test a private result-only path against a paced stream of long deltas, recording high-water queue length, peak bytes and final/error parity. Do **not** clear the public queue on `.result()`: a probe resolved the final value, then a late iterator still read both the delta and the final event. |
| Memory stays high while searching saved sessions | This is different from resolving a unique ID prefix. [Listing](../vendor/pi/packages/coding-agent/src/core/session-manager.ts#L803) constructs `allMessagesText`; [search](../vendor/pi/packages/coding-agent/src/modes/interactive/components/session-selector-search.ts#L45) can retain lowercase and whitespace-normalized text while each `SessionInfo` key lives. Try a byte budget for **derived** search strings, keeping the unmodified text for regex searches. Compare heap before typing, after literal/phrase searches, and after closing; require identical matches/order and measure repeated-keystroke latency so eviction doesn't just turn retention into churn. |

**Without changing Pi:** for a large local log, pass its path and ask for the relevant line range instead of pasting the entire log into the draft and transcript. The [local text reader](../vendor/pi/packages/coding-agent/src/core/tools/read.ts#L140) already retains only the selected display window for normal integer ranges, though it still scans to count lines. For a big saved export, `pi --export session.jsonl output.html` after exiting the interactive session isolates the spike in a short-lived process; it does not lower the exporter’s own peak. Earlier compaction, a larger V8 heap limit or forced GC on every turn would not remove any of the copies measured here.

## Measurement setup

The survey used one-off microbenchmarks. The [main RPC benchmark](pi-coding-agent-memory-benchmark-plan.md) is separate and does not reproduce the table above.

- The unchanged [stock RPC fixture](pi-coding-agent-memory-benchmark-plan.md) completed 500 prompts, 1,000 turns, 500 tool calls, 11 compactions and 22 summary requests on the rebuilt pin. The largest **sampled checkpoint** was 79.8 MiB `heapUsed`. That is neither peak RSS nor a post-GC sample. This was a baseline check, **not** an end-to-end A/B of these changes. The in-memory fixture does no file export, TUI input or real file edits, and its canned tool returns one text block.
- The survey used deterministic synthetic inputs and ran each variant in a fresh process against the unbundled build. Prototype changes were process-local and checked against the build. No vendored source edits, provider requests, credentials, or real transcripts. Stock/candidate order alternated; the insert-last export arm rotated among them.
- **Timing runs:** no forced GC, snapshots or allocation profiler. Elapsed time covers just the operation; [Node `maxRSS`](https://nodejs.org/docs/latest-v22.x/api/process.html#processresourceusage) includes imports and setup since process launch, divided by 1,024 for MiB. GC entries are those starting in the timed interval. Hashing and extra parity cases come after measurement. These are local operations, not UI frame time, remote model latency or child-process-tree totals.
- **Allocation runs:** separate Inspector sampling at a 16 KiB mean interval, including objects collected by minor and major GC. Values estimate JS heap allocations, **not** native buffers or RSS. **Live-heap runs:** undo only, in separate `--expose-gc` workers, sampling the idle, active and cleared states after yields and explicit GC. One should not add [`arrayBuffers` to `external`](https://nodejs.org/docs/latest-v22.x/api/process.html#processmemoryusage) in a follow-up native-memory profile; they're overlapping counters.
