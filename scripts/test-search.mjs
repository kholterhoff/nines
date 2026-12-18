// Runs the searches in data/test-queries.yaml against the built Pagefind index (dist/pagefind) and
// reports which expectations hold. Pagefind's own browser search runs here in Node: its files are read
// from disk through a small fetch shim. Exit code 1 when a check fails that is not marked `known`.
//   node scripts/test-search.mjs            (after npm run build)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { ROOT } from "./lib.mjs";
import { rankedSearch } from "../src/shared.mjs";

const dir = path.join(ROOT, "dist", "pagefind");
if (!fs.existsSync(path.join(dir, "pagefind.js"))) {
  console.error("No search index in dist/pagefind: run npm run build first.");
  process.exit(2);
}
const checks = yaml.load(fs.readFileSync(path.join(ROOT, "data", "test-queries.yaml"), "utf8"));

// Pagefind fetches its index files relative to pagefind.js; serve file: URLs from disk.
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => {
  const url = new URL(u);
  if (url.protocol !== "file:") return realFetch(u);
  const p = fileURLToPath(url);
  return fs.existsSync(p) ? new Response(fs.readFileSync(p)) : new Response(null, { status: 404 });
};
globalThis.window = globalThis;
globalThis.document = { currentScript: null, querySelector: () => null };
const pf = await import(pathToFileURL(path.join(dir, "pagefind.js")).href);
await pf.options({ basePath: pathToFileURL(dir + "/").href });
await pf.init();

const fold = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const rows = [];
let failed = 0, known = 0;
for (const c of checks) {
  const t0 = performance.now();
  const res = await rankedSearch(pf, c.q); // the same ranking the site uses
  const ms = Math.round(performance.now() - t0);
  const total = res.results.length;
  const within = c.within || 5;
  const top = await Promise.all(res.results.slice(0, Math.max(within, 3)).map((r) => r.data()));
  const problems = [];
  let rank = null;
  if (c.title || c.archive) {
    const i = top.slice(0, within).findIndex((d) =>
      c.title ? fold(d.meta.title).includes(fold(c.title)) : d.meta.archive === c.archive);
    if (i >= 0) rank = i + 1;
    else {
      // Look further down so the report says where it actually is.
      const all = await Promise.all(res.results.slice(0, 50).map((r) => r.data()));
      const j = all.findIndex((d) => (c.title ? fold(d.meta.title).includes(fold(c.title)) : d.meta.archive === c.archive));
      problems.push(`${c.title ? `title "${c.title}"` : c.archive} not in top ${within}${j >= 0 ? ` (found at ${j + 1})` : " (not in top 50)"}`);
    }
  }
  if (c.min != null && total < c.min) problems.push(`${total} results, expected at least ${c.min}`);
  if (c.max != null && total > c.max) problems.push(`${total} results, expected at most ${c.max}`);
  if (c.same_as) {
    const other = (await rankedSearch(pf, c.same_as)).results.length;
    if (other !== total) problems.push(`${total} results but "${c.same_as}" gives ${other}`);
  }
  const status = problems.length ? (c.known ? "known" : "FAIL") : "ok";
  if (status === "FAIL") failed++;
  if (status === "known") known++;
  rows.push({ status, q: c.q, total, rank, ms, problems, top: top.slice(0, 3).map((d) => d.meta.title) });
}
await pf.destroy?.();

const pad = (s, n) => String(s).padEnd(n);
for (const r of rows) {
  console.log(`${pad(r.status, 6)}${pad(r.q, 28)}${pad(r.total.toLocaleString("en-US"), 8)}${pad(r.rank ? `#${r.rank}` : "", 5)}${r.ms} ms`);
  for (const p of r.problems) console.log(`        ${p}`);
  if (r.status !== "ok") console.log(`        top: ${r.top.map((t) => t.slice(0, 60)).join(" | ")}`);
}
const summary = `${rows.length - failed - known} passed, ${failed} failed, ${known} known problem${known === 1 ? "" : "s"}`;
console.log(`\n${summary}`);

// In GitHub Actions, add the table to the run's summary page.
if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [`### Search checks: ${summary}`, "", "| | Search | Results | Rank | Notes |", "|---|---|---:|---:|---|",
    ...rows.map((r) => `| ${r.status === "ok" ? "✅" : r.status === "known" ? "⚠️" : "❌"} | ${r.q} | ${r.total.toLocaleString("en-US")} | ${r.rank ? `#${r.rank}` : ""} | ${r.problems.join("; ")} |`)];
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join("\n") + "\n");
}
process.exit(failed ? 1 : 0);
