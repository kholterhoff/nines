// Curation helper: collect what each archive says about itself, as source material for writing its
// `description`. Reads the homepage's <title> and meta/og descriptions, finds an "About" page and keeps its
// first few paragraphs, and writes everything to cache/about.json. It never edits data/archives/:
// descriptions are written by a person, in their own words, from these notes.
//
// Usage: node scripts/gather-about.mjs [--core] [handle ...]
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadArchives, isCore, loadConfig, fetchPage } from "./lib.mjs";

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));
const config = loadConfig();

const decode = (s) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;|&lsquo;/g, "'")
  .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, "—").replace(/&ndash;/g, "–").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const text = (html) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const meta = (html, name) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i"));
  const c = m && m[0].match(/content=["']([^"']*)["']/i);
  return c ? decode(c[1]).trim() : null;
};
function paragraphs(html, max = 4) {
  const main = (html.match(/<main[\s\S]*?<\/main>/i) || html.match(/<article[\s\S]*?<\/article>/i) || [html])[0];
  return [...main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1]))
    .filter((p) => p.length > 80 && !/cookie|javascript|copyright ©|all rights reserved/i.test(p)).slice(0, max);
}

async function gather(a) {
  const out = { handle: a.handle, name: a.name, homepage: a.homepage };
  const home = await fetchPage(a.homepage);
  if (!home.status || home.status >= 400) return { ...out, error: home.status || home.error };
  out.title = text((home.body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "");
  out.meta = meta(home.body, "description") || meta(home.body, "og:description");
  out.home_paragraphs = paragraphs(home.body, 3);
  const about = [...home.body.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,60}?)<\/a>/gi)]
    .filter(([, href, label]) => /about|introduction|overview|project/i.test(text(label)) || /\babout\b/i.test(href))
    .map(([, href]) => { try { return new URL(href, home.url).href; } catch { return null; } })
    .find((u) => u && new URL(u).host === new URL(home.url).host);
  if (about) {
    const page = await fetchPage(about);
    if (page.status && page.status < 400) { out.about_url = page.url; out.about_paragraphs = paragraphs(page.body); }
  }
  return out;
}

const archives = loadArchives().filter((a) => a.homepage && !a.no_automated_checks && (!args.includes("--core") || isCore(a, config)) && (!only.length || only.includes(a.handle)));
const results = [];
const queue = [...archives];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const a = queue.shift();
    const r = await gather(a);
    results.push(r);
    console.log(`${results.length}/${archives.length} ${a.handle}: ${r.error ? `failed (${r.error})` : `${r.meta ? "meta" : "no meta"}, ${r.about_url ? "about page" : "no about page"}`}`);
  }
}));
fs.mkdirSync(path.join(ROOT, "cache"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "cache", "about.json"), JSON.stringify(results.sort((x, y) => x.handle.localeCompare(y.handle)), null, 1));
