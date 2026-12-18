// Curation helper: find each archive's own search form and test it with a real query.
//
// For every archive with a homepage (and no search_url yet, unless --all), this:
//   1. loads the homepage and looks for a GET form with a text/search box,
//   2. turns it into a search_url template with {q} where the query goes,
//   3. runs it with a word taken from one of the archive's own record titles,
//   4. scores the result: "works" if the results page mentions the word clearly more than the homepage does.
// Writes cache/search-forms.json for review. It never edits data/archives/; add verified URLs by hand
// (or with --write, which records only those scored "works").
//
// Usage: node scripts/find-search-forms.mjs [--all] [--write] [handle ...]
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import yaml from "js-yaml";
import { ROOT, loadArchives, loadConfig } from "./lib.mjs";

const args = process.argv.slice(2);
const ALL = args.includes("--all"), WRITE = args.includes("--write");
const only = args.filter((a) => !a.startsWith("--"));
const config = loadConfig();
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const QUERY_NAMES = /^(q|qs|query|s|search|searchterm|search_term|searchtext|search_text|keyword|keywords|kw|text|term|terms|words|fulltext|search_api_fulltext|search_query|querystring|query_string|searchstring|txt|qry|find|lookup|all|anywhere|text1|smode)$/i;
const STOP = new Set("the and for with from that this letter letters volume part page with their which other into about edition review".split(" "));

// curl rather than fetch: several archive servers send incomplete certificate chains that browsers
// (and curl with the system store) tolerate but Node rejects.
function get(url) {
  return new Promise((resolve) => {
    execFile("curl", ["-sL", "-m", "20", "--max-redirs", "8", "-A", UA, "-H", "Accept: text/html,*/*",
      "-w", "\n__META__%{http_code} %{url_effective}", url], { maxBuffer: 20 * 1024 * 1024 }, (err, stdout) => {
      const i = (stdout || "").lastIndexOf("\n__META__");
      if (i < 0) return resolve({ status: 0, url, body: "", error: err?.code || "curl" });
      const [code, ...rest] = stdout.slice(i + 9).split(" ");
      const status = Number(code);
      resolve({ status, url: rest.join(" ") || url, body: stdout.slice(0, Math.min(i, 2_000_000)), error: status ? null : "unreachable" });
    });
  });
}

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4]).replace(/&amp;/g, "&") : null;
};

// Pull GET forms that have a free-text box out of a page.
function searchForms(html, pageUrl) {
  const forms = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const [, open, inner] = m;
    const method = (attr(open, "method") || "get").toLowerCase();
    if (method !== "get") continue;
    let action;
    try { action = new URL(attr(open, "action") || pageUrl, pageUrl).href; } catch { continue; }
    const params = [];
    let queryName = null;
    for (const t of inner.matchAll(/<input\b[^>]*>/gi)) {
      const tag = t[0], name = attr(tag, "name"), type = (attr(tag, "type") || "text").toLowerCase();
      if (!name) continue;
      if (["text", "search"].includes(type)) {
        if (!queryName && (QUERY_NAMES.test(name) || /search|query|keyword/i.test(name))) queryName = name;
        else if (!queryName && /search/i.test(action)) queryName = name;
      } else if (type === "hidden" || (type === "radio" && /\bchecked\b/i.test(tag))) {
        params.push([name, attr(tag, "value") ?? ""]);
      }
    }
    for (const s of inner.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
      const name = attr(s[1], "name");
      if (!name) continue;
      const opt = s[2].match(/<option\b[^>]*\bselected\b[^>]*>/i) || s[2].match(/<option\b[^>]*>/i);
      if (opt) params.push([name, attr(opt[0], "value") ?? ""]);
    }
    if (!queryName) continue;
    const u = new URL(action);
    for (const [k, v] of params) u.searchParams.set(k, v);
    u.searchParams.set(queryName, "__Q__");
    forms.push(u.href.replace("__Q__", "{q}"));
  }
  return [...new Set(forms)];
}

// A distinctive word from one of the archive's own record titles.
async function testWord(a) {
  const file = path.join(ROOT, "cache", "records", `${a.file}.jsonl`);
  let titles = [];
  if (fs.existsSync(file)) {
    titles = fs.readFileSync(file, "utf8").split("\n").slice(0, 400).filter(Boolean).map((l) => JSON.parse(l).title);
  } else if (a.corpora_archive_id) {
    const { host, corpus_id, nines_federation_id } = config.corpora;
    const url = `${host}/api/corpus/${corpus_id}/ArcArtifact/?t_federations.id=${nines_federation_id}&t_archive.id=${a.corpora_archive_id}&page-size=50`;
    try { titles = (await (await fetch(url)).json()).records.map((r) => r.title); } catch {}
  }
  const counts = {};
  for (const t of titles) for (const w of String(t || "").toLowerCase().match(/[a-z]{5,}/g) || []) if (!STOP.has(w)) counts[w] = (counts[w] || 0) + 1;
  const ranked = Object.entries(counts).sort((x, y) => y[1] - x[1]);
  // prefer a word that recurs but isn't in nearly every title
  return ranked.filter(([, n]) => n >= 2 && n < titles.length * 0.5).map(([w]) => w).concat(ranked.map(([w]) => w), ["poems"]);
}

const mentions = (html, word) => (html.toLowerCase().match(new RegExp(`\\b${word}`, "g")) || []).length;

async function probe(a) {
  const out = { handle: a.handle, name: a.name, homepage: a.homepage, candidates: [] };
  const home = await get(a.homepage);
  out.home_status = home.status || home.error;
  if (!home.body) return out;
  if (/just a moment|verify you are human|not a bot|captcha|verifying your browser|cf-challenge/i.test(home.body.slice(0, 5000))) out.bot_check = true;
  let forms = searchForms(home.body, home.url);
  if (!forms.length) {
    // no form on the homepage: follow up to three links that look like a search page
    const links = [...home.body.matchAll(/<a\b([^>]*)href\s*=\s*["']([^"'#]+)["']([^>]*)>([\s\S]{0,80}?)<\/a>/gi)]
      .map(([, pre, href, post, text]) => [null, href, `${pre} ${post} ${text.replace(/<[^>]+>/g, "")}`])
      .filter(([, href, text]) => /search/i.test(href) || /\bsearch\b/i.test(text))
      .map(([, href]) => { try { return new URL(href, home.url).href; } catch { return null; } })
      .filter(Boolean);
    for (const link of [...new Set(links)].slice(0, 3)) {
      const page = await get(link);
      forms = searchForms(page.body, page.url);
      if (forms.length) { out.search_page = link; break; }
    }
  }
  if (!forms.length) {
    const root = new URL(home.url).origin + new URL(home.url).pathname.replace(/[^/]*$/, "");
    if (/wp-content|wp-includes/i.test(home.body)) forms.push(`${root}?s={q}`);
    if (/omeka/i.test(home.body)) forms.push(`${root}search?query={q}&query_type=keyword`);
    if (/drupal/i.test(home.body)) forms.push(`${root}search/node?keys={q}`, `${root}search/node/{q}`);
    if (forms.length) out.platform_guess = true;
  }
  // test with a word from the archive's own titles that the homepage itself rarely uses
  const words = await testWord(a);
  const word = words.find((w) => mentions(home.body, w) <= 2) || words[0];
  out.test_word = word;
  const NONSENSE = "zqxjvkw";
  for (const tpl of forms.slice(0, 4)) {
    const [res, ctl] = [await get(tpl.replace("{q}", encodeURIComponent(word))), await get(tpl.replace("{q}", NONSENSE))];
    const n = mentions(res.body, word), control = mentions(ctl.body, word);
    const verdict = res.status >= 200 && res.status < 300 && n >= control + 3 && res.body.length !== ctl.body.length ? "works"
      : [403, 429, 503].includes(res.status) ? "blocked" : "unclear";
    out.candidates.push({ search_url: tpl, status: res.status || res.error, final_url: res.url, hits_on_page: n, control_hits: control, verdict });
    if (verdict === "works") break;
  }
  return out;
}

const archives = loadArchives().filter((a) => a.include && a.homepage && (ALL || !a.search_url) && (!only.length || only.includes(a.handle)));
console.log(`probing ${archives.length} archives`);
const results = [];
let i = 0;
const queue = [...archives];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const a = queue.shift();
    const r = await probe(a);
    results.push(r);
    const best = r.candidates.find((c) => c.verdict === "works") || r.candidates[0];
    console.log(`${++i}/${archives.length} ${a.handle}: ${best ? `${best.verdict} ${best.search_url}` : `no form (${r.home_status}${r.bot_check ? ", bot check" : ""})`}`);
  }
}));
fs.mkdirSync(path.join(ROOT, "cache"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "cache", "search-forms.json"), JSON.stringify(results, null, 1));

if (WRITE) {
  const today = new Date().toISOString().slice(0, 10);
  for (const r of results) {
    const best = r.candidates.find((c) => c.verdict === "works");
    if (!best) continue;
    const file = path.join(ROOT, "data", "archives", `${loadArchives().find((a) => a.handle === r.handle).file}.yaml`);
    let text = fs.readFileSync(file, "utf8");
    text = text.replace(/^search_url: .*$/m, `search_url: ${yaml.dump(best.search_url).trim()}\nsearch_verified: ${today}, "${r.test_word}" returned matching results`);
    fs.writeFileSync(file, text);
  }
}
const tally = results.reduce((t, r) => {
  const v = r.candidates.find((c) => c.verdict === "works") ? "works" : r.candidates.length ? "unclear/blocked" : "no form";
  t[v] = (t[v] || 0) + 1; return t;
}, {});
console.log(tally);
