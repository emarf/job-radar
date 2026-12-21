# Tasks: A Telegram report every hour (hourly summary)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/messages.md](./contracts/messages.md), [quickstart.md](./quickstart.md)

## Fleet lanes

| Id  | Title                           | Files (owned)                                                                                                        | Depends on | Closes                                                                                                                     |
| --- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| T1  | Window counts query             | `src/query/summary-counts.ts`, `src/query/summary-counts.test.ts`                                                    | none       | D5, FR-005, SC-003, story 1 scenarios 3, 4, 14, 15                                                                         |
| T2  | Summary text and digest tail    | `src/alert/text.ts`, `src/alert/text.test.ts`, `src/alert/notify.ts`, `src/alert/notify.test.ts`                     | none       | D8, FR-003, FR-004, FR-007, SC-005, story 2 scenario 3                                                                     |
| T3  | Window, setting and state parts | `src/alert/summary.ts`, `src/alert/summary.test.ts`, `src/alert/state.ts`, `src/alert/state.test.ts`, `.env.example` | T2         | D4, D7 (state mapping), D11, B6, FR-006 (field), FR-010, story 1 scenarios 7 to 13                                         |
| T4  | Summary in the scheduled run    | `src/alert/run.ts`, `src/alert/run.test.ts`                                                                          | T1, T2, T3 | B1 to B5, D1 to D3, D6, D9, FR-001, FR-002, FR-006, FR-009, FR-012, FR-014, SC-001, SC-002, SC-004, SC-006, stories 1 to 4 |
| T5  | Failure text for failed runs    | `src/alert/run.ts`, `src/alert/run.test.ts`                                                                          | T3, T4     | D10, FR-011, FR-014 (failure text), story 3 scenario 4, story 5                                                            |
| T6  | Status line                     | `src/alert/schedule.ts`, `src/alert/schedule.test.ts`, `src/app/alert-commands.ts`                                   | T3         | FR-008, story 4 scenario 6                                                                                                 |

Order: T1 and T2 can start together. T3 needs the `SummaryInput` type of T2. T4 needs T1, T2 and T3. T6 needs only T3,
so it can run next to T4 and T5 (it shares no file with them). T5 follows T4 because both write `run.ts` and
`run.test.ts`: no two lanes that run at the same time write the same file. T1, T2, T3 and T6 each leave the repository
green on their own, because nothing calls their new code until T4.

## Rules for every task

- Delegate mode: write the code and prove it with tests. Tests use the test database only (XIII), fake channels, fake
  ATS and Notion answers and a clock that each test sets per run (FR-013). No network, no real Telegram message.
- Mark code that closes a spec decision with `// spec 004-hourly-summary D<n>` (or `B<n>`, `FR-<nnn>`).
- Done always includes: `pnpm run typecheck && pnpm run format:check && pnpm run test` pass, and
  `sh .claude/hooks/checks.sh` passes.
- No new dependency, no migration. Code in `src/alert` and `src/query` takes a `Db` where it needs one and never runs
  `BEGIN`, `COMMIT` or `ROLLBACK` (VIII), passes values as `$n` parameters (IX), and imports nothing from `src/app`
  (VII).
- Tests hold example data only (VI). No summary text holds a company name, title, link or error text (FR-004).

---

## T1. Window counts query

**Goal**: one query counts the new postings of a window by bucket, and agrees with `listNewPostings`.

**Owns**: `src/query/summary-counts.ts`, `src/query/summary-counts.test.ts`

**Depends on**: none

**Closes**: D5, FR-005, SC-003; story 1 scenarios 3, 4, 14, 15

**Do**:

- `countWindow(db, start, end)` returns `{ total, location, role, unclear, fit }`. Set: open, non-baseline postings of
  active companies with `first_seen_at > start` and `<= end`. Bucket by `verdict`; split `drop` by
  `role_reason IS NOT NULL` into role and location (XI). One SQL, `$n` parameters.
- `listWindowFit(db, start, end)` returns the fit postings of the same set with `company`, `title`, `url`, `ats`,
  `board`, `atsJobId` (the input of `matchApplied`).

**Done when**:

- A posting dropped by both rules counts once, as role.
- Baseline, closed and inactive-company postings do not count; a posting first seen exactly at `start` does not count;
  one first seen exactly at `end` counts.
- A closed posting that came back (new `first_seen_at`) counts in the window of its return.
- Parity test: for a mixed set, the verdicts of `listNewPostings(db, start, true)` without the postings first seen at
  `start` give the same four numbers, and `total = location + role + unclear + fit`.

---

## T2. Summary text and digest tail

**Goal**: the Telegram texts exist as pure functions, and a digest can carry the summary at its end.

**Owns**: `src/alert/text.ts`, `src/alert/text.test.ts`, `src/alert/notify.ts`, `src/alert/notify.test.ts`

**Depends on**: none

**Closes**: D8, FR-003, FR-004, FR-007, SC-005; story 2 scenario 3

**Do**:

- Export `SummaryInput` ([data-model.md](./data-model.md)), `summaryLines(input)` and `summaryOnlyText(input, now)`.
  Formats: [contracts/messages.md](./contracts/messages.md). The hidden line shows only when Notion is `ok` and the
  count is above 0.
- `telegramText(digest, failing, notes, summary?)`: after the footer, add `summary since <start>` and the summary
  lines. Posting lines are cut first with "and K more"; the footer and the summary stay.
- `deliver(channels, digest, failing, notes, summary?)`: the summary goes to the Telegram text only. The notification
  text and the list file stay byte for byte the same.

**Done when**:

- The text of story 1 scenario 1 matches exactly. Scenario 2 (T = 0, no hidden line), scenario 5 and 6 (no hidden
  line), scenarios 7, 8, 11, 12 (the discovery line) are text tests.
- `<start>` is `HH:MM` on the same day and `YYYY-MM-DD HH:MM` on an earlier day.
- A digest of 60 long posting lines stays inside 4,096 characters, with the summary lines whole.
- With no summary argument, every old `telegramText`, `listFileHtml` and `notificationText` test passes unchanged.
- A test checks that each line of a summary-only text is one of the lines of FR-003.

---

## T3. Window, setting and state parts

**Goal**: the pure parts that the run needs: the setting, the window, the discovery word, the hidden count and the new
state field.

**Owns**: `src/alert/summary.ts`, `src/alert/summary.test.ts`, `src/alert/state.ts`, `src/alert/state.test.ts`,
`.env.example`

**Depends on**: T2 (the `SummaryInput` type)

**Closes**: D4, D7 (state mapping), D11, B6, FR-006 (the field), FR-010; story 1 scenarios 7 to 13

**Do**:

- `RunState.reportWindowEnd?: string` in `state.ts`. Old files read as "no report yet".
- `summaryOn(env)`: off for "0", "false", "off" (any case, outer spaces); on for unset, empty and anything else.
- `reportWindow(state, now)`: `{ start, end: now }`; start is the stored end when valid and not after `now`, else
  `now − 1 hour`.
- `discoverySummary(state.discovery, now)`: not run today, failed (`stepFailed` is today), or `added` from `addedToday`
  with the failed sources in the fixed order; a retry that worked is not named (R7).
- `countHidden(fit, rows)`: runs `matchApplied` and counts `hide` results.
- `.env.example`: `HOURLY_SUMMARY=` empty, with a comment that "0" turns the summary off.

**Done when**:

- Tests for `summaryOn`: "0", "false", "OFF", " off " off; "", "1", "yes", "of" on.
- `reportWindow` tests for the cases of scenarios 9, 10 and 13 (earlier day, no stored end, clock back).
- Discovery tests for scenarios 7, 8, 11 and 12, and for `off`/`none` sources that are not named.
- `countHidden`: an "In progress" row hides a fit posting; a "note" row does not count; empty rows give 0.
- `state.test.ts`: a state with and without `reportWindowEnd` round-trips.

---

## T4. Summary in the scheduled run

**Goal**: every scheduled run sends one Telegram message, and the window moves only when Telegram accepts it.

**Owns**: `src/alert/run.ts`, `src/alert/run.test.ts`

**Depends on**: T1, T2, T3

**Closes**: B1 to B5, D1 to D3, D6, D9, FR-001, FR-002, FR-006, FR-009, FR-012, FR-014 (summary and digest), SC-001,
SC-002, SC-004, SC-006; stories 1 to 4 (scenario 6 of story 4 is T6)

**Do**:

- After the candidate list: when `summaryOn(deps.env)` and Telegram is on, build the `SummaryInput` inside one `try`:
  `reportWindow`, `countWindow`, `listWindowFit` and `countHidden` (only when the Notion read was `ok`), the fetch
  counts (`companies.length - failed` ok, `failed` failed), the Notion word, `discoverySummary`.
- No candidate and a summary: `sendTelegram(summaryOnlyText(...))` before `dailyDiscovery`. Write
  `delivery.telegram` and leave `delivery.mac`. On `ok`, set `reportWindowEnd` to the run start. Result stays
  `nothing-new`. A failed send adds no failure alert and keeps the window.
- Candidates and a summary: pass the summary to `deliver`. Move `reportWindowEnd` only when `report.telegram?.ok`.
- A throw while building the summary: no summary, a digest goes out as before, no digest means no send, the window does
  not move, one fixed stderr line.
- Summary off or Telegram off: the run is as before this feature.

**Done when**: run tests with fake channels and a clock set per run show:

- Story 1 scenario 1: exact message, no macOS call, result `nothing-new`. Scenario 2 and 3 (T = 0; role wins).
- Scenario 14: a manual `radar fetch` at 13:30 and the 14:00 run count each posting once. Scenario 16: no footer line
  in a summary-only message. Scenario 17: a failing count query sends nothing and leaves the window.
- Story 2: one message with the digest and the tail; the macOS text and the list file are unchanged; scenario 4
  (Telegram fails, macOS works: postings alerted, window not moved); scenario 5 (candidate first seen before the
  window is a line, not a count); scenario 6.
- Story 3: scenario 1 and 2 (a failed 23:00 send, then 08:00 "since 22:00" with the whole night, no copy of the 23:00
  summary), scenario 3.
- Story 4: scenarios 1 to 5 with `HOURLY_SUMMARY` "0", "false", "OFF", unset, "1", an empty Telegram token, and a manual
  fetch that sends nothing and does not move the window.
- Every message text of the file holds no company name, title, link or error text (SC-005 at run level); the existing
  tests of features 1 to 3 pass with `HOURLY_SUMMARY=0` and unchanged expectations (SC-006).

---

## T5. Failure text for failed runs

**Goal**: a failed run still tells Raman every hour, without breaking the 6-hour alert rule.

**Owns**: `src/alert/run.ts`, `src/alert/run.test.ts`

**Depends on**: T3, T4 (same files; run it after T4 is merged)

**Closes**: D10, FR-011, FR-014 (failure text); story 3 scenario 4; story 5

**Do**:

- In `fail()`, when `failureAlertDue` is false, the summary is on and Telegram is on: send `failureText(kind, at)` to
  Telegram only. Write `delivery.telegram`, leave `delivery.mac`, `lastFailureAlertAt` and `reportWindowEnd` alone. A
  failed send is dropped.
- When the alert is due, nothing changes: both channels, time kept only if a channel delivered it.
- A `busy` run still sends nothing and writes nothing.

**Done when**:

- Story 5 scenarios 1 to 5 pass: 10:00 alert to both, 11:00 to 15:00 Telegram text only with `lastFailureAlertAt` still
  10:00, 16:00 full alert again, the window of the first summary after recovery starts at the last report with
  numbers, a run on the lock sends nothing.
- Story 3 scenario 4: every fetch fails, alert not due, the Telegram send fails, nothing else changes.
- With `HOURLY_SUMMARY=0` no failure text goes out and the failure tests of feature 1 pass unchanged.

---

## T6. Status line

**Goal**: `radar schedule status` shows the state of the hourly summary.

**Owns**: `src/alert/schedule.ts`, `src/alert/schedule.test.ts`, `src/app/alert-commands.ts`

**Depends on**: T3

**Closes**: FR-008; story 4 scenario 6

**Do**:

- `StatusInput` gets `hourlySummary: boolean`. `statusText` adds one line after the Notion line: `Hourly summary: off`,
  `Hourly summary: on, last report <YYYY-MM-DD HH:MM>` (from `reportWindowEnd`, local time) or
  `Hourly summary: on, no report yet`.
- `alert-commands.ts` passes `summaryOn(d.env)` and nothing else (VII).

**Done when**: `statusText` tests cover the three lines; every old `statusText` test passes with the new input field
set; the line holds no error text.
