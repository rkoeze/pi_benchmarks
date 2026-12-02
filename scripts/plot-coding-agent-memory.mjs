// Render a completed benchmark from disk; nothing here runs in the measured Pi process.
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const MiB = 2 ** 20;
const mib = (bytes) => `${(bytes / MiB).toFixed(1)} MiB`;
const count = (n, noun) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;
const xml = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const text = (x, y, value, attrs = "") => `<text x="${x}" y="${y}" ${attrs}>${xml(value)}</text>`;

function htmlReport(scenario, chart, compactions) {
  const rows = compactions.map(r => `<tr>${[r.compaction, r.prompt, r.turn, mib(r.heapBytes), r.activeMessages]
    .map(value => `<td>${xml(value)}</td>`).join("")}</tr>`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(scenario)} · Pi memory benchmark</title>
<style>
body{margin:0;padding:clamp(1rem,3vw,3rem);font:1rem/1.5 system-ui,sans-serif;color:#203748;background:#fbfcfd}
main{max-width:70rem;margin:auto}h1{font-size:1.5rem;overflow-wrap:anywhere}h2{font-size:1.2rem}
figure{margin:0;border:1px solid #d7e1e5}figure,.table-wrap{overflow-x:auto}figure svg{display:block;width:100%;min-width:44rem;height:auto}
table{border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{padding:.4rem 1rem;text-align:right;border-bottom:1px solid #d7e1e5}th{background:#eaf2f5}
</style>
</head>
<body><main>
<h1>${xml(scenario)}</h1>
<figure>${chart}</figure>
<h2 id="compactions">Completed compactions</h2>
${rows.length ? `<div class="table-wrap"><table aria-labelledby="compactions"><thead><tr>
<th scope="col">Compaction</th><th scope="col">Prompt</th><th scope="col">Turn</th><th scope="col">Heap after</th><th scope="col">Active messages after</th>
</tr></thead><tbody>${rows.join("\n")}</tbody></table></div>` : "<p>None during this run.</p>"}
</main></body>
</html>\n`;
}

export function writeMemoryReports(dir, { htmlOnly = false } = {}) {
  const run = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (!run.success) throw new Error("Cannot chart an incomplete or failed run");
  const rows = readFileSync(join(dir, "checkpoints.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const first = rows[0], last = rows.at(-1);
  if (first.event !== "ready" || last.event !== "finished") throw new Error("Missing ready or finished checkpoint");
  const compactions = rows.filter(r => r.event === "compaction_end" && r.outcome === "success");
  const peak = rows.reduce((max, r) => Math.max(max, r.heapBytes), 0);
  const left = 80, right = 1070;
  const x = turn => left + turn / Math.max(1, last.turn) * (right - left);

  function panel(label, field, unit, top, bottom, color) {
    const samples = rows.filter(r => Number.isFinite(r[field]));
    if (!samples.length) throw new Error(`No checkpoints with ${field}`);
    let low = field === "heapBytes" ? Infinity : 0, high = 0;
    for (const r of samples) {
      low = Math.min(low, r[field] / unit);
      high = Math.max(high, r[field] / unit);
    }
    const rough = Math.max(1, (high - low) / 5);
    const scale = 10 ** Math.floor(Math.log10(rough));
    const step = scale * [1, 2, 5, 10].find(n => n * scale >= rough);
    low = Math.floor(low / step) * step;
    high = Math.max(low + step, Math.ceil(high / step) * step);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    const grid = [];
    for (let v = low; v <= high; v += step) {
      grid.push(`<path d="M${left} ${y(v)}H${right}" stroke="#d7e1e5"/>`, text(left - 12, y(v) + 4, v, 'text-anchor="end" class="tick"'));
    }
    const points = samples.map(r => `${x(r.turn).toFixed(2)},${y(r[field] / unit).toFixed(2)}`).join(" ");
    const series = samples.length === 1
      ? `<circle cx="${x(samples[0].turn)}" cy="${y(samples[0][field] / unit)}" r="3" fill="${color}"/>`
      : `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>`;
    const markers = compactions.map(r => `<g><title>${xml(`Compaction ${r.compaction} (${r.reason}) · prompt ${r.prompt}, turn ${r.turn} · ${mib(r.heapBytes)}, ${r.activeMessages} active messages`)}</title>
      <path d="M${x(r.turn)} ${top}V${bottom}" class="guide"/><circle class="marker" cx="${x(r.turn)}" cy="${y(r[field] / unit)}" r="3.5"/></g>`);
    return `<g id="${field}">${text(left, top - 15, label, 'class="label"')}${grid.join("\n")}${series}${markers.join("\n")}</g>`;
  }

  const divisions = Math.min(5, last.turn);
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => {
    const turn = Math.round(i * last.turn / (divisions || 1));
    return text(x(turn), 571, turn.toLocaleString("en-US"), 'text-anchor="middle" class="tick"');
  });
  const metrics = [["READY", mib(first.heapBytes)], ["SAMPLED PEAK", mib(peak)], ["FINISH", mib(last.heapBytes)], ["COMPLETED COMPACTIONS", compactions.length]];
  const scenario = run.scenario.name ?? basename(run.scenarioPath);
  const revision = run.piRevision.slice(0, 9);
  const pi = run.piVersion ? `${run.piVersion} (${revision})` : revision;
  const chart = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 640" width="1120" height="640" role="img" aria-labelledby="title desc">
<title id="title">Pi heap usage by model turn</title><desc id="desc">Heap usage in MiB and active context messages on the same turn axis. Dashed markers show completed compactions.</desc>
<style>text{font:15px system-ui,sans-serif;fill:#203748}.tick{font-size:12px;fill:#4a6070}.label{font-weight:650}.kicker{font-size:11px;font-weight:650;letter-spacing:1.1px;fill:#496577}.value{font-size:22px;font-weight:650}.guide{stroke:#a34c0b;stroke-dasharray:3 4;opacity:.6}.marker{fill:white;stroke:#a34c0b;stroke-width:2}</style>
<rect width="1120" height="640" fill="#fbfcfd"/>
${text(40, 33, "PI  /  MEMORY BENCHMARK", 'class="kicker"')}${text(1080, 33, `Pi ${pi} · Node ${run.nodeVersion}`, 'text-anchor="end" class="tick"')}
${text(40, 73, "Heap usage over model turns", 'style="font-size:32px;font-weight:650"')}
${text(40, 101, `${scenario} · ${count(last.prompts, "prompt")} · ${count(last.turns, "turn")} · ${count(last.toolCalls, "tool call")}`)}
<rect x="40" y="119" width="1040" height="65" rx="8" fill="#eaf2f5"/>
${metrics.map(([label, value], i) => text(60 + i * 255, 141, label, 'class="kicker"') + text(60 + i * 255, 170, value, 'class="value"')).join("\n")}
${panel("Pi heap used (MiB)", "heapBytes", MiB, 232, 401, "#295e93")}
<path d="M887 213h23" class="guide"/><circle class="marker" cx="898" cy="213" r="3.5"/>${text(918, 217, "Completed compaction", 'class="tick"')}
${panel("Active context (messages)", "activeMessages", 1, 458, 550, "#10776d")}
${ticks.join("\n")}${text((left + right) / 2, 597, "Completed model turns", 'text-anchor="middle" class="label"')}
${text(40, 626, `Heap includes temporary allocations. ${run.snapshots.length ? "Snapshot run: GC was forced at selected checkpoints." : "No forced GC. Context compaction is not garbage collection."}${run.gcTrace ? " GC tracing enabled." : ""}`, 'class="tick"')}
</svg>\n`;
  const htmlPath = resolve(dir, "memory.html");
  writeFileSync(htmlPath, htmlReport(scenario, chart, compactions));
  if (htmlOnly) return [htmlPath];
  const svgPath = resolve(dir, "memory.svg");
  writeFileSync(svgPath, chart);
  return [svgPath, htmlPath];
}

if (import.meta.main) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: { html: { type: "boolean" } } });
    if (positionals.length !== 1) throw new Error("Usage: node scripts/plot-coding-agent-memory.mjs [--html] <results-directory>");
    console.log(writeMemoryReports(positionals[0], { htmlOnly: values.html }).join("\n"));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
