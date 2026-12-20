// Search page: one box, one list of results, one set of filters. Where the results come from is in sources.js.
import { esc, clean, plural, waybackUrl, copySearches, isLostLink, isArchivedCopy, isTitleSearch, copyPlace, launcherUrl, LINK_LABELS } from "./shared.mjs";
import { createSources, FACETS, PAGE, fold, hidesBroken, isEmpty, matchArchives, matchPieces, parseQuery, splitFields } from "./sources.js";
import { speller } from "./spell.js";
import { bibtex, citeText, coins, ris } from "./cite.js";

const here = new URL(".", import.meta.url);
const { load: loadJson, tidy, first } = window.NINES; // src/early.js, in the page's head
const [config, archives, rules, vocab, accents, copies, names] = await Promise.all(first.map((p) => loadJson(p)));
const base = config.base;
const $ = (id) => document.getElementById(id);

let pagefind;
const sources = createSources({
  config, archives, rules, vocab, accents, copies, names, loadJson,
  loadPagefind: () => (pagefind ||= (async () => {
    const pf = await import(new URL("pagefind/pagefind.js", here).href);
    await pf.options({ basePath: new URL("pagefind/", here).pathname });
    await pf.init();
    return pf;
  })()),
  loadFragment: async (id) => {
    const res = await fetch(new URL(`pagefind/fragment/en_${id}.pf_fragment`, here));
    const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
    return JSON.parse(text.replace(/^pagefind_dcd/, ""));
  },
});

// ---- state <-> URL -----------------------------------------------------------------------------
const FIELDS = ["q", "title", "by", "text", "from", "to", "sort", "broken"];
const blank = () => ({ q: "", title: "", by: "", text: "", from: "", to: "", sort: "", broken: "", filters: {} });
let state = blank();
// "author:" and "title:" typed in the main box go to the fields they name.
function moveFields() {
  const split = splitFields(state.q);
  state.q = split.q;
  for (const k of ["title", "by", "text"]) if (split[k]) state[k] = [state[k], split[k]].filter(Boolean).join(" ");
}
const yearOk = (v) => (/^\d{3,4}$/.test(v) ? v : "");
function tidyYears() {
  state.from = yearOk(state.from); state.to = yearOk(state.to);
  if (state.from && state.to && +state.from > +state.to) [state.from, state.to] = [state.to, state.from];
}
// Links made before the three searches became one: their names for the same things.
const OLD = { arc_title: "title", arc_person: "by", arc_text: "text", arc_from: "from", arc_to: "to", arc_sort: "sort" };
function readUrl() {
  const p = new URLSearchParams(location.search);
  state = blank();
  for (const k of FIELDS) state[k] = (p.get(k) || "").trim();
  for (const [key] of FACETS) { const v = p.getAll(key).filter(Boolean); if (v.length) state.filters[key] = v; }
  for (const [old, k] of Object.entries(OLD)) if (p.get(old) && !state[k]) state[k] = p.get(old);
  if (state.filters.links) state.filters.links = state.filters.links.map((v) => (v === "Subscription site" ? LINK_LABELS.subscription : v)); // its old name
  if (state.filters.person) state.filters.person = [...new Set(state.filters.person.map(sources.personShown))];
  if (p.get("arc_genre")) state.filters.genre ||= [p.get("arc_genre")];
  if (p.get("arc_type")) state.filters.type ||= [p.get("arc_type")];
  if (p.get("arc_free")) state.filters.access ||= ["Open access"];
  const old = p.get("arc_archive") && archives.find((a) => a.corpora_id === p.get("arc_archive"));
  if (old) state.filters.archive ||= [old.name];
  moveFields();
  if (!["asc", "desc"].includes(state.sort)) state.sort = "";
  if (state.broken !== "show") state.broken = "";
  tidyYears();
}
function address(s) {
  const p = new URLSearchParams();
  for (const k of FIELDS) if (s[k]) p.set(k, s[k]);
  for (const [k, vs] of Object.entries(s.filters)) vs.forEach((v) => p.append(k, v));
  return `${location.pathname}${p.toString() ? `?${p}` : ""}`;
}
const writeUrl = () => history.pushState(null, "", address(state));
const setFilter = (key, values) => { if (values.length) state.filters[key] = values; else delete state.filters[key]; };

// ---- the form ----------------------------------------------------------------------------------
const form = $("search-form");
const TEXTS = ["q", "title", "by", "text", "from", "to"];
const MENUS = {
  genre: (vocab?.genres || []).map((v) => v.name), type: (vocab?.types || []).map((v) => v.name),
  archive: archives.filter((a) => a.corpora_id || a.core).map((a) => a.name).sort((a, b) => a.localeCompare(b)),
};
for (const [key, names] of Object.entries(MENUS)) form.elements[key].insertAdjacentHTML("beforeend", names.map((n) => `<option>${esc(n)}</option>`).join(""));
function fillForm() {
  for (const k of TEXTS) form.elements[k].value = state[k];
  for (const key of Object.keys(MENUS)) {
    const el = form.elements[key], v = state.filters[key] || [];
    el.querySelector("[data-several]")?.remove();
    // The menus hold one choice; the filters beside the results can hold several.
    if (v.length > 1) el.insertAdjacentHTML("beforeend", `<option data-several value="*">${v.length} chosen in the filters</option>`);
    el.value = v.length > 1 ? "*" : v[0] || "";
  }
  form.elements.open.checked = (state.filters.access || []).join() === "Open access";
}
// Names to choose from in the Person box, fetched when it is first used.
let knownNames = [], namesAsked = false;
form.elements.by.addEventListener("focus", () => {
  if (namesAsked) return;
  namesAsked = true;
  loadJson("data/known-names.json").then((list) => { knownNames = list.map((name) => ({ name, words: fold(name).split(/[^\p{L}\p{N}]+/u) })); offerNames(); }).catch(() => { namesAsked = false; });
});
function offerNames() {
  const typed = fold(form.elements.by.value).split(/[^\p{L}\p{N}]+/u).filter(Boolean), out = [];
  if (typed.join("").length > 1) for (const n of knownNames) {
    if (typed.every((t) => n.words.some((w) => w.startsWith(t)))) out.push(n.name);
    if (out.length === 8) break;
  }
  $("known-names").innerHTML = out.map((n) => `<option value="${esc(n)}"></option>`).join("");
}
form.elements.by.addEventListener("input", offerNames);
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = form.elements;
  for (const k of Object.keys(find)) delete find[k]; // a new search starts with whole filter lists
  for (const k of TEXTS) state[k] = f[k].value.trim();
  // A name chosen from the list is that person, however the catalog writes it, so it goes to the People filter.
  if (knownNames.some((n) => n.name === state.by)) { setFilter("person", [...new Set([...(state.filters.person || []), state.by])]); state.by = ""; }
  moveFields();
  tidyYears();
  for (const key of Object.keys(MENUS)) if (f[key].value !== "*") setFilter(key, f[key].value ? [f[key].value] : []);
  if (f.open.checked) setFilter("access", ["Open access"]);
  else if ((state.filters.access || []).join() === "Open access") delete state.filters.access;
  writeUrl();
  run();
});
$("clear-form").addEventListener("click", () => { state = blank(); writeUrl(); run(); form.elements.q.focus(); });

// ---- results -----------------------------------------------------------------------------------
// `marked` means an archive's lost records are known one by one, so its other links can be trusted.
// A record whose link is probably broken gets no link on its title; it offers places to look for a copy instead.
function copyLinks(record) {
  const { url, archive } = record, copy = copyPlace(record.copy), found = copy ? [] : copySearches(record);
  const other = [archive.archived_copies && `<a href="${esc(waybackUrl(url))}">Archived copy</a> (if one was saved)`, `<a href="${esc(url)}">Original link</a> (probably broken)`];
  // The title stays unlinked: this is the same work, but not the scan the collection holds, and the reader is told so.
  return `${copy ? `<p class="free-copy"><a href="${esc(copy.url)}">Free copy at the ${esc(copy.name)}</a> (a different scan, not the one in this collection${archive.copy_note ? `; ${esc(archive.copy_note)}` : ""})</p>` : ""}
  <p class="small">${[found.length && `Find a copy: ${found.map(([name, u]) => `<a href="${esc(u)}">${name}</a>`).join(", ")}`, ...other].filter(Boolean).join(" · ")}</p>`;
}
// The search's own words, marked where they show.
const mark = (text, ...asked) => matchPieces(text, asked.filter(Boolean)).map(([t, hit]) => (hit ? `<mark>${esc(t)}</mark>` : esc(t))).join("");
// When some of the words are nowhere to be seen in a result, say where they are.
function why({ found }) {
  if (!found) return "";
  if (found.words) return results?.any ? "" : `<p class="small why">${found.words.map((w) => `“${esc(w)}”`).join(", ")} matched elsewhere in this record.</p>`;
  return `<p class="small why">${found.kind === "full" ? "In the full text" : "Also in this record"}: ${mark(found.text, state.q, found.kind === "full" && state.text)}</p>`;
}
const cited = []; // the records listed, in order: what the citation buttons save
function resultItem(record) {
  const { title, url, agents, date, archive, archiveName, types, access } = record;
  const from = archive?.name ? `<a href="${base}archives/${esc(archive.file)}/">${esc(archive.name)}</a>` : esc(clean(archiveName));
  const broken = url && archive && (isLostLink(url, archive.handle, rules) || (archive.health.links === "broken" && !archive.health.marked));
  const named = mark(title || "Untitled", state.q, state.title), n = cited.push({ ...record, lost: broken }) - 1;
  return `<li class="result">
  <h3>${broken ? named : `<a href="${esc(url || archive?.homepage || "#")}">${named}</a>`}</h3>
  ${agents ? `<p class="agents">${mark(agents, state.q, state.by)}</p>` : ""}
  <p class="meta">${[date && esc(date), from, types && esc(types)].filter(Boolean).join(" · ")}
  ${access === "subscription" ? '<span class="badge limited">Subscription</span>' : ""}${!broken && isArchivedCopy(url) ? ' <span class="badge">Internet Archive copy</span>' : ""}${!broken && isTitleSearch(url) ? ' <span class="badge">Shows all photos with this title</span>' : ""}</p>
  ${why(record)}
  ${broken ? copyLinks(record) : ""}
  <details class="cite"><summary>Cite<span class="visually-hidden"> ${esc(title || "Untitled")}</span></summary>
    <p>${esc(citeText(cited[n]))}</p>
    <p class="small"><button type="button" class="link" data-cite="ris" data-n="${n}">Save as RIS</button> · <button type="button" class="link" data-cite="bib" data-n="${n}">Save as BibTeX</button></p>
  </details>${coins(cited[n])}
</li>`;
}
function saveCitations(kind, records, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([kind === "ris" ? ris(records) : bibtex(records)], { type: kind === "ris" ? "application/x-research-info-systems" : "application/x-bibtex" }));
  a.download = `${name}.${kind}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$("results").addEventListener("click", (e) => {
  const { cite, n } = e.target.dataset;
  if (cite) saveCitations(cite, n ? [cited[n]] : cited, n ? "nines-record" : "nines-results");
});
// Say how many the buttons will save, and tell Zotero's browser button that the page has new records.
function citesChanged() {
  $("save-cites").hidden = !cited.length;
  $("save-count").textContent = `Save ${cited.length === 1 ? "this citation" : `these ${cited.length} citations`}:`;
  document.dispatchEvent(new Event("ZoteroItemUpdated", { bubbles: true }));
}
// What is limiting the results, each with a button to drop it.
function chips() {
  const list = [["title", "Title"], ["by", "Person"], ["text", "Full text"]].filter(([k]) => state[k]).map(([k, label]) => [`${label}: ${state[k]}`, k, ""]);
  if (state.from || state.to) list.push([state.from && state.to ? `${state.from}–${state.to}` : state.from ? `From ${state.from}` : `To ${state.to}`, "years", ""]);
  for (const [key, label] of FACETS) for (const v of state.filters[key] || []) list.push([["archive", "links", "access", "decade"].includes(key) ? v : `${label}: ${v}`, key, v]);
  $("chips").innerHTML = list.map(([text, key, v]) => `<button type="button" class="chip" data-drop="${esc(key)}" data-value="${esc(v)}"><span class="visually-hidden">Remove </span>${esc(text)} <span aria-hidden="true">×</span></button>`).join("")
    + (list.length > 1 ? ` <button type="button" class="link" data-drop="all">Clear all</button>` : "");
}
$("chips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-drop]");
  if (!b) return;
  const key = b.dataset.drop;
  if (key === "all") state = { ...blank(), q: state.q, sort: state.sort, broken: state.broken };
  else if (key === "years") state.from = state.to = "";
  else if (state.filters[key]) setFilter(key, state.filters[key].filter((v) => v !== b.dataset.value));
  else state[key] = "";
  writeUrl();
  run();
  // The button is gone: go to the results summary, which announces the new count, or back to the box.
  if (isEmpty(state)) form.elements.q.focus(); else $("summary").focus({ preventScroll: true });
});

let current = 0, results = null, shown = 0;
async function run() {
  const id = ++current;
  fillForm();
  const active = !isEmpty(state);
  document.body.classList.toggle("searching", active);
  $("results").hidden = !active;
  if (!active) { results = null; shown = 0; cited.length = 0; $("list").innerHTML = ""; $("facets").innerHTML = ""; $("summary").textContent = ""; $("chips").innerHTML = ""; return; }
  $("sort").value = state.sort;
  chips();
  if (!shown) $("elsewhere").hidden = true; // nothing to sit below yet
  // Earlier results stay, dimmed, until the new ones arrive, so the page doesn't jump.
  $("results").setAttribute("aria-busy", "true");
  $("summary").textContent = "Searching…";
  $("notice").hidden = true;
  $("suggest").textContent = "";
  if (!shown) $("hidden-records").hidden = true;
  if (!shown) $("matches").hidden = true;
  let r, items;
  try {
    r = await sources.search(structuredClone(state));
    items = await r.next();
  } catch (err) {
    if (id !== current) return;
    console.error(err);
    renderElsewhere();
    renderMatches({});
    $("hidden-records").hidden = true;
    $("results").removeAttribute("aria-busy");
    $("list").innerHTML = ""; $("facets").innerHTML = ""; $("more").hidden = true; results = null; shown = 0; cited.length = 0; citesChanged();
    $("summary").textContent = "The search couldn't be reached just now. Please try again in a moment.";
    return;
  }
  if (id !== current) return;
  renderElsewhere();
  renderMatches(r.counts);
  results = r; shown = items.length;
  $("results").removeAttribute("aria-busy");
  cited.length = 0;
  $("list").innerHTML = items.map(resultItem).join("");
  citesChanged();
  $("more").hidden = shown >= r.total || items.length < PAGE;
  $("summary").textContent = r.total ? plural(r.total, "record") + (state.sort ? ", dated records only" : "") : "No records found.";
  const notes = [];
  if (r.partial) {
    notes.push("The main catalog can't be reached just now, so these results come from a smaller set of archives.");
    if (state.title || state.by || state.text) notes.push("Title, person and full-text words were looked for anywhere in each record.");
  }
  if (r.any) notes.push("No record has all of these words, so these have at least one of them.");
  if (!r.total) notes.push(emptyAdvice(!!r.counts.hidden));
  $("notice").innerHTML = notes.map((n) => `<p>${esc(n)}</p>`).join("");
  $("notice").hidden = !notes.length;
  renderHidden(r.counts);
  renderFacets(r.counts);
  suggestSpelling(id, r.any ? 0 : r.total);
}
// A search that finds little may be misspelled. Offer the likely spelling, but only once it is known to find more.
const FEW = 20;
let spelling;
async function suggestSpelling(id, found) {
  $("suggest").textContent = "";
  if (found >= FEW || !(state.q || state.title || state.by)) return;
  try {
    const spell = await (spelling ||= loadJson("data/words.json").then(speller).catch((e) => { spelling = null; throw e; }));
    const better = structuredClone(state), changed = [], keys = ["q", "title", "by"], fixes = new Map(keys.flatMap((k) => [...spell.doubts(state[k])]));
    // Keep a correction only when the catalog uses it far more than the word typed.
    await Promise.all([...fixes].map(async ([from, to]) => { const [a, b] = await Promise.all([sources.uses(from), sources.uses(to)]); if (b < a * 10) fixes.delete(from); }));
    for (const k of keys) { const t = spell.apply(state[k], fixes); if (t !== state[k]) { better[k] = t; changed.push(t); } }
    if (!changed.length || id !== current) return;
    const r = await sources.search(structuredClone(better));
    if (id !== current || r.any || r.total <= found * 2) return;
    $("suggest").innerHTML = `Did you mean <a href="${esc(address(better))}">${esc(changed.join(", "))}</a>? (${plural(r.total, "record")})`;
  } catch { /* a missing suggestion does no harm */ }
}
// How many records were left out because their links are broken, with a button to bring them in, or to leave them out again.
function renderHidden(counts) {
  const n = Object.values(counts.hidden || {}).reduce((a, b) => a + b, 0);
  const showing = state.broken === "show" && !state.filters.archive && !state.filters.links && counts.links?.[LINK_LABELS.broken];
  $("hidden-records").hidden = !n && !showing;
  $("hidden-text").textContent = showing ? `Including ${plural(showing, "record")} from archives where most links are broken.`
    : n ? `${plural(n, "more record")} ${n === 1 ? "is" : "are"} hidden, from archives where most links are broken.` : "";
  $("hidden-toggle").textContent = `${showing ? "Hide" : "Show"} ${(showing || n) === 1 ? "it" : "them"}`;
}
$("hidden-toggle").addEventListener("click", () => {
  state.broken = hidesBroken(state) ? "show" : "";
  writeUrl();
  run();
  $("summary").focus({ preventScroll: true });
});
function emptyAdvice(hidden) {
  if (hidden) return "The only matches are in archives where most links are broken.";
  return Object.keys(state.filters).length || state.from || state.to || state.title || state.by || state.text
    ? "Try removing one of the limits above: archives tag genres and dates unevenly, and only some supply full text."
    : "Check the spelling, try fewer words, or search the archives below on their own sites.";
}
$("more").addEventListener("click", async () => {
  const id = current, button = $("more");
  button.disabled = true;
  try {
    const items = await results.next();
    if (id !== current) return;
    $("list").insertAdjacentHTML("beforeend", items.map(resultItem).join(""));
    citesChanged();
    const firstNew = $("list").children[shown];
    shown += items.length;
    button.hidden = shown >= results.total || items.length < PAGE;
    firstNew?.querySelector("a").focus({ preventScroll: true }); // keyboard users carry on from the new results
  } catch { if (id === current) $("summary").textContent = "More results couldn't be loaded just now. Please try again."; }
  finally { button.disabled = false; }
});
$("sort").addEventListener("change", (e) => { state.sort = e.target.value; writeUrl(); run(); });

// ---- filters -----------------------------------------------------------------------------------
const LINK_ORDER = ["good", "site_up", "mixed", "unverified", "subscription", "broken", "site_down", "unknown"].map((k) => LINK_LABELS[k]);
const expanded = new Set();
const find = {}; // text typed in a filter's finder box
let filtersOpen = false, lastCounts = {};
// The panel is redrawn after every change, which would drop keyboard focus to the top of the page. Note which
// control had focus and put focus back on it afterwards.
function focusKey(el) {
  if (!el || !$("facets").contains(el)) return null;
  const d = el.dataset || {};
  if (d.facet) return `input[data-facet="${d.facet}"][value="${CSS.escape(el.value)}"]`;
  if (d.find) return `[data-find="${d.find}"]`;
  if (d.toggle) return `[data-toggle="${d.toggle}"]`;
  return "#facet-details > summary";
}
function renderFacets(counts) {
  lastCounts = counts;
  const keep = focusKey(document.activeElement);
  const html = FACETS.map(([key, label]) => {
    const selected = state.filters[key] || [];
    const entries = Object.entries({ ...Object.fromEntries(selected.map((v) => [v, 0])), ...counts[key] });
    if (!entries.length) return "";
    const rank = (v) => LINK_ORDER.indexOf(v);
    entries.sort(key === "decade" ? (a, b) => parseInt(a[0]) - parseInt(b[0]) : key === "links" ? (a, b) => rank(a[0]) - rank(b[0])
      : (a, b) => selected.includes(b[0]) - selected.includes(a[0]) || b[1] - a[1]);
    // Archives and people can run to hundreds, so they get a finder box, and render in full for it to search.
    const finder = ["archive", "person"].includes(key) && entries.length > 8;
    const limit = expanded.has(key) ? Infinity : 8, hint = key === "person" ? "Find a name" : "Find an archive";
    const items = (finder ? entries : entries.filter(([v], j) => j < limit || selected.includes(v))).map(([v, n], j) => `<li${finder && j >= limit ? " hidden" : ""}><label><input type="checkbox" data-facet="${key}" value="${esc(v)}"${selected.includes(v) ? " checked" : ""}>
      <span>${esc(v)}</span> <span class="n">${n.toLocaleString()}</span></label></li>`).join("");
    const box = finder ? `<input type="search" class="facet-find" data-find="${key}" placeholder="${hint}" aria-label="${hint}" value="${esc(find[key] || "")}">` : "";
    const more = entries.length > 8 ? `<button type="button" class="link" data-toggle="${key}">${expanded.has(key) ? "Show fewer" : `Show all ${entries.length.toLocaleString()}`}</button>` : "";
    const note = key === "links" ? `<p class="small facet-note">From the latest check of each archive.</p>` : "";
    return `<fieldset data-key="${key}"><legend>${label}</legend>${note}${box}<ul>${items}</ul>${more}</fieldset>`;
  }).join("");
  const n = Object.values(state.filters).reduce((s, v) => s + v.length, 0);
  // On narrow screens the filters fold away behind a summary so results come first.
  const open = window.matchMedia("(min-width: 801px)").matches || filtersOpen;
  $("facets").innerHTML = html ? `<details id="facet-details"${open ? " open" : ""}><summary>Filter results${n ? ` (${n})` : ""}</summary>${html}</details>` : "";
  $("facet-details")?.addEventListener("toggle", (e) => { filtersOpen = e.target.open; });
  for (const [key, text] of Object.entries(find)) if (text) findIn(key, text);
  if (keep) {
    const el = $("facets").querySelector(keep);
    if (el) { if (el.closest("li")?.hidden) el.closest("li").hidden = false; el.focus({ preventScroll: true }); }
    if (document.activeElement !== el) $("summary").focus({ preventScroll: true });
  }
}
function findIn(key, text) {
  const box = document.querySelector(`#facets fieldset[data-key="${key}"]`);
  if (!box) return;
  const want = fold(text.trim()), limit = expanded.has(key) ? Infinity : 8;
  let n = 0;
  [...box.querySelectorAll("li")].forEach((li, j) => {
    const match = want ? n < 50 && fold(li.querySelector("span").textContent).includes(want) : j < limit;
    if (match) n++;
    li.hidden = !match && !li.querySelector("input").checked;
  });
  const toggle = box.querySelector("[data-toggle]");
  if (toggle) toggle.hidden = !!want;
}
$("facets").addEventListener("input", (e) => {
  const key = e.target.dataset.find;
  if (key) { find[key] = e.target.value; findIn(key, find[key]); }
});
$("facets").addEventListener("change", (e) => {
  const box = e.target.closest("input[data-facet]");
  if (!box) return;
  const vals = new Set(state.filters[box.dataset.facet] || []);
  box.checked ? vals.add(box.value) : vals.delete(box.value);
  setFilter(box.dataset.facet, [...vals]);
  writeUrl();
  run();
  if (isEmpty(state)) form.elements.q.focus();
});
$("facets").addEventListener("click", (e) => {
  const t = e.target.dataset?.toggle;
  if (t) { expanded.has(t) ? expanded.delete(t) : expanded.add(t); renderFacets(lastCounts); }
});

// ---- archives that match the search themselves --------------------------------------------------
const MATCHES = 3;
let allMatches = false, matchedFor = "";
function renderMatches(counts) {
  const q = [state.q, state.title, state.by].filter(Boolean).join(" ");
  if (q !== matchedFor) { allMatches = false; matchedFor = q; }
  const found = state.filters.archive ? [] : matchArchives(archives, q);
  $("matches").hidden = !found.length;
  $("matches-list").innerHTML = found.slice(0, allMatches ? Infinity : MATCHES).map((a) => {
    const about = `${base}archives/${esc(a.file)}/`, down = !a.homepage || a.health.links === "site_down";
    const left = counts.hidden?.[a.name], n = left || counts.archive?.[a.name], own = !a.corpora_id && !a.core, url = own && !down && launcherUrl(a, q);
    const p = new URLSearchParams(location.search);
    p.append("archive", a.name);
    const action = n ? `<a href="?${esc(p)}">${n === 1 ? "Its 1 record" : `Its ${n.toLocaleString()} records`} ${left ? "with mostly broken links" : "in these results"}</a>`
      : url ? `<a href="${esc(url)}">Search it for “${esc(q)}”</a>${a.search_url ? "" : " (web search of its site)"}` : "";
    return `<li><a class="match-name" href="${down ? about : esc(a.homepage)}">${esc(a.name)}</a>
  ${a.description ? `<p class="match-about">${esc(a.description)}</p>` : ""}
  <p class="small">${[action, `<a href="${about}">About this archive</a>`].filter(Boolean).join(" · ")}</p></li>`;
  }).join("");
  $("matches-more").hidden = found.length <= MATCHES;
  $("matches-more").textContent = allMatches ? "Show fewer archives" : `Show all ${found.length} matching archives`;
}
$("matches-more").addEventListener("click", () => { allMatches = !allMatches; renderMatches(lastCounts); });

// ---- archives the list can't include -----------------------------------------------------------
// They supply no records, so the same search is offered on their own sites, likeliest first.
const outside = archives.filter((a) => !a.corpora_id && !a.core);
function renderElsewhere() {
  const q = [state.q, state.title, state.by, state.text].filter(Boolean).join(" ");
  $("elsewhere").hidden = !q;
  if (!q) return;
  const terms = parseQuery(q).map((t) => fold(t.phrase || t.word)).filter((w) => w.length > 3);
  const fit = (a) => {
    const name = fold(a.name), about = fold(a.description);
    return terms.reduce((n, w) => n + (name.includes(w) ? 3 : 0) + (about.includes(w) ? 1 : 0), 0);
  };
  $("elsewhere-list").innerHTML = outside.map((a) => [a, fit(a), launcherUrl(a, q)]).filter(([, , url]) => url)
    .sort(([a, x], [b, y]) => y - x || !!b.search_url - !!a.search_url || a.name.localeCompare(b.name))
    .map(([a, , url]) => `<li><a href="${esc(url)}">${esc(a.name)}</a> <span class="small">${a.search_url ? "its own search" : "web search of its site"}</span></li>`).join("");
}

// ---- start -------------------------------------------------------------------------------------
window.addEventListener("popstate", () => { readUrl(); run(); });
readUrl();
if (["title", "by", "text", "from", "to"].some((k) => state[k])) $("more-options").open = true;
run();
sources.preload().then(tidy).catch(() => {});
