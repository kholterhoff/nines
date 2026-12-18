// At the Circulating Library (https://www.victorianresearch.org/atcl/): Troy J. Bassett publishes versioned
// snapshots of the database (authors.csv, titles.csv) under CC BY 4.0 on its snapshots page. This adapter
// downloads the newest snapshot and turns each title into a record in the same shape fetch-records.mjs
// writes for ARC records, so the build indexes it like any core archive.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { BROWSER_UA } from "../lib.mjs";

const SITE = "https://www.victorianresearch.org/atcl/";

// The snapshot CSVs are MySQL exports: quoted fields escape quotes with a backslash (\"), and an empty
// value is a bare NULL.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false, inQuotes = false;
  const end = () => { row.push(!quoted && field === "NULL" ? null : field); field = ""; quoted = false; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === "\\" && i + 1 < text.length) field += text[++i];
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') { inQuotes = true; quoted = true; }
    else if (ch === ",") end();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      end(); rows.push(row); row = [];
    } else field += ch;
  }
  if (field || row.length) { end(); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? null])));
}

async function latestSnapshot(fetchPage, pinned) {
  const html = (await fetchPage(`${SITE}snapshots.php`)) || "";
  const zips = [...html.matchAll(/href="(snapshots\/(\d{8})_snapshot_version_([\d.]+)\.zip)"/g)]
    .map((m) => ({ url: SITE + m[1], date: m[2], version: m[3] }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!zips.length) {
    // The page can come back without its links (it has from GitHub's servers): use the snapshot named in the archive file.
    const m = pinned?.match(/(\d{8})_snapshot_version_([\d.]+)\.zip$/);
    if (!m) throw new Error("no snapshot links found on the ATCL snapshots page, and no harvest.snapshot to fall back on");
    console.warn(`atcl: no snapshot links on the snapshots page; using ${pinned}`);
    return { url: pinned, date: m[1], version: m[2] };
  }
  return zips.at(-1);
}

const join = (...parts) => parts.filter((p) => p && p !== "NULL").join(" ");

export async function harvest({ workDir, fetchPage, archive }) {
  const snap = await latestSnapshot(fetchPage, archive?.harvest?.snapshot);
  const zip = path.join(workDir, path.basename(snap.url));
  if (!fs.existsSync(zip)) {
    const res = await fetch(snap.url, { headers: { "User-Agent": BROWSER_UA } });
    if (!res.ok) throw new Error(`snapshot download failed: HTTP ${res.status}`);
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  const out = path.join(workDir, "unzipped");
  fs.rmSync(out, { recursive: true, force: true });
  execFileSync("unzip", ["-q", "-o", zip, "-x", "__MACOSX/*", "-d", out]);
  const find = (name) => {
    const dir = fs.readdirSync(out).map((d) => path.join(out, d)).find((d) => fs.existsSync(path.join(d, name)));
    if (!dir) throw new Error(`${name} not found in ${path.basename(zip)}`);
    return fs.readFileSync(path.join(dir, name), "utf8");
  };
  const authors = new Map(parseCsv(find("authors.csv")).map((a) => [a.author_id, a]));
  const titles = parseCsv(find("titles.csv"));

  const records = [];
  for (const t of titles) {
    const a = authors.get(t.author_id) || {};
    const anon = a.author_id === "1" || a.last_name === "Anonymous";
    // ARC style: "Last, First Middle, birth-death (role)", which the site already knows how to read.
    const life = a.birth_year || a.death_year ? `${a.birth_year || ""}-${a.death_year || ""}` : "";
    const name = anon ? "Anonymous" : [a.last_name, join(a.first_name, a.middle_name), life].filter(Boolean).join(", ");
    const year = /^\d{4}$/.test(t.publication_year || "") ? Number(t.publication_year) : null;
    const publisher = join(t.publisher_name);
    const vols = Number(t.volumes) > 1 ? `${t.volumes} vols.` : null;
    records.push({
      id: `atcl-${t.title_id}`,
      title: t.title,
      url: `${SITE}show_title.php?tid=${t.title_id}&aid=${t.author_id}`,
      agents: [`${name} (author)`, ...(publisher ? [`${publisher} (publisher)`] : [])],
      date: year ? String(year) : null,
      years: year && year >= 1700 ? [year] : [],
      genres: ["Fiction"],
      types: ["Codex"],
      disciplines: ["Literature"],
      free: true,
      // Searchable but not shown: pseudonyms, maiden and legal names, place of publication, volumes.
      text: [a.alt_name, t.publisher_location, vols].filter((x) => x && x !== "NULL").join("; ") || undefined,
    });
  }
  return { records, version: `${snap.version} (${snap.date})`, source: snap.url };
}
