# NINES

A static rebuild of NINES (Nineteenth-Century Scholarship Online): one search across reputable nineteenth-century archives.
No server and no database. The site is generated from data files and published free on GitHub Pages.

Catalog data comes from the Advanced Research Consortium (ARC), served from Corpora at Texas A&M's Center of Digital
Humanities Research (CoDHR), used with their permission.

## What the site does

| Part | How it works |
|---|---|
| **NINES core search** | About 143k records: 115k from ARC's 46 peer-reviewed projects, plus projects outside ARC whose open data is harvested (see below; so far At the Circulating Library's 28k novels). [Pagefind](https://pagefind.app/) matches the text in the browser. For an unquoted search of two or more words, records containing the exact phrase move to the front (so "lyrical ballads" puts the edition of *Lyrical Ballads* first); the ordinary results show at once and are reordered when the phrase search finishes, which can take a second for very common words. See `phraseQuery` in `src/shared.mjs`. filters and counts (year range, record links, archive, decade, genre, type, people, access) come from `data/facets.json`, a compact table built alongside the index, because Pagefind's own facet counting takes seconds per search at this size. The People filter has its own table, `data/people.json` (names on at least five records, publishers left out), which loads beside the first results so it never delays them. |
| **Full ARC catalog** | Live queries to ARC's Corpora API (it allows cross-site requests) for all 850k+ NINES records, including library catalogs and subscription collections. Advanced search adds title, person and full-text fields (every word must match; quotes make a phrase; `word*` matches beginnings), a year range, genre, type, open access and date sorting. The genre and type menus come from `data/arc-vocab.json`, fetched from ARC at build time with its misspelled and differently capitalized variants merged (the last good copy is kept in `cache/arc-vocab.json`). ARC's genre tags are uneven, so results show the genres they actually carry, and an empty advanced search offers the count without its genre, type and year limits. |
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
  harvest.mjs          downloads open data from projects outside ARC into cache/records/ (adapters in harvesters/)
  build.mjs            writes dist/: pages, the Pagefind index and JSON for the browser
  check-links.mjs      rechecks homepages and sampled record links; updates each archive's health: block
  find-search-forms.mjs  finds and tests candidate search_url values
  gather-about.mjs     collects archives' own About text as notes for descriptions
  set-search-url.mjs   records a checked search_url
  seed-archives.mjs    one-time seeding of data/archives/ from the December 2026 survey
reports/link-health.md the latest link-health report
src/
  templates.mjs        page templates
  shared.mjs           helpers used by both the build and the browser
  assets/              search.js, directory.js, style.css
.github/workflows/deploy.yml       builds and publishes to GitHub Pages
.github/workflows/link-health.yml  monthly link check, proposed as a pull request (or an issue)
```

## Running it locally

```bash
npm install
npm run fetch      # about 115k records from ARC; takes a while, results are cached in cache/
npm run harvest    # open data from projects outside ARC (At the Circulating Library), also cached
npm run build      # writes dist/
npm run serve      # http://localhost:8790
```

`node scripts/fetch-records.mjs rossetti blake` refetches only the archives you name.

## Editing the directory

Each archive lives in `data/archives/<handle>.yaml`. Common edits:

- **`description`**: a sentence or two, in your own words, shown on the archive's page and directory card (and
  searched by the directory filter). `description_source` says where it came from; the ones marked "from general
  knowledge" were written without access to the site and are the first to check. `node scripts/gather-about.mjs`
  collects each archive's own meta description and About-page paragraphs into `cache/about.json` as notes.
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

## Adding a project's own data to the core index

Projects outside ARC can be indexed here when they publish their data under terms that allow it. Give the
archive file a `harvest` block and write an adapter in `scripts/harvesters/<source>.mjs` that returns records in
the same shape as ARC's (`id`, `title`, `url`, `agents`, `years`, `genres`, `types`, `free`, and optional
`text` that is searchable but not shown). For example, `data/archives/atcl.yaml`:

```yaml
harvest:
  source: atcl                 # scripts/harvesters/atcl.mjs
  data: https://www.victorianresearch.org/atcl/snapshots.php
  snapshot: https://www.victorianresearch.org/atcl/snapshots/20260802_snapshot_version_14.0.zip  # fallback
  license: CC BY 4.0
  license_url: https://creativecommons.org/licenses/by/4.0/
  credit: Troy J. Bassett, At the Circulating Library, a Database of Victorian Fiction, 1837–1901
```

`npm run harvest` fetches any source not yet in `cache/records/` (`--refresh` refetches all of them; naming a
handle refetches just that one) and logs the data version in `cache/harvest.json`. The build then indexes it
like any core archive, and the home, About and archive pages credit the source and its licence. The deploy
workflow harvests missing sources on every run and refreshes them all in the weekly scheduled run. The link
checker samples harvested records the same way it samples ARC's.

A source that can't be harvested doesn't stop the deploy: the run shows a warning and keeps that source's cached
records (or builds without it). ATCL's snapshots page has come back without its download links from GitHub's
servers, so `snapshot` names the version to use then; update it when ATCL publishes a new one. The records cache
is keyed on `data/config.yaml` minus its `site:` block, so editing site text doesn't make the deploy fetch and
harvest everything again.

Check the project's terms first. Epsilon, for example, does not allow bulk downloads (its rights page asks
people to get in touch instead), so it stays a search link.

| Source | Data | Licence | Records |
|---|---|---|---|
| At the Circulating Library | official snapshots (authors.csv, titles.csv); pseudonyms and maiden names are searchable | CC BY 4.0 | 27,869 novels |

## Fixing broken links

Add a rule to `data/rewrites.yaml` (a regular expression and its replacement) once you've confirmed in a browser that the
new URL reaches the right record. Rules apply both to the core index and to live ARC results. Archives whose links are
mostly broken get an Internet Archive "archived copy" link in results.

## Link health

`node scripts/check-links.mjs` opens each archive's homepage and 10 random record links from ARC (after the rewrite
rules, so it tests what readers see), sorts each link into *resolve*, *fixable by rule* (works only because of a rule),
*generic page* (lands on the front page), *paywall*, *unverified* (blocked by a bot check, or a JavaScript page whose
content can't be confirmed) or *dead*, and rewrites the
`health:` block in each archive file. These drive the labels in the directory ("Links work", "Most links broken").

It also writes `reports/link-health.md`: what changed since the last check, homepages that didn't load, and possible
rewrite rules. For archives whose links are mostly dead it tries switching to https and to the host the homepage now
redirects to; any fix that revives at least half the dead links tested is suggested. Check one in a browser before
adding it to `data/rewrites.yaml`. Options: `--sample 20` for more links per archive, `--dry-run` to leave the archive
files alone, or name handles to check just those. Per-link details go to `cache/link-check.json`. A run on named handles writes `cache/link-health-partial.md` and
`cache/link-check-partial.json` instead, leaving the full report alone.

Some sites turn every automated request away. *19*, for example, sits behind an Anubis "making sure you're not a
bot" page, so the checker can only ever call its links *unverified*. For such a site, open its record links in a
browser and record the result by hand as `health.browser_check` (`checked`, `sampled`, `record_links_pct`, `note`;
see `data/archives/nineteen.yaml`). While the automated result is mostly *unverified* and the browser check is under a
year old, the monthly check keeps the browser figures, and the archive page says they come from a browser check.
Re-check such sites in a browser once a year.

The **Link health** workflow runs this on the 3rd of each month (or by hand under Actions) and puts the changes on a
`link-health/<date>` branch for review. It opens a pull request if Settings → Actions → General → "Allow GitHub Actions
to create and approve pull requests" is on, and otherwise an issue linking to the branch. Samples are small, so one
archive moving between "Links work" and "Some links work" is normal; a jump to "Most links broken" is worth a look.

## Checking search results

`data/test-queries.yaml` lists searches with the results a reader should get, for example that "goblin market"
puts a *Goblin Market* record first, or that "bronte" and "brontë" find the same records. After a build:

```
npm run test:search
```

runs them against the built index in Node (no browser needed) and prints each search's result count, where the
expected record ranked and how long it took. Checks marked `known: true` are problems already recorded: they are reported but
don't fail the run. (The first two, *Lyrical Ballads* ranking 6th for "lyrical ballads" and the pseudonym "ross
neil" ranking 38th, were fixed by ranking phrase matches first.) The checks use the same ranking as the site. Add a check before
changing how results are ranked, and remove `known` once a fix makes it pass. The deploy workflow runs the same
checks and puts the table on the run's summary page; a failure marks the run but doesn't stop the deploy.

The **Record links** filter in the core search comes from each archive's latest link check (see "Link health"),
not from checking each record.

## Accessibility

The site aims for WCAG 2.2 AA. As of December 2026 the search, ARC, archive-directory, archive and About pages
pass an [axe-core](https://github.com/dequelabs/axe-core) scan (WCAG 2.0–2.2 A/AA and best-practice rules) in
both light and dark mode, have no sideways scrolling at 320 px wide, and were checked by keyboard: a skip link,
filters that keep keyboard focus when the panel redraws (or move it to the results summary, a live region, when
the control goes away), and tabs operated with the arrow keys. Not yet done: a full pass with a screen reader
(VoiceOver/NVDA) and 200% text-only zoom. When changing the search page, keep focus where the reader was after
anything redraws, and keep new buttons at 4.5:1 contrast in both colour schemes.

## Publishing

1. Push this repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Each push to `main` rebuilds the site. A weekly run, or a manual run with *refresh* ticked, fetches fresh records from ARC.
4. For the custom domain, point the domain's DNS at GitHub Pages and set it under **Settings → Pages**. `dist/CNAME` is
   written from `site.domain` in `data/config.yaml`.
