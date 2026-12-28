# Implementation Plan: Automatic experience check

**Branch**: `spec/auto-check` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

## Summary

The hourly run gets one new step between the scoring and the Notion read. The step reuses the selection, the call, the
save and the check lock of spec 005. Two new files in the state folder hold the switch and the count. No migration, no
new dependency.

## Technical Context

TypeScript on Node 24, PostgreSQL, vitest, as in features 1 to 5. `claude -p` through the `ProcessRunner` of
`src/match/claude-runner.ts`. Tests use a fake runner, fake channels, a fixed clock, a temporary state folder and the
test database.

## Constitution Check

The check of [spec.md](./spec.md#constitution-check) holds. Amendment 4.0.0 is approved (2026-12-28). The code in
`src/match` and `src/alert` takes a `Db`, starts no transaction itself and imports nothing from `src/app`.

## Design

### New files

- `src/match/auto-state.ts`: reads and writes `check/auto.json` and `check/auto-state.json`, the limits as constants,
  the day rules (D3, D4).
- `src/match/auto-check.ts`: the step, and the selection that `auto on` also uses (D2, D6, D7, D8, D10).
- `src/match/auto-switch.ts`: `radar check auto on|off` (D4, D5).

### The two files

```text
check/auto.json        {"claudeDir": "/Users/x/.local/bin"}
check/auto-state.json  {"day": "2026-12-28", "calls": 3, "failedToday": [12],
                        "failuresInARow": 1, "lastFailureAt": "<ISO time>" | null,
                        "last": {"state": "ok, 3 of 30 calls today", "at": "<ISO time>"} | null}
```

The count file is written to a temporary file, flushed (`fsync`) and renamed. A file with a wrong shape is broken.

### The step

`autoCheck(db, options)` returns the state text of D9, or `undefined` when the switch is off. It never throws.

1. Switch off: return.
2. `acquireLock` on `<state folder>/check`. Not acquired: "waits, a manual check is open", nothing written.
3. Count file, then eval, then `loadCheckInput`. Each can end the step with its "blocked" text.
4. `listNewToCheck`, without rows with a `roleReason` and without the postings that failed today.
5. `callEach` with a stop test before each call: switch, 10 and 30 minutes, 6-hour wait, 30 calls.
6. For each call: write the count, `callClaude`, save the verdict or record the failure.
7. Store the state, release the lock.

The PATH change of D5 is in the `env` that the step gives to `callClaude`. Node looks up the command in that PATH, so
`claude-runner.ts` needs only the stop test in `callEach`.

### Changes to current code

- `src/alert/run.ts`: `RunDeps` gets `claude` (a `ProcessRunner`) and `rubricPath`. The step runs after `matchAll`. The
  summary reads the switch again and counts `listOpenQuestions`.
- `src/alert/text.ts`: the two lines of D9 in `SummaryInput` and `summaryLines`.
- `src/alert/schedule.ts`: the "Automatic check" line.
- `src/app/alert-commands.ts`: passes the real runner, `rubric.md` and the status values.
- `src/app/check-commands.ts`: the `auto` subcommand. `cli.ts` does not change.

## Risk

`keepAwake` holds the Mac awake for 30 minutes (`AWAKE_LIMIT_S`), and the check can end about 32 minutes into a run.
The spec already covers sleep in a call ("Edge Cases"). No change.
