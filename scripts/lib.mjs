// Shared helpers for the build scripts.
import fs from "node:fs";
import path from "node:path";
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
