// Shared helpers for the build scripts.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import yaml from "js-yaml";

export const ROOT = path.join(import.meta.dirname, "..");

export function loadConfig() {
  const config = yaml.load(fs.readFileSync(path.join(ROOT, "data", "config.yaml"), "utf8"));
  // In GitHub Actions, configure-pages reports where the site is served ("/nines" on github.io,
  // "" on a custom domain); that overrides site.base_path.
  if (process.env.BASE_PATH !== undefined) config.site.base_path = `${process.env.BASE_PATH.replace(/\/$/, "")}/`;
  return config;
}

export function loadArchives() {
  const dir = path.join(ROOT, "data", "archives");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .map((f) => ({ ...yaml.load(fs.readFileSync(path.join(dir, f), "utf8")), file: f.replace(/\.yaml$/, "") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function loadRewrites() {
  const rules = yaml.load(fs.readFileSync(path.join(ROOT, "data", "rewrites.yaml"), "utf8")) || [];
  return rules.map((r) => ({ ...r, re: new RegExp(r.match), ids: r.ids && JSON.parse(fs.readFileSync(path.join(ROOT, "data", r.ids), "utf8")) }));
}

export { rewriteUrl } from "../src/shared.mjs";

// Core archives are indexed on this site: ARC's peer-reviewed projects, plus projects outside ARC whose
// records we harvest from data they publish (a `harvest` block in the archive file; see harvest.mjs).
export const isCore = (a, config) => config.core.categories.includes(a.category) || !!a.harvest;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

// One call to ARC's Corpora API, limited to the NINES federation, with retries.
export async function corporaApi(params, config = loadConfig()) {
  const { host, corpus_id, nines_federation_id, delay_ms } = config.corpora;
  const url = `${host}/api/corpus/${corpus_id}/ArcArtifact/?` + new URLSearchParams({ "t_federations.id": nines_federation_id, ...params });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "nines-static-build (+https://nines.org)" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await sleep(delay_ms);
      return await res.json();
    } catch (e) {
      console.warn(`  retry ${attempt + 1}: ${e.message}`);
      await sleep(2000 * (attempt + 1));
    }
  }
  throw new Error(`giving up on ${url}`);
}

// Load a web page the way a browser would. Uses curl rather than fetch: several archive servers send
// incomplete certificate chains that browsers (and curl with the system store) accept but Node rejects.
export const BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
export function fetchPage(url, { timeout = 20, maxBytes = 2_000_000 } = {}) {
  return new Promise((resolve) => {
    execFile("curl", ["-sL", "-m", String(timeout), "--max-redirs", "8", "-A", BROWSER_UA, "-H", "Accept: text/html,*/*",
      "-w", "\n__META__%{http_code} %{url_effective}", url], { maxBuffer: 20 * 1024 * 1024 }, (err, stdout) => {
      const i = (stdout || "").lastIndexOf("\n__META__");
      if (i < 0) return resolve({ status: 0, url, body: "", error: err?.code || "curl" });
      const [code, ...rest] = stdout.slice(i + 9).split(" ");
      const status = Number(code);
      resolve({ status, url: rest.join(" ") || url, body: stdout.slice(0, Math.min(i, maxBytes)), error: status ? null : "unreachable" });
    });
  });
}

// ARC's genre and type vocabularies, cleaned for the advanced-search menus. ARC's lists contain variants that
// differ only in case, spacing or spelling ("nonfiction", "Nonficiton "), so these are merged and each menu
// entry carries every matching id (the API ORs ids joined with "__"). Counts are for the NINES federation.
const TYPO = { nonficiton: "nonfiction", ephmera: "ephemera", photogrpah: "photograph", intervivew: "interview" };
export async function fetchArcVocab(config = loadConfig()) {
  const { host, corpus_id } = config.corpora;
  const list = async (kind) => (await (await fetch(`${host}/api/corpus/${corpus_id}/${kind}/?page-size=500`)).json()).records;
  const [genres, types, counts] = await Promise.all([
    list("ArcGenre"), list("ArcType"),
    corporaApi({ "page-size": 0, a_terms_gen: "genres.id", a_terms_typ: "types.id" }, config),
  ]);
  const merge = (records, agg) => {
    const groups = new Map();
    for (const r of records) {
      const n = agg[r.id] || 0;
      if (!n) continue;
      const raw = String(r.name || r.label || "").replace(/\s+/g, " ").trim();
      const key = TYPO[raw.toLowerCase()] || raw.toLowerCase();
      const g = groups.get(key) || { name: null, ids: [], count: 0, best: 0 };
      g.ids.push(r.id);
      g.count += n;
      if (n > g.best && /[A-Z]/.test(raw[0])) { g.best = n; g.name = raw; } // label from the most-used capitalized variant
      groups.set(key, g);
    }
    return [...groups.entries()]
      .map(([key, g]) => ({ name: g.name || key.replace(/\b\w/g, (c) => c.toUpperCase()), ids: g.ids, count: g.count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  return { fetched: new Date().toISOString().slice(0, 10), genres: merge(genres, counts.meta.aggregations.gen), types: merge(types, counts.meta.aggregations.typ) };
}
