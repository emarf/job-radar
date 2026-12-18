# Data model: More companies

## Database (migration `0011_discovery.sql`)

### `discovered_companies` (new)

| Column                         | Type                   | Meaning                                                                              |
| ------------------------------ | ---------------------- | ------------------------------------------------------------------------------------ |
| `id`                           | `serial` primary key   |                                                                                      |
| `name`                         | `text NOT NULL`        | company name from the post, cut to 120                                               |
| `ats`, `board`                 | `text NOT NULL`        | the board; `UNIQUE (ats, board)`; joins `companies` on both                          |
| `source`                       | `text NOT NULL`        | `hn`, `jobicy`, `wwr`, `target`                                                      |
| `post_title`                   | `text NOT NULL`        | cut to 120. For the target list: `target list`                                       |
| `post_url`                     | `text`                 | link to the post (`https` only, else null)                                           |
| `post_date`                    | `timestamptz`          | date of the post                                                                     |
| `open_postings`, `ok_postings` | `integer NOT NULL`     | board counts on the day of the add (D4)                                              |
| `state`                        | `text NOT NULL`        | `active`, `dropped`, `removed`, `listed` (check constraint)                          |
| `added_at`                     | `timestamptz NOT NULL` | set again on a re-add                                                                |
| `ended_at`                     | `timestamptz`          | drop, remove or list time                                                            |
| `end_reason`                   | `text`                 | fixed text: `no ok posting in 60 days`, `board gone`, `removed`, `in companies.yaml` |

`listed` is the plan's fourth state for D9: the company is now in `companies.yaml`. It is never fetched from this
table and never dropped. It still blocks a re-add if Raman later takes the company out of the hand list.
Index on `lower(btrim(name))`. A re-add (91 days or more after a drop) updates the same row: `state = 'active'`,
new `added_at`, new post fields, `ended_at = NULL`.

### `discovery_seen` (new)

`source text`, `item_id text`, `seen_at timestamptz NOT NULL DEFAULT now()`, `PRIMARY KEY (source, item_id)`.
HN: `objectID`. Jobicy: `id`. WWR: `guid`. Target list: the lowercase name. No poster name, no e-mail (FR-007).

### `discovery_meta` (new)

`key text PRIMARY KEY`, `value text NOT NULL`. One key now: `target_hash`.

### `fetch_runs` (one new column)

`not_found boolean NOT NULL DEFAULT false`. True when the fetch failed with HTTP 404 or 410 (R6).

Down: drop the column, then the three tables. `companies` and `postings` do not change.

## B4: blocked check

A company (name, ats, board) is blocked when any of these is true:

1. A `companies` row with the same `(ats, board)`, or the same `lower(btrim(name))`, exists and has no
   `discovered_companies` row. This covers the hand list and companies that Raman took out of it (D9).
2. A `discovered_companies` row with the same `(ats, board)` or `lower(btrim(name))` has `state` `active`,
   `listed` or `removed`.
3. Such a row has `state = 'dropped'` and `ended_at` is less than 90 days before now.
4. The company is in the current `companies.yaml` (checked by the step from its input list).

## Run state (`state.json`, new `discovery` key)

```ts
type SourceName = 'target' | 'hn' | 'jobicy' | 'wwr';
type SourceResult = {
  at: string; // ISO time of the last daily step that ran this source
  result: 'ok' | 'none' | 'failed' | 'off' | 'missing';
  failedDays: number; // failed daily steps in a row
};
type DiscoveryState = {
  day: string; // local day of the last daily step, "YYYY-MM-DD", also when it failed
  addedUnshown: number; // companies added that no delivered digest showed yet
  sources: Partial<Record<SourceName, SourceResult>>;
};
```

`none` means no new items (also: HN thread not out yet, target list unchanged). `off`: the setting is empty or WWR
is off. `missing`: the target file does not exist; it counts as failed for `failedDays` (FR-010).
Old `state.json` files have no `discovery` key; readers treat it as empty.

## Types in code

```ts
type SourceItem = {
  source: SourceName;
  id: string; // item id for discovery_seen
  company: string; // cut to 120
  title: string; // role-rule input (B2 table); cut to 120 when stored
  location: string; // location-rule input
  remote: boolean | null;
  text: string; // plain text, untrusted
  url: string | null; // link to the post
  postedAt: Date | null;
};
type DiscoveryResult = {
  added: number;
  sources: Partial<Record<SourceName, SourceResult>>;
};
```

## Entities map

Discovered company → `companies` on `(ats, board)`. A discovered row `active` makes the `companies` row active
through the merged list that `markActiveCompanies` gets (D8). Nothing else about `companies` or `postings` changes.
