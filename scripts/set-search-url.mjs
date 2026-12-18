// Record a verified search URL for an archive.
// Usage: node scripts/set-search-url.mjs <handle> "<url with {q}>" "<how it was verified>"
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { ROOT, loadArchives } from "./lib.mjs";

const [handle, url, note] = process.argv.slice(2);
if (!handle || !url?.includes("{q}") || !note) {
  console.error('usage: node scripts/set-search-url.mjs <handle> "<url with {q}>" "<how it was verified>"');
  process.exit(1);
}
const a = loadArchives().find((x) => x.handle === handle);
if (!a) { console.error(`no archive with handle ${handle}`); process.exit(1); }
const file = path.join(ROOT, "data", "archives", `${a.file}.yaml`);
let text = fs.readFileSync(file, "utf8").replace(/^search_verified: .*\n/m, "");
text = text.replace(/^search_url: .*$/m, `search_url: ${yaml.dump(url, { lineWidth: -1 }).trim()}\nsearch_verified: ${yaml.dump(note, { lineWidth: -1 }).trim()}`);
fs.writeFileSync(file, text);
console.log(`${handle}: ${url}`);
