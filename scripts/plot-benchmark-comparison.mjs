#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { collectPanel, panels, readJson, readPanel, summarizePanel, trialsFile } from "./benchmark-comparison/trials.mjs";
import { quarterSize } from "./rpc-text-baseline/timing.mjs";

const titles = { "rpc-text": "RPC text baseline", "tool-timing": "Tool session with auto-compaction", "post-gc": "Post-GC heap growth" };
const xml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const text = (x, y, value, cls = "", anchor = "start") => `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${xml(value)}</text>`;
const number = n => n.toLocaleString("en-US");
const display = (v, digits) => v == null ? "—" : v.toFixed(digits);

function subtitle(panel, { workload: w, postGcEvery }) {
  const prompts = `${number(w.promptCount)} prompts`;
  if (panel === "rpc-text") return `${prompts} · first write to final agent_settled`;
  if (panel === "post-gc") return `GC every ${number(postGcEvery)} prompts · ${number(Math.min(postGcEvery, w.promptCount))}–${number(w.promptCount)}`;
  const bytes = new Set(w.toolCalls?.map(call => w.tools?.[call.tool]?.result?.bytes));
  const [size] = bytes;
  if (bytes.size === 1 && Number.isFinite(size)) {
    return `${prompts} · ${w.toolCallsPerPrompt} × ${size % 1024 === 0 ? `${size / 1024} KiB` : `${size} B`} result/prompt`;
  }
  return `${prompts} · ${w.toolCallsPerPrompt} tool calls/prompt`;
}

// A separate, readable scale per metric. Include both whisker endpoints and never truncate bars.
function scale(values, bars, top, bottom) {
  let low = !bars && values.length ? Math.min(...values) : 0;
  let high = values.length ? Math.max(...values) : 1;
  if (low === high) {
    const pad = Math.abs(low) * 0.05 || 1;
    if (!bars) low -= pad;
    high += pad;
  }
  const rough = (high - low) / 4, base = 10 ** Math.floor(Math.log10(rough));
  const step = base * [1, 2, 5, 10].find(n => n * base >= rough);
  const first = Math.floor(low / step), last = Math.ceil(high / step);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
  const y = value => +(bottom - (value - first * step) / ((last - first) * step) * (bottom - top)).toFixed(2);
  return { ticks, y };
}

// Wrap panel-specific host descriptions rather than overlapping the neighbouring panel.
function wrap(label, maxChars) {
  const lines = [];
  for (const word of label.split(" ")) {
    if (lines.length && lines.at(-1).length + word.length < maxChars) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

function drawPanel({ panel, settings, trials }, releases, { width, top, bottom, height }, localLabels) {
  const rows = summarizePanel({ panel, trials }, releases);
  const bars = panel === "tool-timing", heap = panel === "post-gc";
  const unit = heap ? "MiB per 1,000 prompts" : bars ? "ms per prompt" : "ms";
  const digits = heap ? 3 : bars ? 2 : 0;
  const values = bars ? rows.flatMap(r => [r.first, r.last]).filter(Number.isFinite) : rows.flatMap(r => r.range ? [r.range.min, r.range.max] : []);
  const { ticks, y } = scale(values, bars, top, bottom);
  const left = 53, right = width - 7, slot = (right - left) / releases.length;
  const x = i => +(left + (i + 0.5) * slot).toFixed(2);
  const quarter = quarterSize(settings.workload.promptCount);
  const first = `First ${number(quarter)}`, last = `Last ${number(quarter)}`;
  const parts = [
    `<rect class="card" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6"/>`,
    text(10, 26, titles[panel], "heading"), text(10, 48, subtitle(panel, settings), "muted"),
    ...localLabels.map((label, i) => text(10, 68 + 18 * i, label, "muted")),
    text(10, top - 11, bars ? `Median quarter p50 (${unit})` : heap ? unit : `Session time (${unit})`, "axis"),
  ];
  const legendY = top - 38;
  if (bars) {
    for (const [label, pos, cls] of [[first, 11, "early"], [last, width / 2, "late"]]) {
      parts.push(`<rect x="${pos}" y="${legendY - 10}" width="13" height="11" class="${cls}"/>`, text(pos + 19, legendY, label));
    }
  } else {
    parts.push(`<circle class="dot" cx="16" cy="${legendY - 4}" r="4"/>`, text(28, legendY, "Median · whiskers: observed min–max"));
  }
  for (const v of ticks) parts.push(`<path class="grid" d="M${left} ${y(v)}H${right}"/>`, text(left - 8, y(v) + 4, v, "tick", "end"));
  parts.push(`<path class="baseline" d="M${left} ${bottom}H${right}"/>`);
  if (!bars) {
    // Start a new line segment after each missing value; a gap is not evidence of a trend.
    const path = rows.map((r, i) => r.range ? `${rows[i - 1]?.range ? "L" : "M"}${x(i)} ${y(r.range.median)}` : "").join("");
    if (path) parts.push(`<path class="series" d="${path}"/>`);
  }
  const countY = bottom + 108;
  parts.push(`<rect class="count-strip" x="1" y="${countY - 16}" width="${width - 2}" height="22"/>`, text(9, countY, "Trials", "row-label"));
  const labels = bars ? ["First", "Last"] : ["Median", "Min", "Max"];
  labels.forEach((label, i) => parts.push(text(9, bottom + 44 + 18 * i, label, "row-label")));
  rows.forEach((r, i) => {
    const pos = x(i), count = `${r.completed}/${r.attempts}`;
    const cells = bars ? [r.first, r.last] : [r.range?.median, r.range?.min, r.range?.max];
    const detail = bars ? `${first}: ${display(r.first, digits)} ms; ${last}: ${display(r.last, digits)} ms` :
      `${display(cells[0], digits)} ${unit} (min–max ${display(cells[1], digits)}–${display(cells[2], digits)})`;
    parts.push(`<g><title>${xml(`${r.release}: ${detail}; ${count} completed`)}</title>`);
    if (bars) {
      const w = Math.min(slot * 0.3, 17);
      cells.forEach((value, j) => {
        if (value != null) parts.push(`<rect class="${j ? "late" : "early"}" x="${pos + (j ? 1 : -w - 1)}" y="${y(value)}" width="${w}" height="${+(bottom - y(value)).toFixed(2)}"/>`);
      });
    } else if (r.range) {
      const min = y(r.range.min), max = y(r.range.max);
      parts.push(`<path class="whisker" d="M${pos} ${min}V${max}M${pos - 4} ${min}h8M${pos - 4} ${max}h8"/>`,
        `<circle class="dot" cx="${pos}" cy="${y(r.range.median)}" r="4"/>`);
    }
    parts.push(text(pos, bottom + 20, r.release, "release", "middle"),
      ...cells.map((v, j) => text(pos, bottom + 44 + 18 * j, display(v, digits), "cell", "middle")),
      text(pos, countY, count, "cell", "middle"), "</g>");
  });
  parts.push(text(9, height - 12, "Counts: completed / started", "muted"),
    `<a href="${trialsFile(panel)}">${text(width - 10, height - 12, "Trial data ↗", "link", "end")}</a>`);
  return parts.join("\n");
}

export function renderComparison(batch, datasets) {
  const env = datasets.map(({ settings: s }) => [s.host, `Node ${s.nodeVersion}`, s.model]);
  const shared = env[0].map((v, i) => env.every(labels => labels[i] === v));
  const panelWidth = Math.max(342, 73 + batch.releases.length * Math.max(44, ...batch.releases.map(v => v.length * 7.5)));
  const local = env.map(labels => labels.filter((_, i) => !shared[i]).flatMap(s => wrap(s, Math.floor(panelWidth / 7.5))));
  const width = 3 * panelWidth + 4 * 8;
  const caption = [batch.date, ...env[0].filter((_, i) => shared[i])].join(" · ");
  const top = 121 + 18 * Math.max(...local.map(labels => labels.length)), bottom = top + 135;
  const panelHeight = bottom + 143, header = 67, height = header + panelHeight + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">Pi release comparison · ${xml(batch.date)}</title>
<desc id="desc">Text session time, early and late tool prompt latency, and post-GC heap growth. Points are release medians with observed minimum and maximum whiskers. Bars are medians of session quarter p50s. Missing measurements are gaps.</desc>
<style>
text{font:14px system-ui,sans-serif;fill:#183241;font-variant-numeric:tabular-nums}.title{font-size:22px;font-weight:700}.heading{font-size:17px;font-weight:650}.axis,.release,.row-label{font-weight:600}.release{font-size:13.5px}.tick,.cell,.row-label,.muted{font-size:13px}.muted,.tick{fill:#435e6d}.card{fill:white;stroke:#c7d5db}.grid{stroke:#dae3e7}.baseline{stroke:#8197a2}.series,.whisker{fill:none;stroke:#18696b;stroke-width:2}.whisker{stroke-width:1.7}.dot,.early{fill:#18696b}.late{fill:#ba5a18}.count-strip{fill:#edf3f5}.link{fill:#135b87;text-decoration:underline}
</style>
<rect width="${width}" height="${height}" fill="#f6f9fa"/>
${text(12, 27, "Pi release comparison", "title")}${text(12, 51, caption)}
${datasets.map((data, i) => `<g id="${data.panel}" transform="translate(${8 + i * (panelWidth + 8)} ${header})"><title>${titles[data.panel]}</title>\n${drawPanel(data, batch.releases, { width: panelWidth, top, bottom, height: panelHeight }, local[i])}\n</g>`).join("\n")}
</svg>\n`;
}

if (import.meta.main) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: { collect: { type: "boolean" } } });
    if (positionals.length !== 1) throw new Error("Usage: node scripts/plot-benchmark-comparison.mjs [--collect] <results-directory>");
    const [dir] = positionals, batch = readJson(join(dir, "benchmark-comparison.json"));
    if (!batch.date || !batch.releases?.length || new Set(batch.releases).size !== batch.releases.length) throw new Error("Expected a batch date and distinct, ordered releases");
    const load = values.collect ? collectPanel : readPanel;
    const datasets = panels.map(panel => load(dir, batch, panel));
    if (values.collect) for (const data of datasets) {
      for (const { run, differences } of data.excluded) console.warn(`Excluded ${data.suite}/${run}: ${JSON.stringify(differences)}`);
      writeFileSync(join(dir, trialsFile(data.panel)), `${JSON.stringify(data, null, 2)}\n`);
    }
    const path = join(dir, "benchmark-comparison.svg");
    writeFileSync(path, renderComparison(batch, datasets));
    console.log(path);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
