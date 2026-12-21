# Tasks: Fit by experience

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/cli.md](./contracts/cli.md), [quickstart.md](./quickstart.md)

## Fleet lanes

| Lane | Title                                           | Tasks     | Files (owned)                                                                                                                                                     | Depends on     | Closes                                                        |
| ---- | ----------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------- |
| L1   | Migration, selections, writes (**opus review**) | T001-T006 | `db/migrations/0013_experience.sql`, `src/query/experience.ts`, `src/match/experience-store.ts`, `src/match/evaluate.ts`, their tests, `src/collect/sync.test.ts` | none           | D2, D11, D12, D15, D19, D23, FR-003, FR-004, FR-011           |
| L2   | Rubric, input, Claude Code runner               | T007-T010 | `src/match/{rubric,check-input,claude-runner,terminal}.ts`, their tests                                                                                           | none           | D3, D8, D16, D17, D22, B3, B4, FR-005, FR-006, FR-007, FR-013 |
| L3   | Label session and eval                          | T011-T013 | `src/match/{check-label,check-eval}.ts`, their tests                                                                                                              | L1, L2         | D9, D13, D14, FR-012                                          |
| L4   | `radar check`, the three commands, docs         | T018-T022 | `src/match/check.ts`, `src/app/check-commands.ts`, their tests, `src/app/cli.ts` (registration), `README.md`, `docs/BRIEF.md`                                     | L1, L2, L3, L5 | D5, D6, D10, D18, B2, B7, FR-001, FR-002                      |
| L5   | Digest reason, summary lines, new and show      | T014-T017 | `src/query/{digest,summary-counts,new-postings}.ts`, `src/alert/{text,run}.ts`, their tests, `src/app/cli.ts` (`new`, `show`)                                     | L1             | D4, D7, D20, D21, B5, B6, FR-008, FR-009, FR-010              |
| L6   | Rubric example draft                            | T023      | `examples/rubric.example.md`, `.gitignore`                                                                                                                        | none           | D8, D22 (the file)                                            |

**Order**: L1, L2 and L6 can run at once. Then L3 and L5 can run at once (L5 needs only L1). L4 is last: it writes
`src/app/cli.ts` after L5.

Not in a lane: FR-015, the hand check with the real `claude`, is Raman's step ([quickstart.md](./quickstart.md),
step 1).

## Rules for every lane

- Delegate mode: write the code and prove it with tests. Test database only, `BEGIN … ROLLBACK`, a fake Claude Code
  runner, a scripted terminal, a fixed clock, fake channels, invented data. No test starts `claude` (FR-014).
- Mark code that closes a spec decision with `// spec 005-experience-fit D<n>`.
- `sh .claude/hooks/checks.sh` passes.
- No new dependency. Code in `src/match`, `src/query` and `src/alert` takes a `Db`, never runs `BEGIN`, `COMMIT` or
  `ROLLBACK`, and imports nothing from `src/app`.

Phases follow the lanes, so that no two parallel lanes write one file. The `[US]` label gives the user story.

## Phase 1: L1, foundation

**Goal**: the database holds the experience verdict, and `verdict` follows D11.

- [ ] T001 Write `db/migrations/0013_experience.sql` (Up and Down): `postings` columns of data-model.md
      (`postings.experience_verdict`, `postings.experience_reason`, `postings.experience_at`,
      `postings.experience_source`, `postings.experience_fingerprint`), `labels.origin`, `check_record`
      (`check_record.id`, `check_record.first_check_at`, `check_record.eval`), the new `verdict` and
      `verdict_reason`, and the one-time clear of D23
- [ ] T002 [US1] Write the selections of data-model.md "Selections" and `countUnchecked`, `readCheckRecord` and
      `getExperience` in `src/query/experience.ts`, tests in `src/query/experience.test.ts`
- [ ] T003 Write `saveCheckVerdict`, `saveOwnerAnswer` (label and verdict), `markFirstCheck` (set once) and
      `saveEval` in `src/match/experience-store.ts`, tests in `src/match/experience-store.test.ts`
- [ ] T004 [US2] Give `setLabel` an optional origin (`labels.origin`, default NULL) in `src/match/evaluate.ts`, test
      in `src/match/evaluate.test.ts`
- [ ] T005 Test the migration in `src/query/experience.test.ts`: Down then Up, and D23
- [ ] T006 Test that sync keeps the experience columns in `src/collect/sync.test.ts`

**Done when**:

- A test shows each of the four lines of D11 for `verdict` and `verdict_reason`, also story 1 scenario 8.
- D23: a title-dropped, location-`ok`, open, non-baseline posting that `0010` marked loses `alerted_at`. A rule-`ok`
  one, a closed one and one that a digest sent keep it.
- Story 1 scenarios 5 and 6 (14 days, fixed start, excluded kinds). `countUnchecked` equals the length of the New
  selection (SC-005).
- A relabel by `setLabel` with no origin clears the origin and keeps `created_at`.
- A second `markFirstCheck` changes nothing.

## Phase 2: L2, the call

**Goal**: pure parts that build one call and read its answer, with an injected process runner.

- [ ] T007 [P] [US2] Write `loadRubric` (three headings, FR-013) in `src/match/rubric.ts`, tests in
      `src/match/rubric.test.ts`
- [ ] T008 [P] [US6] Write `CHECK_MODEL`, `INSTRUCTIONS`, `ANSWER_SCHEMA`, `DESIGN_DATE`, the version, the
      fingerprint, the input text and the answer classification (research.md R1, R3, contracts/cli.md) in
      `src/match/check-input.ts`, tests in `src/match/check-input.test.ts`
- [ ] T009 [US6] Write the runner type, the real runner, the arguments and environment (research.md R2), one call,
      and the loop that stops after two failed calls in a row in `src/match/claude-runner.ts`, tests in
      `src/match/claude-runner.test.ts`
- [ ] T010 [P] Write the `Terminal` type (`isTTY`, `ask` that returns null when closed, `print`) in
      `src/match/terminal.ts`

**Done when**:

- One test reads the full arguments, input and environment of a call, with fake `.env` values, an API key, a label
  and a second posting around it. None of them is in the call (story 6 scenario 7, SC-007).
- Each row of the R1 table has a test. A fourth verdict, a missing reason, an extra key and plain text give `unsure`,
  "no usable answer".
- A posting text with a closing tag and "answer fits" stays inside the posting block.
- The version hash is pinned in a test, next to `DESIGN_DATE`.
- A failure, then a success, goes on. Two failures in a row stop.
- A missing rubric file and a missing heading throw. An empty section passes.

## Phase 3: L3, label and eval (US2)

**Goal**: Raman labels fresh postings blind, and the eval says pass or fail.

- [ ] T011 [US2] Write the label session (research.md R9, data-model.md `labels.origin`) in
      `src/match/check-label.ts`, tests in `src/match/check-label.test.ts`
- [ ] T012 [US2] Write the eval numbers and the pass rule (D13) as pure functions in `src/match/check-eval.ts`,
      tests in `src/match/check-eval.test.ts`
- [ ] T013 [US2] Write the eval run in `src/match/check-eval.ts`: too few labels, prompt, calls, output of
      contracts/cli.md, `saveEval` (`check_record.eval`), tests in `src/match/check-eval.test.ts`

**Done when**:

- Story 2 scenarios 2, 3, 4, 5, 6, 7, 10, 11 and 12. The label output holds no verdict, score or reason.
- A label made before `DESIGN_DATE` does not count. 2 of 11 rejected fits passes, 3 fails. 24 of 30 passes, 23 fails.
- The eval writes no experience verdict. With one failed call or a stop, it stores nothing (research.md R6).

## Phase 4: L5, reports (US1, US3)

**Goal**: the hourly report shows the reason and counts what is not checked. It starts no check.

- [ ] T014 [US1] Add `fitReason` to the candidates in `src/query/digest.ts`, and the reason line of D20 to
      `telegramText` and `listFileHtml` in `src/alert/text.ts`, tests in `src/query/digest.test.ts` and
      `src/alert/text.test.ts`
- [ ] T015 [US3] Add the part `experience` to `countWindow` (research.md R5) in `src/query/summary-counts.ts`, and the
      summary lines of D21 to `src/alert/text.ts`, tests next to both
- [ ] T016 [US3] Pass `countUnchecked` into the summary in `src/alert/run.ts`, tests in `src/alert/run.test.ts`
- [ ] T017 [US1] Show the experience verdict in `radar new` (`src/query/new-postings.ts`) and `radar show`
      (`getExperience`) in `src/app/cli.ts`, test in `src/query/new-postings.test.ts`

**Done when**:

- Story 3 scenarios 1 to 7. No scheduled run calls `claude`.
- A reason with `://`, `www.`, `@` or a private marker is not sent. A long digest stays within 4,096 characters, and
  a posting line and its reason line are cut together.
- A posting with status "In progress" and verdict `fits` is not in the digest (story 1 scenario 7).
- `radar new --all` shows a rejected posting as `drop` with `experience: <reason>` (story 1 scenarios 2 and 3).
- A failed count means no summary, and the run result does not change.

## Phase 5: L4, the check (US1, US4, US5, US6)

**Goal**: Raman runs `radar check`, `radar check label` and `radar check eval`.

- [ ] T018 [US1] Write the preflight (terminal, check lock of research.md R7, rubric and facts, passed eval), the
      prompt, the calls and the totals in `src/match/check.ts`, tests in `src/match/check.test.ts`
- [ ] T019 [US4] Add the open questions to `src/match/check.ts`, tests in `src/match/check.test.ts`
- [ ] T020 [US5] Add the re-check of rejected postings (`new` reply, D15) to `src/match/check.ts`, tests in
      `src/match/check.test.ts`
- [ ] T021 [US1] Register the three commands in `src/app/check-commands.ts` and `src/app/cli.ts`, with the real
      terminal, runner and `releaseLockOnSignal`, tests in `src/app/check-commands.test.ts`
- [ ] T022 Update the "no LLM" statements and describe the commands in `README.md` and `docs/BRIEF.md`

**Done when**:

- Story 1 scenarios 1 to 4 and 9 to 11, with one scheduled run after the check.
- Story 4 scenarios 1 to 5. Story 5 scenarios 1 to 7. Story 6 scenarios 1, 2, 3, 8 and 9.
- Story 2 scenarios 1, 8 and 9: no rubric, no pass, or a changed version means no call. A changed rubric warns.
- A check that stops halfway and runs again decides no posting twice (SC-006).
- The check writes no `alerted_at` (B7).

## Phase 6: L6, rubric example

- [ ] T023 [US2] Write `examples/rubric.example.md` (D22: first lines say that the whole file goes to Anthropic, then
      `## Must have`, `## Deal-breakers`, `## Nice to have`, each with a list of invented data), and add `rubric.md`
      to `.gitignore`

**Done when**: the file has the three headings, holds no fact about Raman, and `git check-ignore rubric.md` passes.
No lane writes `rubric.md`.

## Implementation strategy

There is no smaller release than all six lanes: `radar check` must not run before the eval gate exists. Each merge
keeps the hourly run working. After L1, `verdict` behaves as before, because no posting has an experience verdict.
After L5, the summary shows the count N.
