# Implementation Plan: Fit by experience

**Branch**: `plan/experience-fit` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

`radar check` sends each new posting with an `ok` location to `claude -p`, with the rubric and the facts. The answer
goes into new columns of `postings`. The generated `verdict` column reads them, so the digest, `radar new`, search,
scoring and the MCP tools follow the check with no change to their filters. `radar check label` and
`radar check eval` gate the check on fresh labels. The hourly run never calls Claude Code. It adds a reason line to
the digest and two numbers to the summary.

Design choices and reasons: [research.md](./research.md). Tables and state: [data-model.md](./data-model.md).
Commands, texts and the `claude` call: [contracts/cli.md](./contracts/cli.md). Hand checks:
[quickstart.md](./quickstart.md). Tasks: [tasks.md](./tasks.md).

## Technical Context

- **Language**: TypeScript 5.9 on Node 24, ESM, relative imports end in `.ts`.
- **Dependencies**: none new. `node:child_process` starts `claude`, `node:readline/promises` reads the terminal,
  `node:crypto` makes the fingerprints.
- **External tool**: Claude Code 2.1.354 (`claude --help` has all switches of D16). Model `claude-sonnet-5-6` (OP5).
- **Storage**: PostgreSQL 16. Migration `0013_experience.sql` (next after `0012`).
- **Testing**: vitest, test database, `BEGIN … ROLLBACK`. A fake Claude Code runner, a scripted terminal, a fixed
  clock and example rubric and facts. No test starts `claude` (FR-014).
- **Platform**: macOS, run by hand from the project folder.
- **Scale**: one call per posting, one at a time, at most 2 minutes each. The size of the first backlog is not known.

## Constitution Check

Constitution 3.0.0. Result: **pass**. No complexity tracking needed.

- **I**: each task has vitest tests for its scenarios.
- **II**: `radar check` starts only after an eval on labels made after the date of the instructions (D13).
- **III**: posting text is JSON data inside the input, and the instructions say so. The call has no tools. The radar
  validates each answer. The reason is cleaned, and it is held back when it has a link, `@` or a private marker.
- **IV (3.0.0)**: only the rubric, `loadFacts` output and stored posting fields go to `claude -p`. The check needs a
  terminal and a yes. The child process gets a short list of environment variables. One test reads arguments, input
  and environment.
- **V**: 6 tasks, in [tasks.md](./tasks.md).
- **VI**: `rubric.md` goes into `.gitignore`. `examples/rubric.example.md` holds example data only.
- **VII**: `src/app/check-commands.ts` only wires inputs to functions. No data SQL in `src/app`.
- **VIII**: the check functions take `withTransaction` as an input. One transaction per verdict.
- **IX**: plain SQL, `$n` parameters.
- **X**: `0013_experience.sql` with Up and Down. No old file is edited.
- **XI (3.0.0)**: filters read `verdict`. Only the check selection and the count N read `location_verdict`. The label
  and eval queries select `role_reason` to group postings, and they filter nothing on it.
- **XII, XIII**: XII does not apply. Tests sit next to the code.
- **What Must Not Change**: 2 holds (a baseline posting is never checked). 3 and 5 hold. 7 holds (no MCP change).
  8 holds: the three `check` commands are additions.

Re-check after design: unchanged, pass.

## Migration (D11, D23)

`db/migrations/0013_experience.sql` does four things. Details are in [data-model.md](./data-model.md).

1. Adds the experience columns to `postings`, `labels.origin` and the one-row table `check_record`.
2. **D11**: drops and adds the generated columns `verdict` and `verdict_reason`, now with the experience verdict.
3. **D23**: clears `alerted_at` and `alert_baseline` on open, non-baseline, location-`ok` postings that the title
   rule dropped and that migration `0010` marked. The down section cannot undo this.
4. Down: the two columns of `0008` come back, and the new columns and table go.

An **opus** reviewer reviews the task that holds this migration (T1).

## Design

### `radar check`

1. Test in this order: terminal, check lock, rubric and facts, last eval passed for the current version (FR-002).
2. Select new postings (D12) and rejected postings with an old fingerprint (D15).
3. Show the counts, wait for `y`, `new` or `n`. On the first yes, store `first_check_at`.
4. For each posting: call, classify ([research.md](./research.md) R1), save the verdict in its own transaction. Two
   failed calls in a row stop the loop.
5. Print the totals. Ask the open questions. Each answer writes the label and the verdict in one transaction.

### Scheduled run

`runScheduled` changes in two places only. The digest candidates carry the reason of a `fits` verdict. The summary
build adds `countUnchecked` and the part `experience <E>`. Both sit inside the `try` of the summary, so a failure
means no summary and never a failed run.

### Files

```text
db/migrations/0013_experience.sql                      (T1)
src/query/experience.ts          selections, count N, check record read    (T1)
src/match/experience-store.ts    writes: verdict, owner answer, record     (T1)
src/match/evaluate.ts            setLabel gets the origin                  (T1)
src/match/rubric.ts              read and test rubric.md                   (T2)
src/match/check-input.ts         instructions, version, input, answers     (T2)
src/match/claude-runner.ts       arguments, environment, process           (T2)
src/match/terminal.ts            the terminal type                         (T2)
src/match/check-label.ts         the blind label session                   (T3)
src/match/check-eval.ts          the eval and its numbers                  (T3)
src/match/check.ts               the check run and the questions           (T4)
src/app/check-commands.ts, src/app/cli.ts (registration), README.md, docs/BRIEF.md   (T4)
src/query/{digest,summary-counts,new-postings}.ts, src/alert/{text,run}.ts, src/app/cli.ts (new, show)   (T5)
examples/rubric.example.md, .gitignore                                     (T6)
```

## Open Points for the Orchestrator

- **FR-015**: lanes never start the real `claude`. The plan makes the hand check a step for Raman
  ([quickstart.md](./quickstart.md), step 1) before the first eval. No lane PR can record its result.
- **Eval with one failed call**: D17 does not say it. The plan stores no result
  ([research.md](./research.md) R6).
