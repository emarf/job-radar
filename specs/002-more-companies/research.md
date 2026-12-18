# Research: More companies

No network in this lane. The response shapes below come from the public documentation of each source and from the
spec. Each task that writes a fixture builds it by hand from that shape, with example data. Raman should replace one
fixture per source with a real saved response when convenient (open point 1 in the lane report).

## R1. HN: Algolia, not Firebase

- **Decision**: read HN through the Algolia HN Search API (`https://hn.algolia.com/api/v1/`).
- **Why**: one request finds the thread and about 1 request per 1000 comments lists them, with `created_at_i`.
  The Firebase API needs one request per comment (about 500 a month) and has no search for the thread.
- **How**: thread: `search_by_date?tags=story,author_whoishiring&query=Ask%20HN%3A%20Who%20is%20hiring&hitsPerPage=10`.
  Take the hit whose title matches `Who is hiring? (<Month> <Year>)` for the current local month. None found: the
  source result is `none`, not a failure (spec edge case). Comments: `search_by_date?tags=comment,story_<id>&hitsPerPage=1000&page=N`,
  up to 5 pages. Keep a hit when `parent_id` equals the story id (top-level comment). Fields used: `objectID`,
  `comment_text` (HTML, run through `htmlToText`), `created_at`. `author` is never read (FR-007).
- **Alternatives**: Firebase (more requests, no search). Both hosts are in constitution IV 2.0.0, so either is allowed.
- **Documented fact**: the Algolia API is public and needs no key. I am not sure about the exact limit per page; the
  code reads `nbPages` from the answer and stops at 5.

## R2. Jobicy

- **Decision**: `https://jobicy.com/api/jobs?count=50&geo=europe&tag=<keyword>` (the unified endpoint; v2 answers with a migration notice), one request per fixed
  keyword, results merged by `id`.
- **Fields**: `id`, `url`, `jobTitle`, `companyName`, `jobGeo` (region), `jobDescription` (HTML), `pubDate`.
- **Credit**: Jobicy asks for a credit. `radar discover` prints "Jobs via Jobicy (jobicy.com)" (B10).
- No key. A non-200 answer or an answer that is not the expected object is a source failure.

## R3. WWR RSS

- **Decision**: `https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss`. Off by default
  (FR-015). Not requested at all when off.
- **Fields**: per `<item>`: `<title>` ("Company: Job title"), `<region>`, `<description>` (CDATA, HTML), `<link>`,
  `<guid>`, `<pubDate>`.
- **Parser**: regexes and `decodeHTML` from `entities`, as in `personio.ts`. No new dependency. Limit: nested or
  unusual XML breaks it. Upgrade to an XML parser only if WWR changes the format.
- A title without ": " gives the whole title as company name part and an empty job title; the item is skipped.

## R4. Target list

- Markdown tables. The first column holds the company name. Skip rows whose first cell is empty, is `---`-like, or
  equals a header (the row before a separator row). Strip `**`, links `[x](y)` to `x`, and outer spaces. Cut to 120.
- The path comes from `TARGET_COMPANIES_PATH`. The file hash is SHA-256 of the bytes.

## R5. Board match

- **ATS link**: parse `https` links in the text with `URL`. Compare the whole host. One rule per ATS:

  | ATS             | Host                                               | Board                                 |
  | --------------- | -------------------------------------------------- | ------------------------------------- |
  | greenhouse      | `boards.greenhouse.io`, `job-boards.greenhouse.io` | first path segment                    |
  | lever           | `jobs.lever.co`                                    | first path segment                    |
  | ashby           | `jobs.ashbyhq.com`                                 | first path segment                    |
  | recruitee       | `{board}.recruitee.com`                            | the subdomain                         |
  | workable        | `apply.workable.com`                               | first path segment                    |
  | smartrecruiters | `jobs.smartrecruiters.com`                         | first path segment                    |
  | personio        | `{board}.jobs.personio.de`                         | the subdomain                         |
  | teamtailor      | `{board}.teamtailor.com`                           | the whole host (the adapter takes it) |
  | bamboohr        | `{board}.bamboohr.com`                             | the subdomain                         |
  | traffit         | `{board}.traffit.com`                              | the subdomain                         |

  The board must match `^[a-z0-9][a-z0-9-]{0,62}$` (case folded). A subdomain host must have exactly one label before
  the ATS domain. Anything else is ignored (FR-009).

- **Probe errors**: `probe` hides errors today (`.catch(() => 0)`), so a network error looks like "no board". The
  spec needs the difference (FR-006). New `probeBoards` returns `{ hits, failures }`. A failure is anything except an
  `HttpError` with status 404 or 410 (so network errors, time-outs and 5xx count). `probe` keeps its signature and
  returns `hits`. The step leaves an item unprocessed when there are no hits and `failures > 0`.
- **Board stats**: fetch the board with `ADAPTERS[ats]`. SmartRecruiters needs a request per posting; the spec accepts
  titles and locations only for the count, so the stats use `ADAPTERS` as `syncCompany` does. `open` is the number of
  postings. `ok` is the number with no `roleMismatch(title)` and a `classifyLocation` verdict of `ok`
  (the same two inputs as the `verdict` column, XI).

## R6. Dead board record (D11)

- **Decision**: new column `fetch_runs.not_found boolean NOT NULL DEFAULT false`. `runFetch` sets it when the error is
  an `HttpError` with status 404 or 410.
- **Why**: reading the stored error text (`GET … → HTTP 404`) is fragile and cannot tell a 404 from a text that
  contains "404". A column is one `WHERE`.
- **Alternative**: match `error LIKE '%HTTP 404'`. Rejected for the reason above.

## R7. 14-day rule (D6, D13)

- **Decision**: in `runFetch`, a company is "fresh auto-added" when it has an `active` row in `discovered_companies`
  and no `fetch_runs` row with status `ok` and `finished_at >= added_at`. For such a company:
  1. Before `syncCompany`, read the `ats_job_id` values the database already has for the company.
  2. After the sync, `UPDATE postings SET baseline = true WHERE company_id = $1 AND ats_job_id <> ALL($known) AND
published_at < $now - interval '14 days'`.
  3. Postings with no `published_at`, or published later, stay non-baseline. A future date counts as recent (spec).
- The hand rule (first ok run: all baseline) stays for every other company. For a fresh auto-added company the
  hand rule is replaced, not added: a company that is both "never fetched" and "auto-added" uses the 14-day rule only.
  A re-added company has earlier ok runs, so `hasSuccessfulRun` is already true and nothing else marks baseline.
- The `FetchOutcome.baseline` flag (used by `radar fetch` output) stays true only for the hand rule.

## R8. Clock and drop (D12, B7)

- **Clock start** = the later of `added_at` and the largest `first_seen_at` of the company's postings with
  `verdict = 'ok' AND NOT baseline`. Days left = 60 − whole days since the clock start, not below 0.
- **Drop** when the clock start is 60 days or more before now, or when the company's last 3 `fetch_runs` (all after
  `added_at`) all have `not_found`. Fewer than 3 runs never drop.
- A drop sets `state = 'dropped'`, `ended_at`, `end_reason` (`no ok posting in 60 days` or `board gone`) and
  `companies.active = false`.

## R9. Time limits (D10)

- The step gets a `deadline = min(start + 20 min, runStart + 50 min)` as a `Date`. It checks `now()` before each
  item and before each probe. A request in flight is not cut (the 15 s timeout of `http.ts` applies).

## R10. Footer and state

- `state.discovery`: `{ day, addedUnshown, sources: { <name>: { at, result, failedDays } } }`, see
  [data-model.md](./data-model.md). `failedDays` goes up by one per daily step in which the source failed, and goes to
  0 when it works. A source that is `off` or `missing`-by-empty-setting does not count (FR-015). A missing file counts
  as failed (FR-010).
- `deliver` gets a new last argument `notes: string[]` (fixed lines). They go after the failing line, in both the
  Telegram text and the list file. They count inside the 4,096-character limit like the failing line.
- "N companies added": N = `addedUnshown`. It resets to 0 only when a digest was delivered (`anyDelivered`).
  One company reads "1 company added" (open point 2).
