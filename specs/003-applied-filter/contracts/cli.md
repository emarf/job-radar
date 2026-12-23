# CLI, text and request contract: Hide postings already applied to (Notion)

## Settings (`.env`, `.env.example`)

```text
# Applied filter (optional): the Notion integration token. Empty turns the filter off.
NOTION_TOKEN=
# Applied filter (optional): the id of the data source "Job Applications 2026". Empty turns the filter off.
NOTION_DATA_SOURCE_ID=
```

Both must be non-empty for the filter to be on (B1). The id may be written with or without dashes, or as
`collection://<id>`. The token goes only to `api.notion.com`, only in the `Authorization` header (FR-006).

## Requests to Notion (the allowed list, FR-007)

Every request carries `Authorization: Bearer <token>` and `Notion-Version: 2026-12-01`. A request that is not in this
table is a test failure (story 4, scenario 7).

| Method | URL                                                                                       | Body                                       |
| ------ | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| `GET`  | `https://api.notion.com/v1/data_sources/{id}`                                             | none                                       |
| `POST` | `https://api.notion.com/v1/data_sources/{id}/query?filter_properties=<name>` (five times) | `{"page_size":100}` or `…,"start_cursor"}` |

`{id}` is 32 hex characters without dashes (the reader removes them). The five names are `Company`, `Role`,
`Posting URL`, `Status`, `Applied`. The body holds nothing else. No other path, host or method.

## `radar schedule status` (one new line, FR-005)

After the Telegram line and the lock line, before the discovery lines:

```text
Notion: off
Notion: off (missing NOTION_DATA_SOURCE_ID)
Notion: off (missing NOTION_TOKEN)
Notion: not read yet
Notion: ok, 214 rows, 2026-12-19 10:01
Notion: failed at 2026-12-19 10:01, last ok 2026-12-19 09:01
Notion: failed at 2026-12-19 10:01, last ok never
```

- `off`: both settings empty. `off (missing <name>)`: one empty. `not read yet` is the one addition to FR-005: the
  settings are on and `state.notion` is missing.
- `ok`: the last read worked; the time is the time of that read.
- Fixed text and times only. No error text, no reason code.
- Time format `YYYY-MM-DD HH:MM`, local time, as the other lines of `status`.

## Digest (B3, FR-010, D11)

_2026-12-23, Raman: the age in the sample line is in words (spec 001, FR-001)._

Note text, one function: `already applied <YYYY-MM-DD>, <status>`. Without a date: `already applied, <status>`.
Without a status: `already applied <YYYY-MM-DD>`. With neither: `already applied`. The status goes through `cleanField`.

- **Telegram**: the note is the last field of the posting line, after the link:
  `3. 0.812 · Frontend Engineer · Acme · posted 2 days ago · https://… · already applied 2026-11-14, Rejected`.
  The loop that drops lines to stay inside 4,096 characters counts the note (FR-010).
- **macOS notification**: the body of the top posting gets ` · <note>` at its end when that posting has a note.
- **HTML list**: a new last column `Note` in the table (empty cell without a note). Escaped like every field.
- **Footer**: after a failed read, one fixed line: `Notion failed: applied postings not hidden`. Order of the
  footer lines: failing line, this line, discovery failure lines, added line. A footer never triggers a digest.
- The run result when every candidate is hidden: `nothing-new` and no digest (story 1, scenario 5).

## `radar new` (B5, FR-012)

Each listed posting that matches a row gets a mark at the end of its first line, after the location:

```text
[ok] Acme — Frontend Engineer — Berlin [applied]
[ok] Acme — Backend Engineer — Remote [applied: rejected 2026-11-14]
[ok] Acme — Platform Engineer — Remote [applied: 2026-12-15]
```

- `[applied]` for a row with status "In progress". Else `[applied: <status in lower case> <date>]`; a missing part
  drops out (`[applied: rejected]`, `[applied: 2026-12-15]`, `[applied]` when both are missing).
- After the count line, one more line:
  - `applied list from 2026-12-19 10:02` (the time in `applied_copy.read_at`)
  - `applied filter off` (a Notion setting is empty; no marks, even when a copy exists)
  - `applied list: none yet` (settings on, no copy)
- No request to Notion. The old lines stay as they are.

## `radar fetch` and `radar schedule run`

`radar fetch` keeps its name, inputs and console output. It reads Notion once after its fetch, stores the copy on
success, updates `state.notion`, and sends no alert. The scheduled run reads once between scoring and the digest
(research R6).
