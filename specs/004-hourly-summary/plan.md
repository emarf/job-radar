# Implementation Plan: A Telegram report every hour (hourly summary)

**Branch**: `plan/hourly-summary` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

Today a scheduled run that finds no digest candidate sends nothing (feature 1, FR-003). This feature changes that for
Telegram. Every scheduled run that does not exit on the lock sends one Telegram message. With no candidate it is a
short summary: companies ok and failed, new postings split by location, role, unclear and fit, the fit postings that
the Notion filter hides, the Notion state and the discovery state of today. With candidates it is the digest, plus the
same lines at its end. The numbers cover the time since the last report that reached Telegram. A failed run sends the
fixed failure text every hour while the 6-hour failure alert is not due. macOS stays as it is. One setting,
`HOURLY_SUMMARY`, turns the summary off.

Design choices and reasons: [research.md](./research.md). State and types: [data-model.md](./data-model.md). Message
texts and status line: [contracts/messages.md](./contracts/messages.md). Hand checks: [quickstart.md](./quickstart.md).
Tasks: [tasks.md](./tasks.md).

## Technical Context

- **Language**: TypeScript 5.9 on Node 24, ESM, relative imports end in `.ts` (constitution, Stack).
- **Dependencies**: none new.
- **Storage**: PostgreSQL 16, read only. **No migration.** The report window lives in `state.json` (spec D4, FR-006).
- **Testing**: vitest, test database only, `BEGIN … ROLLBACK`. Fake channels (the `runner` and `fetch` of `RunDeps`),
  fake ATS answers, a fake Notion answer, a clock that each test sets per run, as `src/alert/run.test.ts` does now. No
  test sends a real message (FR-013).
- **Platform**: macOS, the launchd agent of feature 1. No new agent.
- **Scale**: one count query and one list query per run. At most a few hundred postings in a window.
- **Settings**: `HOURLY_SUMMARY` in `.env`, listed in `.env.example` with an empty value (FR-010, VI). It reaches the
  run through `RunDeps.env`, as the Telegram and Notion settings do.
- **Hosts**: no new host. Telegram gets the same token and chat id, only to `api.telegram.org`.

## Constitution Check

Constitution 2.2.0 (amended 2026-12-21 at the spec gate). Result: **pass**. No complexity tracking needed.

- **I**: every task ships vitest tests with fakes and a fixed clock (FR-013). Hand checks are in `quickstart.md`.
- **II**: does not apply. No embedding, score, ranking or rule change. The summary only counts verdicts.
- **III**: the summary holds no posting text and no Notion row text (FR-004). A test checks that every line is one of
  the lines of FR-003.
- **IV (2.2.0)**: the counts are numbers and fixed words. The hidden count is allowed by the second exception in IV.
  No new host, no new credential.
- **V**: 6 tasks, each one idea, in [tasks.md](./tasks.md). The order follows the spec's list of four steps.
- **VI**: `.env.example` gets `HOURLY_SUMMARY=` with an empty value. Test data is example data.
- **VII**: the count SQL goes in `src/query`. `src/app/alert-commands.ts` only passes the setting to `statusText`.
- **VIII**: the count functions take a `Db` and never run `BEGIN`, `COMMIT` or `ROLLBACK`.
- **IX**: plain SQL, `$n` for the window bounds.
- **X**: does not apply, no migration.
- **XI**: the counts take the drop set from `verdict`. They read `role_reason` only to split drops into role and
  location.
- **XII, XIII**: XII does not apply. Tests use the test database only.
- **What Must Not Change**: 2 (baseline) and 3 (open postings of active companies) hold, the counts use the same
  filter as `listNewPostings`. 8 holds: no command changes name or inputs, `radar schedule status` gets one line,
  `radar fetch` keeps its output.

Re-check after design: unchanged, pass.

## Design

### Scheduled run (`runScheduled`, `src/alert/run.ts`)

New steps are marked **new**. Everything else stays (FR-012).

1. Lock, config, profile, database, fetch per company, auto-drop, scoring: unchanged. The run start `now` is the
   first-seen time of the postings of this run, so it is the window end (D4).
2. Notion read (`refreshApplied`), `listDigestCandidates`, applied filter, failing companies: unchanged.
3. **new** When the summary is on and Telegram is on: read the window start from the state (`reportWindow`), count the
   window (`countWindow`), count the fit postings that the Notion rows hide (`countHidden`), and build the summary
   input with the fetch counts of this run and today's discovery state. A throw here gives no summary (FR-009).
4. **new** No candidate and a summary: send the summary-only text to Telegram with `sendTelegram`. No macOS call, no
   list file (FR-002). Write the Telegram delivery entry only (FR-014). When Telegram answered `ok`, set
   `reportWindowEnd` to the run start. The result stays `nothing-new` (D9).
5. **new** Candidates and a summary: `deliver` gets the summary and appends it to the Telegram text only. The macOS
   text and the list file do not change (D3). After the send, `reportWindowEnd` moves only when Telegram answered
   `ok`. `alerted_at` and the run result follow feature 1 D12.
6. **new** Whole-run failure (`fail`): when the 6-hour alert is not due, the summary is on and Telegram is on, send
   the fixed failure text to Telegram only. It does not change `lastFailureAlertAt` or `reportWindowEnd` (D10).
7. Discovery step and state write: unchanged. It runs after the send, so its result shows in the next report (D7).

A run that exits on the lock sends nothing and writes nothing (D10). A manual `radar fetch` never reaches steps 3 to 6
(B5).

### Window and setting (`src/alert/summary.ts`, `src/alert/state.ts`)

- `summaryOn(env)`: false for "0", "false", "off" (any case, outer spaces ignored), true for everything else (D11).
- `reportWindow(state, now)`: the start is `state.reportWindowEnd` when it parses and is not after `now`, else
  `now − 1 hour`. The end is `now` (D4).
- `RunState.reportWindowEnd?: string` (ISO). Old state files have none.
- `discoverySummary(state.discovery, today)` and the Notion word come from the state and the refresh result, as fixed
  words (D7).

### Counts (`src/query/summary-counts.ts`)

- `countWindow(db, start, end)`: one SQL over open, non-baseline postings of active companies with `first_seen_at > $1`
  and `<= $2`, grouped by `verdict` and `role_reason IS NOT NULL` into L, R, U, F (D5). Role wins over location
  because `verdict` already puts the role rule first.
- `listWindowFit(db, start, end)`: the fit postings of the same set with the fields that `matchApplied` needs. The run
  maps them through the applied rows for H.
- A test compares both with `listNewPostings(db, start, true)` for the same window (SC-003).

### Text (`src/alert/text.ts`, `src/alert/notify.ts`)

- `summaryLines(input)` and `summaryOnlyText(input, now)`: pure. Formats of [contracts/messages.md](./contracts/messages.md).
- `telegramText(digest, failing, notes, summary?)`: the summary block is part of the fixed tail. The posting lines are
  cut first with the "and K more" line (FR-007).
- `deliver(channels, digest, failing, notes, summary?)`: passes the summary to the Telegram text only.

### Files

```text
.env.example                         HOURLY_SUMMARY=                                          (T3)
src/query/summary-counts.ts          countWindow, listWindowFit                               (T1)
src/query/summary-counts.test.ts                                                              (T1)
src/alert/text.ts, text.test.ts      summaryLines, summaryOnlyText, telegramText summary arg  (T2)
src/alert/notify.ts, notify.test.ts  deliver summary arg                                      (T2)
src/alert/summary.ts, summary.test.ts  summaryOn, reportWindow, discoverySummary, countHidden (T3)
src/alert/state.ts, state.test.ts    reportWindowEnd in RunState                              (T3)
src/alert/run.ts, run.test.ts        summary-only send, digest summary, window move (T4); failure text (T5)
src/alert/schedule.ts, schedule.test.ts, src/app/alert-commands.ts   status line              (T6)
```
