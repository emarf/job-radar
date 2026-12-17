# Data model: Apply early

## Database (migration `0010_alerted_at.sql`)

`postings` gets two columns:

| Column           | Type                             | Meaning                                                      |
| ---------------- | -------------------------------- | ------------------------------------------------------------ |
| `alerted_at`     | `timestamptz`, null              | When a digest with this posting was sent. Null: not alerted. |
| `alert_baseline` | `boolean NOT NULL DEFAULT false` | True for postings marked by D9. `radar lag` leaves them out. |

Up: add both columns, then `UPDATE postings SET alerted_at = now(), alert_baseline = true` (D9). Down: drop both.
`fetch_runs`, `matches` and `companies` do not change.

Digest candidate (read in `src/query/digest.ts`): `postings` joined with `companies` and `matches` (current profile
version), with `closed_at IS NULL AND NOT baseline AND active AND verdict = 'ok' AND alerted_at IS NULL`. Order:
score descending (null last), `first_seen_at` descending, `id`.

Failing company: an active company with 3 or more `fetch_runs` of status `error` since its last `ok` run.

## Run state (files, outside the database)

Folder `~/Library/Application Support/job-radar/` (input).

`state.json`:

| Field                                | Meaning                                                   |
| ------------------------------------ | --------------------------------------------------------- |
| `lastRunStartedAt`, `lastRunEndedAt` | ISO times                                                 |
| `lastResult`                         | `ok`, `nothing-new`, `failed`                             |
| `failureKind`, `lastError`           | kind and first error line (token removed); null when ok   |
| `lastFailureAlertAt`                 | time of the last failure alert that one channel delivered |
| `delivery.mac`, `delivery.telegram`  | `{at, error}` of the last send                            |

`run.lock`: `{pid, startedAt}`. Created with `wx`, removed at the end of a run.

State changes: lock free → held (run starts) → free (run ends or crashes; a dead holder is taken over).
Posting `alerted_at`: null → set (once; never reset).

`digests/digest-<timestamp>.html`: the list file of one digest.
