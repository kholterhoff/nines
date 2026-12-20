// Written into the head of the search page by scripts/build.mjs, so its data starts downloading at once rather than after
// the scripts. `files` is each file's fingerprint: a file is kept on the reader's computer and not asked for again until a
// new version of the site changes it. (GitHub Pages lets browsers keep files for ten minutes only.)
window.NINES = ((base, files) => {
  const store = window.caches ? caches.open("nines-data").catch(() => null) : Promise.resolve(null);
  const address = (path) => new URL(`${base}${path}${files[path] ? `?v=${files[path]}` : ""}`, location.href).href;
  const started = new Map();
  async function get(path, options) {
    const url = address(path), kept = files[path] ? await store : null;
    const hit = await kept?.match(url).catch(() => null);
    if (hit) try { return await hit.json(); } catch { /* damaged: get it again */ }
    const res = await fetch(url, options);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    kept?.put(url, res.clone()).catch(() => {}); // no room is no matter
    return res.json();
  }
  // Each file once per visit; a failed one can be asked for again.
  const load = (path, options) => {
    if (!started.has(path)) started.set(path, get(path, options).catch((e) => { started.delete(path); throw e; }));
    return started.get(path);
  };
  const tidy = async () => {
    const kept = await store, now = new Set(Object.keys(files).map(address));
    for (const r of (await kept?.keys()) || []) if (r.url.startsWith(address("data/")) && !now.has(r.url)) await kept.delete(r);
  };
  const first = ["config", "archives", "rewrites", "arc-vocab", "accents", "copies", "names"].map((n) => `data/${n}.json`);
  for (const p of first) load(p).catch(() => {});
  load("data/harvested.json", { priority: "low" }).catch(() => {});
  return { load, tidy, first };
})(BASE, FILES);
