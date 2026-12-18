// Archive directory: client-side filtering of the server-rendered list.
const $ = (id) => document.getElementById(id);
const cards = [...document.querySelectorAll(".archive-card")];
const params = new URLSearchParams(location.search);
$("dir-q").value = params.get("q") || "";
$("dir-cat").value = params.get("category") || "";
$("dir-links").value = params.get("links") || "";
$("dir-open").checked = params.get("open") === "1";

function apply() {
  const q = $("dir-q").value.trim().toLowerCase();
  const cat = $("dir-cat").value, links = $("dir-links").value, open = $("dir-open").checked;
  let shown = 0;
  for (const c of cards) {
    const ok = (!q || c.dataset.name.includes(q)) && (!cat || c.dataset.category === cat) &&
      (!links || c.dataset.links === links) && (!open || c.dataset.open === "100");
    c.hidden = !ok;
    if (ok) shown++;
  }
  $("dir-count").textContent = `${shown} of ${cards.length}`;
  const p = new URLSearchParams();
  if (q) p.set("q", q); if (cat) p.set("category", cat); if (links) p.set("links", links); if (open) p.set("open", "1");
  history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
}
$("dir-filters").addEventListener("input", apply);
$("dir-filters").addEventListener("submit", (e) => e.preventDefault());
apply();
