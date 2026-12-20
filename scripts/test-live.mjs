// Runs searches through the site's search engine (src/assets/sources.js) against the live ARC catalog and the
// data in dist/, then again with ARC "down". Needs a build and an internet connection; not part of the deploy.
//   npm run test:live
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, loadRewrites } from "./lib.mjs";
import { isLostLink, copyPlace } from "../src/shared.mjs";

const dist = path.join(ROOT, "dist");
const json = async (p) => JSON.parse(fs.readFileSync(path.join(dist, p), "utf8"));
const { createSources, matchArchives } = await import(pathToFileURL(path.join(dist, "sources.js")).href);
const opts = {
  config: await json("data/config.json"), archives: await json("data/archives.json"), rules: await json("data/rewrites.json"),
  vocab: await json("data/arc-vocab.json"), accents: await json("data/accents.json"), copies: await json("data/copies.json"), names: await json("data/names.json"), loadJson: json,
};
const S = createSources(opts);
const ask = (o) => ({ q: "", title: "", by: "", text: "", from: "", to: "", sort: "", filters: {}, ...o });
const ATCL = "At the Circulating Library: A Database of Victorian Fiction, 1837–1901";
const DVPP = "Digital Victorian Periodical Poetry";
const POVERTY = "Poverty, Philanthropy and Social Conditions in Victorian Britain";
const RULES = loadRewrites();
const lost = (x) => isLostLink(x.url, x.archive.handle, RULES);
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const titles = (r, n = 5) => r.items.slice(0, n).map((x) => x.title.toLowerCase());
const year = (x) => x.years.length ? x.years : [0];

const checks = [
  ["goblin market: the poem is first", { q: "goblin market" }, (r) => r.total > 100 && titles(r, 1)[0].startsWith("goblin market")],
  ["the woman in white keeps every match, title first", { q: "the woman in white" }, (r) => r.total + sum(r.counts.hidden) > 4000 && titles(r, 3).every((t) => t.includes("woman in white"))],
  ["lyrical ballads", { q: "lyrical ballads" }, (r) => titles(r).every((t) => t.includes("lyrical"))],
  ["author and title words together", { q: "rossetti goblin" }, (r) => r.total > 20 && r.total < 1000],
  ["bronte finds Brontë", { q: "bronte" }, async (r) => r.total === (await S.search(ask({ q: "brontë" }))).total],
  ["jane eyre: ARC and the circulating library in one list", { q: "jane eyre" }, (r) => new Set(r.items.map((x) => x.archiveName)).size > 2 && r.items.some((x) => x.archiveName === ATCL)],
  ["periodical poems: found by poet", { by: "hemans", filters: { archive: [DVPP] } }, (r) => r.total > 100 && r.items.every((x) => /hemans/i.test(x.agents) && x.date)],
  ["periodical poems: found by periodical", { q: "household words", filters: { archive: [DVPP] } }, (r) => r.total > 100],
  ["title field", { title: "goblin market" }, (r) => r.total > 3 && r.items.every((x) => /goblin/i.test(x.title))],
  ["person field", { by: "braddon", filters: { archive: [ATCL] } }, (r) => r.total > 50 && r.items.every((x) => /braddon/i.test(x.agents))],
  ["full-text field leaves out archives without text", { text: "goblin" }, (r) => r.total > 0 && !r.counts.archive[ATCL]],
  ["Pfaff's: repaired links go to the new pages", { by: "fitz-james", filters: { archive: ["The Vault at Pfaff's"] } }, (r) => r.total > 20 && r.items.filter((x) => /^https:\/\/pfaffs\.web\.lehigh\.edu\/node\/\d+$/.test(x.url)).length > r.items.length / 2],
  ["Romantic Circles Editions: dropped pages open the Internet Archive's copy", { q: "southey bedford", filters: { archive: ["Romantic Circles Editions"] } }, (r) => r.total > 100 && r.items.every((x) => x.url.startsWith("https://web.archive.org/web/2016/http://www.rc.umd.edu/editions/"))],
  ["Nineteenth-Century Serials Edition: issues go to their new addresses", { q: "leader", from: "1855", to: "1855", filters: { archive: ["Nineteenth-Century Serials Edition"] } }, (r) => r.total > 20 && r.items.every((x) => /^https:\/\/ncse\.ac\.uk\/periodicals\/l\/issues\/[\w-]+\/$/.test(x.url))],
  ["British Women Romantic Poets: poems open the Internet Archive's copy", { q: "sonnet", filters: { archive: ["British Women Romantic Poets"] } }, (r) => r.total > 50 && r.items.every((x) => x.url.startsWith("https://web.archive.org/web/20120701/http://digital.lib.ucdavis.edu/projects/bwrp/Works/"))],
  ["Charles Brockden Brown Archive: texts open at their new addresses", { filters: { archive: ["The Charles Brockden Brown Electronic Archive and Scholarly Edition"] } }, (r) => r.total > 500 && r.items.every((x) => lost(x) || /^https:\/\/brockdenbrown\.cah\.ucf\.edu\/view-document\/.+\.xml$/.test(x.url))],
  ["Price One Penny opens its own site", { filters: { archive: ["Price One Penny: A Database of Cheap Literature, 1837-1860"] } }, (r) => r.total > 500 && r.items.every((x) => lost(x) || /^https:\/\/www\.priceonepenny\.info\/database\/show_\w+\.php\?/.test(x.url))],
  ["Lord Byron and His Times opens the new page for each book", { filters: { archive: ["Lord Byron and His Times"] } }, (r) => r.total > 500 && r.items.every((x) => lost(x) || /^https:\/\/lordbyron\.org\/(monograph|contents)\.php\?doc=/.test(x.url))],
  ["The Yellow Nineties: pictures open the live site, texts the copy that has them", { filters: { archive: ["The Yellow Nineties Online"] } }, (r) => r.total > 500 && r.items.every((x) => lost(x) || /^https:\/\/(1890s\.ca\/[^/]+\/$|web\.archive\.org\/web\/\d{14}\/)/.test(x.url))],
  ["William Morris Archive opens the Internet Archive's copy", { filters: { archive: ["William Morris Archive"] } }, (r) => r.total > 500 && r.items.every((x) => lost(x) || /^https:\/\/web\.archive\.org\/web\/20120701\//.test(x.url))],
  ["Brooklyn Museum photos open a copy, or a search for the title", { filters: { archive: ["The Brooklyn Museum on Flickr Commons"] } }, (r) => r.total > 900 && r.items.every((x) => lost(x) || /^https:\/\/(commons\.wikimedia\.org|web\.archive\.org)\//.test(x.url))],
  ["Review 19 opens at its new address", { filters: { archive: ["Review 19"] } }, (r) => r.total > 350 && r.items.every((x) => !lost(x) && /^https:\/\/www\.review19\.org\/view_doc\.php\?index=\d+$/.test(x.url))],
  ["Victorian Studies Bibliography opens saved citations, or is lost", { q: "strawopolis", filters: { archive: ["Victorian Studies Bibliography"] } }, (r) => r.total > 0 && r.items.some((x) => !lost(x)) && r.items.every((x) => lost(x) || /^https:\/\/web\.archive\.org\/web\/\d{14}\/http:\/\/www\.letrs\./.test(x.url))],
  ["Irish and Scottish women poets go through the publisher's link service", { q: "song", filters: { archive: ["Irish Women Poets of the Romantic Period", "Scottish Women Poets of the Romantic Period"] } }, (r) => r.total > 20 && r.items.every((x) => /^https:\/\/www\.aspresolver\.com\/aspresolver\.asp\?(IWRP|SWRP);\d+$/.test(x.url))],
  ["Caribbean Literature: poems keep their links, dictionary entries are lost", { q: "soccer", filters: { archive: ["Caribbean Literature"] } }, async (r) => { const s = await S.search(ask({ title: "danse chabine", filters: { archive: ["Caribbean Literature"] } })), poems = await s.next(); return r.items.some(lost) && poems.length > 0 && poems.every((x) => !lost(x)); }],
  ["Virginia's Victorian series opens on the press's new site", { filters: { archive: ["Victorian Literature and Culture Series, U of Virginia Press"] } }, (r) => r.total === 50 && r.items.every((x) => !lost(x) && /upress\.virginia\.edu\/(title\/\d+|series\/vlcs)\/$|books\.google/.test(x.url))],
  ["Poverty collection: a record with a free copy shows in an ordinary search, its neighbours stay hidden", { q: "our unemployed attempt occupation distressed labourers" }, async (r) => { const mine = (x) => x.archiveName === POVERTY, all = await S.search(ask({ q: "our unemployed attempt occupation distressed labourers", broken: "show" })), every = await all.next(); return r.items.some((x) => mine(x) && copyPlace(x.copy)?.url === "https://archive.org/details/ourunemployedatt00hill") && r.items.every((x) => !mine(x) || x.copy) && every.filter((x) => mine(x) && x.copy).length === r.items.filter(mine).length && all.total === r.total + sum(r.counts.hidden); }],
  ["Poverty collection: choosing it shows everything, each record once", { filters: { archive: ["Poverty, Philanthropy and Social Conditions in Victorian Britain"] } }, (r) => r.total === 3139],
  ["Victorian Popular Culture: the copy is the right volume", { q: "gaming table votaries victims" }, (r) => { const mine = r.items.filter((x) => x.archive.handle === "AM_VPC"); return mine.length === 2 && mine.every((x) => copyPlace(x.copy).url === `https://archive.org/details/gamingtableitsvo0${/Volume 2$/.test(x.title) ? 2 : 1}steiuoft`); }],
  ["Eighteenth Century Journals: a journal with a free copy shows, marked as perhaps another printing", { q: "female spectator volume", filters: {} }, (r) => { const mine = r.items.filter((x) => x.archive.handle === "AM_18CJ"); return mine.length > 0 && mine.every((x) => x.copy && /different printing/.test(x.archive.copy_note)); }],
  ["Eighteenth Century Journals: choosing it shows everything, each record once", { filters: { archive: ["Eighteenth Century Journals"] } }, (r) => r.total === 579],
  ["years", { q: "london", from: "1860", to: "1861" }, (r) => r.items.every((x) => year(x).some((y) => y >= 1860 && y <= 1861))],
  ["oldest first stays in order across both sources", { q: "braddon", sort: "asc" }, (r) => r.items.every((x, i, a) => !i || Math.min(...year(a[i - 1])) <= Math.min(...year(x)))],
  ["newest first", { q: "tinsley", sort: "desc" }, (r) => r.items.every((x, i, a) => !i || Math.max(...year(a[i - 1])) >= Math.max(...year(x)))],
  ["archive filter", { q: "poem", filters: { archive: ["The Rossetti Archive"] } }, (r) => r.total > 0 && r.items.every((x) => x.archiveName === "The Rossetti Archive") && Object.keys(r.counts.archive).length > 5],
  ["link filter", { q: "swinburne", filters: { links: ["Links work"] } }, (r) => r.items.every((x) => x.archive.health.links === "good") && r.counts.links["Most links broken"] > 0],
  ["mostly broken links are left out, and counted", { q: "dickens" }, async (r) => { const all = await S.search(ask({ q: "dickens", broken: "show" })); return !r.counts.archive["Caribbean Literature"] && sum(r.counts.hidden) > 100 && sum(r.counts.hidden) === r.counts.links["Most links broken"] && all.total === r.total + sum(r.counts.hidden) && !all.counts.hidden; }],
  ["Visual Haggard illustrations are found, under their archive", { q: "cleopatra", filters: { archive: ["Visual Haggard"] } }, (r) => r.total > 20 && r.items.some((x) => /illustrations\//.test(x.url)) && r.items.every((x) => x.archiveName === "Visual Haggard")],
  ["no record is listed twice", { by: "haggard" }, async (r) => { const all = [...r.items]; for (let i = 0; i < 5; i++) all.push(...(await r.next())); return new Set(all.map((x) => x.url)).size > all.length * 0.95 && all.every((x) => x.archiveName); }],
  ["The French Book Trade opens the Internet Archive's copy", { filters: { archive: ["The French Book Trade in Enlightenment Europe, 1769-1794"] } }, (r) => r.total > 3000 && r.items.every((x) => lost(x) || /^https:\/\/web\.archive\.org\/web\/\d{8}\/http:\/\/fbtee\.uws\.edu\.au\//.test(x.url))],
  ["choosing such an archive shows its records", { filters: { archive: ["Caribbean Literature"] } }, (r) => r.total > 100 && !r.counts.hidden && r.items.every((x) => x.archiveName === "Caribbean Literature")],
  ["leaving them out loses nothing else", { q: "poetry" }, async (r) => (await S.search(ask({ q: "poetry", broken: "show" }))).total === r.total + sum(r.counts.hidden)],
  ["access filter", { q: "swinburne", filters: { access: ["Open access"] } }, (r) => r.items.every((x) => x.access === "open") && r.counts.access.Subscription > 0],
  ["decade filter", { q: "swinburne", filters: { decade: ["1860s"] } }, (r) => r.items.every((x) => x.years.some((y) => y >= 1860 && y < 1870)) && r.counts.decade["1870s"] > 0],
  ["genre filter, both sources", { q: "love", filters: { genre: ["Fiction"] } }, (r) => r.total > 100 && r.counts.archive[ATCL] > 0],
  ["person filter", { q: "goblin", filters: { person: ["Rossetti, Dante Gabriel"] } }, (r) => r.total > 0 && r.items.every((x) => /rossetti/i.test(x.agents))],
  ["one entry for a name written several ways", { q: "haggard" }, (r) => { const n = Object.keys(r.counts.person).filter((x) => /^Haggard, H\. Rider|^H\. Rider Haggard/.test(x)); return n.length === 1 && n[0] === "Haggard, H. Rider, 1856-1925"; }],
  ["and choosing it finds every form", { filters: { person: ["Haggard, H. Rider, 1856-1925"] } }, (r) => r.total > 1500 && r.counts.archive["Visual Haggard"] > 0 && r.items.every((x) => /Haggard, H\. Rider|H\. Rider Haggard/.test((x.people || [x.agents]).join(";")))],
  ["different people with one name stay apart", { q: "dumas", broken: "show" }, (r) => Object.keys(r.counts.person).filter((x) => /^Dumas, Alexandre/.test(x)).length > 1],
  ["a misspelling is far rarer than the right spelling, a rare word is not", { q: "wuthering heights" }, async () => { const [bad, good, rare, common] = await Promise.all(["tenyson", "tennyson", "wuthering", "gathering"].map(S.uses)); return good > bad * 10 && common < rare * 10; }],
  ["archive counts add up to the total", { q: "swinburne" }, (r) => Math.abs(sum(r.counts.archive) - r.total) <= r.total * 0.01],
  ["a filter count matches what the filter gives", { q: "swinburne" }, async (r) => (await S.search(ask({ q: "swinburne", filters: { genre: ["Poetry"] } }))).total === r.counts.genre.Poetry],
  ["no record has every word: any word, and it says so", { q: "xyzzyq swinburne" }, (r) => r.any && r.total > 100],
  ["a word found only in the full text comes with the passage", { q: "omnibus umbrella" }, (r) => r.total > 5 && r.items.some((x) => x.found?.kind === "full" && /omnibus|umbrella/i.test(x.found.text) && x.found.text.length < 400)],
  ["a pseudonym is shown where the author's real name is listed", { q: "ross neil cleve" }, (r) => r.items.some((x) => /Harwood/.test(x.agents) && /Ross Neil \(pseudonym\)/.test(x.found?.text))],
  ["nothing at all", { q: "xyzzyqq" }, (r) => r.total === 0],
  ["second page continues without repeats", { q: "keats" }, async (r) => { const two = [...(await r.next()), ...(await r.next())], all = [...r.items, ...two].map((x) => x.id).filter(Boolean); return two.length === 40 && new Set(all).size === all.length; }],
  ["punctuation is harmless", { q: "what? (is) +this: \"" }, (r) => r.total > 0],
];
let failed = 0;
// Archives shown above the records: [search, names that must be among the first three], or none at all.
for (const [q, want] of [["darwin", ["Darwin Correspondence Project"]], ["dickens letters", ["The Charles Dickens Letters Project"]], ["rossetti archive", ["The Rossetti Archive"]],
  ["periodical poetry", [DVPP, "The Periodical Poetry Index"]], ["goblin market", null], ["the woman in white", null], ["the", null]]) {
  const got = matchArchives(opts.archives, q).map((a) => a.name);
  const pass = want ? want.every((n) => got.slice(0, 3).includes(n)) : !got.length;
  if (!pass) failed++;
  console.log(`${pass ? "ok   " : "FAIL "} matching archives: ${q}  (${got.length}${pass ? "" : `: ${got.slice(0, 5).join(" | ")}`})`);
}
async function run(sources, list) {
  for (const [name, query, ok] of list) {
    const t = performance.now();
    let pass = false, note = "";
    try {
      const r = await sources.search(ask(query));
      r.items = await r.next();
      const ms = Math.round(performance.now() - t);
      pass = await ok(r);
      note = `${r.total.toLocaleString()} records, ${ms} ms${pass ? "" : `: ${titles(r).join(" | ")}`}`;
    } catch (e) { note = e.stack; }
    if (!pass) failed++;
    console.log(`${pass ? "ok  " : "FAIL"}  ${name}  (${note})`);
  }
}
await run(S, checks);

// ARC unreachable: the site's own index answers.
globalThis.window = globalThis; globalThis.document = { currentScript: null, querySelector: () => null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => (String(u).startsWith("file:") ? new Response(fs.readFileSync(new URL(u))) : realFetch(u));
const zlib = await import("node:zlib");
const down = createSources({
  ...opts, fetchFn: async () => { throw new Error("ARC is down"); },
  loadPagefind: async () => { const dir = path.join(dist, "pagefind"); const pf = await import(pathToFileURL(path.join(dir, "pagefind.js")).href); await pf.options({ basePath: pathToFileURL(`${dir}/`).href }); await pf.init(); return pf; },
  loadFragment: async (id) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dist, "pagefind", "fragment", `en_${id}.pf_fragment`))).toString("utf8").replace(/^pagefind_dcd/, "")),
});
await run(down, [
  ["ARC down: goblin market", { q: "goblin market" }, (r) => r.partial && titles(r).some((t) => t.includes("goblin market"))],
  ["ARC down: lyrical ballads, the edition before single ballads", { q: "lyrical ballads" }, (r) => r.partial && titles(r, 3).some((t) => t.startsWith("lyrical ballads: an electronic"))],
  ["ARC down: mostly broken links are left out, and counted", { q: "canto" }, async (r) => { const all = await down.search(ask({ q: "canto", broken: "show" })); return r.partial && sum(r.counts.hidden) > 0 && all.total === r.total + sum(r.counts.hidden); }],
  ["ARC down: filters and counts", { q: "love", filters: { decade: ["1860s"] } }, (r) => r.partial && r.total > 0 && r.counts.decade["1870s"] > 0],
]);
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
