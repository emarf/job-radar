# Tasks: Automatic experience check

**Input**: [spec.md](./spec.md), [plan.md](./plan.md)

Three tasks, one agent each, in sequence: T001, T002, T003. No two tasks own the same file. "S1.2" is acceptance
scenario 2 of user story 1.

## Rules for every task

- Delegate mode: write the code and prove it with tests. Test database only, a fake Claude Code runner, a fixed clock,
  a temporary state folder, fake channels, invented data. No test starts `claude` or `launchctl` (FR-009).
- No Claude call with real facts, no message, no launchd job, no change of the real database.
- Mark code that closes a spec decision with `// spec 006-auto-check D<n>`.
- `sh .claude/hooks/checks.sh` passes.

## T001: The step, its limits and its state

**Goal**: `autoCheck` checks postings by the rules. Nothing calls it yet.

**Files**: `src/match/auto-state.ts`, `src/match/auto-check.ts`, `src/match/claude-runner.ts`, and the test file of
each.

**Depends on**: nothing.

**Closes**: D2, D3, D4 (the switch in the step), D6, D7 (in the step), D8, D10, D11, FR-003, FR-004, FR-008.

- [ ] T001 [US1] [US3] [US4] Write the three changes of [plan.md](./plan.md#design) and their tests

**Done when** these tests pass:

- S1.2, S1.4, S1.5, S2.3, S2.5, S3.2, S3.3, S3.4, S3.5, S3.6, S3.7, S3.8, S4.1, S4.2, S4.3.
- S3.1, in the step: it stops after 2 failed calls and names the next try.
- A later day starts at 0, an earlier day does not, and a run passes midnight (D3).
- A broken switch means off (D4). A run whose fetch took 31 minutes makes no call (D6).
- A count file that cannot be written means no call (D3).
- The three eval states: passed, failed, missing (D10).
- The full arguments, input and environment of an automatic call (D11, FR-008).
- One test for each state text of D9, also the words for a changed rubric or fact file.

## T002: The hourly run, the report and the status

**Goal**: with the switch file present, a scheduled run checks, sends and reports. Without it, each message is as
before.

**Files**: `src/alert/run.ts`, `src/alert/text.ts`, `src/alert/schedule.ts`, `src/app/alert-commands.ts`, the test file
of each, and `src/match/check.test.ts` (only the new `RunDeps` values of its `runScheduled` call).

**Depends on**: T001.

**Closes**: D1, D7 (in the run), D9, D12 (several runs), FR-001, FR-005, FR-006.

- [ ] T002 [US1] [US3] Wire `autoCheck` into the run, add the two summary lines and the status line, with tests

**Done when** these tests pass:

- S1.1, S1.3, S2.1, S2.6.
- S3.1: the report goes out with the normal result and no failure alert. S3.3: the failure text is gone from the report
  and the status. S3.6: the run goes on to its next step. S3.8 and S4.1: the report says it, the digest goes out.
- 30 waiting postings and calls of 60 seconds are done over several runs, with no posting sent twice (D12).
- 24 hours of failed calls make at most 6 calls and no extra message (SC-006).
- `radar fetch` makes no call (D1). A switch that is off at the time of the summary gives the old summary (D9).

## T003: The switch commands and the documents

**Goal**: Raman can turn the check on and off.

**Files**: `src/match/auto-switch.ts`, `src/app/check-commands.ts`, the test file of each, `README.md`, `docs/BRIEF.md`.

**Depends on**: T001, T002.

**Closes**: D4, D5, D12 (the number before the question), FR-002.

- [ ] T003 [US2] Write `radar check auto on|off` with tests, then update `README.md` and `docs/BRIEF.md`

**Done when**:

- These tests pass: S2.2, S2.4, and one test for each failure of D5 step 1. A test that "y" writes the count file and
  then the switch, with no call. A test that the text before the question has the number of waiting postings.
- `auto off` needs no terminal and no lock. Off and on again after 30 calls gives no new call (D4).
- `auto on` keeps the count, clears the failures, and corrects a day far in the future (D5, D7).
- `README.md` and `docs/BRIEF.md` no longer say that only Raman starts a check or that the hourly run calls no LLM.

**Hand check (Raman, after the merge and the real switch-on, not the agent)**: run `pnpm radar check auto on`. The
first report after it that had a waiting posting shows at least 1 call and no failed call (D5):
`automatic check: ok, <K> of 30 calls today`, with K above 0 and without `last call failed`.
