// Archive directory: filters the list by words, category, and the labels chosen in the key.
const $ = (id) => document.getElementById(id);
const cards = [...document.querySelectorAll(".archive-card")], labels = [...document.querySelectorAll(".key-label")];
const KINDS = ["access", "links", "search"];
const params = new URLSearchParams(location.search), chosen = {};
$("dir-q").value = params.get("q") || "";
$("dir-cat").value = params.get("category") || "";
for (const k of KINDS) { const v = params.get(k); if (labels.some((b) => b.dataset.kind === k && b.dataset.value === v)) chosen[k] = v; }
if (params.get("open") === "1") chosen.access ||= "free"; // addresses from before the key
if (matchMedia("(max-width: 700px)").matches && !Object.keys(chosen).length) $("key").open = false;

function apply() {
  const q = $("dir-q").value.trim().toLowerCase(), cat = $("dir-cat").value, picked = KINDS.filter((k) => chosen[k]);
  let shown = 0;
  for (const c of cards) {
    const ok = (!q || c.dataset.name.includes(q)) && (!cat || c.dataset.category === cat) && picked.every((k) => c.dataset[k] === chosen[k]);
    c.hidden = !ok;
    if (ok) shown++;
  }
  for (const b of labels) b.setAttribute("aria-pressed", String(chosen[b.dataset.kind] === b.dataset.value));
  $("dir-count").textContent = `${shown} of ${cards.length} archives`;
  $("dir-clear").hidden = !(q || cat || picked.length);
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (cat) p.set("category", cat);
  for (const k of picked) p.set(k, chosen[k]);
  history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
}
$("dir-filters").addEventListener("input", apply);
$("dir-filters").addEventListener("submit", (e) => e.preventDefault());
$("key").addEventListener("click", (e) => {
  const b = e.target.closest(".key-label");
  if (!b) return;
  const { kind, value } = b.dataset;
  if (chosen[kind] === value) delete chosen[kind]; else chosen[kind] = value; // one of each kind; press again to undo
  apply();
});
$("dir-clear").addEventListener("click", () => {
  $("dir-q").value = ""; $("dir-cat").value = "";
  for (const k of KINDS) delete chosen[k];
  apply();
  $("dir-q").focus();
});
// The labels lie above the card's link so that they can be pointed at; a click on one still opens the card.
$("archive-list").addEventListener("click", (e) => {
  if (!e.target.closest(".labels")) return;
  const link = e.target.closest(".archive-card").querySelector("h2 a");
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }));
});
// Escape puts an explanation away until the pointer moves to another label.
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.classList.add("tips-off"); });
document.addEventListener("pointerover", (e) => { if (e.target.closest(".labels li")) document.body.classList.remove("tips-off"); });
apply();
