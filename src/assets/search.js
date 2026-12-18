// Search page: Pagefind over the NINES core, live ARC catalog results, and per-archive search links.
import { esc, cleanAgent, clean, plural, rewriteUrl, waybackUrl, launcherUrl } from "./shared.mjs";

const here = new URL(".", import.meta.url);
const [config, archives, rules] = await Promise.all(
  ["data/config.json", "data/archives.json", "data/rewrites.json"].map((p) => fetch(new URL(p, here)).then((r) => r.json()))
);
const base = config.base;
const byName = new Map(archives.map((a) => [a.name, a]));
const byCorpora = new Map(archives.map((a) => [a.corpora_id, a]));
const $ = (id) => document.getElementById(id);
const PAGE = 20;
const FACETS = [["archive", "Archive"], ["decade", "Decade"], ["genre", "Genre"], ["type", "Type"], ["access", "Access"]];

// ---- state <-> URL -----------------------------------------------------------------------------
const state = { q: "", tab: "core", sort: "", filters: {}, arcArchive: "" };
function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get("q") || "";
  state.tab = p.get("tab") || "core";
  state.sort = p.get("sort") || "";
  state.arcArchive = p.get("arc_archive") || "";
  state.filters = {};
  for (const [key] of FACETS) { const v = p.getAll(key); if (v.length) state.filters[key] = v; }
}
function writeUrl(replace = false) {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.tab !== "core") p.set("tab", state.tab);
  if (state.sort) p.set("sort", state.sort);
  if (state.arcArchive) p.set("arc_archive", state.arcArchive);
  for (const [k, vs] of Object.entries(state.filters)) vs.forEach((v) => p.append(k, v));
  const url = `${location.pathname}${p.toString() ? `?${p}` : ""}`;
  replace ? history.replaceState(null, "", url) : history.pushState(null, "", url);
}

// ---- tabs --------------------------------------------------------------------------------------
const TABS = { core: "tab-core", arc: "tab-arc", launch: "tab-launch" };
function showTab(name) {
  state.tab = name;
  for (const [key, id] of Object.entries(TABS)) {
    const tab = $(id), on = key === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    $(tab.getAttribute("aria-controls")).hidden = !on;
  }
}
for (const [key, id] of Object.entries(TABS)) {
  $(id).addEventListener("click", () => { showTab(key); writeUrl(true); });
}
$("tabs").addEventListener("keydown", (e) => {
  const keys = Object.keys(TABS), i = keys.indexOf(state.tab);
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const next = keys[(i + (e.key === "ArrowRight" ? 1 : keys.length - 1)) % keys.length];
    showTab(next); $(TABS[next]).focus(); writeUrl(true);
  }
});

// ---- shared rendering --------------------------------------------------------------------------
function linkBlock(url, archive) {
  if (!url) return "";
  const broken = archive && archive.health.links === "broken";
  return broken
    ? `<a href="${esc(waybackUrl(url))}">Archived copy</a> <span class="small">(original link is likely broken)</span>`
    : "";
}
function resultItem({ title, url, agents, date, archive, archiveName, types, access }) {
  const archiveLink = archive && archive.name
    ? `<a href="${base}archives/${esc(archive.file)}/">${esc(archive.name)}</a>` : esc(clean(archiveName));
  const warn = linkBlock(url, archive);
  return `<li class="result">
  <h3><a href="${esc(url || (archive && archive.homepage) || "#")}">${esc(title || "Untitled")}</a></h3>
  ${agents ? `<p class="agents">${esc(agents)}</p>` : ""}
  <p class="meta">${[date && esc(date), archiveLink, types && esc(types)].filter(Boolean).join(" · ")}
  ${access === "subscription" ? '<span class="badge">Subscription</span>' : ""}</p>
  ${warn ? `<p class="small">${warn}</p>` : ""}
</li>`;
}

// ---- NINES core: Pagefind for text, facet table for filters and counts -------------------------
// Pagefind's own facet counting takes seconds per search at 115k records, so filtering and counting
// happen here over data/facets.json: one row per record, keyed by Pagefind's fragment id.
let pagefind, facets;
async function loadPagefind() {
  if (!pagefind) {
    pagefind = await import(new URL("pagefind/pagefind.js", here).href);
    await pagefind.options({ basePath: new URL("pagefind/", here).pathname });
    await pagefind.init();
  }
  return pagefind;
}
async function loadFacets() {
  if (!facets) {
    facets = await fetch(new URL("data/facets.json", here)).then((r) => r.json());
    facets.index = new Map(facets.ids.map((id, i) => [id, i]));
  }
  return facets;
}
function valuesOf(i, key) {
  const row = facets.rows[i];
  switch (key) {
    case "archive": return [facets.dict.archive[row[0]]];
    case "access": return [row[1] ? "Open access" : "Subscription"];
    case "decade": return row[3].map((d) => `${d * 10}s`);
    case "genre": return row[4].map((g) => facets.dict.genre[g]);
    case "type": return row[5].map((t) => facets.dict.type[t]);
  }
  return [];
}
// Does row i satisfy every selected facet (ignoring `except`, for that facet's own counts)?
function passes(i, sel, except) {
  for (const [key, set] of sel) {
    if (key === except) continue;
    if (!valuesOf(i, key).some((v) => set.has(v))) return false;
  }
  return true;
}

const fragments = new Map();
async function fragment(id) {
  if (!fragments.has(id)) {
    fragments.set(id, (async () => {
      const res = await fetch(new URL(`pagefind/fragment/en_${id}.pf_fragment`, here));
      const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
      return JSON.parse(text.replace(/^pagefind_dcd/, ""));
    })());
  }
  return fragments.get(id);
}

let coreRun = 0, coreHits = [], coreShown = 0;
async function searchCore() {
  const run = ++coreRun;
  const [pf] = await Promise.all([loadPagefind(), loadFacets()]);
  let candidates;
  if (state.q) {
    const res = await pf.search(state.q);
    if (run !== coreRun) return;
    candidates = [];
    for (const r of res.results) {
      const i = facets.index.get(r.id.replace(/^en_/, ""));
      if (i !== undefined) candidates.push(i);
    }
  } else {
    candidates = facets.rows.map((_, i) => i); // browsing by filters alone
  }
  const sel = new Map(Object.entries(state.filters).map(([k, v]) => [k, new Set(v)]));
  let hits = candidates.filter((i) => passes(i, sel, null));
  if (state.sort) {
    const dir = state.sort === "desc" ? -1 : 1;
    hits = hits.slice().sort((a, b) => {
      const ya = facets.rows[a][2], yb = facets.rows[b][2];
      if (!ya || !yb) return (!ya) - (!yb); // undated last
      return dir * (ya - yb);
    });
  }
  const counts = {};
  for (const [key] of FACETS) {
    const c = (counts[key] = {});
    for (const i of candidates) {
      if (!passes(i, sel, key)) continue;
      for (const v of valuesOf(i, key)) c[v] = (c[v] || 0) + 1;
    }
  }
  coreHits = hits; coreShown = 0;
  $("core-results").innerHTML = "";
  document.querySelector('[data-count="core"]').textContent = hits.length.toLocaleString();
  const scope = sel.size ? " (filtered)" : "";
  $("core-summary").textContent = hits.length
    ? `${plural(hits.length, "record")}${scope}`
    : `No records in the NINES core${scope}. Try the full ARC catalog or the archives' own search.`;
  renderFacets(counts);
  await moreCore(run);
}
async function moreCore(run = coreRun) {
  const batch = coreHits.slice(coreShown, coreShown + PAGE);
  coreShown += batch.length;
  const datas = await Promise.all(batch.map((i) => fragment(facets.ids[i])));
  if (run !== coreRun) return;
  $("core-results").insertAdjacentHTML("beforeend", datas.map((d) => resultItem({
    title: d.meta.title, url: d.meta.link, agents: d.meta.agents, date: d.meta.date, archive: byName.get(d.meta.archive),
    types: d.meta.types, access: d.meta.access,
  })).join(""));
  $("core-more").hidden = coreShown >= coreHits.length;
}
$("core-more").addEventListener("click", () => moreCore());
$("core-sort").addEventListener("change", (e) => { state.sort = e.target.value; writeUrl(true); searchCore(); });

const openFacets = new Set();
function renderFacets(counts) {
  const html = FACETS.map(([key, label]) => {
    const selected = state.filters[key] || [];
    let entries = Object.entries(counts[key] || {}).filter(([v, n]) => n > 0 || selected.includes(v));
    entries.sort(key === "decade" ? (a, b) => parseInt(a[0]) - parseInt(b[0]) : (a, b) => b[1] - a[1]);
    if (!entries.length) return "";
    const limit = openFacets.has(key) ? entries.length : 8;
    const items = entries.slice(0, limit).map(([v, n]) => `<li><label><input type="checkbox" data-facet="${key}" value="${esc(v)}"${selected.includes(v) ? " checked" : ""}>
      <span>${esc(v)}</span> <span class="n">${n.toLocaleString()}</span></label></li>`).join("");
    const more = entries.length > 8 ? `<button type="button" class="link" data-toggle="${key}">${openFacets.has(key) ? "Show fewer" : `Show all ${entries.length}`}</button>` : "";
    return `<fieldset><legend>${label}</legend><ul>${items}</ul>${more}</fieldset>`;
  }).join("");
  const n = Object.values(state.filters).reduce((s, v) => s + v.length, 0);
  const clear = n ? `<button type="button" class="link" id="clear-filters">Clear filters</button>` : "";
  // On narrow screens the filters collapse behind a summary so results come first.
  const open = window.matchMedia("(min-width: 801px)").matches || filtersOpen;
  $("core-facets").innerHTML = `<details id="facet-details"${open ? " open" : ""}>
    <summary>Filter results${n ? ` (${n})` : ""}</summary>${clear}${html}</details>`;
  $("facet-details").addEventListener("toggle", (e) => { filtersOpen = e.target.open; });
}
let filtersOpen = false;
$("core-facets").addEventListener("change", (e) => {
  const box = e.target.closest("input[data-facet]");
  if (!box) return;
  const key = box.dataset.facet, vals = new Set(state.filters[key] || []);
  box.checked ? vals.add(box.value) : vals.delete(box.value);
  if (vals.size) state.filters[key] = [...vals]; else delete state.filters[key];
  writeUrl(true); searchCore();
});
$("core-facets").addEventListener("click", (e) => {
  if (e.target.id === "clear-filters") { state.filters = {}; writeUrl(true); searchCore(); return; }
  const t = e.target.dataset?.toggle;
  if (t) { openFacets.has(t) ? openFacets.delete(t) : openFacets.add(t); searchCore(); }
});

// ---- Full ARC catalog (live, from Corpora) -----------------------------------------------------
const API = `${config.corpora.host}/api/corpus/${config.corpora.corpus_id}/ArcArtifact/`;
let arcRun = 0, arcPage = 0, arcTotal = 0;
async function searchArc(next = false) {
  const run = next ? arcRun : ++arcRun;
  if (!next) { arcPage = 0; $("arc-results").innerHTML = ""; $("arc-archives").innerHTML = ""; }
  if (!state.q && !state.arcArchive) { $("arc-summary").textContent = "Enter a search to query the ARC catalog."; return; }
  arcPage++;
  const params = new URLSearchParams({ "t_federations.id": config.corpora.nines_federation_id, "page-size": PAGE, page: arcPage });
  if (state.q) params.set("q", state.q);
  if (state.arcArchive) params.set("t_archive.id", state.arcArchive);
  if (arcPage === 1) params.set("a_terms_arch", "archive.id");
  $("arc-summary").textContent = arcPage === 1 ? "Searching the ARC catalog…" : $("arc-summary").textContent;
  let data;
  try {
    const res = await fetch(`${API}?${params}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    if (run === arcRun) $("arc-summary").textContent = "The ARC catalog could not be reached just now. The NINES core search still works.";
    return;
  }
  if (run !== arcRun) return;
  if (arcPage === 1) {
    arcTotal = data.meta.total;
    document.querySelector('[data-count="arc"]').textContent = arcTotal.toLocaleString();
    const scoped = state.arcArchive ? ` in ${byCorpora.get(state.arcArchive)?.name || "one archive"}` : "";
    $("arc-summary").innerHTML = arcTotal
      ? `${plural(arcTotal, "record")}${esc(scoped)}${state.arcArchive ? ` · <button type="button" class="link" id="arc-unscope">search all archives</button>` : ""}`
      : `No records${esc(scoped)}.`;
    const arch = Object.entries(data.meta.aggregations?.arch || {}).sort((a, b) => b[1] - a[1]).slice(0, 12);
    $("arc-archives").innerHTML = arch.length > 1 ? arch.map(([id, n]) => {
      const a = byCorpora.get(id);
      return `<button type="button" class="chip" data-arc-archive="${esc(id)}">${esc((a && a.name) || "Other")} <span class="n">${n.toLocaleString()}</span></button>`;
    }).join("") : "";
  }
  $("arc-results").insertAdjacentHTML("beforeend", data.records.map((r) => {
    const a = byCorpora.get(r.archive?.id);
    const url = rewriteUrl(r.url || r.external_uri, a?.handle || r.archive?.handle, rules);
    return resultItem({
      title: clean(r.title), url,
      agents: (r.agents || []).slice(0, 4).map((x) => cleanAgent(x.label)).join("; "),
      date: clean(r.date_label), archive: a, archiveName: r.archive?.name || r.archive?.label,
      types: (r.types || []).map((t) => clean(t.label)).join(", "), access: r.free_culture ? "open" : "subscription",
    });
  }).join(""));
  $("arc-more").hidden = arcPage * PAGE >= arcTotal;
}
$("arc-more").addEventListener("click", () => searchArc(true));
$("panel-arc").addEventListener("click", (e) => {
  const chip = e.target.closest("[data-arc-archive]");
  if (chip) { state.arcArchive = chip.dataset.arcArchive; writeUrl(true); searchArc(); }
  if (e.target.id === "arc-unscope") { state.arcArchive = ""; writeUrl(true); searchArc(); }
});

// ---- Search inside the archives ----------------------------------------------------------------
function renderLauncher() {
  const usable = archives
    // a verified search_url always counts; otherwise skip homepages the last check found dead
    .filter((a) => a.search_url || (a.homepage && !["unreachable", "no url"].includes(a.health.homepage) && !a.health.homepage.startsWith("error")))
    .sort((a, b) => (!!b.search_url - !!a.search_url) || (b.core - a.core) || (b.records || 0) - (a.records || 0));
  $("launcher").innerHTML = state.q
    ? usable.map((a) => `<li><a href="${esc(launcherUrl(a, state.q))}">${esc(a.name)}</a>
        <span class="small">${a.search_url ? "the archive's own search" : "web search of the site"}${a.core ? " · core" : ""}</span></li>`).join("")
    : "<li>Enter a search above.</li>";
}

// ---- wiring ------------------------------------------------------------------------------------
async function runAll() {
  $("q").value = state.q;
  $("core-sort").value = state.sort;
  const active = state.q || Object.keys(state.filters).length || state.arcArchive;
  $("tabs").hidden = !active;
  if (!active) { for (const id of Object.values(TABS)) $($(id).getAttribute("aria-controls")).hidden = true; return; }
  showTab(state.tab);
  renderLauncher();
  await Promise.all([searchCore(), searchArc()]);
}
$("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  state.q = $("q").value.trim();
  writeUrl();
  runAll();
});
window.addEventListener("popstate", () => { readUrl(); runAll(); });
readUrl();
runAll();
