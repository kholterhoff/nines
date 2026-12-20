// Where search results come from. The page (search.js) sees one list; behind it are three sources:
//   1. ARC's live catalog (149 archives), which does the searching, filtering and counting on its own server;
//   2. records harvested from projects outside ARC, and a few ARC can't attribute (data/harvested.json), searched
//      here in the browser;
//   3. the site's own Pagefind index of peer-reviewed projects, used only when ARC can't be reached.
// 1 and 2 are merged into one ranked list. No page elements are touched here, so Node can test it
// (scripts/test-live.mjs).
import { clean, cleanAgent, rewriteUrl, LINK_LABELS, phraseQuery, phraseFirst, titlesAsTypedFirst } from "./shared.mjs";
import { harvestRow, harvestUrl, unpackFacets } from "./pack.js";

export const PAGE = 20;
// Filters, in the order the page shows them.
export const FACETS = [["links", "Record links"], ["archive", "Archive"], ["access", "Access"], ["decade", "Decade"],
  ["genre", "Genre"], ["type", "Type"], ["person", "People"]];
const ARC_TIMEOUT = 12000, ARC_RETRY = 4000; // once ARC has failed to answer, later searches wait less for it
const BACKUP_AFTER = 4000; // get the backup index ready when ARC is this slow

// ---- text --------------------------------------------------------------------------------------
export const fold = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// "Brontë's sonnet* "the last man"" -> [{phrase:"the last man"}, {word:"Brontë's"}, {word:"sonnet", prefix:true}]
export function parseQuery(text) {
  const out = [];
  const rest = String(text || "").replace(/[“”]/g, '"').replace(/’/g, "'").replace(/"([^"]*)"/g, (_, p) => {
    const phrase = p.replace(/[^\p{L}\p{M}\p{N}'\s-]/gu, " ").replace(/\s+/g, " ").trim();
    if (phrase) out.push({ phrase });
    return " ";
  });
  for (const raw of rest.split(/\s+/)) {
    const prefix = /\p{N}\*$|\p{L}\*$/u.test(raw);
    for (const word of raw.replace(/[^\p{L}\p{M}\p{N}'-]/gu, " ").split(/\s+/)) {
      const w = word.replace(/^['-]+|['-]+$/g, "");
      if (w) out.push({ word: w, prefix });
    }
  }
  return out;
}
// ARC treats "brontë" and "bronte" as different words, so each word is sent with its other spellings
// (data/accents.json lists the accented words found in the catalog records).
function spellings(word, accents) {
  const f = fold(word);
  return [...new Set([word, f, ...(accents?.[f] || [])])];
}
const either = (list) => (list.length > 1 ? `(${list.join("|")})` : list[0]);
// The query ARC gets: every word and phrase required ("+"), or any of them.
export function arcQuery(text, accents, { any = false } = {}) {
  const plus = any ? "" : "+";
  return parseQuery(text).map((t) => plus + (t.phrase ? `"${t.phrase}"` : t.prefix ? `${t.word}*` : either(spellings(t.word, accents)))).join(" ");
}
// The whole search as one phrase, for finding titles that contain it; null when it has quotes or a "*" of its own.
function asPhrase(text) {
  const terms = parseQuery(text);
  return terms.length && terms.every((t) => t.word && !t.prefix) ? `+"${terms.map((t) => t.word).join(" ")}"` : null;
}
const words = (t) => fold(t).replace(/['’]s\b/g, "").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) || [];
const singular = (w) => (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w);
const padded = (t) => ` ${words(t).map(singular).join(" ")} `;
// Does the (padded) text hold every word and phrase asked for?
function matcher(text) {
  const tests = parseQuery(text).map((t) => {
    const p = padded(t.phrase || t.word);
    return t.prefix ? ` ${fold(t.word)}` : p;
  }).filter((p) => p.trim());
  return (hay) => tests.every((p) => hay.includes(p));
}
// "goblin author:rossetti title:"blessed damozel"" -> { q: "goblin", by: "rossetti", title: '"blessed damozel"' }
const PREFIX = { author: "by", person: "by", by: "by", title: "title", text: "text", fulltext: "text" };
export function splitFields(text) {
  const out = { q: "", title: "", by: "", text: "" };
  out.q = String(text || "").replace(/[“”]/g, '"').replace(/(?<!\S)(author|person|by|title|text|fulltext):("[^"]*"|[^\s"]+)/gi, (_, k, v) => {
    const f = PREFIX[k.toLowerCase()];
    out[f] = `${out[f]} ${v}`.trim();
    return " ";
  }).replace(/\s+/g, " ").trim();
  return out;
}

// ---- why a record matched ----------------------------------------------------------------------
const SMALL = new Set("the a an of and in on at to for by from with his her its or".split(" "));
// Tests for single words of the searches given, to point them out in a result: whole words, or beginnings for "sonnet*".
// Small words ("the", "of") are left out unless there is nothing else.
function wordTests(texts) {
  const all = texts.flatMap((t) => parseQuery(t)).flatMap((t) => (t.phrase ? words(t.phrase).map((w) => ({ key: singular(w), word: w })) : words(t.word).map((w) => ({ key: singular(w), word: w, prefix: t.prefix }))));
  const big = all.filter((t) => !SMALL.has(t.word));
  return big.length ? big : all;
}
const fits = (t, w) => (t.prefix ? w.startsWith(t.word) : singular(w) === t.key);
// Split a text into [piece, isMatch] pairs.
export function matchPieces(text, texts) {
  const tests = wordTests(texts), out = [];
  if (!tests.length) return [[String(text ?? ""), false]];
  for (const piece of String(text ?? "").split(/([\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)?)/u)) {
    const hit = words(piece).some((w) => tests.some((t) => fits(t, w))), last = out.at(-1);
    if (last && last[1] === hit) last[0] += piece; else if (piece) out.push([piece, hit]);
  }
  return out;
}
// A short passage around the first of the words found in a long text, or "".
function passage(text, tests, accents) {
  const forms = tests.map((t) => (t.prefix ? `${t.word}\\p{L}*` : `(?:${spellings(t.word, accents).map((w) => w.replace(/[^\p{L}\p{M}\p{N}]/gu, "")).join("|")})`));
  const m = forms.length && new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms.join("|")})(?![\\p{L}\\p{N}])`, "iu").exec(text);
  if (!m) return "";
  let from = Math.max(0, m.index - 70), to = Math.min(text.length, m.index + m[0].length + 90);
  if (from) from = text.indexOf(" ", from) + 1 || from;
  if (from > m.index) from = m.index;
  if (to < text.length) to = Math.max(text.lastIndexOf(" ", to), m.index + m[0].length);
  return `${from ? "… " : ""}${clean(text.slice(from, to))}${to < text.length ? " …" : ""}`;
}
// What to say about search words the result doesn't show: { text, kind: "full" | "record" } or { words }. Null when all show.
function reason(s, shown, full, extra, accents) {
  const seen = words(shown), missing = wordTests([s.q]).filter((t) => !seen.some((w) => fits(t, w)));
  const ask = [...wordTests([s.text || ""]), ...missing].filter((t, i, a) => a.findIndex((x) => x.key === t.key) === i);
  if (!ask.length) return null;
  const inExtra = extra && words(extra).some((w) => missing.some((t) => fits(t, w)));
  if (inExtra) return { kind: "record", text: extra };
  const text = full ? passage(full, ask, accents) : "";
  return text ? { kind: "full", text } : missing.length ? { words: missing.map((t) => t.word) } : null;
}

// How well a title answers the search: 0 it is the title, 1 the title holds the phrase, 2 all the words, 3 less.
function titleTier(title, q) {
  const want = padded(q);
  if (!want.trim()) return 3;
  const full = padded(title), main = padded(String(title).split(/[:;,(\[]|\.\s/)[0]);
  if (full === want || main === want) return 0;
  if (full.includes(want)) return 1;
  return want.trim().split(" ").every((w) => full.includes(` ${w} `)) ? 2 : 3;
}

// A moment for the page to answer the reader. Not a timer: browsers hold those back for seconds in a tab that isn't showing.
const breather = () => new Promise((ok) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); ok(); };
  port2.postMessage(0);
});

// ---- search request ----------------------------------------------------------------------------
// { q, title, by, text, from, to, sort: ""|"asc"|"desc", broken: ""|"show", filters: { archive: [names], genre: [...], ... } }
// Records of archives whose links are mostly broken are left out unless the reader asks for them, by broken: "show"
// or by choosing an archive or a kind of record link. counts.hidden says how many each such archive has.
const isBroken = (a) => a?.health.links === "broken";
export const hidesBroken = (s) => s.broken !== "show" && !s.filters.archive && !s.filters.links;
export const isEmpty = (s) => !s.q && !s.title && !s.by && !s.text && !s.from && !s.to && !Object.keys(s.filters).length;
const decadeYears = (d) => { const y = parseInt(d, 10); return Array.from({ length: 10 }, (_, i) => y + i); };
const add = (counts, key, value, n) => { if (value) (counts[key] ||= {})[value] = (counts[key][value] || 0) + n; };
export const personName = (label) => {
  const m = cleanAgent(label).match(/^(.*?)\s*\(([^()]*)\)$/);
  const name = (m ? m[1] : cleanAgent(label)).replace(/[\s;,]+$/, "").trim();
  return (m && m[2].trim().toLowerCase() === "publisher") || !name || /^anonymous$/i.test(name) ? null : name;
};

// ARC looks a name up as a phrase, so "Trollope, Anthony" also finds "Trollope, Anthony, 1815-1882". Leave out forms that
// hold a shorter one.
const searchForms = (forms) => {
  const keys = forms.map((f) => ` ${f.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(" ")} `);
  return forms.filter((_, i) => !keys.some((k, j) => (j < i && k === keys[i]) || (k !== keys[i] && keys[i].includes(k))));
};

// Archives whose own name or description has every word of the search, best first. Archives that supply no records
// come before the others: this is the only way they can appear among the results.
export function matchArchives(archives, text) {
  const terms = parseQuery(text).flatMap((t) => fold(t.phrase || t.word).replace(/'s?\b/g, "").split(/[^\p{L}\p{N}]+/u)).filter((w) => w && !SMALL.has(w))
    // "letters" also finds "Letter"; short words have to match whole, so "art" doesn't find "Arthur"
    .map((w) => (w.length > 4 ? new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/s$/, "")}`, "u") : new RegExp(`(?<![\\p{L}\\p{N}])${w}(?![\\p{L}\\p{N}])`, "u")));
  if (!terms.length) return [];
  return archives.map((a) => {
    const name = fold(a.name), about = fold(a.description);
    if (!terms.every((t) => t.test(name) || t.test(about))) return null;
    return { a, score: terms.filter((t) => t.test(name)).length * 10 / terms.length + (a.corpora_id || a.core ? 0 : 5) };
  }).filter(Boolean).sort((x, y) => y.score - x.score || x.a.name.localeCompare(y.a.name)).map((x) => x.a);
}

export function createSources({ config, archives, rules, vocab, accents, loadJson, loadPagefind, loadFragment, copies: copyList = {}, names = [], fetchFn = fetch }) {
  const copies = new Map(Object.entries(copyList)); // record address -> its free copy elsewhere
  // People whose names are written several ways in the catalog (data/names.json: the form shown, then the others).
  const formsOf = new Map(names.map((g) => [g[0], g])), shownAs = new Map(names.flatMap((g) => g.map((n) => [n, g[0]])));
  const person = (label) => { const n = personName(label); return n && (shownAs.get(n) || n); };
  const byCorpora = new Map(archives.filter((a) => a.corpora_id).map((a) => [a.corpora_id, a]));
  const byName = new Map(archives.map((a) => [a.name, a]));
  const linkLabel = (a) => LINK_LABELS[a?.health.links || "unknown"];
  const vocabIds = (kind, names) => names.flatMap((n) => (vocab?.[kind] || []).find((v) => v.name === n)?.ids || []);
  const nameOf = { genre: new Map(), type: new Map() };
  for (const [key, kind] of [["genre", "genres"], ["type", "types"]]) for (const v of vocab?.[kind] || []) for (const id of v.ids) nameOf[key].set(id, v.name);

  // ---- 1. ARC ----------------------------------------------------------------------------------
  const API = `${config.corpora.host}/api/corpus/${config.corpora.corpus_id}/ArcArtifact/`;
  // Request parameters for a search; null when its filters can't match anything in ARC.
  // `except` leaves one filter out, to count that filter's own options.
  function arcParams(s, { any = false, except = null } = {}) {
    const p = new URLSearchParams({ "t_federations.id": config.corpora.nines_federation_id });
    const f = Object.fromEntries(Object.entries(s.filters).filter(([k]) => k !== except));
    const set = (key, text, opts) => { const v = arcQuery(text, accents, opts); if (v) p.set(key, v); };
    if (s.q) set("q", s.q, { any });
    if (s.title) set("q_title", s.title);
    if (s.text) set("q_full_text_contents", s.text);
    const people = (f.person || []).flatMap((n) => searchForms(formsOf.get(n) || [n])).map((n) => `"${n.replace(/["\\]/g, " ")}"`);
    const by = [s.by && arcQuery(s.by, accents), people.length && `+${either(people)}`].filter(Boolean).join(" ");
    if (by) p.set("q_agents.label", by);
    const hide = hidesBroken(s) && except !== "links";
    // Archives are always named, even when all are wanted: the records ARC has not attached to any archive
    // (config.yaml, corpora.unattached) come from data/harvested.json instead, with their archive.
    const ids = [...byCorpora].filter(([, a]) => !(hide && isBroken(a)) && (!f.archive || f.archive.includes(a.name)) && (!f.links || f.links.includes(linkLabel(a)))).map(([id]) => id);
    if (!ids.length) return null;
    p.set("t_archive.id", ids.join("__"));
    for (const [key, kind] of [["genre", "genres"], ["type", "types"]]) {
      if (!f[key]) continue;
      const ids = vocabIds(kind, f[key]);
      if (!ids.length) return null;
      p.set(`t_${kind}.id`, ids.join("__"));
    }
    if (f.access?.length === 1) p.set("t_free_culture", f.access[0] === "Open access" ? "1" : "0");
    if (f.decade) p.set("t_years", f.decade.flatMap(decadeYears).join("__"));
    // ARC puts undated records first when sorting by date, so a date sort keeps to dated records.
    if (s.from || s.to || s.sort) p.set("r_years", `${s.from || 400}to${s.to || 2100}`);
    if (s.sort) p.set("s_years", s.sort);
    return p;
  }
  let arcDown = false;
  async function arcFetch(params) {
    const res = await fetchFn(`${API}?${params}`, { signal: AbortSignal.timeout(arcDown ? ARC_RETRY : ARC_TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (typeof data?.meta?.total !== "number") throw new Error("unexpected reply");
    return data;
  }
  const AGG = { archive: ["a_terms_archive", "archive.id"], links: ["a_terms_archive", "archive.id"], genre: ["a_terms_genre", "genres.id"],
    type: ["a_terms_type", "types.id"], access: ["a_terms_access", "free_culture"], decade: ["a_histogram_decade", "years__10"], person: ["a_terms_person", "agents.label.raw"] };
  function readCounts(aggs, keys, counts, hide = false) {
    for (const key of keys) {
      const agg = aggs?.[AGG[key][0].replace(/^a_[a-z]+_/, "")] || {};
      for (const [k, n] of Object.entries(agg)) {
        if (!n) continue;
        if (key === "archive") add(counts, key, byCorpora.get(k)?.name, n);
        else if (key === "links") {
          const a = byCorpora.get(k);
          if (!a) continue;
          add(counts, key, linkLabel(a), n);
          if (hide && isBroken(a)) add(counts, "hidden", a.name, n);
        }
        else if (key === "access") add(counts, key, k === "1" ? "Open access" : "Subscription", n);
        else if (key === "decade") add(counts, key, `${parseInt(k, 10)}s`, n);
        else if (key === "person") add(counts, key, person(k), n);
        else add(counts, key, nameOf[key].get(k), n);
      }
    }
  }
  // Four people are shown, and any others the search names.
  const shownPeople = (people, s) => {
    const tests = wordTests([s.by, s.q].filter(Boolean));
    return [...people.slice(0, 4), ...people.slice(4).filter((p) => words(p).some((w) => tests.some((t) => fits(t, w)))).slice(0, 3)].join("; ");
  };
  const arcItem = (r, s) => {
    const a = byCorpora.get(r.archive?.id), people = [...new Set((r.agents || []).map((x) => cleanAgent(x.label)))], // ARC lists some people twice
      agents = shownPeople(people, s);
    const types = (r.types || []).map((t) => nameOf.type.get(t.id) || clean(t.label)).join(", "), archiveName = clean(r.archive?.name || r.archive?.label);
    return {
      people, found: reason(s, [r.title, agents, r.date_label, types, a?.name || archiveName].map(clean).join(" ; "), r.full_text_contents, "", accents),
      copy: copies.get(r.url || r.external_uri), id: r.id, title: clean(r.title) || "Untitled", url: rewriteUrl(r.url || r.external_uri, a?.handle || r.archive?.handle, rules),
      agents,
      date: clean(r.date_label) || (r.years?.[0] ? String(r.years[0]) : ""), years: r.years || [],
      archive: a || null, archiveName, types, access: r.free_culture ? "open" : "subscription",
    };
  };
  async function searchArc(s) {
    const hide = hidesBroken(s);
    // Leaving out broken links limits the results as a "Record links" filter would, and is counted like one.
    const active = [...Object.keys(s.filters), ...(hide ? ["links"] : [])];
    const run = async (any) => {
      const params = arcParams(s, { any });
      const counts = {};
      // One request brings the results and the counts. A filter in use needs its own count, taken without it,
      // so its other options show what adding them would bring.
      const free = FACETS.map(([k]) => k).filter((k) => !active.includes(k));
      const side = active.map(async (key) => {
        const p = arcParams(s, { any, except: key });
        if (!p) return;
        p.delete("s_years"); p.set("page-size", "0"); p.set(...AGG[key]);
        readCounts((await arcFetch(p)).meta.aggregations, [key], counts, hide);
      }).map((p) => p.catch(() => {})); // a missing count is not worth losing the results for
      let data = { meta: { total: 0 }, records: [] }, lead = [];
      if (params) {
        // Records with the search in their title go first: the poem before articles that mention it. They are
        // asked for separately because adding the phrase to the main search makes ARC drop some matches.
        const phrase = s.sort || any ? null : parseQuery(s.q).length > 1 ? asPhrase(s.q) : arcQuery(s.q, accents);
        if (phrase) {
          const p = new URLSearchParams(params);
          p.set("q_title", [phrase, p.get("q_title")].filter(Boolean).join(" ")); p.set("page-size", PAGE);
          side.push(arcFetch(p).then((d) => { lead = d.records.map((r) => arcItem(r, s)); }).catch(() => {}));
        }
        for (const k of free) params.set(...AGG[k]);
        params.set("page-size", PAGE); params.set("page", 1);
        data = await arcFetch(params);
        readCounts(data.meta.aggregations, free, counts);
      }
      await Promise.all(side);
      lead = [0, 1, 2, 3].flatMap((t) => lead.filter((x) => titleTier(x.title, s.q) === t));
      return { params, counts, data, lead };
    };
    let any = false, out = await run(false);
    // Nothing has every word, not even among the hidden records: show records with any of them, and say so.
    if (!out.data.meta.total && !out.counts.hidden && s.q && parseQuery(s.q).length > 1) {
      const loose = await run(true);
      if (loose.data.meta.total) { out = loose; any = true; }
    }
    const { params, counts, data, lead } = out;
    const seen = new Set(lead.map((x) => x.id));
    const unseen = (records) => records.map((r) => arcItem(r, s)).filter((x) => !seen.has(x.id));
    let page = 1;
    const pages = Math.ceil(data.meta.total / PAGE);
    return {
      total: data.meta.total, counts, any, buffer: [...lead, ...unseen(data.records)],
      async fill() {
        if (page >= pages) return false;
        const p = new URLSearchParams(params);
        for (const k of [...p.keys()]) if (k.startsWith("a_")) p.delete(k);
        p.set("page", page + 1);
        const more = await arcFetch(p);
        page++;
        this.buffer.push(...unseen(more.records));
        return true;
      },
    };
  }

  // ---- 2. harvested projects -------------------------------------------------------------------
  // Also here: records of mostly broken archives for which a free copy was found elsewhere (data/copies). ARC is asked
  // to leave those archives out, so these are added from the list, and taken off the number hidden. When the
  // archives are not left out, ARC supplies the records itself and the list is not used.
  let harvested = null;
  function loadHarvested() {
    harvested ||= loadJson("data/harvested.json").then(async (h) => {
      // The searchable form of the text: one piece each for the title, the names and the rest, so each is worked out once.
      const join = (...parts) => ` ${parts.map((p) => p.trim()).filter(Boolean).join(" ")} `;
      const agentWords = h.agents.map(padded), from = h.archives.map((x) => ({ a: byName.get(x.name), words: padded(x.name), prefix: x.prefix }));
      const rows = [];
      let since = performance.now();
      for (let i = 0; i < h.title.length; i++) {
        const r = harvestRow(h, i), { a, words, prefix } = from[r.archive], hayTitle = padded(r.title), hayBy = join(...r.agents.map((x) => agentWords[x]));
        rows.push({
          archive: a, title: r.title, text: r.text, agents: r.agents.map((x) => h.agents[x]), date: r.date, first: r.first, last: r.last, copy: r.copy,
          url: () => prefix + harvestUrl(h, i), // worked out when shown
          access: r.copy && !r.freeCopy ? "subscription" : "open", genres: r.genres.map((g) => h.genres[g]), types: r.types.map((t) => h.types[t]),
          hayTitle, hayBy, hay: join(hayTitle, hayBy, r.text ? padded(r.text) : "", words),
        });
        // Let the page answer the reader every so often: this takes a second or more on a phone.
        if (i % 500 === 0 && performance.now() - since > 25) { await breather(); since = performance.now(); }
      }
      return { rows };
    }).catch((e) => { harvested = null; throw e; });
    return harvested;
  }
  const harvestedValues = (r, key) => {
    switch (key) {
      case "archive": return [r.archive.name];
      case "links": return [linkLabel(r.archive)];
      case "access": return [r.access === "open" ? "Open access" : "Subscription"];
      case "decade": { const out = []; if (r.first) for (let d = Math.floor(r.first / 10); d <= Math.floor(r.last / 10); d++) out.push(`${d * 10}s`); return out; }
      case "genre": return r.genres;
      case "type": return r.types;
      case "person": return [...new Set(r.agents.map(person).filter(Boolean))];
    }
    return [];
  };
  async function searchHarvested(s) {
    const none = { total: 0, counts: {}, buffer: [], fill: async () => false };
    if (s.text) return none; // these projects supply no full text
    const { rows } = await loadHarvested();
    const q = matcher(s.q), title = matcher(s.title), by = matcher(s.by);
    const sel = Object.entries(s.filters).map(([k, v]) => [k, new Set(v)]);
    const hide = hidesBroken(s), dated = s.from || s.to || s.sort, counts = {}, hits = [];
    for (const r of rows) {
      if (r.copy && !hide) continue;
      if (!q(r.hay) || !title(r.hayTitle) || !by(r.hayBy)) continue;
      if (dated && (!r.first || r.last < (+s.from || 0) || r.first > (+s.to || 9999))) continue;
      const failed = sel.filter(([k, set]) => !harvestedValues(r, k).some((v) => set.has(v))).map(([k]) => k);
      if (hide && isBroken(r.archive) && !r.copy) failed.push("links");
      if (failed.length > 1) continue;
      for (const [key] of FACETS) {
        if (failed.length && failed[0] !== key) continue; // a row only one filter excludes still counts for that filter
        if (r.copy && key === "links") continue; // ARC has counted these
        for (const v of harvestedValues(r, key)) add(counts, key, v, 1);
      }
      if (r.copy && !failed.length) add(counts, "hidden", r.archive.name, -1);
      if (hide && failed[0] === "links") add(counts, "hidden", r.archive.name, 1);
      if (!failed.length) hits.push(r);
    }
    if (s.sort) hits.sort((a, b) => (s.sort === "asc" ? a.first - b.first : b.last - a.last));
    else if (s.q) { const t = new Map(hits.map((r) => [r, titleTier(r.title, s.q)])); hits.sort((a, b) => t.get(a) - t.get(b)); }
    return {
      total: hits.length, counts, fill: async () => false,
      buffer: hits.map((r) => ({ title: r.title, get url() { return r.url(); }, copy: r.copy, agents: shownPeople(r.agents, s), people: r.agents, date: r.date, years: [r.first, r.last].filter(Boolean),
        archive: r.archive, archiveName: r.archive.name, types: r.types.join(", "), access: r.access,
        // worked out when the page asks, since a search can have tens of thousands of hits
        get found() { return reason(s, [r.title, shownPeople(r.agents, s), r.date, r.types.join(", "), r.archive.name].join(" ; "), "", r.text, accents); } })),
    };
  }

  // ---- 1 + 2, merged ---------------------------------------------------------------------------
  function merge(arc, own, s) {
    const counts = {};
    for (const c of [arc.counts, own.counts]) for (const [key, values] of Object.entries(c)) for (const [v, n] of Object.entries(values)) add(counts, key, v, n);
    for (const [name, n] of Object.entries(counts.hidden || {})) if (n <= 0) delete counts.hidden[name];
    let sinceOwn = 0, ownRun = 0;
    const takeOwn = () => {
      const a = arc.buffer[0], b = own.buffer[0];
      if (!b) return false;
      if (!a) return true;
      if (s.sort) return s.sort === "asc" ? Math.min(...b.years) < Math.min(...a.years) : Math.max(...b.years) > Math.max(...a.years);
      // By how well the title fits; equals take turns, three from ARC's 149 archives to one.
      const ta = titleTier(a.title, s.q || s.title), tb = titleTier(b.title, s.q || s.title);
      return tb < ta ? ownRun < 3 : tb === ta && sinceOwn >= 3;
    };
    return {
      total: arc.total + own.total, counts, any: arc.any, partial: false,
      async next() {
        const items = [];
        while (items.length < PAGE) {
          while (!arc.buffer.length && (await arc.fill())); // a page can be all repeats of the leading records
          if (!arc.buffer.length && !own.buffer.length) break;
          if (takeOwn()) { items.push(own.buffer.shift()); sinceOwn = 0; ownRun++; } else { items.push(arc.buffer.shift()); sinceOwn++; ownRun = 0; }
        }
        return items;
      },
    };
  }

  // ---- 3. the site's own index, when ARC is down -----------------------------------------------
  // Pagefind matches the text; filters and counts come from data/facets.json (one row per record, keyed by
  // Pagefind's fragment id), because Pagefind's own facet counting takes seconds at this size.
  let table = null;
  const loadTable = () => (table ||= Promise.all([loadJson("data/facets.json"), loadJson("data/people.json")]).then(([f, people]) => ({ ...unpackFacets(f), people })).catch((e) => { table = null; throw e; }));
  async function searchOwnIndex(s) {
    const [pf, t] = await Promise.all([loadPagefind(), loadTable()]);
    const values = (i, key) => {
      const row = t.rows[i];
      switch (key) {
        case "archive": return [t.dict.archive[row[0]]];
        case "links": return [linkLabel(byName.get(t.dict.archive[row[0]]))];
        case "access": return [row[1] ? "Open access" : "Subscription"];
        case "decade": return row[3].map((d) => `${d * 10}s`);
        case "genre": return row[4].map((g) => t.dict.genre[g]);
        case "type": return row[5].map((x) => t.dict.type[x]);
        case "person": return [...new Set((t.people.rows[i] || []).map((p) => person(t.people.names[p])))];
      }
      return [];
    };
    const idOf = new Map();
    const rowsFor = async (q) => (await pf.search(q)).results.map((r) => { const id = r.id.replace(/^en_/, ""), i = t.index(id); if (i !== undefined) idOf.set(i, id); return i; }).filter((i) => i !== undefined);
    // This index can't search a title or a name by itself, so those words are looked for anywhere in the record.
    const q = [s.q, s.title, s.by, s.text].filter(Boolean).join(" ").replace(/\*/g, "");
    let rows = await rowsFor(q || null); // null: every record
    if (!q) rows.sort((a, b) => a - b);
    const phrase = s.sort ? null : phraseQuery(q);
    if (phrase) rows = phraseFirst(rows, new Set(await rowsFor(phrase)), (i) => i);
    if (s.from || s.to || s.sort) rows = rows.filter((i) => { const [, , first] = t.rows[i], last = t.rows[i][6] || first; return first && last >= (+s.from || 0) && first <= (+s.to || 9999); });
    const sel = Object.entries(s.filters).map(([k, v]) => [k, new Set(v)]);
    const hide = hidesBroken(s), counts = {}, hits = [];
    for (const i of rows) {
      const failed = sel.filter(([k, set]) => !values(i, k).some((v) => set.has(v))).map(([k]) => k);
      const name = values(i, "archive")[0], hidden = hide && isBroken(byName.get(name));
      if (hidden) failed.push("links");
      if (failed.length > 1) continue;
      for (const [key] of FACETS) if (!failed.length || failed[0] === key) for (const v of values(i, key)) add(counts, key, v, 1);
      if (hidden && failed.length === 1) add(counts, "hidden", name, 1);
      if (!failed.length) hits.push(i);
    }
    if (s.sort) hits.sort((a, b) => (s.sort === "asc" ? 1 : -1) * (t.rows[a][2] - t.rows[b][2]));
    let shown = 0;
    return {
      total: hits.length, counts, any: false, partial: true,
      async next() {
        const batch = hits.slice(shown, shown + PAGE), first = !shown;
        shown += batch.length;
        const records = await Promise.all(batch.map((i) => loadFragment(idOf.get(i))));
        return (first && phrase ? titlesAsTypedFirst(records, q, (x) => x.meta.title) : records).map(({ meta }) => ({
          title: meta.title, url: meta.link, agents: meta.agents, date: meta.date, years: [], archive: byName.get(meta.archive), archiveName: meta.archive, types: meta.types, access: meta.access,
        }));
      },
    };
  }

  return {
    preload: () => loadHarvested().catch(() => {}),
    // The form of a name the People filter shows, for addresses that hold another.
    personShown: (n) => shownAs.get(n) || n,
    // How many of ARC's records have a word, to tell a rare word from a misspelled one.
    uses: async (word) => (await arcFetch(new URLSearchParams({ "t_federations.id": config.corpora.nines_federation_id, q: arcQuery(word, accents), "page-size": "0" }))).meta.total,
    async search(s) {
      const own = searchHarvested(s).catch(() => ({ total: 0, counts: {}, buffer: [], fill: async () => false, failed: true }));
      let arc;
      const slow = setTimeout(() => { loadTable().catch(() => {}); loadPagefind?.().catch(() => {}); }, BACKUP_AFTER);
      try { arc = await searchArc(s); arcDown = false; } catch { arcDown = true; return searchOwnIndex(s); } finally { clearTimeout(slow); }
      const local = await own;
      // A loose ("any word") ARC search gives way to harvested records that do have every word.
      if (arc.any && local.total) arc = { total: 0, counts: {}, buffer: [], fill: async () => false, any: false };
      return merge(arc, local, s);
    },
  };
}
