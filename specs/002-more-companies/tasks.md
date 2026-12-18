# Tasks: More companies

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/cli.md](./contracts/cli.md), [quickstart.md](./quickstart.md)

Rules for every task:

- Delegate mode: write the code and prove it with tests. Tests use the test database only (XIII), saved responses in
  `test/fixtures/`, a fake probe, fake ATS responses and a fixed "now". No network (FR-013).
- Mark code that closes a spec decision with `// spec 002-more-companies D<n>` (or `B<n>`, `FR-<nnn>`).
- Done always includes: `pnpm run typecheck && pnpm run format:check && pnpm run test` pass, and
  `sh .claude/hooks/checks.sh` passes.
- Each task owns its files. No two tasks that can run at the same time write the same file.
- No new dependency. Code in `src/collect`, `src/query` and `src/alert` takes a `Db`, never runs `BEGIN`, `COMMIT` or
  `ROLLBACK` (VIII), passes values as `$n` parameters (IX), and imports nothing from `src/app` (VII).
- Fixtures hold example data only: invented companies, `example.com` links, no user names, no e-mail addresses (VI).
- Source text is untrusted (III): read fields, never run or open it.

**Order**: T1 first. T2, T3 and T4 can run in parallel after it (T3 and T4 need nothing from T1, so they may start
at once). T5 needs T1, T3 and T4. T6 needs T1, T2 and T5. T7 needs T1 and T2 and can run next to T5 and T6, because
it shares no file with them.

---

## T1. Migration and the discovered list

**Goal**: the database holds discovered companies, and both `radar fetch` and the scheduled run can fetch them.

**Owns**: `db/migrations/0011_discovery.sql`, `src/collect/discovered.ts`, `src/collect/discovered.test.ts`,
`src/query/discovered.ts`, `src/query/discovered.test.ts`, `src/app/cli.ts` (only the `fetch` action)

**Depends on**: none

**Closes**: D8, D9, B4 (read side), FR-006 (the `discovery_seen` table), FR-012 (`radar fetch` keeps name, inputs and
output), FR-014; entities of [data-model.md](./data-model.md)

**Do**:

- Migration `0011_discovery.sql` with Up and Down: `discovered_companies`, `discovery_seen`, `discovery_meta`,
  `fetch_runs.not_found` (data-model.md).
- `listActiveDiscovered(db)` (query): active rows as `CompanyConfig` (`notes` null).
- `isBlocked(db, { name, ats, board }, now)` (query): the four rules of the B4 section in data-model.md (the
  `companies.yaml` rule is the caller's).
- `effectiveCompanies(db, yaml)` (collect): sets `listed` (reason `in companies.yaml`, `ended_at` now) on active rows
  whose `(ats, board)` is in `yaml`; returns `[...yaml, ...active discovered not in yaml]`.
- `removeDiscovered(db, name, now)` (collect): case and outer spaces ignored; active or dropped row becomes `removed`
  and its `companies` row `active = false`. Returns `removed` or `not-found`. (The `companies.yaml` check is T7's.)
- In `cli.ts`, `radar fetch` passes `effectiveCompanies` to `markActiveCompanies` and the loop. Output text stays.

**Done when**:

- A test applies Up, Down, Up on the test database (inside `BEGIN … ROLLBACK`).
- `effectiveCompanies`: yaml only; yaml plus discovered; a discovered company that is now in yaml becomes `listed`
  and is not returned twice; `dropped`, `removed` and `listed` rows are not returned.
- `isBlocked` tests: hand-list company (by board and by name with other case), company once in yaml (inactive
  `companies` row, no discovered row), `removed`, `dropped` 30 days ago blocked, 91 days ago free, `active`, `listed`.
- `removeDiscovered`: case-insensitive match, postings of the company leave `listDigestCandidates`, unknown name
  gives `not-found`, and a second call on a `removed` row gives `not-found` and changes nothing.
- Manual `radar fetch` still prints the same lines (a unit test of the merged list is enough; `cli.ts` has no test).

---

## T2. First fetch of an auto-added company, and auto-drop

**Goal**: an auto-added company gets the 14-day first fetch, and a company that gives nothing is dropped.

**Owns**: `src/collect/fetch.ts`, `src/collect/fetch.test.ts`, `src/collect/autodrop.ts`,
`src/collect/autodrop.test.ts`, `src/query/discovered-health.ts`, `src/query/discovered-health.test.ts`

**Depends on**: T1

**Closes**: D6, D11, D12, D13, B6, B7, constitution "What Must Not Change" item 2 (the 14-day exception)

**Do**:

- `runFetch`: set `fetch_runs.not_found` when the error is an `HttpError` with status 404 or 410 (R6). Keep the
  returned `FetchOutcome` shape.
- `runFetch`: for a fresh auto-added company (R7), read the known `ats_job_id` values before the sync, then mark as
  baseline only the postings that are new to the database and were published more than 14 days before `now`. Do not
  also run the hand rule for such a company.
- `src/query/discovered-health.ts`: `clockStart`, `okPostingCount` (non-baseline `verdict = 'ok'`, open or closed),
  `daysLeft`, `listDropDue(db, now)` (60 days or three `not_found` runs, R8), and `listDiscoveredView(db, now)` for
  `radar discover` (active rows with name, ats, board, source, post title and link, ok count, days left).
- `autodrop.ts`: `dropDueCompanies(db, now)` sets `dropped`, `ended_at`, the fixed `end_reason` and
  `companies.active = false`; returns the count and reasons.

**Done when**:

- Scenario 6 of story 1: A (3 days) and C (no date) are not baseline, B (40 days) is baseline. A future date is new.
  A failed first fetch sets no baseline, and the next successful one uses the rule (edge case).
- Re-add (D13): old known postings keep their flags; new old ones are baseline; `ok` count counts open and closed.
- A hand-added company still gets all-baseline on its first fetch (regression test).
- Story 3, scenarios 1 to 4: 61 days drops, 20 days since the last `ok` keeps with 40 days left, three 404 runs drop
  with "board gone", three connection-error runs drop nothing, two 404 runs drop nothing, a fresh `ok` posting
  restarts the clock, a company dropped is `active = false`.
- A drop is idempotent (a second call changes nothing).

---

## T3. The four source readers

**Goal**: each source gives a list of `SourceItem` from a saved response, with fixed keywords and no personal data.

**Owns**: `src/collect/discover-settings.ts`, `src/collect/discover-types.ts`, `src/collect/discover-hn.ts`,
`src/collect/discover-jobicy.ts`, `src/collect/discover-wwr.ts`, `src/collect/discover-target.ts`, one
`.test.ts` for each, `test/fixtures/hn-thread.json`, `test/fixtures/hn-comments.json`, `test/fixtures/jobicy.json`,
`test/fixtures/wwr.xml`, `test/fixtures/target-companies.example.md`, `.env.example`

**Depends on**: none

**Closes**: B1, B2 (the input table: which field is title, location, remote and text), D1, D3 (inputs), B10 (fixed
keywords, only official hosts), FR-007 (stored fields only), FR-010 (the file reader: columns, header rows, hash),
FR-011, FR-015 (the switch and the parser)

**Do**:

- `discover-types.ts`: `SourceName`, `SourceItem`, `SourceResult` (data-model.md).
- `discover-settings.ts`: `readSettings(env)` → keywords, Jobicy region, `targetPath` (from `TARGET_COMPANIES_PATH`,
  empty means off), `wwr` (true only for `DISCOVER_WWR=1`). Committed defaults. `.env.example` gets both names, empty.
- `discover-hn.ts`: `readHn(fetchFn, now)` per R1: find the current month thread, read top-level comments, company =
  first part of the first line, title = the first line without that part, `location` = the same string, `remote`
  null, text = the whole comment text. No thread: `{ status: 'none' }`.
- `discover-jobicy.ts`: `readJobicy(fetchFn, settings)` per R2. `remote` true, location from `jobGeo`.
- `discover-wwr.ts`: `readWwr(fetchFn)` per R3. Not called when the switch is off (T5 checks the switch; the test
  proves `readSettings` gives `wwr: false` by default).
- `discover-target.ts`: `readTargetList(path)` per R4, returns names and the file hash; throws when the file is
  missing or has no names (T5 turns that into `missing` or `failed`).
- All requests go through `getJson` or `getText` with the injected `fetchFn`. Cut company and title to 120.

**Done when**:

- Each reader has a test with its saved response: items, ids, field mapping per the B2 table, HTML decoded, a comment
  with no first-line separator skipped, a reply (not top-level) skipped.
- A test checks that no item field holds the author name or an e-mail address, and the fixtures have none.
- A test reads the `fetchFn` calls: URLs only on the three official hosts, query strings only fixed keywords.
- Target list: header and separator rows skipped, `**bold**` and links cleaned, empty file throws, missing file throws.

---

## T4. Board match and relevance

**Goal**: given a source item, say whether it passes the rules and which live board it has.

**Owns**: `src/collect/discover-match.ts`, `src/collect/discover-match.test.ts`, `src/collect/probe.ts`,
`src/collect/probe.test.ts`

**Depends on**: none (input types are structural, not imported from T3)

**Closes**: B2 (the two rules), B3, D4 (the post rules and the live board), FR-009, FR-006 (network error versus
miss), B10 (slugs only through `slugCandidates`; links are parsed, not opened)

**Do**:

- `probe.ts`: new `probeBoards(name, fetchFn)` → `{ hits, failures }` (R5). `probe` returns `hits` and keeps its
  name and inputs (`radar companies probe` does not change).
- `discover-match.ts`:
  - `passesRules(item, spokenLanguages)`: `roleMismatch(item.title) === null` and `classifyLocation(...)` is `ok` or
    `unclear`.
  - `atsFromText(text)`: the table of R5, first matching link wins, host compared whole, board form checked.
  - `boardStats(ats, board, fetchFn, spokenLanguages)` → `{ open, ok }` (R5).
  - `matchBoard(item, deps)`: link first, else `probeBoards`; the board needs `open >= 1`; returns
    `{ kind: 'board', ats, board, open, ok }`, `{ kind: 'none' }` or `{ kind: 'retry' }` (network error, no hit).

**Done when**:

- `atsFromText` tests: one positive per ATS (10), `jobs.ashbyhq.com.example.net` rejected, `http://` rejected,
  Teamtailor custom domain rejected, bad board characters rejected, two links give the first valid one.
- `passesRules` tests: scenarios 3 and 4 of story 1 ("android" fails, "US only" fails); a multi-role HN line passes.
- `matchBoard` tests with fake `fetchFn`: link to a board with 0 postings gives `none`; probe with Greenhouse 40 and
  Lever 3 gives Greenhouse (scenario 2); no hit and one 503 gives `retry`; no hit and only 404 gives `none`.
- `probe.test.ts` still passes and gets a test for `failures` (404 and 410 are not failures).

---

## T5. The daily discovery step

**Goal**: one function reads the sources, picks up to 20 companies and adds them.

**Owns**: `src/collect/discover.ts`, `src/collect/discover.test.ts`

**Depends on**: T1, T3, T4

**Closes**: D2 (sources find companies only: no posting is written), D4, D5, B4 (applied), B5, FR-002 (one source
cannot stop another), FR-006, FR-007 (what is stored), FR-010 (the hash rule), FR-013 (every dependency is an
input), D10 (the limits inside the step)

**Do**:

- `runDiscovery(db, deps)`: `deps` holds `now`, `fetch`, `settings`, `yaml`, `spokenLanguages`, `deadline`,
  `withTransaction`, `probe` (replaceable). Flow as in plan.md, "Discovery step".
- Order: target list, HN, Jobicy, WWR. WWR is skipped when the switch is off (`off`, no request). The target list
  is skipped when its hash equals `discovery_meta.target_hash` (`none`) or its setting is empty (`off`). A missing
  file gives `missing`; an unreadable answer gives `failed`.
- Target-list items skip `passesRules`. Dedupe by `isBlocked` and by names already chosen in this step; the first
  source in the order wins, the other item is marked seen.
- Rank by `ok`, newer post date, name (B5). Add 20 at most, each in `withTransaction`: insert or revive the
  `discovered_companies` row, insert `discovery_seen`. Items over the limit and items cut by the deadline stay unseen.
- Store the target hash only when every name of the file is seen (FR-010).
- Return `{ added, sources }` (data-model.md). Never throws for a source or a probe failure.

**Done when**:

- Scenarios 1, 2, 3, 4, 5, 9 and 10 of story 1 with fixtures and a fake probe. Scenario 9 uses 35 candidates: the
  20 with most `ok` postings are added, the 15 others are added the next day.
- Story 2, all five scenarios. Scenario 5: 25 names, 20 added, hash not stored, the next call reads the file again.
- Edge cases: same company in HN and Jobicy (added once, first source stored), target list before HN, network error
  leaves the item unseen, an old dropped company (91 days) is added again, deadline stops the step and leaves items
  unseen, comment edited or deleted later is not read again.
- Story 5, scenario 1: Jobicy answers 500, the other sources still add companies, the result says `failed`.
- A test asserts that nothing is written to `postings`.

---

## T6. Run integration, state, footer and status

**Goal**: the scheduled run drops, discovers once a day, and tells Raman through the footer and the status.

**Owns**: `src/alert/run.ts`, `src/alert/run.test.ts`, `src/alert/state.ts`, `src/alert/state.test.ts`,
`src/alert/text.ts`, `src/alert/text.test.ts`, `src/alert/notify.ts`, `src/alert/notify.test.ts`,
`src/alert/schedule.ts`, `src/alert/schedule.test.ts`, `src/app/alert-commands.ts`, `src/app/alert-commands.test.ts`

**Depends on**: T1, T2, T5

**Closes**: D7, D10 (place in the run, lock held, failed delivery does not stop the step), B9, FR-001, FR-002,
FR-003, FR-004, FR-005, FR-015 (status shows "off"), FR-012 (no existing command changes)

**Do**:

- `state.ts`: `RunState.discovery` per data-model.md.
- `run.ts`: use `effectiveCompanies`; run `dropDueCompanies` after the fetch loop; after the digest (and on the
  nothing-new and failed-delivery paths) run the daily step when the local time is 09:00 or later and
  `state.discovery.day` is not today. Wrap it in try/catch. Write `day`, source results, `failedDays` and
  `addedUnshown`. `deadline = min(now + 20 min, runStart + 50 min)`. The lock stays held until the step ends.
- `text.ts` and `notify.ts`: `deliver`, `telegramText`, `listFileHtml` take `notes: string[]`; the footer shows the
  failing line, then the notes. `run.ts` builds the notes from state (contracts/cli.md). `addedUnshown` resets only
  when a digest was delivered.
- `schedule.ts` and `alert-commands.ts`: `statusText` prints the discovery lines (contracts/cli.md).

**Done when**:

- Story 1 scenarios 7 and 8; story 5 scenarios 1 to 5 in `run.test.ts` with fake sources: discovery at 09:05 once,
  not at 10:00 and 11:00, runs at 11:30 after a sleep, a manual fetch runs none.
- A run with discovery throwing returns the same result and sends no failure alert (SC-004).
- Footer: "3 companies added" shows once; "discovery: HN failed 3 days in a row" shows at 3 and not at 2; footer lines
  inside the 4,096 limit with 40 postings; no company or error text in any footer line (FR-005).
- A dropped company is absent from the digest and the failing footer in the same run (D10).
- A whole-run failure (empty `companies.yaml`) runs no discovery.
- `statusText` shows `off` for an empty target setting and for WWR off, and `missing` for a missing file.
- Existing run, state, text and schedule tests still pass.

---

## T7. `radar discover` and `radar discover remove`

**Goal**: Raman sees what discovery added and can remove a company for good.

**Owns**: `src/app/discover-commands.ts`, `src/app/discover-commands.test.ts`, `src/app/cli.ts` (registration only)

**Depends on**: T1, T2

**Closes**: B8, FR-008, FR-012, B10 (credit line), story 4

**Do**:

- `registerDiscoverCommands(program, deps)`: `discover` prints one line per active company from `listDiscoveredView`
  and the credit lines; `discover remove <name>` calls `removeDiscovered`, after checking `companies.yaml`
  (`--companies <path>`, default `companies.yaml`). Exit codes per contracts/cli.md. No data SQL in `src/app` (VII).
- Print names and titles through `cleanField` from `src/alert/text.ts`.
- Register the command in `cli.ts` next to `registerAlertCommands`.

**Done when**:

- Story 4, scenarios 1 to 5, with the test database and prepared rows: output lines, Jobicy credit, remove is case
  insensitive, postings leave the digest candidates and `listNewPostings`, unknown name exits non-zero and changes
  nothing, a name in `companies.yaml` is refused, a title with a line break and U+202E prints with one space each.
- `radar fetch`, `radar new` and the other commands keep their names and inputs.

---

## Coverage

Decisions: D1 T3 · D2 T5 · D3 T3, T4 · D4 T4, T5 · D5 T5, T7 · D6 T2 · D7 T6 · D8 T1 · D9 T1 · D10 T5, T6 · D11 T2 ·
D12 T2 · D13 T2.

| Item   | Closed by              | Item   | Closed by  |
| ------ | ---------------------- | ------ | ---------- |
| B1     | T3                     | FR-001 | T5, T6     |
| B2     | T3, T4                 | FR-002 | T5, T6     |
| B3     | T4                     | FR-003 | T6         |
| B4     | T1, T5                 | FR-004 | T6         |
| B5     | T5                     | FR-005 | T6         |
| B6     | T2                     | FR-006 | T1, T4, T5 |
| B7     | T2                     | FR-007 | T3, T5     |
| B8     | T1, T7                 | FR-008 | T7         |
| B9     | T6                     | FR-009 | T4         |
| B10    | T3, T4, T7             | FR-010 | T3, T5     |
| FR-011 | T3                     | FR-012 | T1, T6, T7 |
| FR-013 | T3, T4, T5 (all tests) | FR-014 | T1         |
| FR-015 | T3, T5, T6             |        |            |

Success criteria SC-001 to SC-003 and SC-007 are outcomes that the owner checks on real data after merge. SC-004 to
SC-006 are covered by tests in T6, T5 and T2.
