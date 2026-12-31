# Tasks: `radar health`

**Input**: [spec.md](./spec.md). There is no `plan.md`: the spec holds the decisions D1 to D16.

Four groups. Each group is one pull request for one agent. Build G1 first, then G2, then G3. G4 needs only G1, so it
can run at the same time as G2 and G3. Merge G4 after G3, because the README in G4 describes the line that G3 sends.
No two groups own the same file. "S1.2" is acceptance scenario 2 of user story 1.

## Rules for every task

- Delegate mode: write the code and prove it with tests. Test database only, a fixed clock, a temporary state folder,
  fake channels, invented companies. Tests write old `fetch_runs` rows directly.
- No migration (FR-001). No message, no launchd job, no query of the real database.
- Company names and error texts are untrusted input.
- Mark code that closes a spec decision with `// spec 007-radar-health D<n>`.
- Before the commit, `sh .claude/hooks/checks.sh` passes.
- Aim for a diff of 300 lines or fewer in each group, tests included. G3 and G4 can be larger because of the tests.

## Phase 1: Setup

No task. The feature needs no new dependency, setting or migration.

## Phase 2: Foundational - G1, the rules and the state format

**Goal**: one function says what is wrong with each active company. The other groups use its names and types. No
caller yet.

**Files**: `src/query/health.ts` (new), `src/query/health.test.ts` (new), `src/alert/state.ts`,
`src/alert/state.test.ts`.

**Depends on**: nothing.

**Closes**: D1, D2, D3, D4 (rules and order), D16 (the state keys).

**Shared names** (G2, G3 and G4 use them as written):

- In `src/query/health.ts`:
  - `listCompanyHealth(db, now): Promise<CompanyHealth[]>`: at most one entry for each active company.
  - `CompanyHealth`: `companyId`, `name` (not cleaned), and `kind` with the data of that kind:
    - `failing`: `since` (last good load, or the first load), `everGood`, `errors`, `lastError`.
    - `silent`: `since`, `before` (the "had" count of D2).
    - `last-failed`: `errors`, `lastGood` (or null).
    - `no-open`: `since` (or null for "never had one").
    - `no-new`: `newest` (the newest `first_seen_at`).
  - `Problem`: the entries of kind `failing` and `silent`. `problemsOf(list): Problem[]`.
  - `stamp(date)`: local time as `YYYY-MM-DD HH:MM` (FR-004).
  - `entryText(problem)`: the text after the name, as in the three entries of FR-003.
- In `src/alert/state.ts`:
  - `HealthState = { lastShownAt?: string; firstShown: Record<string, string> }`, stored as `RunState.health`.
    Times are ISO strings. A key is `<companyId>:<kind>`.
  - `readHealthState(state): HealthState`: a missing or damaged value gives `{ firstShown: {} }`.

- [x] T001 Add `HealthState` and `readHealthState` in `src/alert/state.ts`, with tests in `src/alert/state.test.ts`
      (missing, wrong type, a bad time, a good value)
- [x] T002 Write the rules in `src/query/health.ts`, with tests in `src/query/health.test.ts`

**Rules** (details that the code must keep):

- A load is a `fetch_runs` row with `finished_at`. Its time is `started_at`. Order loads by `id`.
- A company without a load is in no list. A company is good, failing and so on by the first match: `failing`,
  `silent`, `last-failed`, `no-open`, `no-new`.
- `failing` (D1): 3 or more errors after the last good load, and that load is 24 hours old or more. Without a good
  load, count the 24 hours from the first load.
- `silent` (D2): 0 open postings; the start is the last load with `closed_count > 0`; the highest open count in the 7
  days before the start, with the count at the beginning of those days, is 5 or more; a good load 24 hours or more
  after the start exists. The open count after a load is the sum of `new_count - closed_count` up to that load.
- `no-new`: no posting of the company has `first_seen_at` in the last 30 days.

**Tests that prove it**: S1.1, S1.2, S1.3 (the rule part). D1: no good load. D2: 40 to 3 to 0 in one day; 5 to 0 with
one posting closed every 10 days; a posting that closes and comes back; errors after the company went to 0. D3: 40 to
5 is no problem. D4: a company that fits three lists, a company without a load, an inactive company. Edge cases: a
company recovers and breaks again, a company comes back.

**Check**: `pnpm run typecheck && pnpm run test src/query/health.test.ts src/alert/state.test.ts`

## Phase 3: User Story 1 - Telegram tells me that a company is broken (P1)

**Independent test**: scheduled runs with a fixed clock and fake channels give the messages of S1.1 to S1.12.

### G2: when the line is due, and its text

**Goal**: a pure function takes the problems, the line state and the run start. It gives the line and the next state.

**Files**: `src/alert/health-line.ts` (new), `src/alert/health-line.test.ts` (new).

**Depends on**: G1.

**Closes**: D5, D7 (order, 600 characters, "and K more"), FR-003, FR-004.

**Shared name**: `planHealthLine(problems, state, now, telegramOn)` returns `{ line: string | null, ifShown:
HealthState, ifNotShown: HealthState }`.

- [ ] T003 [US1] Write `planHealthLine` in `src/alert/health-line.ts`, with tests in `src/alert/health-line.test.ts`

**Rules**:

- Both next states drop the keys of ended problems. An expired key stays while its problem lasts.
- Expired: the first shown time is 7 days old or more.
- Due: a problem is not in the state; or a problem is not expired and `lastShownAt` is missing, 23 h 30 min old or
  more, or in the future. With `telegramOn` false, each problem that is not expired makes the line due.
- `ifShown` sets `lastShownAt = now` and a first shown time for each problem that is not expired, also for those
  behind "and K more". `ifNotShown` adds no time.
- The line covers only problems that are not expired. New problems come first, then the order is by name. Clean each
  name with `cleanField` from `src/alert/text.ts`. The line has at most 600 characters.

**Tests that prove it**: S1.4, S1.5, S1.9, S1.10, S1.11. SC-001: hourly calls with one lasting problem give 3 lines in
72 and 7 in 240. D5: an empty state from a damaged file; `now` is the run start. D7: 60 problems with long names that
expire together. FR-003: `1 problem` and `2 problems`, the three entries. FR-004: a name with line breaks and direction
marks.

**Check**: `pnpm run typecheck && pnpm run test src/alert/health-line.test.ts`

### G3: the hourly run

**Goal**: the scheduled run sends the line, stores what Telegram accepted, and no longer has the `Failing:` footer.

**Files**: `src/alert/run.ts`, `src/alert/run.test.ts`, `src/alert/text.ts`, `src/alert/text.test.ts`,
`src/alert/notify.ts`, `src/alert/notify.test.ts`, `src/query/digest.ts`, `src/query/digest.test.ts`.

**Depends on**: G1, G2.

**Closes**: D6, D7 (place), D8, D15, D16 (message, list file, state), FR-002.

- [ ] T004 [US1] In `src/alert/text.ts` and `src/alert/notify.ts`, replace the `failing` argument with the health line
      (`string | null`): the first footer line in the digest and the list file, and the second line of
      `summaryOnlyText`. The macOS notification does not change
- [ ] T005 [US1] In `src/alert/run.ts`, call `listCompanyHealth` and `planHealthLine` after the loads and the automatic
      drop, and store the next state after the send
- [ ] T006 [US1] Remove `listFailingCompanies` and `FailingCompany` from `src/query/digest.ts` and
      `src/alert/text.ts`, with their tests

**Rules**:

- Use `ifShown` only when Telegram accepted a message with the line. Else use `ifNotShown`. macOS does not count.
- With no message, the line waits. A summary-only message is the only message that a run with nothing new can send.
- A failed health step gives no line, keeps `state.health`, and writes the fixed text
  `health step failed; the run goes on` to the log. The run result does not change.
- A whole-run failure does not run the health step and does not change `state.health`.
- Rewrite the tests that expect `Failing:` for the new behavior. Keep what they prove about the other footer lines.

**Tests that prove it**: S1.1, S1.6, S1.7, S1.8, S1.12. SC-001 through the run. SC-002: no problem, and only expired
ones, give the old message without `Failing:`. D6: the send fails, then the next run has the line. D7: digest, nothing
new, `HOURLY_SUMMARY` off, no Telegram. D8: 3 errors in 3 hours give no name. D15: a health query that throws, with and
without a digest. D16: the Telegram text, the list file and `state.json` hold no error text and no name in the state.
Edge cases: the first run after the feature ships, a store that fails after the send.

**Check**: `pnpm run typecheck && pnpm run test src/alert src/query/digest.test.ts`

## Phase 4: User Story 2 - I look at the state of the radar (P1)

**Independent test**: `radar health` on test data prints the sections of the spec example and changes nothing.

### G4: the command and the documents

**Goal**: `radar health` prints the report.

**Files**: `src/query/health-report.ts` (new), `src/query/health-report.test.ts` (new), `src/app/health-commands.ts`
(new), `src/app/health-commands.test.ts` (new), `src/app/cli.ts`, `README.md`, `docs/BRIEF.md`.

**Depends on**: G1. Merge after G3.

**Closes**: D4 (dropped companies, same problems as the line), D9, D10, D11, D12, D13, D14, D16 (error text only in the
terminal).

- [ ] T007 [US2] Write the reads in `src/query/health-report.ts` (any load, last good load, dropped companies, load
      times), with tests in `src/query/health-report.test.ts`
- [ ] T008 [US2] Write `registerHealthCommands(program, deps)` in `src/app/health-commands.ts`, register it in
      `src/app/cli.ts`, with tests in `src/app/health-commands.test.ts`
- [ ] T009 [US2] Describe `radar health` and the health line in `README.md` and `docs/BRIEF.md`

**Rules**:

- Follow the example in the spec for the section order and the words. A failing company without a good load uses the
  words of `entryText`. An expired problem is in the report.
- Filters: `countWindow(db, now - 7 days, now)` from `src/query/summary-counts.ts`, without a change to that file (D9).
- Dropped: `discovered_companies` in state `dropped`, ended in the last 30 days, whose company is not active.
- Load times: good loads of active companies that started in the last 7 days; leave out a load that ends before it
  starts; the 5 highest medians (D11).
- Database not opened: the D13 "not reachable" text. A failed read: `The health data cannot be read.` Both exit 1.
- No lock, no send, no state write (D14).

**Tests that prove it**: S2.1, S2.2, S2.3, S2.4. D4: the report names the same problems as `problemsOf`; a dropped
company that was added again. D9: a changed verdict counts once; the groups add up to the total. D10: a list of 50; a
name and an error with line breaks and terminal codes. D11: one load of 2 h 11 min among loads of 48 s; a load that
ends before it starts. D12: only failed loads. D13: one test for each case.

**Check**: `pnpm run typecheck && pnpm run test src/query/health-report.test.ts src/app/health-commands.test.ts`

**Hand check (Raman, after the merge, not the agent)**: run `pnpm radar health` once. The output alone says what is
broken and since when (SC-003).

## Phase 5: Polish

No task. The documents are in G4. The earlier specs already have their dated lines.

## Coverage

| Item | Group  | Item   | Group          |
| ---- | ------ | ------ | -------------- |
| D1   | G1     | D13    | G4             |
| D2   | G1     | D14    | G4             |
| D3   | G1     | D15    | G3             |
| D4   | G1, G4 | D16    | G1, G3, G4     |
| D5   | G2     | FR-001 | G1, G2, G3, G4 |
| D6   | G3     | FR-002 | G3             |
| D7   | G2, G3 | FR-003 | G1, G2         |
| D8   | G3     | FR-004 | G1, G2         |
| D9   | G4     | SC-001 | G2, G3         |
| D10  | G4     | SC-002 | G3             |
| D11  | G4     | SC-003 | G4 (by hand)   |
| D12  | G4     |        |                |
