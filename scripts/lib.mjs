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
  return rules.map((r) => ({ ...r, re: new RegExp(r.match) }));
}

export { rewriteUrl } from "../src/shared.mjs";

export const isCore = (a, config) => config.core.categories.includes(a.category);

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
