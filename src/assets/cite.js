// Citations for search results: a line of text, files for citation managers (RIS, BibTeX), and the hidden tags (COinS)
// that Zotero's browser button reads. No page elements are touched here, so Node can test it (scripts/test-units.mjs).
import { esc, copyPlace } from "./shared.mjs";

// Record types, as each format names them: [RIS, BibTeX, Zotero]. The first of a record's types found here decides.
const KINDS = {
  codex: ["BOOK", "book", "book"], pamphlet: ["PAMP", "booklet", "book"], manuscript: ["MANSCPT", "unpublished", "manuscript"], typescript: ["MANSCPT", "unpublished", "manuscript"],
  "still image": ["ART", "misc", "artwork"], illustration: ["ART", "misc", "artwork"], photograph: ["ART", "misc", "artwork"], drawing: ["ART", "misc", "artwork"],
  "physical object": ["ART", "misc", "artwork"], map: ["MAP", "misc", "map"], "notated music": ["MUSIC", "misc", "document"], sound: ["SOUND", "misc", "audioRecording"], "moving image": ["VIDEO", "misc", "videoRecording"],
};
const OTHER = ["GEN", "misc", "document"]; // "Periodical" covers whole journals, issues and single articles, so it isn't guessed at
const ROLE = { author: "authors", creator: "authors", artist: "authors", photographer: "authors", composer: "authors", editor: "editors", translator: "translators", publisher: "publishers" };
const one = (t) => String(t ?? "").replace(/\s+/g, " ").trim();

export function citation(record) {
  const c = { authors: [], editors: [], translators: [], publishers: [] };
  for (const p of record.people || String(record.agents || "").split("; ")) {
    const m = one(p).match(/^(.*\S)\s*\(([^()]*)\)$/), list = m && c[ROLE[m[2].toLowerCase()]];
    if (list && !/^(anonymous|unknown)$/i.test(m[1]) && !list.includes(m[1])) list.push(m[1]);
  }
  const kind = String(record.types || "").split(",").map((t) => KINDS[t.trim().toLowerCase()]).find(Boolean) || OTHER, copy = copyPlace(record.copy);
  return { ...c, title: one(record.title) || "Untitled", date: one(record.date), year: (one(record.date).match(/(?<!\d)\d{4}(?!\d)/) || [String(record.years?.[0] || "")])[0],
    archive: one(record.archiveName), url: record.url || "", kind, lost: !!record.lost,
    note: copy ? `Free copy (a different scan): ${copy.url}` : "" };
}

const names = (list) => (list.length > 3 ? `${list[0]}, et al.` : list.length > 1 ? `${list.slice(0, -1).join(", ")}, and ${list.at(-1)}` : list[0] || "");
const stop = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
export function citeText(record) {
  const c = citation(record), by = c.authors.length ? names(c.authors) : c.editors.length ? `${names(c.editors)}, ${c.editors.length > 1 ? "eds" : "ed"}.` : "";
  return [by && stop(by), `“${stop(c.title.replace(/[“”"]/g, "'"))}”`, [c.publishers[0], c.date].filter(Boolean).join(", ").replace(/(.)$/, (x) => stop(x)), c.archive && stop(c.archive), c.lost ? "" : c.url].filter(Boolean).join(" ");
}

export function ris(records) {
  return records.map((r) => {
    const c = citation(r), line = (tag, v) => (v ? [`${tag}  - ${v}`] : []);
    return [...line("TY", c.kind[0]), ...line("TI", c.title), ...c.authors.flatMap((a) => line("AU", a)), ...c.editors.flatMap((a) => line("ED", a)), ...c.translators.flatMap((a) => line("A4", a)),
      ...line("PB", c.publishers.join("; ")), ...line("PY", c.year), ...line("DA", c.date !== c.year && c.date ? c.date : ""), ...line("DB", c.archive), ...line("UR", c.url),
      ...line("N1", [c.note, c.lost && "The link was probably broken when this was saved", "Found with NINES"].filter(Boolean).join(". ")), "ER  - ", ""].join("\r\n");
  }).join("\r\n");
}

const tex = (t) => one(t).replace(/[\\{}]/g, "").replace(/[&%$#_]/g, "\\$&").replace(/~/g, "\\textasciitilde{}").replace(/\^/g, "\\textasciicircum{}");
const plain = (t) => t.normalize("NFD").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/[^\x00-\x7f]/g, "").toLowerCase();
export function bibtex(records) {
  const used = new Map();
  return records.map((r) => {
    const c = citation(r), first = c.authors[0] || c.editors[0] || "", surname = first.includes(",") ? first.split(",")[0] : first.split(" ").at(-1);
    const word = plain(c.title).split(/\s+/).find((w) => w.length > 3) || "record", stem = (plain(surname).replace(/\s/g, "") + c.year + word) || "record";
    const n = used.get(stem) || 0;
    used.set(stem, n + 1);
    const people = (list) => list.map((a) => (a.includes(",") ? tex(a) : `{${tex(a)}}`)).join(" and ");
    const fields = { title: `{${tex(c.title)}}`, author: people(c.authors), editor: people(c.editors), publisher: tex(c.publishers.join("; ")), year: c.year,
      howpublished: c.kind[1] === "misc" ? tex(c.archive) : "", url: c.url.replace(/[{}\\\s]/g, encodeURIComponent), note: tex([c.kind[1] !== "misc" && c.archive, c.date !== c.year && c.date && `Date: ${c.date}`, c.lost && "Link probably broken"].filter(Boolean).join(". ")) };
    return `@${c.kind[1]}{${stem}${n ? `-${n + 1}` : ""},\n${Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}\n`;
  }).join("\n");
}

export function coins(record) {
  const c = citation(record), p = new URLSearchParams({ ctx_ver: "Z39.88-2004", rft_val_fmt: "info:ofi/fmt:kev:mtx:dc", "rfr_id": "info:sid/nines" });
  const put = (k, v) => v && p.append(`rft.${k}`, v);
  put("type", c.kind[2]); put("title", c.title);
  for (const a of [...c.authors, ...(c.authors.length ? [] : c.editors)].slice(0, 20)) put("creator", a);
  put("publisher", c.publishers[0]); put("date", c.date || c.year); put("source", c.archive); put("identifier", c.url); put("description", c.note);
  return `<span class="Z3988" title="${esc(p.toString().replace(/\+/g, "%20"))}"></span>`;
}
