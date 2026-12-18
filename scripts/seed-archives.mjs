// One-time seeding of data/archives/*.yaml from the December 2026 survey of ARC's catalog.
// After seeding, the YAML files are the source of truth and are edited by hand (or by pull request).
//
// Usage: node scripts/seed-archives.mjs <nines_archives.csv> <nines_link_sample_by_archive.csv>
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { parse } from "csv-parse/sync";

const [, , archivesCsv, linksCsv] = process.argv;
const archives = parse(fs.readFileSync(archivesCsv), { columns: true });
const links = Object.fromEntries(parse(fs.readFileSync(linksCsv), { columns: true }).map((r) => [r.handle, r]));
const outDir = path.join(import.meta.dirname, "..", "data", "archives");
fs.mkdirSync(outDir, { recursive: true });

const slug = (h) => h.replace(/[^A-Za-z0-9_-]+/g, "-");
const num = (v) => (v === "" || v == null ? null : Number(v));
const listOf = (s) => (s || "").split(";").map((x) => x.trim().replace(/\s*\(\d+\)$/, "")).filter(Boolean);

function homepage(a) {
  // prefer the address the site actually ended up at when we checked it
  const m = (a.site_status || "").match(/^(?:200|301|302) (https?:\/\/\S+)/);
  return m ? m[1] : a.site_url || null;
}

let n = 0;
for (const a of archives) {
  const l = links[a.handle] || {};
  const sampled = num(l.sampled) || 0;
  const share = (k) => (sampled ? Math.round((100 * num(l[k])) / sampled) : null);
  const [category, ...rest] = (a.parent_path || "").split(" > ");
  const doc = {
    name: a.name,
    handle: a.handle,
    corpora_archive_id: a.archive_id,
    category: category || "Uncategorized",
    collection: rest.join(" > ") || null,
    homepage: homepage(a),
    search_url: null, // e.g. https://example.org/search?q={q}  (verify before adding)
    description: null,
    stats: {
      records_in_arc: num(a.nines_records),
      years: a.year_p5 ? [num(a.year_p5), num(a.year_p95)] : null,
      open_access_pct: num(a.pct_free_culture),
      top_genres: listOf(a.top_genres),
      top_types: listOf(a.top_types),
    },
    health: {
      checked: "2026-12-18",
      homepage: a.site_check || "unknown",
      record_links_sampled: sampled,
      record_links_pct: sampled
        ? {
            resolve: share("resolves to record"),
            likely_resolve: share("likely resolves (bot check)"),
            fixable_by_rule: share("fixable by URL rule"),
            paywall: share("paywall/login"),
            generic_page: share("generic/landing page"),
            unverified: share("unverified (bot check)"),
            dead: share("dead"),
          }
        : null,
      note: l.note || null,
    },
    include: true,
  };
  fs.writeFileSync(path.join(outDir, `${slug(a.handle)}.yaml`), yaml.dump(doc, { lineWidth: 120, noRefs: true }));
  n++;
}
console.log(`wrote ${n} archive files to ${outDir}`);
