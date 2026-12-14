#!/usr/bin/env node
// Write the README and per-suite summaries from saved trials. Only --collect needs run manifests.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { comparisonReport, imageSummary, imageTables, quarterSize } from "../rpc-text-baseline/timing.mjs";
import { postGcComparisonReport } from "../tool-results-auto-compaction/post-gc.mjs";
import { collectPanel, readJson, readPanel, summarizePanel } from "./trials.mjs";

const titles = { "rpc-text": "RPC text baseline", "tool-timing": "Tool timing with auto-compaction", "post-gc": "Post-GC heap growth" };
const number = n => n.toLocaleString("en-US");
const fixed = (n, digits) => n == null ? "—" : n.toFixed(digits);

function comparisonReadme({ date, releases, revisionLabels }, datasets) {
  const display = release => revisionLabels?.[release] || release;
  const environments = datasets.map(({ settings: s }) => [s.host, `Node ${s.nodeVersion}`, s.model]);
  const shared = environments[0].map((v, i) => environments.every(env => env[i] === v));
  const images = datasets.some(data => data.settings.workload.imageCase);
  const lines = [images ? "# Pi revision comparison" : "# Pi release comparison", "",
    [date, ...environments[0].filter((_, i) => shared[i])].join(" · "), ""];
  const labeled = releases.filter(release => revisionLabels?.[release]);
  if (labeled.length) lines.push(...labeled.map(release => `- **${display(release)}**: \`${release}\``), "");

  for (const [i, data] of datasets.entries()) {
    const { panel, suite, settings: { workload: w, postGcEvery } } = data;
    const prompts = number(w.promptCount), tool = panel === "tool-timing", heap = panel === "post-gc";
    const path = suite.split("/").map(encodeURIComponent).join("/");
    const links = `[Full summary](${path}/summary.md) · [Trials (JSON)](${path}/trials.json)`;
    const local = environments[i].filter((_, j) => !shared[j]);
    if (w.imageCase) {
      if (datasets[i - 1]?.settings.workload.name !== w.name) {
        lines.push(`## ${w.label ?? w.name}`, "");
        lines.push([...local, `Photon ${data.settings.photonVersion}`].join(" · "), "");
        const description = w.peakRss
          ? "One prompt per fresh process. Peak RSS is the process high-water mark at settlement. Negative changes mean less peak RAM."
          : `${prompts} prompts per fresh session, without tools or compaction. Changes compare median session time.`;
        lines.push(description, "");
      }
      lines.push(`### ${w.imageCase.label}`, "", imageTables(data, releases, datasets, display), links, "");
      continue;
    }
    lines.push(`## ${titles[panel]}`, "");
    if (local.length) lines.push(local.join(" · "), "");

    let columns;
    if (tool) {
      const quarter = number(quarterSize(w.promptCount));
      const sizes = new Set(w.toolCalls?.map(({ tool }) => w.tools?.[tool]?.result?.bytes));
      const [bytes] = sizes;
      const payload = sizes.size === 1 && Number.isFinite(bytes) ? ` (${number(bytes)} bytes per result)` : "";
      const calls = w.toolCallsPerPrompt;
      lines.push(`${prompts} prompts, ${calls} tool call${calls === 1 ? "" : "s"} per prompt${payload}. For each quarter, the table reports the median across sessions of the median prompt latency.`);
      columns = `First ${quarter} prompts (ms) | Last ${quarter} prompts (ms)`;
    } else if (heap) {
      lines.push(`Forced GC every ${number(postGcEvery)} prompts and at the endpoint. Growth is measured from prompt ${number(Math.min(postGcEvery, w.promptCount))} to ${prompts} in MiB per 1,000 prompts.`);
      columns = "Median growth | Min–max growth";
    } else {
      lines.push(`${prompts} text-only prompts. Session time is measured from the first RPC write to the final \`agent_settled\`.`);
      columns = "Median session (ms) | Min–max (ms)";
    }
    lines.push("", `| Pi | Completed / started | ${columns} |`, "| --- | ---: | ---: | ---: |");
    for (const { release, completed, attempts, first, last, range } of summarizePanel(data, releases)) {
      const digits = heap ? 3 : 0;
      const values = tool ? [fixed(first, 2), fixed(last, 2)] :
        [fixed(range?.median, digits), range ? `${fixed(range.min, digits)}–${fixed(range.max, digits)}` : "—"];
      lines.push(`| ${display(release)} | ${completed}/${attempts} | ${values.join(" | ")} |`);
    }
    lines.push("", links, "");
  }
  return lines.join("\n");
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { collect: { type: "boolean" } } });
  if (positionals.length !== 1) throw new Error("Usage: node scripts/benchmark-comparison/report.mjs [--collect] <results-directory>");
  const [dir] = positionals, batch = readJson(join(dir, "benchmark-comparison.json"));
  if (!batch.date || !batch.releases?.length || new Set(batch.releases).size !== batch.releases.length) throw new Error("Expected a batch date and distinct, ordered releases");
  const load = values.collect ? collectPanel : readPanel;
  const panels = Object.keys(batch.sources ?? {});
  if (!panels.length) throw new Error("Expected at least one batch source");
  const datasets = panels.map(panel => load(dir, batch, panel));
  for (const data of datasets) {
    if (values.collect) {
      for (const { run, differences } of data.excluded) console.warn(`Excluded ${data.suite}/${run}: ${JSON.stringify(differences)}`);
      writeFileSync(join(dir, data.suite, "trials.json"), `${JSON.stringify(data, null, 2)}\n`);
    }
    const report = data.panel === "post-gc" ? postGcComparisonReport : comparisonReport;
    const summary = data.settings.workload.imageCase ? imageSummary(data, batch.releases, datasets) : report(batch.releases, data.trials);
    writeFileSync(join(dir, data.suite, "summary.md"), summary);
  }
  const path = join(dir, "README.md");
  writeFileSync(path, comparisonReadme(batch, datasets));
  console.log(path);
} catch (error) { console.error(error.message); process.exitCode = 1; }
