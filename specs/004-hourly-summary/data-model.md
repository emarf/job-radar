# Data model: A Telegram report every hour

No database change. No migration. All reads use existing columns.

## Run state (`state.json`, one new key)

```ts
type RunState = {
  // ...existing keys unchanged...
  reportWindowEnd?: string; // ISO time: the start of the run whose report last reached Telegram (D4)
};
```

Old state files have no `reportWindowEnd`. Readers treat that as "no report yet". The Telegram delivery entry
(`delivery.telegram`) also records summary-only and failure-text sends (FR-014). `delivery.mac` changes only on a macOS
send.

## Database reads

| Column                                                                            | Used for                                  |
| --------------------------------------------------------------------------------- | ----------------------------------------- |
| `postings.first_seen_at`                                                          | the window: `> start` and `<= end`        |
| `postings.verdict`                                                                | `drop`, `unclear`, `ok` (XI)              |
| `postings.role_reason`                                                            | splits `drop` into role and location (D5) |
| `postings.baseline`, `postings.closed_at`                                         | excluded: baseline and closed postings    |
| `companies.active`                                                                | only active companies                     |
| `companies.ats`, `board`; `postings.ats_job_id`, `title`, `url`, `companies.name` | `matchApplied` input for H                |

## Types in code

```ts
// src/query/summary-counts.ts
type WindowCounts = {
  total: number;
  location: number;
  role: number;
  unclear: number;
  fit: number;
};
// total = location + role + unclear + fit

// src/alert/text.ts
type NotionWord = 'ok' | 'failed' | 'off';
type SummaryInput = {
  since: Date; // window start
  companies: { ok: number; failed: number }; // this run's fetch step (D6)
  counts: WindowCounts;
  hidden: number | null; // null = unknown (Notion off or failed); the line is left out when null or 0
  notion: NotionWord;
  discovery:
    | { kind: 'not-run' }
    | { kind: 'failed' }
    | { kind: 'ok'; added: number; failedSources: string[] };
};
```

`failedSources` holds the fixed names "target list", "HN", "Jobicy", "WWR", in that order.

## Entities map

- **Report window** is `reportWindowEnd` plus the run start.
- **Summary** is computed from `WindowCounts`, the fetch counts of this run, the Notion result of this run and
  `state.discovery`. It is never stored.
- Postings, fetch runs, companies, the applied rows and the discovery state do not change.
