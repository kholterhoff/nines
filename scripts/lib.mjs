// Shared helpers for the build scripts.
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";

export const ROOT = path.join(import.meta.dirname, "..");

export function loadConfig() {
  return yaml.load(fs.readFileSync(path.join(ROOT, "data", "config.yaml"), "utf8"));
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
