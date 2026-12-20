// Helpers used both by the Node build and in the browser.

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ARC's catalog sometimes stores text already HTML-escaped ("Copeland &amp; Day"); decode it once
// so that esc() doesn't double it on display.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function unescapeHtml(s) {
  let t = String(s ?? "");
  for (let k = 0; k < 3 && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(t); k++) {
    t = t.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) =>
      e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
        : ENTITIES[e.toLowerCase()] ?? m);
  }
  return t;
}
export const clean = (s) => unescapeHtml(s).replace(/\s+/g, " ").trim();
export const plural = (n, word) => `${Number(n).toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

const ROLES = {
  AUT: "author", ART: "artist", EDT: "editor", PBL: "publisher", TRL: "translator", ETR: "etcher", EGR: "engraver",
  RCP: "recipient", CRE: "creator", OWN: "owner", ILU: "illustrator", ILL: "illustrator", PHT: "photographer",
  CMP: "composer", PRT: "printer", BKD: "book designer", ARC: "architect", CTG: "cartographer", LBT: "librettist",
  CTB: "contributor", SCL: "sculptor", RPS: "repository", ACT: "actor", PRF: "performer", LYR: "lyricist",
  ANN: "annotator", COM: "compiler", TRANS: "translator",
};
// "Rossetti, Dante Gabriel\n (AUT)" -> "Rossetti, Dante Gabriel (author)"
export function cleanAgent(s) {
  const t = clean(s);
  return t.replace(/\s*\(([A-Z]{2,5})\)$/, (_, code) => (ROLES[code] ? ` (${ROLES[code]})` : ` (${code.toLowerCase()})`));
}

export function decadesOf(years) {
  return [...new Set((years || []).map((y) => `${Math.floor(y / 10) * 10}s`))];
}

// Summarise an archive's link health (from data/archives/*.yaml) into short labels.
export function healthSummary(a) {
  const h = a.health || {};
  const p = h.record_links_pct;
  let links = "unknown";
  if (p) {
    const ok = (p.resolve || 0) + (p.likely_resolve || 0) + (p.fixable_by_rule || 0);
    if (ok >= 60) links = "good";
    else if ((p.dead || 0) >= 50) links = "broken";
    else if ((p.paywall || 0) >= 50) links = "subscription";
    else if ((p.unverified || 0) >= 50) links = "unverified";
    else links = "mixed";
  }
  // Projects that aren't in ARC's catalog have no record links to sample; report whether the site is up.
  if (!p && h.checked && !h.record_links_sampled) links = h.homepage === "live" || String(h.homepage).startsWith("blocks bots") ? "site_up" : "site_down";
  return { homepage: h.homepage || "unknown", links, marked: h.lost_links_marked || undefined, checked: h.checked || null };
}

export const LINK_LABELS = {
  good: "Links work",
  mixed: "Some links work",
  broken: "Most links broken",
  subscription: "Subscription site",
  unverified: "Links unverified",
  site_up: "Site online",
  site_down: "Site not responding",
  unknown: "Not yet checked",
};

// The rule for a link, and what the rule makes of it. A `lost` rule marks pages known to be gone. A rule with `ids`
// looks the old page's number ($1) up in a list of new ones; a link that isn't in the list has no known new address,
// so it stays as it was and counts as lost.
function applyRules(url, handle, rules) {
  for (const r of rules) {
    if (r.archive !== "*" && r.archive !== handle) continue;
    const m = url.match((r.re ||= new RegExp(r.match)));
    if (!m) continue;
    if (r.lost) return { url, lost: true };
    if (!r.ids) return { url: url.replace(r.re, r.replace) };
    return r.ids[m[1]] ? { url: r.replace.replace("$1", r.ids[m[1]]) } : { url, lost: true };
  }
  return { url };
}
export const rewriteUrl = (url, handle, rules) => (url ? applyRules(url, handle, rules).url : url);
export const isLostLink = (url, handle, rules) => !!url && !!applyRules(url, handle, rules).lost;

// Free copies of works whose own link doesn't open (data/copies/*.json): where each is kept, by the short code in its address there.
export const COPY_SITES = {
  ia: { name: "Internet Archive", url: "https://archive.org/details/" },
  wc: { name: "Wellcome Collection", url: "https://wellcomecollection.org/works/" },
};
// "ia:ourunemployedatt00hill" -> { name: "Internet Archive", url: "https://archive.org/details/ourunemployedatt00hill" }
export function copyPlace(copy) {
  const [, site, id] = String(copy || "").match(/^(\w+):(.+)$/) || [];
  return COPY_SITES[site] ? { name: COPY_SITES[site].name, url: COPY_SITES[site].url + encodeURIComponent(id) } : null;
}

export const isTitleSearch = (url) => /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:MediaSearch\?/.test(url || "");
export const isArchivedCopy = (url) => /^https:\/\/web\.archive\.org\//.test(url || "");
export const waybackUrl = (url) => `https://web.archive.org/web/2016/${url}`;

// Where else to look for a record whose own link is broken: library catalogs, searched for its title and first person.
export function copySearches({ title, agents }) {
  const words = String(title || "").replace(/["“”\[\]:;*?]/g, " ").split(/\s+/).filter(Boolean).slice(0, 12).join(" ").replace(/[\s.,:;/]+$/, "");
  if (!words || words === "Untitled") return [];
  const who = String(agents || "").split("; ").find((x) => x && !/\((publisher|printer|repository|owner)\)$/.test(x)) || "";
  const name = who.replace(/\s*\([^()]*\)$/, "").split(",")[0].trim();
  const q = encodeURIComponent([words, /^(anonymous|unknown)$/i.test(name) ? "" : name].filter(Boolean).join(" "));
  return [["WorldCat", `https://search.worldcat.org/search?q=${q}`], ["HathiTrust", `https://catalog.hathitrust.org/Search/Home?lookfor=${q}`],
    ["Google Books", `https://www.google.com/search?tbm=bks&q=${q}`]];
}

// Where "search this archive" goes: the archive's own search if we know it,
// otherwise a site-restricted web search.
// The search template for an archive: its own search if known, otherwise a web search limited to its site.
export function searchTemplate(archive) {
  if (archive.search_url) return archive.search_url;
  if (!archive.homepage || isArchivedCopy(archive.homepage)) return null; // a saved home page has no site to search
  let host;
  try { host = new URL(archive.homepage).host.replace(/^www\./, ""); } catch { return null; }
  return `https://duckduckgo.com/?q={q}+site%3A${encodeURIComponent(host)}`;
}

export function launcherUrl(archive, q) {
  if (archive.search_url) return archive.search_url.replace("{q}", encodeURIComponent(q));
  if (!archive.homepage || isArchivedCopy(archive.homepage)) return null; // a saved home page has no site to search
  let host;
  try { host = new URL(archive.homepage).host.replace(/^www\./, ""); } catch { return null; }
  return `https://duckduckgo.com/?q=${encodeURIComponent(`${q} site:${host}`)}`;
}

// Pagefind ranks a multi-word search by how often the separate words appear, so a record that mentions
// "ballads" and "lyrics" can outrank the edition titled "Lyrical Ballads". For an unquoted search of two
// or more words, the words are also searched as an exact phrase, and records containing the phrase move to
// the front. The phrase search only says which records match: both groups keep the ordinary search's
// relevance order, because Pagefind doesn't rank phrase results the same way. Quoted searches are left alone.
export function phraseQuery(query) {
  const q = String(query || "").trim();
  return q.split(/\s+/).filter(Boolean).length >= 2 && !q.includes('"') ? `"${q}"` : null;
}
// Reorder a list (Pagefind results, or anything else) so items in `phraseIds` come first, keeping order.
export function phraseFirst(items, phraseIds, idOf = (x) => x.id) {
  return [...items.filter((x) => phraseIds.has(idOf(x))), ...items.filter((x) => !phraseIds.has(idOf(x)))];
}
// Both searches, merged. The site runs them separately (see search.js) so the ordinary results can show at
// once: a phrase of very common words ("letter to") takes Pagefind over a second.
export async function rankedSearch(pf, query) {
  const pq = phraseQuery(query);
  if (!pq) return pf.search(String(query || "").trim());
  const [all, phrase] = await Promise.all([pf.search(String(query).trim()), pf.search(pq)]);
  const ids = new Set(phrase.results.map((r) => r.id));
  return { ...all, results: phraseFirst(all.results, ids), phraseMatches: ids.size };
}
