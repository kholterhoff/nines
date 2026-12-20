// "Did you mean": finds the likely spelling of a misspelled search word among the words of the catalog's titles and names
// (data/words.json, loaded only when a search finds little). No page elements are touched here, so Node can test it.
const fold = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Letters to add, drop, change or swap to turn one word into the other; gives up above `most`.
export function distance(a, b, most = 2) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before = [], last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > most) return most + 1;
    before = last; last = row;
  }
  return last[b.length];
}

// list: { words: "rossetti browning ...", counts: [26000, 900, ...] }
export function speller(list) {
  const words = list.words.split(" "), count = new Map(words.map((w, i) => [w, list.counts[i]]));
  const known = (w) => Math.max(count.get(w) || 0, count.get(w.replace(/s$/, "")) || 0, count.get(`${w}s`) || 0);
  function better(word) {
    const w = fold(word);
    if (w.length < 4 || !/^[a-z]+$/.test(w)) return null;
    const need = Math.max(10, known(w) * 20), most = w.length > 6 ? 2 : 1;
    let best = null, top = 0;
    for (const c of words) {
      const n = count.get(c);
      if (n < need || Math.abs(c.length - w.length) > most || c === w) continue;
      const d = distance(w, c, most);
      if (d > most) continue;
      // One slip is far likelier than two, and the first letter is seldom the wrong one.
      const score = n / (d === 2 ? 50 : 1) / (c[0] === w[0] ? 1 : 10);
      if (score > top) { top = score; best = c; }
    }
    return best;
  }
  const WORD = /[\p{L}\p{M}]+(?:['’]\p{L}+)?\*?/gu;
  const bare = (m) => (m.endsWith("*") ? "" : m.replace(/['’]s$/u, ""));
  return {
    // The words that look misspelled, each with its likely spelling. Titles and names alone can't settle it ("wuthering"
    // is in none of them), so the caller checks how often each is found.
    doubts(text) {
      const out = new Map();
      for (const [m] of String(text || "").matchAll(WORD)) { const w = bare(m), to = w && !/['’]/.test(w) && better(w); if (to) out.set(w, to); }
      return out;
    },
    // The text with those words changed and all else as typed.
    apply: (text, fixes) => String(text || "").replace(WORD, (m) => {
      const w = bare(m), to = fixes.get(w);
      return to ? (/^\p{Lu}/u.test(w) ? to[0].toUpperCase() + to.slice(1) : to) + m.slice(w.length) : m;
    }),
  };
}
