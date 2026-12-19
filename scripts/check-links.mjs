// Link-health check: is each archive's homepage up, and do its record links still reach the records?
//
// For every archive (or the handles given), this:
//   1. loads the homepage and notes where it ends up,
//   2. takes a random sample of the archive's records from ARC and opens each record link, after the
//      rewrite rules in data/rewrites.yaml (the same links the site shows),
//   3. sorts each link into resolve / fixable_by_rule / generic_page / paywall / unverified / dead,
//   4. for archives with many dead links, tries likely fixes (https, the homepage's new host) on the
//      dead ones and reports any that work, as candidate rewrite rules,
//   5. rewrites the `health:` block in data/archives/<file>.yaml and writes reports/link-health.md.
//
// Usage: node scripts/check-links.mjs [--sample N] [--dry-run] [handle ...]
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { ROOT, loadArchives, loadConfig, loadRewrites, rewriteUrl, corporaApi, fetchPage } from "./lib.mjs";
import { healthSummary, LINK_LABELS } from "../src/shared.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const SAMPLE = Number(args[args.indexOf("--sample") + 1]) || (args.includes("--sample") ? 10 : 10);
const only = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--sample");
const config = loadConfig();
const rules = loadRewrites();
const today = new Date().toISOString().slice(0, 10);

// A challenge page instead of content. Judged from the title, or from a short page, because ordinary
// pages often carry a CAPTCHA on a comment or contact form.
const CHALLENGE = /just a moment|not a bot|verify(ing)? (that )?you are (a )?human|verifying your browser|are you a robot|attention required|security check|cf-challenge|captcha/i;
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || "";
const isBotCheck = (html) => CHALLENGE.test(titleOf(html)) || (html.length < 12000 && CHALLENGE.test(html));
const NOT_FOUND = /<title>[^<]*(not found|404|page missing|no such page|error)[^<]*<\/title>|page (you requested )?(could not|cannot) be found|requested (url|page) was not found/i;
const LOGIN = /\/(login|signin|sign-in|logon|auth|shibboleth|idp|sso|wayf)\b|[?&](returnurl|redirect_uri|target|noauth)=/i;

const pathOf = (u) => { try { return new URL(u).pathname.replace(/\/+$/, ""); } catch { return ""; } };
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };

// Open one link and say what a reader clicking it would get.
async function classifyLink(original, shown, homepage) {
  const res = await fetchPage(shown, { timeout: 25 });
  const head = res.body.slice(0, 20000);
  let kind;
  if (!res.status) kind = "dead";
  else if (res.status === 401 || res.status === 402 || LOGIN.test(res.url)) kind = "paywall";
  else if ([403, 429, 503].includes(res.status) || isBotCheck(head)) kind = "unverified";
  // a JavaScript app shell: the record (if any) only appears after scripts run, which curl can't confirm
  else if (/enable javascript to run this app|<noscript>[^<]*javascript[^<]*required/i.test(head) && res.body.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, "").trim().length < 1500) kind = "unverified";
  else if (res.status >= 300) kind = "dead"; // 3xx here means a redirect curl could not follow (a malformed Location)
  else if (NOT_FOUND.test(head)) kind = "dead";
  // a deep link that lands on the site's front page (or a bare root) shows nothing about the record
  else if (pathOf(shown) && (!pathOf(res.url) || (homepage && pathOf(res.url) === pathOf(homepage) && hostOf(res.url) === hostOf(homepage)))) kind = "generic_page";
  else kind = shown !== original ? "fixable_by_rule" : "resolve";
  return { url: original, shown, status: res.status || res.error, final: res.url, kind };
}

function homepageStatus(res) {
  if (!res.status) return "unreachable";
  if ([403, 429].includes(res.status) || isBotCheck(res.body.slice(0, 20000))) return "blocks bots (403/429)";
  if (res.status >= 400) return `error ${res.status}`;
  return "live";
}

// A random sample of the archive's records that have links.
async function sampleRecords(a, n) {
  const filter = { "t_archive.id": a.corpora_archive_id };
  const total = (await corporaApi({ ...filter, "page-size": 0 }, config)).meta.total;
  if (!total) return [];
  const pageSize = 100;
  const pages = Math.max(1, Math.floor(Math.min(total, config.corpora.window) / pageSize));
  const picked = new Map();
  for (let tries = 0; tries < 3 && picked.size < n; tries++) {
    const page = 1 + Math.floor(Math.random() * pages);
    const { records } = await corporaApi({ ...filter, "page-size": pageSize, page }, config);
    const withUrl = records.map((r) => ({ id: r.id, url: r.url || r.external_uri })).filter((r) => r.url);
    while (withUrl.length && picked.size < n) {
      const r = withUrl.splice(Math.floor(Math.random() * withUrl.length), 1)[0];
      picked.set(r.id, r);
    }
  }
  return [...picked.values()];
}

// Projects outside ARC whose records we harvest (see harvest.mjs): sample from the cached records instead.
const harvestedFile = (a) => {
  const f = path.join(ROOT, "cache", "records", `${a.file}.jsonl`);
  return a.harvest && fs.existsSync(f) ? f : null;
};
function sampleHarvested(a, n) {
  const all = fs.readFileSync(harvestedFile(a), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.url);
  const picked = [];
  while (all.length && picked.length < n) picked.push(all.splice(Math.floor(Math.random() * all.length), 1)[0]);
  return picked;
}

// For archives whose links are mostly dead, see whether a simple host or scheme change brings them back.
async function suggestFixes(a, deadLinks, homeFinal) {
  const out = [];
  const candidates = [];
  const newHost = homeFinal && hostOf(homeFinal);
  const oldHosts = [...new Set(deadLinks.map((l) => hostOf(l.shown)))];
  for (const old of oldHosts) {
    if (newHost && newHost !== old) candidates.push({ label: `${old} → ${newHost}`, fn: (u) => u.replace(/^https?:\/\/(www\.)?[^/]+/, new URL(homeFinal).origin) });
  }
  candidates.push({ label: "http → https", fn: (u) => u.replace(/^http:/, "https:") });
  for (const c of candidates) {
    const tests = deadLinks.slice(0, 4);
    let ok = 0;
    for (const l of tests) {
      const fixed = c.fn(l.shown);
      if (fixed === l.shown) continue;
      const r = await classifyLink(fixed, fixed, a.homepage);
      if (r.kind === "resolve") ok++;
    }
    if (tests.length && ok / tests.length >= 0.5) out.push({ fix: c.label, worked: `${ok} of ${tests.length}`, example: c.fn(tests[0].shown) });
  }
  return out;
}

async function checkArchive(a) {
  const result = { a, links: [], suggestions: [] };
  if (!a.homepage) result.homepage = "no url";
  else {
    const home = await fetchPage(a.homepage);
    result.homepage = homepageStatus(home);
    result.homeFinal = home.status ? home.url : null;
  }
  if (a.corpora_archive_id || harvestedFile(a)) {
    for (const r of a.corpora_archive_id ? await sampleRecords(a, SAMPLE) : sampleHarvested(a, SAMPLE)) {
      result.links.push(await classifyLink(r.url, rewriteUrl(r.url, a.handle, rules), a.homepage));
    }
  }
  const dead = result.links.filter((l) => l.kind === "dead");
  if (dead.length && dead.length >= result.links.length / 2) result.suggestions = await suggestFixes(a, dead, result.homeFinal);
  return result;
}

const KINDS = ["resolve", "likely_resolve", "fixable_by_rule", "paywall", "generic_page", "unverified", "dead"];
function newHealth(r, old) {
  const n = r.links.length;
  const pct = Object.fromEntries(KINDS.map((k) => [k, n ? Math.round((100 * r.links.filter((l) => l.kind === k).length) / n) : 0]));
  const health = { checked: today, homepage: r.homepage, record_links_sampled: n, record_links_pct: n ? pct : null, note: old?.note ?? null };
  // Some sites (e.g. those behind an Anubis or Cloudflare challenge) turn every automated request away, so their
  // links can only be confirmed by opening them in a browser. Such a check is recorded by hand as
  // health.browser_check; it stands in for the automated result while that result is mostly "unverified" and the
  // browser check is under a year old, so re-check those sites in a browser once a year.
  const b = old?.browser_check;
  if (b) {
    health.browser_check = b;
    const fresh = (Date.parse(today) - Date.parse(b.checked)) / 864e5 < 365;
    if (fresh && (!n || pct.unverified >= 50)) {
      health.record_links_sampled = b.sampled;
      health.record_links_pct = b.record_links_pct;
    }
  }
  return health;
}

// Replace the health: block in place, leaving the rest of the file (and its formatting) alone.
function writeHealth(a, health) {
  const file = path.join(ROOT, "data", "archives", `${a.file}.yaml`);
  const text = fs.readFileSync(file, "utf8");
  const block = yaml.dump({ health }, { lineWidth: -1, noRefs: true });
  const existing = /^health:(?: .*)?\n(?:[ \t].*\n|\n)*/m; // a block, or a one-line "health: null"
  const next = existing.test(text)
    ? text.replace(existing, block)
    : text.replace(/^include:/m, `${block}include:`);
  fs.writeFileSync(file, next);
}

const archives = loadArchives().filter((a) => a.include !== false && !a.no_automated_checks && (!only.length || only.includes(a.handle)));
console.log(`checking ${archives.length} archives, ${SAMPLE} record links each`);
const results = [];
const queue = [...archives];
let done = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const a = queue.shift();
    try {
      const r = await checkArchive(a);
      results.push(r);
      const counts = KINDS.map((k) => [k, r.links.filter((l) => l.kind === k).length]).filter(([, c]) => c).map(([k, c]) => `${k} ${c}`).join(", ");
      console.log(`${++done}/${archives.length} ${a.handle}: homepage ${r.homepage}; ${counts || "no links sampled"}`);
    } catch (e) {
      console.warn(`${++done}/${archives.length} ${a.handle}: check failed (${e.message}); health left as it was`);
    }
  }
}));

// Update files and build the report.
const changes = [], suggestions = [], deadHomes = [];
for (const r of results.sort((x, y) => x.a.name.localeCompare(y.a.name))) {
  const before = healthSummary(r.a);
  const health = newHealth(r, r.a.health);
  const after = healthSummary({ health });
  if (before.homepage !== after.homepage || before.links !== after.links) {
    changes.push(`| [${r.a.name}](../data/archives/${r.a.file}.yaml) | ${before.homepage} → ${after.homepage} | ${LINK_LABELS[before.links]} → ${LINK_LABELS[after.links]} |`);
  }
  if (after.homepage !== "live" && r.a.homepage) deadHomes.push(`- ${r.a.name}: ${after.homepage} (${r.a.homepage})`);
  for (const s of r.suggestions) suggestions.push(`- **${r.a.name}** (\`${r.a.handle}\`): ${s.fix} fixed ${s.worked} dead links, e.g. ${s.example}`);
  if (!DRY) writeHealth(r.a, health);
}
const totals = Object.fromEntries(KINDS.map((k) => [k, results.reduce((s, r) => s + r.links.filter((l) => l.kind === k).length, 0)]));
const sampled = Object.values(totals).reduce((s, x) => s + x, 0);
const report = `# Link health, ${today}

Checked ${results.length} archives and ${sampled} sampled record links (${SAMPLE} per archive, with the rewrite rules applied).

| Result | Links | Share |
|---|---:|---:|
${KINDS.filter((k) => totals[k]).map((k) => `| ${k.replace(/_/g, " ")} | ${totals[k]} | ${Math.round((100 * totals[k]) / (sampled || 1))}% |`).join("\n")}

## Status changes since the last check

${changes.length ? `| Archive | Homepage | Record links |\n|---|---|---|\n${changes.join("\n")}` : "None."}

## Possible rewrite rules

Fixes that brought back at least half of the dead links tested. Check one in a browser before adding a rule to \`data/rewrites.yaml\`.

${suggestions.length ? suggestions.join("\n") : "None found."}

## Homepages that did not load

${deadHomes.length ? deadHomes.join("\n") : "None."}

Small samples move around from check to check, so a single change from "Links work" to "Some links work" is not by itself a sign of trouble.
`;
fs.mkdirSync(path.join(ROOT, "cache"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "cache", only.length ? "link-check-partial.json" : "link-check.json"), JSON.stringify(results.map((r) => ({
  handle: r.a.handle, homepage: r.homepage, home_final: r.homeFinal, links: r.links, suggestions: r.suggestions,
})), null, 1));
// Only a full run replaces the committed report; checking a few handles writes cache/link-health-partial.md.
const reportFile = only.length ? path.join(ROOT, "cache", "link-health-partial.md") : path.join(ROOT, "reports", "link-health.md");
fs.mkdirSync(path.dirname(reportFile), { recursive: true });
fs.writeFileSync(reportFile, report);
console.log(`\n${changes.length} status changes, ${suggestions.length} suggested fixes; report in ${path.relative(ROOT, reportFile)}${DRY ? " (dry run: archive files unchanged)" : ""}`);
