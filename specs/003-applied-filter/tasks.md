# Tasks: Hide postings already applied to (Notion)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/cli.md](./contracts/cli.md), [quickstart.md](./quickstart.md)

## Fleet lanes

Six tasks. T1 first. T2, T3 and T4 can run together after T1: no two of them write the same file. T5 needs T1 to T4.
T6 needs T1, T2, T3 and T5.

| ID  | Title                               | Files (the task writes only these)                                                                                                                  | Depends on     | Closes                                                                      |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------- |
| T1  | Match rules and settings            | `src/collect/applied-types.ts`, `applied-match.ts` (+test), `notion-settings.ts` (+test), `src/collect/discover-match.ts` (only `export parseLink`) | none           | D4, D7, D8, D9, B1, B4, B7, FR-001, FR-008, FR-009                          |
| T2  | Copy of the rows in the database    | `db/migrations/0012_applied.sql`, `src/collect/applied-store.ts` (+test), `src/query/applied.ts` (+test)                                            | T1             | D10 (storage), FR-002 (stored fields), FR-014                               |
| T3  | The Notion read                     | `src/collect/notion-applied.ts` (+test), `test/fixtures/notion-schema.json`, `notion-page-1.json`, `notion-page-2.json`, `.env.example`             | T1             | B2, B8, D3, D12, FR-002, FR-004 (read side), FR-006, FR-007, FR-013, FR-015 |
| T4  | Note, footer line, state and status | `src/alert/state.ts`, `text.ts`, `notify.ts`, `schedule.ts` (+tests), `src/app/alert-commands.ts` (+test)                                           | T1             | B3 (text side), D11 (text), FR-005, FR-010, FR-006 (state holds no text)    |
| T5  | Filter in the scheduled run         | `src/alert/applied-refresh.ts` (+test), `src/alert/run.ts` (+test), `src/query/digest.ts` (+test)                                                   | T1, T2, T3, T4 | B3, B6, D5, D6, D10 (placement), D11, FR-003 (run), FR-004, FR-011          |
| T6  | `radar new` marks and `radar fetch` | `src/app/new-marks.ts` (+test), `src/app/cli.ts` (the `fetch` and `new` actions only), `src/query/new-postings.ts` (+test)                          | T1, T2, T3, T5 | B5, FR-003 (`radar fetch`), FR-012, story 3, story 4 scenario 6             |

Rules for every task:

- Delegate mode: write the code and prove it with tests. Tests use the test database only (XIII), saved Notion answers
  in `test/fixtures/`, a fake fetch, fake timers and a fixed "now". No network (FR-015).
- Mark code that closes a spec decision with `// spec 003-applied-filter D<n>` (or `B<n>`, `FR-<nnn>`).
- Done always includes: `pnpm run typecheck && pnpm run format:check && pnpm run test` pass, and
  `sh .claude/hooks/checks.sh` passes.
- Each task owns its files. No two tasks that can run at the same time write the same file.
- No new dependency. Code in `src/collect`, `src/query` and `src/alert` takes a `Db`, never runs `BEGIN`, `COMMIT` or
  `ROLLBACK` (VIII), passes values as `$n` parameters (IX), and imports nothing from `src/app` (VII).
- `src/collect` imports nothing from `src/alert`. Display cleanup (`cleanField`) happens in `src/alert` and
  `src/app` only.
- The token appears in no URL, log line, error message, state file or output (FR-006). Error results are fixed codes.
- Fixtures hold example data only: invented companies, `example.com` links, no real ids (VI).
- Row text from Notion is untrusted (III): compare it, never open it, never run it.

---

## T1. Match rules and settings

**Goal**: given a posting and a list of rows, a pure function says `hide`, `note` or `none`; and the settings say if
the filter is on.

**Owns**: `src/collect/applied-types.ts`, `src/collect/applied-match.ts`, `src/collect/applied-match.test.ts`,
`src/collect/notion-settings.ts`, `src/collect/notion-settings.test.ts`, `src/collect/discover-match.ts` (add the
word `export` to `parseLink`, no other change)

**Depends on**: none

**Closes**: D4, D7, D8, D9, B1, B4, B7, FR-001, FR-008, FR-009; types of [data-model.md](./data-model.md)

**Do**:

- [ ] T101 `applied-types.ts`: `AppliedRow`, `AppliedPosting`, `AppliedMatch` (data-model.md).
- [ ] T102 `notion-settings.ts`: `readNotionSettings(env)` reads `NOTION_TOKEN` and `NOTION_DATA_SOURCE_ID`, trims,
      returns `{ on: true, … }` or `{ on: false, missing: [names] }` (research R5). It does not check the id shape
      (T3 does).
- [ ] T103 `applied-match.ts`: `parsePostingUrl(url)` returns `{ ats, board, jobId }` or `null` (research R8, seven
      ATS; `https` only; whole host through `parseLink`; query, fragment, trailing slash, `/application` and
      `/apply` ignored).
- [ ] T104 `normalizeTitle`, `normalizeCompany` (research R9).
- [ ] T105 `matchApplied(posting, rows)` returns an `AppliedMatch`. A row with a usable URL matches by ATS, board and
      job id only (D4, OP3). A row without one matches by normalized company and title (D7, FR-009). Several
      matching rows: status `In progress` (trim, case fold) wins; else the latest `appliedOn`, no date last, then the
      first row (research R10).

**Done when**:

- URL tests: one positive per ATS of the table (7); `jobs.ashbyhq.com.example.net` rejected; `http://` rejected;
  `/application` and `/apply` suffix, query string and trailing slash still match; a Recruitee, Teamtailor, Traffit,
  LinkedIn and `apply.workable.com/j/<code>` URL give `null` (D7).
- Story 1 scenarios 1 to 4, 7, 8 and 11 as unit tests of `matchApplied` (scenario 11: two postings with the same
  `atsJobId` on two boards of one ATS; only the board of the row matches).
- Story 2 scenarios 5 to 8 (note choice: latest date, no date last, empty status, unknown status).
- Name rules: "Acme Inc.", "Acme, Inc", "ACME GmbH", "Acme S.A." all equal "Acme"; "Acme Labs" does not;
  "Senior Frontend Engineer", "Frontend Engineer II" and "Staff Frontend Engineer" are equal;
  "Frontend Engineer (React)" is not equal to "Frontend Engineer"; an empty company or role matches nothing.
- Settings: both set, both empty (two names), one empty (one name), spaces only counts as empty.
- `discover-match.test.ts` of feature 2 still passes unchanged.

---

## T2. Copy of the rows in the database

**Goal**: the radar keeps the rows of the last successful read and says when they were read.

**Owns**: `db/migrations/0012_applied.sql`, `src/collect/applied-store.ts`, `src/collect/applied-store.test.ts`,
`src/query/applied.ts`, `src/query/applied.test.ts`

**Depends on**: T1 (the `AppliedRow` type)

**Closes**: D10 (storage), FR-002 (only five fields stored), FR-014

**Do**:

- [ ] T201 Migration `0012_applied.sql` with Up and Down: `applied_rows`, `applied_copy` (data-model.md).
- [ ] T202 `replaceAppliedRows(db, rows, now)` (collect): `DELETE`, one insert per row with `position`, upsert of
      `applied_copy` (`read_at = now`, `row_count`). The caller owns the transaction.
- [ ] T203 `listAppliedRows(db)` and `readAppliedCopy(db)` (query): rows in `position` order as `AppliedRow[]`
      (`applied_on` as `YYYY-MM-DD` text); the copy as `{ readAt, rowCount }` or `null`.

**Done when**:

- A test applies Up, Down, Up on the test database (inside `BEGIN … ROLLBACK`).
- Replace twice: the second list is the second input only, order kept, `applied_copy` shows the second time.
- An empty read gives zero rows and a copy with `row_count = 0` (known and empty), versus no copy row at all.
- A 300-character value is stored as given (the cut is the reader's job, T3); `NULL` status and date round-trip.
- A rolled-back replace leaves the old copy (the failed-read rule of D12, at storage level).

---

## T3. The Notion read

**Goal**: one function reads the five properties of every row from saved or real Notion answers, all or nothing, in
60 seconds, read-only.

**Owns**: `src/collect/notion-applied.ts`, `src/collect/notion-applied.test.ts`, `test/fixtures/notion-schema.json`,
`test/fixtures/notion-page-1.json`, `test/fixtures/notion-page-2.json`, `.env.example`

**Depends on**: T1 (types, settings)

**Closes**: B2, B8, D3, D12, FR-002, FR-004 (read side), FR-006, FR-007, FR-013, FR-015; research R1 to R5

**Do**:

- [ ] T301 `readApplied(fetchFn, settings, budgetMs = 60_000)` returns `{ ok: true, rows }` or
      `{ ok: false, reason, httpStatus? }`. It never throws. It needs `settings.on === true`.
- [ ] T302 Id check and clean: strip `collection://`, remove dashes, 32 hex characters or `reason: 'config'` with no
      request.
- [ ] T303 Retrieve the data source; check the five properties and their types (research R1); `schema` when one is
      missing or has another type.
- [ ] T304 Query loop: body and `filter_properties` exactly as in contracts/cli.md; follow `next_cursor`; an
      `incomplete` status, a missing `results`, a bad cursor or 50 pages fail the read.
- [ ] T305 One `AbortController` and `setTimeout` for the whole read (research R3). Any non-2xx answer fails with
      `http` and the status; a rejected fetch is `network`; an abort is `timeout`; a body that is not JSON is `body`.
      The error body is never read.
- [ ] T306 Row builder: five properties only, joined `plain_text`, Company and Role cut to 120, URL cut to 2048, all
      trimmed; Status from `status` or `select`; Applied as `YYYY-MM-DD` or `null`.
- [ ] T307 Fixtures (example data): a schema answer; page 1 with `has_more: true` and a cursor (rows with an empty
      Status, an unknown Status option, a date with a time, and extra properties Notes and Evidence that must not
      come out); page 2 with `has_more: false`.
- [ ] T308 `.env.example`: both names, empty, one comment each (contracts/cli.md).

**Done when**:

- Happy path: two pages, the rows equal the expected list; extra properties and any Notion page id are absent from
  the result (FR-002).
- A recorded list of requests: every one is in the allowed table of contracts/cli.md (method, host, path, query
  names, body keys), the token is only in `Authorization`, no URL or body holds it, `Notion-Version` is
  `2026-12-01` (story 4, scenario 7). A write method or another path fails the test.
- Failures, each with the expected `reason`: 401, 500, 429, a non-JSON body, the second page failing, a missing
  `Posting URL` property, a property of the wrong type, an `incomplete` request status, an id of the wrong shape
  (no request), and a fake fetch that never answers (fake timers, abort after 60 s, story 4 scenario 8).
- The fake token `secret_abc` in an error body and in a thrown error message: the returned object holds neither.
- A 300-character Company is cut to 120.

---

## T4. Note, footer line, state and status

**Goal**: the digest text, the run state and `radar schedule status` can carry the applied note, the failed-read
footer line and the Notion line.

**Owns**: `src/alert/state.ts`, `src/alert/state.test.ts`, `src/alert/text.ts`, `src/alert/text.test.ts`,
`src/alert/notify.ts`, `src/alert/notify.test.ts`, `src/alert/schedule.ts`, `src/alert/schedule.test.ts`,
`src/app/alert-commands.ts`, `src/app/alert-commands.test.ts`

**Depends on**: T1 (the settings function for the status line)

**Closes**: B3 (the text side), D11 (the line text and its place), FR-005, FR-010, FR-006 (state and status hold no
Notion text)

**Do**:

- [ ] T401 `state.ts`: `NotionState` in `RunState` (data-model.md). Old files without the key still read.
- [ ] T402 `text.ts`: `appliedNote({ appliedOn, status })` (contracts/cli.md; status through `cleanField`);
      `DigestPosting` gets an optional `note`; the Telegram line ends with ` · <note>`; the HTML table gets the `Note`
      column; `notificationText` adds ` · <note>` for the top posting; `notionFooterNotes(state)` returns the D11 line
      after a failed read, placed before the discovery lines (T501 passes it to `deliver`).
- [ ] T403 `notify.ts`: `deliver` passes the notes as it does now. Change this file only if the compiler needs it.
- [ ] T404 `schedule.ts`: `StatusInput` gets `notion` (the settings result of T1); `statusText` prints the Notion
      line of contracts/cli.md after the lock line and before the discovery lines.
- [ ] T405 `alert-commands.ts`: the `schedule status` action passes the Notion settings read from the environment
      (as it does for Telegram).

**Done when**:

- Story 2 scenarios 1 to 3, 7 and 8: the note text for the four combinations of date and status; the Telegram line,
  the HTML cell (escaped) and the notification body.
- Story 2 scenario 9: 60 postings with notes still give a Telegram text of at most 4,096 characters with the
  "and K more" line.
- A status with a line break, a tab or a bidi mark is cleaned in the note; a 300-character status is cut to 120.
- The footer line has the fixed text; with a failing-companies line and a discovery line the order is failing,
  Notion, discovery, added.
- Status line: all seven texts of contracts/cli.md, with the times; story 4 scenario 2.
- `state.json` with the `notion` key round-trips; a file without it reads as before; no test state holds a token.
- No existing test in these files changes its expected text.

---

## T5. Filter in the scheduled run

**Goal**: the scheduled run reads Notion once, hides the "In progress" postings, notes the others, and never fails
because of Notion.

**Owns**: `src/alert/applied-refresh.ts`, `src/alert/applied-refresh.test.ts`, `src/alert/run.ts`,
`src/alert/run.test.ts`, `src/query/digest.ts`, `src/query/digest.test.ts`

**Depends on**: T1, T2, T3, T4

**Closes**: B3, B6, D5, D6, D10 (placement), D11, FR-003 (scheduled run), FR-004, FR-011; SC-001 to SC-004, SC-006

**Do**:

- [ ] T501 `applied-refresh.ts`: `refreshApplied(db, deps)` with `deps = { env, fetch, now, folder, withTransaction }`
      returns `{ status: 'off' }`, `{ status: 'ok', rows }` or `{ status: 'failed' }`. Off: no request, state
      untouched. Ok: `replaceAppliedRows` in one `withTransaction`, `state.notion` with `result: 'ok'`, `lastOkAt`
      and `rows`. Failed (the read or the store): `state.notion` with `result: 'failed'` and the reason code; the old
      `lastOkAt` and `rows` stay; one fixed line to stderr, `Notion read failed (<reason>)`. It never throws.
- [ ] T502 `digest.ts`: `DigestCandidate` gets `ats`, `board`, `atsJobId`. The WHERE and ORDER BY do not change.
- [ ] T503 `run.ts`: call `refreshApplied` after `matchAll` and before `listDigestCandidates`, not inside `step(...)`.
      Match the candidates with this run's rows (a failed read or `off` gives no rows). Remove the `hide` ones,
      attach the notes. Empty list: `nothing-new` and no digest. Pass the D11 line after a failed read.
      `markAlerted` gets the shown ids only (D6).

**Done when**:

- Story 1 scenarios 1 to 11 through `runScheduled` with the test database, fake Notion rows (a fake `fetch` that
  serves the T3 fixtures), fake channels and a fixed clock. Scenario 1: `alerted_at` of the hidden posting stays
  null. Scenario 5: result `nothing-new`, no send. Scenario 10: the posting appears once after the row is deleted,
  then `alerted_at` is set.
- Story 2 scenarios 1 to 4 through the run: Telegram, HTML and notification text carry the note; a posting hidden in
  two earlier runs goes into the digest once when the status changes.
- Story 4 scenarios 1 to 5 and 7 to 10: 401, 500, a broken body, a time-out (fake timers), a failed second page,
  a renamed property. In each: the same run result as without the filter, no failure alert, all candidates shown
  without notes, the D11 line in the footer, the stored copy unchanged. Lock held: no request. The token
  `secret_abc` is in no file under the state folder, in no console output and in no digest.
- A failed read and no candidate: no digest (the footer alone sends nothing).
- Settings empty (story 1, scenario 6): the fake fetch records zero calls to `api.notion.com`; the digest equals the
  digest of a run without this feature.
- A failing store transaction (the copy cannot be written) counts as a failed read and does not fail the run.
- The existing `run.test.ts` cases still pass unchanged.

---

## T6. `radar new` marks and `radar fetch`

**Goal**: `radar new` shows which postings match an application, and `radar fetch` keeps the stored copy fresh.

**Owns**: `src/app/new-marks.ts`, `src/app/new-marks.test.ts`, `src/app/cli.ts` (the `fetch` and `new` actions
only), `src/query/new-postings.ts`, `src/query/new-postings.test.ts`

**Depends on**: T1, T2, T3, T5 (`refreshApplied`)

**Closes**: B5, FR-003 (`radar fetch`), FR-012, story 3, story 4 scenario 6

**Do**:

- [ ] T601 `new-postings.ts`: `NewPosting` gets `ats`, `board`, `atsJobId` (select only; WHERE and ORDER BY do not
      change).
- [ ] T602 `new-marks.ts`: `appliedMarks(postings, rows)` returns one mark text, or empty, per posting
      (contracts/cli.md); `appliedLine(settings, copy)` returns "applied list from <YYYY-MM-DD HH:MM>", "applied
      filter off" or "applied list: none yet". The status goes through `cleanField` and lower case.
- [ ] T603 `cli.ts`, `new` action: when the settings are on, read the copy once, add the mark at the end of each
      first line, print the extra line after the count line. No request to Notion.
- [ ] T604 `cli.ts`, `fetch` action: after the fetch loop, inside the lock, call `refreshApplied` (T5) with the real
      dependencies. Console output unchanged. No alert.

**Done when**:

- Story 3 scenarios 1 to 4 as unit tests of `appliedMarks` and `appliedLine` with a fixed copy: `[applied]`,
  `[applied: rejected 2026-11-14]`, `[applied: 2026-12-15]` (empty status), `[applied: rejected]` (no date), the
  three extra lines (filter off also when a copy exists). The functions take no fetch, so they cannot send a request.
- `new-postings.test.ts`: the three new fields come back; the existing cases are unchanged.
- Baseline postings still do not appear; an `unclear` posting with a match gets a mark.
- Story 4 scenario 6: the `fetch` action calls `refreshApplied` with the same dependency shape as the run (a test of
  a small wiring function if `cli.ts` stays untested, as in feature 2). No output code of `radar fetch` changes.
- The PR text lists step 7 of [quickstart.md](./quickstart.md) as "to do by Raman" (it needs his token).
