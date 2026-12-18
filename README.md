# NINES

A static rebuild of NINES (Nineteenth-Century Scholarship Online): one search across reputable nineteenth-century archives.
No server and no database. The site is generated from data files and published free on GitHub Pages.

Catalog data comes from the Advanced Research Consortium (ARC), served from Corpora at Texas A&M's Center of Digital
Humanities Research (CoDHR), used with their permission.

## What the site does

| Part | How it works |
|---|---|
| **NINES core search** | About 115k records from the 46 peer-reviewed projects. [Pagefind](https://pagefind.app/) matches the text in the browser; filters and counts (archive, decade, genre, type, access) come from `data/facets.json`, a compact table built alongside the index, because Pagefind's own facet counting takes seconds per search at this size. |
| **Full ARC catalog** | Live queries to ARC's Corpora API (it allows cross-site requests) for all 850k+ NINES records, including library catalogs and subscription collections. |
| **Search inside the archives** | Sends the query to each archive's own search page, or to a web search limited to that site. |
| **Archive directory** | One page per archive with coverage, open-access share and how well its record links still work. |

## Layout

```
data/
  config.yaml          site settings, Corpora endpoint, which archives form the core index
  archives/*.yaml      one file per archive: the curated directory (edit these by hand or by pull request)
  rewrites.yaml        URL rules that repair links for archives that moved
scripts/
  fetch-records.mjs    downloads core records from Corpora into cache/records/ (works around the API's 10k-hit cap)
  build.mjs            writes dist/: pages, the Pagefind index and JSON for the browser
  seed-archives.mjs    one-time seeding of data/archives/ from the December 2026 survey
src/
  templates.mjs        page templates
  shared.mjs           helpers used by both the build and the browser
  assets/              search.js, directory.js, style.css
.github/workflows/deploy.yml   builds and publishes to GitHub Pages
```

## Running it locally

```bash
npm install
npm run fetch      # about 115k records from ARC; takes a while, results are cached in cache/
npm run build      # writes dist/
npm run serve      # http://localhost:8790
```

`node scripts/fetch-records.mjs rossetti blake` refetches only the archives you name.

## Editing the directory

Each archive lives in `data/archives/<handle>.yaml`. Common edits:

- **`description`**: a sentence or two shown on the archive's page.
- **`homepage`**: the current address, when a project has moved.
- **`search_url`**: the archive's own search, with `{q}` where the query goes, e.g. `https://example.org/search?q={q}`.
  Without one, the site falls back to a web search limited to the archive's domain. To find candidates,
  run `node scripts/find-search-forms.mjs` (add `--all` to recheck archives that already have one): it reads each
  homepage's search form, runs it with a word from the archive's own record titles and with a nonsense word, and
  writes what it found to `cache/search-forms.json`. Check a candidate in a browser, then record it with
  `node scripts/set-search-url.mjs <handle> "<url>" "<how you checked it>"`, which also writes `search_verified`.
  Don't use a search that isn't limited to the archive (a publisher-wide or Flickr-wide search, for instance).
- **`include: false`**: hides an archive from the site.
- **Adding an archive** that isn't in ARC: create a new YAML file with `name`, `handle`, `category`, `homepage` and
  `search_url`. It will appear in the directory and in "Search inside the archives".

Which archives get the full static index is set by `core.categories` in `data/config.yaml`.

## Fixing broken links

Add a rule to `data/rewrites.yaml` (a regular expression and its replacement) once you've confirmed in a browser that the
new URL reaches the right record. Rules apply both to the core index and to live ARC results. Archives whose links are
mostly broken get an Internet Archive "archived copy" link in results.

## Publishing

1. Push this repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Each push to `main` rebuilds the site. A weekly run, or a manual run with *refresh* ticked, fetches fresh records from ARC.
4. For the custom domain, point the domain's DNS at GitHub Pages and set it under **Settings → Pages**. `dist/CNAME` is
   written from `site.domain` in `data/config.yaml`.
