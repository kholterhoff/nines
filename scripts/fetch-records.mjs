// Fetch the records of every core archive from ARC's Corpora API into cache/records/<handle>.jsonl.
//
// The API returns at most `window` (10,000) hits for any one query, so archives larger than that
// are fetched in year ranges small enough to stay under the window, then de-duplicated by id.
//
// Usage: node scripts/fetch-records.mjs [handle ...]     (no handles = all core archives)
import fs from "node:fs";
import path from "node:path";
import { loadConfig, loadArchives, isCore, ROOT } from "./lib.mjs";

const config = loadConfig();
const { host, corpus_id, nines_federation_id, page_size, window: WINDOW, delay_ms } = config.corpora;
const API = `${host}/api/corpus/${corpus_id}/ArcArtifact/`;
const outDir = path.join(ROOT, "cache", "records");
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(params) {
  const url = API + "?" + new URLSearchParams({ "t_federations.id": nines_federation_id, ...params });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "nines-static-build (+https://nines.org)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await sleep(delay_ms);
      return await res.json();
    } catch (e) {
      console.warn(`  retry ${attempt + 1}: ${e.message}`);
      await sleep(2000 * (attempt + 1));
    }
  }
  throw new Error(`giving up on ${url}`);
}

const labels = (xs) => (xs || []).map((x) => x.label || x.name).filter(Boolean);
function slim(r) {
  const years = (r.years || []).map(Number).filter((y) => y >= 400 && y <= 2030);
  const rec = {
    id: r.id,
    title: (r.title || "").trim(),
    url: r.url || r.external_uri || null,
    agents: labels(r.agents),
    date: (r.date_label || "").trim() || null,
    years: [...new Set(years)].sort((a, b) => a - b),
    genres: labels(r.genres),
    types: labels(r.types),
    disciplines: labels(r.disciplines),
    free: !!r.free_culture,
  };
  if (config.core.include_full_text && r.full_text_contents) rec.text = r.full_text_contents.slice(0, 20000);
  return rec;
}

async function pageThrough(filter, expected, sink) {
  const pages = Math.ceil(Math.min(expected, WINDOW) / page_size);
  for (let page = 1; page <= pages; page++) {
    const { records } = await api({ ...filter, "page-size": page_size, page });
    for (const r of records) sink.set(r.id, slim(r));
    if (records.length < page_size) break;
  }
}

// Split an archive into year ranges whose counts each stay under the window.
function yearRanges(yearCounts) {
  const years = Object.entries(yearCounts)
    .map(([y, c]) => [Math.round(Number(y)), c])
    .sort((a, b) => a[0] - b[0]);
  const ranges = [];
  let start = null, end = null, sum = 0;
  for (const [y, c] of years) {
    if (start !== null && sum + c > WINDOW * 0.9) { ranges.push([start, end, sum]); start = null; sum = 0; }
    if (start === null) start = y;
    end = y; sum += c;
  }
  if (start !== null) ranges.push([start, end, sum]);
  return ranges;
}

// Fetch everything matching `filter`, splitting the query when it has more hits than the window allows:
//   1. by record type (every record has one), then, for a type that is still too big,
//   2. by year ranges, plus the first `window` hits sorted by title ascending and descending,
//      which reaches records with no year as long as the bucket is under twice the window.
async function fetchAll(filter, total, sink, label) {
  if (total <= WINDOW) return pageThrough(filter, total, sink);
  const { meta } = await api({ ...filter, "page-size": 0, a_terms_typ: "types.id", a_terms_yr: "years" });
  if (!filter["t_types.id"]) {
    for (const [typeId, n] of Object.entries(meta.aggregations.typ || {})) {
      await fetchAll({ ...filter, "t_types.id": typeId }, n, sink, label);
    }
    // Records with no type are invisible to the split above; sweep the archive from both ends
    // of several orderings to pick them up.
    for (const field of ["s_id", "s_title", "s_date_label"]) {
      for (const order of ["asc", "desc"]) await pageThrough({ ...filter, [field]: order }, WINDOW, sink);
      if (sink.size >= total) break;
    }
    return;
  }
  if (total > 2 * WINDOW) console.warn(`  ${label}: a type bucket has ${total} records; some undated ones may be unreachable`);
  for (const [from, to] of yearRanges(meta.aggregations.yr || {})) {
    const f = { ...filter, r_years: `${from}to${to}` };
    await pageThrough(f, (await api({ ...f, "page-size": 0 })).meta.total, sink);
  }
  for (const order of ["asc", "desc"]) await pageThrough({ ...filter, s_title: order }, WINDOW, sink);
}

async function fetchArchive(a) {
  const base = { "t_archive.id": a.corpora_archive_id };
  const total = (await api({ ...base, "page-size": 0 })).meta.total;
  const sink = new Map();
  await fetchAll(base, total, sink, a.handle);
  const file = path.join(outDir, `${a.file}.jsonl`);
  fs.writeFileSync(file, [...sink.values()].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const gap = total - sink.size;
  console.log(`${a.handle}: ${sink.size}/${total}${gap > 0 ? `  (${gap} unreachable: no year, or a year over the window)` : ""}`);
  return { handle: a.handle, expected: total, fetched: sink.size };
}

const only = process.argv.slice(2);
const targets = loadArchives().filter((a) => a.include && (only.length ? only.includes(a.handle) : isCore(a, config)));
console.log(`fetching ${targets.length} archives from ${host}`);
const report = [];
for (const a of targets) report.push(await fetchArchive(a));
const manifestPath = path.join(ROOT, "cache", "manifest.json");
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath)) : {};
for (const r of report) manifest[r.handle] = { ...r, fetched_at: new Date().toISOString() };
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
const sum = (k) => report.reduce((s, r) => s + r[k], 0);
console.log(`done: ${sum("fetched")} of ${sum("expected")} records`);
