// HTML templates for the static pages. Plain template literals; everything dynamic is escaped.
import { esc, LINK_LABELS, searchTemplate } from "./shared.mjs";

const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));

function layout(ctx, { title, body, active, scripts = [] }) {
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
<link rel="stylesheet" href="${b}style.css">
</head>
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
  const body = `
<section class="hero">
  <h1>${esc(ctx.site.tagline)}</h1>
  <form class="search-form" id="search-form" role="search">
    <label class="visually-hidden" for="q">Search</label>
    <input id="q" name="q" type="search" autocomplete="off" placeholder="Search titles, people, archives…" autofocus>
    <button type="submit">Search</button>
  </form>
  <p class="hero-note">Searches <strong>${fmt(ctx.indexed)}</strong> records from ${ctx.arcCoreCount} peer-reviewed projects${ctx.harvested.length ? ` and ${ctx.harvested.length === 1 ? esc(ctx.harvested[0].short) : `${ctx.harvested.length} open datasets`}` : ""},
  the full ARC catalog, and the archives' own search pages. <a href="${ctx.base}?tab=arc">Advanced search</a></p>
</section>

<div class="tabs" role="tablist" id="tabs" hidden>
  <button role="tab" id="tab-core" aria-controls="panel-core" aria-selected="true">NINES core <span class="count" data-count="core"></span></button>
  <button role="tab" id="tab-arc" aria-controls="panel-arc" aria-selected="false">Full ARC catalog <span class="count" data-count="arc"></span></button>
  <button role="tab" id="tab-launch" aria-controls="panel-launch" aria-selected="false">Search inside the archives</button>
</div>

<section id="panel-core" role="tabpanel" aria-labelledby="tab-core" class="panel" hidden>
  <h2 class="visually-hidden">Results from the NINES core</h2>
  <div class="results-layout">
    <aside class="facets" id="core-facets" aria-label="Filter results"></aside>
    <div>
      <div class="results-head"><p id="core-summary" aria-live="polite" tabindex="-1"></p>
        <label class="sort">Sort <select id="core-sort"><option value="">Relevance</option><option value="asc">Oldest first</option><option value="desc">Newest first</option></select></label>
      </div>
      <ol class="results" id="core-results"></ol>
      <button class="more" id="core-more" hidden>Show more</button>
    </div>
  </div>
</section>

<section id="panel-arc" role="tabpanel" aria-labelledby="tab-arc" class="panel" hidden>
  <h2 class="visually-hidden">Results from the full ARC catalog</h2>
  <p class="panel-note">Live results from ARC's catalog of 850,000+ NINES records at Texas A&amp;M, including library catalogs and
  subscription collections. Many older links no longer resolve; where an archive's links are known to be broken, an archived copy is offered.</p>
  <details class="advanced" id="arc-advanced">
    <summary>Advanced search</summary>
    <form id="arc-adv-form" class="adv-grid">
      <label>Title words <input name="arc_title" type="search" placeholder='e.g. damozel, or "blessed damozel"'></label>
      <label>Person <input name="arc_person" type="search" placeholder="e.g. christina rossetti"></label>
      <label class="wide">Words in the full text <input name="arc_text" type="search" placeholder="where the archive supplied text"></label>
      <fieldset class="years"><legend>Years</legend>
        <label>From <input name="arc_from" type="number" min="400" max="2100" inputmode="numeric" placeholder="1837"></label>
        <label>to <input name="arc_to" type="number" min="400" max="2100" inputmode="numeric" placeholder="1901"></label></fieldset>
      <label>Genre <select name="arc_genre"><option value="">Any genre</option></select></label>
      <label>Type <select name="arc_type"><option value="">Any type</option></select></label>
      <label>Sort <select name="arc_sort"><option value="">Relevance</option><option value="asc">Oldest first</option><option value="desc">Newest first</option></select></label>
      <label class="check"><input name="arc_free" type="checkbox" value="1"> Open access only</label>
      <div class="adv-actions"><button type="submit">Search ARC</button> <button type="reset" class="link" id="arc-adv-clear">Clear</button></div>
    </form>
    <p class="small">Every word in a field must match; put a phrase in quotes, and end a word with * to match its beginning
    (<code>sonnet*</code>). Fields combine with the main search box above.</p>
  </details>
  <div class="results-head"><p id="arc-summary" aria-live="polite" tabindex="-1"></p></div>
  <div class="chips" id="arc-archives"></div>
  <div class="chips" id="arc-genres"></div>
  <ol class="results" id="arc-results"></ol>
  <button class="more" id="arc-more" hidden>Show more</button>
</section>

<section id="panel-launch" role="tabpanel" aria-labelledby="tab-launch" class="panel" hidden>
  <h2 class="visually-hidden">Search inside the archives</h2>
  <p class="panel-note">Run the same search on each archive's own site. These links use the archive's search page where we know it,
  and otherwise a web search limited to that site.</p>
  <ul class="launcher" id="launcher"></ul>
</section>`;
  return layout(ctx, { body, active: "Search", scripts: ["search.js"] });
}

export function directoryPage(ctx) {
  const cats = [...new Set(ctx.archives.map((a) => a.category))].sort();
  const rows = ctx.archives
    .map((a) => `<li class="archive-card" data-name="${esc(`${a.name} ${a.description || ""}`.toLowerCase())}" data-category="${esc(a.category)}"
      data-links="${esc(a.health.links)}" data-open="${a.open_access_pct ?? ""}" data-core="${a.core}">
  <h2><a href="${ctx.base}archives/${esc(a.file)}/">${esc(a.name)}</a></h2>
  <p class="meta">${esc(a.collection || a.category)}${a.years ? ` · ${a.years[0]}–${a.years[1]}` : ""}${a.records != null ? ` · ${fmt(a.records)} ${a.records === 1 ? "record" : "records"}` : " · not in ARC's catalog"}</p>
  ${a.description ? `<p class="desc">${esc(a.description)}</p>` : ""}
  <p class="badges"><span class="badge links-${esc(a.health.links)}">${esc(LINK_LABELS[a.health.links])}</span>${a.core ? '<span class="badge core">In NINES core index</span>' : ""}${a.open_access_pct === 100 ? '<span class="badge open">Open access</span>' : a.open_access_pct === 0 ? '<span class="badge">Subscription</span>' : ""}</p>
</li>`)
    .join("\n");
  const body = `
<section class="page-head">
  <h1>Archives</h1>
  <p>${ctx.archives.length} collections: ${ctx.archives.filter((a) => a.corpora_id).length} contribute records through ARC's catalog, and
  ${ctx.archives.filter((a) => !a.corpora_id).length} more free projects are linked directly. Projects marked <em>In NINES core index</em> are searchable
  on this site; the rest are reached through the live ARC catalog or their own search.</p>
</section>
<form class="filters" id="dir-filters">
  <input type="search" id="dir-q" placeholder="Filter by name or subject" aria-label="Filter archives by name or description">
  <select id="dir-cat" aria-label="Category"><option value="">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
  <select id="dir-links" aria-label="Link status"><option value="">Any link status</option>${Object.entries(LINK_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
  <label><input type="checkbox" id="dir-open"> Open access only</label>
  <span id="dir-count" aria-live="polite"></span>
</form>
<ul class="archive-list" id="archive-list">
${rows}
</ul>`;
  return layout(ctx, { title: "Archives", body, active: "Archives", scripts: ["directory.js"] });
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
  const searchAction = a.core
    ? `<form class="search-form compact" action="${ctx.base}" method="get">
        <input type="hidden" name="archive" value="${esc(a.name)}">
        <input name="q" type="search" placeholder="Search ${esc(a.name)}" aria-label="Search this archive's records">
        <button type="submit">Search records</button></form>`
    : !a.corpora_archive_id
    ? (searchTemplate(a) ? `<form class="search-form compact" data-search-template="${esc(searchTemplate(a))}" action="${esc(a.homepage)}" method="get">
        <input name="q" type="search" placeholder="Search ${esc(a.name)}" aria-label="Search this project's own site">
        <button type="submit">${a.search_url ? "Search the site" : "Search the site (web search)"}</button></form>
      <script>document.querySelector("[data-search-template]").addEventListener("submit", (e) => { e.preventDefault();
        location.href = e.target.dataset.searchTemplate.replace("{q}", encodeURIComponent(e.target.q.value.trim())); });</script>` : "")
    : `<form class="search-form compact" action="${ctx.base}" method="get">
        <input type="hidden" name="tab" value="arc"><input type="hidden" name="arc_archive" value="${esc(a.corpora_archive_id)}">
        <input name="q" type="search" placeholder="Search ${esc(a.name)} in the ARC catalog" aria-label="Search this archive in the ARC catalog">
        <button type="submit">Search ARC catalog</button></form>`;
  const own = a.search_url
    ? `<p><a href="${esc(a.search_url.replace(/[?&][^?&]*\{q\}.*$/, ""))}">Use the archive's own search →</a></p>` : "";
  const body = `
<nav class="crumbs" aria-label="Breadcrumb"><a href="${ctx.base}archives/">Archives</a> / ${esc(a.category)}</nav>
<section class="page-head">
  <h1>${esc(a.name)}</h1>
  ${a.description ? `<p class="lede">${esc(a.description)}</p>` : ""}
  ${a.homepage ? `<p><a class="ext" href="${esc(a.homepage)}">${esc(a.homepage.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a> <span class="badge links-${esc(a.health_summary.links)}">${esc(LINK_LABELS[a.health_summary.links])}</span></p>` : ""}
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
      ${indexedCount != null ? `<dt>In NINES core index</dt><dd>${fmt(indexedCount)}</dd>` : ""}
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
  search them and compare them. Search results come in three tabs:</p>
  <ul>
    <li><strong>NINES core.</strong> One search across ${fmt(ctx.indexed)} catalog records from ${ctx.arcCoreCount} peer-reviewed projects${ctx.harvested.length
      ? ` and ${ctx.harvested.map((h) => `<a href="${ctx.base}archives/${esc(h.file)}/">${esc(h.short)}</a>`).join(", ")}` : ""}.
    You can narrow it by date, person, genre, type and archive. It runs entirely in your browser, using <a href="https://pagefind.app/">Pagefind</a>.</li>
    <li><strong>Full ARC catalog.</strong> Live results from the Advanced Research Consortium's catalog at Texas A&amp;M, which also holds
    library catalogs, journal indexes and subscription collections. <a href="${ctx.base}?tab=arc">Advanced search</a> lets you search by
    title, person or full text, and filter by date, genre and type.</li>
    <li><strong>Search inside the archives.</strong> Links that run your search on each archive's own site, so you reach its full text and
    newest material.</li>
  </ul>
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
  are free to use. The site is built from ARC's catalog, used with permission, and from data the projects publish openly.${ctx.site.repo
    ? ` Suggestions and corrections are welcome as <a href="${esc(ctx.site.repo)}/issues">issues on GitHub</a>.` : ""}</p>
  ${ctx.site.repo ? `<p>To talk about the revival of NINES, what this site should become, or archives it should include, join the
  <a href="${esc(ctx.site.repo)}/discussions">discussion on GitHub</a>. Reading is open to everyone; posting needs a free GitHub account.</p>` : ""}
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
