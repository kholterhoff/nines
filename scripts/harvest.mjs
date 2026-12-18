// Harvest records from projects outside ARC whose archive file has a `harvest` block, into
// cache/records/<file>.jsonl (the same format fetch-records.mjs writes for ARC records), so the build
// indexes them in the NINES core. Each `harvest.source` names an adapter in scripts/harvesters/.
//   node scripts/harvest.mjs              harvest any source whose records aren't cached yet
//   node scripts/harvest.mjs --refresh    harvest every source again
//   node scripts/harvest.mjs atcl         harvest the named archives (always)
// Prints "changed" on the last line when it wrote anything (the deploy workflow uses this). A source that fails
// is reported as a warning and skipped, so one site being down doesn't stop the deploy.
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadArchives, fetchPage } from "./lib.mjs";

const args = process.argv.slice(2);
const refresh = args.includes("--refresh");
const only = args.filter((a) => !a.startsWith("--"));
const outDir = path.join(ROOT, "cache", "records");
fs.mkdirSync(outDir, { recursive: true });
const manifestPath = path.join(ROOT, "cache", "harvest.json");
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};

const targets = loadArchives().filter((a) => a.include && a.harvest && (only.length ? only.includes(a.handle) : true));
let changed = false;
for (const a of targets) {
  const file = path.join(outDir, `${a.file}.jsonl`);
  if (!only.length && !refresh && fs.existsSync(file)) { console.log(`${a.handle}: cached (${manifest[a.handle]?.version || "unknown version"})`); continue; }
  const adapter = await import(`./harvesters/${a.harvest.source}.mjs`);
  const workDir = path.join(ROOT, "cache", "sources", a.handle);
  fs.mkdirSync(workDir, { recursive: true });
  const page = async (url) => (await fetchPage(url)).body;
  let records, version, source;
  try {
    ({ records, version, source } = await adapter.harvest({ workDir, fetchPage: page, archive: a }));
    if (!records.length) throw new Error("the harvest returned no records");
  } catch (err) {
    // Don't stop the deploy over one source: keep its cached records, if any, and say so in the Actions log.
    const kept = fs.existsSync(file) ? "keeping the cached records" : "it will be left out of this build";
    console.log(`::warning::${a.handle}: harvest failed (${err.message}); ${kept}`);
    continue;
  }
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  manifest[a.handle] = { version, source, records: records.length, harvested: new Date().toISOString().slice(0, 10) };
  console.log(`${a.handle}: ${records.length.toLocaleString("en-US")} records from ${version}`);
  changed = true;
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
console.log(changed ? "changed" : "unchanged");
