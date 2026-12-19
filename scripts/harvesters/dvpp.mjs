// Digital Victorian Periodical Poetry (https://dvpp.uvic.ca/): a static site, licensed CC BY-NC 4.0, whose
// periodicals page links to one page per periodical listing every poem in it (title, poets, date, volume). Its
// downloadable data leaves out titles and poets, so this adapter reads those listings: about 30 pages. Every poem
// has its own page with images of the original; a smaller number are also transcribed.
import { BROWSER_UA } from "../lib.mjs";

const SITE = "https://dvpp.uvic.ca/";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (html) => html.replace(/<[^>]+>/g, "")
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => (e[0] !== "#" ? ENTITIES[e] ?? all
    : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))))
  .replace(/\s+/g, " ").trim();

// These pages run to several megabytes, so they need longer than the shared fetchPage allows.
async function page(file) {
  const res = await fetch(SITE + file, { headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(180000) });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.text();
}

// "Wilson, John (pseudonym Christopher North)" -> the name to show, and the rest as a searchable note.
// "Moore, Thomas (1779-1852)" -> "Moore, Thomas, 1779-1852", as ARC writes it.
export function poet(label) {
  const m = label.match(/^(.*?)\s*\((.*)\)$/);
  if (!m) return { name: label };
  if (/^[\d\s–?c.-]+$/.test(m[2])) return { name: `${m[1]}, ${m[2].replace("–", "-")}` };
  return { name: m[1].replace(/\s*\([^()]*\)/g, ""), note: m[2].replace(/^(pseudonym|allonym|poet; .*)$/, "").replace(/[()]/g, " ") };
}

export function parseListing(html) {
  const out = [];
  for (const [, id, row] of html.matchAll(/<tr id="p(\d+)">(.*?)<\/tr>/gs)) {
    const cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => m[1]);
    const link = cells[0]?.match(/href="(poems\/[^"]+)"/)?.[1];
    if (!link) continue;
    const poets = [...(cells[1] || "").matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map((m) => poet(plain(m[1]))).filter((p) => p.name);
    const [, y, mo] = plain(cells[2] || "").match(/^(\d{4})(?:-(\d\d))?/) || [];
    const journal = plain(cells[3]?.match(/<span class="hiddenTitle">(.*?)<\/span>\s*<\/span>/s)?.[1] || "");
    out.push({
      id: `dvpp-${id}`, title: plain(cells[0]) || "Untitled", url: SITE + link,
      agents: poets.map((p) => `${p.name} (author)`),
      date: [journal, [MONTHS[mo - 1], y].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
      years: y ? [Number(y)] : [],
      genres: ["Poetry"], types: ["Periodical"], disciplines: ["Literature"], free: true,
      // Searchable but not shown as such: the periodical, pseudonyms and maiden names.
      text: [journal, ...poets.map((p) => p.note?.replace(/\s+/g, " ").trim())].filter(Boolean).join("; ") || undefined,
    });
  }
  return out;
}

export async function harvest() {
  const list = await page("periodicals.html");
  const version = plain(list.match(/id="siteVersion">(.*?)<\/span>/s)?.[1] || ""), updated = plain(list.match(/id="nowDate">(.*?)<\/span>/s)?.[1] || "");
  const start = list.indexOf('data-el="body"');
  const files = [...new Set([...list.slice(start).matchAll(/<a [^>]*href="([a-z]\w*\.html)"/g)].map((m) => m[1]))]
    .filter((f) => !/^(searchPoems|cite_)/.test(f));
  if (start < 0 || files.length < 20) throw new Error(`expected a page per periodical, found ${files.length}`);
  const byId = new Map();
  for (const f of files) {
    const html = await page(f), rows = parseListing(html);
    const expected = Number(html.match(/Total poems: (\d+)/)?.[1]);
    if (!expected || rows.length !== expected) throw new Error(`${f}: read ${rows.length} of ${expected || "an unknown number of"} poems; has the page layout changed?`);
    for (const r of rows) byId.set(r.id, r);
    await new Promise((ok) => setTimeout(ok, 1000)); // be a good neighbour
  }
  return { records: [...byId.values()], version: [version, updated && `(${updated})`].filter(Boolean).join(" ") || "unknown", source: `${SITE}periodicals.html` };
}
