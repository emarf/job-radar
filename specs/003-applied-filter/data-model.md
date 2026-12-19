# Data model: Hide postings already applied to (Notion)

## Database (migration `0012_applied.sql`)

### `applied_rows` (new)

The rows of "Job Applications 2026" from the last successful read (D10). Replaced as a whole on each successful
read (FR-014).

| Column        | Type                  | Meaning                                                                              |
| ------------- | --------------------- | ------------------------------------------------------------------------------------ |
| `position`    | `integer PRIMARY KEY` | order of the row in the read (0, 1, 2, …); breaks ties in D8                         |
| `company`     | `text NOT NULL`       | Company, cut to 120 (FR-002). Empty text is `''`                                     |
| `role`        | `text NOT NULL`       | Role, cut to 120. Empty text is `''`                                                 |
| `posting_url` | `text NOT NULL`       | Posting URL, cut to 2048. Empty text is `''`. Never opened (FR-013)                  |
| `status`      | `text`                | Status option name, trimmed, cut to 120. `NULL` when empty (D9). Shown after cleanup |
| `applied_on`  | `date`                | Applied date (`YYYY-MM-DD`). `NULL` when empty                                       |

No Notion page id, no Application, Notes, Evidence or Source (FR-002).

### `applied_copy` (new)

One row at most. Says when the copy was made.

| Column      | Type                                          | Meaning                          |
| ----------- | --------------------------------------------- | -------------------------------- |
| `id`        | `boolean PRIMARY KEY DEFAULT true CHECK (id)` | forces one row                   |
| `read_at`   | `timestamptz NOT NULL`                        | time of the last successful read |
| `row_count` | `integer NOT NULL`                            | rows of that read                |

No row: "applied list: none yet" in `radar new`. A row with `row_count = 0`: the list is empty but known.

A successful read, in one transaction: `DELETE FROM applied_rows`, insert the rows, upsert `applied_copy`. A failed
read changes neither table.

Down: `DROP TABLE applied_copy; DROP TABLE applied_rows;`. `postings` and `companies` do not change.

## Types (code, no table)

```ts
// src/collect/applied-types.ts (T1)
type AppliedRow = {
  company: string;
  role: string;
  postingUrl: string;
  status: string | null; // null when empty (D9)
  appliedOn: string | null; // 'YYYY-MM-DD'
};

type AppliedPosting = {
  // what the match needs from a posting
  company: string; // companies.name
  title: string;
  ats: string; // companies.ats
  board: string; // companies.board
  atsJobId: string; // postings.ats_job_id
};

type AppliedMatch =
  | { kind: 'none' }
  | { kind: 'hide' } // a row with status "In progress" matches (D5, D8)
  | { kind: 'note'; status: string | null; appliedOn: string | null }; // D5, D8, D9
```

```ts
// src/collect/notion-settings.ts (T1)
type NotionSettings =
  | { on: true; token: string; dataSourceId: string }
  | { on: false; missing: string[] }; // names of the empty settings; both empty gives two names
```

`status` in a `note` is the raw trimmed text. The note builders (`appliedNote` in `src/alert/text.ts`, the mark in
`src/app/new-marks.ts`) run `cleanField` on it.

## Run state (`state.json`, new key `notion`)

Old state files have no `notion` key; readers treat it as "not read yet".

```ts
type NotionState = {
  at: string; // ISO time of the last read (ok or failed)
  result: 'ok' | 'failed';
  lastOkAt: string | null; // ISO time of the last successful read
  rows: number | null; // row count of the last successful read
  reason?:
    | 'config'
    | 'http'
    | 'network'
    | 'timeout'
    | 'body'
    | 'schema'
    | 'incomplete'; // fixed code, no text
  httpStatus?: number; // with reason 'http'
};
```

`radar schedule status` shows only fixed text and the times (FR-005). `reason` and `httpStatus` are for a log line
and for tests. They hold no Notion text. When the settings are off, no read happens and `notion` stays as it was.

## Entities from the spec

| Spec entity   | Where it lives                                                     |
| ------------- | ------------------------------------------------------------------ |
| Applied row   | `applied_rows` (copy) and the in-memory `AppliedRow[]` of one read |
| Applied match | computed by `matchApplied(posting, rows)`, not stored              |
| Posting       | unchanged. `alerted_at` stays empty while hidden (D6)              |
| Run state     | `state.json`, key `notion`                                         |

## Transitions

- Row status "In progress" → other status: the posting leaves "hide" and goes into the next digest once with the
  note, then `alerted_at` is set (D6).
- Row deleted in Notion: the next successful read drops it from the copy; the posting matches nothing and goes into
  the next digest with no note.
- Read fails: copy and `lastOkAt` stay; `result` becomes `failed`.
