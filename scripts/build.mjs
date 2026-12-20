// Build the static NINES site into dist/:
//   - search page, archive directory, one page per archive, about page
//   - a Pagefind index of the core archives' records (from cache/records, see fetch-records.mjs)
//   - data/archives.json and data/rewrites.json for the browser
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import * as pagefind from "pagefind";
import { ROOT, loadConfig, loadArchives, loadRewrites, rewriteUrl, isCore, fetchArcVocab } from "./lib.mjs";
import { cleanAgent, clean, healthSummary } from "../src/shared.mjs";
import { packFacets, packHarvest } from "../src/assets/pack.js";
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

// --pages rebuilds the pages and small data files around the last full build's search index, which takes
// most of the time; for work on the pages and scripts.
const pagesOnly = process.argv.includes("--pages") && fs.existsSync(path.join(DIST, "data", "facets.json"));
if (!pagesOnly) fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, "data"), { recursive: true });
const write = (rel, html) => {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

// What harvest.mjs last collected for each non-ARC source (version, record count).
const harvestManifest = fs.existsSync(path.join(ROOT, "cache", "harvest.json"))
  ? JSON.parse(fs.readFileSync(path.join(ROOT, "cache", "harvest.json"), "utf8")) : {};

// ---- browser data ----------------------------------------------------------------------------
const lean = archives.map((a) => ({
  file: a.file, name: a.name, handle: a.handle, corpora_id: a.corpora_archive_id, category: a.category,
  collection: a.collection, description: a.description || null, homepage: a.homepage, search_url: a.search_url, core: a.core,
  records: a.stats?.records_in_arc ?? (a.harvest ? harvestManifest[a.handle]?.records ?? null : null), years: a.stats?.years ?? null, open_access_pct: a.stats?.open_access_pct ?? null,
  health: a.health_summary, archived_copies: a.archived_copies || undefined, copy_note: a.copy_note || undefined,
}));
fs.writeFileSync(path.join(DIST, "data", "archives.json"), JSON.stringify(lean));
// Genre and type menus for the ARC advanced search; the last good copy is kept in cache/ for offline builds.
const vocabCache = path.join(ROOT, "cache", "arc-vocab.json");
let vocab = { genres: [], types: [] };
try {
  vocab = await fetchArcVocab(config);
  fs.mkdirSync(path.dirname(vocabCache), { recursive: true });
  fs.writeFileSync(vocabCache, JSON.stringify(vocab));
} catch (e) {
  if (fs.existsSync(vocabCache)) vocab = JSON.parse(fs.readFileSync(vocabCache, "utf8"));
  console.warn(`could not fetch ARC genres and types (${e.message}); ${vocab.genres.length ? "using the cached copy" : "advanced search menus will be empty"}`);
}
fs.writeFileSync(path.join(DIST, "data", "arc-vocab.json"), JSON.stringify(vocab));
fs.writeFileSync(path.join(DIST, "data", "rewrites.json"),
  JSON.stringify(rules.map(({ archive, match, replace, ids, lost }) => ({ archive, match, replace, ids, lost }))));
fs.writeFileSync(path.join(DIST, "data", "config.json"), JSON.stringify({ corpora: config.corpora, base }));

// ---- Pagefind index of core records ------------------------------------------------------------
// Pagefind does the text matching only. Its built-in facet counting takes seconds per search at this
// size, so facets are computed in the browser from a compact table (data/facets.json) instead.
const { index } = pagesOnly ? { index: null } : await pagefind.createIndex({ forceLanguage: "en" });
let indexed = 0;
const perArchive = {};
const dict = { archive: [], genre: [], type: [] };
const lookup = { archive: new Map(), genre: new Map(), type: new Map() };
const code = (kind, v) => {
  if (!lookup[kind].has(v)) { lookup[kind].set(v, dict[kind].length); dict[kind].push(v); }
  return lookup[kind].get(v);
};
const rowsByRid = new Map();
// People for the People filter: names without the role in parentheses, publishers and "Anonymous" left
// out. Only names on at least PEOPLE_MIN records are kept, which holds the table near 250 KB gzipped.
const PEOPLE_MIN = 5;
const peopleByRid = new Map(), peopleCount = new Map();
const personName = (agent) => {
  const m = agent.match(/^(.*?)\s*\(([^()]*)\)$/);
  const [raw, role] = m ? [m[1], m[2].trim().toLowerCase()] : [agent, ""];
  const name = raw.replace(/[\s;,]+$/, "").trim(); // some ARC names end in a stray ";"
  return role === "publisher" || !name || /^anonymous$/i.test(name) ? null : name;
};
// Records harvested from outside ARC, and those ARC holds without naming their archive, also go into data/harvested.json, which the search page reads directly
// and merges with ARC's live results: [archive, title, agents, date, first year, last year, url, genres, types, notes].
const harvest = { archives: [], agents: [], genres: [], types: [], rows: [] };
const harvestCode = { agents: new Map(), genres: new Map(), types: new Map() };
const hcode = (kind, v) => {
  const m = harvestCode[kind];
  if (!m.has(v)) { m.set(v, harvest[kind].length); harvest[kind].push(v); }
  return m.get(v);
};
// Accented words in the records, by unaccented form ("bronte" -> ["brontë"]): ARC's search tells them apart.
// Only where the accented spelling is in real use beside the plain one: pairing "the" with a stray "thé" makes
// ARC lose matches.
const ACCENT_MIN = 3, ACCENT_SHARE = 0.25;
const wordCount = new Map();
const countAccents = (text) => {
  for (const w of text.normalize("NFC").toLowerCase().match(/[\p{L}]+/gu) || []) if (w.length > 2) wordCount.set(w, (wordCount.get(w) || 0) + 1);
};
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
    countAccents(`${title} ${agents.join(" ")}`);
    if (a.harvest || r.unattached) {
      if (harvest.archives.at(-1)?.name !== a.name) harvest.archives.push({ name: a.name, prefix: url });
      const src = harvest.archives.at(-1);
      while (!url.startsWith(src.prefix)) src.prefix = src.prefix.slice(0, -1);
      harvest.rows.push([harvest.archives.length - 1, title, agents.map((x) => hcode("agents", x)), r.date || "", Math.min(...r.years, 9999) % 9999,
        r.years.length ? Math.max(...r.years) : 0, url, r.genres.map((g) => hcode("genres", g)), r.types.map((t) => hcode("types", t)), r.text || ""]);
    }
    if (pagesOnly) { indexed++; perArchive[a.file]++; continue; }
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
    // [archive, open access (1/0), first year (0 = none), decades (e.g. 185 = 1850s), genres, types,
    //  last year (only when it differs from the first)]. ARC lists a record's years in ascending order.
    const row = [
      code("archive", a.name), r.free ? 1 : 0, r.years[0] || 0,
      [...new Set(r.years.map((y) => Math.floor(y / 10)))],
      [...new Set(r.genres)].map((g) => code("genre", g)), [...new Set(r.types)].map((t) => code("type", t)),
    ];
    const last = r.years.length ? Math.max(...r.years) : 0;
    if (last && last !== row[2]) row.push(last);
    rowsByRid.set(r.id, row);
    const people = [...new Set(agents.map(personName).filter(Boolean))];
    peopleByRid.set(r.id, people);
    for (const p of people) peopleCount.set(p, (peopleCount.get(p) || 0) + 1);
    indexed++; perArchive[a.file]++;
  }
}
// Free copies found elsewhere for records whose own archive is mostly broken (data/copies/<archive file>.json): the search
// page shows these records even though it leaves out the rest of the archive.
const copies = {};
const copyDir = path.join(ROOT, "data", "copies");
for (const f of fs.existsSync(copyDir) ? fs.readdirSync(copyDir).filter((x) => x.endsWith(".json")) : []) {
  const a = archives.find((x) => x.file === f.replace(/\.json$/, ""));
  if (!a) { console.warn(`data/copies/${f} is for no known archive`); continue; }
  const rows = JSON.parse(fs.readFileSync(path.join(copyDir, f), "utf8"));
  let prefix = rows[0]?.url || "";
  for (const r of rows) while (!r.url.startsWith(prefix)) prefix = prefix.slice(0, -1);
  harvest.archives.push({ name: a.name, prefix });
  for (const r of rows) {
    copies[r.url] = r.copy;
    harvest.rows.push([harvest.archives.length - 1, clean(r.title), r.agents.map((x) => hcode("agents", cleanAgent(x))), clean(r.date), r.years.length ? Math.min(...r.years) : 0,
      r.years.length ? Math.max(...r.years) : 0, r.url, r.genres.map((g) => hcode("genres", g)), r.types.map((t) => hcode("types", t)), "", r.copy, r.free ? 1 : 0]);
  }
}
fs.writeFileSync(path.join(DIST, "data", "copies.json"), JSON.stringify(copies));
// Names of one person written several ways, made by collect-names.mjs.
fs.writeFileSync(path.join(DIST, "data", "names.json"), JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "names.json"), "utf8"))));
for (const row of harvest.rows) row[6] = row[6].slice(harvest.archives[row[0]].prefix.length);
fs.writeFileSync(path.join(DIST, "data", "harvested.json"), JSON.stringify(packHarvest(harvest)));
const accents = {};
for (const [w, n] of wordCount) {
  const plain = w.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (plain !== w && n >= ACCENT_MIN && n >= (wordCount.get(plain) || 0) * ACCENT_SHARE) (accents[plain] ||= []).push(w);
}
fs.writeFileSync(path.join(DIST, "data", "accents.json"), JSON.stringify(accents));
// The words of titles and names with how often each is used, commonest first, for "did you mean" (src/assets/spell.js).
const spelled = new Map();
for (const [w, n] of wordCount) {
  const plain = w.normalize("NFD").replace(/\p{M}/gu, "");
  if (/^[a-z]+$/.test(plain)) spelled.set(plain, (spelled.get(plain) || 0) + n);
}
const knownNames = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "known-names.json"), "utf8"));
for (const n of knownNames) for (const w of n.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z]{3,}/g) || []) spelled.set(w, (spelled.get(w) || 0) + 10);
const spellings = [...spelled].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
fs.writeFileSync(path.join(DIST, "data", "words.json"), JSON.stringify({ words: spellings.map(([w]) => w).join(" "), counts: spellings.map(([, n]) => n) }));
// Names to suggest in the Person box, the most recorded first.
fs.writeFileSync(path.join(DIST, "data", "known-names.json"), JSON.stringify(knownNames));
if (!pagesOnly) {
await index.writeFiles({ outputPath: path.join(DIST, "pagefind") });
await pagefind.close();

// Map each Pagefind fragment id (what a search returns) to its record's facet row.
const fragDir = path.join(DIST, "pagefind", "fragment");
// Rows go in archive order rather than fragment-file order: neighbouring records are alike, so the
// tables compress far better (search looks rows up by id, so order is otherwise free).
const order = new Map([...rowsByRid.keys()].map((rid, i) => [rid, i]));
const found = [];
for (const f of fs.existsSync(fragDir) ? fs.readdirSync(fragDir) : []) { // empty when no records are cached
  const json = zlib.gunzipSync(fs.readFileSync(path.join(fragDir, f))).toString("utf8").replace(/^pagefind_dcd/, "");
  const rid = JSON.parse(json).meta.rid;
  if (rowsByRid.has(rid)) found.push([order.get(rid), f.replace(/^en_/, "").replace(/\.pf_fragment$/, ""), rid]);
}
found.sort((a, b) => a[0] - b[0]);
const ids = found.map((x) => x[1]), rids = found.map((x) => x[2]), rows = rids.map((rid) => rowsByRid.get(rid));
fs.writeFileSync(path.join(DIST, "data", "facets.json"), JSON.stringify(packFacets({ dict, ids, rows })));
// People table, row for row with facets.json; loaded separately so it never delays the first results.
const names = [...peopleCount].filter(([, n]) => n >= PEOPLE_MIN).sort((a, b) => b[1] - a[1]).map(([p]) => p);
const nameCode = new Map(names.map((p, i) => [p, i]));
fs.writeFileSync(path.join(DIST, "data", "people.json"), JSON.stringify({
  names, rows: rids.map((rid) => (peopleByRid.get(rid) || []).map((p) => nameCode.get(p)).filter((c) => c !== undefined)),
}));
if (ids.length !== indexed) console.warn(`facet table has ${ids.length} rows for ${indexed} records (duplicate records share a fragment)`);

} // end of the full index build

// ---- pages -------------------------------------------------------------------------------------
// Harvested (non-ARC) core sources, credited on the home and About pages with the data version used.
const harvested = archives.filter((a) => a.core && a.harvest && perArchive[a.file]).map((a) => {
  a.harvest.version = harvestManifest[a.handle]?.version || null;
  return { file: a.file, short: a.name.split(":")[0], credit: a.harvest.credit, license: a.harvest.license, license_url: a.harvest.license_url, version: a.harvest.version };
});
const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 10);
const ctx = {
  // Goes after a file's address (?v=), so that a browser never uses an old copy of it with a new page.
  version: (f) => hash(path.join(ROOT, "src", "assets", f)),
  site: { ...config.site, tagline: config.site.tagline.replace("{archives}", lean.length) }, base, archives: lean, indexed, harvested,
  coreCount: archives.filter((a) => a.core).length,
  arcCount: archives.filter((a) => a.corpora_archive_id).length,
  arcRecords: lean.filter((a) => a.corpora_id).reduce((n, a) => n + (a.records || 0), 0),
  // Archives whose records the search covers: those in ARC's catalog and those harvested here.
  searchable: archives.filter((a) => a.corpora_archive_id || (a.core && a.harvest)).length,
};
write("archives/index.html", T.directoryPage(ctx));
for (const a of archives) write(`archives/${a.file}/index.html`, T.archivePage(ctx, a, perArchive[a.file] ?? null));
write("about/index.html", T.aboutPage(ctx));
write("404.html", T.notFoundPage(ctx));
for (const f of fs.readdirSync(path.join(ROOT, "src", "assets"))) fs.copyFileSync(path.join(ROOT, "src", "assets", f), path.join(DIST, f));
fs.copyFileSync(path.join(ROOT, "src", "shared.mjs"), path.join(DIST, "shared.mjs"));
// The search page comes last: it names the version of every file it loads.
const fingerprint = (f) => hash(path.join(DIST, f));
const loaded = ["search.js", "sources.js", "shared.mjs", "pack.js", "cite.js", "spell.js", ...fs.readdirSync(path.join(DIST, "data")).filter((f) => f.endsWith(".json")).map((f) => `data/${f}`)];
ctx.load = {
  files: Object.fromEntries(loaded.map((f) => [f, fingerprint(f)])), arc: config.corpora.host,
  early: fs.readFileSync(path.join(ROOT, "src", "early.js"), "utf8").replace(/^\s*\/\/.*\n/gm, "").replace(/\n\s*/g, "\n").trim(),
};
write("index.html", T.searchPage(ctx));
fs.writeFileSync(path.join(DIST, ".nojekyll"), "");
if (config.site.domain) fs.writeFileSync(path.join(DIST, "CNAME"), config.site.domain + "\n");

const files = fs.readdirSync(DIST, { recursive: true }).filter((f) => fs.statSync(path.join(DIST, f)).isFile());
const bytes = files.reduce((s, f) => s + fs.statSync(path.join(DIST, f)).size, 0);
console.log(`built ${archives.length} archive pages; indexed ${indexed} core records; dist = ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
