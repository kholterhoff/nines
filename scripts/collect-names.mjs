// Finds the different ways a person's name is written in the catalog ("Trollope, Anthony", "Anthony Trollope", "Trollope,
// Anthony, 1815-1882") and writes data/names.json, which the People filter uses to count them as one person.
// Also writes data/known-names.json, the names suggested in the Person box.
//   npm run names                 ask ARC for its names (about 800 small requests, a few minutes), then group them
//   npm run names -- --cached     group the names fetched last time again
// Names are joined only when that is safe: never when two people share the name with different dates, and a name without
// dates joins a dated one only when the name is rare enough that it is unlikely to be someone else.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import { ROOT } from "./lib.mjs";

const json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nines-"));
for (const f of ["assets/sources.js", "shared.mjs"]) fs.copyFileSync(path.join(ROOT, "src", f), path.join(dir, path.basename(f)));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
const { personName, fold } = await import(pathToFileURL(path.join(dir, "sources.js")).href);
fs.rmSync(dir, { recursive: true });

// ---- the names, with how many records each has in each archive ----------------------------------
const cacheFile = path.join(ROOT, "cache", "arc-names.json");
async function fetchNames() {
  const { corpora } = json("dist/data/config.json"), archives = json("dist/data/archives.json").filter((a) => a.corpora_id);
  const api = `${corpora.host}/api/corpus/${corpora.corpus_id}/ArcArtifact/`, out = {};
  const get = async (id, extra = {}) => {
    const p = new URLSearchParams({ "t_federations.id": corpora.nines_federation_id, "page-size": "0", "t_archive.id": id, a_terms_person: "agents.label.raw", ...extra });
    for (let tries = 0; ; tries++) {
      await new Promise((r) => setTimeout(r, tries ? 3000 : 120));
      try {
        const res = await fetch(`${api}?${p}`, { signal: AbortSignal.timeout(40000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()).meta.aggregations?.person || {};
      } catch (e) { if (tries >= 3) throw e; }
    }
  };
  for (const a of archives) {
    const put = (names) => { for (const [k, n] of Object.entries(names)) (out[k] ||= {})[a.file] = Math.max(out[k][a.file] || 0, n); };
    const top = await get(a.corpora_id);
    put(top);
    // ARC gives at most 1,000 names at a time, so ask big archives decade by decade as well.
    if (Object.keys(top).length >= 1000) for (let y = 1700; y < 1930; y += 10) put(await get(a.corpora_id, { r_years: `${y}to${y + 9}` }));
  }
  fs.writeFileSync(cacheFile, JSON.stringify(out));
  return out;
}
const labels = process.argv.includes("--cached") ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : await fetchNames();
for (const f of fs.readdirSync(path.join(ROOT, "cache", "records"))) {
  const count = {}, file = f.replace(/\.jsonl$/, "");
  for (const line of fs.readFileSync(path.join(ROOT, "cache", "records", f), "utf8").split("\n")) if (line) for (const a of JSON.parse(line).agents) count[a] = (count[a] || 0) + 1;
  for (const [k, n] of Object.entries(count)) (labels[k] ||= {})[file] = Math.max(labels[k][file] || 0, n);
}
const people = new Map();
for (const [label, places] of Object.entries(labels)) {
  const name = personName(label);
  if (!name) continue;
  const p = people.get(name) || { name, n: 0, files: new Set(), trial: false };
  for (const [file, n] of Object.entries(places)) { p.n += n; p.files.add(file); }
  if (/\(ACT\)\s*$/.test(label)) p.trial = true; // someone in an Old Bailey trial, who may share a writer's name
  people.set(name, p);
}

// ---- reading a name ------------------------------------------------------------------------------
const NOT_PERSON = /[&;[\]?]|\b(co|company|sons?|bros|brothers|press|university|library|society|ltd|inc|project|museum|editors?|and|of|the)\b/;
function read(name) {
  let s = name.replace(/[–—]/g, "-").replace(/[\s.,;]+$/, "").trim(), born = "", died = "", shown = s;
  const m = s.match(/^(.*?)[\s,;]*[([]?\s*(?:(?:ca?\.|b\.|born)\s*)?(\d{4})?\??\s*-\s*(?:ca?\.\s*)?(\d{4})?\??\s*[)\]]?$/) || s.match(/^(.*?)[\s,;]+[([]?b\.\s*(\d{4})()[)\]]?$/);
  if (m && (m[2] || m[3])) { shown = m[1]; born = m[2] || ""; died = m[3] || ""; } else if (/\d/.test(s)) return null;
  s = fold(shown).replace(/[.'’]/g, "").replace(/\s+/g, " ").trim().replace(/[ ,]+$/, "");
  if (NOT_PERSON.test(s)) return null;
  const comma = s.indexOf(",");
  let surname, forenames;
  if (comma > 0) { surname = s.slice(0, comma).trim(); forenames = s.slice(comma + 1).trim(); if (forenames.includes(",")) return null; }
  else { const w = s.split(" "); if (w.length < 2 || w.length > 4 || (w.length === 2 && w[0].length < 2)) return null; surname = w.at(-1); forenames = w.slice(0, -1).join(" "); }
  return surname && forenames ? { surname, forenames: forenames.split(" "), key: `${surname}|${forenames}`, born, died, shown: shown.replace(/[\s,;]+$/, ""), direct: comma <= 0 } : null;
}
const groups = new Map(), surnames = new Map(), firsts = new Map(), seen = new Set();
const tally = (map, k) => map.set(k, (map.get(k) || 0) + 1);
for (const p of people.values()) {
  const r = read(p.name);
  if (!r) continue;
  const id = `${r.key}|${r.born || r.died}`;
  if (!seen.has(id)) { seen.add(id); tally(surnames, r.surname); tally(firsts, r.forenames[0]); }
  if (!groups.has(r.key)) groups.set(r.key, []);
  groups.get(r.key).push({ ...p, ...r });
}

// ---- deciding who is the same --------------------------------------------------------------------
const OLDER = ["ECCO", "estc", "fbtee_stn"]; // eighteenth-century catalogs: an undated name there isn't a Victorian's
const MIN = 3; // records a group needs to be worth listing
const total = (list) => list.reduce((a, x) => a + x.n, 0);
const out = [];
let held = 0;
for (const list of groups.values()) {
  if (list.length < 2) continue;
  const dated = [];
  // "Trollope, Frances Milton, 1779-1863" and "1780-1863": one person whose birth year is uncertain
  for (const x of list) for (const y of list) if (x.born && y.born && x.died && x.died === y.died && x.born !== y.born && Math.abs(x.born - y.born) <= 2) x.born = y.born = x.n >= y.n ? x.born : y.born;
  for (const b of new Set(list.map((x) => x.born).filter(Boolean))) {
    const same = list.filter((x) => x.born === b), deaths = new Set(same.map((x) => x.died).filter(Boolean));
    if (deaths.size < 2) dated.push(same); else for (const d of deaths) dated.push(same.filter((x) => x.died === d));
  }
  for (const x of list.filter((y) => !y.born && y.died)) { const c = dated.filter((g) => g.some((y) => y.died === x.died)); if (c.length === 1) c[0].push(x); else dated.push([x]); }
  const undated = list.filter((x) => !x.born && !x.died && !x.trial);
  // Roughly how many other people here could have this name by chance, from how common its parts are.
  const { surname, forenames } = list[0];
  const chance = (surnames.get(surname) * firsts.get(forenames[0])) / seen.size / (forenames[1]?.length > 1 ? 10 : 1);
  if (undated.length && !dated.length) {
    const bothOrders = undated.some((x) => x.direct) && undated.some((x) => !x.direct);
    if (!bothOrders || chance < 0.5) dated.push(undated); else held++;
  } else if (undated.length && dated.length === 1 && (chance < 0.5 || (chance < 2 && total(dated[0]) >= 20))) {
    dated[0].push(...undated);
    // Shown without dates when most of its records have none: they may be a father's and the dates his son's (William Hazlitt).
    if (total(undated) >= 5 * total(dated[0].filter((x) => !undated.includes(x)))) dated[0].noDates = true;
    if (+dated[0].find((x) => x.born)?.born >= 1790 && undated.some((x) => OLDER.some((f) => x.files.has(f)))) dated[0].noDates = true;
  } else if (undated.length) held++;
  for (const g of dated) {
    if (g.length < 2 || total(g) < MIN) continue;
    const caps = (t) => t === t.toUpperCase(), accents = (t) => t.normalize("NFD") !== t;
    const best = [...g].sort((a, b) => a.direct - b.direct || caps(a.shown) - caps(b.shown) || accents(b.shown) - accents(a.shown) || b.n - a.n)[0];
    const born = g.map((x) => x.born).find(Boolean) || "", died = g.map((x) => x.died).find(Boolean) || "";
    // a full stop was taken off the end; give it back to an initial or "Jr."
    const name = best.shown.replace(/(?<=\b\p{Lu}|\b(?:Jr|Sr|Mrs?|Dr|Rev))$/u, ".");
    const label = `${name}${!g.noDates && (born || died) ? `, ${born}-${died}` : ""}`;
    out.push([label, ...g.sort((a, b) => b.n - a.n).map((x) => x.name).filter((x) => x !== label)]);
  }
}
// The hand-made list takes in whatever was found for any of its forms.
for (const g of yaml.load(fs.readFileSync(path.join(ROOT, "data", "names-by-hand.yaml"), "utf8"))) {
  for (const x of g.slice(1)) if (!people.has(x)) console.warn(`names-by-hand.yaml: no record has "${x}"`);
  const mine = new Set(g);
  for (let i = out.length - 1; i >= 0; i--) if (out[i].some((x) => mine.has(x))) for (const x of out.splice(i, 1)[0]) mine.add(x);
  out.push([g[0], ...[...mine].filter((x) => x !== g[0] && people.has(x))]);
}
out.sort((a, b) => a[0].localeCompare(b[0], "en"));
fs.writeFileSync(path.join(ROOT, "data", "names.json"), `[\n${out.map((g) => JSON.stringify(g)).join(",\n")}\n]\n`);
// The names with the most records, as the People filter shows them, to suggest in the Person box. People on trial at the Old
// Bailey, joint names and organizations are left out.
const shown = new Map(out.flatMap((g) => g.map((n) => [n, g[0]]))), recorded = new Map();
for (const p of people.values()) if (!p.trial && (shown.has(p.name) || read(p.name))) { const n = shown.get(p.name) || p.name; recorded.set(n, (recorded.get(n) || 0) + p.n); }
const known = [...recorded].filter(([name, n]) => n >= 10 && name.includes(",")).sort((a, b) => b[1] - a[1]).map(([n]) => n);
fs.writeFileSync(path.join(ROOT, "data", "known-names.json"), `[\n${known.map((n) => JSON.stringify(n)).join(",\n")}\n]\n`);
console.log(`${known.length} names to suggest`);
console.log(`${people.size} names; ${out.length} people written more than one way (${out.reduce((a, g) => a + g.length - 1, 0)} other forms); ${held} left apart because they may be different people`);
