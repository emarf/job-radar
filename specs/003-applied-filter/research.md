# Research: Hide postings already applied to (Notion)

The lane has no Notion token and the sandbox has no Notion access, but it could read the public Notion API docs. The
facts below come from those pages (read on 2026-12-19). Each task that needs a saved answer builds it by hand from
the documented shapes, with example data. Raman should replace one fixture with a real saved answer when convenient
(open point 1 in the lane report).

## R1. Calls and API version (FR-007, B8)

- **Decision**: three fixed calls, all to `https://api.notion.com`, all with `Notion-Version: 2026-12-01`:
  1. `GET /v1/data_sources/{id}` (retrieve a data source): checks that the five properties exist with a usable type.
  2. `POST /v1/data_sources/{id}/query?filter_properties=Company&filter_properties=Role&filter_properties=Posting%20URL&filter_properties=Status&filter_properties=Applied`
     with the body `{"page_size":100}`, then with `{"page_size":100,"start_cursor":"<next_cursor>"}` while
     `has_more` is true.
  3. Nothing else. No search, no page retrieve, no write.
- **Header**: `Authorization: Bearer <token>`, `Notion-Version: 2026-12-01`, and `Content-Type: application/json` on
  the POST. The docs say the `Notion-Version` header is required on every request.
- **Why this version**: it is the newest one in the docs. The docs say `2026-12-01` returns only the title property
  of each row unless `filter_properties` is passed, and that `2026-03-11` returns every property. We always pass
  `filter_properties`, so both versions give the same answer. A pinned version also keeps the answer stable when
  Notion ships a newer one. The query path `/v1/data_sources/{id}/query` exists since `2025-09-03`; the old
  `/v1/databases/{id}/query` path does not take a data source id.
- **`filter_properties` also helps FR-002**: Notion never sends Application, Notes, Evidence or Source, so the radar
  has no text to drop and none to leak. The code still builds each row from the five names only.
- **Why a retrieve call**: a row with an empty value still has its property key, but a data source with zero rows
  shows nothing. The schema call finds a renamed property (story 4, scenario 9) also when there are no rows. It
  also gives HTTP 404 for an id that is wrong or not shared (the docs: 404 when the data source does not exist or the
  connection has no access).
- **Property value shapes** (page property values): title `{title:[{plain_text}]}`, rich text
  `{rich_text:[{plain_text}]}`, url `{url: string|null}`, status `{status:{name}|null}`, select `{select:{name}|null}`,
  date `{date:{start}|null}`. The reader takes `Company` and `Role` from `title` or `rich_text`, `Posting URL` from
  `url` (or `rich_text`), `Status` from `status` or `select`, `Applied` from `date`. It joins the `plain_text` parts.
  A date `start` may hold a time (`2026-12-01T10:00:00.000+01:00`): keep the first 10 characters when they are
  `YYYY-MM-DD`, else the date is empty.
- **Alternatives**: the Notion SDK `@notionhq/client` (new dependency for three calls; its default version is
  `2025-09-03` and it retries on its own, which breaks the 60 s rule). The `/v1/databases/{id}/query` path (old
  version only). Search (it reads more than the data source).
- Sources: [Query a data source](https://developers.notion.com/reference/query-a-data-source.md),
  [Retrieve a data source](https://developers.notion.com/reference/retrieve-a-data-source.md),
  [Versioning](https://developers.notion.com/reference/versioning.md),
  [Upgrade guide 2026-12-01](https://developers.notion.com/guides/get-started/upgrade-guide-2026-12-01.md),
  [Page property values](https://developers.notion.com/reference/page-property-values.md).

## R2. Pagination and the result limit (D12)

- **Fact**: `page_size` takes 1 to 100. The response has `has_more` and `next_cursor`. A cursor is opaque: pass it
  back unchanged as `start_cursor` in the POST body, with the same filter and sort. The query endpoint stops at
  10,000 results; then `has_more` is false and every page has `request_status.type = "incomplete"`.
- **Decision**: `page_size: 100`, follow `next_cursor` while `has_more`. The read fails when any page has
  `request_status.type === "incomplete"`, when a page has no `results` array, when `has_more` is true and
  `next_cursor` is not a string, or after 50 pages (5,000 rows; a safety stop against a loop). A few hundred rows
  need 2 to 5 requests.
- **Why**: D12 says a partial list is worse than none. A capped answer is a partial list.
- Source: [Pagination](https://developers.notion.com/reference/pagination.md), the "Pagination limit" part of
  Query a data source.

## R3. The 60-second limit (D12, SC-006)

- **Decision**: one budget for the whole read: `setTimeout(() => controller.abort(), 60_000)` with an
  `AbortController`, and `signal` on every request. The timer is cleared in `finally`.
- **Why not `AbortSignal.timeout`**: vitest fake timers do not move it, and story 4 scenario 8 needs "60 seconds by
  the fake clock". `setTimeout` is faked. `http.ts` uses `AbortSignal.timeout(15_000)` per request, which is fine for
  a GET to an ATS but not for a budget over several requests.
- **Why not `getJson` from `http.ts`**: it can only send GET, has no body, and has a fixed 15 s timeout. The spec
  needs one POST. The new reader has its own small `request` function with the same injected `fetchFn`.
  This is the "plan decides" point of the constitution check (XII): no change to `http.ts`.

## R4. Errors and rate limits (B6, FR-004, FR-006)

- **Fact**: 401 `unauthorized` (bad token), 403 `restricted_resource`, 404 `object_not_found` (wrong id or not
  shared), 429 `rate_limited` (about 3 query requests per second per connection, with `Retry-After`), 5xx.
- **Decision**: any non-2xx answer fails the read at once. No retry and no wait for `Retry-After`: a wait could eat the
  60 s budget, and the next hourly run reads again. The radar never reads an error body. The failure result is a
  fixed code (`config`, `http`, `network`, `timeout`, `body`, `schema`, `incomplete`) and, for `http`, the status
  number. No Notion text is kept, so no token can leak through an error message (FR-006). A test with the token
  `secret_abc` in a fake error body proves `state.json`, console output and the digest do not hold it.
- **Retry on 429 later?** If 429 shows up in the first four weeks, add one wait of `Retry-After` when it fits inside
  the 60 s. Not now (shortcut, no evidence yet).
- Source: [Status codes](https://developers.notion.com/reference/status-codes.md),
  [Request limits](https://developers.notion.com/reference/request-limits.md).

## R5. Settings (B1, FR-001)

- **Decision**: two names in `.env`: `NOTION_TOKEN` and `NOTION_DATA_SOURCE_ID`. Both empty in `.env.example`, each
  with a comment. `readNotionSettings(env)` returns `{ token, dataSourceId }` or `{ off, missing: string[] }`.
  The filter is on only when both are non-empty after trim.
- **The id**: Raman may paste the id with dashes, without dashes, or as `collection://<id>` (as D3 writes it). The
  reader strips a leading `collection://` and requires 32 hex characters, with or without dashes. Anything else is
  a failed read with `config`, with no request. This also keeps a stray `/` or `?` out of the request path.
- **Status text**: both empty gives "Notion: off". One empty gives "Notion: off (missing NOTION_TOKEN)" or
  "Notion: off (missing NOTION_DATA_SOURCE_ID)" (story 1, scenario 9).

## R6. Where the read sits in the run (D10, FR-003)

- **Decision**: `runScheduled` calls `refreshApplied` after `matchAll` (inside the scoring step's end) and before
  `listDigestCandidates`. In the code of `run.ts` this is the line between the `step('scoring', …)` block and
  `listDigestCandidates`. The call is not wrapped in `step(...)`: it never throws (it catches everything and
  returns a result), so it cannot become a run failure.
- **What `refreshApplied` does** (one function in `src/alert/applied-refresh.ts`, used by the scheduled run and by
  `radar fetch`): settings off → return `{ status: 'off' }` with no request. Else read; on success replace the copy
  in one `withTransaction` and write the Notion part of `state.json`; on failure write the failure part only. It
  returns `{ status: 'ok', rows }` or `{ status: 'failed' }`.
- **A manual `radar fetch`**: reads once after its fetch, inside the run lock, prints nothing new (FR-003, story 4
  scenario 6). It sends no alert.
- **Lock held** (scenario 10): the run exits before any step, so no request goes out. Nothing to add.
- **Alternative**: read before the fetch step. Rejected: spec D10 says after fetch and scoring, and a failed read
  would then sit before the long step.

## R7. Matching in memory, not in SQL (D4, D7, D8)

- **Decision**: the digest query returns the candidates with `ats`, `board` and `ats_job_id` too. The match is a pure
  function over the candidate list and the row list, in `src/collect/applied-match.ts`. A few hundred rows times a
  few dozen candidates needs no index and no SQL.
- **Why**: the rules (URL parse per ATS, normalized names) are code the tests need to reach without a database. The
  SQL stays a plain read of the copy (`src/query/applied.ts`).
- **`radar new`** uses the same function over the posting list and the copy.

## R8. URL patterns per ATS (FR-008)

A Posting URL gives an ATS, a board and a job id only when it is an `https` URL, the whole host is in the list, and
the path has the shape below. The `ats_job_id` column holds what the adapter sets (`atsJobId` in
`src/collect/adapters/*.ts`). The compare ignores case, query, fragment, a trailing slash and an `/application`
or `/apply` suffix. Host and board come from `parseLink` in `src/collect/discover-match.ts` (the one rule
that feature 2 FR-009 already tests). T1 adds the word `export` to it and reads the job id from the path.

| ATS             | Host                                               | Path after the host                         | Board         | Job id            |
| --------------- | -------------------------------------------------- | ------------------------------------------- | ------------- | ----------------- |
| greenhouse      | `boards.greenhouse.io`, `job-boards.greenhouse.io` | `/{board}/jobs/{id}`                        | first segment | digits            |
| lever           | `jobs.lever.co`                                    | `/{board}/{id}`                             | first segment | uuid              |
| ashby           | `jobs.ashbyhq.com`                                 | `/{board}/{id}`                             | first segment | uuid              |
| workable        | `apply.workable.com`                               | `/{board}/j/{id}`                           | first segment | shortcode         |
| smartrecruiters | `jobs.smartrecruiters.com`                         | `/{board}/{id}` or `/{board}/{id}-{slug}`   | first segment | digits before `-` |
| personio        | `{board}.jobs.personio.de`                         | `/job/{id}`                                 | subdomain     | digits            |
| bamboohr        | `{board}.bamboohr.com`                             | `/careers/{id}` (also `/jobs/view.php?id=`) | subdomain     | digits            |

- **No id in the URL, so D7 applies**: recruitee (`/o/<slug>`, adapter id is numeric), teamtailor (`/jobs/<n>-slug`,
  adapter id is the identifier or a uuid, not that number), traffit (`/public/an/<hash>`, adapter id is numeric).
  The workable short form `apply.workable.com/j/{id}` has no board, so it also falls back (FR-008: the board is part
  of the match). A Posting URL on those hosts is a row "without a usable URL". This is the spec's own D7 case. It
  means a reader of the tracker who pastes a Recruitee link gets the company and title rule. Say so in the lane
  report (open point 3).
- **Match**: `row.ats === company.ats && row.board === company.board.toLowerCase() && row.jobId.toLowerCase() ===
posting.ats_job_id.toLowerCase()`. Teamtailor boards are a whole host, which is why teamtailor is out.
- Source for the URL shapes: the `url` fields of the saved responses in `test/fixtures/` (one per ATS) and the code
  of the adapters.

## R9. Normalization (B7, FR-009)

- **Title**: lower case, every character that is not a letter or digit becomes a space, remove the whole words
  `senior`, `staff`, `lead`, `ii`, `iii`, collapse spaces, trim. Use `\p{L}\p{N}` so a non-Latin title keeps its
  letters. "Senior Frontend Engineer" and "Frontend Engineer II" both give `frontend engineer`.
- **Company**: lower case; trim; remove one final `.`; then remove a final `inc`, `ltd`, `gmbh` or `s.a` with the
  comma and spaces before it. The dot step comes first, so "Acme S.A." becomes `acme s.a`, then `acme`. "Acme Labs"
  stays `acme labs`, so it does not match "Acme" (edge case of the spec).
- **Empty after normalization** (a role "Senior" alone) matches nothing (FR-009: empty means no match).
- No fuzzy match (out of scope).

## R10. Choice of the hiding row and the note (D5, D8, D9, FR-010)

- **Decision**: the hiding status is the exact option name `In progress`, compared after trim and case fold. Status
  `In progress` on any matching row means `hide` (D8: wins also when older). Else the row with the latest `Applied`
  date gives the note; a row with no date comes last; ties go to the row that comes first in the copy (row order is
  the read order, kept by `position`).
- **Note text**: built in `src/alert/text.ts` from `{ applied: 'YYYY-MM-DD' | null, status: string | null }`:
  `already applied`, then ` <date>` if any, then `, <status>` if any. The status goes through `cleanField`
  (feature 1 D10). An empty or whitespace Status is `null`.
- **`radar new` mark**: `[applied]` for hide. Else `[applied: <status lower case> <date>]`, with the parts dropped
  when empty (`[applied: <date>]` for an empty status, `[applied: rejected]` for no date, `[applied]` for neither).
  Same cleanup for the status.

## R11. Stored copy (D10, FR-014)

- **Decision**: two tables in migration `0012_applied.sql`: `applied_rows` (the five fields plus `position`) and
  `applied_copy` (one row: when the last successful read happened, and its row count). A successful read runs
  `DELETE FROM applied_rows`, the inserts and the upsert of `applied_copy` in one transaction (the caller owns it,
  VIII). A failed read touches neither table.
- **Why two tables**: `radar new` must say "applied list from <time>" also when the data source has zero rows, and
  "applied list: none yet" before the first success. An empty `applied_rows` cannot tell these apart.
- **Alternative**: keep the copy in `state.json`. Rejected by spec D10 and FR-014 (database).

## R12. Digest query change (FR-011)

- **Decision**: `listDigestCandidates` adds `c.ats`, `c.board` and `p.ats_job_id` to its select. Its WHERE does not
  change. The filter runs in `runScheduled` on the returned list. `candidates.length === 0` is checked after the
  filter, so a run whose candidates are all hidden sends nothing and has the result `nothing-new`.
- **Why not SQL**: the match rules are code (R7). A hidden candidate is never passed to `markAlerted` because that call
  gets the ids of the shown list only (D6, FR-011).
- **Footer on a failed read**: the run passes one more fixed note. It sits after the failing line and before the
  discovery lines (contracts/cli.md). It is not a candidate, so a footer alone sends nothing.
