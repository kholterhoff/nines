# NINES

A static rebuild of NINES (Nineteenth-Century Scholarship Online): one search across reputable nineteenth-century archives.
No server and no database. The site is generated from data files and published free on GitHub Pages.

Catalog data comes from the Advanced Research Consortium (ARC), served from Corpora at Texas A&M's Center of Digital
Humanities Research (CoDHR), used with their permission.

## What the site does

| Part | How it works |
|---|---|
| **Search** | One box, one list of results and one set of filters for every archive that has records: ARC's, plus projects outside ARC whose open data is harvested (At the Circulating Library and Digital Victorian Periodical Poetry). The engine is `src/assets/sources.js`; the page around it is `src/assets/search.js`. It asks ARC's Corpora API live (the API allows cross-site requests) and searches the harvested records, `data/harvested.json`, in the browser, then merges the two with title matches first. Every word must match; quotes make a phrase; `word*` matches beginnings. If no record has every word, it shows records with any of them and says so. `author:` and `title:` in the box search those fields. The search's words are marked in each result; a word that doesn't show comes with a short passage from the record's full text, or a note. A search that finds fewer than 20 records gets a "did you mean" (`src/assets/spell.js`) when the catalog uses a similar word far more often and the corrected search finds more. Each result can be cited (text, RIS, BibTeX) and carries tags Zotero can read: `src/assets/cite.js`. |
| **Matching archives** | Up to three archives whose own name or description has every word of the search, shown above the records with a "show all" button (`matchArchives` in `sources.js`). Archives that supply no records come first, since they can't appear any other way. |
| **More options** | Title, person, full text, years, genre, type, archive and open access, under the search box. Genre, type, archive and open access are the same settings as the filters beside the results. The genre and type menus come from `data/arc-vocab.json`, fetched from ARC at build time with its misspelled and differently capitalized variants merged (the last good copy is kept in `cache/arc-vocab.json`). |
| **Fallback** | If ARC can't be reached, the site's own [Pagefind](https://pagefind.app/) index of the core archives (about 143k records) answers instead, with a note that the results are partial. Filter counts then come from `data/facets.json` and `data/people.json`. |
| **Also search these archives** | Archives with no records to search. Each link sends the query to the archive's own search page, or to a web search limited to its site. |
| **Archive directory** | One page per archive with coverage, open-access share and how well its record links still work. |

## Layout

```
data/
  config.yaml          site settings, Corpora endpoint, which archives form the core index
  archives/*.yaml      one file per archive: the curated directory (edit these by hand or by pull request)
  rewrites.yaml        URL rules that repair links for archives that moved
  copies/*.json        free copies found elsewhere for records of archives that can't be repaired
scripts/
  fetch-records.mjs    downloads core records from Corpora into cache/records/ (works around the API's 10k-hit cap)
  harvest.mjs          downloads open data from projects outside ARC into cache/records/ (adapters in harvesters/)
  build.mjs            writes dist/: pages, the Pagefind index and JSON for the browser (--pages skips the index)
  test-search.mjs      checks the fallback index
  test-live.mjs        checks the live search against ARC
  check-links.mjs      rechecks homepages and sampled record links; updates each archive's health: block
  find-search-forms.mjs  finds and tests candidate search_url values
  gather-about.mjs     collects archives' own About text as notes for descriptions
  set-search-url.mjs   records a checked search_url
  seed-archives.mjs    one-time seeding of data/archives/ from the December 2026 survey
reports/link-health.md the latest link-health report
src/
  templates.mjs        page templates
  shared.mjs           helpers used by both the build and the browser
  assets/              sources.js (search engine), search.js (search page), directory.js, style.css
.github/workflows/deploy.yml       builds and publishes to GitHub Pages
.github/workflows/link-health.yml  monthly link check, proposed as a pull request (or an issue)
```

## Running it locally

```bash
npm install
npm run fetch      # about 115k records from ARC; takes a while, results are cached in cache/
npm run harvest    # open data from projects outside ARC (see below), also cached
npm run build      # writes dist/; about 13 minutes, nearly all of it the index
node scripts/build.mjs --pages   # seconds: reuses the index already in dist/, for work on pages and styles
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
  `search_url`. It will appear in the directory and under "Also search these archives".

Which ARC archives go in the fallback index is set by `core.categories` in `data/config.yaml`.

## Adding a project's own data to the search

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

The search page starts all its downloads at once (`src/early.js`, written into its head) and keeps the data files in the
browser until a new version of the site changes them. The two largest, `data/harvested.json` and `data/facets.json`, are
packed and unpacked by `src/assets/pack.js`. If ARC is slow to answer, the backup index is fetched in the meantime.

`npm run names` finds people whose names are written several ways in the catalog ("H. Rider Haggard", "Haggard, H. Rider,
1856-1925") and writes `data/names.json`, so the People filter lists and searches them as one. It joins names only when they
are unlikely to belong to different people; `data/names-by-hand.yaml` adds the ones it can't work out. It also
writes `data/known-names.json`, the names suggested in the Person box. Run it after new sources are added. It needs a build in `dist/`.

`npm run harvest` fetches any source not yet in `cache/records/` (`--refresh` refetches all of them; naming a
handle refetches just that one) and logs the data version in `cache/harvest.json`. The build then adds it
to the search and the fallback index, and the About and archive pages credit the source and its licence. The deploy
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
| Digital Victorian Periodical Poetry | its poem listing for each periodical (the downloadable data has no titles or poets); periodicals and pseudonyms are searchable. Non-commercial licence, so ask the project before this site ever carries advertising or charges | CC BY-NC 4.0 | 19,383 poems |

## Fixing broken links

Add a rule to `data/rewrites.yaml` (a regular expression and its replacement) once you've confirmed in a browser that the
new URL reaches the right record. Rules apply to every search result.

When a rebuilt site gave every page a new number, no pattern can repair the links. Then the rule also names a list of old
and new numbers (`ids: links/pfaffs.json`, in `data/links/`), and `$1` in the replacement becomes the new number. Records
missing from the list had no certain match: they stay in the results, but without a title link, and offer searches for a
copy instead. A rule with `lost: true` in place of `replace` does the same for pages known to be gone.

When a site dropped its old pages altogether, a rule can point to the Internet Archive's copies (Romantic Circles Editions
does). Check first that nearly every page was saved: its CDX index lists all saved pages under an address. Results label
these links "Internet Archive copy".

Archives labelled "Most links broken" are left out of search results unless the reader clicks "Show them" or picks one of
those archives; the results say how many records were left out. When shown, their titles aren't links: each record offers
searches for a copy (WorldCat, HathiTrust, Google Books) and the original link. Add `archived_copies: true` to an archive
file to offer an Internet Archive link too; do that only after finding that most of a sample of its records were saved.
Once a rule fixes an archive's links, run the link checker on it: the new label brings its records back.

When a collection can't be repaired but the works in it are old enough to have been scanned elsewhere, a list in
`data/copies/` (named after the archive file, e.g. `AM_Poverty.json`) can give a free copy for single records. The record's
title still isn't a link; a line under it reads "Free copy at the Internet Archive (a different scan, not the one in this
collection)", so nobody takes the copy for the original. These records appear in ordinary searches while the rest of their
archive stays hidden. List a copy only when title, year and any named author agree and the scan's opening pages show the
same work: reprints, replies and other editions often have nearly the same title. `copy` is `ia:` or `wc:` plus the
item's code at the Internet Archive or the Wellcome Collection. Eighteenth Century Journals gives the years a journal ran,
not the year of the printing it holds, so its copies are matched by title and volume and `copy_note` in its archive file adds
"it may be a different printing" to the line.

A few ARC records don't say which archive they belong to (1,364 Visual Haggard illustrations). `corpora.unattached` in
`data/config.yaml` says how to find them; `npm run fetch` files them under their archive and the search page reads them
from `data/harvested.json`.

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

Some sites' robots.txt asks every automated tool to stay out (Nineteenth-Century Serials Edition). Add
`no_automated_checks:` with the reason to such an archive's file, and the scripts that visit sites skip it.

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
neil" ranking 38th, were fixed by ranking phrase matches first, and on the first page titles with the words exactly as typed.) The checks use the same ranking as the site. Add a check before
changing how results are ranked, and remove `known` once a fix makes it pass. The deploy workflow runs the same
checks and puts the table on the run's summary page; a failure marks the run but doesn't stop the deploy.

`npm run test:units` checks the parts of the search page that need neither an index nor a connection: citations, marked words and
`author:`/`title:` in the search box.

These checks cover the fallback index. The main search has its own, which need a build in `dist/` and a connection to ARC:

```
npm run test:live
```

They check ranking, filters, sorting and paging, and that the search still answers when ARC is down. Run them after
changing `src/assets/sources.js`. The deploy doesn't run them, so an ARC outage can't mark it as failed.

Addresses from before December 2026, when the search was split into three tabs (`?tab=arc&arc_title=…`), still work:
`readUrl` in `search.js` translates them.

The **Record links** filter comes from each archive's latest link check (see "Link health"),
not from checking each record.

## Accessibility

The site aims for WCAG 2.2 AA. As of December 2026 the search, archive-directory, archive and About pages
pass an [axe-core](https://github.com/dequelabs/axe-core) scan (WCAG 2.0–2.2 A/AA and best-practice rules) in
both light and dark mode, have no sideways scrolling at 320 px wide, and were checked by keyboard: a skip link,
filters that keep keyboard focus when the panel redraws (or move it to the results summary, a live region, when
the control goes away). Not yet done: a full pass with a screen reader
(VoiceOver/NVDA) and 200% text-only zoom. When changing the search page, keep focus where the reader was after
anything redraws, and keep new buttons at 4.5:1 contrast in both colour schemes.

## Publishing

1. Push this repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Each push to `main` rebuilds the site. A weekly run, or a manual run with *refresh* ticked, fetches fresh records from ARC.
4. For the custom domain, point the domain's DNS at GitHub Pages and set it under **Settings → Pages**. `dist/CNAME` is
   written from `site.domain` in `data/config.yaml`.
