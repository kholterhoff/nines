// Search page: Pagefind over the NINES core, live ARC catalog results, and per-archive search links.
import { esc, cleanAgent, clean, plural, rewriteUrl, waybackUrl, launcherUrl, LINK_LABELS, phraseQuery, phraseFirst } from "./shared.mjs";

const here = new URL(".", import.meta.url);
const [config, archives, rules, vocab] = await Promise.all(
  ["data/config.json", "data/archives.json", "data/rewrites.json", "data/arc-vocab.json"]
    .map((p) => fetch(new URL(p, here)).then((r) => (r.ok ? r.json() : null)))
);
const base = config.base;
const byName = new Map(archives.map((a) => [a.name, a]));
const byCorpora = new Map(archives.map((a) => [a.corpora_id, a]));
const $ = (id) => document.getElementById(id);
const PAGE = 20;
const FACETS = [["links", "Record links"], ["archive", "Archive"], ["decade", "Decade"], ["genre", "Genre"], ["type", "Type"], ["person", "People"], ["access", "Access"]];

// ---- state <-> URL -----------------------------------------------------------------------------
// Advanced ARC fields, kept in the URL under these names.
const ADV = ["arc_title", "arc_person", "arc_text", "arc_from", "arc_to", "arc_genre", "arc_type", "arc_free", "arc_sort"];
const state = { q: "", tab: "core", sort: "", filters: {}, arcArchive: "", adv: {}, from: "", to: "" };
const hasRange = () => !!(state.from || state.to);
const hasAdv = () => ADV.some((k) => state.adv[k] && k !== "arc_sort");
function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get("q") || "";
  state.tab = p.get("tab") || "core";
  state.sort = p.get("sort") || "";
  state.from = p.get("from") || ""; state.to = p.get("to") || "";
  state.arcArchive = p.get("arc_archive") || "";
  state.adv = Object.fromEntries(ADV.map((k) => [k, p.get(k) || ""]).filter(([, v]) => v));
  state.filters = {};
  for (const [key] of FACETS) { const v = p.getAll(key); if (v.length) state.filters[key] = v; }
}
function writeUrl(replace = false) {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.tab !== "core") p.set("tab", state.tab);
  if (state.sort) p.set("sort", state.sort);
  if (state.from) p.set("from", state.from);
  if (state.to) p.set("to", state.to);
  if (state.arcArchive) p.set("arc_archive", state.arcArchive);
  for (const k of ADV) if (state.adv[k]) p.set(k, state.adv[k]);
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
    // From the monthly link check of the record's archive (data/archives.json), not of the record itself.
    case "links": return [LINK_LABELS[byName.get(facets.dict.archive[row[0]])?.health.links || "unknown"]];
    case "access": return [row[1] ? "Open access" : "Subscription"];
    case "decade": return row[3].map((d) => `${d * 10}s`);
    case "genre": return row[4].map((g) => facets.dict.genre[g]);
    case "type": return row[5].map((t) => facets.dict.type[t]);
    case "person": return people ? people.rows[i].map((p) => people.names[p]) : [];
  }
  return [];
}
// Year range: a record passes when any part of its span of years falls inside the range; undated records
// drop out once a range is set.
function inRange(i) {
  if (!hasRange()) return true;
  const row = facets.rows[i], first = row[2], last = row[6] || first;
  if (!first) return false;
  return (!state.from || last >= +state.from) && (!state.to || first <= +state.to);
}
// The People table is about 250 KB, so it loads beside the first results rather than ahead of them.
let people = null, peopleLoading = null;
function loadPeople() {
  peopleLoading ||= fetch(new URL("data/people.json", here)).then((r) => r.json()).then((d) => (people = d));
  return peopleLoading;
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
  if (!state.q && !Object.keys(state.filters).length && !hasRange()) {
    // Only ARC-tab fields are set: the core has nothing to search on.
    coreHits = []; coreShown = 0;
    $("core-results").innerHTML = ""; $("core-facets").innerHTML = ""; $("core-more").hidden = true;
    document.querySelector('[data-count="core"]').textContent = "";
    $("core-summary").textContent = "Enter a search above to search the NINES core.";
    return;
  }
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
  if (state.filters.person) await loadPeople(); // a selected person needs the table before filtering
  if (run !== coreRun) return;
  if (hasRange()) candidates = candidates.filter(inRange);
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
  coreHits = hits; coreShown = 0;
  $("core-results").innerHTML = "";
  document.querySelector('[data-count="core"]').textContent = hits.length.toLocaleString();
  const scope = sel.size || hasRange() ? " (filtered)" : "";
  $("core-summary").textContent = hits.length
    ? `${plural(hits.length, "record")}${scope}`
    : `No records in the NINES core${scope}. Try the full ARC catalog or the archives' own search.`;
  renderFacets(facetCounts(candidates, sel));
  if (!people) loadPeople().then(() => { if (run === coreRun) renderFacets(facetCounts(candidates, sel)); });
  const phrase = state.q && !state.sort ? phraseQuery(state.q) : null;
  const phraseRun = phrase ? pf.search(phrase) : null; // started now, applied once the first page is up
  await moreCore(run);
  if (phraseRun) await phraseMatchesFirst(run, phraseRun);
}
// Move records containing the exact phrase to the front (see phraseQuery in shared.mjs). Applied after the
// ordinary results are shown, and only while the reader is still on the first page.
async function phraseMatchesFirst(run, phraseRun) {
  const phrase = await phraseRun;
  if (run !== coreRun || coreShown > PAGE || !phrase.results.length) return;
  const ids = new Set();
  for (const r of phrase.results) { const i = facets.index.get(r.id.replace(/^en_/, "")); if (i !== undefined) ids.add(i); }
  const reordered = phraseFirst(coreHits, ids, (i) => i);
  if (reordered.slice(0, PAGE).every((i, k) => i === coreHits[k])) return; // first page unchanged
  coreHits = reordered; coreShown = 0;
  $("core-results").innerHTML = "";
  // Say so, for sighted readers who see the list change and for screen readers (the summary is a live region).
  $("core-summary").textContent += " · exact phrase matches first";
  await moreCore(run);
}
function facetCounts(candidates, sel) {
  const counts = {};
  for (const [key] of FACETS) {
    const c = (counts[key] = {});
    for (const i of candidates) {
      if (!passes(i, sel, key)) continue;
      for (const v of valuesOf(i, key)) c[v] = (c[v] || 0) + 1;
    }
  }
  return counts;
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

const LINK_ORDER = ["good", "site_up", "mixed", "unverified", "subscription", "broken", "site_down", "unknown"].map((k) => LINK_LABELS[k]);
const openFacets = new Set();
let personFind = "";
const fold = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// The filter panel is redrawn after every change, which would drop keyboard focus to the top of the page.
// Note which control had focus and put focus back on the same control (or the panel's summary) afterwards.
function focusKey(el) {
  if (!el || !$("core-facets").contains(el)) return null;
  const d = el.dataset || {};
  if (d.facet) return `input[data-facet="${d.facet}"][value="${CSS.escape(el.value)}"]`;
  if (d.range) return `[data-range="${d.range}"]`;
  if (d.find) return `[data-find="${d.find}"]`;
  if (d.toggle) return `[data-toggle="${d.toggle}"]`;
  if (d.rangeApply !== undefined) return "[data-range-apply]";
  return "#facet-details > summary"; // the panel toggle, or the results summary when that can't take focus
}
function renderFacets(counts) {
  const keep = focusKey(document.activeElement);
  const years = `<fieldset class="range"><legend>Years</legend>
    <label><span class="visually-hidden">From year</span><input type="number" data-range="from" min="400" max="2100" inputmode="numeric" placeholder="from" value="${esc(state.from)}"></label>
    <span>–</span>
    <label><span class="visually-hidden">To year</span><input type="number" data-range="to" min="400" max="2100" inputmode="numeric" placeholder="to" value="${esc(state.to)}"></label>
    <button type="button" class="link" data-range-apply>Apply</button></fieldset>`;
  const html = years + FACETS.map(([key, label]) => {
    const selected = state.filters[key] || [];
    let entries = Object.entries(counts[key] || {}).filter(([v, n]) => n > 0 || selected.includes(v));
    const rank = (v) => LINK_ORDER.indexOf(v);
    entries.sort(key === "decade" ? (a, b) => parseInt(a[0]) - parseInt(b[0])
      : key === "links" ? (a, b) => rank(a[0]) - rank(b[0]) : (a, b) => b[1] - a[1]);
    if (!entries.length) return key === "person" && !people ? `<fieldset><legend>${label}</legend><p class="small">Loading…</p></fieldset>` : "";
    // People can run to thousands, so they get a finder box and render (hidden) in full for it to search.
    const finder = key === "person" && entries.length > 8;
    const limit = openFacets.has(key) ? entries.length : 8;
    const shown = finder ? entries : entries.slice(0, limit);
    const items = shown.map(([v, n], j) => `<li${finder && j >= limit ? " hidden" : ""}><label><input type="checkbox" data-facet="${key}" value="${esc(v)}"${selected.includes(v) ? " checked" : ""}>
      <span>${esc(v)}</span> <span class="n">${n.toLocaleString()}</span></label></li>`).join("");
    const find = finder ? `<input type="search" class="facet-find" data-find="${key}" placeholder="Find a name" aria-label="Find a name" value="${esc(personFind)}">` : "";
    const more = entries.length > 8 ? `<button type="button" class="link" data-toggle="${key}">${openFacets.has(key) ? "Show fewer" : `Show all ${entries.length.toLocaleString()}`}</button>` : "";
    const note = key === "links" ? `<p class="small facet-note">From this month's check of each archive. <a href="${base}about/#links">About link checks</a></p>` : "";
    return `<fieldset data-key="${key}"><legend>${label}</legend>${note}${find}<ul>${items}</ul>${more}</fieldset>`;
  }).join("");
  const n = Object.values(state.filters).reduce((s, v) => s + v.length, 0) + (hasRange() ? 1 : 0);
  const clear = n ? `<button type="button" class="link" id="clear-filters">Clear filters</button>` : "";
  // On narrow screens the filters collapse behind a summary so results come first.
  const open = window.matchMedia("(min-width: 801px)").matches || filtersOpen;
  $("core-facets").innerHTML = `<details id="facet-details"${open ? " open" : ""}>
    <summary>Filter results${n ? ` (${n})` : ""}</summary>${clear}${html}</details>`;
  $("facet-details").addEventListener("toggle", (e) => { filtersOpen = e.target.open; });
  if (personFind) findPeople(personFind);
  if (keep) {
    const el = $("core-facets").querySelector(keep);
    if (el) { if (el.closest("li")?.hidden) el.closest("li").hidden = false; el.focus({ preventScroll: true }); }
    // The control is gone (e.g. "Clear filters") or can't take focus (the panel toggle is hidden on wide
    // screens): go to the results summary, which also announces the new count.
    if (document.activeElement !== el) $("core-summary").focus({ preventScroll: true });
  }
}
function findPeople(text) {
  const box = document.querySelector('#core-facets fieldset[data-key="person"]');
  if (!box) return;
  const want = fold(text.trim()), lis = [...box.querySelectorAll("li")];
  const limit = openFacets.has("person") ? Infinity : 8;
  let shown = 0;
  lis.forEach((li, j) => {
    const match = want ? fold(li.textContent).includes(want) && shown < 50 : j < limit;
    if (match) shown++;
    li.hidden = !match && !li.querySelector("input").checked;
  });
  const toggle = box.querySelector("[data-toggle]");
  if (toggle) toggle.hidden = !!want;
}
let filtersOpen = false;
function applyRange() {
  const val = (k) => {
    const v = document.querySelector(`#core-facets [data-range="${k}"]`)?.value.trim() || "";
    return /^\d{3,4}$/.test(v) ? v : "";
  };
  state.from = val("from"); state.to = val("to");
  if (state.from && state.to && +state.from > +state.to) [state.from, state.to] = [state.to, state.from];
  writeUrl(true); searchCore();
}
$("core-facets").addEventListener("input", (e) => {
  if (e.target.dataset.find) { personFind = e.target.value; findPeople(personFind); }
});
$("core-facets").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.dataset.range) { e.preventDefault(); applyRange(); }
});
$("core-facets").addEventListener("change", (e) => {
  if (e.target.dataset.range) { applyRange(); return; }
  const box = e.target.closest("input[data-facet]");
  if (!box) return;
  const key = box.dataset.facet, vals = new Set(state.filters[key] || []);
  box.checked ? vals.add(box.value) : vals.delete(box.value);
  if (vals.size) state.filters[key] = [...vals]; else delete state.filters[key];
  writeUrl(true); searchCore();
});
$("core-facets").addEventListener("click", (e) => {
  if (e.target.id === "clear-filters") { state.filters = {}; state.from = state.to = ""; personFind = ""; writeUrl(true); searchCore(); return; }
  if (e.target.dataset.rangeApply !== undefined) { applyRange(); return; }
  const t = e.target.dataset?.toggle;
  if (t) { openFacets.has(t) ? openFacets.delete(t) : openFacets.add(t); searchCore(); }
});

// ---- Full ARC catalog (live, from Corpora) -----------------------------------------------------
const API = `${config.corpora.host}/api/corpus/${config.corpora.corpus_id}/ArcArtifact/`;
let arcRun = 0, arcPage = 0, arcTotal = 0;
// ---- ARC advanced search ----------------------------------------------------------------------
// A field's text becomes Corpora conditions: words must all match (+word), one quoted phrase uses the
// field's phrase search (p_), and a trailing * matches word beginnings.
function fieldParams(params, field, text) {
  if (!text) return;
  const phrases = [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);
  const words = text.replace(/"[^"]*"/g, " ").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}*'-]/gu, "")).filter(Boolean);
  if (phrases.length) params.set(`p_${field}`, phrases[0]);
  const rest = [...words, ...phrases.slice(1).flatMap((ph) => ph.split(/\s+/))];
  if (rest.length) params.set(`q_${field}`, rest.map((w) => `+${w}`).join(" "));
}
const vocabIds = (list, name) => (vocab?.[list] || []).find((v) => v.name === name)?.ids.join("__");
function advParams(params) {
  const a = state.adv;
  fieldParams(params, "title", a.arc_title);
  fieldParams(params, "agents.label", a.arc_person);
  fieldParams(params, "full_text_contents", a.arc_text);
  const from = parseInt(a.arc_from, 10), to = parseInt(a.arc_to, 10);
  // Sorting by date puts undated records first, so a date sort also limits results to dated records.
  if (from || to || a.arc_sort) params.set("r_years", `${from || 400}to${to || 2100}`);
  if (a.arc_genre && vocabIds("genres", a.arc_genre)) params.set("t_genres.id", vocabIds("genres", a.arc_genre));
  if (a.arc_type && vocabIds("types", a.arc_type)) params.set("t_types.id", vocabIds("types", a.arc_type));
  if (a.arc_free) params.set("t_free_culture", "1");
  if (a.arc_sort) params.set("s_years", a.arc_sort);
}
function advSummary() {
  const a = state.adv, bits = [];
  if (a.arc_title) bits.push(`title: ${a.arc_title}`);
  if (a.arc_person) bits.push(`person: ${a.arc_person}`);
  if (a.arc_text) bits.push(`text: ${a.arc_text}`);
  if (a.arc_from || a.arc_to) bits.push(`${a.arc_from || "…"}–${a.arc_to || "…"}`);
  if (a.arc_genre) bits.push(a.arc_genre);
  if (a.arc_type) bits.push(a.arc_type);
  if (a.arc_free) bits.push("open access");
  if (a.arc_sort) bits.push(a.arc_sort === "asc" ? "oldest first, dated records only" : "newest first, dated records only");
  return bits.length ? ` · ${esc(bits.join(" · "))} · <button type="button" class="link" id="arc-adv-reset">clear advanced</button>` : "";
}
function fillAdvForm() {
  const f = $("arc-adv-form");
  for (const [sel, list] of [["arc_genre", "genres"], ["arc_type", "types"]]) {
    const el = f.elements[sel];
    if (el.options.length === 1) {
      el.insertAdjacentHTML("beforeend", (vocab?.[list] || []).map((v) => `<option>${esc(v.name)}</option>`).join(""));
    }
  }
  for (const k of ADV) {
    const el = f.elements[k];
    if (el.type === "checkbox") el.checked = !!state.adv[k]; else el.value = state.adv[k] || "";
  }
  // Open the form when its fields are in use, or when someone arrives on the ARC tab with nothing to search yet.
  if (hasAdv() || state.adv.arc_sort || (state.tab === "arc" && !state.q && !state.arcArchive)) $("arc-advanced").open = true;
}
$("arc-adv-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  state.adv = Object.fromEntries(ADV.map((k) => {
    const el = f.elements[k];
    return [k, el.type === "checkbox" ? (el.checked ? "1" : "") : el.value.trim()];
  }).filter(([, v]) => v));
  state.q = $("q").value.trim();
  state.tab = "arc";
  writeUrl();
  runAll();
});
$("arc-adv-clear").addEventListener("click", () => { state.adv = {}; writeUrl(true); setTimeout(runAll); });

// ARC's genre tags are uneven (its Goblin Market records are tagged Citation, not Poetry), so each result
// set shows the genres it actually carries, and an empty advanced search says what dropping limits would give.
const genreName = new Map((vocab?.genres || []).flatMap((g) => g.ids.map((id) => [id, g.name])));
function renderGenreChips(agg) {
  const byName = {};
  for (const [id, n] of Object.entries(agg)) { const name = genreName.get(id); if (name) byName[name] = (byName[name] || 0) + n; }
  const top = Object.entries(byName).sort((a, b) => b[1] - a[1]).slice(0, 10);
  $("arc-genres").innerHTML = top.length > 1 && !state.adv.arc_genre
    ? `<span class="chips-label">Genres:</span> ` + top.map(([name, n]) =>
      `<button type="button" class="chip" data-arc-genre="${esc(name)}">${esc(name)} <span class="n">${n.toLocaleString()}</span></button>`).join("")
    : "";
}
async function loosenHint(params, run) {
  const a = state.adv;
  if (!(a.arc_genre || a.arc_type || a.arc_from || a.arc_to)) return;
  const p = new URLSearchParams(params);
  for (const k of ["t_genres.id", "t_types.id", "r_years", "s_years", "page", "a_terms_arch", "a_terms_gen"]) p.delete(k);
  p.set("page-size", "0");
  try {
    const n = (await (await fetch(`${API}?${p}`)).json()).meta.total;
    if (run !== arcRun || !n) return;
    $("arc-summary").insertAdjacentHTML("beforeend", ` <button type="button" class="link" id="arc-loosen">${plural(n, "record")} without the genre, type and year limits</button>`);
  } catch { /* the hint is optional */ }
}

async function searchArc(next = false) {
  const run = next ? arcRun : ++arcRun;
  if (!next) { arcPage = 0; $("arc-results").innerHTML = ""; $("arc-archives").innerHTML = ""; $("arc-genres").innerHTML = ""; }
  if (!state.q && !state.arcArchive && !hasAdv()) { $("arc-summary").textContent = "Enter a search, or use Advanced search, to query the ARC catalog."; return; }
  arcPage++;
  const params = new URLSearchParams({ "t_federations.id": config.corpora.nines_federation_id, "page-size": PAGE, page: arcPage });
  if (state.q) params.set("q", state.q);
  if (state.arcArchive) params.set("t_archive.id", state.arcArchive);
  advParams(params);
  if (arcPage === 1) { params.set("a_terms_arch", "archive.id"); params.set("a_terms_gen", "genres.id"); }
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
      ? `${plural(arcTotal, "record")}${esc(scoped)}${state.arcArchive ? ` · <button type="button" class="link" id="arc-unscope">search all archives</button>` : ""}${advSummary()}`
      : `No records${esc(scoped)}${advSummary()}.`;
    if (!arcTotal) loosenHint(params, run);
    renderGenreChips(data.meta.aggregations?.gen || {});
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
  // These controls disappear when used, so send focus to the results summary that announces the new results.
  if (e.target.closest("[data-arc-archive], [data-arc-genre], #arc-unscope, #arc-loosen, #arc-adv-reset")) $("arc-summary").focus({ preventScroll: true });
  const chip = e.target.closest("[data-arc-archive]");
  if (chip) { state.arcArchive = chip.dataset.arcArchive; writeUrl(true); searchArc(); }
  if (e.target.id === "arc-unscope") { state.arcArchive = ""; writeUrl(true); searchArc(); }
  if (e.target.id === "arc-loosen") {
    for (const k of ["arc_genre", "arc_type", "arc_from", "arc_to", "arc_sort"]) delete state.adv[k];
    writeUrl(true); fillAdvForm(); searchArc(); return;
  }
  const g = e.target.closest("[data-arc-genre]");
  if (g) { state.adv.arc_genre = g.dataset.arcGenre; writeUrl(true); fillAdvForm(); searchArc(); return; }
  if (e.target.id === "arc-adv-reset") { state.adv = {}; writeUrl(true); fillAdvForm(); searchArc(); }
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
  fillAdvForm();
  const active = state.q || Object.keys(state.filters).length || hasRange() || state.arcArchive || hasAdv() || state.tab === "arc";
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
