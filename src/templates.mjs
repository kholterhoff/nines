// HTML templates for the static pages. Plain template literals; everything dynamic is escaped.
import { archiveLabels, esc, LABELS, searchTemplate } from "./shared.mjs";

const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));

function layout(ctx, { title, body, active, scripts = [], head = "" }) {
  const b = ctx.base;
  const nav = [["", "Search"], ["archives/", "Archives"], ["about/", "About"]]
    .map(([href, label]) => `<a href="${b}${href}"${active === label ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#4a1c0c" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#3a160a" media="(prefers-color-scheme: dark)">
<title>${esc(title ? `${title} · ${ctx.site.title}` : `${ctx.site.title}: ${ctx.site.subtitle}`)}</title>
<meta name="description" content="${esc(ctx.site.tagline)}">
<link rel="stylesheet" href="${b}style.css?v=${ctx.version("style.css")}">
${head}</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <a class="brand" href="${b}"><span class="brand-mark">NINES</span><span class="brand-sub">${esc(ctx.site.subtitle)}</span></a>
  <nav class="site-nav" aria-label="Site">${nav}</nav>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <p>Records link to the archives that hold them. For sources and credits, see <a href="${b}about/">About</a>.</p>
</footer>
${scripts.map((s) => `<script type="module" src="${b}${s}"></script>`).join("\n")}
</body>
</html>`;
}

export function searchPage(ctx) {
  const elsewhere = ctx.archives.length - ctx.searchable;
  const body = `
<section class="hero">
  <h1>${esc(ctx.site.tagline)}</h1>
  <form id="search-form" role="search">
    <div class="search-form">
      <label class="visually-hidden" for="q">Search</label>
      <input id="q" name="q" type="search" autocomplete="off" placeholder="Search titles, people, subjects…" autofocus>
      <button type="submit">Search</button>
    </div>
    <p class="hero-note">Searches the ${ctx.searchable} archives that share their records, with links to search the other ${elsewhere} on their own sites.</p>
    <details class="advanced" id="more-options">
      <summary>More options</summary>
      <div class="adv-grid">
        <label>Title words <input name="title" type="search" placeholder='e.g. "blessed damozel"'></label>
        <label>Person <input name="by" type="search" list="known-names" autocomplete="off" placeholder="e.g. christina rossetti"></label><datalist id="known-names"></datalist>
        <label>Words in the full text <input name="text" type="search" placeholder="where an archive supplies it"></label>
        <fieldset class="years"><legend class="visually-hidden">Years</legend>
          <label>From year <input name="from" type="number" min="400" max="2100" inputmode="numeric" placeholder="1837"></label>
          <label>To year <input name="to" type="number" min="400" max="2100" inputmode="numeric" placeholder="1901"></label></fieldset>
        <label>Genre <select name="genre"><option value="">Any genre</option></select></label>
        <label>Type <select name="type"><option value="">Any type</option></select></label>
        <label>Archive <select name="archive"><option value="">All ${ctx.searchable} archives</option></select></label>
        <label class="check"><input name="open" type="checkbox" value="1"> Open access only</label>
        <div class="adv-actions"><button type="submit">Search</button> <button type="button" class="link" id="clear-form">Clear everything</button></div>
      </div>
      <p class="small">Every word must match. Put a phrase in quotes, and end a word with * to match its beginning (<code>sonnet*</code>).
      In the main box, <code>author:rossetti</code> and <code>title:"blessed damozel"</code> search those fields.</p>
    </details>
  </form>
</section>

<section id="results" aria-label="Search results" hidden>
  <h2 class="visually-hidden">Results</h2>
  <div class="chips" id="chips"></div>
  <div class="results-layout">
    <section class="facets" id="facets" aria-label="Filter results"></section>
    <div>
      <div class="results-head"><p id="summary" aria-live="polite" tabindex="-1"></p>
        <label class="sort">Sort <select id="sort"><option value="">Relevance</option><option value="asc">Oldest first</option><option value="desc">Newest first</option></select></label>
      </div>
      <p class="suggest" id="suggest" role="status"></p>
      <div class="notice" id="notice" role="status" hidden></div>
      <p class="small hidden-records" id="hidden-records" hidden><span id="hidden-text"></span> <button type="button" class="link" id="hidden-toggle"></button></p>
      <section class="matches" id="matches" aria-labelledby="matches-head" hidden>
        <h3 id="matches-head">Matching archives</h3>
        <ul id="matches-list"></ul>
        <button type="button" class="link" id="matches-more" hidden></button>
      </section>
      <ol class="results" id="list"></ol>
      <button class="more" id="more" type="button" hidden>Show more</button>
      <p class="small" id="save-cites" hidden><span id="save-count"></span> <button type="button" class="link" data-cite="ris">RIS</button> (Zotero, EndNote) · <button type="button" class="link" data-cite="bib">BibTeX</button></p>
      <section class="elsewhere" id="elsewhere" hidden>
        <h2>Also search these archives</h2>
        <p class="panel-note">Their records aren't in the results above. Each link runs your search on the archive's own site, or as a web
        search limited to it.</p>
        <ul class="launcher" id="elsewhere-list"></ul>
      </section>
    </div>
  </div>
</section>`;
  // Everything the search needs is asked for at once. The fingerprints (?v=) keep scripts and data from different versions
  // of the site from being mixed.
  const { files, early, arc } = ctx.load, v = (f) => `${ctx.base}${f}?v=${files[f]}`, modules = Object.keys(files).filter((f) => !f.startsWith("data/"));
  const data = Object.fromEntries(Object.entries(files).filter(([f]) => f.startsWith("data/")));
  const json = (x) => JSON.stringify(x).replace(/</g, "\\u003c");
  const head = `<script type="importmap">${json({ imports: Object.fromEntries(modules.map((f) => [ctx.base + f, v(f)])) })}</script>
<link rel="preconnect" href="${esc(arc)}" crossorigin>
<script>${early.replace("BASE, FILES", () => `${json(ctx.base)}, ${json(data)}`)}</script>
${modules.map((f) => `<link rel="modulepreload" href="${v(f)}">`).join("\n")}
`;
  return layout(ctx, { body, active: "Search", scripts: [`search.js?v=${files["search.js"]}`], head });
}

// Small pictures beside the labels, drawn once per page and reused.
const ICONS = {
  check: '<circle cx="8" cy="8" r="6.5"/><path d="m5 8.2 2.1 2.1L11 6"/>',
  warn: '<path d="M8 1.8 14.6 13.6H1.4Z"/><path d="M8 6.2v3.4M8 11.4v.4"/>',
  cross: '<circle cx="8" cy="8" r="6.5"/><path d="m5.7 5.7 4.6 4.6m0-4.6-4.6 4.6"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.2"/><path d="M5.2 7V4.8a2.8 2.8 0 0 1 5.6 0V7"/>',
  unlock: '<rect x="3" y="7" width="10" height="7" rx="1.2"/><path d="M5.2 7V4.3a2.8 2.8 0 0 1 5.4-1"/>',
  search: '<circle cx="7" cy="7" r="4.7"/><path d="m10.6 10.6 3.6 3.6"/>',
};
const iconSheet = () => `<svg class="icon-sheet" aria-hidden="true">${Object.entries(ICONS).map(([k, d]) => `<symbol id="i-${k}" viewBox="0 0 16 16">${d}</symbol>`).join("")}</svg>`;
const icon = (l) => `<svg class="icon tone-${l.tone}" aria-hidden="true"><use href="#i-${l.icon}"/></svg>`;
// The facts about an archive, always in the same order. The key on the Archives page explains them.
const labelList = (a) => {
  const mine = archiveLabels(a);
  return `<ul class="labels">${Object.entries(mine).filter(([, v]) => v).map(([kind, v]) => {
    const l = LABELS[kind][v];
    return `<li>${icon(l)}${esc(l.text)}</li>`;
  }).join("")}</ul>`;
};
// "Visit eapoe.org": the project's own site.
const siteLink = (a) => {
  const copy = /^https?:\/\/web\.archive\.org\//.test(a.homepage), gone = ["unreachable", "error"].includes(a.health.homepage) && !copy;
  const text = copy ? "Visit the Internet Archive’s copy" : `Visit ${new URL(a.homepage).hostname.replace(/^www\./, "")}`;
  return `<p class="visit"><a class="ext" href="${esc(a.homepage)}" aria-label="${esc(`${text}: ${a.name}`)}">${esc(text)}</a>${gone ? ' <span class="small">Not responding when last checked</span>' : ""}</p>`;
};

export function directoryPage(ctx) {
  const cats = [...new Set(ctx.archives.map((a) => a.category))].sort();
  const counts = { access: {}, links: {}, search: {} };
  for (const a of ctx.archives) for (const [kind, v] of Object.entries(archiveLabels(a))) if (v) counts[kind][v] = (counts[kind][v] || 0) + 1;
  const rows = ctx.archives
    .map((a) => { const mine = archiveLabels(a); return `<li class="archive-card" data-name="${esc(`${a.name} ${a.description || ""}`.toLowerCase())}" data-category="${esc(a.category)}"
      data-access="${mine.access || ""}" data-links="${mine.links || ""}" data-search="${mine.search}">
  <h2><a href="${ctx.base}archives/${esc(a.file)}/">${esc(a.name)}</a></h2>
  ${a.homepage ? siteLink(a) : ""}
  <p class="meta">${esc(a.collection || a.category)}${a.years ? ` · ${[...new Set(a.years)].join("–")}` : ""}${a.records != null ? ` · ${fmt(a.records)} ${a.records === 1 ? "record" : "records"}` : ""}</p>
  ${a.description ? `<p class="desc">${esc(a.description)}</p>` : ""}
  ${labelList(a)}
</li>`; })
    .join("\n");
  // Only the labels in use are listed, so the key always matches the cards.
  const group = (kind, title) => `<div class="key-group" role="group" aria-label="${esc(title)}">
    <h3>${esc(title)}</h3>
    <ul>${Object.entries(LABELS[kind]).filter(([v]) => counts[kind][v]).map(([v, l]) => `<li><button type="button" class="key-label" data-kind="${kind}" data-value="${v}" aria-pressed="false" aria-describedby="key-${kind}-${v}">${icon(l)}${esc(l.text)} <span class="n">${counts[kind][v]}</span></button>
      <p id="key-${kind}-${v}">${esc(l.about)}</p></li>`).join("\n")}</ul>
  </div>`;
  const unrecorded = ctx.archives.length - Object.values(counts.access).reduce((x, y) => x + y, 0);
  const locked = ctx.archives.filter((a) => a.health.links === "subscription").length;
  const body = `
${iconSheet()}
<section class="page-head">
  <h1>Archives</h1>
  <p>${ctx.archives.length} archives. ${ctx.searchable} can be searched together <a href="${ctx.base}">here on NINES</a>; the other ${ctx.archives.length - ctx.searchable} are searched on their own sites.</p>
</section>
<details class="key" id="key" open>
  <summary>What the labels mean</summary>
  <p class="key-note">Choose a label to show only those archives. <span class="tone-good">Green</span> means open or working, <span class="tone-limited">amber</span> means
  limited, and <span class="tone-bad">red</span> means mostly broken.</p>
  <div class="key-groups">
${group("access", "Can I read it?")}
${group("links", "Do its links work?")}
${group("search", "Where do I search it?")}
  </div>
  ${unrecorded ? `<p class="key-note">${unrecorded} archives have neither a reading nor a links label. They share no records with NINES, so neither has been checked.</p>` : ""}
  ${locked ? `<p class="key-note">${locked} more have no links label because the links tested stopped at a login page.</p>` : ""}
</details>
<form class="filters" id="dir-filters">
  <input type="search" id="dir-q" placeholder="Filter by name or subject" aria-label="Filter archives by name or description">
  <select id="dir-cat" aria-label="Category"><option value="">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
  <span id="dir-count" aria-live="polite"></span>
  <button type="button" class="link" id="dir-clear" hidden>Clear filters</button>
</form>
<ul class="archive-list" id="archive-list">
${rows}
</ul>`;
  return layout(ctx, { title: "Archives", body, active: "Archives", scripts: [`directory.js?v=${ctx.version("directory.js")}`] });
}

export function archivePage(ctx, a, indexedCount) {
  const s = a.stats || {};
  const p = a.health?.record_links_pct;
  const bar = p
    ? `<div class="healthbar" role="img" aria-label="Sampled record links">${[
        ["resolve", "reach the record"], ["likely_resolve", "probably reach it"], ["fixable_by_rule", "fixed by a URL rule"],
        ["paywall", "behind a subscription login"], ["generic_page", "land on a general page"], ["unverified", "unverified"], ["dead", "broken"],
      ].filter(([k]) => p[k]).map(([k, label]) => `<span class="seg seg-${k}" style="flex:${p[k]}" title="${p[k]}% ${label}"></span>`).join("")}</div>
      <ul class="legend">${Object.entries(p).filter(([, v]) => v).map(([k, v]) => `<li><span class="dot seg-${k}"></span>${v}% ${esc({ resolve: "reach the record", likely_resolve: "probably reach it", fixable_by_rule: "fixed by a URL rule", paywall: "subscription login", generic_page: "general page", unverified: "unverified", dead: "broken" }[k])}</li>`).join("")}</ul>
      <p class="small">${a.health.browser_check && JSON.stringify(a.health.record_links_pct) === JSON.stringify(a.health.browser_check.record_links_pct)
        ? `Based on ${a.health.record_links_sampled} link${a.health.record_links_sampled === 1 ? "" : "s"} opened in a browser on ${esc(a.health.browser_check.checked)}; the site turns away
          automated checks.${a.health.browser_check.note ? ` ${esc(a.health.browser_check.note)}` : ""}`
        : `Based on ${a.health.record_links_sampled} sampled link${a.health.record_links_sampled === 1 ? "" : "s"}, checked ${esc(a.health.checked)}.`}${a.health.note ? ` ${esc(a.health.note)}.` : ""}</p>`
    : !a.corpora_archive_id
    ? `<p>This project isn't in ARC's catalog, so there are no record links to test. Its homepage was ${a.health?.homepage === "live" ? "online" : String(a.health?.homepage).startsWith("blocks bots") ? "online but refused the automated check" : `not responding (${esc(a.health?.homepage || "unchecked")})`} when checked${a.health?.checked ? ` on ${esc(a.health.checked)}` : ""}.</p>`
    : "<p>Record links have not been checked yet.</p>";
  const searchAction = a.core || a.corpora_archive_id
    ? `<form class="search-form compact" action="${ctx.base}" method="get">
        <input type="hidden" name="archive" value="${esc(a.name)}">
        <input name="q" type="search" placeholder="Search ${esc(a.name)}" aria-label="Search this archive's records">
        <button type="submit">Search records</button></form>`
    : (searchTemplate(a) ? `<form class="search-form compact" data-search-template="${esc(searchTemplate(a))}" action="${esc(a.homepage)}" method="get">
        <input name="q" type="search" placeholder="Search ${esc(a.name)}" aria-label="Search this project's own site">
        <button type="submit">${a.search_url ? "Search the site" : "Search the site (web search)"}</button></form>
      <script>document.querySelector("[data-search-template]").addEventListener("submit", (e) => { e.preventDefault();
        location.href = e.target.dataset.searchTemplate.replace("{q}", encodeURIComponent(e.target.q.value.trim())); });</script>` : "");
  const own = a.search_url
    ? `<p><a href="${esc(a.search_url.replace(/[?&][^?&]*\{q\}.*$/, ""))}">Use the archive's own search →</a></p>` : "";
  const body = `
${iconSheet()}
<nav class="crumbs" aria-label="Breadcrumb"><a href="${ctx.base}archives/">Archives</a> / ${esc(a.category)}</nav>
<section class="page-head">
  <h1>${esc(a.name)}</h1>
  ${a.description ? `<p class="lede">${esc(a.description)}</p>` : ""}
  ${a.homepage ? `<p><a class="ext" href="${esc(a.homepage)}">${esc(a.homepage.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a></p>` : ""}
  ${labelList({ ...a, corpora_id: a.corpora_archive_id, health: a.health_summary, open_access_pct: a.stats?.open_access_pct ?? null })}
</section>
<div class="archive-grid">
  <section>
    <h2>Search</h2>
    ${searchAction}
    ${own}
    <h2>${a.corpora_archive_id || a.harvest ? "Record links" : "Site status"}</h2>
    ${bar}
  </section>
  <aside class="facts">
    <dl>
      <dt>Category</dt><dd>${esc(a.collection ? `${a.category} › ${a.collection}` : a.category)}</dd>
      ${a.corpora_archive_id ? `<dt>Records in ARC</dt><dd>${fmt(s.records_in_arc)}</dd>` : ""}
      ${a.period ? `<dt>Period covered</dt><dd>${esc(a.period)}</dd>` : ""}
      ${a.listed_by ? `<dt>Recommended by</dt><dd><a href="${esc(a.listed_by.url)}">${esc(a.listed_by.name)}</a></dd>` : ""}
      ${a.harvest && indexedCount != null ? `<dt>Records in this site's search</dt><dd>${fmt(indexedCount)}</dd>` : ""}
      ${a.harvest ? `<dt>Data</dt><dd><a href="${esc(a.harvest.data)}">Published by the project</a>, used under <a href="${esc(a.harvest.license_url)}">${esc(a.harvest.license)}</a>${a.harvest.version ? `; version ${esc(a.harvest.version)}` : ""}</dd>` : ""}
      ${s.years ? `<dt>Most records dated</dt><dd>${s.years[0]}–${s.years[1]}</dd>` : ""}
      ${s.open_access_pct != null ? `<dt>Open access</dt><dd>${s.open_access_pct}% of records</dd>` : ""}
      ${s.top_genres?.length ? `<dt>Main genres</dt><dd>${esc(s.top_genres.join(", "))}</dd>` : ""}
      ${s.top_types?.length ? `<dt>Main types</dt><dd>${esc(s.top_types.join(", "))}</dd>` : ""}
    </dl>
    <p class="small">Details come from <code>data/archives/${esc(a.file)}.yaml</code>.</p>
  </aside>
</div>`;
  return layout(ctx, { title: a.name, body, active: "Archives" });
}

export function aboutPage(ctx) {
  const body = `
<section class="page-head prose">
  <h1>About</h1>
  <h2>How to use this site</h2>
  <p>This site brings ${ctx.archives.length} archives and resources for nineteenth-century studies together in one place, where you can find them,
  search them and compare them.</p>
  <p><strong>One search.</strong> The search box covers the records of ${ctx.searchable} archives at once, and puts the results in a single list. You can
  narrow it by archive, date, person, genre, type, open access and whether an archive's links still work. Under <em>More options</em> you can search
  by title, person or full text.</p>
  <p><strong>Where the records come from.</strong> Most come live from the Advanced Research Consortium's catalog at Texas A&amp;M, which holds about
  ${fmt(Math.round(ctx.arcRecords / 1000) * 1000)} records from ${ctx.arcCount} archives, including library catalogs, journal indexes and subscription collections.
  If that catalog can't be reached, the site falls back on its own copy of ${fmt(ctx.indexed)} records from ${ctx.coreCount} archives, searched
  with <a href="https://pagefind.app/">Pagefind</a>, and tells you so.</p>
  <p>The <a href="${ctx.base}archives/">archive directory</a> sets the projects side by side, showing each one's dates, size, subject,
  licence and whether its links still work.</p>
  <h2>An experiment in reviving NINES</h2>
  <p>This site is an experiment and a working prototype. It aims to revive and expand one part of NINES (Networked Infrastructure for
  Nineteenth-Century Electronic Scholarship), which is currently on hiatus. NINES is part of the
  <a href="https://arc.dh.tamu.edu/">Advanced Research Consortium</a> (ARC), hosted at Texas A&amp;M University's
  <a href="https://codhr.dh.tamu.edu/">Center of Digital Humanities Research</a> (CoDHR). The records from NINES's projects on
  this site come from ARC's catalog, used with permission, and each one links to the archive that holds it.</p>
  <p>NINES was more than a search engine. It set out to connect the material archive of the nineteenth century to digital research
  in the twenty-first, and its work had <a href="https://ar-c.org/nines/">several components</a>:</p>
  <ul>
    <li><strong>Peer review.</strong> Editorial boards reviewed digital projects on British and American literature and culture of the
    long nineteenth century (1770–1920).</li>
    <li><strong>Collex.</strong> Its search interface, where readers could also save and tag objects and publish their own exhibits.</li>
    <li><strong>Tools.</strong> Juxta, for collating different versions of a text, and Ivanhoe, a shared space for interpreting texts
    and other cultural materials.</li>
    <li><strong>Workshops.</strong> Summer workshops and NEH-funded institutes on building and evaluating digital scholarship.</li>
  </ul>
  <p>This prototype doesn't try to bring all of that back. If you're interested in the wider revival of NINES, including peer review
  and its community, please ${ctx.site.revival_contact
    ? `write to Laura Mandell at Texas A&amp;M University: <a href="mailto:${esc(ctx.site.revival_contact)}">${esc(ctx.site.revival_contact)}</a>`
    : "get in touch with Laura Mandell at Texas A&amp;M University"}.</p>
  <h2>About this site</h2>
  <p>Besides the projects NINES brought together through ARC, the directory includes other reputable nineteenth-century archives that
  are free to use.${ctx.site.repo
    ? ` Suggestions and corrections are welcome as <a href="${esc(ctx.site.repo)}/issues">issues on GitHub</a>.` : ""}</p>
  ${ctx.site.repo ? `<p>To talk about the revival of NINES, what this site should become, or archives it should include, join the
  <a href="${esc(ctx.site.repo)}/discussions">discussion on GitHub</a>.</p>` : ""}
  ${ctx.site.author ? `<p>Built by <a href="${esc(ctx.site.author.url)}">${esc(ctx.site.author.name)}</a>${(ctx.site.author.links || []).length
    ? ` (${ctx.site.author.links.map((l) => `<a href="${esc(l.url)}">${esc(l.label)}</a>`).join(", ")})` : ""}.</p>` : ""}
  <h2>Credits</h2>
  <p>Catalog data: the Advanced Research Consortium (ARC) and its contributing projects, served from Corpora at Texas A&amp;M's Center of Digital
  Humanities Research, used with permission.</p>
  <p>Independent Projects and Reference and Teaching sites: the first of these were chosen from Patrick Leary's annotated guide to free Victorian projects on the
  <a href="https://www.victorianresearch.org/other.html">Victorian Research Web</a>. Each project's page links back to that guide.</p>
  ${ctx.harvested.map((h) => `<p>Records from ${esc(h.short)}: ${esc(h.credit)}, used under
  <a href="${esc(h.license_url)}">${esc(h.license)}</a> (data version ${esc(h.version || "unknown")}). Each record links to its page on the project's site.</p>`).join("\n  ")}
</section>`;
  return layout(ctx, { title: "About", body, active: "About" });
}

export function notFoundPage(ctx) {
  return layout(ctx, { title: "Not found", body: `<section class="page-head"><h1>Page not found</h1><p><a href="${ctx.base}">Go to search</a></p></section>` });
}
