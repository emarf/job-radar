# CLI and text contract: More companies

## `radar discover`

One line per active auto-added company, newest first, then a credit line:

```text
Acme  ashby/acme  hn  "Acme | Senior Frontend Engineer | Remote (EU)"  https://news.ycombinator.com/item?id=1  ok 3  42 days left
...
Jobs via Jobicy (jobicy.com)   <- only when an active company has source jobicy
```

- Name and title go through `cleanField` of `src/alert/text.ts` (line breaks, tabs, controls, direction marks →
  one space; cut to 120). FR-008.
- `ok N` counts non-baseline postings with verdict `ok`, open or closed (D13). Days left from the D12 clock.
- No active company: `No auto-added companies.` Exit 0.
- The credit line shows when Jobicy is the source of an active company, and also names WWR when WWR is the source
  of an active company ("Jobs via We Work Remotely").

## `radar discover remove <name>`

- Name match ignores case and outer spaces. Active or dropped auto-added company: state `removed`, `companies.active
= false`, prints `Removed <name>. It will not be added again.` Exit 0.
- Not found: `No auto-added company is named "<name>".` Nothing changes. Exit 1.
- The company is in `companies.yaml`: `<name> is in companies.yaml. Edit that file to remove it.` Nothing changes.
  Exit 1. (`discover remove` needs `--companies <path>`, default `companies.yaml`, like `radar fetch`.)

## `radar schedule status` (new lines)

After the existing lines, one line per source (order: target list, HN, Jobicy, WWR):

```text
Discovery HN: ok, 2026-12-18 09:05
Discovery Jobicy: failed 2 days in a row, 2026-12-18 09:05
Discovery WWR: off
Discovery target list: missing
```

No `discovery` state: `Discovery: not run yet`. `off` when the setting is empty or WWR is off. Fixed text, no error text.

## Digest footer (new lines)

Fixed text only (FR-005). Order: failing line, discovery failure lines (target list, HN, Jobicy, WWR), then added line.

- `N companies added` (`1 company added`)
- `discovery: <HN|Jobicy|WWR|target list> failed N days in a row` for each source with `failedDays >= 3`.

A footer never triggers a digest (feature 1, FR-003). `radar fetch` output does not change.
