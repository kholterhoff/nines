// Build the static NINES site into dist/:
//   - search page, archive directory, one page per archive, about page
//   - a Pagefind index of the core archives' records (from cache/records, see fetch-records.mjs)
//   - data/archives.json and data/rewrites.json for the browser
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import * as pagefind from "pagefind";
import { ROOT, loadConfig, loadArchives, loadRewrites, rewriteUrl, isCore } from "./lib.mjs";
import { cleanAgent, clean, healthSummary } from "../src/shared.mjs";
import * as T from "../src/templates.mjs";

const config = loadConfig();
const DIST = path.join(ROOT, "dist");
const base = config.site.base_path.replace(/\/?$/, "/");
const rules = loadRewrites();
const archives = loadArchives().filter((a) => a.include);
for (const a of archives) {
  a.core = isCore(a, config);
  a.health_summary = healthSummary(a);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, "data"), { recursive: true });
const write = (rel, html) => {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

// ---- browser data ----------------------------------------------------------------------------
const lean = archives.map((a) => ({
  file: a.file, name: a.name, handle: a.handle, corpora_id: a.corpora_archive_id, category: a.category,
  collection: a.collection, description: a.description || null, homepage: a.homepage, search_url: a.search_url, core: a.core,
  records: a.stats?.records_in_arc ?? null, years: a.stats?.years ?? null, open_access_pct: a.stats?.open_access_pct ?? null,
  health: a.health_summary,
}));
fs.writeFileSync(path.join(DIST, "data", "archives.json"), JSON.stringify(lean));
fs.writeFileSync(path.join(DIST, "data", "rewrites.json"),
  JSON.stringify(rules.map(({ archive, match, replace }) => ({ archive, match, replace }))));
fs.writeFileSync(path.join(DIST, "data", "config.json"), JSON.stringify({ corpora: config.corpora, base }));

// ---- Pagefind index of core records ------------------------------------------------------------
// Pagefind does the text matching only. Its built-in facet counting takes seconds per search at this
// size, so facets are computed in the browser from a compact table (data/facets.json) instead.
const { index } = await pagefind.createIndex({ forceLanguage: "en" });
let indexed = 0;
const perArchive = {};
const dict = { archive: [], genre: [], type: [] };
const lookup = { archive: new Map(), genre: new Map(), type: new Map() };
const code = (kind, v) => {
  if (!lookup[kind].has(v)) { lookup[kind].set(v, dict[kind].length); dict[kind].push(v); }
  return lookup[kind].get(v);
};
const rowsByRid = new Map();
for (const a of archives.filter((x) => x.core)) {
  const file = path.join(ROOT, "cache", "records", `${a.file}.jsonl`);
  if (!fs.existsSync(file)) { console.warn(`no cached records for ${a.handle}; run npm run fetch`); continue; }
  perArchive[a.file] = 0;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    const agents = r.agents.map(cleanAgent);
    const url = rewriteUrl(r.url, a.handle, rules) || `${a.homepage || "#"}`;
    const title = clean(r.title) || "Untitled";
    r.date = clean(r.date) || null;
    const content = [title, agents.join("; "), a.name, r.genres.join(", "), r.types.join(", "), r.disciplines.join(", "), r.date, r.text]
      .filter(Boolean).join("\n");
    // Pagefind merges records that share a URL, and many records point at the same page, so each
    // record gets a unique internal URL and the real link travels in meta.link.
    const { errors } = await index.addCustomRecord({
      url: `/r/${r.id}`, content, language: "en",
      meta: {
        rid: r.id, link: url, title, archive: a.name, agents: agents.slice(0, 4).join("; "),
        date: r.date || (r.years[0] ? String(r.years[0]) : ""), types: r.types.join(", "),
        access: r.free ? "open" : "subscription",
      },
    });
    if (errors.length) console.warn(errors);
    // [archive, open access (1/0), first year (0 = none), decades (e.g. 185 = 1850s), genres, types]
    rowsByRid.set(r.id, [
      code("archive", a.name), r.free ? 1 : 0, r.years[0] || 0,
      [...new Set(r.years.map((y) => Math.floor(y / 10)))],
      [...new Set(r.genres)].map((g) => code("genre", g)), [...new Set(r.types)].map((t) => code("type", t)),
    ]);
    indexed++; perArchive[a.file]++;
  }
}
await index.writeFiles({ outputPath: path.join(DIST, "pagefind") });
await pagefind.close();

// Map each Pagefind fragment id (what a search returns) to its record's facet row.
const fragDir = path.join(DIST, "pagefind", "fragment");
const ids = [], rows = [];
for (const f of fs.existsSync(fragDir) ? fs.readdirSync(fragDir) : []) { // empty when no records are cached
  const json = zlib.gunzipSync(fs.readFileSync(path.join(fragDir, f))).toString("utf8").replace(/^pagefind_dcd/, "");
  const row = rowsByRid.get(JSON.parse(json).meta.rid);
  if (!row) continue;
  ids.push(f.replace(/^en_/, "").replace(/\.pf_fragment$/, ""));
  rows.push(row);
}
fs.writeFileSync(path.join(DIST, "data", "facets.json"), JSON.stringify({ dict, ids, rows }));
if (ids.length !== indexed) console.warn(`facet table has ${ids.length} rows for ${indexed} records (duplicate records share a fragment)`);

// ---- pages -------------------------------------------------------------------------------------
const ctx = { site: config.site, base, archives: lean, indexed, coreCount: archives.filter((a) => a.core).length };
write("index.html", T.searchPage(ctx));
write("archives/index.html", T.directoryPage(ctx));
for (const a of archives) write(`archives/${a.file}/index.html`, T.archivePage(ctx, a, perArchive[a.file] ?? null));
write("about/index.html", T.aboutPage(ctx));
write("404.html", T.notFoundPage(ctx));
for (const f of fs.readdirSync(path.join(ROOT, "src", "assets"))) fs.copyFileSync(path.join(ROOT, "src", "assets", f), path.join(DIST, f));
fs.copyFileSync(path.join(ROOT, "src", "shared.mjs"), path.join(DIST, "shared.mjs"));
fs.writeFileSync(path.join(DIST, ".nojekyll"), "");
if (config.site.domain) fs.writeFileSync(path.join(DIST, "CNAME"), config.site.domain + "\n");

const files = fs.readdirSync(DIST, { recursive: true }).filter((f) => fs.statSync(path.join(DIST, f)).isFile());
const bytes = files.reduce((s, f) => s + fs.statSync(path.join(DIST, f)).size, 0);
console.log(`built ${archives.length} archive pages; indexed ${indexed} core records; dist = ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
