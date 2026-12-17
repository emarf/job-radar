# Tasks: Apply early

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/](./contracts/)

Rules for every task:

- Delegate mode: write the code and prove it with tests. Tests use the test database only (XIII) and fakes (FR-013).
- Mark code that closes a spec decision with `// spec 001-apply-early D<n>`.
- Done always includes: `pnpm run typecheck && pnpm run format:check && pnpm run test` pass, and `sh .claude/hooks/checks.sh` passes.
- Each task owns its files. No two tasks that can run at the same time write the same file.
- No new dependency. Code in `src/alert/` follows constitution VIII and IX: it takes a `Db`, never runs `BEGIN`/`COMMIT`,
  and passes values as `$n` parameters. It imports nothing from `src/app`.

**Order**: T1, T2 and T3 can run in parallel. T4 needs T2 and T3. T5 needs T1, T2, T3 and T4. T6 needs T5.

---

## T1. Migration `alerted_at` and the read queries

**Goal**: the database knows which postings were alerted, and the read-only queries for digest, footer and lag exist.

**Owns**: `db/migrations/0010_alerted_at.sql`, `src/query/digest.ts`, `src/query/digest.test.ts`,
`src/query/lag.ts`, `src/query/lag.test.ts`

**Depends on**: none

**Closes**: D9, D8 (data side), B3 (query side), FR-002 (order, null score last), FR-008, FR-009 (numbers), FR-010 (data)

**Do**:

- Migration per [data-model.md](./data-model.md): `alerted_at`, `alert_baseline`, mark all existing rows (D9), Down drops both.
- `listDigestCandidates(db, profileVersion)`: open, non-baseline, active, `verdict = 'ok'`, `alerted_at IS NULL`; score
  descending, nulls last, then `first_seen_at` descending, `id`. Returns id, company, title, url, score, publishedAt, firstSeenAt.
- `listFailingCompanies(db)`: active companies with 3 or more `error` fetch runs since their last `ok` run (manual runs count);
  returns name and count, most failures first.
- `lagStats(db, since)`: count; median and max for the three intervals (percentile in SQL); count of postings with
  `published_at` later than `first_seen_at` (left out of the two publication intervals); list of `ats` with count of alerted postings
  without `published_at`. Uses `alerted_at >= since AND NOT alert_baseline`.

**Done when**:

- A test applies the Up SQL of `0010` to rows made after Down (inside `BEGIN … ROLLBACK`) and sees all marked with `alert_baseline`.
- Digest tests cover: unclear, baseline, closed, inactive company, alerted, changed hash (still excluded), no score (listed last), order.
- Footer tests cover: 2 failures (absent), 3 (present), an `ok` run resets, inactive company absent, manual run counted.
- Lag tests cover: median and worst, no `published_at`, future `published_at` counted as left out, D9 rows excluded, window.

---

## T2. Text for all channels and the lag report

**Goal**: pure functions that turn digest data into safe text: Telegram message, notification text, list file, lag output.

**Owns**: `src/alert/text.ts`, `src/alert/text.test.ts`, `src/alert/lag-report.ts`, `src/alert/lag-report.test.ts`

**Depends on**: none (types are local; no import from T1)

**Closes**: D10, D3 (text content), B5 (notification content and list file content), B6 (message, limit, "and K more"), FR-001,
FR-002 (the "no score" label), FR-006, FR-007, FR-014 (`scrubToken`), FR-015, D4 (the shown fields), D6 (one digest text), FR-009 and FR-010 (output text)

**Do**:

- `cleanField(text)`: control characters, line breaks, tabs and direction marks to one space; cut to 120 characters with "…".
- `telegramText(digest, failing)`: plain text per [contracts/cli.md](./contracts/cli.md); link only if `http(s)`, else "no link";
  age from `published_at` or "first seen" age, never negative (FR-001); at most 4,096 characters with postings, "and K more" and footer (FR-015).
- `notificationText(digest)`: count and top posting (title, company, score), cleaned.
- `listFileHtml(digest, failing)`: all postings, fields escaped with `entities`, `http(s)` links only, no script.
- `failureText(kind, at)`: the fixed texts of [contracts/cli.md](./contracts/cli.md). No error text.
- `scrubToken(text, token)`: removes the token (and its URL-encoded form) from any text.
- `lagReportText(stats)`: the `radar lag` output (count, three intervals, left-out count, adapters without `published_at`).

**Done when**:

- Tests: title with `<b>`, `*bold*`, a line break, U+202E, 500 characters; `javascript:` link; 80 postings give top ones plus "and K more"
  and length at most 4,096; a long footer ends with "and N more companies"; score null gives "no score"; future `published_at` gives age 0.
- No Telegram test text holds a field outside FR-007 (SC-005).
- The token is removed from an error text that holds it (also in a URL).

---

## T3. Run state, run lock and launchd agent

**Goal**: the state files and the lock work without the database, and the agent file can be written, loaded and removed with fake runners.

**Owns**: `src/alert/state.ts`, `src/alert/state.test.ts`, `src/alert/schedule.ts`, `src/alert/schedule.test.ts`

**Depends on**: none

**Closes**: B1, B8, D2, D5, D13 (lock rules, as a function), D15, D16, FR-004 (6-hour rule helper), FR-005, FR-013 (folder, clock, `isAlive` and `launchctl` inputs), FR-014 (state holds no token), US2 acceptance 1 to 5

**Do**:

- `state.ts`: `readState`, `writeState` (temp file and rename; unreadable file is empty state), `acquireLock(folder, now, isAlive)`
  returning `acquired`, `busy` (live holder, 2 h or less) or `stuck` (live holder, older, with start time); dead or unreadable holder is taken over;
  `releaseLock`; `failureAlertDue(state, now)` (6-hour rule; a time in the future counts as expired); real `isAlive` (R4).
- `schedule.ts`: `agentPlist(input)` (R6: `StartCalendarInterval` Minute 0, no `RunAtLoad`, no `StartInterval`, no secret, escaped values);
  `scheduleOn`, `scheduleOff` with an injected `launchctl` runner and agent folder (`on` twice leaves one agent); `statusText(state, telegramConfig, lock)`
  with on or off, last run and result, delivery error per channel, Telegram off and the missing names, "in progress" and "stuck".

**Done when**:

- Lock tests (temp folder, fake `isAlive`, fake clock): free, live and young, live and old, dead, reused process id, unreadable file, two acquires.
- 6-hour tests: 5 h 59 min (no), 6 h (yes), future time (yes).
- `scheduleOn` writes a plist with the calendar interval and without `RunAtLoad`, `StartInterval` and the token; the fake runner gets `bootout` then `bootstrap`; `on` twice leaves one file; `scheduleOff` removes it and works when it is already off.
- `statusText` shows the last error, a delivery error, "Telegram off", and "stuck since 14:00".

---

## T4. Channels and the delivery rule

**Goal**: send one digest or test alert to macOS and Telegram, report each result, and say whether the digest counts as sent.

**Owns**: `src/alert/notify.ts`, `src/alert/notify.test.ts`

**Depends on**: T2 (text, `scrubToken`), T3 (folder and state types)

**Closes**: B5 (notifier call with click and list file), B6 (Telegram send, off without both values, `notify test` logic), D3, D10 (argv, no shell, no parse mode),
D12, FR-006, FR-013 (notifier runner and `fetch` as inputs), FR-014 (no token in errors), US4 acceptance 1 to 3

**Do**:

- `sendMac(runner, text, listFile)`: `execFile` of `terminal-notifier` with an argument array and `-open file://…`; error text is the first line only.
- `sendTelegram(fetchFn, config, text)`: POST per R7, no `parse_mode`, link preview off, 15 s limit; own error texts; the token is scrubbed.
- `telegramConfig(env)`: on only when token and chat id are both set; returns the missing names.
- `writeListFile(folder, now, html)`.
- `deliver(channels, digest)`: sends to every channel that is on, returns `{mac, telegram, anyDelivered}` with each error (D12).
- `sendTest(...)`: the test alert to both channels, result per channel.

**Done when**:

- Fake runner gets title, message and `-open` as separate argv items, also for a title with quotes and `$(…)`.
- Fake `fetch` gets the right URL, JSON body, no `parse_mode`; a fake error that holds the token gives a result text without it (FR-014).
- Telegram down and Mac fine: `anyDelivered` true. Both down: false. A timeout counts as failed. Telegram off: only Mac is called.
- A test checks that the token goes only to `api.telegram.org`.

---

## T5. The scheduled run and its failure handling

**Goal**: one function runs the whole scheduled flow with all inputs injected, sends the digest or the failure alert, and writes `alerted_at` and the state.

**Owns**: `src/alert/alerted.ts`, `src/alert/alerted.test.ts`, `src/alert/run.ts`, `src/alert/run.test.ts`

**Depends on**: T1, T2, T3, T4

**Closes**: B2, B3 (write side), B4 (manual fetch leaves `alerted_at` empty; guard function for D13), B7, B8 (run side), D4, D6, D7, D11, D12 (write rule), D13 (guard function),
D14, D16 (stuck alert), FR-003, FR-004 (sending side), FR-005 (use), FR-007, FR-013, FR-014 (state and output), FR-015 (footer in digest), US1, US3

**Do**:

- `markAlerted(db, ids, now)`: sets `alerted_at` only where it is null.
- `runScheduled(deps)`: steps of [plan.md](./plan.md) "Design". Inputs: clock, folders, `openDb`, `withTransaction`, `fetch`, `isAlive`, channel senders, env, `companies` and `profile` paths.
  It calls `markActiveCompanies`, `runFetch`, `embedPending`, `matchAll`, T1 queries, T2 text, T4 `deliver`, `markAlerted`.
- Whole-run failures per R10: database, config, scoring, all fetches failed (not when there is no company), stuck, crash. Failure alert at most every 6 hours; its time is recorded only if a channel delivered.
- Lock always released in `finally`. No "works again" message (D14).
- `guardManualFetch(...)`: the D13 result (`proceed`, `scheduled run in progress`, `stuck since HH:MM`) for the CLI to use.

**Done when** (fakes, test database, fake ATS):

- 3 `ok` and 1 `unclear`: digest has the 3 by score; `alerted_at` set on them only. A second run with nothing new sends nothing.
- Changed hash of an alerted posting: not listed again. A manual-style sync leaves `alerted_at` null, and the next run lists it.
- Both channels fail: `alerted_at` stays null; next run sends them again. One channel fails: `alerted_at` set.
- Database down: one failure alert on both channels with the `pnpm run db:up` text, no Docker call; a second failure at 3 h sends none; at 6 h sends one.
- Every company fails: failure alert. One company fails three times: no alert, footer in the next digest; nothing new: no digest.
- Missing `profile.yaml` or no facts: failure `scoring`. Empty or missing `companies.yaml`: failure `config`.
- Busy lock: exit with no fetch, no send, no state change. Old live lock: stuck alert once per 6 hours. Dead holder: runs.
- A Telegram error that holds the token appears nowhere in state, output or alerts (FR-014).

---

## T6. CLI commands, `.env.example`, README

**Goal**: Raman can use the feature: `radar schedule on|off|status`, `radar notify test`, `radar lag`, the hidden `radar schedule run`, and the lock check in `radar fetch`.

**Owns**: `src/app/alert-commands.ts`, `src/app/alert-commands.test.ts`, `src/app/cli.ts`, `.env.example`, `README.md`

**Depends on**: T5 (and through it T1 to T4)

**Closes**: B1 (commands), B4 (manual output unchanged), B6 (`notify test`, `.env` settings), D13 (wiring), FR-008 (`--since`, default `7d`), FR-011, FR-012, US2, US4, US5

**Do**:

- `alert-commands.ts`: `registerAlertCommands(program, deps)`. Commands only parse input, call `src/alert` and `src/query`, and print. `withTransaction` is implemented here with `BEGIN`/`COMMIT`/`ROLLBACK` (VII).
- `cli.ts`: call `registerAlertCommands`; in `fetch`, call the guard before any work. Output of `fetch` stays as today.
- `.env.example`: `TELEGRAM_BOT_TOKEN=` and `TELEGRAM_CHAT_ID=` (empty).
- `README.md`: a short section: setup, commands, `terminal-notifier`, the hand checks of [quickstart.md](./quickstart.md).

**Done when**:

- Tests (fake deps, temp folders, test database) cover: `on`, `off`, `status` output; `notify test` with and without Telegram values and the exit code; `lag` default window, `--since 30d`, bad `--since` message; `fetch` refuses on a live young lock and on a stuck lock with the reason and a non-zero exit.
- Existing command names and options are unchanged (diff of `cli.ts` shows only the additions and the guard).
- The hand checks of [quickstart.md](./quickstart.md) are listed in the PR description with their result.

---

## Coverage

| Item   | Closed by                                   |
| ------ | ------------------------------------------- |
| D1     | none (order of features; this feature only) |
| D2     | T3                                          |
| D3     | T2, T4                                      |
| D4     | T2, T5                                      |
| D5     | T3                                          |
| D6     | T2, T5                                      |
| D7     | T5                                          |
| D8     | T1, T6                                      |
| D9     | T1                                          |
| D10    | T2, T4                                      |
| D11    | T1, T5                                      |
| D12    | T4, T5                                      |
| D13    | T3, T5, T6                                  |
| D14    | T5                                          |
| D15    | T3                                          |
| D16    | T3, T5                                      |
| B1     | T3, T6                                      |
| B2     | T5                                          |
| B3     | T1, T5                                      |
| B4     | T5, T6                                      |
| B5     | T2, T4                                      |
| B6     | T2, T4, T6                                  |
| B7     | T5                                          |
| B8     | T3, T5                                      |
| FR-001 | T2                                          |
| FR-002 | T1, T2                                      |
| FR-003 | T5                                          |
| FR-004 | T3, T5                                      |
| FR-005 | T3, T5                                      |
| FR-006 | T2, T4                                      |
| FR-007 | T2, T5                                      |
| FR-008 | T1, T6                                      |
| FR-009 | T1, T2                                      |
| FR-010 | T1, T2                                      |
| FR-011 | T6                                          |
| FR-012 | T6                                          |
| FR-013 | T3, T4, T5                                  |
| FR-014 | T2, T3, T4, T5                              |
| FR-015 | T2, T5                                      |
