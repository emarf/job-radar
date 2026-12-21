# Data Model: Fit by experience

Migration `0013_experience.sql`.

## `postings` (new columns)

| Column                   | Type        | Meaning                                                 |
| ------------------------ | ----------- | ------------------------------------------------------- |
| `experience_verdict`     | text        | NULL (not checked), `fits`, `no` or `unsure`            |
| `experience_reason`      | text        | one cleaned line, at most 120 characters                |
| `experience_at`          | timestamptz | when it was stored                                      |
| `experience_source`      | text        | `check` or `owner`                                      |
| `experience_fingerprint` | text        | for `check` only: rubric and facts of that answer (D15) |

Constraints: the verdict, reason, time and source are all NULL or all set. Sync never writes these columns.

State changes:

- NULL → `fits`, `no`, `unsure` (check).
- `unsure` → `fits` or `no` (owner answer). The check never decides it again.
- `no` from `check` → any of the three (re-check, D15). `no` from `owner` is final.
- NULL → `fits` or `no` (label session, owner).

Owner reasons are the fixed texts `you said yes` and `you said no`.

## Generated columns (D11)

```sql
verdict = CASE
  WHEN location_verdict = 'drop' THEN 'drop'
  WHEN experience_verdict = 'no' THEN 'drop'
  WHEN experience_verdict = 'fits' THEN location_verdict
  WHEN role_reason IS NOT NULL THEN 'drop'
  ELSE location_verdict END

verdict_reason = CASE
  WHEN location_verdict <> 'drop' AND experience_verdict = 'no' THEN 'experience: ' || experience_reason
  WHEN location_verdict <> 'drop' AND experience_verdict = 'fits' THEN location_reason
  ELSE COALESCE('role: ' || role_reason, location_reason) END
```

## `labels` (new column)

`origin` text: NULL, `check-label` or `check-answer`. `setLabel` writes the origin that the caller gives, and NULL by
default, so `radar label` and the MCP tool clear it (FR-011). `created_at` still does not change on a relabel.

## `check_record` (new table, at most one row)

| Column           | Type        | Meaning                                       |
| ---------------- | ----------- | --------------------------------------------- |
| `id`             | boolean PK  | always true                                   |
| `first_check_at` | timestamptz | first confirmed check. Set once (D12)         |
| `eval`           | jsonb       | last finished eval, NULL before the first one |

`eval` holds `{ at, version, fingerprint, passed, labels, fits, nos, oldest, newest, agreed, fitsRejected, unsure,
titleRuleAgreed }`.

## Selections (`src/query/experience.ts`)

All take open postings of active companies, except the eval items.

| Selection     | Also                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| New (D12)     | not baseline, location `ok`, no experience verdict, first seen since the backlog start. Newest first |
| Re-check      | `no` from `check`, fingerprint not the current one, location `ok` (D15)                              |
| Open question | `unsure` (D19)                                                                                       |
| Label         | as New, and no label. Order `md5(id::text)` (R9)                                                     |
| Eval items    | labels with origin `check-label` from `DESIGN_DATE` on, closed postings too                          |
| Hard cases    | the newest 30 labels with origin `check-answer`, by `experience_at`, closed postings too             |

Backlog start: `COALESCE(first_check_at, now) - 14 days`. The count N is the size of the New selection (D21).

## Files on disk

- `rubric.md` (gitignored): `## Must have`, `## Deal-breakers`, `## Nice to have`. A section can be empty.
- `<state folder>/check/run.lock`: the check lock (R7).
