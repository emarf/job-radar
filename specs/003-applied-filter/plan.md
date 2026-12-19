# Implementation Plan: Hide postings already applied to (Notion)

**Branch**: `plan/applied-filter` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

## Summary

Once in each scheduled run and in each `radar fetch`, the radar reads the five properties (Company, Role, Posting URL,
Status, Applied) of the Notion data source "Job Applications 2026" through three fixed read-only calls with an
internal integration token from `.env`. The read is all or nothing and stops after 60 seconds. A successful read
replaces a copy of the rows in the database. In a scheduled run, between scoring and the digest, a pure match
function compares the digest candidates with the rows of that run: the ATS job id when the row has a readable ATS
URL, else normalized company and title. A candidate whose row has status "In progress" leaves the digest and keeps
`alerted_at` empty. A candidate whose row has any other status stays and gets the note "already applied <date>,
<status>". `radar new` marks the same postings from the stored copy. A failed read means no filter, the footer line
"Notion failed: applied postings not hidden", and no failure alert.

Design choices and reasons: [research.md](./research.md). Tables and state: [data-model.md](./data-model.md).
Requests, status line, digest and `radar new` text: [contracts/cli.md](./contracts/cli.md). Hand checks:
[quickstart.md](./quickstart.md). Tasks: [tasks.md](./tasks.md).

## Technical Context

- **Language**: TypeScript 5.9 on Node 24, ESM, relative imports end in `.ts` (constitution, Stack).
- **Dependencies**: none new. The Notion SDK is not used (research R1, R3). `fetch` is injected, as in the ATS adapters.
- **Storage**: PostgreSQL 16. Migration `0012_applied.sql` (next after `0011`). The Notion read result goes to
  `state.json`, key `notion`.
- **Testing**: vitest, test database only, `BEGIN … ROLLBACK`. Saved Notion answers in `test/fixtures/notion-*.json`
  (example data, built by hand from the documented shapes), a fake fetch, fake timers and a fixed "now". No test
  reaches the network (the sandbox has none).
- **Platform**: macOS, the launchd agent of feature 1. No new agent.
- **Scale**: a few hundred rows, 2 to 5 requests per read, one read per hourly run.
- **API**: `https://api.notion.com`, `Notion-Version: 2026-12-01`, three fixed calls (research R1).
- **Settings**: `NOTION_TOKEN` and `NOTION_DATA_SOURCE_ID` in `.env`, both empty in `.env.example` (B1, FR-001).
  Fixed in code: the five property names, the page size 100, the 60 s budget, the 120-character cut.

## Constitution Check

Constitution 2.1.0 (already on `main`, spec gate of 2026-12-19). Result: **pass**. No complexity tracking needed.

- **I**: every task ships vitest tests with saved answers, a fake fetch, fake timers and a fixed clock (FR-015).
  Hand checks are in `quickstart.md`.
- **II**: does not apply. No embedding, score, ranking or rule change. The filter acts after the verdict.
- **III (2.1.0)**: row text is data. Company, Role and Posting URL are only compared. A Posting URL is parsed by host
  and path and never opened (FR-013). The status is shown after `cleanField`. The note holds no Company or Role text.
- **IV (2.1.0)**: the token goes only to `api.notion.com`, only in the `Authorization` header, never in a URL, log,
  error text, `state.json`, the status output or a digest. The failure result is a fixed code with no Notion text
  (research R4), so there is no error text to scrub. Requests carry the token, the data source id, a cursor and fixed
  query options (contracts/cli.md lists each). The note "already applied <date>, <status>" is the one allowed
  tracker text in a Telegram line.
- **V**: 6 tasks, each one idea, in [tasks.md](./tasks.md). The grouping follows the order the spec proposed.
- **VI**: `.env.example` ships empty values. Fixtures hold example data only: invented companies, `example.com`
  links, no real ids (the spec's own ids `1111-aaaa` style).
- **VII**: `src/app/new-marks.ts` and `cli.ts` parse input, call functions and shape output. No SQL in `src/app`.
- **VIII**: functions in `src/collect`, `src/query` and `src/alert` take a `Db` and never run `BEGIN`, `COMMIT` or
  `ROLLBACK`. `refreshApplied` gets `withTransaction` as an input and replaces the copy in one transaction.
- **IX**: plain SQL, `$n` parameters.
- **X**: `0012_applied.sql` with Up and Down. No old file is edited.
- **XI**: no new query reads `verdict_reason` or the old reason columns. The digest query keeps `verdict = 'ok'`.
- **XII**: not an adapter. The reader has its own small request function with the injected `fetchFn` (research R3);
  `http.ts` does not change.
- **XIII**: tests sit next to the code in `src/`. Fixtures go to `test/fixtures/`. Test database only.
- **What Must Not Change**: 2 (baseline) holds. 3 holds (the filter only removes candidates). 8 holds: `radar new`
  keeps name and inputs and gets marks and one line; `radar fetch` keeps its output; the API and MCP tools do not
  change.

Re-check after design: unchanged, pass.

## Design

### Scheduled run (`runScheduled`, `src/alert/run.ts`)

New steps are marked **new**.

1. Take the lock. Held by a live run: exit, no request (story 4, scenario 10). Load files, open the database.
2. Fetch every company, auto-drop, `embedPending`, `matchAll` (unchanged).
3. **new** `refreshApplied(db, deps)` (`src/alert/applied-refresh.ts`). Settings off: no request, return `off`. Else
   read; on success replace the copy in one transaction and write `state.notion`; on failure write the failure part
   of `state.notion`. It never throws and is not a `step(...)`, so it cannot fail the run.
4. `listDigestCandidates` (**new** columns: `ats`, `board`, `ats_job_id`), then **new** `matchApplied` over the
   candidates with this run's rows. A failed read passes no rows.
5. **new** Drop the `hide` candidates and attach the note to the `note` ones. No candidate left: write
   `nothing-new`, no digest.
6. `deliver` with the notes: **new** the D11 line after a failed read. `markAlerted` gets the ids of the shown
   postings only (D6, FR-011).
7. Discovery step (unchanged).

### Manual `radar fetch` (`src/app/cli.ts`)

After the fetch loop and still inside the run lock: `refreshApplied(db, deps)`. No alert. The console output of the
command does not change (a failed read logs one fixed line to stderr: `Notion read failed (<reason>)`).

### `radar new` (`src/app/cli.ts`, `src/app/new-marks.ts`)

Read the copy (`listAppliedRows`, `readAppliedCopy`), match each listed posting, print the mark and the extra line.
No request to Notion.

### Notion read (`src/collect/notion-applied.ts`)

1. Validate the id. Retrieve the data source and check the five properties and their types (research R1).
2. Query pages of 100 with the five `filter_properties`, follow `next_cursor`, stop on `incomplete`, on 50 pages, or
   on the 60 s abort.
3. Build each row from the five properties only; cut Company and Role to 120, URL to 2048, trim; empty becomes
   `''` or `null`.
4. Return `{ ok: true, rows }` or `{ ok: false, reason, httpStatus? }`. It never throws.

### Files

```text
db/migrations/0012_applied.sql                       tables applied_rows, applied_copy                (T2)
.env.example                                         NOTION_TOKEN, NOTION_DATA_SOURCE_ID              (T3)
src/collect/applied-types.ts                         AppliedRow, AppliedPosting, AppliedMatch         (T1)
src/collect/notion-settings.ts                       readNotionSettings(env)                          (T1)
src/collect/applied-match.ts                         URL rule, name rule, matchApplied                (T1)
src/collect/discover-match.ts                        only: export parseLink                           (T1)
src/collect/notion-applied.ts                        readApplied(fetchFn, settings): the read         (T3)
src/collect/applied-store.ts                         replaceAppliedRows(db, rows, now)                (T2)
src/query/applied.ts                                 listAppliedRows, readAppliedCopy                 (T2)
src/query/digest.ts                                  candidate gets ats, board, atsJobId              (T5)
src/query/new-postings.ts                            posting gets ats, board, atsJobId                (T6)
src/alert/state.ts, text.ts, notify.ts, schedule.ts  state key, note, footer line, status line         (T4)
src/app/alert-commands.ts                            status gets the Notion settings                  (T4)
src/alert/applied-refresh.ts                         read + store + state, shared by run and fetch    (T5)
src/alert/run.ts                                     the new steps                                    (T5)
src/app/new-marks.ts, src/app/cli.ts                 marks and line; fetch calls refreshApplied       (T6)
test/fixtures/notion-schema.json, notion-page-1.json, notion-page-2.json                              (T3)
```

`src/collect` holds the match, the settings and the read (the spec asks the plan to pick the folder; `src/collect` reads
outside data now). Notion is not an ATS and has no adapter.
