// The two large tables the search page downloads, in a smaller form: data/harvested.json and data/facets.json.
// scripts/build.mjs packs them, sources.js unpacks them, and scripts/test-units.mjs checks that nothing is lost.
// Like values sit together (a list per column), which compresses much better than a list per record, and whatever can be
// worked out from the rest is left out.

const slug = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

// Rows: [archive, title, agents, date, first year, last year, url, genres, types, notes, copy, free copy (1/0)].
export function packHarvest({ rows, ...rest }) {
  return { ...rest,
    archive: rows.map((r) => r[0]), title: rows.map((r) => r[1]), agentsOf: rows.map((r) => r[2]),
    date: rows.map((r) => (r[4] && r[3] === String(r[4]) ? 0 : r[3])), // 0: the date is just the year
    first: rows.map((r) => r[4]), last: rows.map((r) => (r[5] === r[4] ? 0 : r[5] || -1)), // 0: the same year; -1: none
    // Many addresses end in the title: "pom_2686_trade_songs.html" -> "pom_2686*"
    url: rows.map((r) => { const end = `_${slug(r[1])}.html`; return r[6].endsWith(end) ? `${r[6].slice(0, -end.length)}*` : r[6]; }),
    genresOf: rows.map((r) => r[7]), typesOf: rows.map((r) => r[8]), text: rows.map((r) => r[9]),
    copy: rows.map((r) => (r[10] ? [r[10], r[11]] : 0)),
  };
}
export const harvestRow = (h, i) => {
  const first = h.first[i], last = h.last[i];
  return { archive: h.archive[i], title: h.title[i], agents: h.agentsOf[i], date: h.date[i] === 0 ? String(first) : h.date[i], first, last: last === 0 ? first : Math.max(last, 0),
    genres: h.genresOf[i], types: h.typesOf[i], text: h.text[i], copy: h.copy[i]?.[0], freeCopy: h.copy[i]?.[1] };
};
// Worked out only for the records shown.
export const harvestUrl = (h, i) => (h.url[i].endsWith("*") ? `${h.url[i].slice(0, -1)}_${slug(h.title[i])}.html` : h.url[i]);

// Facet rows: [archive, open access (1/0), first year, decades, genres, types, last year when it differs].
// Records are known by their Pagefind fragment ids, random letters that don't compress. The first five tell most records
// apart, so the rest is kept only for records that share their first five with another.
const SHORT = 5;
export function packFacets({ dict, ids, rows }) {
  const shared = new Map();
  for (const id of ids) { const s = id.slice(0, SHORT); shared.set(s, (shared.get(s) || 0) + 1); }
  const kinds = new Map(), odd = {};
  const kind = rows.map(([archive, open, , , genres, types]) => {
    const k = JSON.stringify([archive, open, genres, types]);
    if (!kinds.has(k)) kinds.set(k, kinds.size);
    return kinds.get(k);
  });
  rows.forEach((r, i) => { if (decades(r[2], r[6]).join() !== r[3].join()) odd[i] = r[3]; });
  return { dict, ids: ids.map((id) => id.slice(0, SHORT)).join(""), ends: ids.filter((id) => shared.get(id.slice(0, SHORT)) > 1).map((id) => id.slice(SHORT)).join(" "),
    kinds: [...kinds.keys()].map((k) => JSON.parse(k)), kind, first: rows.map((r) => r[2]), last: rows.map((r) => r[6] || 0), odd };
}
function decades(first, last) {
  const out = [];
  if (first) for (let d = Math.floor(first / 10); d <= Math.floor((last || first) / 10); d++) out.push(d);
  return out;
}
// index(id) gives a record's row number, or undefined. row.id is enough to find it again through `fullId`.
export function unpackFacets(p) {
  const rows = p.kind.map((k, i) => {
    const [archive, open, genres, types] = p.kinds[k], last = p.last[i];
    return [archive, open, p.first[i], p.odd[i] || decades(p.first[i], last), genres, types, ...(last ? [last] : [])];
  });
  const seen = new Map(), short = rows.map((_, i) => p.ids.slice(i * SHORT, (i + 1) * SHORT));
  for (const s of short) seen.set(s, (seen.get(s) || 0) + 1);
  const ends = p.ends.split(" "), at = new Map();
  let e = 0;
  short.forEach((s, i) => at.set(seen.get(s) > 1 ? s + ends[e++] : s, i));
  return { dict: p.dict, rows, index: (id) => at.get(id) ?? at.get(id.slice(0, SHORT)) };
}
