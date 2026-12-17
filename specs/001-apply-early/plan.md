# Implementation Plan: Apply early

**Branch**: `spec/apply-early` | **Date**: 2026-12-17 | **Spec**: [spec.md](./spec.md)

## Summary

A scheduled run on the Mac fetches all companies, embeds, scores, and sends one digest of new `ok` postings to a
macOS notification and a Telegram message. A launchd agent starts the run every hour. Failures alert. `radar lag`
measures the delay.

The new code lives in `src/alert/` (constitution 1.2.0). It reuses `runFetch`, `markActiveCompanies`,
`embedPending`, `matchAll` and `loadProfile` as they are. One migration adds `alerted_at`. The run gets its time,
folders, database, process check, `launchctl` runner and notifier runner as inputs (FR-013). No new dependency.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node 24 (type-stripped, no build step)
**Primary Dependencies**: none new. `fetch` (Telegram), `node:fs`, `node:child_process` (`execFile`, no shell),
`entities` (already installed, escapes the list file), `commander` (CLI), `pg`
**Storage**: PostgreSQL for `postings.alerted_at`. Run state and lock are plain files, because they must work when
the database is down (FR-005)
**Testing**: vitest, test database only, each DB test in `BEGIN … ROLLBACK`; fakes for time, folders, process check,
`launchctl`, notifier and `fetch`
**Target Platform**: macOS with launchd (Mac only; no Linux path)
**Project Type**: CLI
**Performance Goals**: a run with no new postings sends nothing and finishes with the fetch time plus scoring
**Constraints**: Telegram text at most 4,096 characters; each send has a 15 s limit (same as `http.ts`)
**Scale/Scope**: about 100 companies, thousands of open postings, up to hundreds in one digest

## Constitution Check

Constitution 1.2.0 (merged on main). Result: **pass**. No complexity tracking needed.

- **I**: every task ships tests (fakes, test DB). Hand checks are in `quickstart.md`.
- **II**: does not apply. No embedding, score or rule change.
- **III, VI**: D10 handled in `text.ts`; no secrets in the repo; `.env.example` gets two empty names (FR-012).
- **IV (1.1.0)**: the bot token goes only to `api.telegram.org`, and is scrubbed from every error, log and state
  file (FR-014). The chat id may go to Telegram. Messages hold public posting data only (FR-007).
- **V**: 6 tasks, each one idea (T1 to T3 can run in parallel), in [tasks.md](./tasks.md).
- **VII**: `src/app` stays free of data SQL. It only opens the connection and wraps `BEGIN`/`COMMIT`/`ROLLBACK`
  around a function that `src/alert` gives it. `src/alert` imports nothing from `src/app`.
- **VIII**: `src/alert` functions take a `Db` and never run `BEGIN`/`COMMIT`/`ROLLBACK`. The run needs one
  transaction per company and one for `alerted_at`. It gets a `withTransaction(fn)` input that `src/app`
  implements.
- **IX**: plain SQL, `$n` parameters. No `${}` with input.
- **X**: migration `0010_alerted_at.sql` with Up and Down; `0009` is the last one. No old file is edited.
- **XI**: the digest filters on `verdict = 'ok'`, not on the two reason columns.
- **XII**: no adapter change.
- **XIII**: tests sit next to code in `src/`, use the test database only.
- **What Must Not Change**: 1 and 2 stay (the run calls `runFetch` as is); 3 holds (digest reads open postings of
  active companies); 8 holds (new commands only; `radar fetch` keeps its inputs and gains the D13 refusal).

Re-check after design: unchanged, pass.

## Design

Choices and reasons are in [research.md](./research.md). Shapes are in [data-model.md](./data-model.md) and
[contracts/](./contracts/). Hand checks are in [quickstart.md](./quickstart.md).

Run order (`runScheduled` in `src/alert/run.ts`):

1. Take the lock (`state.ts`). Live holder, 2 h or less: exit. Live holder, older: stuck failure. Dead holder: take over.
2. Load `companies.yaml` and `profile.yaml`. Open the database. A failure here is a whole-run failure.
3. `markActiveCompanies`, then `runFetch` per company inside `withTransaction`. Every company failed: whole-run failure.
4. `embedPending`, `matchAll`. A throw is a whole-run failure.
5. Read digest candidates and failing companies. No candidates: stop, send nothing (FR-003).
6. Build the digest (`text.ts`), write the list file, deliver to both channels (`notify.ts`).
7. At least one channel delivered: `markAlerted` inside `withTransaction`. None: leave `alerted_at` empty.
8. Write run state and release the lock (always, in `finally`).

A whole-run failure sends the failure alert unless the last one went out less than 6 hours ago (FR-004).

## Project Structure

```text
specs/001-apply-early/
├── plan.md  research.md  data-model.md  quickstart.md  tasks.md
└── contracts/cli.md  contracts/state.md

db/migrations/0010_alerted_at.sql
src/query/digest.ts      digest candidates, failing companies   (read-only SQL)
src/query/lag.ts         lag statistics                          (read-only SQL)
src/alert/text.ts        cleanup, Telegram text, notification text, list file, footer, "and K more"
src/alert/lag-report.ts  text of `radar lag`
src/alert/state.ts       run state file, run lock, 6-hour rule
src/alert/schedule.ts    launchd agent file, launchctl calls, status text
src/alert/notify.ts      macOS notifier, Telegram sender, delivery rule (D12), token scrub
src/alert/alerted.ts     markAlerted (the one write to alerted_at)
src/alert/run.ts         runScheduled, whole-run failure handling
src/app/alert-commands.ts `schedule on|off|status|run`, `notify test`, `lag` (new; also the `withTransaction` input)
src/app/cli.ts           registers them; lock guard in `fetch` (D13)
.env.example             TELEGRAM_BOT_TOKEN=, TELEGRAM_CHAT_ID=
```

**Structure Decision**: one new folder `src/alert/`, plus two read-only query files in `src/query/`. Each file has a
test file next to it.

## Open points for Raman

- The CLI needs an entry for the agent to start. The plan adds a hidden `radar schedule run`. FR-011 lists only
  `on|off|status`, so this is one extra name. It is not a change to an existing command.
- `terminal-notifier` is not installed on this Mac. The click action (B5) needs it (`brew install terminal-notifier`).
  Without it the Mac channel reports an error and Telegram still works.
