// Archive directory: filters the list by words, category and access.
const $ = (id) => document.getElementById(id);
const cards = [...document.querySelectorAll(".archive-card")];
const params = new URLSearchParams(location.search);
$("dir-q").value = params.get("q") || "";
$("dir-cat").value = params.get("category") || "";
$("dir-access").value = params.get("access") || (params.get("open") === "1" ? "free" : ""); // "open" is from older addresses
for (const id of ["dir-cat", "dir-access"]) if ($(id).selectedIndex < 0) $(id).value = "";

function apply() {
  const q = $("dir-q").value.trim().toLowerCase(), cat = $("dir-cat").value, access = $("dir-access").value;
  let shown = 0;
  for (const c of cards) {
    const ok = (!q || c.dataset.name.includes(q)) && (!cat || c.dataset.category === cat) && (!access || c.dataset.access === access);
    c.hidden = !ok;
    if (ok) shown++;
  }
  $("dir-count").textContent = `${shown} of ${cards.length} archives`;
  $("dir-clear").hidden = !(q || cat || access);
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (cat) p.set("category", cat);
  if (access) p.set("access", access);
  history.replaceState(null, "", `${location.pathname}${p.toString() ? `?${p}` : ""}`);
}
$("dir-filters").addEventListener("input", apply);
$("dir-filters").addEventListener("submit", (e) => e.preventDefault());
$("dir-clear").addEventListener("click", () => {
  for (const id of ["dir-q", "dir-cat", "dir-access"]) $(id).value = "";
  apply();
  $("dir-q").focus();
});
apply();
