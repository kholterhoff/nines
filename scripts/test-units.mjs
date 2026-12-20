// Checks the pieces of the search page that need no index and no connection: citations, the words marked in results,
// "author:" in the search box, and the repair of garbled letters.   npm run test:units
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./lib.mjs";

// The browser finds shared.mjs beside the other files, so lay them out that way.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nines-"));
for (const f of ["assets/sources.js", "assets/cite.js", "assets/spell.js", "shared.mjs"]) fs.copyFileSync(path.join(ROOT, "src", f), path.join(dir, path.basename(f)));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
const load = (f) => import(pathToFileURL(path.join(dir, f)).href);
const { splitFields, matchPieces } = await load("sources.js"), { citeText, ris, bibtex, coins } = await load("cite.js"), { clean } = await load("shared.mjs"), { speller, distance } = await load("spell.js");
fs.rmSync(dir, { recursive: true });

const marked = (t, ...q) => matchPieces(t, q).filter(([, hit]) => hit).map(([w]) => w);
const book = { title: 'Jane Eyre: "an" Autobiography & more', people: ["Brontë, Charlotte, 1816-1855 (author)", "Smith, Elder & Co. (publisher)", "Somebody (col)"], date: "Oct 1847", archiveName: "An Archive", url: "https://example.org/a?b=1&c=2", types: "Codex" };
const tests = {
  "prefixes go to their fields": () => {
    assert.deepEqual(splitFields('goblin author:rossetti title:"blessed damozel"'), { q: "goblin", title: '"blessed damozel"', by: "rossetti", text: "" });
    assert.deepEqual(splitFields("Author:“christina rossetti”"), { q: "", title: "", by: '"christina rossetti"', text: "" });
    assert.equal(splitFields("Poems: by the author: a tale").q, "Poems: by the author: a tale");
    assert.equal(splitFields("subtitle:x").q, "subtitle:x");
  },
  "words are marked": () => {
    assert.deepEqual(marked("Brontë's letters, and the letter", "bronte letters"), ["Brontë's", "letters", "letter"]);
    assert.deepEqual(marked("The Woman in White", "the woman in white"), ["Woman", "White"]);
    assert.deepEqual(marked("The Sonneteer", "sonnet*"), ["Sonneteer"]);
    assert.deepEqual(marked("Nothing", ""), []);
    assert.equal(matchPieces("a <b> & c", ["b"]).map(([t]) => t).join(""), "a <b> & c");
  },
  "garbled letters": () => {
    assert.equal(clean("Charlotte BrontÃ«'s PÃ¨re"), "Charlotte Brontë's Père");
    assert.equal(clean("wonâ€™t"), "won’t");
    assert.equal(clean("São Âge Ãb Brontë “ok”"), "São Âge Ãb Brontë “ok”");
  },
  "misspelled words": () => {
    const s = speller({ words: "rossetti letters tennyson brontes heights pater", counts: [9000, 5000, 900, 300, 80, 30] }), fix = (t) => s.apply(t, s.doubts(t));
    assert.equal(fix("Rosetti's leters"), "Rossetti's letters");
    assert.equal(fix('"wuthering hieghts" rossetti'), '"wuthering heights" rossetti');
    assert.equal(fix("tennyson letters, walter pater"), "tennyson letters, walter pater");
    assert.equal(fix("zzzzzz of 1860 tenyso*"), "zzzzzz of 1860 tenyso*");
    assert.equal(distance("teh", "the"), 1);
  },
  "citation text": () => assert.equal(citeText(book), "Brontë, Charlotte, 1816-1855. “Jane Eyre: 'an' Autobiography & more.” Smith, Elder & Co., Oct 1847. An Archive. https://example.org/a?b=1&c=2"),
  "a bare record still cites": () => { assert.equal(citeText({ title: "", agents: "", date: "", archiveName: "X", url: "", types: "" }), "“Untitled.” X."); assert.match(ris([{ title: "T" }]), /^TY  - GEN\r\nTI  - T\r\n/); },
  RIS: () => { const t = ris([book, { ...book, types: "" }]); assert.match(t, /TY  - BOOK\r\n[^]*AU  - Brontë, Charlotte, 1816-1855\r\nPB  - Smith, Elder & Co\.\r\nPY  - 1847\r\nDA  - Oct 1847/); assert.equal(t.match(/^ER  - /gm).length, 2); assert.doesNotMatch(t, /Somebody/); },
  BibTeX: () => { const t = bibtex([book, book]); assert.match(t, /^@book\{bronte18161855|^@book\{bronte1847jane,/); assert.match(t, /bronte1847jane-2,/); assert.match(t, /\\& more/); assert.equal(t.split("{").length, t.split("}").length); },
  "Zotero tags": () => { const t = coins(book); assert.match(t, /rft\.type=book/); assert.match(t, /rft\.date=Oct%201847/); assert.doesNotMatch(t.slice(27, -9), /["<>]/); },
};
let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log(`ok    ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.message}`); }
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
