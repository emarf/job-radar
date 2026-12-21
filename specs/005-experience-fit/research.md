# Research: Fit by experience

## R1. How a call ends

**Decision**: the radar reads stdout as the JSON result of `--output-format json`, in this order.

| What comes back                                                  | Class       |
| ---------------------------------------------------------------- | ----------- |
| Process does not start, or 2 minutes pass                        | failed call |
| `subtype` is `error_max_structured_output_retries`               | wrong shape |
| stdout is not a JSON result, exit code not 0, or `is_error` true | failed call |
| Any other `subtype` than `success`                               | failed call |
| No `structured_output`, or it fails the validation               | wrong shape |
| A valid `structured_output`                                      | answer      |

**Rationale**: the docs say that a failed sign-in or a rate limit gives `is_error: true` with `subtype: "success"`
([headless](https://code.claude.com/docs/en/headless)), and that a schema that never matched gives
`error_max_structured_output_retries`
([structured outputs](https://code.claude.com/docs/en/agent-sdk/structured-outputs)). A refusal can also set
`is_error`. It then counts as a failed call, and D17 lets the check go on after one.

**Alternatives**: the text of the error message (changes between versions), the exit code only (misses `is_error`).

## R2. Arguments and environment

**Decision**: `--print --output-format json --json-schema <schema> --tools "" --safe-mode --strict-mcp-config
--system-prompt <instructions> --no-session-persistence --model claude-sonnet-5-6`. The input goes to stdin. The
working folder is a new empty temporary folder. The environment holds only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`
and `TMPDIR`.

**Rationale**: D16. An allow list drops `ANTHROPIC_API_KEY`, which would otherwise win over the subscription
([env vars](https://code.claude.com/docs/en/env-vars)), and the Telegram and Notion tokens.

**Not sure**: that `--tools ""` leaves the structured output working, and that the sign-in needs no other variable.
The hand check of FR-015 shows both.

## R3. Version of the instructions and fingerprint

**Decision**: `check-input.ts` holds `CHECK_MODEL`, `INSTRUCTIONS`, `ANSWER_SCHEMA` and `DESIGN_DATE`. The version
is a SHA-256 of the first three. A test holds the expected hash, so a change of the instructions fails until the
author also moves `DESIGN_DATE`. The fingerprint is a SHA-256 of the rubric text and the facts (heading, text, kind).

**Rationale**: D13, D15. A hand-kept version number is easy to forget.

**Alternatives**: a manual version string. A file date (changes with no real change).

## R4. The verdict columns

**Decision**: drop and add both generated columns in one migration (D11). PostgreSQL 16 cannot change the expression
of a generated column.

## R5. The part "experience" of the summary

**Decision**: `countWindow` finds it by the prefix `experience: ` of `verdict_reason`, with `verdict = 'drop'`.

**Rationale**: the migration makes that prefix for this case only, and the query then needs no read of
`location_verdict` (XI).

## R6. A failed call in an eval

**Decision**: an eval stores a result only when every call gave an answer or a wrong shape. With a failed call it
prints how many failed and stores nothing. The last stored result stays.

**Rationale**: D17 stops an eval after two failures, but says nothing about one. A pass on fewer than 30 answers
would break D13.

**Alternatives**: count a failure as "differs" (a network error then fails the eval), or ignore the posting.

## R7. One check at a time

**Decision**: reuse `acquireLock` and `releaseLock` from `src/alert/state.ts` with the folder
`<state folder>/check`. `radar check`, `label` and `eval` share it. `releaseLockOnSignal` handles Ctrl-C.

**Rationale**: D18. The run lock of feature 1 stays free.

## R8. Where the check record lives

**Decision**: a one-row table `check_record`: `first_check_at` and the last eval as `jsonb`.

**Rationale**: the selection of D12 needs `first_check_at`, and tests roll it back with the rest.

**Alternatives**: a file in the state folder. It can get out of step with the database.

## R9. The label session

**Decision**: candidates are unlabeled postings that a check would take, ordered by `md5(id::text)`. Each step takes
the next one from the group (title passed or title dropped) that has fewer counted labels. A tie takes "passed".

**Rationale**: D14. This gives 15 and 15, continues after a stop, and fills from the other group when one is empty.
The hash order does not group a company, and a test can repeat it.

## R10. No new data for the API and MCP

**Decision**: `getPosting` does not change. `radar show` reads the experience verdict with its own query.

**Rationale**: the reason can name Raman's skills. `verdict_reason` already shows it for a rejected posting (D11).
The spec asks for no other change to these interfaces.
